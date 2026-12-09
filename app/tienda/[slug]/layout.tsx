import type { Metadata } from "next";
import type { ReactNode } from "react";

import {
  buildPerlaMetadata,
  buildStoreMetadata,
  getStorefrontCanonicalUrl,
  resolveStoreBySlug,
} from "@/lib/saas/store-metadata";

type LayoutProps = {
  children: ReactNode;
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({
  params,
}: Omit<LayoutProps, "children">): Promise<Metadata> {
  const { slug } = await params;
  // Caché de 5 min: sin esto toda la tienda se renderiza en cada visita.
  const store = await resolveStoreBySlug(slug, { revalidate: 300 });

  if (!store) {
    return buildPerlaMetadata();
  }

  return buildStoreMetadata(
    store,
    getStorefrontCanonicalUrl(store)
  );
}

export default function StoreSlugLayout({
  children,
}: LayoutProps) {
  return children;
}
