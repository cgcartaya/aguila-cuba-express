-- Liquidación de proveedores por viaje, teléfonos/tablets/laptops y obsequios de envío.
--
-- 1. Tarifas del proveedor (folio_supplier_tariffs): lo que el proveedor cobra a la
--    agencia por libra (según zona Habana/Artemisa/Mayabeque o provincias), por caja,
--    por equipo (teléfono, tablet, laptop) y por adicionales de aduana (bocina, colchón…).
-- 2. Resumen por viaje y proveedor (get_folio_supplier_statement) que reproduce la
--    factura del proveedor: Aérea miscelánea, Aérea duradero, Aérea teléfonos y Marítima.
-- 3. Aplicar el pago de una vez (apply_folio_supplier_settlement): fija el costo de cada
--    envío según la tarifa, registra los pagos por línea y guarda la diferencia con la
--    factura real del proveedor como nota de crédito o débito.
-- 4. Facturación: categoría independiente de teléfonos/tablets/laptops (peso + tarifa
--    arancelaria), peso obligatorio de cada caja dorada y obsequio de un envío completo
--    o de un monto del envío.
-- 5. Finanzas: las notas entran en costos y pagos a proveedores; los obsequios se
--    muestran como gasto del mes sin contarse dos veces.

begin;

-- ---------------------------------------------------------------------------
-- 1. Tarifas del proveedor
-- ---------------------------------------------------------------------------
create table if not exists public.folio_supplier_tariffs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  provider_id uuid not null references public.luxury_folio_options(id) on delete cascade,
  category text not null check (category in ('air_misc','air_durable','air_electronics','sea')),
  charge text not null check (charge in ('lb','box','electronics','customs')),
  zone text not null default 'any' check (zone in ('any','havana','provinces')),
  service_code text,
  electronics_type text check (electronics_type in ('phone','tablet','laptop')),
  keywords text,
  label text not null check (length(btrim(label)) between 1 and 120),
  price_cents bigint not null check (price_cents between 0 and 100000000),
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint folio_supplier_tariffs_box check ((charge = 'box') = (service_code is not null)),
  constraint folio_supplier_tariffs_electronics check ((charge = 'electronics') = (electronics_type is not null)),
  constraint folio_supplier_tariffs_customs check ((charge = 'customs') = (nullif(btrim(keywords), '') is not null)),
  constraint folio_supplier_tariffs_zone check (charge = 'lb' or zone = 'any')
);
create index if not exists folio_supplier_tariffs_provider_idx
  on public.folio_supplier_tariffs (store_id, provider_id, category, sort);

alter table public.folio_supplier_tariffs enable row level security;
drop policy if exists folio_supplier_tariffs_read on public.folio_supplier_tariffs;
create policy folio_supplier_tariffs_read on public.folio_supplier_tariffs
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
revoke all on public.folio_supplier_tariffs from anon, authenticated;
grant select on public.folio_supplier_tariffs to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Liquidaciones
-- ---------------------------------------------------------------------------
create table if not exists public.folio_supplier_settlements (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  trip_id uuid not null references public.shipping_trips(id),
  provider_id uuid not null references public.luxury_folio_options(id),
  provider_name text not null,
  computed_cents bigint not null,
  previously_paid_cents bigint not null,
  invoice_cents bigint not null check (invoice_cents between 0 and 100000000),
  note_cents bigint not null,
  paid_cents bigint not null check (paid_cents >= 0),
  note_reason text,
  paid_on date not null,
  method text not null,
  reference text,
  statement jsonb not null,
  recorded_by uuid,
  recorded_at timestamptz not null default now()
);
create index if not exists folio_supplier_settlements_trip_idx
  on public.folio_supplier_settlements (store_id, trip_id, provider_id, paid_on desc);

create table if not exists public.folio_supplier_settlement_lines (
  settlement_id uuid not null references public.folio_supplier_settlements(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  folio_id uuid not null references public.luxury_service_folios(id) on delete cascade,
  line_key uuid not null,
  computed_cents bigint not null,
  primary key (folio_id, line_key)
);
create index if not exists folio_supplier_settlement_lines_settlement_idx
  on public.folio_supplier_settlement_lines (settlement_id);

alter table public.luxury_folio_supplier_payments
  add column if not exists settlement_id uuid references public.folio_supplier_settlements(id) on delete cascade;
create index if not exists luxury_folio_supplier_payments_settlement_idx
  on public.luxury_folio_supplier_payments (settlement_id) where settlement_id is not null;

alter table public.folio_supplier_settlements enable row level security;
alter table public.folio_supplier_settlement_lines enable row level security;
drop policy if exists folio_supplier_settlements_read on public.folio_supplier_settlements;
create policy folio_supplier_settlements_read on public.folio_supplier_settlements
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
drop policy if exists folio_supplier_settlement_lines_read on public.folio_supplier_settlement_lines;
create policy folio_supplier_settlement_lines_read on public.folio_supplier_settlement_lines
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
revoke all on public.folio_supplier_settlements, public.folio_supplier_settlement_lines from anon, authenticated;
grant select on public.folio_supplier_settlements, public.folio_supplier_settlement_lines to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Gestión de tarifas
-- ---------------------------------------------------------------------------
create or replace function public.save_folio_supplier_tariff(p_store uuid, p_id uuid, p_values jsonb)
returns public.folio_supplier_tariffs language plpgsql security definer set search_path = '' as $$
declare
  saved public.folio_supplier_tariffs;
  v_provider uuid := (p_values->>'provider_id')::uuid;
  v_charge text := p_values->>'charge';
  v_price numeric := (p_values->>'price')::numeric;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if not exists (select 1 from public.luxury_folio_options where id = v_provider and store_id = p_store and kind = 'provider')
    then raise exception 'Selecciona un proveedor de Facturación.'; end if;
  if v_price is null or v_price < 0 or v_price > 1000000 or v_price <> round(v_price, 2)
    then raise exception 'Indica un precio válido con hasta dos decimales.'; end if;
  if v_charge = 'box' and not exists (select 1 from public.shipping_service_types
    where store_id = p_store and code = p_values->>'service_code')
    then raise exception 'La caja seleccionada no existe en el catálogo.'; end if;
  if p_id is null then
    insert into public.folio_supplier_tariffs
      (store_id, provider_id, category, charge, zone, service_code, electronics_type, keywords, label, price_cents, sort, active)
    values (p_store, v_provider, p_values->>'category', v_charge,
      coalesce(nullif(p_values->>'zone', ''), 'any'),
      case when v_charge = 'box' then p_values->>'service_code' end,
      case when v_charge = 'electronics' then p_values->>'electronics_type' end,
      case when v_charge = 'customs' then nullif(btrim(p_values->>'keywords'), '') end,
      btrim(p_values->>'label'), round(v_price * 100)::bigint,
      coalesce((p_values->>'sort')::integer, 0), coalesce((p_values->>'active')::boolean, true))
    returning * into saved;
  else
    update public.folio_supplier_tariffs set
      provider_id = v_provider, category = p_values->>'category', charge = v_charge,
      zone = coalesce(nullif(p_values->>'zone', ''), 'any'),
      service_code = case when v_charge = 'box' then p_values->>'service_code' end,
      electronics_type = case when v_charge = 'electronics' then p_values->>'electronics_type' end,
      keywords = case when v_charge = 'customs' then nullif(btrim(p_values->>'keywords'), '') end,
      label = btrim(p_values->>'label'), price_cents = round(v_price * 100)::bigint,
      sort = coalesce((p_values->>'sort')::integer, sort),
      active = coalesce((p_values->>'active')::boolean, active), updated_at = now()
    where id = p_id and store_id = p_store
    returning * into saved;
    if not found then raise exception 'La tarifa no existe.'; end if;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_folio_supplier_tariff(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_folio_supplier_tariff(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Resumen del viaje por proveedor
-- ---------------------------------------------------------------------------
create or replace function private.folio_text_key(p_value text)
returns text language sql immutable set search_path = '' as $$
  select translate(lower(coalesce(p_value, '')), 'áéíóúüñ', 'aeiouun');
$$;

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
        and (c.basis <> 'lb' or t.zone in (coalesce(c.zone, 'none'), 'any'))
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
        case when c.line->>'gift' = 'true' then 'Obsequio: se paga igual al proveedor' end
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
revoke all on function private.folio_supplier_statement(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.get_folio_supplier_statement(p_store uuid, p_trip uuid, p_provider uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if not exists (select 1 from public.shipping_trips where id = p_trip and store_id = p_store)
    then raise exception 'El viaje no pertenece a la agencia.'; end if;
  return private.folio_supplier_statement(p_store, p_trip, p_provider);
end;
$$;
revoke all on function public.get_folio_supplier_statement(uuid, uuid, uuid) from public, anon;
grant execute on function public.get_folio_supplier_statement(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Aplicar y anular la liquidación
-- ---------------------------------------------------------------------------
create or replace function public.apply_folio_supplier_settlement(
  p_store uuid, p_trip uuid, p_provider uuid, p_id uuid, p_expected_cents bigint,
  p_invoice_cents bigint, p_on date, p_method text, p_reference text, p_note_reason text
)
returns public.folio_supplier_settlements language plpgsql security definer set search_path = '' as $$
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
  if found then return saved; end if;

  select * into trip from public.shipping_trips where id = p_trip and store_id = p_store;
  if not found then raise exception 'El viaje no pertenece a la agencia.'; end if;
  select * into provider from public.luxury_folio_options where id = p_provider and store_id = p_store and kind = 'provider';
  if not found then raise exception 'Selecciona un proveedor.'; end if;

  v_statement := private.folio_supplier_statement(p_store, p_trip, p_provider);
  if jsonb_array_length(v_statement->'lines') = 0 then raise exception 'No hay envíos pendientes de liquidar en este viaje.'; end if;
  if (v_statement->>'blockingCount')::integer > 0
    then raise exception 'Hay envíos sin tarifa o sin provincia. Corrígelos antes de aplicar el pago.'; end if;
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
      where folio_id = invoice.id and line_key = (item->>'lineKey')::uuid;
    if coalesce(previous, 0) <> target then
      if private.luxury_folio_closed(invoice) then
        raise exception 'El folio % pertenece a un mes cerrado y su costo no coincide con la tarifa.', lpad(invoice.folio::text, 6, '0');
      end if;
      if target = 0 then
        delete from public.luxury_folio_supplier_costs where folio_id = invoice.id and line_key = (item->>'lineKey')::uuid;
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
$$;
revoke all on function public.apply_folio_supplier_settlement(uuid, uuid, uuid, uuid, bigint, bigint, date, text, text, text) from public, anon;
grant execute on function public.apply_folio_supplier_settlement(uuid, uuid, uuid, uuid, bigint, bigint, date, text, text, text) to authenticated;

create or replace function public.void_folio_supplier_settlement(p_store uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  saved public.folio_supplier_settlements;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into saved from public.folio_supplier_settlements where id = p_id and store_id = p_store for update;
  if not found then raise exception 'La liquidación no existe.'; end if;
  if exists (select 1 from private.luxury_folio_months where store_id = p_store
    and month = date_trunc('month', saved.paid_on)::date)
    then raise exception 'El pago pertenece a un mes cerrado.'; end if;
  -- Los pagos y las líneas se eliminan en cascada; el costo por tarifa se conserva.
  delete from public.folio_supplier_settlements where id = p_id;
end;
$$;
revoke all on function public.void_folio_supplier_settlement(uuid, uuid) from public, anon;
grant execute on function public.void_folio_supplier_settlement(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Tarifas iniciales de TBTM para Luxury (según la factura del proveedor)
-- ---------------------------------------------------------------------------
insert into public.folio_supplier_tariffs
  (store_id, provider_id, category, charge, zone, service_code, electronics_type, keywords, label, price_cents, sort)
select o.store_id, o.id, v.category, v.charge, v.zone, v.service_code, v.electronics_type, v.keywords, v.label, v.price_cents, v.sort
from public.luxury_folio_options o
join public.stores s on s.id = o.store_id and s.slug = 'luxury-travel-point'
cross join (values
  ('air_misc', 'lb', 'provinces', null, null, null, 'ENVIOS- ENTREGA PUERTA PROVINCIA', 220, 10),
  ('air_misc', 'lb', 'havana', null, null, null, 'ENVIOS- ENTREGA PUERTA HAB/MYB/ART.', 220, 20),
  ('air_durable', 'lb', 'provinces', null, null, null, 'ENVIOS- ENTREGA PUERTA PROVINCIA', 220, 10),
  ('air_durable', 'lb', 'havana', null, null, null, 'ENVIOS- ENTREGA PUERTA HAB/MYB/ART.', 220, 20),
  ('air_durable', 'customs', 'any', null, null, 'bocina,equipo de musica', 'AD BOCINA O EQUIPO DE MUSICA', 1500, 30),
  ('air_electronics', 'electronics', 'any', null, 'phone', null, 'CELULAR/TABLET', 2500, 10),
  ('air_electronics', 'electronics', 'any', null, 'tablet', null, 'CELULAR/TABLET', 2500, 10),
  ('air_electronics', 'electronics', 'any', null, 'laptop', null, 'LAPTOP', 5000, 20),
  ('sea', 'lb', 'any', null, null, null, 'ENVIOS- MARITIMO', 100, 10),
  ('sea', 'box', 'any', 'luxury-gold-12', null, null, 'ENVIO MARITIMO- CAJA COMPLETA 12X12', 3000, 20),
  ('sea', 'box', 'any', 'luxury-gold-15', null, null, 'ENVIO MARITIMO- CAJA COMPLETA 15X15', 4500, 30),
  ('sea', 'box', 'any', 'luxury-gold-22', null, null, 'ENVIO MARITIMO- CAJA COMPLETA 22X22', 12000, 40),
  ('sea', 'customs', 'any', null, null, 'bocina,equipo de musica', 'AD BOCINA O EQUIPO DE MUSICA', 1500, 50),
  ('sea', 'customs', 'any', null, null, 'colchon', 'AD COLCHONES', 1500, 60)
) as v(category, charge, zone, service_code, electronics_type, keywords, label, price_cents, sort)
where o.kind = 'provider' and o.name = 'TBTM – Envío Cargo'
  and not exists (select 1 from public.folio_supplier_tariffs t where t.provider_id = o.id);

commit;
