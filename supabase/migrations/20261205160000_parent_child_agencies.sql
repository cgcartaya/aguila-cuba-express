-- Agencias hijas (funcionalidad general de la plataforma).
--
-- Una tienda puede tener agencias hijas. La hija es una tienda normal de Perla (su dominio o
-- subdominio, sus usuarios, sus clientes, sus tarifas y sus facturas con su nombre) y la madre
-- es su proveedor de envíos:
--   * En la hija, la madre es un proveedor de Facturación "vinculado". Lo que le toca a la madre
--     es el costo a proveedor por tarifa (shipping_provider_rate_assignments), que Facturación ya
--     calcula solo en cada factura. Esa tarifa la define la madre: la hija no la puede cambiar.
--   * La madre ve (solo lectura) las facturas y bultos de sus hijas y los pasa a su proveedor
--     (p. ej. SolvedCargo). No se toca has_store_access: las hijas siguen sin ver a la madre ni a
--     otras hijas, y la madre no puede editar nada de la hija.
--   * Solo el súper administrador vincula una hija con su madre (panel SaaS).
begin;

alter table public.stores
  add column if not exists parent_store_id uuid references public.stores(id) on delete set null;
do $$ begin
  alter table public.stores add constraint stores_parent_not_self check (parent_store_id is null or parent_store_id <> id);
exception when duplicate_object then null; end $$;
-- Marca en la madre para mostrarle el menú "Agencias hijas" (la madre no puede leer las filas de sus hijas).
alter table public.stores add column if not exists has_child_agencies boolean not null default false;
create index if not exists stores_parent_store_id_idx on public.stores(parent_store_id) where parent_store_id is not null;

create table if not exists private.store_parent_links (
  child_store_id uuid primary key references public.stores(id) on delete cascade,
  parent_store_id uuid not null references public.stores(id) on delete cascade,
  provider_id uuid not null references public.shipping_logistics_providers(id),
  default_unit_cost_usd numeric(12,4) not null default 0 check (default_unit_cost_usd >= 0 and default_unit_cost_usd <= 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists store_parent_links_provider_idx on private.store_parent_links(provider_id);
revoke all on private.store_parent_links from public, anon, authenticated;

-- ¿El usuario es personal (dueño, administrador u operaciones) de esta tienda madre?
create or replace function private.is_store_parent_staff(p_parent uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (
      p.role = 'super_admin' or exists (
        select 1 from public.store_users u
        where u.store_id = p_parent and u.user_id = p.id and u.active
          and u.role::text in ('OWNER', 'ADMIN', 'OPERATIONS')
      )
    )
  );
$$;

-- ¿El usuario es personal de la tienda madre de esta tienda hija?
create or replace function private.is_parent_staff(p_child uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.stores c
    where c.id = p_child and c.parent_store_id is not null
      and private.is_store_parent_staff(c.parent_store_id)
  );
$$;

-- Solo dueño o administrador de la madre (o súper admin) cambian la tarifa de la madre.
create or replace function private.can_manage_parent_fees(p_child uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.stores c
    join public.profiles p on p.id = auth.uid() and p.active
    where c.id = p_child and c.parent_store_id is not null and (
      p.role = 'super_admin' or exists (
        select 1 from public.store_users u
        where u.store_id = c.parent_store_id and u.user_id = p.id and u.active
          and u.role::text in ('OWNER', 'ADMIN')
      )
    )
  );
$$;
revoke all on function private.is_store_parent_staff(uuid), private.is_parent_staff(uuid), private.can_manage_parent_fees(uuid)
  from public, anon, authenticated;

-- La hija no puede cambiar ni borrar el proveedor vinculado a su madre ni su tarifa.
create or replace function private.guard_parent_linked_provider()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_provider uuid;
  v_store uuid;
begin
  if auth.uid() is null or current_setting('perla.parent_link_write', true) = 'on' then
    return coalesce(new, old);
  end if;
  if tg_table_name = 'shipping_logistics_providers' then
    v_provider := old.id;
    v_store := old.store_id;
    -- Facturación marca has_folio_history al usarlo en una factura: eso sí se permite.
    if tg_op = 'UPDATE' and (to_jsonb(new) - 'has_folio_history') = (to_jsonb(old) - 'has_folio_history') then
      return new;
    end if;
  else
    v_provider := coalesce(new.provider_id, old.provider_id);
    v_store := coalesce(new.store_id, old.store_id);
  end if;
  if exists (select 1 from private.store_parent_links l where l.provider_id = v_provider and l.child_store_id = v_store)
    and not private.can_manage_parent_fees(v_store) then
    raise exception 'Este proveedor es tu agencia principal: su tarifa y sus datos los define ella.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function private.guard_parent_linked_provider() from public, anon, authenticated;

drop trigger if exists parent_linked_provider_guard on public.shipping_logistics_providers;
create trigger parent_linked_provider_guard before update or delete on public.shipping_logistics_providers
  for each row execute function private.guard_parent_linked_provider();
drop trigger if exists parent_linked_assignment_guard on public.shipping_provider_rate_assignments;
create trigger parent_linked_assignment_guard before insert or update or delete on public.shipping_provider_rate_assignments
  for each row execute function private.guard_parent_linked_provider();
drop trigger if exists parent_linked_cost_rate_guard on public.shipping_provider_cost_rates;
create trigger parent_linked_cost_rate_guard before insert or update or delete on public.shipping_provider_cost_rates
  for each row execute function private.guard_parent_linked_provider();

-- Tarifa nueva en la hija: se le asigna sola la tarifa por defecto de la madre.
create or replace function private.assign_parent_fee_to_new_rate()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  link private.store_parent_links;
begin
  select * into link from private.store_parent_links where child_store_id = new.store_id;
  if found then
    perform set_config('perla.parent_link_write', 'on', true);
    insert into public.shipping_provider_rate_assignments (store_id, provider_id, rate_id, base_cost_usd)
      values (new.store_id, link.provider_id, new.id, link.default_unit_cost_usd)
      on conflict (store_id, provider_id, rate_id) do nothing;
    perform set_config('perla.parent_link_write', 'off', true);
  end if;
  return new;
end;
$$;
revoke all on function private.assign_parent_fee_to_new_rate() from public, anon, authenticated;
drop trigger if exists parent_fee_on_new_rate on public.shipping_rates;
create trigger parent_fee_on_new_rate after insert on public.shipping_rates
  for each row execute function private.assign_parent_fee_to_new_rate();

-- ---------- Panel SaaS: vincular / desvincular ----------
create or replace function public.saas_set_parent_store(p_child uuid, p_parent uuid, p_default_unit_cost_usd numeric default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  child public.stores;
  parent public.stores;
  link private.store_parent_links;
  v_provider uuid;
  v_cost numeric := coalesce(p_default_unit_cost_usd, 0);
begin
  if not public.is_super_admin() then raise exception 'Solo el súper administrador vincula agencias.' using errcode = '42501'; end if;
  select * into child from public.stores where id = p_child for update;
  if not found then raise exception 'No se encontró la agencia hija.'; end if;
  select * into link from private.store_parent_links where child_store_id = p_child;

  if p_parent is null then
    -- Desvincular: el proveedor se queda (con su historial) pero deja de estar bloqueado.
    update public.stores set parent_store_id = null where id = p_child;
    delete from private.store_parent_links where child_store_id = p_child;
    update public.stores s set has_child_agencies = exists (select 1 from public.stores c where c.parent_store_id = s.id)
      where s.id = child.parent_store_id;
    return jsonb_build_object('childStoreId', p_child, 'parentStoreId', null);
  end if;

  if p_parent = p_child then raise exception 'Una tienda no puede ser madre de sí misma.'; end if;
  if v_cost < 0 or v_cost > 100000 then raise exception 'La tarifa de la madre no es válida.'; end if;
  select * into parent from public.stores where id = p_parent;
  if not found then raise exception 'No se encontró la tienda madre.'; end if;
  if parent.parent_store_id is not null then raise exception 'La tienda madre no puede ser hija de otra.'; end if;
  if exists (select 1 from public.stores where parent_store_id = p_child) then
    raise exception 'Esta tienda ya es madre de otras agencias: no puede ser hija.';
  end if;
  if link.child_store_id is not null and link.parent_store_id <> p_parent then
    raise exception 'Primero desvincula la agencia de su madre actual.';
  end if;

  update public.stores set parent_store_id = p_parent, module_shipping_enabled = true, module_billing_enabled = true
    where id = p_child;
  update public.stores set has_child_agencies = true where id = p_parent;
  insert into public.billing_module_settings (store_id, profile) values (p_child, 'standard')
    on conflict (store_id) do nothing;

  perform set_config('perla.parent_link_write', 'on', true);
  v_provider := link.provider_id;
  if v_provider is null then
    insert into public.shipping_logistics_providers (store_id, name, notes, is_active, use_folios, use_shipping, currency)
      values (p_child, parent.name, 'Agencia principal (vinculada). Su tarifa la define ' || parent.name || '.', true, true, true, 'USD')
      returning id into v_provider;
  else
    update public.shipping_logistics_providers set is_active = true, use_folios = true, use_shipping = true
      where id = v_provider and store_id = p_child;
  end if;

  insert into private.luxury_folio_service_providers (store_id, service_kind, provider_ids)
    values (p_child, 'shipment', array[v_provider])
    on conflict (store_id, service_kind) do update
      set provider_ids = (select array_agg(distinct x) from unnest(luxury_folio_service_providers.provider_ids || array[v_provider]) x);

  insert into private.store_parent_links (child_store_id, parent_store_id, provider_id, default_unit_cost_usd)
    values (p_child, p_parent, v_provider, v_cost)
    on conflict (child_store_id) do update set default_unit_cost_usd = excluded.default_unit_cost_usd, updated_at = now();

  insert into public.shipping_provider_rate_assignments (store_id, provider_id, rate_id, base_cost_usd)
    select p_child, v_provider, r.id, v_cost from public.shipping_rates r where r.store_id = p_child
    on conflict (store_id, provider_id, rate_id) do nothing;
  perform set_config('perla.parent_link_write', 'off', true);

  return jsonb_build_object('childStoreId', p_child, 'parentStoreId', p_parent, 'providerId', v_provider, 'defaultUnitCostUsd', v_cost);
end;
$$;
revoke all on function public.saas_set_parent_store(uuid, uuid, numeric) from public, anon;
grant execute on function public.saas_set_parent_store(uuid, uuid, numeric) to authenticated;

-- ---------- Tarifa de la madre por cada tarifa de la hija ----------
create or replace function public.get_child_parent_fees(p_child uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  link private.store_parent_links;
begin
  if not (private.is_parent_staff(p_child) or public.has_store_access(p_child)) then
    raise exception 'No tienes acceso a esta agencia.' using errcode = '42501';
  end if;
  select * into link from private.store_parent_links where child_store_id = p_child;
  if not found then return jsonb_build_object('linked', false); end if;
  return jsonb_build_object(
    'linked', true,
    'canEdit', private.can_manage_parent_fees(p_child),
    'parentStoreId', link.parent_store_id,
    'parentName', (select name from public.stores where id = link.parent_store_id),
    'providerId', link.provider_id,
    'defaultUnitCostUsd', link.default_unit_cost_usd,
    'rates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rateId', r.id,
        'service', st.name,
        'billingMode', st.billing_mode,
        'scope', r.scope_type,
        'destination', coalesce(m.name, pv.name, c.name, 'General'),
        'transportMode', r.transport_mode,
        'pricePerLb', r.rate_per_lb,
        'fixedFee', r.fixed_fee,
        'isActive', r.is_active,
        'parentCostUsd', a.base_cost_usd
      ) order by st.name, coalesce(m.name, pv.name, c.name))
      from public.shipping_rates r
      join public.shipping_service_types st on st.id = r.service_type_id
      left join public.shipping_countries c on c.id = r.country_id
      left join public.shipping_provinces pv on pv.id = r.province_id
      left join public.shipping_municipalities m on m.id = r.municipality_id
      left join public.shipping_provider_rate_assignments a
        on a.store_id = r.store_id and a.provider_id = link.provider_id and a.rate_id = r.id
      where r.store_id = p_child
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_child_parent_fees(uuid) from public, anon;
grant execute on function public.get_child_parent_fees(uuid) to authenticated;

create or replace function public.set_child_parent_fees(p_child uuid, p_default_unit_cost_usd numeric, p_rates jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  link private.store_parent_links;
  item jsonb;
  v_cost numeric;
begin
  if not private.can_manage_parent_fees(p_child) then
    raise exception 'Solo el dueño o administrador de la agencia principal cambia su tarifa.' using errcode = '42501';
  end if;
  select * into link from private.store_parent_links where child_store_id = p_child for update;
  if not found then raise exception 'Esta agencia no está vinculada.'; end if;
  if p_default_unit_cost_usd is not null then
    if p_default_unit_cost_usd < 0 or p_default_unit_cost_usd > 100000 then raise exception 'Tarifa por defecto no válida.'; end if;
    update private.store_parent_links set default_unit_cost_usd = p_default_unit_cost_usd, updated_at = now()
      where child_store_id = p_child;
  end if;
  perform set_config('perla.parent_link_write', 'on', true);
  for item in select value from jsonb_array_elements(coalesce(p_rates, '[]'::jsonb)) loop
    v_cost := (item->>'costUsd')::numeric;
    if v_cost is null or v_cost < 0 or v_cost > 100000 then raise exception 'Tarifa no válida.'; end if;
    perform 1 from public.shipping_rates where id = (item->>'rateId')::uuid and store_id = p_child;
    if not found then raise exception 'La tarifa no pertenece a esta agencia.'; end if;
    insert into public.shipping_provider_rate_assignments (store_id, provider_id, rate_id, base_cost_usd)
      values (p_child, link.provider_id, (item->>'rateId')::uuid, v_cost)
      on conflict (store_id, provider_id, rate_id) do update set base_cost_usd = excluded.base_cost_usd;
  end loop;
  perform set_config('perla.parent_link_write', 'off', true);
  return public.get_child_parent_fees(p_child);
end;
$$;
revoke all on function public.set_child_parent_fees(uuid, numeric, jsonb) from public, anon;
grant execute on function public.set_child_parent_fees(uuid, numeric, jsonb) to authenticated;

-- ---------- Panel de la madre: agencias, facturas y factura ----------
-- Parte de la madre en un folio: costo a proveedor de los renglones con el proveedor vinculado.
create or replace function private.child_folio_parent_cents(p_folio uuid, p_provider uuid)
returns bigint language sql stable security definer set search_path='' as $$
  select coalesce(sum(cents), 0)::bigint from public.luxury_folio_supplier_costs
  where folio_id = p_folio and provider_id = p_provider;
$$;
revoke all on function private.child_folio_parent_cents(uuid, uuid) from public, anon, authenticated;

create or replace function public.get_child_agencies_summary(p_parent uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_store_parent_staff(p_parent) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row_data order by row_data->>'name')
    from (
      select jsonb_build_object(
        'storeId', c.id, 'name', c.name, 'slug', c.slug, 'logoUrl', c.logo_url, 'isActive', c.is_active,
        'domain', coalesce(nullif(c.domain, ''), c.subdomain || '.perlamarketplace.com'),
        'defaultUnitCostUsd', l.default_unit_cost_usd,
        'folios', count(f.id),
        'totalCents', coalesce(sum(f.total_cents), 0),
        'paidCents', coalesce(sum(f.paid_cents), 0),
        'parentCents', coalesce(sum(private.child_folio_parent_cents(f.id, l.provider_id)), 0),
        'packages', coalesce(sum((select count(*) from private.billing_folio_packages b where b.folio_id = f.id)), 0),
        'packagesSent', coalesce(sum((select count(*) from private.billing_folio_packages b where b.folio_id = f.id and b.provider_hawb is not null)), 0)
      ) as row_data
      from public.stores c
      left join private.store_parent_links l on l.child_store_id = c.id
      left join public.luxury_service_folios f on f.store_id = c.id and not f.is_test and f.cancelled_at is null
        and (p_from is null or f.issued_on >= p_from) and (p_until is null or f.issued_on <= p_until)
      where c.parent_store_id = p_parent
      group by c.id, l.default_unit_cost_usd
    ) agencies
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_child_agencies_summary(uuid, date, date) from public, anon;
grant execute on function public.get_child_agencies_summary(uuid, date, date) to authenticated;

-- p_status: 'pending' (algún bulto sin HAWB) | 'sent' (todos con HAWB) | null (todos).
create or replace function public.list_child_folios(
  p_parent uuid, p_child uuid default null, p_from date default null, p_until date default null,
  p_status text default null, p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_search text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  result jsonb;
begin
  if not private.is_store_parent_staff(p_parent) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  with base as (
    select f.id, f.folio, f.store_id, f.issued_on, f.created_at, f.customer_name, f.total_cents, f.paid_cents, f.payment_status,
      c.name as agency_name, c.slug as agency_slug,
      private.child_folio_parent_cents(f.id, l.provider_id) as parent_cents,
      (select count(*) from private.billing_folio_packages b where b.folio_id = f.id) as packages,
      (select count(*) from private.billing_folio_packages b where b.folio_id = f.id and b.provider_hawb is not null) as sent,
      (select string_agg(distinct v->>'name', ', ') from jsonb_each(coalesce(f.recipient_contacts, '{}'::jsonb)) as e(k, v)) as recipients
    from public.luxury_service_folios f
    join public.stores c on c.id = f.store_id and c.parent_store_id = p_parent
    left join private.store_parent_links l on l.child_store_id = c.id
    where not f.is_test and f.cancelled_at is null
      and (p_child is null or f.store_id = p_child)
      and (p_from is null or f.issued_on >= p_from) and (p_until is null or f.issued_on <= p_until)
  ), filtered as (
    select * from base
    where (p_status is null or (p_status = 'pending' and (packages = 0 or sent < packages)) or (p_status = 'sent' and packages > 0 and sent = packages))
      and (v_search is null or lower(coalesce(customer_name, '')) like '%' || v_search || '%'
        or lower(coalesce(recipients, '')) like '%' || v_search || '%' or folio::text = v_search
        or exists (select 1 from private.billing_folio_packages b where b.folio_id = base.id
          and (lower(b.code) like '%' || v_search || '%' or lower(coalesce(b.provider_hawb, '')) like '%' || v_search || '%')))
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'folio', folio, 'storeId', store_id, 'agencyName', agency_name, 'agencySlug', agency_slug,
      'issuedOn', issued_on, 'createdAt', created_at, 'customerName', customer_name, 'recipients', recipients,
      'totalCents', total_cents, 'paidCents', paid_cents, 'paymentStatus', payment_status, 'parentCents', parent_cents,
      'packages', packages, 'packagesSent', sent
    ) order by created_at desc) from (select * from filtered order by created_at desc limit v_limit offset v_offset) page), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.list_child_folios(uuid, uuid, date, date, text, text, integer, integer) from public, anon;
grant execute on function public.list_child_folios(uuid, uuid, date, date, text, text, integer, integer) to authenticated;

create or replace function public.get_child_folio(p_parent uuid, p_folio uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  agency public.stores;
  link private.store_parent_links;
begin
  if not private.is_store_parent_staff(p_parent) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  select f.* into invoice from public.luxury_service_folios f
    join public.stores c on c.id = f.store_id and c.parent_store_id = p_parent
    where f.id = p_folio and not f.is_test;
  if not found then raise exception 'No se encontró la factura.'; end if;
  select * into agency from public.stores where id = invoice.store_id;
  select * into link from private.store_parent_links where child_store_id = agency.id;
  return jsonb_build_object(
    'agency', jsonb_build_object('id', agency.id, 'name', agency.name, 'slug', agency.slug, 'logoUrl', agency.logo_url),
    'folio', jsonb_build_object(
      'id', invoice.id, 'folio', invoice.folio, 'storeId', invoice.store_id, 'issuedOn', invoice.issued_on,
      'createdAt', invoice.created_at, 'customerName', invoice.customer_name, 'senderContact', invoice.sender_contact,
      'recipientContacts', invoice.recipient_contacts, 'lines', invoice.lines, 'totalCents', invoice.total_cents,
      'paidCents', invoice.paid_cents, 'paymentStatus', invoice.payment_status, 'cancelledAt', invoice.cancelled_at,
      'parentCents', private.child_folio_parent_cents(invoice.id, link.provider_id)),
    'packages', private.billing_folio_packages_json(invoice.id)
  );
end;
$$;
revoke all on function public.get_child_folio(uuid, uuid) from public, anon;
grant execute on function public.get_child_folio(uuid, uuid) to authenticated;

-- ---------- SolvedCargo: la madre también puede preparar y guardar el HAWB de bultos de sus hijas ----------
do $$
declare
  def text;
begin
  def := pg_get_functiondef('public.billing_folio_package_provider_payload(uuid, uuid)'::regprocedure);
  def := replace(def, 'if not private.can_access_luxury_folios(p_store) then',
    'if not (private.can_access_luxury_folios(p_store) or private.is_parent_staff(p_store)) then');
  execute def;
  def := pg_get_functiondef('public.set_billing_folio_package_provider_hawb(uuid, uuid, text)'::regprocedure);
  def := replace(def, 'if not private.can_access_luxury_folios(p_store) then',
    'if not (private.can_access_luxury_folios(p_store) or private.is_parent_staff(p_store)) then');
  execute def;
end $$;

commit;
