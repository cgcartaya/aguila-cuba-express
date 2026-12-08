"use client";

/* =========================================================
   PORTADA · PLANTILLA SUPERMERCADO

   Orden: carrusel → mosaico de banners → más vendidos →
   categorías con foto → ofertas especiales → combos →
   productos por categoría. Respeta los interruptores de
   "Secciones de la tienda" (show_hero, show_featured_products,
   show_categories, show_combos, show_products).
========================================================= */

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, ShoppingCart } from "lucide-react";

import MainBanner, { resolveStoreHref } from "@/components/tienda/MainBanner";
import StoreCombosSection from "@/components/tienda/combos/StoreCombosSection";
import { useCart } from "@/contexts/CartContext";
import { getBannersByStoreId } from "@/lib/services/settings";
import type { Banner, Category, StoreSettings } from "@/components/admin/settings/types";
import type { Store } from "@/lib/saas/store-types";
import type { Product } from "@/types/cart";

import BannerMosaic, { type MosaicFallback } from "./BannerMosaic";
import SupermarketProductCard from "./SupermarketProductCard";
import { categoryPath } from "./links";

type Props = {
  store: Store | null;
  storeId: string;
  slug: string;
  products: Product[];
  featuredProducts: Product[];
  categories: Category[];
  settings: StoreSettings | null;
  onAddToCart: (product: Product, quantity?: number) => void;
};

const sectionEnabled = (value: boolean | null | undefined) => value !== false;

function SectionTitle({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-xl font-extrabold text-slate-900 md:text-[22px]">{title}</h2>
      {action}
    </div>
  );
}

function ProductRow({ products, onAddToCart }: { products: Product[]; onAddToCart: Props["onAddToCart"] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = (direction: 1 | -1) =>
    scroller.current?.scrollBy({ left: direction * scroller.current.clientWidth * 0.8, behavior: "smooth" });

  return (
    <div className="relative">
      <div
        ref={scroller}
        className="grid auto-cols-[46%] grid-flow-col gap-3 overflow-x-auto pb-1 [scrollbar-width:none] sm:auto-cols-[30%] lg:auto-cols-[calc((100%-5*0.75rem)/6)]"
      >
        {products.map((product) => (
          <SupermarketProductCard key={product.id} product={product} onAddToCart={(item) => onAddToCart(item)} />
        ))}
      </div>
      {products.length > 6 && (
        <div className="pointer-events-none absolute -top-12 right-0 hidden gap-2 lg:flex">
          <button type="button" aria-label="Ver anteriores" onClick={() => scroll(-1)} className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white">
            <ChevronLeft size={18} />
          </button>
          <button type="button" aria-label="Ver siguientes" onClick={() => scroll(1)} className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white">
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

export default function SupermarketHome({
  store,
  storeId,
  slug,
  products,
  featuredProducts,
  categories,
  settings,
  onAddToCart,
}: Props) {
  const { getItemQuantity } = useCart();
  const [banners, setBanners] = useState<Banner[]>([]);
  const [addedAll, setAddedAll] = useState(false);

  useEffect(() => {
    let active = true;
    getBannersByStoreId(storeId).then(({ data }) => {
      if (active) setBanners(((data as Banner[]) || []).filter((banner) => banner.is_active));
    });
    return () => { active = false; };
  }, [storeId]);

  const productsByCategory = useMemo(
    () =>
      categories
        .map((category) => ({
          category,
          items: products.filter((product) => product.category === category.name),
        }))
        .filter((group) => group.items.length > 0),
    [categories, products]
  );

  // Foto de cada categoría: la propia o la de su primer producto con imagen.
  const categoryTiles = useMemo(
    () =>
      productsByCategory.slice(0, 8).map(({ category, items }) => ({
        category,
        imageUrl: category.image_url || items.find((item) => item.image_url)?.image_url || null,
      })),
    [productsByCategory]
  );

  const mosaicFallbacks: MosaicFallback[] = useMemo(
    () =>
      categoryTiles.map(({ category, imageUrl }) => ({
        title: category.name.trim(),
        subtitle: "Ver productos",
        href: categoryPath(slug, category.name),
        imageUrl,
      })),
    [categoryTiles, slug]
  );

  const bestSellers = featuredProducts.length > 0 ? featuredProducts : products.slice(0, 12);
  const offers = useMemo(
    () => products.filter((product) => Number(product.compare_at_price || 0) > Number(product.price || 0)),
    [products]
  );

  function addBestSellers() {
    bestSellers
      .filter((product) => Number(product.stock || 0) > 0 && getItemQuantity(`product-${product.id}`) === 0)
      .forEach((product) => onAddToCart(product));
    setAddedAll(true);
    window.setTimeout(() => setAddedAll(false), 2000);
  }

  return (
    <div className="flex flex-col gap-8 pb-8 pt-4 md:gap-10">
      {sectionEnabled(settings?.show_hero) && (
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 md:gap-4">
          <MainBanner storeId={storeId} storeSlug={slug} placement="carousel" fullWidth />
          <BannerMosaic
            banners={banners}
            fallbacks={mosaicFallbacks}
            primaryColor={store?.primary_color}
            secondaryColor={store?.secondary_color}
            resolveHref={(href) => resolveStoreHref(href, slug)}
          />
        </div>
      )}

      {sectionEnabled(settings?.show_featured_products) && bestSellers.length > 0 && (
        <section>
          <SectionTitle
            title={featuredProducts.length > 0 ? "Más vendidos" : "Productos"}
            action={
              <button
                type="button"
                onClick={addBestSellers}
                className="flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-900 hover:bg-slate-50 lg:mr-24"
              >
                <ShoppingCart size={16} aria-hidden="true" />
                {addedAll ? "¡Agregados!" : "Agregar todos"}
              </button>
            }
          />
          <ProductRow products={bestSellers} onAddToCart={onAddToCart} />
        </section>
      )}

      {sectionEnabled(settings?.show_categories) && categoryTiles.length > 0 && (
        <section>
          <SectionTitle title="Categorías que te pueden interesar" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
            {categoryTiles.slice(0, 4).map(({ category, imageUrl }) =>
              category.image_url ? (
                // Foto propia de la categoría: a todo el cuadro, nombre encima con sombra.
                <Link
                  key={category.id}
                  href={categoryPath(slug, category.name)}
                  className="group relative flex h-28 items-end overflow-hidden rounded-xl bg-slate-200 p-3 md:h-40 md:p-5"
                >
                  <Image
                    src={category.image_url}
                    alt=""
                    fill
                    unoptimized
                    sizes="(max-width: 768px) 50vw, 300px"
                    className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                  <span className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" aria-hidden="true" />
                  <span className="relative line-clamp-2 text-base font-extrabold leading-tight text-white md:text-xl">
                    {category.name.trim()}
                  </span>
                </Link>
              ) : (
                // Sin foto propia: nombre a la izquierda, foto de un producto a la derecha.
                <Link
                  key={category.id}
                  href={categoryPath(slug, category.name)}
                  className="group flex h-28 items-center gap-3 overflow-hidden rounded-xl bg-slate-100 p-3 transition hover:bg-slate-200/70 md:h-40 md:p-5"
                >
                  <span className="line-clamp-3 min-w-0 flex-1 hyphens-auto text-sm font-extrabold leading-tight text-slate-900 [overflow-wrap:anywhere] md:text-xl">
                    {category.name.trim()}
                  </span>
                  {imageUrl && (
                    <span className="relative aspect-square h-full shrink-0 overflow-hidden rounded-lg bg-white">
                      <Image src={imageUrl} alt="" fill sizes="140px" className="object-contain p-2" />
                    </span>
                  )}
                </Link>
              )
            )}
          </div>
        </section>
      )}

      {offers.length > 0 && (
        <section>
          <SectionTitle title="Ofertas especiales" />
          <ProductRow products={offers} onAddToCart={onAddToCart} />
        </section>
      )}

      {sectionEnabled(settings?.show_combos) && (
        <StoreCombosSection storeId={storeId} storeSlug={slug} />
      )}

      {sectionEnabled(settings?.show_products) &&
        productsByCategory.map(({ category, items }) => (
          <section key={category.id}>
            <SectionTitle
              title={category.name.trim()}
              action={
                <Link
                  href={categoryPath(slug, category.name)}
                  className="flex items-center gap-1 text-sm font-bold text-[var(--store-accent)] hover:underline"
                >
                  Ver todo <ArrowRight size={16} aria-hidden="true" />
                </Link>
              }
            />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {items.slice(0, 12).map((product) => (
                <SupermarketProductCard key={product.id} product={product} onAddToCart={(item) => onAddToCart(item)} />
              ))}
            </div>
          </section>
        ))}
    </div>
  );
}
