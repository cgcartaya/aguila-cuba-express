import { getPublicCategoryPage, getPublicStoreSettings } from "@/lib/services/settings";
import { publicSupabase } from "@/lib/supabase-public";
import { categoryPath, resolveSeoSite, storeSitemapBase } from "@/lib/saas/seo-routes";
import { getStorefrontCanonicalUrl, type StoreMetadataRow } from "@/lib/saas/store-metadata";
import { getItemPublicUrl } from "@/lib/storefront/item-public-url";
import { luxuryLanguageUrls } from "@/lib/luxury/seo";
import { sections } from "@/lib/luxury/dmc/content";
import { getPublicTravelPackages } from "@/lib/services/travel-public";

const PAGE_SIZE = 500;
type Site = NonNullable<Awaited<ReturnType<typeof resolveSeoSite>>>;
type Entry = { url: string; lastmod?: string; languages?: Record<string, string> };

export function escapeXml(value: string) {
  const entities: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

const xml = '<?xml version="1.0" encoding="UTF-8"?>';
const namespace = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

export function urlset(entries: Entry[]) {
  return `${xml}\n<urlset ${namespace} xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
    entries.map(({ url, lastmod, languages }) =>
      `<url><loc>${escapeXml(url)}</loc>` +
      (lastmod ? `<lastmod>${escapeXml(lastmod)}</lastmod>` : "") +
      Object.entries(languages ?? {}).map(([language, alternate]) =>
        `<xhtml:link rel="alternate" hreflang="${escapeXml(language)}" href="${escapeXml(alternate)}" />`
      ).join("") + "</url>"
    ).join("\n") + "\n</urlset>\n";
}

function sitemapIndex(origin: string, products: number, categories: number) {
  const locations = [`${origin}/sitemap.xml?section=pages`];
  for (const [section, count] of [["products", products], ["categories", categories]] as const) {
    for (let page = 1; page <= Math.ceil(count / PAGE_SIZE); page++) {
      locations.push(`${origin}/sitemap.xml?section=${section}&page=${page}`);
    }
  }
  if (locations.length > 50_000) throw new Error("Sitemap index limit exceeded");
  return `${xml}\n<sitemapindex ${namespace}>\n` +
    locations.map((url) => `<sitemap><loc>${escapeXml(url)}</loc></sitemap>`).join("\n") +
    "\n</sitemapindex>\n";
}

function productQuery(storeId: string, hideWithoutImages: boolean) {
  const query = publicSupabase.from("products")
    .select("id,image_url,product_images(image_url)", { count: "exact" })
    .eq("store_id", storeId)
    .eq("is_active", true)
    .eq("combo_only", false)
    .is("deleted_at", null);

  return hideWithoutImages
    ? query.neq("product_images.image_url", "")
      .or("and(image_url.not.is.null,image_url.neq.\"\"),product_images.not.is.null")
    : query;
}

async function readRows<T>(
  query: PromiseLike<{ data: T[] | null; count: number | null; error: unknown; status: number }>,
) {
  const { data, count, error, status } = await query;
  if (status === 416) return { rows: [], count: 0 };
  if (error || !data || count === null) throw new Error("Could not read sitemap catalog");
  return { rows: data, count };
}

async function tenantSitemap(store: StoreMetadataRow, origin: string, section: string, page: number) {
  const base = storeSitemapBase(store).map((url) => ({ url }));
  // The existing Águila menu route redirects to the independent restaurant.
  if ((!section || section === "pages") && store.slug === "aguila" && store.module_menu_enabled) {
    const { getRestaurantSection } = await import("@/lib/restaurant/server");
    const { config } = await getRestaurantSection(store.id);
    if (config.enabled) base.push({ url: `${origin}/restaurante/${store.slug}` });
  }
  if (section === "pages" || store.module_store_enabled === false) {
    return section === "pages" || !section ? urlset(base) : null;
  }

  const start = (page - 1) * PAGE_SIZE;
  const end = start + PAGE_SIZE - 1;
  const settings = section === "categories" ? null : await getPublicStoreSettings(store.id);
  if (settings?.error) throw new Error("Could not read storefront visibility");
  const hideWithoutImages = settings?.data?.hide_products_without_images === true;
  const [products, categories] = await Promise.all([
    section === "categories" ? null : readRows(
      productQuery(store.id, hideWithoutImages).order("id").range(start, end)
    ),
    section === "products" ? null : readRows(
      getPublicCategoryPage(store.id, start, end)
    ),
  ]);

  if (!section && ((products?.count ?? 0) > PAGE_SIZE || (categories?.count ?? 0) > PAGE_SIZE)) {
    return sitemapIndex(origin, products?.count ?? 0, categories?.count ?? 0);
  }
  if (section && start >= (products?.count ?? categories?.count ?? 0)) return null;

  const productEntries = (products?.rows ?? [])
    .filter((row) => !hideWithoutImages || row.image_url ||
      row.product_images.some((image) => Boolean(image.image_url)))
    .map(({ id }) => ({ url: getItemPublicUrl(store, id, "producto") }));

  const paths = new Set((categories?.rows ?? []).map(({ name }) => categoryPath(name)));
  paths.delete(null);
  const categoryEntries = Array.from(paths, (path) => ({ url: getStorefrontCanonicalUrl(store) + path }));

  return urlset([...(section ? [] : base), ...productEntries, ...categoryEntries]);
}

export async function buildSitemap(site: Site, params: URLSearchParams) {
  const section = params.get("section") ?? "";
  const rawPage = params.get("page");
  if (!["", "pages", "products", "categories"].includes(section)) return null;
  if (rawPage !== null && (!/^[1-9]\d{0,4}$/.test(rawPage) ||
      (section !== "products" && section !== "categories"))) return null;

  const { origin } = site;
  if (site.kind === "tenant") {
    return tenantSitemap(site.store, origin, section, Number(rawPage ?? 1));
  }

  if (section) return null;

  if (site.kind === "wfcargo") {
    const es = origin + "/remesas";
    const en = es + "?lang=en";
    const languages = { es, en };
    const home = { es: origin, en: origin + "/?lang=en", "x-default": origin };
    return urlset([
      { url: home.es, languages: home },
      { url: home.en, languages: home },
      { url: es, languages },
      { url: en, languages },
      { url: origin + "/privacidad" },
      { url: origin + "/condiciones" },
    ]);
  }

  if (site.kind === "luxury") {
    const [{ stateGuides }, packages] = await Promise.all([
      import("@/lib/luxury/dmc/state-guides"),
      getPublicTravelPackages(),
    ]);
    const paths = [...sections, ...Object.entries(stateGuides).flatMap(([slug, guide]) => {
      const path = "destinations/" + slug;
      return [path, ...guide.cities.map((city) => path + "/" + city.slug)];
    })];
    return urlset([
      { url: origin },
      ...packages.map(({ id, updated_at }) => ({
        url: origin + "/viajes/" + encodeURIComponent(id),
        lastmod: updated_at,
      })),
      ...paths.flatMap((path) => {
        const languages = luxuryLanguageUrls("/" + path);
        return [languages.en, languages.es].map((url) => ({ url, languages }));
      }),
    ]);
  }

  return urlset([{ url: origin }]);
}
