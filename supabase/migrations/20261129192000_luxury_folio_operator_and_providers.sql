create or replace function private.snapshot_luxury_folio_document()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  customer jsonb;
  operator_name text;
begin
  select to_jsonb(c) into customer from public.shipping_customers c
    where c.store_id = new.store_id and c.id = new.customer_id;
  select nullif(btrim(p.full_name), '') into operator_name from public.profiles p where p.id = new.created_by;
  if operator_name is null or lower(operator_name) in ('admin', 'administrator', 'administrador', 'super admin', 'super_admin') then
    select nullif(left(btrim(s.client_name), 100), '') into operator_name
      from public.stores s where s.id = new.store_id;
    if lower(operator_name) in ('admin', 'administrator', 'administrador', 'super admin', 'super_admin') then
      operator_name := null;
    end if;
  end if;
  new.document_details := jsonb_strip_nulls(jsonb_build_object(
    'attendedBy', operator_name, 'email', nullif(btrim(customer->>'email'), ''),
    'identification', case when length(btrim(customer->>'identity_document')) > 4
      then '•••• ' || right(btrim(customer->>'identity_document'), 4) end
  ));
  return new;
end;
$$;
create table private.luxury_folio_service_providers (
  store_id uuid not null references public.stores(id) on delete cascade,
  service_kind text not null check (service_kind ~ '^[a-z_]{1,40}$'),
  provider_ids uuid[] not null check (cardinality(provider_ids) between 1 and 100),
  primary key (store_id, service_kind)
);
alter table private.luxury_folio_service_providers enable row level security;

create function public.get_luxury_folio_service_providers(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  return coalesce((
    select jsonb_object_agg(service_kind, provider_ids)
    from private.luxury_folio_service_providers where store_id = p_store
  ), '{}'::jsonb);
end;
$$;

create function public.set_luxury_folio_service_providers(p_store uuid, p_kind text, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  if p_kind is null or p_kind !~ '^[a-z_]{1,40}$' or p_ids is null or cardinality(p_ids) > 100
    or cardinality(p_ids) <> (
      select count(*) from public.luxury_folio_options o
      where o.store_id = p_store and o.kind = 'provider' and o.active and o.id = any(p_ids)
    ) then
    raise exception 'Selecciona proveedores activos de esta tienda.';
  end if;
  if cardinality(p_ids) = 0 then
    delete from private.luxury_folio_service_providers where store_id = p_store and service_kind = p_kind;
  else
    insert into private.luxury_folio_service_providers (store_id, service_kind, provider_ids)
      values (p_store, p_kind, p_ids)
      on conflict (store_id, service_kind) do update set provider_ids = excluded.provider_ids;
  end if;
end;
$$;

revoke all on function public.get_luxury_folio_service_providers(uuid) from public, anon;
revoke all on function public.set_luxury_folio_service_providers(uuid,text,uuid[]) from public, anon;
grant execute on function public.get_luxury_folio_service_providers(uuid) to authenticated;
grant execute on function public.set_luxury_folio_service_providers(uuid,text,uuid[]) to authenticated;
