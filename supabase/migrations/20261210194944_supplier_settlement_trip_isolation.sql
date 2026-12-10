begin;

alter table public.shipping_trips
  drop constraint shipping_trips_transport_mode_check,
  add constraint shipping_trips_transport_mode_check
    check (transport_mode in ('air', 'sea', 'express', 'ground', 'mixed', 'other'));

alter table public.folio_supplier_tariffs
  drop constraint folio_supplier_tariffs_category_check,
  add constraint folio_supplier_tariffs_category_check
    check (category in ('air_misc', 'air_durable', 'air_electronics', 'sea', 'express', 'ground', 'other'));

create function private.folio_service_mode(p_store uuid, p_line jsonb)
returns text language sql stable set search_path = '' as $$
  select case
    when nullif(p_line->>'electronicsType', '') is not null then 'air'
    when destination_rate.mode is not null then destination_rate.mode
    when rates.mode_count = 1 then rates.mode
    when rates.mode_count > 1 then null
    when service.code ~ '(^|-)sea($|-)|^luxury-gold-|^maritimo($|-)' then 'sea'
    when service.code ~ '(^|-)air($|-)|^aereo($|-)' then 'air'
    when service.code ~ '(^|-)express($|-)' then 'express'
  end
  from (select 1) seed
  left join public.shipping_service_types service
    on service.store_id = p_store and service.id = case
      when p_line->>'serviceId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then (p_line->>'serviceId')::uuid end
  left join public.shipping_recipients recipient on recipient.store_id = p_store
    and recipient.id = case when p_line->>'recipientId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then (p_line->>'recipientId')::uuid end
  left join lateral (
    select r.transport_mode as mode from public.shipping_rates r
    where r.store_id = p_store and r.service_type_id = service.id and r.is_active
      and r.scope_type = 'country' and r.country_id = recipient.country_id
    order by r.priority, r.id limit 1
  ) destination_rate on true
  cross join lateral (
    select count(distinct r.transport_mode) as mode_count, min(r.transport_mode) as mode
    from public.shipping_rates r
    where r.store_id = p_store and r.service_type_id = service.id and r.is_active
  ) rates;
$$;
revoke all on function private.folio_service_mode(uuid, jsonb) from public, anon, authenticated;

create function private.folio_trip_mode_matches(p_service_mode text, p_trip_mode text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_service_mode = p_trip_mode
    or (p_trip_mode = 'mixed' and p_service_mode in ('air', 'sea', 'express', 'ground', 'other')), false);
$$;
revoke all on function private.folio_trip_mode_matches(text, text) from public, anon, authenticated;


-- Las asignaciones de bultos y los pagos toman el mismo bloqueo por agencia.
create function private.guard_supplier_shipment_trip()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  invoice public.luxury_service_folios;
  line jsonb;
  trip_mode text;
  service_mode text;
begin
  if tg_op = 'UPDATE' and row(new.trip_id, new.store_id, new.service_type_id,
      new.billing_folio_id, new.billing_line_key, new.deleted_at)
    is not distinct from row(old.trip_id, old.store_id, old.service_type_id,
      old.billing_folio_id, old.billing_line_key, old.deleted_at) then
    return new;
  end if;

  if new.billing_folio_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.store_id::text, 0));
    select * into invoice from public.luxury_service_folios f
      where f.id = new.billing_folio_id and f.store_id = new.store_id;
    select value into line from jsonb_array_elements(invoice.lines)
      where value->>'kind' = 'shipment' and value->>'financeKey' = new.billing_line_key::text;
    if tg_op = 'UPDATE' and new.trip_id is distinct from old.trip_id and (
      exists (select 1 from public.folio_supplier_settlement_lines sl where sl.store_id = old.store_id
        and sl.folio_id = old.billing_folio_id and sl.line_key = old.billing_line_key)
      or exists (select 1 from public.luxury_folio_supplier_payments p where p.store_id = old.store_id
        and p.folio_id = old.billing_folio_id and p.line_key = old.billing_line_key)
    ) then
      raise exception 'El folio % tiene un pago a proveedor registrado para este envío. Revisa la liquidación en Finanzas.', invoice.folio;
    end if;
    if line is null and new.deleted_at is null then
      raise exception 'El bulto debe pertenecer a una línea de envío de la misma agencia.';
    end if;
    service_mode := private.folio_service_mode(new.store_id, line);
  elsif new.service_type_id is not null and new.contains_package then
    service_mode := private.folio_service_mode(new.store_id,
      jsonb_build_object('serviceId', new.service_type_id, 'recipientId', new.recipient_id));
    -- Los paquetes externos a Facturación pueden pertenecer a catálogos sin modalidad.
    if service_mode is null then return new; end if;
    perform pg_advisory_xact_lock(hashtextextended(new.store_id::text, 0));
  else
    return new;
  end if;

  if new.trip_id is null or new.deleted_at is not null then return new; end if;
  select t.transport_mode into trip_mode from public.shipping_trips t
    where t.store_id = new.store_id and t.id = new.trip_id and t.deleted_at is null;
  if not private.folio_trip_mode_matches(service_mode, trip_mode) then
    raise exception 'El servicio del bulto (folio %) requiere una modalidad compatible con el viaje. Servicio: %, viaje: %.',
      coalesce(invoice.folio::text, 'sin folio'), coalesce(service_mode, 'sin modalidad'), coalesce(trip_mode, 'no disponible');
  end if;
  return new;
end;
$$;
revoke all on function private.guard_supplier_shipment_trip() from public, anon, authenticated;
create trigger aac_guard_supplier_shipment_trip
  before insert or update of trip_id, store_id, service_type_id, billing_folio_id, billing_line_key, deleted_at
  on public.shipments for each row execute function private.guard_supplier_shipment_trip();

-- El RPC de Envíos toma el bloqueo antes de actualizar las filas de bultos.
CREATE OR REPLACE FUNCTION public.move_shipments_to_trip_v21(p_store_id uuid, p_shipment_ids text[], p_trip_id uuid)
 RETURNS SETOF shipments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_trip_store uuid;
  v_origin_trip uuid;
  v_origin_trips uuid[];
begin
  if not public.has_store_access(p_store_id) then
    raise exception 'No tienes acceso a esta empresa.';
  end if;

  if coalesce(array_length(p_shipment_ids, 1), 0) = 0 then
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_store_id::text, 0));

  select store_id
  into v_trip_store
  from public.shipping_trips
  where id = p_trip_id
    and deleted_at is null
    and is_active = true;

  if v_trip_store is null or v_trip_store <> p_store_id then
    raise exception 'El viaje no existe, está cerrado o pertenece a otra tienda.';
  end if;

  if exists (
    select 1
    from unnest(p_shipment_ids) requested(id)
    left join public.shipments s
      on s.id = requested.id
     and s.store_id = p_store_id
     and s.deleted_at is null
    where s.id is null
  ) then
    raise exception 'Uno de los envíos no existe, está eliminado o pertenece a otra tienda.';
  end if;

  select array_agg(distinct trip_id) filter (where trip_id is not null)
  into v_origin_trips
  from public.shipments
  where store_id = p_store_id
    and id = any(p_shipment_ids);

  -- El trigger asigna trip_order al final del viaje destino.
  update public.shipments
  set trip_id = p_trip_id,
      trip_order = null,
      updated_by = auth.uid(),
      updated_at = now()
  where store_id = p_store_id
    and id = any(p_shipment_ids)
    and deleted_at is null;

  if v_origin_trips is not null then
    foreach v_origin_trip in array v_origin_trips loop
      perform public.normalize_shipping_trip_orders(p_store_id, v_origin_trip);
    end loop;
  end if;

  perform public.normalize_shipping_trip_orders(p_store_id, p_trip_id);

  return query
  select *
  from public.shipments
  where store_id = p_store_id
    and id = any(p_shipment_ids)
  order by trip_order;
end;
$function$;

revoke all on function public.move_shipments_to_trip_v21(uuid, text[], uuid) from public, anon;
grant execute on function public.move_shipments_to_trip_v21(uuid, text[], uuid) to authenticated, service_role;

-- El viaje de cabecera sigue siendo válido para folios que nunca generaron bultos.
-- Los bultos existentes conservan su asignación individual en las ediciones.
create function private.guard_folio_service_trip()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  line jsonb;
  old_line jsonb;
  shipment public.shipments;
  tracks boolean;
  mode text;
  target_trip uuid;
begin
  if new.is_test or new.cancelled_at is not null then return new; end if;
  select coalesce(b.create_shipments and (b.shipments_since is null or new.created_at >= b.shipments_since), false)
    into tracks from public.billing_module_settings b where b.store_id = new.store_id;

  for line in select value from jsonb_array_elements(new.lines) where value->>'kind' = 'shipment' loop
    select * into shipment from public.shipments s where s.store_id = new.store_id
      and s.billing_folio_id = new.id and s.billing_line_key = (line->>'financeKey')::uuid;
    old_line := null;
    if tg_op = 'UPDATE' then
      select value into old_line from jsonb_array_elements(old.lines)
        where value->>'financeKey' = line->>'financeKey';
    end if;

    if shipment.id is not null then
      if old_line is not null and row(old_line->>'serviceId', old_line->>'electronicsType')
        is not distinct from row(line->>'serviceId', line->>'electronicsType') then continue; end if;
      target_trip := shipment.trip_id;
    elsif coalesce(tracks, false) then
      continue;
    else
      if tg_op = 'UPDATE' and old.trip_id is not distinct from new.trip_id
        and old_line is not null and row(old_line->>'serviceId', old_line->>'electronicsType')
        is not distinct from row(line->>'serviceId', line->>'electronicsType') then continue; end if;
      target_trip := new.trip_id;
    end if;

    if target_trip is null then continue; end if;
    mode := private.folio_service_mode(new.store_id, line);
    if mode is null or not exists (select 1 from public.shipping_trips t
      where t.store_id = new.store_id and t.id = target_trip and t.deleted_at is null
        and private.folio_trip_mode_matches(mode, t.transport_mode)) then
      raise exception 'El folio % contiene un servicio incompatible con el viaje seleccionado. Revisa la asignación del envío.', new.folio;
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function private.guard_folio_service_trip() from public, anon, authenticated;
create trigger zz_guard_folio_service_trip
  before insert or update of lines, trip_id on public.luxury_service_folios
  for each row execute function private.guard_folio_service_trip();

create function private.guard_supplier_trip_mode()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.store_id::text, 0));
  if old.transport_mode is not distinct from new.transport_mode then return new; end if;
  if exists (select 1 from public.shipments s
    where s.store_id = old.store_id and s.trip_id = old.id and s.deleted_at is null and s.contains_package)
    or exists (select 1 from public.luxury_service_folios f
      where f.store_id = old.store_id and f.trip_id = old.id and f.cancelled_at is null and not f.is_test)
    or exists (select 1 from public.folio_supplier_settlements s where s.store_id = old.store_id and s.trip_id = old.id)
  then
    raise exception 'El viaje tiene envíos, folios o liquidaciones. Corrige las asignaciones antes de cambiar la modalidad.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_supplier_trip_mode() from public, anon, authenticated;
create trigger zz_guard_supplier_trip_mode
  before update of transport_mode, deleted_at on public.shipping_trips for each row
  when (old.transport_mode is distinct from new.transport_mode or old.deleted_at is distinct from new.deleted_at)
  execute function private.guard_supplier_trip_mode();

CREATE OR REPLACE FUNCTION private.sync_billing_folio_operations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  settings public.billing_module_settings;
  item record;
  line jsonb;
  line_key uuid;
  line_cents bigint;
  alloc bigint;
  remaining bigint;
  shipment public.shipments;
  recipient public.shipping_recipients;
  place text;
  trip uuid;
  trip_mode text;
  service_mode text;
  new_id text;
  price numeric;
  paid numeric;
  reopened boolean := tg_op = 'UPDATE' and old.cancelled_at is not null and new.cancelled_at is null;
begin
  if new.is_test or private.billing_profile(new.store_id) is null then return new; end if;

  if new.cancelled_at is null then
    insert into public.shipping_platform_charges (shipment_id, store_id, tracking_code, operation_type, amount)
    select 'folio:' || new.id, new.store_id, 'FOLIO-' || lpad(new.folio::text, 6, '0'), 'billing', b.fee_per_folio
    from public.billing_module_settings b
    where b.store_id = new.store_id and b.fee_per_folio > 0 and b.fee_since is not null and new.created_at >= b.fee_since
    on conflict (shipment_id) do nothing;
  end if;

  select * into settings from public.billing_module_settings where store_id = new.store_id;
  if not coalesce(settings.create_shipments, false) or new.created_at < settings.shipments_since then return new; end if;

  perform set_config('app.billing_folio_sync', 'on', true);

  select new.paid_cents + coalesce(sum(-(l.value->>'cents')::bigint) filter (where (l.value->>'cents')::bigint < 0), 0)
  into remaining from jsonb_array_elements(new.lines) l;
  select t.id, t.transport_mode into trip, trip_mode from public.shipping_trips t
    where t.id = new.trip_id and t.store_id = new.store_id and t.deleted_at is null and t.is_active;

  for item in select value, ordinality from jsonb_array_elements(new.lines) with ordinality loop
    line := item.value;
    line_cents := greatest(coalesce((line->>'cents')::bigint, 0), 0);
    alloc := least(line_cents, greatest(remaining, 0));
    remaining := remaining - alloc;
    if line->>'kind' <> 'shipment' or not line ? 'financeKey' then continue; end if;
    line_key := (line->>'financeKey')::uuid;
    select * into shipment from public.shipments where store_id = new.store_id and billing_folio_id = new.id and billing_line_key = line_key;

    if new.cancelled_at is not null then
      if found and shipment.deleted_at is null then
        update public.shipments set deleted_at = now(), deleted_by = auth.uid(), updated_by = auth.uid() where id = shipment.id;
      end if;
      continue;
    end if;

    service_mode := private.folio_service_mode(new.store_id, line);
    price := round(line_cents / 100.0, 2);
    paid := round(alloc / 100.0, 2);
    if found then
      update public.shipments set
        service_price = price, weight_subtotal = price, amount_paid = paid,
        weight_lb = case when line->>'unit' = 'lb' then (line->>'units')::numeric else coalesce((line->>'boxWeightLb')::numeric, 0) end,
        rate_per_lb = case when line->>'unit' = 'lb' then coalesce((line->>'unitPrice')::numeric, 0) else 0 end, balance_due = price - paid,
        payment_status = case when paid >= price and price > 0 then 'paid' when paid > 0 then 'partial' else 'pending' end,
        deleted_at = case when reopened then null else deleted_at end,
        trip_id = case
          when reopened and not exists (select 1 from public.shipping_trips t where t.id = shipment.trip_id
            and t.store_id = new.store_id and t.deleted_at is null and t.is_active)
            then case when private.folio_trip_mode_matches(service_mode, trip_mode) then trip end
          when tg_op = 'UPDATE' and new.trip_id is distinct from old.trip_id
            and (shipment.trip_id is null or shipment.trip_id = old.trip_id)
            and (new.trip_id is null or private.folio_trip_mode_matches(service_mode, trip_mode)) then trip
          else trip_id end,
        updated_by = auth.uid()
      where id = shipment.id;
      continue;
    end if;

    recipient := null;
    if nullif(line->>'recipientId', '') is not null then
      select * into recipient from public.shipping_recipients
        where id = (line->>'recipientId')::uuid and store_id = new.store_id;
    end if;
    select coalesce(m.name, p.name) into place
    from (select 1) one
    left join public.shipping_municipalities m on m.id = recipient.municipality_id
    left join public.shipping_provinces p on p.id = recipient.province_id;
    new_id := gen_random_uuid()::text;
    insert into public.shipments (
      id, store_id, tracking_code, trip_id, location, country_id, province_id, municipality_id,
      service_type_name, customer_id, recipient_id, notes, status, public_tracking_enabled,
      contains_package, contains_money, package_billing_mode, weight_lb, rate_per_lb, weight_subtotal,
      service_price, amount_paid, balance_due, payment_status, created_date, created_by, updated_by,
      billing_folio_id, billing_line_key
    ) values (
      new_id, new.store_id, 'ACE-' || upper(left(replace(new_id, '-', ''), 8)),
      case when private.folio_trip_mode_matches(service_mode, trip_mode) then trip end,
      coalesce(place, nullif(line->>'destination', ''), 'Facturación'),
      recipient.country_id, recipient.province_id, recipient.municipality_id,
      left(coalesce(nullif(line->>'description', ''), 'Envío'), 200), new.customer_id, recipient.id,
      'Facturado en el folio ' || lpad(new.folio::text, 6, '0'), 'preparing', true,
      true, false, 'weight',
      case when line->>'unit' = 'lb' then (line->>'units')::numeric else coalesce((line->>'boxWeightLb')::numeric, 0) end,
      case when line->>'unit' = 'lb' then coalesce((line->>'unitPrice')::numeric, 0) else 0 end,
      price, price, paid, price - paid,
      case when paid >= price and price > 0 then 'paid' when paid > 0 then 'partial' else 'pending' end,
      now()::text, auth.uid(), auth.uid(), new.id, line_key
    );
  end loop;

  if new.cancelled_at is null then
    update public.shipments s set deleted_at = now(), deleted_by = auth.uid(), updated_by = auth.uid()
    where s.store_id = new.store_id and s.billing_folio_id = new.id and s.deleted_at is null and not exists (
      select 1 from jsonb_array_elements(new.lines) l
      where l.value->>'kind' = 'shipment' and l.value->>'financeKey' = s.billing_line_key::text);
  end if;

  perform set_config('app.billing_folio_sync', 'off', true);
  return new;
end $function$;

create or replace function private.folio_supplier_statement(p_store uuid, p_trip uuid, p_provider uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with selected_trip as (
    select t.id, t.transport_mode from public.shipping_trips t
    where t.store_id = p_store and t.id = p_trip and t.deleted_at is null
  ), tariffs as (
    select * from public.folio_supplier_tariffs t
    where t.store_id = p_store and t.provider_id = p_provider and t.active
  ), folios as (
    select f.*, coalesce(b.create_shipments and (b.shipments_since is null or f.created_at >= b.shipments_since), false) as tracks
    from public.luxury_service_folios f
    left join public.billing_module_settings b on b.store_id = f.store_id
    where f.store_id = p_store and not f.is_test and f.cancelled_at is null
      and (f.trip_id = p_trip or exists (
        select 1 from public.shipments sh
        where sh.store_id = f.store_id and sh.billing_folio_id = f.id and sh.trip_id = p_trip))
  ), items as (
    select f.id as folio_id, f.folio, f.customer_name, f.recipient_contacts, f.trip_id as header_trip,
      f.tracks, l.value as line
    from folios f cross join lateral jsonb_array_elements(f.lines) l
  ), shipments as (
    select i.*, (i.line->>'financeKey')::uuid as line_key, st.code as service_code,
      sh.package_number,
      case when sh.id is null and not i.tracks then i.header_trip else sh.trip_id end as assigned_trip,
      sh.deleted_at,
      private.folio_service_mode(p_store, i.line) as service_mode,
      coalesce(pr.name, i.recipient_contacts->(i.line->>'recipientId')->>'province') as province,
      not exists (select 1 from public.folio_supplier_settlement_lines sl
        where sl.store_id = p_store and sl.folio_id = i.folio_id
          and sl.line_key = (i.line->>'financeKey')::uuid) as pending
    from items i
    left join public.shipments sh on sh.store_id = p_store and sh.billing_folio_id = i.folio_id
      and sh.billing_line_key = (i.line->>'financeKey')::uuid
    left join public.shipping_service_types st
      on st.id = case when i.line->>'serviceId' ~ '^[0-9a-f-]{36}$' then (i.line->>'serviceId')::uuid end
      and st.store_id = p_store
    left join public.shipping_recipients r
      on r.id = case when i.line->>'recipientId' ~ '^[0-9a-f-]{36}$' then (i.line->>'recipientId')::uuid end
      and r.store_id = p_store
    left join public.shipping_provinces pr on pr.id = r.province_id
    where i.line->>'kind' = 'shipment' and i.line ? 'financeKey'
  ), classified as (
    select s.*,
      case
        when s.line ? 'electronicsType' then 'air_electronics'
        when s.service_mode = 'air' then
          case when s.line->>'cargoType' = 'durable' then 'air_durable' else 'air_misc' end
        else s.service_mode
      end as category,
      case when s.line ? 'electronicsType' then 'electronics'
        when s.line->>'unit' = 'lb' then 'lb' else 'box' end as basis,
      case when private.folio_text_key(s.province) in ('la habana', 'habana', 'ciudad de la habana', 'artemisa', 'mayabeque')
        then 'havana' when s.province is not null then 'provinces' end as zone,
      coalesce((s.line->>'units')::numeric, 0) as units,
      (s.line->>'boxWeightLb')::numeric as box_weight
    from shipments s
  ), scoped as (
    select c.*, case
      when c.deleted_at is not null then 'El bulto está eliminado'
      when c.assigned_trip is null then 'El envío aún no tiene un bulto asignado a un viaje'
      when c.service_mode is null then 'El servicio no tiene una modalidad de transporte inequívoca'
      when not private.folio_trip_mode_matches(c.service_mode, t.transport_mode) then 'El servicio es incompatible con la modalidad del viaje'
    end as problem
    from classified c cross join selected_trip t
    where c.line->>'providerId' = p_provider::text
      and (c.assigned_trip = t.id or (c.assigned_trip is null and c.header_trip = t.id))
  ), eligible as (
    select * from scoped where problem is null
  ), base_charges as (
    select c.folio_id, c.line_key, c.category, t.id as tariff_id, t.label, t.price_cents, t.sort,
      case when c.basis = 'lb' then c.units when c.basis = 'box' then c.units else 1 end as qty
    from eligible c
    join lateral (
      select t.* from tariffs t
      where t.category = c.category and t.charge = c.basis
        and (c.basis <> 'lb' or t.zone in (coalesce(c.zone, 'none'), 'any')
          -- Sin provincia: vale si el proveedor cobra lo mismo en todos los destinos.
          or (c.zone is null and not exists (select 1 from tariffs t2
            where t2.category = c.category and t2.charge = 'lb' and t2.price_cents <> t.price_cents)))
        and (c.basis <> 'box' or t.service_code = c.service_code)
        and (c.basis <> 'electronics' or t.electronics_type = c.line->>'electronicsType')
      order by case when t.zone = 'any' then 1 else 0 end, t.sort, t.id
      limit 1
    ) t on true
    where c.category is not null
  ), customs_links as (
    -- Un adicional de un grupo de cajas se cobra una sola vez. Si el grupo cruza
    -- asignaciones, hace falta corregir la asociación antes de poder liquidarlo.
    select i.folio_id, i.folio, i.line, links.line_keys, links.assignment_count, links.has_unassigned,
      exists (select 1 from public.luxury_folio_supplier_costs co where co.store_id = p_store
        and co.folio_id = i.folio_id and co.line_key::text = i.line->>'financeKey') as has_cost
    from items i
    cross join lateral (
      select array_agg(c.line_key order by c.pending, c.line_key) as line_keys,
        count(distinct (c.assigned_trip, c.line->>'providerId', c.category)) as assignment_count,
        bool_or(c.assigned_trip is null or c.deleted_at is not null or c.category is null) as has_unassigned
      from classified c
      where c.folio_id = i.folio_id and c.line->>'groupId' = i.line->>'groupId'
        and (nullif(i.line->>'recipientId', '') is null or c.line->>'recipientId' = i.line->>'recipientId')
    ) links
    where i.line->>'kind' = 'customs' and nullif(i.line->>'groupId', '') is not null
  ), customs as (
    select c.folio_id, c.line_key, c.category, a.line->>'description' as description,
      coalesce((regexp_match(a.line->>'description', '·\s*(\d{1,3})\s'))[1]::integer, 1) as qty
    from eligible c
    join customs_links a on a.folio_id = c.folio_id and a.line_keys[1] = c.line_key
    where not a.has_cost and a.assignment_count = 1 and not a.has_unassigned
      and (nullif(a.line->>'providerId', '') is null or a.line->>'providerId' = p_provider::text)
  ), customs_charges as (
    select cu.folio_id, cu.line_key, cu.category, t.id as tariff_id, t.label, t.price_cents, t.sort, cu.qty::numeric as qty
    from customs cu
    join lateral (
      select t.* from tariffs t
      where t.charge = 'customs' and t.category = cu.category
        and exists (select 1 from unnest(string_to_array(t.keywords, ',')) k
          where btrim(k) <> '' and private.folio_text_key(cu.description) like '%' || private.folio_text_key(btrim(k)) || '%')
      order by t.sort, t.id limit 1
    ) t on true
  ), charges as (
    select *, round(qty * price_cents)::bigint as cents from base_charges
    union all
    select *, round(qty * price_cents)::bigint from customs_charges
  ), costs as (
    select c.folio_id, c.line_key, c.cents,
      coalesce((select sum(p.cents) from public.luxury_folio_supplier_payments p
        where p.store_id = p_store and p.folio_id = c.folio_id and p.line_key = c.line_key), 0) as paid
    from public.luxury_folio_supplier_costs c where c.store_id = p_store
  ), lines as (
    select c.*, coalesce(ch.cents, 0) as computed,
      coalesce(co.cents, 0) as registered, co.cents is not null as has_cost, coalesce(co.paid, 0) as paid,
      exists (select 1 from base_charges b where b.folio_id = c.folio_id and b.line_key = c.line_key) as has_tariff,
      case when c.basis = 'lb' then c.units else coalesce(c.box_weight, 0) end as weight,
      case when c.basis = 'box' then greatest(1, floor(c.units)::integer) else 1 end as pieces,
      array_remove(array[
        case when exists (select 1 from customs_links a where a.folio_id = c.folio_id
          and c.line_key = any(a.line_keys) and not a.has_cost
          and (a.assignment_count > 1 or a.has_unassigned)
          and (nullif(a.line->>'providerId', '') is null or a.line->>'providerId' = p_provider::text))
          then 'El adicional aduanal está asociado a envíos con asignaciones diferentes' end,
        case when c.category is not null and not exists (select 1 from base_charges b
          where b.folio_id = c.folio_id and b.line_key = c.line_key)
          then case when c.basis = 'lb' and c.zone is null then 'El destinatario no tiene provincia'
            else 'Falta la tarifa del proveedor para este envío' end end
      ], null) as blocking,
      array_remove(array[
        case when c.basis in ('box', 'electronics') and c.box_weight is null then 'Falta el peso real' end,
        case when c.line->>'gift' = 'true' then 'Obsequio: se paga igual al proveedor' end,
        case when c.basis = 'lb' and c.zone is null and exists (select 1 from base_charges b
          where b.folio_id = c.folio_id and b.line_key = c.line_key)
          then 'Sin provincia: se usó la tarifa única del proveedor' end
      ], null) as warnings
    from eligible c
    left join (select folio_id, line_key, sum(cents) as cents from charges group by 1, 2) ch
      on ch.folio_id = c.folio_id and ch.line_key = c.line_key
    left join costs co on co.folio_id = c.folio_id and co.line_key = c.line_key
    where c.pending
  ), cat_groups as (
    select l.category, sum(l.pieces) as pieces, sum(l.weight) as weight
    from lines l where l.category is not null group by l.category
  ), tariff_rows as (
    select ch.category, ch.label, ch.price_cents, min(ch.sort) as sort, sum(ch.qty) as qty, sum(ch.cents) as cents
    from charges ch join lines l on l.folio_id = ch.folio_id and l.line_key = ch.line_key
    group by ch.category, ch.label, ch.price_cents
  )
  select jsonb_build_object(
    'transportMode', (select transport_mode from selected_trip),
    'pieces', coalesce((select sum(l.pieces) from lines l), 0),
    'weightLb', coalesce((select round(sum(l.weight), 2) from lines l), 0),
    'pendingCents', coalesce((select sum(greatest(l.computed - l.paid, 0)) from lines l), 0),
    'inconsistencies', coalesce((select jsonb_agg(jsonb_build_object(
      'folio', c.folio, 'lineKey', c.line_key, 'description', c.line->>'description',
      'packageNumber', c.package_number, 'serviceMode', c.service_mode,
      'message', c.problem, 'settled', not c.pending) order by c.folio, c.line_key)
      from scoped c where c.problem is not null), '[]'),
    'groups', coalesce((select jsonb_agg(jsonb_build_object(
        'category', g.category, 'pieces', g.pieces, 'weightLb', round(g.weight, 2),
        'missingWeight', (select count(*) from lines l where l.category = g.category
          and l.basis in ('box', 'electronics') and l.box_weight is null),
        'rows', coalesce((select jsonb_agg(jsonb_build_object('label', r.label, 'quantity', r.qty,
            'priceCents', r.price_cents, 'cents', r.cents) order by r.sort, r.label)
          from tariff_rows r where r.category = g.category), '[]'),
        'cents', coalesce((select sum(r.cents) from tariff_rows r where r.category = g.category), 0))
      order by array_position(array['air_misc','air_durable','air_electronics','sea','express','ground','other'], g.category))
      from cat_groups g), '[]'),
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'folioId', l.folio_id, 'folio', l.folio, 'lineKey', l.line_key, 'customer', l.customer_name,
        'description', l.line->>'description', 'destination', l.line->>'destination', 'province', l.province,
        'category', l.category, 'packageNumber', l.package_number, 'zone', l.zone, 'weightLb', l.weight, 'pieces', l.pieces,
        'computedCents', l.computed, 'targetCents', greatest(l.computed, l.paid),
        'registeredCents', case when l.has_cost then l.registered end, 'paidCents', l.paid,
        'gift', l.line->>'gift' = 'true', 'blocking', to_jsonb(l.blocking), 'warnings', to_jsonb(l.warnings))
      order by l.folio, l.line->>'description') from lines l), '[]'),
    'computedCents', coalesce((select sum(greatest(l.computed, l.paid)) from lines l), 0),
    'tariffCents', coalesce((select sum(l.computed) from lines l), 0),
    'previouslyPaidCents', coalesce((select sum(l.paid) from lines l), 0),
    'blockingCount', (select count(*) from lines l where cardinality(l.blocking) > 0)
      + (select count(*) from scoped c where c.pending and c.problem is not null),
    'customsWithOwnCost', coalesce((select jsonb_agg(jsonb_build_object('folio', a.folio, 'description', a.line->>'description'))
      from customs_links a where a.has_cost
        and exists (select 1 from lines l where l.folio_id = a.folio_id and l.line_key = any(a.line_keys))), '[]'),
    'settlements', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'paidOn', s.paid_on, 'method', s.method, 'reference', s.reference,
        'computedCents', s.computed_cents, 'invoiceCents', s.invoice_cents, 'noteCents', s.note_cents,
        'paidCents', s.paid_cents, 'noteReason', s.note_reason, 'recordedAt', s.recorded_at,
        'lineCount', (select count(*) from public.folio_supplier_settlement_lines sl where sl.settlement_id = s.id and sl.store_id = s.store_id),
        'folios', coalesce((select jsonb_agg(f.folio order by f.folio) from (
          select distinct (l->>'folio')::bigint as folio
          from jsonb_array_elements(s.statement->'lines') l where l ? 'folio'
        ) f), '[]'))
      order by s.recorded_at desc)
      from public.folio_supplier_settlements s
      where s.store_id = p_store and s.trip_id = p_trip and s.provider_id = p_provider), '[]')
  );
$$;

create or replace function public.get_folio_supplier_statement(p_store uuid, p_trip uuid, p_provider uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if not exists (select 1 from public.shipping_trips where id = p_trip and store_id = p_store and deleted_at is null)
    then raise exception 'El viaje no pertenece a la agencia o está eliminado.'; end if;
  if not exists (select 1 from public.luxury_folio_options where id = p_provider and store_id = p_store and kind = 'provider')
    then raise exception 'El proveedor no pertenece a la agencia.'; end if;
  return private.folio_supplier_statement(p_store, p_trip, p_provider);
end;
$$;

CREATE OR REPLACE FUNCTION public.apply_folio_supplier_settlement(p_store uuid, p_trip uuid, p_provider uuid, p_id uuid, p_expected_cents bigint, p_invoice_cents bigint, p_on date, p_method text, p_reference text, p_note_reason text)
 RETURNS folio_supplier_settlements
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  saved public.folio_supplier_settlements;
  v_statement jsonb;
  provider public.luxury_folio_options;
  trip public.shipping_trips;
  item jsonb;
  invoice public.luxury_service_folios;
  computed bigint;
  previously_paid bigint;
  target bigint;
  paid bigint;
  previous bigint;
  to_pay bigint;
  reference_text text;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if p_id is null then raise exception 'La liquidación requiere un identificador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into saved from public.folio_supplier_settlements where id = p_id and store_id = p_store;
  if found then
    if saved.trip_id is distinct from p_trip or saved.provider_id is distinct from p_provider then
      raise exception 'El identificador pertenece a otra liquidación.';
    end if;
    return saved;
  end if;
  select * into trip from public.shipping_trips where id = p_trip and store_id = p_store and deleted_at is null;
  if not found then raise exception 'El viaje no pertenece a la agencia.'; end if;
  select * into provider from public.luxury_folio_options where id = p_provider and store_id = p_store and kind = 'provider';
  if not found then raise exception 'Selecciona un proveedor.'; end if;
  v_statement := private.folio_supplier_statement(p_store, p_trip, p_provider);
  if (v_statement->>'blockingCount')::integer > 0 then
    raise exception 'Hay envíos con asignaciones, cargos o tarifas pendientes de corregir. Revisa el resumen antes de aplicar el pago.';
  end if;
  if jsonb_array_length(v_statement->'lines') = 0 then raise exception 'No hay envíos pendientes de liquidar en este viaje.'; end if;
  computed := (v_statement->>'computedCents')::bigint;
  previously_paid := (v_statement->>'previouslyPaidCents')::bigint;
  if computed is distinct from p_expected_cents then raise exception 'El resumen cambió. Vuelve a cargarlo antes de pagar.'; end if;
  if p_invoice_cents is null or p_invoice_cents not between 0 and 100000000
    then raise exception 'Indica el total de la factura del proveedor.'; end if;
  if p_invoice_cents < previously_paid
    then raise exception 'La factura no puede ser menor que lo ya pagado a estos envíos.'; end if;
  if p_invoice_cents <> computed and nullif(btrim(p_note_reason), '') is null
    then raise exception 'Explica la diferencia con la factura para la nota de crédito o débito.'; end if;
  to_pay := p_invoice_cents - previously_paid;
  if to_pay > 0 then
    perform private.validate_luxury_cash_outflow(p_store, p_on, to_pay, p_method);
  elsif p_on is null or p_on > (now() at time zone 'America/New_York')::date or p_method is null then
    raise exception 'Verifica la fecha y el método.';
  end if;
  reference_text := left(concat_ws(' · ', 'Liquidación viaje ' || trip.trip_number, nullif(btrim(p_reference), '')), 120);
  insert into public.folio_supplier_settlements
    (id, store_id, trip_id, provider_id, provider_name, computed_cents, previously_paid_cents, invoice_cents,
     note_cents, paid_cents, note_reason, paid_on, method, reference, statement, recorded_by)
  values (p_id, p_store, p_trip, p_provider, provider.name, computed, previously_paid, p_invoice_cents,
    p_invoice_cents - computed, to_pay, nullif(left(btrim(p_note_reason), 300), ''), p_on, p_method,
    nullif(left(btrim(p_reference), 120), ''), v_statement, auth.uid())
  returning * into saved;
  for item in select value from jsonb_array_elements(v_statement->'lines') loop
    target := (item->>'targetCents')::bigint;
    paid := (item->>'paidCents')::bigint;
    select * into invoice from public.luxury_service_folios
      where id = (item->>'folioId')::uuid and store_id = p_store for update;
    select cents into previous from public.luxury_folio_supplier_costs
      where store_id = p_store and folio_id = invoice.id and line_key = (item->>'lineKey')::uuid;
    if coalesce(previous, 0) <> target then
      if private.luxury_folio_closed(invoice) then
        raise exception 'El folio % pertenece a un mes cerrado y su costo no coincide con la tarifa.', lpad(invoice.folio::text, 6, '0');
      end if;
      if target = 0 then
        delete from public.luxury_folio_supplier_costs where store_id = p_store and folio_id = invoice.id and line_key = (item->>'lineKey')::uuid;
      else
        insert into public.luxury_folio_supplier_costs (folio_id, line_key, store_id, provider_id, provider_name, service_kind, cents)
        values (invoice.id, (item->>'lineKey')::uuid, p_store, p_provider, provider.name, 'shipment', target)
        on conflict (folio_id, line_key) do update set cents = excluded.cents;
      end if;
      insert into public.luxury_folio_events (store_id, folio_id, action, actor, detail)
      values (p_store, invoice.id, 'supplier_cost_changed', auth.uid(), jsonb_build_object(
        'lineKey', item->>'lineKey', 'beforeCents', previous, 'afterCents', target, 'source', 'supplier_settlement',
        'settlementId', p_id));
    end if;
    insert into public.folio_supplier_settlement_lines (settlement_id, store_id, folio_id, line_key, computed_cents)
    values (p_id, p_store, invoice.id, (item->>'lineKey')::uuid, target);
    if target > paid then
      insert into public.luxury_folio_supplier_payments
        (id, folio_id, line_key, store_id, cents, paid_on, method, reference, recorded_by, settlement_id)
      values (gen_random_uuid(), invoice.id, (item->>'lineKey')::uuid, p_store, target - paid, p_on, p_method,
        reference_text, auth.uid(), p_id);
    end if;
  end loop;
  return saved;
end;
$function$;

create or replace function public.apply_checked_folio_supplier_settlement(
  p_store uuid, p_trip uuid, p_provider uuid, p_id uuid, p_expected_lines jsonb, p_expected_cents bigint,
  p_invoice_cents bigint, p_on date, p_method text, p_reference text, p_note_reason text, p_account uuid
)
returns public.folio_supplier_settlements language plpgsql security definer set search_path = '' as $$
declare
  saved public.folio_supplier_settlements;
  current_lines jsonb;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));

  select * into saved from public.folio_supplier_settlements where id = p_id and store_id = p_store;
  if found then
    if saved.trip_id is distinct from p_trip or saved.provider_id is distinct from p_provider then
      raise exception 'El identificador pertenece a otra liquidación.';
    end if;
    return saved;
  end if;

  select coalesce(jsonb_object_agg(l->>'lineKey', jsonb_build_array(l->'targetCents', l->'paidCents', l->'computedCents', l->'weightLb', l->'pieces', l->'category')), '{}'::jsonb)
    into current_lines
    from jsonb_array_elements(private.folio_supplier_statement(p_store, p_trip, p_provider)->'lines') l;
  if current_lines is distinct from p_expected_lines then
    raise exception 'Los folios o pagos del viaje cambiaron. Vuelve a cargar el resumen antes de pagar.';
  end if;

  return public.apply_folio_supplier_settlement_from_account(p_store, p_trip, p_provider, p_id, p_expected_cents,
    p_invoice_cents, p_on, p_method, p_reference, p_note_reason, p_account);
end;
$$;

commit;
