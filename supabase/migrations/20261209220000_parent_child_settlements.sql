-- Cierre de cuenta entre la agencia principal y una agencia hija ("liquidación").
--
-- La principal cierra la cuenta hasta una fecha (normalmente el último día del mes). El cierre guarda
-- una foto: saldo anterior + facturas nuevas + ajustes − pagos = a pagar, con el desglose de bultos,
-- libras y servicios. Lo que no se paga pasa como saldo anterior al cierre siguiente.
--   * Facturas nuevas: las de la hija con fecha ≤ corte que no estaban en un cierre anterior
--     (incluye las cargadas con fecha atrasada).
--   * Ajustes: facturas de cierres anteriores que luego se editaron o anularon, y pagos anulados.
--   * Pagos: pagos válidos con fecha ≤ corte que no estaban en un cierre anterior.
-- La hija reporta sus pagos; la principal los confirma (se crea el pago) o los rechaza.
-- El estado de cuenta corrido existente no cambia.

create table if not exists private.parent_child_settlements (
  id uuid primary key default gen_random_uuid(),
  parent_store_id uuid not null references public.stores (id) on delete cascade,
  child_store_id uuid not null references public.stores (id) on delete cascade,
  period_from date,                       -- null en el primer cierre (todo el historial)
  period_until date not null,
  opening_cents bigint not null,
  charges_cents bigint not null,
  adjustments_cents bigint not null,
  payments_cents bigint not null,
  closing_cents bigint not null,
  due_on date,
  notes text,
  breakdown jsonb not null,
  closed_at timestamptz not null default now(),
  closed_by uuid,
  unique (parent_store_id, child_store_id, period_until)
);

create index if not exists parent_child_settlements_pair_idx
  on private.parent_child_settlements (parent_store_id, child_store_id, period_until desc);

create table if not exists private.parent_child_payment_reports (
  id uuid primary key,
  parent_store_id uuid not null references public.stores (id) on delete cascade,
  child_store_id uuid not null references public.stores (id) on delete cascade,
  settlement_id uuid references private.parent_child_settlements (id) on delete set null,
  cents bigint not null check (cents > 0),
  paid_on date not null,
  method text not null,
  reference text,
  notes text,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  reported_by uuid,
  reported_at timestamptz not null default now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text,
  payment_id uuid references private.parent_child_payments (id)
);

create index if not exists parent_child_payment_reports_pair_idx
  on private.parent_child_payment_reports (parent_store_id, child_store_id, reported_at desc);

alter table private.parent_child_settlements enable row level security;
alter table private.parent_child_payment_reports enable row level security;

-- ¿Puede la principal administrar la cuenta (cerrar, confirmar pagos)?
create or replace function private.can_manage_parent_child(p_parent uuid, p_child uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_store_owner_admin(p_parent)
    and private.is_store_parent_staff(p_parent)
    and exists (select 1 from public.stores c where c.id = p_child and c.parent_store_id = p_parent);
$$;

-- Último valor guardado de cada factura en los cierres anteriores de la pareja.
create or replace function private.settled_folio_values(p_parent uuid, p_child uuid)
returns table (folio_id uuid, cents bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (x.folio_id) x.folio_id, x.cents
  from (
    select (f->>'id')::uuid folio_id, (f->>'parentCents')::bigint cents, s.period_until, 1 ord
    from private.parent_child_settlements s, jsonb_array_elements(s.breakdown->'folios') f
    where s.parent_store_id = p_parent and s.child_store_id = p_child
    union all
    select (a->>'id')::uuid, (a->>'after')::bigint, s.period_until, 2
    from private.parent_child_settlements s, jsonb_array_elements(s.breakdown->'adjustments') a
    where s.parent_store_id = p_parent and s.child_store_id = p_child
  ) x
  order by x.folio_id, x.period_until desc, x.ord desc;
$$;

-- Pagos ya contados en algún cierre de la pareja.
create or replace function private.settled_payment_ids(p_parent uuid, p_child uuid)
returns table (payment_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select (p->>'id')::uuid
  from private.parent_child_settlements s, jsonb_array_elements(s.breakdown->'payments') p
  where s.parent_store_id = p_parent and s.child_store_id = p_child;
$$;

-- Calcula (sin guardar) el cierre hasta p_until. Lo usa la vista previa y el cierre definitivo.
create or replace function private.compute_parent_child_settlement(p_parent uuid, p_child uuid, p_until date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  previous private.parent_child_settlements;
  new_folios jsonb;
  adjustments jsonb;
  payments jsonb;
  voided jsonb;
  services jsonb;
  modes jsonb;
  opening bigint;
  charges bigint;
  adjust bigint;
  paid bigint;
begin
  select * into previous from private.parent_child_settlements
  where parent_store_id = p_parent and child_store_id = p_child
  order by period_until desc limit 1;

  if previous.id is not null and p_until <= previous.period_until then
    raise exception 'Ya hay un cierre hasta el %. Elige una fecha posterior.', to_char(previous.period_until, 'DD/MM/YYYY');
  end if;

  opening := coalesce(previous.closing_cents, 0);

  -- Facturas nuevas: fecha ≤ corte y nunca incluidas en un cierre.
  with settled as (select * from private.settled_folio_values(p_parent, p_child)),
  fresh as (
    select c.* from private.parent_child_charges(p_parent, p_child) c
    where c.issued_on <= p_until and not exists (select 1 from settled s where s.folio_id = c.folio_id)
  ),
  pkgs as (
    select r.folio_id, sum(r.packages) packages
    from private.folio_package_rows(array[p_child], null, p_until) r
    where r.folio_id in (select folio_id from fresh)
    group by r.folio_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.folio_id, 'folio', f.folio, 'issuedOn', f.issued_on, 'customer', f.customer_name,
      'totalCents', f.total_cents, 'parentCents', f.parent_cents, 'packages', coalesce(p.packages, 0)
    ) order by f.issued_on, f.folio), '[]'::jsonb)
  into new_folios
  from fresh f left join pkgs p on p.folio_id = f.folio_id;

  -- Ajustes: facturas de cierres anteriores cuyo valor cambió (editadas o anuladas → 0).
  with settled as (select * from private.settled_folio_values(p_parent, p_child)),
  live as (
    select f.id folio_id, f.folio::bigint folio, f.issued_on, f.customer_name,
      case when f.cancelled_at is null and not f.is_test
        then (select coalesce(sum((l->>'parentCents')::bigint), 0) from jsonb_array_elements(f.lines) l where l ? 'parentCents')
        else 0 end::bigint cents,
      f.cancelled_at is not null cancelled
    from public.luxury_service_folios f
    where f.store_id = p_child and f.id in (select folio_id from settled)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.folio_id, 'folio', l.folio, 'issuedOn', l.issued_on, 'customer', l.customer_name,
      'before', s.cents, 'after', l.cents, 'reason', case when l.cancelled then 'Anulada' else 'Editada' end
    ) order by l.folio), '[]'::jsonb)
  into adjustments
  from settled s join live l on l.folio_id = s.folio_id
  where l.cents <> s.cents;

  -- Pagos nuevos: válidos, fecha ≤ corte, no contados antes.
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'date', p.received_on, 'cents', p.cents, 'method', p.method, 'reference', p.reference
    ) order by p.received_on, p.created_at), '[]'::jsonb)
  into payments
  from private.parent_child_payments p
  where p.parent_store_id = p_parent and p.child_store_id = p_child
    and p.voided_at is null and p.received_on <= p_until
    and p.id not in (select payment_id from private.settled_payment_ids(p_parent, p_child));

  -- Pagos contados antes y anulados después: vuelven a sumar como ajuste.
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'date', p.received_on, 'cents', p.cents, 'method', p.method, 'reason', p.void_reason
    ) order by p.received_on), '[]'::jsonb)
  into voided
  from private.parent_child_payments p
  where p.parent_store_id = p_parent and p.child_store_id = p_child
    and p.voided_at is not null
    and p.id in (select payment_id from private.settled_payment_ids(p_parent, p_child))
    and not exists (
      select 1 from private.parent_child_settlements s, jsonb_array_elements(s.breakdown->'voidedPayments') v
      where s.parent_store_id = p_parent and s.child_store_id = p_child and (v->>'id')::uuid = p.id
    );

  -- Desglose de servicios de las facturas nuevas: por concepto y precio de la principal.
  select coalesce(jsonb_agg(jsonb_build_object(
      'kind', kind, 'description', description, 'unit', unit, 'unitCents', unit_cents,
      'units', units, 'lines', lines, 'cents', cents
    ) order by case kind when 'shipment' then 1 when 'delivery' then 2 else 3 end, description, unit_cents), '[]'::jsonb)
  into services
  from (
    select l->>'kind' kind, coalesce(nullif(l->>'description', ''), 'Concepto') description,
      coalesce(l->>'unit', '') unit, nullif(l->>'parentUnitCents', '')::bigint unit_cents,
      sum(coalesce(nullif(l->>'units', '')::numeric, 1)) units, count(*) lines,
      sum((l->>'parentCents')::bigint) cents
    from public.luxury_service_folios f, jsonb_array_elements(f.lines) l
    where f.id in (select (x->>'id')::uuid from jsonb_array_elements(new_folios) x) and l ? 'parentCents'
    group by 1, 2, 3, 4
  ) g;

  -- Bultos y libras por modalidad de las facturas nuevas.
  select coalesce(jsonb_agg(jsonb_build_object('mode', mode, 'packages', packages, 'weightLb', weight_lb, 'folios', folios)
      order by case mode when 'sea' then 1 when 'air' then 2 else 3 end), '[]'::jsonb)
  into modes
  from (
    select r.mode, sum(r.packages) packages, sum(r.weight_lb) weight_lb, count(distinct r.folio_id) folios
    from private.folio_package_rows(array[p_child], null, p_until) r
    where r.folio_id in (select (x->>'id')::uuid from jsonb_array_elements(new_folios) x)
    group by r.mode
  ) m;

  charges := coalesce((select sum((x->>'parentCents')::bigint) from jsonb_array_elements(new_folios) x), 0);
  adjust := coalesce((select sum((x->>'after')::bigint - (x->>'before')::bigint) from jsonb_array_elements(adjustments) x), 0)
    + coalesce((select sum((x->>'cents')::bigint) from jsonb_array_elements(voided) x), 0);
  paid := coalesce((select sum((x->>'cents')::bigint) from jsonb_array_elements(payments) x), 0);

  return jsonb_build_object(
    'periodFrom', case when previous.id is null then null else previous.period_until + 1 end,
    'periodUntil', p_until,
    'openingCents', opening,
    'chargesCents', charges,
    'adjustmentsCents', adjust,
    'paymentsCents', paid,
    'closingCents', opening + charges + adjust - paid,
    'breakdown', jsonb_build_object(
      'folios', new_folios, 'adjustments', adjustments, 'payments', payments, 'voidedPayments', voided,
      'services', services, 'modes', modes,
      'packages', coalesce((select sum((x->>'packages')::bigint) from jsonb_array_elements(new_folios) x), 0)
    )
  );
end;
$$;

-- Estado de cada cierre: lo pagado después (FIFO) y lo que queda.
create or replace function private.parent_child_settlement_rows(p_parent uuid, p_child uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select s.*, row_number() over (order by s.period_until desc) = 1 is_latest
    from private.parent_child_settlements s
    where s.parent_store_id = p_parent and s.child_store_id = p_child
  ),
  later as (
    -- Pagos válidos que no entraron en ese cierre ni en los anteriores.
    select s.id,
      coalesce((select sum(p.cents) from private.parent_child_payments p
        where p.parent_store_id = p_parent and p.child_store_id = p_child and p.voided_at is null
          and not exists (
            select 1 from private.parent_child_settlements o, jsonb_array_elements(o.breakdown->'payments') x
            where o.parent_store_id = p_parent and o.child_store_id = p_child
              and o.period_until <= s.period_until and (x->>'id')::uuid = p.id)), 0) paid_after
    from s
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'periodFrom', s.period_from, 'periodUntil', s.period_until, 'dueOn', s.due_on, 'notes', s.notes,
      'openingCents', s.opening_cents, 'chargesCents', s.charges_cents, 'adjustmentsCents', s.adjustments_cents,
      'paymentsCents', s.payments_cents, 'closingCents', s.closing_cents,
      'paidAfterCents', least(greatest(l.paid_after, 0), greatest(s.closing_cents, 0)),
      'remainingCents', greatest(s.closing_cents - l.paid_after, 0),
      'isLatest', s.is_latest,
      'status', case
        when s.closing_cents - l.paid_after <= 0 then 'paid'
        when not s.is_latest then 'carried'
        when s.due_on is not null and s.due_on < (now() at time zone 'America/New_York')::date then 'overdue'
        when l.paid_after > 0 then 'partial'
        else 'pending' end,
      'folios', jsonb_array_length(s.breakdown->'folios'),
      'packages', coalesce((s.breakdown->>'packages')::bigint, 0),
      'closedAt', s.closed_at
    ) order by s.period_until desc), '[]'::jsonb)
  from s join later l on l.id = s.id;
$$;

create or replace function private.parent_child_reports(p_parent uuid, p_child uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'cents', r.cents, 'paidOn', r.paid_on, 'method', r.method, 'reference', r.reference,
      'notes', r.notes, 'status', r.status, 'reportedAt', r.reported_at,
      'reportedBy', (select email from public.profiles where id = r.reported_by),
      'reviewedAt', r.reviewed_at, 'reviewNote', r.review_note, 'settlementId', r.settlement_id
    ) order by (r.status = 'pending') desc, r.reported_at desc), '[]'::jsonb)
  from private.parent_child_payment_reports r
  where r.parent_store_id = p_parent and r.child_store_id = p_child;
$$;

-- Resumen de cierres + pagos reportados (principal e hija).
create or replace function public.get_parent_child_settlements(p_parent uuid, p_child uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.can_view_parent_child_statement(p_parent, p_child) then
    raise exception 'No tienes acceso a esta cuenta.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'parentName', (select name from public.stores where id = p_parent),
    'childName', (select name from public.stores where id = p_child),
    'canManage', private.can_manage_parent_child(p_parent, p_child),
    'balanceCents', private.parent_child_balance(p_parent, p_child),
    'lastUntil', (select max(period_until) from private.parent_child_settlements where parent_store_id = p_parent and child_store_id = p_child),
    'settlements', private.parent_child_settlement_rows(p_parent, p_child),
    'reports', private.parent_child_reports(p_parent, p_child)
  );
end;
$$;

-- Detalle completo de un cierre (con desglose).
create or replace function public.get_parent_child_settlement(p_settlement uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s private.parent_child_settlements;
begin
  select * into s from private.parent_child_settlements where id = p_settlement;
  if s.id is null or not private.can_view_parent_child_statement(s.parent_store_id, s.child_store_id) then
    raise exception 'No tienes acceso a este cierre.' using errcode = '42501';
  end if;
  return (
    select r || jsonb_build_object(
      'parentName', (select name from public.stores where id = s.parent_store_id),
      'childName', (select name from public.stores where id = s.child_store_id),
      'breakdown', s.breakdown,
      'closedBy', (select email from public.profiles where id = s.closed_by))
    from jsonb_array_elements(private.parent_child_settlement_rows(s.parent_store_id, s.child_store_id)) r
    where (r->>'id')::uuid = s.id
  );
end;
$$;

-- Vista previa del cierre (sin guardar).
create or replace function public.preview_parent_child_settlement(p_parent uuid, p_child uuid, p_until date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.can_manage_parent_child(p_parent, p_child) then
    raise exception 'Solo el dueño o un administrador de la agencia principal cierra la cuenta.' using errcode = '42501';
  end if;
  if p_until is null or p_until > (now() at time zone 'America/New_York')::date then
    raise exception 'La fecha de corte no puede ser futura.';
  end if;
  return private.compute_parent_child_settlement(p_parent, p_child, p_until);
end;
$$;

-- Cierre definitivo.
create or replace function public.close_parent_child_settlement(
  p_parent uuid, p_child uuid, p_until date, p_due_on date default null, p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  calc jsonb;
  new_id uuid;
begin
  if not private.can_manage_parent_child(p_parent, p_child) then
    raise exception 'Solo el dueño o un administrador de la agencia principal cierra la cuenta.' using errcode = '42501';
  end if;
  if p_until is null or p_until > (now() at time zone 'America/New_York')::date then
    raise exception 'La fecha de corte no puede ser futura.';
  end if;
  if p_due_on is not null and p_due_on < p_until then
    raise exception 'La fecha límite de pago no puede ser anterior al corte.';
  end if;
  -- Un cierre a la vez por pareja.
  perform pg_advisory_xact_lock(hashtext('pcs:' || p_parent::text || ':' || p_child::text));

  calc := private.compute_parent_child_settlement(p_parent, p_child, p_until);

  insert into private.parent_child_settlements (
    parent_store_id, child_store_id, period_from, period_until, opening_cents, charges_cents,
    adjustments_cents, payments_cents, closing_cents, due_on, notes, breakdown, closed_by)
  values (
    p_parent, p_child, (calc->>'periodFrom')::date, p_until, (calc->>'openingCents')::bigint,
    (calc->>'chargesCents')::bigint, (calc->>'adjustmentsCents')::bigint, (calc->>'paymentsCents')::bigint,
    (calc->>'closingCents')::bigint, p_due_on, nullif(btrim(p_notes), ''), calc->'breakdown', auth.uid())
  returning id into new_id;

  return public.get_parent_child_settlement(new_id);
end;
$$;

-- Deshacer el último cierre (por si se cerró con un error).
create or replace function public.undo_last_parent_child_settlement(p_parent uuid, p_child uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_id uuid;
begin
  if not private.can_manage_parent_child(p_parent, p_child) then
    raise exception 'Solo el dueño o un administrador de la agencia principal puede deshacer un cierre.' using errcode = '42501';
  end if;
  select id into last_id from private.parent_child_settlements
  where parent_store_id = p_parent and child_store_id = p_child
  order by period_until desc limit 1;
  if last_id is null then raise exception 'No hay cierres para deshacer.'; end if;
  delete from private.parent_child_settlements where id = last_id;
  return public.get_parent_child_settlements(p_parent, p_child);
end;
$$;

-- La hija reporta un pago.
create or replace function public.report_parent_child_payment(
  p_child uuid, p_id uuid, p_cents bigint, p_paid_on date, p_method text,
  p_reference text default null, p_notes text default null, p_settlement uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent uuid;
begin
  select parent_store_id into parent from public.stores where id = p_child;
  if parent is null then raise exception 'Esta agencia no tiene agencia principal.'; end if;
  if not private.can_view_parent_child_statement(parent, p_child) or not coalesce(public.has_store_access(p_child), false) then
    raise exception 'No tienes acceso a esta cuenta.' using errcode = '42501';
  end if;
  if p_id is null then raise exception 'Identificador inválido.'; end if;
  if p_cents is null or p_cents < 1 then raise exception 'El importe debe ser mayor que $0.'; end if;
  if p_paid_on is null or p_paid_on > (now() at time zone 'America/New_York')::date then
    raise exception 'La fecha del pago no puede ser futura.';
  end if;
  if nullif(btrim(p_method), '') is null then raise exception 'Indica la forma de pago.'; end if;
  if p_settlement is not null and not exists (
    select 1 from private.parent_child_settlements where id = p_settlement and parent_store_id = parent and child_store_id = p_child
  ) then raise exception 'Ese cierre no es de tu agencia.'; end if;

  insert into private.parent_child_payment_reports (
    id, parent_store_id, child_store_id, settlement_id, cents, paid_on, method, reference, notes, reported_by)
  values (p_id, parent, p_child, p_settlement, p_cents, p_paid_on, btrim(p_method),
    nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''), auth.uid())
  on conflict (id) do nothing;

  return public.get_parent_child_settlements(parent, p_child);
end;
$$;

-- La principal confirma (crea el pago) o rechaza un pago reportado.
create or replace function public.review_parent_child_payment_report(
  p_parent uuid, p_report uuid, p_confirm boolean, p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r private.parent_child_payment_reports;
  child_name text;
begin
  select * into r from private.parent_child_payment_reports where id = p_report and parent_store_id = p_parent for update;
  if r.id is null then raise exception 'El pago reportado no existe.'; end if;
  if not private.can_manage_parent_child(p_parent, r.child_store_id) then
    raise exception 'Solo el dueño o un administrador de la agencia principal confirma pagos.' using errcode = '42501';
  end if;
  if r.status <> 'pending' then raise exception 'Ese pago ya fue revisado.'; end if;

  if p_confirm then
    select name into child_name from public.stores where id = r.child_store_id;
    insert into private.parent_child_payments (id, parent_store_id, child_store_id, cents, received_on, method, reference, notes, created_by)
    values (r.id, p_parent, r.child_store_id, r.cents, r.paid_on, r.method, r.reference,
      concat_ws(' · ', 'Reportado por ' || child_name, r.notes, nullif(btrim(p_note), '')), auth.uid());
    update private.parent_child_payment_reports
      set status = 'confirmed', reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), ''), payment_id = r.id
      where id = r.id;
  else
    if nullif(btrim(p_note), '') is null then raise exception 'Indica por qué rechazas el pago.'; end if;
    update private.parent_child_payment_reports
      set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = btrim(p_note)
      where id = r.id;
  end if;

  return public.get_parent_child_settlements(p_parent, r.child_store_id);
end;
$$;

-- Pagos reportados pendientes por agencia hija (para avisar a la principal).
create or replace function public.get_pending_child_payment_reports(p_parent uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_store_parent_staff(p_parent) then
    raise exception 'No tienes acceso a esta agencia.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(child_store_id, n)
    from (select child_store_id, count(*) n from private.parent_child_payment_reports
          where parent_store_id = p_parent and status = 'pending' group by child_store_id) x
  ), '{}'::jsonb);
end;
$$;

revoke all on function public.get_parent_child_settlements(uuid, uuid) from public, anon;
revoke all on function public.get_parent_child_settlement(uuid) from public, anon;
revoke all on function public.preview_parent_child_settlement(uuid, uuid, date) from public, anon;
revoke all on function public.close_parent_child_settlement(uuid, uuid, date, date, text) from public, anon;
revoke all on function public.undo_last_parent_child_settlement(uuid, uuid) from public, anon;
revoke all on function public.report_parent_child_payment(uuid, uuid, bigint, date, text, text, text, uuid) from public, anon;
revoke all on function public.review_parent_child_payment_report(uuid, uuid, boolean, text) from public, anon;
revoke all on function public.get_pending_child_payment_reports(uuid) from public, anon;

grant execute on function public.get_parent_child_settlements(uuid, uuid) to authenticated;
grant execute on function public.get_parent_child_settlement(uuid) to authenticated;
grant execute on function public.preview_parent_child_settlement(uuid, uuid, date) to authenticated;
grant execute on function public.close_parent_child_settlement(uuid, uuid, date, date, text) to authenticated;
grant execute on function public.undo_last_parent_child_settlement(uuid, uuid) to authenticated;
grant execute on function public.report_parent_child_payment(uuid, uuid, bigint, date, text, text, text, uuid) to authenticated;
grant execute on function public.review_parent_child_payment_report(uuid, uuid, boolean, text) to authenticated;
grant execute on function public.get_pending_child_payment_reports(uuid) to authenticated;
