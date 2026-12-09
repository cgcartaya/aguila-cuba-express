begin;

create function pg_temp.patch_agency_function(target regprocedure, before_sql text, after_sql text)
returns void language plpgsql as $$
declare
  definition text := pg_get_functiondef(target);
  start_at integer := strpos(definition, before_sql);
begin
  if start_at = 0 or strpos(substr(definition, start_at + 1), before_sql) > 0 then
    raise exception 'No se encontró un único fragmento para %', target;
  end if;
  execute replace(definition, before_sql, after_sql);
end;
$$;

-- Serialize overlapping dispatches across the entire agency network.
select pg_temp.patch_agency_function(
  'public.create_billing_package_dispatch(uuid,uuid,uuid[],date,text,text)',
  $old$  select * into saved from private.billing_package_dispatches where id = p_id and store_id = p_store;
  if found then return public.get_billing_package_dispatch(p_store, p_id); end if;
  if coalesce(array_length(p_packages, 1), 0) = 0 then raise exception 'Elige al menos un bulto.'; end if;
  if p_on is null or p_on > (now() at time zone 'America/New_York')::date then raise exception 'La fecha de salida no puede ser futura.'; end if;
  if nullif(btrim(p_delivered_to), '') is null then raise exception 'Indica a quién se entregan los bultos.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('dispatch:' || p_store::text, 0));$old$,
  $new$  perform pg_advisory_xact_lock(hashtextextended('dispatch:' || p_store::text, 0));
  select * into saved from private.billing_package_dispatches where id = p_id and store_id = p_store;
  if found then return public.get_billing_package_dispatch(p_store, p_id); end if;
  if coalesce(array_length(p_packages, 1), 0) = 0 or array_position(p_packages, null) is not null then
    raise exception 'Elige al menos un bulto válido.';
  end if;
  if p_on is null or p_on > (now() at time zone 'America/New_York')::date then raise exception 'La fecha de salida no puede ser futura.'; end if;
  if nullif(btrim(p_delivered_to), '') is null then raise exception 'Indica a quién se entregan los bultos.'; end if;

  perform p.id from private.billing_folio_packages p
    join private.visible_package_rows(p_store) v on v.id = p.id
    where p.id = any(p_packages) order by p.id for update of p;$new$
);

select pg_temp.patch_agency_function(
  'public.get_parent_child_statement(uuid,uuid,date,date)',
  $old$  opening bigint := 0;$old$,
  $new$  opening bigint := 0;
  statement jsonb;$new$
);

select pg_temp.patch_agency_function(
  'public.get_parent_child_statement(uuid,uuid,date,date)',
  $old$  return jsonb_build_object($old$,
  $new$  if p_from > p_until then raise exception 'El intervalo de fechas no es válido.'; end if;
  statement := jsonb_build_object($new$
);

select pg_temp.patch_agency_function(
  'public.get_parent_child_statement(uuid,uuid,date,date)',
  $old$      ) movements), '[]'::jsonb)
  );$old$,
  $new$      ) movements), '[]'::jsonb)
  );
  return statement || jsonb_build_object('closingCents', opening
    + (statement->>'chargesCents')::bigint - (statement->>'paymentsCents')::bigint);$new$
);

select pg_temp.patch_agency_function(
  'public.get_wf_shipping_folio_finances(uuid,date,date)',
  $old$where f.store_id = p_store and not f.is_test$old$,
  $new$where f.store_id = p_store and f.billing_parent_store_id = link.parent_store_id and not f.is_test$new$
);

select pg_temp.patch_agency_function(
  'public.list_child_folios(uuid,uuid,date,date,text,text,integer,integer)',
  $old$(p_status = 'pending' and (packages = 0 or sent < packages))$old$,
  $new$(p_status = 'pending' and sent < packages) or (p_status = 'no_packages' and packages = 0)$new$
);

select pg_temp.patch_agency_function(
  'public.list_child_folios(uuid,uuid,date,date,text,text,integer,integer)',
  $old$or folio::text = v_search$old$,
  $new$or (v_search ~ '^#?[0-9]+$' and folio::text = ltrim(ltrim(v_search, '#'), '0'))$new$
);

select pg_temp.patch_agency_function(
  'public.list_billing_packages(uuid,date,date,text,text,uuid,text,integer,integer)',
  $old$  ), period as (
    select * from base where (p_from is null or issued_on >= p_from) and (p_until is null or issued_on <= p_until)
  ), filtered as (
    select * from base
    where (p_status is distinct from 'in_store' or dispatch_number is null)
      and (p_status is distinct from 'dispatched' or dispatch_number is not null)
      -- En almacén se ve todo lo pendiente, sin importar la fecha; lo demás respeta el período.
      and (p_status = 'in_store' or ((p_from is null or issued_on >= p_from) and (p_until is null or issued_on <= p_until)))
      and (p_mode is null or mode = p_mode)
      and (p_agency is null or store_id = p_agency)$old$,
  $new$  ), scope as (
    select * from base where (p_mode is null or mode = p_mode) and (p_agency is null or store_id = p_agency)
  ), period as (
    select * from scope where (p_from is null or issued_on >= p_from) and (p_until is null or issued_on <= p_until)
  ), dispatched_period as (
    select * from scope where dispatched_on is not null
      and (p_from is null or dispatched_on >= p_from) and (p_until is null or dispatched_on <= p_until)
  ), filtered as (
    select * from scope
    where (
      (p_status = 'in_store' and dispatch_number is null)
      or (p_status = 'dispatched' and id in (select id from dispatched_period))
      or (p_status is null and id in (select id from period))
    )$new$
);

select pg_temp.patch_agency_function(
  'public.list_billing_packages(uuid,date,date,text,text,uuid,text,integer,integer)',
  $old$      'inStore', (select count(*) from base where dispatch_number is null),
      'inStoreLb', coalesce((select sum(weight_lb) from base where dispatch_number is null), 0),
      'dispatched', (select count(*) from period where dispatch_number is not null)),$old$,
  $new$      'inStore', (select count(*) from scope where dispatch_number is null),
      'inStoreLb', coalesce((select sum(weight_lb) from scope where dispatch_number is null), 0),
      'dispatched', (select count(*) from dispatched_period)),$new$
);

create function private.agency_period_cash(p_parent uuid, p_child uuid, p_from date, p_until date)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'customerCollectedCents', coalesce((
      select sum(case when p->>'kind' = 'refund' then -abs((p->>'cents')::bigint) else (p->>'cents')::bigint end)
      from public.luxury_service_folios f cross join lateral jsonb_array_elements(f.payments) p
      where f.store_id = p_child and f.billing_parent_store_id = p_parent and not f.is_test
        and (p_from is null or (p->>'receivedOn')::date >= p_from)
        and (p_until is null or (p->>'receivedOn')::date <= p_until)
    ), 0),
    'agencyPaidCents', coalesce(sum(p.cents) filter (where p_from is null or p.received_on >= p_from), 0),
    'closingCents', coalesce((
      select sum(c.parent_cents) from private.parent_child_charges(p_parent, p_child) c
      where p_until is null or c.issued_on <= p_until
    ), 0) - coalesce(sum(p.cents), 0)
  )
  from private.parent_child_payments p
  where p.parent_store_id = p_parent and p.child_store_id = p_child and p.voided_at is null
    and (p_until is null or p.received_on <= p_until);
$$;
revoke all on function private.agency_period_cash(uuid,uuid,date,date) from public, anon, authenticated;

select pg_temp.patch_agency_function(
  'public.get_child_agencies_summary(uuid,date,date)',
  $old$      ) as row_data$old$,
  $new$      ) || private.agency_period_cash(p_parent, c.id, p_from, p_until) as row_data$new$
);

-- Preserve the shipping mode on new folio lines and retain legacy classification when unknown.
select pg_temp.patch_agency_function(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
  $old$        'contents', nullif(left(btrim(line->>'contents'), 1000), ''),$old$,
  $new$        'transportMode', coalesce(rate.transport_mode, 'other'),
        'contents', nullif(left(btrim(line->>'contents'), 1000), ''),$new$
);

select pg_temp.patch_agency_function(
  'private.folio_package_rows(uuid[],date,date)',
  $old$      coalesce((select case when count(distinct r.transport_mode) = 1 then min(r.transport_mode) end$old$,
  $new$      coalesce(line->>'transportMode', (select case when count(distinct r.transport_mode) = 1 then min(r.transport_mode) end$new$
);

select pg_temp.patch_agency_function(
  'private.visible_package_rows(uuid)',
  $old$    coalesce((select case when count(distinct rt.transport_mode) = 1 then min(rt.transport_mode) end$old$,
  $new$    coalesce(line->>'transportMode', (select case when count(distinct rt.transport_mode) = 1 then min(rt.transport_mode) end$new$
);

select pg_temp.patch_agency_function(
  'public.sync_billing_folio_packages(uuid,uuid)',
  $old$            then round((entry.line->>'units')::numeric, 2) end$old$,
  $new$            then nullif(round(coalesce((entry.line->>'realWeightLb')::numeric,
              (entry.line->>'units')::numeric), 2), 0)
            when pieces = 1 then (entry.line->>'boxWeightLb')::numeric end$new$
);

select pg_temp.patch_agency_function(
  'private.folio_package_rows(uuid[],date,date)',
  $old$then 0 else coalesce((l.line->>'units')::numeric, 0) end),$old$,
  $new$then 0 else coalesce((l.line->>'realWeightLb')::numeric, (l.line->>'units')::numeric, 0) end),$new$
);

drop function pg_temp.patch_agency_function(regprocedure, text, text);
commit;
