-- Consecutivo de folios: permitir rellenar huecos.
--
-- Antes, el "próximo folio operativo" tenía que ser mayor que TODOS los folios
-- emitidos, así que no se podía volver a un rango libre (p. ej. Luxury necesita
-- montar 2601002–2601159 de noviembre y ya existen 2601160–2601191).
-- Ahora:
--   * El próximo folio puede ser cualquier número que no esté usado.
--   * Al crear un folio con el consecutivo, si el número sugerido ya existe se
--     salta al siguiente libre (nunca se repite un folio).
--   * Después de emitir, el consecutivo avanza al siguiente número libre.
begin;

-- Menor número >= p_from que no esté usado por un folio real de la tienda.
create function private.next_free_folio(p_store uuid, p_from bigint)
returns bigint language sql stable security definer set search_path='' as $$
  select case
    when not exists (select 1 from public.luxury_service_folios
      where store_id = p_store and not is_test and folio = p_from) then p_from
    else (select min(f.folio) + 1 from public.luxury_service_folios f
      where f.store_id = p_store and not f.is_test and f.folio >= p_from
        and not exists (select 1 from public.luxury_service_folios g
          where g.store_id = p_store and not g.is_test and g.folio = f.folio + 1))
  end;
$$;
revoke all on function private.next_free_folio(uuid,bigint) from public, anon, authenticated;

create or replace function public.manage_luxury_folio_settings(p_store uuid, p_next bigint, p_month date)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
  if p_next is not null and p_month is null then
    if p_next not between 1 and 999999999 then raise exception 'El número de folio no es válido.'; end if;
    if exists (select 1 from public.luxury_service_folios
      where store_id = p_store and not is_test and folio = p_next)
      then raise exception 'El folio % ya está emitido. Elige un número libre.', p_next; end if;
    insert into private.luxury_folio_sequences(store_id, next_number) values (p_store, p_next)
    on conflict (store_id) do update set next_number = excluded.next_number;
  elsif p_month is not null and p_next is null then
    if p_month <> date_trunc('month', p_month)::date or
      p_month >= date_trunc('month', now() at time zone 'America/New_York')::date
    then raise exception 'Selecciona un mes anterior al mes actual.'; end if;
    insert into private.luxury_folio_months(store_id, month, closed_by)
      values (p_store, p_month, auth.uid())
    on conflict (store_id, month) do update set closed_at = excluded.closed_at, closed_by = excluded.closed_by;
  else raise exception 'Selecciona una operación.';
  end if;
  return public.luxury_folio_settings(p_store);
end;
$$;

-- Parche sobre la definición vigente de write_folio_with_mode (misma técnica que
-- billing_module_general): falla si el texto esperado no existe.
do $patch$
declare
  fn regprocedure := 'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure;
  def text := pg_get_functiondef(fn);
  patched text;
begin
  patched := replace(def,
    'folio_number := coalesce(p_number, suggested_number);',
    'folio_number := coalesce(p_number, private.next_free_folio(p_store, suggested_number));');
  patched := replace(patched,
    'update private.luxury_folio_sequences set next_number = greatest(next_number, folio_number + 1) where store_id = p_store;',
    'update private.luxury_folio_sequences set next_number = private.next_free_folio(p_store, next_number) where store_id = p_store;');
  if patched = def or position('next_free_folio(p_store, suggested_number)' in patched) = 0
    or position('next_free_folio(p_store, next_number)' in patched) = 0
    then raise exception 'No se pudo parchear write_folio_with_mode.'; end if;
  execute patched;
end
$patch$;

commit;
