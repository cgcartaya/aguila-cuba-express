import type { Metadata } from "next";

const PLATFORM_DOMAIN = "perlamarketplace.com";
const PERLA_FAVICON = "/perla-favicon.ico"; // Legacy fallback for stores without their own icon.
const PERLA_CORPORATE_FAVICON = "/perla/favicon-64.png";
const PERLA_OG_IMAGE = "/perla/perla-shell.png";

export type StoreMetadataRow = {
  id: string;
  name: string;
  slug: string;
  subdomain: string | null;
  domain: string | null;
  logo_url: string | null;
  favicon_url: string | null;
  meta_title: string | null;
  meta_description: string | null;
  og_image_url: string | null;
  store_og_image_url: string | null;
  order_og_image_url: string | null;
  tracking_og_image_url: string | null;
  is_active: boolean | null;
  has_landing: boolean | null;
  module_procedures_enabled?: boolean;
  procedures_public_enabled?: boolean;
  primary_color?: string | null;
};

export type StoreMetadataOverrides = {
  title?: string | null;
  description?: string | null;
};

export function normalizeStoreHost(value: string) {
  return value
    .split(",")[0]
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(":")[0]
    .toLowerCase();
}

function getSubdomain(host: string) {
  if (!host.endsWith(`.${PLATFORM_DOMAIN}`)) return null;

  const value = host.slice(0, -(`.${PLATFORM_DOMAIN}`.length)).trim();

  if (!value || value === "www") return null;

  return value;
}

type FetchStoreOptions = {
  /**
   * Segundos de caché para la consulta. Sin valor se mantiene el
   * comportamiento anterior (sin caché). La tienda pública lo usa para que
   * sus páginas puedan servirse desde el caché ISR de Vercel.
   */
  revalidate?: number;
};

async function fetchStore(
  column: "slug" | "subdomain" | "domain",
  value: string,
  options: FetchStoreOptions = {}
): Promise<StoreMetadataRow | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey || !value) {
    return null;
  }

  const normalizedValue = value.trim().toLowerCase();
  const url = new URL(`${supabaseUrl}/rest/v1/stores`);

  url.searchParams.set(
    "select",
    [
      "id",
      "name",
      "slug",
      "subdomain",
      "domain",
      "logo_url",
      "favicon_url",
      "meta_title",
      "meta_description",
      "og_image_url",
      "store_og_image_url",
      "order_og_image_url",
      "tracking_og_image_url",
      "is_active",
      "has_landing",
      "module_procedures_enabled",
      "procedures_public_enabled",
      "primary_color",
    ].join(",")
  );

  url.searchParams.set(column, `eq.${normalizedValue}`);
  url.searchParams.set("is_active", "eq.true");
  url.searchParams.set("limit", "1");

  try {
    const response = await fetch(url.toString(), {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      ...(options.revalidate
        ? { next: { revalidate: options.revalidate } }
        : { cache: "no-store" as const }),
    });

    if (!response.ok) {
      console.error(
        `Metadata: Supabase respondió ${response.status} buscando ${column}=${normalizedValue}.`
      );
      return null;
    }

    const rows = (await response.json()) as StoreMetadataRow[];

    return rows[0] || null;
  } catch (error) {
    console.error("Metadata: no se pudo resolver la tienda.", error);
    return null;
  }
}

export async function resolveStoreByHost(
  rawHost: string
): Promise<StoreMetadataRow | null> {
  const host = normalizeStoreHost(rawHost);

  if (
    !host ||
    host === PLATFORM_DOMAIN ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith(".vercel.app")
  ) {
    return null;
  }

  const subdomain = getSubdomain(host);

  if (subdomain) {
    const bySubdomain = await fetchStore("subdomain", subdomain);
    if (bySubdomain) return bySubdomain;

    // Legacy stores can have a public subdomain matching their slug while
    // the subdomain column is empty. Never resolve a different store by slug.
    const bySlug = await fetchStore("slug", subdomain);
    if (bySlug && (!bySlug.subdomain || bySlug.subdomain.trim().toLowerCase() === subdomain)) {
      return bySlug;
    }
    return null;
  }

  return fetchStore("domain", host);
}

export async function resolveStoreBySlug(
  slug: string,
  options: FetchStoreOptions = {}
): Promise<StoreMetadataRow | null> {
  return fetchStore("slug", slug.trim().toLowerCase(), options);
}

export function getStorePublicBaseUrl(store: Pick<StoreMetadataRow, "domain" | "subdomain" | "slug">) {
  const domain = normalizeStoreHost(store.domain || "");

  if (domain) {
    return `https://${domain}`;
  }

  const subdomain = (store.subdomain || "").trim().toLowerCase();

  if (subdomain) {
    return `https://${subdomain}.${PLATFORM_DOMAIN}`;
  }

  return `https://${PLATFORM_DOMAIN}/tienda/${store.slug}`;
}

export function getStorefrontCanonicalUrl(store: StoreMetadataRow) {
  const hasOwnHost = Boolean(
    normalizeStoreHost(store.domain || "") ||
      (store.subdomain || "").trim()
  );

  if (!hasOwnHost) {
    return `https://${PLATFORM_DOMAIN}/tienda/${store.slug}`;
  }

  const baseUrl = getStorePublicBaseUrl(store);

  if (store.has_landing === true) {
    return `${baseUrl}/tienda`;
  }

  return baseUrl;
}

export function buildPerlaMetadata(): Metadata {
  const title = "Perla Marketplace | Plataforma para agencias de envío y tiendas online";
  const description =
    "Cotiza, factura y rastrea envíos, vende online y administra pedidos e inventario con tu propia marca. Plan Básico desde $40/mes.";

  return {
    metadataBase: new URL("https://perlamarketplace.com"),
    title: {
      default: title,
      template: "%s | Perla Marketplace",
    },
    description,
    icons: {
      icon: [{ url: PERLA_CORPORATE_FAVICON, sizes: "64x64", type: "image/png" }],
      shortcut: [{ url: PERLA_CORPORATE_FAVICON, type: "image/png" }],
      apple: [{ url: PERLA_CORPORATE_FAVICON, sizes: "64x64", type: "image/png" }],
    },
    openGraph: {
      title,
      description,
      url: "https://perlamarketplace.com",
      siteName: "Perla Marketplace",
      images: [{ url: PERLA_OG_IMAGE }],
      locale: "es_US",
      type: "website",
    },
    twitter: {
      card: "summary",
      title,
      description,
      images: [PERLA_OG_IMAGE],
    },
    alternates: {
      canonical: "https://perlamarketplace.com",
    },
    robots: {
      index: true,
      follow: true,
    },
  };
}

export function buildStoreMetadata(
  store: StoreMetadataRow,
  canonicalUrl: string,
  overrides: StoreMetadataOverrides = {}
): Metadata {
  const title =
    overrides.title?.trim() ||
    store.meta_title?.trim() ||
    `${store.name} | Tienda online`;

  const description =
    overrides.description?.trim() ||
    store.meta_description?.trim() ||
    `Compra productos disponibles en ${store.name}.`;

  const favicon =
    store.favicon_url?.trim() ||
    store.logo_url?.trim() ||
    PERLA_FAVICON;

  const image =
    store.store_og_image_url?.trim() ||
    store.og_image_url?.trim() ||
    store.logo_url?.trim() ||
    PERLA_OG_IMAGE;

  return {
    metadataBase: new URL(canonicalUrl),
    title: {
      default: title,
      template: `%s | ${store.name}`,
    },
    description,
    icons: {
      icon: [
        {
          url: favicon,
          type: favicon.toLowerCase().includes(".ico")
            ? "image/x-icon"
            : undefined,
        },
      ],
      shortcut: [{ url: favicon }],
      apple: [{ url: favicon }],
    },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: store.name,
      images: [{ url: image }],
      locale: "es_US",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
    alternates: {
      canonical: canonicalUrl,
    },
    robots: {
      index: true,
      follow: true,
    },
  };
}

export function buildStoreTrackingMetadata(
  store: StoreMetadataRow,
  canonicalUrl: string,
  trackingCode?: string
): Metadata {
  const cleanCode = trackingCode?.trim().toUpperCase();
  const title = cleanCode
    ? `Rastrea tu envío ${cleanCode} | ${store.name}`
    : `Rastrea tu envío | ${store.name}`;
  const description = cleanCode
    ? `Consulta el estado y las actualizaciones del envío ${cleanCode} en ${store.name}.`
    : `Consulta el estado y las actualizaciones de tu envío en ${store.name}.`;
  const image =
    store.tracking_og_image_url?.trim() ||
    store.og_image_url?.trim() ||
    store.logo_url?.trim() ||
    PERLA_OG_IMAGE;

  return {
    metadataBase: new URL(canonicalUrl),
    icons: buildStoreMetadata(store, canonicalUrl).icons,
    title,
    description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: store.name,
      images: [{ url: image, width: 1200, height: 630, alt: title }],
      locale: "es_US",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
    robots: cleanCode
      ? { index: false, follow: false }
      : { index: true, follow: true },
  };
}

export function buildStoreShippingInvoiceMetadata(
  store: StoreMetadataRow,
  canonicalUrl: string,
  trackingCode: string
): Metadata {
  const cleanCode = trackingCode.trim().toUpperCase();
  const title = `Factura del envío ${cleanCode} | ${store.name}`;
  const description = `Consulta o descarga la factura del envío ${cleanCode} y accede a su rastreo en ${store.name}.`;
  const image =
    store.tracking_og_image_url?.trim() ||
    store.og_image_url?.trim() ||
    store.logo_url?.trim() ||
    PERLA_OG_IMAGE;

  return {
    metadataBase: new URL(canonicalUrl),
    icons: buildStoreMetadata(store, canonicalUrl).icons,
    title,
    description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: store.name,
      images: [{ url: image, width: 1200, height: 630, alt: title }],
      locale: "es_US",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
    robots: { index: false, follow: false },
  };
}
