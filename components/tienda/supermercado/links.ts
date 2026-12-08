/* Enlaces de la tienda, con la misma regla que el resto de la tienda:
   "aguila" (tienda por defecto histórica) usa /tienda, las demás /tienda/{slug}. */

export function storeBasePath(slug?: string | null) {
  return slug && slug !== "aguila" ? `/tienda/${slug}` : "/tienda";
}

export function categoryPath(slug: string | null | undefined, categoryName: string) {
  return `${storeBasePath(slug)}/categorias/${encodeURIComponent(categoryName.toLowerCase())}`;
}

export function productPath(slug: string | null | undefined, productId: string | number) {
  return `${storeBasePath(slug)}/producto/${productId}`;
}
