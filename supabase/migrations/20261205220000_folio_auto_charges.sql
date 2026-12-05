-- Fase 3 · Cargos automáticos en las facturas de Facturación.
--   * Delivery por destinatario ('delivery'): una vez por cada destinatario en Cuba con envíos en la
--     factura. Se cobra el cargo del municipio del destinatario si la agencia tiene uno (p. ej. Isla de
--     la Juventud) y, si no, el delivery general (puerta a puerta).
--   * Cargo por factura ('service_fee'): una vez en cada factura (p. ej. "Cargo por servicio").
-- Cada agencia configura sus cargos e importes. En una agencia hija, los cargos de la lista de precios
-- de su agencia principal se crean solos y nunca pueden quedar por debajo del precio de la principal;
-- cada renglón guarda la parte de la principal (parentCents) para el estado de cuenta.
-- Además, la agencia hija recibe las provincias y municipios de Cuba de su principal si no tiene.
begin;

alter table public.agency_wholesale_prices add column if not exists municipality_name text
  check (municipality_name is null or length(btrim(municipality_name)) between 1 and 120);

create table if not exists public.folio_auto_charges (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  code text not null check (code ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  label text not null check (length(btrim(label)) between 1 and 120),
  scope text not null check (scope in ('recipient', 'invoice')),
  municipality_id uuid references public.shipping_municipalities(id) on delete set null,
  cents integer not null check (cents between 0 and 10000000),
  active boolean not null default true,
  parent_code text,
  sort integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (store_id, code),
  check (scope = 'recipient' or municipality_id is null)
);
alter table public.folio_auto_charges enable row level security;
revoke all on public.folio_auto_charges from anon, authenticated;

-- Delivery que le toca a un destinatario: el de su municipio o, si no hay, el general.
create or replace function private.folio_recipient_delivery(p_store uuid, p_recipient uuid)
returns public.folio_auto_charges language sql stable security definer set search_path='' as $$
  select a.* from public.shipping_recipients r
  join public.shipping_countries c on c.id = r.country_id and c.code = 'CU'
  join public.folio_auto_charges a on a.store_id = p_store and a.scope = 'recipient' and a.active and a.cents > 0
    and (a.municipality_id = r.municipality_id or a.municipality_id is null)
  where r.id = p_recipient and r.store_id = p_store
  order by (a.municipality_id is null), a.sort, a.code
  limit 1;
$$;
revoke all on function private.folio_recipient_delivery(uuid, uuid) from public, anon, authenticated;

-- Una agencia hija no puede cobrar menos que su principal ni quitar los cargos heredados.
create or replace function private.guard_folio_auto_charge()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  minimum integer;
begin
  if current_setting('perla.parent_link_write', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.parent_code is not null and exists (select 1 from private.store_parent_links where child_store_id = old.store_id) then
      raise exception 'Este cargo lo fija tu agencia principal y no se puede quitar.';
    end if;
    return old;
  end if;
  if new.parent_code is not null then
    minimum := private.effective_wholesale_cents(new.store_id, 'charge', new.parent_code);
    if minimum is not null then
      if not new.active then raise exception '%', format('%s lo fija tu agencia principal y no se puede desactivar.', new.label); end if;
      if new.cents < minimum then
        raise exception '%', format('No puedes cobrar %s por debajo del precio de tu agencia principal ($%s).', new.label,
          to_char(minimum / 100.0, 'FM999999990.00')) using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_folio_auto_charge() from public, anon, authenticated;
drop trigger if exists guard_folio_auto_charge on public.folio_auto_charges;
create trigger guard_folio_auto_charge before insert or update or delete on public.folio_auto_charges
  for each row execute function private.guard_folio_auto_charge();

-- Sincronización de la hija: geografía de Cuba, servicios (como antes) y cargos heredados.
create or replace function private.sync_child_agency_prices(p_child uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  link private.store_parent_links;
  concept record;
  child_service public.shipping_service_types;
  cuba uuid;
  parent_cuba uuid;
  parent_rate public.shipping_rates;
  price integer;
begin
  select * into link from private.store_parent_links where child_store_id = p_child;
  if not found then return; end if;
  perform set_config('perla.parent_link_write', 'on', true);

  -- Cuba con sus provincias y municipios (copiados de la principal si la hija no tiene ninguno).
  select id into cuba from public.shipping_countries where store_id = p_child and code = 'CU';
  if cuba is null then
    insert into public.shipping_countries (store_id, name, code, is_active)
      values (p_child, 'Cuba', 'CU', true) on conflict (store_id, code) do nothing;
    select id into cuba from public.shipping_countries where store_id = p_child and code = 'CU';
  end if;
  select id into parent_cuba from public.shipping_countries where store_id = link.parent_store_id and code = 'CU';
  if parent_cuba is not null and not exists (select 1 from public.shipping_provinces where store_id = p_child and country_id = cuba) then
    insert into public.shipping_provinces (store_id, country_id, name, code, is_active, sort_order)
      select p_child, cuba, p.name, p.code, p.is_active, p.sort_order
      from public.shipping_provinces p where p.store_id = link.parent_store_id and p.country_id = parent_cuba;
    insert into public.shipping_municipalities (store_id, province_id, name, code, is_active, sort_order, is_capital, is_special_municipality)
      select p_child, cp.id, m.name, m.code, m.is_active, m.sort_order, m.is_capital, m.is_special_municipality
      from public.shipping_municipalities m
      join public.shipping_provinces pp on pp.id = m.province_id and pp.store_id = link.parent_store_id and pp.country_id = parent_cuba
      join public.shipping_provinces cp on cp.store_id = p_child and cp.country_id = cuba and cp.name = pp.name
      where m.store_id = link.parent_store_id;
  end if;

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

  delete from public.shipping_provider_rate_assignments a
    using public.shipping_rates r, public.shipping_service_types st
    where a.store_id = p_child and a.provider_id = link.provider_id and r.id = a.rate_id and st.id = r.service_type_id
      and private.effective_wholesale_cents(p_child, 'service', st.code) is null;

  -- Cargos heredados: se crean al precio de la principal y nunca quedan por debajo.
  insert into public.folio_auto_charges (store_id, code, label, scope, municipality_id, cents, active, parent_code, sort)
    select p_child, w.concept_code, w.label, case when w.unit = 'recipient' then 'recipient' else 'invoice' end,
      case when w.unit = 'recipient' and w.municipality_name is not null then (
        select m.id from public.shipping_municipalities m
        join public.shipping_provinces p on p.id = m.province_id and p.country_id = cuba
        where m.store_id = p_child and lower(m.name) = lower(btrim(w.municipality_name)) order by m.is_active desc, m.id limit 1) end,
      private.effective_wholesale_cents(p_child, 'charge', w.concept_code), true, w.concept_code, w.sort
    from public.agency_wholesale_prices w
    where w.parent_store_id = link.parent_store_id and w.concept_type = 'charge' and w.active
    on conflict (store_id, code) do update set
      label = excluded.label, scope = excluded.scope, municipality_id = excluded.municipality_id,
      parent_code = excluded.parent_code, active = true,
      cents = greatest(public.folio_auto_charges.cents, excluded.cents), updated_at = now();
  -- Los que la principal quitó quedan como cargos propios de la hija (puede editarlos o quitarlos).
  update public.folio_auto_charges a set parent_code = null, updated_at = now()
    where a.store_id = p_child and a.parent_code is not null and not exists (
      select 1 from public.agency_wholesale_prices w where w.parent_store_id = link.parent_store_id
        and w.concept_type = 'charge' and w.active and w.concept_code = a.parent_code);

  perform set_config('perla.parent_link_write', 'off', true);
end;
$$;
revoke all on function private.sync_child_agency_prices(uuid) from public, anon, authenticated;

-- La lista de precios de la madre: los cargos pueden aplicar a un municipio concreto.
create or replace function public.get_agency_price_list(p_parent uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_store_parent_staff(p_parent) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canEdit', private.is_store_owner_admin(p_parent),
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
        'baseCents', w.base_cents, 'active', w.active, 'municipalityName', w.municipality_name) order by w.sort, w.label)
      from public.agency_wholesale_prices w where w.parent_store_id = p_parent and w.concept_type = 'charge'
    ), '[]'::jsonb),
    'municipalities', coalesce((
      select jsonb_agg(distinct m.name order by m.name) from public.shipping_municipalities m
      join public.shipping_provinces p on p.id = m.province_id
      join public.shipping_countries c on c.id = p.country_id and c.code = 'CU'
      where m.store_id = p_parent and m.is_active
    ), '[]'::jsonb)
  );
end;
$$;

do $$
declare def text;
begin
  def := pg_get_functiondef('public.save_agency_price_list(uuid, jsonb, jsonb)'::regprocedure);
  def := replace(def, $r$      insert into public.agency_wholesale_prices (parent_store_id, concept_type, concept_code, label, unit, base_cents, active, sort, updated_by)
        values (p_parent, 'charge', v_code, btrim(item->>'label'), coalesce(nullif(item->>'unit', ''), 'recipient'),
          (item->>'cents')::integer, coalesce((item->>'active')::boolean, true), position_n, auth.uid())
        on conflict (parent_store_id, concept_type, concept_code) do update
          set label = excluded.label, unit = excluded.unit, base_cents = excluded.base_cents, active = excluded.active,
              sort = excluded.sort, updated_at = now(), updated_by = auth.uid();$r$,
  $r$      insert into public.agency_wholesale_prices (parent_store_id, concept_type, concept_code, label, unit, base_cents, active, sort, updated_by, municipality_name)
        values (p_parent, 'charge', v_code, btrim(item->>'label'), coalesce(nullif(item->>'unit', ''), 'recipient'),
          (item->>'cents')::integer, coalesce((item->>'active')::boolean, true), position_n, auth.uid(),
          case when coalesce(nullif(item->>'unit', ''), 'recipient') = 'recipient' then nullif(btrim(item->>'municipalityName'), '') end)
        on conflict (parent_store_id, concept_type, concept_code) do update
          set label = excluded.label, unit = excluded.unit, base_cents = excluded.base_cents, active = excluded.active,
              sort = excluded.sort, municipality_name = excluded.municipality_name, updated_at = now(), updated_by = auth.uid();$r$);
  if position('municipality_name' in def) = 0 then raise exception 'No se pudo actualizar save_agency_price_list'; end if;
  execute def;
end $$;

-- ---------- Configuración de cargos de la agencia ----------
create or replace function public.get_folio_auto_charges(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canEdit', private.is_store_owner_admin(p_store),
    'parentName', (select p.name from public.stores c join public.stores p on p.id = c.parent_store_id where c.id = p_store),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('code', a.code, 'label', a.label, 'scope', a.scope,
        'municipalityId', a.municipality_id, 'municipalityName', m.name, 'cents', a.cents, 'active', a.active,
        'parentCode', a.parent_code,
        'minCents', case when a.parent_code is not null then private.effective_wholesale_cents(p_store, 'charge', a.parent_code) end)
      order by a.scope desc, (a.municipality_id is not null), a.sort, a.label)
      from public.folio_auto_charges a left join public.shipping_municipalities m on m.id = a.municipality_id
      where a.store_id = p_store), '[]'::jsonb),
    'municipalities', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'province', p.name) order by p.sort_order, p.name, m.sort_order, m.name)
      from public.shipping_municipalities m
      join public.shipping_provinces p on p.id = m.province_id
      join public.shipping_countries c on c.id = p.country_id and c.code = 'CU'
      where m.store_id = p_store and m.is_active), '[]'::jsonb)
  );
end;
$$;

-- p_items: lista completa [{code?, label, scope, municipalityId?, cents, active}]; lo que falte se quita.
create or replace function public.save_folio_auto_charges(p_store uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
  v_code text;
  kept text[] := '{}';
  position_n integer := 0;
  v_scope text;
  v_muni uuid;
begin
  if not private.is_store_owner_admin(p_store) then
    raise exception 'Solo el dueño o un administrador cambia los cargos automáticos.' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'Lista de cargos inválida.'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    position_n := position_n + 1;
    v_scope := item->>'scope';
    if v_scope not in ('recipient', 'invoice') then raise exception 'Tipo de cargo inválido.'; end if;
    v_muni := case when v_scope = 'recipient' then nullif(item->>'municipalityId', '')::uuid end;
    if v_muni is not null and not exists (select 1 from public.shipping_municipalities where id = v_muni and store_id = p_store) then
      raise exception 'El municipio no pertenece a tu agencia.';
    end if;
    v_code := nullif(item->>'code', '');
    if v_code is null or not exists (select 1 from public.folio_auto_charges where store_id = p_store and code = v_code) then
      v_code := left(trim(both '-' from regexp_replace(lower(translate(coalesce(item->>'label', ''),
        'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z0-9]+', '-', 'g')), 60);
      if v_code = '' then v_code := 'cargo'; end if;
      while v_code = any(kept) or exists (select 1 from public.folio_auto_charges where store_id = p_store and code = v_code) loop
        v_code := left(v_code, 55) || '-' || position_n;
      end loop;
    end if;
    insert into public.folio_auto_charges (store_id, code, label, scope, municipality_id, cents, active, sort, updated_by)
      values (p_store, v_code, btrim(item->>'label'), v_scope, v_muni, (item->>'cents')::integer,
        coalesce((item->>'active')::boolean, true), position_n, auth.uid())
      on conflict (store_id, code) do update set
        label = case when public.folio_auto_charges.parent_code is null then excluded.label else public.folio_auto_charges.label end,
        scope = case when public.folio_auto_charges.parent_code is null then excluded.scope else public.folio_auto_charges.scope end,
        municipality_id = case when public.folio_auto_charges.parent_code is null then excluded.municipality_id else public.folio_auto_charges.municipality_id end,
        cents = excluded.cents, active = excluded.active, sort = excluded.sort, updated_at = now(), updated_by = auth.uid();
    kept := kept || v_code;
  end loop;
  delete from public.folio_auto_charges where store_id = p_store and not (code = any(kept));
  return public.get_folio_auto_charges(p_store);
end;
$$;

-- Para el editor de facturas: el delivery que le toca a cada destinatario (mismo cálculo que al guardar).
create or replace function public.get_folio_recipient_deliveries(p_store uuid, p_recipients uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(r.id, case when d.id is null then null
      else jsonb_build_object('code', d.code, 'label', d.label, 'cents', d.cents) end)
    from unnest(coalesce(p_recipients, '{}')) as r(id)
    cross join lateral private.folio_recipient_delivery(p_store, r.id) d), '{}'::jsonb);
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array['public.get_folio_auto_charges(uuid)', 'public.save_folio_auto_charges(uuid, jsonb)',
    'public.get_folio_recipient_deliveries(uuid, uuid[])'] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

-- ---------- Facturas: renglones 'delivery' y 'service_fee' con el precio de la configuración ----------
do $$
declare def text; before_len integer;
begin
  def := pg_get_functiondef('private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
  before_len := length(def);
  def := replace(def, $r$  destination text;
begin$r$, $r$  destination text;
  auto_charge public.folio_auto_charges;
  auto_recipient uuid;
begin$r$);
  def := replace(def, $r$    elsif line->>'kind' = 'product' then
      select p.* into product$r$, $r$    elsif line->>'kind' = 'delivery' then
      if recipient.id is null then raise exception 'El delivery necesita un destinatario.'; end if;
      auto_charge := private.folio_recipient_delivery(p_store, recipient.id);
      if auto_charge.id is null then raise exception 'Ese destinatario no tiene delivery configurado.'; end if;
      units := 1;
      unit := 'destinatario';
      price := auto_charge.cents / 100.0;
      description := auto_charge.label;
      detail := jsonb_strip_nulls(jsonb_build_object('autoCharge', auto_charge.code,
        'parentCents', case when auto_charge.parent_code is not null then private.effective_wholesale_cents(p_store, 'charge', auto_charge.parent_code) end));
    elsif line->>'kind' = 'service_fee' then
      select a.* into auto_charge from public.folio_auto_charges a
        where a.store_id = p_store and a.code = line->>'chargeCode' and a.scope = 'invoice' and a.active and a.cents > 0;
      if not found then raise exception 'Ese cargo por factura ya no está activo.'; end if;
      units := 1;
      unit := 'factura';
      price := auto_charge.cents / 100.0;
      description := auto_charge.label;
      detail := jsonb_strip_nulls(jsonb_build_object('autoCharge', auto_charge.code,
        'parentCents', case when auto_charge.parent_code is not null then private.effective_wholesale_cents(p_store, 'charge', auto_charge.parent_code) end));
    elsif line->>'kind' = 'product' then
      select p.* into product$r$);
  def := replace(def, $r$  select coalesce(sum((item->>'cents')::bigint) filter (where item->>'kind' not in ('remittance','discount','rounding','tax','surcharge')),0),$r$,
  $r$  -- Facturas nuevas: un delivery por destinatario en Cuba con envíos y cada cargo por factura una vez.
  if p_revision is null then
    for auto_recipient in
      select distinct (item->>'recipientId')::uuid from jsonb_array_elements(canonical) item
      where item->>'kind' = 'shipment' and nullif(item->>'recipientId', '') is not null
    loop
      if (private.folio_recipient_delivery(p_store, auto_recipient)).id is not null and (select count(*) from jsonb_array_elements(canonical) item
          where item->>'kind' = 'delivery' and item->>'recipientId' = auto_recipient::text) <> 1 then
        raise exception 'Cada destinatario con envíos lleva su delivery una vez. Revisa los cargos automáticos.';
      end if;
    end loop;
    if exists (select 1 from jsonb_array_elements(canonical) d where d->>'kind' = 'delivery' and not exists (
        select 1 from jsonb_array_elements(canonical) s where s->>'kind' = 'shipment' and s->>'recipientId' = d->>'recipientId')) then
      raise exception 'El delivery solo se cobra a destinatarios con envíos en la factura.';
    end if;
    if exists (select 1 from public.folio_auto_charges a where a.store_id = p_store and a.scope = 'invoice' and a.active and a.cents > 0
        and (select count(*) from jsonb_array_elements(canonical) item where item->>'kind' = 'service_fee' and item->>'autoCharge' = a.code) <> 1) then
      raise exception 'Cada cargo por factura va una vez en la factura. Revisa los cargos automáticos.';
    end if;
  end if;
  select coalesce(sum((item->>'cents')::bigint) filter (where item->>'kind' not in ('remittance','discount','rounding','tax','surcharge')),0),$r$);
  if position('folio_recipient_delivery' in def) = 0 or position('auto_charge public.folio_auto_charges' in def) = 0
     or position('Cada destinatario con envíos' in def) = 0 then
    raise exception 'No se pudo actualizar write_folio_with_mode';
  end if;
  execute def;
end $$;

-- La parte de la principal en una factura de la hija incluye la de sus cargos.
create or replace function private.child_folio_parent_cents(p_folio uuid, p_provider uuid)
returns bigint language sql stable security definer set search_path='' as $$
  select (select coalesce(sum(cents), 0) from public.luxury_folio_supplier_costs
      where folio_id = p_folio and provider_id = p_provider)
    + (select coalesce(sum((l->>'parentCents')::bigint), 0) from public.luxury_service_folios f
      cross join lateral jsonb_array_elements(f.lines) l where f.id = p_folio and l ? 'parentCents')::bigint;
$$;

commit;
