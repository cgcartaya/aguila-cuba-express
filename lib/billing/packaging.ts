// Envoltura, rapeo y caja se registran desde el editor de cargos aduanales, pero no son un
// arancel: en la factura y en Finanzas se muestran con su propio nombre, sin "Aduana ·".
// La misma regla vive en la base de datos (write_folio_with_mode).
const PACKAGING = /^\s*(envoltura|emvoltura|rapeo|caja y envoltura|envoltura y caja|rapeo y caja|caja y rapeo|embalaje)\s*$/i;

export function isPackagingCharge(text: string) {
  return PACKAGING.test(text);
}

/** Descripción del renglón de un cargo del editor de aduana. */
export function customsLineDescription(text: string) {
  const value = text.trim();
  if (!isPackagingCharge(value)) return "Aduana · " + value;
  const label = value.toLowerCase().replace("emvoltura", "envoltura");
  return label.charAt(0).toUpperCase() + label.slice(1);
}
