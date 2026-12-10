-- Corregir el peso de un envío ya guardado en un folio, sin quitar el concepto (general para todas las agencias).
-- El precio se recalcula con la tarifa histórica guardada en el propio renglón (unitPrice, oferta, manejo y parte
-- de la agencia principal), no con la tarifa de hoy. Descuentos, obsequios, aranceles, pagos y demás conceptos se
-- conservan; el total y el saldo salen del mismo cálculo canónico de private.write_folio_with_mode.

-- 1) Recalcular un renglón de envío existente a partir del peso corregido (función pura).
create or replace function private.folio_reweigh_shipment_line(p_line jsonb, p_input jsonb)
returns jsonb
language plpgsql
immutable
set search_path to ''
as $function$
declare
  units numeric := (p_line->>'units')::numeric;
  new_units numeric := units;
  real_weight numeric;
  box_weight numeric;
  gross bigint;
  changed boolean := false;
begin
  if p_line->>'kind' is distinct from 'shipment' then return p_line; end if;

  -- Peso del bulto (cajas, equipos): informativo para proveedor, bultos y etiquetas; no cambia el precio.
  if p_input ? 'boxWeightLb' and (p_input->>'boxWeightLb')::numeric is distinct from (p_line->>'boxWeightLb')::numeric then
    box_weight := (p_input->>'boxWeightLb')::numeric;
    if p_line->>'cargoType' = 'electronics' then
      if box_weight is null or box_weight not between 0.01 and 200 or box_weight <> round(box_weight, 2)
        then raise exception 'Indica el peso del equipo en libras (hasta 200 lb, con dos decimales).'; end if;
    elsif p_line->>'unit' = 'lb' or units <> 1 or box_weight is null
      or box_weight not between 0.01 and 100000 or box_weight <> round(box_weight, 2) then
      raise exception 'Indica un peso de caja válido (hasta dos decimales).';
    end if;
    p_line := jsonb_set(p_line, '{boxWeightLb}', to_jsonb(box_weight));
  end if;

  if p_line->>'unit' is distinct from 'lb' then
    if p_input ? 'units' and (p_input->>'units')::numeric is distinct from units then
      raise exception 'La cantidad de cajas o unidades no se corrige aquí; corrige el peso de cada caja.';
    end if;
    return p_line;
  end if;

  if p_line ? 'volumetricLb' then
    real_weight := coalesce((p_input->>'realWeightLb')::numeric, (p_line->>'realWeightLb')::numeric);
    if real_weight is distinct from (p_line->>'realWeightLb')::numeric then
      if real_weight is null or real_weight not between 0 and 100000 or real_weight <> round(real_weight, 2)
        then raise exception 'Indica un peso real válido (hasta dos decimales).'; end if;
      new_units := greatest(real_weight, round((p_line->>'volumetricLb')::numeric, 2));
      p_line := jsonb_set(p_line, '{realWeightLb}', to_jsonb(real_weight));
    elsif p_input ? 'units' and (p_input->>'units')::numeric is distinct from units then
      raise exception 'En un envío con peso volumétrico corrige el peso real; se cobra el mayor de los dos.';
    end if;
  elsif p_input ? 'units' then
    new_units := (p_input->>'units')::numeric;
  end if;

  if new_units is distinct from units then
    if new_units is null or new_units not between 0.01 and 100000 or new_units <> round(new_units, 2)
      then raise exception 'Indica un peso entre 0.01 y 100,000 lb, con hasta dos decimales.'; end if;
    changed := true;
  end if;
  if not changed then return p_line; end if;

  if coalesce((p_line->>'returningOffer')::boolean, false) then
    -- Oferta: primeras libras a la tarifa de oferta, excedente a la tarifa regular guardada, manejo igual.
    p_line := p_line || jsonb_build_object(
      'offerCents', round(least(new_units, (p_line->>'offerLimitLb')::numeric) * (p_line->>'offerRate')::numeric * 100)::bigint,
      'additionalCents', round(greatest(new_units - (p_line->>'offerLimitLb')::numeric, 0) * (p_line->>'unitPrice')::numeric * 100)::bigint);
    gross := (p_line->>'offerCents')::bigint + (p_line->>'additionalCents')::bigint + coalesce((p_line->>'handlingCents')::bigint, 0);
  else
    gross := round(new_units * (p_line->>'unitPrice')::numeric * 100)::bigint;
  end if;
  if gross < 1 then raise exception 'El importe del envío debe ser de al menos un centavo.'; end if;
  if p_line ? 'parentUnitCents' then
    p_line := jsonb_set(p_line, '{parentCents}', to_jsonb(round(new_units * (p_line->>'parentUnitCents')::numeric)::bigint));
  end if;
  return (p_line - 'grossCents') || jsonb_build_object('units', new_units, 'cents', gross,
    'weightCorrectedFromLb', coalesce((p_line->>'weightCorrectedFromLb')::numeric, units));
end;
$function$;

-- 2) Aplicarlo a los renglones existentes al editar el folio (antes de recalcular descuentos y obsequios).
do $migration$
declare
  src text := (select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'luxury_folio_adjust_line');
  anchor text := E'begin\n  if kind = ''product'' then';
begin
  if src like '%folio_reweigh_shipment_line%' then return; end if;
  if (length(src) - length(replace(src, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'luxury_folio_adjust_line cambió; revisa la migración del peso.';
  end if;
  src := replace(src, anchor, E'begin\n'
    || E'  -- Envío ya guardado (tiene financeKey): corrección de peso con la tarifa histórica del renglón.\n'
    || E'  if kind = ''shipment'' and p_line ? ''financeKey'' then\n'
    || E'    p_line := private.folio_reweigh_shipment_line(p_line, p_input);\n'
    || E'    gross := coalesce((p_line->>''grossCents'')::bigint,(p_line->>''cents'')::bigint);\n'
    || E'  end if;\n  if kind = ''product'' then');
  execute 'create or replace function private.luxury_folio_adjust_line(p_line jsonb, p_input jsonb) returns jsonb '
    || 'language plpgsql immutable set search_path to '''' as $fn$' || src || '$fn$';
end;
$migration$;

-- 3) Integridad con proveedores: no corregir el peso de un envío ya liquidado y ajustar el costo automático por libra.
create or replace function private.guard_folio_shipment_reweigh()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  item jsonb;
  before_line jsonb;
  v_key uuid;
  cost public.luxury_folio_supplier_costs;
  new_cost bigint;
  paid bigint;
begin
  if new.is_test then return new; end if;
  for item in select value from jsonb_array_elements(new.lines) loop
    if item->>'kind' <> 'shipment' or not item ? 'financeKey' then continue; end if;
    before_line := null;
    select value into before_line from jsonb_array_elements(old.lines)
      where value->>'financeKey' = item->>'financeKey' limit 1;
    if before_line is null or (
      (before_line->>'units')::numeric is not distinct from (item->>'units')::numeric
      and (before_line->>'boxWeightLb')::numeric is not distinct from (item->>'boxWeightLb')::numeric
      and (before_line->>'realWeightLb')::numeric is not distinct from (item->>'realWeightLb')::numeric) then
      continue;
    end if;
    v_key := (item->>'financeKey')::uuid;
    if exists (select 1 from public.folio_supplier_settlement_lines sl where sl.folio_id = new.id and sl.line_key = v_key) then
      raise exception 'El envío «%» ya está en una liquidación de proveedor. Anula esa liquidación para corregir el peso.',
        item->>'description' using errcode = '23514';
    end if;
    select * into cost from public.luxury_folio_supplier_costs c where c.folio_id = new.id and c.line_key = v_key for update;
    if found and cost.applied_unit_cost_usd is not null and item->>'unit' = 'lb'
      and (before_line->>'units')::numeric is distinct from (item->>'units')::numeric then
      new_cost := round(cost.applied_unit_cost_usd * (item->>'units')::numeric * 100)::bigint;
      select coalesce(sum(p.cents), 0) into paid from public.luxury_folio_supplier_payments p
        where p.folio_id = new.id and p.line_key = v_key;
      if paid > new_cost then
        raise exception 'Al proveedor ya se le pagó más que el nuevo costo de «%». Corrige primero ese pago.', item->>'description'
          using errcode = '23514';
      end if;
      if new_cost <> cost.cents then
        update public.luxury_folio_supplier_costs set cents = new_cost, applied_quantity = (item->>'units')::numeric
          where folio_id = new.id and line_key = cost.line_key;
        insert into public.luxury_folio_events (store_id, folio_id, action, actor, detail)
        values (new.store_id, new.id, 'supplier_cost_changed', auth.uid(), jsonb_build_object(
          'lineKey', v_key, 'beforeCents', cost.cents, 'afterCents', new_cost, 'source', 'weight_correction',
          'beforeLb', (before_line->>'units')::numeric, 'afterLb', (item->>'units')::numeric));
      end if;
    end if;
  end loop;
  return new;
end;
$function$;

create or replace trigger guard_folio_shipment_reweigh before update of lines on public.luxury_service_folios
  for each row execute function private.guard_folio_shipment_reweigh();

-- 4) Envíos (tracking, manifiestos, app de choferes) creados desde el folio: sincronizar también el peso.
do $migration$
declare
  src text := (select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'sync_billing_folio_operations');
  anchor text := 'service_price = price, weight_subtotal = price, amount_paid = paid,';
begin
  if src like '%weight_lb = case when line%' then return; end if;
  if (length(src) - length(replace(src, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'sync_billing_folio_operations cambió; revisa la migración del peso.';
  end if;
  src := replace(src, anchor, anchor || E'\n        weight_lb = case when line->>''unit'' = ''lb'' then (line->>''units'')::numeric else coalesce((line->>''boxWeightLb'')::numeric, 0) end,'
    || E'\n        rate_per_lb = case when line->>''unit'' = ''lb'' then coalesce((line->>''unitPrice'')::numeric, 0) else 0 end,');
  execute 'create or replace function private.sync_billing_folio_operations() returns trigger '
    || 'language plpgsql security definer set search_path to '''' as $fn$' || src || '$fn$';
end;
$migration$;
