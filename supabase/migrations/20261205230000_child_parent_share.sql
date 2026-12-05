-- Fase 4 · Parte de la agencia principal en cada envío de una agencia hija, sin depender del proveedor.
-- Al guardar una factura de una hija, cada envío guarda el precio para agencias del momento
-- (parentUnitCents) y la parte de la principal (parentCents = cantidad × precio). Los cargos
-- automáticos ya lo guardan (fase 3). Es información interna: no sale en la factura del cliente;
-- se ve en Estadísticas de la hija y en Agencias hijas de la principal.
begin;

do $$
declare def text;
begin
  def := pg_get_functiondef('private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
  def := replace(def, $r$  auto_recipient uuid;
begin$r$, $r$  auto_recipient uuid;
  parent_unit integer;
begin$r$);
  def := replace(def, $r$      ));
      if not is_wf and service.code like 'luxury-offer-%' then$r$, $r$      ));
      -- Agencia hija: parte de su agencia principal con el precio para agencias de hoy.
      if is_wf and exists (select 1 from private.store_parent_links where child_store_id = p_store) then
        parent_unit := private.effective_wholesale_cents(p_store, 'service', service.code);
        if parent_unit is not null then
          detail := detail || jsonb_build_object('parentUnitCents', parent_unit, 'parentCents', round(units * parent_unit)::bigint);
        end if;
      end if;
      if not is_wf and service.code like 'luxury-offer-%' then$r$);
  if position('parentUnitCents' in def) = 0 or position('parent_unit integer' in def) = 0 then
    raise exception 'No se pudo actualizar write_folio_with_mode';
  end if;
  execute def;
end $$;

-- La parte de la principal sale solo de lo que guarda cada renglón (no del proveedor elegido).
create or replace function private.child_folio_parent_cents(p_folio uuid, p_provider uuid)
returns bigint language sql stable security definer set search_path='' as $$
  select coalesce(sum((l->>'parentCents')::bigint), 0)::bigint from public.luxury_service_folios f
  cross join lateral jsonb_array_elements(f.lines) l where f.id = p_folio and l ? 'parentCents';
$$;

-- Estadísticas de la hija: lo facturado de los conceptos de la principal, su parte y la ganancia.
create or replace function public.get_my_parent_share(p_store uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  parent_name text;
begin
  if not private.can_access_luxury_folios(p_store) then raise exception 'No tienes acceso a Facturación.' using errcode = '42501'; end if;
  select p.name into parent_name from public.stores c join public.stores p on p.id = c.parent_store_id where c.id = p_store;
  if parent_name is null then return jsonb_build_object('linked', false); end if;
  return (
    with lines as (
      select f.id folio_id, l from public.luxury_service_folios f cross join lateral jsonb_array_elements(f.lines) l
      where f.store_id = p_store and not f.is_test and f.cancelled_at is null and l ? 'parentCents'
        and (p_from is null or f.issued_on >= p_from) and (p_until is null or f.issued_on <= p_until)
    )
    select jsonb_build_object('linked', true, 'parentName', parent_name,
      'folios', (select count(distinct folio_id) from lines),
      'saleCents', coalesce((select sum((l->>'cents')::bigint) from lines), 0),
      'parentCents', coalesce((select sum((l->>'parentCents')::bigint) from lines), 0),
      'concepts', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'unit', unit, 'units', units, 'saleCents', sale, 'parentCents', parent)
          order by parent desc, label)
        from (select l->>'description' label, l->>'unit' unit, sum((l->>'units')::numeric) units,
            sum((l->>'cents')::bigint) sale, sum((l->>'parentCents')::bigint) parent
          from lines group by 1, 2) c), '[]'::jsonb)));
end;
$$;
revoke all on function public.get_my_parent_share(uuid, date, date) from public, anon;
grant execute on function public.get_my_parent_share(uuid, date, date) to authenticated;

commit;
