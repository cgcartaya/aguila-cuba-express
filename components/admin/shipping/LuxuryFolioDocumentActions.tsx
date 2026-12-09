"use client";

import { toast } from "@/lib/ui/toast";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import {
  folioDocumentInfo, folioDocumentNumber, folioDocumentPath, folioDocumentUrl, folioDocumentLogo, folioDocumentPrefix,
  type FolioDocumentDetails,
} from "@/lib/luxury/folio-document";
import type { Folio } from "./LuxuryInvoicePreview";
import { folioWhatsAppUrl, openInNewTab, type FolioShipment } from "@/lib/billing/folio-share";

const field = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2";
const action = "inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-3 py-2 font-bold disabled:opacity-50";
type Toggle = "showRates" | "showTracking" | "showTiming" | "showSignature";
const toggles: [Toggle, string][] = [
  ["showRates", "Tarifas de referencia"],
  ["showTracking", "Instrucciones de rastreo"],
  ["showTiming", "Plazos estimados"],
  ["showSignature", "Espacio para la firma"],
];

export default function LuxuryFolioDocumentActions({ storeId, invoice, canEdit, onUpdate, agencyName = "", publicOrigin = null, standard }: {
  storeId: string; invoice: Folio; canEdit: boolean; onUpdate: (invoice: Folio) => void;
  standard: boolean; agencyName?: string; publicOrigin?: string | null;
}) {
  const [folioShipments, setFolioShipments] = useState<FolioShipment[]>([]);
  const [sharing, setSharing] = useState(false);
  const live = !invoice.is_test && !invoice.cancelled_at;
  const shipmentsKey = invoice.lines.map(line => line.kind).join(",") + invoice.paid_cents;

  useEffect(() => {
    if (!live) return;
    let active = true;
    void supabase.rpc("get_billing_folio_shipments", { p_store: storeId, p_folio: invoice.id }).then(({ data }) => {
      if (active) setFolioShipments((data ?? []) as FolioShipment[]);
    });
    return () => { active = false; };
  }, [storeId, invoice.id, live, shipmentsKey]);

  async function shareWhatsApp() {
    if (sharing || !live) return;
    setSharing(true);
    setFeedback(null);
    try {
      await openInNewTab(async () => {
        const result = await folioWhatsAppUrl({ storeId, invoice, agencyName, publicOrigin, token, shipments: folioShipments });
        setToken(result.token);
        return result.url;
      });
    } catch (cause) {
      setFeedback({ error: true, text: cause instanceof Error ? cause.message : "No se pudo preparar el mensaje." });
    } finally {
      setSharing(false);
    }
  }

  const [token, setToken] = useState("");
  const [details, setDetails] = useState<FolioDocumentDetails>(() => folioDocumentInfo(invoice).details);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  // Los éxitos se avisan flotando; los errores se quedan junto a la acción.
  useEffect(() => { if (feedback && !feedback.error) toast.success(feedback.text); }, [feedback]);
  const dirty = JSON.stringify(details) !== JSON.stringify(folioDocumentInfo(invoice).details);

  async function documentInvoice(): Promise<Folio> {
    if (!standard || !invoice.is_test) return invoice;
    const { data, error } = await supabase.rpc("get_wf_test_folio_recipient_contacts", { p_store: storeId, p_id: invoice.id });
    if (error || !data) throw new Error(error?.message || "No se pudo actualizar el destinatario del folio de prueba.");
    const updated = { ...invoice, recipient_contacts: data as Folio["recipient_contacts"] };
    onUpdate(updated);
    return updated;
  }

  async function prepareDocument() {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (invoice.is_test) {
        const { createLuxuryFolioPdf } = await import("@/lib/luxury/folio-pdf");
        const logo = folioDocumentLogo(invoice);
        const png = logo ? await loadLogo(logo) : null;
        const documentData = await documentInvoice();
        // Bultos del folio de prueba (el PDF público los trae del servidor).
        const { data: pieces } = await supabase.rpc("sync_billing_folio_packages", { p_store: storeId, p_folio: invoice.id });
        const positions = new Map(documentData.lines.map((line, index) =>
          [(line as { financeKey?: string }).financeKey ?? `line-${index + 1}`, index + 1]));
        const packages = ((pieces ?? []) as { lineKey: string; pieceNumber: number; pieceCount: number; code: string; contents: string | null; weightLb: number | null; providerHawb?: string | null }[])
          .flatMap(piece => positions.has(piece.lineKey) ? [{ line: positions.get(piece.lineKey)!, pieceNumber: piece.pieceNumber,
            pieceCount: piece.pieceCount, code: piece.code, contents: piece.contents, weightLb: piece.weightLb, providerHawb: piece.providerHawb }] : []);
        const pdf = await createLuxuryFolioPdf({ ...documentData, packages }, png);
        const url = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = `${folioDocumentPrefix(invoice)}-prueba-${folioDocumentNumber(invoice.folio)}.pdf`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      } else {
        const { data, error } = await supabase.rpc("get_luxury_folio_document_link", { p_store: storeId, p_id: invoice.id });
        if (error || typeof data !== "string") throw new Error(error?.message || "No se pudo preparar el enlace privado.");
        setToken(data);
      }
    } catch (cause) {
      setFeedback({ error: true, text: cause instanceof Error ? cause.message : "No se pudo preparar el PDF." });
    } finally {
      setBusy(false);
    }
  }

  async function loadLogo(logo: string) {
    const response = await fetch(logo);
    if (!response.ok) throw new Error("No se pudo cargar el logo de la agencia.");
    const image = await createImageBitmap(await response.blob());
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = Math.round(480 * image.height / image.width);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar el logo.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("No se pudo convertir el logo.");
    return new Uint8Array(await png.arrayBuffer());
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !canEdit || !dirty) return;
    setBusy(true);
    setFeedback(null);
    try {
      const { data, error } = await supabase.rpc("update_luxury_folio_document", {
        p_store: storeId, p_id: invoice.id, p_revision: invoice.revision, p_details: details,
      }).single<Folio>();
      if (error || !data) throw new Error(error?.message || "No se pudo guardar la presentación.");
      setDetails(folioDocumentInfo({ ...data, agency: invoice.agency, issuer: invoice.issuer }).details);
      onUpdate(data);
      setFeedback({ error: false, text: "Presentación guardada." });
    } catch (cause) {
      setFeedback({ error: true, text: cause instanceof Error ? cause.message : "No se pudo guardar la presentación." });
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(folioDocumentUrl(token, invoice));
      setFeedback({ error: false, text: "Enlace privado copiado." });
    } catch {
      setFeedback({ error: true, text: "Selecciona y copia el enlace que aparece abajo." });
    }
  }

  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 print:hidden" aria-label="Documento de la factura">
    <h2 className="font-black text-[#102743]">Factura y enlace privado</h2>
    {live && folioShipments.length > 0 && <ul className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm" aria-label="Rastreo de los envíos">
      {folioShipments.map(shipment => <li key={shipment.shipment_id} className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-700">Rastreo</span>
        {shipment.tracking_code ? <a className="font-black text-blue-700 underline" target="_blank" rel="noopener noreferrer"
          href={`/admin/shipping/${encodeURIComponent(shipment.shipment_id)}/invoice`}>{shipment.tracking_code}</a> : <span>—</span>}
        {shipment.recipient_name && <span className="text-slate-600">· {shipment.recipient_name}</span>}
      </li>)}
    </ul>}
    <div className="flex flex-wrap gap-2">
      {live && <button type="button" className={action + " border-emerald-600 bg-emerald-600 text-white"} disabled={sharing || dirty}
        onClick={() => void shareWhatsApp()}>{sharing ? "Preparando…" : "Enviar por WhatsApp"}</button>}
      {!token && <button type="button" className={action} disabled={busy || dirty} onClick={() => void prepareDocument()}>
        {busy ? "Preparando…" : invoice.is_test ? "Descargar PDF de prueba" : "Preparar PDF y QR"}
      </button>}
      {token && !dirty && <>
        <a className={action} href={folioDocumentPath(token)} target="_blank" rel="noopener noreferrer">Abrir e imprimir PDF</a>
        <a className={action} href={folioDocumentPath(token) + "?descargar=1"}>Descargar PDF</a>
        <button type="button" className={action} onClick={() => void copyLink()}>Copiar enlace privado</button>
      </>}
    </div>
    {token && !dirty && <details className="text-sm">
      <summary className="cursor-pointer font-semibold">Ver enlace para compartir</summary>
      <label className="block pt-2">Cualquier persona con el enlace puede consultar esta factura.
        <input readOnly className={field} value={folioDocumentUrl(token, invoice)} onFocus={event => event.target.select()} />
      </label>
    </details>}
    {canEdit && <details className="border-t border-slate-200 pt-3">
      <summary className="cursor-pointer text-sm font-semibold">Editar presentación y condiciones</summary>
      <form onSubmit={event => void save(event)} className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-bold">Oficina
          <input className={field} value={details.office ?? ""} maxLength={100}
            onChange={event => setDetails(current => ({ ...current, office: event.target.value }))} />
        </label>
        <label className="text-sm font-bold">Atendido por
          <input className={field} value={details.attendedBy ?? ""} maxLength={100}
            onChange={event => setDetails(current => ({ ...current, attendedBy: event.target.value }))} />
        </label>
        <label className="text-sm font-bold sm:col-span-2">Observaciones para el cliente
          <textarea className={field} rows={2} maxLength={3000} value={details.notes ?? ""}
            onChange={event => setDetails(current => ({ ...current, notes: event.target.value }))} />
        </label>
        {(invoice.agency || invoice.issuer) && <label className="text-sm font-bold">Valor declarado (USD)
          <input className={field} inputMode="decimal" placeholder="Ej. 50.00" value={details.declaredValue ?? ""} maxLength={10}
            onChange={event => setDetails(current => ({ ...current, declaredValue: event.target.value.replace(/[^\d.]/g, "") || undefined }))} />
        </label>}
        <label className="text-sm font-bold sm:col-span-2">Condiciones del servicio
          <textarea className={field} rows={5} maxLength={12000} value={details.terms ?? ""}
            onChange={event => setDetails(current => ({ ...current, terms: event.target.value }))} />
        </label>
        <fieldset className="grid gap-2 text-sm sm:col-span-2 sm:grid-cols-2">
          <legend className="mb-2 font-bold">Incluir en el PDF</legend>
          {toggles.filter(([key]) => (!invoice.agency && !invoice.issuer) || key === "showSignature").map(([key, label]) => <label key={key} className="flex items-center gap-2">
            <input type="checkbox" checked={Boolean(details[key])}
              onChange={event => setDetails(current => ({ ...current, [key]: event.target.checked }))} />{label}
          </label>)}
        </fieldset>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <button className={action} disabled={busy || !dirty}>Guardar presentación</button>
          {dirty && <button type="button" className={action} disabled={busy}
            onClick={() => setDetails(folioDocumentInfo(invoice).details)}>Descartar cambios</button>}
        </div>
      </form>
    </details>}
    {feedback?.error && <p role="alert" className="text-sm text-red-700">{feedback.text}</p>}
  </section>;
}
