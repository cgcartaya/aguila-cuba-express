"use client";

/* =========================================================
   TARJETA DE PRODUCTO · PLANTILLA SUPERMERCADO

   Misma lógica que ProductCard (comisión de plataforma, precios
   por volumen, stock y límite por pedido); cambia el diseño:
   insignias, precio anterior tachado con % y precio por libra.
========================================================= */

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Minus, Package, Plus, ShoppingCart } from "lucide-react";

import { useCart } from "@/contexts/CartContext";
import { useStore } from "@/hooks/useStore";
import Price from "@/components/tienda/Price";
import { catalogWeightLb } from "@/lib/storefront/catalog-filters";
import {
  applyPlatformFee,
  getPlatformFeePercent,
  getPurchaseQuantityLimit,
  getUnitPriceForQuantity,
  normalizeQuantityPriceTiers,
} from "@/lib/storefront/product-quantity-pricing";
import type { Product } from "@/types/cart";
import { productPath } from "./links";

type Props = {
  product: Product;
  onAddToCart: (product: Product) => void;
};

export default function SupermarketProductCard({ product, onAddToCart }: Props) {
  const { getItemQuantity, increaseQuantity, decreaseQuantity } = useCart();
  const { store } = useStore();

  const feePercent = product.platform_fee_exempt ? 0 : getPlatformFeePercent(store);
  const [imageFailed, setImageFailed] = useState(false);
  const hasImage = Boolean(product.image_url?.trim()) && !imageFailed;
  const imageUrl = product.image_url?.trim() || "";
  const href = productPath(store?.slug, product.id);

  const basePrice = Number(product.price || 0);
  const tiers = normalizeQuantityPriceTiers(product.product_price_tiers);
  const cartItemId = `product-${product.id}`;
  const quantity = getItemQuantity(cartItemId);
  const outOfStock = Number(product.stock || 0) <= 0;
  const maxAllowed = getPurchaseQuantityLimit({
    stock: product.stock,
    maxQuantityPerOrder: product.max_quantity_per_order,
  });

  const price = getUnitPriceForQuantity(basePrice, Math.max(1, quantity), tiers, feePercent);
  const compareBase = Number(product.compare_at_price || 0);
  const comparePrice = compareBase > basePrice ? applyPlatformFee(compareBase, feePercent) : null;
  const discount = comparePrice ? Math.round((1 - price / comparePrice) * 100) : 0;

  const weightLb = catalogWeightLb(product);
  const pricePerLb = weightLb && weightLb > 0 ? price / weightLb : null;

  const badge = outOfStock
    ? { text: "Agotado", className: "bg-slate-700" }
    : product.home_featured_label?.trim()
      ? { text: product.home_featured_label.trim(), className: "bg-red-700" }
      : discount > 0
        ? { text: "Oferta", className: "bg-red-700" }
        : null;

  return (
    <article className="flex h-full flex-col gap-1.5 rounded-xl border border-slate-200 bg-white p-2.5 transition hover:border-[var(--store-accent)] hover:shadow-md">
      <Link prefetch={false} href={href} className="relative block aspect-square w-full overflow-hidden rounded-lg bg-slate-50">
        {hasImage ? (
          <Image
            src={imageUrl}
            alt={product.name}
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 200px"
            quality={70}
            onError={() => setImageFailed(true)}
            className={`object-contain p-3 ${outOfStock ? "opacity-50 grayscale" : ""}`}
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-slate-300" aria-hidden="true">
            <Package size={44} strokeWidth={1.4} />
          </span>
        )}
        {badge && (
          <span className={`absolute bottom-1.5 left-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${badge.className}`}>
            {badge.text}
          </span>
        )}
        {product.delivery_included === true && (
          <span className="absolute right-1.5 top-1.5 rounded bg-emerald-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
            Entrega incluida
          </span>
        )}
      </Link>

      <Link prefetch={false} href={href}>
        <h3 className="line-clamp-2 min-h-[34px] text-[13px] font-semibold leading-tight text-slate-900 hover:underline">
          {product.name}
        </h3>
      </Link>

      <div className="mt-auto flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-[17px] font-extrabold text-slate-900">
          <Price usd={price} />
        </span>
        {comparePrice && (
          <>
            <span className="text-xs text-slate-500 line-through">
              <Price usd={comparePrice} />
            </span>
            <span className="text-[11px] font-bold text-red-700">-{discount}%</span>
          </>
        )}
      </div>

      <p className="min-h-[15px] text-xs text-slate-600">
        {pricePerLb ? (
          <>
            <Price usd={pricePerLb} />/lb
          </>
        ) : null}
      </p>

      {outOfStock ? (
        <button type="button" disabled className="h-9 w-full rounded-lg bg-slate-200 text-sm font-bold text-slate-500">
          Agotado
        </button>
      ) : quantity === 0 ? (
        <button
          type="button"
          onClick={() => onAddToCart({ ...product, image_url: imageUrl })}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-[var(--store-accent)] text-sm font-bold text-white transition hover:brightness-90"
        >
          <ShoppingCart size={16} aria-hidden="true" />
          Agregar
        </button>
      ) : (
        <div className="flex h-9 items-center justify-between rounded-lg border border-slate-300">
          <button
            type="button"
            aria-label={`Quitar uno de ${product.name}`}
            onClick={() => decreaseQuantity(cartItemId)}
            className="flex h-full w-9 items-center justify-center text-slate-900"
          >
            <Minus size={16} />
          </button>
          <span className="text-sm font-bold" aria-live="polite">{quantity}</span>
          <button
            type="button"
            aria-label={`Agregar uno más de ${product.name}`}
            onClick={() => increaseQuantity(cartItemId)}
            disabled={quantity >= maxAllowed}
            className="flex h-full w-9 items-center justify-center rounded-r-lg bg-[var(--store-accent)] text-white disabled:bg-slate-300"
          >
            <Plus size={16} />
          </button>
        </div>
      )}
    </article>
  );
}
