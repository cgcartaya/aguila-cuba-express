alter table public.luxury_service_folios
  alter column folio drop identity,
  drop constraint luxury_service_folios_folio_key,
  add column is_test boolean not null default true,
  add column revision integer not null default 0,
  add column cancelled_at timestamptz,
  add column reopened_at timestamptz;

alter table public.luxury_service_folios alter column is_test set default false;
create unique index luxury_folios_operational_number
  on public.luxury_service_folios (store_id, folio) where not is_test;

create table private.luxury_folio_sequences (
  store_id uuid primary key references public.stores(id),
  next_number bigint not null check (next_number between 1 and 1000000000)
);

create table private.luxury_folio_months (
  store_id uuid references public.stores(id),
  month date,
  closed_at timestamptz not null default clock_timestamp(),
  closed_by uuid not null,
  primary key (store_id, month)
);

create table public.luxury_folio_events (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id),
  folio_id uuid not null references public.luxury_service_folios(id),
  action text not null check (action in ('issued','edited','payment','cancelled','reopened')),
  actor uuid not null,
  occurred_at timestamptz not null default clock_timestamp(),
  detail jsonb not null default '{}'
);
alter table public.luxury_folio_events enable row level security;
revoke all on public.luxury_folio_events from public, anon, authenticated;
grant select on public.luxury_folio_events to authenticated;
create policy luxury_folio_events_read on public.luxury_folio_events
  for select to authenticated using (private.can_access_luxury_folios(store_id));
create index luxury_folio_events_history on public.luxury_folio_events (store_id, folio_id, id desc);

create function private.can_manage_luxury_folios(p_store uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.can_access_luxury_folios(p_store) and exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.active
    and (p.role = 'super_admin' or exists (
      select 1 from public.store_users u where u.store_id = p_store and u.user_id = p.id
        and u.active and u.role::text in ('OWNER','ADMIN')
    ))
  );
$$;

create function public.luxury_folio_settings(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  return jsonb_build_object(
    'nextNumber', (select next_number from private.luxury_folio_sequences where store_id = p_store),
    'canManage', private.can_manage_luxury_folios(p_store),
    'closedMonths', coalesce((select jsonb_object_agg(month, closed_at)
      from private.luxury_folio_months where store_id = p_store), '{}')
  );
end;
$$;

create function public.manage_luxury_folio_settings(p_store uuid, p_next bigint, p_month date)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  if p_next is not null and p_month is null then
    if p_next not between 1 and 999999999 or p_next <= coalesce((
      select max(folio) from public.luxury_service_folios where store_id = p_store and not is_test
    ), 0) then raise exception 'El próximo folio debe superar todos los folios emitidos.'; end if;
    insert into private.luxury_folio_sequences(store_id, next_number) values (p_store, p_next)
    on conflict (store_id) do update set next_number = excluded.next_number;
  elsif p_month is not null and p_next is null then
    if p_month <> date_trunc('month', p_month)::date or
      p_month >= date_trunc('month', now() at time zone 'America/New_York')::date
    then raise exception 'Selecciona un mes anterior al mes actual.'; end if;
    insert into private.luxury_folio_months(store_id, month, closed_by)
      values (p_store, p_month, auth.uid())
    on conflict (store_id, month) do update set closed_at = excluded.closed_at, closed_by = excluded.closed_by;
  else raise exception 'Selecciona una operación.';
  end if;
  return public.luxury_folio_settings(p_store);
end;
$$;

create function private.luxury_folio_closed(p_invoice public.luxury_service_folios)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from private.luxury_folio_months m
    where m.store_id = p_invoice.store_id
      and m.month = date_trunc('month', p_invoice.created_at at time zone 'America/New_York')::date
      and (p_invoice.reopened_at is null or p_invoice.reopened_at <= m.closed_at)
  );
$$;

create function private.luxury_folio_payment(p_store uuid, p_payment jsonb, p_issue_date date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  entry public.luxury_folio_options;
  amount numeric := (p_payment->>'cents')::numeric;
  received_on date := (p_payment->>'receivedOn')::date;
  payment_id uuid := (p_payment->>'id')::uuid;
  public_method text := p_payment->>'publicMethod';
begin
  if payment_id is null or amount is null or amount not between 1 and 10000000000 or amount <> trunc(amount)
    then raise exception 'El importe del pago no es válido.'; end if;
  if received_on is null or received_on < p_issue_date or received_on > (now() at time zone 'America/New_York')::date
    then raise exception 'La fecha del pago debe estar entre la emisión y hoy.'; end if;
  if exists (select 1 from private.luxury_folio_months
    where store_id = p_store and month = date_trunc('month', received_on)::date)
    then raise exception 'La fecha del pago pertenece a un mes cerrado.'; end if;
  select * into entry from public.luxury_folio_options where id = (p_payment->>'methodId')::uuid
    and store_id = p_store and kind = 'method' and active;
  if not found then raise exception 'Selecciona una cuenta o forma de pago activa.'; end if;
  if public_method is null or public_method not in
    ('Cash','Cash App','Zelle','Crédito o débito','Cheque','Money order','Transferencia bancaria')
    then raise exception 'Selecciona la forma de pago que verá el cliente.'; end if;
  return jsonb_build_object('id', payment_id, 'methodId', entry.id, 'methodName', entry.name,
    'publicMethod', public_method, 'cents', amount, 'receivedOn', received_on,
    'reference', left(btrim(p_payment->>'reference'), 120));
end;
$$;

create function public.update_luxury_folio_status(
  p_store uuid, p_id uuid, p_revision integer, p_action text, p_reason text
)
returns public.luxury_service_folios language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  reason text := btrim(p_reason);
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  if p_action is null or p_action not in ('cancelled','reopened') or reason is null or length(reason) not between 1 and 500
    then raise exception 'Indica el motivo del cambio.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_id for update;
  if not found or invoice.is_test then raise exception 'El folio operativo no existe.'; end if;
  if invoice.cancelled_at is not null or invoice.revision is distinct from p_revision
    then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;
  if p_action = 'reopened' and not private.luxury_folio_closed(invoice)
    then raise exception 'El folio no está cerrado.'; end if;
  if p_action = 'cancelled' and private.luxury_folio_closed(invoice)
    then raise exception 'Reabre el folio antes de cancelarlo.'; end if;
  update public.luxury_service_folios set
    cancelled_at = case when p_action = 'cancelled' then clock_timestamp() else cancelled_at end,
    reopened_at = case when p_action = 'reopened' then clock_timestamp() else reopened_at end,
    revision = revision + 1
    where id = p_id returning * into invoice;
  insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
    values (p_store, p_id, p_action, auth.uid(), jsonb_build_object('reason', reason));
  return invoice;
end;
$$;

create function public.add_luxury_folio_payment(p_store uuid, p_id uuid, p_payment jsonb)
returns public.luxury_service_folios language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  payment jsonb;
  previous_payment jsonb;
  amount bigint;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_id for update;
  if not found or invoice.is_test then raise exception 'El folio operativo no existe.'; end if;
  select p into previous_payment from jsonb_array_elements(invoice.payments) p where p->>'id' = p_payment->>'id';
  if found then
    if previous_payment @> jsonb_build_object(
      'methodId', p_payment->>'methodId', 'publicMethod', p_payment->>'publicMethod',
      'receivedOn', p_payment->>'receivedOn', 'cents', (p_payment->>'cents')::numeric,
      'reference', left(btrim(p_payment->>'reference'), 120)
    ) then return invoice; end if;
    raise exception 'Este abono ya se registró con otros datos. Vuelve a abrir el folio.';
  end if;
  if invoice.cancelled_at is not null or private.luxury_folio_closed(invoice)
    then raise exception 'El folio debe estar abierto para registrar pagos.'; end if;
  payment := private.luxury_folio_payment(p_store, p_payment, (invoice.created_at at time zone 'America/New_York')::date);
  amount := (payment->>'cents')::bigint;
  if amount > invoice.total_cents - invoice.paid_cents then raise exception 'El pago supera el saldo pendiente.'; end if;
  update public.luxury_service_folios set payments = payments || jsonb_build_array(payment),
    paid_cents = paid_cents + amount, payment_control = true, revision = revision + 1
    where id = p_id returning * into invoice;
  insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
    values (p_store, p_id, 'payment', auth.uid(), payment);
  return invoice;
end;
$$;

revoke execute on function private.can_manage_luxury_folios(uuid),
  private.luxury_folio_closed(public.luxury_service_folios),
  private.luxury_folio_payment(uuid,jsonb,date) from public, anon, authenticated;
revoke execute on function public.luxury_folio_settings(uuid),
  public.manage_luxury_folio_settings(uuid,bigint,date),
  public.update_luxury_folio_status(uuid,uuid,integer,text,text),
  public.add_luxury_folio_payment(uuid,uuid,jsonb) from public, anon;
grant execute on function public.luxury_folio_settings(uuid),
  public.manage_luxury_folio_settings(uuid,bigint,date),
  public.update_luxury_folio_status(uuid,uuid,integer,text,text),
  public.add_luxury_folio_payment(uuid,uuid,jsonb) to authenticated;

create function public.write_luxury_service_folio(
  p_id uuid, p_store uuid, p_customer uuid, p_trip uuid, p_lines jsonb, p_total_cents bigint, p_payments jsonb, p_number bigint, p_revision integer
)
returns public.luxury_service_folios language plpgsql security definer set search_path='' as $$
declare
  saved public.luxury_service_folios;
  customer_name text;
  recipient public.shipping_recipients;
  service public.shipping_service_types;
  rate public.shipping_rates;
  product public.physical_store_products;
  line jsonb;
  entry public.luxury_folio_options;
  provider_name text;
  payment jsonb;
  payment_snapshot jsonb := '[]';
  paid bigint := 0;
  issue_date date := (now() at time zone 'America/New_York')::date;
  suggested_number bigint;
  folio_number bigint;
  existing_index integer;
  previous_line jsonb;
  used_indexes integer[] := '{}';
  previous_detail jsonb;
  canonical jsonb := '[]';
  units numeric;
  price numeric;
  cents bigint;
  total bigint := 0;
  description text;
  unit text;
  destination text;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  if p_id is null then raise exception 'Identificador de solicitud inválido.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into saved from public.luxury_service_folios where id = p_id and store_id = p_store for update;
  if p_revision is null then
    if found then return saved; end if;
    select s.next_number into suggested_number from private.luxury_folio_sequences s where s.store_id = p_store;
    if not found then raise exception 'Un administrador debe configurar el primer folio operativo.'; end if;
    folio_number := coalesce(p_number, suggested_number);
    if folio_number not between 1 and 999999999 then raise exception 'El número de folio no es válido.'; end if;
    if exists (select 1 from public.luxury_service_folios
      where store_id = p_store and not is_test and folio = folio_number)
      then raise exception 'Ese número de folio ya está en uso.'; end if;
    if exists (select 1 from private.luxury_folio_months where store_id = p_store
      and month = date_trunc('month', issue_date)::date)
      then raise exception 'El mes de emisión está cerrado.'; end if;
    select c.name into customer_name from public.shipping_customers c
      where c.id = p_customer and c.store_id = p_store and c.is_active;
    if not found then raise exception 'Selecciona un cliente activo de Luxury.'; end if;
  else
    if not found or saved.is_test or saved.cancelled_at is not null or private.luxury_folio_closed(saved)
      then raise exception 'Solo puedes editar un folio operativo abierto.'; end if;
    if saved.revision <> p_revision then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;
    if p_customer is distinct from saved.customer_id or p_number is not null or p_payments is distinct from '[]'::jsonb
      then raise exception 'El cliente, número y pagos se conservan al editar los conceptos.'; end if;
    customer_name := saved.customer_name;
    paid := saved.paid_cents;
    previous_detail := jsonb_build_object('lines', saved.lines, 'totalCents', saved.total_cents, 'tripId', saved.trip_id);
  end if;
  if p_trip is not null and (p_revision is null or p_trip is distinct from saved.trip_id) and not exists (select 1 from public.shipping_trips t
    where t.id = p_trip and t.store_id = p_store and t.deleted_at is null) then
    raise exception 'El viaje no pertenece a Luxury o ya no está disponible.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'Añade al menos un concepto.'; end if;
  if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'Añade entre 1 y 100 conceptos.'; end if;

  for line in select value from jsonb_array_elements(p_lines) loop
    destination := null;
    provider_name := null;
    existing_index := (line->>'existingIndex')::integer;
    previous_line := null;
    if existing_index is not null then
      if p_revision is null or existing_index < 0 or existing_index = any(used_indexes)
        then raise exception 'El concepto anterior no es válido.'; end if;
      previous_line := saved.lines->existing_index;
      if previous_line is null then raise exception 'El concepto anterior no existe.'; end if;
      used_indexes := array_append(used_indexes, existing_index);
    end if;
    if previous_line is not null and nullif(line->>'providerId','') is not distinct from previous_line->>'providerId' then
      provider_name := previous_line->>'providerName';
    elsif nullif(line->>'providerId','') is not null then
      select * into entry from public.luxury_folio_options where id=(line->>'providerId')::uuid
        and store_id=p_store and kind='provider' and active;
      if not found then raise exception 'El proveedor ya no está disponible.'; end if;
      provider_name := entry.name;
    end if;
    if previous_line is not null then
      total := total + (previous_line->>'cents')::bigint;
      canonical := canonical || jsonb_build_array(previous_line || jsonb_build_object(
        'providerId', nullif(line->>'providerId',''), 'providerName', provider_name));
      continue;
    end if;
    if line->>'recipientId' is not null or line->>'kind' in ('shipment','customs') then
      select r.* into recipient from public.shipping_recipients r
      where r.id = (line->>'recipientId')::uuid and r.store_id = p_store and r.is_active
        and exists (select 1 from public.shipping_customer_recipients link
          where link.customer_id = p_customer and link.recipient_id = r.id and link.store_id = p_store and link.is_active);
      if not found then raise exception 'El destinatario debe estar asociado al cliente.'; end if;
      destination := concat_ws(' · ', recipient.name, nullif(recipient.address, ''));
    end if;
    if line->>'kind' = 'shipment' then
      select * into service from public.shipping_service_types
        where id = (line->>'serviceId')::uuid and store_id = p_store and is_active and code like 'luxury-%';
      if not found then raise exception 'La modalidad ya no está disponible.'; end if;
      select * into rate from public.shipping_rates
        where store_id = p_store and service_type_id = service.id and is_active
          and scope_type = 'country' and country_id = recipient.country_id
        order by priority, id limit 1;
      if not found then raise exception 'No hay tarifa para este destino.'; end if;
      units := (line->>'units')::numeric;
      if units is null or units not between 0.01 and 100000 or units <> round(units, 2)
        or (service.billing_mode = 'fixed' and units <> trunc(units)) then raise exception 'Cantidad inválida.'; end if;
      price := case when service.billing_mode = 'fixed' then rate.fixed_fee else rate.rate_per_lb end;
      unit := case when service.billing_mode = 'fixed' then 'caja' else 'lb' end;
      description := service.name;
    elsif line->>'kind' = 'product' then
      select p.* into product from public.physical_store_products p
        where id = (line->>'productId')::uuid and store_id = p_store and p.is_active and p.price is not null;
      if not found then raise exception 'El producto de la tienda física ya no está disponible.'; end if;
      units := (line->>'units')::numeric;
      if units is null or units not between 1 and 999 or units <> trunc(units) then raise exception 'Cantidad de producto inválida.'; end if;
      price := product.price;
      unit := 'unidad';
      description := product.name;
    elsif line->>'kind' = 'customs' then
      units := 1;
      unit := 'cargo';
      price := (line->>'unitPrice')::numeric;
      description := nullif(btrim(line->>'notes'), '');
      if description is null or length(description) > 160 then raise exception 'Especifica el duradero o artículo del cargo aduanal.'; end if;
      description := 'Aduana · ' || description;
    elsif line->>'kind' in ('passport', 'remittance', 'other') then
      units := 1;
      unit := 'servicio';
      price := (line->>'unitPrice')::numeric;
      description := concat_ws(' · ', case line->>'kind'
        when 'passport' then 'Pasaporte' when 'remittance' then 'Remesa registrada en otro sistema'
        else null end, nullif(btrim(line->>'notes'), ''));
      if length(description) not between 1 and 250 then raise exception 'Indica un concepto de hasta 250 caracteres.'; end if;
    else raise exception 'Tipo de concepto inválido.';
    end if;
    if price is null or price not between (case when line->>'kind' = 'product' then 0 else 0.01 end) and 1000000 or price <> round(price, 2) then raise exception 'Importe inválido.'; end if;
    cents := round(units * price * 100);
    if cents < 1 and line->>'kind' <> 'product' then raise exception 'El importe del renglón debe ser de al menos un centavo.'; end if;
    total := total + cents;
    canonical := canonical || jsonb_build_array(jsonb_build_object(
      'kind', line->>'kind', 'description', description, 'destination', destination,
      'providerId', nullif(line->>'providerId',''), 'providerName', provider_name,
      'productId', line->>'productId', 'groupId', line->>'groupId',
      'recipientId', line->>'recipientId', 'serviceId', line->>'serviceId',
      'units', units, 'unit', unit, 'unitPrice', price, 'cents', cents));
  end loop;
  if total is distinct from p_total_cents then raise exception 'El total cambió. Revisa los precios antes de guardar.'; end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' then raise exception 'Pagos inválidos.'; end if;
  if jsonb_array_length(p_payments)>30 then raise exception 'Máximo 30 pagos por folio.'; end if;
  for payment in select value from jsonb_array_elements(p_payments) loop
    payment := private.luxury_folio_payment(p_store, payment, issue_date);
    if payment_snapshot @> jsonb_build_array(jsonb_build_object('id', payment->>'id'))
      then raise exception 'Hay un pago duplicado.'; end if;
    paid := paid + (payment->>'cents')::bigint;
    payment_snapshot := payment_snapshot || jsonb_build_array(payment);
  end loop;
  if paid > total then raise exception 'Los pagos superan el total de la factura.'; end if;
  if p_revision is null then
    insert into public.luxury_service_folios
      (id, store_id, folio, customer_id, customer_name, trip_id, lines, total_cents, created_by, payments, paid_cents, payment_control)
      values (p_id, p_store, folio_number, p_customer, customer_name, p_trip, canonical, total, auth.uid(), payment_snapshot, paid, true)
      returning * into saved;
    update private.luxury_folio_sequences set next_number = greatest(next_number, folio_number + 1) where store_id = p_store;
    insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
      values (p_store, p_id, 'issued', auth.uid(), jsonb_build_object('totalCents', total, 'payments', payment_snapshot));
  else
    update public.luxury_service_folios set
      trip_id = p_trip, lines = canonical, total_cents = total, revision = revision + 1
      where store_id = p_store and id = p_id returning * into saved;
    insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
      values (p_store, p_id, 'edited', auth.uid(), jsonb_build_object('before', previous_detail, 'after',
        jsonb_build_object('lines', canonical, 'totalCents', total, 'tripId', p_trip)));
  end if;
  return saved;
end;
$$;

revoke execute on function public.save_luxury_service_folio_with_payments(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb),
  public.save_luxury_service_folio(uuid,uuid,uuid,uuid,jsonb,bigint) from public, anon, authenticated;
revoke execute on function public.write_luxury_service_folio(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer)
  from public, anon;
grant execute on function public.write_luxury_service_folio(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer)
  to authenticated;

-- Keep the original contact snapshots when editing existing lines.
create function private.refresh_luxury_folio_recipients()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.recipient_contacts := old.recipient_contacts || coalesce((
    select jsonb_object_agg(r.id::text, jsonb_build_object('phone', r.phone))
    from public.shipping_recipients r where r.store_id = new.store_id
      and not (old.recipient_contacts ? r.id::text)
      and exists (select 1 from jsonb_array_elements(new.lines) line where line->>'recipientId' = r.id::text)
  ), '{}');
  return new;
end;
$$;
revoke execute on function private.refresh_luxury_folio_recipients() from public, anon, authenticated;
create trigger refresh_luxury_folio_recipients before update of lines on public.luxury_service_folios
  for each row execute function private.refresh_luxury_folio_recipients();

create or replace function public.get_luxury_folio_statistics(
  p_store uuid, p_from date default null, p_until date default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with folios as materialized (
    select f.* from public.luxury_service_folios f
    where f.store_id = p_store and not f.is_test and f.cancelled_at is null
      and (p_from is null or f.created_at >= (p_from::timestamp at time zone 'America/New_York'))
      and (p_until is null or f.created_at < ((p_until + 1)::timestamp at time zone 'America/New_York'))
  ),
  services as (
    select case when line->>'kind' = 'shipment' then coalesce(nullif(line->>'description',''), 'shipment') else line->>'kind' end as label, count(*) as count, sum((line->>'cents')::bigint) as cents
    from folios cross join lateral jsonb_array_elements(lines) line
    group by 1
  ),
  methods as (
    select coalesce(nullif(payment->>'methodName',''), 'Sin nombre') as label,
      count(*) as count, sum((payment->>'cents')::bigint) as cents
    from folios cross join lateral jsonb_array_elements(payments) payment
    group by 1
  ),
  debts as (
    select customer_name as label, count(*) as count, sum(total_cents - paid_cents) as cents
    from folios where payment_control and total_cents > paid_cents
    group by customer_id, customer_name
    order by cents desc, customer_name limit 10
  ),
  monthly as (
    select to_char(created_at at time zone 'America/New_York','YYYY-MM') as label,
      count(*) as count, sum(paid_cents) as cents
    from folios where payment_control
    group by 1 order by 1 desc limit 12
  )
  select jsonb_build_object(
    'count', count(*),
    'billed', coalesce(sum(total_cents),0),
    'paid', coalesce(sum(paid_cents) filter (where payment_control),0),
    'due', coalesce(sum(total_cents - paid_cents) filter (where payment_control),0),
    'openCount', count(*) filter (where payment_control and total_cents > paid_cents),
    'unrecordedCount', count(*) filter (where not payment_control),
    'unrecorded', coalesce(sum(total_cents) filter (where not payment_control),0),
    'services', coalesce((select jsonb_agg(to_jsonb(services) order by cents desc, label) from services),'[]'),
    'methods', coalesce((select jsonb_agg(to_jsonb(methods) order by cents desc, label) from methods),'[]'),
    'debts', coalesce((select jsonb_agg(to_jsonb(debts) order by cents desc, label) from debts),'[]'),
    'monthly', coalesce((select jsonb_agg(to_jsonb(monthly) order by label desc) from monthly),'[]')
  ) from folios;
$$;
revoke all on function public.get_luxury_folio_statistics(uuid,date,date) from public, anon;
grant execute on function public.get_luxury_folio_statistics(uuid,date,date) to authenticated;
