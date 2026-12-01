alter table public.shipping_settings add column sender_signature_enabled boolean not null default false;

create table public.shipment_sender_signatures (
  id uuid primary key default gen_random_uuid(),
  shipment_id text not null references public.shipments(id) on delete cascade,
  store_id uuid not null references public.stores(id),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  channel text not null check (channel in ('counter', 'link')),
  snapshot jsonb not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  revoked_at timestamptz,
  signed_at timestamptz,
  signer_name text,
  strokes jsonb,
  check ((signed_at is null and signer_name is null and strokes is null)
      or (signed_at is not null and signer_name is not null and strokes is not null and revoked_at is null))
);

create index shipment_sender_signatures_history
  on public.shipment_sender_signatures(store_id, shipment_id, created_at desc);
create unique index shipment_sender_signatures_open
  on public.shipment_sender_signatures(shipment_id) where signed_at is null and revoked_at is null;

alter table public.shipment_sender_signatures enable row level security;
revoke all on public.shipment_sender_signatures from public, anon, authenticated;
grant select, insert, update on public.shipment_sender_signatures to service_role;

-- The accepted version records the commercial details, independent of payment
-- or delivery status changes. Keep keys additive for future document versions.
create function public.shipment_sender_signature_snapshot(p_shipment public.shipments)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'version', 1,
    'statement', 'Confirmo que revisé los datos y los cargos de este envío y acepto el total indicado.',
    'agency', (select name from public.stores where id = p_shipment.store_id),
    'number', p_shipment.order_number,
    'tracking', p_shipment.tracking_code,
    'sender', p_shipment.sender_name,
    'recipient', p_shipment.recipient_name,
    'address', p_shipment.recipient_address,
    'destination', p_shipment.location,
    'service', p_shipment.service_type_name,
    'weight', p_shipment.weight_lb,
    'package_count', to_jsonb(p_shipment)->'package_quantity',
    'total', p_shipment.service_price,
    'notes', p_shipment.notes,
    'package_contents', p_shipment.package_contents,
    'pieces', coalesce(to_jsonb(p_shipment)->'package_pieces', '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object('name', item->>'name', 'quantity', item->'quantity',
                'unit_price', item->'unit_price') order by source, position)
      from (
        select 1 source, value item, ordinality position
        from jsonb_array_elements(coalesce(p_shipment.store_products, '[]'::jsonb)) with ordinality
        union all
        select 2 source, value item, ordinality position
        from jsonb_array_elements(coalesce(p_shipment.physical_products, '[]'::jsonb)) with ordinality
      ) products
    ), '[]'::jsonb),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'description', i.description, 'quantity', i.quantity, 'unit', i.unit,
        'unit_price', i.unit_price, 'total', i.total
      ) order by i.sort_order, i.id)
      from public.shipment_items i where i.shipment_id = p_shipment.id and i.store_id = p_shipment.store_id
    ), '[]'::jsonb)
  );
$$;

create function public.current_shipment_sender_signature(p_store uuid, p_shipment text)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select public.shipment_sender_signature_snapshot(s) from public.shipments s
    where s.id = p_shipment and s.store_id = p_store and s.deleted_at is null;
$$;

create function public.issue_shipment_sender_signature(
  p_store uuid, p_shipment text, p_user uuid, p_token_hash text, p_channel text
) returns timestamptz language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  shipment public.shipments%rowtype;
  version_snapshot jsonb;
  validity timestamptz;
begin
  select * into shipment from public.shipments where id = p_shipment and store_id = p_store
    and deleted_at is null for update;
  if not found then raise exception 'No se encontró el envío.' using errcode = 'P0002'; end if;

  if not exists (select 1 from public.shipping_settings where store_id = p_store and sender_signature_enabled) then
    raise exception 'La agencia tiene desactivada la firma del remitente.' using errcode = '22023';
  end if;
  version_snapshot := public.shipment_sender_signature_snapshot(shipment);
  if exists (
    select 1 from public.shipment_sender_signatures
    where shipment_id = p_shipment and store_id = p_store and signed_at is not null and snapshot = version_snapshot
  ) then raise exception 'Esta versión ya está firmada.' using errcode = '22023'; end if;

  update public.shipment_sender_signatures set revoked_at = now()
    where shipment_id = p_shipment and store_id = p_store and signed_at is null and revoked_at is null;
  insert into public.shipment_sender_signatures(shipment_id, store_id, token_hash, channel, snapshot, created_by)
    values(p_shipment, p_store, p_token_hash, p_channel, version_snapshot, p_user)
    returning expires_at into validity;
  return validity;
end;
$$;

create function public.use_shipment_sender_signature(
  p_token_hash text, p_name text default null, p_strokes jsonb default null
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  invitation public.shipment_sender_signatures%rowtype;
  shipment public.shipments%rowtype;
  signed_time timestamptz;
begin
  select * into invitation from public.shipment_sender_signatures where token_hash = p_token_hash;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  select * into shipment from public.shipments where id = invitation.shipment_id
    and store_id = invitation.store_id and deleted_at is null for update;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  select * into invitation from public.shipment_sender_signatures where token_hash = p_token_hash;
  if not found or invitation.revoked_at is not null then return jsonb_build_object('status', 'unavailable'); end if;
  if invitation.signed_at is not null then return jsonb_build_object('status', 'signed'); end if;
  if invitation.expires_at <= clock_timestamp() or not exists (
    select 1 from public.shipping_settings where store_id = invitation.store_id and sender_signature_enabled
  ) then return jsonb_build_object('status', 'unavailable'); end if;

  if invitation.snapshot <> public.shipment_sender_signature_snapshot(shipment) then
    update public.shipment_sender_signatures set revoked_at = now() where id = invitation.id;
    return jsonb_build_object('status', 'changed');
  end if;
  if p_name is null and p_strokes is null then
    return jsonb_build_object('status', 'pending', 'snapshot', invitation.snapshot);
  end if;
  if length(coalesce(btrim(p_name), '')) not between 2 and 120 or jsonb_typeof(p_strokes) is distinct from 'array'
    or jsonb_array_length(p_strokes) not between 1 and 24 then
    raise exception 'La firma no es válida.' using errcode = '22023';
  end if;

  update public.shipment_sender_signatures set signer_name = btrim(p_name), strokes = p_strokes, signed_at = clock_timestamp()
    where id = invitation.id returning signed_at into signed_time;
  return jsonb_build_object('status', 'signed', 'signed_at', signed_time);
end;
$$;

revoke all on function public.shipment_sender_signature_snapshot(public.shipments) from public, anon, authenticated;
revoke all on function public.current_shipment_sender_signature(uuid,text) from public, anon, authenticated;
revoke all on function public.issue_shipment_sender_signature(uuid,text,uuid,text,text) from public, anon, authenticated;
revoke all on function public.use_shipment_sender_signature(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.shipment_sender_signature_snapshot(public.shipments) to service_role;
grant execute on function public.current_shipment_sender_signature(uuid,text) to service_role;
grant execute on function public.issue_shipment_sender_signature(uuid,text,uuid,text,text) to service_role;
grant execute on function public.use_shipment_sender_signature(text,text,jsonb) to service_role;
