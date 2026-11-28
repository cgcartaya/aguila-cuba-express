alter table public.luxury_service_folios
  add column document_details jsonb not null default '{}';

create table private.luxury_folio_document_links (
  folio_id uuid primary key references public.luxury_service_folios(id),
  token uuid unique not null default gen_random_uuid()
);
alter table private.luxury_folio_document_links enable row level security;

create function public.get_luxury_folio_document_link(p_store uuid, p_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  result uuid;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  if not exists (select 1 from public.luxury_service_folios
    where store_id = p_store and id = p_id and not is_test)
    then raise exception 'El folio operativo no existe.'; end if;
  insert into private.luxury_folio_document_links(folio_id) values (p_id) on conflict (folio_id) do nothing;
  select token into result from private.luxury_folio_document_links where folio_id = p_id;
  return result;
end;
$$;
revoke all on function public.get_luxury_folio_document_link(uuid,uuid) from public, anon;
grant execute on function public.get_luxury_folio_document_link(uuid,uuid) to authenticated;

-- Conserve the operator and customer contact from the day of issuance.
create function private.snapshot_luxury_folio_document()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  customer jsonb;
  operator_name text;
begin
  select to_jsonb(c) into customer from public.shipping_customers c
    where c.store_id = new.store_id and c.id = new.customer_id;
  select nullif(btrim(p.full_name), '') into operator_name from public.profiles p where p.id = new.created_by;
  new.document_details := jsonb_strip_nulls(jsonb_build_object(
    'attendedBy', operator_name, 'email', nullif(btrim(customer->>'email'), ''),
    'identification', case when length(btrim(customer->>'identity_document')) > 4
      then '•••• ' || right(btrim(customer->>'identity_document'), 4) end
  ));
  return new;
end;
$$;
revoke all on function private.snapshot_luxury_folio_document() from public, anon, authenticated;
create trigger snapshot_luxury_folio_document before insert on public.luxury_service_folios
  for each row execute function private.snapshot_luxury_folio_document();

alter table public.luxury_folio_events drop constraint luxury_folio_events_action_check,
  add constraint luxury_folio_events_action_check
  check (action in ('issued','edited','payment','cancelled','reopened','document_edited'));

create function public.update_luxury_folio_document(
  p_store uuid, p_id uuid, p_revision integer, p_details jsonb
)
returns public.luxury_service_folios language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  details jsonb;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a los folios de Luxury.'; end if;
  if jsonb_typeof(p_details) is distinct from 'object' then raise exception 'Los datos de la factura no son válidos.'; end if;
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
    'notes', nullif(left(btrim(p_details->>'notes'), 3000), ''),
    'terms', left(p_details->>'terms', 12000),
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
revoke all on function public.update_luxury_folio_document(uuid,uuid,integer,jsonb) from public, anon;
grant execute on function public.update_luxury_folio_document(uuid,uuid,integer,jsonb) to authenticated;

-- The server PDF route is the only public handler. Keep internal accounts and provider fields out of its payload.
create function public.read_luxury_folio_document(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'folio', f.folio, 'created_at', f.created_at, 'customer_name', f.customer_name,
    'sender_contact', f.sender_contact, 'recipient_contacts', f.recipient_contacts,
    'total_cents', f.total_cents, 'paid_cents', f.paid_cents, 'payment_control', f.payment_control,
    'cancelled_at', f.cancelled_at, 'document_details', f.document_details,
    'lines', coalesce((
      select jsonb_agg(line - array['providerId','providerName','productId','serviceId','groupId'] order by position)
      from jsonb_array_elements(f.lines) with ordinality as item(line, position)
    ), '[]'),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('publicMethod', payment->>'publicMethod',
        'receivedOn', payment->>'receivedOn', 'reference', payment->>'reference', 'cents', payment->'cents') order by position)
      from jsonb_array_elements(f.payments) with ordinality as item(payment, position)
    ), '[]')
  )
  from private.luxury_folio_document_links link
  join public.luxury_service_folios f on f.id = link.folio_id
  join public.stores s on s.id = f.store_id
  where link.token = p_token and not f.is_test and s.slug = 'luxury-travel-point' and s.is_active;
$$;
revoke all on function public.read_luxury_folio_document(uuid) from public, anon, authenticated;
grant execute on function public.read_luxury_folio_document(uuid) to service_role;
