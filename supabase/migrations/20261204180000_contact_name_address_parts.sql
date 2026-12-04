-- Nombre y dirección por partes (como los piden los sistemas de los proveedores, p. ej.
-- SolvedCargo): primer/segundo nombre, primer/segundo apellido; calle, número, entre
-- calles, reparto, apartamento y piso. Son opcionales y viven junto a name/address,
-- que se siguen usando en todo (la app arma el texto completo a partir de las partes).
-- Se guardan con su propia función para no cambiar los RPC de guardado existentes
-- (los usan el panel y la app Android).
begin;

alter table public.shipping_customers
  add column if not exists name_parts jsonb,
  add column if not exists address_parts jsonb;
alter table public.shipping_recipients
  add column if not exists name_parts jsonb,
  add column if not exists address_parts jsonb;

-- Deja solo las claves permitidas, con texto recortado (máx. 120) y en mayúsculas; null si queda vacío.
create or replace function private.clean_contact_parts(p_parts jsonb, p_keys text[])
returns jsonb language sql immutable set search_path='' as $$
  select nullif(coalesce(jsonb_object_agg(k, v), '{}'::jsonb), '{}'::jsonb)
  from (
    select k, to_jsonb(upper(left(btrim(p_parts->>k), 120))) as v
    from unnest(p_keys) as k
    where jsonb_typeof(p_parts) = 'object' and nullif(btrim(p_parts->>k), '') is not null
  ) x;
$$;

create or replace function public.get_shipping_contact_parts(p_store uuid, p_kind text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb;
begin
  if not public.has_store_access(p_store) then raise exception 'No tienes acceso a esta tienda.'; end if;
  if p_kind = 'customer' then
    select jsonb_build_object('nameParts', name_parts, 'addressParts', address_parts) into result
      from public.shipping_customers where id = p_id and store_id = p_store;
  elsif p_kind = 'recipient' then
    select jsonb_build_object('nameParts', name_parts, 'addressParts', address_parts) into result
      from public.shipping_recipients where id = p_id and store_id = p_store;
  else
    raise exception 'Tipo de contacto no válido.';
  end if;
  return coalesce(result, '{}'::jsonb);
end;
$$;
revoke all on function public.get_shipping_contact_parts(uuid, text, uuid) from public, anon;
grant execute on function public.get_shipping_contact_parts(uuid, text, uuid) to authenticated;

create or replace function public.set_shipping_contact_parts(p_store uuid, p_kind text, p_id uuid, p_name_parts jsonb, p_address_parts jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_name jsonb := private.clean_contact_parts(p_name_parts, array['first', 'middle', 'last', 'second_last']);
  v_address jsonb := private.clean_contact_parts(p_address_parts,
    array['street', 'number', 'between', 'and', 'neighborhood', 'apartment', 'floor']);
  found_id uuid;
begin
  if not public.has_store_access(p_store) then raise exception 'No tienes acceso a esta tienda.'; end if;
  if p_kind = 'customer' then
    update public.shipping_customers set name_parts = v_name, address_parts = v_address
      where id = p_id and store_id = p_store returning id into found_id;
  elsif p_kind = 'recipient' then
    update public.shipping_recipients set name_parts = v_name, address_parts = v_address
      where id = p_id and store_id = p_store returning id into found_id;
  else
    raise exception 'Tipo de contacto no válido.';
  end if;
  if found_id is null then raise exception 'No se encontró el contacto.'; end if;
  return jsonb_build_object('nameParts', v_name, 'addressParts', v_address);
end;
$$;
revoke all on function public.set_shipping_contact_parts(uuid, text, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.set_shipping_contact_parts(uuid, text, uuid, jsonb, jsonb) to authenticated;

commit;
