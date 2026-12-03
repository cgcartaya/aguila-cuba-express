-- Viaje actual por tipo de transporte.
-- Algunas agencias (Luxury Travel Point) siempre tienen dos salidas abiertas a la
-- vez —la aérea y la marítima— y necesitan un "viaje actual" para cada una.
-- Las demás agencias (Águila, Alvarez…) conservan un único viaje actual, que es
-- el que lee la app de reparto. El comportamiento se activa por tienda.

begin;

alter table public.stores
  add column if not exists trip_default_per_transport boolean not null default false;

comment on column public.stores.trip_default_per_transport is
  'Si es true, la tienda puede tener un viaje actual (is_default) por cada transport_mode.';

update public.stores set trip_default_per_transport = true where slug = 'luxury-travel-point';

-- Grupo dentro del cual solo puede haber un viaje actual.
create or replace function private.shipping_trip_default_scope(p_store uuid, p_mode text)
returns text language sql stable security definer set search_path = '' as $$
  select case when coalesce((select s.trip_default_per_transport from public.stores s where s.id = p_store), false)
    then coalesce(nullif(btrim(p_mode), ''), 'ground') else 'all' end;
$$;
revoke all on function private.shipping_trip_default_scope(uuid, text) from public, anon, authenticated;

-- Al marcar un viaje como actual se desmarca solo el anterior de su mismo grupo,
-- venga el cambio de un RPC, de un update directo o de la edición del viaje.
create or replace function private.shipping_trip_single_default()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  scope text;
begin
  if new.is_default and new.status = 'preparing' and new.is_active and new.deleted_at is null
    and (tg_op = 'INSERT' or not old.is_default or new.transport_mode is distinct from old.transport_mode) then
    scope := private.shipping_trip_default_scope(new.store_id, new.transport_mode);
    update public.shipping_trips t
      set is_default = false, updated_at = now()
      where t.store_id = new.store_id and t.id <> new.id and t.is_default
        and (scope = 'all' or private.shipping_trip_default_scope(t.store_id, t.transport_mode) = scope);
  end if;
  return new;
end;
$$;
revoke all on function private.shipping_trip_single_default() from public, anon, authenticated;

drop trigger if exists shipping_trip_single_default on public.shipping_trips;
create trigger shipping_trip_single_default
  before insert or update of is_default, transport_mode, status, is_active, deleted_at on public.shipping_trips
  for each row execute function private.shipping_trip_single_default();

-- El índice único anterior impedía dos viajes actuales por tienda; ahora la
-- unicidad la garantiza el trigger dentro de cada grupo.
drop index if exists public.shipping_trips_one_default_preparing_idx;

create or replace function public.set_default_shipping_trip(p_store_id uuid, p_trip_id uuid)
returns public.shipping_trips language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_trip public.shipping_trips;
begin
  if not public.has_store_access(p_store_id) then
    raise exception 'No tienes acceso a esta empresa.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('shipping_trip_default:' || p_store_id::text, 0));
  if not exists (
    select 1 from public.shipping_trips
    where id = p_trip_id and store_id = p_store_id and deleted_at is null
      and status = 'preparing' and is_active = true
  ) then
    raise exception 'Solo un viaje en preparación puede ser el viaje actual.';
  end if;
  update public.shipping_trips
    set is_default = true, updated_at = now(), updated_by = auth.uid()
    where id = p_trip_id and store_id = p_store_id
    returning * into v_trip;
  return v_trip;
end;
$$;
revoke all on function public.set_default_shipping_trip(uuid, uuid) from public, anon;
grant execute on function public.set_default_shipping_trip(uuid, uuid) to authenticated;

create or replace function public.create_shipping_trip(
  p_store_id uuid, p_name text, p_origin text default null, p_destination text default null,
  p_departure_date timestamptz default null, p_estimated_arrival_date timestamptz default null,
  p_driver_name text default null, p_vehicle text default null, p_transport_mode text default 'ground',
  p_manifest_notes text default null, p_is_default boolean default false
)
returns public.shipping_trips language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_number bigint;
  v_trip public.shipping_trips;
  v_mode text := coalesce(nullif(trim(p_transport_mode), ''), 'ground');
  v_scope text;
  v_make_default boolean;
begin
  if not public.has_store_access(p_store_id) then
    raise exception 'No tienes acceso a esta empresa.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('shipping_trip_default:' || p_store_id::text, 0));

  select coalesce(max(trip_number), 0) + 1 into v_number
  from public.shipping_trips where store_id = p_store_id;

  v_scope := private.shipping_trip_default_scope(p_store_id, v_mode);
  -- Si su grupo no tiene viaje actual, el nuevo viaje pasa a serlo.
  v_make_default := p_is_default or not exists (
    select 1 from public.shipping_trips t
    where t.store_id = p_store_id and t.status = 'preparing' and t.is_active and t.is_default
      and t.deleted_at is null
      and (v_scope = 'all' or private.shipping_trip_default_scope(t.store_id, t.transport_mode) = v_scope)
  );

  insert into public.shipping_trips (
    store_id, trip_number, name, origin, destination,
    departure_date, estimated_arrival_date, driver_name,
    vehicle, transport_mode, manifest_notes, is_default, created_by
  ) values (
    p_store_id, v_number, nullif(trim(p_name), ''), nullif(trim(p_origin), ''),
    nullif(trim(p_destination), ''), p_departure_date, p_estimated_arrival_date,
    nullif(trim(p_driver_name), ''), nullif(trim(p_vehicle), ''),
    v_mode, nullif(trim(p_manifest_notes), ''), v_make_default, auth.uid()
  ) returning * into v_trip;

  return v_trip;
end;
$$;

commit;
