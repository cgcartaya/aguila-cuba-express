-- Agencias hijas: bultos y libras (aéreo / marítimo) de las facturas de las hijas, para la principal.
-- Mismo cálculo que Estadísticas → Bultos y libras (get_folio_package_statistics), sobre las hijas.
begin;

create or replace function private.folio_package_rows(p_stores uuid[], p_from date, p_until date)
returns table (store_id uuid, folio_id uuid, mode text, service text, packages bigint, weight_lb numeric, billed_lb numeric)
language sql stable security definer set search_path='' as $$
  with folios as materialized (
    select f.id, f.store_id, f.lines from public.luxury_service_folios f
    where f.store_id = any(p_stores) and not f.is_test and f.cancelled_at is null
      and (p_from is null or f.issued_on >= p_from) and (p_until is null or f.issued_on <= p_until)
  ),
  lines as (
    select f.store_id, f.id as folio_id, line, coalesce(st.billing_mode, 'per_lb') as billing_mode,
      coalesce(nullif(line->>'description', ''), st.name, 'Envío') as service,
      coalesce((select case when count(distinct r.transport_mode) = 1 then min(r.transport_mode) end
        from public.shipping_rates r where r.service_type_id = st.id and r.transport_mode is not null), 'other') as mode
    from folios f cross join lateral jsonb_array_elements(f.lines) line
    left join public.shipping_service_types st on st.store_id = f.store_id and st.id::text = line->>'serviceId'
    where line->>'kind' = 'shipment'
  )
  select l.store_id, l.folio_id, l.mode, l.service,
    case when count(p.id) > 0 then count(p.id)
         when l.billing_mode = 'fixed' then greatest(coalesce((l.line->>'units')::numeric, 1), 1)::bigint
         else 1 end,
    coalesce(sum(p.weight_lb), case when l.billing_mode = 'fixed' then 0 else coalesce((l.line->>'units')::numeric, 0) end),
    case when l.billing_mode = 'fixed' then 0 else coalesce((l.line->>'units')::numeric, 0) end
  from lines l
  left join private.billing_folio_packages p on p.folio_id = l.folio_id and p.line_key = l.line->>'financeKey'
  group by l.store_id, l.folio_id, l.mode, l.service, l.billing_mode, l.line;
$$;
revoke all on function private.folio_package_rows(uuid[], date, date) from public, anon, authenticated;

create or replace function public.get_child_package_statistics(p_parent uuid, p_child uuid default null, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  children uuid[];
begin
  if not private.is_store_parent_staff(p_parent) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  select array_agg(id) into children from public.stores where parent_store_id = p_parent and (p_child is null or id = p_child);
  return (
    with rows as (select * from private.folio_package_rows(coalesce(children, '{}'), p_from, p_until))
    select jsonb_build_object(
      'folios', (select count(distinct folio_id) from rows),
      'packages', coalesce((select sum(packages) from rows), 0),
      'weightLb', coalesce((select sum(weight_lb) from rows), 0),
      'modes', coalesce((select jsonb_agg(jsonb_build_object('mode', mode, 'folios', folios, 'packages', packages, 'weightLb', weight_lb, 'billedLb', billed_lb)
          order by case mode when 'sea' then 1 when 'air' then 2 else 3 end)
        from (select mode, count(distinct folio_id) folios, sum(packages) packages, sum(weight_lb) weight_lb, sum(billed_lb) billed_lb
          from rows group by mode) m), '[]'::jsonb),
      'agencies', coalesce((select jsonb_agg(jsonb_build_object('storeId', a.store_id, 'name', s.name, 'mode', a.mode,
          'folios', a.folios, 'packages', a.packages, 'weightLb', a.weight_lb) order by s.name, case a.mode when 'sea' then 1 when 'air' then 2 else 3 end)
        from (select store_id, mode, count(distinct folio_id) folios, sum(packages) packages, sum(weight_lb) weight_lb
          from rows group by store_id, mode) a join public.stores s on s.id = a.store_id), '[]'::jsonb)
    ));
end;
$$;
revoke all on function public.get_child_package_statistics(uuid, uuid, date, date) from public, anon;
grant execute on function public.get_child_package_statistics(uuid, uuid, date, date) to authenticated;

commit;
