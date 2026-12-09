begin;

create function private.guard_folio_trip_reassignment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  settlement public.folio_supplier_settlements;
begin
  select s.* into settlement
  from public.folio_supplier_settlement_lines l
  join public.folio_supplier_settlements s on s.id = l.settlement_id and s.store_id = l.store_id
  where l.folio_id = old.id and l.store_id = old.store_id
  order by s.paid_on desc, s.id
  limit 1;
  if found then
    raise exception 'El folio % ya está en una liquidación de % del %. Referencia: %. Revisa esa liquidación antes de cambiar el viaje.',
      old.folio, settlement.provider_name, settlement.paid_on,
      coalesce(nullif(settlement.reference, ''), settlement.id::text);
  end if;

  if exists (
    select 1 from public.luxury_folio_supplier_payments p
    join lateral jsonb_array_elements(old.lines) l on l->>'financeKey' = p.line_key::text
    where p.folio_id = old.id and p.store_id = old.store_id and l->>'kind' = 'shipment'
  ) then
    raise exception 'El folio % tiene un pago a proveedor registrado para un envío. Revisa ese pago en Finanzas antes de cambiar el viaje.',
      old.folio;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_folio_trip_reassignment() from public, anon, authenticated;

-- Las escrituras de folios y de liquidaciones usan el mismo bloqueo por agencia.
create trigger guard_folio_trip_reassignment
before update of trip_id on public.luxury_service_folios
for each row when (old.trip_id is distinct from new.trip_id)
execute function private.guard_folio_trip_reassignment();

create function public.apply_checked_folio_supplier_settlement(
  p_store uuid, p_trip uuid, p_provider uuid, p_id uuid, p_expected_lines jsonb, p_expected_cents bigint,
  p_invoice_cents bigint, p_on date, p_method text, p_reference text, p_note_reason text, p_account uuid
)
returns public.folio_supplier_settlements language plpgsql security definer set search_path = '' as $$
declare
  saved public.folio_supplier_settlements;
  current_lines jsonb;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));

  select * into saved from public.folio_supplier_settlements where id = p_id and store_id = p_store;
  if found then return saved; end if;

  select coalesce(jsonb_object_agg(l->>'lineKey', jsonb_build_array(l->'targetCents', l->'paidCents')), '{}'::jsonb)
    into current_lines
    from jsonb_array_elements(private.folio_supplier_statement(p_store, p_trip, p_provider)->'lines') l;
  if current_lines is distinct from p_expected_lines then
    raise exception 'Los folios o pagos del viaje cambiaron. Vuelve a cargar el resumen antes de pagar.';
  end if;

  return public.apply_folio_supplier_settlement_from_account(p_store, p_trip, p_provider, p_id, p_expected_cents,
    p_invoice_cents, p_on, p_method, p_reference, p_note_reason, p_account);
end;
$$;
revoke all on function public.apply_checked_folio_supplier_settlement(uuid, uuid, uuid, uuid, jsonb, bigint, bigint, date, text, text, text, uuid) from public, anon;
grant execute on function public.apply_checked_folio_supplier_settlement(uuid, uuid, uuid, uuid, jsonb, bigint, bigint, date, text, text, text, uuid) to authenticated;

commit;
