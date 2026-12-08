"use client";

// /tienda/categorias/[category] (sin slug): misma página de categoría que
// /tienda/[slug]/categorias/[category], con la tienda resuelta por dominio.
import { use } from "react";
import StoreSlugGate from "@/components/tienda/StoreSlugGate";
import CategoryClient from "../../[slug]/categorias/[category]/CategoryClient";

type Props = {
  params: Promise<{ category: string }>;
};

export default function CategoryPage({ params }: Props) {
  const { category } = use(params);
  return (
    <StoreSlugGate>{(slug) => <CategoryClient slug={slug} category={category} />}</StoreSlugGate>
  );
}
