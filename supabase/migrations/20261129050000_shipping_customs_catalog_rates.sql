create table public.shipping_customs_catalog_rates (
  store_id uuid not null references public.stores(id) on delete cascade,
  article_id text not null check (length(article_id) between 1 and 32),
  amount_cents integer not null check (amount_cents > 0),
  primary key (store_id, article_id)
);

create function private.can_access_shipping_customs_rates(p_store uuid, p_write boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.stores s
    join public.profiles p on p.id = auth.uid() and p.active
    where s.id = p_store and s.is_active and s.module_shipping_enabled
      and (p.role = 'super_admin' or exists (
        select 1 from public.store_users u
        where u.store_id = s.id and u.user_id = p.id and u.active
          and u.role::text not in ('LYM_SALES', 'ASSIGNER', 'SHIPPING_CATALOG')
          and case when p_write then
            case when jsonb_typeof(to_jsonb(u.permissions)->'shipping.settings') = 'boolean'
              then (to_jsonb(u.permissions)->>'shipping.settings')::boolean
              else u.role::text in ('OWNER', 'ADMIN') end
          else coalesce(to_jsonb(u.permissions)->'shipping.view' <> 'false'::jsonb, true) end
      ))
  );
$$;

revoke all on function private.can_access_shipping_customs_rates(uuid, boolean) from public, anon;
grant execute on function private.can_access_shipping_customs_rates(uuid, boolean) to authenticated;
alter table public.shipping_customs_catalog_rates enable row level security;
revoke all on public.shipping_customs_catalog_rates from public, anon;
grant select, insert, update, delete on public.shipping_customs_catalog_rates to authenticated;

create policy shipping_customs_rates_read on public.shipping_customs_catalog_rates
  for select to authenticated using (private.can_access_shipping_customs_rates(store_id, false));
create policy shipping_customs_rates_write on public.shipping_customs_catalog_rates
  for all to authenticated
  using (private.can_access_shipping_customs_rates(store_id, true))
  with check (private.can_access_shipping_customs_rates(store_id, true));
