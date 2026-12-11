import { getStorefrontCanonicalUrl } from "@/lib/saas/store-metadata";
import type { StoreMetadataRow } from "@/lib/saas/store-metadata";

export function getItemPublicUrl(store: StoreMetadataRow, id: string, kind: "producto" | "combos") {
  return `${getStorefrontCanonicalUrl(store)}/${kind}/${encodeURIComponent(id)}`;
}
