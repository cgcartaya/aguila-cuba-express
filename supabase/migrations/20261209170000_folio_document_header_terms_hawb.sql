-- Factura (perfil standard): condiciones por defecto de la agencia, valor declarado por factura
-- y HAWB del proveedor de cada bulto en el documento público.
begin;

alter table public.billing_module_settings add column if not exists shipping_terms text
  check (shipping_terms is null or length(shipping_terms) <= 12000);

create or replace function public.set_billing_shipping_terms(p_store uuid, p_terms text)
returns void language plpgsql security definer set search_path='' as $$
declare terms text := nullif(btrim(p_terms), '');
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Facturación.'; end if;
  if length(terms) > 12000 then raise exception 'Las condiciones admiten hasta 12000 caracteres.'; end if;
  insert into public.billing_module_settings as b (store_id, profile, shipping_terms, updated_by)
    values (p_store, coalesce(private.billing_profile(p_store), 'standard'), terms, auth.uid())
    on conflict (store_id) do update set shipping_terms = excluded.shipping_terms,
      updated_at = now(), updated_by = auth.uid();
end $$;
revoke all on function public.set_billing_shipping_terms(uuid,text) from public, anon;
grant execute on function public.set_billing_shipping_terms(uuid,text) to authenticated;

create or replace function public.luxury_folio_settings(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  return jsonb_build_object(
    'profile', private.billing_profile(p_store),
    'createShipments', coalesce((select create_shipments from public.billing_module_settings where store_id = p_store), false),
    'remittanceNote', (select remittance_note from public.billing_module_settings where store_id = p_store),
    'shippingTerms', (select shipping_terms from public.billing_module_settings where store_id = p_store),
    'nextNumber', (select next_number from private.luxury_folio_sequences where store_id = p_store),
    'disabledServices', coalesce((select jsonb_agg(kind order by kind) from private.folio_disabled_services where store_id=p_store),'[]'),
    'canManage', private.can_manage_luxury_folios(p_store),
    'closedMonths', coalesce((select jsonb_object_agg(month, closed_at)
      from private.luxury_folio_months where store_id = p_store), '{}')
  );
end $$;

-- Al emitir una factura con envíos, copia las condiciones de la agencia (Luxury tiene las suyas en código).
create or replace function private.snapshot_folio_shipping_terms()
returns trigger language plpgsql security definer set search_path='' as $$
declare terms text;
begin
  if coalesce(new.document_details, '{}') ? 'terms' then return new; end if;
  if private.billing_profile(new.store_id) is distinct from 'standard' then return new; end if;
  if not exists (select 1 from jsonb_array_elements(new.lines) l where l->>'kind' = 'shipment') then return new; end if;
  select nullif(btrim(shipping_terms), '') into terms from public.billing_module_settings where store_id = new.store_id;
  if terms is not null then
    new.document_details := coalesce(new.document_details, '{}') || jsonb_build_object('terms', terms);
  end if;
  return new;
end $$;
revoke all on function private.snapshot_folio_shipping_terms() from public, anon, authenticated;
create trigger zz_snapshot_folio_shipping_terms before insert on public.luxury_service_folios
  for each row execute function private.snapshot_folio_shipping_terms();

-- Valor declarado editable en "Editar presentación y condiciones".
create or replace function public.update_luxury_folio_document(p_store uuid, p_id uuid, p_revision integer, p_details jsonb)
returns public.luxury_service_folios language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  details jsonb;
  declared numeric;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  if jsonb_typeof(p_details) is distinct from 'object' then raise exception 'Los datos de la factura no son válidos.'; end if;
  if nullif(btrim(p_details->>'declaredValue'), '') is not null then
    if btrim(p_details->>'declaredValue') !~ '^\d{1,7}(\.\d{1,2})?$' then raise exception 'El valor declarado no es válido.'; end if;
    declared := btrim(p_details->>'declaredValue')::numeric;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  select * into invoice from public.luxury_service_folios where store_id = p_store and id = p_id for update;
  if not found or invoice.is_test or invoice.cancelled_at is not null or private.luxury_folio_closed(invoice)
    then raise exception 'El folio debe estar abierto para editar su presentación.'; end if;
  if invoice.revision is distinct from p_revision then raise exception 'La factura cambió. Vuelve a abrirla desde el historial.'; end if;
  details := jsonb_strip_nulls(jsonb_build_object(
    'office', nullif(left(btrim(p_details->>'office'), 100), ''),
    'attendedBy', nullif(left(btrim(p_details->>'attendedBy'), 100), ''),
    'email', invoice.document_details->>'email',
    'identification', invoice.document_details->>'identification',
    'remittanceNote', invoice.document_details->>'remittanceNote',
    'notes', nullif(left(btrim(p_details->>'notes'), 3000), ''),
    'terms', left(p_details->>'terms', 12000),
    'declaredValue', case when declared > 0 then to_char(declared, 'FM9999990.00') end,
    'showTracking', (p_details->>'showTracking')::boolean,
    'showTiming', (p_details->>'showTiming')::boolean,
    'showRates', (p_details->>'showRates')::boolean,
    'showSignature', (p_details->>'showSignature')::boolean
  ));
  if details = invoice.document_details then return invoice; end if;
  insert into public.luxury_folio_events(store_id, folio_id, action, actor, detail)
    values (p_store, p_id, 'document_edited', auth.uid(),
      jsonb_build_object('before', invoice.document_details, 'after', details));
  update public.luxury_service_folios set document_details = details, revision = revision + 1
    where id = p_id returning * into invoice;
  return invoice;
end;
$$;

create or replace function public.read_luxury_folio_document(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $function$
  select jsonb_build_object(
    'agency', case when private.billing_profile(s.id)='standard' then 'wf-cago' end,
    'store_id', f.store_id, 'folio', f.folio, 'created_at', f.created_at, 'issued_on', f.issued_on, 'customer_due_on', f.customer_due_on, 'customer_name', f.customer_name,
    'sender_contact', f.sender_contact, 'recipient_contacts', f.recipient_contacts,
    'total_cents', f.total_cents, 'paid_cents', f.paid_cents, 'payment_control', f.payment_control,
    'cancelled_at', f.cancelled_at, 'document_details', f.document_details,
    'lines', coalesce((
      select jsonb_agg(line - array['providerId','providerName','productId','serviceId','groupId','financeKey','giftUnitCostCents'] order by position)
      from jsonb_array_elements(f.lines) with ordinality as item(line, position)
    ), '[]'),
    'packages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'line', item.position, 'pieceNumber', b.piece_number, 'pieceCount', b.piece_count,
        'code', b.code, 'contents', b.contents, 'weightLb', b.weight_lb, 'providerHawb', b.provider_hawb
      ) order by b.shipment_number, b.piece_number)
      from (select p.*, count(*) over (partition by p.line_key) as piece_count
            from private.billing_folio_packages p where p.folio_id = f.id) b
      join jsonb_array_elements(f.lines) with ordinality as item(line, position)
        on coalesce(item.line->>'financeKey', 'line-' || item.position) = b.line_key
    ), '[]'),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('publicMethod', payment->>'publicMethod',
        'receivedOn', payment->>'receivedOn', 'reference', payment->>'reference', 'cents', payment->'cents', 'kind', payment->>'kind') order by position)
      from jsonb_array_elements(f.payments) with ordinality as item(payment, position)
    ), '[]')
  )
  from private.luxury_folio_document_links link
  join public.luxury_service_folios f on f.id = link.folio_id
  join public.stores s on s.id = f.store_id
  where link.token = p_token and not f.is_test and private.billing_profile(s.id) is not null and s.is_active;
$function$;

commit;
