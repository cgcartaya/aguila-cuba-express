import type { Metadata } from "next";
import { cache } from "react";
import { organizationData, serializeStructuredData } from "@/lib/saas/structured-data";
import { getStorefrontCanonicalUrl } from "@/lib/saas/store-metadata";
import { getStoreBySlug } from "@/lib/services/stores";
import StorePageClient from "./StorePageClient";

export const revalidate = 1800;
export const dynamicParams = true;

// Sin generateStaticParams Next 16 trata la ruta como dinámica y el
// `revalidate` no se aplica. Lista vacía = cada página se genera en su
// primera visita y luego se sirve desde caché (ISR).
export function generateStaticParams() {
  return [];
}

type PageProps = {
  params: Promise<{ slug: string }>;
};

const loadStore = cache(getStoreBySlug);

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const store = await loadStore(slug);

  if (!store) {
    return {
      title: "Tienda | Perla Marketplace",
      description: "Tienda online en Perla Marketplace.",
    };
  }

  const title = store.meta_title || `${store.name} | Perla Marketplace`;
  const description =
    store.meta_description || `Descubre productos, ofertas y novedades de ${store.name}.`;

  const pageUrl = getStorefrontCanonicalUrl(store);

  const image =
    store.store_og_image_url ||
    store.og_image_url ||
    "https://perlamarketplace.com/og-image.jpg";

  return {
    title: { absolute: title },
    description,
    robots: { index: store.module_store_enabled !== false, follow: true },
    alternates: {
      canonical: pageUrl,
    },
    openGraph: {
      title,
      description,
      url: pageUrl,
      siteName: store.name,
      type: "website",
      images: [
        {
          url: image,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

export default async function Page({ params }: PageProps) {
  const store = await loadStore((await params).slug);
  const data = store?.is_active && !store.has_landing
    ? organizationData(store.name, getStorefrontCanonicalUrl(store), store.logo_url)
    : null;

  return <>
    {data && <script type="application/ld+json" dangerouslySetInnerHTML={{
      __html: serializeStructuredData(data),
    }} />}
    <StorePageClient />
  </>;
}
