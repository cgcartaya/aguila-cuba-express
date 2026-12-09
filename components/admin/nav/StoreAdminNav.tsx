"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LifeBuoy, Plus, Rocket, Store, UserRound } from "lucide-react";

import { AdminNavAccordion, AdminNavAccordionSection } from "./AdminNavAccordion";
import RestaurantAdminNav from "./RestaurantAdminNav";
import LogoutButton from "@/components/admin/LogoutButton";
import { useStore } from "@/hooks/useStore";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useLowStockCount } from "@/hooks/useLowStockCount";
import { usePendingReservationsCount } from "@/hooks/usePendingReservationsCount";
import { usePendingMenuOrdersCount } from "@/hooks/usePendingMenuOrdersCount";
import { useAdminProfile } from "@/hooks/useAdminProfile";
import { useAdminNavBadges } from "@/hooks/useAdminNavBadges";
import NavBadge from "./NavBadge";
import { activeAdminHref, getVisibleAdminSections } from "@/lib/admin/nav-config";
import { canAccessAdminPath } from "@/lib/admin/navigation-access";
import { getContrastTextColor, getReadableAccent, normalizeHex, tint, withAlpha } from "@/lib/admin/theme";

export default function StoreAdminNav() {
  const pathname = usePathname();
  const { store: selectedStore } = useStore();
  const { access, isSuperAdmin, store: accessStore } = useAdminAccess();
  const { profile } = useAdminProfile();

  const activeStore = isSuperAdmin ? selectedStore || accessStore : accessStore;
  // Menú "tinte suave": el mismo tono claro del color principal que los encabezados de sección.
  // El color de marca solo aparece como texto/botón oscurecido a contraste AA.
  const primary = normalizeHex(activeStore?.primary_color, "#0B1F4D");
  const sidebarBg = tint(primary, 0.07);
  const textColor = "#1E293B";
  const mutedColor = "#475569";
  const accentColor = getReadableAccent(primary, "#FFFFFF");
  const accentOnTint = getReadableAccent(primary, sidebarBg);
  const hoverBg = withAlpha(primary, 0.08);
  const storeName = activeStore?.name || "Tienda activa";

  const sections = getVisibleAdminSections(activeStore, isSuperAdmin, access?.storeMembership || null);
  const visiblePaths = new Set(sections.flatMap(section => section.links.map(link => link.href)));
  const lowStockCount = useLowStockCount(visiblePaths.has("/admin/inventory") ? activeStore?.id : null);
  const pendingReservationsCount = usePendingReservationsCount(visiblePaths.has("/admin/reservas/solicitudes") ? activeStore?.id : null);
  const pendingMenuOrdersCount = usePendingMenuOrdersCount(visiblePaths.has("/admin/menu/ordenes") ? activeStore?.id : null);
  const badges = useAdminNavBadges(activeStore?.id);

  const initials = profile.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || profile.email.slice(0, 1).toUpperCase() || "U";

  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 hidden h-screen w-72 overflow-hidden border-r border-slate-200 p-5 xl:flex xl:flex-col"
      style={{ backgroundColor: sidebarBg, color: textColor }}
    >
      <div className="mb-6 shrink-0">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div
            className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white"
            style={{ color: accentColor }}
          >
            {activeStore?.logo_url
              // eslint-disable-next-line @next/next/no-img-element -- logo de cada agencia en su propio almacenamiento
              ? <img src={activeStore.logo_url} alt="" className="h-full w-full object-contain p-1" />
              : <Store size={24} />}
          </div>

          <Link
            href="/admin/account"
            aria-label="Abrir mi perfil"
            title={profile.fullName || profile.email || "Mi perfil"}
            className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white transition hover:scale-[1.03]"
            style={{ color: accentColor }}
          >
            {profile.avatarUrl ? (
              <img src={profile.avatarUrl} alt="Mi perfil" className="h-full w-full object-cover" />
            ) : (
              <span className="text-sm font-black">{initials}</span>
            )}
          </Link>
        </div>

        <h1 className="line-clamp-2 text-xl font-black">{storeName}</h1>
        <p className="text-sm font-semibold" style={{ color: mutedColor }}>
          Administración de tienda
        </p>
      </div>

      {isSuperAdmin && (
        <Link
          href="/admin/saas"
          className="mb-4 flex items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-3 font-bold text-slate-800 transition hover:bg-slate-50"
        >
          <Rocket size={18} />
          Volver al SaaS
        </Link>
      )}

      {visiblePaths.has("/admin/products") && <Link
        href="/admin/products/new"
        className="mb-7 flex items-center justify-center gap-2 rounded-2xl px-4 py-3 font-bold shadow-sm transition hover:opacity-90"
        style={{ backgroundColor: accentOnTint, color: getContrastTextColor(accentOnTint) }}
      >
        <Plus size={18} />
        Agregar producto
      </Link>}

      <nav
        data-admin-scroll
        className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-2 pb-4 [scrollbar-width:thin]"
        style={{ scrollbarColor: `${withAlpha(textColor, 0.25)} transparent` }}
      >
        <AdminNavAccordion key={`${activeStore?.id}:${pathname}`} sections={sections} pathname={pathname}>
        {sections.map((section) => (
          <AdminNavAccordionSection key={section.title} title={section.title}>
          {activeStore?.slug === "aguila" && section.module === "menu" ? <RestaurantAdminNav pathname={pathname} pendingOrders={pendingMenuOrdersCount} textColor={textColor} accentColor={accentColor}/> : (
            <div className="space-y-1.5">
              {section.links.map((link) => {
                const Icon = link.icon;
                const active = activeAdminHref(sections.flatMap(group=>group.links), pathname) === link.href;

                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold transition ${
                      active ? "bg-white shadow-sm ring-1 ring-slate-200" : ""
                    }`}
                    style={
                      active
                        ? { color: accentColor }
                        : { color: textColor, backgroundColor: "transparent" }
                    }
                    onMouseEnter={(e) => {
                      if (!active) e.currentTarget.style.backgroundColor = hoverBg;
                    }}
                    onMouseLeave={(e) => {
                      if (!active) e.currentTarget.style.backgroundColor = "transparent";
                    }}
                  >
                    <Icon size={19} />
                    {link.label}

                    <NavBadge id={link.href} count={badges[link.href]} />
                    {link.href === "/admin/inventory" && <NavBadge id="/admin/inventory:own" count={lowStockCount} />}
                    {link.href === "/admin/reservas/solicitudes" && <NavBadge id="/admin/reservas/solicitudes:own" count={pendingReservationsCount} />}
                    {link.href === "/admin/menu/ordenes" && <NavBadge id="/admin/menu/ordenes:own" count={pendingMenuOrdersCount} />}
                  </Link>
                );
              })}
            </div>
          )}
          </AdminNavAccordionSection>
        ))}
        </AdminNavAccordion>
      </nav>

      <div className="shrink-0 border-t border-slate-200 pt-4">
        <Link
          href="/admin/account"
          className={`flex items-center gap-3 rounded-2xl px-4 py-3 font-semibold transition hover:opacity-80 ${
            pathname.startsWith("/admin/account") ? "bg-white shadow-sm ring-1 ring-slate-200" : ""
          }`}
          style={pathname.startsWith("/admin/account") ? { color: accentColor } : { color: textColor }}
        >
          <UserRound size={20} />
          Mi perfil
        </Link>
        {canAccessAdminPath("/admin/soporte", access?.storeMembership || null, isSuperAdmin) && (
          <Link
            href="/admin/soporte"
            className={`flex items-center gap-3 rounded-2xl px-4 py-3 font-semibold transition hover:opacity-80 ${
              pathname.startsWith("/admin/soporte") ? "bg-white shadow-sm ring-1 ring-slate-200" : ""
            }`}
            style={pathname.startsWith("/admin/soporte") ? { color: accentColor } : { color: textColor }}
          >
            <LifeBuoy size={20} />
            Ayuda y soporte
          </Link>
        )}


      </div>

      <div className="mt-3 shrink-0">
        <LogoutButton className="text-slate-700 hover:bg-white" />
      </div>
    </aside>
  );
}
