export function folioAdjustmentEligible(kind: string) {
  return !["discount", "remittance", "rounding", "surcharge", "tax"].includes(kind);
}

export function decimalToCents(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
}

/** Conceptos que admiten descuento propio. En una remesa el descuento solo rebaja su cargo. */
export function folioLineDiscountAllowed(kind: string) {
  return folioAdjustmentEligible(kind) || kind === "remittance";
}

/** Importe sobre el que se calcula el descuento del concepto: el cargo, si es una remesa. */
export function folioLineDiscountBase(line: { kind: string; remittanceFeeCents?: number }, grossCents: number) {
  return line.kind === "remittance" && line.remittanceFeeCents !== undefined ? line.remittanceFeeCents : grossCents;
}
