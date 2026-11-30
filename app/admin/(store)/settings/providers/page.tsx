"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import ProviderDirectory from "@/components/admin/providers/ProviderDirectory";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { providerAccess } from "@/lib/admin/navigation-access";

function ProvidersPageContent() {
  const searchParams = useSearchParams();
  const { access, store, isSuperAdmin, loading } = useAdminAccess();
  const { store: selected, loading: storeLoading } = useStore();
  const agency = isSuperAdmin ? selected || store : store;
  if (loading || storeLoading) return <p className="p-6" role="status">Cargando agencia…</p>;

  const modules = providerAccess(agency, access?.storeMembership, isSuperAdmin);
  if (!agency || (!modules.shipping && !modules.folios)) {
    return <p className="p-6">El directorio de proveedores no está disponible para esta agencia o usuario.</p>;
  }

  const use = searchParams.get("uso");
  const filter = use === "folios" && modules.folios ? "folios"
    : use === "envios" && modules.shipping ? "envios" : "all";
  return <main className="min-h-screen bg-[#edf3fc] p-4 pb-24 md:p-6">
    <div className="mx-auto max-w-[1480px] space-y-5">
      <p className="break-words text-sm font-medium text-slate-600">Configuración / {agency.name} / Proveedores</p>
      <ProviderDirectory key={agency.id + filter} storeId={agency.id} modules={modules} initialUse={filter} />
    </div>
  </main>;
}

export default function ProvidersPage() {
  return <Suspense fallback={<p className="p-6" role="status">Cargando proveedores…</p>}>
    <ProvidersPageContent />
  </Suspense>;
}
