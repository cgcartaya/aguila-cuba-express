-- Facturación (módulo general, apuntes de Luxury ACT 12/02–12/04):
--  1. Remesas: modalidad de entrega (USD efectivo, CUP con tasa de cambio, MLC o
--     tarjeta clásica con número y banco) y descuento sobre el cargo de la remesa.
--  2. Nota configurable por agencia en las facturas que llevan remesas.
--  3. Servicios de turismo con fecha de inicio y fin (ida/regreso, entrada/salida…)
--     y agenda de servicios por día.
--  4. Reembolsos: devolver al cliente lo cobrado de más, sola o al editar el folio.
--  5. Envíos de folios anteriores a la activación de "crear envíos" (resumen del viaje).
--  6. Resumen por concepto de cada viaje a partir de los folios.

begin;

-- ---------------------------------------------------------------------------
-- 1. Remesas: modalidad de entrega
-- ---------------------------------------------------------------------------
create or replace function private.folio_remittance_delivery(p_delivery jsonb, p_principal numeric)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  mode text := p_delivery->>'mode';
  rate numeric;
  card text;
  bank text;
begin
  if jsonb_typeof(p_delivery) is distinct from 'object' then raise exception 'Modalidad de entrega de remesa inválida.'; end if;
  if mode = 'usd' then return jsonb_build_object('mode', 'usd'); end if;
  if mode = 'cup' then
    rate := (p_delivery->>'cupRate')::numeric;
    if rate is null or rate <= 0 or rate > 100000 or rate <> round(rate, 4)
      then raise exception 'Indica la tasa de cambio (CUP por cada USD).'; end if;
    return jsonb_build_object('mode', 'cup', 'cupRate', rate, 'cupAmount', round(p_principal * rate, 2));
  end if;
  if mode in ('mlc', 'classic') then
    card := regexp_replace(coalesce(p_delivery->>'cardNumber', ''), '\D', '', 'g');
    if card !~ '^\d{16}$' then raise exception 'El número de la tarjeta debe tener 16 dígitos.'; end if;
    bank := btrim(p_delivery->>'bank');
    if bank is null or bank not in ('BANDEC', 'BPA', 'Banco Metropolitano')
      then raise exception 'Selecciona el banco donde se carga la remesa.'; end if;
    return jsonb_strip_nulls(jsonb_build_object('mode', mode, 'cardNumber', card, 'bank', bank,
      'cardHolder', nullif(left(btrim(p_delivery->>'cardHolder'), 120), '')));
  end if;
  raise exception 'Modalidad de entrega de remesa inválida.';
end $$;
revoke all on function private.folio_remittance_delivery(jsonb, numeric) from public, anon, authenticated;

-- Descuento en remesas: solo sobre el cargo (el importe a entregar va completo).
do $patch$
declare
  definition text := pg_get_functiondef('private.luxury_folio_adjust_line(jsonb,jsonb)'::regprocedure);
  marker text;
begin
  marker := $m$if kind in ('remittance','discount','rounding','tax','surcharge') or fixed < 0$m$;
  if position(marker in definition) = 0 then raise exception 'adjust_line: no se encontró la validación del descuento.'; end if;
  definition := replace(definition, marker, $n$if kind in ('discount','rounding','tax','surcharge') or fixed < 0$n$);

  marker := $m$'Descuento de concepto inválido. Las remesas se cobran completas.'$m$;
  if position(marker in definition) = 0 then raise exception 'adjust_line: no se encontró el mensaje del descuento.'; end if;
  definition := replace(definition, marker, $n$'Descuento de concepto inválido.'$n$);

  marker := $m$cents := case when bps > 0 then round(gross::numeric * bps / 10000) else fixed end;$m$;
  if position(marker in definition) = 0 then raise exception 'adjust_line: no se encontró el cálculo del descuento.'; end if;
  definition := replace(definition, marker, $n$cents := case when bps > 0 then round(coalesce(case when kind = 'remittance'
      then (p_line->>'remittanceFeeCents')::bigint end, gross)::numeric * bps / 10000) else fixed end;
    if kind = 'remittance' and cents > coalesce((p_line->>'remittanceFeeCents')::bigint, gross) then
      raise exception 'El descuento de una remesa no puede superar su cargo: el importe a entregar va completo.';
    end if;$n$);
  execute definition;
end
$patch$;

-- Validación del folio: modalidad de remesa y fechas de inicio/fin de servicio.
do $patch$
declare
  definition text := pg_get_functiondef(
    'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
  marker text;
begin
  marker := E'  service_on date;\n';
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró service_on.'; end if;
  definition := replace(definition, marker, E'  service_on date;\n  service_end date;\n');

  marker := $m$if service_on is not null and not isfinite(service_on) then raise exception 'Fecha del servicio inválida.'; end if;$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró la fecha del servicio.'; end if;
  definition := replace(definition, marker, marker || $n$
    service_end := nullif(line->>'serviceEnd','')::date;
    if service_end is not null and (not isfinite(service_end) or service_end < service_on)
      then raise exception 'La fecha final del servicio debe ser igual o posterior a la de inicio.'; end if;$n$);

  marker := $m$previous_line := private.luxury_folio_adjust_line(previous_line, line);$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró la edición del concepto.'; end if;
  definition := replace(definition, marker, $n$if line ? 'serviceOn' or line ? 'serviceEnd' then
        previous_line := previous_line - 'serviceEnd';
        if service_end is not null then
          if (previous_line->>'serviceOn') is null or service_end < (previous_line->>'serviceOn')::date
            then raise exception 'La fecha final del servicio debe ser igual o posterior a la de inicio.'; end if;
          previous_line := previous_line || jsonb_build_object('serviceEnd', service_end);
        end if;
      end if;
      $n$ || marker);

  marker := $m$if service_details <> '{}' then detail := jsonb_build_object('serviceDetails', service_details); end if;$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontraron los detalles del servicio.'; end if;
  definition := replace(definition, marker, marker || $n$
      if line->>'kind' = 'remittance' and line ? 'remittanceDelivery' then
        detail := detail || jsonb_build_object('remittanceDelivery',
          private.folio_remittance_delivery(line->'remittanceDelivery', (line->>'unitPrice')::numeric));
      end if;
      if line->>'kind' in ('flight_cuba','flight_international','flight_domestic','hotel','hotel_cuba','car_rental','cruise','group_travel')
        and service_on is null then
        raise exception 'Indica la fecha de inicio del servicio (ida, entrada o recogida).';
      end if;$n$);

  marker := $m$|| jsonb_strip_nulls(jsonb_build_object('serviceOn',service_on)), line));$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró el renglón canónico.'; end if;
  definition := replace(definition, marker,
    $n$|| jsonb_strip_nulls(jsonb_build_object('serviceOn',service_on,'serviceEnd',case when service_on is not null then service_end end)), line));$n$);
  execute definition;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 2. Nota de las facturas con remesas (configurable por agencia)
-- ---------------------------------------------------------------------------
alter table public.billing_module_settings add column if not exists remittance_note text
  check (remittance_note is null or length(remittance_note) <= 4000);

update public.billing_module_settings b set remittance_note = $note$Consulta obligatoria de cobertura geográfica
Para garantizar un mejor servicio, la entrega de remesas debe trabajarse mediante previa consulta del municipio.
Actualmente cubrimos prácticamente todo el país, pero existen algunos municipios donde, por temas de combustible, transporte y logística interna en Cuba, no podemos garantizar la entrega en los tiempos prometidos.
Antes de solicitar cualquier servicio, debe verificar la cobertura mediante el siguiente enlace: https://billetera.cc/cobertura
El sistema indicará si el destino está: ✅ Disponible · ❌ No disponible por el momento.
Si aparece disponible, se puede cobrar y procesar. Si aparece no disponible, no se debe cobrar ni prometer la entrega.
Tiempos de entrega
• La Habana y cabeceras municipales: 24-48 horas
• Municipios: 72 horas
Excepto los domingos.$note$
from public.stores s
where s.id = b.store_id and s.slug = 'luxury-travel-point' and b.remittance_note is null;

-- Se copia al folio para que la factura conserve la nota con la que se emitió.
create or replace function private.snapshot_folio_remittance_note()
returns trigger language plpgsql security definer set search_path = '' as $$
declare note text;
begin
  if new.is_test is not true and exists (select 1 from jsonb_array_elements(new.lines) l where l->>'kind' = 'remittance') then
    if coalesce(new.document_details->>'remittanceNote', '') = '' then
      select nullif(btrim(remittance_note), '') into note from public.billing_module_settings where store_id = new.store_id;
      if note is not null then
        new.document_details := coalesce(new.document_details, '{}') || jsonb_build_object('remittanceNote', note);
      end if;
    end if;
  elsif new.document_details ? 'remittanceNote' then
    new.document_details := new.document_details - 'remittanceNote';
  end if;
  return new;
end $$;
revoke all on function private.snapshot_folio_remittance_note() from public, anon, authenticated;

drop trigger if exists zz_snapshot_folio_remittance_note on public.luxury_service_folios;
create trigger zz_snapshot_folio_remittance_note before insert or update of lines on public.luxury_service_folios
  for each row execute function private.snapshot_folio_remittance_note();

-- Editar la presentación no debe borrar la nota de remesas.
do $patch$
declare
  definition text := pg_get_functiondef('public.update_luxury_folio_document(uuid,uuid,integer,jsonb)'::regprocedure);
  marker text := $m$'identification', invoice.document_details->>'identification',$m$;
begin
  if position(marker in definition) = 0 then raise exception 'update_luxury_folio_document: no se encontró la identificación.'; end if;
  definition := replace(definition, marker, marker || $n$
    'remittanceNote', invoice.document_details->>'remittanceNote',$n$);
  execute definition;
end
$patch$;

create or replace function public.luxury_folio_settings(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  return jsonb_build_object(
    'profile', private.billing_profile(p_store),
    'createShipments', coalesce((select create_shipments from public.billing_module_settings where store_id = p_store), false),
    'remittanceNote', (select remittance_note from public.billing_module_settings where store_id = p_store),
    'nextNumber', (select next_number from private.luxury_folio_sequences where store_id = p_store),
    'disabledServices', coalesce((select jsonb_agg(kind order by kind) from private.folio_disabled_services where store_id=p_store),'[]'),
    'canManage', private.can_manage_luxury_folios(p_store),
    'closedMonths', coalesce((select jsonb_object_agg(month, closed_at)
      from private.luxury_folio_months where store_id = p_store), '{}')
  );
end $$;

create or replace function public.set_billing_remittance_note(p_store uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare note text := nullif(btrim(p_note), '');
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Facturación.'; end if;
  if length(note) > 4000 then raise exception 'La nota admite hasta 4000 caracteres.'; end if;
  insert into public.billing_module_settings as b (store_id, profile, remittance_note, updated_by)
    values (p_store, coalesce(private.billing_profile(p_store), 'standard'), note, auth.uid())
    on conflict (store_id) do update set remittance_note = excluded.remittance_note,
      updated_at = now(), updated_by = auth.uid();
end $$;
revoke all on function public.set_billing_remittance_note(uuid, text) from public, anon;
grant execute on function public.set_billing_remittance_note(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Reembolsos (devolución de lo cobrado de más)
-- ---------------------------------------------------------------------------
alter table public.luxury_folio_events drop constraint if exists luxury_folio_events_action_check;
alter table public.luxury_folio_events add constraint luxury_folio_events_action_check check (action = any (array[
  'issued','edited','payment','refund','cancelled','reopened','document_edited','supplier_cost_changed']));

create or replace function public.refund_luxury_folio_payment(p_store uuid, p_id uuid, p_revision integer, p_refund jsonb)
returns public.luxury_service_folios language plpgsql security definer set search_path = '' as $$
declare
  invoice public.luxury_service_folios;
  previous jsonb;
  refund jsonb;
  amount bigint;
  reason text := btrim(p_refund->>'reason');
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Solo un administrador puede registrar reembolsos.'; end if;
  if reason is null or length(reason) not between 3 and 300 then raise exception 'Indica el motivo del reembolso.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_id for update;
  if not found or invoice.is_test then raise exception 'El folio operativo no existe.'; end if;
  select p into previous from jsonb_array_elements(invoice.payments) p where p->>'id' = p_refund->>'id';
  if found then
    if previous->>'kind' = 'refund' and (previous->>'cents')::bigint = -((p_refund->>'cents')::bigint) then return invoice; end if;
    raise exception 'Este reembolso ya se registró con otros datos. Vuelve a abrir el folio.';
  end if;
  if invoice.revision is distinct from p_revision then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;
  if private.luxury_folio_closed(invoice) then
    raise exception 'El mes de este folio está cerrado. Reábrelo para registrar el reembolso.';
  end if;
  refund := private.luxury_folio_payment(p_store, p_refund, invoice.issued_on);
  amount := (refund->>'cents')::bigint;
  if amount > invoice.paid_cents then raise exception 'El reembolso no puede superar lo cobrado en el folio.'; end if;
  refund := refund || jsonb_build_object('kind', 'refund', 'cents', -amount, 'reason', reason);
  update public.luxury_service_folios set payments = payments || jsonb_build_array(refund),
    paid_cents = paid_cents - amount, payment_control = true, revision = revision + 1
    where id = p_id returning * into invoice;
  insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
    values (p_store, p_id, 'refund', auth.uid(), refund);
  return invoice;
end $$;
revoke all on function public.refund_luxury_folio_payment(uuid, uuid, integer, jsonb) from public, anon;
grant execute on function public.refund_luxury_folio_payment(uuid, uuid, integer, jsonb) to authenticated;

-- Editar conceptos y devolver el excedente en una sola operación.
create or replace function public.write_luxury_service_folio_refund(
  p_id uuid, p_store uuid, p_customer uuid, p_trip uuid, p_lines jsonb, p_total_cents bigint,
  p_revision integer, p_issued_on date, p_customer_due_on date, p_refund jsonb)
returns public.luxury_service_folios language plpgsql security definer set search_path = '' as $$
declare invoice public.luxury_service_folios;
begin
  if p_revision is null then raise exception 'El reembolso se registra al editar un folio existente.'; end if;
  invoice := public.refund_luxury_folio_payment(p_store, p_id, p_revision, p_refund);
  return private.write_folio_with_mode(p_id, p_store, p_customer, p_trip, p_lines, p_total_cents,
    '[]'::jsonb, null, invoice.revision, p_issued_on, p_customer_due_on, false);
end $$;
revoke all on function public.write_luxury_service_folio_refund(uuid, uuid, uuid, uuid, jsonb, bigint, integer, date, date, jsonb) from public, anon;
grant execute on function public.write_luxury_service_folio_refund(uuid, uuid, uuid, uuid, jsonb, bigint, integer, date, date, jsonb) to authenticated;

-- La factura pública distingue los reembolsos de los pagos.
do $patch$
declare
  definition text := pg_get_functiondef('public.read_luxury_folio_document(uuid)'::regprocedure);
  marker text := $m$'receivedOn', payment->>'receivedOn', 'reference', payment->>'reference', 'cents', payment->'cents')$m$;
begin
  if position(marker in definition) = 0 then raise exception 'read_luxury_folio_document: no se encontraron los pagos.'; end if;
  definition := replace(definition, marker,
    $n$'receivedOn', payment->>'receivedOn', 'reference', payment->>'reference', 'cents', payment->'cents', 'kind', payment->>'kind')$n$);
  execute definition;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 4. Agenda de servicios de turismo (ida/regreso, entrada/salida…)
-- ---------------------------------------------------------------------------
create or replace function public.get_folio_service_agenda(p_store uuid, p_from date, p_until date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  if p_from is null or p_until is null or p_until < p_from or p_until - p_from > 366
    then raise exception 'Elige un rango de fechas de hasta un año.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'day', e.day, 'event', e.event, 'folioId', f.id, 'folio', f.folio, 'customer', f.customer_name,
      'phone', f.sender_contact->>'phone', 'kind', l->>'kind', 'description', l->>'description',
      'startOn', l->>'serviceOn', 'endOn', l->>'serviceEnd', 'details', coalesce(l->'serviceDetails', '{}'),
      'provider', l->>'providerName') order by e.day, e.event desc, f.folio)
    from public.luxury_service_folios f
    cross join lateral jsonb_array_elements(f.lines) l
    cross join lateral (values (nullif(l->>'serviceOn','')::date, 'start'), (nullif(l->>'serviceEnd','')::date, 'end')) e(day, event)
    where f.store_id = p_store and not f.is_test and f.cancelled_at is null
      and l->>'kind' in ('flight_cuba','flight_international','flight_domestic','hotel','hotel_cuba','car_rental','cruise','group_travel')
      and e.day between p_from and p_until
  ), '[]');
end $$;
revoke all on function public.get_folio_service_agenda(uuid, date, date) from public, anon;
grant execute on function public.get_folio_service_agenda(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Resumen por concepto de cada viaje (según los folios)
-- ---------------------------------------------------------------------------
create or replace function public.get_billing_trip_summaries(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_access_luxury_folios(p_store) then return '{}'::jsonb; end if;
  return coalesce((
    with lines as (
      select t.id as trip_id, t.transport_mode, l as line
      from public.luxury_service_folios f
      join public.shipping_trips t on t.id = f.trip_id and t.store_id = f.store_id
      cross join lateral jsonb_array_elements(f.lines) l
      where f.store_id = p_store and not f.is_test and f.cancelled_at is null and l->>'kind' = 'shipment'
    ), classified as (
      select trip_id,
        case
          when line ? 'electronicsType' then 'electronics'
          when line->>'unit' = 'lb' then
            case when line->>'cargoType' = 'durable' then 'durable' else 'general' end
          else 'box'
        end as category,
        case when line ? 'electronicsType' or line->>'unit' = 'lb' then null else line->>'description' end as box_label,
        transport_mode,
        case when line->>'unit' = 'lb' then coalesce((line->>'units')::numeric, 0)
          else coalesce((line->>'boxWeightLb')::numeric, 0) end as weight,
        case when line->>'unit' = 'lb' or line ? 'electronicsType' then 1
          else greatest(1, coalesce((line->>'units')::numeric, 1)::integer) end as pieces,
        line->>'unit' <> 'lb' and not (line ? 'boxWeightLb') as missing_weight
      from lines
    ), grouped as (
      select trip_id, category, box_label, max(transport_mode) as transport_mode,
        sum(pieces) as pieces, round(sum(weight), 2) as weight, count(*) filter (where missing_weight) as missing_weight
      from classified group by trip_id, category, box_label
    )
    select jsonb_object_agg(trip_id, summary) from (
      select trip_id, jsonb_build_object(
        'pieces', sum(pieces), 'weightLb', round(sum(weight), 2),
        'groups', jsonb_agg(jsonb_build_object('category', category, 'label', box_label, 'transport', transport_mode,
          'pieces', pieces, 'weightLb', weight, 'missingWeight', missing_weight)
          order by array_position(array['box','general','durable','electronics'], category), box_label)) as summary
      from grouped group by trip_id
    ) per_trip
  ), '{}'::jsonb);
end $$;
revoke all on function public.get_billing_trip_summaries(uuid) from public, anon;
grant execute on function public.get_billing_trip_summaries(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Envíos de los folios emitidos antes de activar "crear envíos"
-- ---------------------------------------------------------------------------
-- El trigger zz_sync_billing_folio_operations crea los envíos que faltan cuando
-- se toca trip_id; solo se ignoran los folios anteriores a shipments_since.
update public.billing_module_settings b set shipments_since = least(b.shipments_since, (
    select min(f.created_at) from public.luxury_service_folios f where f.store_id = b.store_id and not f.is_test))
where b.create_shipments and exists (select 1 from public.luxury_service_folios f
  where f.store_id = b.store_id and not f.is_test and f.created_at < b.shipments_since);

update public.luxury_service_folios f set trip_id = f.trip_id
where not f.is_test and f.cancelled_at is null and f.trip_id is not null
  and exists (select 1 from public.billing_module_settings b where b.store_id = f.store_id and b.create_shipments)
  and exists (select 1 from jsonb_array_elements(f.lines) l
    where l->>'kind' = 'shipment' and l ? 'financeKey' and not exists (
      select 1 from public.shipments s where s.billing_folio_id = f.id and s.billing_line_key::text = l->>'financeKey'));

commit;
