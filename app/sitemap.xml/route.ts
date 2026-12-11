import { resolveSeoSite, seoResponse } from "@/lib/saas/seo-routes";
import { buildSitemap } from "@/lib/saas/seo-sitemap";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const site = await resolveSeoSite(request.headers.get("host"));
    if (!site) return seoResponse("Sitemap not found\n", "text/plain", 404);
    const canonical = new URL("/sitemap.xml", site.origin);
    canonical.search = new URL(request.url).search;
    if (site.host !== canonical.hostname) {
      return new Response(null, {
        status: 308,
        headers: { Location: canonical.href, "Cache-Control": "private, no-store" },
      });
    }

    const sitemap = await buildSitemap(site, canonical.searchParams);
    return sitemap
      ? seoResponse(sitemap, "application/xml")
      : seoResponse("Sitemap not found\n", "text/plain", 404);
  } catch (error) {
    console.error("Sitemap unavailable", error);
    return seoResponse("Sitemap temporarily unavailable\n", "text/plain", 503);
  }
}
