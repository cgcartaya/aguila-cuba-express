begin;

create function private.wf_folio_recipient_geography(p_store uuid, p_lines jsonb)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(r.id::text, jsonb_strip_nulls(jsonb_build_object(
    'province', p.name, 'municipality', m.name
  ))), '{}')
  from public.shipping_recipients r
  left join public.shipping_provinces p on p.id=r.province_id and p.store_id=r.store_id
  left join public.shipping_municipalities m on m.id=r.municipality_id and m.store_id=r.store_id
  where r.store_id=p_store and exists (
    select 1 from jsonb_array_elements(p_lines) line where line->>'recipientId'=r.id::text
  );
$$;
revoke all on function private.wf_folio_recipient_geography(uuid,jsonb) from public, anon, authenticated;

create function private.snapshot_wf_folio_geography()
returns trigger language plpgsql security definer set search_path='' as $$
declare contact record;
begin
  if not exists (select 1 from public.stores where id=new.store_id and slug='wf-cago') then return new; end if;
  for contact in select * from jsonb_each(private.wf_folio_recipient_geography(new.store_id,new.lines)) loop
    if tg_op='UPDATE' and not new.is_test and old.recipient_contacts ? contact.key then continue; end if;
    new.recipient_contacts := jsonb_set(new.recipient_contacts,array[contact.key],
      coalesce(new.recipient_contacts->contact.key,'{}') || contact.value);
  end loop;
  return new;
end;
$$;
revoke all on function private.snapshot_wf_folio_geography() from public, anon, authenticated;

-- Runs after the shared contact capture triggers.
create trigger zz_snapshot_wf_folio_geography before insert or update of lines on public.luxury_service_folios
  for each row execute function private.snapshot_wf_folio_geography();

-- Complete geography for saved test examples without changing their recorded contact details.
update public.luxury_service_folios f set lines=f.lines
where f.is_test and exists (select 1 from public.stores s where s.id=f.store_id and s.slug='wf-cago');

commit;
