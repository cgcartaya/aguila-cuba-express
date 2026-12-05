-- Fase 5 · Estado de cuenta entre la agencia principal y cada agencia hija.
--   Cargos: la parte de la principal de cada factura de la hija (parentCents de sus renglones),
--           por fecha de emisión; no cuentan las de prueba ni las anuladas.
--   Abonos: los pagos que la principal registra como recibidos de la hija (se pueden anular con motivo).
--   Saldo:  cargos − abonos. Lo ven las dos agencias; solo la principal registra o anula pagos.
begin;

create table if not exists private.parent_child_payments (
  id uuid primary key,
  parent_store_id uuid not null references public.stores(id) on delete cascade,
  child_store_id uuid not null references public.stores(id) on delete cascade,
  cents bigint not null check (cents between 1 and 100000000),
  received_on date not null,
  method text not null check (length(btrim(method)) between 1 and 80),
  reference text check (reference is null or length(reference) <= 120),
  notes text check (notes is null or length(notes) <= 500),
  created_by uuid,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (void_reason is null or length(btrim(void_reason)) between 1 and 300)
);
create index if not exists parent_child_payments_pair on private.parent_child_payments (parent_store_id, child_store_id, received_on);

-- Parte de la principal por factura de la hija (cargos del estado de cuenta).
create or replace function private.parent_child_charges(p_parent uuid, p_child uuid)
returns table (folio_id uuid, folio bigint, issued_on date, customer_name text, total_cents bigint, parent_cents bigint)
language sql stable security definer set search_path='' as $$
  select f.id, f.folio::bigint, f.issued_on, f.customer_name, f.total_cents::bigint,
    (select coalesce(sum((l->>'parentCents')::bigint), 0) from jsonb_array_elements(f.lines) l where l ? 'parentCents')::bigint
  from public.luxury_service_folios f
  join public.stores c on c.id = f.store_id and c.parent_store_id = p_parent
  where f.store_id = p_child and not f.is_test and f.cancelled_at is null
    and exists (select 1 from jsonb_array_elements(f.lines) l where l ? 'parentCents');
$$;
revoke all on function private.parent_child_charges(uuid, uuid) from public, anon, authenticated;

create or replace function private.parent_child_balance(p_parent uuid, p_child uuid)
returns bigint language sql stable security definer set search_path='' as $$
  select coalesce((select sum(parent_cents) from private.parent_child_charges(p_parent, p_child)), 0)::bigint
    - coalesce((select sum(cents) from private.parent_child_payments
        where parent_store_id = p_parent and child_store_id = p_child and voided_at is null), 0)::bigint;
$$;
revoke all on function private.parent_child_balance(uuid, uuid) from public, anon, authenticated;

-- La principal (su personal) o la propia hija (sus miembros) pueden ver el estado de cuenta.
create or replace function private.can_view_parent_child_statement(p_parent uuid, p_child uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.stores c where c.id = p_child and c.parent_store_id = p_parent)
    and (private.is_store_parent_staff(p_parent) or coalesce(public.has_store_access(p_child), false));
$$;
revoke all on function private.can_view_parent_child_statement(uuid, uuid) from public, anon, authenticated;

create or replace function public.get_parent_child_statement(p_parent uuid, p_child uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  opening bigint := 0;
begin
  if not private.can_view_parent_child_statement(p_parent, p_child) then
    raise exception 'No tienes acceso a este estado de cuenta.' using errcode = '42501';
  end if;
  if p_from is not null then
    opening := coalesce((select sum(parent_cents) from private.parent_child_charges(p_parent, p_child) where issued_on < p_from), 0)
      - coalesce((select sum(cents) from private.parent_child_payments where parent_store_id = p_parent and child_store_id = p_child
          and voided_at is null and received_on < p_from), 0);
  end if;
  return jsonb_build_object(
    'parentName', (select name from public.stores where id = p_parent),
    'childName', (select name from public.stores where id = p_child),
    'canRecord', private.is_store_owner_admin(p_parent) and private.is_store_parent_staff(p_parent),
    'openingCents', opening,
    'balanceCents', private.parent_child_balance(p_parent, p_child),
    'chargesCents', coalesce((select sum(parent_cents) from private.parent_child_charges(p_parent, p_child)
      where (p_from is null or issued_on >= p_from) and (p_until is null or issued_on <= p_until)), 0),
    'paymentsCents', coalesce((select sum(cents) from private.parent_child_payments where parent_store_id = p_parent and child_store_id = p_child
      and voided_at is null and (p_from is null or received_on >= p_from) and (p_until is null or received_on <= p_until)), 0),
    'movements', coalesce((select jsonb_agg(m order by m->>'date', m->>'kind' desc, m->>'sort') from (
        select jsonb_build_object('kind', 'charge', 'date', issued_on, 'sort', lpad(folio::text, 12, '0'), 'folioId', folio_id, 'folio', folio,
          'customer', customer_name, 'totalCents', total_cents, 'cents', parent_cents) m
        from private.parent_child_charges(p_parent, p_child)
        where (p_from is null or issued_on >= p_from) and (p_until is null or issued_on <= p_until)
        union all
        select jsonb_build_object('kind', 'payment', 'date', received_on, 'sort', created_at::text, 'id', id, 'cents', cents,
          'method', method, 'reference', reference, 'notes', notes, 'voided', voided_at is not null, 'voidReason', void_reason)
        from private.parent_child_payments
        where parent_store_id = p_parent and child_store_id = p_child
          and (p_from is null or received_on >= p_from) and (p_until is null or received_on <= p_until)
      ) movements), '[]'::jsonb)
  );
end;
$$;

create or replace function public.record_parent_child_payment(p_parent uuid, p_child uuid, p_id uuid, p_cents bigint,
  p_received_on date, p_method text, p_reference text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not (private.is_store_owner_admin(p_parent) and private.is_store_parent_staff(p_parent)) then
    raise exception 'Solo el dueño o un administrador de la agencia principal registra pagos.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.stores where id = p_child and parent_store_id = p_parent) then
    raise exception 'Esa agencia no es hija de tu agencia.';
  end if;
  if p_id is null then raise exception 'Identificador de pago inválido.'; end if;
  if p_cents is null or p_cents < 1 then raise exception 'El importe debe ser mayor que $0.'; end if;
  if p_received_on is null or p_received_on > (now() at time zone 'America/New_York')::date then
    raise exception 'La fecha del pago no puede ser futura.';
  end if;
  if nullif(btrim(p_method), '') is null then raise exception 'Indica la forma de pago.'; end if;
  insert into private.parent_child_payments (id, parent_store_id, child_store_id, cents, received_on, method, reference, notes, created_by)
    values (p_id, p_parent, p_child, p_cents, p_received_on, btrim(p_method), nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''), auth.uid())
    on conflict (id) do nothing;
  return public.get_parent_child_statement(p_parent, p_child);
end;
$$;

create or replace function public.void_parent_child_payment(p_parent uuid, p_payment uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  payment private.parent_child_payments;
begin
  if not (private.is_store_owner_admin(p_parent) and private.is_store_parent_staff(p_parent)) then
    raise exception 'Solo el dueño o un administrador de la agencia principal anula pagos.' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'Indica el motivo de la anulación.'; end if;
  update private.parent_child_payments set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason)
    where id = p_payment and parent_store_id = p_parent and voided_at is null
    returning * into payment;
  if not found then raise exception 'El pago no existe o ya está anulado.'; end if;
  return public.get_parent_child_statement(p_parent, payment.child_store_id);
end;
$$;

-- La hija: a qué agencia principal pertenece (para abrir su estado de cuenta).
create or replace function public.get_my_parent_statement(p_child uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  parent uuid;
begin
  if not coalesce(public.has_store_access(p_child), false) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  select parent_store_id into parent from public.stores where id = p_child;
  if parent is null then return jsonb_build_object('linked', false); end if;
  return public.get_parent_child_statement(parent, p_child, p_from, p_until) || jsonb_build_object('linked', true, 'parentId', parent);
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.get_parent_child_statement(uuid, uuid, date, date)',
    'public.record_parent_child_payment(uuid, uuid, uuid, bigint, date, text, text, text)',
    'public.void_parent_child_payment(uuid, uuid, text)',
    'public.get_my_parent_statement(uuid, date, date)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

-- Saldo pendiente de cada agencia en el panel de Agencias hijas.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.get_child_agencies_summary(uuid, date, date)'::regprocedure);
  def := replace(def, $r$        'defaultUnitCostUsd', l.default_unit_cost_usd,$r$,
    $r$        'defaultUnitCostUsd', l.default_unit_cost_usd,
        'balanceCents', private.parent_child_balance(p_parent, c.id),$r$);
  if position('balanceCents' in def) = 0 then raise exception 'No se pudo actualizar get_child_agencies_summary'; end if;
  execute def;
end $$;

commit;
