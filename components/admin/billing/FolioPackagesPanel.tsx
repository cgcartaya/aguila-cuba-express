"use client";

import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/lib/ui/toast";
import { Barcode, Minus, Plus, Printer } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { cubicFeet, packageLines, type FolioPackage } from "@/lib/billing/package-labels";
import { folioRecipientContact, type FolioDocument } from "@/lib/luxury/folio-document";
import { getShippingStatusLabel } from "@/lib/shipping/types";
import type { Folio } from "@/components/admin/shipping/LuxuryInvoicePreview";

const input = "w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:bg-slate-50";
const smallBase = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-sm font-bold disabled:opacity-50";
const small = smallBase + " border-slate-300 bg-white text-slate-700 hover:bg-slate-50";
const smallDark = smallBase + " border-[#061b3a] bg-[#061b3a] text-white hover:bg-[#0b2a55]";
const smallGreen = smallBase + " border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700";

type Draft = { contents: string; weight: string; length: string; width: string; height: string };
const toDraft = (item: FolioPackage): Draft => ({
  contents: item.contents ?? "", weight: item.weightLb?.toString() ?? "",
  length: item.lengthIn?.toString() ?? "", width: item.widthIn?.toString() ?? "", height: item.heightIn?.toString() ?? "",
});
const number = (value: string) => value.trim() === "" ? null : Number(value);
const validNumber = (value: string) => value.trim() === "" || (Number.isFinite(Number(value)) && Number(value) > 0);

export default function FolioPackagesPanel({ storeId, invoice, packages, loading, editable, onPackages, onPrint, printing }: {
  storeId: string; invoice: Folio; packages: FolioPackage[]; loading: boolean; editable: boolean;
  onPackages: (packages: FolioPackage[]) => void; onPrint: (items: FolioPackage[]) => void; printing: boolean;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const lines = packageLines(invoice as unknown as FolioDocument);

  const groups = [...packages.reduce((map, item) => {
    map.set(item.lineKey, [...(map.get(item.lineKey) ?? []), item]);
    return map;
  }, new Map<string, FolioPackage[]>()).entries()];

  async function call(key: string, rpc: string, args: Record<string, unknown>) {
    setBusy(key);
    setError("");
    try {
      const { data, error: cause } = await supabase.rpc(rpc, args);
      if (cause || !Array.isArray(data)) throw new Error(cause?.message || "No se pudo actualizar los bultos.");
      onPackages(data as FolioPackage[]);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar los bultos.");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function setCount(lineKey: string, count: number, printed: boolean) {
    if (count < 1 || count > 50) return;
    if (printed && !window.confirm("Algunas cajas de este envío ya tienen etiqueta impresa. ¿Cambiar la cantidad de bultos?")) return;
    if (await call(lineKey, "set_billing_folio_package_count", { p_store: storeId, p_folio: invoice.id, p_line_key: lineKey, p_count: count }))
      toast.success(`Envío con ${count} ${count === 1 ? "bulto" : "bultos"}.`);
  }

  async function save(item: FolioPackage) {
    const draft = drafts[item.id];
    if (!draft) return;
    if (![draft.weight, draft.length, draft.width, draft.height].every(validNumber)) {
      setError("Peso y medidas deben ser números mayores que cero.");
      return;
    }
    const ok = await call(item.id, "update_billing_folio_package", {
      p_store: storeId, p_id: item.id, p_contents: draft.contents,
      p_weight_lb: number(draft.weight), p_length_in: number(draft.length), p_width_in: number(draft.width), p_height_in: number(draft.height),
    });
    if (ok) {
      setDrafts(current => { const next = { ...current }; delete next[item.id]; return next; });
      toast.success(`Caja ${item.code} guardada.`);
    }
  }

  return <section id="folio-paquetes" className="rounded-2xl border border-slate-200 bg-white print:hidden" aria-label="Paquetes del folio">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-black text-slate-950"><Barcode size={20} aria-hidden="true" />Paquetes
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-sm text-slate-600">{packages.length}</span></h2>
        <p className="text-sm text-slate-500">Una etiqueta 4 × 6 por caja. Reimprimir usa el mismo código.</p>
      </div>
      {packages.length > 0 && <button type="button" className={smallDark}
        disabled={printing} onClick={() => onPrint(packages)}>
        <Printer size={16} aria-hidden="true" />{printing ? "Preparando…" : `Imprimir todas (${packages.length})`}
      </button>}
    </header>

    {loading && !packages.length && <div role="status" aria-label="Cargando paquetes…" className="space-y-2 px-5 py-5">
      <Skeleton className="h-4 w-1/3" /><Skeleton className="h-12" /><Skeleton className="h-12" />
    </div>}
    {!loading && !packages.length && <p className="px-5 py-6 text-sm text-slate-500">Este folio no tiene envíos con destinatario.</p>}
    {error && <p role="alert" className="px-5 pt-3 text-sm font-bold text-red-700">{error}</p>}

    <div className="divide-y divide-slate-100">
      {groups.map(([lineKey, items]) => {
        const line = lines.get(lineKey);
        const contact = line ? folioRecipientContact(invoice as unknown as FolioDocument, line) : null;
        const first = items[0];
        const printed = items.some(item => item.printCount > 0);
        return <div key={lineKey} className="px-5 py-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-black text-slate-900">Envío {first.shipmentNumber} · {line?.description ?? "Envío"}</p>
              <p className="text-sm text-slate-600">
                {contact?.name && <>Para <strong>{contact.name}</strong></>}
                {first.trackingCode && <> · Rastreo <span className="font-mono font-bold text-emerald-700">{first.trackingCode}</span></>}
                {first.status && <> · {getShippingStatusLabel(first.status)}</>}
              </p>
            </div>
            <div className="flex items-center gap-1" aria-label="Cantidad de bultos">
              <span className="mr-1 text-sm font-bold text-slate-600">Bultos</span>
              <button type="button" className={small} aria-label="Quitar un bulto" disabled={!editable || busy === lineKey || items.length <= 1}
                onClick={() => void setCount(lineKey, items.length - 1, printed)}><Minus size={14} /></button>
              <span className="w-8 text-center font-black">{items.length}</span>
              <button type="button" className={small} aria-label="Agregar un bulto" disabled={!editable || busy === lineKey || items.length >= 50}
                onClick={() => void setCount(lineKey, items.length + 1, false)}><Plus size={14} /></button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[46rem] text-sm">
              <thead className="bg-slate-50 text-left text-xs font-black uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2">Paquete</th><th className="px-3 py-2">Contenido</th><th className="px-3 py-2 w-20">Peso lb</th>
                  <th className="px-3 py-2 w-44">Medidas (in)</th><th className="px-3 py-2 w-16">ft³</th><th className="px-3 py-2 w-28"></th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map(item => {
                  const draft = drafts[item.id] ?? toDraft(item);
                  const dirty = Boolean(drafts[item.id]) && JSON.stringify(drafts[item.id]) !== JSON.stringify(toDraft(item));
                  const update = (patch: Partial<Draft>) => setDrafts(current => ({ ...current, [item.id]: { ...draft, ...patch } }));
                  const feet = cubicFeet({ lengthIn: number(draft.length), widthIn: number(draft.width), heightIn: number(draft.height) });
                  return <tr key={item.id} className="align-top transition-colors hover:bg-slate-50/70">
                    <td className="px-3 py-2">
                      <p className="font-mono text-xs font-bold text-slate-900">{item.code}</p>
                      <p className="text-xs text-slate-500">Caja {item.pieceNumber} de {item.pieceCount}</p>
                      <span className={"mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold " + (item.printCount
                        ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700")}>
                        {item.printCount ? `Impresa ×${item.printCount}` : "Sin imprimir"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <textarea className={input} rows={2} maxLength={4000} disabled={!editable} value={draft.contents}
                        placeholder="Ej.: 3 pomos de aceite, ropa…" onChange={event => update({ contents: event.target.value })} />
                    </td>
                    <td className="px-3 py-2">
                      <input className={input} inputMode="decimal" disabled={!editable} value={draft.weight} aria-label="Peso en libras"
                        onChange={event => update({ weight: event.target.value })} />
                    </td>
                    <td className="px-3 py-2">
                      <div className="grid grid-cols-3 gap-1">
                        {(["length", "width", "height"] as const).map(key => <input key={key} className={input} inputMode="decimal" disabled={!editable}
                          aria-label={{ length: "Largo", width: "Ancho", height: "Alto" }[key]} placeholder={{ length: "L", width: "A", height: "H" }[key]}
                          value={draft[key]} onChange={event => update({ [key]: event.target.value })} />)}
                      </div>
                    </td>
                    <td className="px-3 py-2 pt-3 font-bold text-slate-700">{feet ?? "—"}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col gap-1">
                        {dirty ? <>
                          <button type="button" className={smallGreen}
                            disabled={busy === item.id} onClick={() => void save(item)}>{busy === item.id ? "Guardando…" : "Guardar"}</button>
                          <button type="button" className={small} onClick={() => setDrafts(current => { const next = { ...current }; delete next[item.id]; return next; })}>Descartar</button>
                        </> : <button type="button" className={small} disabled={printing} onClick={() => onPrint([item])}>
                          <Printer size={14} aria-hidden="true" />Etiqueta</button>}
                      </div>
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        </div>;
      })}
    </div>
  </section>;
}
