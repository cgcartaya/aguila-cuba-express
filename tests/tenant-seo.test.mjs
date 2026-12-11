import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";

const require = createRequire(import.meta.url);
const store = (id, slug, domain, options = {}) => ({
  id, slug, domain, name: slug, subdomain: slug, is_active: true,
  module_store_enabled: true, has_landing: false, ...options,
});

function fixture() {
  const stores = [
    store("a", "first-store", "first.example", { hide: true }),
    store("b", "second-store", null, { has_landing: true, module_shipping_enabled: true }),
    store("c", "closed-store", "closed.example", { is_active: false }),
    store("d", "many-products", "large.example"),
    store("e", "modules-only", "modules.example", { has_landing: true, module_store_enabled: false,
      module_menu_enabled: true, module_reservas_enabled: true }),
  ];
  const products = [
    { id: "visible", store_id: "a", image_url: "https://assets.example/photo.jpg" },
    { id: "hidden", store_id: "a" },
    { id: "inactive", store_id: "a", is_active: false },
    { id: "combo-only", store_id: "a", combo_only: true },
    { id: "trashed", store_id: "a", deleted_at: "2026-01-01" },
    { id: "second", store_id: "b" },
    ...Array.from({ length: 501 }, (_, index) => ({ id: `item-${index}`, store_id: "d" })),
  ].map((row) => ({ is_active: true, combo_only: false, deleted_at: null, product_images: [], ...row }));
  const categories = [
    { id: "1", name: "Bebidas & Café", store_id: "a", is_active: true },
    { id: "2", name: "Oculta", store_id: "a", is_active: false },
    { id: "3", name: "Otra tienda", store_id: "b", is_active: true },
  ];
  const lookups = [];
  const errors = new Set();

  const fetch = async (input) => {
    const url = new URL(input);
    const table = url.pathname.split("/").at(-1);
    const p = url.searchParams;
    lookups.push({ table, params: p });
    if (errors.has(table)) return Response.json({ message: "Unavailable" }, { status: 503 });

    const data = { stores, products, categories }[table];
    assert.ok(data, `Unexpected request ${url}`);
    const filters = [...p].filter(([name]) => !name.includes("."));
    const matching = data.filter((row) => filters.every(([column, filter]) => {
      if (filter.startsWith("eq.")) return String(row[column]) === filter.slice(3);
      if (filter === "is.null") return row[column] == null;
      if (column === "or") return Boolean(row.image_url || row.product_images.some((image) => image.image_url));
      return true;
    }));
    const offset = Number(p.get("offset") ?? 0);
    const limit = Number(p.get("limit") ?? matching.length);
    const rows = matching.slice(offset, offset + limit);
    return Response.json(rows, { headers: {
      "Content-Range": `${offset}-${offset + rows.length - 1}/${matching.length}`,
    } });
  };

  const supabase = createClient("https://registry.example", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch },
  });
  const stubs = {
    "@/lib/supabase-public": { publicSupabase: supabase },
    "@/lib/services/settings": {
      getPublicCategoryPage: (id, start, end) => supabase.from("categories")
        .select("id,name", { count: "exact" }).eq("store_id", id).eq("is_active", true)
        .order("id").range(start, end),
      getPublicStoreSettings: async (id) => ({
        data: { hide_products_without_images: stores.find((row) => row.id === id)?.hide === true },
      }),
    },
    "@/lib/services/travel-public": {
      getPublicTravelPackages: async () => [{ id: "published-trip", updated_at: "2026-01-05" }],
    },
  };
  const modules = new Map();
  function load(path) {
    if (modules.has(path)) return modules.get(path).exports;
    const module = { exports: {} };
    modules.set(path, module);
    const { outputText } = ts.transpileModule(readFileSync(`${path}.ts`, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    const imports = (name) => {
      if (name in stubs) return stubs[name];
      if (name.startsWith("@/")) return load(resolve(name.slice(2)));
      if (name.startsWith(".") && name.endsWith(".json")) return require(resolve(path, "..", name));
      if (name.startsWith(".")) return load(resolve(path, "..", name));
      return require(name);
    };
    const env = { NEXT_PUBLIC_SUPABASE_URL: "https://registry.example", NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-key" };
    new Function("module", "exports", "require", "fetch", "process", "console", outputText)(
      module, module.exports, imports, fetch, { env }, { error() {} },
    );
    return module.exports;
  }

  const request = async (host, path, forwardedHost) => {
    const route = path.startsWith("/robots.txt") ? "robots.txt" : "sitemap.xml";
    return load(resolve(`app/${route}/route`)).GET(new Request(`https://${host}${path}`, {
      headers: { host, ...(forwardedHost ? { "x-forwarded-host": forwardedHost } : {}) },
    }));
  };
  return { request, lookups, errors, products, load };
}

test("serves only the requested tenant's active, visible catalog and category routes", async () => {
  const { request, lookups, products } = fixture();
  const [first, second] = await Promise.all([
    request("first.example", "/sitemap.xml", "second-store.perlamarketplace.com"),
    request("second-store.perlamarketplace.com", "/sitemap.xml", "first.example"),
  ]);
  assert.equal(first.status, 200);
  assert.match(first.headers.get("content-type"), /^application\/xml/);
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  const a = await first.text();
  assert.match(a, /<loc>https:\/\/first\.example\/producto\/visible<\/loc>/);
  assert.match(a, /\/categorias\/bebidas%20%26%20caf%C3%A9/);
  assert.doesNotMatch(a, /hidden|inactive|combo-only|trashed|oculta|second-store|checkout/);
  const b = await second.text();
  assert.match(b, /\/tienda\/producto\/second<\/loc>/);
  assert.match(b, /\/tienda\/categorias\/otra%20tienda<\/loc>/);
  assert.match(b, /\/rastrear<\/loc>/);
  assert.doesNotMatch(b, /first\.example|visible/);

  for (const { table, params } of lookups.filter(({ table }) => table !== "stores")) {
    assert.match(params.get("store_id"), /^eq\.[ab]$/);
    assert.equal(params.get("is_active"), "eq.true");
    if (table === "products") {
      assert.equal(params.get("combo_only"), "eq.false");
      assert.equal(params.get("deleted_at"), "is.null");
    }
  }
  products[0].is_active = false;
  const fresh = await request("first.example", "/sitemap.xml");
  assert.doesNotMatch(await fresh.text(), /producto\/visible/);
});

test("redirects aliases, isolates corporate SEO and rejects unregistered or inactive hosts", async () => {
  const { request } = fixture();
  const alias = await request("first-store.perlamarketplace.com", "/sitemap.xml?section=pages");
  assert.equal(alias.status, 308);
  assert.equal(alias.headers.get("location"), "https://first.example/sitemap.xml?section=pages");
  const robot = await request("first-store.perlamarketplace.com", "/robots.txt");
  assert.match(robot.headers.get("content-type"), /^text\/plain/);
  assert.match(await robot.text(), /Disallow: \/checkout[\s\S]+Sitemap: https:\/\/first\.example\/sitemap\.xml/);
  for (const host of ["unknown.example", "closed.example", "preview.vercel.app"]) {
    assert.equal((await request(host, "/sitemap.xml", "first.example")).status, 404);
    assert.equal(await (await request(host, "/robots.txt")).text(), "User-agent: *\nDisallow: /\n");
  }
  const platform = await request("perlamarketplace.com", "/sitemap.xml");
  assert.equal(platform.headers.get("location"), "https://www.perlamarketplace.com/sitemap.xml");
  const corporate = await request("www.perlamarketplace.com", "/sitemap.xml");
  assert.match(await corporate.text(), /<loc>https:\/\/www\.perlamarketplace\.com<\/loc>/);
});

test("publishes enabled modules and keeps translated URLs in their respective sites", async () => {
  const { request, lookups } = fixture();
  const modules = await (await request("modules.example", "/sitemap.xml")).text();
  assert.match(modules, /\/menu\/modules-only<\/loc>/);
  assert.match(modules, /\/reservas\/modules-only<\/loc>/);
  assert.doesNotMatch(modules, /\/tienda|\/rastrear/);
  assert.ok(lookups.every(({ table }) => table === "stores"));

  const wf = await (await request("wfcargoenviospsl.com", "/sitemap.xml")).text();
  assert.match(wf, /hreflang="en" href="https:\/\/wfcargoenviospsl\.com\/remesas\?lang=en"/);
  assert.doesNotMatch(wf, /luxurytravelpoint\.com/);
  const luxury = await (await request("luxurytravelpoint.com", "/sitemap.xml")).text();
  assert.match(luxury, /\/viajes\/published-trip<\/loc>/);
  assert.match(luxury, /hreflang="es" href="https:\/\/luxurytravelpoint\.com\/es\//);
  assert.doesNotMatch(luxury, /wfcargoenviospsl\.com/);
});

test("paginates large catalogs with escaped index links and surfaces registry outages", async () => {
  const { request, errors } = fixture();
  const large = await (await request("large.example", "/sitemap.xml")).text();
  assert.match(large, /<sitemapindex\b/);
  assert.match(large, /https:\/\/large\.example\/sitemap\.xml\?section=products&amp;page=2/);
  const first = await (await request("large.example", "/sitemap.xml?section=products&page=1")).text();
  const last = await (await request("large.example", "/sitemap.xml?section=products&page=2")).text();
  assert.equal(first.match(/<loc>/g).length, 500);
  assert.equal(last.match(/<loc>/g).length, 1);
  assert.doesNotMatch(first, /item-500<\/loc>/);
  assert.match(last, /item-500<\/loc>/);
  assert.equal((await request("large.example", "/sitemap.xml?section=products&page=3")).status, 404);
  assert.equal((await request("large.example", "/sitemap.xml?section=products&page=-1")).status, 404);
  errors.add("stores");
  assert.equal((await request("first.example", "/sitemap.xml")).status, 503);
  assert.equal((await request("first.example", "/robots.txt")).status, 503);
});

test("structured data uses current USD price, inventory and escapes markup", () => {
  const { load } = fixture();
  const { productData, serializeStructuredData } = load(resolve("lib/saas/structured-data"));
  const data = productData({
    name: "Café </script>", url: "https://first.example/producto/123",
    image: "/photo.jpg", description: "Molido", price: 10.25, stock: 0,
  });
  assert.equal(data.offers.priceCurrency, "USD");
  assert.equal(data.offers.price, "10.25");
  assert.equal(data.offers.availability, "https://schema.org/OutOfStock");
  assert.equal(data.image, "https://first.example/photo.jpg");
  assert.doesNotMatch(serializeStructuredData(data), /<\/script>/);
});
