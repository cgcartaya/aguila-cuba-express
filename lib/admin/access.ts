export type AdminArea = "store" | "saas";

export type PlatformRole = "super_admin" | "store_owner";

export type StoreUserRole =
  | "OWNER"
  | "ADMIN"
  | "OPERATIONS"
  | "BILLER"
  | "DISPATCHER"
  | "DRIVER"
  | "VIEWER"
  | "ASSIGNER"
  | "SHIPPING_CATALOG"
  | "LYM_SALES";

export type StorePermissions = Record<string, boolean>;

export type AccessProfile = {
  id: string;
  email: string;
  full_name: string | null;
  role: PlatformRole;
  active: boolean;
};

export type AccessStore = {
  id: string;
  name: string;
  slug: string;
  subdomain?: string | null;
  domain?: string | null;
  logo_url?: string | null;
  primary_color?: string | null;
  secondary_color?: string | null;
  is_active?: boolean;
  module_store_enabled?: boolean;
  module_landing_enabled?: boolean;
  module_shipping_enabled?: boolean;
  module_billing_enabled?: boolean;
  module_analytics_enabled?: boolean;
  module_marketing_enabled?: boolean;
  /** Tiene agencias hijas vinculadas (menú "Agencias hijas" en Facturación). */
  has_child_agencies?: boolean;
  has_parent_agency_history?: boolean;
  /** Tienda madre, si esta tienda es una agencia hija ("Precios de mi agencia principal"). */
  parent_store_id?: string | null;
  module_pickups_enabled?: boolean;
  module_menu_enabled?: boolean;
  module_lockers_enabled?: boolean;
  module_procedures_enabled?: boolean;
  procedures_public_enabled?: boolean;
  module_reservas_enabled?: boolean;
  module_economy_enabled?: boolean;
  platform_fee_enabled?: boolean;
};

export type StoreMembership = {
  id: string;
  store_id: string;
  user_id: string;
  role: StoreUserRole;
  active: boolean;
  permissions?: StorePermissions | null;
  stores: AccessStore | null;
};

export type AdminAccess = {
  profile: AccessProfile;
  isSuperAdmin: boolean;
  storeMembership: StoreMembership | null;
  store: AccessStore | null;
};

export const STORE_USER_ROLES: StoreUserRole[] = ["OWNER", "ADMIN", "OPERATIONS", "BILLER", "DISPATCHER", "DRIVER", "VIEWER", "ASSIGNER", "SHIPPING_CATALOG", "LYM_SALES"];

export function isAssignmentOnlyAccess(access: AdminAccess | null) {
  return !!access && !access.isSuperAdmin && ["ASSIGNER", "SHIPPING_CATALOG", "LYM_SALES"].includes(access.storeMembership?.role || "");
}

export function isAssignmentOnlyPath(pathname: string, role?: StoreUserRole) {
  if (role === "LYM_SALES") {
    const path = pathname.replace(/\/$/, "");
    return ["/admin/orders", "/admin/inventory", "/admin/products", "/admin/products/new", "/admin/account", "/admin/account/password"].includes(path) || /^\/admin\/products\/[^/]+\/edit$/.test(path);
  }
  if (role === "SHIPPING_CATALOG") {
    const path = pathname.replace(/\/$/, "");
    if (["/admin/inventory", "/admin/products", "/admin/products/new"].includes(path)) return true;
    if (/^\/admin\/products\/[^/]+\/edit$/.test(path)) return true;
    if (/^\/admin\/shipping\/[^/]+\/(invoice|label)$/.test(path)) return true;
  }
  return ["/admin/shipping/shipments", "/admin/account", "/admin/account/password"].includes(pathname.replace(/\/$/, ""));
}
