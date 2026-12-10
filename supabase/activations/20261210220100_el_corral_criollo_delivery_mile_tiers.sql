-- Ejecutar manualmente después de aplicar el esquema y desplegar el código.
begin;

do $$
declare
  target public.stores%rowtype;
begin
  select * into strict target
  from public.stores
  where slug = 'el-corral-criollo'
  for update;

  if target.is_active is not true
    or target.module_store_enabled is false
    or target.storefront_order_request_mode is true
    or target.checkout_boxes_and_combos is true
    or target.checkout_fresh_express is true then
    raise exception 'El Corral Criollo no tiene un checkout de tienda compatible.';
  end if;

  insert into public.checkout_settings (
    store_id, enabled_delivery, enabled_cuba, enabled_pickup, default_method,
    delivery_address_mode, show_delivery_price, delivery_origin_address,
    delivery_origin_latitude, delivery_origin_longitude, delivery_mile_tiers
  ) values (
    target.id, true, false, false, 'delivery',
    'distance', true, '4165 E 8th Ave, Hialeah, FL 33013',
    25.860526833774, -80.266590537238,
    '[
      {"upToMiles": 5, "fee": 5, "minimumOrder": 20},
      {"upToMiles": 10, "fee": 10, "minimumOrder": 50},
      {"upToMiles": 15, "fee": 15, "minimumOrder": 100},
      {"upToMiles": 20, "fee": 20, "minimumOrder": 150},
      {"upToMiles": 30, "fee": 30, "minimumOrder": 200}
    ]'::jsonb
  )
  on conflict (store_id) do update set
    enabled_delivery = excluded.enabled_delivery,
    enabled_cuba = excluded.enabled_cuba,
    enabled_pickup = excluded.enabled_pickup,
    default_method = excluded.default_method,
    delivery_address_mode = excluded.delivery_address_mode,
    show_delivery_price = excluded.show_delivery_price,
    delivery_origin_address = excluded.delivery_origin_address,
    delivery_origin_latitude = excluded.delivery_origin_latitude,
    delivery_origin_longitude = excluded.delivery_origin_longitude,
    delivery_mile_tiers = excluded.delivery_mile_tiers,
    updated_at = now();
end
$$;

commit;
