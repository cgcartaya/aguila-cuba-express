"use client";

// /tienda/combos/[id] (sin slug): mismo detalle de combo que
// /tienda/[slug]/combos/[id], con la tienda resuelta por dominio.
import { use } from "react";
import StoreSlugGate from "@/components/tienda/StoreSlugGate";
import SlugComboDetailClient from "../../[slug]/combos/[id]/ComboDetailClient";

type PageProps = {
  params: Promise<{ id: string }>;
};

export default function ComboDetailPage({ params }: PageProps) {
  const { id } = use(params);
  return (
    <StoreSlugGate>{(slug) => <SlugComboDetailClient slug={slug} comboId={id} />}</StoreSlugGate>
  );
}
