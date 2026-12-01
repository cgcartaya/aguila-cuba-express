create function public.valid_shipment_package_pieces(
  p_pieces jsonb, p_weight numeric, p_has_package boolean, p_products_only boolean, p_mode text
) returns boolean language plpgsql immutable set search_path = public, pg_temp as $$
declare
  piece jsonb;
  piece_id text;
  piece_weight numeric;
  total_weight numeric := 0;
  seen text[] := array[]::text[];
begin
  if jsonb_typeof(p_pieces) is distinct from 'array' then return false; end if;
  if p_pieces = '[]'::jsonb then return true; end if;
  if jsonb_array_length(p_pieces) > 20 or p_has_package is not true
    or p_products_only is true or p_mode is not distinct from 'fees_only' then return false; end if;

  for piece in select value from jsonb_array_elements(p_pieces) loop
    if jsonb_typeof(piece) is distinct from 'object'
      or jsonb_typeof(piece->'id') is distinct from 'string'
      or jsonb_typeof(piece->'weight_lb') is distinct from 'number'
      or jsonb_typeof(piece->'description') is distinct from 'string'
      or jsonb_typeof(piece->'hbl') is distinct from 'string' then return false; end if;
    piece_id := piece->>'id';
    piece_weight := (piece->>'weight_lb')::numeric;
    if piece_id !~ '^[a-f0-9]{8}$' or piece_id = any(seen)
      or piece_weight <= 0 or round(piece_weight, 2) <> piece_weight
      or length(btrim(piece->>'description')) not between 1 and 160
      or length(btrim(piece->>'hbl')) > 80 then return false; end if;
    seen := array_append(seen, piece_id);
    total_weight := total_weight + piece_weight;
  end loop;
  return p_weight is not distinct from total_weight;
end;
$$;

alter table public.shipments
  add column package_pieces jsonb not null default '[]'::jsonb,
  add constraint shipments_package_pieces_match_weight check (
    public.valid_shipment_package_pieces(package_pieces, weight_lb, contains_package, products_only, package_billing_mode)
  );

-- The existing RPC still allocates the order, trip and package numbers.
-- Confirm the pieces in the same transaction so a failure rolls back the new order.
create function public.create_numbered_shipment_with_pieces(
  p_store_id uuid, p_id text, p_tracking_code text, p_payload jsonb, p_use_remittance_rpc boolean
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  numbered jsonb;
  shipment jsonb;
begin
  if p_use_remittance_rpc then
    numbered := public.create_remittance_numbered_shipment(p_store_id, p_id, p_tracking_code, p_payload);
  else
    numbered := public.create_numbered_shipment(p_store_id, p_id, p_tracking_code, p_payload);
  end if;
  if numbered->>'id' is distinct from p_id then raise exception 'No se pudo numerar el envío.'; end if;

  update public.shipments s set package_pieces = p_payload->'package_pieces'
    where s.id = p_id and s.store_id = p_store_id
    returning to_jsonb(s) into shipment;
  if not found then raise exception 'No se pudieron guardar los bultos del envío.'; end if;
  return shipment;
end;
$$;

revoke all on function public.create_numbered_shipment_with_pieces(uuid,text,text,jsonb,boolean) from public, anon;
grant execute on function public.create_numbered_shipment_with_pieces(uuid,text,text,jsonb,boolean) to authenticated, service_role;
