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

/**
 * Para imprimir: separa un renglón "Aduana · [2 × ]Artículo" en el nombre del
 * cargo (Arancel aduanal), el artículo y, si se indicó, cuántas unidades del
 * artículo cubre. Devuelve null si el renglón no es un arancel.
 */
export function customsDisplay(description?: string | null) {
  const match = /^Aduana · ([\s\S]+)$/.exec((description ?? "").trim());
  if (!match) return null;
  const withQuantity = /^(\d+(?:\.\d+)?) × ([\s\S]+)$/.exec(match[1].trim());
  return {
    article: (withQuantity ? withQuantity[2] : match[1]).trim(),
    quantity: withQuantity ? Number(withQuantity[1]) : null,
  };
}
