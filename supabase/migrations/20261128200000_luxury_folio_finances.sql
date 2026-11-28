create table public.luxury_folio_supplier_costs (
  folio_id uuid not null references public.luxury_service_folios(id) on delete cascade,
  line_key uuid not null,
  store_id uuid not null references public.stores(id),
  provider_id uuid not null,
  provider_name text not null,
  service_kind text not null,
  cents bigint not null check (cents between 1 and 100000000),
  primary key (folio_id, line_key)
);
create table public.luxury_folio_supplier_payments (
  id uuid primary key,
  folio_id uuid not null,
  line_key uuid not null,
  store_id uuid not null references public.stores(id),
  cents bigint not null check (cents between 1 and 100000000),
  paid_on date not null,
  method text not null,
  reference text,
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  foreign key (folio_id, line_key) references public.luxury_folio_supplier_costs(folio_id,line_key) on delete restrict
);
create table public.luxury_operating_expenses (
  id uuid primary key,
  store_id uuid not null references public.stores(id),
  description text not null,
  category text not null,
  cents bigint not null check (cents between 1 and 100000000),
  paid_on date not null,
  method text not null,
  reference text,
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp()
);

alter table public.luxury_folio_supplier_costs enable row level security;
alter table public.luxury_folio_supplier_payments enable row level security;
alter table public.luxury_operating_expenses enable row level security;
revoke all on public.luxury_folio_supplier_costs, public.luxury_folio_supplier_payments, public.luxury_operating_expenses from public, anon, authenticated;
grant select on public.luxury_folio_supplier_costs, public.luxury_folio_supplier_payments, public.luxury_operating_expenses to authenticated;
grant execute on function private.can_manage_luxury_folios(uuid) to authenticated;
create policy luxury_supplier_costs_read on public.luxury_folio_supplier_costs
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
create policy luxury_supplier_payments_read on public.luxury_folio_supplier_payments
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
create policy luxury_operating_expenses_read on public.luxury_operating_expenses
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
create index luxury_costs_store on public.luxury_folio_supplier_costs (store_id, provider_id);
create index luxury_supplier_payments_cost on public.luxury_folio_supplier_payments (folio_id, line_key);
create index luxury_supplier_payments_store_date on public.luxury_folio_supplier_payments (store_id, paid_on);
create index luxury_expenses_store_date on public.luxury_operating_expenses (store_id, paid_on desc, id);

create function private.luxury_folio_finance_keys()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.is_test then return new; end if;
  select coalesce(jsonb_agg(
    case when line ? 'financeKey' then line else line || jsonb_build_object('financeKey', gen_random_uuid()) end
    order by position), '[]')
  into new.lines
  from jsonb_array_elements(new.lines) with ordinality as item(line, position);

  if tg_op = 'UPDATE' and exists (
    select 1 from public.luxury_folio_supplier_costs cost
    where cost.folio_id = new.id and not exists (
      select 1 from jsonb_array_elements(new.lines) line
      where line->>'financeKey' = cost.line_key::text and line->>'providerId' = cost.provider_id::text
    )
  ) then raise exception 'Retira el costo pendiente antes de quitar su servicio o cambiar su proveedor.'; end if;
  return new;
end;
$$;
revoke all on function private.luxury_folio_finance_keys() from public, anon, authenticated;
create trigger assign_luxury_finance_keys before insert or update of lines on public.luxury_service_folios
  for each row execute function private.luxury_folio_finance_keys();
-- Assign stable keys to the existing concepts without changing their quantities or amounts.
update public.luxury_service_folios set lines = lines where not is_test;

alter table public.luxury_folio_events drop constraint luxury_folio_events_action_check,
  add constraint luxury_folio_events_action_check
  check (action in ('issued','edited','payment','cancelled','reopened','document_edited','supplier_cost_changed'));

create function public.set_luxury_supplier_cost(
  p_store uuid, p_folio uuid, p_line uuid, p_cents bigint, p_expected bigint
)
returns void language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  concept jsonb;
  previous bigint;
  paid bigint;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_folio for update;
  if not found or invoice.is_test or invoice.cancelled_at is not null or private.luxury_folio_closed(invoice)
    then raise exception 'El folio debe estar abierto para cambiar su costo.'; end if;
  select line into concept from jsonb_array_elements(invoice.lines) line where line->>'financeKey' = p_line::text;
  if not found or nullif(concept->>'providerId','') is null
    then raise exception 'Asigna un proveedor al concepto antes de registrar el costo.'; end if;
  select cents into previous from public.luxury_folio_supplier_costs where folio_id = p_folio and line_key = p_line;
  if previous is not distinct from p_cents then return; end if;
  if previous is distinct from p_expected then raise exception 'El costo cambió. Actualiza el folio.'; end if;
  select coalesce(sum(cents),0) into paid from public.luxury_folio_supplier_payments
    where folio_id = p_folio and line_key = p_line;
  if coalesce(p_cents,0) < paid then raise exception 'El costo no puede quedar por debajo de los pagos registrados.'; end if;
  if p_cents is null then
    delete from public.luxury_folio_supplier_costs where folio_id = p_folio and line_key = p_line;
  else
    if p_cents not between 1 and 100000000 then raise exception 'Costo inválido.'; end if;
    insert into public.luxury_folio_supplier_costs
      (folio_id,line_key,store_id,provider_id,provider_name,service_kind,cents)
    values (p_folio,p_line,p_store,(concept->>'providerId')::uuid,
      coalesce(nullif(concept->>'providerName',''),'Proveedor'),concept->>'kind',p_cents)
    on conflict (folio_id,line_key) do update set cents = excluded.cents;
  end if;
  insert into public.luxury_folio_events(store_id,folio_id,action,actor,detail)
    values (p_store,p_folio,'supplier_cost_changed',auth.uid(),
      jsonb_build_object('lineKey',p_line,'beforeCents',previous,'afterCents',p_cents));
end;
$$;

create function private.validate_luxury_cash_outflow(p_store uuid, p_on date, p_cents bigint, p_method text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_on is null or p_on > (now() at time zone 'America/New_York')::date
    or p_cents is null or p_cents not between 1 and 100000000
    or p_method is null or p_method not in ('Cash','Cash App','Zelle','Crédito o débito','Cheque','Money order','Transferencia bancaria')
    then raise exception 'Verifica la fecha, el método y el importe.'; end if;
  if exists (select 1 from private.luxury_folio_months where store_id = p_store and month = date_trunc('month',p_on)::date)
    then raise exception 'La fecha del movimiento pertenece a un mes cerrado.'; end if;
end;
$$;
revoke all on function private.validate_luxury_cash_outflow(uuid,date,bigint,text) from public, anon, authenticated;

create function public.add_luxury_supplier_payment(
  p_store uuid, p_folio uuid, p_line uuid, p_id uuid, p_on date, p_cents bigint, p_method text, p_reference text
)
returns void language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  previous public.luxury_folio_supplier_payments;
  cost bigint;
  paid bigint;
  reference_text text := nullif(left(btrim(p_reference),120),'');
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  if p_id is null then raise exception 'El pago requiere un identificador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_folio_supplier_payments where id=p_id and store_id=p_store;
  if found then
    if row(previous.folio_id,previous.line_key,previous.paid_on,previous.cents,previous.method,previous.reference)
      is not distinct from row(p_folio,p_line,p_on,p_cents,p_method,reference_text) then return; end if;
    raise exception 'El identificador ya corresponde a otro pago.';
  end if;
  perform private.validate_luxury_cash_outflow(p_store,p_on,p_cents,p_method);
  select * into invoice from public.luxury_service_folios where store_id=p_store and id=p_folio for update;
  if not found or invoice.is_test or invoice.cancelled_at is not null
    then raise exception 'El folio operativo no está disponible.'; end if;
  select cents into cost from public.luxury_folio_supplier_costs where store_id=p_store and folio_id=p_folio and line_key=p_line;
  if not found then raise exception 'Registra el costo del proveedor antes del pago.'; end if;
  select coalesce(sum(cents),0) into paid from public.luxury_folio_supplier_payments where folio_id=p_folio and line_key=p_line;
  if p_cents > cost-paid then raise exception 'El pago supera el saldo del proveedor.'; end if;
  insert into public.luxury_folio_supplier_payments
    (id,folio_id,line_key,store_id,cents,paid_on,method,reference,recorded_by)
    values (p_id,p_folio,p_line,p_store,p_cents,p_on,p_method,reference_text,auth.uid());
end;
$$;

create function public.add_luxury_operating_expense(
  p_store uuid, p_id uuid, p_description text, p_category text, p_on date, p_cents bigint, p_method text, p_reference text
)
returns void language plpgsql security definer set search_path='' as $$
declare
  previous public.luxury_operating_expenses;
  name_text text := left(btrim(p_description),200);
  category_text text := left(btrim(p_category),80);
  reference_text text := nullif(left(btrim(p_reference),120),'');
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  if p_id is null or nullif(name_text,'') is null or nullif(category_text,'') is null
    then raise exception 'Indica la categoría y descripción del gasto.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into previous from public.luxury_operating_expenses where id=p_id and store_id=p_store;
  if found then
    if row(previous.description,previous.category,previous.paid_on,previous.cents,previous.method,previous.reference)
      is not distinct from row(name_text,category_text,p_on,p_cents,p_method,reference_text) then return; end if;
    raise exception 'El identificador ya corresponde a otro gasto.';
  end if;
  perform private.validate_luxury_cash_outflow(p_store,p_on,p_cents,p_method);
  insert into public.luxury_operating_expenses(id,store_id,description,category,cents,paid_on,method,reference,recorded_by)
    values(p_id,p_store,name_text,category_text,p_cents,p_on,p_method,reference_text,auth.uid());
end;
$$;

revoke all on function public.set_luxury_supplier_cost(uuid,uuid,uuid,bigint,bigint),
  public.add_luxury_supplier_payment(uuid,uuid,uuid,uuid,date,bigint,text,text),
  public.add_luxury_operating_expense(uuid,uuid,text,text,date,bigint,text,text) from public, anon;
grant execute on function public.set_luxury_supplier_cost(uuid,uuid,uuid,bigint,bigint),
  public.add_luxury_supplier_payment(uuid,uuid,uuid,uuid,date,bigint,text,text),
  public.add_luxury_operating_expense(uuid,uuid,text,text,date,bigint,text,text) to authenticated;

alter policy luxury_folio_events_read on public.luxury_folio_events
  using (private.can_access_luxury_folios(store_id)
    and (action <> 'supplier_cost_changed' or private.can_manage_luxury_folios(store_id)));

create function public.get_luxury_finance_report(p_store uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report jsonb;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  if p_from > p_until then raise exception 'El intervalo de fechas no es válido.'; end if;

  with operational as materialized (
    select f.*, (f.created_at at time zone 'America/New_York')::date as issue_day
    from public.luxury_service_folios f where f.store_id=p_store and not f.is_test
  ), active_folios as materialized (
    select * from operational where cancelled_at is null
  ), issued as (
    select * from active_folios where (p_from is null or issue_day>=p_from) and (p_until is null or issue_day<=p_until)
  ), customer_payments as (
    select nullif(payment->>'receivedOn','')::date as movement_day, (payment->>'cents')::bigint as cents
    from active_folios cross join lateral jsonb_array_elements(payments) as payment
  ), receipts as (
    select * from customer_payments where movement_day is not null
      and (p_from is null or movement_day>=p_from) and (p_until is null or movement_day<=p_until)
  ), supplier_paid as (
    select * from public.luxury_folio_supplier_payments
    where store_id=p_store and (p_from is null or paid_on>=p_from) and (p_until is null or paid_on<=p_until)
  ), expenses as (
    select * from public.luxury_operating_expenses
    where store_id=p_store and (p_from is null or paid_on>=p_from) and (p_until is null or paid_on<=p_until)
  ), supplier_paid_to_date as (
    select folio_id,line_key,sum(cents) as cents from public.luxury_folio_supplier_payments
    where store_id=p_store group by folio_id,line_key
  ), costs as (
    select c.*, coalesce(p.cents,0) as paid_cents, f.issue_day
    from public.luxury_folio_supplier_costs c join active_folios f on f.id=c.folio_id
    left join supplier_paid_to_date p on p.folio_id=c.folio_id and p.line_key=c.line_key
    where c.store_id=p_store
  ), period_costs as (
    select * from costs where (p_from is null or issue_day>=p_from) and (p_until is null or issue_day<=p_until)
  ), provider_balances as (
    select provider_id, max(provider_name) as provider, sum(cents) as cents, sum(paid_cents) as paid,
      sum(cents-paid_cents) as due
    from costs group by provider_id having sum(cents-paid_cents)>0
  ), first_visit as (
    select customer_id,min(issue_day) as first_day from active_folios group by customer_id
  ), month_customers as (
    select to_char(f.issue_day,'YYYY-MM') as month, f.customer_id, min(v.first_day) as first_day
    from issued f join first_visit v using(customer_id) group by 1,2
  ), monthly_events as (
    select to_char(issue_day,'YYYY-MM') as month,'billed' as kind,total_cents as cents from issued
    union all select to_char(movement_day,'YYYY-MM'),'received',cents from receipts
    union all select to_char(paid_on,'YYYY-MM'),'supplierPaid',cents from supplier_paid
    union all select to_char(paid_on,'YYYY-MM'),'expenses',cents from expenses
    union all select month,case when to_char(first_day,'YYYY-MM')=month then 'new' else 'returning' end,1 from month_customers
  ), monthly as (
    select month,coalesce(sum(cents) filter(where kind='billed'),0) as billed,
      coalesce(sum(cents) filter(where kind='received'),0) as received,
      coalesce(sum(cents) filter(where kind='supplierPaid'),0) as supplier_paid,
      coalesce(sum(cents) filter(where kind='expenses'),0) as expenses,
      coalesce(sum(cents) filter(where kind='new'),0) as new_customers,
      coalesce(sum(cents) filter(where kind='returning'),0) as returning_customers
    from monthly_events group by month
  ), service_events as (
    select case when line->>'kind'='shipment' then line->>'description' else line->>'kind' end as service,
      (line->>'cents')::bigint as billed, 0::bigint as costs
    from issued cross join lateral jsonb_array_elements(lines) line
    union all
    select case when c.service_kind='shipment' then line->>'description' else c.service_kind end,0,c.cents
    from period_costs c join issued f on f.id=c.folio_id
    cross join lateral jsonb_array_elements(f.lines) line
    where line->>'financeKey'=c.line_key::text
  ), services as (
    select service,sum(billed) as billed,sum(costs) as costs from service_events group by service
  ), expense_categories as (
    select category,count(*) as count,sum(cents) as cents from expenses group by category
  )
  select jsonb_build_object(
    'billed', coalesce((select sum(total_cents) from issued),0),
    'received', coalesce((select sum(cents) from receipts),0),
    'undatedReceipts', coalesce((select sum(cents) from customer_payments where movement_day is null),0),
    'customerDue', coalesce((select sum(total_cents-paid_cents) from active_folios where payment_control),0),
    'supplierCosts', coalesce((select sum(cents) from period_costs),0),
    'supplierPaid', coalesce((select sum(cents) from supplier_paid),0),
    'supplierDue', coalesce((select sum(due) from provider_balances),0),
    'expenses', coalesce((select sum(cents) from expenses),0),
    'providers', coalesce((select jsonb_agg(to_jsonb(p) order by due desc,provider) from provider_balances p),'[]'),
    'monthly', coalesce((select jsonb_agg(to_jsonb(m) order by month desc) from monthly m),'[]'),
    'services', coalesce((select jsonb_agg(to_jsonb(s) order by billed desc,service) from services s),'[]'),
    'expenseCategories', coalesce((select jsonb_agg(to_jsonb(e) order by cents desc,category) from expense_categories e),'[]')
  ) into report;
  return report;
end;
$$;
revoke all on function public.get_luxury_finance_report(uuid,date,date) from public, anon;
grant execute on function public.get_luxury_finance_report(uuid,date,date) to authenticated;

create or replace function public.read_luxury_folio_document(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'folio', f.folio, 'created_at', f.created_at, 'customer_name', f.customer_name,
    'sender_contact', f.sender_contact, 'recipient_contacts', f.recipient_contacts,
    'total_cents', f.total_cents, 'paid_cents', f.paid_cents, 'payment_control', f.payment_control,
    'cancelled_at', f.cancelled_at, 'document_details', f.document_details,
    'lines', coalesce((
      select jsonb_agg(line - array['providerId','providerName','productId','serviceId','groupId','financeKey'] order by position)
      from jsonb_array_elements(f.lines) with ordinality as item(line, position)
    ), '[]'),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('publicMethod', payment->>'publicMethod',
        'receivedOn', payment->>'receivedOn', 'reference', payment->>'reference', 'cents', payment->'cents') order by position)
      from jsonb_array_elements(f.payments) with ordinality as item(payment, position)
    ), '[]')
  )
  from private.luxury_folio_document_links link
  join public.luxury_service_folios f on f.id = link.folio_id
  join public.stores s on s.id = f.store_id
  where link.token = p_token and not f.is_test and s.slug = 'luxury-travel-point' and s.is_active;
$$;
