import { thanksgivingRates } from "./shipping";

export function remittanceFeeCents(principalCents: number) {
  return principalCents < 10_000 ? 1_000 : Math.round(principalCents / 10);
}

export function quoteReturningBulto(serviceCode: string | undefined, weightLb: number) {
  const tariff = Object.values(thanksgivingRates).find(rate => rate.serviceCode === serviceCode);
  const hundredths = Math.round(weightLb * 100);
  if (!tariff || !Number.isFinite(weightLb) || hundredths < 1 || hundredths > 10_000
    || Math.abs(weightLb * 100 - hundredths) > 0.000001) return null;

  const offerCents = Math.round(Math.min(hundredths, 7_000) * Math.round(tariff.offer * 100) / 100);
  const additionalCents = Math.round(Math.max(hundredths - 7_000, 0) * Math.round(tariff.regular * 100) / 100);
  const handlingCents = 2_000;
  return { offerRate: tariff.offer, regularRate: tariff.regular, offerCents, additionalCents, handlingCents,
    cents: offerCents + additionalCents + handlingCents };
}
