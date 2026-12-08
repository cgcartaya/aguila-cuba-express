"use client";

/* =========================================================
   /tienda (sin slug)

   Antes era una copia propia de la portada que se quedaba atrás
   respecto a /tienda/[slug] (ej. productos destacados faltaban en
   un dominio y no en el otro). Ahora usa la misma portada, con la
   tienda resuelta por dominio.
========================================================= */

import StoreSlugGate from "@/components/tienda/StoreSlugGate";
import StorePageClient from "./[slug]/StorePageClient";

export default function TiendaPage() {
  return <StoreSlugGate>{(slug) => <StorePageClient slug={slug} />}</StoreSlugGate>;
}
