begin;

-- El folio conserva el vínculo de su emisión, incluso si se edita la fecha visible.
alter table public.luxury_service_folios
  add column billing_parent_store_id uuid references public.stores(id);

update public.luxury_service_folios f
set billing_parent_store_id = l.parent_store_id
from private.store_parent_links l
join public.stores c on c.id = l.child_store_id and c.parent_store_id = l.parent_store_id
where f.store_id = l.child_store_id and not f.is_test and f.created_at >= l.created_at;

create index luxury_folios_billing_parent_store_idx
  on public.luxury_service_folios(billing_parent_store_id, store_id, created_at desc)
  where billing_parent_store_id is not null;

create function private.set_folio_billing_parent()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'UPDATE' then
    if new.billing_parent_store_id is distinct from old.billing_parent_store_id
      or new.store_id is distinct from old.store_id then
      raise exception 'La agencia emisora y su principal se conservan en el folio.' using errcode = '42501';
    end if;
  else
    select case when not new.is_test then s.parent_store_id end
      into new.billing_parent_store_id
      from public.stores s where s.id = new.store_id for share;
  end if;
  return new;
end;
$$;
revoke all on function private.set_folio_billing_parent() from public, anon, authenticated;

create trigger set_folio_billing_parent
  before insert or update of store_id, billing_parent_store_id on public.luxury_service_folios
  for each row execute function private.set_folio_billing_parent();

-- Un traspaso con historial necesita reconciliación explícita. Quitar el vínculo primero
-- tampoco puede ocultar el historial ni dejar los pagos en una agencia diferente.
create function private.guard_billed_agency_parent_change()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists (
    select 1 from public.luxury_service_folios f
    where f.store_id = old.id and f.billing_parent_store_id = old.parent_store_id
  ) or exists (
    select 1 from private.parent_child_payments p
    where p.child_store_id = old.id and p.parent_store_id = old.parent_store_id
  ) then
    raise exception 'Esta agencia tiene folios o pagos con su principal. El historial debe conservarse.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_billed_agency_parent_change() from public, anon, authenticated;

create trigger guard_billed_agency_parent_change
  before update of parent_store_id on public.stores
  for each row when (old.parent_store_id is not null and old.parent_store_id is distinct from new.parent_store_id)
  execute function private.guard_billed_agency_parent_change();

-- El permiso del menú de Facturación también se exige en el servidor.
create or replace function private.is_store_parent_staff(p_parent uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.stores s
    where s.id = p_parent and s.parent_store_id is null and s.module_billing_enabled
      and private.can_access_luxury_folios(s.id)
  );
$$;
revoke all on function private.is_store_parent_staff(uuid) from public, anon, authenticated;

create or replace function private.can_manage_parent_fees(p_child uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.stores c where c.id = p_child
      and private.is_store_parent_staff(c.parent_store_id)
      and private.is_store_owner_admin(c.parent_store_id)
  );
$$;
revoke all on function private.can_manage_parent_fees(uuid) from public, anon, authenticated;

create or replace function private.can_view_parent_child_statement(p_parent uuid, p_child uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.stores c
    where c.id = p_child and c.parent_store_id = p_parent
      and (private.is_store_parent_staff(p_parent)
        or (c.module_billing_enabled and private.can_access_luxury_folios(c.id)))
  );
$$;
revoke all on function private.can_view_parent_child_statement(uuid, uuid) from public, anon, authenticated;

-- El permiso de SolvedCargo se comprueba contra la tienda y el folio del bulto.
create function private.can_use_folio_solvedcargo(p_store uuid, p_folio uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.luxury_service_folios f
    join public.stores s on s.id = f.store_id and s.is_active
    where f.id = p_folio and f.store_id = p_store and (
      (s.parent_store_id is null and s.module_billing_enabled and private.can_access_luxury_folios(s.id))
      or (f.billing_parent_store_id = s.parent_store_id and private.is_store_parent_staff(f.billing_parent_store_id))
    )
  );
$$;
revoke all on function private.can_use_folio_solvedcargo(uuid, uuid) from public, anon, authenticated;

-- Mantiene las demás modificaciones de las RPC ya instaladas. Si una definición
-- cambió, la migración se detiene en lugar de dejar una ruta con el filtro anterior.
create function pg_temp.replace_billing_sql(p_function regprocedure, p_before text, p_after text)
returns void language plpgsql as $$
declare
  definition text := pg_get_functiondef(p_function);
begin
  if p_before = '' or position(p_before in definition) = 0 then
    raise exception 'No se encontró el fragmento esperado de %', p_function;
  end if;
  execute replace(definition, p_before, p_after);
end;
$$;

-- Los cambios de principal esperan a la emisión y al registro de pagos.
select pg_temp.replace_billing_sql(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
  $old$  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));$old$,
  $new$  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  perform 1 from public.stores where id = p_store for share;$new$
);

select pg_temp.replace_billing_sql(
  'public.record_parent_child_payment(uuid,uuid,uuid,bigint,date,text,text,text)',
  $old$  if not exists (select 1 from public.stores where id = p_child and parent_store_id = p_parent) then$old$,
  $new$  perform 1 from public.stores where id = p_child and parent_store_id = p_parent for share;
  if not found then$new$
);

select pg_temp.replace_billing_sql(
  'public.get_child_agencies_summary(uuid,date,date)',
  $old$left join public.luxury_service_folios f on f.store_id = c.id and not f.is_test$old$,
  $new$left join public.luxury_service_folios f on f.store_id = c.id and f.billing_parent_store_id = p_parent and not f.is_test$new$
);

select pg_temp.replace_billing_sql(
  'public.list_child_folios(uuid,uuid,date,date,text,text,integer,integer)',
  $old$where not f.is_test and f.cancelled_at is null$old$,
  $new$where f.billing_parent_store_id = p_parent and not f.is_test and f.cancelled_at is null$new$
);

select pg_temp.replace_billing_sql(
  'public.get_child_folio(uuid,uuid)',
  $old$where f.id = p_folio and not f.is_test$old$,
  $new$where f.id = p_folio and f.billing_parent_store_id = p_parent and not f.is_test$new$
);

select pg_temp.replace_billing_sql(
  'private.parent_child_charges(uuid,uuid)',
  $old$where f.store_id = p_child and not f.is_test$old$,
  $new$where f.store_id = p_child and f.billing_parent_store_id = p_parent and not f.is_test$new$
);

select pg_temp.replace_billing_sql(
  'public.get_my_parent_share(uuid,date,date)',
  $old$where f.store_id = p_store and not f.is_test$old$,
  $new$where f.store_id = p_store and f.billing_parent_store_id = (select c.parent_store_id from public.stores c where c.id = p_store)
        and not f.is_test$new$
);

select pg_temp.replace_billing_sql(
  'public.get_child_package_statistics(uuid,uuid,date,date)',
  $old$with rows as (select * from private.folio_package_rows(coalesce(children, '{}'), p_from, p_until))$old$,
  $new$with rows as (
      select r.* from private.folio_package_rows(coalesce(children, '{}'), p_from, p_until) r
      join public.luxury_service_folios f on f.id = r.folio_id and f.billing_parent_store_id = p_parent
    )$new$
);

select pg_temp.replace_billing_sql(
  'private.billing_folio_packages_json(uuid)',
  $old$private.can_use_folio_solvedcargo(p.store_id)$old$,
  $new$private.can_use_folio_solvedcargo(p.store_id, p.folio_id)$new$
);

select pg_temp.replace_billing_sql(
  'public.billing_folio_package_provider_payload(uuid,uuid)',
  $old$if not private.can_use_folio_solvedcargo(p_store) then$old$,
  $new$if not private.can_use_folio_solvedcargo(p_store, (select b.folio_id from private.billing_folio_packages b
      where b.id = p_id and b.store_id = p_store)) then$new$
);

select pg_temp.replace_billing_sql(
  'public.set_billing_folio_package_provider_hawb(uuid,uuid,text)',
  $old$if not private.can_use_folio_solvedcargo(p_store) then$old$,
  $new$perform 1 from public.stores where id = p_store for share;
  if not private.can_use_folio_solvedcargo(p_store, (select b.folio_id from private.billing_folio_packages b
      where b.id = p_id and b.store_id = p_store)) then$new$
);

drop function private.can_use_folio_solvedcargo(uuid);

-- También se filtran los resúmenes y contadores fuera del menú Facturación.
select pg_temp.replace_billing_sql(
  'public.get_store_home(uuid,text)',
  $old$select array_agg(id) into children from public.stores where parent_store_id = p_store;$old$,
  $new$if private.is_store_parent_staff(p_store) then
    select array_agg(id) into children from public.stores where parent_store_id = p_store;
  end if;$new$
);
select pg_temp.replace_billing_sql(
  'public.get_store_home(uuid,text)',
  $old$where (p.store_id = p_store or p.store_id = any(coalesce(children, '{}'))) and p.provider_hawb is null;$old$,
  $new$where ((p.store_id = p_store and s.parent_store_id is null)
              or (p.store_id = any(coalesce(children, '{}')) and f.billing_parent_store_id = p_store))
            and p.provider_hawb is null;$new$
);
select pg_temp.replace_billing_sql(
  'public.get_store_home(uuid,text)',
  $old$if profile = 'standard' then$old$,
  $new$if profile = 'standard' and private.is_store_parent_staff(p_store) then$new$
);
select pg_temp.replace_billing_sql(
  'public.get_store_home(uuid,text)',
  $old$where f.store_id = c.id and not f.is_test$old$,
  $new$where f.store_id = c.id and f.billing_parent_store_id = p_store and not f.is_test$new$
);

drop function pg_temp.replace_billing_sql(regprocedure, text, text);

commit;
