-- Facturación → Bultos: desglose de cada bulto y salidas por lote con manifiesto.
--   * Un bulto "en almacén" es de una factura activa y no tiene salida.
--   * Una salida agrupa bultos (fecha, a quién se entregan, notas) y guarda una foto de cada
--     bulto para el manifiesto, aunque luego se edite la factura. Se puede anular con motivo.
--   * La agencia principal ve y da salida también a los bultos de sus agencias hijas.
--   * Los bultos generados en el mes siguen contando en Estadísticas: la salida no los quita.
begin;

create table if not exists private.billing_package_dispatches (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  number integer not null,
  dispatched_on date not null,
  delivered_to text not null check (length(btrim(delivered_to)) between 1 and 120),
  notes text check (notes is null or length(notes) <= 500),
  packages jsonb not null default '[]'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (void_reason is null or length(btrim(void_reason)) between 1 and 300),
  unique (store_id, number)
);
revoke all on private.billing_package_dispatches from public, anon, authenticated;

alter table private.billing_folio_packages
  add column if not exists dispatch_id uuid references private.billing_package_dispatches(id) on delete set null;
create index if not exists billing_folio_packages_dispatch_idx on private.billing_folio_packages(dispatch_id) where dispatch_id is not null;

-- Bultos que esta tienda puede ver: los suyos y, si es principal, los de sus hijas.
create or replace function private.visible_package_rows(p_store uuid)
returns table (
  id uuid, store_id uuid, agency_name text, folio_id uuid, folio bigint, issued_on date, customer_name text,
  recipient_name text, municipality text, province text, service text, mode text, code text, piece_number integer,
  piece_count bigint, weight_lb numeric, contents text, provider_hawb text, dispatch_id uuid)
language sql stable security definer set search_path='' as $$
  with stores as (
    select s.id, s.name from public.stores s where s.id = p_store
    union all
    select c.id, c.name from public.stores c where c.parent_store_id = p_store and private.is_store_parent_staff(p_store)
  )
  select p.id, p.store_id, st.name, f.id, f.folio::bigint, f.issued_on, f.customer_name,
    coalesce(nullif(contact->>'name', ''), r.name, split_part(line->>'destination', ' · ', 1)),
    coalesce(nullif(contact->>'municipality', ''), m.name),
    coalesce(nullif(contact->>'province', ''), pv.name),
    coalesce(nullif(line->>'description', ''), 'Envío'),
    coalesce((select case when count(distinct rt.transport_mode) = 1 then min(rt.transport_mode) end
      from public.shipping_rates rt where rt.service_type_id::text = line->>'serviceId' and rt.transport_mode is not null), 'other'),
    p.code, p.piece_number, count(*) over (partition by p.folio_id, p.line_key),
    p.weight_lb, p.contents, p.provider_hawb, p.dispatch_id
  from private.billing_folio_packages p
  join stores st on st.id = p.store_id
  join public.luxury_service_folios f on f.id = p.folio_id and not f.is_test and f.cancelled_at is null
    and (p.store_id = p_store or f.billing_parent_store_id = p_store)
  left join lateral (select e.item from jsonb_array_elements(f.lines) e(item)
    where e.item->>'financeKey' = p.line_key limit 1) l(line) on true
  left join lateral (select coalesce(f.recipient_contacts -> (line->>'recipientId'), '{}'::jsonb)) c(contact) on true
  left join public.shipping_recipients r on r.id = nullif(line->>'recipientId', '')::uuid and r.store_id = p.store_id
  left join public.shipping_municipalities m on m.id = r.municipality_id
  left join public.shipping_provinces pv on pv.id = r.province_id;
$$;
revoke all on function private.visible_package_rows(uuid) from public, anon, authenticated;


-- p_status: 'in_store' | 'dispatched' | null (todos). El período filtra por fecha de la factura.
create or replace function public.list_billing_packages(
  p_store uuid, p_from date default null, p_until date default null, p_status text default 'in_store',
  p_mode text default null, p_agency uuid default null, p_search text default null,
  p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_search text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  with base as (
    select v.*, d.number as dispatch_number, d.dispatched_on, d.delivered_to
    from private.visible_package_rows(p_store) v
    left join private.billing_package_dispatches d on d.id = v.dispatch_id and d.voided_at is null
  ), period as (
    select * from base where (p_from is null or issued_on >= p_from) and (p_until is null or issued_on <= p_until)
  ), filtered as (
    select * from base
    where (p_status is distinct from 'in_store' or dispatch_number is null)
      and (p_status is distinct from 'dispatched' or dispatch_number is not null)
      -- En almacén se ve todo lo pendiente, sin importar la fecha; lo demás respeta el período.
      and (p_status = 'in_store' or ((p_from is null or issued_on >= p_from) and (p_until is null or issued_on <= p_until)))
      and (p_mode is null or mode = p_mode)
      and (p_agency is null or store_id = p_agency)
      and (v_search is null or lower(concat_ws(' ', code, folio::text, customer_name, recipient_name, municipality, province,
        contents, provider_hawb, agency_name)) like '%' || v_search || '%')
  )
  select jsonb_build_object(
    'isParent', exists (select 1 from public.stores c where c.parent_store_id = p_store) and private.is_store_parent_staff(p_store),
    'totals', jsonb_build_object(
      'generated', (select count(*) from period),
      'generatedLb', coalesce((select sum(weight_lb) from period), 0),
      'inStore', (select count(*) from base where dispatch_number is null),
      'inStoreLb', coalesce((select sum(weight_lb) from base where dispatch_number is null), 0),
      'dispatched', (select count(*) from period where dispatch_number is not null)),
    'total', (select count(*) from filtered),
    'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.issued_on desc, x.folio desc, x.code)
      from (select * from filtered order by issued_on desc, folio desc, code limit v_limit offset v_offset) x), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

create or replace function public.create_billing_package_dispatch(
  p_store uuid, p_id uuid, p_packages uuid[], p_on date, p_delivered_to text, p_notes text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  saved private.billing_package_dispatches;
  snapshot jsonb;
  found_count integer;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  if p_id is null then raise exception 'Identificador de salida inválido.'; end if;
  select * into saved from private.billing_package_dispatches where id = p_id and store_id = p_store;
  if found then return public.get_billing_package_dispatch(p_store, p_id); end if;
  if coalesce(array_length(p_packages, 1), 0) = 0 then raise exception 'Elige al menos un bulto.'; end if;
  if p_on is null or p_on > (now() at time zone 'America/New_York')::date then raise exception 'La fecha de salida no puede ser futura.'; end if;
  if nullif(btrim(p_delivered_to), '') is null then raise exception 'Indica a quién se entregan los bultos.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('dispatch:' || p_store::text, 0));

  select count(*), coalesce(jsonb_agg(to_jsonb(v) - 'dispatch_id' order by v.folio, v.code), '[]'::jsonb)
    into found_count, snapshot
    from private.visible_package_rows(p_store) v
    where v.id = any(p_packages) and v.dispatch_id is null;
  if found_count <> (select count(distinct x) from unnest(p_packages) x) then
    raise exception 'Algún bulto ya tiene salida o no está disponible. Actualiza la lista.';
  end if;

  insert into private.billing_package_dispatches (id, store_id, number, dispatched_on, delivered_to, notes, packages, created_by)
    values (p_id, p_store, coalesce((select max(number) from private.billing_package_dispatches where store_id = p_store), 0) + 1,
      p_on, btrim(p_delivered_to), nullif(btrim(coalesce(p_notes, '')), ''), snapshot, auth.uid());
  update private.billing_folio_packages set dispatch_id = p_id, updated_at = now() where id = any(p_packages);
  return public.get_billing_package_dispatch(p_store, p_id);
end;
$$;

create or replace function public.get_billing_package_dispatch(p_store uuid, p_dispatch uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  d private.billing_package_dispatches;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  select * into d from private.billing_package_dispatches where id = p_dispatch and store_id = p_store;
  if not found then raise exception 'No se encontró la salida.'; end if;
  return jsonb_build_object('id', d.id, 'number', d.number, 'dispatchedOn', d.dispatched_on, 'deliveredTo', d.delivered_to,
    'notes', d.notes, 'createdAt', d.created_at, 'voidedAt', d.voided_at, 'voidReason', d.void_reason,
    'storeName', (select name from public.stores where id = p_store),
    'createdBy', (select nullif(btrim(full_name), '') from public.profiles where id = d.created_by),
    'packages', d.packages,
    'count', jsonb_array_length(d.packages),
    'weightLb', coalesce((select sum((x->>'weight_lb')::numeric) from jsonb_array_elements(d.packages) x), 0));
end;
$$;

create or replace function public.list_billing_package_dispatches(p_store uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'number', d.number, 'dispatchedOn', d.dispatched_on,
      'deliveredTo', d.delivered_to, 'notes', d.notes, 'voidedAt', d.voided_at, 'voidReason', d.void_reason,
      'count', jsonb_array_length(d.packages),
      'weightLb', coalesce((select sum((x->>'weight_lb')::numeric) from jsonb_array_elements(d.packages) x), 0))
      order by d.dispatched_on desc, d.number desc)
    from private.billing_package_dispatches d
    where d.store_id = p_store and (p_from is null or d.dispatched_on >= p_from) and (p_until is null or d.dispatched_on <= p_until)), '[]'::jsonb);
end;
$$;

create or replace function public.void_billing_package_dispatch(p_store uuid, p_dispatch uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'Indica el motivo de la anulación.'; end if;
  update private.billing_package_dispatches set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason)
    where id = p_dispatch and store_id = p_store and voided_at is null;
  if not found then raise exception 'La salida no existe o ya está anulada.'; end if;
  -- Los bultos vuelven al almacén.
  update private.billing_folio_packages set dispatch_id = null, updated_at = now() where dispatch_id = p_dispatch;
  return public.get_billing_package_dispatch(p_store, p_dispatch);
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.list_billing_packages(uuid, date, date, text, text, uuid, text, integer, integer)',
    'public.create_billing_package_dispatch(uuid, uuid, uuid[], date, text, text)',
    'public.get_billing_package_dispatch(uuid, uuid)',
    'public.list_billing_package_dispatches(uuid, date, date)',
    'public.void_billing_package_dispatch(uuid, uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

commit;
