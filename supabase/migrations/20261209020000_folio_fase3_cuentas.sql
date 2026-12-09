-- Facturación · Fase 3 (Luxury, 2026-12-08): cuentas con saldo, traspasos y gastos ligados.
--  1. Las «cuentas internas» (formas de pago de la agencia) son las cuentas: tipo (efectivo, checking,
--     saving, tarjeta, digital) y saldo inicial en una fecha. La tarjeta lleva saldo negativo (deuda).
--  2. Gastos y pagos a proveedores salen de una cuenta.
--  3. Traspasos entre cuentas, inyección de capital y retiro de utilidades.
--  4. Gastos con folio (rebajan su utilidad) y con proveedor; un gasto con proveedor puede quedar por pagar.
--  5. Saldos y movimientos por cuenta; utilidad de un folio.

-- ---------------------------------------------------------------------------
-- 1. Cuentas
-- ---------------------------------------------------------------------------
alter table public.luxury_folio_options
  add column account_type text check (account_type in ('cash', 'checking', 'saving', 'card', 'digital')),
  add column opening_cents bigint not null default 0 check (opening_cents between -100000000000 and 100000000000),
  add column opening_on date,
  add constraint luxury_folio_options_account_only_methods check (kind = 'method' or (account_type is null and opening_on is null and opening_cents = 0));

create or replace function private.luxury_account(p_store uuid, p_account uuid, p_require_active boolean default true)
returns public.luxury_folio_options language plpgsql stable security definer set search_path = '' as $$
declare entry public.luxury_folio_options;
begin
  select * into entry from public.luxury_folio_options
    where id = p_account and store_id = p_store and kind = 'method' and (active or not p_require_active);
  if not found then raise exception 'Selecciona una cuenta activa de la agencia.'; end if;
  return entry;
end;
$$;
revoke all on function private.luxury_account(uuid, uuid, boolean) from public, anon, authenticated;

create or replace function public.save_luxury_account(
  p_store uuid, p_id uuid, p_name text, p_type text, p_opening_cents bigint, p_opening_on date
)
returns public.luxury_folio_options language plpgsql security definer set search_path = '' as $$
declare saved public.luxury_folio_options;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Solo un administrador puede configurar las cuentas.'; end if;
  if p_type is null or p_type not in ('cash', 'checking', 'saving', 'card', 'digital') then raise exception 'Elige el tipo de cuenta.'; end if;
  if p_opening_on is null or p_opening_on > (now() at time zone 'America/New_York')::date then
    raise exception 'Indica la fecha del saldo inicial (no puede ser futura).';
  end if;
  if p_opening_cents is null or abs(p_opening_cents) > 100000000000 then raise exception 'Saldo inicial inválido.'; end if;
  if p_id is null then
    if nullif(btrim(p_name), '') is null or length(btrim(p_name)) > 100 then raise exception 'Escribe el nombre de la cuenta.'; end if;
    insert into public.luxury_folio_options (store_id, kind, name, account_type, opening_cents, opening_on)
    values (p_store, 'method', btrim(p_name), p_type, p_opening_cents, p_opening_on) returning * into saved;
  else
    update public.luxury_folio_options set account_type = p_type, opening_cents = p_opening_cents, opening_on = p_opening_on,
      name = coalesce(nullif(btrim(p_name), ''), name)
    where id = p_id and store_id = p_store and kind = 'method' returning * into saved;
    if not found then raise exception 'La cuenta ya no existe.'; end if;
  end if;
  return saved;
exception when unique_violation then
  raise exception 'Ya hay una cuenta o forma de pago con ese nombre.';
end;
$$;
revoke all on function public.save_luxury_account(uuid, uuid, text, text, bigint, date) from public, anon;
grant execute on function public.save_luxury_account(uuid, uuid, text, text, bigint, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 2 y 4. Gastos: cuenta, folio, proveedor y por pagar
-- ---------------------------------------------------------------------------
alter table public.luxury_operating_expenses
  add column account_id uuid references public.luxury_folio_options(id),
  add column folio_id uuid references public.luxury_service_folios(id) on delete set null,
  add column provider_id uuid references public.luxury_folio_options(id),
  add column provider_name text,
  add column settled_on date;
update public.luxury_operating_expenses set settled_on = paid_on where settled_on is null;
alter table public.luxury_operating_expenses alter column method drop not null,
  add constraint luxury_expenses_settled_or_payable check (
    (settled_on is not null and method is not null) or (settled_on is null and provider_id is not null and account_id is null));
-- Compatibilidad: quien registra o edita un gasto con las funciones anteriores lo deja pagado en su fecha.
create or replace function private.luxury_expense_settled_default()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.settled_on is null and new.provider_id is null then
    new.settled_on := new.paid_on;
  elsif tg_op = 'UPDATE' and old.settled_on is not null and old.settled_on = old.paid_on
    and new.settled_on is not distinct from old.settled_on and new.paid_on <> old.paid_on then
    new.settled_on := new.paid_on;
  end if;
  return new;
end;
$$;
create trigger luxury_expense_settled_default before insert or update on public.luxury_operating_expenses
  for each row execute function private.luxury_expense_settled_default();

create index luxury_expenses_account on public.luxury_operating_expenses (store_id, account_id, settled_on) where account_id is not null;
create index luxury_expenses_folio on public.luxury_operating_expenses (store_id, folio_id) where folio_id is not null;
create index luxury_expenses_payable on public.luxury_operating_expenses (store_id, paid_on) where settled_on is null;

alter table public.luxury_operating_expense_events drop constraint luxury_operating_expense_events_action_check,
  add constraint luxury_operating_expense_events_action_check check (action in ('edited', 'deleted', 'paid'));

alter table public.luxury_folio_supplier_payments add column account_id uuid references public.luxury_folio_options(id);
create index luxury_supplier_payments_account on public.luxury_folio_supplier_payments (store_id, account_id, paid_on) where account_id is not null;

-- Valida y normaliza los datos de un gasto (crear o editar).
create or replace function private.luxury_expense_fields(p_store uuid, p_expense jsonb, p_pending boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  description text := left(btrim(p_expense->>'description'), 200);
  category text := left(btrim(p_expense->>'category'), 80);
  expense_type text := coalesce(p_expense->>'type', 'variable');
  cents bigint := (p_expense->>'cents')::bigint;
  incurred date := (p_expense->>'on')::date;
  method text := nullif(p_expense->>'method', '');
  account_ref uuid := nullif(p_expense->>'accountId', '')::uuid;
  folio_ref uuid := nullif(p_expense->>'folioId', '')::uuid;
  provider public.luxury_folio_options;
begin
  if nullif(description, '') is null or nullif(category, '') is null then raise exception 'Indica la categoría y descripción del gasto.'; end if;
  if expense_type not in ('fixed', 'variable') then raise exception 'Indica si el gasto es fijo o variable.'; end if;
  if cents is null or cents not between 1 and 100000000 then raise exception 'Importe inválido.'; end if;
  if incurred is null or incurred > (now() at time zone 'America/New_York')::date then raise exception 'La fecha del gasto no puede ser futura.'; end if;
  if nullif(p_expense->>'providerId', '') is not null then
    select * into provider from public.luxury_folio_options
      where id = (p_expense->>'providerId')::uuid and store_id = p_store and kind = 'provider';
    if not found then raise exception 'El proveedor ya no está disponible.'; end if;
  end if;
  if folio_ref is not null and not exists (select 1 from public.luxury_service_folios f where f.id = folio_ref and f.store_id = p_store and not f.is_test) then
    raise exception 'El folio no pertenece a la agencia.';
  end if;
  if p_pending then
    if provider.id is null then raise exception 'Un gasto por pagar necesita el proveedor.'; end if;
    method := null;
    account_ref := null;
  else
    if method is null or method not in ('Cash','Cash App','Zelle','Crédito o débito','Cheque','Money order','Transferencia bancaria') then
      raise exception 'Selecciona la forma de pago.';
    end if;
    if account_ref is not null then perform private.luxury_account(p_store, account_ref, false); end if;
  end if;
  return jsonb_build_object('description', description, 'category', category, 'type', expense_type, 'cents', cents,
    'on', incurred, 'method', method, 'accountId', account_ref, 'folioId', folio_ref, 'providerId', provider.id, 'providerName', provider.name,
    'reference', nullif(left(btrim(p_expense->>'reference'), 120), ''));
end;
$$;
revoke all on function private.luxury_expense_fields(uuid, jsonb, boolean) from public, anon, authenticated;

create or replace function public.save_luxury_expense(p_store uuid, p_id uuid, p_expense jsonb)
returns public.luxury_operating_expenses language plpgsql security definer set search_path = '' as $$
declare
  saved public.luxury_operating_expenses;
  pending boolean := coalesce((p_expense->>'pending')::boolean, false);
  f jsonb;
  template uuid := nullif(p_expense->>'templateId', '')::uuid;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  if p_id is null then raise exception 'El gasto requiere un identificador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into saved from public.luxury_operating_expenses where id = p_id and store_id = p_store;
  if found then return saved; end if;
  f := private.luxury_expense_fields(p_store, p_expense, pending);
  if private.luxury_expense_month_closed(p_store, (f->>'on')::date) then raise exception 'La fecha del gasto pertenece a un mes cerrado.'; end if;
  if template is not null and not exists (select 1 from public.luxury_expense_templates where id = template and store_id = p_store) then
    raise exception 'El gasto fijo ya no existe.';
  end if;
  insert into public.luxury_operating_expenses (id, store_id, description, category, cents, paid_on, method, reference, recorded_by,
    expense_type, template_id, account_id, folio_id, provider_id, provider_name, settled_on)
  values (p_id, p_store, f->>'description', f->>'category', (f->>'cents')::bigint, (f->>'on')::date, f->>'method', f->>'reference', auth.uid(),
    f->>'type', template, (f->>'accountId')::uuid, (f->>'folioId')::uuid, (f->>'providerId')::uuid, f->>'providerName',
    case when pending then null else (f->>'on')::date end)
  returning * into saved;
  return saved;
end;
$$;
revoke all on function public.save_luxury_expense(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_luxury_expense(uuid, uuid, jsonb) to authenticated;

create or replace function public.update_luxury_expense(p_store uuid, p_id uuid, p_expense jsonb, p_reason text default null)
returns public.luxury_operating_expenses language plpgsql security definer set search_path = '' as $$
declare
  previous public.luxury_operating_expenses;
  saved public.luxury_operating_expenses;
  f jsonb;
  pending boolean;
  reason text := nullif(left(btrim(p_reason), 300), '');
  in_closed_month boolean;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_operating_expenses where id = p_id and store_id = p_store for update;
  if not found then raise exception 'El gasto ya no existe.'; end if;
  pending := previous.settled_on is null;
  f := private.luxury_expense_fields(p_store, p_expense, pending);
  in_closed_month := private.luxury_expense_month_closed(p_store, previous.paid_on) or private.luxury_expense_month_closed(p_store, (f->>'on')::date);
  if in_closed_month and (reason is null or length(reason) < 3) then raise exception 'El mes está cerrado: escribe el motivo de la corrección.'; end if;
  update public.luxury_operating_expenses set description = f->>'description', category = f->>'category', expense_type = f->>'type',
    cents = (f->>'cents')::bigint, paid_on = (f->>'on')::date, method = f->>'method', reference = f->>'reference',
    account_id = (f->>'accountId')::uuid, folio_id = (f->>'folioId')::uuid, provider_id = (f->>'providerId')::uuid,
    provider_name = f->>'providerName', settled_on = case when pending then null else (f->>'on')::date end
  where id = p_id returning * into saved;
  if to_jsonb(saved) - 'recorded_at' is distinct from to_jsonb(previous) - 'recorded_at' then
    insert into public.luxury_operating_expense_events (store_id, expense_id, action, actor, closed_month, reason, before, after)
    values (p_store, p_id, 'edited', auth.uid(), in_closed_month, reason, to_jsonb(previous), to_jsonb(saved));
  end if;
  return saved;
end;
$$;
revoke all on function public.update_luxury_expense(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.update_luxury_expense(uuid, uuid, jsonb, text) to authenticated;

-- Pagar un gasto que quedó por pagar al proveedor.
create or replace function public.pay_luxury_expense(
  p_store uuid, p_id uuid, p_on date, p_account uuid, p_method text, p_reference text
)
returns public.luxury_operating_expenses language plpgsql security definer set search_path = '' as $$
declare
  previous public.luxury_operating_expenses;
  saved public.luxury_operating_expenses;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_operating_expenses where id = p_id and store_id = p_store for update;
  if not found then raise exception 'El gasto ya no existe.'; end if;
  if previous.settled_on is not null then return previous; end if;
  perform private.validate_luxury_cash_outflow(p_store, p_on, previous.cents, p_method);
  if p_account is not null then perform private.luxury_account(p_store, p_account); end if;
  update public.luxury_operating_expenses set settled_on = p_on, account_id = p_account, method = p_method,
    reference = coalesce(nullif(left(btrim(p_reference), 120), ''), reference)
  where id = p_id returning * into saved;
  insert into public.luxury_operating_expense_events (store_id, expense_id, action, actor, before, after)
  values (p_store, p_id, 'paid', auth.uid(), to_jsonb(previous), to_jsonb(saved));
  return saved;
end;
$$;
revoke all on function public.pay_luxury_expense(uuid, uuid, date, uuid, text, text) from public, anon;
grant execute on function public.pay_luxury_expense(uuid, uuid, date, uuid, text, text) to authenticated;

-- Pagos a proveedores desde una cuenta (envuelven las funciones existentes).
create or replace function public.add_luxury_supplier_payment_from_account(
  p_store uuid, p_folio uuid, p_line uuid, p_id uuid, p_on date, p_cents bigint, p_method text, p_reference text, p_account uuid
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_account is not null then perform private.luxury_account(p_store, p_account); end if;
  perform public.add_luxury_supplier_payment(p_store, p_folio, p_line, p_id, p_on, p_cents, p_method, p_reference);
  update public.luxury_folio_supplier_payments set account_id = p_account
  where id = p_id and store_id = p_store and account_id is distinct from p_account;
end;
$$;
revoke all on function public.add_luxury_supplier_payment_from_account(uuid, uuid, uuid, uuid, date, bigint, text, text, uuid) from public, anon;
grant execute on function public.add_luxury_supplier_payment_from_account(uuid, uuid, uuid, uuid, date, bigint, text, text, uuid) to authenticated;

create or replace function public.apply_folio_supplier_settlement_from_account(
  p_store uuid, p_trip uuid, p_provider uuid, p_id uuid, p_expected_cents bigint,
  p_invoice_cents bigint, p_on date, p_method text, p_reference text, p_note_reason text, p_account uuid
)
returns public.folio_supplier_settlements language plpgsql security definer set search_path = '' as $$
declare saved public.folio_supplier_settlements;
begin
  if p_account is not null then perform private.luxury_account(p_store, p_account); end if;
  saved := public.apply_folio_supplier_settlement(p_store, p_trip, p_provider, p_id, p_expected_cents,
    p_invoice_cents, p_on, p_method, p_reference, p_note_reason);
  update public.luxury_folio_supplier_payments set account_id = p_account
  where settlement_id = p_id and store_id = p_store and account_id is distinct from p_account;
  return saved;
end;
$$;
revoke all on function public.apply_folio_supplier_settlement_from_account(uuid, uuid, uuid, uuid, bigint, bigint, date, text, text, text, uuid) from public, anon;
grant execute on function public.apply_folio_supplier_settlement_from_account(uuid, uuid, uuid, uuid, bigint, bigint, date, text, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Traspasos
-- ---------------------------------------------------------------------------
create table public.luxury_account_transfers (
  id uuid primary key,
  store_id uuid not null references public.stores(id),
  kind text not null check (kind in ('transfer', 'capital_in', 'owner_draw')),
  from_account_id uuid references public.luxury_folio_options(id),
  to_account_id uuid references public.luxury_folio_options(id),
  cents bigint not null check (cents between 1 and 100000000),
  transfer_on date not null,
  reference text,
  note text,
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  check ((kind = 'transfer' and from_account_id is not null and to_account_id is not null and from_account_id <> to_account_id)
    or (kind = 'capital_in' and from_account_id is null and to_account_id is not null)
    or (kind = 'owner_draw' and from_account_id is not null and to_account_id is null))
);
alter table public.luxury_account_transfers enable row level security;
revoke all on public.luxury_account_transfers from public, anon, authenticated;
grant select on public.luxury_account_transfers to authenticated;
create policy luxury_account_transfers_read on public.luxury_account_transfers
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
create index luxury_account_transfers_store on public.luxury_account_transfers (store_id, transfer_on desc);

create table public.luxury_account_events (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id),
  transfer_id uuid not null,
  action text not null check (action in ('deleted')),
  actor uuid,
  occurred_at timestamptz not null default clock_timestamp(),
  reason text,
  before jsonb not null
);
alter table public.luxury_account_events enable row level security;
revoke all on public.luxury_account_events from public, anon, authenticated;
grant select on public.luxury_account_events to authenticated;
create policy luxury_account_events_read on public.luxury_account_events
  for select to authenticated using (private.can_manage_luxury_folios(store_id));

create or replace function public.save_luxury_account_transfer(
  p_store uuid, p_id uuid, p_kind text, p_from uuid, p_to uuid, p_cents bigint, p_on date, p_reference text, p_note text
)
returns public.luxury_account_transfers language plpgsql security definer set search_path = '' as $$
declare saved public.luxury_account_transfers;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Solo un administrador puede registrar traspasos.'; end if;
  if p_id is null then raise exception 'El traspaso requiere un identificador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into saved from public.luxury_account_transfers where id = p_id and store_id = p_store;
  if found then return saved; end if;
  if p_kind is null or p_kind not in ('transfer', 'capital_in', 'owner_draw') then raise exception 'Elige el tipo de movimiento.'; end if;
  if p_cents is null or p_cents not between 1 and 100000000 then raise exception 'Importe inválido.'; end if;
  if p_on is null or p_on > (now() at time zone 'America/New_York')::date then raise exception 'La fecha no puede ser futura.'; end if;
  if private.luxury_expense_month_closed(p_store, p_on) then raise exception 'La fecha pertenece a un mes cerrado.'; end if;
  if p_kind in ('transfer', 'owner_draw') then
    if p_from is null then raise exception 'Elige la cuenta de donde sale el dinero.'; end if;
    perform private.luxury_account(p_store, p_from);
  end if;
  if p_kind in ('transfer', 'capital_in') then
    if p_to is null then raise exception 'Elige la cuenta a donde entra el dinero.'; end if;
    perform private.luxury_account(p_store, p_to);
  end if;
  if p_kind = 'transfer' and p_from = p_to then raise exception 'Elige dos cuentas distintas.'; end if;
  insert into public.luxury_account_transfers (id, store_id, kind, from_account_id, to_account_id, cents, transfer_on, reference, note, recorded_by)
  values (p_id, p_store, p_kind, case when p_kind <> 'capital_in' then p_from end, case when p_kind <> 'owner_draw' then p_to end,
    p_cents, p_on, nullif(left(btrim(p_reference), 120), ''), nullif(left(btrim(p_note), 300), ''), auth.uid())
  returning * into saved;
  return saved;
end;
$$;
revoke all on function public.save_luxury_account_transfer(uuid, uuid, text, uuid, uuid, bigint, date, text, text) from public, anon;
grant execute on function public.save_luxury_account_transfer(uuid, uuid, text, uuid, uuid, bigint, date, text, text) to authenticated;

create or replace function public.delete_luxury_account_transfer(p_store uuid, p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  previous public.luxury_account_transfers;
  reason text := nullif(left(btrim(p_reason), 300), '');
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Solo un administrador puede borrar traspasos.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_account_transfers where id = p_id and store_id = p_store for update;
  if not found then return; end if;
  if private.luxury_expense_month_closed(p_store, previous.transfer_on) and (reason is null or length(reason) < 3) then
    raise exception 'El mes está cerrado: escribe el motivo para borrar el traspaso.';
  end if;
  delete from public.luxury_account_transfers where id = p_id;
  insert into public.luxury_account_events (store_id, transfer_id, action, actor, reason, before)
  values (p_store, p_id, 'deleted', auth.uid(), reason, to_jsonb(previous));
end;
$$;
revoke all on function public.delete_luxury_account_transfer(uuid, uuid, text) from public, anon;
grant execute on function public.delete_luxury_account_transfer(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Saldos, movimientos y utilidad del folio
-- ---------------------------------------------------------------------------
create or replace function private.luxury_account_movements(p_store uuid)
returns table (account_id uuid, on_date date, kind text, cents bigint, label text, ref_id uuid, folio_id uuid, recorded_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select (p->>'methodId')::uuid, (p->>'receivedOn')::date,
    case when p->>'kind' = 'refund' then 'refund' else 'payment' end,
    (p->>'cents')::numeric::bigint,
    case when p->>'kind' = 'refund' then 'Reembolso · ' else 'Cobro · ' end || 'folio ' || f.folio::text || ' · ' || f.customer_name,
    nullif(p->>'id', '')::uuid, f.id, f.created_at
  from public.luxury_service_folios f cross join lateral jsonb_array_elements(f.payments) p
  where f.store_id = p_store and not f.is_test and nullif(p->>'methodId', '') is not null and nullif(p->>'receivedOn', '') is not null
  union all
  select e.account_id, e.settled_on, 'expense', -e.cents, 'Gasto · ' || e.category || ' · ' || e.description, e.id, e.folio_id, e.recorded_at
  from public.luxury_operating_expenses e
  where e.store_id = p_store and e.account_id is not null and e.settled_on is not null
  union all
  select sp.account_id, sp.paid_on, 'supplier_payment', -sp.cents,
    'Pago a ' || coalesce(c.provider_name, 'proveedor') || ' · folio ' || f.folio::text, sp.id, sp.folio_id, sp.recorded_at
  from public.luxury_folio_supplier_payments sp
  join public.luxury_service_folios f on f.id = sp.folio_id
  left join public.luxury_folio_supplier_costs c on c.folio_id = sp.folio_id and c.line_key = sp.line_key
  where sp.store_id = p_store and sp.account_id is not null
  union all
  select t.from_account_id, t.transfer_on, case when t.kind = 'owner_draw' then 'owner_draw' else 'transfer_out' end, -t.cents,
    case when t.kind = 'owner_draw' then 'Retiro de utilidades' else 'Traspaso a ' || coalesce(o.name, 'otra cuenta') end
      || coalesce(' · ' || t.note, ''), t.id, null, t.recorded_at
  from public.luxury_account_transfers t left join public.luxury_folio_options o on o.id = t.to_account_id
  where t.store_id = p_store and t.from_account_id is not null
  union all
  select t.to_account_id, t.transfer_on, case when t.kind = 'capital_in' then 'capital_in' else 'transfer_in' end, t.cents,
    case when t.kind = 'capital_in' then 'Inyección de capital' else 'Traspaso desde ' || coalesce(o.name, 'otra cuenta') end
      || coalesce(' · ' || t.note, ''), t.id, null, t.recorded_at
  from public.luxury_account_transfers t left join public.luxury_folio_options o on o.id = t.from_account_id
  where t.store_id = p_store and t.to_account_id is not null;
$$;
revoke all on function private.luxury_account_movements(uuid) from public, anon, authenticated;

create or replace function public.get_luxury_accounts(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'name', o.name, 'active', o.active, 'type', o.account_type,
      'openingCents', o.opening_cents, 'openingOn', o.opening_on,
      'balanceCents', case when o.account_type is not null then o.opening_cents + coalesce((
        select sum(m.cents) from private.luxury_account_movements(p_store) m
        where m.account_id = o.id and m.on_date >= o.opening_on), 0) end)
      order by o.active desc, o.name)
    from public.luxury_folio_options o where o.store_id = p_store and o.kind = 'method'), '[]');
end;
$$;
revoke all on function public.get_luxury_accounts(uuid) from public, anon;
grant execute on function public.get_luxury_accounts(uuid) to authenticated;

create or replace function public.get_luxury_account_movements(p_store uuid, p_account uuid, p_from date, p_until date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  account public.luxury_folio_options;
  start_on date;
  before_cents bigint;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  account := private.luxury_account(p_store, p_account, false);
  if account.account_type is null or account.opening_on is null then raise exception 'Configura el tipo y el saldo inicial de la cuenta.'; end if;
  start_on := greatest(coalesce(p_from, account.opening_on), account.opening_on);
  if p_until is not null and p_until < start_on then raise exception 'Revisa el rango de fechas.'; end if;
  select account.opening_cents + coalesce(sum(m.cents), 0) into before_cents
  from private.luxury_account_movements(p_store) m
  where m.account_id = p_account and m.on_date >= account.opening_on and m.on_date < start_on;
  return jsonb_build_object('openingOn', account.opening_on, 'from', start_on, 'startingCents', before_cents,
    'movements', coalesce((select jsonb_agg(jsonb_build_object('on', m.on_date, 'kind', m.kind, 'cents', m.cents, 'label', m.label,
        'refId', m.ref_id, 'folioId', m.folio_id) order by m.on_date, m.recorded_at, m.ref_id)
      from private.luxury_account_movements(p_store) m
      where m.account_id = p_account and m.on_date >= start_on and (p_until is null or m.on_date <= p_until)), '[]'));
end;
$$;
revoke all on function public.get_luxury_account_movements(uuid, uuid, date, date) from public, anon;
grant execute on function public.get_luxury_account_movements(uuid, uuid, date, date) to authenticated;

-- Utilidad del folio: total menos costos de proveedores y gastos ligados.
create or replace function public.get_luxury_folio_margin(p_store uuid, p_folio uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  invoice public.luxury_service_folios;
  supplier bigint;
  expenses bigint;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  select * into invoice from public.luxury_service_folios where id = p_folio and store_id = p_store;
  if not found then raise exception 'El folio no existe.'; end if;
  select coalesce(sum(cents), 0) into supplier from public.luxury_folio_supplier_costs where folio_id = p_folio and store_id = p_store;
  select coalesce(sum(cents), 0) into expenses from public.luxury_operating_expenses where folio_id = p_folio and store_id = p_store;
  return jsonb_build_object('totalCents', invoice.total_cents, 'supplierCents', supplier, 'expenseCents', expenses,
    'marginCents', invoice.total_cents - supplier - expenses,
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'description', e.description, 'category', e.category,
        'cents', e.cents, 'on', e.paid_on, 'provider', e.provider_name, 'pending', e.settled_on is null) order by e.paid_on)
      from public.luxury_operating_expenses e where e.folio_id = p_folio and e.store_id = p_store), '[]'));
end;
$$;
revoke all on function public.get_luxury_folio_margin(uuid, uuid) from public, anon;
grant execute on function public.get_luxury_folio_margin(uuid, uuid) to authenticated;
