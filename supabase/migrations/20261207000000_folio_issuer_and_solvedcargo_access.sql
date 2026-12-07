begin;

-- El token identifica al folio y a su tienda emisora. Solo service_role lee este documento.
do $$
declare
  definition text := pg_get_functiondef('public.read_luxury_folio_document(uuid)'::regprocedure);
  marker constant text := '''folio'', f.folio';
begin
  if position(marker in definition) = 0 then
    raise exception 'read_luxury_folio_document: no se encontró el folio';
  end if;
  execute replace(definition, marker, '''store_id'', f.store_id, ' || marker);
end;
$$;

create function private.can_use_folio_solvedcargo(p_store uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.stores s
    where s.id = p_store and s.is_active and (
      (s.parent_store_id is null and private.can_access_luxury_folios(s.id))
      or private.is_parent_staff(s.id)
    )
  );
$$;
revoke all on function private.can_use_folio_solvedcargo(uuid) from public, anon, authenticated;

create or replace function private.billing_folio_packages_json(p_folio uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'lineKey', p.line_key, 'shipmentNumber', p.shipment_number, 'pieceNumber', p.piece_number,
    'pieceCount', p.piece_count,
    'code', p.code, 'token', p.public_token, 'shipmentId', p.shipment_id,
    'trackingCode', s.tracking_code, 'status', s.status,
    'contents', p.contents, 'weightLb', p.weight_lb,
    'lengthIn', p.length_in, 'widthIn', p.width_in, 'heightIn', p.height_in,
    'printCount', p.print_count, 'lastPrintedAt', p.last_printed_at
  ) || case when private.can_use_folio_solvedcargo(p.store_id)
    then jsonb_build_object('providerHawb', p.provider_hawb, 'providerSentAt', p.provider_sent_at)
    else '{}'::jsonb end order by p.shipment_number, p.piece_number), '[]')
  from (select b.*, count(*) over (partition by b.line_key) as piece_count
        from private.billing_folio_packages b where b.folio_id = p_folio) p
  left join public.shipments s on s.id = p.shipment_id;
$$;
revoke all on function private.billing_folio_packages_json(uuid) from public, anon, authenticated;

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
  if not private.can_use_folio_solvedcargo(p_store) then
    raise exception 'No tienes acceso a SolvedCargo para esta agencia.' using errcode = '42501';
  end if;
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

create or replace function public.set_billing_folio_package_provider_hawb(p_store uuid, p_id uuid, p_hawb text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_folio uuid;
  v_hawb text := nullif(btrim(p_hawb), '');
begin
  if not private.can_use_folio_solvedcargo(p_store) then
    raise exception 'No tienes acceso a SolvedCargo para esta agencia.' using errcode = '42501';
  end if;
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
