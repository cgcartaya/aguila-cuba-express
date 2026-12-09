"use client";

/* =========================================================
   RELATED PRODUCTS
   Mantiene el contexto de tienda multiempresa.
   Usa <img> normal para imágenes de productos de Supabase.
========================================================= */

import { catalogWeightLabel } from "@/lib/storefront/catalog-filters";
import Image from "next/image";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";

import { useCart } from "@/contexts/CartContext";
import { useStore } from "@/hooks/useStore";
import type { Product } from "@/types/cart";

type ProductImage = {
  image_url: string;
  is_main: boolean;
  position?: number | null;
};

type RelatedProduct = Product & {
  product_images?: ProductImage[];
};

type RelatedProductsProps = {
  products: RelatedProduct[];
};

function getSafeImageUrl(url?: string | null) {
  return url?.trim() || "/placeholder-product.png";
}

export default function RelatedProducts({
  products,
}: RelatedProductsProps) {
  const { addToCart } = useCart();
  const { store } = useStore();

  if (products.length === 0) return null;

  return (
    <section className="mt-10">
      <h2 className="mb-4 text-2xl font-black text-[var(--store-accent)]">
        Productos relacionados
      </h2>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {products.map((item) => {
          const orderedImages =
            item.product_images
              ?.slice()
              .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)) || [];

          const mainImage = getSafeImageUrl(
            orderedImages.find((img) => img.is_main)?.image_url ||
              orderedImages[0]?.image_url ||
              item.image_url
          );

          const outOfStock = Number(item.stock || 0) <= 0;

          const isDefaultStore = store?.slug === "aguila";

          const productUrl =
            store?.slug && !isDefaultStore
              ? `/tienda/${store.slug}/producto/${item.id}`
              : `/tienda/producto/${item.id}`;

          return (
            <article
              key={item.id}
              className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm transition hover:shadow-md"
            >
              <Link prefetch={false} href={productUrl}>
                <div className="relative h-36 overflow-hidden rounded-xl bg-slate-100">
                  <Image
                    src={mainImage}
                    alt={item.name}
                    fill
                    sizes="(max-width: 640px) 50vw, 220px"
                    quality={70}
                    className="object-contain p-2"
                  />
                </div>
              </Link>

              <Link prefetch={false} href={productUrl}>
                <h3 className="mt-3 line-clamp-2 min-h-[40px] text-sm font-bold text-slate-900">
                  {item.name}
                </h3>
              </Link>

              <p className="mt-1 font-black text-[var(--store-accent)]">
                ${Number(item.price).toFixed(2)}
                <span className="ml-2 text-xs font-semibold text-slate-600">{catalogWeightLabel(item)}</span>
              </p>

              <div className="mt-3 space-y-2">
                <Link prefetch={false}
                  href={productUrl}
                  className="block w-full rounded-xl border border-slate-200 py-2 text-center text-sm font-bold text-slate-900 transition hover:bg-slate-50"
                >
                  Ver producto
                </Link>

                {outOfStock ? (
                  <button
                    disabled
                    className="w-full rounded-xl bg-slate-300 py-2 text-sm font-bold text-white"
                  >
                    Agotado
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => addToCart({ ...item, image_url: mainImage })}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--store-accent)] py-2 text-sm font-bold text-white transition hover:brightness-90"
                  >
                    <ShoppingCart size={16} />
                    Agregar
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
