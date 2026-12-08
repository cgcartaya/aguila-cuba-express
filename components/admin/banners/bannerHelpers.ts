/* =========================================================
   BANNER HELPERS

   Funciones reutilizables para:
   - Crear links de categoría.
   - Detectar qué categoría tiene seleccionada un banner.
   - Normalizar textos.
========================================================= */

import type { Category } from "@/components/admin/settings/types";

export const BANNER_BUCKET = "banner-images";

export function getCategoryLink(category: Category) {
  return `/tienda/categorias/${encodeURIComponent(
    category.name.toLowerCase()
  )}`;
}

export function getSelectedCategoryFromLink(
  categories: Category[],
  link?: string | null
) {
  if (!link) return "";

  const found = categories.find(
    (category) => getCategoryLink(category) === link
  );

  return found?.id || "";
}

export function getBannerTargetLink(
  categories: Category[],
  categoryId: string
) {
  if (!categoryId) return "/tienda";

  const category = categories.find((item) => item.id === categoryId);

  if (!category) return "/tienda";

  return getCategoryLink(category);
}

export function cleanText(value: string) {
  return value.trim();
}
/* Lugar donde se muestra el banner. El mosaico solo lo usa la
   plantilla Supermercado; en la Clásica todos salen en el carrusel. */
export const BANNER_PLACEMENTS = [
  { value: "carousel", label: "Carrusel principal", size: "1600 × 900 px" },
  { value: "mosaic_1", label: "Mosaico 1 · alto izquierda (Supermercado)", size: "660 × 790 px (vertical)" },
  { value: "mosaic_2", label: "Mosaico 2 · arriba al centro (Supermercado)", size: "660 × 380 px" },
  { value: "mosaic_3", label: "Mosaico 3 · abajo al centro (Supermercado)", size: "660 × 380 px" },
  { value: "mosaic_4", label: "Mosaico 4 · alto derecha (Supermercado)", size: "660 × 790 px (vertical)" },
] as const;

export function bannerPlacementSize(value?: string | null) {
  return BANNER_PLACEMENTS.find((item) => item.value === (value || "carousel"))?.size || "";
}
