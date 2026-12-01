begin;

alter table public.shipping_rates
  add constraint shipping_rates_store_id_id_key unique (store_id, id);

create table public.shipping_provider_rate_assignments (
  store_id uuid not null,
  provider_id uuid not null,
  rate_id uuid not null,
  base_cost_usd numeric(16, 6)
    check (base_cost_usd >= 0 and base_cost_usd <> 'NaN'::numeric),
  primary key (store_id, provider_id, rate_id),
  foreign key (store_id, provider_id) references public.shipping_logistics_providers(store_id, id),
  foreign key (store_id, rate_id) references public.shipping_rates(store_id, id) on delete cascade
);

create index shipping_provider_rate_assignments_by_rate
  on public.shipping_provider_rate_assignments (store_id, rate_id);

alter table public.shipping_provider_rate_assignments enable row level security;
revoke all on public.shipping_provider_rate_assignments from public, anon, authenticated;
grant select on public.shipping_provider_rate_assignments to authenticated;

create policy shipping_provider_rate_assignments_read
  on public.shipping_provider_rate_assignments for select to authenticated
  using (private.can_manage_shipping_provider_costs(store_id));

create function public.save_shipping_provider_rate_assignments(
  p_store_id uuid, p_provider_id uuid, p_changes jsonb
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.can_manage_shipping_provider_costs(p_store_id) then
    raise exception 'Shipping provider settings access denied' using errcode = '42501';
  end if;

  perform 1 from public.shipping_logistics_providers
    where store_id = p_store_id and id = p_provider_id and use_shipping and is_active
    for update;
  if not found then
    raise exception 'Shipping provider is unavailable' using errcode = '42501';
  end if;

  delete from public.shipping_provider_rate_assignments assignment
    using jsonb_to_recordset(p_changes) as change(rate_id uuid, assigned boolean)
    where assignment.store_id = p_store_id and assignment.provider_id = p_provider_id
      and assignment.rate_id = change.rate_id and change.assigned is false;

  insert into public.shipping_provider_rate_assignments (store_id, provider_id, rate_id, base_cost_usd)
    select p_store_id, p_provider_id, change.rate_id, change.base_cost_usd
    from jsonb_to_recordset(p_changes) as change(rate_id uuid, assigned boolean, base_cost_usd numeric)
    where change.assigned is true
    on conflict (store_id, provider_id, rate_id)
    do update set base_cost_usd = excluded.base_cost_usd;
end;
$$;

revoke all on function public.save_shipping_provider_rate_assignments(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_shipping_provider_rate_assignments(uuid, uuid, jsonb) to authenticated;

commit;
