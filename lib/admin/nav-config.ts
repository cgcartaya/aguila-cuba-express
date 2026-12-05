import type { ComponentType } from "react";
import {
  Network,
  Tags,
  Boxes,
  Calculator,
  ClipboardCheck,
  ExternalLink,
  Globe2,
  LayoutDashboard,
  Layers3,
  Package,
  Settings,
  ShoppingCart,
  Store,
  Truck,
  CalendarDays,
  MapPin,
  Megaphone,
  Route,
  TrendingUp,
  Users,
  Utensils,
  Wallet,
  Wrench,
  BellRing,
  MessageSquareText,
  CalendarCheck2,
  Armchair,
  ChartNoAxesCombined,
  RadioTower,
  CircleDollarSign,
} from "lucide-react";

import { billingHref, canManageBilling, canUseBilling } from "@/lib/admin/wf-billing";
import { canAccessAdminPath, folioProvidersHref, providerAccess, providersHref } from "@/lib/admin/navigation-access";
import type { AccessStore, StoreMembership } from "@/lib/admin/access";

export type AdminModuleKey =
  | "lockers"
  | "procedures"
  | "store"
  | "pickups"
  | "shipping"
  | "menu"
  | "reservas"
  | "economy"
  | "marketing_posts"
  | "marketing_catalogs"
  | "marketing_analytics";

export type AdminLink = {
  href: string;
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  storeSlugs?: readonly string[];
};

export type AdminSection = {
  title: string;
  module?: AdminModuleKey;
  links: AdminLink[];
};

export const adminNavSections: AdminSection[] = [
  { title: "Casillero Virtual", module: "lockers", links: [
    { href: "/admin/casillero", label: "Recepción y despacho", icon: ClipboardCheck },
  ] },
  {
    title: "Trámites",
    module: "procedures",
    links: [
      { href: "/admin/tramites", label: "Solicitudes", icon: ClipboardCheck },
      { href: "/admin/tramites/configuracion", label: "Configuración", icon: Settings },
    ],
  },
  { title: "Turismo", links: [
    { href: "/admin/travel", label: "Paquetes y salidas", icon: Globe2, storeSlugs: ["luxury-travel-point"] },
    { href: "/admin/luxury-shipping", label: "Tarifas y promociones", icon: Megaphone, storeSlugs: ["luxury-travel-point"] },
  ] },
  {
    title: "Tienda",
    module: "store",
    links: [
      { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
      { href: "/admin/orders", label: "Órdenes", icon: ShoppingCart },
      { href: "/admin/sales", label: "Ventas del mes", icon: ChartNoAxesCombined, storeSlugs: ["lym"] },
      { href: "/admin/products", label: "Productos", icon: Package },
      { href: "/admin/physical-products", label: "Productos tienda física", icon: Package, storeSlugs: ["alvarez-travel"] },
      { href: "/admin/products/resenas", label: "Reseñas", icon: MessageSquareText },
      { href: "/admin/combos", label: "Combos", icon: Layers3 },
      { href: "/admin/inventory", label: "Inventario", icon: Boxes },
    ],
  },
  { title: "Tienda", module: "shipping", links: [
    { href: "/admin/physical-products", label: "Tienda física", icon: Package, storeSlugs: ["luxury-travel-point", "xpress"] },
  ] },
  {
    title: "Economía",
    module: "economy",
    links: [
      {
        href: "/admin/economy",
        label: "Economía y rentabilidad",
        icon: CircleDollarSign,
      },
    ],
  },
  {
    title: "Analítica",
    links: [
      {
        href: "/admin/analytics",
        label: "Rendimiento de la tienda",
        icon: ChartNoAxesCombined,
      },
    ],
  },
  {
    title: "Reportes",
    module: "store",
    links: [
      {
        href: "/admin/reportes/productos-mas-vendidos",
        label: "Productos más vendidos",
        icon: TrendingUp,
      },
    ],
  },
  {
    title: "Recogidas",
    module: "pickups",
    links: [
      { href: "/admin/pickups", label: "Solicitudes de recogida", icon: CalendarDays },
      { href: "/admin/pickups/routes", label: "Rutas de recogida", icon: Route },
      { href: "/admin/pickups/customers", label: "Clientes de recogida", icon: Users },
      { href: "/admin/pickups/zones", label: "Zonas y ciudades", icon: Layers3 },
      { href: "/admin/pickups/settings", label: "Configurar cobertura", icon: MapPin },
      { href: "/admin/portal-comercial", label: "Portal comercial", icon: Globe2 },
      { href: "/admin/portal/cotizador", label: "Cotizador público", icon: Calculator },
      { href: "/admin/portal/cotizaciones", label: "Cotizaciones", icon: ClipboardCheck },
    ],
  },
  {
    title: "Facturación",
    module: "shipping",
    links: [
      { href: billingHref, label: "Facturas con folio", icon: ClipboardCheck },
      { href: billingHref + "/agenda", label: "Agenda de servicios", icon: CalendarDays },
      { href: billingHref + "/agencias", label: "Agencias hijas", icon: Network },
      { href: billingHref + "/precios-agencia", label: "Precios de mi agencia principal", icon: Tags },
      { href: "/admin/physical-products", label: "Tienda física", icon: Package, storeSlugs: ["wf-cago"] },
      { href: billingHref + "/finanzas", label: "Finanzas", icon: CircleDollarSign },
      { href: billingHref + "/estadisticas", label: "Estadísticas", icon: ChartNoAxesCombined },
      { href: billingHref + "/proveedores", label: "Proveedores", icon: Users },
      { href: billingHref + "/formas-de-pago", label: "Formas de pago", icon: CircleDollarSign },
    ],
  },
  {
    title: "Envíos",
    module: "shipping",
    links: [
      { href: "/admin/shipping", label: "Dashboard de envíos", icon: LayoutDashboard },
      { href: "/admin/shipping/trips", label: "Viajes", icon: Route },
      { href: "/admin/shipping/shipments", label: "Todos los envíos", icon: Truck },
      { href: "/admin/shipping/remittances", label: "Compras de remesas", icon: CircleDollarSign, storeSlugs: ["alvarez-travel"] },
      { href: "/admin/customers", label: "Clientes y destinatarios", icon: Users },
      { href: "/admin/shipping/staff", label: "Personal", icon: Users },
      { href: "/admin/shipping/settings", label: "Ajustes de envíos", icon: Wrench },
    ],
  },
  {
    title: "Menú",
    module: "menu",
    links: [
      { href: "/admin/menu", label: "Categorías y platillos", icon: Utensils },
      { href: "/admin/menu/menu-del-dia", label: "Menú del día", icon: CalendarDays },
      { href: "/admin/menu/operacion", label: "Operación en vivo", icon: RadioTower },
      { href: "/admin/menu/inventario", label: "Inventario", icon: Boxes },
      { href: "/admin/menu/ordenes", label: "Órdenes", icon: CalendarCheck2 },
    ],
  },
  {
    title: "Reservas",
    module: "reservas",
    links: [
      { href: "/admin/reservas", label: "Mesas y franjas", icon: Armchair },
      { href: "/admin/reservas/solicitudes", label: "Solicitudes", icon: CalendarCheck2 },
    ],
  },
  {
    title: "Marketing",
    links: [
      { href: "/gestores", label: "Entrar a ShareAPP", icon: ExternalLink },
      { href: "/admin/marketing/gestores", label: "Gestores · ShareAPP", icon: Megaphone },
      { href: "/admin/marketing/promotions", label: "Promociones", icon: Megaphone },
      { href: "/admin/marketing/recordatorios", label: "Recordatorios", icon: BellRing },
    ],
  },
  {
    title: "Marketing comercial · Publicaciones",
    module: "marketing_posts",
    links: [{ href: "/admin/marketing/commercial/posts", label: "Crear publicaciones", icon: Megaphone }],
  },
  {
    title: "Marketing comercial · Catálogos",
    module: "marketing_catalogs",
    links: [{ href: "/admin/marketing/commercial/catalogs", label: "Catálogos promocionales", icon: Layers3 }],
  },
  {
    title: "Marketing comercial · Resultados",
    module: "marketing_analytics",
    links: [{ href: "/admin/marketing/commercial/analytics", label: "Resultados de campañas", icon: ChartNoAxesCombined }],
  },
  {
    title: "Configuración",
    links: [
      { href: providersHref, label: "Proveedores", icon: Users },
      { href: "/admin/settings", label: "Ajustes de tienda", icon: Settings },
      { href: "/admin/comision", label: "Comisión de plataforma", icon: Wallet },
    ],
  },
];

export function isModuleEnabled(
  store:
    | Pick<
        AccessStore,
        | "module_store_enabled"
        | "module_shipping_enabled"
        | "module_pickups_enabled"
        | "module_menu_enabled"
        | "module_procedures_enabled"
        | "module_lockers_enabled"
        | "module_reservas_enabled"
        | "module_economy_enabled"
        | "module_marketing_posts_enabled"
        | "module_marketing_catalogs_enabled"
        | "module_marketing_analytics_enabled"
      >
    | null
    | undefined,
  moduleKey: AdminModuleKey | undefined,
): boolean {
  if (!moduleKey) return true;

  switch (moduleKey) {
    case "lockers":
      return store?.module_lockers_enabled === true;
    case "procedures":
      return store?.module_procedures_enabled === true;
    case "store":
      return store?.module_store_enabled !== false;
    case "shipping":
      return store?.module_shipping_enabled === true;
    case "pickups":
      return store?.module_pickups_enabled === true;
    case "menu":
      return store?.module_menu_enabled === true;
    case "reservas":
      return store?.module_reservas_enabled === true;
    case "economy":
      return store?.module_economy_enabled === true;
    case "marketing_posts":
      return store?.module_marketing_posts_enabled === true;
    case "marketing_catalogs":
      return store?.module_marketing_catalogs_enabled === true;
    case "marketing_analytics":
      return store?.module_marketing_analytics_enabled === true;
    default:
      return true;
  }
}

export function getVisibleAdminSections(
  store:
    | Pick<
        AccessStore,
        | "id"
        | "slug"
        | "module_store_enabled"
        | "module_shipping_enabled"
        | "module_billing_enabled"
        | "has_child_agencies"
        | "parent_store_id"
        | "module_pickups_enabled"
        | "module_menu_enabled"
        | "module_procedures_enabled"
        | "module_lockers_enabled"
        | "module_reservas_enabled"
        | "module_economy_enabled"
      >
    | null
    | undefined,
  isSuperAdmin: boolean,
  membership?: StoreMembership | null,
): AdminSection[] {
  const providers = providerAccess(store, membership, isSuperAdmin);
  const visible = adminNavSections
    .filter((section) => (section.module === "procedures" || section.module === "lockers") ? isModuleEnabled(store, section.module) : isSuperAdmin || isModuleEnabled(store, section.module))
    .map((section) => ({
      ...section,
      links: section.links.filter((link) => {
        if (link.storeSlugs && !link.storeSlugs.includes(store?.slug || "")) return false;
        if (link.href === "/admin/physical-products" && store?.slug === "wf-cago") {
          return canManageBilling(store, membership, isSuperAdmin);
        }
        if (link.href === billingHref || link.href.startsWith(billingHref + "/")) {
          if (link.href === billingHref + "/agencias") return Boolean(store?.has_child_agencies) && canUseBilling(store, membership, isSuperAdmin);
          if (link.href === billingHref + "/precios-agencia") return Boolean(store?.parent_store_id) && canUseBilling(store, membership, isSuperAdmin);
          if (link.href === billingHref + "/proveedores") return providers.folios;
          if ([billingHref + "/finanzas", billingHref + "/formas-de-pago"].includes(link.href))
            return canManageBilling(store, membership, isSuperAdmin);
          return canUseBilling(store, membership, isSuperAdmin);
        }
        if (link.href === folioProvidersHref) return providers.folios;
        // Con Facturación, "Proveedores" ya está en esa sección (mismo directorio,
        // con filtro de uso). No se repite en Configuración.
        if (link.href === providersHref) return !providers.folios && providers.shipping;
        return membership === undefined || canAccessAdminPath(link.href, membership, isSuperAdmin);
      }),
    }));
  // Con Tienda y Menú a la vez, "Órdenes" e "Inventario" saldrían repetidos:
  // se usan los mismos nombres que el menú de restaurante de Águila.
  const hrefs = new Set(visible.flatMap(section => section.links.map(link => link.href)));
  const relabel: Record<string, string> = {};
  if (hrefs.has("/admin/orders") && hrefs.has("/admin/menu/ordenes")) relabel["/admin/menu/ordenes"] = "Pedidos";
  if (hrefs.has("/admin/inventory") && hrefs.has("/admin/menu/inventario")) relabel["/admin/menu/inventario"] = "Inventario del restaurante";
  for (const section of visible)
    section.links = section.links.map(link => relabel[link.href] ? { ...link, label: relabel[link.href] } : link);
  // Group only after filtering: each commercial tool keeps its module gate.
  const groups: AdminSection[] = [];
  for (const section of visible) {
    if (!section.links.length) continue;
    const title = section.title === "Analítica" || section.title === "Reportes" ? "Analíticas"
      : section.title.startsWith("Marketing") ? "Marketing" : section.title;
    const existing = groups.find(group => group.title === title);
    if (existing) existing.links.push(...section.links);
    else groups.push({...section, title, links: [...section.links]});
  }
  return groups;
}

/** Only the most specific link is active (e.g. reviews, not products too). */
export function activeAdminHref(links: AdminLink[], pathname: string) {
  return links.filter(link => link.href === "/admin" ? pathname === link.href : pathname === link.href || pathname.startsWith(link.href + "/"))
    .sort((a,b) => b.href.length - a.href.length)[0]?.href || null;
}

export { Store as StoreIcon, ExternalLink };
