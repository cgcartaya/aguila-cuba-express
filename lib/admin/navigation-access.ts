import { canUseBilling } from "@/lib/admin/wf-billing";
import { isAssignmentOnlyPath, type AccessStore, type StoreMembership } from "@/lib/admin/access";
import {
  hasShippingPermission,
  type ShippingPermission,
} from "@/lib/shipping/permissions";

/** Navigation mirrors existing role restrictions; it never grants a permission. */
export function canAccessAdminPath(
  pathname: string,
  membership: StoreMembership | null,
  isSuperAdmin = false,
) {
  if (isSuperAdmin) return true;
  if (!membership?.active) return false;
  if (["ASSIGNER", "SHIPPING_CATALOG", "LYM_SALES"].includes(membership.role)) {
    return isAssignmentOnlyPath(pathname, membership.role);
  }
  const path = pathname.replace(/\/$/, "");
  if (
    path === "/admin/sales" ||
    path.startsWith("/admin/sales/") ||
    path === "/admin/marketing/gestores" ||
    path.startsWith("/admin/marketing/gestores/") ||
    path === "/admin/mi-cuenta-perla"
  )
    return ["OWNER", "ADMIN"].includes(membership.role);
  if (path === "/admin/casillero" || path.startsWith("/admin/casillero/"))
    return ["OWNER", "ADMIN", "OPERATIONS"].includes(membership.role);
  if (path === "/admin/folios" || path.startsWith("/admin/folios/")
    || path === "/admin/facturacion" || path.startsWith("/admin/facturacion/")) {
    const billingPath = path.replace(/^\/admin\/folios/, "/admin/facturacion");
    if (["/admin/facturacion/finanzas", "/admin/facturacion/formas-de-pago", "/admin/facturacion/cargos", "/admin/facturacion/cuenta-principal"].includes(billingPath)
      || billingPath.startsWith("/admin/facturacion/finanzas/"))
      return ["OWNER", "ADMIN"].includes(membership.role);
    return ["OWNER", "ADMIN", "OPERATIONS"].includes(membership.role)
      && hasShippingPermission(membership, "shipping.view")
      && hasShippingPermission(membership, "shipping.create");
  }
  let permission: ShippingPermission | null = null;
  if (path === "/admin/customers" || path.startsWith("/admin/customers/"))
    permission = "shipping.view";
  else if (
    path === "/admin/shipping/settings" ||
    path.startsWith("/admin/shipping/settings/")
  )
    permission = "shipping.settings";
  else if (
    path === "/admin/shipping/staff" ||
    path.startsWith("/admin/shipping/staff/")
  )
    permission = "shipping.users";
  else if (
    path === "/admin/shipping/remittances" ||
    path.startsWith("/admin/shipping/remittances/")
  )
    permission = "shipping.billing";
  else if (path === "/admin/shipping" || path.startsWith("/admin/shipping/"))
    permission = "shipping.view";
  return !permission || hasShippingPermission(membership, permission);
}

export const providersHref = "/admin/settings/providers";
export const folioProvidersHref = providersHref + "?uso=folios";
export const shippingProvidersHref = providersHref + "?uso=envios";

export function providerAccess(
  store: Pick<AccessStore, "id" | "slug" | "module_shipping_enabled" | "module_billing_enabled"> | null | undefined,
  membership: StoreMembership | null | undefined,
  isSuperAdmin: boolean,
) {
  const manager = Boolean(store?.module_shipping_enabled && (
    isSuperAdmin || (membership?.active && membership.store_id === store.id && ["OWNER", "ADMIN"].includes(membership.role))
  ));
  return {
    folios: manager && canUseBilling(store, membership, isSuperAdmin),
    shipping: manager && (isSuperAdmin || (
      membership?.permissions?.["shipping.view"] !== false &&
      membership?.permissions?.["shipping.settings"] !== false &&
      membership?.permissions?.["shipping.provider_costs"] !== false
    )),
  };
}
