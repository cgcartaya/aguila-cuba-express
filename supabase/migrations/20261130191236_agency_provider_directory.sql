begin;

-- Keep the existing shipping identifiers and their rate foreign keys. Folio
-- projections share the directory UUID and store_id, including on backfill.
alter table public.shipping_logistics_providers
  add column if not exists use_folios boolean not null default false,
  add column if not exists has_folio_history boolean not null default false,
  add column if not exists use_shipping boolean not null default true,
  add column if not exists base_price_amount numeric(16, 6),
  add column if not exists base_price_currency text,
  add column if not exists base_price_unit text;

alter table public.shipping_logistics_providers
  drop constraint if exists agency_provider_usage,
  drop constraint if exists agency_provider_base_price,
  add constraint agency_provider_usage check (use_folios or use_shipping),
  add constraint agency_provider_base_price check (
    (base_price_amount is null and base_price_currency is null and base_price_unit is null)
    or (base_price_amount is not null and base_price_amount >= 0
      and base_price_amount <> 'NaN'::numeric
      and base_price_currency is not null and base_price_currency ~ '^[A-Z]{3}$'
      and base_price_unit is not null and base_price_unit in ('lb','kg','box','unit','fixed'))
  );

-- Freeze legacy provider writes while taking the backfill snapshot.
lock table public.luxury_folio_options in share row exclusive mode;

-- Never infer identity from a matching name. On repeat, leave edited directory
-- records alone, including providers whose Folio use has since been disabled.
insert into public.shipping_logistics_providers (id, store_id, name, is_active, use_folios, use_shipping)
select id, store_id, name, active, true, false
from public.luxury_folio_options where kind = 'provider'
on conflict (id) do nothing;

-- Keep the existing length limit for payment methods.
alter table public.luxury_folio_options
  drop constraint if exists luxury_folio_options_name_check,
  add constraint luxury_folio_options_name_check check (
    name = btrim(name) and length(name) between 1 and case when kind = 'provider' then 160 else 100 end
  );

-- A same-store FK for the read projection. Payment methods do not use it.
alter table public.luxury_folio_options
  add column if not exists directory_provider_id uuid generated always as
    (case when kind = 'provider' then id else null end) stored;
alter table public.luxury_folio_options
  drop constraint if exists luxury_folio_provider_directory_fk,
  add constraint luxury_folio_provider_directory_fk foreign key (store_id, directory_provider_id)
    references public.shipping_logistics_providers (store_id, id) on delete cascade;

drop policy if exists luxury_folio_options_access on public.luxury_folio_options;
drop policy if exists luxury_folio_options_read on public.luxury_folio_options;
drop policy if exists luxury_folio_methods_insert on public.luxury_folio_options;
drop policy if exists luxury_folio_methods_update on public.luxury_folio_options;
create policy luxury_folio_options_read on public.luxury_folio_options
  for select to authenticated using (private.can_access_luxury_folios(store_id));
create policy luxury_folio_methods_insert on public.luxury_folio_options
  for insert to authenticated with check (kind = 'method' and private.can_access_luxury_folios(store_id));
create policy luxury_folio_methods_update on public.luxury_folio_options
  for update to authenticated
  using (kind = 'method' and private.can_access_luxury_folios(store_id))
  with check (kind = 'method' and private.can_access_luxury_folios(store_id));

-- A provider delete must never cascade to rates, including in a race with
-- a transaction that just added a rate.
alter table public.shipping_provider_cost_rates
  drop constraint if exists shipping_provider_cost_rates_store_id_provider_id_fkey,
  add constraint shipping_provider_cost_rates_store_id_provider_id_fkey foreign key (store_id, provider_id)
    references public.shipping_logistics_providers (store_id, id);

grant insert (use_folios, use_shipping, base_price_amount, base_price_currency, base_price_unit),
  update (use_folios, use_shipping, base_price_amount, base_price_currency, base_price_unit),
  delete on public.shipping_logistics_providers to authenticated;

drop policy if exists shipping_logistics_providers_manage on public.shipping_logistics_providers;
drop policy if exists agency_providers_manage on public.shipping_logistics_providers;
drop policy if exists agency_providers_delete on public.shipping_logistics_providers;
create policy agency_providers_manage on public.shipping_logistics_providers
  for all to authenticated
  using ((use_folios and private.can_manage_luxury_folios(store_id))
    or (use_shipping and private.can_manage_shipping_provider_costs(store_id)))
  with check ((use_folios and private.can_manage_luxury_folios(store_id))
    or (use_shipping and private.can_manage_shipping_provider_costs(store_id)));
create policy agency_providers_delete on public.shipping_logistics_providers
  as restrictive for delete to authenticated
  using ((not use_folios or private.can_manage_luxury_folios(store_id))
    and (not use_shipping or private.can_manage_shipping_provider_costs(store_id)));

create or replace function private.check_agency_provider_modules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  folios_changed boolean;
  shipping_changed boolean;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    folios_changed := new.use_folios;
    shipping_changed := new.use_shipping;
  else
    folios_changed := new.use_folios <> old.use_folios
      or (old.use_folios and new.is_active <> old.is_active);
    shipping_changed := new.use_shipping <> old.use_shipping
      or (old.use_shipping and new.is_active <> old.is_active);
  end if;
  if (folios_changed and not private.can_manage_luxury_folios(new.store_id))
    or (shipping_changed and not private.can_manage_shipping_provider_costs(new.store_id)) then
    raise exception 'No tienes permiso para cambiar el uso o estado de este proveedor.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function private.sync_folio_provider_option()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.use_folios then
    insert into public.luxury_folio_options (id, store_id, kind, name, active)
      values (new.id, new.store_id, 'provider', btrim(new.name), new.is_active)
    on conflict (id) do update set name = excluded.name, active = excluded.active
      where luxury_folio_options.store_id = excluded.store_id and luxury_folio_options.kind = 'provider';
    if not found then
      raise exception 'El identificador ya pertenece a otra opción de Folios.' using errcode = '23505';
    end if;
  else
    update public.luxury_folio_options set active = false
      where id = new.id and store_id = new.store_id and kind = 'provider' and active;
  end if;
  return new;
end;
$$;

create or replace function private.guard_agency_provider_deletion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  snapshot_key jsonb := jsonb_build_array(jsonb_build_object('providerId', old.id));
begin
  if old.has_folio_history
    or exists (select 1 from public.shipping_provider_cost_rates
      where store_id = old.store_id and provider_id = old.id)
    or exists (select 1 from private.luxury_folio_service_providers
      where store_id = old.store_id and provider_ids @> array[old.id])
    or exists (select 1 from public.luxury_service_folios
      where store_id = old.store_id and lines @> snapshot_key)
    or exists (select 1 from public.luxury_folio_events where store_id = old.store_id and (
      detail->'lines' @> snapshot_key or detail #> '{before,lines}' @> snapshot_key
      or detail #> '{after,lines}' @> snapshot_key
    ))
    or exists (select 1 from public.luxury_folio_supplier_costs
      where store_id = old.store_id and provider_id = old.id) then
    raise exception 'El proveedor tiene referencias. Archívalo para conservar el historial.' using errcode = '23503';
  end if;
  return old;
end;
$$;

-- Restrict new links and serialize them against an archive, disable or delete.
-- Existing invoice lines and existing service assignments can retain their IDs.
create or replace function private.check_agency_provider_references()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  requested uuid[];
  existing uuid[];
  provider uuid;
begin
  if tg_table_name = 'shipping_provider_cost_rates' then
    perform 1 from public.shipping_logistics_providers
      where id = new.provider_id and store_id = new.store_id and is_active and use_shipping for share;
    if not found then
      raise exception 'Selecciona un proveedor activo de Envíos de esta agencia.' using errcode = '23503';
    end if;
    return new;
  end if;

  if tg_table_name = 'luxury_folio_service_providers' then
    requested := new.provider_ids;
    if tg_op = 'UPDATE' then existing := old.provider_ids; end if;
  else
    requested := array(select (line->>'providerId')::uuid from jsonb_array_elements(new.lines) line
      where nullif(line->>'providerId', '') is not null);
    if tg_op = 'UPDATE' then
      existing := array(select (line->>'providerId')::uuid from jsonb_array_elements(old.lines) line
        where nullif(line->>'providerId', '') is not null);
    end if;
  end if;

  for provider in
    select unnest(requested) except select unnest(existing) order by 1
  loop
    perform 1 from public.shipping_logistics_providers
      where id = provider and store_id = new.store_id and is_active and use_folios for no key update;
    if not found then
      raise exception 'Selecciona un proveedor activo de Folios de esta agencia.' using errcode = '23503';
    end if;
    -- An invoice or assignment can later be edited. Keep evidence of use.
    update public.shipping_logistics_providers set has_folio_history = true
      where id = provider and store_id = new.store_id and not has_folio_history;
  end loop;
  return new;
end;
$$;

revoke all on function private.check_agency_provider_modules(), private.sync_folio_provider_option(),
  private.guard_agency_provider_deletion(), private.check_agency_provider_references()
  from public, anon, authenticated;

create or replace trigger agency_provider_modules before insert or update
  on public.shipping_logistics_providers for each row execute function private.check_agency_provider_modules();
create or replace trigger agency_provider_folio_projection after insert or update of name, is_active, use_folios
  on public.shipping_logistics_providers for each row execute function private.sync_folio_provider_option();
create or replace trigger agency_provider_delete_guard before delete
  on public.shipping_logistics_providers for each row execute function private.guard_agency_provider_deletion();
create or replace trigger agency_provider_rate_reference before insert
  on public.shipping_provider_cost_rates for each row execute function private.check_agency_provider_references();
create or replace trigger agency_provider_folio_reference before insert or update of lines
  on public.luxury_service_folios for each row execute function private.check_agency_provider_references();
create or replace trigger agency_provider_assignment_reference before insert or update of provider_ids
  on private.luxury_folio_service_providers for each row execute function private.check_agency_provider_references();

commit;
