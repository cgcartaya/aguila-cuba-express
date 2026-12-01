"use client";

import { use } from "react";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import CarrierDocumentsWorkspace from "@/components/admin/shipping/CarrierDocumentsWorkspace";

export default function CarrierDocumentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { loading, isSuperAdmin, store } = useAdminAccess();
  const { store: selected, loading: storeLoading } = useStore();
  const agency = isSuperAdmin ? selected || store : store;
  if (loading || storeLoading) return <p className="p-6" role="status">Cargando agencia…</p>;
  if (!agency) return <p className="p-6">Selecciona una agencia para abrir los documentos.</p>;
  return <CarrierDocumentsWorkspace key={`${agency.id}:${id}`} store={agency} shipmentId={id} />;
}
