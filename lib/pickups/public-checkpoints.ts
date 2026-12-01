import { LUXURY_PICKUP_STORE_SLUG } from "@/lib/pickups/luxury-coverage";
import { wfCargoStoreSlug } from "@/lib/saas/wfcargo-hosts";

export function supportsPublicPickupCheckpoints(storeSlug: string | null | undefined) {
  return storeSlug === LUXURY_PICKUP_STORE_SLUG || storeSlug === wfCargoStoreSlug;
}
