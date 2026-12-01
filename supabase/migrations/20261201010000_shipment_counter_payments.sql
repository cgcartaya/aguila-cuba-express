create table public.shipment_counter_payments (
  shipment_id text not null references public.shipments(id) on delete cascade,
  store_id uuid not null references public.stores(id),
  request_id uuid not null,
  amounts jsonb not null,
  recorded_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (shipment_id, request_id)
);

alter table public.shipment_counter_payments enable row level security;
revoke all on public.shipment_counter_payments from public, anon, authenticated;
grant select, insert on public.shipment_counter_payments to service_role;

create function public.record_shipment_counter_payment(
  p_store_id uuid, p_shipment_id text, p_request_id uuid, p_recorded_by uuid,
  p_expected_balance_cents bigint, p_amounts jsonb
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  shipment public.shipments%rowtype;
  previous_amounts jsonb;
  payment_cents bigint;
  balance_cents bigint;
begin
  if p_amounts is null or jsonb_typeof(p_amounts) <> 'object' then
    raise exception 'Distribución de pago inválida.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_amounts) line
    where line.key not in ('cash', 'zelle', 'external_card', 'other')
      or jsonb_typeof(line.value) <> 'number'
      or line.value::text !~ '^[1-9][0-9]{0,11}$'
  ) then
    raise exception 'Cada método requiere un importe positivo en centavos.' using errcode = '22023';
  end if;
  select coalesce(sum(line.value::bigint), 0) into payment_cents from jsonb_each_text(p_amounts) line;
  if payment_cents <= 0 then
    raise exception 'Indica al menos un importe recibido.' using errcode = '22023';
  end if;

  select * into shipment from public.shipments
    where id = p_shipment_id and store_id = p_store_id and deleted_at is null for update;
  if not found then raise exception 'Envío no encontrado.' using errcode = 'P0002'; end if;

  select amounts into previous_amounts from public.shipment_counter_payments
    where shipment_id = p_shipment_id and store_id = p_store_id and request_id = p_request_id;
  if found then
    if previous_amounts <> p_amounts then
      raise exception 'La solicitud ya se utilizó para otros importes.' using errcode = '22023';
    end if;
    return;
  end if;

  balance_cents := round(coalesce(shipment.balance_due, 0) * 100);
  if p_expected_balance_cents is distinct from balance_cents
    or balance_cents <> round((shipment.service_price - coalesce(shipment.amount_paid, 0)) * 100)
    or shipment.payment_status = 'paid' or payment_cents > balance_cents then
    raise exception 'El saldo cambió o el pago supera lo pendiente. Actualiza el envío.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.clover_payment_sessions s
    where s.store_id = p_store_id and s.target_type = 'shipment' and s.target_id = p_shipment_id
      and s.status in ('creating', 'pending', 'review') and (s.status = 'review' or s.expires_at > now())
  ) or exists (
    select 1 from public.shipment_payment_sessions s
    where s.store_id = p_store_id::text and s.shipment_id = p_shipment_id
      and s.status = 'pending' and s.created_at > now() - interval '24 hours'
  ) then
    raise exception 'Hay un cobro en línea pendiente. Verifica su estado antes de registrar este pago.' using errcode = '22023';
  end if;

  insert into public.shipment_counter_payments (shipment_id, store_id, request_id, amounts, recorded_by)
    values (p_shipment_id, p_store_id, p_request_id, p_amounts, p_recorded_by);

  update public.shipments
    set amount_paid = coalesce(shipment.amount_paid, 0) + payment_cents / 100.0,
        balance_due = (balance_cents - payment_cents) / 100.0,
        payment_status = case when balance_cents = payment_cents then 'paid' else 'partial' end,
        updated_at = now()
    where id = p_shipment_id and store_id = p_store_id;
end;
$$;

revoke all on function public.record_shipment_counter_payment(uuid,text,uuid,uuid,bigint,jsonb)
  from public, anon, authenticated;
grant execute on function public.record_shipment_counter_payment(uuid,text,uuid,uuid,bigint,jsonb)
  to service_role;

create function public.keep_shipment_counter_payment_total()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(new.amount_paid, 0) < coalesce(old.amount_paid, 0) and exists (
    select 1 from public.shipment_counter_payments p
    where p.shipment_id = old.id and p.store_id = old.store_id
  ) then
    raise exception 'El importe pagado incluye cobros registrados. No puede reducirse desde el envío.';
  end if;
  return new;
end;
$$;

revoke all on function public.keep_shipment_counter_payment_total() from public, anon, authenticated;
create trigger keep_shipment_counter_payment_total after update on public.shipments
  for each row execute function public.keep_shipment_counter_payment_total();

alter table public.shipment_payment_sessions add column expected_balance_cents bigint;

-- Serialize online checkout registration with counter payments on the same shipment.
create function public.verify_shipment_checkout_balance()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  shipment_key text;
  expected_cents bigint;
  actual_cents bigint;
begin
  if tg_table_name = 'clover_payment_sessions' then
    if new.target_type <> 'shipment' then return new; end if;
    shipment_key := new.target_id;
    expected_cents := new.base_cents;
  else
    shipment_key := new.shipment_id;
    expected_cents := new.expected_balance_cents;
    if expected_cents is null then return new; end if;
  end if;

  select round(balance_due * 100) into actual_cents from public.shipments
    where id = shipment_key and store_id = new.store_id::uuid and deleted_at is null
      and payment_status is distinct from 'paid' for update;
  if actual_cents is distinct from expected_cents then
    raise exception 'El saldo cambió antes de generar el cobro.' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.verify_shipment_checkout_balance() from public, anon, authenticated;
create trigger verify_shipment_stripe_checkout_balance before insert on public.shipment_payment_sessions
  for each row execute function public.verify_shipment_checkout_balance();
create trigger verify_shipment_clover_checkout_balance before insert on public.clover_payment_sessions
  for each row execute function public.verify_shipment_checkout_balance();
