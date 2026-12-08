-- Plantillas de tienda online.
-- 'clasica' (básica) es el diseño actual y queda para todas las tiendas.
-- 'supermercado' (premium) queda disponible, sin activarse en ninguna tienda.

alter table public.stores
  add column if not exists storefront_template text not null default 'clasica';

alter table public.stores drop constraint if exists stores_storefront_template_check;
alter table public.stores add constraint stores_storefront_template_check
  check (storefront_template in ('clasica', 'supermercado'));

comment on column public.stores.storefront_template is
  'Plantilla de la tienda online: clasica (básica) o supermercado (premium).';

grant select (storefront_template) on public.stores to anon, authenticated;

-- Dónde se muestra cada banner. Todos los existentes siguen en el carrusel.
alter table public.banners
  add column if not exists placement text not null default 'carousel';

alter table public.banners drop constraint if exists banners_placement_check;
alter table public.banners add constraint banners_placement_check
  check (placement in ('carousel', 'mosaic_1', 'mosaic_2', 'mosaic_3', 'mosaic_4'));

comment on column public.banners.placement is
  'Lugar del banner: carousel (todas las plantillas) o mosaic_1..4 (plantilla Supermercado).';

-- Foto de la categoría (sección "Categorías que te pueden interesar").
alter table public.categories
  add column if not exists image_url text;

-- Precio anterior del producto, para mostrar el descuento tachado.
alter table public.products
  add column if not exists compare_at_price numeric(12, 2);

alter table public.products drop constraint if exists products_compare_at_price_check;
alter table public.products add constraint products_compare_at_price_check
  check (compare_at_price is null or compare_at_price > 0);

comment on column public.products.compare_at_price is
  'Precio anterior (sin comisión). Si es mayor que price, la tienda muestra el descuento.';
