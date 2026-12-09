-- Avisos del panel SaaS a las agencias: salen como franja dentro del admin de cada tienda.

create table if not exists public.platform_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 120),
  body text not null check (char_length(body) between 3 and 1000),
  tone text not null default 'info' check (tone in ('info', 'success', 'warning')),
  target_store_ids uuid[],               -- null = todas las tiendas
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists platform_announcements_live_idx
  on public.platform_announcements (active, starts_at desc);

create table if not exists public.platform_announcement_dismissals (
  announcement_id uuid not null references public.platform_announcements (id) on delete cascade,
  user_id uuid not null default auth.uid(),
  dismissed_at timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

alter table public.platform_announcements enable row level security;
alter table public.platform_announcement_dismissals enable row level security;

-- Super admin: todo.
drop policy if exists announcements_super_admin on public.platform_announcements;
create policy announcements_super_admin on public.platform_announcements
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

-- Usuarios de tienda: solo avisos vigentes dirigidos a una de sus tiendas (o a todas).
drop policy if exists announcements_store_read on public.platform_announcements;
create policy announcements_store_read on public.platform_announcements
  for select to authenticated
  using (
    active
    and starts_at <= now()
    and (ends_at is null or ends_at > now())
    and (
      target_store_ids is null
      or exists (
        select 1 from public.store_users su
        where su.user_id = (select auth.uid()) and su.active and su.store_id = any (target_store_ids)
      )
    )
  );

-- Cada usuario marca como leídos sus propios avisos.
drop policy if exists dismissals_own on public.platform_announcement_dismissals;
create policy dismissals_own on public.platform_announcement_dismissals
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- El super admin ve cuántos lo leyeron.
drop policy if exists dismissals_super_admin_read on public.platform_announcement_dismissals;
create policy dismissals_super_admin_read on public.platform_announcement_dismissals
  for select to authenticated
  using ((select public.is_super_admin()));

grant select, insert, update, delete on public.platform_announcements to authenticated;
grant select, insert, delete on public.platform_announcement_dismissals to authenticated;
