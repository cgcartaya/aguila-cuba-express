// Interruptor temporal para los pagos con tarjeta (envíos/recogida y
// tienda). Se apagó la noche del 4 de agosto de 2026 mientras Frank
// termina de conectar la cuenta real de Stripe de Águila — no había
// tiempo de probarlo esa misma noche, así que se ocultó la opción en
// vez de dejarla visible y fallando.
//
// Para reactivarlo: cambia esto a `true` y vuelve a desplegar. No hay
// que tocar nada más — todo el código de tarjeta (Stripe Checkout, QR,
// WhatsApp, webhook, recibos) sigue intacto, solo estaba oculto.
export const CARD_PAYMENTS_ENABLED = true;

// Recargo por pagar con tarjeta (no aplica a efectivo/WhatsApp). Es aparte
// de la comisión de plataforma (el 2.5% ya incluido en el precio) — este
// recargo es para que Frank no pierda plata con lo que Stripe le descuenta
// por procesar la tarjeta. Se cobra como línea aparte en el Checkout de
// Stripe, nunca se mezcla con el precio del pedido/envío.
//
// Nota: varios estados regulan cuánto se puede recargar por tarjeta y
// exigen avisarlo antes del cobro (esto ya lo hace, como línea aparte en
// el Checkout) — vale la pena confirmar con un contador/abogado que 2.5%
// esté dentro de lo permitido en Florida antes de dejarlo en producción.
export const CARD_SURCHARGE_RATE = 0.025;

// Tarifa fija que la plataforma gana por cada orden de tienda. La asume
// la tienda: no se suma al total que paga el cliente. Se guarda separada
// para auditoría y también forma parte de orders.platform_fee_amount.
export const PLATFORM_ORDER_FIXED_FEE = 0.3;

// Acuerdo de Águila. Las demás tiendas conservan su tarifa actual.
export function getPlatformOrderFixedFee(storeSlug: string, configuredFee?: number | null): number {
  if (configuredFee != null) return Number(configuredFee);
  return storeSlug === "aguila" ? 0.5 : PLATFORM_ORDER_FIXED_FEE;
}

// New online orders only. The Perla share is included in handling, never added twice.
export const CORRAL = {
  slug: "el-corral-criollo",
  handling: 1.99,
  perla: 1,
  cardRate: 0.03,
} as const;

export function corralCardFeeCents(baseCents: number) {
  // The processor retains 3% of the final amount. Round once in cents.
  return Math.round(baseCents * CORRAL.cardRate / (1 - CORRAL.cardRate));
}

export function orderCardRate(slug: string | null | undefined, order: {
  customer_management_fee?: number | null;
}) {
  return slug === CORRAL.slug && Number(order.customer_management_fee) === CORRAL.handling
    ? CORRAL.cardRate : CARD_SURCHARGE_RATE;
}

// Only the single five-cent test item qualifies. Never trust a client exemption flag.
export function isCorralTestPickup(
  slug: string | null | undefined,
  pickup: boolean,
  items: readonly { product_id: string | null; quantity: number }[],
  subtotal: number,
) {
  return slug === CORRAL.slug && pickup && items.length === 1 &&
    items[0].product_id === "37c234b9-a2b5-467b-b3cd-e4986f334fd1" &&
    items[0].quantity === 1 && subtotal === 0.05;
}
