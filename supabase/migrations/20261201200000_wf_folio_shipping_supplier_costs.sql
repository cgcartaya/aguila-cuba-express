begin;

alter table public.luxury_folio_supplier_costs
  add column applied_shipping_rate_id uuid,
  add column applied_unit_cost_usd numeric(16,6),
  add column applied_quantity numeric,
  drop constraint luxury_folio_supplier_costs_cents_check,
  add constraint luxury_folio_supplier_costs_cents_check check (cents between 0 and 9007199254740991);

-- The billing editor only needs provider options, never their private unit costs.
create function public.get_wf_folio_rate_providers(p_store uuid)
returns table(rate_id uuid, option_id uuid)
language sql stable security definer set search_path='' as $$
  select assignment.rate_id, option.id
  from public.shipping_provider_rate_assignments assignment
  join public.stores store on store.id=assignment.store_id and store.slug='wf-cago'
  join public.shipping_logistics_providers provider on provider.store_id=store.id
    and provider.id=assignment.provider_id
  join public.luxury_folio_options option on option.store_id=store.id
    and option.directory_provider_id=provider.id and option.kind='provider' and option.active
  where store.id=p_store and private.can_access_luxury_folios(p_store)
    and provider.is_active and provider.use_folios and provider.use_shipping;
$$;
revoke all on function public.get_wf_folio_rate_providers(uuid) from public, anon;
grant execute on function public.get_wf_folio_rate_providers(uuid) to authenticated;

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
  supplier_costs jsonb := '[]';
  supplier_cost jsonb;
  supplier_line_key uuid;
  supplier_unit_cost numeric;
  units numeric;
  price numeric;
  cents bigint;
  total bigint;
  eligible bigint;
  reductions bigint;
  rounding bigint;
  invoice_discount record;
  is_wf boolean;
  description text;
  unit text;
  destination text;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  select slug='wf-cago' into is_wf from public.stores where id=p_store;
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
    if exists (select 1 from private.folio_disabled_services
      where store_id=p_store and kind=line->>'kind') then
      raise exception 'Ese servicio está desactivado en Facturación.';
    end if;
    if nullif(line->>'recipientId','') is not null then
      select r.* into recipient from public.shipping_recipients r
      where r.id = (line->>'recipientId')::uuid and r.store_id = p_store and r.is_active;
      if not found then raise exception 'Selecciona un destinatario activo del directorio de Luxury.'; end if;
      destination := concat_ws(' · ', recipient.name, nullif(recipient.address, ''));
    end if;
    if line->>'kind' = 'shipment' then
      select * into service from public.shipping_service_types
        where id = (line->>'serviceId')::uuid and store_id = p_store and is_active and ((not is_wf and code like 'luxury-%') or (is_wf and lower(code) <> 'money' and billing_mode in ('fixed','per_lb')));
      if not found then raise exception 'La modalidad ya no está disponible.'; end if;
      if is_wf and recipient.country_id is null then raise exception 'Selecciona un destinatario con país para cotizar el envío.'; end if;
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
      if is_wf and nullif(line->>'providerId','') is not null then
        select assignment.base_cost_usd into supplier_unit_cost
        from public.shipping_provider_rate_assignments assignment
        join public.luxury_folio_options option on option.store_id=assignment.store_id
          and option.directory_provider_id=assignment.provider_id
        join public.shipping_logistics_providers provider on provider.store_id=assignment.store_id
          and provider.id=assignment.provider_id
        where assignment.store_id=p_store and assignment.rate_id=rate.id
          and option.id=(line->>'providerId')::uuid and option.kind='provider' and option.active
          and provider.is_active and provider.use_folios and provider.use_shipping;
        if supplier_unit_cost is not null then
          supplier_costs := supplier_costs || jsonb_build_array(jsonb_build_object(
            'position', jsonb_array_length(canonical), 'rateId', rate.id,
            'unitCostUsd', supplier_unit_cost, 'quantity', units,
            'cents', round(supplier_unit_cost * units * 100)::bigint
          ));
        end if;
      end if;
      unit := case when service.billing_mode = 'fixed' then case when is_wf then 'unidad' else 'caja' end else 'lb' end;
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
      if not is_wf and service.code like 'luxury-offer-%' then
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
        if not is_wf and line->'serviceDetails'->>'Zona' = 'Lehigh Acres' then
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
    if line->>'kind' = 'remittance' and not is_wf then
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
  for supplier_cost in select value from jsonb_array_elements(supplier_costs) loop
    line := saved.lines->((supplier_cost->>'position')::integer);
    supplier_line_key := (line->>'financeKey')::uuid;
    insert into public.luxury_folio_supplier_costs
      (folio_id,line_key,store_id,provider_id,provider_name,service_kind,cents,applied_shipping_rate_id,applied_unit_cost_usd,applied_quantity)
    values (saved.id,supplier_line_key,p_store,(line->>'providerId')::uuid,line->>'providerName','shipment',
      (supplier_cost->>'cents')::bigint,(supplier_cost->>'rateId')::uuid,
      (supplier_cost->>'unitCostUsd')::numeric,(supplier_cost->>'quantity')::numeric);
    insert into public.luxury_folio_events(store_id,folio_id,action,actor,detail)
      values (p_store,saved.id,'supplier_cost_changed',auth.uid(),jsonb_build_object(
        'lineKey',supplier_line_key,'afterCents',(supplier_cost->>'cents')::bigint,'source','shipping_rate'));
  end loop;
  return saved;
end;
$$;

create function public.get_wf_shipping_folio_finances(p_store uuid,p_from date,p_until date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.can_manage_luxury_folios(p_store)
    or not exists (select 1 from public.stores where id=p_store and slug='wf-cago')
    then raise exception 'Se requiere un administrador de WF Cargo.'; end if;
  if p_from > p_until then raise exception 'El intervalo de fechas no es válido.'; end if;

  with concepts as (
    select line, cost.line_key, cost.cents, coalesce(payments.paid,0) paid,
      coalesce(cost.provider_id::text,line->>'providerId','') provider_id,
      coalesce(cost.provider_name,line->>'providerName','Sin proveedor') provider
    from public.luxury_service_folios f
    cross join lateral jsonb_array_elements(f.lines) line
    left join public.luxury_folio_supplier_costs cost on cost.store_id=f.store_id
      and cost.folio_id=f.id and cost.line_key=(line->>'financeKey')::uuid
    left join lateral (
      select sum(payment.cents) paid from public.luxury_folio_supplier_payments payment
      where payment.store_id=f.store_id and payment.folio_id=f.id and payment.line_key=cost.line_key
    ) payments on true
    where f.store_id=p_store and not f.is_test and f.cancelled_at is null and line->>'kind'='shipment'
      and (p_from is null or f.issued_on>=p_from) and (p_until is null or f.issued_on<=p_until)
  ), totals as (
    select provider_id,max(provider) as provider, sum((line->>'cents')::bigint) billed,
      coalesce(sum(cents),0) costs, sum(paid) paid,
      coalesce(sum(cents-paid),0) due, count(*) filter (where line_key is null) pending
    from concepts group by provider_id
  )
  select coalesce(jsonb_agg(to_jsonb(totals) order by provider,provider_id),'[]') into result from totals;
  return result;
end;
$$;
revoke all on function public.get_wf_shipping_folio_finances(uuid,date,date) from public, anon;
grant execute on function public.get_wf_shipping_folio_finances(uuid,date,date) to authenticated;

commit;
