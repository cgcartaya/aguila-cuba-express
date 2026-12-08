-- Fase 0 · paso 2: opciones de la tienda online por tienda.
-- Reemplazan comprobaciones fijas por slug en el código de la tienda
-- (deparis, wf-cago, xpress, lym). Se activan solo en la tienda que ya
-- tenía ese comportamiento, así que nada cambia para los clientes.

alter table public.stores
  add column if not exists storefront_language_selector boolean not null default false,
  add column if not exists storefront_combos_by_province boolean not null default false,
  add column if not exists storefront_fresh_products_notice boolean not null default false,
  add column if not exists storefront_order_request_mode boolean not null default false;

comment on column public.stores.storefront_language_selector is
  'Tienda online: muestra el selector de idioma ES/EN (antes fijo para deparis).';
comment on column public.stores.storefront_combos_by_province is
  'Tienda online: la categoría "Combos" se muestra por provincia (antes fijo para wf-cago).';
comment on column public.stores.storefront_fresh_products_notice is
  'Tienda online: aviso de empaque para productos frescos (antes fijo para xpress).';
comment on column public.stores.storefront_order_request_mode is
  'Tienda online: el carrito habla de "solicitud" sin pago en línea (antes fijo para lym).';

update public.stores set storefront_language_selector = true where slug = 'deparis';
update public.stores set storefront_combos_by_province = true where slug = 'wf-cago';
update public.stores set storefront_fresh_products_notice = true where slug = 'xpress';
update public.stores set storefront_order_request_mode = true where slug = 'lym';

-- stores usa permisos de lectura por columna: la tienda pública necesita leerlas.
grant select (
  storefront_language_selector,
  storefront_combos_by_province,
  storefront_fresh_products_notice,
  storefront_order_request_mode
) on public.stores to anon, authenticated;
