export function folioAdjustmentEligible(kind: string) {
  return !["discount", "remittance", "rounding", "surcharge", "tax"].includes(kind);
}

export function decimalToCents(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
}
