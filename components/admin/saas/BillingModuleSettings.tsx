"use client";

import { useEffect, useState } from "react";
import { FileText, Loader2, Save } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { billableServices, type BillingModuleConfig } from "@/lib/billing/platform-services";

async function headers() {
  const { data } = await supabase.auth.getSession();
  return { Authorization: `Bearer ${data.session?.access_token || ""}`, "Content-Type": "application/json" };
}

const field = "mt-2 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500";

/** Superadministrador: activa Facturación para una tienda y fija la comisión por servicio. */
export default function BillingModuleSettings({ storeId }: { storeId: string }) {
  const [config, setConfig] = useState<BillingModuleConfig | null>(null);
  const [fees, setFees] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/saas/billing-module?store_id=${encodeURIComponent(storeId)}`,
          { headers: await headers(), signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "No se pudo cargar Facturación.");
        if (controller.signal.aborted) return;
        const data = result.data as BillingModuleConfig;
        setConfig(data);
        setFees(Object.fromEntries(Object.entries(data.rates).map(([kind, fee]) => [kind, String(fee)])));
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudo cargar Facturación.");
      }
    })();
    return () => controller.abort();
  }, [storeId]);

  async function save() {
    if (!config || busy) return;
    const rates: Record<string, number> = {};
    for (const [kind, value] of Object.entries(fees)) {
      if (!value.trim()) continue;
      const fee = Number(value);
      if (!Number.isFinite(fee) || fee <= 0 || fee > 10000) {
        setError("Cada comisión debe ser un importe mayor que $0. Deja el campo vacío para no cobrar ese servicio.");
        return;
      }
      rates[kind] = Math.round(fee * 100) / 100;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/saas/billing-module", {
        method: "PUT", headers: await headers(),
        body: JSON.stringify({ store_id: storeId, enabled: config.enabled, profile: config.profile, create_shipments: config.create_shipments, rates }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo guardar.");
      setConfig({ ...config, rates });
      setMessage("Facturación guardada. Las comisiones se aplican solo a folios nuevos.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="mt-7 rounded-2xl border border-indigo-200 bg-indigo-50/30 p-5">
    <div className="flex items-center gap-2"><FileText size={20} className="text-indigo-700" /><h3 className="font-black text-slate-900">Módulo de Facturación (folios)</h3></div>
    <p className="mt-2 text-xs leading-6 text-slate-500">Facturas con folio para cualquier servicio: envíos, remesas, viajes, tienda física… La comisión de la plataforma se fija por servicio y se suma a la factura mensual de la agencia junto con la comisión de Envíos.</p>
    {!config && !error && <p className="mt-4 text-sm text-slate-500">Cargando configuración…</p>}
    {config && <fieldset disabled={busy} className="mt-4 space-y-4">
      <div className="flex flex-wrap gap-5">
        <label className="flex min-h-11 items-center gap-2 text-sm font-bold text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={config.enabled}
            onChange={event => setConfig({ ...config, enabled: event.target.checked })} />Activar Facturación
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-bold text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={config.create_shipments}
            onChange={event => setConfig({ ...config, create_shipments: event.target.checked })} />
          Los envíos facturados crean un envío con rastreo
        </label>
        <label className="block text-xs font-bold text-slate-600">Reglas de cálculo
          <select className={field} value={config.profile}
            onChange={event => setConfig({ ...config, profile: event.target.value as BillingModuleConfig["profile"] })}>
            <option value="standard">Estándar (tarifas de Envíos por país)</option>
            <option value="luxury">Luxury (cajas doradas, ofertas, comisión de remesa)</option>
          </select>
        </label>
      </div>
      {config.create_shipments && config.shipments_since && <p className="text-xs text-slate-500">
        Crea envíos para los folios emitidos desde el {new Date(config.shipments_since).toLocaleDateString("es-US")}.
      </p>}
      <div>
        <p className="text-sm font-black text-slate-800">Comisión de la plataforma por servicio facturado (USD)</p>
        <p className="text-xs text-slate-500">Se cobra una vez por cada concepto de ese servicio en un folio. Vacío = sin comisión.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {billableServices.map(service => <label key={service.kind} className="block text-xs font-bold text-slate-600">{service.label}
            <input type="number" min="0" max="10000" step="0.01" placeholder="Sin comisión" className={field}
              value={fees[service.kind] ?? ""}
              onChange={event => setFees(current => ({ ...current, [service.kind]: event.target.value }))} />
          </label>)}
        </div>
      </div>
      <button type="button" onClick={() => void save()}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-700 px-4 text-xs font-bold text-white disabled:opacity-50">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}Guardar Facturación
      </button>
    </fieldset>}
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="mt-3 text-sm text-emerald-700">{message}</p>}
  </section>;
}
