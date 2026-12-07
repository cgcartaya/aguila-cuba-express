-- Factura impresa: cada envío muestra sus bultos (número, código y contenido).
--
-- 1) La envoltura/rapeo/caja NO es contenido del bulto: el contenido automático
--    ya no la toma, y los bultos que solo decían «1 × ENVOLTURA» quedan sin
--    contenido para que la registradora escriba lo que lleva la caja.
-- 2) read_luxury_folio_document (PDF público) devuelve los bultos de cada
--    renglón de envío, con la posición del renglón (los renglones públicos no
--    llevan financeKey).
begin;

create function pg_temp.replace_sql(p_function regprocedure, p_before text, p_after text)
returns void language plpgsql as $$
declare
  definition text := pg_get_functiondef(p_function);
begin
  if p_before = '' or position(p_before in definition) = 0 then
    raise exception 'No se encontró el fragmento esperado de %', p_function;
  end if;
  if position(p_before in substr(definition, position(p_before in definition) + 1)) > 0 then
    raise exception 'El fragmento de % aparece más de una vez', p_function;
  end if;
  execute replace(definition, p_before, p_after);
end;
$$;

select pg_temp.replace_sql(
  'public.sync_billing_folio_packages(uuid,uuid)',
  $old$where item->>'groupId' = entry.line->>'groupId' and item->>'kind' in ('product','customs');$old$,
  $new$where item->>'groupId' = entry.line->>'groupId' and item->>'kind' in ('product','customs')
            and coalesce(item->>'packaging', '') <> 'true'
            and private.folio_packaging_label(regexp_replace(item->>'description', '^Aduana · ', '')) is null;$new$
);

drop function pg_temp.replace_sql(regprocedure, text, text);

-- Quita del contenido ya guardado las líneas que solo eran envoltura/rapeo/caja.
update private.billing_folio_packages p set updated_at = now(), contents = (
    select nullif(string_agg(part, E'\n' order by n), '')
    from regexp_split_to_table(p.contents, E'\n') with ordinality t(part, n)
    where private.folio_packaging_label(regexp_replace(part, '^\s*\d+(\.\d+)?\s*×\s*', '')) is null)
where p.contents is not null and exists (
  select 1 from regexp_split_to_table(p.contents, E'\n') part
  where private.folio_packaging_label(regexp_replace(part, '^\s*\d+(\.\d+)?\s*×\s*', '')) is not null);

create or replace function public.read_luxury_folio_document(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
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
        'code', b.code, 'contents', b.contents, 'weightLb', b.weight_lb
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
