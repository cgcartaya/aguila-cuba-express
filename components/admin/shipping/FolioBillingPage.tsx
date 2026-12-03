"use client";

import { Skeleton, SkeletonRows } from "@/components/ui/Skeleton";
import { useEffect, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import LuxuryInvoicePreview from "@/components/admin/shipping/LuxuryInvoicePreview";
import { publicStoreOrigin } from "@/lib/saas/store-branding";
import { getShippingConfiguration } from "@/lib/services/shipping-settings";
import { getOpenShippingTripsByStoreId } from "@/lib/services/shipping-trips";

export default function FolioBillingPage() {
  return <BillingGate unavailable="Facturación no está disponible para esta agencia o tu usuario.">
    {({ agency, standard }) => <main className="min-h-screen bg-slate-50 p-4 pb-24 md:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <FolioWorkspace storeId={agency.id} wf={standard} agencyName={agency.name} publicOrigin={publicStoreOrigin(agency)} />
      </div>
    </main>}
  </BillingGate>;
}

function FolioWorkspace({ storeId, wf, agencyName, publicOrigin }: { storeId: string; wf: boolean; agencyName: string; publicOrigin: string | null }) {
  const [result, setResult] = useState<{ config: Awaited<ReturnType<typeof getShippingConfiguration>>; trips: Awaited<ReturnType<typeof getOpenShippingTripsByStoreId>> } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([getShippingConfiguration(storeId), getOpenShippingTripsByStoreId(storeId)])
      .then(([config, trips]) => {
        if (!active) return;
        if (config.error) throw new Error(config.error.message);
        setResult({ config, trips });
      }).catch(() => {
        if (active) setError("No se pudo cargar la configuración de la agencia. Recarga la página para reintentar.");
      });
    return () => { active = false; };
  }, [storeId]);

  if (error) return <p role="alert" className="text-red-700">{error}</p>;
  if (!result) return <div className="space-y-4 p-4 md:p-6"><Skeleton className="h-9 w-64" /><SkeletonRows rows={5} label="Cargando folios…" /></div>;

  const { config, trips } = result;
  return <>
    {trips.error && <p role="status" className="text-sm text-slate-600">No se pudieron cargar los viajes de referencia.</p>}
    <LuxuryInvoicePreview wf={wf} agencyName={agencyName} publicOrigin={publicOrigin} storeId={storeId} countries={config.countries} provinces={config.provinces}
      municipalities={config.municipalities} locations={config.locations} trips={trips.data || []}
      services={config.serviceTypes} rates={config.rates} />
  </>;
}
