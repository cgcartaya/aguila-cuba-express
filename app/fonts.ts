import { Inter, Manrope } from "next/font/google";

export const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-manrope",
});

// Letra del panel de administración (todas las agencias y el panel SaaS):
// cifras muy legibles en tamaños pequeños y en negrita. Las tiendas públicas
// siguen con Manrope; no se precarga para no sumar peso a esas páginas.
export const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
  preload: false,
});
