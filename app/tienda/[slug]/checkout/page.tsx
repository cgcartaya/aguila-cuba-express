"use client";
import LymCheckout from "@/components/lym/LymCheckout";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { getWfCargoComboDeliveryFee, getWfCargoComboMunicipalities } from "@/lib/checkout/wfcargo-delivery";
import { CUBA_PROVINCES } from "@/lib/checkout/cuba-provinces";
import { useRouter } from "next/navigation";
import { ArrowLeft, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";

import { supabase } from "@/lib/supabase";
import { normalizeStoreWhatsapp } from "@/lib/utils/store-whatsapp";
import { useCart } from "@/contexts/CartContext";
import { useStore } from "@/hooks/useStore";
import { flushAnalyticsEvents, trackAnalyticsEvent } from "@/lib/analytics/client";
import {
  savePendingMetaPurchase,
  trackMetaInitiateCheckout,
} from "@/lib/analytics/meta-pixel";
import {
  getActiveDeliveryZones,
  getPublicStoreSettings as getStoreSettings,
  type DeliveryZone,
} from "@/lib/services/settings";
import { getCheckoutSettings } from "@/lib/checkout/settings-service";
import {
  createDefaultCheckoutSettings,
  type CheckoutMethod,
  type CheckoutSettings,
} from "@/lib/checkout/types";

import { customerManagementFee, customerManagementFeeLines, isXpressFreshProduct } from "@/lib/shipping/xpress-checkout";
import ProductShipping, { useProductShipping, type ProductShippingQuote } from "@/components/checkout/ProductShipping";
import { CustomerInfoForm } from "@/components/checkout/CustomerInfoForm";
import { RecipientInfoForm } from "@/components/checkout/RecipientInfoForm";
import { DeliveryAddressForm } from "@/components/checkout/DeliveryAddressForm";
import { LocalDeliveryAddressForm } from "@/components/checkout/LocalDeliveryAddressForm";
import Price from "@/components/tienda/Price";
import { USDistanceDeliveryAddressForm } from "@/components/checkout/USDistanceDeliveryAddressForm";
import { METERS_PER_MILE, deliveryMinimumShortfall } from "@/lib/checkout/distance-delivery";
import { DistanceDeliveryAddressForm } from "@/components/checkout/DistanceDeliveryAddressForm";
import { CheckoutMethodSelector } from "@/components/checkout/CheckoutMethodSelector";
import { OrderSummary } from "@/components/checkout/OrderSummary";
import RememberedCustomerBanner from "@/components/checkout/RememberedCustomerBanner";
import CheckoutMinimumUpsell from "@/components/checkout/CheckoutMinimumUpsell";
import CheckoutMinimumAlert from "@/components/checkout/CheckoutMinimumAlert";
import { CheckoutSteps, DistanceCheckoutSteps } from "@/components/checkout/CheckoutSteps";
import { CheckoutContinueBar } from "@/components/checkout/CheckoutContinueBar";
import { emptyDeliveryQuote, hasConfirmedUSDelivery, type CheckoutForm, type CheckoutTotals } from "@/components/checkout/types";
import type { AppliedDiscount } from "@/components/checkout/DiscountCouponBox";
import { CORRAL, isCorralTestPickup, corralCardFeeCents, CARD_PAYMENTS_ENABLED, CARD_SURCHARGE_RATE } from "@/lib/config/features";

import {
  buildWhatsappOrderMessage,
  calculateCheckoutTotals,
  getOriginalCartItemId,
} from "@/lib/utils/checkout";


const initialForm: CheckoutForm = {
  name: "",
  email: "",
  phone: "",
  recipient_name: "",
  recipient_phone: "",
  recipient_phone_alt: "",
  city: "",
  reference: "",
  municipality: "",
  province: "Cienfuegos",
  delivery_zone_id: "",
  exact_address: "",
  delivery_latitude: null,
  delivery_longitude: null,
  delivery_formatted_address: "",
  delivery_distance_meters: null,
  delivery_quoted_fee: null,
  notes: "",
};

// Keep the stored province consistent with the options actually available.
function alignDeliveryProvince(form: CheckoutForm, zones: DeliveryZone[]): CheckoutForm {
  if (!zones.length || zones.some((zone) => (zone.province || "Cienfuegos") === form.province)) return form;
  return { ...form, province: zones[0].province || "Cienfuegos", municipality: "", delivery_zone_id: "" };
}

// PERFIL DEL CLIENTE (sin login): el token vive en localStorage, uno por
// tienda (mismo criterio que el carrito, ver contexts/CartContext.tsx),
// para que un mismo navegador pueda "recordar" a distintas personas en
// distintas tiendas del marketplace sin mezclarlas.
function deviceTokenKey(slug: string) {
  return `tienda_device_${slug || "aguila"}`;
}

function readDeviceToken(slug: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(deviceTokenKey(slug));
  } catch {
    return null;
  }
}

function saveDeviceToken(slug: string, token: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(deviceTokenKey(slug), token);
  } catch {
    // si no se puede guardar, simplemente no se recuerda la próxima vez
  }
}

function forgetDeviceToken(slug: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(deviceTokenKey(slug));
  } catch {
    // no pasa nada si falla — es solo una conveniencia
  }
}

function checkoutDraftKey(slug: string) {
  return `checkout-draft-${slug || "aguila"}`;
}

function clearCheckoutDraft(slug: string) {
  try {
    window.sessionStorage.removeItem(checkoutDraftKey(slug));
  } catch {
    // El borrador es una ayuda; nunca debe bloquear el checkout.
  }
}

// RECORDATORIO DE CARRITO ABANDONADO: antes, el device_token solo se
// creaba DESPUÉS de completar una orden (en create-order/route.ts), así
// que un visitante que nunca terminaba de comprar no tenía ninguna
// identidad para poder recordarle su carrito más tarde. Ahora se genera
// (o se reutiliza) apenas entra al checkout, y ese mismo token es el que
// ya se le manda a create-order al final — no cambia nada del flujo de
// compra existente, solo lo adelanta.
function ensureDeviceToken(slug: string): string {
  const existing = readDeviceToken(slug);
  if (existing) return existing;

  const generated =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `dt-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  saveDeviceToken(slug, generated);
  return generated;
}

export default function CheckoutPage() {
  const router = useRouter();
  const { cart, clearCart, addToCart, syncInventory } = useCart();
  const { store } = useStore();

  // Opciones del checkout por tienda (antes comprobaciones fijas por slug).
  const isYoyo = store?.checkout_local_delivery_choice === true;
  const isWfCargo = store?.checkout_boxes_and_combos === true;
  const freshExpress = store?.checkout_fresh_express === true;
  const requestMode = store?.storefront_order_request_mode === true;
  const [checkoutRuleMap, setCheckoutRuleMap] = useState<Record<string, {
    minimum_order_exempt: boolean;
    delivery_included: boolean;
    delivery_provinces?: string[] | null;
    category?: string | null;
  }>>({});
  const [freshComboIds, setFreshComboIds] = useState<string[]>([]);
  const wfDeliveryItems = isWfCargo ? cart.filter((item) =>
    item.type === "product" && checkoutRuleMap[getOriginalCartItemId(item.id)]?.delivery_provinces?.length
  ) : [];
  const wfComboDelivery = wfDeliveryItems.length > 0;
  const wfMixedCart = wfComboDelivery && wfDeliveryItems.length !== cart.length;
  const boxProductsOnly = isWfCargo && !wfComboDelivery;
  const comboProvinces = CUBA_PROVINCES.filter((province) => getWfCargoComboMunicipalities(province).length > 0 && wfDeliveryItems.every((item) =>
    checkoutRuleMap[getOriginalCartItemId(item.id)].delivery_provinces?.includes(province)
  ));
  const cartUrl = store?.slug ? `/tienda/${store.slug}/cart` : "/tienda/cart";
  const orderUrlBase = "/pedido";

  const [form, setForm] = useState<CheckoutForm>(initialForm);
  // CHECKOUT EN PASOS: antes todos los campos (cliente + destinatario +
  // dirección) se mostraban en una sola pantalla larga antes de llegar
  // al resumen/pago — en móvil eso significaba scrollear mucho antes de
  // poder pagar. Se divide en 3 pasos sin tocar la lógica de validación
  // ni de envío existente (missingCheckoutFields, canCheckout,
  // handleSubmit siguen siendo la misma fuente de verdad).
  const [savedStep, setStep] = useState<1 | 2 | 3>(1);
  const step = boxProductsOnly && savedStep === 2 ? 1 : savedStep;
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [businessWhatsapp, setBusinessWhatsapp] = useState("");
  const [checkoutSettings, setCheckoutSettings] = useState<CheckoutSettings | null>(null);
  const [method, setMethod] = useState<CheckoutMethod>("cuba");
  const hasMileTiers = checkoutSettings?.delivery_address_mode === "distance" && checkoutSettings.delivery_mile_tiers != null;
  const pickupAddress = hasMileTiers && checkoutSettings?.florida_zip_cities && checkoutSettings.enabled_pickup
    ? checkoutSettings.delivery_origin_address.trim() : "";
  const usesUSDistanceDelivery = hasMileTiers && method === "delivery";
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);
  const [loadingCheckout, setLoadingCheckout] = useState(true);
  useEffect(() => {
    if (!isWfCargo && !loadingCheckout && checkoutSettings?.blocks.customer === false) {
      setStep((current) => current === 1 ? 2 : current);
    }
  }, [isWfCargo, loadingCheckout, checkoutSettings?.blocks.customer]);
  const shippingItems = useMemo(() => cart.map(item => ({ item_type: item.type, product_id: item.type === "product" ? getOriginalCartItemId(item.id) : null, combo_id: item.type === "combo" ? getOriginalCartItemId(item.id) : null, quantity: item.quantity })), [cart]);
  const freshExpressRequired = freshExpress && cart.some((item) =>
    item.type === "combo"
      ? freshComboIds.includes(getOriginalCartItemId(item.id))
      : isXpressFreshProduct(checkoutRuleMap[getOriginalCartItemId(item.id)]?.category ?? item.category)
  );
  const hasUSQuote = hasConfirmedUSDelivery(form);
  const productShipping = useProductShipping(isWfCargo || usesUSDistanceDelivery || method === "pickup" ? undefined : store?.id, shippingItems, freshExpressRequired);
  const [appliedDiscount, setAppliedDiscount] = useState<AppliedDiscount | null>(null);
  // Telefono con el que se valido el bono. Si el cliente lo cambia despues
  // de aplicarlo, el bono deja de ser valido para ese numero y hay que
  // quitarlo (y avisar), en vez de dejarlo aplicado en silencio.
  const [discountAppliedForPhone, setDiscountAppliedForPhone] = useState<string | null>(null);
  const [loadingRules, setLoadingRules] = useState(false);
  const [cardSurchargeRate, setCardSurchargeRate] = useState(CARD_SURCHARGE_RATE);
  const [cardPaymentAvailable, setCardPaymentAvailable] = useState(false);
  const [selectedPayment, setPayWith] = useState<"whatsapp" | "card">("whatsapp");
  const cardOnly = store?.slug === CORRAL.slug;
  const payWith = cardOnly ? "card" : selectedPayment;
  const [draftReady, setDraftReady] = useState(false);
  const [showMinimumUpsell, setShowMinimumUpsell] = useState(false);
  const [showMinimumAlert, setShowMinimumAlert] = useState(false);
  // PERFIL DEL CLIENTE (sin login) — reconocimiento por dispositivo.
  // Ver components/checkout/RememberedCustomerBanner.tsx y
  // app/api/checkout/remembered-profile/route.ts.
  const [rememberedProfile, setRememberedProfile] = useState<{
    customer: { name: string; email: string | null; phone: string };
    recipient: {
      recipient_name: string | null;
      recipient_phone: string | null;
      recipient_phone_alt: string | null;
      municipality: string | null;
      zone_name: string | null;
      delivery_zone_id: string | null;
      exact_address: string | null;
      country: string | null;
    } | null;
    recentOrders: Array<{
      id: string;
      order_number: string | null;
      created_at: string;
      total: number;
      items: Array<{
        order_id: string;
        item_type: "product" | "combo";
        product_id: string | null;
        product_name: string;
        quantity: number;
        current_price: number | null;
        current_stock: number | null;
        image_url: string | null;
        available: boolean;
      }>;
    }>;
  } | null>(null);

  useEffect(() => {
    async function loadCheckoutData() {
      if (!store?.id) return;

      try {
        setLoadingCheckout(true);
        const [zonesResponse, storeSettingsResponse, builderResponse, paymentAvailabilityResponse] = await Promise.all([
          getActiveDeliveryZones(store.id),
          getStoreSettings(store.id),
          getCheckoutSettings(store.id),
          fetch(`/api/checkout/payment-availability?storeId=${encodeURIComponent(store.id)}`).then((r) => r.json()).catch(() => ({ available: false })),
        ]);

        if (zonesResponse.error) throw zonesResponse.error;

        const activeZones = zonesResponse.data || [];
        setZones(activeZones);
        if (!store.checkout_boxes_and_combos) setForm((current) => alignDeliveryProvince(current, activeZones));
        setBusinessWhatsapp(
          normalizeStoreWhatsapp(storeSettingsResponse.data?.whatsapp) || ""
        );
        const cardAvailable = Boolean(paymentAvailabilityResponse?.available) && CARD_PAYMENTS_ENABLED;
        setCardSurchargeRate(paymentAvailabilityResponse?.cardSurchargeRate ?? CARD_SURCHARGE_RATE);
        setCardPaymentAvailable(cardAvailable);
        // Tarjeta es el método preferido cuando está disponible; WhatsApp
        // queda como segunda opción, no como la que viene marcada.
        if (cardAvailable) setPayWith("card");

        const settings = builderResponse.data || createDefaultCheckoutSettings(store.id);
        setCheckoutSettings(settings);

        const allowsPickup = settings.enabled_pickup && settings.florida_zip_cities &&
          settings.delivery_address_mode === "distance" && settings.delivery_mile_tiers && settings.delivery_origin_address.trim();
        const allowedDefault =
          (settings.default_method === "pickup" && allowsPickup) ||
          (settings.default_method === "delivery" && settings.enabled_delivery) ||
          (settings.default_method === "cuba" && settings.enabled_cuba);

        setMethod(
          allowedDefault
            ? settings.default_method
            : settings.enabled_delivery
              ? "delivery"
              : allowsPickup ? "pickup" : "cuba"
        );
      } catch (checkoutError: any) {
        console.error("ERROR CARGANDO CHECKOUT:", checkoutError);
        setError("No se pudo cargar la información del checkout.");
      } finally {
        setLoadingCheckout(false);
      }
    }

    void loadCheckoutData();
  }, [store?.id, store?.checkout_boxes_and_combos]);

  // Recupera el formulario si el cliente volvió a la tienda para agregar
  // productos. Caduca en 24 horas y está separado por tienda.
  useEffect(() => {
    if (!store?.slug || loadingCheckout || draftReady) return;
    try {
      const raw = window.sessionStorage.getItem(checkoutDraftKey(store.slug));
      if (raw) {
        const draft = JSON.parse(raw) as {
          form?: Partial<CheckoutForm>;
          step?: number;
          method?: CheckoutMethod;
          payWith?: "whatsapp" | "card";
          savedAt?: number;
        };
        const fresh = Number(draft.savedAt || 0) > Date.now() - 24 * 60 * 60 * 1000;
        if (fresh) {
          if (draft.form) setForm((current) => {
            const restored = { ...current, ...draft.form };
            return store.checkout_boxes_and_combos ? restored : alignDeliveryProvince(restored, zones);
          });
          const draftMethodAllowed = draft.method === "pickup" ? !!pickupAddress : !hasMileTiers ||
            (draft.method === "delivery" && checkoutSettings?.enabled_delivery) ||
            (draft.method === "cuba" && checkoutSettings?.enabled_cuba);
          if (draftMethodAllowed) {
            if (draft.step === 1 || draft.step === 2 || draft.step === 3) {
              const requiresConfirmation = hasMileTiers && draft.method === "delivery" && !hasConfirmedUSDelivery(draft.form);
              if (requiresConfirmation) setForm((current) => ({ ...current, ...emptyDeliveryQuote }));
              setStep(requiresConfirmation && draft.step === 3 ? 2 : draft.step);
            }
            if (draft.method === "pickup" || draft.method === "cuba" || draft.method === "delivery") setMethod(draft.method);
          }
          if (draft.payWith === "whatsapp" || (draft.payWith === "card" && cardPaymentAvailable)) setPayWith(draft.payWith);
        } else {
          clearCheckoutDraft(store.slug);
        }
      }
    } catch {
      clearCheckoutDraft(store.slug);
    } finally {
      setDraftReady(true);
    }
  }, [cardPaymentAvailable, checkoutSettings?.enabled_cuba, checkoutSettings?.enabled_delivery, draftReady,
    pickupAddress, hasMileTiers, loadingCheckout, store?.slug, store?.checkout_boxes_and_combos, zones]);

  // Guarda los datos después de cada cambio. sessionStorage permite ir y
  // volver dentro de la misma pestaña sin dejar datos personales permanentes.
  useEffect(() => {
    if (!store?.slug || !draftReady) return;
    const timeoutId = window.setTimeout(() => {
      try {
        window.sessionStorage.setItem(checkoutDraftKey(store.slug), JSON.stringify({
          form,
          step,
          method,
          payWith,
          savedAt: Date.now(),
        }));
      } catch {
        // Silencioso: el checkout sigue funcionando aunque el navegador bloquee storage.
      }
    }, 250);
    return () => window.clearTimeout(timeoutId);
  }, [draftReady, form, method, payWith, step, store?.slug]);

  // PERFIL DEL CLIENTE (sin login): si este navegador ya tiene un token
  // guardado de una compra anterior en esta tienda, se busca su perfil y
  // se precargan los campos que todavía estén vacíos — nunca se pisa lo
  // que la persona ya haya escrito.
  useEffect(() => {
    if (!store?.id) return;

    const token = readDeviceToken(store.slug || "");
    if (!token) return;

    let active = true;

    fetch(`/api/checkout/remembered-profile?storeId=${encodeURIComponent(store.id)}&token=${encodeURIComponent(token)}`)
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.found) return;

        setRememberedProfile(data);

        setForm((prev) => ({
          ...prev,
          name: prev.name || data.customer.name || "",
          email: prev.email || data.customer.email || "",
          phone: prev.phone || data.customer.phone || "",
          recipient_name: prev.recipient_name || data.recipient?.recipient_name || "",
          recipient_phone: prev.recipient_phone || data.recipient?.recipient_phone || "",
          recipient_phone_alt: prev.recipient_phone_alt || data.recipient?.recipient_phone_alt || "",
          municipality: prev.municipality || data.recipient?.municipality || "",
          delivery_zone_id: prev.delivery_zone_id || data.recipient?.delivery_zone_id || "",
          exact_address: prev.exact_address || data.recipient?.exact_address || "",
          city:
            prev.city ||
            (data.recipient?.country === "Estados Unidos" ? data.recipient?.municipality || "" : ""),
        }));
      })
      .catch(() => {
        // si falla, no pasa nada — el checkout sigue funcionando vacío
      });

    return () => {
      active = false;
    };
  }, [store?.id, store?.slug]);

  function handleForgetProfile() {
    if (store?.slug) forgetDeviceToken(store.slug);
    setRememberedProfile(null);
  }

  function handleReorderItems(
    items: Array<{
      product_id: string | null;
      product_name: string;
      quantity: number;
      current_price: number | null;
      current_stock: number | null;
      image_url: string | null;
    }>
  ) {
    for (const item of items) {
      if (!item.product_id || item.current_price == null) continue;

      addToCart(
        {
          id: item.product_id,
          name: item.product_name,
          price: item.current_price,
          image_url: item.image_url || "/placeholder-product.png",
          stock: item.current_stock ?? undefined,
        },
        item.quantity
      );
    }
  }

  useEffect(() => {
    async function loadCheckoutRules() {
      if (!store?.id || cart.length === 0) { setCheckoutRuleMap({}); return; }
      const productIds = cart.filter((item) => item.type === "product").map((item) => getOriginalCartItemId(item.id));
      if (productIds.length === 0) { setCheckoutRuleMap({}); return; }
      setLoadingRules(true);
      try {
        const [{ data: products, error: productsError }, { data: categories, error: categoriesError }] = await Promise.all([
          supabase.from("products").select("id, category, minimum_order_exempt, delivery_included, delivery_provinces").eq("store_id", store.id).in("id", productIds),
          supabase.from("categories").select("name, minimum_order_exempt, delivery_included").eq("store_id", store.id),
        ]);
        if (productsError) throw productsError;
        if (categoriesError) throw categoriesError;
        const categoryMap = new Map((categories || []).map((category) => [String(category.name).trim().toLowerCase(), category]));
        const nextMap: typeof checkoutRuleMap = {};
        for (const product of products || []) {
          const category = categoryMap.get(String(product.category || "").trim().toLowerCase());
          nextMap[String(product.id)] = {
            minimum_order_exempt: product.minimum_order_exempt ?? category?.minimum_order_exempt ?? false,
            delivery_included: product.delivery_included ?? category?.delivery_included ?? false,
            delivery_provinces: product.delivery_provinces,
            category: product.category,
          };
        }
        setCheckoutRuleMap(nextMap);
      } catch (ruleError) {
        console.error("No se pudieron cargar las reglas especiales del checkout:", ruleError);
        setCheckoutRuleMap({});
      } finally { setLoadingRules(false); }
    }
    void loadCheckoutRules();
  }, [store?.id, cart]);

  useEffect(() => {
    let cancelled = false;
    if (!freshExpress) return;
    const comboIds = cart.filter((item) => item.type === "combo").map((item) => getOriginalCartItemId(item.id));
    if (comboIds.length === 0) return;

    async function loadFreshCombos() {
      const { data, error } = await supabase.from("combo_items")
        .select("combo_id, products(category)")
        .in("combo_id", comboIds);
      if (error) {
        console.error("No se pudieron consultar los productos de los combos:", error);
        return;
      }
      if (!cancelled) {
        setFreshComboIds((data || []).filter(({ products }) => {
          const product = Array.isArray(products) ? products[0] : products;
          return isXpressFreshProduct(product?.category);
        }).map(({ combo_id }) => String(combo_id)));
      }
    }

    void loadFreshCombos();
    return () => { cancelled = true; };
  }, [freshExpress, cart]);

  const checkoutCart = useMemo(() => cart.map((item) => {
    if (item.type !== "product") return item;
    const rule = checkoutRuleMap[getOriginalCartItemId(item.id)];
    return { ...item, minimum_order_exempt: rule?.minimum_order_exempt ?? false, delivery_included: rule?.delivery_included ?? false };
  }), [cart, checkoutRuleMap]);

  const availableZones = useMemo(() => {
    if (!form.municipality) return [];
    return zones.filter((zone) => zone.municipality === form.municipality && (zone.province || "Cienfuegos") === form.province);
  }, [zones, form.municipality, form.province]);

  const selectedZone = useMemo(
    () => zones.find((zone) => zone.id === form.delivery_zone_id && zone.municipality === form.municipality && (zone.province || "Cienfuegos") === form.province) || null,
    [zones, form.delivery_zone_id, form.municipality, form.province]
  );

  const usesDistanceDelivery =
    !boxProductsOnly && method === "delivery" && checkoutSettings?.delivery_address_mode === "distance";

  const cubaTotals = useMemo(
    () => calculateCheckoutTotals(checkoutCart, isWfCargo ? null : selectedZone),
    [isWfCargo, checkoutCart, selectedZone]
  );

  const comboMunicipalities = getWfCargoComboMunicipalities(form.province);
  const wfComboDeliveryFee = wfComboDelivery ? getWfCargoComboDeliveryFee(checkoutCart, form.province) : 0;
  const totals = useMemo<CheckoutTotals>(() => {
    if (wfComboDelivery) {
      return {
        ...cubaTotals,
        shippingCost: wfComboDeliveryFee,
        baseDeliveryFee: wfComboDeliveryFee,
        finalTotal: cubaTotals.subtotal + wfComboDeliveryFee,
        hasFreeDelivery: wfComboDeliveryFee === 0,
      };
    }
    if (productShipping.enabled) {
      const subtotal = cart.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0);
      const shippingCost = productShipping.quote?.amount || 0;
      return { subtotal, shippingCost, finalTotal: subtotal + shippingCost, minimumOrder: 0, baseDeliveryFee: shippingCost, freeDeliveryFrom: 0, hasFreeDelivery: false, missingAmount: 0, minimumOrderExempt: false, deliveryIncludedForAllItems: false };
    }
    if (method === "pickup") return calculateCheckoutTotals(checkoutCart, null);
    if (usesDistanceDelivery) {
      const subtotal = cart.reduce(
        (sum, item) => sum + Number(item.price) * item.quantity,
        0
      );
      const shippingCost = Number(form.delivery_quoted_fee || 0);
      const minimumOrder = usesUSDistanceDelivery ? form.delivery_minimum_order ?? 0 : 0;
      return {
        subtotal,
        minimumOrder,
        baseDeliveryFee: shippingCost,
        freeDeliveryFrom: 0,
        hasFreeDelivery: shippingCost === 0,
        shippingCost,
        finalTotal: subtotal + shippingCost,
        missingAmount: deliveryMinimumShortfall(subtotal, minimumOrder),
        minimumOrderExempt: false,
        deliveryIncludedForAllItems: false,
      };
    }
    if (!isYoyo || method === "cuba") return cubaTotals;

    const subtotal = cart.reduce(
      (sum, item) => sum + Number(item.price) * item.quantity,
      0
    );
    const shippingCost = checkoutSettings?.show_delivery_price
      ? Number(checkoutSettings.fixed_delivery_fee || 0)
      : 0;

    return {
      subtotal,
      minimumOrder: 0,
      baseDeliveryFee: shippingCost,
      freeDeliveryFrom: 0,
      hasFreeDelivery: shippingCost === 0,
      shippingCost,
      finalTotal: subtotal + shippingCost,
      missingAmount: 0,
      minimumOrderExempt: false,
      deliveryIncludedForAllItems: false,
    };
  }, [checkoutCart, wfComboDelivery, wfComboDeliveryFee, productShipping.enabled, productShipping.quote, cart, checkoutSettings, cubaTotals, form.delivery_quoted_fee, form.delivery_minimum_order, isYoyo, method, usesDistanceDelivery, usesUSDistanceDelivery]);

  const testPickup = isCorralTestPickup(store?.slug, method === "pickup", shippingItems, totals.subtotal);
  const managementFee = testPickup ? 0 : cardOnly ? CORRAL.handling : customerManagementFee(freshExpress, freshExpressRequired);
  const discountAmount = testPickup ? 0 : Math.min(appliedDiscount?.discountAmount || 0, totals.finalTotal);
  const beforeCard = Math.max(totals.finalTotal - discountAmount, 0) + managementFee;
  const finalTotalWithDiscount = beforeCard + (cardOnly && !testPickup ? corralCardFeeCents(Math.round(beforeCard * 100)) / 100 : 0);

  useEffect(() => {
    if (!store?.id || cart.length === 0) return;
    trackMetaInitiateCheckout(cart, Number(finalTotalWithDiscount));
    void trackAnalyticsEvent({
      storeId: store.id,
      eventName: "begin_checkout",
      value: Number(finalTotalWithDiscount),
      metadata: { items: cart.length, fulfillmentMethod: method },
    });
  }, [store?.id, cart.length, method]);

  // RECORDATORIO DE CARRITO ABANDONADO: guarda un snapshot liviano
  // (nombre/email/teléfono + items) apenas hay suficiente info de
  // contacto, con un pequeño debounce para no pegarle a la API en cada
  // tecla. Nunca bloquea el checkout ni muestra error si falla — ver
  // app/api/checkout/session-snapshot/route.ts.
  useEffect(() => {
    if (!store?.id || cart.length === 0) return;
    if (!form.email.trim() && form.phone.trim().length < 7) return;

    const token = ensureDeviceToken(store.slug || "");

    const timeoutId = window.setTimeout(() => {
      fetch("/api/checkout/session-snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId: store.id,
          deviceToken: token,
          name: form.name,
          email: form.email,
          phone: form.phone,
          method,
          subtotal: totals.subtotal,
          items: cart.map((item) => ({
            name: item.name,
            quantity: item.quantity,
            price: item.price,
          })),
        }),
      }).catch(() => {
        // Silencioso a propósito — esto es solo para el recordatorio,
        // nunca debe interrumpir la compra.
      });
    }, 1200);

    return () => window.clearTimeout(timeoutId);
  }, [store?.id, store?.slug, cart, form.name, form.email, form.phone, method, totals.subtotal]);

  const municipalityHasNoZones =
    Boolean(form.municipality) && !loadingCheckout && availableZones.length === 0;

  const canCheckout = useMemo(() => {
    const customerRequired = isWfCargo || checkoutSettings?.blocks.customer !== false;
    const customerComplete = !customerRequired || (
      Boolean(form.name.trim()) &&
      Boolean(form.email.trim()) &&
      Boolean(form.phone.trim())
    );
    if (wfComboDelivery) return !wfMixedCart && customerComplete &&
      Boolean(form.recipient_name.trim() && form.recipient_phone.trim() &&
        form.exact_address.trim()) && comboMunicipalities.includes(form.municipality) &&
      comboProvinces.some((province) => province === form.province);
    if (boxProductsOnly || method === "pickup") return cart.length > 0 && customerComplete;
    if (productShipping.enabled) return cart.length > 0 && customerComplete && productShipping.ready && Boolean(form.recipient_name.trim()) && Boolean(form.recipient_phone.trim()) && Boolean(form.exact_address.trim());
    if (usesUSDistanceDelivery) {
      return cart.length > 0 && customerComplete && hasUSQuote && totals.missingAmount === 0;
    }
    if (usesDistanceDelivery) {
      return cart.length > 0 && customerComplete &&
        Boolean(form.city.trim()) && Boolean(form.exact_address.trim()) &&
        form.delivery_latitude != null && form.delivery_longitude != null &&
        form.delivery_distance_meters != null && form.delivery_quoted_fee != null;
    }
    if (!isYoyo || method === "cuba") {
      return cart.length > 0 && customerComplete &&
        Boolean(selectedZone) && totals.subtotal >= totals.minimumOrder &&
        Boolean(form.recipient_name.trim()) && Boolean(form.recipient_phone.trim()) &&
        Boolean(form.municipality.trim()) && Boolean(form.delivery_zone_id.trim()) &&
        Boolean(form.exact_address.trim());
    }
    return cart.length > 0 && customerComplete &&
      Boolean(form.city.trim()) && Boolean(form.exact_address.trim());
  }, [boxProductsOnly, isWfCargo, wfComboDelivery, wfMixedCart, comboProvinces, comboMunicipalities, productShipping.enabled, productShipping.ready, cart, form, isYoyo, method, selectedZone, totals, usesDistanceDelivery, usesUSDistanceDelivery, hasUSQuote, checkoutSettings?.blocks.customer]);

  const missingCheckoutFields = useMemo(() => {
    const missing: Array<{ name: keyof CheckoutForm; label: string }> = [];
    const requireField = (name: keyof CheckoutForm, label: string) => {
      if (!String(form[name] || "").trim()) missing.push({ name, label });
    };

    if (isWfCargo || checkoutSettings?.blocks.customer !== false) {
      requireField("name", "nombre del cliente");
      requireField("email", "email");
      requireField("phone", "teléfono del cliente");
    }

    if (boxProductsOnly || method === "pickup") return missing;

    if (wfComboDelivery) {
      requireField("recipient_name", "nombre del destinatario");
      requireField("recipient_phone", "teléfono del destinatario");
      if (!comboProvinces.some((province) => province === form.province)) {
        missing.push({ name: "province", label: "provincia de entrega disponible" });
      }
      if (!comboMunicipalities.includes(form.municipality)) {
        missing.push({ name: "municipality", label: "municipio de entrega disponible" });
      }
      requireField("exact_address", "dirección de entrega");
    } else if (productShipping.enabled) {
      requireField("recipient_name", "nombre del destinatario");
      requireField("recipient_phone", "teléfono del destinatario");
      requireField("exact_address", "dirección completa del destinatario");
    } else if (isYoyo && method === "delivery" && !usesDistanceDelivery) {
      requireField("city", "ciudad");
      requireField("exact_address", "dirección de entrega");
    } else if (usesUSDistanceDelivery) {
      if (!hasUSQuote) {
        missing.push({ name: "us_delivery_address", label: "dirección de EE. UU. verificada" });
      }
    } else if (usesDistanceDelivery) {
      requireField("city", "ciudad");
      requireField("exact_address", "dirección de entrega");
      if (form.delivery_latitude == null || form.delivery_longitude == null || form.delivery_distance_meters == null) {
        missing.push({ name: "exact_address", label: "ubicación confirmada en el mapa" });
      }
    } else {
      requireField("recipient_name", "nombre del destinatario");
      requireField("recipient_phone", "teléfono del destinatario");
      requireField("municipality", "municipio");
      if (!selectedZone) {
        missing.push({ name: "delivery_zone_id", label: "zona de entrega" });
      }
      requireField("exact_address", "dirección de entrega");
    }

    return missing;
  }, [boxProductsOnly, isWfCargo, wfComboDelivery, comboProvinces, comboMunicipalities, productShipping.enabled, form, isYoyo, method, selectedZone, usesDistanceDelivery, usesUSDistanceDelivery, hasUSQuote, checkoutSettings?.blocks.customer]);

  // Mismo array de missingCheckoutFields, solo separado por a qué paso
  // pertenece cada campo — así el paso 1 (datos del cliente) y el paso 2
  // (destinatario/dirección) se validan cada uno con sus propios campos,
  // sin duplicar la lógica de qué es obligatorio.
  const CUSTOMER_STEP_FIELDS: Array<keyof CheckoutForm> = ["name", "email", "phone"];
  const step1MissingFields = missingCheckoutFields.filter((field) =>
    CUSTOMER_STEP_FIELDS.includes(field.name)
  );
  const step2MissingFields = missingCheckoutFields.filter(
    (field) => !CUSTOMER_STEP_FIELDS.includes(field.name)
  );

  function goToStep(nextStep: 1 | 2 | 3) {
    if (nextStep > step && wfMixedCart) {
      showCheckoutError("Haz un pedido separado para los combos de alimentos y los artículos para completar caja.");
      return;
    }
    if (boxProductsOnly && nextStep === 2) nextStep = 3;
    if (!isWfCargo && checkoutSettings?.blocks.customer === false && nextStep === 1) nextStep = 2;
    // Retroceder nunca necesita validación.
    if (nextStep < step) {
      setError("");
      setStep(nextStep);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (step === 1 && nextStep >= 2 && step1MissingFields.length > 0) {
      const first = step1MissingFields[0];
      showCheckoutError(
        `Falta completar: ${step1MissingFields.map((f) => f.label).join(", ")}.`,
        first.name
      );
      return;
    }

    if (nextStep === 3 && productShipping.enabled && !productShipping.ready) { showCheckoutError(productShipping.error || "Selecciona servicio, modalidad y destino y espera el cálculo del envío."); return; }

    if (step === 2 && nextStep === 3 && step2MissingFields.length > 0) {
      const first = step2MissingFields[0];
      showCheckoutError(
        `Falta completar: ${step2MissingFields.map((f) => f.label).join(", ")}.`,
        first.name
      );
      return;
    }

    if (method !== "pickup" && nextStep === 3 && (selectedZone || usesUSDistanceDelivery) && totals.missingAmount > 0) {
      setShowMinimumAlert(true);
      if (usesUSDistanceDelivery) return;
    }

    setError("");
    setStep(nextStep);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showCheckoutError(message: string, fieldName?: keyof CheckoutForm) {
    setError(message);

    if (!fieldName) return;

    window.requestAnimationFrame(() => {
      const field = document.querySelector<HTMLElement>(`[name="${fieldName}"]`);
      field?.scrollIntoView({ behavior: "smooth", block: "center" });
      field?.focus();
    });
  }

  function handleChange(
    event: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >
  ) {
    const { name, value } = event.target;
    // Solo se quita el bono si el telefono realmente cambio respecto al
    // que se uso para validarlo (antes se borraba en cada tecla, incluso
    // sin cambios reales, y quedaba sin avisar).
    if (name === "phone" && appliedDiscount && value !== discountAppliedForPhone) {
      setAppliedDiscount(null);
      setDiscountAppliedForPhone(null);
      setError("El bono se quitó porque cambiaste el teléfono. Puedes volver a aplicarlo si sigue siendo válido para este número.");
    }

    setForm((current) => {
      if (name === "province") {
        return { ...current, province: value, municipality: "", delivery_zone_id: "" };
      }
      if (name === "municipality") {
        return { ...current, municipality: value, delivery_zone_id: "" };
      }
      if (usesDistanceDelivery && (name === "exact_address" || name === "city")) {
        return {
          ...current,
          [name]: value,
          delivery_latitude: null,
          delivery_longitude: null,
          delivery_formatted_address: "",
          delivery_distance_meters: null,
          delivery_quoted_fee: null,
        };
      }
      return { ...current, [name]: value };
    });
  }

  function updateDeliveryLocation(patch: Partial<CheckoutForm>) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function applyDiscount(discount: AppliedDiscount) {
    setAppliedDiscount(discount);
    setDiscountAppliedForPhone(form.phone);
  }

  function removeDiscount() {
    setAppliedDiscount(null);
    setDiscountAppliedForPhone(null);
  }

  function changeMethod(nextMethod: CheckoutMethod) {
    if (nextMethod === "pickup" && !pickupAddress) return;
    setMethod(nextMethod);
    setError("");
    removeDiscount();
  }

  function buildOrderItemsBase() {
    return cart.map((item) => {
      const originalId = getOriginalCartItemId(item.id);
      return {
        item_type: item.type,
        product_id: item.type === "product" ? originalId : null,
        combo_id: item.type === "combo" ? originalId : null,
        product_name: item.name,
        quantity: item.quantity,
        price: Number(item.price),
        subtotal: Number(item.price) * item.quantity,
      };
    });
  }

  async function createOrderSecure(orderItems: ReturnType<typeof buildOrderItemsBase>) {
    const response = await fetch("/api/checkout/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productShipping: productShipping.enabled ? { rate_id: productShipping.rateId } : null,
        storeId: store?.id,
        method: typeof method !== "undefined" ? method : "cuba",
        isLocalDelivery:
          typeof isYoyo !== "undefined" && typeof method !== "undefined"
            ? isYoyo && method === "delivery"
            : false,
        form,
        zoneId: boxProductsOnly ? null : selectedZone?.id || null,
        items: orderItems,
        discountCampaignId: testPickup ? null : appliedDiscount?.campaignId || null,
        discountCode: testPickup ? null : appliedDiscount?.code || null,
        customerPhone: form.phone,
        intendedPaymentMethod: payWith,
        deviceToken: ensureDeviceToken(store?.slug || ""),
      }),
    });

    const result = await response.json().catch(() => null);

    if (!response.ok || !result?.success || !result?.order) {
      if (result?.code === "DELIVERY_QUOTE_CHANGED") {
        updateDeliveryLocation(emptyDeliveryQuote);
        setStep(2);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      if (
        result?.code === "OUT_OF_STOCK" &&
        Array.isArray(result?.inventory)
      ) {
        syncInventory(
          result.inventory.map(
            (item: { productId: string; available: number }) => ({
              productId: String(item.productId),
              stock: Number(item.available || 0),
            })
          )
        );
      }

      throw new Error(
        result?.message ||
          "El inventario cambió mientras realizabas la compra. No se realizó ningún cobro."
      );
    }

    // Recuerda a este cliente en este navegador para la próxima compra —
    // ver deviceTokenKey() más arriba y RememberedCustomerBanner.
    if (result.deviceToken && store?.slug) {
      saveDeviceToken(store.slug, result.deviceToken);
    }

    return result.order as {
      id: string;
      order_number?: string | null;
      zelle_info?: string | null;
      subtotal: number;
      delivery_fee: number;
      customer_management_fee?: number;
      shipping_details: ProductShippingQuote | null;
      delivery_formatted_address?: string;
      delivery_distance_meters?: number;
      delivery_city?: string;
      discount_amount: number;
      total: number;
    };
  }

  function buildYoyoWhatsappMessage(orderNumber: string, orderUrl: string) {
    const products = cart
      .map(
        (item) =>
          `*${item.quantity}x* ${item.name}: $${(
            Number(item.price) * item.quantity
          ).toFixed(2)}`
      )
      .join("\n\n");

    const deliverySection = method === "pickup" ? "RECOGIDA EN TIENDA · " + pickupAddress :
      method === "delivery"
        ? `ENTREGA A DOMICILIO\nCiudad: ${form.city}\nDirección: ${form.exact_address}${
            form.reference ? `\nReferencia: ${form.reference}` : ""
          }`
        : `ENVÍO A CUBA\nDestinatario: ${form.recipient_name}\nTeléfono: ${
            form.recipient_phone
          }${form.recipient_phone_alt ? `\nTeléfono alternativo: ${form.recipient_phone_alt}` : ""}\nProvincia: ${form.province}\nMunicipio: ${form.municipality}\nZona: ${selectedZone?.zone_name || ""}\nDirección: ${form.exact_address}`;

    return encodeURIComponent(`${store?.name || "Tienda"}
--------------------
PEDIDO NUEVO
Orden: ${orderNumber}

CLIENTE
Nombre: ${form.name}
Teléfono: ${form.phone}
Email: ${form.email}

${deliverySection}

PRODUCTOS
${products}

RESUMEN
Subtotal: $${totals.subtotal.toFixed(2)}${
      totals.shippingCost > 0 ? `\nDelivery: $${totals.shippingCost.toFixed(2)}` : ""
    }${customerManagementFeeLines(managementFee).map(({ label, amount }) => `\n${label}: $${amount.toFixed(2)}`).join("")}${
      appliedDiscount
        ? `\nDescuento (${appliedDiscount.code}): -$${discountAmount.toFixed(2)}`
        : ""
    }
TOTAL: $${finalTotalWithDiscount.toFixed(2)}

NOTAS
${method === "pickup" ? "Recogida en tienda" : form.notes || "Sin notas"}

Ver pedido:
${orderUrl}`);
  }

  function buildDistanceWhatsappMessage(orderNumber: string, orderUrl: string, order: Awaited<ReturnType<typeof createOrderSecure>>) {
    const products = cart.map((item) => `*${item.quantity}x* ${item.name}: $${(Number(item.price) * item.quantity).toFixed(2)}`).join("\n");
    const meters = order.delivery_distance_meters ?? form.delivery_distance_meters;
    const distance = meters == null ? "-" : usesUSDistanceDelivery
      ? `${(meters / METERS_PER_MILE).toFixed(2)} millas`
      : `${(meters / 1000).toFixed(2)} km`;
    return encodeURIComponent(`${store?.name || "Tienda"}\nPEDIDO NUEVO\nOrden: ${orderNumber}\n\nCLIENTE\nNombre: ${form.name}\nTeléfono: ${form.phone}\nEmail: ${form.email}\n\nENTREGA\nCiudad: ${order.delivery_city ?? form.city}\nDirección: ${order.delivery_formatted_address ?? form.exact_address}${form.reference ? `\nReferencia: ${form.reference}` : ""}\nDistancia por carretera: ${distance}\n\nPRODUCTOS\n${products}\n\nRESUMEN\nSubtotal: $${Number(order.subtotal).toFixed(2)}\nDelivery: $${Number(order.delivery_fee).toFixed(2)}\nTOTAL: $${Number(order.total).toFixed(2)}\n\nVer pedido:\n${orderUrl}`);
  }

  function continueToWhatsappStep(params: {
    orderNumber: string;
    orderUrl: string;
    whatsappMessage: string;
    totalUsd: number;
    zelleInfo?: string | null;
  }) {
    if (store?.slug) clearCheckoutDraft(store.slug);
    const host = window.location.hostname
      .replace(/^www\./, "")
      .toLowerCase();

    const isPlatformHost =
      host === "perlamarketplace.com" ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host.endsWith(".vercel.app");

    const storeUrl = isPlatformHost
      ? store?.slug
        ? `/tienda/${store.slug}`
        : "/tienda"
      : store?.has_landing
        ? "/tienda"
        : "/";

    window.sessionStorage.setItem(
      "perla_pending_whatsapp_order",
      JSON.stringify({
        orderNumber: params.orderNumber,
        orderUrl: params.orderUrl,
        storeUrl,
        businessWhatsapp,
        whatsappMessage: params.whatsappMessage,
        paymentMethod: payWith === "whatsapp" ? "zelle" : "other",
        zelleInfo: params.zelleInfo ?? "",
        totalUsd: params.totalUsd,
      })
    );

    // La orden ya fue creada correctamente en el servidor.
    // A partir de aquí el carrito no representa una compra pendiente:
    // lo limpiamos antes de entrar a la pantalla de éxito para impedir
    // duplicados accidentales y para que otra pestaña no recupere la compra vieja.
    productShipping.clearSelection();
    clearCart();

    router.push(
      `/tienda/success?order=${encodeURIComponent(params.orderNumber)}`
    );
  }

  async function handleSubmit() {
    if (submittingRef.current) return;
    setError("");

    if (!store?.id) return showCheckoutError("No se pudo identificar la tienda del pedido. Recarga la página e inténtalo otra vez.");
    if (cardOnly && !cardPaymentAvailable) return showCheckoutError("Pago con tarjeta no disponible. Intenta de nuevo más tarde.");
    if (payWith === "whatsapp" && !businessWhatsapp) return showCheckoutError("Esta tienda todavía no tiene WhatsApp configurado.");
    if (cart.length === 0) return showCheckoutError("Tu carrito está vacío.");
    if (productShipping.enabled && !productShipping.ready) return showCheckoutError(productShipping.error || "Selecciona servicio, modalidad y destino y espera el cálculo del envío.");
    if (wfMixedCart) return showCheckoutError("Haz un pedido separado para los combos de alimentos y los artículos para completar caja.");
    if ((!boxProductsOnly || isWfCargo) && loadingRules) return showCheckoutError("Espera un momento mientras verificamos las reglas de entrega.");

    if (missingCheckoutFields.length > 0) {
      const firstMissing = missingCheckoutFields[0];
      const labels = missingCheckoutFields.map((field) => field.label);
      return showCheckoutError(
        `Falta completar: ${labels.join(", ")}.`,
        firstMissing.name
      );
    }

    if (totals.missingAmount > 0) {
      showCheckoutError(
        `La compra mínima para esta zona es de $${totals.minimumOrder.toFixed(2)}. Te faltan $${totals.missingAmount.toFixed(2)}.`
      );
      setShowMinimumAlert(true);
      return;
    }

    if (!canCheckout) {
      return showCheckoutError("Revisa los datos del pedido antes de continuar.");
    }

    try {
      submittingRef.current = true;
      setLoading(true);
      const orderItemsBase = buildOrderItemsBase();
      const order = await createOrderSecure(orderItemsBase);

      const orderNumber = order.order_number || order.id;
      savePendingMetaPurchase(orderNumber, cart, Number(order.total));

      if (payWith === "card") {
        const payResponse = await fetch("/api/checkout/pay-with-card", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: order.id,
            storeId: store.id,
          }),
        });
        const payResult = await payResponse.json().catch(() => null);

        if (!payResponse.ok || !payResult?.success || !payResult?.url) {
          throw new Error(payResult?.message || "No se pudo iniciar el cobro con tarjeta.");
        }

        void trackAnalyticsEvent({
          storeId: store.id,
          eventName: "order_created",
          orderId: order.id,
          value: Number(order.total),
          metadata: {
            orderNumber,
            items: cart.length,
            fulfillmentMethod: method,
            discountCode: testPickup ? null : appliedDiscount?.code || null,
            discountAmount: Number(order.discount_amount),
            paymentMethod: "card",
          },
        });

        await flushAnalyticsEvents();

        if (store?.slug) clearCheckoutDraft(store.slug);
        productShipping.clearSelection();
        window.location.href = payResult.url;
        return;
      }

      const orderUrl = `${window.location.origin}${orderUrlBase}/${orderNumber}`;
      const whatsappMessage = wfComboDelivery
        ? encodeURIComponent([store.name, `Pedido ${orderNumber} · Combos de alimentos`, form.name, form.phone,
            `Destinatario: ${form.recipient_name} · ${form.recipient_phone}`,
            `${form.province}, ${form.municipality} · ${form.exact_address}`,
            ...cart.map((item) => `${item.quantity}x ${item.name}`),
            Number(order.delivery_fee) > 0 ? `Domicilio: $${Number(order.delivery_fee).toFixed(2)}` : "Transporte incluido", `Total $${Number(order.total).toFixed(2)}`, orderUrl].join("\n"))
        : boxProductsOnly
        ? encodeURIComponent([store.name, `Pedido ${orderNumber} · Productos para completar caja`, form.name,
            form.phone, ...cart.map((item) => `${item.quantity}x ${item.name}`),
            `Total $${Number(order.total).toFixed(2)}`, orderUrl].join("\n"))
        : order.shipping_details
        ? encodeURIComponent(`${store.name}\nPEDIDO NUEVO\nOrden: ${orderNumber}\n\nCLIENTE\n${form.name}\n${form.phone}\n${form.email}\n\nDESTINATARIO\n${form.recipient_name}\n${form.recipient_phone}\n${form.exact_address}\n\nENVÍO POR PESO\n${order.shipping_details.service_name} · ${order.shipping_details.transport_mode}\nDestino: ${order.shipping_details.destination}\nPeso: ${order.shipping_details.weight_lb.toFixed(3)} lb\n\nPRODUCTOS\n${cart.map(item => `${item.quantity}x ${item.name}`).join("\n")}\n\nSubtotal: $${Number(order.subtotal).toFixed(2)}\nEnvío: $${Number(order.delivery_fee).toFixed(2)}${customerManagementFeeLines(Number(order.customer_management_fee)).map(({ label, amount }) => `\n${label}: $${amount.toFixed(2)}`).join("")}\nDescuento: $${Number(order.discount_amount).toFixed(2)}\nTOTAL: $${Number(order.total).toFixed(2)}\nVer pedido: ${orderUrl}`)
        : usesDistanceDelivery
        ? buildDistanceWhatsappMessage(orderNumber, orderUrl, order)
        : isYoyo || method === "pickup"
        ? buildYoyoWhatsappMessage(orderNumber, orderUrl)
        : buildWhatsappOrderMessage({
            storeName: store.name,
            orderNumber,
            form,
            cart,
            selectedZone: selectedZone!,
            subtotal: Number(order.subtotal),
            shippingCost: Number(order.delivery_fee),
            finalTotal: Number(order.total),
            discountCode: testPickup ? null : appliedDiscount?.code || null,
            discountAmount: Number(order.discount_amount),
            orderUrl,
          });

      void trackAnalyticsEvent({
        storeId: store.id,
        eventName: "order_created",
        orderId: order.id,
        value: Number(order.total),
        metadata: {
          orderNumber,
          items: cart.length,
          fulfillmentMethod: method,
          discountCode: testPickup ? null : appliedDiscount?.code || null,
          discountAmount: Number(order.discount_amount),
        },
      });

      continueToWhatsappStep({
        orderNumber,
        orderUrl,
        whatsappMessage,
        totalUsd: Number(order.total),
        zelleInfo: order.zelle_info,
      });
    } catch (submitError: any) {
      console.error("ERROR CHECKOUT:", submitError);
      setError(submitError?.message || "Ocurrió un error al crear la orden.");
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  if (requestMode && store) return <LymCheckout storeId={store.id} whatsapp={businessWhatsapp} />;

  const settings = checkoutSettings || (store?.id ? createDefaultCheckoutSettings(store.id) : null);
  const showRecipient = usesDistanceDelivery
    ? false
    : !isYoyo || (method === "cuba" && settings?.blocks.recipient !== false);
  const showAddress = !isYoyo || settings?.blocks.address !== false;
  const showNotes = !isYoyo || settings?.blocks.notes !== false;
  const showCoupon = !isYoyo || settings?.blocks.coupon !== false;
  const showDelivery = !isYoyo || settings?.show_delivery_price === true;

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f8fbff_0%,#f8fafc_38%,#f8fafc_100%)] pb-[calc(7rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto w-full min-w-0 max-w-6xl px-4 py-6">
        <Link href={cartUrl} className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-gray-600">
          <ArrowLeft size={18} />
          Volver al carrito
        </Link>

        <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-extrabold text-blue-700">
              <Sparkles size={14} /> Finaliza tu compra
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">Checkout seguro</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-500 sm:text-base">Completa los datos de entrega y elige cómo prefieres pagar. Tu pedido quedará listo en pocos pasos.</p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-bold text-slate-600">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 shadow-sm"><LockKeyhole size={14} className="text-emerald-600" /> Pago protegido</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-2 shadow-sm"><ShieldCheck size={14} className="text-blue-600" /> Compra segura</span>
          </div>
        </div>

        {loadingCheckout ? (
          <div className="rounded-3xl bg-white p-8 text-center font-semibold text-gray-500 shadow-sm">
            Cargando checkout...
          </div>
        ) : (
          <>
            {usesDistanceDelivery ? (
              <DistanceCheckoutSteps
                current={step === 3 ? "payment" : "delivery"}
                cartUrl={cartUrl}
                onEditDelivery={step === 3 ? () => goToStep(2) : undefined}
              />
            ) : <CheckoutSteps step={step} onStepClick={goToStep} includeDelivery={!boxProductsOnly} />}
            {wfMixedCart && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
              Los combos de alimentos y los artículos para completar caja se piden por separado. <Link href={cartUrl} className="font-bold underline">Editar carrito</Link>
            </p>}
            {boxProductsOnly && <p className="mb-4 rounded-xl bg-blue-50 p-4 text-sm text-blue-900">Estos productos son para completar tu caja con WF Cargo.</p>}

            {(pickupAddress ? step === 2 : step === 1) && !productShipping.enabled && (isYoyo || hasMileTiers) && settings && (
              <CheckoutMethodSelector
                value={method}
                pickupAddress={pickupAddress}
                enabledDelivery={settings.enabled_delivery}
                enabledCuba={settings.enabled_cuba}
                onChange={changeMethod}
              />
            )}

            {method === "pickup" && (
              <section className="mb-5 rounded-2xl bg-[var(--store-accent-soft)] p-5">
                <h2 className="text-lg font-bold">Recogida en tienda sin costo</h2>
                <p className="my-2">{pickupAddress}</p>
                <a className="inline-flex min-h-11 items-center font-bold underline" target="_blank" rel="noopener noreferrer"
                  href={"https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(pickupAddress)}>Cómo llegar en Google Maps</a>
              </section>
            )}
            {step < 3 ? (
              <div className="min-w-0 space-y-6 pb-2">
                {step === 1 && (
                  <>
                    {rememberedProfile && (
                      <RememberedCustomerBanner
                        customerName={rememberedProfile.customer.name}
                        recentOrders={rememberedProfile.recentOrders}
                        onForget={handleForgetProfile}
                        onReorder={handleReorderItems}
                      />
                    )}

                    {(isWfCargo || checkoutSettings?.blocks.customer !== false) && (
                      <CustomerInfoForm form={form} onChange={handleChange} />
                    )}
                  </>
                )}

                <ProductShipping shipping={productShipping} />
                {step === 2 && method !== "pickup" && (
                  <>
                    {(productShipping.enabled || showRecipient) && <RecipientInfoForm title={productShipping.enabled ? "Persona que recibe el envío" : undefined} form={form} onChange={handleChange} />}

                    {wfComboDelivery ? (
                      <div className="grid gap-4 rounded-2xl border bg-white p-5">
                        <p className="font-semibold">{comboProvinces.some((province) => province === form.province)
                          ? (wfComboDeliveryFee > 0 ? `Domicilio: $${wfComboDeliveryFee.toFixed(2)} por pedido` : "Transporte incluido")
                          : "Selecciona una provincia para consultar el domicilio."}</p>
                        <label>Provincia de entrega
                          <select name="province" value={comboProvinces.some((province) => province === form.province) ? form.province : ""} onChange={handleChange} className="mt-1 block w-full rounded-xl border p-3">
                            <option value="">Selecciona una provincia</option>
                            {comboProvinces.map((province) => <option key={province}>{province}</option>)}
                          </select>
                        </label>
                        <label>Municipio
                          <select name="municipality" value={comboMunicipalities.includes(form.municipality) ? form.municipality : ""} onChange={handleChange} className="mt-1 block w-full rounded-xl border p-3">
                            <option value="">Selecciona un municipio</option>
                            {comboMunicipalities.map((municipality) => <option key={municipality}>{municipality}</option>)}
                          </select>
                        </label>
                        <label>Dirección completa
                          <textarea name="exact_address" value={form.exact_address} onChange={handleChange} className="mt-1 block w-full rounded-xl border p-3" />
                        </label>
                      </div>
                    ) : productShipping.enabled ? (<label className="block rounded-2xl border bg-white p-5 font-semibold">Dirección completa del destinatario<textarea name="exact_address" value={form.exact_address} onChange={handleChange} className="mt-2 w-full rounded-xl border p-3" placeholder="Calle, número, reparto, municipio y provincia del destino seleccionado" /></label>) : usesUSDistanceDelivery ? (
                      <USDistanceDeliveryAddressForm
                        catalog={settings?.florida_zip_cities}
                        form={form}
                        totals={totals}
                        storeId={store?.id || ""}
                        showNotes={settings?.blocks.notes !== false}
                        onPatch={updateDeliveryLocation}
                        onAddProducts={() => setShowMinimumUpsell(true)}
                      />
                    ) : showAddress && usesDistanceDelivery ? (
                      <DistanceDeliveryAddressForm
                        form={form}
                        storeId={store?.id || ""}
                        origin={{
                          latitude: settings?.delivery_origin_latitude ?? null,
                          longitude: settings?.delivery_origin_longitude ?? null,
                        }}
                        showNotes={showNotes}
                        onChange={handleChange}
                        onLocationChange={updateDeliveryLocation}
                      />
                    ) : showAddress && method === "delivery" && isYoyo ? (
                      <LocalDeliveryAddressForm
                        form={form}
                        showNotes={showNotes}
                        onChange={handleChange}
                      />
                    ) : showAddress ? (
                      <DeliveryAddressForm
                        form={form}
                        zones={zones}
                        selectedZone={selectedZone}
                        availableZones={availableZones}
                        loadingZones={loadingCheckout}
                        municipalityHasNoZones={municipalityHasNoZones}
                        showNotes={showNotes}
                        onChange={handleChange}
                      />
                    ) : null}
                  </>
                )}

                {error && (
                  <div role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-600">
                    {error}
                  </div>
                )}

                {usesUSDistanceDelivery && step === 2 && (
                  <aside className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm" aria-label="Resumen de entrega">
                    <p className="flex justify-between gap-3"><span>Subtotal</span><strong><Price usd={totals.subtotal} /></strong></p>
                    <p className="flex justify-between gap-3"><span>Entrega</span><strong>{hasUSQuote ? <Price usd={totals.shippingCost} /> : "Pendiente de cotización"}</strong></p>
                  </aside>
                )}
                <CheckoutContinueBar
                  total={finalTotalWithDiscount}
                  themed={usesDistanceDelivery}
                  totalLabel={usesDistanceDelivery && form.delivery_quoted_fee == null ? "Subtotal provisional" : undefined}
                  blocked={usesUSDistanceDelivery && step === 2 && (!hasUSQuote || totals.missingAmount > 0)}
                  step={step === 2 ? 2 : 1}
                  onBack={step === 2 && checkoutSettings?.blocks.customer !== false ? () => goToStep(1) : undefined}
                  onContinue={() => goToStep(step === 1 ? 2 : 3)}
                />
              </div>
            ) : (
              <div className="min-w-0 space-y-4">
                <button
                  type="button"
                  onClick={() => goToStep(boxProductsOnly ? 1 : 2)}
                  className="inline-flex items-center gap-2 text-sm font-bold text-blue-700 hover:underline"
                >
                  <ArrowLeft size={16} />
                  {boxProductsOnly ? "Editar tus datos" : "Editar datos de entrega"}
                </button>

                {productShipping.enabled && productShipping.quote && (
                  <p className="mb-3 rounded-xl bg-blue-50 p-4 text-sm">
                    Envío: {productShipping.quote.service_name} · {productShipping.quote.transport_mode} · {productShipping.quote.destination} · {productShipping.quote.weight_lb.toFixed(3)} lb
                  </p>
                )}
                <OrderSummary
                  cart={cart}
                  selectedZone={method === "pickup" || boxProductsOnly || usesUSDistanceDelivery ? null : selectedZone}
                  municipality={method === "pickup" || boxProductsOnly ? "" : method === "delivery" ? form.city : form.municipality}
                  totals={totals}
                  managementFee={managementFee}
                  error={error}
                  loading={loading}
                  canCheckout={canCheckout && productShipping.ready}
                  missingFields={missingCheckoutFields.map((field) => field.label)}
                  onSubmit={handleSubmit}
                  storeId={store?.id || ""}
                  customerPhone={form.phone}
                  appliedDiscount={testPickup ? null : appliedDiscount}
                  onApplyDiscount={applyDiscount}
                  onRemoveDiscount={removeDiscount}
                  showCoupon={showCoupon && !testPickup}
                  showDelivery={method !== "pickup" && !boxProductsOnly && (productShipping.enabled || showDelivery || usesUSDistanceDelivery)}
                  deliveryLabel={wfComboDelivery ? "Domicilio" : productShipping.enabled ? (freshExpress ? "Envío por peso + delivery" : "Envío por peso") : "Delivery"}
                  deliveryRequiresZone={!isWfCargo && !productShipping.enabled && method === "cuba"}
                  requireValidDelivery={usesUSDistanceDelivery}
                  deliveryPendingMessage={usesUSDistanceDelivery && !hasUSQuote ? "Confirma la ubicación de entrega"
                    : productShipping.enabled && !productShipping.ready
                    ? productShipping.error ? "Tarifa no disponible"
                      : productShipping.loading ? "Calculando envío…"
                      : "Selecciona el destino"
                    : undefined}
                  locationLabel={
                    usesUSDistanceDelivery && form.delivery_distance_meters != null
                      ? `${form.delivery_formatted_address} · ${(form.delivery_distance_meters / METERS_PER_MILE).toFixed(2)} millas por carretera`
                      : !boxProductsOnly && method === "delivery" && form.city
                        ? `Entrega en ${form.city}`
                        : undefined
                  }
                  cardPaymentAvailable={cardPaymentAvailable}
                  cardOnly={cardOnly}
                  cardSurchargeRate={testPickup ? 0 : cardOnly ? CORRAL.cardRate : cardSurchargeRate}
                  payWith={payWith}
                  onChangePayWith={setPayWith}
                  onAddProducts={
                    (selectedZone || usesUSDistanceDelivery) && totals.missingAmount > 0
                      ? () => setShowMinimumUpsell(true)
                      : undefined
                  }
                />
              </div>
            )}
          </>
        )}
      </div>
      <CheckoutMinimumUpsell
        open={showMinimumUpsell}
        missingAmount={totals.missingAmount}
        minimumOrder={totals.minimumOrder}
        subtotal={totals.subtotal}
        onClose={() => setShowMinimumUpsell(false)}
      />
      <CheckoutMinimumAlert
        open={showMinimumAlert}
        minimumOrder={totals.minimumOrder}
        missingAmount={totals.missingAmount}
        onClose={() => setShowMinimumAlert(false)}
        onAddProducts={() => {
          setShowMinimumAlert(false);
          setShowMinimumUpsell(true);
        }}
      />
    </main>
  );
}
