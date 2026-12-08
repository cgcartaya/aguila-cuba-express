/* =========================================================
   COLOR DE ACENTO DE LA TIENDA

   La tienda pública usa el color principal de cada tienda
   (stores.primary_color) en botones, títulos, precios, avisos
   y navegación, a través de la variable CSS --store-accent.

   Algunos colores principales son muy claros para letras
   blancas (ej. el dorado de Águila o el morado de Yoyo): se
   oscurecen lo justo hasta tener contraste 4.8:1 con el blanco
   (WCAG AA pide 4.5:1), conservando el mismo tono.
========================================================= */

export const DEFAULT_STORE_ACCENT = "#061b3a";
const MIN_CONTRAST = 4.8;

function parseHex(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean.split("").map((char) => char + char).join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function toHex([r, g, b]: [number, number, number]) {
  return `#${[r, g, b]
    .map((value) => Math.round(value).toString(16).padStart(2, "0"))
    .join("")}`;
}

function luminance([r, g, b]: [number, number, number]) {
  const [lr, lg, lb] = [r, g, b].map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrastWithWhite(rgb: [number, number, number]) {
  return 1.05 / (luminance(rgb) + 0.05);
}

/** Color principal de la tienda, oscurecido si hace falta para leerse sobre blanco. */
export function getStoreAccentColor(primaryColor?: string | null) {
  const rgb = parseHex(primaryColor || "");
  if (!rgb) return DEFAULT_STORE_ACCENT;

  let factor = 1;
  let current = rgb;
  while (contrastWithWhite(current) < MIN_CONTRAST && factor > 0.2) {
    factor -= 0.02;
    current = rgb.map((value) => value * factor) as [number, number, number];
  }
  return toHex(current);
}

/** Fondo suave (10 %) del color principal, para avisos y banners. */
export function getStoreAccentSoft(primaryColor?: string | null) {
  const rgb = parseHex(primaryColor || "") || parseHex(DEFAULT_STORE_ACCENT)!;
  return `rgba(${rgb.join(", ")}, 0.1)`;
}

/**
 * Tono muy oscuro del color de la tienda, para fondos con letras blancas
 * (cabecera de la plantilla Supermercado). Contraste ≥ 12:1 con el blanco.
 */
export function getStoreDarkColor(primaryColor?: string | null) {
  const rgb = parseHex(primaryColor || "") || parseHex(DEFAULT_STORE_ACCENT)!;
  let factor = 1;
  let current = rgb;
  while (contrastWithWhite(current) < 12 && factor > 0.05) {
    factor -= 0.02;
    current = rgb.map((value) => value * factor) as [number, number, number];
  }
  return toHex(current);
}

/** Texto (blanco o casi negro) que mejor se lee sobre el color dado. */
export function getReadableTextColor(background?: string | null) {
  const rgb = parseHex(background || "");
  if (!rgb) return "#ffffff";
  return contrastWithWhite(rgb) >= 4.5 ? "#ffffff" : "#0f172a";
}
