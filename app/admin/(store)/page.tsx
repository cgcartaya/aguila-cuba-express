"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, LayoutDashboard, Wallet } from "lucide-react";

import StoreSwitcher from "@/components/admin/StoreSwitcher";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { getVisibleAdminSections, isModuleEnabled, type AdminSection } from "@/lib/admin/nav-config";
import { getPendingPlatformFee, type PendingPlatformFee } from "@/lib/services/platform-fee-settlements";
import { supabase } from "@/lib/supabase";

const counters = {
  Tienda: { table: "orders", label: "Órdenes pendientes", status: "pending" },
  Envíos: { table: "shipments", label: "Envíos registrados" },
  Facturación: { table: "luxury_service_folios", label: "Facturas vigentes" },
  Recogidas: { table: "pickup_requests", label: "Solicitudes registradas" },
  Reservas: { table: "reservations", label: "Reservas registradas" },
  Menú: { table: "menu_orders", label: "Pedidos registrados" },
} satisfies Record<string, { table: string; label: string; status?: string }>;

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function ServiceCard({ section, storeId }: { section: AdminSection; storeId: string }) {
  const metric = counters[section.title as keyof typeof counters];
  const [count, setCount] = useState<number | "error" | null>(null);
  const [primary, ...otherLinks] = section.links;
  const Icon = primary.icon;

  useEffect(() => {
    if (!metric) return;
    let current = true;
    async function loadCount() {
      if (!metric) return;
      let query = supabase.from(metric.table).select("id", { count: "exact", head: true }).eq("store_id", storeId);
      if (metric.table === "orders" || metric.table === "shipments") query = query.is("deleted_at", null);
      if ("status" in metric) query = query.eq("status", metric.status);
      if (metric.table === "luxury_service_folios") query = query.is("cancelled_at", null).eq("is_test", false);
      const result = await query;
      if (current) setCount(result.error ? "error" : result.count ?? "error");
    }
    void loadCount();
    return () => { current = false; };
  }, [metric, storeId]);

  return (
    <article className="flex flex-col rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
          <Icon size={22} />
        </span>
        <h3 className="text-lg font-black text-[#061b3a]">{section.title}</h3>
      </div>
      {metric && (
        <div className="mt-4 rounded-2xl bg-slate-50 px-4 py-3" aria-live="polite">
          <p className="text-sm font-semibold text-slate-600">{metric.label}</p>
          <p className="mt-1 font-bold text-[#061b3a]">
            {count === "error" ? "Dato no disponible" : count === null ? "Cargando…" : count.toLocaleString("es-US")}
          </p>
        </div>
      )}
      <div className="mt-auto pt-4">
        {otherLinks.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-x-4">
            {otherLinks.slice(0, 3).map((link) => (
              <Link key={link.href} href={link.href} className="inline-flex min-h-11 items-center text-sm font-semibold text-slate-700 hover:underline">
                {link.label}
              </Link>
            ))}
          </div>
        )}
        <Link href={primary.href} className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-[#061b3a] px-4 py-2 text-sm font-bold text-white hover:bg-blue-900">
          {primary.label}<ArrowRight size={17} className="shrink-0" />
        </Link>
      </div>
    </article>
  );
}

function PlatformFee({ storeId }: { storeId: string }) {
  const [fee, setFee] = useState<PendingPlatformFee | null>(null);
  useEffect(() => {
    let current = true;
    void getPendingPlatformFee(storeId).then((result) => {
      if (current) setFee(result);
    });
    return () => { current = false; };
  }, [storeId]);

  if (!fee || fee.feeAmount <= 0) return null;
  return (
    <Link href="/admin/comision" className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 font-bold text-emerald-900">
      <Wallet size={20} /> Comisión de plataforma pendiente
      <span className="ml-auto">{money.format(fee.feeAmount)}</span>
    </Link>
  );
}

export default function AdminDashboardPage() {
  const { access, loading: accessLoading, isSuperAdmin, store: accessStore } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();
  const store = isSuperAdmin ? selectedStore || accessStore : accessStore;
  const sections = getVisibleAdminSections(store, isSuperAdmin, access?.storeMembership ?? null);
  const services = sections.filter(({ title }) => !["Inicio", "Configuración", "Analíticas", "Marketing"].includes(title));
  const tools = sections.filter(({ title }) => ["Analíticas", "Marketing"].includes(title));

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
            <AdminPageHeader icon={LayoutDashboard} title={store.name} eyebrow="Panel general" description="Resumen operativo y accesos a tus servicios."
              actions={isModuleEnabled(store, "store") && (
                <Link href={store.slug === "aguila" ? "/tienda" : `/tienda/${store.slug}`} className="inline-flex min-h-11 items-center rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white">Ver tienda</Link>
              )}
            />
            {store.platform_fee_enabled && (isSuperAdmin || ["OWNER", "ADMIN"].includes(access?.storeMembership?.role ?? "")) && <PlatformFee key={store.id} storeId={store.id} />}
            <section className="mt-6" aria-labelledby="services-heading">
              <h2 id="services-heading" className="mb-3 text-lg font-black text-[#061b3a]">Servicios activos</h2>
              {services.length ? (
                <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                  {services.map((section) => <ServiceCard key={store.id + section.title} section={section} storeId={store.id} />)}
                </div>
              ) : <p className="rounded-2xl bg-white p-5 text-slate-600">No hay servicios operativos disponibles para tu cuenta.</p>}
            </section>
            {tools.length > 0 && (
              <section className="mt-6" aria-labelledby="tools-heading">
                <h2 id="tools-heading" className="mb-3 text-lg font-black text-[#061b3a]">Herramientas</h2>
                <div className="grid gap-4 md:grid-cols-2">
                  {tools.map((section) => <ServiceCard key={store.id + section.title} section={section} storeId={store.id} />)}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
