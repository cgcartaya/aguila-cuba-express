-- Corrección de la forma de pago de un pago a proveedor (general para todas las agencias con Facturación).
-- Cambia método, cuenta y referencia del pago existente: no crea pagos nuevos, no toca importe ni fecha,
-- no altera costos, saldos, cobros del cliente ni comisiones. Los movimientos de cuentas se derivan de
-- luxury_folio_supplier_payments.account_id (private.luxury_account_movements), así que la reclasificación
-- (p. ej. Efectivo → Zelle) ocurre en la misma transacción sin duplicar movimientos.
-- Si el pago salió de una liquidación de viaje, se corrige la liquidación completa (encabezado + todos sus pagos).

create table if not exists public.folio_supplier_payment_corrections (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  payment_id uuid not null,
  settlement_id uuid,
  folio_ids uuid[] not null default '{}',
  payment_ids uuid[] not null default '{}',
  cents bigint not null,
  paid_on date not null,
  before jsonb not null,
  after jsonb not null,
  reason text not null check (length(reason) between 3 and 300),
  actor uuid,
  occurred_at timestamptz not null default now()
);
create index if not exists folio_supplier_payment_corrections_store_idx
  on public.folio_supplier_payment_corrections (store_id, occurred_at desc);
create index if not exists folio_supplier_payment_corrections_payment_idx
  on public.folio_supplier_payment_corrections using gin (payment_ids);

alter table public.folio_supplier_payment_corrections enable row level security;
drop policy if exists folio_supplier_payment_corrections_read on public.folio_supplier_payment_corrections;
create policy folio_supplier_payment_corrections_read on public.folio_supplier_payment_corrections
  for select to authenticated using (private.can_manage_luxury_folios(store_id));
revoke all on public.folio_supplier_payment_corrections from anon;
grant select on public.folio_supplier_payment_corrections to authenticated;

alter table public.luxury_folio_events drop constraint if exists luxury_folio_events_action_check;
alter table public.luxury_folio_events add constraint luxury_folio_events_action_check check (action = any (array[
  'issued','edited','payment','refund','cancelled','reopened','document_edited','supplier_cost_changed',
  'payment_edited','supplier_changed','service_cancelled','supplier_payment_corrected']));

create or replace function public.correct_folio_supplier_payment(
  p_store uuid, p_payment uuid, p_request uuid, p_method text, p_account uuid, p_reference text, p_reason text
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  target public.luxury_folio_supplier_payments;
  settlement public.folio_supplier_settlements;
  previous public.folio_supplier_payment_corrections;
  trip_number text;
  reason_text text := nullif(left(btrim(p_reason), 300), '');
  reference_text text := nullif(left(btrim(p_reference), 120), '');
  stored_reference text;
  affected public.luxury_folio_supplier_payments[];
  item public.luxury_folio_supplier_payments;
  before_state jsonb;
  after_state jsonb;
  folios uuid[];
  ids uuid[];
  total bigint;
  folio uuid;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de la agencia.'; end if;
  if p_request is null or p_payment is null then raise exception 'La corrección requiere un identificador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));

  -- Reintento del mismo clic: no repite la corrección.
  select * into previous from public.folio_supplier_payment_corrections where id = p_request;
  if found then
    if previous.store_id <> p_store or previous.payment_id <> p_payment then raise exception 'El identificador ya corresponde a otra corrección.'; end if;
    return jsonb_build_object('id', previous.id, 'paymentIds', to_jsonb(previous.payment_ids), 'repeated', true);
  end if;

  if reason_text is null or length(reason_text) < 3 then raise exception 'Indica el motivo de la corrección.'; end if;

  select * into target from public.luxury_folio_supplier_payments where id = p_payment and store_id = p_store for update;
  if not found then raise exception 'El pago no existe en esta agencia.'; end if;

  if p_account is not null then perform private.luxury_account(p_store, p_account); end if;
  -- Valida el método permitido y que el período del pago (su fecha original) siga abierto.
  perform private.validate_luxury_cash_outflow(p_store, target.paid_on, target.cents, p_method);

  if target.settlement_id is not null then
    select * into settlement from public.folio_supplier_settlements
      where id = target.settlement_id and store_id = p_store for update;
    if not found then raise exception 'La liquidación del pago no existe.'; end if;
    select t.trip_number::text into trip_number from public.shipping_trips t where t.id = settlement.trip_id;
    select array_agg(p order by p.id) into affected from public.luxury_folio_supplier_payments p
      where p.settlement_id = settlement.id and p.store_id = p_store;
    perform 1 from public.luxury_folio_supplier_payments p where p.settlement_id = settlement.id for update;
    stored_reference := left(concat_ws(' · ', 'Liquidación viaje ' || coalesce(trip_number, ''), reference_text), 120);
  else
    affected := array[target];
    stored_reference := reference_text;
  end if;

  -- Ningún pago corregido puede estar en un folio de prueba o cancelado ni en un mes cerrado.
  foreach item in array affected loop
    if exists (select 1 from public.luxury_service_folios f where f.id = item.folio_id
        and (f.is_test or f.cancelled_at is not null)) then
      raise exception 'El pago pertenece a un folio cancelado o de prueba.';
    end if;
    perform private.validate_luxury_cash_outflow(p_store, item.paid_on, item.cents, p_method);
  end loop;

  select array_agg(distinct x.folio_id), array_agg(x.id order by x.id), sum(x.cents)
    into folios, ids, total from unnest(affected) x;

  before_state := jsonb_build_object('method', target.method, 'accountId', target.account_id,
    'accountName', (select o.name from public.luxury_folio_options o where o.id = target.account_id),
    'reference', coalesce(settlement.reference, target.reference));
  after_state := jsonb_build_object('method', p_method, 'accountId', p_account,
    'accountName', (select o.name from public.luxury_folio_options o where o.id = p_account),
    'reference', reference_text);

  if target.method is not distinct from p_method and target.account_id is not distinct from p_account
    and coalesce(settlement.reference, target.reference) is not distinct from reference_text then
    raise exception 'No hay cambios que guardar.';
  end if;

  -- Solo se reclasifica: mismo id, importe, fecha, costo y folio.
  update public.luxury_folio_supplier_payments set method = p_method, account_id = p_account, reference = stored_reference
    where store_id = p_store and id = any(ids);
  if settlement.id is not null then
    update public.folio_supplier_settlements set method = p_method, reference = reference_text
      where id = settlement.id;
  end if;

  insert into public.folio_supplier_payment_corrections
    (id, store_id, payment_id, settlement_id, folio_ids, payment_ids, cents, paid_on, before, after, reason, actor)
  values (p_request, p_store, p_payment, settlement.id, folios, ids, total, target.paid_on,
    before_state, after_state, reason_text, auth.uid());

  foreach folio in array folios loop
    insert into public.luxury_folio_events (store_id, folio_id, action, actor, detail)
    values (p_store, folio, 'supplier_payment_corrected', auth.uid(), jsonb_build_object(
      'correctionId', p_request, 'paymentId', p_payment, 'settlementId', settlement.id,
      'cents', total, 'paidOn', target.paid_on, 'before', before_state, 'after', after_state, 'reason', reason_text));
  end loop;

  return jsonb_build_object('id', p_request, 'paymentIds', to_jsonb(ids), 'settlementId', settlement.id, 'repeated', false);
end;
$function$;

revoke all on function public.correct_folio_supplier_payment(uuid, uuid, uuid, text, uuid, text, text) from public, anon;
grant execute on function public.correct_folio_supplier_payment(uuid, uuid, uuid, text, uuid, text, text) to authenticated;
