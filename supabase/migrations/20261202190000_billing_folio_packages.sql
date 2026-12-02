-- Paquetes por caja en Facturación (estilo AstroPACK).
--
-- Cada renglón de envío de un folio tiene uno o más bultos. Cada bulto guarda
-- su propio código (código de barras), contenido, peso, medidas y un token
-- fijo para el QR. Reimprimir NO crea filas ni códigos nuevos: se reutilizan.
-- Sustituye a prepare_wf_folio_package_labels (que insertaba filas en cada
-- impresión); esa función queda sin uso en la app.
begin;

create table private.billing_folio_packages (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  folio_id uuid not null references public.luxury_service_folios(id) on delete cascade,
  -- financeKey del renglón; los folios de prueba no tienen, se usa "line-<posición>".
  line_key text not null,
  -- Número fijo del envío dentro del folio (no cambia si se quitan renglones).
  shipment_number integer not null check (shipment_number > 0),
  piece_number integer not null check (piece_number between 1 and 50),
  code text not null,
  shipment_id text references public.shipments(id) on delete set null,
  contents text check (contents is null or length(contents) <= 4000),
  weight_lb numeric(10,2) check (weight_lb is null or weight_lb > 0),
  length_in numeric(8,2) check (length_in is null or length_in > 0),
  width_in numeric(8,2) check (width_in is null or width_in > 0),
  height_in numeric(8,2) check (height_in is null or height_in > 0),
  public_token uuid not null unique default gen_random_uuid(),
  print_count integer not null default 0,
  last_printed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (folio_id, line_key, piece_number),
  constraint billing_folio_packages_code_key unique (store_id, code) deferrable initially deferred
);
create index billing_folio_packages_folio on private.billing_folio_packages (folio_id, shipment_number, piece_number);
create index billing_folio_packages_shipment on private.billing_folio_packages (shipment_id) where shipment_id is not null;
alter table private.billing_folio_packages enable row level security;

-- Lista de bultos del folio en el formato que consume la app.
create function private.billing_folio_packages_json(p_folio uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'lineKey', p.line_key, 'shipmentNumber', p.shipment_number, 'pieceNumber', p.piece_number,
    'pieceCount', p.piece_count,
    'code', p.code, 'token', p.public_token, 'shipmentId', p.shipment_id,
    'trackingCode', s.tracking_code, 'status', s.status,
    'contents', p.contents, 'weightLb', p.weight_lb,
    'lengthIn', p.length_in, 'widthIn', p.width_in, 'heightIn', p.height_in,
    'printCount', p.print_count, 'lastPrintedAt', p.last_printed_at
  ) order by p.shipment_number, p.piece_number), '[]')
  from (select b.*, count(*) over (partition by b.line_key) as piece_count
        from private.billing_folio_packages b where b.folio_id = p_folio) p
  left join public.shipments s on s.id = p.shipment_id;
$$;
revoke all on function private.billing_folio_packages_json(uuid) from public, anon, authenticated;

-- Crea los bultos que falten, borra los de renglones quitados y recalcula los
-- códigos que aún no se han impreso. Idempotente: se puede llamar al abrir el folio.
create function public.sync_billing_folio_packages(p_store uuid, p_folio uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  entry record;
  v_key text;
  keys text[] := array[]::text[];
  next_number integer;
  v_number integer;
  pieces integer;
  base text;
  linked_shipment text;
  v_contents text;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  select * into invoice from public.luxury_service_folios
    where id = p_folio and store_id = p_store for update;
  if not found then raise exception 'No se encontró el folio.'; end if;
  if invoice.cancelled_at is not null then
    return private.billing_folio_packages_json(invoice.id);
  end if;

  for entry in select e.line, e.ordinal from jsonb_array_elements(invoice.lines) with ordinality e(line, ordinal)
    where e.line->>'kind' = 'shipment' and (e.line->>'recipientId' is not null or nullif(e.line->>'destination','') is not null)
  loop
    keys := keys || coalesce(entry.line->>'financeKey', 'line-' || entry.ordinal);
  end loop;

  -- Renglones de envío que ya no están en el folio.
  delete from private.billing_folio_packages p where p.folio_id = invoice.id and not (p.line_key = any(keys));

  select coalesce(max(shipment_number), 0) + 1 into next_number
    from private.billing_folio_packages where folio_id = invoice.id;

  for entry in select e.line, e.ordinal from jsonb_array_elements(invoice.lines) with ordinality e(line, ordinal)
    where e.line->>'kind' = 'shipment' and (e.line->>'recipientId' is not null or nullif(e.line->>'destination','') is not null)
    order by e.ordinal
  loop
    v_key := coalesce(entry.line->>'financeKey', 'line-' || entry.ordinal);
    select s.id, s.tracking_code into linked_shipment, base from public.shipments s
      where s.billing_folio_id = invoice.id and s.billing_line_key::text = v_key and s.deleted_at is null
      limit 1;

    select min(b.shipment_number) into v_number from private.billing_folio_packages b
      where b.folio_id = invoice.id and b.line_key = v_key;

    if v_number is null then
      v_number := next_number;
      next_number := next_number + 1;
      -- Envíos por caja/unidad: un bulto por unidad; por libra: un bulto.
      pieces := case when entry.line->>'unit' in ('caja','unidad')
        then greatest(1, least(50, floor(coalesce((entry.line->>'units')::numeric, 1))::integer)) else 1 end;
      v_contents := null;
      if nullif(entry.line->>'groupId','') is not null then
        select string_agg(concat(item->>'units',' × ',regexp_replace(item->>'description','^Aduana · ','')), E'\n' order by n)
          into v_contents from jsonb_array_elements(invoice.lines) with ordinality items(item, n)
          where item->>'groupId' = entry.line->>'groupId' and item->>'kind' in ('product','customs');
      end if;
      insert into private.billing_folio_packages (store_id, folio_id, line_key, shipment_number, piece_number, code, contents, weight_lb)
        select invoice.store_id, invoice.id, v_key, v_number, g, 'tmp-' || gen_random_uuid(), left(v_contents, 4000),
          case when pieces = 1 and entry.line->>'unit' = 'lb' and (entry.line->>'units')::numeric > 0
            then round((entry.line->>'units')::numeric, 2) end
        from generate_series(1, pieces) g;
    end if;

    base := coalesce(base, (case when invoice.is_test then 'PRUEBA-' else 'F' end)
      || lpad(invoice.folio::text, greatest(6, length(invoice.folio::text)), '0') || '-' || v_number);

    -- Los códigos ya impresos no cambian; los demás siguen al número de rastreo.
    update private.billing_folio_packages p
      set code = base || '-' || p.piece_number, updated_at = now()
      where p.folio_id = invoice.id and p.line_key = v_key
        and p.print_count = 0 and p.code is distinct from base || '-' || p.piece_number;
    update private.billing_folio_packages p
      set shipment_id = linked_shipment
      where p.folio_id = invoice.id and p.line_key = v_key
        and p.shipment_id is distinct from linked_shipment;
  end loop;

  return private.billing_folio_packages_json(invoice.id);
end $$;
revoke all on function public.sync_billing_folio_packages(uuid,uuid) from public, anon;
grant execute on function public.sync_billing_folio_packages(uuid,uuid) to authenticated;

-- Cambia la cantidad de bultos de un envío (agrega o quita los últimos).
create function public.set_billing_folio_package_count(p_store uuid, p_folio uuid, p_line_key text, p_count integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  invoice public.luxury_service_folios;
  current_count integer;
  v_number integer;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  if p_count is null or p_count not between 1 and 50 then raise exception 'La cantidad de bultos debe estar entre 1 y 50.'; end if;
  select * into invoice from public.luxury_service_folios
    where id = p_folio and store_id = p_store and cancelled_at is null for update;
  if not found then raise exception 'No se encontró un folio activo.'; end if;

  select count(*), min(shipment_number) into current_count, v_number from private.billing_folio_packages
    where folio_id = invoice.id and line_key = p_line_key;
  if current_count = 0 then raise exception 'Este envío no tiene bultos. Vuelve a abrir el folio.'; end if;

  if p_count > current_count then
    insert into private.billing_folio_packages (store_id, folio_id, line_key, shipment_number, piece_number, code)
      select invoice.store_id, invoice.id, p_line_key, v_number, g, 'tmp-' || gen_random_uuid()
      from generate_series(current_count + 1, p_count) g;
  elsif p_count < current_count then
    delete from private.billing_folio_packages
      where folio_id = invoice.id and line_key = p_line_key and piece_number > p_count;
  end if;
  return public.sync_billing_folio_packages(p_store, p_folio);
end $$;
revoke all on function public.set_billing_folio_package_count(uuid,uuid,text,integer) from public, anon;
grant execute on function public.set_billing_folio_package_count(uuid,uuid,text,integer) to authenticated;

-- Guarda contenido, peso y medidas de un bulto.
create function public.update_billing_folio_package(
  p_store uuid, p_id uuid, p_contents text, p_weight_lb numeric, p_length_in numeric, p_width_in numeric, p_height_in numeric
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_folio uuid;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  update private.billing_folio_packages p set
      contents = nullif(left(btrim(p_contents), 4000), ''),
      weight_lb = round(p_weight_lb, 2), length_in = round(p_length_in, 2),
      width_in = round(p_width_in, 2), height_in = round(p_height_in, 2),
      updated_at = now()
    from public.luxury_service_folios f
    where p.id = p_id and p.store_id = p_store and f.id = p.folio_id and f.cancelled_at is null
    returning p.folio_id into v_folio;
  if v_folio is null then raise exception 'No se encontró el bulto.'; end if;
  return private.billing_folio_packages_json(v_folio);
end $$;
revoke all on function public.update_billing_folio_package(uuid,uuid,text,numeric,numeric,numeric,numeric) from public, anon;
grant execute on function public.update_billing_folio_package(uuid,uuid,text,numeric,numeric,numeric,numeric) to authenticated;

-- Registra la impresión. Desde aquí el código del bulto queda fijo.
create function public.mark_billing_folio_packages_printed(p_store uuid, p_folio uuid, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.'; end if;
  update private.billing_folio_packages
    set print_count = print_count + 1, last_printed_at = now()
    where store_id = p_store and folio_id = p_folio and id = any(p_ids);
  return private.billing_folio_packages_json(p_folio);
end $$;
revoke all on function public.mark_billing_folio_packages_printed(uuid,uuid,uuid[]) from public, anon;
grant execute on function public.mark_billing_folio_packages_printed(uuid,uuid,uuid[]) to authenticated;

-- Ficha pública del bulto (QR). Solo el servidor la consulta.
create function public.read_billing_folio_package(p_token uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'code', p.code, 'agency', st.name, 'test', f.is_test,
    'service', coalesce((select e.l->>'description' from jsonb_array_elements(f.lines) with ordinality e(l, ord)
      where coalesce(e.l->>'financeKey', 'line-' || e.ord) = p.line_key limit 1), 'Envío'),
    'piece', p.piece_number,
    'pieces', (select count(*) from private.billing_folio_packages o where o.folio_id = p.folio_id and o.line_key = p.line_key),
    'contents', p.contents, 'weightLb', p.weight_lb,
    'trackingCode', s.tracking_code, 'status', s.status)
  from private.billing_folio_packages p
  join public.luxury_service_folios f on f.id = p.folio_id and f.cancelled_at is null
  join public.stores st on st.id = p.store_id and st.is_active
  left join public.shipments s on s.id = p.shipment_id and s.deleted_at is null
  where p.public_token = p_token;
$$;
revoke all on function public.read_billing_folio_package(uuid) from public, anon, authenticated;
grant execute on function public.read_billing_folio_package(uuid) to service_role;

commit;
