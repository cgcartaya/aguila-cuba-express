"use client";

import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/lib/ui/toast";
import { Barcode, Minus, Plus, Printer, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { onSolvedCargoEvent, sendToSolvedCargo, useSolvedCargoExtension, type SolvedCargoPayload } from "@/lib/billing/solvedcargo-bridge";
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

export default function FolioPackagesPanel({ storeId, invoice, packages, loading, editable, onPackages, onPrint, printing, providerOnly = false, providerEnabled = false }: {
  storeId: string; invoice: Folio; packages: FolioPackage[]; loading: boolean; editable: boolean;
  onPackages: (packages: FolioPackage[]) => void; onPrint?: (items: FolioPackage[]) => void; printing: boolean;
  /** Agencia madre viendo una factura de su hija: no edita bultos ni imprime, solo SolvedCargo y HAWB. */
  providerOnly?: boolean;
  providerEnabled?: boolean;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const lines = packageLines(invoice as unknown as FolioDocument);
  const providerVisible = providerEnabled || providerOnly;
  const extension = useSolvedCargoExtension(providerVisible);
  const [providerStatus, setProviderStatus] = useState<Record<string, { level: "info" | "error" | "ok"; text: string }>>({});
  const showProviderAction = providerVisible && (editable || providerOnly) && !invoice.is_test && !invoice.cancelled_at;
  const canSendToProvider = showProviderAction && Boolean(extension);
  const canEditHawb = providerVisible && (editable || providerOnly);

  // La extensión devuelve el HAWB cuando la operadora guarda la reserva en SolvedCargo.
  const ownIds = useRef(new Set<string>());
  ownIds.current = new Set(packages.map(item => item.id));
  useEffect(() => canEditHawb ? onSolvedCargoEvent(event => {
    if (!ownIds.current.has(event.packageId)) return;
    if (event.type === "status") {
      setProviderStatus(current => ({ ...current, [event.packageId]: { level: event.level === "error" ? "error" : "info", text: event.message } }));
      if (event.level === "error") toast.error("SolvedCargo necesita revisión: mira el aviso del bulto.");
      return;
    }
    void call(event.packageId, "set_billing_folio_package_provider_hawb", { p_store: storeId, p_id: event.packageId, p_hawb: event.hawb })
      .then(ok => {
        if (!ok) return;
        setProviderStatus(current => ({ ...current, [event.packageId]: { level: "ok", text: `Guardado en SolvedCargo · HAWB ${event.hawb}` } }));
        toast.success(`HAWB ${event.hawb} guardado en el bulto.`);
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }) : undefined, [storeId, canEditHawb]);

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

  // Peso y medidas son obligatorios en SolvedCargo: si faltan se piden aquí y se guardan
  // en el bulto antes de enviar. Las últimas medidas usadas se proponen por defecto.
  async function completeForProvider(item: FolioPackage) {
    let weight = item.weightLb;
    if (!weight) {
      const answer = window.prompt(`Peso en libras del bulto ${item.code}:`, "");
      if (answer === null) return false;
      weight = Number(answer.replace(",", "."));
      if (!Number.isFinite(weight) || weight <= 0) { setError("El peso debe ser un número mayor que cero."); return false; }
    }
    let dims: number[] = [item.lengthIn, item.widthIn, item.heightIn].map(value => Number(value ?? 0));
    if (dims.some(value => !(value > 0))) {
      const key = `solvedcargo-dims-${storeId}`;
      let last = "";
      try { last = window.localStorage.getItem(key) ?? ""; } catch { /* sin almacenamiento */ }
      const answer = window.prompt(`Medidas del bulto ${item.code} en pulgadas: largo × ancho × alto (ej. 16 x 15 x 24):`, last);
      if (answer === null) return false;
      dims = (answer.match(/\d+(?:[.,]\d+)?/g) ?? []).map(value => Number(value.replace(",", ".")));
      if (dims.length !== 3 || dims.some(value => !(value > 0))) { setError("Escribe las tres medidas, por ejemplo 16 x 15 x 24."); return false; }
      try { window.localStorage.setItem(key, dims.join(" x ")); } catch { /* sin almacenamiento */ }
    }
    if (weight === item.weightLb && dims[0] === item.lengthIn && dims[1] === item.widthIn && dims[2] === item.heightIn) return true;
    return call(item.id, "update_billing_folio_package", {
      p_store: storeId, p_id: item.id, p_contents: item.contents ?? "",
      p_weight_lb: weight, p_length_in: dims[0], p_width_in: dims[1], p_height_in: dims[2],
    });
  }

  async function sendProvider(item: FolioPackage) {
    if (!canSendToProvider) return;
    if (item.providerHawb && !window.confirm(`Este bulto ya tiene el HAWB ${item.providerHawb} en SolvedCargo. ¿Enviarlo otra vez?`)) return;
    setError("");
    // La madre no puede completar peso o medidas de un bulto de su hija: se envía tal cual
    // (la extensión avisa en SolvedCargo lo que falte).
    if (!providerOnly && !(await completeForProvider(item))) return;
    setBusy("provider-" + item.id);
    setProviderStatus(current => ({ ...current, [item.id]: { level: "info", text: "Llenando en SolvedCargo…" } }));
    try {
      const { data, error: cause } = await supabase.rpc("billing_folio_package_provider_payload", { p_store: storeId, p_id: item.id });
      if (cause || !data) throw new Error(cause?.message || "No se pudieron preparar los datos del bulto.");
      sendToSolvedCargo(data as SolvedCargoPayload);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "No se pudo enviar a SolvedCargo.";
      setProviderStatus(current => ({ ...current, [item.id]: { level: "error", text: message } }));
    } finally {
      setBusy("");
    }
  }

  async function editHawb(item: FolioPackage) {
    if (!canEditHawb) return;
    const value = window.prompt("HAWB que asignó SolvedCargo a este bulto (vacío para quitarlo):", item.providerHawb ?? "");
    if (value === null) return;
    if (await call(item.id, "set_billing_folio_package_provider_hawb", { p_store: storeId, p_id: item.id, p_hawb: value }))
      toast.success(value.trim() ? `HAWB ${value.trim()} guardado.` : "HAWB quitado.");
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

  return <section id="folio-paquetes" data-perla-solvedcargo-panel={providerVisible ? "" : undefined} className="rounded-2xl border border-slate-200 bg-white print:hidden" aria-label="Paquetes del folio">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-black text-slate-950"><Barcode size={20} aria-hidden="true" />Paquetes
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-sm text-slate-600">{packages.length}</span></h2>
        <p className="text-sm text-slate-500">{providerOnly
          ? "Abre cada bulto en SolvedCargo y guarda su número HAWB."
          : "Una etiqueta 4 × 6 por caja. Reimprimir usa el mismo código."}</p>
      </div>
      {packages.length > 0 && onPrint && <button type="button" className={smallDark}
        disabled={printing} onClick={() => onPrint(packages)}>
        <Printer size={16} aria-hidden="true" />{printing ? "Preparando…" : `Imprimir todas (${packages.length})`}
      </button>}
    </header>

    {providerOnly && showProviderAction && packages.length > 0 && !extension &&
      <p className="px-5 pt-3 text-sm font-semibold text-amber-800" role="status">
        Para enviar bultos, activa la extensión Perla → SolvedCargo en Chrome y recarga la página.
      </p>}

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
                  return <tr key={item.id} data-perla-solvedcargo-package={providerVisible ? item.id : undefined}
                    data-perla-solvedcargo-hawb={providerVisible ? item.providerHawb ?? undefined : undefined} className="align-top transition-colors hover:bg-slate-50/70">
                    <td className="px-3 py-2">
                      <p className="font-mono text-xs font-bold text-slate-900">{item.code}</p>
                      <p className="text-xs text-slate-500">Caja {item.pieceNumber} de {item.pieceCount}</p>
                      <span className={"mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold " + (item.printCount
                        ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700")}>
                        {item.printCount ? `Impresa ×${item.printCount}` : "Sin imprimir"}
                      </span>
                      {providerVisible && (item.providerHawb || canSendToProvider) && <button type="button" disabled={!canEditHawb || busy === item.id}
                        onClick={() => void editHawb(item)} title="Editar el HAWB del proveedor"
                        className={"mt-1 block rounded-full px-2 py-0.5 text-left text-[11px] font-bold " + (item.providerHawb
                          ? "bg-sky-50 text-sky-700 hover:bg-sky-100" : "bg-slate-100 text-slate-500 hover:bg-slate-200")}>
                        {item.providerHawb ? `HAWB ${item.providerHawb}` : "Sin HAWB"}
                      </button>}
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
                        </> : <>
                          {onPrint && <button type="button" className={small} disabled={printing} onClick={() => onPrint([item])}>
                            <Printer size={14} aria-hidden="true" />Etiqueta</button>}
                          {(canSendToProvider || (providerOnly && showProviderAction)) && <button type="button" className={small + " text-sky-700"}
                            disabled={!canSendToProvider || busy === "provider-" + item.id} onClick={() => void sendProvider(item)}
                            title="Llenar la reserva de este bulto en SolvedCargo">
                            <Send size={14} aria-hidden="true" />{busy === "provider-" + item.id ? "Enviando…" : "SolvedCargo"}</button>}
                          {providerVisible && providerStatus[item.id] && <p role="status" className={"max-w-[11rem] rounded-lg px-2 py-1 text-[11px] font-semibold leading-snug " + ({
                            info: "bg-sky-50 text-sky-800", error: "bg-red-50 text-red-700", ok: "bg-emerald-50 text-emerald-700",
                          } as const)[providerStatus[item.id].level]}>{providerStatus[item.id].text}</p>}
                        </>}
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
