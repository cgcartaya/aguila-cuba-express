import type { ShippingRate, ShippingServiceType } from "../shipping/types";

export function remittanceFeeCents(principalCents: number) {
  return principalCents < 10_000 ? 1_000 : Math.round(principalCents / 10);
}

export function luxuryCountryRate(rates: ShippingRate[], serviceId: string | undefined, countryId: string | null | undefined) {
  if (!serviceId || !countryId) return undefined;
  return rates.filter(rate => rate.is_active && rate.scope_type === "country"
    && rate.service_type_id === serviceId && rate.country_id === countryId)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))[0];
}

export function luxuryOfferRegularRate(rate: ShippingRate, rates: ShippingRate[], services: ShippingServiceType[]) {
  const code = rate.transport_mode === "sea" ? "luxury-sea" : rate.transport_mode === "air" ? "luxury-air" : null;
  const service = services.find(service => service.is_active && service.code === code);
  return luxuryCountryRate(rates.filter(item => item.transport_mode === rate.transport_mode), service?.id, rate.country_id);
}

export function quoteLuxuryBulto(rate: ShippingRate, regular: ShippingRate | undefined, weightLb: number, isDurable = false) {
  const limit = Number(rate.luxury_offer_lb);
  const cap = isDurable ? 100_000 : Number(rate.maximum_weight_lb);
  const regularRate = Number(regular?.rate_per_lb);
  const offerRate = Number(rate.rate_per_lb);
  const hundredths = Math.round(weightLb * 100);
  if (!Number.isFinite(regularRate) || regularRate <= 0 || limit <= 0 || cap < limit
    || !Number.isFinite(weightLb) || hundredths < 1 || hundredths > Math.round(cap * 100)
    || Math.abs(weightLb * 100 - hundredths) > 0.000001) return null;

  const limitHundredths = Math.round(limit * 100);
  const offerCents = Math.round(Math.min(hundredths, limitHundredths) * Math.round(offerRate * 100) / 100);
  const additionalCents = Math.round(Math.max(hundredths - limitHundredths, 0) * Math.round(regularRate * 100) / 100);
  const handlingCents = Math.round(Number(rate.fixed_fee) * 100);
  return { offerRate, regularRate, offerLimitLb: limit, offerCents, additionalCents, handlingCents,
    cents: offerCents + additionalCents + handlingCents };
}
