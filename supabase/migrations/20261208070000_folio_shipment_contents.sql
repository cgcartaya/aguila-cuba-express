-- Facturación · contenido del paquete (opcional) en cada envío.
-- * El renglón de envío guarda "contents" (hasta 1000 caracteres) al crearlo y al editarlo.
-- * Los bultos de ese envío toman ese texto (y luego los productos/aranceles del envío).
--   Si se cambia el texto del envío, sus bultos aún sin imprimir se actualizan; los ya
--   impresos no se tocan.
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

-- 1. Envío nuevo: guarda el contenido.
select pg_temp.replace_sql(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
  $old$        'boxWeightLb', box_weight,
        'cargoType', case when service.code$old$,
  $new$        'boxWeightLb', box_weight,
        'contents', nullif(left(btrim(line->>'contents'), 1000), ''),
        'cargoType', case when service.code$new$
);

-- 2. Envío ya guardado (al editar la factura): se puede cambiar o borrar el contenido.
select pg_temp.replace_sql(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
  $old$      previous_line := private.luxury_folio_adjust_line(previous_line, line);$old$,
  $new$      if previous_line->>'kind' = 'shipment' and previous_line->>'cargoType' is distinct from 'electronics' then
        previous_line := previous_line - 'contents';
        if nullif(left(btrim(line->>'contents'), 1000), '') is not null then
          previous_line := previous_line || jsonb_build_object('contents', left(btrim(line->>'contents'), 1000));
        end if;
      end if;
      previous_line := private.luxury_folio_adjust_line(previous_line, line);$new$
);

-- 3. Bultos: el contenido escrito en el envío va primero (luego productos/aranceles del envío).
--    line_contents guarda el texto del envío del que salió el contenido del bulto: si el envío
--    cambia ese texto, sus bultos aún sin imprimir se actualizan; si no cambia, lo que se
--    escribió a mano en el panel de bultos se respeta.
alter table private.billing_folio_packages add column if not exists line_contents text;

create or replace function public.sync_billing_folio_packages(p_store uuid, p_folio uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
  v_line_contents text;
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

    -- Contenido del bulto: lo escrito en el envío + productos/aranceles del envío.
    v_line_contents := nullif(left(btrim(entry.line->>'contents'), 1000), '');
    v_contents := v_line_contents;
    if nullif(entry.line->>'groupId','') is not null then
      select nullif(concat_ws(E'\n', v_line_contents,
          string_agg(concat(item->>'units',' × ',regexp_replace(item->>'description','^Aduana · ','')), E'\n' order by n)), '')
        into v_contents from jsonb_array_elements(invoice.lines) with ordinality items(item, n)
        where item->>'groupId' = entry.line->>'groupId' and item->>'kind' in ('product','customs')
          and coalesce(item->>'packaging', '') <> 'true'
          and private.folio_packaging_label(regexp_replace(item->>'description', '^Aduana · ', '')) is null;
    end if;

    select min(b.shipment_number) into v_number from private.billing_folio_packages b
      where b.folio_id = invoice.id and b.line_key = v_key;

    if v_number is null then
      v_number := next_number;
      next_number := next_number + 1;
      pieces := case when entry.line->>'unit' in ('caja','unidad')
        then greatest(1, least(50, floor(coalesce((entry.line->>'units')::numeric, 1))::integer)) else 1 end;
      insert into private.billing_folio_packages (store_id, folio_id, line_key, shipment_number, piece_number, code, contents, line_contents, weight_lb)
        select invoice.store_id, invoice.id, v_key, v_number, g, 'tmp-' || gen_random_uuid(), left(v_contents, 4000), v_line_contents,
          case when pieces = 1 and entry.line->>'unit' = 'lb' and (entry.line->>'units')::numeric > 0
            then round((entry.line->>'units')::numeric, 2) end
        from generate_series(1, pieces) g;
    else
      -- El texto del envío cambió: los bultos aún sin imprimir toman el contenido nuevo.
      update private.billing_folio_packages p
        set contents = left(v_contents, 4000), line_contents = v_line_contents, updated_at = now()
        where p.folio_id = invoice.id and p.line_key = v_key
          and p.print_count = 0 and p.line_contents is distinct from v_line_contents;
    end if;

    base := coalesce(base, (case when invoice.is_test then 'PRUEBA-' else 'F' end)
      || lpad(invoice.folio::text, greatest(6, length(invoice.folio::text)), '0') || '-' || v_number);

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
end $function$;

commit;
