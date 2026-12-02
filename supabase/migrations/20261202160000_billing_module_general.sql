-- Facturación como módulo general del SaaS.
--
-- 1. El acceso deja de depender de los slugs luxury-travel-point / wf-cago:
--    cualquier tienda con stores.module_billing_enabled y una fila en
--    billing_module_settings puede usarlo. El "perfil" conserva las dos
--    variantes de cálculo existentes (luxury = reglas de Luxury, standard =
--    las reglas genéricas que hoy usa WF Cargo).
-- 2. Comisión de plataforma configurable por servicio facturado. Se registra en
--    shipping_platform_charges (operation_type = 'billing') para entrar en la
--    misma factura mensual SaaS que los $/operación de Envíos.
-- 3. Los renglones de envío de un folio crean un envío real (con número de
--    rastreo) enlazado por (billing_folio_id, billing_line_key): un renglón,
--    un envío, sin duplicados. El folio sigue siendo la fuente del precio y
--    los pagos; Envíos gestiona el estado, viaje y entrega.
--    Esos envíos no generan la comisión por operación de Envíos (se cobra por
--    servicio en Facturación), así que nunca se cobran dos veces.
begin;

-- ---------------------------------------------------------------------------
-- Configuración del módulo
-- ---------------------------------------------------------------------------
alter table public.stores add column if not exists module_billing_enabled boolean not null default false;

create table public.billing_module_settings (
  store_id uuid primary key references public.stores(id) on delete cascade,
  profile text not null default 'standard' check (profile in ('luxury', 'standard')),
  create_shipments boolean not null default false,
  shipments_since timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  check (not create_shipments or shipments_since is not null)
);
alter table public.billing_module_settings enable row level security;

create table public.billing_platform_rates (
  store_id uuid not null references public.stores(id) on delete cascade,
  service_kind text not null check (service_kind in (
    'shipment','product','remittance','other','pickup','customs','surcharge','tax',
    'passport','flight_cuba','flight_international','flight_domestic','hotel','hotel_cuba',
    'car_rental','cruise','group_travel','immigration','online_store','havana_store')),
  fee numeric(12,2) not null check (fee > 0 and fee <= 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (store_id, service_kind)
);
alter table public.billing_platform_rates enable row level security;

create function private.billing_profile(p_store uuid)
returns text language sql stable security definer set search_path='' as $$
  select b.profile from public.billing_module_settings b
  join public.stores s on s.id = b.store_id
  where b.store_id = p_store and s.module_billing_enabled;
$$;
revoke all on function private.billing_profile(uuid) from public, anon, authenticated;

-- Las dos agencias que ya facturan conservan exactamente su comportamiento.
update public.stores set module_billing_enabled = true where slug in ('luxury-travel-point', 'wf-cago');
insert into public.billing_module_settings (store_id, profile, create_shipments, shipments_since)
select id, case when slug = 'luxury-travel-point' then 'luxury' else 'standard' end, true, now()
from public.stores where slug in ('luxury-travel-point', 'wf-cago')
on conflict (store_id) do nothing;

-- ---------------------------------------------------------------------------
-- Acceso: módulo activo en lugar de slugs fijos
-- ---------------------------------------------------------------------------
create or replace function private.can_access_luxury_folios(p_store uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.stores s join public.profiles p on p.id = auth.uid() and p.active
    where s.id = p_store and s.is_active and s.module_shipping_enabled
      and private.billing_profile(s.id) is not null
      and (p.role = 'super_admin' or exists (
        select 1 from public.store_users u
        where u.store_id = s.id and u.user_id = p.id and u.active
          and u.role::text in ('OWNER', 'ADMIN', 'OPERATIONS')
          and coalesce(to_jsonb(u)->'permissions'->>'shipping.view','true') <> 'false'
          and coalesce(to_jsonb(u)->'permissions'->>'shipping.create','true') <> 'false'
      ))
  );
$$;

create policy billing_module_settings_read on public.billing_module_settings
  for select to authenticated using (private.can_access_luxury_folios(store_id));
create policy billing_platform_rates_read on public.billing_platform_rates
  for select to authenticated using (private.can_access_luxury_folios(store_id));
grant select on public.billing_module_settings, public.billing_platform_rates to authenticated;

-- Formas de pago: la base de datos ahora exige lo mismo que la pantalla
-- (dueño o administrador).
drop policy if exists luxury_folio_methods_insert on public.luxury_folio_options;
drop policy if exists luxury_folio_methods_update on public.luxury_folio_options;
create policy luxury_folio_methods_insert on public.luxury_folio_options
  for insert to authenticated with check (kind = 'method' and private.can_manage_luxury_folios(store_id));
create policy luxury_folio_methods_update on public.luxury_folio_options
  for update to authenticated
  using (kind = 'method' and private.can_manage_luxury_folios(store_id))
  with check (kind = 'method' and private.can_manage_luxury_folios(store_id));

create or replace function public.luxury_folio_settings(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  return jsonb_build_object(
    'profile', private.billing_profile(p_store),
    'createShipments', coalesce((select create_shipments from public.billing_module_settings where store_id = p_store), false),
    'nextNumber', (select next_number from private.luxury_folio_sequences where store_id = p_store),
    'disabledServices', coalesce((select jsonb_agg(kind order by kind) from private.folio_disabled_services where store_id=p_store),'[]'),
    'canManage', private.can_manage_luxury_folios(p_store),
    'closedMonths', coalesce((select jsonb_object_agg(month, closed_at)
      from private.luxury_folio_months where store_id = p_store), '{}')
  );
end;
$$;

-- Funciones que solo distinguían "es WF Cargo": ahora preguntan por el perfil
-- estándar. Se parchean sobre la definición vigente para no reescribir cientos
-- de líneas ya probadas; el bloque falla si el texto esperado no existe.
do $patch$
declare
  fn regprocedure;
  def text;
  patched text;
begin
  for fn in select unnest(array[
    'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
    'public.delete_wf_test_folio(uuid,uuid)',
    'public.get_wf_test_folio_recipient_contacts(uuid,uuid)',
    'public.prepare_wf_folio_package_labels(uuid,uuid,jsonb)',
    'public.read_wf_folio_package_label(uuid)',
    'public.get_wf_folio_rate_providers(uuid)',
    'public.get_wf_shipping_folio_finances(uuid,date,date)',
    'private.snapshot_wf_folio_geography()',
    'public.read_luxury_folio_document(uuid)'
  ]::regprocedure[]) loop
    def := pg_get_functiondef(fn);
    patched := replace(def, $$s.slug in ('luxury-travel-point','wf-cago')$$, 'private.billing_profile(s.id) is not null');
    patched := regexp_replace(patched, $$(\w+\.)?slug='wf-cago'$$, $$private.billing_profile(\1id)='standard'$$, 'g');
    patched := replace(patched, 'No tienes acceso a los folios de Luxury.', 'No tienes acceso a Facturación.');
    patched := replace(patched, 'Selecciona un cliente activo de Luxury.', 'Selecciona un cliente activo.');
    patched := replace(patched, 'activo del directorio de Luxury.', 'activo del directorio.');
    patched := replace(patched, 'El viaje no pertenece a Luxury o', 'El viaje no pertenece a la agencia o');
    if patched = def or patched like '%wf-cago''%' and fn::text not like '%read_luxury_folio_document%' then
      raise exception 'No se pudo generalizar %', fn;
    end if;
    execute patched;
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- Envíos creados desde Facturación
-- ---------------------------------------------------------------------------
alter table public.shipments
  add column if not exists billing_folio_id uuid references public.luxury_service_folios(id),
  add column if not exists billing_line_key uuid;
create unique index if not exists shipments_billing_line_once
  on public.shipments (billing_folio_id, billing_line_key) where billing_folio_id is not null;

alter table public.shipping_platform_charges drop constraint shipping_platform_charges_operation_type_check;
alter table public.shipping_platform_charges add constraint shipping_platform_charges_operation_type_check
  check (operation_type in ('package', 'money', 'mixed', 'billing'));

-- Un envío facturado en un folio ya paga por servicio en Facturación.
create or replace function private.capture_shipping_platform_charge()
returns trigger language plpgsql security definer set search_path='' as $$
declare rate numeric(12,2); actor uuid := auth.uid();
begin
  if new.billing_folio_id is not null then return new; end if;
  -- A public/anonymous insert must never create an agency debt.
  if coalesce(nullif(current_setting('request.jwt.claims',true), '')::jsonb->>'role','') <> 'service_role' then
    if actor is null or not exists (
      select 1 from public.profiles p where p.id=actor and p.active=true and
      (p.role='super_admin' or exists(select 1 from public.store_users u where u.user_id=actor and u.store_id=new.store_id and u.active=true))
    ) then return new; end if;
  end if;
  if not (coalesce(new.contains_package,false) or coalesce(new.contains_money,false)) then return new; end if;
  select b.fee_per_operation into rate from public.shipping_platform_billing b join public.stores s on s.id=b.store_id
    where b.store_id=new.store_id and b.enabled=true and b.fee_per_operation>0 and s.module_shipping_enabled=true;
  if rate is null then return new; end if;
  insert into public.shipping_platform_charges(shipment_id,store_id,tracking_code,operation_type,amount)
    values(new.id,new.store_id,new.tracking_code,case when new.contains_money and new.contains_package then 'mixed' when new.contains_money then 'money' else 'package' end,rate)
    on conflict(shipment_id) do nothing;
  return new;
end $$;

-- Precio, pagos y cliente de un envío facturado se cambian desde el folio.
-- Estado, viaje, chofer, entrega y papelera siguen gestionándose en Envíos.
create function private.guard_billing_folio_shipment()
returns trigger language plpgsql security definer set search_path='' as $$
declare folio_number bigint;
begin
  if old.billing_folio_id is null or current_setting('app.billing_folio_sync', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select folio into folio_number from public.luxury_service_folios where id = old.billing_folio_id;
  if tg_op = 'DELETE' then
    raise exception 'Este envío pertenece al folio %. Anula el folio desde Facturación.', lpad(folio_number::text, 6, '0');
  end if;
  if row(new.service_price, new.amount_paid, new.balance_due, new.weight_subtotal, new.extra_fees_total,
         new.discount_amount, new.customer_id, new.contains_money, new.money_amount, new.store_products,
         new.physical_products, new.billing_folio_id, new.billing_line_key, new.store_id)
     is distinct from
     row(old.service_price, old.amount_paid, old.balance_due, old.weight_subtotal, old.extra_fees_total,
         old.discount_amount, old.customer_id, old.contains_money, old.money_amount, old.store_products,
         old.physical_products, old.billing_folio_id, old.billing_line_key, old.store_id) then
    raise exception 'Este envío se factura en el folio %. Cambia el precio, los pagos o el cliente desde Facturación.',
      lpad(folio_number::text, 6, '0');
  end if;
  return new;
end $$;
revoke all on function private.guard_billing_folio_shipment() from public, anon, authenticated;
create trigger aab_guard_billing_folio_shipment before update or delete on public.shipments
  for each row execute function private.guard_billing_folio_shipment();

-- Cobros de mostrador sobre un envío facturado irían por fuera del folio.
create function private.reject_billing_folio_counter_payment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from public.shipments where id = new.shipment_id and billing_folio_id is not null) then
    raise exception 'Este envío se cobra desde su folio en Facturación.';
  end if;
  return new;
end $$;
revoke all on function private.reject_billing_folio_counter_payment() from public, anon, authenticated;
create trigger reject_billing_folio_payment before insert on public.payment_receipts
  for each row execute function private.reject_billing_folio_counter_payment();
create trigger reject_billing_folio_payment before insert on public.shipment_counter_payments
  for each row execute function private.reject_billing_folio_counter_payment();

create function private.sync_billing_folio_operations()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  settings public.billing_module_settings;
  item record;
  line jsonb;
  line_key uuid;
  line_cents bigint;
  alloc bigint;
  remaining bigint;
  shipment public.shipments;
  recipient public.shipping_recipients;
  place text;
  trip uuid;
  new_id text;
  price numeric;
  paid numeric;
  reopened boolean := tg_op = 'UPDATE' and old.cancelled_at is not null and new.cancelled_at is null;
begin
  if new.is_test or private.billing_profile(new.store_id) is null then return new; end if;

  -- Comisión de plataforma por servicio (sin cargos retroactivos).
  if new.cancelled_at is null then
    insert into public.shipping_platform_charges (shipment_id, store_id, tracking_code, operation_type, amount)
    select 'folio:' || (l.value->>'financeKey'), new.store_id,
      'FOLIO-' || lpad(new.folio::text, 6, '0'), 'billing', r.fee
    from jsonb_array_elements(new.lines) l
    join public.billing_platform_rates r on r.store_id = new.store_id and r.service_kind = l.value->>'kind'
    where l.value ? 'financeKey' and new.created_at >= r.created_at
    on conflict (shipment_id) do nothing;
  end if;

  select * into settings from public.billing_module_settings where store_id = new.store_id;
  if not coalesce(settings.create_shipments, false) or new.created_at < settings.shipments_since then return new; end if;

  perform set_config('app.billing_folio_sync', 'on', true);

  -- Los pagos del folio se reparten en orden entre sus conceptos; los
  -- descuentos generales se aplican primero, así un folio pagado deja todos
  -- sus envíos pagados.
  select new.paid_cents + coalesce(sum(-(l.value->>'cents')::bigint) filter (where (l.value->>'cents')::bigint < 0), 0)
  into remaining from jsonb_array_elements(new.lines) l;
  trip := case when exists (select 1 from public.shipping_trips t where t.id = new.trip_id and t.store_id = new.store_id
    and t.deleted_at is null and t.is_active) then new.trip_id end;

  for item in select value, ordinality from jsonb_array_elements(new.lines) with ordinality loop
    line := item.value;
    line_cents := greatest(coalesce((line->>'cents')::bigint, 0), 0);
    alloc := least(line_cents, greatest(remaining, 0));
    remaining := remaining - alloc;
    if line->>'kind' <> 'shipment' or not line ? 'financeKey' then continue; end if;
    line_key := (line->>'financeKey')::uuid;
    select * into shipment from public.shipments where billing_folio_id = new.id and billing_line_key = line_key;

    if new.cancelled_at is not null then
      if found and shipment.deleted_at is null then
        update public.shipments set deleted_at = now(), deleted_by = auth.uid(), updated_by = auth.uid() where id = shipment.id;
      end if;
      continue;
    end if;

    price := round(line_cents / 100.0, 2);
    paid := round(alloc / 100.0, 2);
    if found then
      update public.shipments set
        service_price = price, weight_subtotal = price, amount_paid = paid, balance_due = price - paid,
        payment_status = case when paid >= price and price > 0 then 'paid' when paid > 0 then 'partial' else 'pending' end,
        deleted_at = case when reopened then null else deleted_at end,
        trip_id = case
          when reopened and not exists (select 1 from public.shipping_trips t where t.id = shipment.trip_id
            and t.deleted_at is null and t.is_active) then trip
          when tg_op = 'UPDATE' and new.trip_id is distinct from old.trip_id then trip
          else trip_id end,
        updated_by = auth.uid()
      where id = shipment.id;
      continue;
    end if;

    recipient := null;
    if nullif(line->>'recipientId', '') is not null then
      select * into recipient from public.shipping_recipients
        where id = (line->>'recipientId')::uuid and store_id = new.store_id;
    end if;
    select coalesce(m.name, p.name) into place
    from (select 1) one
    left join public.shipping_municipalities m on m.id = recipient.municipality_id
    left join public.shipping_provinces p on p.id = recipient.province_id;
    new_id := gen_random_uuid()::text;
    insert into public.shipments (
      id, store_id, tracking_code, trip_id, location, country_id, province_id, municipality_id,
      service_type_name, customer_id, recipient_id, notes, status, public_tracking_enabled,
      contains_package, contains_money, package_billing_mode, weight_lb, rate_per_lb, weight_subtotal,
      service_price, amount_paid, balance_due, payment_status, created_date, created_by, updated_by,
      billing_folio_id, billing_line_key
    ) values (
      new_id, new.store_id, 'ACE-' || upper(left(replace(new_id, '-', ''), 8)), trip,
      coalesce(place, nullif(line->>'destination', ''), 'Facturación'),
      recipient.country_id, recipient.province_id, recipient.municipality_id,
      left(coalesce(nullif(line->>'description', ''), 'Envío'), 200), new.customer_id, recipient.id,
      'Facturado en el folio ' || lpad(new.folio::text, 6, '0'), 'preparing', true,
      true, false, 'weight',
      case when line->>'unit' = 'lb' then (line->>'units')::numeric else coalesce((line->>'boxWeightLb')::numeric, 0) end,
      case when line->>'unit' = 'lb' then coalesce((line->>'unitPrice')::numeric, 0) else 0 end,
      price, price, paid, price - paid,
      case when paid >= price and price > 0 then 'paid' when paid > 0 then 'partial' else 'pending' end,
      now()::text, auth.uid(), auth.uid(), new.id, line_key
    );
  end loop;

  -- Renglones de envío que se quitaron al editar el folio.
  if new.cancelled_at is null then
    update public.shipments s set deleted_at = now(), deleted_by = auth.uid(), updated_by = auth.uid()
    where s.billing_folio_id = new.id and s.deleted_at is null and not exists (
      select 1 from jsonb_array_elements(new.lines) l
      where l.value->>'kind' = 'shipment' and l.value->>'financeKey' = s.billing_line_key::text);
  end if;

  perform set_config('app.billing_folio_sync', 'off', true);
  return new;
end $$;
revoke all on function private.sync_billing_folio_operations() from public, anon, authenticated;
create trigger zz_sync_billing_folio_operations
  after insert or update of lines, cancelled_at, paid_cents, trip_id on public.luxury_service_folios
  for each row execute function private.sync_billing_folio_operations();

-- Las etiquetas 4×6 usan el número de rastreo real cuando el envío existe.
do $patch$
declare def text; patched text;
begin
  def := pg_get_functiondef('public.prepare_wf_folio_package_labels(uuid,uuid,jsonb)'::regprocedure);
  patched := replace(def, $$code := coalesce(nullif(shipment.line->>'guide',''),$$,
    $$code := coalesce((select s.tracking_code from public.shipments s where s.billing_folio_id=invoice.id
      and s.billing_line_key::text=shipment.line->>'financeKey'), nullif(shipment.line->>'guide',''),$$);
  if patched = def then raise exception 'No se pudo enlazar las etiquetas con el rastreo.'; end if;
  execute patched;
end
$patch$;

-- ---------------------------------------------------------------------------
-- Consulta de rastreos de un folio (para mostrarlos y enviarlos por WhatsApp)
-- ---------------------------------------------------------------------------
create function public.get_billing_folio_shipments(p_store uuid, p_folio uuid)
returns table (line_key uuid, shipment_id text, tracking_code text, status text, recipient_name text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  return query select s.billing_line_key, s.id, s.tracking_code, s.status, s.recipient_name
    from public.shipments s
    where s.store_id = p_store and s.billing_folio_id = p_folio and s.deleted_at is null
    order by s.order_number;
end $$;
revoke all on function public.get_billing_folio_shipments(uuid,uuid) from public, anon;
grant execute on function public.get_billing_folio_shipments(uuid,uuid) to authenticated;

commit;
