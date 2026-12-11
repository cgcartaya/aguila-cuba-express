import {
  getStorePublicBaseUrl,
  getStorefrontCanonicalUrl,
  PLATFORM_DOMAIN,
  PLATFORM_ORIGIN,
  readSeoHost,
  resolveStoreByHost,
  type StoreMetadataRow,
} from "@/lib/saas/store-metadata";
import { isLuxuryHost, luxuryOrigin } from "@/lib/luxury/hosts";
import { isWfCargoHost, wfCargoOrigin } from "@/lib/saas/wfcargo-hosts";

export async function resolveSeoSite(hostHeader: string | null) {
  const host = readSeoHost(hostHeader);
  if (!host) return null;

  if (host === PLATFORM_DOMAIN || host === `www.${PLATFORM_DOMAIN}`) {
    return { host, origin: PLATFORM_ORIGIN, kind: "platform", store: null } as const;
  }

  if (isLuxuryHost(host)) {
    return { host, origin: luxuryOrigin, kind: "luxury", store: null } as const;
  }

  if (isWfCargoHost(host.replace(/^www\./, ""))) {
    return { host, origin: wfCargoOrigin, kind: "wfcargo", store: null } as const;
  }

  const store = await resolveStoreByHost(host, { throwOnError: true });
  if (!store) return null;

  const origin = getStorePublicBaseUrl(store);
  // Stores published only at /tienda/[slug] have no dedicated sitemap host.
  if (new URL(origin).origin !== origin) return null;

  return { host, origin, kind: "tenant", store } as const;
}

export function categoryPath(name: string) {
  const segment = name.trim().toLowerCase();
  if (!segment || segment === "." || segment === "..") return null;
  const path = `/categorias/${encodeURIComponent(segment)}`;
  return path.length < 1800 ? path : null;
}

export function storeModulePaths(store: StoreMetadataRow) {
  return [
    ...(store.module_shipping_enabled ? ["/rastrear"] : []),
    ...(store.module_shipping_enabled && store.has_landing ? ["/servicios", "/contacto"] : []),
    ...(store.module_menu_enabled && store.slug !== "aguila"
      ? [`/menu/${store.slug}`]
      : []),
    ...(store.module_reservas_enabled ? [`/reservas/${store.slug}`] : []),
  ];
}

export function storeSitemapBase(store: StoreMetadataRow) {
  return Array.from(new Set([
    getStorePublicBaseUrl(store),
    ...(store.module_store_enabled !== false ? [getStorefrontCanonicalUrl(store)] : []),
    ...storeModulePaths(store).map((path) => getStorePublicBaseUrl(store) + path),
  ]));
}

const privateStorePaths = ["/checkout", "/cart", "/carrito", "/pago-", "/success"];

export const privatePaths = [
  "/admin", "/api", "/auth", "/login", "/acceso",
  ...privateStorePaths,
  ...privateStorePaths.map((path) => `/tienda${path}`),
  "/factura", "/recibo", "/pedido/", "/rastrear/", "/firmar-envio", "/portal",
  "/repartidores", "/gestores", "/design-preview", "/casillero", "/r/",
];

export function robotsPrivatePaths(store: StoreMetadataRow | null) {
  return store
    ? [...privatePaths, ...privateStorePaths.map((path) => `/tienda/${store.slug}${path}`)]
    : privatePaths;
}

export function isPrivatePath(pathname: string) {
  if (privatePaths.some((path) => pathname.startsWith(path))) return true;
  const childPath = pathname.match(/^\/tienda\/(?!categorias\/|producto\/|combos\/)[^/]+(\/.*)$/)?.[1];
  return Boolean(childPath && privateStorePaths.some((path) => childPath.startsWith(path)));
}

export function seoResponse(body: string, contentType: string, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": `${contentType}; charset=utf-8`,
      "Cache-Control": "private, no-store",
    },
  });
}
