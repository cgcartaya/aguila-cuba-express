-- Aranceles editables por modalidad (aéreo / marítimo / express).
-- El catálogo base sigue en lib/shipping/wf-zas-customs-data.ts; aquí
-- cada agencia guarda solo lo que cambia: un importe propio o marcar
-- el artículo como restringido en esa modalidad. Las agencias hijas
-- heredan los cambios de su agencia principal y los suyos ganan.

create table public.shipping_customs_mode_overrides (
  store_id uuid not null references public.stores(id) on delete cascade,
  article text not null check (length(article) between 1 and 200),
  mode text not null check (mode in ('air', 'sea', 'express')),
  amount_cents integer check (amount_cents is null or amount_cents between 1 and 10000000),
  restricted boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (store_id, article, mode),
  check (restricted or amount_cents is not null)
);

alter table public.shipping_customs_mode_overrides enable row level security;
revoke all on public.shipping_customs_mode_overrides from public, anon;
grant select, insert, update, delete on public.shipping_customs_mode_overrides to authenticated;

create policy shipping_customs_mode_overrides_read on public.shipping_customs_mode_overrides
  for select to authenticated using (private.can_access_shipping_customs_rates(store_id, false));
create policy shipping_customs_mode_overrides_write on public.shipping_customs_mode_overrides
  for all to authenticated
  using (private.can_access_shipping_customs_rates(store_id, true))
  with check (private.can_access_shipping_customs_rates(store_id, true));

-- Lo que ve una agencia: sus cambios + los de su agencia principal (los suyos ganan).
create function public.get_shipping_customs_overrides(p_store uuid)
returns table (article text, mode text, amount_cents integer, restricted boolean, inherited boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_access_shipping_customs_rates(p_store, false) then
    raise exception 'Sin acceso a los aranceles de esta agencia' using errcode = '42501';
  end if;
  return query
    select distinct on (o.article, o.mode) o.article, o.mode, o.amount_cents, o.restricted, o.store_id <> p_store
    from public.shipping_customs_mode_overrides o
    where o.store_id = p_store
       or o.store_id = (select s.parent_store_id from public.stores s where s.id = p_store)
    order by o.article, o.mode, (o.store_id = p_store) desc;
end;
$$;

revoke all on function public.get_shipping_customs_overrides(uuid) from public, anon;
grant execute on function public.get_shipping_customs_overrides(uuid) to authenticated;
