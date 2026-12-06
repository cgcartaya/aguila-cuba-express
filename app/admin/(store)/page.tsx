"use client";

import Link from "next/link";

import StoreSwitcher from "@/components/admin/StoreSwitcher";
import StoreHomeDashboard from "@/components/admin/home/StoreHomeDashboard";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { getVisibleAdminSections, isModuleEnabled } from "@/lib/admin/nav-config";

export default function AdminDashboardPage() {
  const { access, loading: accessLoading, isSuperAdmin, store: accessStore } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();
  const store = isSuperAdmin ? selectedStore || accessStore : accessStore;
  const sections = getVisibleAdminSections(store, isSuperAdmin, access?.storeMembership ?? null);

  return (
    <main className="min-h-screen bg-[#f4f7fb] p-4 md:p-7">
      <div className="mx-auto max-w-[1500px]">
        {accessLoading || storeLoading ? <p role="status">Cargando panel general…</p> : !store ? (
          <section className="mx-auto max-w-xl rounded-3xl bg-white p-6 shadow-sm">
            <h1 className="mb-4 text-xl font-black text-[#061b3a]">{isSuperAdmin ? "Selecciona una agencia o tienda" : "No se pudo cargar la agencia activa"}</h1>
            {isSuperAdmin && <StoreSwitcher />}
          </section>
        ) : (
          <>
            <StoreHomeDashboard key={store.id} store={store} sections={sections} />
            {/* Accesos a cada módulo: una línea discreta, el menú sigue siendo la navegación principal. */}
            <nav aria-label="Tus módulos" className="mt-8 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
              <span className="mr-1 text-sm font-bold text-slate-500">Tus módulos:</span>
              {sections.filter(({ title }) => !["Inicio", "Configuración"].includes(title)).map(section => section.links[0] && (
                <Link key={section.title} href={section.links[0].href}
                  className="inline-flex min-h-9 items-center rounded-full border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50">
                  {section.title}</Link>
              ))}
              {isModuleEnabled(store, "store") && <Link href={store.slug === "aguila" ? "/tienda" : `/tienda/${store.slug}`}
                className="inline-flex min-h-9 items-center rounded-full border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Ver tienda</Link>}
            </nav>
          </>
        )}
      </div>
    </main>
  );
}
