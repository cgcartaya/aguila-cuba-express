-- SolvedCargo: el paquete de datos incluye nombre y dirección por partes de remitente y destinatario.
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
  v_province text;
  v_municipality text;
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
  select name into v_province from public.shipping_provinces where id = rec.province_id;
  select name into v_municipality from public.shipping_municipalities where id = rec.municipality_id;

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
    'provider', line->>'providerName',
    'providerHawb', pkg.provider_hawb,
    'sender', jsonb_build_object(
      'name', coalesce(nullif(invoice.sender_contact->>'name', ''), invoice.customer_name, cust.name),
      'phone', coalesce(nullif(invoice.sender_contact->>'phone', ''), cust.phone),
      'address', coalesce(nullif(invoice.sender_contact->>'address', ''), cust.address),
      'email', cust.email,
      'birthDate', cust.birth_date,
      'passport', cust.identity_document,
      'nameParts', cust.name_parts),
    'recipient', jsonb_build_object(
      'name', coalesce(nullif(contact->>'name', ''), rec.name, split_part(line->>'destination', ' · ', 1)),
      'phone', coalesce(nullif(contact->>'phone', ''), rec.phone),
      'address', coalesce(nullif(contact->>'address', ''), rec.address),
      'province', coalesce(nullif(contact->>'province', ''), v_province),
      'municipality', coalesce(nullif(contact->>'municipality', ''), v_municipality),
      'identityCard', rec.identity_card,
      'nameParts', rec.name_parts,
      'addressParts', rec.address_parts)
  );
end;
$$;
revoke all on function public.billing_folio_package_provider_payload(uuid, uuid) from public, anon;
grant execute on function public.billing_folio_package_provider_payload(uuid, uuid) to authenticated;
