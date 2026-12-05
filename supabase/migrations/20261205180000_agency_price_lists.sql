-- Agencias hijas · Lista de precios para agencias (reemplaza "parte de la madre por libra").
--
-- Tres capas por concepto:
--   1. Precio base para agencias de la madre (agency_wholesale_prices).
--   2. Precio especial para una agencia concreta (agency_wholesale_overrides), opcional.
--   3. Precio de venta de la agencia hija: sus propias tarifas (shipping_rates). Nunca puede ser
--      menor que el precio para agencias que le aplica: la base de datos lo bloquea.
-- Conceptos: 'service' (servicios de envío de la madre a Cuba: por libra o por caja, se toman de
-- sus tipos de servicio; nada fijo en el código), 'charge' (cargos por destinatario, p. ej. puerta a
-- puerta o entrega en Isla de la Juventud; se aplican en facturas en una fase siguiente) y
-- 'customs' (aranceles, preparado para una fase siguiente).
-- Lo que le toca a la madre en cada factura de la hija se guarda con el mecanismo de costo a
-- proveedor que Facturación ya tiene (asignación por tarifa → luxury_folio_supplier_costs), así
-- cada factura conserva el precio para agencias del momento.
begin;

create table if not exists public.agency_wholesale_prices (
  parent_store_id uuid not null references public.stores(id) on delete cascade,
  concept_type text not null check (concept_type in ('service', 'charge', 'customs')),
  concept_code text not null check (concept_code ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  label text not null check (length(btrim(label)) between 1 and 120),
  unit text not null check (unit in ('lb', 'unit', 'recipient', 'article')),
  base_cents integer not null check (base_cents between 0 and 10000000),
  active boolean not null default true,
  sort integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (parent_store_id, concept_type, concept_code)
);
create table if not exists public.agency_wholesale_overrides (
  parent_store_id uuid not null references public.stores(id) on delete cascade,
  child_store_id uuid not null references public.stores(id) on delete cascade,
  concept_type text not null check (concept_type in ('service', 'charge', 'customs')),
  concept_code text not null,
  cents integer not null check (cents between 0 and 10000000),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (child_store_id, concept_type, concept_code),
  foreign key (parent_store_id, concept_type, concept_code)
    references public.agency_wholesale_prices(parent_store_id, concept_type, concept_code) on delete cascade
);
alter table public.agency_wholesale_prices enable row level security;
alter table public.agency_wholesale_overrides enable row level security;
-- Sin políticas: solo se leen y escriben con las funciones de abajo.
revoke all on public.agency_wholesale_prices, public.agency_wholesale_overrides from anon, authenticated;

-- Dueño o administrador de la tienda (o súper admin).
create or replace function private.is_store_owner_admin(p_store uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.active and (
      p.role = 'super_admin' or exists (
        select 1 from public.store_users u where u.store_id = p_store and u.user_id = p.id and u.active
          and u.role::text in ('OWNER', 'ADMIN'))));
$$;
revoke all on function private.is_store_owner_admin(uuid) from public, anon, authenticated;

-- Precio para agencias que le aplica a una hija: el especial si existe, si no el base.
create or replace function private.effective_wholesale_cents(p_child uuid, p_type text, p_code text)
returns integer language sql stable security definer set search_path='' as $$
  select coalesce(o.cents, w.base_cents)
  from public.stores c
  join public.agency_wholesale_prices w on w.parent_store_id = c.parent_store_id
    and w.concept_type = p_type and w.concept_code = p_code and w.active
  left join public.agency_wholesale_overrides o on o.child_store_id = c.id
    and o.concept_type = p_type and o.concept_code = p_code
  where c.id = p_child;
$$;
revoke all on function private.effective_wholesale_cents(uuid, text, text) from public, anon, authenticated;

-- Precio de venta de una tarifa en centavos (por libra o por unidad según el servicio).
create or replace function private.rate_sale_cents(p_rate public.shipping_rates, p_billing_mode text)
returns integer language sql immutable set search_path='' as $$
  select round(100 * case when p_billing_mode = 'fixed' then coalesce(p_rate.fixed_fee, 0) else coalesce(p_rate.rate_per_lb, 0) end)::integer;
$$;
revoke all on function private.rate_sale_cents(public.shipping_rates, text) from public, anon, authenticated;

-- Pone a la hija al día con la lista de la madre:
--   * crea los servicios de la madre que la hija no tiene (mismo código) con una tarifa a Cuba
--     al precio para agencias (ganancia 0 hasta que la agencia ponga su precio);
--   * sube al precio para agencias las tarifas de la hija que quedaron por debajo;
--   * deja el costo a proveedor (parte de la madre) de cada tarifa igual al precio para agencias.
create or replace function private.sync_child_agency_prices(p_child uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  link private.store_parent_links;
  concept record;
  child_service public.shipping_service_types;
  cuba uuid;
  parent_rate public.shipping_rates;
  price integer;
begin
  select * into link from private.store_parent_links where child_store_id = p_child;
  if not found then return; end if;
  perform set_config('perla.parent_link_write', 'on', true);

  for concept in
    select w.concept_code, st.name, st.billing_mode, st.sort_order
    from public.agency_wholesale_prices w
    join public.shipping_service_types st on st.store_id = w.parent_store_id and st.code = w.concept_code
    where w.parent_store_id = link.parent_store_id and w.concept_type = 'service' and w.active
  loop
    price := private.effective_wholesale_cents(p_child, 'service', concept.concept_code);
    insert into public.shipping_service_types (store_id, name, code, billing_mode, is_active, sort_order)
      values (p_child, concept.name, concept.concept_code, concept.billing_mode, true, concept.sort_order)
      on conflict (store_id, code) do nothing;
    select * into child_service from public.shipping_service_types where store_id = p_child and code = concept.concept_code;

    if not exists (select 1 from public.shipping_rates where store_id = p_child and service_type_id = child_service.id) then
      select id into cuba from public.shipping_countries where store_id = p_child and code = 'CU';
      if cuba is null then
        insert into public.shipping_countries (store_id, name, code, is_active)
          values (p_child, 'Cuba', 'CU', true) on conflict (store_id, code) do nothing;
        select id into cuba from public.shipping_countries where store_id = p_child and code = 'CU';
      end if;
      select r.* into parent_rate from public.shipping_rates r
        join public.shipping_service_types st on st.id = r.service_type_id
        join public.shipping_countries c on c.id = r.country_id and c.code = 'CU'
        where r.store_id = link.parent_store_id and st.code = concept.concept_code and r.is_active
        order by r.priority, r.id limit 1;
      insert into public.shipping_rates (store_id, service_type_id, scope_type, country_id, transport_mode,
          rate_per_lb, fixed_fee, minimum_weight_lb, minimum_charge, is_active, priority)
        values (p_child, child_service.id, 'country', cuba, parent_rate.transport_mode,
          case when concept.billing_mode = 'fixed' then 0 else price / 100.0 end,
          case when concept.billing_mode = 'fixed' then price / 100.0 else 0 end,
          coalesce(parent_rate.minimum_weight_lb, 0), 0, true, coalesce(parent_rate.priority, 100));
    end if;

    -- Nunca por debajo del precio para agencias.
    update public.shipping_rates r set
        rate_per_lb = case when concept.billing_mode = 'fixed' then r.rate_per_lb else greatest(coalesce(r.rate_per_lb, 0), price / 100.0) end,
        fixed_fee = case when concept.billing_mode = 'fixed' then greatest(coalesce(r.fixed_fee, 0), price / 100.0) else r.fixed_fee end
      where r.store_id = p_child and r.service_type_id = child_service.id
        and private.rate_sale_cents(r, concept.billing_mode) < price;

    insert into public.shipping_provider_rate_assignments (store_id, provider_id, rate_id, base_cost_usd)
      select p_child, link.provider_id, r.id, price / 100.0 from public.shipping_rates r
      where r.store_id = p_child and r.service_type_id = child_service.id
      on conflict (store_id, provider_id, rate_id) do update set base_cost_usd = excluded.base_cost_usd;
  end loop;

  -- Servicios propios de la hija (sin precio para agencias) son 100 % de la hija.
  delete from public.shipping_provider_rate_assignments a
    using public.shipping_rates r, public.shipping_service_types st
    where a.store_id = p_child and a.provider_id = link.provider_id and r.id = a.rate_id and st.id = r.service_type_id
      and private.effective_wholesale_cents(p_child, 'service', st.code) is null;

  perform set_config('perla.parent_link_write', 'off', true);
end;
$$;
revoke all on function private.sync_child_agency_prices(uuid) from public, anon, authenticated;

-- La hija no puede vender por debajo del precio para agencias; tarifa nueva → parte de la madre.
create or replace function private.guard_child_rate_price()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  service public.shipping_service_types;
  price integer;
begin
  if current_setting('perla.parent_link_write', true) = 'on' then return new; end if;
  if not exists (select 1 from private.store_parent_links where child_store_id = new.store_id) then return new; end if;
  select * into service from public.shipping_service_types where id = new.service_type_id;
  price := private.effective_wholesale_cents(new.store_id, 'service', service.code);
  if price is not null and private.rate_sale_cents(new, service.billing_mode) < price then
    raise exception '%', format('No puedes vender %s por debajo del precio de tu agencia principal ($%s%s).', service.name,
      to_char(price / 100.0, 'FM999999990.00'), case when service.billing_mode = 'fixed' then ' por unidad' else ' por lb' end)
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_child_rate_price() from public, anon, authenticated;
drop trigger if exists child_rate_price_guard on public.shipping_rates;
create trigger child_rate_price_guard before insert or update of rate_per_lb, fixed_fee, service_type_id on public.shipping_rates
  for each row execute function private.guard_child_rate_price();

create or replace function private.assign_parent_fee_to_new_rate()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  link private.store_parent_links;
  price integer;
  previous text := coalesce(current_setting('perla.parent_link_write', true), 'off');
begin
  select * into link from private.store_parent_links where child_store_id = new.store_id;
  if not found then return new; end if;
  price := private.effective_wholesale_cents(new.store_id, 'service',
    (select code from public.shipping_service_types where id = new.service_type_id));
  if price is null then return new; end if;
  perform set_config('perla.parent_link_write', 'on', true);
  insert into public.shipping_provider_rate_assignments (store_id, provider_id, rate_id, base_cost_usd)
    values (new.store_id, link.provider_id, new.id, price / 100.0)
    on conflict (store_id, provider_id, rate_id) do update set base_cost_usd = excluded.base_cost_usd;
  -- Se deja como estaba (la sincronización de precios lo tiene encendido mientras trabaja).
  perform set_config('perla.parent_link_write', previous, true);
  return new;
end;
$$;

-- Vincular: igual que antes, pero la parte de la madre sale de su lista de precios.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.saas_set_parent_store(uuid, uuid, numeric)'::regprocedure);
  def := replace(def, $r$  insert into public.shipping_provider_rate_assignments (store_id, provider_id, rate_id, base_cost_usd)
    select p_child, v_provider, r.id, v_cost from public.shipping_rates r where r.store_id = p_child
    on conflict (store_id, provider_id, rate_id) do nothing;
  perform set_config('perla.parent_link_write', 'off', true);$r$, $r$  perform set_config('perla.parent_link_write', 'off', true);
  perform private.sync_child_agency_prices(p_child);$r$);
  if position('sync_child_agency_prices' in def) = 0 then raise exception 'No se pudo actualizar saas_set_parent_store'; end if;
  execute def;
end $$;

-- El editor anterior ("parte por libra por tarifa") se reemplaza por la lista de precios.
drop function if exists public.get_child_parent_fees(uuid);
drop function if exists public.set_child_parent_fees(uuid, numeric, jsonb);

-- ---------- Madre: lista de precios para agencias ----------
create or replace function public.get_agency_price_list(p_parent uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_store_parent_staff(p_parent) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canEdit', private.is_store_owner_admin(p_parent),
    -- Servicios de la madre con tarifa activa a Cuba (las agencias por ahora solo envían a Cuba).
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', st.code, 'name', st.name, 'billingMode', st.billing_mode,
        'unit', case when st.billing_mode = 'fixed' then 'unit' else 'lb' end,
        'ownSaleCents', (select private.rate_sale_cents(r, st.billing_mode) from public.shipping_rates r
          join public.shipping_countries c on c.id = r.country_id and c.code = 'CU'
          where r.store_id = p_parent and r.service_type_id = st.id and r.is_active order by r.priority, r.id limit 1),
        'baseCents', w.base_cents, 'active', coalesce(w.active, false)
      ) order by st.sort_order, st.name)
      from public.shipping_service_types st
      left join public.agency_wholesale_prices w on w.parent_store_id = p_parent and w.concept_type = 'service' and w.concept_code = st.code
      where st.store_id = p_parent and st.is_active and exists (
        select 1 from public.shipping_rates r join public.shipping_countries c on c.id = r.country_id and c.code = 'CU'
        where r.store_id = p_parent and r.service_type_id = st.id and r.is_active)
    ), '[]'::jsonb),
    'charges', coalesce((
      select jsonb_agg(jsonb_build_object('code', w.concept_code, 'label', w.label, 'unit', w.unit,
        'baseCents', w.base_cents, 'active', w.active) order by w.sort, w.label)
      from public.agency_wholesale_prices w where w.parent_store_id = p_parent and w.concept_type = 'charge'
    ), '[]'::jsonb)
  );
end;
$$;

-- p_services: [{code, cents|null}] (null = sin precio para agencias)
-- p_charges:  [{code?, label, unit ('recipient'|'unit'), cents, active}] (lista completa: lo que falte se borra)
create or replace function public.save_agency_price_list(p_parent uuid, p_services jsonb, p_charges jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
  v_code text;
  v_cents integer;
  kept text[] := '{}';
  child uuid;
  position_n integer := 0;
begin
  if not private.is_store_owner_admin(p_parent) then
    raise exception 'Solo el dueño o un administrador cambia los precios para agencias.' using errcode = '42501';
  end if;
  for item in select value from jsonb_array_elements(coalesce(p_services, '[]'::jsonb)) loop
    v_code := item->>'code';
    perform 1 from public.shipping_service_types where store_id = p_parent and code = v_code;
    if not found then raise exception 'El servicio % no existe en tu agencia.', v_code; end if;
    if item->'cents' is null or jsonb_typeof(item->'cents') = 'null' then
      delete from public.agency_wholesale_prices where parent_store_id = p_parent and concept_type = 'service' and concept_code = v_code;
    else
      v_cents := (item->>'cents')::integer;
      insert into public.agency_wholesale_prices (parent_store_id, concept_type, concept_code, label, unit, base_cents, active, updated_by)
        select p_parent, 'service', st.code, st.name, case when st.billing_mode = 'fixed' then 'unit' else 'lb' end, v_cents, true, auth.uid()
        from public.shipping_service_types st where st.store_id = p_parent and st.code = v_code
        on conflict (parent_store_id, concept_type, concept_code) do update
          set label = excluded.label, unit = excluded.unit, base_cents = excluded.base_cents, active = true,
              updated_at = now(), updated_by = auth.uid();
    end if;
  end loop;

  if p_charges is not null then
    for item in select value from jsonb_array_elements(p_charges) loop
      position_n := position_n + 1;
      v_code := nullif(item->>'code', '');
      if v_code is null then
        v_code := left(trim(both '-' from regexp_replace(lower(translate(item->>'label',
          'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z0-9]+', '-', 'g')), 60);
        if v_code = '' then v_code := 'cargo'; end if;
        while v_code = any(kept) loop
          v_code := left(v_code, 55) || '-' || position_n;
        end loop;
      end if;
      insert into public.agency_wholesale_prices (parent_store_id, concept_type, concept_code, label, unit, base_cents, active, sort, updated_by)
        values (p_parent, 'charge', v_code, btrim(item->>'label'), coalesce(nullif(item->>'unit', ''), 'recipient'),
          (item->>'cents')::integer, coalesce((item->>'active')::boolean, true), position_n, auth.uid())
        on conflict (parent_store_id, concept_type, concept_code) do update
          set label = excluded.label, unit = excluded.unit, base_cents = excluded.base_cents, active = excluded.active,
              sort = excluded.sort, updated_at = now(), updated_by = auth.uid();
      kept := kept || v_code;
    end loop;
    delete from public.agency_wholesale_prices
      where parent_store_id = p_parent and concept_type = 'charge' and not (concept_code = any(kept));
  end if;

  for child in select child_store_id from private.store_parent_links where parent_store_id = p_parent loop
    perform private.sync_child_agency_prices(child);
  end loop;
  return public.get_agency_price_list(p_parent);
end;
$$;

-- ---------- Madre: precios especiales de una agencia ----------
create or replace function public.get_agency_child_prices(p_parent uuid, p_child uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_store_parent_staff(p_parent) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  perform 1 from public.stores where id = p_child and parent_store_id = p_parent;
  if not found then raise exception 'Esa agencia no es hija de tu agencia.'; end if;
  return jsonb_build_object(
    'canEdit', private.is_store_owner_admin(p_parent),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', w.concept_type, 'code', w.concept_code, 'label', w.label, 'unit', w.unit,
        'baseCents', w.base_cents, 'overrideCents', o.cents, 'effectiveCents', coalesce(o.cents, w.base_cents),
        'childSaleCents', case when w.concept_type = 'service' then (
          select min(private.rate_sale_cents(r, st.billing_mode)) from public.shipping_rates r
          join public.shipping_service_types st on st.id = r.service_type_id
          where r.store_id = p_child and st.code = w.concept_code and r.is_active) end
      ) order by w.concept_type desc, w.sort, w.label)
      from public.agency_wholesale_prices w
      left join public.agency_wholesale_overrides o on o.child_store_id = p_child
        and o.concept_type = w.concept_type and o.concept_code = w.concept_code
      where w.parent_store_id = p_parent and w.active
    ), '[]'::jsonb)
  );
end;
$$;

-- p_items: [{type, code, cents|null}] (null = usar el precio base)
create or replace function public.save_agency_child_prices(p_parent uuid, p_child uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
begin
  if not private.is_store_owner_admin(p_parent) then
    raise exception 'Solo el dueño o un administrador cambia los precios para agencias.' using errcode = '42501';
  end if;
  perform 1 from public.stores where id = p_child and parent_store_id = p_parent;
  if not found then raise exception 'Esa agencia no es hija de tu agencia.'; end if;
  for item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if item->'cents' is null or jsonb_typeof(item->'cents') = 'null' then
      delete from public.agency_wholesale_overrides
        where child_store_id = p_child and concept_type = item->>'type' and concept_code = item->>'code';
    else
      insert into public.agency_wholesale_overrides (parent_store_id, child_store_id, concept_type, concept_code, cents, updated_by)
        values (p_parent, p_child, item->>'type', item->>'code', (item->>'cents')::integer, auth.uid())
        on conflict (child_store_id, concept_type, concept_code) do update
          set cents = excluded.cents, updated_at = now(), updated_by = auth.uid();
    end if;
  end loop;
  perform private.sync_child_agency_prices(p_child);
  return public.get_agency_child_prices(p_parent, p_child);
end;
$$;

-- ---------- Hija: sus precios frente a los de su agencia principal ----------
create or replace function public.get_my_agency_prices(p_child uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  parent public.stores;
begin
  if not public.has_store_access(p_child) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  select p.* into parent from public.stores c join public.stores p on p.id = c.parent_store_id where c.id = p_child;
  if not found then return jsonb_build_object('linked', false); end if;
  return jsonb_build_object(
    'linked', true,
    'parentName', parent.name,
    'canEdit', private.is_store_owner_admin(p_child),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', w.concept_type, 'code', w.concept_code, 'label', w.label, 'unit', w.unit,
        'parentCents', coalesce(o.cents, w.base_cents),
        'saleCents', case when w.concept_type = 'service' then (
          select min(private.rate_sale_cents(r, st.billing_mode)) from public.shipping_rates r
          join public.shipping_service_types st on st.id = r.service_type_id
          where r.store_id = p_child and st.code = w.concept_code and r.is_active) end
      ) order by w.concept_type desc, w.sort, w.label)
      from public.agency_wholesale_prices w
      left join public.agency_wholesale_overrides o on o.child_store_id = p_child
        and o.concept_type = w.concept_type and o.concept_code = w.concept_code
      where w.parent_store_id = parent.id and w.active
    ), '[]'::jsonb)
  );
end;
$$;

-- La hija cambia su precio de venta de un servicio (todas sus tarifas de ese servicio a Cuba).
create or replace function public.set_my_agency_service_price(p_child uuid, p_code text, p_cents integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  service public.shipping_service_types;
  price integer;
begin
  if not private.is_store_owner_admin(p_child) then
    raise exception 'Solo el dueño o un administrador cambia los precios de la agencia.' using errcode = '42501';
  end if;
  select * into service from public.shipping_service_types where store_id = p_child and code = p_code;
  if not found then raise exception 'No se encontró el servicio.'; end if;
  price := private.effective_wholesale_cents(p_child, 'service', p_code);
  if p_cents is null or p_cents < 0 then raise exception 'Precio no válido.'; end if;
  if price is not null and p_cents < price then
    raise exception '%', format('No puedes vender %s por debajo del precio de tu agencia principal ($%s).', service.name,
      to_char(price / 100.0, 'FM999999990.00')) using errcode = '23514';
  end if;
  update public.shipping_rates r set
      rate_per_lb = case when service.billing_mode = 'fixed' then r.rate_per_lb else p_cents / 100.0 end,
      fixed_fee = case when service.billing_mode = 'fixed' then p_cents / 100.0 else r.fixed_fee end
    where r.store_id = p_child and r.service_type_id = service.id
      and r.country_id in (select id from public.shipping_countries where store_id = p_child and code = 'CU');
  return public.get_my_agency_prices(p_child);
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.get_agency_price_list(uuid)', 'public.save_agency_price_list(uuid, jsonb, jsonb)',
    'public.get_agency_child_prices(uuid, uuid)', 'public.save_agency_child_prices(uuid, uuid, jsonb)',
    'public.get_my_agency_prices(uuid)', 'public.set_my_agency_service_price(uuid, text, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

commit;
