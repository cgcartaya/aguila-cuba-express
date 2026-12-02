begin;
create table private.wf_folio_package_labels (
  token uuid primary key default gen_random_uuid(),
  folio_id uuid not null references public.luxury_service_folios(id) on delete cascade,
  shipment_index integer not null,
  code text not null,
  service text not null,
  contents text not null
);
alter table private.wf_folio_package_labels enable row level security;

create function public.prepare_wf_folio_package_labels(p_store uuid,p_folio uuid,p_contents jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  shipment record;
  label private.wf_folio_package_labels;
  position integer := 0;
  code text;
  contents text;
  result jsonb := '[]';
begin
  if not private.can_access_luxury_folios(p_store)
    or not exists (select 1 from public.stores where id=p_store and slug='wf-cago')
    then raise exception 'No tienes acceso a las etiquetas de WF Cargo.'; end if;
  if jsonb_typeof(p_contents) is distinct from 'object' then raise exception 'Contenido inválido.'; end if;
  select * into invoice from public.luxury_service_folios
    where id=p_folio and store_id=p_store and cancelled_at is null for share;
  if not found then raise exception 'No se encontró un folio activo.'; end if;

  for shipment in select line, ordinal from jsonb_array_elements(invoice.lines) with ordinality entries(line,ordinal)
    where line->>'kind'='shipment' and (line->>'recipientId' is not null or nullif(line->>'destination','') is not null)
  loop
    position := position + 1;
    code := coalesce(nullif(shipment.line->>'guide',''),nullif(shipment.line->>'hbl',''),
      (case when invoice.is_test then 'PRUEBA-' else 'WF-' end) || lpad(invoice.folio::text,greatest(6,length(invoice.folio::text)),'0') || '-' || position);
    contents := nullif(left(btrim(p_contents->>((shipment.ordinal-1)::text)),4000),'');
    if contents is null and nullif(shipment.line->>'groupId','') is not null then
      select string_agg(concat(item->>'units',' × ',regexp_replace(item->>'description','^Aduana · ','')), E'\n' order by n)
      into contents from jsonb_array_elements(invoice.lines) with ordinality items(item,n)
      where item->>'groupId'=shipment.line->>'groupId' and item->>'kind' in ('product','customs');
    end if;
    insert into private.wf_folio_package_labels(folio_id,shipment_index,code,service,contents)
    values (invoice.id,position,code,coalesce(shipment.line->>'description','Envío'),coalesce(contents,'Contenido no registrado.'))
    returning * into label;
    result := result || jsonb_build_array(jsonb_build_object('token',label.token,'code',label.code,'contents',label.contents));
  end loop;
  if position=0 then raise exception 'Este folio no tiene envíos con destinatario.'; end if;
  return result;
end;
$$;
revoke all on function public.prepare_wf_folio_package_labels(uuid,uuid,jsonb) from public, anon;
grant execute on function public.prepare_wf_folio_package_labels(uuid,uuid,jsonb) to authenticated;

create function public.read_wf_folio_package_label(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('code',l.code,'service',l.service,'contents',l.contents,'test',f.is_test)
  from private.wf_folio_package_labels l
  join public.luxury_service_folios f on f.id=l.folio_id and f.cancelled_at is null
  join public.stores s on s.id=f.store_id and s.slug='wf-cago' and s.is_active
  where l.token=p_token;
$$;
revoke all on function public.read_wf_folio_package_label(uuid) from public, anon, authenticated;
grant execute on function public.read_wf_folio_package_label(uuid) to service_role;
commit;
