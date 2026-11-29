alter table public.shipping_rates add column luxury_offer_lb numeric(9,2);
alter table public.shipping_rates add constraint shipping_rates_luxury_offer_weight_check check (
  luxury_offer_lb is null or (luxury_offer_lb > 0 and maximum_weight_lb is not null
    and maximum_weight_lb >= luxury_offer_lb and rate_per_lb > 0 and fixed_fee >= 0)
);

do $$
declare
  tenant uuid;
  cuba uuid;
begin
  select id into tenant from public.stores where slug = 'luxury-travel-point';
  if tenant is null then return; end if;
  select id into strict cuba from public.shipping_countries where store_id=tenant and code='CU';

  insert into public.shipping_service_types(store_id,code,name,billing_mode,is_active,sort_order)
  values
    (tenant,'luxury-sea','MARÍTIMO REGULAR (ASEO/COMIDA/MEDICINA/MISCELÁNEA)','per_lb',true,10),
    (tenant,'luxury-sea-durable','MARÍTIMO REGULAR (DURADERO)','per_lb',true,11),
    (tenant,'luxury-air','AÉREO REGULAR (ASEO/COMIDA/MEDICINA/MISCELÁNEA)','per_lb',true,20),
    (tenant,'luxury-air-durable','AÉREO REGULAR (DURADERO)','per_lb',true,21),
    (tenant,'luxury-gold-12','CAJITA DORADA 12X12X12','fixed',true,30),
    (tenant,'luxury-gold-15','CAJA DORADA 15X15X15','fixed',true,40),
    (tenant,'luxury-gold-22','CAJOTA DORADA 22X22X22','fixed',true,50),
    (tenant,'luxury-offer-sea-55','MARÍTIMO MAYORES DE 55 AÑOS','per_lb',true,60),
    (tenant,'luxury-offer-sea-luxury','MARÍTIMO OFERTA LUXURY ESPECIAL','per_lb',true,61),
    (tenant,'luxury-offer-sea-special','MARÍTIMO OFERTA ESPECIAL','per_lb',true,62),
    (tenant,'luxury-offer-air-luxury','AÉREO OFERTA LUXURY ESPECIAL','per_lb',true,63),
    (tenant,'luxury-offer-air-special','AÉREO OFERTA ESPECIAL','per_lb',true,64)
  on conflict (store_id,code) do update set name=excluded.name, billing_mode=excluded.billing_mode,
    sort_order=excluded.sort_order, is_active=true;

  -- Remove the duplicate placeholder only if it has never been configured with a rate.
  update public.shipping_service_types t set is_active=false
  where t.store_id=tenant and t.code='maritimo-regular' and not exists (
    select 1 from public.shipping_rates r where r.store_id=tenant and r.service_type_id=t.id
  );

  with config(code,transport,per_lb,fee,offer_lb,max_lb) as (values
    ('luxury-sea','sea',1.99,0,null::numeric,null::numeric),
    ('luxury-sea-durable','sea',1.99,0,null,null),
    ('luxury-air','air',3.49,0,null,null),
    ('luxury-air-durable','air',3.49,0,null,null),
    ('luxury-gold-12','sea',0,45,null,null),
    ('luxury-gold-15','sea',0,70,null,null),
    ('luxury-gold-22','sea',0,160,null,null),
    ('luxury-offer-sea-55','sea',1,20,70,100),
    ('luxury-offer-sea-luxury','sea',1,20,70,100),
    ('luxury-offer-sea-special','sea',1,20,70,100),
    ('luxury-offer-air-luxury','air',2.99,20,70,100),
    ('luxury-offer-air-special','air',2.99,20,70,100)
  ), desired as (
    select t.id as service_id,config.* from config join public.shipping_service_types t
      on t.store_id=tenant and t.code=config.code
  ), updated as (
    update public.shipping_rates r set rate_per_lb=d.per_lb,fixed_fee=d.fee,
      luxury_offer_lb=d.offer_lb,maximum_weight_lb=d.max_lb,minimum_weight_lb=0,minimum_charge=0,
      weight_threshold_lb=null,rate_at_or_above_threshold=null,is_active=true
    from desired d where r.store_id=tenant and r.service_type_id=d.service_id
      and r.scope_type='country' and r.country_id=cuba and r.transport_mode=d.transport
    returning r.service_type_id
  )
  insert into public.shipping_rates(store_id,service_type_id,scope_type,country_id,transport_mode,
    rate_per_lb,fixed_fee,minimum_weight_lb,minimum_charge,luxury_offer_lb,maximum_weight_lb,is_active)
  select tenant,d.service_id,'country',cuba,d.transport,d.per_lb,d.fee,0,0,d.offer_lb,d.max_lb,true
  from desired d where not exists (select 1 from updated u where u.service_type_id=d.service_id);
end;
$$;

create function private.quote_luxury_shipping_offer(p_rate public.shipping_rates,p_weight numeric)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  regular_price numeric;
  offer_cents bigint;
  excess_cents bigint;
  handling_cents bigint;
begin
  if p_rate.luxury_offer_lb is null or p_weight is null or p_weight < 0.01
    or p_weight > p_rate.maximum_weight_lb or p_weight <> round(p_weight,2)
    then raise exception 'La oferta admite hasta % lb en total por bulto.',p_rate.maximum_weight_lb; end if;
  select r.rate_per_lb into regular_price from public.shipping_rates r
  join public.shipping_service_types t on t.id=r.service_type_id and t.store_id=r.store_id and t.is_active
  where r.store_id=p_rate.store_id and r.country_id=p_rate.country_id and r.scope_type='country'
    and r.transport_mode=p_rate.transport_mode and r.is_active
    and t.code=case p_rate.transport_mode when 'sea' then 'luxury-sea' when 'air' then 'luxury-air' end
  order by r.priority,r.id limit 1;
  if regular_price is null or regular_price <= 0 then raise exception 'Configura la tarifa regular correspondiente antes de usar la oferta.'; end if;
  offer_cents := round(least(p_weight,p_rate.luxury_offer_lb)*p_rate.rate_per_lb*100);
  excess_cents := round(greatest(p_weight-p_rate.luxury_offer_lb,0)*regular_price*100);
  handling_cents := round(p_rate.fixed_fee*100);
  return jsonb_build_object('returningOffer',true,'offerRate',p_rate.rate_per_lb,'offerLimitLb',p_rate.luxury_offer_lb,
    'offerCents',offer_cents,'additionalCents',excess_cents,'handlingCents',handling_cents,
    'regularRate',regular_price,'cents',offer_cents+excess_cents+handling_cents);
end;
$$;
revoke all on function private.quote_luxury_shipping_offer(public.shipping_rates,numeric) from public, anon, authenticated;

create function private.price_luxury_promotion_shipment()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  promotion public.shipping_service_types;
  rate public.shipping_rates;
  quote jsonb;
begin
  if new.products_only or not new.contains_package or new.package_billing_mode='fees_only' then return new; end if;
  select t.* into promotion from public.shipping_service_types t join public.stores s on s.id=t.store_id
  where t.id=new.service_type_id and t.store_id=new.store_id and t.code like 'luxury-offer-%' and s.slug='luxury-travel-point';
  if not found then return new; end if;
  if tg_op='UPDATE' and row(new.service_type_id,new.country_id,new.weight_lb,new.package_billing_mode,new.contains_package,new.products_only)
    is not distinct from row(old.service_type_id,old.country_id,old.weight_lb,old.package_billing_mode,old.contains_package,old.products_only)
    and old.weight_subtotal > 0 then
    new.weight_subtotal := old.weight_subtotal;
    new.rate_per_lb := old.rate_per_lb;
    return new;
  end if;
  select * into rate from public.shipping_rates where store_id=new.store_id and service_type_id=promotion.id
    and scope_type='country' and country_id=new.country_id and is_active order by priority,id limit 1;
  if not found or not promotion.is_active then raise exception 'La oferta de Luxury no tiene una tarifa activa para este destino.'; end if;
  quote := private.quote_luxury_shipping_offer(rate,new.weight_lb);
  new.rate_per_lb := 0;
  new.weight_subtotal := (quote->>'cents')::numeric/100;
  new.service_type_name := promotion.name;
  return new;
end;
$$;
revoke all on function private.price_luxury_promotion_shipment() from public, anon, authenticated;
create trigger ab_price_luxury_promotion_shipment before insert or update on public.shipments
  for each row execute function private.price_luxury_promotion_shipment();

create or replace function public.write_luxury_service_folio(
  p_id uuid, p_store uuid, p_customer uuid, p_trip uuid, p_lines jsonb, p_total_cents bigint, p_payments jsonb, p_number bigint, p_revision integer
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
  issue_date date := (now() at time zone 'America/New_York')::date;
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
  total bigint := 0;
  description text;
  unit text;
  destination text;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  if p_id is null then raise exception 'Identificador de solicitud inválido.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into saved from public.luxury_service_folios where id = p_id and store_id = p_store for update;
  if p_revision is null then
    if found then return saved; end if;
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
    customer_name := saved.customer_name;
    paid := saved.paid_cents;
    previous_detail := jsonb_build_object('lines', saved.lines, 'totalCents', saved.total_cents, 'tripId', saved.trip_id);
  end if;
  if p_trip is not null and (p_revision is null or p_trip is distinct from saved.trip_id) and not exists (select 1 from public.shipping_trips t
    where t.id = p_trip and t.store_id = p_store and t.deleted_at is null) then
    raise exception 'El viaje no pertenece a Luxury o ya no está disponible.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'Añade al menos un concepto.'; end if;
  if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Añade entre 1 y 100 conceptos.'; end if;

  for line in select value from jsonb_array_elements(p_lines) loop
    destination := null;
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
      total := total + (previous_line->>'cents')::bigint;
      canonical := canonical || jsonb_build_array(previous_line || jsonb_build_object(
        'providerId', nullif(line->>'providerId',''), 'providerName', provider_name));
      continue;
    end if;
    if line->>'recipientId' is not null or line->>'kind' in ('shipment','customs','remittance') then
      select r.* into recipient from public.shipping_recipients r
      where r.id = (line->>'recipientId')::uuid and r.store_id = p_store and r.is_active;
      if not found then raise exception 'Selecciona un destinatario activo del directorio de Luxury.'; end if;
      destination := concat_ws(' · ', recipient.name, nullif(recipient.address, ''));
    end if;
    if line->>'kind' = 'shipment' then
      select * into service from public.shipping_service_types
        where id = (line->>'serviceId')::uuid and store_id = p_store and is_active and code like 'luxury-%';
      if not found then raise exception 'La modalidad ya no está disponible.'; end if;
      select * into rate from public.shipping_rates
        where store_id = p_store and service_type_id = service.id and is_active
          and scope_type = 'country' and country_id = recipient.country_id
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
      or (line->>'kind' = 'discount' and price >= 0)
      or (line->>'kind' <> 'discount' and price < 0)
      or (price = 0 and line->>'kind' not in ('product','pickup'))
      then raise exception 'Importe inválido.'; end if;
    cents := round(units * price * 100);
    if line->>'kind' = 'remittance' then
      remittance_fee_cents := case when price < 100 then 1000 else round(price * 10) end;
      detail := detail || jsonb_build_object('remittanceFeeCents', remittance_fee_cents);
      cents := cents + remittance_fee_cents;
    elsif detail ? 'returningOffer' then
      cents := (offer_quote->>'cents')::bigint;
    end if;
    if cents = 0 and line->>'kind' not in ('product','pickup') then raise exception 'El importe del renglón debe ser de al menos un centavo.'; end if;
    total := total + cents;
    canonical := canonical || jsonb_build_array(jsonb_build_object(
      'kind', line->>'kind', 'description', description, 'destination', destination,
      'providerId', nullif(line->>'providerId',''), 'providerName', provider_name,
      'productId', line->>'productId', 'groupId', line->>'groupId',
      'recipientId', line->>'recipientId', 'serviceId', line->>'serviceId',
      'units', units, 'unit', unit, 'unitPrice', price, 'cents', cents) || detail);
  end loop;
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
      (id, store_id, folio, customer_id, customer_name, trip_id, lines, total_cents, created_by, payments, paid_cents, payment_control)
      values (p_id, p_store, folio_number, p_customer, customer_name, p_trip, canonical, total, auth.uid(), payment_snapshot, paid, true)
      returning * into saved;
    update private.luxury_folio_sequences set next_number = greatest(next_number, folio_number + 1) where store_id = p_store;
    insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
      values (p_store, p_id, 'issued', auth.uid(), jsonb_build_object('totalCents', total, 'payments', payment_snapshot));
  else
    update public.luxury_service_folios set
      trip_id = p_trip, lines = canonical, total_cents = total, revision = revision + 1
      where store_id = p_store and id = p_id returning * into saved;
    insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
      values (p_store, p_id, 'edited', auth.uid(), jsonb_build_object('before', previous_detail, 'after',
        jsonb_build_object('lines', canonical, 'totalCents', total, 'tripId', p_trip)));
  end if;
  return saved;
end;
$$;

