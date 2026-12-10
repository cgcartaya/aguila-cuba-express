-- Include the folios behind the same package totals shown in the report.
create or replace function public.get_folio_package_statistics(p_store uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb;
begin
  if not private.can_access_luxury_folios(p_store) then
    raise exception 'No tienes acceso a las facturas de esta agencia.' using errcode = '42501';
  end if;

  with folios as materialized (
    select f.id, f.lines from public.luxury_service_folios f
    where f.store_id = p_store and not f.is_test and f.cancelled_at is null
      and (p_from is null or f.issued_on >= p_from)
      and (p_until is null or f.issued_on <= p_until)
  ),
  lines as (
    select f.id as folio_id, line, st.id as service_id, coalesce(st.billing_mode, 'per_lb') as billing_mode,
      coalesce(nullif(line->>'description', ''), st.name, 'Envío') as service,
      coalesce((select case when count(distinct r.transport_mode) = 1 then min(r.transport_mode) end
        from public.shipping_rates r where r.service_type_id = st.id and r.transport_mode is not null), 'other') as mode
    from folios f cross join lateral jsonb_array_elements(f.lines) line
    left join public.shipping_service_types st on st.store_id = p_store and st.id::text = line->>'serviceId'
    where line->>'kind' = 'shipment'
  ),
  per_line as (
    select l.folio_id, l.mode, l.service,
      case when count(p.id) > 0 then count(p.id)
           when l.billing_mode = 'fixed' then greatest(coalesce((l.line->>'units')::numeric, 1), 1)::integer
           else 1 end as packages,
      coalesce(sum(p.weight_lb), case when l.billing_mode = 'fixed' then 0 else coalesce((l.line->>'units')::numeric, 0) end) as weight_lb,
      case when l.billing_mode = 'fixed' then 0 else coalesce((l.line->>'units')::numeric, 0) end as billed_lb
    from lines l
    left join private.billing_folio_packages p on p.folio_id = l.folio_id and p.line_key = l.line->>'financeKey'
    group by l.folio_id, l.mode, l.service, l.billing_mode, l.line
  )
  select jsonb_build_object(
    'folios', (select count(distinct folio_id) from per_line),
    'folioDetails', coalesce((
      select jsonb_agg(jsonb_build_object(
        'folio', f.folio, 'modes', detail.modes, 'packages', detail.packages, 'weightLb', detail.weight_lb
      ) order by f.folio)
      from (
        select folio_id, array_agg(distinct mode order by mode) as modes,
          sum(packages) as packages, sum(weight_lb) as weight_lb
        from per_line group by folio_id
      ) detail
      join public.luxury_service_folios f on f.id = detail.folio_id
    ), '[]'::jsonb),
    'packages', coalesce((select sum(packages) from per_line), 0),
    'weightLb', coalesce((select sum(weight_lb) from per_line), 0),
    'modes', coalesce((select jsonb_agg(jsonb_build_object('mode', mode, 'folios', folios, 'packages', packages,
        'weightLb', weight_lb, 'billedLb', billed_lb) order by case mode when 'sea' then 1 when 'air' then 2 else 3 end)
      from (select mode, count(distinct folio_id) folios, sum(packages) packages, sum(weight_lb) weight_lb, sum(billed_lb) billed_lb
        from per_line group by mode) m), '[]'::jsonb),
    'services', coalesce((select jsonb_agg(jsonb_build_object('mode', mode, 'service', service, 'folios', folios,
        'packages', packages, 'weightLb', weight_lb) order by case mode when 'sea' then 1 when 'air' then 2 else 3 end, packages desc, service)
      from (select mode, service, count(distinct folio_id) folios, sum(packages) packages, sum(weight_lb) weight_lb
        from per_line group by mode, service) s), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_folio_package_statistics(uuid, date, date) from public, anon;
grant execute on function public.get_folio_package_statistics(uuid, date, date) to authenticated;
