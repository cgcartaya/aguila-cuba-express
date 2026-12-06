-- Panel general inteligente: pendientes y pulso del negocio de una tienda en una sola consulta.
-- Solo muestra lo de los módulos activos. Las cifras de dinero solo van al dueño o administrador.
begin;

create or replace function public.get_store_home(p_store uuid, p_period text default 'week')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  s public.stores;
  money boolean;
  tz constant text := 'America/New_York';
  today date := (now() at time zone 'America/New_York')::date;
  days integer := case p_period when 'day' then 1 when 'month' then 30 else 7 end;
  cur_from date;
  prev_from date;
  billing boolean;
  profile text;
  uses_solved boolean := false;
  children uuid[];
  attention jsonb := '[]'::jsonb;
  item jsonb;
  kpis jsonb := '{}'::jsonb;
  daily jsonb := '[]'::jsonb;
  modes jsonb := '[]'::jsonb;
  trip jsonb;
  agencies jsonb;
  parent_box jsonb;
  perla jsonb;
begin
  if auth.uid() is null or not coalesce(public.has_store_access(p_store), false) then
    raise exception 'Acceso a la tienda requerido' using errcode = '42501';
  end if;
  select * into s from public.stores where id = p_store;
  money := private.is_store_owner_admin(p_store);
  cur_from := today - (days - 1);
  prev_from := cur_from - days;
  billing := coalesce(s.module_billing_enabled, false) and private.billing_profile(p_store) is not null;
  profile := private.billing_profile(p_store);
  select array_agg(id) into children from public.stores where parent_store_id = p_store;

  -- ---------- Requiere tu atención ----------
  if billing then
    if money then
      select jsonb_build_object('key', 'overdue', 'count', count(*), 'cents', sum(f.total_cents - f.paid_cents), 'since', min(f.customer_due_on))
        into item from public.luxury_service_folios f
        where f.store_id = p_store and not f.is_test and f.cancelled_at is null and f.payment_control
          and f.total_cents > f.paid_cents and f.customer_due_on < today;
      if (item->>'count')::int > 0 then attention := attention || item; end if;
    end if;
    if profile = 'standard' then
      -- Bultos sin pasar al proveedor (SolvedCargo): si la agencia tiene hijas o ya lo usa.
      uses_solved := children is not null or exists (select 1 from private.billing_folio_packages p
        where p.store_id = p_store and p.provider_hawb is not null);
      if uses_solved then
        select jsonb_build_object('key', 'solved', 'count', count(*),
            'own', count(*) filter (where p.store_id = p_store), 'children', count(*) filter (where p.store_id <> p_store),
            'since', min(f.issued_on))
          into item from private.billing_folio_packages p
          join public.luxury_service_folios f on f.id = p.folio_id and not f.is_test and f.cancelled_at is null
          where (p.store_id = p_store or p.store_id = any(coalesce(children, '{}'))) and p.provider_hawb is null;
        if (item->>'count')::int > 0 then attention := attention || item; end if;
      end if;
    end if;
    if money then
      select jsonb_build_object('key', 'suppliers', 'count', count(distinct c.provider_id),
          'cents', sum(c.cents) - coalesce(sum((select sum(pay.cents) from public.luxury_folio_supplier_payments pay
            where pay.folio_id = c.folio_id and pay.line_key = c.line_key)), 0))
        into item from public.luxury_folio_supplier_costs c
        join public.luxury_service_folios f on f.id = c.folio_id and not f.is_test and f.cancelled_at is null
        where c.store_id = p_store;
      if coalesce((item->>'cents')::bigint, 0) > 0 then attention := attention || item; end if;
    end if;
  end if;

  if coalesce(s.module_store_enabled, false) then
    select jsonb_build_object('key', 'orders', 'count', count(*), 'since', min(o.created_at)) into item
      from public.orders o where o.store_id = p_store and o.deleted_at is null and o.status = 'pending';
    if (item->>'count')::int > 0 then attention := attention || item; end if;
    select jsonb_build_object('key', 'reviews', 'count', count(*), 'since', min(r.created_at)) into item
      from public.product_reviews r where r.store_id = p_store and r.status = 'pending';
    if (item->>'count')::int > 0 then attention := attention || item; end if;
  end if;

  if coalesce(s.module_pickups_enabled, false) then
    select jsonb_build_object('key', 'pickups', 'count', count(*), 'since', min(r.created_at),
        'soon', count(*) filter (where r.confirmed_date is not null and r.confirmed_date <= today + 1)) into item
      from public.pickup_requests r where r.store_id = p_store and r.status = 'new';
    if (item->>'count')::int > 0 then attention := attention || item; end if;
  end if;

  if coalesce(s.module_lockers_enabled, false) then
    select jsonb_build_object('key', 'lockers', 'count', count(*), 'since', min(p.received_at)) into item
      from public.virtual_locker_packages p where p.store_id = p_store and p.received_at is not null and p.dispatched_at is null;
    if (item->>'count')::int > 0 then attention := attention || item; end if;
  end if;

  if coalesce(s.module_procedures_enabled, false) then
    select jsonb_build_object('key', 'procedures', 'count', count(*), 'since', min(r.created_at)) into item
      from public.procedure_requests r where r.store_id = p_store and r.state = 'new' and r.closed_at is null;
    if (item->>'count')::int > 0 then attention := attention || item; end if;
  end if;

  if coalesce(s.module_reservas_enabled, false) then
    select jsonb_build_object('key', 'reservations', 'count', count(*), 'since', min(r.created_at)) into item
      from public.reservations r where r.store_id = p_store and r.status = 'pending' and r.reservation_date >= today;
    if (item->>'count')::int > 0 then attention := attention || item; end if;
  end if;

  if money and children is not null then
    select jsonb_build_object('key', 'children', 'count', count(*) filter (where b > 0), 'cents', coalesce(sum(b) filter (where b > 0), 0)) into item
      from (select private.parent_child_balance(p_store, c) b from unnest(children) c) x;
    if (item->>'count')::int > 0 then attention := attention || item; end if;
  end if;

  if money and s.parent_store_id is not null then
    parent_box := jsonb_build_object('name', (select name from public.stores where id = s.parent_store_id),
      'balanceCents', private.parent_child_balance(s.parent_store_id, p_store));
    if (parent_box->>'balanceCents')::bigint > 0 then
      attention := attention || jsonb_build_object('key', 'parent', 'count', 1, 'cents', parent_box->'balanceCents', 'name', parent_box->'name');
    end if;
  end if;

  -- ---------- Tu negocio ----------
  if billing then
    select jsonb_build_object('source', 'billing',
        'invoicedCents', coalesce(sum(f.total_cents) filter (where f.issued_on >= cur_from), 0),
        'invoicedPrevCents', coalesce(sum(f.total_cents) filter (where f.issued_on >= prev_from and f.issued_on < cur_from), 0),
        'count', count(*) filter (where f.issued_on >= cur_from),
        'countPrev', count(*) filter (where f.issued_on >= prev_from and f.issued_on < cur_from),
        'receivableCents', (select coalesce(sum(g.total_cents - g.paid_cents), 0) from public.luxury_service_folios g
          where g.store_id = p_store and not g.is_test and g.cancelled_at is null and g.payment_control and g.total_cents > g.paid_cents))
      into kpis from public.luxury_service_folios f
      where f.store_id = p_store and not f.is_test and f.cancelled_at is null and f.issued_on >= prev_from;
    kpis := kpis || jsonb_build_object(
      'collectedCents', coalesce((select sum((pay->>'cents')::bigint) from public.luxury_service_folios f
        cross join lateral jsonb_array_elements(f.payments) pay
        where f.store_id = p_store and not f.is_test and (pay->>'receivedOn')::date >= cur_from), 0),
      'collectedPrevCents', coalesce((select sum((pay->>'cents')::bigint) from public.luxury_service_folios f
        cross join lateral jsonb_array_elements(f.payments) pay
        where f.store_id = p_store and not f.is_test and (pay->>'receivedOn')::date >= prev_from and (pay->>'receivedOn')::date < cur_from), 0),
      'newCustomers', (select count(*) from public.shipping_customers c where c.store_id = p_store
        and (c.created_at at time zone tz)::date >= cur_from));
    select coalesce(jsonb_agg(jsonb_build_object('mode', mode, 'packages', packages, 'weightLb', weight_lb)
        order by case mode when 'sea' then 1 when 'air' then 2 else 3 end), '[]'::jsonb) into modes
      from (select mode, sum(packages) packages, sum(weight_lb) weight_lb
        from private.folio_package_rows(array[p_store], cur_from, null) group by mode) m;
    select coalesce(jsonb_agg(jsonb_build_object('day', d, 'cents', coalesce(v, 0)) order by d), '[]'::jsonb) into daily
      from (select d::date d, (select sum(f.total_cents) from public.luxury_service_folios f where f.store_id = p_store
          and not f.is_test and f.cancelled_at is null and f.issued_on = d::date) v
        from generate_series(today - 13, today, interval '1 day') d) x;
  elsif coalesce(s.module_shipping_enabled, false) then
    select jsonb_build_object('source', 'shipping',
        'invoicedCents', coalesce(round(100 * sum(coalesce(sh.service_price, 0)) filter (where (sh.created_at at time zone tz)::date >= cur_from)), 0),
        'invoicedPrevCents', coalesce(round(100 * sum(coalesce(sh.service_price, 0)) filter (where (sh.created_at at time zone tz)::date < cur_from)), 0),
        'collectedCents', coalesce(round(100 * sum(coalesce(sh.amount_paid, 0)) filter (where (sh.created_at at time zone tz)::date >= cur_from)), 0),
        'collectedPrevCents', coalesce(round(100 * sum(coalesce(sh.amount_paid, 0)) filter (where (sh.created_at at time zone tz)::date < cur_from)), 0),
        'count', count(*) filter (where (sh.created_at at time zone tz)::date >= cur_from),
        'countPrev', count(*) filter (where (sh.created_at at time zone tz)::date < cur_from),
        'receivableCents', (select coalesce(round(100 * sum(g.balance_due)), 0) from public.shipments g
          where g.store_id = p_store and g.deleted_at is null and coalesce(g.balance_due, 0) > 0),
        'newCustomers', (select count(*) from public.shipping_customers c where c.store_id = p_store
          and (c.created_at at time zone tz)::date >= cur_from))
      into kpis from public.shipments sh
      where sh.store_id = p_store and sh.deleted_at is null and (sh.created_at at time zone tz)::date >= prev_from;
    select coalesce(jsonb_agg(jsonb_build_object('mode', mode, 'packages', n, 'weightLb', w)
        order by case mode when 'sea' then 1 when 'air' then 2 else 3 end), '[]'::jsonb) into modes
      from (select coalesce(t.transport_mode, 'other') mode, count(*) n, sum(coalesce(sh.weight_lb, 0)) w
        from public.shipments sh left join public.shipping_trips t on t.id = sh.trip_id
        where sh.store_id = p_store and sh.deleted_at is null and sh.contains_package
          and (sh.created_at at time zone tz)::date >= cur_from group by 1) m;
    select coalesce(jsonb_agg(jsonb_build_object('day', d, 'cents', coalesce(v, 0)) order by d), '[]'::jsonb) into daily
      from (select d::date d, (select round(100 * sum(coalesce(sh.service_price, 0))) from public.shipments sh where sh.store_id = p_store
          and sh.deleted_at is null and (sh.created_at at time zone tz)::date = d::date) v
        from generate_series(today - 13, today, interval '1 day') d) x;
  elsif coalesce(s.module_store_enabled, false) then
    select jsonb_build_object('source', 'store',
        'invoicedCents', coalesce(round(100 * sum(o.total) filter (where (o.created_at at time zone tz)::date >= cur_from)), 0),
        'invoicedPrevCents', coalesce(round(100 * sum(o.total) filter (where (o.created_at at time zone tz)::date < cur_from)), 0),
        'count', count(*) filter (where (o.created_at at time zone tz)::date >= cur_from),
        'countPrev', count(*) filter (where (o.created_at at time zone tz)::date < cur_from))
      into kpis from public.orders o
      where o.store_id = p_store and o.deleted_at is null and o.status <> 'cancelled' and (o.created_at at time zone tz)::date >= prev_from;
    select coalesce(jsonb_agg(jsonb_build_object('day', d, 'cents', coalesce(v, 0)) order by d), '[]'::jsonb) into daily
      from (select d::date d, (select round(100 * sum(o.total)) from public.orders o where o.store_id = p_store and o.deleted_at is null
          and o.status <> 'cancelled' and (o.created_at at time zone tz)::date = d::date) v
        from generate_series(today - 13, today, interval '1 day') d) x;
  end if;
  if not money then
    kpis := kpis - array['invoicedCents', 'invoicedPrevCents', 'collectedCents', 'collectedPrevCents', 'receivableCents'];
    daily := '[]'::jsonb;
  end if;

  -- ---------- Paneles ----------
  if coalesce(s.module_shipping_enabled, false) then
    select jsonb_build_object('id', t.id, 'name', coalesce(nullif(t.name, ''), 'Viaje ' || t.trip_number), 'mode', t.transport_mode,
        'departure', t.departure_date, 'status', t.status,
        'total', (select count(*) from public.shipments sh where sh.trip_id = t.id and sh.deleted_at is null),
        'pending', (select count(*) from public.shipments sh where sh.trip_id = t.id and sh.deleted_at is null and sh.status <> 'delivered'))
      into trip from public.shipping_trips t
      where t.store_id = p_store and t.deleted_at is null and t.is_default
      order by t.updated_at desc limit 1;
  end if;

  if children is not null then
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name,
        'today', (select count(*) from public.luxury_service_folios f where f.store_id = c.id and not f.is_test and f.cancelled_at is null and f.issued_on = today),
        'period', (select count(*) from public.luxury_service_folios f where f.store_id = c.id and not f.is_test and f.cancelled_at is null and f.issued_on >= cur_from),
        'parentCents', case when money then (select coalesce(sum(private.child_folio_parent_cents(f.id, null)), 0) from public.luxury_service_folios f
          where f.store_id = c.id and not f.is_test and f.cancelled_at is null and f.issued_on >= cur_from) end,
        'balanceCents', case when money then private.parent_child_balance(p_store, c.id) end) order by c.name), '[]'::jsonb)
      into agencies from public.stores c where c.id = any(children);
  end if;

  if money then
    perla := public.get_my_perla_account(p_store);
    perla := jsonb_build_object('monthUsd', perla->'current'->'total', 'openBalanceUsd', perla->'openBalance');
  end if;

  return jsonb_build_object(
    'storeName', s.name, 'today', today, 'period', case when days = 1 then 'day' when days = 30 then 'month' else 'week' end,
    'canSeeMoney', money, 'attention', attention, 'kpis', kpis, 'modes', modes, 'daily', daily,
    'trip', trip, 'agencies', agencies, 'parent', parent_box, 'perla', perla);
end;
$$;
revoke all on function public.get_store_home(uuid, text) from public, anon;
grant execute on function public.get_store_home(uuid, text) to authenticated;

commit;
