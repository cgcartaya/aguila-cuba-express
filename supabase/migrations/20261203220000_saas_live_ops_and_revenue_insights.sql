-- =====================================================================
-- SaaS Super Admin: centro de operaciones en vivo + inteligencia de cobros
--
-- 1) platform_activity: feed unificado (órdenes, envíos, recogidas, folios,
--    cobros, reservas) alimentado por triggers AFTER que NUNCA bloquean la
--    operación original (cualquier error se ignora).
-- 2) private.saas_month_accrual: ÚNICA definición de "ingreso de plataforma"
--    (mismas reglas que private.saas_billing_quote, pero sin excluir lo ya
--    facturado) para que Dashboard, Facturación y Métricas cuadren.
-- 3) public.saas_revenue_overview / public.saas_live_pulse: RPCs solo para
--    super admin (patrón p_actor, igual que saas_commission_cycle).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Feed de actividad
-- ---------------------------------------------------------------------
create table if not exists public.platform_activity (
  id bigint generated always as identity primary key,
  store_id uuid references public.stores(id) on delete cascade,
  kind text not null,
  title text not null,
  amount numeric,
  ref_id text,
  created_at timestamptz not null default now()
);

create index if not exists platform_activity_created_idx
  on public.platform_activity (created_at desc);
create index if not exists platform_activity_store_created_idx
  on public.platform_activity (store_id, created_at desc);
-- Evita duplicar el mismo evento (p. ej. dos updates a "paid").
create unique index if not exists platform_activity_kind_ref_key
  on public.platform_activity (kind, ref_id) where ref_id is not null;

alter table public.platform_activity enable row level security;

drop policy if exists platform_activity_super_admin_read on public.platform_activity;
create policy platform_activity_super_admin_read on public.platform_activity
  for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active and p.role = 'super_admin'
  ));

revoke insert, update, delete on public.platform_activity from anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'platform_activity'
  ) then
    alter publication supabase_realtime add table public.platform_activity;
  end if;
end $$;

create or replace function private.log_platform_activity(
  p_store uuid, p_kind text, p_title text, p_amount numeric, p_ref text, p_at timestamptz default now()
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.platform_activity (store_id, kind, title, amount, ref_id, created_at)
  values (p_store, p_kind, left(p_title, 200), p_amount, p_ref, coalesce(p_at, now()))
  on conflict (kind, ref_id) where ref_id is not null do nothing;
exception when others then
  -- El feed es informativo: jamás debe romper una venta, envío o cobro.
  null;
end $$;

-- Órdenes de tienda -----------------------------------------------------
create or replace function private.trg_activity_orders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform private.log_platform_activity(
        new.store_id, 'order_created',
        'Nueva orden ' || coalesce('#' || new.order_number, '') ||
          coalesce(' · ' || nullif(trim(new.customer_name), ''), ''),
        new.total, 'order:' || new.id);
    elsif new.payment_status = 'paid' and coalesce(old.payment_status, '') <> 'paid' then
      perform private.log_platform_activity(
        new.store_id, 'order_paid',
        'Orden pagada ' || coalesce('#' || new.order_number, ''),
        new.total, 'order-paid:' || new.id);
    end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists zz_platform_activity on public.orders;
create trigger zz_platform_activity
  after insert or update of payment_status on public.orders
  for each row execute function private.trg_activity_orders();

-- Envíos: se lee de shipment_events (ya existe y ya cubre web + APK) ----
create or replace function private.trg_activity_shipment_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_store uuid;
  v_code text;
  v_kind text;
  v_title text;
begin
  begin
    v_kind := case
      when new.event_type = 'created' then 'shipment_created'
      when new.event_type = 'delivered' then 'shipment_delivered'
      when new.event_type = 'status_change' and new.to_value in ('in_transit', 'out_for_delivery', 'received_cuba')
        then 'shipment_status'
      else null end;
    if v_kind is null then return null; end if;

    select s.store_id, coalesce(s.tracking_code, s.id) into v_store, v_code
      from public.shipments s where s.id = new.shipment_id;
    if v_store is null and new.store_id ~* '^[0-9a-f-]{36}$' then
      v_store := new.store_id::uuid;
    end if;

    v_title := case v_kind
      when 'shipment_created' then 'Envío registrado ' || coalesce(v_code, '')
      when 'shipment_delivered' then 'Envío entregado ' || coalesce(v_code, '')
      else 'Envío ' || coalesce(v_code, '') || ' → ' || case new.to_value
        when 'in_transit' then 'en tránsito'
        when 'out_for_delivery' then 'en reparto'
        when 'received_cuba' then 'recibido en destino'
        else new.to_value end
      end;

    perform private.log_platform_activity(v_store, v_kind, v_title, null, 'shev:' || new.id, new.created_at);
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists zz_platform_activity on public.shipment_events;
create trigger zz_platform_activity
  after insert on public.shipment_events
  for each row execute function private.trg_activity_shipment_events();

-- Recogidas -------------------------------------------------------------
create or replace function private.trg_activity_pickups()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform private.log_platform_activity(
        new.store_id, 'pickup_requested',
        'Recogida solicitada ' || coalesce(new.request_code, '') ||
          coalesce(' · ' || nullif(trim(new.customer_name), ''), '') ||
          coalesce(' (' || new.city || ')', ''),
        null, 'pickup:' || new.id);
    elsif new.status = 'picked_up' and coalesce(old.status, '') <> 'picked_up' then
      perform private.log_platform_activity(
        new.store_id, 'pickup_done',
        'Recogida completada ' || coalesce(new.request_code, '') ||
          coalesce(' · ' || nullif(trim(new.customer_name), ''), ''),
        null, 'pickup-done:' || new.id);
    end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists zz_platform_activity on public.pickup_requests;
create trigger zz_platform_activity
  after insert or update of status on public.pickup_requests
  for each row execute function private.trg_activity_pickups();

-- Folios de Facturación -------------------------------------------------
create or replace function private.trg_activity_folios()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if coalesce(new.is_test, false) then return null; end if;
    perform private.log_platform_activity(
      new.store_id, 'folio_created',
      'Folio ' || coalesce(new.folio::text, '') || ' emitido' ||
        coalesce(' · ' || nullif(trim(new.customer_name), ''), ''),
      round(coalesce(new.total_cents, 0) / 100.0, 2), 'folio:' || new.id);
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists zz_platform_activity on public.luxury_service_folios;
create trigger zz_platform_activity
  after insert on public.luxury_service_folios
  for each row execute function private.trg_activity_folios();

-- Cobros de las tiendas a sus clientes (recibos de pago) ----------------
create or replace function private.trg_activity_receipts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.log_platform_activity(
      new.store_id, 'payment_received',
      'Cobro registrado' || coalesce(' · ' || new.payment_method, '') ||
        coalesce(' · folio ' || coalesce(new.folio, new.folio_number::text), ''),
      new.amount, 'receipt:' || new.id);
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists zz_platform_activity on public.payment_receipts;
create trigger zz_platform_activity
  after insert on public.payment_receipts
  for each row execute function private.trg_activity_receipts();

-- Reservas --------------------------------------------------------------
create or replace function private.trg_activity_reservations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.log_platform_activity(
      new.store_id, 'reservation_created',
      'Reserva para ' || coalesce(new.party_size::text, '?') || ' · ' ||
        coalesce(to_char(new.reservation_date, 'DD/MM'), ''),
      null, 'reservation:' || new.id);
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists zz_platform_activity on public.reservations;
create trigger zz_platform_activity
  after insert on public.reservations
  for each row execute function private.trg_activity_reservations();

-- Pagos que TÚ recibes de tus clientes SaaS -----------------------------
create or replace function private.trg_activity_saas_payments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_store uuid;
  v_number text;
begin
  begin
    select i.store_id, i.number into v_store, v_number
      from public.saas_subscription_invoices i where i.id = new.invoice_id;
    perform private.log_platform_activity(
      v_store, 'saas_payment',
      'Pago SaaS recibido' || coalesce(' · ' || v_number, ''),
      new.amount, 'saas-pay:' || new.id);
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists zz_platform_activity on public.saas_subscription_payments;
create trigger zz_platform_activity
  after insert on public.saas_subscription_payments
  for each row execute function private.trg_activity_saas_payments();

-- Backfill de 14 días para que el feed no arranque vacío ------------------
insert into public.platform_activity (store_id, kind, title, amount, ref_id, created_at)
select o.store_id, 'order_created',
  'Nueva orden ' || coalesce('#' || o.order_number, '') || coalesce(' · ' || nullif(trim(o.customer_name), ''), ''),
  o.total, 'order:' || o.id, o.created_at
from public.orders o
where o.created_at > now() - interval '14 days' and o.deleted_at is null
on conflict do nothing;

insert into public.platform_activity (store_id, kind, title, amount, ref_id, created_at)
select s.store_id,
  case e.event_type when 'created' then 'shipment_created' when 'delivered' then 'shipment_delivered' else 'shipment_status' end,
  case e.event_type
    when 'created' then 'Envío registrado ' || coalesce(s.tracking_code, s.id)
    when 'delivered' then 'Envío entregado ' || coalesce(s.tracking_code, s.id)
    else 'Envío ' || coalesce(s.tracking_code, s.id) || ' → ' || case e.to_value
      when 'in_transit' then 'en tránsito' when 'out_for_delivery' then 'en reparto'
      when 'received_cuba' then 'recibido en destino' else e.to_value end
  end,
  null, 'shev:' || e.id, e.created_at
from public.shipment_events e
join public.shipments s on s.id = e.shipment_id
where e.created_at > now() - interval '14 days'
  and (e.event_type in ('created', 'delivered')
       or (e.event_type = 'status_change' and e.to_value in ('in_transit', 'out_for_delivery', 'received_cuba')))
on conflict do nothing;

insert into public.platform_activity (store_id, kind, title, amount, ref_id, created_at)
select f.store_id, 'folio_created',
  'Folio ' || coalesce(f.folio::text, '') || ' emitido' || coalesce(' · ' || nullif(trim(f.customer_name), ''), ''),
  round(coalesce(f.total_cents, 0) / 100.0, 2), 'folio:' || f.id, f.created_at
from public.luxury_service_folios f
where f.created_at > now() - interval '14 days' and not coalesce(f.is_test, false)
on conflict do nothing;

insert into public.platform_activity (store_id, kind, title, amount, ref_id, created_at)
select p.store_id, 'pickup_requested',
  'Recogida solicitada ' || coalesce(p.request_code, '') || coalesce(' · ' || nullif(trim(p.customer_name), ''), ''),
  null, 'pickup:' || p.id, p.created_at
from public.pickup_requests p
where p.created_at > now() - interval '14 days'
on conflict do nothing;

insert into public.platform_activity (store_id, kind, title, amount, ref_id, created_at)
select r.store_id, 'payment_received',
  'Cobro registrado' || coalesce(' · ' || r.payment_method, ''),
  r.amount, 'receipt:' || r.id, r.created_at
from public.payment_receipts r
where r.created_at > now() - interval '14 days'
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Fuente única de ingreso de plataforma por mes
-- ---------------------------------------------------------------------
create or replace function private.saas_month_accrual(p_month date)
returns table (
  store_id uuid,
  subscription numeric,
  orders_amount numeric,
  orders_count bigint,
  shipping_amount numeric,
  shipping_count bigint
)
language sql
stable
set search_path = ''
as $$
  with bounds as (
    select p_month::timestamp at time zone 'America/New_York' as start_at,
           (p_month + interval '1 month')::timestamp at time zone 'America/New_York' as end_at
  ), st as (
    select s.id, s.created_at,
      coalesce(s.subdomain in ('alvarez-travel', 'alvares-travel'), false) as shipping_only,
      greatest(coalesce(s.monthly_price, 0), 0) as monthly_price,
      (select max(f.period_end) from public.platform_fee_settlements f where f.store_id = s.id) as cutoff
    from public.stores s
  ), ord as (
    select o.store_id, sum(round(o.platform_fee_amount, 2)) as amount, count(*) as n
    from public.orders o
    join st on st.id = o.store_id
    cross join bounds b
    where not st.shipping_only
      and o.source_shipment_id is null
      and round(o.platform_fee_amount, 2) > 0
      and coalesce(o.lym_confirmed_at, o.created_at) >= b.start_at
      and coalesce(o.lym_confirmed_at, o.created_at) < b.end_at
      and (st.cutoff is null or o.created_at > st.cutoff)
    group by o.store_id
  ), shp as (
    select c.store_id, sum(c.amount) as amount, count(*) as n
    from public.shipping_platform_charges c
    cross join bounds b
    where c.created_at >= b.start_at and c.created_at < b.end_at
    group by c.store_id
  )
  select st.id,
    case when st.shipping_only or st.created_at >= (select end_at from bounds) then 0
         else round(st.monthly_price, 2) end,
    coalesce(ord.amount, 0), coalesce(ord.n, 0),
    coalesce(shp.amount, 0), coalesce(shp.n, 0)
  from st
  left join ord on ord.store_id = st.id
  left join shp on shp.store_id = st.id
$$;

-- ---------------------------------------------------------------------
-- 3a. Inteligencia de cobros
-- ---------------------------------------------------------------------
create or replace function public.saas_revenue_overview(p_actor uuid, p_months int default 12)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_month date := date_trunc('month', (now() at time zone 'America/New_York'))::date;
  v_days_in_month int;
  v_day int;
  v_months int := least(greatest(coalesce(p_months, 12), 3), 24);
  result jsonb;
begin
  if not exists (select 1 from public.profiles where id = p_actor and active and role = 'super_admin') then
    raise exception 'Acceso SaaS requerido';
  end if;

  v_days_in_month := extract(day from (v_month + interval '1 month' - interval '1 day'))::int;
  v_day := extract(day from v_today)::int;

  with months as (
    select (v_month - make_interval(months => g))::date as m
    from generate_series(0, v_months - 1) g
  ), accrual as (
    select m.m, a.*
    from months m cross join lateral private.saas_month_accrual(m.m) a
  ), acc_month as (
    select m, sum(subscription) sub, sum(orders_amount) ord, sum(shipping_amount) shp,
      sum(orders_count) ord_n, sum(shipping_count) shp_n
    from accrual group by m
  ), inv as (
    select i.*, coalesce(i.billing_month, date_trunc('month', i.issued_on)::date) as bm
    from public.saas_subscription_invoices i
    where i.status in ('pending', 'paid')
  ), billed as (
    select bm as m, sum(total) total, count(*) n from inv group by bm
  ), collected as (
    select date_trunc('month', p.paid_on)::date as m, sum(p.amount) total
    from public.saas_subscription_payments p
    join public.saas_subscription_invoices i on i.id = p.invoice_id and i.status <> 'void'
    group by 1
  ), month_rows as (
    select jsonb_agg(jsonb_build_object(
      'month', to_char(mo.m, 'YYYY-MM'),
      'subscription', round(coalesce(a.sub, 0), 2),
      'orders', round(coalesce(a.ord, 0), 2),
      'shipping', round(coalesce(a.shp, 0), 2),
      'orders_count', coalesce(a.ord_n, 0),
      'shipping_count', coalesce(a.shp_n, 0),
      'accrued', round(coalesce(a.sub, 0) + coalesce(a.ord, 0) + coalesce(a.shp, 0), 2),
      'billed', round(coalesce(b.total, 0), 2),
      'invoices', coalesce(b.n, 0),
      'collected', round(coalesce(c.total, 0), 2)
    ) order by mo.m) as rows
    from months mo
    left join acc_month a on a.m = mo.m
    left join billed b on b.m = mo.m
    left join collected c on c.m = mo.m
  ), cur as (
    select a.store_id, s.name, s.is_active, a.subscription, a.orders_amount, a.orders_count,
      a.shipping_amount, a.shipping_count,
      a.subscription + a.orders_amount + a.shipping_amount as total
    from accrual a join public.stores s on s.id = a.store_id
    where a.m = v_month
  ), prev as (
    select a.store_id, a.orders_amount + a.shipping_amount as usage
    from accrual a where a.m = (v_month - interval '1 month')::date
  ), cur_json as (
    select jsonb_build_object(
      'month', to_char(v_month, 'YYYY-MM'),
      'day', v_day,
      'days_in_month', v_days_in_month,
      'subscription', round(coalesce(sum(subscription), 0), 2),
      'usage', round(coalesce(sum(orders_amount + shipping_amount), 0), 2),
      'accrued', round(coalesce(sum(total), 0), 2),
      -- Proyección: suscripción fija + uso al ritmo actual del mes.
      'projected', round(coalesce(sum(subscription), 0)
        + coalesce(sum(orders_amount + shipping_amount), 0) * v_days_in_month / greatest(v_day, 1), 2),
      'stores', coalesce(jsonb_agg(jsonb_build_object(
          'store_id', cur.store_id, 'name', cur.name,
          'subscription', round(cur.subscription, 2),
          'orders', round(cur.orders_amount, 2), 'orders_count', cur.orders_count,
          'shipping', round(cur.shipping_amount, 2), 'shipping_count', cur.shipping_count,
          'total', round(cur.total, 2),
          'projected', round(cur.subscription + (cur.orders_amount + cur.shipping_amount) * v_days_in_month / greatest(v_day, 1), 2),
          'prev_usage', round(coalesce(prev.usage, 0), 2)
        ) order by cur.total desc) filter (where cur.total > 0), '[]'::jsonb)
    ) as j
    from cur left join prev on prev.store_id = cur.store_id
  ), open_inv as (
    select i.*, s.name as sname, greatest(v_today - i.due_on, 0) as late,
      round(i.total - i.paid, 2) as bal
    from public.saas_subscription_invoices i
    join public.stores s on s.id = i.store_id
    where i.status = 'pending' and round(i.total - i.paid, 2) > 0
  ), aging as (
    select jsonb_build_object(
      'current', round(coalesce(sum(bal) filter (where due_on >= v_today), 0), 2),
      'd1_15', round(coalesce(sum(bal) filter (where late between 1 and 15), 0), 2),
      'd16_30', round(coalesce(sum(bal) filter (where late between 16 and 30), 0), 2),
      'd30p', round(coalesce(sum(bal) filter (where late > 30), 0), 2),
      'rows', coalesce(jsonb_agg(jsonb_build_object(
          'invoice_id', id, 'number', number, 'store_id', store_id, 'name', sname,
          'balance', bal, 'due_on', due_on, 'days_late', late
        ) order by late desc, bal desc), '[]'::jsonb)
    ) as j from open_inv
  ), clients as (
    select jsonb_agg(x order by (x->>'collected')::numeric desc) as j from (
      select jsonb_build_object(
        'store_id', s.id, 'name', s.name, 'is_active', s.is_active,
        'monthly_price', coalesce(s.monthly_price, 0),
        'billed', round(coalesce(sum(i.total) filter (where i.status in ('pending', 'paid')), 0), 2),
        'collected', round(coalesce(sum(i.paid) filter (where i.status in ('pending', 'paid')), 0), 2),
        'open_balance', round(coalesce(sum(i.total - i.paid) filter (where i.status = 'pending'), 0), 2),
        'invoices', count(i.id) filter (where i.status in ('pending', 'paid')),
        'avg_days_late', (
          select round(avg(greatest(lp.last_paid - i2.due_on, 0)), 1)
          from public.saas_subscription_invoices i2
          cross join lateral (
            select max(p.paid_on) as last_paid from public.saas_subscription_payments p where p.invoice_id = i2.id
          ) lp
          where i2.store_id = s.id and i2.status = 'paid' and lp.last_paid is not null
        ),
        'last_paid_on', (
          select max(p.paid_on) from public.saas_subscription_payments p
          join public.saas_subscription_invoices i3 on i3.id = p.invoice_id and i3.status <> 'void'
          where i3.store_id = s.id
        ),
        'since', (s.created_at at time zone 'America/New_York')::date
      ) as x
      from public.stores s
      left join public.saas_subscription_invoices i on i.store_id = s.id
      group by s.id
    ) t
  )
  select jsonb_build_object(
    'generated_at', now(),
    'months', (select coalesce(rows, '[]'::jsonb) from month_rows),
    'current', (select j from cur_json),
    'aging', (select j from aging),
    'clients', (select coalesce(j, '[]'::jsonb) from clients),
    'new_clients_this_month', (
      select count(*) from public.stores s
      where (s.created_at at time zone 'America/New_York')::date >= v_month
    )
  ) into result;

  return result;
end $$;

-- ---------------------------------------------------------------------
-- 3b. Pulso en vivo + alertas inteligentes
-- ---------------------------------------------------------------------
create or replace function public.saas_live_pulse(p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now_ny timestamp := now() at time zone 'America/New_York';
  v_today date := (now() at time zone 'America/New_York')::date;
  t0 timestamptz;           -- inicio de hoy (NY)
  w0 timestamptz;           -- mismo día semana pasada (NY)
  w_now timestamptz;        -- misma hora semana pasada
  h0 timestamptz;           -- inicio de la ventana de 28 días
  result jsonb;
begin
  if not exists (select 1 from public.profiles where id = p_actor and active and role = 'super_admin') then
    raise exception 'Acceso SaaS requerido';
  end if;

  t0 := v_today::timestamp at time zone 'America/New_York';
  w0 := (v_today - 7)::timestamp at time zone 'America/New_York';
  w_now := now() - interval '7 days';
  h0 := (v_today - 28)::timestamp at time zone 'America/New_York';

  with ops as (
    -- Una "operación" = algo que un cliente hizo en la plataforma.
    select o.store_id, o.created_at as at, 'order' as k, coalesce(o.total, 0) as amount
      from public.orders o where o.created_at >= h0 and o.deleted_at is null
    union all
    select s.store_id, s.created_at, 'shipment', 0
      from public.shipments s where s.created_at >= h0 and s.deleted_at is null
    union all
    select f.store_id, f.created_at, 'folio', coalesce(f.total_cents, 0) / 100.0
      from public.luxury_service_folios f
      where f.created_at >= h0 and not coalesce(f.is_test, false) and f.cancelled_at is null
    union all
    select p.store_id, p.created_at, 'pickup', 0
      from public.pickup_requests p where p.created_at >= h0
    union all
    select r.store_id, r.created_at, 'reservation', 0
      from public.reservations r where r.created_at >= h0
  ), delivered as (
    select e.created_at as at from public.shipment_events e
    where e.event_type = 'delivered' and e.created_at >= w0
  ), picked as (
    select p.updated_at as at from public.pickup_requests p
    where p.status = 'picked_up' and p.updated_at >= w0
  ), receipts as (
    select r.created_at as at, r.amount from public.payment_receipts r where r.created_at >= w0
  ), kpis as (
    select jsonb_build_object(
      'operations', jsonb_build_object(
        'today', (select count(*) from ops where at >= t0),
        'last_week', (select count(*) from ops where at >= w0 and at < w_now)),
      'orders', jsonb_build_object(
        'today', (select count(*) from ops where k = 'order' and at >= t0),
        'last_week', (select count(*) from ops where k = 'order' and at >= w0 and at < w_now),
        'amount_today', (select round(coalesce(sum(amount), 0), 2) from ops where k = 'order' and at >= t0)),
      'shipments', jsonb_build_object(
        'today', (select count(*) from ops where k = 'shipment' and at >= t0),
        'last_week', (select count(*) from ops where k = 'shipment' and at >= w0 and at < w_now)),
      'delivered', jsonb_build_object(
        'today', (select count(*) from delivered where at >= t0),
        'last_week', (select count(*) from delivered where at < w_now)),
      'pickups', jsonb_build_object(
        'today', (select count(*) from ops where k = 'pickup' and at >= t0),
        'done_today', (select count(*) from picked where at >= t0),
        'last_week', (select count(*) from ops where k = 'pickup' and at >= w0 and at < w_now)),
      'folios', jsonb_build_object(
        'today', (select count(*) from ops where k = 'folio' and at >= t0),
        'last_week', (select count(*) from ops where k = 'folio' and at >= w0 and at < w_now),
        'amount_today', (select round(coalesce(sum(amount), 0), 2) from ops where k = 'folio' and at >= t0)),
      'collected', jsonb_build_object(
        'today', (select round(coalesce(sum(amount), 0), 2) from receipts where at >= t0),
        'last_week', (select round(coalesce(sum(amount), 0), 2) from receipts where at >= w0 and at < w_now))
    ) as j
  ), hours as (
    select jsonb_agg(jsonb_build_object(
      'hour', h,
      'today', (select count(*) from ops where at >= t0 and extract(hour from at at time zone 'America/New_York') = h),
      'last_week', (select count(*) from ops where at >= w0 and at < w0 + interval '1 day'
                     and extract(hour from at at time zone 'America/New_York') = h)
    ) order by h) as j
    from generate_series(0, 23) h
  ), daily as (
    select store_id, (at at time zone 'America/New_York')::date as d, count(*) as n
    from ops group by 1, 2
  ), store_stats as (
    select s.id, s.name, s.logo_url, s.primary_color, s.is_active,
      coalesce((select n from daily where store_id = s.id and d = v_today), 0) as today,
      coalesce((select sum(n) from daily where store_id = s.id and d > v_today - 7), 0) as last7,
      coalesce((select sum(n) from daily where store_id = s.id and d <= v_today - 7 and d > v_today - 14), 0) as prev7,
      coalesce((select sum(n) from daily where store_id = s.id and d < v_today - 2), 0) as base_ops,
      coalesce((select count(distinct d) from daily where store_id = s.id and d < v_today - 2), 0) as base_days,
      coalesce((select sum(n) from daily where store_id = s.id and d >= v_today - 2), 0) as recent3,
      (select max(at) from ops where store_id = s.id) as last_at,
      (select jsonb_agg(coalesce((select n from daily where store_id = s.id and d = g::date), 0) order by g)
         from generate_series(v_today - 13, v_today, interval '1 day') g) as spark
    from public.stores s
  ), alerts as (
    -- Tienda dormida: operaba con frecuencia y lleva 3 días sin actividad.
    select jsonb_build_object('type', 'dormant', 'severity', 'serious', 'store_id', id, 'name', name,
      'message', name || ' operaba ' || round(base_ops::numeric / 25, 1) || ' veces/día y lleva 3 días sin actividad',
      'last_at', last_at) as a, 1 as ord
    from store_stats where is_active and base_days >= 8 and recent3 = 0
    union all
    -- Caída brusca semana contra semana.
    select jsonb_build_object('type', 'drop', 'severity', 'warning', 'store_id', id, 'name', name,
      'message', name || ': ' || last7 || ' operaciones esta semana vs ' || prev7 ||
        ' la anterior (' || round((last7 - prev7) * 100.0 / prev7) || '%)'), 2
    from store_stats where is_active and prev7 >= 10 and last7 < prev7 * 0.5 and recent3 > 0
    union all
    -- Envíos sin cliente vinculado (rompen CRM y portal).
    select jsonb_build_object('type', 'unlinked_shipments', 'severity', 'warning', 'store_id', s.store_id, 'name', st.name,
      'message', st.name || ': ' || count(*) || ' envío(s) de esta semana sin cliente vinculado'), 3
    from public.shipments s join public.stores st on st.id = s.store_id
    where s.created_at >= now() - interval '7 days' and s.deleted_at is null and s.customer_id is null
    group by s.store_id, st.name
    union all
    -- Órdenes sin atender más de 24 h.
    select jsonb_build_object('type', 'stale_orders', 'severity', 'warning', 'store_id', o.store_id, 'name', st.name,
      'message', st.name || ': ' || count(*) || ' orden(es) pendientes hace más de 24 h'), 4
    from public.orders o join public.stores st on st.id = o.store_id
    where o.status = 'pending' and o.deleted_at is null
      and o.created_at < now() - interval '24 hours' and o.created_at > now() - interval '14 days'
    group by o.store_id, st.name
    union all
    -- Recogidas nuevas sin asignar desde hace más de 24 h.
    select jsonb_build_object('type', 'stale_pickups', 'severity', 'warning', 'store_id', p.store_id, 'name', st.name,
      'message', st.name || ': ' || count(*) || ' recogida(s) nuevas sin confirmar hace más de 24 h'), 5
    from public.pickup_requests p join public.stores st on st.id = p.store_id
    where p.status = 'new' and p.created_at < now() - interval '24 hours'
    group by p.store_id, st.name
  )
  select jsonb_build_object(
    'generated_at', now(),
    'now_hour', extract(hour from v_now_ny)::int,
    'kpis', (select j from kpis),
    'hours', (select j from hours),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object(
        'store_id', id, 'name', name, 'logo_url', logo_url, 'primary_color', primary_color,
        'is_active', is_active, 'today', today, 'last7', last7, 'prev7', prev7,
        'last_at', last_at, 'spark', spark
      ) order by today desc, last7 desc, name), '[]'::jsonb) from store_stats),
    'alerts', (select coalesce(jsonb_agg(a order by ord), '[]'::jsonb) from alerts)
  ) into result;

  return result;
end $$;

revoke all on function public.saas_revenue_overview(uuid, int) from public, anon, authenticated;
revoke all on function public.saas_live_pulse(uuid) from public, anon, authenticated;
grant execute on function public.saas_revenue_overview(uuid, int) to service_role;
grant execute on function public.saas_live_pulse(uuid) to service_role;
revoke all on function private.saas_month_accrual(date) from public, anon, authenticated;
revoke all on function private.log_platform_activity(uuid, text, text, numeric, text, timestamptz) from public, anon, authenticated;
