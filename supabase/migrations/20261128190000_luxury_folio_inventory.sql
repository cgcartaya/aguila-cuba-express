create table public.luxury_inventory_movements (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid not null,
  product_name text not null,
  folio_id uuid,
  folio_number bigint,
  kind text not null check (kind in ('sale','correction','cancellation','restock','count')),
  delta integer not null check (delta <> 0),
  stock_after integer not null check (stock_after >= 0),
  reason text,
  request_id uuid,
  request_amount integer,
  actor uuid not null,
  occurred_at timestamptz not null default clock_timestamp()
);
alter table public.luxury_inventory_movements enable row level security;
revoke all on public.luxury_inventory_movements from public, anon, authenticated;
grant select on public.luxury_inventory_movements to authenticated;
create policy luxury_inventory_movements_read on public.luxury_inventory_movements
  for select to authenticated using (private.can_access_luxury_folios(store_id));
create index luxury_inventory_folio_items
  on public.luxury_inventory_movements (store_id, folio_id, product_id) where folio_id is not null;
create index luxury_inventory_product_history
  on public.luxury_inventory_movements (store_id, product_id, id desc);
create unique index luxury_inventory_request
  on public.luxury_inventory_movements (store_id, request_id) where request_id is not null;

create function private.sync_luxury_folio_inventory()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  before_lines jsonb := '[]';
  after_lines jsonb := '[]';
  item record;
  product public.physical_store_products;
  stock_delta integer;
  stock_left integer;
  movement_kind text;
begin
  if new.is_test then return new; end if;
  if tg_op = 'UPDATE' then
    if old.cancelled_at is not null then return new; end if;
    before_lines := old.lines;
  end if;
  if new.cancelled_at is null then after_lines := new.lines; end if;
  movement_kind := case
    when tg_op = 'INSERT' then 'sale'
    when new.cancelled_at is not null then 'cancellation'
    else 'correction'
  end;

  -- Old folios did not reserve stock. Restore at most the units actually deducted since activation.
  for item in
    with quantities as (
      select (line->>'productId')::uuid as product_id, (line->>'units')::numeric::integer as before_units, 0 as after_units
      from jsonb_array_elements(before_lines) line where line->>'kind' = 'product'
      union all
      select (line->>'productId')::uuid, 0, (line->>'units')::numeric::integer
      from jsonb_array_elements(after_lines) line where line->>'kind' = 'product'
    ), changes as (
      select product_id, sum(after_units) - sum(before_units) as ordered_delta
      from quantities group by product_id having sum(after_units) <> sum(before_units)
    )
    select changes.*, coalesce((
      select -sum(m.delta) from public.luxury_inventory_movements m
      where m.store_id = new.store_id and m.folio_id = new.id and m.product_id = changes.product_id
    ), 0) as reserved
    from changes order by product_id
  loop
    stock_delta := item.reserved - greatest(0, item.reserved + item.ordered_delta);
    if stock_delta = 0 then continue; end if;
    select * into product from public.physical_store_products
      where store_id = new.store_id and id = item.product_id for update;
    if not found then raise exception 'El producto físico del folio no existe en esta tienda.'; end if;
    if stock_delta < 0 and not product.is_active then raise exception 'El producto está retirado: %', product.name; end if;
    if product.stock::bigint + stock_delta < 0
      then raise exception 'Existencias insuficientes: % (% disponibles).', product.name, product.stock; end if;
    if product.stock::bigint + stock_delta > 2147483647 then raise exception 'El stock supera el límite permitido.'; end if;
    update public.physical_store_products set stock = stock + stock_delta where id = product.id
      returning stock into stock_left;
    insert into public.luxury_inventory_movements
      (store_id, product_id, product_name, folio_id, folio_number, kind, delta, stock_after, actor)
      values (new.store_id, product.id, product.name, new.id, new.folio, movement_kind, stock_delta, stock_left, auth.uid());
  end loop;
  return new;
end;
$$;
revoke all on function private.sync_luxury_folio_inventory() from public, anon, authenticated;
create trigger sync_luxury_folio_inventory after insert or update of lines, cancelled_at
  on public.luxury_service_folios for each row execute function private.sync_luxury_folio_inventory();

create function public.record_luxury_stock(
  p_store uuid, p_product uuid, p_request uuid, p_kind text, p_amount integer, p_expected integer, p_reason text
)
returns public.luxury_inventory_movements language plpgsql security definer set search_path='' as $$
declare
  product public.physical_store_products;
  result public.luxury_inventory_movements;
  reason text := btrim(p_reason);
  change bigint;
  kind_minimum integer;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  kind_minimum := case p_kind when 'restock' then 1 when 'count' then 0 end;
  if p_request is null or kind_minimum is null or p_amount is null or p_amount < kind_minimum
    or reason is null or length(reason) not between 1 and 250
    then raise exception 'Indica las unidades y el motivo del movimiento.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into result from public.luxury_inventory_movements where store_id = p_store and request_id = p_request;
  if found then
    if result.product_id = p_product and result.kind = p_kind
      and result.request_amount = p_amount and result.reason = reason then return result; end if;
    raise exception 'La solicitud ya se usó para otro movimiento. Vuelve a abrir el producto.';
  end if;
  select * into product from public.physical_store_products
    where id = p_product and store_id = p_store for update;
  if not found then raise exception 'Producto físico no disponible en esta tienda.'; end if;
  if p_kind = 'count' and product.stock is distinct from p_expected
    then raise exception 'El stock cambió. Actualiza las existencias antes de guardar el conteo.'; end if;
  change := case when p_kind = 'restock' then p_amount else p_amount::bigint - product.stock end;
  if change = 0 then raise exception 'El conteo coincide con el stock registrado.'; end if;
  if product.stock + change > 2147483647 then raise exception 'El stock supera el límite permitido.'; end if;
  update public.physical_store_products set stock = stock + change where id = product.id returning stock into product.stock;
  insert into public.luxury_inventory_movements
    (store_id, product_id, product_name, kind, delta, stock_after, reason, request_id, request_amount, actor)
    values (p_store, product.id, product.name, p_kind, change, product.stock, reason, p_request, p_amount, auth.uid())
    returning * into result;
  return result;
end;
$$;
revoke all on function public.record_luxury_stock(uuid,uuid,uuid,text,integer,integer,text) from public, anon;
grant execute on function public.record_luxury_stock(uuid,uuid,uuid,text,integer,integer,text) to authenticated;

-- Catalog metadata still uses the existing RLS. Require the audited RPC for direct Luxury stock changes.
create function private.guard_luxury_physical_stock()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if (tg_op = 'INSERT' and new.stock <> 0 or tg_op = 'UPDATE' and new.stock is distinct from old.stock)
    and exists (select 1 from public.stores where id = new.store_id and slug = 'luxury-travel-point')
    then raise exception 'Registra la reposición o el conteo desde el historial de inventario.'; end if;
  return new;
end;
$$;
revoke all on function private.guard_luxury_physical_stock() from public, anon, authenticated;
create trigger guard_luxury_physical_stock before insert or update of stock on public.physical_store_products
  for each row execute function private.guard_luxury_physical_stock();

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
  offer_price numeric;
  offer_cents bigint;
  additional_cents bigint;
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
        'cargoType', case when service.code in ('luxury-sea','luxury-air') and line->>'cargoType' in ('general','durable')
          then line->>'cargoType' end
      ));
      if coalesce((line->>'returningOffer')::boolean, false) then
        if service.billing_mode <> 'per_lb' or service.code not in ('luxury-sea','luxury-air') or units > 100
          then raise exception 'La oferta por bulto admite hasta 100 lb en marítimo o aéreo.'; end if;
        offer_price := case service.code when 'luxury-sea' then 1.00 else 2.99 end;
        price := case service.code when 'luxury-sea' then 1.99 else 3.49 end;
        offer_cents := round(least(units, 70) * offer_price * 100);
        additional_cents := round(greatest(units - 70, 0) * price * 100);
        detail := detail || jsonb_build_object('returningOffer', true, 'offerRate', offer_price,
          'offerCents', offer_cents, 'additionalCents', additional_cents, 'handlingCents', 2000);
        description := description || ' · Oferta para clientes recurrentes';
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
      cents := offer_cents + additional_cents + 2000;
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

