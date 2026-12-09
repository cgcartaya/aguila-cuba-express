import ComboDetailClient from "./ComboDetailClient";
export { generateComboMetadata as generateMetadata } from "@/lib/storefront/combo-metadata";
export const revalidate = 1800;
export const dynamicParams = true;

// Sin generateStaticParams Next 16 trata la ruta como dinámica y el
// `revalidate` no se aplica. Lista vacía = cada página se genera en su
// primera visita y luego se sirve desde caché (ISR).
export function generateStaticParams() {
  return [];
}
export default function Page() { return <ComboDetailClient />; }
