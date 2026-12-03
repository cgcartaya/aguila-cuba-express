"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus, Rocket, Store, UserRound } from "lucide-react";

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
import { getStoreTheme, withAlpha } from "@/lib/admin/theme";

export default function StoreAdminNav() {
  const pathname = usePathname();
  const { store: selectedStore } = useStore();
  const { access, isSuperAdmin, store: accessStore } = useAdminAccess();
  const { profile } = useAdminProfile();

  const activeStore = isSuperAdmin ? selectedStore || accessStore : accessStore;
  const theme = getStoreTheme(activeStore);
  const sidebarBg = theme.secondary;
  const textColor = theme.textOnSecondary;
  const accentColor = theme.primary;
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
      className="fixed inset-y-0 left-0 z-40 hidden h-screen w-72 overflow-hidden p-5 shadow-xl xl:flex xl:flex-col"
      style={{ backgroundColor: sidebarBg, color: textColor }}
    >
      <div className="mb-6 shrink-0">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-2xl"
            style={{ backgroundColor: withAlpha(textColor, 0.15) }}
          >
            <Store size={24} />
          </div>

          <Link
            href="/admin/account"
            aria-label="Abrir mi perfil"
            title={profile.fullName || profile.email || "Mi perfil"}
            className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border transition hover:scale-[1.03]"
            style={{
              borderColor: withAlpha(textColor, 0.28),
              backgroundColor: withAlpha(textColor, 0.12),
              color: textColor,
            }}
          >
            {profile.avatarUrl ? (
              <img src={profile.avatarUrl} alt="Mi perfil" className="h-full w-full object-cover" />
            ) : (
              <span className="text-sm font-black">{initials}</span>
            )}
          </Link>
        </div>

        <h1 className="line-clamp-2 text-xl font-black">{storeName}</h1>
        <p className="text-sm font-semibold" style={{ color: withAlpha(textColor, 0.7) }}>
          Administración de tienda
        </p>
      </div>

      {isSuperAdmin && (
        <Link
          href="/admin/saas"
          className="mb-4 flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 font-bold shadow-lg transition hover:opacity-80"
          style={{
            borderColor: withAlpha(textColor, 0.3),
            backgroundColor: withAlpha(textColor, 0.1),
            color: textColor,
          }}
        >
          <Rocket size={18} />
          Volver al SaaS
        </Link>
      )}

      {visiblePaths.has("/admin/products") && <Link
        href="/admin/products/new"
        className="mb-7 flex items-center justify-center gap-2 rounded-2xl bg-white px-4 py-3 font-bold shadow-lg transition hover:opacity-90"
        style={{ color: accentColor }}
      >
        <Plus size={18} />
        Agregar producto
      </Link>}

      <nav
        data-admin-scroll
        className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-2 pb-4 [scrollbar-width:thin]"
        style={{ scrollbarColor: `${withAlpha(textColor, 0.28)} transparent` }}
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
                      active ? "bg-white shadow-lg" : "hover:opacity-80"
                    }`}
                    style={
                      active
                        ? { color: accentColor }
                        : { color: textColor, backgroundColor: "transparent" }
                    }
                    onMouseEnter={(e) => {
                      if (!active) e.currentTarget.style.backgroundColor = withAlpha(textColor, 0.1);
                    }}
                    onMouseLeave={(e) => {
                      if (!active) e.currentTarget.style.backgroundColor = "transparent";
                    }}
                  >
                    <Icon size={19} />
                    {link.label}

                    <NavBadge count={badges[link.href]} />
                    {link.href === "/admin/inventory" && lowStockCount > 0 && (
                      <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-black text-white">
                        {lowStockCount > 99 ? "99+" : lowStockCount}
                      </span>
                    )}

                    {link.href === "/admin/reservas/solicitudes" && pendingReservationsCount > 0 && (
                      <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-black text-white">
                        {pendingReservationsCount > 99 ? "99+" : pendingReservationsCount}
                      </span>
                    )}

                    {link.href === "/admin/menu/ordenes" && pendingMenuOrdersCount > 0 && (
                      <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-black text-white">
                        {pendingMenuOrdersCount > 99 ? "99+" : pendingMenuOrdersCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
          </AdminNavAccordionSection>
        ))}
        </AdminNavAccordion>
      </nav>

      <div className="shrink-0 border-t pt-4" style={{ borderColor: withAlpha(textColor, 0.2) }}>
        <Link
          href="/admin/account"
          className={`flex items-center gap-3 rounded-2xl px-4 py-3 font-semibold transition hover:opacity-80 ${
            pathname.startsWith("/admin/account") ? "bg-white shadow-lg" : ""
          }`}
          style={pathname.startsWith("/admin/account") ? { color: accentColor } : { color: textColor }}
        >
          <UserRound size={20} />
          Mi perfil
        </Link>


      </div>

      <div className="mt-3 shrink-0">
        <LogoutButton />
      </div>
    </aside>
  );
}
