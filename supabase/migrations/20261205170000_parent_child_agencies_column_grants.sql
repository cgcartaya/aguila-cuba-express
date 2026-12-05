-- stores usa permisos de lectura por columna: las columnas nuevas de agencias hijas también
-- tienen que poder leerse (si no, toda consulta que las pida falla con "permission denied").
grant select (has_child_agencies) on public.stores to anon, authenticated;
grant select (parent_store_id) on public.stores to authenticated;
