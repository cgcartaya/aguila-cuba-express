-- Contadores del menú de administración: un solo viaje para todos los
-- pendientes nuevos. Cada número usa el mismo criterio que su pantalla:
--   Órdenes ............ orders.status = 'pending' (sin borrar)
--   Recogidas .......... pestaña "Pendientes" de /admin/pickups
--   Reseñas ............ por moderar (status = 'pending')
--   Cotizaciones ....... nuevas (status = 'new')
--   Trámites ........... nuevos (state = 'new')
-- Inventario, Reservas y Órdenes del menú ya tienen su propio contador.
create or replace function public.admin_nav_badges(p_store uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when public.has_store_access(p_store) then jsonb_build_object(
    '/admin/orders', (select count(*) from public.orders
      where store_id = p_store and deleted_at is null and status = 'pending'),
    '/admin/pickups', (select count(*) from public.pickup_requests
      where store_id = p_store and status in ('new','contacted','pending_confirmation','confirmed','failed')),
    '/admin/products/resenas', (select count(*) from public.product_reviews
      where store_id = p_store and status = 'pending'),
    '/admin/portal/cotizaciones', (select count(*) from public.customer_quotes
      where store_id = p_store and status = 'new'),
    '/admin/tramites', (select count(*) from public.procedure_requests
      where store_id = p_store and state = 'new')
  ) else '{}'::jsonb end;
$$;
revoke all on function public.admin_nav_badges(uuid) from public, anon;
grant execute on function public.admin_nav_badges(uuid) to authenticated;
