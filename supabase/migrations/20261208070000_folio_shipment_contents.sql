-- Facturación · contenido del paquete (opcional) en cada envío.
-- * El renglón de envío guarda "contents" (hasta 1000 caracteres) al crearlo y al editarlo.
-- * Al crear los bultos de ese envío, su contenido empieza con ese texto y luego los
--   productos/aranceles del envío (como antes). Los bultos ya creados no se tocan:
--   su contenido se sigue editando en el panel de bultos.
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

-- 3. Bultos nuevos: el contenido escrito en el envío va primero.
select pg_temp.replace_sql(
  'public.sync_billing_folio_packages(uuid,uuid)',
  $old$v_contents := null;$old$,
  $new$v_contents := nullif(left(btrim(entry.line->>'contents'), 1000), '');$new$
);
select pg_temp.replace_sql(
  'public.sync_billing_folio_packages(uuid,uuid)',
  $old$select string_agg(concat(item->>'units',' × ',regexp_replace(item->>'description','^Aduana · ','')), E'\n' order by n)$old$,
  $new$select nullif(concat_ws(E'\n', v_contents,
          string_agg(concat(item->>'units',' × ',regexp_replace(item->>'description','^Aduana · ','')), E'\n' order by n)), '')$new$
);

commit;
