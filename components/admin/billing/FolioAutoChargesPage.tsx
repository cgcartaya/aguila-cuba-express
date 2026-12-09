"use client";

import { Lock, Plus, Trash2, Zap } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import type { AccessStore } from "@/lib/admin/access";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import FolioVolumetricItemsPanel from "@/components/admin/billing/FolioVolumetricItemsPanel";

// Facturación → Cargos automáticos. Se añaden solos en cada factura nueva:
//   * Delivery por destinatario: una vez por cada destinatario en Cuba con envíos. Se usa el del
//     municipio del destinatario si hay uno (p. ej. Isla de la Juventud) y, si no, el general.
//   * Cargo por factura: una vez en cada factura (p. ej. "Cargo por servicio").
// En una agencia hija, los cargos de su agencia principal vienen fijados: no se pueden quitar y su
// precio no puede quedar por debajo del de la principal.

type Charge = {
  code: string; label: string; scope: "recipient" | "invoice"; municipalityId: string | null; municipalityName: string | null;
  cents: number; active: boolean; parentCode: string | null; minCents: number | null;
};
type DeliveryMode = "all" | "selected" | "off";
type DeliveryCoverage = { mode: DeliveryMode; municipalityIds: string[] };
type Config = { deliveryCoverage: DeliveryCoverage | null; canEdit: boolean; parentName: string | null; charges: Charge[]; municipalities: { id: string; name: string; province: string }[] };
type Draft = { key: string; code: string; label: string; scope: Charge["scope"]; municipalityId: string; price: string; active: boolean;
  inherited: boolean; minCents: number | null };

const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format((cents ?? 0) / 100);
const toCents = (text: string) => {
  const value = Number(text.trim().replace(",", ".").replace("$", ""));
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : Number.NaN;
};
const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export default function FolioAutoChargesPage() {
  return <BillingGate unavailable="Cargos automáticos no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <AutoCharges key={agency.id} store={agency} />}
  </BillingGate>;
}

function toDrafts(config: Config): Draft[] {
  return config.charges.map(charge => ({
    key: charge.code, code: charge.code, label: charge.label, scope: charge.scope, municipalityId: charge.municipalityId ?? "",
    price: (charge.cents / 100).toFixed(2), active: charge.active, inherited: Boolean(charge.parentCode), minCents: charge.minCents,
  }));
}

function AutoCharges({ store }: { store: AccessStore }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [coverage, setCoverage] = useState<DeliveryCoverage | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_folio_auto_charges", { p_store: store.id }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      setConfig(data as Config);
      setDrafts(toDrafts(data as Config));
      setCoverage((data as Config).deliveryCoverage ?? null);
    });
    return () => { active = false; };
  }, [store.id]);

  const canEdit = Boolean(config?.canEdit);
  const update = (key: string, patch: Partial<Draft>) => setDrafts(current => current.map(item => item.key === key ? { ...item, ...patch } : item));
  const add = (scope: Draft["scope"]) => setDrafts(current => [...current, {
    key: crypto.randomUUID(), code: "", label: scope === "invoice" ? "Cargo por servicio" : "", scope, municipalityId: "", price: "",
    active: true, inherited: false, minCents: null,
  }]);

  async function save() {
    if (coverage?.mode === "selected" && !coverage.municipalityIds.length) {
      return setError("Selecciona al menos un municipio para cobrar delivery.");
    }
    const items = [];
    for (const item of drafts) {
      const cents = toCents(item.price);
      if (!item.label.trim()) return setError("Cada cargo necesita un nombre.");
      if (Number.isNaN(cents)) return setError(`Revisa el precio de ${item.label}.`);
      if (item.minCents !== null && cents < item.minCents) return setError(`${item.label} no puede ser menor que ${money(item.minCents)}, el precio de ${config?.parentName}.`);
      items.push({ code: item.code || null, label: item.label.trim(), scope: item.scope, municipalityId: item.municipalityId || null, cents, active: item.active });
    }
    setSaving(true);
    setError("");
    const { data, error: cause } = await supabase.rpc("save_folio_auto_charges_with_coverage", {
      p_store: store.id, p_items: items, p_mode: coverage?.mode ?? null, p_municipalities: coverage?.municipalityIds ?? [],
    });
    setSaving(false);
    if (cause) return setError(cause.message);
    setConfig(data as Config);
    setDrafts(toDrafts(data as Config));
    setCoverage((data as Config).deliveryCoverage ?? null);
    toast.success("Cargos automáticos guardados. Se aplican a las facturas nuevas.");
  }

  const section = (scope: Draft["scope"]) => {
    // Los cargos que fija la agencia principal se ponen en "Precios de mi agencia principal".
    const rows = drafts.filter(item => item.scope === scope && !item.inherited);
    const inherited = drafts.filter(item => item.scope === scope && item.inherited).length;
    return <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-label={scope === "recipient" ? "Delivery" : "Cargos por factura"}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-[#061b3a]">{scope === "recipient" ? "Delivery por destinatario" : "Cargos por factura"}</h2>
          <p className="text-sm text-slate-600">{scope === "recipient"
            ? "Cuando se aplica, se cobra una vez por destinatario. Se usa la tarifa de su municipio o la de Resto de municipios."
            : "Un cargo propio de tu agencia que se suma una vez a cada factura, sea cual sea el servicio (p. ej. \"Cargo por servicio\"). Es todo tuyo."}</p>
        </div>
        {/* En una agencia hija el delivery siempre es el de su agencia principal. */}
        {canEdit && !(scope === "recipient" && config?.parentName) &&
          <button type="button" className={button} onClick={() => add(scope)}><Plus size={16} aria-hidden="true" />Agregar</button>}
      </div>
      {scope === "recipient" && <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <label className="block max-w-sm space-y-1 text-sm font-semibold">
          <span>Aplicar puerta a puerta</span>
          <select className={input} value={coverage?.mode ?? ""} disabled={!canEdit || saving}
            onChange={event => {
              const mode = event.target.value as DeliveryMode;
              setCoverage({ mode, municipalityIds: mode === "selected" ? coverage?.municipalityIds ?? [] : [] });
            }}>
            {!config?.deliveryCoverage && <option value="" disabled>Según tarifas activas</option>}
            <option value="all">Todos los municipios de Cuba</option>
            <option value="selected">Solo municipios seleccionados</option>
            <option value="off">Desactivado</option>
          </select>
        </label>
        {coverage?.mode === "selected" && <fieldset disabled={!canEdit || saving}>
          <legend className="text-sm font-semibold">Municipios que cobran delivery</legend>
          <div className="mt-2 grid max-h-48 gap-2 overflow-auto sm:grid-cols-2">
            {config?.municipalities.map(m => <label key={m.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={coverage.municipalityIds.includes(m.id)}
                onChange={event => {
                  const checked = event.target.checked;
                  setCoverage(current => current?.mode === "selected" ? {
                    ...current, municipalityIds: checked ? [...current.municipalityIds, m.id] : current.municipalityIds.filter(id => id !== m.id),
                  } : current);
                }} />
              {m.name} ({m.province})
            </label>)}
          </div>
        </fieldset>}
      </div>}
      <div className="mt-3 space-y-2">
        {inherited > 0 && <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-900">{inherited === 1 ? "Hay 1 cargo" : `Hay ${inherited} cargos`} de {config?.parentName}
          que se cobran cuando aplica el delivery. Su precio lo pones en Facturación → <Link className="font-bold underline" href="/admin/facturacion/precios-agencia">Precios de mi agencia principal</Link>.</p>}
        {rows.length === 0 && !inherited && <p className="text-sm text-slate-500">{scope === "recipient" ? "Sin delivery automático." : "Sin cargos por factura."}</p>}
        {rows.map(item => {
          const cents = toCents(item.price);
          const below = item.minCents !== null && !Number.isNaN(cents) && cents < item.minCents;
          return <div key={item.key} className={"grid gap-2 sm:items-center " + (scope === "recipient" ? "sm:grid-cols-[1fr_13rem_8rem_auto_auto]" : "sm:grid-cols-[1fr_8rem_auto_auto]")}>
            <div>
              <input className={input} disabled={!canEdit || item.inherited} value={item.label} placeholder="Nombre" aria-label="Nombre del cargo"
                onChange={e => update(item.key, { label: e.target.value })} />
              {item.inherited && <span className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500"><Lock size={12} aria-hidden="true" />
                Lo fija {config?.parentName}: mínimo {money(item.minCents)}</span>}
            </div>
            {scope === "recipient" && <select className={input} disabled={!canEdit || item.inherited} value={item.municipalityId} aria-label="Municipio"
              onChange={e => update(item.key, { municipalityId: e.target.value })}>
              <option value="">Resto de municipios</option>
              {(config?.municipalities ?? []).map(m => <option key={m.id} value={m.id}>Solo {m.name} ({m.province})</option>)}
            </select>}
            <div>
              <input className={input + (below ? " border-red-400" : "")} inputMode="decimal" disabled={!canEdit} value={item.price} placeholder="USD"
                aria-label={`Precio de ${item.label || "cargo"}`} aria-invalid={below} onChange={e => update(item.key, { price: e.target.value })} />
              {below && <span className="mt-1 block text-xs font-semibold text-red-700">Mínimo {money(item.minCents)}</span>}
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canEdit || item.inherited} checked={item.active}
              onChange={e => update(item.key, { active: e.target.checked })} />Activo</label>
            {canEdit && !item.inherited ? <button type="button" className={button} aria-label={`Quitar ${item.label || "cargo"}`}
              onClick={() => setDrafts(current => current.filter(row => row.key !== item.key))}><Trash2 size={16} aria-hidden="true" /></button> : <span />}
          </div>;
        })}
      </div>
    </section>;
  };

  return <main className="mx-auto max-w-5xl space-y-5 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" icon={Zap} title="Cargos automáticos"
      description="Se añaden solos en cada factura nueva; quien factura no tiene que acordarse de ponerlos." />
    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    {!config ? !error && <p className="text-sm text-slate-500">Cargando…</p> : <>
      {section("recipient")}
      {section("invoice")}
      {!canEdit && <p className="text-xs text-slate-500">Solo el dueño o un administrador puede cambiar estos cargos.</p>}
      {canEdit && <div className="flex justify-end">
        <button type="button" disabled={saving} onClick={() => void save()}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white hover:bg-[#0b2a55] disabled:opacity-50">
          {saving ? "Guardando…" : "Guardar cargos"}</button>
      </div>}
      <FolioVolumetricItemsPanel storeId={store.id} canEdit={canEdit} />
    </>}
  </main>;
}
