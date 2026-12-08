"use client";

// /tienda/producto/[id] (sin slug): misma ficha de producto que
// /tienda/[slug]/producto/[id] (con reseñas y combos), con la tienda
// resuelta por dominio. Antes era una copia propia sin esas secciones.
import { use } from "react";
import StoreSlugGate from "@/components/tienda/StoreSlugGate";
import SlugProductDetailClient from "../../[slug]/producto/[id]/ProductDetailClient";

type PageProps = {
  params: Promise<{ id: string }>;
};

export default function ProductDetailPage({ params }: PageProps) {
  const { id } = use(params);
  return (
    <StoreSlugGate>{(slug) => <SlugProductDetailClient slug={slug} id={id} />}</StoreSlugGate>
  );
}
