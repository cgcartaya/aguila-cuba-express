create function public.get_wf_test_folio_recipient_contacts(p_store uuid, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare invoice public.luxury_service_folios;
begin
  if not private.can_access_luxury_folios(p_store)
    or not exists (select 1 from public.stores where id=p_store and slug='wf-cago')
    then raise exception 'No tienes acceso a este folio de WF Cargo.'; end if;

  select * into invoice from public.luxury_service_folios
    where id=p_id and store_id=p_store and is_test;
  if not found then raise exception 'No se encontró el folio de prueba.'; end if;

  return invoice.recipient_contacts || coalesce((
    select jsonb_object_agg(r.id::text, jsonb_build_object(
      'name', r.name, 'address', r.address, 'phone', r.phone,
      'province', p.name, 'municipality', m.name
    ))
    from public.shipping_recipients r
    left join public.shipping_provinces p on p.id=r.province_id and p.store_id=r.store_id
    left join public.shipping_municipalities m on m.id=r.municipality_id and m.store_id=r.store_id
    where r.store_id=p_store and exists (
      select 1 from jsonb_array_elements(invoice.lines) line where line->>'recipientId'=r.id::text
    )
  ), '{}');
end;
$$;
revoke all on function public.get_wf_test_folio_recipient_contacts(uuid,uuid) from public, anon;
grant execute on function public.get_wf_test_folio_recipient_contacts(uuid,uuid) to authenticated;
