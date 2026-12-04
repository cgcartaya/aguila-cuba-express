-- Envío de bultos de Facturación al sistema del proveedor (SolvedCargo / Cubapack).
--
-- La extensión de Chrome "Perla → SolvedCargo" llena el formulario de reserva del
-- proveedor con los datos de un bulto y devuelve el HAWB que el proveedor le asigna.
-- Aquí se guarda ese HAWB en el bulto y se expone el paquete de datos que la
-- extensión necesita (incluye cédula del destinatario y pasaporte del remitente,
-- que no están copiados en el folio).
begin;

alter table private.billing_folio_packages
  add column if not exists provider_hawb text check (provider_hawb is null or length(provider_hawb) between 1 and 60),
  add column if not exists provider_sent_at timestamptz;

create or replace function private.billing_folio_packages_json(p_folio uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'lineKey', p.line_key, 'shipmentNumber', p.shipment_number, 'pieceNumber', p.piece_number,
    'pieceCount', p.piece_count,
    'code', p.code, 'token', p.public_token, 'shipmentId', p.shipment_id,
    'trackingCode', s.tracking_code, 'status', s.status,
    'contents', p.contents, 'weightLb', p.weight_lb,
    'lengthIn', p.length_in, 'widthIn', p.width_in, 'heightIn', p.height_in,
    'printCount', p.print_count, 'lastPrintedAt', p.last_printed_at,
    'providerHawb', p.provider_hawb, 'providerSentAt', p.provider_sent_at
  ) order by p.shipment_number, p.piece_number), '[]')
  from (select b.*, count(*) over (partition by b.line_key) as piece_count
        from private.billing_folio_packages b where b.folio_id = p_folio) p
  left join public.shipments s on s.id = p.shipment_id;
$$;
revoke all on function private.billing_folio_packages_json(uuid) from public, anon, authenticated;

-- Datos de un bulto para la reserva en el proveedor.
create or replace function public.billing_folio_package_provider_payload(p_store uuid, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  pkg private.billing_folio_packages;
  invoice public.luxury_service_folios;
  line jsonb;
  recipient_id uuid;
  contact jsonb;
  rec public.shipping_recipients;
  cust public.shipping_customers;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  select * into pkg from private.billing_folio_packages where id = p_id and store_id = p_store;
  if not found then raise exception 'No se encontró el bulto.'; end if;
  select * into invoice from public.luxury_service_folios where id = pkg.folio_id and store_id = p_store;
  if invoice.cancelled_at is not null then raise exception 'El folio está cancelado.'; end if;

  select e.item into line from jsonb_array_elements(invoice.lines) with ordinality e(item, n)
    where coalesce(e.item->>'financeKey', 'line-' || e.n) = pkg.line_key limit 1;

  recipient_id := nullif(line->>'recipientId', '')::uuid;
  contact := coalesce(invoice.recipient_contacts -> (line->>'recipientId'), '{}'::jsonb);
  if recipient_id is not null then
    select * into rec from public.shipping_recipients where id = recipient_id and store_id = p_store;
  end if;
  if invoice.customer_id is not null then
    select * into cust from public.shipping_customers where id = invoice.customer_id and store_id = p_store;
  end if;

  return jsonb_build_object(
    'packageId', pkg.id,
    'folio', invoice.folio,
    'code', pkg.code,
    'pieceNumber', pkg.piece_number,
    'pieceCount', (select count(*) from private.billing_folio_packages b where b.folio_id = pkg.folio_id and b.line_key = pkg.line_key),
    'contents', pkg.contents,
    'weightLb', pkg.weight_lb,
    'lengthIn', pkg.length_in, 'widthIn', pkg.width_in, 'heightIn', pkg.height_in,
    'service', line->>'description',
    'providerHawb', pkg.provider_hawb,
    'sender', jsonb_build_object(
      'name', coalesce(nullif(invoice.sender_contact->>'name', ''), invoice.customer_name, cust.name),
      'phone', coalesce(nullif(invoice.sender_contact->>'phone', ''), cust.phone),
      'address', coalesce(nullif(invoice.sender_contact->>'address', ''), cust.address),
      'passport', cust.identity_document),
    'recipient', jsonb_build_object(
      'name', coalesce(nullif(contact->>'name', ''), rec.name, split_part(line->>'destination', ' · ', 1)),
      'phone', coalesce(nullif(contact->>'phone', ''), rec.phone),
      'address', coalesce(nullif(contact->>'address', ''), rec.address),
      'province', contact->>'province',
      'municipality', contact->>'municipality',
      'identityCard', rec.identity_card)
  );
end;
$$;
revoke all on function public.billing_folio_package_provider_payload(uuid, uuid) from public, anon;
grant execute on function public.billing_folio_package_provider_payload(uuid, uuid) to authenticated;

-- Guarda (o borra, con null) el HAWB que asignó el proveedor a un bulto.
create or replace function public.set_billing_folio_package_provider_hawb(p_store uuid, p_id uuid, p_hawb text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_folio uuid;
  v_hawb text := nullif(btrim(p_hawb), '');
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  update private.billing_folio_packages
    set provider_hawb = v_hawb,
        provider_sent_at = case when v_hawb is null then null else now() end,
        updated_at = now()
    where id = p_id and store_id = p_store
    returning folio_id into v_folio;
  if v_folio is null then raise exception 'No se encontró el bulto.'; end if;
  return private.billing_folio_packages_json(v_folio);
end;
$$;
revoke all on function public.set_billing_folio_package_provider_hawb(uuid, uuid, text) from public, anon;
grant execute on function public.set_billing_folio_package_provider_hawb(uuid, uuid, text) to authenticated;

commit;
