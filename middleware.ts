import { PLATFORM_DOMAIN, readSeoHost, resolveStoreByHost } from "@/lib/saas/store-metadata";
import { isPrivatePath } from "@/lib/saas/seo-routes";
import { lymApiBoundary } from "@/lib/lym/api-boundary";
import { isWfCargoHost } from "@/lib/saas/wfcargo-hosts";
import { isLuxuryHost } from '@/lib/luxury/hosts';
import { sections as dmcSections } from '@/lib/luxury/dmc/content';
import { NextRequest, NextResponse } from "next/server";


/* =========================================================
   TYPES
========================================================= */

type StoreResolution = {
  slug: string;
  hasLanding: boolean;
};

/* =========================================================
   HOST HELPERS
========================================================= */

function normalizeHost(host: string) {
  return host.replace(/^www\./, "").split(":")[0].toLowerCase().trim();
}

function getSubdomain(host: string) {
  const cleanHost = normalizeHost(host);

  if (!cleanHost.endsWith(`.${PLATFORM_DOMAIN}`)) {
    return null;
  }

  const subdomain = cleanHost
    .slice(0, -(`.${PLATFORM_DOMAIN}`.length))
    .trim();

  if (!subdomain || subdomain === "www") {
    return null;
  }

  return subdomain;
}

/* =========================================================
   PATH HELPERS
========================================================= */

function shouldIgnorePath(pathname: string) {
  return (
    pathname.startsWith("/api") ||
    pathname === "/firmar-envio" ||
    pathname === "/casillero" || pathname.startsWith("/casillero/") ||
    pathname === "/restaurante" || pathname.startsWith("/restaurante/") ||
    pathname.startsWith("/r/") ||
    pathname === "/repartidores" || pathname.startsWith("/repartidores/") ||
    pathname === "/gestores" || pathname.startsWith("/gestores/") ||
    // Public order pages have their own server-side tenant lookup and OG metadata.
    // Rewriting /pedido/* to /tienda/[slug]/pedido/* produces a 404 for social crawlers.
    (pathname === "/pedido" || pathname.startsWith("/pedido/")) ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/robots") ||
    pathname.startsWith("/sitemap") ||
    pathname.startsWith("/manifest") ||
    (/\.[a-zA-Z0-9]+$/.test(pathname) && !pathname.includes("/categorias/"))
  );
}

/**
 * Convierte rutas antiguas visibles en rutas canónicas del subdominio.
 *
 * Solo se utiliza para empresas cuya página principal es directamente
 * la tienda, por ejemplo DL Racing.
 *
 * Ejemplos:
 * /tienda/dl-racing-cyber              -> /
 * /tienda/dl-racing-cyber/producto/123 -> /producto/123
 * /tienda/producto/123                 -> /producto/123
 */
function getCanonicalStorefrontPath(pathname: string, slug: string) {
  const storeBasePath = `/tienda/${slug}`;

  if (pathname === "/tienda" || pathname === `${storeBasePath}/`) {
    return "/";
  }

  if (pathname === storeBasePath) {
    return "/";
  }

  if (pathname.startsWith(`${storeBasePath}/`)) {
    const suffix = pathname.slice(storeBasePath.length);
    return suffix || "/";
  }

  const legacyPrefixes = [
    "/tienda/producto",
    "/tienda/productos",
    "/tienda/categorias",
    "/tienda/categoria",
    "/tienda/combos",
    "/tienda/combo",
    "/tienda/carrito",
    "/tienda/cart",
    "/tienda/checkout",
    "/tienda/success",
  ];

  const matchedPrefix = legacyPrefixes.find(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (matchedPrefix) {
    const suffix = pathname.slice("/tienda".length);
    return suffix || "/";
  }

  return null;
}

/**
 * Devuelve la ruta interna de tienda para empresas que tienen landing.
 *
 * La URL pública mantiene /tienda para no confundir la landing con el
 * marketplace:
 *
 * /tienda                         -> /tienda/[slug]
 * /tienda/producto/123            -> /tienda/[slug]/producto/123
 * /tienda/categorias/perifericos  -> /tienda/[slug]/categorias/perifericos
 */
function getLandingStoreRewritePath(pathname: string, slug: string) {
  const storeBasePath = `/tienda/${slug}`;

  /*
   * Estas rutas todavía no tienen versión bajo /tienda/[slug]/...,
   * así que se dejan pasar tal cual para que sigan resolviendo la
   * tienda del lado del cliente (como ya hacían antes).
   * Sin esto, un dominio propio con landing (ej. Águila) recibía
   * un 404 al entrar a /tienda/combos o /tienda/productos-destacados.
   */
  const noSlugEquivalent = ["/tienda/productos-destacados"];

  if (
    pathname === "/tienda/combos" ||
    noSlugEquivalent.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  ) {
    return null;
  }

  if (
    pathname === "/tienda" ||
    pathname === "/tienda/" ||
    pathname === storeBasePath ||
    pathname === `${storeBasePath}/`
  ) {
    return storeBasePath;
  }

  if (pathname.startsWith(`${storeBasePath}/`)) {
    return pathname;
  }

  if (pathname.startsWith("/tienda/")) {
    const suffix = pathname.slice("/tienda".length);
    return `${storeBasePath}${suffix}`;
  }

  return null;
}

/* =========================================================
   STORE RESOLUTION
========================================================= */

/*
 * Caché en memoria por instancia (60 s) solo para resoluciones exitosas.
 * El middleware corre en CADA visita, incluso cuando la página sale del
 * caché de Vercel, así que evitar una consulta a Supabase por visita ahorra
 * CPU y latencia. Un dominio nuevo o desconocido nunca se cachea (se vuelve a
 * consultar), y un cambio de dominio/slug tarda como máximo 60 s en aplicarse.
 */
const STORE_RESOLUTION_TTL_MS = 60_000;
const storeResolutionCache = new Map<
  string,
  { value: StoreResolution; expiresAt: number }
>();

async function getStoreByColumn(
  column: "subdomain" | "domain",
  value: string
): Promise<StoreResolution | null> {
  const cacheKey = `${column}:${value.trim().toLowerCase()}`;
  const cached = storeResolutionCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const resolved = await fetchStoreByColumn(column, value);

  if (resolved) {
    if (storeResolutionCache.size > 500) storeResolutionCache.clear();
    storeResolutionCache.set(cacheKey, {
      value: resolved,
      expiresAt: Date.now() + STORE_RESOLUTION_TTL_MS,
    });
  } else {
    storeResolutionCache.delete(cacheKey);
  }

  return resolved;
}

async function fetchStoreByColumn(
  column: "subdomain" | "domain",
  value: string
): Promise<StoreResolution | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error(
      "Middleware: faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
    return null;
  }

  const normalizedValue = value.trim().toLowerCase();
  const url = new URL(`${supabaseUrl}/rest/v1/stores`);
  url.searchParams.set("select", "slug,has_landing");
  url.searchParams.set(column, `eq.${normalizedValue}`);
  url.searchParams.set("is_active", "eq.true");
  url.searchParams.set("limit", "1");

  try {
    const response = await fetch(url.toString(), {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },

      /*
       * La resolución host -> tienda decide a qué tenant pertenece el request.
       * Sin caché HTTP; el caché en memoria de getStoreByColumn limita
       * estas consultas a una por minuto y por instancia.
       */
      cache: "no-store",
    });

    if (!response.ok) {
      console.error(
        `Middleware: Supabase respondió ${response.status} al resolver ${column}=${normalizedValue}.`
      );
      return null;
    }

    const data = (await response.json()) as Array<{
      slug?: string;
      has_landing?: boolean | null;
    }>;

    const store = data?.[0];

    if (!store?.slug) {
      return null;
    }

    return {
      slug: store.slug,
      hasLanding: store.has_landing === true,
    };
  } catch (error) {
    console.error(
      `Middleware: error resolviendo ${column}=${normalizedValue}.`,
      error
    );
    return null;
  }
}

function getStoreBySubdomain(subdomain: string) {
  return getStoreByColumn("subdomain", subdomain);
}

/*
 * Dominios propios (aguilacubaexpress.com, depariscuba.com, etc.).
 * Reutiliza exactamente la misma resolución/rewrite que ya usan los
 * subdominios *.perlamarketplace.com, para que esas tiendas también
 * rendericen a través de /tienda/[slug]/... en vez de las rutas
 * "planas" de /tienda/producto, /tienda/categorias, etc.
 *
 * Esto permite que las páginas internas sigan usando sus propias
 * estrategias de caché sin cachear la identidad del tenant.
 */
function getStoreByCustomDomain(host: string) {
  return getStoreByColumn("domain", host);
}

async function resolveLegacySubdomain(host: string): Promise<StoreResolution | null> {
  const store = await resolveStoreByHost(host);
  return store ? { slug: store.slug, hasLanding: store.has_landing === true } : null;
}

/* =========================================================
   MIDDLEWARE
========================================================= */

async function routeRequest(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const lymDenied = await lymApiBoundary(request);
  if (lymDenied) return lymDenied;

  /*
   * /login, /admin, API, autenticación y archivos estáticos son globales.
   * Nunca deben reescribirse dentro de /tienda/[slug].
   */
  if (shouldIgnorePath(pathname)) {
    return NextResponse.next();
  }

  const host = readSeoHost(request.headers.get("host"));
  if (!host) return NextResponse.next();
  const subdomain = getSubdomain(host);

  /*
   * En localhost y en el dominio raíz (perlamarketplace.com sin
   * subdominio) no hay tienda que resolver: se conservan las rutas
   * normales de la plataforma.
   */
  const normalizedHost = normalizeHost(host);

  if (["/", "/privacidad", "/condiciones", "/remesas"].includes(pathname) && isWfCargoHost(normalizedHost)) return NextResponse.next();

  if (isLuxuryHost(host) &&
      (dmcSections.some((section) => pathname === '/' + section) || pathname.startsWith('/destinations/'))) {
    const preferred = request.cookies.get('luxury_language')?.value;
    const browser = (request.headers.get('accept-language') ?? '').split(',')
      .map((entry) => {
        const [tag, weight] = entry.trim().toLowerCase().split(';');
        return { locale: tag.split('-')[0], weight: weight ? Number(weight.replace('q=', '').trim()) : 1 };
      })
      .filter(({ locale, weight }) => (locale === 'en' || locale === 'es' || locale === 'fr') && weight > 0)
      .sort((left, right) => right.weight - left.weight)[0]?.locale;
    const language = preferred === 'es' || preferred === 'en' || preferred === 'fr' ? preferred : browser;
    const url = request.nextUrl.clone();
    url.pathname = (language === 'es' ? '/es' : '/en') + pathname;
    const response = NextResponse.redirect(url);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }


  /* =======================================================
     DOMINIO HISTÓRICO DE ÁGUILA

     Conservamos el comportamiento existente:
     aguilacubaexpress.com -> aguilaexpressusa.com

     Se mantiene pathname + query string para que enlaces de tienda,
     rastreo, login, etc. sigan llegando a la misma ruta.
  ======================================================= */
  if (normalizedHost === "aguilacubaexpress.com") {
    const redirectUrl = request.nextUrl.clone();

    redirectUrl.protocol = "https:";
    redirectUrl.hostname = "aguilaexpressusa.com";
    redirectUrl.port = "";

    return NextResponse.redirect(redirectUrl, 308);
  }

  if (
    !subdomain &&
    (normalizedHost === PLATFORM_DOMAIN ||
      normalizedHost === "localhost" ||
      normalizedHost.endsWith(".vercel.app"))
  ) {
    return NextResponse.next();
  }

  const store = subdomain
    ? await getStoreBySubdomain(subdomain) || await resolveLegacySubdomain(host)
    : await getStoreByCustomDomain(host) ??
      (host !== normalizedHost ? await getStoreByCustomDomain(normalizedHost) : null);

  if (!store) {
    return NextResponse.next();
  }

  const { slug, hasLanding } = store;

  // These are public App Router modules outside /tienda/[slug].
  if (pathname === "/rastrear" || pathname === `/menu/${slug}` ||
      pathname === `/reservas/${slug}`) {
    return NextResponse.next();
  }

  /* =======================================================
     EMPRESAS CON LANDING

     /                 -> landing existente
     /login            -> login global
     /tienda            -> tienda de la empresa
     /tienda/producto/* -> producto dentro de la tienda

     Las demás rutas se dejan pasar para conservar rastreo,
     cotizador, contacto, SEO y cualquier sección de la landing.
  ======================================================= */
  if (hasLanding) {
    const storeRewritePath = getLandingStoreRewritePath(pathname, slug);

    if (storeRewritePath) {
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = storeRewritePath;

      return NextResponse.rewrite(rewriteUrl);
    }

    return NextResponse.next();
  }

  /* =======================================================
     EMPRESAS SIN LANDING

     Conservan el comportamiento anterior: el subdominio abre
     directamente la tienda con URLs públicas limpias.
  ======================================================= */
  const canonicalPath = getCanonicalStorefrontPath(pathname, slug);

  if (canonicalPath && canonicalPath !== pathname) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = canonicalPath;

    return NextResponse.redirect(redirectUrl, 308);
  }

  const rewriteUrl = request.nextUrl.clone();
  const cleanPath = pathname === "/" ? "" : pathname;

  rewriteUrl.pathname = `/tienda/${slug}${cleanPath}`;

  return NextResponse.rewrite(rewriteUrl);
}

export async function middleware(request: NextRequest) {
  const response = await routeRequest(request);
  if (isPrivatePath(request.nextUrl.pathname)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
