import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { breadcrumbData, productData, serializeStructuredData } from "@/lib/saas/structured-data";
import { getPublicStoreSettings } from "@/lib/services/settings";
import { getItemPublicUrl } from "@/lib/storefront/item-public-url";

import { buildStoreMetadata, getStorefrontCanonicalUrl } from "@/lib/saas/store-metadata";
import { applyPlatformFee, getPlatformFeePercent } from "@/lib/storefront/product-quantity-pricing";
import { getStoreProductById, productHasImage } from "@/lib/services/products";
import { getStoreBySlug } from "@/lib/services/stores";
import ProductDetailClient from "./ProductDetailClient";

// Price, availability and publication state come from the current catalog.
export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    slug: string;
    id: string;
  }>;
};

type ProductMetadataImage = {
  image_url?: string | null;
  is_main?: boolean | null;
  position?: number | null;
};

const loadProductMetadata = cache(async (slug: string, id: string) => {
  const store = await getStoreBySlug(slug);
  if (!store?.id || store.is_active === false || store.module_store_enabled === false) return null;

  const [{ data: product }, settings] = await Promise.all([
    getStoreProductById(id, store.id),
    getPublicStoreSettings(store.id),
  ]);
  if (settings.error) throw new Error("Could not read storefront visibility");
  if (!product || (settings.data?.hide_products_without_images && !productHasImage(product))) {
    return null;
  }

  return { store, product };
});

function getProductMainImage(product: {
  image_url?: string | null;
  product_images?: ProductMetadataImage[] | null;
}) {
  const images = product.product_images?.slice().sort(
    (a, b) => (a.position ?? 0) - (b.position ?? 0)
  );

  return (
    images?.find((image) => image.is_main)?.image_url?.trim() ||
    images?.find((image) => image.image_url?.trim())?.image_url?.trim() ||
    product.image_url?.trim() ||
    null
  );
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug, id } = await params;
  const context = await loadProductMetadata(slug, id);

  if (!context) return { robots: { index: false, follow: false } };

  const { store, product } = context;
  const canonicalUrl = getItemPublicUrl(store, id, "producto");

  const price = applyPlatformFee(Number(product.price), product.platform_fee_exempt ? 0 : getPlatformFeePercent(store));
  const priceLabel = Number.isFinite(price) ? `${price.toFixed(2)} USD` : null;
  const title = `${product.name}${priceLabel ? ` | ${priceLabel}` : ""} | ${store.name}`;
  const productDescription = String(product.description || "").replace(/\s+/g, " ").trim();
  const description = `${priceLabel ? `Precio: ${priceLabel}. ` : ""}${productDescription || `Compra ${product.name} en ${store.name}.`}`.slice(0, 200);
  const image = getProductMainImage(product);
  const fallbackMetadata = buildStoreMetadata(store, canonicalUrl, {
    title,
    description,
  });

  if (!image) return fallbackMetadata;

  return {
    ...fallbackMetadata,
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: store.name,
      type: "website",
      images: [{ url: image, alt: product.name }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

export default async function ProductDetailPage({ params }: PageProps) {
  const { slug, id } = await params;

  const context = await loadProductMetadata(slug, id);
  if (!context) notFound();

  const { store, product } = context;
  const url = getItemPublicUrl(store, id, "producto");
  const price = applyPlatformFee(Number(product.price), product.platform_fee_exempt ? 0 : getPlatformFeePercent(store));
  const data = [
    productData({
      name: product.name,
      url,
      image: getProductMainImage(product),
      description: product.description?.trim() ?? "",
      price,
      stock: Number(product.stock),
    }),
    breadcrumbData([
      { name: store.name, url: getStorefrontCanonicalUrl(store) },
      { name: product.name, url },
    ]),
  ];

  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeStructuredData(data) }} />
    <ProductDetailClient slug={slug} id={id} />
  </>;
}
