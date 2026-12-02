"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import type { AccessStore } from "@/lib/admin/access";
import { canManageBilling, canUseBilling, type BillingProfile } from "@/lib/admin/wf-billing";
import { supabase } from "@/lib/supabase";

export type BillingContext = {
  agency: AccessStore;
  profile: BillingProfile;
  /** Perfil estándar: las reglas genéricas (las que nacieron con WF Cargo). */
  standard: boolean;
  createShipments: boolean;
};

/**
 * Puerta común de Facturación: comprueba el módulo y el rol, y carga el
 * perfil de cálculo de la agencia. Sustituye las comprobaciones por slug.
 */
export default function BillingGate({ manage = false, unavailable, children }: {
  manage?: boolean;
  unavailable: string;
  children: (context: BillingContext) => ReactNode;
}) {
  const { access, store, isSuperAdmin, loading } = useAdminAccess();
  const { store: selected, loading: storeLoading } = useStore();
  const agency = (isSuperAdmin ? selected || store : store) as AccessStore | null;

  if (loading || storeLoading) return <p className="p-6" role="status">Cargando agencia…</p>;
  const membership = access?.storeMembership ?? null;
  const allowed = manage ? canManageBilling(agency, membership, isSuperAdmin) : canUseBilling(agency, membership, isSuperAdmin);
  if (!agency || !allowed) return <p className="p-6">{unavailable}</p>;
  return <BillingProfileLoader key={agency.id} agency={agency}>{children}</BillingProfileLoader>;
}

function BillingProfileLoader({ agency, children }: { agency: AccessStore; children: (context: BillingContext) => ReactNode }) {
  const [context, setContext] = useState<BillingContext | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.rpc("luxury_folio_settings", { p_store: agency.id }).then(({ data, error: cause }) => {
      if (!active) return;
      const settings = data as { profile?: BillingProfile | null; createShipments?: boolean } | null;
      if (cause || !settings?.profile) {
        setError(cause?.message || "Facturación no está configurada para esta agencia.");
        return;
      }
      setContext({ agency, profile: settings.profile, standard: settings.profile === "standard",
        createShipments: Boolean(settings.createShipments) });
    }, () => { if (active) setError("No se pudo cargar la configuración de Facturación."); });
    return () => { active = false; };
  }, [agency]);

  if (error) return <p role="alert" className="p-6 text-red-700">{error}</p>;
  if (!context) return <p className="p-6" role="status">Cargando Facturación…</p>;
  return <>{children(context)}</>;
}
