"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Menu, Rocket, Store } from "lucide-react";

import AnnouncementBanner from "@/components/admin/AnnouncementBanner";
import RemittanceNotifications from "@/components/admin/remittances/RemittanceNotifications";
import StoreAdminNav from "@/components/admin/nav/StoreAdminNav";
import StoreAdminMobileMenu from "@/components/admin/nav/StoreAdminMobileMenu";
import MobileAdminBottomNav from "@/components/admin/MobileAdminBottomNav";
import StoreSwitcher from "@/components/admin/StoreSwitcher";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { isModuleEnabled } from "@/lib/admin/nav-config";
import { canAccessAdminPath } from "@/lib/admin/navigation-access";
import { getStoreTheme, tint } from "@/lib/admin/theme";
import AdminDoodleBackground from "@/components/admin/layout/AdminDoodleBackground";

export default function StoreAdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const { access, loading: accessLoading, isSuperAdmin, store: accessStore } =
    useAdminAccess();

  const { store: selectedStore, loading: storeLoading, clearCurrentStore } = useStore();

  const activeStore = useMemo(() => {
    if (isSuperAdmin) {
      return selectedStore || accessStore;
    }

    return accessStore;
  }, [accessStore, isSuperAdmin, selectedStore]);

  useEffect(() => {
    if (accessLoading) return;

    if (!activeStore && selectedStore) {
      clearCurrentStore();
    }
  }, [accessLoading, activeStore, selectedStore, clearCurrentStore]);

  const storeName =
    activeStore?.name ||
    (isSuperAdmin ? "Administración General" : "Tienda activa");

  const theme = getStoreTheme(activeStore);
  const matchRoute = (route: string) => pathname === route || pathname.startsWith(route + "/");
  const analyticsRoute = matchRoute("/admin/analytics") || matchRoute("/admin/reportes/productos-mas-vendidos");
  const marketingRoute = matchRoute("/admin/marketing");
  const managedRoute = analyticsRoute || marketingRoute;
  const moduleEnabled = (analyticsRoute && isModuleEnabled(activeStore, "analytics"))
    || (marketingRoute && isModuleEnabled(activeStore, "marketing"));
  const requiresStore = matchRoute("/admin/reportes/productos-mas-vendidos") || matchRoute("/admin/marketing/gestores");
  const canOpenModule = moduleEnabled && (!requiresStore || isModuleEnabled(activeStore, "store"))
    && canAccessAdminPath(pathname, access?.storeMembership ?? null, isSuperAdmin);

  return (
    <div className="admin-shell relative isolate min-h-screen" style={{ backgroundColor: tint(theme.primary, 0.045) }}>
      <AdminDoodleBackground color={theme.primary} />
      <StoreAdminNav />

      <div className="min-h-screen min-w-0 xl:ml-72">
        <header className="sticky top-0 z-40 border-b bg-white/90 px-4 py-3 backdrop-blur xl:hidden">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-[#061b3a]"
              aria-label="Abrir menú"
            >
              <Menu size={24} />
            </button>

            <div className="flex min-w-0 items-center gap-2">
              <Store
                className="h-5 w-5 shrink-0"
                style={{ color: theme.accentOnWhite }}
              />
              <span
                className="truncate text-sm font-black"
                style={{ color: theme.accentOnWhite }}
              >
                {accessLoading ? "Cargando tienda..." : storeName}
              </span>
            </div>

            {isSuperAdmin ? (
              <Link
                href="/admin/saas"
                className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#061b3a] text-white"
                aria-label="Volver al panel SaaS"
              >
                <Rocket size={22} />
              </Link>
            ) : (
              <div className="h-11 w-11" />
            )}
          </div>
        </header>

        {isSuperAdmin && (
          <div className="border-b bg-white px-4 py-3 xl:hidden">
            <StoreSwitcher />
          </div>
        )}

        {isSuperAdmin && (
          <div
            className="sticky top-0 z-30 hidden h-14 border-b px-6 backdrop-blur xl:flex xl:items-center xl:justify-between"
            style={{ backgroundColor: tint(theme.primary, 0.1), borderColor: tint(theme.primary, 0.22) }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-xl bg-white"
                style={{ color: theme.accentOnWhite, boxShadow: `0 0 0 1px ${tint(theme.primary, 0.25)}` }}
              >
                {activeStore?.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={activeStore.logo_url} alt="" className="h-full w-full object-contain p-1" />
                ) : (
                  <Store size={16} />
                )}
              </span>

              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
                  {activeStore ? "Estás dentro de" : "Ninguna tienda elegida"}
                </p>
                <p className="truncate text-sm font-black" style={{ color: theme.accentOnWhite }}>
                  {accessLoading ? "Cargando tienda..." : storeName}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Link
                href="/admin/saas"
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-black text-[#061b3a] transition hover:bg-slate-50"
              >
                <Rocket size={15} />
                Volver al panel SaaS
              </Link>

              <StoreSwitcher compact />
            </div>
          </div>
        )}

        <div className="admin-content pb-[calc(6rem+env(safe-area-inset-bottom,0px))] xl:pb-0">
          {!accessLoading && activeStore?.id && <AnnouncementBanner key={`ann-${activeStore.id}`} storeId={activeStore.id} />}
          {!accessLoading && activeStore?.slug === "alvarez-travel" && canAccessAdminPath("/admin/shipping/remittances", access?.storeMembership || null, isSuperAdmin) && <RemittanceNotifications key={activeStore.id} storeId={activeStore.id} />}
          {!managedRoute || canOpenModule ? children : (
            <main className="p-6">
              {accessLoading || storeLoading ? (
                <p role="status">Cargando permisos del módulo…</p>
              ) : (
                <section className="rounded-3xl border border-slate-200 bg-white p-6">
                  <h1 className="text-xl font-black text-[#061b3a]">Este módulo no está disponible para tu cuenta</h1>
                  <Link href="/admin" className="mt-4 inline-flex min-h-11 items-center font-bold text-blue-700">Volver al inicio</Link>
                </section>
              )}
            </main>
          )}
        </div>
      </div>

      <StoreAdminMobileMenu open={open} onClose={() => setOpen(false)} />
      <MobileAdminBottomNav />
    </div>
  );
}
