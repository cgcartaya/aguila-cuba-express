begin;

create function private.can_manage_shipping_provider_costs(p_store_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.stores s
    join public.profiles p on p.id = (select auth.uid()) and p.active
    where s.id = p_store_id and s.is_active and s.module_shipping_enabled
      and (
        p.role = 'super_admin'
        or exists (
          select 1 from public.store_users u
          where u.store_id = s.id and u.user_id = p.id and u.active
            and u.role::text in ('OWNER', 'ADMIN')
            and coalesce(to_jsonb(u.permissions)->'shipping.view' <> 'false'::jsonb, true)
            and coalesce(to_jsonb(u.permissions)->'shipping.settings' <> 'false'::jsonb, true)
            and coalesce(to_jsonb(u.permissions)->'shipping.provider_costs' <> 'false'::jsonb, true)
        )
      )
  );
$$;

revoke all on function private.can_manage_shipping_provider_costs(uuid) from public, anon, authenticated;
grant execute on function private.can_manage_shipping_provider_costs(uuid) to authenticated;

create table public.shipping_logistics_providers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 160),
  legal_name text,
  internal_code text,
  contact_name text,
  phone text,
  whatsapp text,
  email text,
  address text,
  country_code text check (country_code ~ '^[A-Z]{2}$'),
  website_url text check (website_url ~ '^https?://[^[:space:]]+$'),
  tracking_url text check (tracking_url ~ '^https?://[^[:space:]]+$'),
  payment_terms text,
  currency text check (currency ~ '^[A-Z]{3}$'),
  settlement_days integer check (settlement_days >= 0),
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (store_id, id)
);

create unique index shipping_logistics_providers_store_code
  on public.shipping_logistics_providers (store_id, lower(btrim(internal_code)))
  where nullif(btrim(internal_code), '') is not null;

-- Each row describes a version of one cost component. Combinations are
-- represented by distinct components within the same eventual cost schedule.
create table public.shipping_provider_cost_rates (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  provider_id uuid not null,
  concept text not null check (length(btrim(concept)) between 1 and 120),
  unit text not null check (unit in ('lb', 'kg', 'unit', 'volume', 'box', 'fixed', 'percent')),
  quantity_unit text,
  amount numeric(16, 6) not null check (amount >= 0 and amount <> 'NaN'::numeric),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  minimum_amount numeric(16, 6) check (minimum_amount >= 0 and minimum_amount <> 'NaN'::numeric),
  valid_from timestamptz not null check (isfinite(valid_from)),
  valid_until timestamptz check (isfinite(valid_until) and valid_until > valid_from),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  foreign key (store_id, provider_id)
    references public.shipping_logistics_providers(store_id, id) on delete cascade,
  check (unit <> 'volume' or nullif(btrim(quantity_unit), '') is not null),
  check (unit <> 'percent' or amount <= 100)
);

create index shipping_provider_cost_rates_lookup
  on public.shipping_provider_cost_rates(store_id, provider_id, valid_from desc);

alter table public.shipping_logistics_providers enable row level security;
alter table public.shipping_provider_cost_rates enable row level security;
revoke all on public.shipping_logistics_providers, public.shipping_provider_cost_rates from public, anon, authenticated;
grant select on public.shipping_logistics_providers, public.shipping_provider_cost_rates to authenticated;
grant insert (store_id, name, legal_name, internal_code, contact_name, phone, whatsapp, email, address,
  country_code, website_url, tracking_url, payment_terms, currency, settlement_days, notes, is_active),
  update (name, legal_name, internal_code, contact_name, phone, whatsapp, email, address, country_code,
  website_url, tracking_url, payment_terms, currency, settlement_days, notes, is_active)
  on public.shipping_logistics_providers to authenticated;
grant insert (store_id, provider_id, concept, unit, quantity_unit, amount, currency, minimum_amount,
  valid_from, valid_until), update (valid_until)
  on public.shipping_provider_cost_rates to authenticated;

create policy shipping_logistics_providers_manage on public.shipping_logistics_providers
  for all to authenticated using (private.can_manage_shipping_provider_costs(store_id))
  with check (private.can_manage_shipping_provider_costs(store_id));

create policy shipping_provider_cost_rates_read on public.shipping_provider_cost_rates
  for select to authenticated using (private.can_manage_shipping_provider_costs(store_id));
create policy shipping_provider_cost_rates_create on public.shipping_provider_cost_rates
  for insert to authenticated with check (private.can_manage_shipping_provider_costs(store_id));
create policy shipping_provider_cost_rates_close on public.shipping_provider_cost_rates
  for update to authenticated using (private.can_manage_shipping_provider_costs(store_id))
  with check (private.can_manage_shipping_provider_costs(store_id));

commit;
