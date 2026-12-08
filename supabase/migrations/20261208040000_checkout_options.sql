-- Fase 0 · paso 4: opciones del checkout por tienda.
-- Reemplazan comprobaciones fijas por slug en el checkout y en las rutas
-- que crean y cobran pedidos. Se activan solo en la tienda que ya tenía
-- ese comportamiento: nada cambia para los clientes.
-- LyM usa la opción existente storefront_order_request_mode.

alter table public.stores
  add column if not exists checkout_local_delivery_choice boolean not null default false,
  add column if not exists checkout_boxes_and_combos boolean not null default false,
  add column if not exists checkout_square_card_surcharge boolean not null default true,
  add column if not exists checkout_fresh_express boolean not null default false;

comment on column public.stores.checkout_local_delivery_choice is
  'Checkout: el cliente elige entrega local o envío a Cuba, con bloques configurables (antes fijo para yoyo-envios).';
comment on column public.stores.checkout_boxes_and_combos is
  'Checkout: productos para completar caja y combos con domicilio por provincia/municipio; datos del cliente siempre obligatorios (antes fijo para wf-cago).';
comment on column public.stores.checkout_square_card_surcharge is
  'Checkout: cobrar el recargo por tarjeta cuando el pago es con Square (antes desactivado solo para wf-cago).';
comment on column public.stores.checkout_fresh_express is
  'Checkout: envío Express de frutas frescas, tarifas Express y cargos de gestión (antes fijo para xpress).';

update public.stores set checkout_local_delivery_choice = true where slug = 'yoyo-envios';
update public.stores set checkout_boxes_and_combos = true, checkout_square_card_surcharge = false where slug = 'wf-cago';
update public.stores set checkout_fresh_express = true where slug = 'xpress';

grant select (
  checkout_local_delivery_choice,
  checkout_boxes_and_combos,
  checkout_square_card_surcharge,
  checkout_fresh_express
) on public.stores to anon, authenticated;
