-- Registro de acciones del super admin dentro de las tiendas.
--   * 'enter': a qué tienda entró y cuándo (lo llama el panel con log_super_admin_store_entry).
--   * 'insert' / 'update' / 'delete': qué creó, editó o borró, en qué tabla y qué registro.
-- Solo se registra cuando quien escribe es un super admin activo; para el resto de usuarios el
-- trigger sale de inmediato tras una consulta por clave primaria a profiles.

create table if not exists public.super_admin_audit (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor_id uuid not null,
  actor_email text,
  action text not null check (action in ('enter', 'insert', 'update', 'delete')),
  store_id uuid,
  table_name text,
  record_id text,
  changed_columns text[]
);

create index if not exists super_admin_audit_created_idx on public.super_admin_audit (created_at desc);
create index if not exists super_admin_audit_store_idx on public.super_admin_audit (store_id, created_at desc);

alter table public.super_admin_audit enable row level security;

drop policy if exists super_admin_audit_read on public.super_admin_audit;
create policy super_admin_audit_read on public.super_admin_audit
  for select to authenticated
  using ((select public.is_super_admin()));

revoke insert, update, delete on public.super_admin_audit from anon, authenticated;

-- Entrada a una tienda (llamada desde el botón Entrar y el selector de tienda).
create or replace function public.log_super_admin_store_entry(p_store uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  select p.email into v_email
  from public.profiles p
  where p.id = auth.uid() and p.active and p.role = 'super_admin';

  if not found then
    return;
  end if;

  insert into public.super_admin_audit (actor_id, actor_email, action, store_id)
  values (auth.uid(), v_email, 'enter', p_store);
end;
$$;

revoke all on function public.log_super_admin_store_entry(uuid) from public, anon;
grant execute on function public.log_super_admin_store_entry(uuid) to authenticated;

-- Trigger genérico de cambios.
create or replace function private.audit_super_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_new jsonb;
  v_old jsonb;
  v_row jsonb;
  v_changed text[];
  v_store uuid;
begin
  if v_uid is null then
    return null;
  end if;

  select p.email into v_email
  from public.profiles p
  where p.id = v_uid and p.active and p.role = 'super_admin';

  if not found then
    return null;
  end if;

  v_new := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row := coalesce(v_new, v_old);

  if tg_op = 'UPDATE' then
    select array_agg(key order by key) into v_changed
    from jsonb_each(v_new) n
    where key not in ('updated_at')
      and n.value is distinct from v_old -> key;

    if v_changed is null then
      return null;
    end if;
  end if;

  begin
    v_store := case when tg_table_name = 'stores' then (v_row ->> 'id')::uuid
                    else (v_row ->> 'store_id')::uuid end;
  exception when others then
    v_store := null;
  end;

  insert into public.super_admin_audit (actor_id, actor_email, action, store_id, table_name, record_id, changed_columns)
  values (v_uid, v_email, lower(tg_op), v_store, tg_table_name, v_row ->> 'id', v_changed);

  return null;
end;
$$;

-- Se instala en todas las tablas con store_id (más stores), salvo registros/eventos de alto volumen.
do $$
declare
  t text;
begin
  for t in
    select c.table_name
    from information_schema.columns c
    join information_schema.tables tb
      on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and c.column_name = 'store_id'
      and c.table_name not in (
        'super_admin_audit', 'analytics_events', 'site_visits', 'platform_activity',
        'shipment_events', 'shipment_tracking_events', 'luxury_folio_events', 'luxury_account_events',
        'luxury_operating_expense_events', 'lym_order_events', 'saas_billing_events', 'shareapp_events',
        'checkout_abandonment', 'procedure_audit', 'square_connection_audit', 'square_oauth_states',
        'driver_portal_sessions', 'remittance_notification_reads', 'alvarez_remittance_notifications',
        'shared_carts', 'clover_payment_sessions', 'square_payment_sessions', 'shipment_payment_sessions'
      )
    union
    select 'stores'
  loop
    execute format('drop trigger if exists zz_super_admin_audit on public.%I', t);
    execute format(
      'create trigger zz_super_admin_audit after insert or update or delete on public.%I '
      || 'for each row execute function private.audit_super_admin_change()',
      t
    );
  end loop;
end $$;
