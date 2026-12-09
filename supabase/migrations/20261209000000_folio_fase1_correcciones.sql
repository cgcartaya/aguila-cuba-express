-- Facturación · Fase 1 de las correcciones pedidas por Luxury (2026-12-08)
--  1. Cambiar el proveedor de un concepto sin borrar su costo (y elegir qué hacer si ya se le pagó).
--  2. Corregir un pago del cliente (fecha, cuenta, forma, referencia e importe). En un mes cerrado
--     solo un administrador, con motivo, y queda en el historial.
--  3. Editar y borrar gastos operativos, con historial.
--  4. Liquidación por viaje: un envío sin provincia usa la tarifa del proveedor si es igual en todos los destinos.

alter table public.luxury_folio_events drop constraint luxury_folio_events_action_check,
  add constraint luxury_folio_events_action_check check (action in (
    'issued','edited','payment','refund','cancelled','reopened','document_edited','supplier_cost_changed',
    'payment_edited','supplier_changed'));

-- ---------------------------------------------------------------------------
-- 1. Cambio de proveedor
-- ---------------------------------------------------------------------------
create or replace function private.luxury_folio_finance_keys()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  cost public.luxury_folio_supplier_costs;
  new_line jsonb;
  paid bigint;
  removed bigint;
  next_cents bigint;
  unit_cost numeric;
  mode text := nullif(current_setting('perla.supplier_change_mode', true), '');
begin
  if new.is_test then return new; end if;
  select coalesce(jsonb_agg(
    case when line ? 'financeKey' then line else line || jsonb_build_object('financeKey', gen_random_uuid()) end
    order by position), '[]')
  into new.lines
  from jsonb_array_elements(new.lines) with ordinality as item(line, position);

  if tg_op <> 'UPDATE' then return new; end if;
  for cost in select * from public.luxury_folio_supplier_costs where folio_id = new.id order by line_key loop
    new_line := null;
    select line into new_line from jsonb_array_elements(new.lines) line where line->>'financeKey' = cost.line_key::text;
    if new_line is null or nullif(new_line->>'providerId', '') is null then
      raise exception 'Retira el costo de proveedor de ese concepto antes de quitar el servicio o dejarlo sin proveedor.';
    end if;
    continue when new_line->>'providerId' = cost.provider_id::text;

    -- El proveedor cambió.
    if exists (select 1 from public.folio_supplier_settlement_lines sl where sl.folio_id = new.id and sl.line_key = cost.line_key) then
      raise exception 'Ese concepto ya está en una liquidación de %. Anula esa liquidación antes de cambiar el proveedor.', cost.provider_name;
    end if;
    select coalesce(sum(p.cents), 0) into paid from public.luxury_folio_supplier_payments p
      where p.folio_id = new.id and p.line_key = cost.line_key;
    if paid > 0 and coalesce(mode, '') not in ('move', 'remove_payments') then
      raise exception 'PROVEEDOR_CON_PAGOS:% · Ya se le pagaron % a % por este concepto.',
        cost.line_key, to_char(paid / 100.0, 'FM$999,999,990.00'), cost.provider_name;
    end if;
    removed := 0;
    if paid > 0 and mode = 'remove_payments' then
      delete from public.luxury_folio_supplier_payments p where p.folio_id = new.id and p.line_key = cost.line_key;
      removed := paid;
      paid := 0;
    end if;

    next_cents := cost.cents;
    unit_cost := null;
    if cost.applied_shipping_rate_id is not null then
      -- Costo automático por tarifa (WF): se recalcula con la tarifa del proveedor nuevo.
      select assignment.base_cost_usd into unit_cost
      from public.shipping_provider_rate_assignments assignment
      join public.luxury_folio_options option on option.store_id = assignment.store_id
        and option.directory_provider_id = assignment.provider_id
      where assignment.store_id = new.store_id and assignment.rate_id = cost.applied_shipping_rate_id
        and option.id = (new_line->>'providerId')::uuid and option.kind = 'provider' and option.active
      limit 1;
      next_cents := case when unit_cost is not null then round(unit_cost * cost.applied_quantity * 100)::bigint
        when paid > 0 then cost.cents end;
    end if;
    if next_cents is not null and next_cents < paid then next_cents := paid; end if;

    if next_cents is null or next_cents < 1 then
      delete from public.luxury_folio_supplier_costs where folio_id = cost.folio_id and line_key = cost.line_key;
    else
      update public.luxury_folio_supplier_costs set
        provider_id = (new_line->>'providerId')::uuid,
        provider_name = coalesce(nullif(new_line->>'providerName', ''), 'Proveedor'),
        cents = next_cents,
        applied_unit_cost_usd = case when unit_cost is not null then unit_cost else applied_unit_cost_usd end,
        applied_shipping_rate_id = case when cost.applied_shipping_rate_id is not null and unit_cost is null then null
          else applied_shipping_rate_id end
      where folio_id = cost.folio_id and line_key = cost.line_key;
    end if;
    insert into public.luxury_folio_events (store_id, folio_id, action, actor, detail)
    values (new.store_id, new.id, 'supplier_changed', auth.uid(), jsonb_strip_nulls(jsonb_build_object(
      'lineKey', cost.line_key, 'description', new_line->>'description',
      'fromProvider', cost.provider_name, 'toProvider', new_line->>'providerName',
      'beforeCents', cost.cents, 'afterCents', next_cents,
      'paidCents', nullif(paid, 0), 'removedPaymentsCents', nullif(removed, 0), 'mode', mode)));
  end loop;
  return new;
end;
$$;
revoke all on function private.luxury_folio_finance_keys() from public, anon, authenticated;

-- Cuando ya se le pagó al proveedor anterior, un administrador decide:
--   move            el pago fue en realidad al proveedor nuevo (solo se eligió mal): pasa con el costo;
--   remove_payments el pago se registró por error: se elimina y el costo pasa al proveedor nuevo.
create or replace function public.move_luxury_folio_line_supplier(
  p_store uuid, p_id uuid, p_revision integer, p_line uuid, p_provider uuid, p_mode text
)
returns public.luxury_service_folios language plpgsql security definer set search_path = '' as $$
declare
  invoice public.luxury_service_folios;
  entry public.luxury_folio_options;
  idx integer;
begin
  if not private.can_manage_luxury_folios(p_store) then
    raise exception 'Solo un administrador puede decidir qué hacer con un pago ya hecho al proveedor.';
  end if;
  if p_mode is null or p_mode not in ('move', 'remove_payments') then raise exception 'Elige qué hacer con el pago.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_id for update;
  if not found or invoice.is_test or invoice.cancelled_at is not null or private.luxury_folio_closed(invoice) then
    raise exception 'Solo puedes cambiar el proveedor en un folio operativo abierto.';
  end if;
  if invoice.revision <> p_revision then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;
  select * into entry from public.luxury_folio_options
    where id = p_provider and store_id = p_store and kind = 'provider' and active;
  if not found then raise exception 'El proveedor ya no está disponible.'; end if;
  select (position - 1)::integer into idx from jsonb_array_elements(invoice.lines) with ordinality as item(line, position)
    where line->>'financeKey' = p_line::text;
  if idx is null then raise exception 'El concepto ya no existe en la factura.'; end if;

  perform set_config('perla.supplier_change_mode', p_mode, true);
  update public.luxury_service_folios set
    lines = jsonb_set(jsonb_set(lines, array[idx::text, 'providerId'], to_jsonb(p_provider::text)),
      array[idx::text, 'providerName'], to_jsonb(entry.name)),
    revision = revision + 1
  where id = p_id returning * into invoice;
  perform set_config('perla.supplier_change_mode', '', true);
  return invoice;
end;
$$;
revoke all on function public.move_luxury_folio_line_supplier(uuid, uuid, integer, uuid, uuid, text) from public, anon;
grant execute on function public.move_luxury_folio_line_supplier(uuid, uuid, integer, uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Corregir un pago del cliente
-- ---------------------------------------------------------------------------
create or replace function public.edit_luxury_folio_payment(
  p_store uuid, p_id uuid, p_revision integer, p_payment jsonb, p_reason text default null
)
returns public.luxury_service_folios language plpgsql security definer set search_path = '' as $$
declare
  invoice public.luxury_service_folios;
  previous jsonb;
  idx integer;
  updated jsonb;
  entry public.luxury_folio_options;
  amount numeric := (p_payment->>'cents')::numeric;
  received_on date := (p_payment->>'receivedOn')::date;
  public_method text := p_payment->>'publicMethod';
  reason text := nullif(left(btrim(p_reason), 300), '');
  in_closed_month boolean;
  next_paid bigint;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_id for update;
  if not found or invoice.is_test then raise exception 'El folio operativo no existe.'; end if;
  if invoice.cancelled_at is not null then raise exception 'No se corrigen pagos de una factura cancelada.'; end if;
  select item, (position - 1)::integer into previous, idx
    from jsonb_array_elements(invoice.payments) with ordinality as rows(item, position)
    where item->>'id' = p_payment->>'id';
  if previous is null then raise exception 'Ese pago ya no está en la factura. Vuelve a abrirla.'; end if;
  if previous->>'kind' = 'refund' then raise exception 'Los reembolsos no se corrigen desde aquí.'; end if;
  if invoice.revision <> p_revision then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;

  if amount is null or amount not between 1 and 10000000000 or amount <> trunc(amount)
    then raise exception 'El importe del pago no es válido.'; end if;
  if received_on is null or received_on < invoice.issued_on - 45 or received_on > (now() at time zone 'America/New_York')::date
    then raise exception 'La fecha del pago puede ser hasta 45 días antes de la emisión y no puede ser futura.'; end if;
  if public_method is null or public_method not in
    ('Cash','Cash App','Zelle','Crédito o débito','Cheque','Money order','Transferencia bancaria')
    then raise exception 'Selecciona la forma de pago que verá el cliente.'; end if;
  select * into entry from public.luxury_folio_options where id = (p_payment->>'methodId')::uuid
    and store_id = p_store and kind = 'method' and (active or id::text = previous->>'methodId');
  if not found then raise exception 'Selecciona una cuenta o forma de pago activa.'; end if;

  updated := previous || jsonb_build_object('methodId', entry.id, 'methodName', entry.name,
    'publicMethod', public_method, 'cents', amount, 'receivedOn', received_on,
    'reference', left(btrim(coalesce(p_payment->>'reference', '')), 120));
  if updated = previous then return invoice; end if;

  in_closed_month := private.luxury_folio_closed(invoice) or exists (select 1 from private.luxury_folio_months m
    where m.store_id = p_store and m.month in (date_trunc('month', received_on)::date,
      date_trunc('month', (previous->>'receivedOn')::date)::date));
  if in_closed_month and not private.can_manage_luxury_folios(p_store) then
    raise exception 'El mes está cerrado: solo un administrador puede corregir este pago.';
  end if;
  if in_closed_month and (reason is null or length(reason) < 3) then
    raise exception 'El mes está cerrado: escribe el motivo de la corrección.';
  end if;
  next_paid := invoice.paid_cents - (previous->>'cents')::bigint + amount::bigint;
  if next_paid > invoice.total_cents then raise exception 'Con ese importe lo pagado superaría el total de la factura.'; end if;

  update public.luxury_service_folios set
    payments = jsonb_set(payments, array[idx::text], updated),
    paid_cents = next_paid, revision = revision + 1
  where id = p_id returning * into invoice;
  insert into public.luxury_folio_events (store_id, folio_id, action, actor, detail)
  values (p_store, p_id, 'payment_edited', auth.uid(), jsonb_strip_nulls(jsonb_build_object(
    'before', previous, 'after', updated, 'cents', amount::bigint, 'closedMonth', in_closed_month, 'reason', reason)));
  return invoice;
end;
$$;
revoke all on function public.edit_luxury_folio_payment(uuid, uuid, integer, jsonb, text) from public, anon;
grant execute on function public.edit_luxury_folio_payment(uuid, uuid, integer, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Editar y borrar gastos operativos
-- ---------------------------------------------------------------------------
create table public.luxury_operating_expense_events (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id),
  expense_id uuid not null,
  action text not null check (action in ('edited', 'deleted')),
  actor uuid,
  occurred_at timestamptz not null default clock_timestamp(),
  closed_month boolean not null default false,
  reason text,
  before jsonb not null,
  after jsonb
);
alter table public.luxury_operating_expense_events enable row level security;
revoke all on public.luxury_operating_expense_events from public, anon, authenticated;
grant select on public.luxury_operating_expense_events to authenticated;
create policy luxury_expense_events_read on public.luxury_operating_expense_events
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
create index luxury_expense_events_expense on public.luxury_operating_expense_events (store_id, expense_id, id desc);
create index luxury_expenses_reference on public.luxury_operating_expenses (store_id, lower(reference)) where reference is not null;

create or replace function private.luxury_expense_month_closed(p_store uuid, p_on date)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.luxury_folio_months where store_id = p_store and month = date_trunc('month', p_on)::date);
$$;
revoke all on function private.luxury_expense_month_closed(uuid, date) from public, anon, authenticated;

create or replace function public.update_luxury_operating_expense(
  p_store uuid, p_id uuid, p_description text, p_category text, p_on date, p_cents bigint,
  p_method text, p_reference text, p_reason text default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  previous public.luxury_operating_expenses;
  saved public.luxury_operating_expenses;
  name_text text := left(btrim(p_description), 200);
  category_text text := left(btrim(p_category), 80);
  reference_text text := nullif(left(btrim(p_reference), 120), '');
  reason text := nullif(left(btrim(p_reason), 300), '');
  in_closed_month boolean;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if nullif(name_text, '') is null or nullif(category_text, '') is null
    then raise exception 'Indica la categoría y descripción del gasto.'; end if;
  if p_on is null or p_on > (now() at time zone 'America/New_York')::date
    or p_cents is null or p_cents not between 1 and 100000000
    or p_method is null or p_method not in ('Cash','Cash App','Zelle','Crédito o débito','Cheque','Money order','Transferencia bancaria')
    then raise exception 'Verifica la fecha, el método y el importe.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_operating_expenses where id = p_id and store_id = p_store for update;
  if not found then raise exception 'El gasto ya no existe.'; end if;
  if row(previous.description, previous.category, previous.paid_on, previous.cents, previous.method, previous.reference)
    is not distinct from row(name_text, category_text, p_on, p_cents, p_method, reference_text) then return; end if;
  in_closed_month := private.luxury_expense_month_closed(p_store, previous.paid_on) or private.luxury_expense_month_closed(p_store, p_on);
  if in_closed_month and (reason is null or length(reason) < 3) then
    raise exception 'El mes está cerrado: escribe el motivo de la corrección.';
  end if;
  update public.luxury_operating_expenses set description = name_text, category = category_text, paid_on = p_on,
    cents = p_cents, method = p_method, reference = reference_text
  where id = p_id returning * into saved;
  insert into public.luxury_operating_expense_events (store_id, expense_id, action, actor, closed_month, reason, before, after)
  values (p_store, p_id, 'edited', auth.uid(), in_closed_month, reason, to_jsonb(previous), to_jsonb(saved));
end;
$$;
revoke all on function public.update_luxury_operating_expense(uuid, uuid, text, text, date, bigint, text, text, text) from public, anon;
grant execute on function public.update_luxury_operating_expense(uuid, uuid, text, text, date, bigint, text, text, text) to authenticated;

create or replace function public.delete_luxury_operating_expense(p_store uuid, p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  previous public.luxury_operating_expenses;
  reason text := nullif(left(btrim(p_reason), 300), '');
  in_closed_month boolean;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_operating_expenses where id = p_id and store_id = p_store for update;
  if not found then return; end if;
  in_closed_month := private.luxury_expense_month_closed(p_store, previous.paid_on);
  if in_closed_month and (reason is null or length(reason) < 3) then
    raise exception 'El mes está cerrado: escribe el motivo para borrar el gasto.';
  end if;
  delete from public.luxury_operating_expenses where id = p_id;
  insert into public.luxury_operating_expense_events (store_id, expense_id, action, actor, closed_month, reason, before)
  values (p_store, p_id, 'deleted', auth.uid(), in_closed_month, reason, to_jsonb(previous));
end;
$$;
revoke all on function public.delete_luxury_operating_expense(uuid, uuid, text) from public, anon;
grant execute on function public.delete_luxury_operating_expense(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Liquidación por viaje: tarifa única cuando falta la provincia
-- ---------------------------------------------------------------------------
create or replace function private.folio_supplier_statement(p_store uuid, p_trip uuid, p_provider uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with tariffs as (
    select * from public.folio_supplier_tariffs t
    where t.store_id = p_store and t.provider_id = p_provider and t.active
  ), folios as (
    select f.* from public.luxury_service_folios f
    where f.store_id = p_store and f.trip_id = p_trip and not f.is_test and f.cancelled_at is null
  ), items as (
    select f.id as folio_id, f.folio, f.customer_name, f.recipient_contacts, l.value as line
    from folios f cross join lateral jsonb_array_elements(f.lines) l
  ), ships as (
    select i.*, (i.line->>'financeKey')::uuid as line_key, st.code as service_code,
      coalesce(pr.name, i.recipient_contacts->(i.line->>'recipientId')->>'province') as province
    from items i
    left join public.shipping_service_types st
      on st.id = case when i.line->>'serviceId' ~ '^[0-9a-f-]{36}$' then (i.line->>'serviceId')::uuid end
      and st.store_id = p_store
    left join public.shipping_recipients r
      on r.id = case when i.line->>'recipientId' ~ '^[0-9a-f-]{36}$' then (i.line->>'recipientId')::uuid end
      and r.store_id = p_store
    left join public.shipping_provinces pr on pr.id = r.province_id
    where i.line->>'kind' = 'shipment' and i.line ? 'financeKey'
      and i.line->>'providerId' = p_provider::text
  ), classified as (
    select s.*,
      case
        when s.line ? 'electronicsType' then 'air_electronics'
        when s.service_code like 'luxury-gold-%' or s.service_code like '%-sea%' then 'sea'
        when s.service_code like '%-air%' then
          case when s.line->>'cargoType' = 'durable' then 'air_durable' else 'air_misc' end
      end as category,
      case when s.line ? 'electronicsType' then 'electronics'
        when s.line->>'unit' = 'lb' then 'lb' else 'box' end as basis,
      case when private.folio_text_key(s.province) in ('la habana', 'habana', 'ciudad de la habana', 'artemisa', 'mayabeque')
        then 'havana' when s.province is not null then 'provinces' end as zone,
      coalesce((s.line->>'units')::numeric, 0) as units,
      (s.line->>'boxWeightLb')::numeric as box_weight,
      not exists (select 1 from public.folio_supplier_settlement_lines sl
        where sl.folio_id = s.folio_id and sl.line_key = (s.line->>'financeKey')::uuid) as pending
    from ships s
  ), base_charges as (
    select c.folio_id, c.line_key, c.category, t.id as tariff_id, t.label, t.price_cents, t.sort,
      case when c.basis = 'lb' then c.units when c.basis = 'box' then c.units else 1 end as qty
    from classified c
    join lateral (
      select t.* from tariffs t
      where t.category = c.category and t.charge = c.basis
        and (c.basis <> 'lb' or t.zone in (coalesce(c.zone, 'none'), 'any')
          -- Sin provincia: vale si el proveedor cobra lo mismo en todos los destinos.
          or (c.zone is null and not exists (select 1 from tariffs t2
            where t2.category = c.category and t2.charge = 'lb' and t2.price_cents <> t.price_cents)))
        and (c.basis <> 'box' or t.service_code = c.service_code)
        and (c.basis <> 'electronics' or t.electronics_type = c.line->>'electronicsType')
      order by case when t.zone = 'any' then 1 else 0 end, t.sort
      limit 1
    ) t on true
    where c.category is not null
  ), customs as (
    select c.folio_id, c.line_key, c.category, i.line->>'description' as description,
      coalesce((regexp_match(i.line->>'description', '·\s*(\d{1,3})\s'))[1]::integer, 1) as qty
    from classified c
    join items i on i.folio_id = c.folio_id and i.line->>'kind' = 'customs'
      and nullif(i.line->>'groupId', '') is not null and i.line->>'groupId' = c.line->>'groupId'
    where c.category is not null
  ), customs_charges as (
    select cu.folio_id, cu.line_key, cu.category, t.id as tariff_id, t.label, t.price_cents, t.sort, cu.qty::numeric as qty
    from customs cu
    join lateral (
      select t.* from tariffs t
      where t.charge = 'customs' and t.category = cu.category
        and exists (select 1 from unnest(string_to_array(t.keywords, ',')) k
          where btrim(k) <> '' and private.folio_text_key(cu.description) like '%' || private.folio_text_key(btrim(k)) || '%')
      order by t.sort limit 1
    ) t on true
  ), charges as (
    select *, round(qty * price_cents)::bigint as cents from base_charges
    union all
    select *, round(qty * price_cents)::bigint from customs_charges
  ), costs as (
    select c.folio_id, c.line_key, c.cents,
      coalesce((select sum(p.cents) from public.luxury_folio_supplier_payments p
        where p.folio_id = c.folio_id and p.line_key = c.line_key), 0) as paid
    from public.luxury_folio_supplier_costs c where c.store_id = p_store
  ), lines as (
    select c.*, coalesce(ch.cents, 0) as computed,
      coalesce(co.cents, 0) as registered, co.cents is not null as has_cost, coalesce(co.paid, 0) as paid,
      exists (select 1 from base_charges b where b.folio_id = c.folio_id and b.line_key = c.line_key) as has_tariff,
      case when c.basis = 'lb' then c.units else coalesce(c.box_weight, 0) end as weight,
      case when c.basis = 'box' then greatest(1, floor(c.units)::integer) else 1 end as pieces,
      array_remove(array[
        case when c.category is null then 'La modalidad no tiene categoría de proveedor' end,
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
    from classified c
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
  ), loose_customs as (
    select i.folio, i.line->>'description' as description, (i.line->>'cents')::bigint as cents,
      exists (select 1 from public.luxury_folio_supplier_costs co where co.store_id = p_store
        and co.folio_id = i.folio_id and co.line_key::text = i.line->>'financeKey') as has_cost
    from items i
    where i.line->>'kind' = 'customs' and i.line->>'providerId' = p_provider::text
  )
  select jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object(
        'category', g.category, 'pieces', g.pieces, 'weightLb', round(g.weight, 2),
        'missingWeight', (select count(*) from lines l where l.category = g.category
          and l.basis in ('box', 'electronics') and l.box_weight is null),
        'rows', coalesce((select jsonb_agg(jsonb_build_object('label', r.label, 'quantity', r.qty,
            'priceCents', r.price_cents, 'cents', r.cents) order by r.sort, r.label)
          from tariff_rows r where r.category = g.category), '[]'),
        'cents', coalesce((select sum(r.cents) from tariff_rows r where r.category = g.category), 0))
      order by array_position(array['air_misc','air_durable','air_electronics','sea'], g.category))
      from cat_groups g), '[]'),
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'folioId', l.folio_id, 'folio', l.folio, 'lineKey', l.line_key, 'customer', l.customer_name,
        'description', l.line->>'description', 'destination', l.line->>'destination', 'province', l.province,
        'category', l.category, 'zone', l.zone, 'weightLb', l.weight, 'pieces', l.pieces,
        'computedCents', l.computed, 'targetCents', greatest(l.computed, l.paid),
        'registeredCents', case when l.has_cost then l.registered end, 'paidCents', l.paid,
        'gift', l.line->>'gift' = 'true', 'blocking', to_jsonb(l.blocking), 'warnings', to_jsonb(l.warnings))
      order by l.folio, l.line->>'description') from lines l), '[]'),
    'computedCents', coalesce((select sum(greatest(l.computed, l.paid)) from lines l), 0),
    'tariffCents', coalesce((select sum(l.computed) from lines l), 0),
    'previouslyPaidCents', coalesce((select sum(l.paid) from lines l), 0),
    'blockingCount', coalesce((select count(*) from lines l where cardinality(l.blocking) > 0), 0),
    'customsWithOwnCost', coalesce((select jsonb_agg(jsonb_build_object('folio', c.folio, 'description', c.description))
      from loose_customs c where c.has_cost), '[]'),
    'settlements', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'paidOn', s.paid_on, 'method', s.method, 'reference', s.reference,
        'computedCents', s.computed_cents, 'invoiceCents', s.invoice_cents, 'noteCents', s.note_cents,
        'paidCents', s.paid_cents, 'noteReason', s.note_reason, 'recordedAt', s.recorded_at,
        'lineCount', (select count(*) from public.folio_supplier_settlement_lines sl where sl.settlement_id = s.id))
      order by s.recorded_at desc)
      from public.folio_supplier_settlements s
      where s.store_id = p_store and s.trip_id = p_trip and s.provider_id = p_provider), '[]')
  );
$$;

