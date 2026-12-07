-- Envoltura, rapeo y caja: se cargan desde el editor de aduana, pero no son un arancel.
-- En la factura dicen "Envoltura" (sin "Aduana ·") y en Finanzas van en su propia fila
-- ("packaging"). No crean bultos ni envíos: eso no cambia.
begin;

create or replace function private.folio_packaging_label(p_text text)
returns text language sql immutable set search_path='' as $$
  select case when p_text ~* '^\s*(envoltura|emvoltura|rapeo|caja y envoltura|envoltura y caja|rapeo y caja|caja y rapeo|embalaje)\s*$'
    then upper(left(replace(lower(btrim(p_text)), 'emvoltura', 'envoltura'), 1))
      || substr(replace(lower(btrim(p_text)), 'emvoltura', 'envoltura'), 2) end;
$$;
revoke all on function private.folio_packaging_label(text) from public, anon, authenticated;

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

-- Facturas nuevas y editadas.
select pg_temp.replace_sql(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
  $old$      description := 'Aduana · ' || description;$old$,
  $new$      if private.folio_packaging_label(description) is not null then
        description := private.folio_packaging_label(description);
        detail := detail || jsonb_build_object('packaging', true);
      else
        description := 'Aduana · ' || description;
      end if;$new$
);

-- Finanzas: fila propia en "Facturación y costos por servicio".
select pg_temp.replace_sql(
  'private.luxury_finance_report_base(uuid,date,date)',
  $old$select case when line->>'kind'='shipment' then line->>'description' else line->>'kind' end as service,$old$,
  $new$select case when line->>'kind'='shipment' then line->>'description'
        when line->>'kind'='customs' and line->>'packaging'='true' then 'packaging' else line->>'kind' end as service,$new$
);

drop function pg_temp.replace_sql(regprocedure, text, text);

-- Facturas ya emitidas: solo cambia el nombre del renglón (y la marca para Finanzas).
-- Los disparadores de "lines" se apagan para no recalcular nada más (envíos, inventario,
-- cargos de plataforma): el importe, la clave y todo lo demás del renglón quedan igual.
alter table public.luxury_service_folios disable trigger user;
update public.luxury_service_folios f set lines = (
  select jsonb_agg(case
      when l->>'kind' = 'customs'
        and private.folio_packaging_label(regexp_replace(l->>'description', '^Aduana · ', '')) is not null
      then l || jsonb_build_object('description', private.folio_packaging_label(regexp_replace(l->>'description', '^Aduana · ', '')), 'packaging', true)
      else l end order by n)
  from jsonb_array_elements(f.lines) with ordinality e(l, n))
where exists (select 1 from jsonb_array_elements(f.lines) l
  where l->>'kind' = 'customs'
    and private.folio_packaging_label(regexp_replace(l->>'description', '^Aduana · ', '')) is not null);
alter table public.luxury_service_folios enable trigger user;

commit;
