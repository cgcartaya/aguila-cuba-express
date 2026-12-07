import { shippingCharge } from "./product-weight";

type XpressWeightRate = Parameters<typeof shippingCharge>[0];

export type XpressDestination = {
  id: string;
  province: string;
  municipality?: string;
  pricing: XpressWeightRate;
};

export type XpressRate = {
  id: string;
  label: string;
  mode: string;
  unitPrice: number | null;
  /** Precio base del país: por libra, o por unidad si es de precio fijo. */
  basePrice: number;
  destinations: XpressDestination[];
};

export function xpressFixedDeliveryService(mode: string) {
  return mode === "express" ? "xpress-miscelaneas" : "xpress-basicos";
}

export function xpressQuote(rate: XpressRate, destination: XpressDestination, quantity: number) {
  return xpressShipmentPrice(rate.unitPrice, destination.pricing, quantity);
}

export function xpressShipmentPrice(unitPrice: number | null, pricing: XpressWeightRate, quantity: number) {
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) return null;
  const delivery = Number(pricing.fixed_fee);
  if (!Number.isFinite(delivery) || delivery < 0) return null;
  const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

  if (unitPrice !== null) {
    if (!Number.isInteger(quantity)) return null;
    const transport = round(unitPrice * quantity);
    return { transport, delivery, total: round(transport + delivery) };
  }

  try {
    const { amount: total } = shippingCharge(pricing, quantity);
    return { transport: round(total - delivery), delivery, total };
  } catch {
    return null;
  }
}
