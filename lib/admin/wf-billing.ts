import type { AccessStore, StoreMembership } from "@/lib/admin/access";
import { hasShippingPermission } from "@/lib/shipping/permissions";

/** Facturación (folios) es un módulo general: cualquier tienda con el módulo activo. */
export const billingHref = "/admin/facturacion";
/** @deprecated Usa billingHref. */
export const wfBillingHref = billingHref;

export type BillingProfile = "luxury" | "standard";

type BillingStore = Pick<AccessStore, "id" | "slug" | "module_shipping_enabled" | "module_billing_enabled">;

export function canUseBilling(
  store: BillingStore | null | undefined,
  membership: StoreMembership | null | undefined,
  isSuperAdmin: boolean,
) {
  return Boolean(store?.module_billing_enabled && store.module_shipping_enabled && (
    isSuperAdmin || (membership?.active !== false && membership?.store_id === store.id
      && ["OWNER", "ADMIN", "OPERATIONS"].includes(membership.role)
      && hasShippingPermission(membership, "shipping.view")
      && hasShippingPermission(membership, "shipping.create"))
  ));
}

/** Finanzas y formas de pago: solo dueño o administrador. */
export function canManageBilling(
  store: BillingStore | null | undefined,
  membership: StoreMembership | null | undefined,
  isSuperAdmin: boolean,
) {
  return canUseBilling(store, membership, isSuperAdmin)
    && (isSuperAdmin || ["OWNER", "ADMIN"].includes(membership?.role ?? ""));
}

/** @deprecated Usa canUseBilling. */
export const canUseWfBilling = canUseBilling;
