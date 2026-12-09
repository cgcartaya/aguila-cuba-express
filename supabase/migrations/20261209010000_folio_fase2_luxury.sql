-- Facturación · Fase 2 de las correcciones pedidas por Luxury (2026-12-08)
--  1. Vuelos: solo ida / ida y vuelta y equipaje incluido (artículo personal, carry-on, maletas facturadas).
--  2. Peso volumétrico (solo aéreo): catálogo editable por agencia (TVs y otros) o por medidas; se cobra el mayor.
--  3. Cancelar un servicio con penalidad: queda la penalidad como ingreso y se reembolsa el resto.
--  4. Gastos fijos y variables: tipo de gasto y gastos fijos mensuales que se repiten.

create or replace function pg_temp.patch(p_text text, p_old text, p_new text, p_expected integer)
returns text language plpgsql as $$
declare n_found integer := (length(p_text) - length(replace(p_text, p_old, ''))) / length(p_old);
begin
  if n_found <> p_expected then raise exception 'Parche no aplicable: se esperaban % y hay % de «%»', p_expected, n_found, left(p_old, 60); end if;
  return replace(p_text, p_old, p_new);
end;
$$;

alter table public.luxury_folio_events drop constraint luxury_folio_events_action_check,
  add constraint luxury_folio_events_action_check check (action in (
    'issued','edited','payment','refund','cancelled','reopened','document_edited','supplier_cost_changed',
    'payment_edited','supplier_changed','service_cancelled'));

-- ---------------------------------------------------------------------------
-- 1 y 2. Guardado de la factura: vuelos y peso volumétrico
-- ---------------------------------------------------------------------------
do $$
declare d text := pg_get_functiondef(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
begin
  d := pg_temp.patch(d, $a$array['Pasajeros', 'Aerolínea', 'Itinerario', 'Fechas', 'Localizador']$a$,
    $a$array['Pasajeros', 'Aerolínea', 'Itinerario', 'Fechas', 'Localizador', 'Tipo de viaje', 'Equipaje']$a$, 3);
  d := pg_temp.patch(d, $a$raise exception 'Indica la fecha de inicio del servicio (ida, entrada o recogida).';$a$,
    $a$raise exception 'Indica la fecha de inicio del servicio (ida, entrada o recogida).';
      end if;
      if line->>'kind' like 'flight\_%' and (
        coalesce(nullif(btrim(line->'serviceDetails'->>'Tipo de viaje'), ''), 'Ida y vuelta') not in ('Solo ida', 'Ida y vuelta')
        or (line->'serviceDetails'->>'Tipo de viaje' = 'Solo ida' and service_end is not null)) then
        raise exception 'Revisa el tipo de viaje: un vuelo de solo ida no lleva fecha de regreso.';$a$, 1);
  d := pg_temp.patch(d, $a$      description := service.name;
$a$, $a$      description := service.name;
      -- Peso volumétrico: solo aéreo por libra; se cobra el mayor entre el peso real y el volumétrico.
      if line ? 'volumetricLb' then
        if service.billing_mode <> 'per_lb' or service.code !~ '(^|-)(air|aereo)(-|$)' then
          raise exception 'El peso volumétrico solo se aplica a envíos aéreos por libra.';
        end if;
        if (line->>'volumetricLb')::numeric is null or (line->>'volumetricLb')::numeric not between 0.01 and 100000
          or (line->>'realWeightLb')::numeric is null or (line->>'realWeightLb')::numeric not between 0 and 100000
          or units <> greatest(round((line->>'realWeightLb')::numeric, 2), round((line->>'volumetricLb')::numeric, 2)) then
          raise exception 'El peso a cobrar debe ser el mayor entre el peso real y el volumétrico.';
        end if;
      end if;
$a$, 1);
  d := pg_temp.patch(d, $a$'contents', nullif(left(btrim(line->>'contents'), 1000), ''),$a$,
    $a$'contents', nullif(left(btrim(line->>'contents'), 1000), ''),
        'realWeightLb', case when line ? 'volumetricLb' then round((line->>'realWeightLb')::numeric, 2) end,
        'volumetricLb', case when line ? 'volumetricLb' then round((line->>'volumetricLb')::numeric, 2) end,
        'volumetricNote', case when line ? 'volumetricLb' then nullif(left(btrim(line->>'volumetricNote'), 300), '') end,$a$, 1);
  execute d;

  -- La agenda no muestra servicios cancelados (solo queda su penalidad en la factura).
  d := pg_get_functiondef('public.get_folio_service_agenda(uuid,date,date)'::regprocedure);
  d := pg_temp.patch(d, $a$and e.day between p_from and p_until$a$,
    $a$and not coalesce((l->>'serviceCancelled')::boolean, false)
      and e.day between p_from and p_until$a$, 1);
  execute d;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Catálogo de peso volumétrico
-- ---------------------------------------------------------------------------
create table public.folio_volumetric_items (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  weight_lb numeric(10,2) not null check (weight_lb between 0.01 and 10000),
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  unique (store_id, name)
);
alter table public.folio_volumetric_items enable row level security;
revoke all on public.folio_volumetric_items from public, anon, authenticated;
grant select on public.folio_volumetric_items to authenticated;
create policy folio_volumetric_items_read on public.folio_volumetric_items
  for select to authenticated using (private.can_access_luxury_folios(store_id));

-- Guarda la lista completa: los que no vienen se eliminan (las facturas ya guardan nombre y peso).
create or replace function public.save_folio_volumetric_items(p_store uuid, p_items jsonb)
returns setof public.folio_volumetric_items language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  item_no integer := 0;
  kept uuid[] := '{}';
  saved_id uuid;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Solo un administrador puede cambiar el catálogo.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    raise exception 'Lista de artículos inválida.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  for item in select value from jsonb_array_elements(p_items) loop
    item_no := item_no + 1;
    if nullif(btrim(item->>'name'), '') is null or length(btrim(item->>'name')) > 80
      or (item->>'weightLb')::numeric is null or (item->>'weightLb')::numeric not between 0.01 and 10000 then
      raise exception 'Revisa el artículo %: nombre y peso en libras (hasta dos decimales).', item_no;
    end if;
    if nullif(item->>'id', '') is not null and exists (select 1 from public.folio_volumetric_items
      where id = (item->>'id')::uuid and store_id = p_store) then
      update public.folio_volumetric_items set name = btrim(item->>'name'), weight_lb = round((item->>'weightLb')::numeric, 2),
        active = coalesce((item->>'active')::boolean, true), sort = item_no
      where id = (item->>'id')::uuid returning id into saved_id;
    else
      insert into public.folio_volumetric_items (store_id, name, weight_lb, active, sort)
      values (p_store, btrim(item->>'name'), round((item->>'weightLb')::numeric, 2), coalesce((item->>'active')::boolean, true), item_no)
      on conflict (store_id, name) do update set weight_lb = excluded.weight_lb, active = excluded.active, sort = excluded.sort
      returning id into saved_id;
    end if;
    kept := kept || saved_id;
  end loop;
  delete from public.folio_volumetric_items where store_id = p_store and id <> all(kept);
  return query select * from public.folio_volumetric_items where store_id = p_store order by sort, name;
exception when unique_violation then
  raise exception 'Hay dos artículos con el mismo nombre.';
end;
$$;
revoke all on function public.save_folio_volumetric_items(uuid, jsonb) from public, anon;
grant execute on function public.save_folio_volumetric_items(uuid, jsonb) to authenticated;

-- Pesos volumétricos que entregó Luxury para TVs por avión.
insert into public.folio_volumetric_items (store_id, name, weight_lb, sort)
select s.id, v.name, v.weight_lb, v.sort from public.stores s
cross join (values ('TV de 32 pulgadas', 18, 1), ('TV de 40 pulgadas', 34, 2), ('TV de 43 pulgadas', 38, 3),
  ('TV de 50 pulgadas', 54, 4), ('TV de 55 pulgadas', 69, 5)) v(name, weight_lb, sort)
where s.slug = 'luxury-travel-point'
on conflict (store_id, name) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Cancelar un servicio con penalidad
-- ---------------------------------------------------------------------------
create or replace function public.cancel_luxury_folio_service(
  p_store uuid, p_id uuid, p_revision integer, p_line uuid, p_penalty_cents bigint, p_reason text, p_refund jsonb default null
)
returns public.luxury_service_folios language plpgsql security definer set search_path = '' as $$
declare
  invoice public.luxury_service_folios;
  concept jsonb;
  idx integer;
  reason text := nullif(left(btrim(p_reason), 300), '');
  current_cents bigint;
  next_total bigint;
  excess bigint;
  label text;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Solo un administrador puede cancelar un servicio.'; end if;
  if reason is null or length(reason) < 3 then raise exception 'Escribe el motivo de la cancelación.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_id for update;
  if not found or invoice.is_test or invoice.cancelled_at is not null or private.luxury_folio_closed(invoice) then
    raise exception 'Solo puedes cancelar servicios de un folio operativo abierto.';
  end if;
  if invoice.revision <> p_revision then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;
  select item, (position - 1)::integer into concept, idx
    from jsonb_array_elements(invoice.lines) with ordinality as rows(item, position)
    where item->>'financeKey' = p_line::text;
  if concept is null then raise exception 'El servicio ya no está en la factura.'; end if;
  if concept->>'kind' not in ('flight_cuba','flight_international','flight_domestic','hotel','hotel_cuba','car_rental',
    'cruise','group_travel','passport','immigration','other') then
    raise exception 'Este concepto no se cancela con penalidad. Edita la factura para quitarlo.';
  end if;
  if coalesce((concept->>'serviceCancelled')::boolean, false) then raise exception 'Ese servicio ya está cancelado.'; end if;
  if exists (select 1 from jsonb_array_elements(invoice.lines) l where l ? 'invoiceDiscountBps') then
    raise exception 'La factura tiene un descuento porcentual: quítalo antes de cancelar un servicio.';
  end if;
  current_cents := (concept->>'cents')::bigint;
  if p_penalty_cents is null or p_penalty_cents < 0 or p_penalty_cents > current_cents then
    raise exception 'La penalidad debe estar entre $0 y el importe del servicio.';
  end if;
  next_total := invoice.total_cents - current_cents + p_penalty_cents;
  if next_total < 0 then raise exception 'El total de la factura no puede quedar negativo.'; end if;
  excess := invoice.paid_cents - next_total;
  if excess > 0 then
    if p_refund is null or (p_refund->>'cents')::bigint is distinct from excess then
      raise exception 'Registra el reembolso de % al cliente.', to_char(excess / 100.0, 'FM$999,999,990.00');
    end if;
    invoice := public.refund_luxury_folio_payment(p_store, p_id, p_revision, p_refund || jsonb_build_object('reason', reason));
  elsif p_refund is not null then
    raise exception 'No hay nada que reembolsar: lo cobrado no supera el nuevo total.';
  end if;

  label := 'Penalidad por cancelación · ' || (concept->>'description');
  concept := (concept - array['grossCents','discountFixedCents','discountBps','discountCents','gift','giftUnitCostCents','giftDiscount'])
    || jsonb_build_object('description', left(label, 250), 'units', 1, 'unitPrice', p_penalty_cents / 100.0, 'cents', p_penalty_cents,
      'serviceCancelled', true, 'originalCents', current_cents, 'cancellationReason', reason);
  update public.luxury_service_folios set
    lines = jsonb_set(lines, array[idx::text], concept), total_cents = next_total, revision = revision + 1
  where id = p_id returning * into invoice;
  insert into public.luxury_folio_events (store_id, folio_id, action, actor, detail)
  values (p_store, p_id, 'service_cancelled', auth.uid(), jsonb_build_object(
    'lineKey', p_line, 'description', label, 'beforeCents', current_cents, 'cents', p_penalty_cents,
    'refundCents', greatest(excess, 0), 'reason', reason));
  return invoice;
end;
$$;
revoke all on function public.cancel_luxury_folio_service(uuid, uuid, integer, uuid, bigint, text, jsonb) from public, anon;
grant execute on function public.cancel_luxury_folio_service(uuid, uuid, integer, uuid, bigint, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Gastos fijos y variables
-- ---------------------------------------------------------------------------
create table public.luxury_expense_templates (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  description text not null check (length(btrim(description)) between 1 and 200),
  category text not null check (length(btrim(category)) between 1 and 80),
  method text,
  cents bigint check (cents between 1 and 100000000),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.luxury_expense_templates enable row level security;
revoke all on public.luxury_expense_templates from public, anon, authenticated;
grant select on public.luxury_expense_templates to authenticated;
create policy luxury_expense_templates_read on public.luxury_expense_templates
  for select to authenticated using (private.can_manage_luxury_folios(store_id));

alter table public.luxury_operating_expenses
  add column expense_type text not null default 'variable' check (expense_type in ('fixed', 'variable')),
  add column template_id uuid references public.luxury_expense_templates(id) on delete set null;
create index luxury_expenses_template on public.luxury_operating_expenses (store_id, template_id, paid_on) where template_id is not null;

create or replace function public.save_luxury_expense_template(
  p_store uuid, p_id uuid, p_description text, p_category text, p_method text, p_cents bigint, p_active boolean
)
returns public.luxury_expense_templates language plpgsql security definer set search_path = '' as $$
declare saved public.luxury_expense_templates;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if nullif(btrim(p_description), '') is null or nullif(btrim(p_category), '') is null then
    raise exception 'Indica la categoría y descripción del gasto fijo.';
  end if;
  if p_method is not null and p_method not in ('Cash','Cash App','Zelle','Crédito o débito','Cheque','Money order','Transferencia bancaria') then
    raise exception 'Forma de pago inválida.';
  end if;
  if p_cents is not null and p_cents not between 1 and 100000000 then raise exception 'Importe inválido.'; end if;
  if p_id is not null then
    update public.luxury_expense_templates set description = left(btrim(p_description), 200), category = left(btrim(p_category), 80),
      method = p_method, cents = p_cents, active = coalesce(p_active, true)
    where id = p_id and store_id = p_store returning * into saved;
    if not found then raise exception 'El gasto fijo ya no existe.'; end if;
  else
    insert into public.luxury_expense_templates (store_id, description, category, method, cents, active)
    values (p_store, left(btrim(p_description), 200), left(btrim(p_category), 80), p_method, p_cents, coalesce(p_active, true))
    returning * into saved;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_luxury_expense_template(uuid, uuid, text, text, text, bigint, boolean) from public, anon;
grant execute on function public.save_luxury_expense_template(uuid, uuid, text, text, text, bigint, boolean) to authenticated;

create or replace function public.record_luxury_operating_expense(
  p_store uuid, p_id uuid, p_description text, p_category text, p_on date, p_cents bigint,
  p_method text, p_reference text, p_type text, p_template uuid default null
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_type is null or p_type not in ('fixed', 'variable') then raise exception 'Indica si el gasto es fijo o variable.'; end if;
  if p_template is not null and not exists (select 1 from public.luxury_expense_templates where id = p_template and store_id = p_store) then
    raise exception 'El gasto fijo ya no existe.';
  end if;
  perform public.add_luxury_operating_expense(p_store, p_id, p_description, p_category, p_on, p_cents, p_method, p_reference);
  update public.luxury_operating_expenses set expense_type = p_type, template_id = p_template
  where id = p_id and store_id = p_store and (expense_type, template_id) is distinct from (p_type, p_template);
end;
$$;
revoke all on function public.record_luxury_operating_expense(uuid, uuid, text, text, date, bigint, text, text, text, uuid) from public, anon;
grant execute on function public.record_luxury_operating_expense(uuid, uuid, text, text, date, bigint, text, text, text, uuid) to authenticated;

-- Editar también el tipo (fijo o variable).
drop function public.update_luxury_operating_expense(uuid, uuid, text, text, date, bigint, text, text, text);
create function public.update_luxury_operating_expense(
  p_store uuid, p_id uuid, p_description text, p_category text, p_on date, p_cents bigint,
  p_method text, p_reference text, p_reason text default null, p_type text default null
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
  type_text text;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if nullif(name_text, '') is null or nullif(category_text, '') is null
    then raise exception 'Indica la categoría y descripción del gasto.'; end if;
  if p_on is null or p_on > (now() at time zone 'America/New_York')::date
    or p_cents is null or p_cents not between 1 and 100000000
    or p_method is null or p_method not in ('Cash','Cash App','Zelle','Crédito o débito','Cheque','Money order','Transferencia bancaria')
    then raise exception 'Verifica la fecha, el método y el importe.'; end if;
  if p_type is not null and p_type not in ('fixed', 'variable') then raise exception 'Indica si el gasto es fijo o variable.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_operating_expenses where id = p_id and store_id = p_store for update;
  if not found then raise exception 'El gasto ya no existe.'; end if;
  type_text := coalesce(p_type, previous.expense_type);
  if row(previous.description, previous.category, previous.paid_on, previous.cents, previous.method, previous.reference, previous.expense_type)
    is not distinct from row(name_text, category_text, p_on, p_cents, p_method, reference_text, type_text) then return; end if;
  in_closed_month := private.luxury_expense_month_closed(p_store, previous.paid_on) or private.luxury_expense_month_closed(p_store, p_on);
  if in_closed_month and (reason is null or length(reason) < 3) then
    raise exception 'El mes está cerrado: escribe el motivo de la corrección.';
  end if;
  update public.luxury_operating_expenses set description = name_text, category = category_text, paid_on = p_on,
    cents = p_cents, method = p_method, reference = reference_text, expense_type = type_text
  where id = p_id returning * into saved;
  insert into public.luxury_operating_expense_events (store_id, expense_id, action, actor, closed_month, reason, before, after)
  values (p_store, p_id, 'edited', auth.uid(), in_closed_month, reason, to_jsonb(previous), to_jsonb(saved));
end;
$$;
revoke all on function public.update_luxury_operating_expense(uuid, uuid, text, text, date, bigint, text, text, text, text) from public, anon;
grant execute on function public.update_luxury_operating_expense(uuid, uuid, text, text, date, bigint, text, text, text, text) to authenticated;
