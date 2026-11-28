-- A contact is shared by the agency; relationship and favorite belong to each customer link.
create function public.get_luxury_customer_directory(p_store uuid, p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso al directorio de Luxury.'; end if;
  if not exists (select 1 from public.shipping_customers where store_id=p_store and id=p_customer) then
    raise exception 'Cliente no encontrado.';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(r) || jsonb_build_object(
      'relationship',link.relationship, 'is_favorite',link.is_favorite, 'link_active',link.is_active
    ) order by (link.is_active and r.is_active) desc,link.is_favorite desc,r.name,r.id)
    from public.shipping_customer_recipients link
    join public.shipping_recipients r on r.store_id=link.store_id and r.id=link.recipient_id
    where link.store_id=p_store and link.customer_id=p_customer
  ),'[]');
end;
$$;

create function public.update_luxury_directory_customer(p_store uuid, p_customer uuid, p_values jsonb)
returns public.shipping_customers language plpgsql security definer set search_path='' as $$
declare
  saved public.shipping_customers;
  phone_number text := public.normalize_shipping_phone(p_values->>'phone');
  document_number text := nullif(upper(btrim(p_values->>'identity_document')),'');
  birthday date := (p_values->>'birth_date')::date;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso al directorio de Luxury.'; end if;
  if nullif(btrim(p_values->>'name'),'') is null or nullif(phone_number,'') is null
    then raise exception 'El nombre y el teléfono son obligatorios.'; end if;
  if document_number is not null and document_number !~ '^[A-Z0-9]{1,50}$'
    then raise exception 'El ID debe contener solo letras y números (máximo 50).'; end if;
  perform pg_advisory_xact_lock(hashtext(p_store::text));
  if birthday is not null and exists (
    select 1 from public.shipping_customers
    where store_id=p_store and id<>p_customer and normalized_phone=phone_number and birth_date=birthday
  ) then raise exception 'Ya existe otro cliente con ese teléfono y fecha de nacimiento.'; end if;
  update public.shipping_customers set
    name=btrim(p_values->>'name'), phone=phone_number, normalized_phone=phone_number, birth_date=birthday,
    identity_document=document_number, email=nullif(btrim(p_values->>'email'),''),
    address=nullif(btrim(p_values->>'address'),''), notes=nullif(btrim(p_values->>'notes'),''), updated_at=now()
    where store_id=p_store and id=p_customer returning * into saved;
  if not found then raise exception 'Cliente no encontrado.'; end if;
  return saved;
end;
$$;

create function public.update_luxury_directory_recipient(p_store uuid, p_customer uuid, p_recipient uuid, p_values jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  saved public.shipping_recipients;
  phone_number text := public.normalize_shipping_phone(p_values->>'phone');
  country uuid := (p_values->>'country_id')::uuid;
  province uuid := (p_values->>'province_id')::uuid;
  municipality uuid := (p_values->>'municipality_id')::uuid;
  location uuid := (p_values->>'shipping_location_id')::uuid;
  link public.shipping_customer_recipients;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso al directorio de Luxury.'; end if;
  if nullif(btrim(p_values->>'name'),'') is null or nullif(phone_number,'') is null
    or nullif(btrim(p_values->>'address'),'') is null
    then raise exception 'Nombre, teléfono y dirección son obligatorios.'; end if;
  perform pg_advisory_xact_lock(hashtext(p_store::text));
  select * into link from public.shipping_customer_recipients where store_id=p_store and customer_id=p_customer
    and recipient_id=p_recipient for update;
  if not found or not link.is_active then raise exception 'El destinatario no está vinculado a este cliente.'; end if;
  select * into saved from public.shipping_recipients where store_id=p_store and id=p_recipient for update;
  if not found or not saved.is_active then raise exception 'El destinatario está archivado o no existe.'; end if;

  -- Preserve legacy geography on a contact-only correction; verify newly selected geography.
  if row(country,province,municipality,location) is distinct from
     row(saved.country_id,saved.province_id,saved.municipality_id,saved.shipping_location_id) and (
    (country is not null and not exists (select 1 from public.shipping_countries where id=country and store_id=p_store))
    or (province is not null and not exists (select 1 from public.shipping_provinces where id=province and store_id=p_store and country_id=country))
    or (municipality is not null and not exists (select 1 from public.shipping_municipalities where id=municipality and store_id=p_store and province_id=province))
    or (location is not null and not exists (select 1 from public.shipping_locations where id=location and store_id=p_store and municipality_id=municipality))
  ) then raise exception 'La ubicación seleccionada no pertenece a Luxury o no coincide con el destino.'; end if;

  update public.shipping_recipients set
    name=btrim(p_values->>'name'), phone=phone_number, normalized_phone=phone_number,
    address=btrim(p_values->>'address'), identity_card=nullif(btrim(p_values->>'identity_card'),''),
    country_id=country, province_id=province, municipality_id=municipality, shipping_location_id=location,
    legacy_location=nullif(btrim(p_values->>'legacy_location'),''), notes=nullif(btrim(p_values->>'notes'),''), updated_at=now()
    where store_id=p_store and id=p_recipient returning * into saved;
  update public.shipping_customer_recipients set relationship=nullif(btrim(p_values->>'relationship'),''), updated_at=now()
    where store_id=p_store and customer_id=p_customer and recipient_id=p_recipient returning * into link;
  return to_jsonb(saved) || jsonb_build_object('relationship',link.relationship,'is_favorite',link.is_favorite,'link_active',link.is_active);
end;
$$;

create function public.set_luxury_directory_status(
  p_store uuid,p_customer uuid,p_recipient uuid,p_scope text,p_active boolean
)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso al directorio de Luxury.'; end if;
  if p_active is null or p_scope is null or p_scope not in ('customer','recipient','link')
    then raise exception 'Acción de directorio inválida.'; end if;
  perform pg_advisory_xact_lock(hashtext(p_store::text));
  if p_scope='customer' and p_recipient is null then
    update public.shipping_customers set is_active=p_active,updated_at=now() where store_id=p_store and id=p_customer;
  elsif p_scope='link' then
    update public.shipping_customer_recipients set is_active=p_active,is_favorite=case when p_active then is_favorite else false end,updated_at=now()
      where store_id=p_store and customer_id=p_customer and recipient_id=p_recipient;
  elsif p_scope='recipient' then
    update public.shipping_recipients set is_active=p_active,updated_at=now() where store_id=p_store and id=p_recipient
      and exists (select 1 from public.shipping_customer_recipients
        where store_id=p_store and customer_id=p_customer and recipient_id=p_recipient);
  else raise exception 'Acción de directorio inválida.';
  end if;
  if not found then raise exception 'Registro no encontrado en el directorio de Luxury.'; end if;
end;
$$;
revoke all on function public.get_luxury_customer_directory(uuid,uuid),
  public.update_luxury_directory_customer(uuid,uuid,jsonb), public.update_luxury_directory_recipient(uuid,uuid,uuid,jsonb),
  public.set_luxury_directory_status(uuid,uuid,uuid,text,boolean) from public, anon;
grant execute on function public.get_luxury_customer_directory(uuid,uuid),
  public.update_luxury_directory_customer(uuid,uuid,jsonb), public.update_luxury_directory_recipient(uuid,uuid,uuid,jsonb),
  public.set_luxury_directory_status(uuid,uuid,uuid,text,boolean) to authenticated;
