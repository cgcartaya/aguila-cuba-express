"use client";

import { useState } from "react";
import { lineChoices } from "@/lib/luxury/folio-services";
import { supabase } from "@/lib/supabase";
import type { FolioSettings } from "./LuxuryFolioControls";

const services = lineChoices.filter(([kind]) => !["discount", "tax", "surcharge"].includes(kind));

export default function FolioServicesSettings({ storeId, settings, onUpdate }: {
  storeId: string;
  settings: FolioSettings;
  onUpdate: () => Promise<void>;
}) {
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  async function toggle(kind: string, enabled: boolean) {
    if (saving) return;
    setSaving(kind);
    setError("");
    try {
      const { error: cause } = await supabase.rpc("set_folio_service_enabled", {
        p_store: storeId, p_kind: kind, p_enabled: enabled,
      });
      if (cause) throw new Error(cause.message);
      await onUpdate();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el servicio.");
    } finally {
      setSaving("");
    }
  }

  return <details id="servicios" className="rounded-xl border bg-white p-4 print:hidden">
    <summary className="cursor-pointer font-black">Servicios disponibles</summary>
    <p className="mt-2 text-sm text-slate-600">Activa los servicios que tu agencia puede agregar a las facturas.</p>
    <fieldset disabled={Boolean(saving)} className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <legend className="sr-only">Catálogo de servicios</legend>
      {services.map(([kind, label]) => <label key={kind} className="flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 text-sm">
        {label}
        <input type="checkbox" checked={!settings.disabledServices?.includes(kind)}
          onChange={event => void toggle(kind, event.target.checked)} />
      </label>)}
    </fieldset>
    {saving && <p role="status" className="mt-2 text-sm">Guardando servicio…</p>}
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </details>;
}
