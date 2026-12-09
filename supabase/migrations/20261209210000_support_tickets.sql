-- Soporte dentro del panel: las agencias piden ayuda y el super admin responde desde el SaaS.

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  created_by uuid not null default auth.uid(),
  created_by_email text,
  subject text not null check (char_length(subject) between 3 and 150),
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  last_from text not null default 'store' check (last_from in ('store', 'platform')),
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists support_tickets_store_idx on public.support_tickets (store_id, last_message_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, last_message_at desc);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  author_id uuid not null default auth.uid(),
  author_email text,
  from_platform boolean not null default false,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists support_messages_ticket_idx on public.support_messages (ticket_id, created_at);

alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;

-- Tickets: la tienda ve y crea los suyos; solo el super admin cambia el estado.
drop policy if exists support_tickets_read on public.support_tickets;
create policy support_tickets_read on public.support_tickets
  for select to authenticated
  using (public.has_store_access(store_id));

drop policy if exists support_tickets_create on public.support_tickets;
create policy support_tickets_create on public.support_tickets
  for insert to authenticated
  with check (public.has_store_access(store_id) and created_by = (select auth.uid()) and status = 'open');

drop policy if exists support_tickets_super_admin_update on public.support_tickets;
create policy support_tickets_super_admin_update on public.support_tickets
  for update to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

drop policy if exists support_tickets_super_admin_delete on public.support_tickets;
create policy support_tickets_super_admin_delete on public.support_tickets
  for delete to authenticated
  using ((select public.is_super_admin()));

-- Mensajes: quien ve el ticket ve la conversación y puede escribir; "from_platform" solo lo usa el super admin.
drop policy if exists support_messages_read on public.support_messages;
create policy support_messages_read on public.support_messages
  for select to authenticated
  using (exists (
    select 1 from public.support_tickets t
    where t.id = ticket_id and public.has_store_access(t.store_id)
  ));

drop policy if exists support_messages_create on public.support_messages;
create policy support_messages_create on public.support_messages
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and from_platform = (select public.is_super_admin())
    and exists (
      select 1 from public.support_tickets t
      where t.id = ticket_id and public.has_store_access(t.store_id)
    )
  );

grant select, insert, update, delete on public.support_tickets to authenticated;
grant select, insert on public.support_messages to authenticated;

-- Correo del autor y estado del ticket se fijan en el servidor.
create or replace function private.support_fill_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'support_tickets' then
    new.created_by_email := (select p.email from public.profiles p where p.id = new.created_by);
  else
    new.author_email := (select p.email from public.profiles p where p.id = new.author_id);
  end if;
  return new;
end;
$$;

drop trigger if exists support_tickets_fill_email on public.support_tickets;
create trigger support_tickets_fill_email before insert on public.support_tickets
  for each row execute function private.support_fill_email();

drop trigger if exists support_messages_fill_email on public.support_messages;
create trigger support_messages_fill_email before insert on public.support_messages
  for each row execute function private.support_fill_email();

create or replace function private.support_after_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.support_tickets t
  set last_message_at = new.created_at,
      last_from = case when new.from_platform then 'platform' else 'store' end,
      -- Si la agencia vuelve a escribir en un ticket resuelto, se reabre.
      status = case when not new.from_platform and t.status = 'resolved' then 'open' else t.status end
  where t.id = new.ticket_id;
  return null;
end;
$$;

drop trigger if exists support_messages_after_insert on public.support_messages;
create trigger support_messages_after_insert after insert on public.support_messages
  for each row execute function private.support_after_message();
