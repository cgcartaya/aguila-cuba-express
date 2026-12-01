alter table public.shipping_logistics_providers add column carrier_documents jsonb
  check (carrier_documents is null or (
    jsonb_typeof(carrier_documents) = 'object'
    and coalesce(carrier_documents->>'label_code', '') in ('reference', 'hbl', 'postal')
    and length(coalesce(carrier_documents->>'bill_title', '')) <= 80
    and length(coalesce(carrier_documents->>'label_title', '')) <= 60
    and length(coalesce(carrier_documents->>'origin', '')) <= 120
    and length(coalesce(carrier_documents->>'destination', '')) <= 120
  ));
grant insert (carrier_documents), update (carrier_documents) on public.shipping_logistics_providers to authenticated;

create function private.guard_carrier_document_profile()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (case when tg_op = 'INSERT' then new.carrier_documents is not null
      else new.carrier_documents is distinct from old.carrier_documents end)
      and not private.can_manage_shipping_provider_costs(new.store_id) then
    raise exception 'No tienes permiso para configurar documentos del transportista.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_carrier_document_profile() from public, anon, authenticated;
create trigger guard_carrier_document_profile before insert or update on public.shipping_logistics_providers
  for each row execute function private.guard_carrier_document_profile();

create table public.shipping_carrier_documents (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  shipment_id text not null references public.shipments(id) on delete cascade,
  carrier_id uuid not null,
  snapshot jsonb not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (store_id, carrier_id) references public.shipping_logistics_providers(store_id, id)
);
create index shipping_carrier_documents_history on public.shipping_carrier_documents(store_id, shipment_id, created_at desc);
alter table public.shipping_carrier_documents enable row level security;
revoke all on public.shipping_carrier_documents from public, anon, authenticated;

create function private.can_manage_carrier_documents(p_store uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.stores s
    join public.profiles p on p.id = (select auth.uid()) and p.active
    where s.id = p_store and s.is_active and s.module_shipping_enabled
      and (p.role = 'super_admin' or exists (
        select 1 from public.store_users m where m.store_id = s.id and m.user_id = p.id and m.active
          and m.role::text not in ('ASSIGNER','SHIPPING_CATALOG','LYM_SALES')
          and coalesce(m.permissions->'shipping.view' <> 'false'::jsonb, true)
          and (
            coalesce(m.permissions->'shipping.edit' = 'true'::jsonb, m.role::text in ('OWNER','ADMIN','OPERATIONS'))
            or coalesce(m.permissions->'shipping.billing' = 'true'::jsonb, m.role::text in ('OWNER','ADMIN','BILLER'))
          )
      ))
  );
$$;

create function private.carrier_document_pieces(p_shipment public.shipments)
returns jsonb language sql stable set search_path = '' as $$
  with source as (
    select coalesce(to_jsonb(p_shipment)->'package_pieces','[]'::jsonb) as pieces,
      'PKG-' || lpad(p_shipment.package_number::text, greatest(8,length(p_shipment.package_number::text)), '0') as reference
  )
  select case when jsonb_array_length(pieces) = 0 then jsonb_build_array(jsonb_build_object(
    'reference', reference, 'weight_lb', p_shipment.weight_lb, 'hbl', '',
    'description', left(coalesce((
      select string_agg(item->>'description', ', ' order by position)
        from jsonb_array_elements(coalesce(p_shipment.package_contents,'[]'::jsonb)) with ordinality x(item,position)
    ), ''), 160)
  )) else (
    select jsonb_agg(jsonb_build_object(
      'reference', reference || '-' || upper(piece->>'id'),
      'weight_lb', piece->'weight_lb', 'description', piece->>'description', 'hbl', coalesce(piece->>'hbl','')
    ) order by position)
    from jsonb_array_elements(pieces) with ordinality x(piece,position)
  ) end from source;
$$;

create function public.load_shipping_carrier_workspace(p_store uuid, p_shipment text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare shipment public.shipments%rowtype;
begin
  if not private.can_manage_carrier_documents(p_store) then
    raise exception 'Tu cuenta no tiene acceso a los documentos de este envío.' using errcode = '42501';
  end if;
  select * into shipment from public.shipments where id = p_shipment and store_id = p_store and deleted_at is null
    and contains_package and not coalesce(products_only,false);
  if not found then raise exception 'No se encontró un envío con paquete.' using errcode = 'P0002'; end if;

  return jsonb_build_object(
    'tracking', shipment.tracking_code, 'can_issue', shipment.package_number is not null,
    'pieces', private.carrier_document_pieces(shipment),
    'trip', (select jsonb_build_object('origin', t.origin, 'destination', t.destination, 'mode', t.transport_mode)
      from public.shipping_trips t where t.id = shipment.trip_id and t.store_id = p_store and t.deleted_at is null),
    'carriers', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'profile', p.carrier_documents) order by p.name, p.id)
      from public.shipping_logistics_providers p where p.store_id = p_store and p.use_shipping and p.is_active and p.carrier_documents is not null
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'created_at', d.created_at, 'snapshot', d.snapshot)
        order by d.created_at desc, d.id desc)
      from (
        select id, created_at, snapshot from public.shipping_carrier_documents
        where store_id = p_store and shipment_id = p_shipment order by created_at desc, id desc limit 20
      ) d
    ), '[]'::jsonb)
  );
end;
$$;

create function public.create_shipping_carrier_document(
  p_store uuid, p_shipment text, p_carrier uuid, p_request_id uuid, p_details jsonb, p_pieces jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  shipment public.shipments%rowtype;
  carrier public.shipping_logistics_providers%rowtype;
  existing public.shipping_carrier_documents%rowtype;
  profile jsonb;
  base_pieces jsonb;
  saved_pieces jsonb := '[]'::jsonb;
  piece jsonb;
  input jsonb;
  hbl text;
  postal text;
  description text;
  snapshot jsonb;
  issued timestamptz;
begin
  if not private.can_manage_carrier_documents(p_store) then
    raise exception 'Tu cuenta no tiene permiso para generar documentos del transportista.' using errcode = '42501';
  end if;
  select * into shipment from public.shipments where id = p_shipment and store_id = p_store and deleted_at is null
    and contains_package and not coalesce(products_only,false) for update;
  if not found or shipment.package_number is null then
    raise exception 'El envío necesita un número de paquete antes de generar documentos.' using errcode = '22023';
  end if;

  select * into existing from public.shipping_carrier_documents where id = p_request_id and store_id = p_store
    and shipment_id = p_shipment and carrier_id = p_carrier;
  if found then return jsonb_build_object('id', existing.id, 'created_at', existing.created_at, 'snapshot', existing.snapshot); end if;

  select * into carrier from public.shipping_logistics_providers where id = p_carrier and store_id = p_store
    and is_active and use_shipping and carrier_documents is not null for share;
  if not found then raise exception 'El transportista no está habilitado para esta agencia.' using errcode = '22023'; end if;
  profile := carrier.carrier_documents;
  base_pieces := private.carrier_document_pieces(shipment);
  if jsonb_typeof(p_details) is distinct from 'object' or jsonb_typeof(p_pieces) is distinct from 'object'
    or exists (select 1 from jsonb_each(p_details) x
      where x.key not in ('origin','destination','mode','mbl','carrier_reference','vehicle','notes')
        or jsonb_typeof(x.value) <> 'string' or length(x.value #>> '{}') > case when x.key = 'notes' then 360 else 120 end) then
    raise exception 'Revisa los datos del documento.' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_pieces)) <> jsonb_array_length(base_pieces) then
    raise exception 'Los bultos del envío cambiaron. Actualiza la página.' using errcode = '22023';
  end if;
  for piece in select value from jsonb_array_elements(base_pieces) loop
    input := p_pieces->(piece->>'reference');
    if jsonb_typeof(input) is distinct from 'object' then
      raise exception 'Los bultos del envío cambiaron. Actualiza la página.' using errcode = '22023';
    end if;
    hbl := btrim(coalesce(input->>'hbl',''));
    postal := btrim(coalesce(input->>'postal_code',''));
    description := btrim(coalesce(input->>'description',''));
    if length(hbl) > 80 or length(postal) > 80 or length(description) not between 1 and 160 then
      raise exception 'Cada bulto necesita una descripción y códigos de hasta 80 caracteres.' using errcode = '22023';
    end if;
    if (profile->>'label_code' = 'hbl' and hbl = '') or (profile->>'label_code' = 'postal' and postal = '') then
      raise exception 'Completa el código exigido por el transportista para cada etiqueta.' using errcode = '22023';
    end if;
    saved_pieces := saved_pieces || jsonb_build_array(piece || jsonb_build_object(
      'hbl', hbl, 'postal_code', postal, 'description', description
    ));
  end loop;

  snapshot := jsonb_build_object(
    'version', 1, 'carrier', carrier.name, 'carrier_legal_name', carrier.legal_name, 'profile', profile,
    'details', p_details, 'pieces', saved_pieces,
    'agency', (select name from public.stores where id = p_store),
    'order_number', shipment.order_number, 'tracking', shipment.tracking_code,
    'public_tracking', shipment.public_tracking_enabled, 'sender', shipment.sender_name,
    'recipient', shipment.recipient_name, 'address', shipment.recipient_address,
    'phone', shipment.recipient_phone, 'service', shipment.service_type_name
  );
  insert into public.shipping_carrier_documents(id, store_id, shipment_id, carrier_id, snapshot, created_by)
    values(p_request_id, p_store, p_shipment, p_carrier, snapshot, auth.uid()) returning created_at into issued;
  return jsonb_build_object('id', p_request_id, 'created_at', issued, 'snapshot', snapshot);
end;
$$;

revoke all on function private.can_manage_carrier_documents(uuid) from public, anon, authenticated;
revoke all on function private.carrier_document_pieces(public.shipments) from public, anon, authenticated;
revoke all on function public.load_shipping_carrier_workspace(uuid,text) from public, anon, authenticated;
revoke all on function public.create_shipping_carrier_document(uuid,text,uuid,uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.load_shipping_carrier_workspace(uuid,text) to authenticated;
grant execute on function public.create_shipping_carrier_document(uuid,text,uuid,uuid,jsonb,jsonb) to authenticated;
