"use client";

import { useEffect, useState } from "react";
import { ShoppingCart, ShieldCheck, Truck } from "lucide-react";

import {
  applyPlatformFee,
  getPlatformFeePercent,
  getPurchaseQuantityLimit,
  getUnitPriceForQuantity,
  normalizeQuantityPriceTiers,
} from "@/lib/storefront/product-quantity-pricing";
import { useStore } from "@/hooks/useStore";
import { getCheckoutSettings } from "@/lib/checkout/settings-service";
import Price from "@/components/tienda/Price";
import ProductShareButton from "@/components/tienda/product-detail/ProductShareButton";

type ProductInfoProps = {
  platformFeeExempt?: boolean | null;
  name: string;
  price: number;
  weightLabel?: string | null;
  description?: string | null;
  tag?: string | null;
  stock: number;
  maxQuantityPerOrder?: number | null;
  priceTiers?: Array<{
    min_quantity: number;
    unit_price: number;
  }> | null;
  quantity: number;
  setQuantity: (value: number | ((prev: number) => number)) => void;
  onAddToCart: () => void;
};

export default function ProductInfo({
  platformFeeExempt,
  name,
  price,
  weightLabel,
  description,
  tag,
  stock,
  maxQuantityPerOrder,
  priceTiers,
  quantity,
  setQuantity,
  onAddToCart,
}: ProductInfoProps) {
  const { store } = useStore();
  const deliveryLabel = useDeliveryLabel(store?.id);
  const feePercent = platformFeeExempt ? 0 : getPlatformFeePercent(store);

  const hasStock = Number(stock) > 0;
  const tiers = normalizeQuantityPriceTiers(priceTiers);

  const maxAllowed = getPurchaseQuantityLimit({
    stock,
    maxQuantityPerOrder,
  });

  const effectivePrice = getUnitPriceForQuantity(
    price,
    quantity,
    tiers,
    feePercent
  );

  const displayBasePrice = applyPlatformFee(Number(price), feePercent);

  const hasQuantityDiscount =
    effectivePrice < displayBasePrice;

  const [expanded, setExpanded] = useState(false);

  return (
    <section className="min-w-0">
      {tag && (
        <span className="inline-block rounded-full bg-red-100 px-3 py-1 text-xs font-black text-red-600">
          {tag}
        </span>
      )}

      <h1 className="mt-3 break-words text-2xl font-black leading-tight sm:text-3xl md:text-5xl">
        {name}
      </h1>

      <div className="mt-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <p className="text-3xl font-black text-[var(--store-accent)]">
            <Price usd={effectivePrice} />
          </p>

          {weightLabel && <span className="text-sm font-semibold text-slate-600">{weightLabel}</span>}

          {hasQuantityDiscount && (
            <span className="text-base font-bold text-slate-400 line-through">
              <Price usd={displayBasePrice} />
            </span>
          )}
        </div>

        {tiers.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {tiers.map((tier) => (
              <span
                key={`${tier.min_quantity}-${tier.unit_price}`}
                className={`rounded-full px-3 py-1 text-xs font-black ${
                  quantity >= tier.min_quantity
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {tier.min_quantity}+ por{" "}
                <Price usd={applyPlatformFee(tier.unit_price, feePercent)} /> c/u
              </span>
            ))}
          </div>
        )}

        {maxQuantityPerOrder != null && (
          <p className="mt-3 text-sm font-black text-amber-700">
            Máximo {maxQuantityPerOrder} unidades por pedido.
          </p>
        )}
      </div>

      <div className="mt-4 rounded-2xl bg-slate-50 p-4">
        {hasStock ? (
          <>
            <p className="text-sm font-black text-green-600">
              En stock
            </p>

            <p className="mt-1 text-sm text-slate-500">
              Quedan {stock} unidades disponibles.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-black text-red-600">
              Agotado
            </p>

            <p className="mt-1 text-sm text-slate-500">
              Producto no disponible actualmente.
            </p>
          </>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-3 text-sm text-slate-600">
        {deliveryLabel && (
          <div className="flex items-center gap-1">
            <Truck size={16} className="text-red-500" />
            {deliveryLabel}
          </div>
        )}

        <div className="flex items-center gap-1">
          <ShieldCheck size={16} className="text-green-600" />
          Compra segura
        </div>
      </div>

      {description && (
        <div className="mt-5">
          <h3 className="mb-2 font-black">
            Descripción
          </h3>

          <p
            className={`break-words leading-relaxed text-slate-600 ${
              !expanded ? "line-clamp-4" : ""
            }`}
          >
            {description}
          </p>

          {description.length > 180 && (
            <button
              type="button"
              onClick={() => setExpanded(!expanded)}
              className="mt-2 font-bold text-blue-700"
            >
              {expanded ? "Ver menos" : "Ver más"}
            </button>
          )}
        </div>
      )}

      {hasStock && (
        <div className="mt-6">
          <p className="mb-3 text-sm font-black">
            Cantidad
          </p>

          <div className="flex w-fit items-center overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() =>
                setQuantity((prev) => Math.max(1, prev - 1))
              }
              disabled={quantity <= 1}
              className="px-5 py-3 text-xl font-black hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            >
              -
            </button>

            <span className="min-w-12 text-center font-black">
              {quantity}
            </span>

            <button
              type="button"
              onClick={() =>
                setQuantity((prev) =>
                  Math.min(maxAllowed, prev + 1)
                )
              }
              disabled={quantity >= maxAllowed}
              className="px-5 py-3 text-xl font-black hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            >
              +
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        disabled={!hasStock}
        onClick={onAddToCart}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--store-accent)] px-5 py-4 text-base font-black text-white transition hover:brightness-90 disabled:bg-slate-300"
      >
        <ShoppingCart size={20} />

        {hasStock
          ? `Agregar ${quantity} al carrito`
          : "Producto agotado"}
      </button>

      <ProductShareButton productName={name} priceUsd={displayBasePrice} storeName={store?.name} />
    </section>
  );
}

// El texto de entrega depende de cómo opera cada tienda (Super Admin →
// Checkout): solo las que envían a Cuba dicen "Entrega en Cuba".
function useDeliveryLabel(storeId?: string) {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    if (!storeId) return;
    let active = true;
    getCheckoutSettings(storeId).then(({ data }) => {
      if (!active) return;
      setLabel(
        data.enabled_cuba
          ? "Entrega en Cuba"
          : data.enabled_delivery
            ? "Entrega a domicilio"
            : data.enabled_pickup
              ? "Recogida en tienda"
              : null
      );
    });
    return () => {
      active = false;
    };
  }, [storeId]);

  return label;
}
