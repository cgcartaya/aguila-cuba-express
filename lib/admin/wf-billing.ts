import type { AccessStore, StoreMembership } from "@/lib/admin/access";
import { wfCargoStoreSlug } from "@/lib/saas/wfcargo-hosts";
import { hasShippingPermission } from "@/lib/shipping/permissions";

export const wfBillingHref = "/admin/facturacion";

export function canUseWfBilling(
  store: Pick<AccessStore, "id" | "slug" | "module_shipping_enabled"> | null | undefined,
  membership: StoreMembership | null | undefined,
  isSuperAdmin: boolean,
) {
  return Boolean(store?.slug === wfCargoStoreSlug && store.module_shipping_enabled && (
    isSuperAdmin || (membership?.store_id === store.id && ["OWNER", "ADMIN", "OPERATIONS"].includes(membership.role)
      && hasShippingPermission(membership, "shipping.view")
      && hasShippingPermission(membership, "shipping.create"))
  ));
}
