-- stores usa permisos de lectura por columna: la bandera del módulo de
-- Facturación necesita el mismo permiso que las demás banderas de módulo.
-- Sin él, la carga del acceso de los usuarios de tienda falla y el admin
-- muestra "Acceso administrativo restringido".
grant select (module_billing_enabled) on public.stores to authenticated, anon;
notify pgrst, 'reload schema';
