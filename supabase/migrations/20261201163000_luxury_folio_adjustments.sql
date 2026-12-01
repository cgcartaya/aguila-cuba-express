-- Keep the original charge and the unit cost in the operational snapshot.
create function private.luxury_folio_adjust_line(p_line jsonb, p_input jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  kind text := p_line->>'kind';
  gross bigint := coalesce((p_line->>'grossCents')::bigint,(p_line->>'cents')::bigint);
  cents bigint;
  fixed bigint := coalesce((p_input->>'discountFixedCents')::bigint,0);
  bps integer := coalesce((p_input->>'discountBps')::integer,0);
  invoice_bps integer := coalesce((p_input->>'invoiceDiscountBps')::integer,0);
  gift boolean := coalesce((p_input->>'gift')::boolean,false);
  cost bigint := (p_input->>'giftUnitCostCents')::bigint;
begin
  if kind = 'product' then
    gross := round((p_line->>'units')::numeric * (p_line->>'unitPrice')::numeric * 100);
  end if;
  p_line := p_line - array['grossCents','discountFixedCents','discountBps','discountCents','invoiceDiscountBps','gift','giftUnitCostCents'];
  if gift then
    if kind <> 'product' or cost is null or cost not between 0 and 100000000 or fixed <> 0 or bps <> 0
      then raise exception 'Un obsequio requiere un producto y un costo unitario válido.'; end if;
    return p_line || jsonb_build_object('gift',true,'giftUnitCostCents',cost,'cents',0);
  end if;
  if p_input ? 'invoiceDiscountBps' then
    if kind <> 'discount' or invoice_bps not between 1 and 10000
      then raise exception 'Porcentaje de descuento de factura inválido.'; end if;
    return p_line || jsonb_build_object('invoiceDiscountBps',invoice_bps,'cents',0);
  end if;
  if fixed <> 0 or bps <> 0 then
    if kind in ('remittance','discount','rounding','tax','surcharge') or fixed < 0
      or bps not between 0 and 10000 or (fixed <> 0 and bps <> 0)
      then raise exception 'Descuento de concepto inválido. Las remesas se cobran completas.'; end if;
    cents := case when bps > 0 then round(gross::numeric * bps / 10000) else fixed end;
    if cents not between 0 and gross then raise exception 'El descuento supera el importe del concepto.'; end if;
    return p_line || jsonb_strip_nulls(jsonb_build_object('grossCents',gross,'cents',gross-cents,
      'discountCents',cents,'discountFixedCents',nullif(fixed,0),'discountBps',nullif(bps,0)));
  end if;
  if kind = 'rounding' and gross not between -99 and -1 then
    raise exception 'El ajuste de centavos debe estar entre $0.01 y $0.99.';
  end if;
  return p_line || jsonb_build_object('cents',gross);
end;
$$;
revoke all on function private.luxury_folio_adjust_line(jsonb,jsonb) from public, anon, authenticated;

create or replace function public.write_luxury_service_folio_schedule(
  p_id uuid, p_store uuid, p_customer uuid, p_trip uuid, p_lines jsonb, p_total_cents bigint, p_payments jsonb, p_number bigint, p_revision integer, p_issued_on date, p_customer_due_on date
)
returns public.luxury_service_folios language plpgsql security definer set search_path='' as $$
declare
  saved public.luxury_service_folios;
  customer_name text;
  recipient public.shipping_recipients;
  service public.shipping_service_types;
  rate public.shipping_rates;
  product public.physical_store_products;
  line jsonb;
  entry public.luxury_folio_options;
  provider_name text;
  payment jsonb;
  payment_snapshot jsonb := '[]';
  paid bigint := 0;
  today date := (now() at time zone 'America/New_York')::date;
  issue_date date;
  service_on date;
  country uuid;
  suggested_number bigint;
  folio_number bigint;
  existing_index integer;
  previous_line jsonb;
  used_indexes integer[] := '{}';
  previous_detail jsonb;
  detail jsonb;
  offer_quote jsonb;
  remittance_fee_cents bigint;
  box_weight numeric;
  service_label text;
  service_fields text[];
  service_details jsonb;
  canonical jsonb := '[]';
  units numeric;
  price numeric;
  cents bigint;
  total bigint;
  eligible bigint;
  reductions bigint;
  rounding bigint;
  invoice_discount record;
  description text;
  unit text;
  destination text;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  if p_id is null then raise exception 'Identificador de solicitud inválido.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into saved from public.luxury_service_folios where id = p_id and store_id = p_store for update;
  if p_revision is null and found then return saved; end if;
  issue_date := coalesce(p_issued_on, case when p_revision is not null then saved.issued_on end, today);
  if p_customer_due_on is not null and (not isfinite(p_customer_due_on) or p_customer_due_on < issue_date)
    then raise exception 'El vencimiento del cliente debe ser igual o posterior a la emisión.'; end if;
  if not isfinite(issue_date) or issue_date > today then raise exception 'La fecha de emisión no puede ser futura.'; end if;
  if issue_date is distinct from coalesce(saved.issued_on,today) and not private.can_manage_luxury_folios(p_store)
    then raise exception 'Solo un administrador puede cambiar la fecha de emisión.'; end if;
  if p_revision is null then
    select s.next_number into suggested_number from private.luxury_folio_sequences s where s.store_id = p_store;
    if not found then raise exception 'Un administrador debe configurar el primer folio operativo.'; end if;
    folio_number := coalesce(p_number, suggested_number);
    if folio_number not between 1 and 999999999 then raise exception 'El número de folio no es válido.'; end if;
    if exists (select 1 from public.luxury_service_folios
      where store_id = p_store and not is_test and folio = folio_number)
      then raise exception 'Ese número de folio ya está en uso.'; end if;
    if exists (select 1 from private.luxury_folio_months where store_id = p_store
      and month = date_trunc('month', issue_date)::date)
      then raise exception 'El mes de emisión está cerrado.'; end if;
    select c.name into customer_name from public.shipping_customers c
      where c.id = p_customer and c.store_id = p_store and c.is_active;
    if not found then raise exception 'Selecciona un cliente activo de Luxury.'; end if;
  else
    if not found or saved.is_test or saved.cancelled_at is not null or private.luxury_folio_closed(saved)
      then raise exception 'Solo puedes editar un folio operativo abierto.'; end if;
    if saved.revision <> p_revision then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;
    if p_customer is distinct from saved.customer_id or p_number is not null or p_payments is distinct from '[]'::jsonb
      then raise exception 'El cliente, número y pagos se conservan al editar los conceptos.'; end if;
    if issue_date <> saved.issued_on then
      if exists (select 1 from private.luxury_folio_months where store_id=p_store
        and month=date_trunc('month',issue_date)::date)
        then raise exception 'El mes de la nueva fecha de emisión está cerrado.'; end if;
      if exists (select 1 from jsonb_array_elements(saved.payments) payment_row
        where (payment_row->>'receivedOn')::date < issue_date - 45)
        then raise exception 'La fecha de emisión no puede quedar más de 45 días después de un pago registrado.'; end if;
    end if;
    customer_name := saved.customer_name;
    paid := saved.paid_cents;
    previous_detail := jsonb_build_object('lines', saved.lines, 'totalCents', saved.total_cents, 'tripId', saved.trip_id, 'issuedOn', saved.issued_on, 'customerDueOn', saved.customer_due_on);
  end if;
  if p_trip is not null and (p_revision is null or p_trip is distinct from saved.trip_id) and not exists (select 1 from public.shipping_trips t
    where t.id = p_trip and t.store_id = p_store and t.deleted_at is null) then
    raise exception 'El viaje no pertenece a Luxury o ya no está disponible.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'Añade al menos un concepto.'; end if;
  if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Añade entre 1 y 100 conceptos.'; end if;

  for line in select value from jsonb_array_elements(p_lines) loop
    destination := null;
    recipient := null;
    service_on := nullif(line->>'serviceOn','')::date;
    if service_on is not null and not isfinite(service_on) then raise exception 'Fecha del servicio inválida.'; end if;
    detail := '{}';
    provider_name := null;
    existing_index := (line->>'existingIndex')::integer;
    previous_line := null;
    if existing_index is not null then
      if p_revision is null or existing_index < 0 or existing_index = any(used_indexes)
        then raise exception 'El concepto anterior no es válido.'; end if;
      previous_line := saved.lines->existing_index;
      if previous_line is null then raise exception 'El concepto anterior no existe.'; end if;
      used_indexes := array_append(used_indexes, existing_index);
    end if;
    if previous_line is not null and nullif(line->>'providerId','') is not distinct from previous_line->>'providerId' then
      provider_name := previous_line->>'providerName';
    elsif nullif(line->>'providerId','') is not null then
      select * into entry from public.luxury_folio_options where id=(line->>'providerId')::uuid
        and store_id=p_store and kind='provider' and active;
      if not found then raise exception 'El proveedor ya no está disponible.'; end if;
      provider_name := entry.name;
    end if;
    if previous_line is not null then
      if previous_line->>'kind' = 'product' and line ? 'units' then
        units := (line->>'units')::numeric;
        if units is null or units not between 1 and 999 or units <> trunc(units)
          then raise exception 'Cantidad de producto inválida.'; end if;
        previous_line := previous_line || jsonb_build_object('units', units,
          'cents', round(units * (previous_line->>'unitPrice')::numeric * 100)::bigint);
      end if;
      if line ? 'serviceOn' then
        previous_line := previous_line - 'serviceOn';
        if service_on is not null then previous_line := previous_line || jsonb_build_object('serviceOn',service_on); end if;
      end if;
      previous_line := private.luxury_folio_adjust_line(previous_line, line);
      canonical := canonical || jsonb_build_array(previous_line || jsonb_build_object(
        'providerId', nullif(line->>'providerId',''), 'providerName', provider_name));
      continue;
    end if;
    if nullif(line->>'recipientId','') is not null then
      select r.* into recipient from public.shipping_recipients r
      where r.id = (line->>'recipientId')::uuid and r.store_id = p_store and r.is_active;
      if not found then raise exception 'Selecciona un destinatario activo del directorio de Luxury.'; end if;
      destination := concat_ws(' · ', recipient.name, nullif(recipient.address, ''));
    end if;
    if line->>'kind' = 'shipment' then
      select * into service from public.shipping_service_types
        where id = (line->>'serviceId')::uuid and store_id = p_store and is_active and code like 'luxury-%';
      if not found then raise exception 'La modalidad ya no está disponible.'; end if;
      country := coalesce(recipient.country_id, (select id from public.shipping_countries
        where store_id=p_store and code='CU' order by id limit 1));
      select * into rate from public.shipping_rates
        where store_id = p_store and service_type_id = service.id and is_active
          and scope_type = 'country' and country_id = country
        order by priority, id limit 1;
      if not found then raise exception 'No hay tarifa para este destino.'; end if;
      units := (line->>'units')::numeric;
      if units is null or units not between 0.01 and 100000 or units <> round(units, 2)
        or (service.billing_mode = 'fixed' and units <> trunc(units)) then raise exception 'Cantidad inválida.'; end if;
      price := case when service.billing_mode = 'fixed' then rate.fixed_fee else rate.rate_per_lb end;
      unit := case when service.billing_mode = 'fixed' then 'caja' else 'lb' end;
      description := service.name;
      box_weight := (line->>'boxWeightLb')::numeric;
      if box_weight is not null and (
        service.billing_mode <> 'fixed' or units <> 1 or box_weight not between 0.01 and 100000
        or box_weight <> round(box_weight, 2)
      ) then raise exception 'Registra el peso de cada caja dorada por separado.'; end if;
      detail := jsonb_strip_nulls(jsonb_build_object(
        'guide', nullif(left(btrim(line->>'guide'), 80), ''),
        'hbl', nullif(left(btrim(line->>'hbl'), 80), ''),
        'boxWeightLb', box_weight,
        'cargoType', case when service.code in ('luxury-sea-durable','luxury-air-durable') then 'durable'
          when service.code in ('luxury-offer-sea-luxury','luxury-offer-air-luxury')
            and line->>'cargoType'='durable' then 'durable'
          when service.billing_mode='per_lb' then 'general' end
      ));
      if service.code like 'luxury-offer-%' then
        offer_quote := private.quote_luxury_shipping_offer(rate,units);
        price := (offer_quote->>'regularRate')::numeric;
        detail := detail || (offer_quote - array['regularRate','cents']);
      elsif coalesce((line->>'returningOffer')::boolean,false) then
        raise exception 'Selecciona la modalidad de oferta en el catálogo de Luxury.';
      end if;
    elsif line->>'kind' = 'product' then
      select p.* into product from public.physical_store_products p
        where id = (line->>'productId')::uuid and store_id = p_store and p.is_active and p.price is not null;
      if not found then raise exception 'El producto de la tienda física ya no está disponible.'; end if;
      units := (line->>'units')::numeric;
      if units is null or units not between 1 and 999 or units <> trunc(units) then raise exception 'Cantidad de producto inválida.'; end if;
      price := product.price;
      unit := 'unidad';
      description := product.name;
    elsif line->>'kind' = 'customs' then
      units := 1;
      unit := 'cargo';
      price := (line->>'unitPrice')::numeric;
      description := nullif(btrim(line->>'notes'), '');
      if description is null or length(description) > 160 then raise exception 'Especifica el duradero o artículo del cargo aduanal.'; end if;
      description := 'Aduana · ' || description;
    else
      units := 1;
      unit := 'servicio';
      price := (line->>'unitPrice')::numeric;
      service_label := case line->>'kind'
        when 'passport' then 'Pasaporte'
        when 'flight_cuba' then 'Vuelo chárter a Cuba'
        when 'flight_international' then 'Vuelo internacional'
        when 'flight_domestic' then 'Vuelo nacional'
        when 'hotel' then 'Hotel'
        when 'hotel_cuba' then 'Hotel en Cuba'
        when 'car_rental' then 'Renta de auto'
        when 'cruise' then 'Crucero'
        when 'group_travel' then 'Viaje en grupo'
        when 'immigration' then 'Trámite migratorio'
        when 'online_store' then 'Tienda online'
        when 'havana_store' then 'Tienda en La Habana'
        when 'remittance' then 'Remesa'
        when 'other' then ''
        when 'pickup' then 'Recogida a domicilio'
        when 'surcharge' then 'Suplemento'
        when 'discount' then 'Descuento'
        when 'rounding' then 'Ajuste de centavos'
        when 'tax' then 'Impuesto'
      end;
      if service_label is null then raise exception 'Tipo de concepto inválido.'; end if;
      service_fields := case line->>'kind'
        when 'passport' then array['Tipo de renovación', 'Titular', 'Número de orden']
        when 'flight_cuba' then array['Pasajeros', 'Aerolínea', 'Itinerario', 'Fechas', 'Localizador']
        when 'flight_international' then array['Pasajeros', 'Aerolínea', 'Itinerario', 'Fechas', 'Localizador']
        when 'flight_domestic' then array['Pasajeros', 'Aerolínea', 'Itinerario', 'Fechas', 'Localizador']
        when 'hotel' then array['Hotel', 'Huéspedes', 'Fechas', 'Habitación', 'Pasajeros por habitación', 'Noches', 'Precio por pasajero y noche', 'Número de reserva']
        when 'hotel_cuba' then array['Hotel', 'Huéspedes', 'Fechas', 'Habitación', 'Pasajeros por habitación', 'Noches', 'Precio por pasajero y noche', 'Número de reserva']
        when 'car_rental' then array['Fechas', 'Categoría del vehículo', 'Lugar de recogida', 'Hora de recogida', 'Lugar de devolución', 'Confirmación']
        when 'cruise' then array['Pasajeros', 'Crucero', 'Fechas', 'Número de reserva']
        when 'group_travel' then array['Pasajeros', 'Paquete', 'Fechas', 'Número de reserva']
        when 'immigration' then array['Tipo de trámite', 'Titular', 'Detalle del trámite']
        when 'online_store' then array['Número de orden', 'Productos']
        when 'havana_store' then array['Número de orden', 'Productos']
        when 'pickup' then array['Zona']
        else '{}'::text[]
      end;
      if line->>'kind' = 'pickup' then
        if line->'serviceDetails'->>'Zona' = 'Lehigh Acres' then
          price := 0;
        elsif nullif(btrim(line->'serviceDetails'->>'Zona'), '') is null or price <= 0 then
          raise exception 'Indica el lugar y el importe de la recogida.';
        end if;
      end if;
      select coalesce(jsonb_object_agg(field, value), '{}') into service_details
      from (
        select field, nullif(left(btrim(line->'serviceDetails'->>field), 160), '') as value
        from unnest(service_fields) field
      ) details where value is not null;
      if service_details <> '{}' then detail := jsonb_build_object('serviceDetails', service_details); end if;
      description := concat_ws(' · ', nullif(service_label, ''),
        case when line->>'kind' = 'pickup' and price = 0 then 'Lehigh Acres' end,
        nullif(btrim(line->>'notes'), ''));
      if length(description) not between 1 and 250 then raise exception 'Indica un concepto de hasta 250 caracteres.'; end if;
    end if;
    if price is null or abs(price) > 1000000 or price <> round(price, 2)
      or (line->>'kind' in ('discount','rounding') and price >= 0
        and not (line->>'kind' = 'discount' and line ? 'invoiceDiscountBps' and price = 0))
      or (line->>'kind' not in ('discount','rounding') and price < 0)
      or (price = 0 and line->>'kind' not in ('product','pickup','discount'))
      then raise exception 'Importe inválido.'; end if;
    cents := round(units * price * 100);
    if line->>'kind' = 'remittance' then
      remittance_fee_cents := case when price < 100 then 1000 else round(price * 10) end;
      detail := detail || jsonb_build_object('remittanceFeeCents', remittance_fee_cents);
      cents := cents + remittance_fee_cents;
    elsif detail ? 'returningOffer' then
      cents := (offer_quote->>'cents')::bigint;
    end if;
    if cents = 0 and line->>'kind' not in ('product','pickup','discount') then raise exception 'El importe del renglón debe ser de al menos un centavo.'; end if;
    canonical := canonical || jsonb_build_array(private.luxury_folio_adjust_line(jsonb_build_object(
      'kind', line->>'kind', 'description', description, 'destination', destination,
      'providerId', nullif(line->>'providerId',''), 'providerName', provider_name,
      'productId', line->>'productId', 'groupId', line->>'groupId',
      'recipientId', nullif(line->>'recipientId',''), 'serviceId', line->>'serviceId',
      'units', units, 'unit', unit, 'unitPrice', price, 'cents', cents) || detail || jsonb_strip_nulls(jsonb_build_object('serviceOn',service_on)), line));
  end loop;
  select coalesce(sum((item->>'cents')::bigint) filter (where item->>'kind' not in ('remittance','discount','rounding','tax','surcharge')),0),
    coalesce(sum(-(item->>'cents')::bigint) filter (where item->>'kind' = 'discount' and not (item ? 'invoiceDiscountBps')),0),
    coalesce(sum(-(item->>'cents')::bigint) filter (where item->>'kind' = 'rounding'),0)
  into eligible, reductions, rounding from jsonb_array_elements(canonical) item;
  for invoice_discount in
    select item, (position - 1)::integer as idx from jsonb_array_elements(canonical) with ordinality as items(item, position)
    where item ? 'invoiceDiscountBps'
  loop
    cents := round(eligible::numeric * (invoice_discount.item->>'invoiceDiscountBps')::integer / 10000);
    if cents <= 0 then raise exception 'El descuento porcentual requiere conceptos elegibles.'; end if;
    reductions := reductions + cents;
    canonical := jsonb_set(canonical, array[invoice_discount.idx::text],
      invoice_discount.item || jsonb_build_object('cents', -cents, 'unitPrice', -cents::numeric / 100));
  end loop;
  if rounding > 99 then raise exception 'El ajuste de centavos no puede superar $0.99 por factura.'; end if;
  if reductions + rounding > eligible
    then raise exception 'Las rebajas solo pueden cubrir conceptos elegibles. Las remesas se cobran completas.'; end if;
  select sum((item->>'cents')::bigint) into total from jsonb_array_elements(canonical) item;
  if total <= 0 then raise exception 'El total de la factura debe ser mayor que cero.'; end if;
  if total is distinct from p_total_cents then raise exception 'El total cambió. Revisa los precios antes de guardar.'; end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' then raise exception 'Pagos inválidos.'; end if;
  if jsonb_array_length(p_payments)>30 then raise exception 'Máximo 30 pagos por folio.'; end if;
  for payment in select value from jsonb_array_elements(p_payments) loop
    payment := private.luxury_folio_payment(p_store, payment, issue_date);
    if payment_snapshot @> jsonb_build_array(jsonb_build_object('id', payment->>'id'))
      then raise exception 'Hay un pago duplicado.'; end if;
    paid := paid + (payment->>'cents')::bigint;
    payment_snapshot := payment_snapshot || jsonb_build_array(payment);
  end loop;
  if paid > total then raise exception 'Los pagos superan el total de la factura.'; end if;
  if p_revision is null then
    insert into public.luxury_service_folios
      (id, store_id, folio, customer_id, customer_name, trip_id, lines, total_cents, created_by, payments, paid_cents, payment_control, issued_on, customer_due_on)
      values (p_id, p_store, folio_number, p_customer, customer_name, p_trip, canonical, total, auth.uid(), payment_snapshot, paid, true, issue_date, p_customer_due_on)
      returning * into saved;
    update private.luxury_folio_sequences set next_number = greatest(next_number, folio_number + 1) where store_id = p_store;
    insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
      values (p_store, p_id, 'issued', auth.uid(), jsonb_build_object('totalCents', total, 'issuedOn', issue_date, 'customerDueOn', p_customer_due_on, 'payments', payment_snapshot));
  else
    update public.luxury_service_folios set
      trip_id = p_trip, lines = canonical, total_cents = total, issued_on = issue_date, customer_due_on = p_customer_due_on, revision = revision + 1
      where store_id = p_store and id = p_id returning * into saved;
    insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
      values (p_store, p_id, 'edited', auth.uid(), jsonb_build_object('before', previous_detail, 'after',
        jsonb_build_object('lines', canonical, 'totalCents', total, 'tripId', p_trip, 'issuedOn', issue_date, 'customerDueOn', p_customer_due_on)));
  end if;
  return saved;
end;
$$;

create or replace function public.get_luxury_folio_statistics(
  p_store uuid, p_from date default null, p_until date default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with folios as materialized (
    select f.* from public.luxury_service_folios f
    where f.store_id = p_store and not f.is_test and f.cancelled_at is null
      and (p_from is null or f.issued_on >= p_from)
      and (p_until is null or f.issued_on <= p_until)
  ),
  services as (
    select case when line->>'kind' = 'shipment' then coalesce(nullif(line->>'description',''), 'shipment') else line->>'kind' end as label, count(*) as count, sum((line->>'cents')::bigint) as cents
    from folios cross join lateral jsonb_array_elements(lines) line
    group by 1
  ),
  methods as (
    select coalesce(nullif(payment->>'methodName',''), 'Sin nombre') as label,
      count(*) as count, sum((payment->>'cents')::bigint) as cents
    from folios cross join lateral jsonb_array_elements(payments) payment
    group by 1
  ),
  debts as (
    select customer_name as label, count(*) as count, sum(total_cents - paid_cents) as cents
    from folios where payment_control and total_cents > paid_cents
    group by customer_id, customer_name
    order by cents desc, customer_name limit 10
  ),
  monthly as (
    select to_char(issued_on,'YYYY-MM') as label,
      count(*) as count, sum(paid_cents) as cents
    from folios where payment_control
    group by 1 order by 1 desc limit 12
  )
  select jsonb_build_object(
    'count', count(*),
    'discounts', coalesce((select sum(case when line->>'kind'='discount' then -(line->>'cents')::bigint
      else (line->>'discountCents')::bigint end) from folios cross join lateral jsonb_array_elements(lines) line),0),
    'rounding', coalesce((select sum(-(line->>'cents')::bigint) from folios cross join lateral jsonb_array_elements(lines) line
      where line->>'kind'='rounding'),0),
    'giftCosts', coalesce((select sum((line->>'giftUnitCostCents')::bigint * (line->>'units')::numeric)
      from folios cross join lateral jsonb_array_elements(lines) line where line->>'gift'='true'),0),
    'giftUnits', coalesce((select sum((line->>'units')::numeric)
      from folios cross join lateral jsonb_array_elements(lines) line where line->>'gift'='true'),0),
    'billed', coalesce(sum(total_cents),0),
    'paid', coalesce(sum(paid_cents) filter (where payment_control),0),
    'due', coalesce(sum(total_cents - paid_cents) filter (where payment_control),0),
    'openCount', count(*) filter (where payment_control and total_cents > paid_cents),
    'unrecordedCount', count(*) filter (where not payment_control),
    'unrecorded', coalesce(sum(total_cents) filter (where not payment_control),0),
    'services', coalesce((select jsonb_agg(to_jsonb(services) order by cents desc, label) from services),'[]'),
    'methods', coalesce((select jsonb_agg(to_jsonb(methods) order by cents desc, label) from methods),'[]'),
    'debts', coalesce((select jsonb_agg(to_jsonb(debts) order by cents desc, label) from debts),'[]'),
    'monthly', coalesce((select jsonb_agg(to_jsonb(monthly) order by label desc) from monthly),'[]')
  ) from folios;
$$;
create or replace function public.get_luxury_finance_report(p_store uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report jsonb;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  if p_from > p_until then raise exception 'El intervalo de fechas no es válido.'; end if;

  with operational as materialized (
    select f.*, f.issued_on as issue_day
    from public.luxury_service_folios f where f.store_id=p_store and not f.is_test
  ), active_folios as materialized (
    select * from operational where cancelled_at is null
  ), issued as (
    select * from active_folios where (p_from is null or issue_day>=p_from) and (p_until is null or issue_day<=p_until)
  ), customer_payments as (
    select nullif(payment->>'receivedOn','')::date as movement_day, (payment->>'cents')::bigint as cents
    from active_folios cross join lateral jsonb_array_elements(payments) as payment
  ), receipts as (
    select * from customer_payments where movement_day is not null
      and (p_from is null or movement_day>=p_from) and (p_until is null or movement_day<=p_until)
  ), supplier_paid as (
    select * from public.luxury_folio_supplier_payments
    where store_id=p_store and (p_from is null or paid_on>=p_from) and (p_until is null or paid_on<=p_until)
  ), expenses as (
    select * from public.luxury_operating_expenses
    where store_id=p_store and (p_from is null or paid_on>=p_from) and (p_until is null or paid_on<=p_until)
  ), supplier_paid_to_date as (
    select folio_id,line_key,sum(cents) as cents from public.luxury_folio_supplier_payments
    where store_id=p_store group by folio_id,line_key
  ), costs as (
    select c.*, coalesce(p.cents,0) as paid_cents, f.issue_day
    from public.luxury_folio_supplier_costs c join active_folios f on f.id=c.folio_id
    left join supplier_paid_to_date p on p.folio_id=c.folio_id and p.line_key=c.line_key
    where c.store_id=p_store
  ), period_costs as (
    select * from costs where (p_from is null or issue_day>=p_from) and (p_until is null or issue_day<=p_until)
  ), provider_balances as (
    select provider_id, max(provider_name) as provider, sum(cents) as cents, sum(paid_cents) as paid,
      sum(cents-paid_cents) as due
    from costs group by provider_id having sum(cents-paid_cents)>0
  ), first_visit as (
    select customer_id,min(issue_day) as first_day from active_folios group by customer_id
  ), month_customers as (
    select to_char(f.issue_day,'YYYY-MM') as month, f.customer_id, min(v.first_day) as first_day
    from issued f join first_visit v using(customer_id) group by 1,2
  ), monthly_events as (
    select to_char(issue_day,'YYYY-MM') as month,'billed' as kind,total_cents as cents from issued
    union all select to_char(movement_day,'YYYY-MM'),'received',cents from receipts
    union all select to_char(paid_on,'YYYY-MM'),'supplierPaid',cents from supplier_paid
    union all select to_char(paid_on,'YYYY-MM'),'expenses',cents from expenses
    union all select month,case when to_char(first_day,'YYYY-MM')=month then 'new' else 'returning' end,1 from month_customers
  ), monthly as (
    select month,coalesce(sum(cents) filter(where kind='billed'),0) as billed,
      coalesce(sum(cents) filter(where kind='received'),0) as received,
      coalesce(sum(cents) filter(where kind='supplierPaid'),0) as supplier_paid,
      coalesce(sum(cents) filter(where kind='expenses'),0) as expenses,
      coalesce(sum(cents) filter(where kind='new'),0) as new_customers,
      coalesce(sum(cents) filter(where kind='returning'),0) as returning_customers
    from monthly_events group by month
  ), service_events as (
    select case when line->>'kind'='shipment' then line->>'description' else line->>'kind' end as service,
      (line->>'cents')::bigint as billed,
      case when line->>'gift'='true' then (line->>'giftUnitCostCents')::bigint * (line->>'units')::bigint else 0 end as costs
    from issued cross join lateral jsonb_array_elements(lines) line
    union all
    select case when c.service_kind='shipment' then line->>'description' else c.service_kind end,0,c.cents
    from period_costs c join issued f on f.id=c.folio_id
    cross join lateral jsonb_array_elements(f.lines) line
    where line->>'financeKey'=c.line_key::text
  ), services as (
    select service,sum(billed) as billed,sum(costs) as costs from service_events group by service
  ), expense_categories as (
    select category,count(*) as count,sum(cents) as cents from expenses group by category
  )
  select jsonb_build_object(
    'discounts', coalesce((select sum(case when line->>'kind'='discount' then -(line->>'cents')::bigint
      else (line->>'discountCents')::bigint end) from issued cross join lateral jsonb_array_elements(lines) line),0),
    'rounding', coalesce((select sum(-(line->>'cents')::bigint) from issued cross join lateral jsonb_array_elements(lines) line
      where line->>'kind'='rounding'),0),
    'giftCosts', coalesce((select sum((line->>'giftUnitCostCents')::bigint * (line->>'units')::numeric)
      from issued cross join lateral jsonb_array_elements(lines) line where line->>'gift'='true'),0),
    'giftUnits', coalesce((select sum((line->>'units')::numeric)
      from issued cross join lateral jsonb_array_elements(lines) line where line->>'gift'='true'),0),
    'billed', coalesce((select sum(total_cents) from issued),0),
    'received', coalesce((select sum(cents) from receipts),0),
    'undatedReceipts', coalesce((select sum(cents) from customer_payments where movement_day is null),0),
    'customerDue', coalesce((select sum(total_cents-paid_cents) from active_folios where payment_control),0),
    'supplierCosts', coalesce((select sum(cents) from period_costs),0),
    'supplierPaid', coalesce((select sum(cents) from supplier_paid),0),
    'supplierDue', coalesce((select sum(due) from provider_balances),0),
    'expenses', coalesce((select sum(cents) from expenses),0),
    'providers', coalesce((select jsonb_agg(to_jsonb(p) order by due desc,provider) from provider_balances p),'[]'),
    'monthly', coalesce((select jsonb_agg(to_jsonb(m) order by month desc) from monthly m),'[]'),
    'services', coalesce((select jsonb_agg(to_jsonb(s) order by billed desc,service) from services s),'[]'),
    'expenseCategories', coalesce((select jsonb_agg(to_jsonb(e) order by cents desc,category) from expense_categories e),'[]')
  ) into report;
  return report;
end;
$$;
create or replace function public.read_luxury_folio_document(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'folio', f.folio, 'created_at', f.created_at, 'issued_on', f.issued_on, 'customer_due_on', f.customer_due_on, 'customer_name', f.customer_name,
    'sender_contact', f.sender_contact, 'recipient_contacts', f.recipient_contacts,
    'total_cents', f.total_cents, 'paid_cents', f.paid_cents, 'payment_control', f.payment_control,
    'cancelled_at', f.cancelled_at, 'document_details', f.document_details,
    'lines', coalesce((
      select jsonb_agg(line - array['providerId','providerName','productId','serviceId','groupId','financeKey','giftUnitCostCents'] order by position)
      from jsonb_array_elements(f.lines) with ordinality as item(line, position)
    ), '[]'),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('publicMethod', payment->>'publicMethod',
        'receivedOn', payment->>'receivedOn', 'reference', payment->>'reference', 'cents', payment->'cents') order by position)
      from jsonb_array_elements(f.payments) with ordinality as item(payment, position)
    ), '[]')
  )
  from private.luxury_folio_document_links link
  join public.luxury_service_folios f on f.id = link.folio_id
  join public.stores s on s.id = f.store_id
  where link.token = p_token and not f.is_test and s.slug = 'luxury-travel-point' and s.is_active;
$$;
