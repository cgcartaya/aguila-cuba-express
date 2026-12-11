"use client";

import { isXpressFreshProduct, XPRESS_PACKAGING_NOTICE } from "@/lib/shipping/xpress-checkout";
import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Minus,
  Package,
  Plus,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Truck,
} from "lucide-react";

import { useCart } from "@/contexts/CartContext";
import { useStore } from "@/hooks/useStore";
import { useCurrency } from "@/contexts/CurrencyContext";
import { DistanceCheckoutSteps } from "@/components/checkout/CheckoutSteps";
import Price from "@/components/tienda/Price";
import { trackAnalyticsEvent } from "@/lib/analytics/client";
import { getHomeFeaturedProductsByStoreId } from "@/lib/services/products";
import { getCombosContainingAnyProduct } from "@/lib/services/combos";
import { createSharedCart } from "@/lib/services/shared-carts";
import StoreComboCard, { type StoreCombo } from "@/components/tienda/combos/StoreComboCard";
import { getPurchaseQuantityLimit } from "@/lib/storefront/product-quantity-pricing";
import { getCheckoutSettings } from "@/lib/checkout/settings-service";
import type { CheckoutSettings } from "@/lib/checkout/types";
import type { Product } from "@/types/cart";

type ProductWithImages = Product & {
  product_images?: Array<{
    image_url: string;
    is_main: boolean;
    position: number | null;
  }> | null;
};

function resolveProductImage(product: ProductWithImages) {
  const main = product.product_images?.find((image) => image.is_main);
  const first = product.product_images
    ?.slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];

  return main?.image_url || first?.image_url || product.image_url || "/placeholder-product.png";
}

export default function CartPageClient() {
  const {
    cart,
    addToCart,
    increaseQuantity,
    decreaseQuantity,
    removeFromCart,
    clearCart,
    inventoryNotice,
    clearInventoryNotice,
  } = useCart();
  const { store } = useStore();
  const { currency } = useCurrency();
  const [featuredProducts, setFeaturedProducts] = useState<Product[]>([]);
  // Combos que incluyen algún producto que ya está en el carrito.
  const [comboRecommendations, setComboRecommendations] = useState<StoreCombo[]>([]);
  const recommendationsRef = useRef<HTMLDivElement>(null);
  const [sharing, setSharing] = useState(false);

  const isDefaultStore = store?.slug === "aguila";
  // Opción por tienda: pedido como "solicitud" sin pago en línea.
  const requestMode = store?.storefront_order_request_mode === true;
  const storeBaseUrl =
    store?.slug && !isDefaultStore ? `/tienda/${store.slug}` : "/tienda";
  const checkoutUrl =
    store?.slug && !isDefaultStore
      ? `/tienda/${store.slug}/checkout`
      : "/tienda/checkout";

  const [checkoutSettings, setCheckoutSettings] = useState<CheckoutSettings | null>(null);
  const storeId = store?.id;
  useEffect(() => {
    if (!storeId) return;
    let active = true;
    void getCheckoutSettings(storeId).then(({ data, error }) => {
      if (active && !error) setCheckoutSettings(data);
    }).catch(() => {});
    return () => { active = false; };
  }, [storeId]);

  const settings = checkoutSettings?.store_id === storeId ? checkoutSettings : null;
  const distanceDelivery = settings?.enabled_delivery && settings.delivery_address_mode === "distance";
  const showDelivery = !settings || settings.enabled_delivery || settings.enabled_cuba;
  const deliveryMessage = requestMode
    ? "Se coordina al confirmar la solicitud"
    : distanceDelivery
      ? "Calcularemos el costo de entrega según tu dirección antes de realizar el pago"
      : settings ? "Se coordina después del pago" : "Las opciones de entrega se muestran al continuar";
  const totalLabel = showDelivery ? "Total provisional" : "Total";
  const quantitySavings = cart.reduce((sum, item) => sum +
    Math.max(0, Number(item.base_price ?? item.price) - Number(item.price)) * item.quantity, 0);

  const total = cart.reduce(
    (sum, item) => sum + Number(item.price) * item.quantity,
    0
  );
  const totalUnits = cart.reduce((sum, item) => sum + item.quantity, 0);

  async function shareCart() {
    if (!store?.id || cart.length === 0 || sharing) return;

    try {
      setSharing(true);

      const { data, error } = await createSharedCart(store.id, cart);
      if (error || !data) throw error || new Error("No se pudo crear el enlace.");

      const shareUrl = `${window.location.origin}${storeBaseUrl}/carrito/${data.id}`;

      const shareData = {
        title: "Mi carrito",
        text: "Mira lo que tengo en el carrito:",
        url: shareUrl,
      };

      if (navigator.share) {
        try {
          await navigator.share(shareData);
          return;
        } catch (shareError) {
          if ((shareError as DOMException)?.name === "AbortError") return;
        }
      }

      await navigator.clipboard.writeText(shareUrl);
      window.alert("Enlace del carrito copiado.");
    } catch (err) {
      console.error("ERROR COMPARTIENDO CARRITO:", err);
      window.alert("No se pudo generar el enlace para compartir.");
    } finally {
      setSharing(false);
    }
  }

  useEffect(() => {
    if (!store?.id || cart.length === 0) return;

    void trackAnalyticsEvent({
      storeId: store.id,
      eventName: "view_cart",
      value: total,
      metadata: { items: cart.length },
    });
  }, [store?.id, cart.length, total]);

  useEffect(() => {
    let active = true;

    async function loadFeaturedProducts() {
      if (!store?.id) {
        setFeaturedProducts([]);
        return;
      }

      const { data, error } = await getHomeFeaturedProductsByStoreId(store.id);
      if (!active) return;

      if (error) {
        console.error("No se pudieron cargar las recomendaciones del carrito:", error);
        setFeaturedProducts([]);
        return;
      }

      const normalized = ((data ?? []) as ProductWithImages[]).map((product) => ({
        ...product,
        image_url: resolveProductImage(product),
      }));

      setFeaturedProducts(normalized);
    }

    void loadFeaturedProducts();
    return () => {
      active = false;
    };
  }, [store?.id]);

  // Combos que incluyen algún producto que el cliente ya tiene en el
  // carrito — "complementa tu pedido con este combo". Se recalcula solo
  // cuando cambia el set de productos del carrito, no en cada render.
  const cartProductIdsKey = useMemo(
    () =>
      cart
        .filter((item) => item.type === "product")
        .map((item) => String(item.id).replace(/^product-/, ""))
        .sort()
        .join(","),
    [cart]
  );

  useEffect(() => {
    let active = true;

    async function loadComboRecommendations() {
      const productIds = cartProductIdsKey ? cartProductIdsKey.split(",") : [];

      if (!store?.id || productIds.length === 0) {
        setComboRecommendations([]);
        return;
      }

      const { data, error } = await getCombosContainingAnyProduct(productIds, store.id, 4);
      if (!active) return;

      if (error) {
        console.error("No se pudieron cargar los combos sugeridos:", error);
        setComboRecommendations([]);
        return;
      }

      setComboRecommendations((data as StoreCombo[]) || []);
    }

    void loadComboRecommendations();
    return () => {
      active = false;
    };
  }, [store?.id, cartProductIdsKey]);

  const visibleComboRecommendations = useMemo(() => {
    const cartComboIds = new Set(
      cart
        .filter((item) => item.type === "combo")
        .map((item) => String(item.id).replace(/^combo-/, ""))
    );

    return comboRecommendations.filter((combo) => !cartComboIds.has(String(combo.id)));
  }, [cart, comboRecommendations]);

  const recommendations = useMemo(() => {
    const cartProductIds = new Set(
      cart
        .filter((item) => item.type === "product")
        .map((item) => String(item.id).replace(/^product-/, ""))
    );

    return featuredProducts
      .filter(
        (product) =>
          !cartProductIds.has(String(product.id)) && Number(product.stock ?? 0) > 0
      )
      .slice(0, 4);
  }, [cart, featuredProducts]);

  function handleAddRecommendation(product: Product) {
    addToCart(product);
  }

  function scrollRecommendations(direction: "left" | "right") {
    recommendationsRef.current?.scrollBy({
      left: direction === "left" ? -420 : 420,
      behavior: "smooth",
    });
  }

  return (
    <main className="min-h-screen bg-[#f5f7fb] px-4 pb-[calc(9rem+env(safe-area-inset-bottom))] pt-6 text-slate-900 sm:pt-8 lg:pb-8">
      <div className="mx-auto max-w-6xl">
        {distanceDelivery && !requestMode ? (
          <div className="mx-auto max-w-xl">
            <DistanceCheckoutSteps current="cart" cartUrl={`${storeBaseUrl}/cart`} />
          </div>
        ) : (
          <div className="mx-auto mb-8 flex max-w-xl items-center justify-between">
            {[
              { label: "Carrito", icon: ShoppingBag, active: true },
              { label: "Pago", icon: CreditCard, active: false },
              { label: "Entrega", icon: Truck, active: false },
            ].map((step, index) => {
              const Icon = step.icon;
              return (
                <div key={step.label} className="contents">
                  <div className="flex flex-col items-center gap-2">
                    <span
                      className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-sm ${
                        step.active
                          ? "border-[var(--store-accent)] bg-[var(--store-accent)] text-white"
                          : "border-slate-200 bg-white text-slate-400"
                      }`}
                    >
                      <Icon size={18} />
                    </span>
                    <span
                      className={`text-xs font-black ${
                        step.active ? "text-blue-700" : "text-slate-400"
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                  {index < 2 && <span className="mb-6 h-px flex-1 bg-slate-200" />}
                </div>
              );
            })}
          </div>
        )}

        <Link
          href={storeBaseUrl}
          className="inline-flex items-center gap-2 text-sm font-black text-blue-700 transition hover:text-blue-900"
        >
          <ArrowLeft size={17} /> Volver a la tienda
        </Link>

        {inventoryNotice && (
          <div className="mt-4 flex items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">
            <span>{inventoryNotice}</span>
            <button
              type="button"
              onClick={clearInventoryNotice}
              className="shrink-0 text-xs font-black text-amber-700 underline"
            >
              Entendido
            </button>
          </div>
        )}

        {cart.length === 0 ? (
          <div className="mx-auto mt-8 max-w-xl rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-blue-50 text-blue-700">
              <ShoppingBag size={28} />
            </span>
            <h1 className="mt-5 text-2xl font-black">Tu carrito está vacío</h1>
            <p className="mt-2 text-sm font-semibold text-slate-500">
              Explora la tienda y agrega los productos que necesitas.
            </p>
            <Link
              href={storeBaseUrl}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[var(--store-accent)] px-6 py-3 font-black text-white transition hover:brightness-90"
            >
              Ir a la tienda <ArrowRight size={17} />
            </Link>
          </div>
        ) : (
          <div className="mt-5 grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_370px]">
            <div className="min-w-0">
              <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
                <div>
                  <h1 className="text-3xl font-black">Tu carrito</h1>
                  <p className="mt-1 text-sm font-semibold text-slate-500">
                    {totalUnits} {totalUnits === 1 ? "producto" : "productos"}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={shareCart}
                    disabled={sharing}
                    className="inline-flex items-center gap-1.5 text-xs font-black text-blue-700 transition hover:text-blue-900 disabled:opacity-50"
                  >
                    <Share2 size={14} /> {sharing ? "Generando..." : "Compartir carrito"}
                  </button>

                  <button
                    type="button"
                    onClick={clearCart}
                    className="inline-flex items-center gap-1.5 text-xs font-black text-red-600 transition hover:text-red-800"
                  >
                    <Trash2 size={14} /> Vaciar carrito
                  </button>
                </div>
              </div>

              {store?.storefront_fresh_products_notice && cart.some((item) => isXpressFreshProduct(item.category)) && (
                <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-800">{XPRESS_PACKAGING_NOTICE}</p>
              )}
              <section className="mt-5 space-y-3">
                {cart.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
                  >
                    <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-3 sm:grid-cols-[104px_minmax(0,1fr)_110px] sm:items-center sm:gap-4">
                      <div className="relative aspect-square w-full max-w-[104px] overflow-hidden rounded-xl bg-slate-50">
                        <Image
                          src={item.image_url || "/placeholder-product.png"}
                          alt={item.name}
                          fill
                          sizes="(min-width: 640px) 104px, 72px"
                          className="object-contain p-2"
                        />
                      </div>

                      <div className="min-w-0">
                        {item.type === "combo" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--store-accent-soft)] px-2.5 py-1 text-xs font-bold">
                            <Package size={12} /> Combo
                          </span>
                        )}
                        <h2 className="mt-2 text-base font-black leading-snug sm:text-lg">
                          {item.name}
                        </h2>
                        <p className="mt-1 text-sm font-semibold text-slate-500">
                          Precio unidad: <Price usd={Number(item.price)} />
                        </p>
                        {item.type === "product" &&
                          Number(item.base_price ?? item.price) > Number(item.price) && (
                            <p className="mt-1 text-xs font-black text-emerald-700">
                              Descuento por cantidad aplicado
                            </p>
                          )}

                        <div className="mt-3 flex flex-wrap items-center gap-1 sm:gap-3">
                          <div className="flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1">
                            <button
                              type="button"
                              onClick={() => decreaseQuantity(item.id)}
                              className="flex h-11 w-11 items-center justify-center rounded-lg bg-white shadow-sm"
                              aria-label={`Quitar uno de ${item.name}`}
                            >
                              <Minus size={15} />
                            </button>
                            <span className="min-w-6 text-center sm:min-w-9 text-sm font-black">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => increaseQuantity(item.id)}
                              disabled={
                                item.type === "product" &&
                                item.quantity >=
                                  getPurchaseQuantityLimit({
                                    stock: item.stock,
                                    maxQuantityPerOrder: item.max_quantity_per_order,
                                  })
                              }
                              className="flex h-11 w-11 items-center justify-center rounded-lg bg-white shadow-sm disabled:cursor-not-allowed disabled:text-slate-300"
                              aria-label={`Agregar uno de ${item.name}`}
                            >
                              <Plus size={15} />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeFromCart(item.id)}
                            className="inline-flex size-11 items-center justify-center rounded-xl text-slate-500 transition hover:bg-red-50 hover:text-red-700"
                            aria-label={`Eliminar ${item.name} del carrito`}
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      </div>

                      <div className="col-span-2 flex items-center justify-between border-t border-slate-100 pt-3 sm:col-span-1 sm:block sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0 sm:text-right">
                        <p className="text-xs font-bold text-slate-400">Subtotal</p>
                        <p className="mt-1 text-xl font-black">
                          <Price usd={Number(item.price) * item.quantity} />
                        </p>
                      </div>
                    </div>
                  </article>
                ))}
              </section>

              {visibleComboRecommendations.length > 0 && (
                <section className="mt-8">
                  <div className="flex items-center gap-2">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-green-50 text-green-600">
                      <Package size={17} />
                    </span>
                    <div>
                      <h2 className="text-xl font-black">Complementa tu pedido con un combo</h2>
                      <p className="text-xs font-semibold text-slate-500">
                        Incluyen algo que ya tienes en el carrito
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {visibleComboRecommendations.map((combo) => (
                      <StoreComboCard
                        key={combo.id}
                        combo={combo}
                        storeSlug={isDefaultStore ? undefined : store?.slug}
                      />
                    ))}
                  </div>
                </section>
              )}

              {recommendations.length > 0 && (
                <section className="mt-8">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                        <Sparkles size={17} />
                      </span>
                      <div>
                        <h2 className="text-xl font-black">Completa tu pedido</h2>
                        <p className="text-xs font-semibold text-slate-500">
                          Productos destacados de esta tienda
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => scrollRecommendations("left")}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-900 shadow-sm transition hover:border-blue-300 hover:bg-blue-50"
                        aria-label="Ver productos anteriores"
                      >
                        <ChevronLeft size={18} />
                      </button>
                      <button
                        type="button"
                        onClick={() => scrollRecommendations("right")}
                        className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-900 shadow-sm transition hover:border-blue-300 hover:bg-blue-50"
                        aria-label="Ver más productos"
                      >
                        <ChevronRight size={18} />
                      </button>
                    </div>
                  </div>

                  <div
                    ref={recommendationsRef}
                    className="mt-4 flex snap-x snap-proximity gap-3 overflow-x-auto overscroll-x-contain pb-3 pr-3 [scrollbar-width:none] [touch-action:pan-x_pan-y] [-webkit-overflow-scrolling:touch] [&::-webkit-scrollbar]:hidden"
                  >
                    {recommendations.map((product) => (
                      <article
                        key={product.id}
                        className="min-w-[190px] max-w-[190px] snap-start overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                      >
                        <div className="relative aspect-[4/3] bg-slate-50">
                          <Image
                            src={product.image_url || "/placeholder-product.png"}
                            alt={product.name}
                            fill
                            sizes="190px"
                            className="object-contain p-3"
                          />
                        </div>
                        <div className="p-3">
                          <h3 className="line-clamp-2 min-h-10 text-sm font-black leading-tight">
                            {product.name}
                          </h3>
                          <div className="mt-3 flex items-center justify-between gap-2">
                            <span className="font-black">
                              <Price usd={Number(product.price)} />
                            </span>
                            <button
                              type="button"
                              onClick={() => handleAddRecommendation(product)}
                              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--store-accent)] text-white transition hover:brightness-90 active:scale-95"
                              aria-label={`Agregar ${product.name}`}
                            >
                              <Plus size={18} />
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              <Link
                href={storeBaseUrl}
                className="mt-7 inline-flex items-center gap-2 rounded-xl border-2 border-[var(--store-accent)] bg-white px-5 py-3 text-sm font-black text-[var(--store-accent)] transition hover:bg-[var(--store-accent-soft)]"
              >
                <ArrowLeft size={16} /> Seguir comprando
              </Link>
            </div>

            <aside className="h-fit overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-24">
              <header className="flex items-center gap-3 border-b border-slate-200 bg-[var(--store-accent-soft)] px-5 py-4">
                <span className="rounded-xl bg-white p-2.5 text-[var(--store-accent)]"><ShoppingBag size={21} /></span>
                <h2 className="text-xl font-black tracking-tight">Resumen del pedido</h2>
              </header>
              <div className="space-y-4 p-5">
                <dl className="space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-slate-600">Subtotal</dt>
                    <dd className="font-bold"><Price usd={total} /></dd>
                  </div>
                  {quantitySavings > 0 && (
                    <div className="flex items-center justify-between gap-4 text-emerald-800">
                      <dt>Ahorro por cantidad incluido</dt>
                      <dd className="font-bold"><Price usd={quantitySavings} /></dd>
                    </div>
                  )}
                  {showDelivery && (
                    <div className="flex items-start justify-between gap-4">
                      <dt className="flex items-center gap-2 text-slate-600"><Truck size={16} /> Entrega</dt>
                      <dd className="max-w-56 text-right text-xs leading-5 text-slate-700">{deliveryMessage}</dd>
                    </div>
                  )}
                </dl>
                <div className="border-t border-slate-200 pt-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-bold">{totalLabel}</span>
                    <span className="text-2xl font-black tracking-tight"><Price usd={total} /></span>
                  </div>
                  {currency !== "USD" && !requestMode && (
                    <p className="mt-1 text-right text-xs text-slate-600">
                      ≈ ${total.toFixed(2)} USD · el cobro se hace en dólares
                    </p>
                  )}
                </div>
                <Link
                  href={checkoutUrl}
                  className="hidden w-full items-center justify-center gap-2 rounded-xl bg-[var(--store-accent)] px-4 py-3.5 text-center font-bold text-white transition hover:brightness-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--store-accent)] lg:flex"
                >
                  {requestMode ? "Continuar con la solicitud" : "Continuar con el pedido"} <ArrowRight size={18} />
                </Link>
                <p className="flex items-center justify-center gap-2 border-t border-slate-200 pt-4 text-sm font-semibold text-slate-600">
                  <ShieldCheck size={18} className="text-[var(--store-accent)]" />
                  {requestMode ? "Solicitud sin pago en línea" : "Compra segura"}
                </p>
              </div>
            </aside>

            <div className="fixed inset-x-0 bottom-[64px] z-40 border-t border-slate-200 bg-white p-3 shadow-[0_-8px_20px_rgba(6,27,58,0.10)] group-has-[:is(input,textarea,select):focus]/store:hidden lg:hidden">
              <div className="mx-auto flex max-w-xl items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    {showDelivery ? "Subtotal" : "Total"}
                  </p>
                  <p className="text-xl font-black"><Price usd={total} /></p>
                </div>
                <Link
                  href={checkoutUrl}
                  className="flex min-h-12 touch-manipulation select-none items-center justify-center gap-2 rounded-xl bg-[var(--store-accent)] px-5 py-3 text-sm font-black text-white shadow-lg transition active:scale-[0.98]"
                >
                  Continuar <ArrowRight size={17} />
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
