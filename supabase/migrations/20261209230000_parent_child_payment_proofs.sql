-- Comprobantes de los pagos que reporta una agencia hija (foto o PDF del Zelle, transferencia, recibo…).
-- Ruta: {principal}/{hija}/{reporte}/{archivo}. Los ven la principal y la hija; nadie más.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('agency-payment-proofs', 'agency-payment-proofs', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.payment_proof_path_ok(object_name text, p_upload boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := string_to_array(object_name, '/');
  parent uuid;
  child uuid;
begin
  if array_length(parts, 1) <> 4 or parts[4] = '' then return false; end if;
  begin
    parent := parts[1]::uuid;
    child := parts[2]::uuid;
    perform parts[3]::uuid;
  exception when others then
    return false;
  end;
  if not private.can_view_parent_child_statement(parent, child) then return false; end if;
  -- Subir: solo quien trabaja en la hija.
  return not p_upload or coalesce(public.has_store_access(child), false);
end;
$$;

drop policy if exists agency_payment_proofs_insert on storage.objects;
create policy agency_payment_proofs_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'agency-payment-proofs' and private.payment_proof_path_ok(name, true));

drop policy if exists agency_payment_proofs_read on storage.objects;
create policy agency_payment_proofs_read on storage.objects
  for select to authenticated
  using (bucket_id = 'agency-payment-proofs' and private.payment_proof_path_ok(name, false));

alter table private.parent_child_payment_reports add column if not exists proof_path text;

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
      'reviewedAt', r.reviewed_at, 'reviewNote', r.review_note, 'settlementId', r.settlement_id,
      'proofPath', r.proof_path
    ) order by (r.status = 'pending') desc, r.reported_at desc), '[]'::jsonb)
  from private.parent_child_payment_reports r
  where r.parent_store_id = p_parent and r.child_store_id = p_child;
$$;

-- Misma función con el comprobante opcional (reemplaza la versión sin comprobante).
drop function if exists public.report_parent_child_payment(uuid, uuid, bigint, date, text, text, text, uuid);

create or replace function public.report_parent_child_payment(
  p_child uuid, p_id uuid, p_cents bigint, p_paid_on date, p_method text,
  p_reference text default null, p_notes text default null, p_settlement uuid default null,
  p_proof_path text default null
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
  if p_proof_path is not null and (
    p_proof_path not like parent::text || '/' || p_child::text || '/' || p_id::text || '/%'
    or not exists (select 1 from storage.objects o where o.bucket_id = 'agency-payment-proofs' and o.name = p_proof_path)
  ) then raise exception 'El comprobante no se subió correctamente. Vuelve a adjuntarlo.'; end if;

  insert into private.parent_child_payment_reports (
    id, parent_store_id, child_store_id, settlement_id, cents, paid_on, method, reference, notes, reported_by, proof_path)
  values (p_id, parent, p_child, p_settlement, p_cents, p_paid_on, btrim(p_method),
    nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''), auth.uid(), p_proof_path)
  on conflict (id) do nothing;

  return public.get_parent_child_settlements(parent, p_child);
end;
$$;

revoke all on function public.report_parent_child_payment(uuid, uuid, bigint, date, text, text, text, uuid, text) from public, anon;
grant execute on function public.report_parent_child_payment(uuid, uuid, bigint, date, text, text, text, uuid, text) to authenticated;
