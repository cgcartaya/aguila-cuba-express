"use client";

import { useMemo } from "react";
import { BarChart3 } from "lucide-react";

import LandingAnalyticsPanel from "@/components/admin/analytics/LandingAnalyticsPanel";
import AnalyticsDashboard from "@/components/admin/analytics/AnalyticsDashboard";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

export default function StoreAnalyticsPage() {
  const { loading: accessLoading, isSuperAdmin, store: accessStore } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();
  const store = useMemo(() => isSuperAdmin ? selectedStore || accessStore : accessStore, [accessStore, isSuperAdmin, selectedStore]);

  return (
    <main className="min-h-screen bg-[#f4f7fb] p-4 pb-24 md:p-7">
      <div className="mx-auto max-w-[1500px]">
        <AdminPageHeader eyebrow="Analítica comercial" icon={BarChart3} title="Rendimiento comercial" description="Visitas y actividad comercial de la tienda." />

        {accessLoading || storeLoading ? <div className="rounded-3xl bg-white p-10 text-center font-bold text-slate-500">Cargando tienda...</div> : store?.id ? <>{store.slug === "yoyo-envios" && <div className="mb-6"><LandingAnalyticsPanel key={store.id} storeId={store.id} /></div>}<AnalyticsDashboard key={store.id} storeId={store.id} /></> : <div className="rounded-3xl bg-white p-10 text-center font-bold text-rose-600">Selecciona una tienda para ver sus estadísticas.</div>}
      </div>
    </main>
  );
}
