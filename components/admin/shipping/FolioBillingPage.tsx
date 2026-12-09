"use client";

import { Skeleton, SkeletonRows } from "@/components/ui/Skeleton";
import { useEffect, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import LuxuryInvoicePreview from "@/components/admin/shipping/LuxuryInvoicePreview";
import type { AccessStore } from "@/lib/admin/access";
import { folioIssuer, folioIssuerNeedsSettings } from "@/lib/luxury/folio-document";
import { supabase } from "@/lib/supabase";
import { publicStoreOrigin } from "@/lib/saas/store-branding";
import { getShippingConfiguration } from "@/lib/services/shipping-settings";
import { getOpenShippingTripsByStoreId } from "@/lib/services/shipping-trips";

export default function FolioBillingPage() {
  return <BillingGate unavailable="Facturación no está disponible para esta agencia o tu usuario.">
    {({ agency, standard }) => <main className="min-h-screen bg-slate-50 p-4 pb-24 md:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <FolioWorkspace agency={agency} wf={standard} />
      </div>
    </main>}
  </BillingGate>;
}

function FolioWorkspace({ agency, wf }: { agency: AccessStore; wf: boolean }) {
  const storeId = agency.id;
  const needsSettings = folioIssuerNeedsSettings(agency);
  const [result, setResult] = useState<{ config: Awaited<ReturnType<typeof getShippingConfiguration>>; trips: Awaited<ReturnType<typeof getOpenShippingTripsByStoreId>>; brand: ReturnType<typeof folioIssuer> } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([
      getShippingConfiguration(storeId),
      getOpenShippingTripsByStoreId(storeId),
      !needsSettings ? null : supabase.from("storefront_settings").select("phone,whatsapp,email,address,city").eq("store_id", storeId).maybeSingle(),
    ]).then(([config, trips, contact]) => {
        if (!active) return;
        if (config.error || contact?.error) throw new Error(config.error?.message || contact?.error?.message);
        setResult({ config, trips, brand: folioIssuer(agency, contact?.data) });
      }).catch(() => {
        if (active) setError("No se pudo cargar la configuración de la agencia. Recarga la página para reintentar.");
      });
    return () => { active = false; };
  }, [agency, needsSettings, storeId]);

  if (error) return <p role="alert" className="text-red-700">{error}</p>;
  if (!result) return <div className="space-y-4 p-4 md:p-6"><Skeleton className="h-9 w-64" /><SkeletonRows rows={5} label="Cargando folios…" /></div>;

  const { config, trips, brand } = result;
  return <>
    {trips.error && <p role="status" className="text-sm text-slate-600">No se pudieron cargar los viajes de referencia.</p>}
    <LuxuryInvoicePreview wf={wf} brand={brand} isChildAgency={Boolean(agency.parent_store_id)}
      agencyName={agency.name} publicOrigin={brand.issuer?.origin || publicStoreOrigin(agency)} storeId={storeId} countries={config.countries} provinces={config.provinces}
      municipalities={config.municipalities} locations={config.locations} trips={trips.data || []}
      services={config.serviceTypes} rates={config.rates} />
  </>;
}
