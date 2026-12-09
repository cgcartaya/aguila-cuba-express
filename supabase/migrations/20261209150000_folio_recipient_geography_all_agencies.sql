-- La provincia y el municipio del destinatario se guardaban en el folio solo para
-- agencias con perfil de facturación "standard" (WF, Latino Pack). Luxury y cualquier
-- otro perfil quedaban sin provincia en etiquetas y documentos.
begin;

create or replace function private.snapshot_wf_folio_geography()
returns trigger language plpgsql security definer set search_path='' as $$
declare contact record;
begin
  for contact in select * from jsonb_each(private.wf_folio_recipient_geography(new.store_id,new.lines)) loop
    if tg_op='UPDATE' and not new.is_test and old.recipient_contacts ? contact.key then continue; end if;
    new.recipient_contacts := jsonb_set(new.recipient_contacts,array[contact.key],
      coalesce(new.recipient_contacts->contact.key,'{}') || contact.value);
  end loop;
  return new;
end;
$$;
revoke all on function private.snapshot_wf_folio_geography() from public, anon, authenticated;

-- Completar folios existentes: solo añade provincia/municipio a los contactos que no los tienen.
-- Nombre, dirección y teléfono guardados no se tocan. Actualizar solo recipient_contacts
-- no dispara ningún otro trigger de la tabla.
update public.luxury_service_folios f
set recipient_contacts = merged.contacts
from (
  select f2.id, jsonb_object_agg(c.key,
    coalesce(geo.value -> c.key, '{}'::jsonb) || c.value) as contacts
  from public.luxury_service_folios f2
  cross join lateral jsonb_each(f2.recipient_contacts) c
  cross join lateral (select private.wf_folio_recipient_geography(f2.store_id, f2.lines) as value) geo
  group by f2.id
) merged
where merged.id = f.id
  and merged.contacts is distinct from f.recipient_contacts;

commit;
