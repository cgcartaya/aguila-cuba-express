begin;

create table private.store_parent_link_history (
  id bigint generated always as identity primary key,
  parent_store_id uuid not null references public.stores(id),
  child_store_id uuid not null references public.stores(id),
  started_at timestamptz not null,
  ended_at timestamptz not null default now(),
  ended_by uuid not null
);
create index store_parent_link_history_pair on private.store_parent_link_history(parent_store_id, child_store_id);
create index store_parent_link_history_child on private.store_parent_link_history(child_store_id);
revoke all on private.store_parent_link_history from public, anon, authenticated;

alter table public.stores add column has_parent_agency_history boolean not null default false;
grant select (has_parent_agency_history) on public.stores to authenticated;

create function private.agency_pair_exists(p_parent uuid, p_child uuid)
returns boolean language sql stable set search_path='' as $$
  select exists (select 1 from public.stores where id = p_child and parent_store_id = p_parent)
    or exists (select 1 from private.store_parent_link_history h where h.parent_store_id = p_parent and h.child_store_id = p_child);
$$;
revoke all on function private.agency_pair_exists(uuid,uuid) from public, anon, authenticated;

create function pg_temp.patch_agency_history(target regprocedure, before_sql text, after_sql text, expected integer default 1)
returns void language plpgsql as $$
declare
  definition text := pg_get_functiondef(target);
begin
  if (length(definition) - length(replace(definition, before_sql, ''))) / length(before_sql) <> expected then
    raise exception 'No coinciden los fragmentos esperados para %', target;
  end if;
  execute replace(definition, before_sql, after_sql);
end;
$$;

select pg_temp.patch_agency_history(
  'public.saas_set_parent_store(uuid,uuid,numeric)',
  $old$    update public.stores set parent_store_id = null where id = p_child;$old$,
  $new$    if child.parent_store_id is not null then
      insert into private.store_parent_link_history(parent_store_id,child_store_id,started_at,ended_by)
        values (child.parent_store_id,p_child,coalesce(link.created_at,now()),auth.uid());
    end if;
    update public.stores set parent_store_id = null,
      has_parent_agency_history = has_parent_agency_history or child.parent_store_id is not null where id = p_child;$new$
);

-- The parent keeps its reporting menu after the final branch has left.
select pg_temp.patch_agency_history(
  'public.saas_set_parent_store(uuid,uuid,numeric)',
  $old$    update public.stores s set has_child_agencies = exists (select 1 from public.stores c where c.parent_store_id = s.id)
      where s.id = child.parent_store_id;$old$,
  $new$    update public.stores s set has_child_agencies = true where s.id = child.parent_store_id;$new$
);

select pg_temp.patch_agency_history(
  'private.guard_billed_agency_parent_change()',
  $old$begin
  if exists ($old$,
  $new$begin
  if new.parent_store_id is null and public.is_super_admin() and exists (
    select 1 from private.store_parent_link_history h where h.child_store_id = old.id
      and h.parent_store_id = old.parent_store_id and h.ended_at = now()
  ) then return new; end if;
  if exists ($new$
);

-- A principal with archived branches can still read its reporting page.
select pg_temp.patch_agency_history(
  'private.is_store_parent_staff(uuid)',
  $old$s.parent_store_id is null and s.module_billing_enabled$old$,
  $new$(s.parent_store_id is null or exists (
      select 1 from private.store_parent_link_history h where h.parent_store_id = s.id
    )) and s.module_billing_enabled$new$
);

select pg_temp.patch_agency_history(
  'private.can_view_parent_child_statement(uuid,uuid)',
  $old$c.id = p_child and c.parent_store_id = p_parent$old$,
  $new$c.id = p_child and private.agency_pair_exists(p_parent, p_child)$new$
);

select pg_temp.patch_agency_history(
  'private.parent_child_charges(uuid,uuid)',
  $old$  join public.stores c on c.id = f.store_id and c.parent_store_id = p_parent
$old$,
  $new$$new$
);

select pg_temp.patch_agency_history(
  'public.record_parent_child_payment(uuid,uuid,uuid,bigint,date,text,text,text)',
  $old$where id = p_child and parent_store_id = p_parent for share$old$,
  $new$where id = p_child and private.agency_pair_exists(p_parent, p_child) for share$new$
);

select pg_temp.patch_agency_history(
  'public.get_child_agencies_summary(uuid,date,date)',
  $old$'isActive', c.is_active,$old$,
  $new$'isActive', c.is_active, 'linked', c.parent_store_id is not distinct from p_parent,$new$
);
select pg_temp.patch_agency_history(
  'public.get_child_agencies_summary(uuid,date,date)',
  $old$where c.parent_store_id = p_parent$old$,
  $new$where private.agency_pair_exists(p_parent, c.id)$new$
);

select pg_temp.patch_agency_history(
  'public.list_child_folios(uuid,uuid,date,date,text,text,integer,integer)',
  $old$join public.stores c on c.id = f.store_id and c.parent_store_id = p_parent$old$,
  $new$join public.stores c on c.id = f.store_id$new$
);

select pg_temp.patch_agency_history(
  'public.get_child_folio(uuid,uuid)',
  $old$    join public.stores c on c.id = f.store_id and c.parent_store_id = p_parent
$old$,
  $new$$new$
);

select pg_temp.patch_agency_history(
  'public.get_child_package_statistics(uuid,uuid,date,date)',
  $old$where parent_store_id = p_parent and (p_child is null or id = p_child)$old$,
  $new$where private.agency_pair_exists(p_parent, id) and (p_child is null or id = p_child)$new$
);

create function public.list_my_agency_accounts(p_child uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_child) then
    raise exception 'No tienes acceso a Facturación.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
      'active', p.id is not distinct from c.parent_store_id)
      order by (p.id is not distinct from c.parent_store_id) desc, p.name)
    from public.stores c join public.stores p on private.agency_pair_exists(p.id, c.id)
    where c.id = p_child
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_my_agency_accounts(uuid) from public, anon;
grant execute on function public.list_my_agency_accounts(uuid) to authenticated;

drop function pg_temp.patch_agency_history(regprocedure,text,text,integer);
commit;
