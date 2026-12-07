"use client";

import Image from "next/image";
import AnimatedNumber from "@/components/ui/AnimatedNumber";
import { ArrowLeft, FileText, MapPin, MessageCircle, Phone, Tag } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { createPackageLabelsPdf, type FolioPackage } from "@/lib/billing/package-labels";
import {
  folioIssuerContact, folioLineDetails, folioMoney, folioPaymentDate, folioRecipientContact, folioRecipientGeography, folioTotals,
  type FolioDocument,
} from "@/lib/luxury/folio-document";
import type { Folio } from "@/components/admin/shipping/LuxuryInvoicePreview";
import FolioPackagesPanel from "./FolioPackagesPanel";
import { toast } from "@/lib/ui/toast";
import { folioDocumentToken, folioPdfPath, folioWhatsAppUrl, openInNewTab, whatsAppDigits } from "@/lib/billing/folio-share";

const card = "rounded-2xl border border-slate-200 bg-white";
const pillBase = "inline-flex min-h-10 items-center gap-2 rounded-xl border px-3.5 text-sm font-bold disabled:opacity-50";
const pill = pillBase + " border-slate-200 bg-white text-slate-700 hover:bg-slate-50";
const pillPrimary = pillBase + " border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700";
const totalsKinds = new Set(["surcharge", "discount", "tax", "rounding"]);

function status(invoice: Folio) {
  const paid = invoice.paid_cents ?? 0;
  if (invoice.cancelled_at) return { label: "Cancelado", tone: "bg-red-50 text-red-700 ring-red-200" };
  if (invoice.is_test) return { label: "Prueba", tone: "bg-violet-50 text-violet-700 ring-violet-200" };
  if (invoice.total_cents > 0 && paid >= invoice.total_cents) return { label: "Pagado", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" };
  if (paid > 0) return { label: "Pago parcial", tone: "bg-amber-50 text-amber-700 ring-amber-200" };
  return { label: "Pendiente", tone: "bg-amber-50 text-amber-700 ring-amber-200" };
}


/** Vista del folio guardado al estilo "factura de un vistazo". */
export default function FolioOverview({ storeId, invoice, agencyName, publicOrigin, providerEnabled, onBack, aside, children }: {
  storeId: string; invoice: Folio; agencyName: string; publicOrigin: string | null; providerEnabled: boolean;
  onBack: () => void; aside: ReactNode; children?: ReactNode;
}) {
  const [packages, setPackages] = useState<FolioPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "pdf" | "whatsapp">("");
  const [token, setToken] = useState("");
  const document = invoice as unknown as FolioDocument;
  const { issuer } = invoice;
  const editable = !invoice.cancelled_at;
  const shipmentsKey = invoice.lines.map(line => `${line.kind}:${line.units}:${line.recipientId ?? ""}`).join("|");

  // Sincroniza al abrir y cada vez que cambian los renglones (editar el folio).
  useEffect(() => {
    let active = true;
    void supabase.rpc("sync_billing_folio_packages", { p_store: storeId, p_folio: invoice.id }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) setError(cause.message);
      else setPackages((data ?? []) as FolioPackage[]);
      setLoading(false);
    });
    return () => { active = false; };
  }, [storeId, invoice.id, shipmentsKey]);

  async function print(items: FolioPackage[]) {
    if (printing || !items.length) return;
    // La pestaña se abre antes de esperar a la red para que el navegador no la bloquee.
    const tab = window.open("", "_blank");
    if (!tab) { setError("Permite las ventanas emergentes para abrir las etiquetas."); return; }
    tab.opener = null;
    setPrinting(true);
    setError("");
    try {
      const blob = await createPackageLabelsPdf({
        invoice: document, packages: items, agencyName,
        origin: publicOrigin || window.location.origin,
      });
      const url = URL.createObjectURL(blob);
      tab.location.replace(url);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const { data } = await supabase.rpc("mark_billing_folio_packages_printed", {
        p_store: storeId, p_folio: invoice.id, p_ids: items.map(item => item.id),
      });
      if (Array.isArray(data)) setPackages(data as FolioPackage[]);
      toast.success(items.length === 1 ? `Etiqueta ${items[0].code} lista para imprimir.` : `${items.length} etiquetas listas para imprimir.`);
    } catch (cause) {
      tab.close();
      setError(cause instanceof Error ? cause.message : "No se pudieron preparar las etiquetas.");
    } finally {
      setPrinting(false);
    }
  }

  const live = !invoice.is_test && !invoice.cancelled_at;

  async function openPdf() {
    if (busy) return;
    setBusy("pdf");
    setError("");
    try {
      await openInNewTab(async () => {
        const link = token || await folioDocumentToken(storeId, invoice.id);
        setToken(link);
        return folioPdfPath(link);
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo abrir la factura.");
    } finally {
      setBusy("");
    }
  }

  async function sendWhatsApp() {
    if (busy) return;
    setBusy("whatsapp");
    setError("");
    try {
      await openInNewTab(async () => {
        const result = await folioWhatsAppUrl({ storeId, invoice, agencyName, publicOrigin, token });
        setToken(result.token);
        return result.url;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo preparar el mensaje.");
    } finally {
      setBusy("");
    }
  }

  const state = status(invoice);
  const paid = invoice.paid_cents ?? 0;
  const balance = Math.max(invoice.total_cents - paid, 0);
  const discount = -(folioTotals(invoice).find(([label]) => label === "Descuentos")?.[1] ?? 0);
  const sender = invoice.sender_contact ?? {};
  const senderPhone = whatsAppDigits(sender.phone);
  const recipients = [...new Map(invoice.lines.filter(line => line.destination || line.recipientId)
    .map(line => [line.recipientId || line.destination, folioRecipientContact(document, line as never)])).values()];
  const concepts = invoice.lines.filter(line => !totalsKinds.has(line.kind));
  const adjustments = invoice.lines.filter(line => totalsKinds.has(line.kind));

  return <div className="space-y-4 print:hidden">
    {/* Encabezado */}
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <button type="button" onClick={onBack} aria-label="Volver" className="mt-1 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ArrowLeft size={20} /></button>
        {issuer?.logoUrl && <Image src={issuer.logoUrl} alt={issuer.name} unoptimized width={64} height={48}
          className="h-12 w-16 object-contain" />}
        <div style={issuer ? { borderLeft: `3px solid ${issuer.secondary}`, paddingLeft: 12 } : undefined}>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-black text-slate-950" style={{ color: issuer?.primary }}>#{String(invoice.folio).padStart(6, "0")}</h1>
            <span className={"rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 " + state.tone}>{state.label}</span>
          </div>
          <p className="text-sm text-slate-500">{folioPaymentDate(invoice.issued_on)} · {issuer?.name || agencyName || "Facturación"}
            {packages.length > 0 && <> · {packages.length} {packages.length === 1 ? "paquete" : "paquetes"}</>}</p>
          {issuer && <p className="text-sm text-slate-500">{folioIssuerContact(issuer).join(" · ")}</p>}
        </div>
      </div>
    </header>

    {/* Remitente / destinatario */}
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={card + " p-5"} aria-label="Remitente">
        <p className="text-xs font-black uppercase tracking-wider text-slate-400">Remitente</p>
        <p className="mt-2 text-lg font-black text-slate-950">{invoice.customer_name}</p>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
          {sender.phone ? <span className="inline-flex items-center gap-1.5"><Phone size={14} aria-hidden="true" />{sender.phone}
            {senderPhone && <a href={`https://wa.me/${senderPhone}`} target="_blank" rel="noopener noreferrer" aria-label="Abrir WhatsApp del remitente"
              className="rounded-full bg-emerald-50 p-1 text-emerald-700 hover:bg-emerald-100"><MessageCircle size={13} /></a>}</span>
            : <span>Sin teléfono</span>}
          <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" />{sender.address || "Sin dirección"}</span>
        </div>
      </section>
      <section className={card + " p-5"} aria-label="Destinatarios">
        <p className="text-xs font-black uppercase tracking-wider text-slate-400">{recipients.length > 1 ? `Destinatarios (${recipients.length})` : "Destinatario"}</p>
        {recipients.length ? <ul className="mt-2 space-y-2">
          {recipients.map((contact, index) => <li key={index}>
            <p className="text-lg font-black leading-tight text-slate-950">{contact.name || "—"}</p>
            <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
              {contact.phone && <span className="inline-flex items-center gap-1.5"><Phone size={14} aria-hidden="true" />{contact.phone}</span>}
              {(contact.address || folioRecipientGeography(contact)) && <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} aria-hidden="true" />{[contact.address, contact.municipality, contact.province].filter(Boolean).join(", ")}</span>}
            </div>
          </li>)}
        </ul> : <p className="mt-2 text-sm text-slate-500">Este folio no tiene destinatario.</p>}
      </section>
    </div>

    {/* Totales */}
    <section className={card + " p-4"} aria-label="Resumen de cobro">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className={"col-span-2 rounded-xl p-4 ring-1 sm:col-span-1 " + (balance === 0 ? "bg-emerald-50 ring-emerald-200" : "bg-amber-50 ring-amber-200")}>
          <div className="flex items-center justify-between">
            <p className="text-xs font-black uppercase tracking-wider text-slate-500">Balance</p>
            <span className={"rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 " + state.tone}>{state.label}</span>
          </div>
          <p className={"mt-1 text-3xl font-black " + (balance === 0 ? "text-emerald-700" : "text-amber-700")}><AnimatedNumber value={balance} format={cents => folioMoney(Math.round(cents))} /></p>
        </div>
        {([["Total", invoice.total_cents], ["Pagado", paid]] as const).map(([label, cents]) => <div key={label} className="rounded-xl p-4 ring-1 ring-slate-200">
          <p className="text-xs font-black uppercase tracking-wider text-slate-500">{label}</p>
          <p className="mt-1 text-xl font-black text-slate-900 sm:text-2xl"><AnimatedNumber value={cents} format={value => folioMoney(Math.round(value))} /></p>
        </div>)}
        <div className="rounded-xl p-4 ring-1 ring-slate-200">
          <p className="text-xs font-black uppercase tracking-wider text-slate-500">Descuento</p>
          <p className="mt-1 text-xl font-black text-slate-900 sm:text-2xl">{discount > 0 ? folioMoney(discount) : "Ninguno"}</p>
        </div>
      </div>

      {/* Acciones: cada botón hace la acción directamente */}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={pillPrimary} disabled={!live || busy === "pdf"} onClick={() => void openPdf()}
          title={live ? "Abrir el PDF de la factura" : "Disponible en folios activos"}>
          <FileText size={16} aria-hidden="true" />{busy === "pdf" ? "Abriendo…" : "Factura PDF"}</button>
        <button type="button" className={pill} disabled={!packages.length || printing} onClick={() => void print(packages)}>
          <Tag size={16} aria-hidden="true" />{printing ? "Preparando…" : `Etiquetas (${packages.length})`}</button>
        <button type="button" className={pill + " text-emerald-700"} disabled={!live || busy === "whatsapp"} onClick={() => void sendWhatsApp()}
          title={senderPhone ? `Enviar factura y rastreo al ${sender.phone}` : "El remitente no tiene teléfono: elegirás el chat en WhatsApp"}>
          <MessageCircle size={16} aria-hidden="true" />{busy === "whatsapp" ? "Preparando…" : "Enviar por WhatsApp"}</button>
      </div>
      {!live && <p className="mt-3 text-sm text-slate-500">{invoice.cancelled_at
        ? "Factura cancelada: no se envía por WhatsApp ni tiene PDF público."
        : "Factura de prueba: no se envía por WhatsApp ni tiene PDF público. Descarga el PDF de prueba en el panel de la derecha."}</p>}
      {error && <p role="alert" className="mt-3 text-sm font-bold text-red-700">{error}</p>}
    </section>

    {/* Cuerpo: artículos + paquetes | cobro y documento */}
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0 space-y-4">
        <section className={card} aria-label="Artículos facturados">
          <header className="border-b border-slate-100 px-5 py-4"><h2 className="text-lg font-black text-slate-950">Artículos facturados</h2></header>
          <ul className="divide-y divide-slate-100">
            {concepts.map((line, index) => {
              const details = folioLineDetails(line as never, { fullCard: true });
              return <li key={index} className="flex items-start justify-between gap-4 px-5 py-3">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">{line.units}{line.unit === "lb" ? " lb" : "×"} {line.description}</p>
                  {details.length > 0 && <p className="text-sm text-slate-500">{details.join(" · ")}</p>}
                </div>
                <p className="shrink-0 font-black text-slate-900">{folioMoney(line.cents)}</p>
              </li>;
            })}
          </ul>
          {adjustments.length > 0 && <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3">
            <p className="mb-1 text-xs font-black uppercase tracking-wider text-slate-400">Cargos y ajustes</p>
            {adjustments.map((line, index) => <div key={index} className="flex justify-between text-sm">
              <span>{line.description}</span><span className="font-bold">{folioMoney(line.cents)}</span></div>)}
          </div>}
          <div className="flex justify-between rounded-b-2xl border-t border-slate-200 px-5 py-3">
            <span className="font-black">Total</span><span className="font-black">{folioMoney(invoice.total_cents)}</span>
          </div>
        </section>

        <FolioPackagesPanel storeId={storeId} invoice={invoice} packages={packages} loading={loading} editable={editable}
          providerEnabled={providerEnabled} onPackages={setPackages} onPrint={items => void print(items)} printing={printing} />

        {children}
      </div>
      <aside className="min-w-0 space-y-4 lg:sticky lg:top-4">{aside}</aside>
    </div>
  </div>;
}
