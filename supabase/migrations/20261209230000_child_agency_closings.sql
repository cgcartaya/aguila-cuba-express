begin;

create table private.parent_child_closings (
  parent_store_id uuid not null references public.stores(id),
  child_store_id uuid not null references public.stores(id),
  month date not null check (extract(day from month) = 1),
  statement jsonb not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (parent_store_id, child_store_id, month)
);
revoke all on private.parent_child_closings from public, anon, authenticated;

create function public.save_parent_child_closing(p_parent uuid, p_child uuid, p_month date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  statement jsonb;
  cutoff date;
begin
  if not (private.is_store_parent_staff(p_parent) and private.is_store_owner_admin(p_parent)
      and private.can_view_parent_child_statement(p_parent, p_child)) then
    raise exception 'Solo un administrador de la principal puede emitir un cierre.' using errcode = '42501';
  end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month) <> 1
    or p_month >= date_trunc('month', now() at time zone 'America/New_York')::date then
    raise exception 'Selecciona un mes que ya haya terminado.';
  end if;
  cutoff := (p_month + interval '1 month')::date - 1;
  statement := (public.get_parent_child_statement(p_parent, p_child, p_month, cutoff) - 'canRecord' - 'balanceCents')
    || jsonb_build_object('from', p_month, 'until', cutoff);
  insert into private.parent_child_closings(parent_store_id, child_store_id, month, statement, created_by)
    values (p_parent, p_child, p_month, statement, auth.uid())
    on conflict (parent_store_id, child_store_id, month) do nothing;
  return (
    select c.statement || jsonb_build_object('closedAt', c.created_at)
    from private.parent_child_closings c
    where c.parent_store_id = p_parent and c.child_store_id = p_child and c.month = p_month
  );
end;
$$;

create function public.list_parent_child_closings(p_parent uuid, p_child uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_view_parent_child_statement(p_parent, p_child) then
    raise exception 'No tienes acceso a estos cierres.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('month', month, 'closedAt', created_at,
      'closingCents', statement->'closingCents') order by month desc)
    from private.parent_child_closings where parent_store_id = p_parent and child_store_id = p_child
  ), '[]'::jsonb);
end;
$$;

create function public.get_parent_child_closing(p_parent uuid, p_child uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_view_parent_child_statement(p_parent, p_child) then
    raise exception 'No tienes acceso a este cierre.' using errcode = '42501';
  end if;
  return (
    select c.statement || jsonb_build_object('closedAt', c.created_at)
    from private.parent_child_closings c
    where c.parent_store_id = p_parent and c.child_store_id = p_child and c.month = p_month
  );
end;
$$;

revoke all on function public.save_parent_child_closing(uuid,uuid,date),
  public.list_parent_child_closings(uuid,uuid), public.get_parent_child_closing(uuid,uuid,date) from public, anon;
grant execute on function public.save_parent_child_closing(uuid,uuid,date),
  public.list_parent_child_closings(uuid,uuid), public.get_parent_child_closing(uuid,uuid,date) to authenticated;

commit;
