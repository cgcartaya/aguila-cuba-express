import type { Metadata } from "next";
import { cache } from "react";
import { getPublicCategoryPage } from "@/lib/services/settings";
import { buildStoreMetadata, getStorefrontCanonicalUrl, resolveStoreBySlug } from "@/lib/saas/store-metadata";
import { categoryPath } from "@/lib/saas/seo-routes";
import { breadcrumbData, serializeStructuredData } from "@/lib/saas/structured-data";
import CategoryClient from "./CategoryClient";

export const revalidate = 300;

type PageProps = {
  params: Promise<{ slug: string; category: string }>;
};

const loadCategory = cache(async (slug: string, category: string) => {
  const store = await resolveStoreBySlug(slug);
  let name = category;
  try {
    name = decodeURIComponent(category);
  } catch {}
  const path = categoryPath(name);
  if (!store || !path || store.module_store_enabled === false) return null;

  const storefront = getStorefrontCanonicalUrl(store);
  const size = 500;
  for (let start = 0; ; start += size) {
    const { data, error, count, status } = await getPublicCategoryPage(store.id, start, start + size - 1);
    if (status === 416) return null;
    if (error) throw new Error("Could not read storefront categories");
    const entry = data?.find(({ name }) => categoryPath(name) === path);
    if (entry) return { store, storefront, name: entry.name, url: storefront + path };
    if (!count || start + size >= count) return null;
  }
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug, category } = await params;
  const entry = await loadCategory(slug, category);
  if (!entry) return { robots: { index: false, follow: true }, alternates: null };

  return buildStoreMetadata(entry.store, entry.url, {
    title: `${entry.name} | ${entry.store.name}`,
    description: `Explora los productos de ${entry.name} en ${entry.store.name}.`,
  });
}

export default async function CategoryPage({ params }: PageProps) {
  const { slug, category } = await params;
  const entry = await loadCategory(slug, category);

  return <>
    {entry && <script type="application/ld+json" dangerouslySetInnerHTML={{
      __html: serializeStructuredData(breadcrumbData([
        { name: entry.store.name, url: entry.storefront },
        { name: entry.name, url: entry.url },
      ])),
    }} />}
    <CategoryClient slug={slug} category={category} />
  </>;
}
