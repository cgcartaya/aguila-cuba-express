-- Facturación: viaje por bulto y edición completa de folios abiertos.
-- 1. Cada línea de envío lleva su viaje (lines[].tripId). El bulto (shipments) sigue ese viaje,
--    y la validación de modalidad usa el viaje de la línea, no el de cabecera.
-- 2. Al editar, un envío guardado puede sustituirse por uno nuevo (replacesIndex): se cotiza como
--    nuevo pero conserva su financeKey, así que mantiene bulto, número, etiquetas y seguimiento.
-- 3. Al editar se puede cambiar el cliente del folio.
-- Las funciones existentes se modifican con reemplazos exactos: si alguno no coincide, la migración falla.
begin;

create function pg_temp.patch(p_def text, p_old text, p_new text) returns text language plpgsql as $$
begin
  if position(p_old in p_def) = 0 or position(p_old in substr(p_def, position(p_old in p_def) + 1)) > 0 then
    raise exception 'Reemplazo no encontrado o repetido: %', left(p_old, 120);
  end if;
  return replace(p_def, p_old, p_new);
end $$;

-- Viaje elegido para una línea de envío (null si no eligió). Falla si el viaje no es de la agencia.
create function private.folio_line_trip(p_store uuid, p_line jsonb)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare trip uuid;
begin
  if nullif(p_line->>'tripId', '') is null then return null; end if;
  select t.id into trip from public.shipping_trips t
    where t.store_id = p_store and t.deleted_at is null
      and t.id = case when p_line->>'tripId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then (p_line->>'tripId')::uuid end;
  if trip is null then
    raise exception 'El viaje elegido para «%» ya no está disponible. Elige otro viaje.', coalesce(p_line->>'description', 'el envío');
  end if;
  return trip;
end $$;
revoke all on function private.folio_line_trip(uuid, jsonb) from public, anon, authenticated;

do $m$
declare d text;
begin
  ---------------------------------------------------------------- escritura del folio
  d := pg_get_functiondef('private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
  d := pg_temp.patch(d, $o$  parent_unit integer;$o$, $n$  parent_unit integer;
  replaced_key uuid;$n$);
  d := pg_temp.patch(d, $o$if p_customer is distinct from saved.customer_id or p_number is not null$o$, $n$if p_number is not null$n$);
  d := pg_temp.patch(d, $o$'El cliente, número y pagos se conservan al editar los conceptos.'$o$,
    $n$'El número y los pagos se conservan al editar los conceptos.'$n$);
  d := pg_temp.patch(d, $o$customer_name := saved.customer_name;$o$, $n$if p_customer is distinct from saved.customer_id then
      select c.name into customer_name from public.shipping_customers c
        where c.id = p_customer and c.store_id = p_store and c.is_active;
      if not found then raise exception 'Selecciona un cliente activo.'; end if;
    else
      customer_name := saved.customer_name;
    end if;$n$);
  d := pg_temp.patch(d, $o$'tripId', saved.trip_id,$o$, $n$'tripId', saved.trip_id, 'customerId', saved.customer_id,$n$);
  d := pg_temp.patch(d, $o$'tripId', p_trip, 'issuedOn', issue_date,$o$, $n$'tripId', p_trip, 'customerId', p_customer, 'issuedOn', issue_date,$n$);
  -- Envío guardado que se sustituye por uno nuevo: hereda su financeKey (bulto).
  d := pg_temp.patch(d, $o$    existing_index := (line->>'existingIndex')::integer;$o$, $n$    replaced_key := null;
    if line ? 'replacesIndex' then
      existing_index := (line->>'replacesIndex')::integer;
      if p_revision is null or line ? 'existingIndex' or line->>'kind' <> 'shipment' or existing_index is null
        or existing_index < 0 or existing_index = any(used_indexes)
        or saved.lines->existing_index is null or saved.lines->existing_index->>'kind' <> 'shipment'
        then raise exception 'El envío a sustituir no es válido. Vuelve a abrir el folio.'; end if;
      used_indexes := array_append(used_indexes, existing_index);
      replaced_key := nullif(saved.lines->existing_index->>'financeKey', '')::uuid;
      if exists (select 1 from public.folio_supplier_settlement_lines sl
          where sl.folio_id = saved.id and sl.line_key = replaced_key) then
        raise exception 'El envío «%» ya está en una liquidación de proveedor. Anula esa liquidación para cambiarlo.',
          saved.lines->existing_index->>'description' using errcode = '23514';
      end if;
      if exists (select 1 from public.luxury_folio_supplier_payments p
          where p.folio_id = saved.id and p.line_key = replaced_key) then
        raise exception 'Ya hay un pago al proveedor por «%». Corrige ese pago en Finanzas antes de cambiar el envío.',
          saved.lines->existing_index->>'description' using errcode = '23514';
      end if;
    end if;
    existing_index := (line->>'existingIndex')::integer;$n$);
  -- Envío ya guardado: su viaje puede cambiar.
  d := pg_temp.patch(d, $o$      previous_line := private.luxury_folio_adjust_line(previous_line, line);$o$, $n$      if previous_line->>'kind' = 'shipment' and line ? 'tripId' then
        previous_line := previous_line - 'tripId';
        if private.folio_line_trip(p_store, line) is not null then
          previous_line := previous_line || jsonb_build_object('tripId', private.folio_line_trip(p_store, line));
        end if;
      end if;
      previous_line := private.luxury_folio_adjust_line(previous_line, line);$n$);
  -- Envío nuevo: guarda su viaje y, si sustituye a uno guardado, su financeKey.
  d := pg_temp.patch(d, $o$'serviceEnd',case when service_on is not null then service_end end)), line));$o$,
    $n$'serviceEnd',case when service_on is not null then service_end end,
      'tripId', case when line->>'kind' = 'shipment' then private.folio_line_trip(p_store, line) end)), line)
      || jsonb_strip_nulls(jsonb_build_object('financeKey', replaced_key)));$n$);
  d := pg_temp.patch(d, $o$trip_id = p_trip, lines = canonical, total_cents = total,$o$, $n$trip_id = p_trip, customer_id = p_customer,
      customer_name = (select c.name from public.shipping_customers c where c.id = p_customer and c.store_id = p_store),
      sender_contact = case when p_customer is distinct from saved.customer_id then (
        select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address)
        from public.shipping_customers c where c.id = p_customer and c.store_id = p_store) else sender_contact end,
      lines = canonical, total_cents = total,$n$);
  d := pg_temp.patch(d, $o$(supplier_cost->>'unitCostUsd')::numeric,(supplier_cost->>'quantity')::numeric);$o$,
    $n$(supplier_cost->>'unitCostUsd')::numeric,(supplier_cost->>'quantity')::numeric)
    on conflict (folio_id, line_key) do update set provider_id = excluded.provider_id, provider_name = excluded.provider_name,
      cents = excluded.cents, applied_shipping_rate_id = excluded.applied_shipping_rate_id,
      applied_unit_cost_usd = excluded.applied_unit_cost_usd, applied_quantity = excluded.applied_quantity;$n$);
  execute d;

  ---------------------------------------------------------------- validación de modalidad
  d := pg_get_functiondef('private.guard_folio_service_trip()'::regprocedure);
  d := pg_temp.patch(d, $o$    if shipment.id is not null then
      if old_line$o$, $n$    if nullif(line->>'tripId', '') is not null then
      if tg_op = 'UPDATE' and old_line is not null and old_line->>'tripId' is not distinct from line->>'tripId'
        and row(old_line->>'serviceId', old_line->>'electronicsType')
          is not distinct from row(line->>'serviceId', line->>'electronicsType') then continue; end if;
      target_trip := private.folio_line_trip(new.store_id, line);
    elsif shipment.id is not null then
      if old_line$n$);
  execute d;

  ---------------------------------------------------------------- bultos de Facturación
  d := pg_get_functiondef('private.sync_billing_folio_operations()'::regprocedure);
  d := pg_temp.patch(d, $o$  new_id text;$o$, $n$  new_id text;
  line_trip uuid;
  old_line jsonb;
  trip_changed boolean;$n$);
  d := pg_temp.patch(d, $o$    service_mode := private.folio_service_mode(new.store_id, line);$o$, $n$    service_mode := private.folio_service_mode(new.store_id, line);
    line_trip := null;
    old_line := null;
    if nullif(line->>'tripId', '') is not null then
      select t.id into line_trip from public.shipping_trips t
        where t.store_id = new.store_id and t.deleted_at is null and t.id::text = line->>'tripId';
    end if;
    if tg_op = 'UPDATE' then
      select l.value into old_line from jsonb_array_elements(old.lines) l where l.value->>'financeKey' = line->>'financeKey';
    end if;
    trip_changed := line_trip is not null and (old_line is null or old_line->>'tripId' is distinct from line->>'tripId');
    recipient := null;
    if nullif(line->>'recipientId', '') is not null then
      select * into recipient from public.shipping_recipients
        where id = (line->>'recipientId')::uuid and store_id = new.store_id;
    end if;$n$);
  d := pg_temp.patch(d, $o$        trip_id = case
          when reopened$o$, $n$        trip_order = case when trip_changed and line_trip is distinct from trip_id then null else trip_order end,
        service_type_name = left(coalesce(nullif(line->>'description', ''), service_type_name), 200),
        customer_id = new.customer_id,
        recipient_id = coalesce(recipient.id, recipient_id),
        country_id = case when recipient.id is not null then recipient.country_id else country_id end,
        province_id = case when recipient.id is not null then recipient.province_id else province_id end,
        municipality_id = case when recipient.id is not null then recipient.municipality_id else municipality_id end,
        location = coalesce((select coalesce(m.name, p.name) from (select 1) one
          left join public.shipping_municipalities m on m.id = recipient.municipality_id
          left join public.shipping_provinces p on p.id = recipient.province_id), location),
        trip_id = case
          when trip_changed then line_trip
          when reopened$n$);
  d := pg_temp.patch(d, $o$      case when private.folio_trip_mode_matches(service_mode, trip_mode) then trip end,
      coalesce(place$o$, $n$      coalesce(line_trip, case when private.folio_trip_mode_matches(service_mode, trip_mode) then trip end),
      coalesce(place$n$);
  execute d;

  ---------------------------------------------------------------- liquidación por viaje
  d := pg_get_functiondef('private.folio_supplier_statement(uuid,uuid,uuid)'::regprocedure);
  d := pg_temp.patch(d, $o$      and (f.trip_id = p_trip or exists ($o$, $n$      and (f.trip_id = p_trip
        or exists (select 1 from jsonb_array_elements(f.lines) fl where fl->>'tripId' = p_trip::text)
        or exists ($n$);
  d := pg_temp.patch(d, $o$case when sh.id is null and not i.tracks then i.header_trip else sh.trip_id end as assigned_trip,$o$,
    $n$case when sh.id is null and not i.tracks then coalesce(case when i.line->>'tripId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then (i.line->>'tripId')::uuid end, i.header_trip) else sh.trip_id end as assigned_trip,$n$);
  execute d;
end $m$;

commit;
