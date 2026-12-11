import { robotsPrivatePaths, resolveSeoSite, seoResponse } from "@/lib/saas/seo-routes";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const site = await resolveSeoSite(request.headers.get("host"));
    if (!site) return seoResponse("User-agent: *\nDisallow: /\n", "text/plain");
    return seoResponse([
      "User-agent: *",
      ...robotsPrivatePaths(site.store).map((path) => `Disallow: ${path}`),
      "",
      `Sitemap: ${site.origin}/sitemap.xml`,
      "",
    ].join("\n"), "text/plain");
  } catch (error) {
    console.error("Robots unavailable", error);
    return seoResponse("Robots temporarily unavailable\n", "text/plain", 503);
  }
}
