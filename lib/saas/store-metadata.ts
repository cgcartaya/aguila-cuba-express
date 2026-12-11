import type { Metadata } from "next";

export const PLATFORM_DOMAIN = "perlamarketplace.com";
export const PLATFORM_ORIGIN = `https://www.${PLATFORM_DOMAIN}`;

// Read the authority supplied by the deployment, without accepting an
// application-level x-forwarded-host override or a URL in place of a host.
export function readSeoHost(value: string | null) {
  const host = value?.trim().toLowerCase().replace(/:[0-9]{1,5}$/, "") ?? "";
  return isDnsName(host) ? host : "";
}

function isDnsName(host: string) {
  return host.length <= 253 && host.split(".").every(
    (part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)
  );
}

function configuredStoreHost(store: Pick<StoreMetadataRow, "domain" | "subdomain">) {
  const domain = store.domain?.trim().toLowerCase() ?? "";
  if (domain.includes(".") && isDnsName(domain) &&
      domain !== PLATFORM_DOMAIN && !domain.endsWith(`.${PLATFORM_DOMAIN}`) &&
      !domain.endsWith(".vercel.app") && !/^[0-9.]+$/.test(domain)) return domain;

  const subdomain = store.subdomain?.trim().toLowerCase() ?? "";
  if (subdomain && subdomain !== "www" && !subdomain.includes(".") && isDnsName(subdomain)) {
    return `${subdomain}.${PLATFORM_DOMAIN}`;
  }

  return null;
}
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
  module_store_enabled?: boolean;
  module_shipping_enabled?: boolean;
  module_menu_enabled?: boolean;
  module_reservas_enabled?: boolean;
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
  throwOnError?: boolean;
};

async function fetchStore(
  column: "slug" | "subdomain" | "domain",
  value: string,
  options: FetchStoreOptions = {}
): Promise<StoreMetadataRow | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!value) return null;
  if (!supabaseUrl || !supabaseAnonKey) {
    if (options.throwOnError) throw new Error("Tenant resolution unavailable");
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
      "module_store_enabled",
      "module_shipping_enabled",
      "module_menu_enabled",
      "module_reservas_enabled",
      "module_procedures_enabled",
      "procedures_public_enabled",
      "primary_color",
    ].join(",")
  );

  url.searchParams.set(column, `eq.${normalizedValue}`);
  url.searchParams.set("is_active", "eq.true");
  url.searchParams.set("limit", "2");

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
      if (options.throwOnError) throw new Error("Tenant resolution failed");
      return null;
    }

    const rows = (await response.json()) as StoreMetadataRow[];

    if (rows.length > 1 && options.throwOnError) throw new Error("Ambiguous tenant registration");
    return rows.length === 1 ? rows[0] : null;
  } catch (error) {
    if (options.throwOnError) throw error;
    console.error("Metadata: no se pudo resolver la tienda.", error);
    return null;
  }
}

export async function resolveStoreByHost(
  rawHost: string,
  options: FetchStoreOptions = {}
): Promise<StoreMetadataRow | null> {
  const authority = readSeoHost(rawHost);
  const host = authority.replace(/^www\./, "");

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
    const bySubdomain = await fetchStore("subdomain", subdomain, options);
    if (bySubdomain) return bySubdomain;

    // Legacy stores can have a public subdomain matching their slug while
    // the subdomain column is empty. Never resolve a different store by slug.
    const bySlug = await fetchStore("slug", subdomain, options);
    if (bySlug && (!bySlug.subdomain || bySlug.subdomain.trim().toLowerCase() === subdomain)) {
      return bySlug;
    }
    return null;
  }

  return await fetchStore("domain", authority, options) ||
    (authority !== host ? fetchStore("domain", host, options) : null);
}

export async function resolveStoreBySlug(
  slug: string,
  options: FetchStoreOptions = {}
): Promise<StoreMetadataRow | null> {
  return fetchStore("slug", slug.trim().toLowerCase(), options);
}

export function getStorePublicBaseUrl(store: Pick<StoreMetadataRow, "domain" | "subdomain" | "slug">) {
  const host = configuredStoreHost(store);
  return host ? `https://${host}` : `https://${PLATFORM_DOMAIN}/tienda/${store.slug}`;
}

export function getStorePublicOrigin(store: Pick<StoreMetadataRow, "domain" | "subdomain" | "slug">) {
  const host = configuredStoreHost(store);
  return host ? `https://${host}` : PLATFORM_ORIGIN;
}

export function getStorefrontCanonicalUrl(store: StoreMetadataRow) {
  const baseUrl = getStorePublicBaseUrl(store);
  return store.has_landing === true && configuredStoreHost(store) ? `${baseUrl}/tienda` : baseUrl;
}

export function buildPerlaMetadata(): Metadata {
  const title = "Perla Marketplace | Plataforma para agencias de envío y tiendas online";
  const description =
    "Cotiza, factura y rastrea envíos, vende online y administra pedidos e inventario con tu propia marca. Plan Básico desde $40/mes.";

  return {
    metadataBase: new URL(PLATFORM_ORIGIN),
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
      url: PLATFORM_ORIGIN,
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
      canonical: PLATFORM_ORIGIN,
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
    metadataBase: new URL(new URL(canonicalUrl).origin),
    title: { absolute: title },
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
    metadataBase: new URL(new URL(canonicalUrl).origin),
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
    metadataBase: new URL(new URL(canonicalUrl).origin),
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
