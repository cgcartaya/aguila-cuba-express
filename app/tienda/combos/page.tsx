"use client";

// /tienda/combos (sin slug): misma lista de combos que /tienda/[slug]/combos,
// con la tienda resuelta por dominio.
import StoreSlugGate from "@/components/tienda/StoreSlugGate";
import CombosClient from "../[slug]/combos/CombosClient";

export default function TiendaCombosPage() {
  return <StoreSlugGate>{(slug) => <CombosClient slug={slug} />}</StoreSlugGate>;
}
