export const XPRESS_FRESH_CATEGORY = "Frutas frescas";
export const XPRESS_FRESH_SERVICE = "xpress-frutas";
export const XPRESS_FRESH_DELIVERY = "La Habana: 24 horas. Otras provincias: 48–72 horas.";

export function isXpressFreshProduct(category: string | null | undefined) {
  return category?.trim().toLowerCase() === XPRESS_FRESH_CATEGORY.toLowerCase();
}

export function isXpressCheckoutRate(mode: string, scope: string) {
  if (mode === "express") return scope === "municipality";
  if (mode === "air" || mode === "sea") return scope === "province";
  return true;
}

export const XPRESS_PACKAGING_NOTICE =
  "Las frutas están sujetas a disponibilidad en el mercado. Las frutas se embalan en cajitas para el envío. El costo adicional es de aproximadamente $2 USD por cajita. Xpress confirma el importe según la cantidad de cajitas necesarias.";

const XPRESS_MANAGEMENT_FEE = 1.50;
const XPRESS_FRUIT_PURCHASE_FEE = 10;

/** Cargos de gestión del modelo "envío Express de frescos" (stores.checkout_fresh_express). */
export function customerManagementFee(freshExpressEnabled: boolean | null | undefined, includesFreshFruit: boolean) {
  if (!freshExpressEnabled) return 0;
  return XPRESS_MANAGEMENT_FEE + (includesFreshFruit ? XPRESS_FRUIT_PURCHASE_FEE : 0);
}

export function customerManagementFeeLines(total: number) {
  if (total === 1.99) return [{ label: "Online Order Handling Fee", amount: total }];
  // Existing orders store the combined amount, which is also used for adjustments.
  if (total === XPRESS_MANAGEMENT_FEE + XPRESS_FRUIT_PURCHASE_FEE) {
    return [
      { label: "Cargo de gestión", amount: XPRESS_MANAGEMENT_FEE },
      { label: "Gestión de Compra", amount: XPRESS_FRUIT_PURCHASE_FEE },
    ];
  }
  return total > 0 ? [{ label: "Cargo de gestión", amount: total }] : [];
}
