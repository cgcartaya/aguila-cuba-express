-- Super admin: acceso completo a las tablas que solo aceptaban miembros de store_users.
--
-- El super admin no es miembro de ninguna tienda (entra con el selector "Tienda activa"),
-- así que estas 23 tablas le devolvían vacío o rechazaban guardar. Se añade una política
-- permisiva por tabla usando public.is_super_admin(). Las políticas restrictivas existentes
-- (lym_staff_*, assignment_only_*) ya excluyen al super admin, así que no le estorban.
-- payment_receipts queda en solo lectura: los recibos se crean desde el servidor y son inmutables.

do $$
declare
  t text;
begin
  foreach t in array array[
    'categories',
    'commercial_portal_faqs',
    'commercial_portal_promotions',
    'commercial_portal_services',
    'commercial_portal_settings',
    'commercial_portal_testimonials',
    'customer_portal_settings',
    'customer_quotes',
    'discount_campaign_customers',
    'discount_campaigns',
    'menu_categories',
    'menu_daily_menu_items',
    'menu_daily_menus',
    'menu_daily_stock',
    'menu_item_option_groups',
    'menu_item_options',
    'menu_order_items',
    'menu_orders',
    'quote_rate_rules',
    'reservation_blocked_dates',
    'reservation_slots',
    'reservations'
  ]
  loop
    execute format('drop policy if exists super_admin_all on public.%I', t);
    execute format(
      'create policy super_admin_all on public.%I as permissive for all to authenticated '
      || 'using ((select public.is_super_admin())) with check ((select public.is_super_admin()))',
      t
    );
  end loop;
end $$;

drop policy if exists super_admin_read on public.payment_receipts;
create policy super_admin_read on public.payment_receipts
  as permissive for select to authenticated
  using ((select public.is_super_admin()));
