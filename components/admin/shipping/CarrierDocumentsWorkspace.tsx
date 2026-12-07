"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { supabase } from "@/lib/supabase";
import type { AccessStore } from "@/lib/admin/access";
import { packageTrackingUrl } from "@/lib/shipping/package-label";
import { carrierModes, type CarrierDetails, type CarrierDocumentRecord, type CarrierPiece, type CarrierWorkspace } from "@/lib/shipping/carrier-documents";
import CarrierDocumentPrint from "./CarrierDocumentPrint";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

const field = "mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2";
const button = "rounded-xl border bg-white px-4 py-2 text-sm font-bold text-blue-900";
const primary = "rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
const detailsFields = [
  ["origin", "Origen"], ["destination", "Destino"], ["vehicle", "Buque, vuelo o vehículo"],
  ["mbl", "MBL (opcional)"], ["carrier_reference", "Referencia del operador (opcional)"],
] as const;

export default function CarrierDocumentsWorkspace({ store, shipmentId }: { store: AccessStore; shipmentId: string }) {
  const [data, setData] = useState<CarrierWorkspace>();
  const [carrierId, setCarrierId] = useState("");
  const [pieces, setPieces] = useState<CarrierPiece[]>([]);
  const [record, setRecord] = useState<CarrierDocumentRecord>();
  const [pieceReference, setPieceReference] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<{ recordId: string; url: string }>();
  const requestId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data: result, error: failure } = await supabase.rpc("load_shipping_carrier_workspace", {
        p_store: store.id, p_shipment: shipmentId,
      });
      if (!active) return;
      if (failure) {
        setError(failure.message);
        return;
      }
      const workspace = result as CarrierWorkspace;
      setData(workspace);
      setCarrierId(workspace.carriers.length === 1 ? workspace.carriers[0].id : "");
      setPieces(workspace.pieces);
      setRecord(workspace.history[0]);
    }
    void load();
    return () => { active = false; };
  }, [shipmentId, store.id]);

  useEffect(() => {
    if (!record?.snapshot.public_tracking || !record.snapshot.tracking) return;
    let active = true;
    try {
      const url = packageTrackingUrl(store, record.snapshot.tracking, window.location.origin);
      void QRCode.toDataURL(url, { margin: 4, width: 320, errorCorrectionLevel: "M" })
        .then(value => { if (active) setQr({ recordId: record.id, url: value }); }).catch(() => {});
    } catch { /* The carrier document can still be printed with the text reference. */ }
    return () => { active = false; };
  }, [record, store]);

  const carrier = data?.carriers.find(item => item.id === carrierId);
  const selectedPiece = record?.snapshot.pieces.find(item => item.reference === pieceReference);
  const label = Boolean(selectedPiece);

  function updatePiece(reference: string, patch: Partial<CarrierPiece>) {
    setPieces(items => items.map(item => item.reference === reference ? { ...item, ...patch } : item));
  }

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !carrier) return;
    const form = new FormData(event.currentTarget);
    const keys = [...detailsFields.map(([key]) => key), "mode", "notes"] as const;
    const details = Object.fromEntries(keys.map(key => [key, String(form.get(key) || "").trim()])) as CarrierDetails;
    const pieceData = Object.fromEntries(pieces.map(({ reference, description, hbl, postal_code }) =>
      [reference, { description, hbl, postal_code: postal_code || "" }]));
    const id = requestId.current ?? crypto.randomUUID();
    requestId.current = id;
    setBusy(true);
    setError("");
    try {
      const { data: result, error: failure } = await supabase.rpc("create_shipping_carrier_document", {
        p_store: store.id, p_shipment: shipmentId, p_carrier: carrier.id, p_request_id: id,
        p_details: details, p_pieces: pieceData,
      });
      if (failure) throw failure;
      const next = result as CarrierDocumentRecord;
      setData(current => current ? { ...current, history: [next, ...current.history.filter(item => item.id !== next.id)].slice(0, 20) } : current);
      setRecord(next);
      setPieceReference("");
      requestId.current = null;
    } catch (cause) {
      setError(cause && typeof cause === "object" && "message" in cause ? String(cause.message) : "No se pudo guardar el documento.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="carrier-workspace min-h-screen space-y-5 bg-slate-100 p-4 md:p-6">
    <style>{`
      @page { size: ${label ? "4in 6in" : "A4"}; margin: ${label ? "0" : "12mm"}; }
      .carrier-paper { box-sizing: border-box; margin: auto; background: white; overflow-wrap: anywhere; color: black; }
      .carrier-label { width: min(100%, 101.6mm); min-height: 152.4mm; padding: 4mm; font: 9pt/1.25 Arial,sans-serif; }
      .carrier-bill { max-width: 210mm; padding: 12mm; font: 10pt/1.35 Arial,sans-serif; }
      .carrier-bill-table td, .carrier-bill-table th { border: 1px solid #a1a1a1; padding: 5px; vertical-align: top; }
      .carrier-bill-table tr { break-inside: avoid; }
      @media print {
        html, body { margin: 0 !important; padding: 0 !important; background: white !important; }
        body * { visibility: hidden; }
        .carrier-paper, .carrier-paper * { visibility: visible; }
        .carrier-no-print { display: none !important; }
        .carrier-workspace { margin: 0 !important; padding: 0 !important; min-height: 0 !important; background: white !important; }
        .carrier-paper { position: absolute; inset: 0 auto auto 0; width: 100%; margin: 0; }
        .carrier-bill { padding: 0; }
      }
    `}</style>
    <div className="carrier-no-print mx-auto max-w-5xl space-y-4">
      <AdminPageHeader className="!mb-0" eyebrow="Envíos" title="Documentos del transportista"
        breadcrumbs={[{ label: "Envíos", href: "/admin/shipping/shipments" }, { label: "Factura", href: `/admin/shipping/${encodeURIComponent(shipmentId)}/invoice` }, { label: "Documentos" }]}
        description={data?.tracking ? `Envío ${data.tracking}` : undefined} />
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-800">{error}</p>}
      {!data && !error && <p role="status">Cargando documentos…</p>}
      {data && !data.can_issue && <p className="text-sm">El envío necesita un número de paquete para generar documentos.</p>}
      {data?.can_issue && !data.carriers.length && <p className="text-sm">Habilita BL y etiquetas en la ficha de un proveedor que se use en Envíos. <Link className="font-bold text-blue-800" href="/admin/settings/providers?uso=envios">Ver proveedores</Link></p>}
      {data?.can_issue && data.carriers.length > 0 && <form className="space-y-4 rounded-2xl bg-white p-4" onSubmit={issue}
        onChange={() => { requestId.current = null; }}>
        <label className="block text-sm font-bold">Transportista
          <select className={field} value={carrierId} disabled={busy} onChange={event => {
            setCarrierId(event.target.value);
            setPieces(data.pieces);
          }}>
            <option value="">Seleccionar proveedor</option>
            {data.carriers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {carrier && <fieldset key={carrier.id} disabled={busy} className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {detailsFields.map(([key, title]) => <label key={key} className="min-w-0 text-sm font-semibold">{title}
              <input className={field} name={key} maxLength={120} defaultValue={key === "origin" || key === "destination" ? carrier.profile[key] || data.trip?.[key] || "" : ""} />
            </label>)}
            <label className="text-sm font-semibold">Modalidad
              <select className={field} name="mode" defaultValue={data.trip?.mode || ""}><option value="">Seleccionar modalidad</option>
                {Object.entries(carrierModes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
          </div>
          {pieces.map(piece => <fieldset key={piece.reference} className="min-w-0 rounded-xl border p-3">
            <legend className="px-1 text-sm font-bold">{piece.reference} · {piece.weight_lb || "Sin peso"}{piece.weight_lb ? " lb" : ""}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-semibold sm:col-span-2">Descripción del contenido
                <input className={field} value={piece.description} maxLength={160} required
                  onChange={event => updatePiece(piece.reference, { description: event.target.value })} />
              </label>
              <label className="text-sm font-semibold">HBL {carrier.profile.label_code === "hbl" ? "(obligatorio)" : "(opcional)"}
                <input className={field} maxLength={80} value={piece.hbl} required={carrier.profile.label_code === "hbl"}
                  onChange={event => updatePiece(piece.reference, { hbl: event.target.value })} />
              </label>
              <label className="text-sm font-semibold">Código de envío postal {carrier.profile.label_code === "postal" ? "(obligatorio)" : "(opcional)"}
                <input className={field} maxLength={80} value={piece.postal_code ?? ""} required={carrier.profile.label_code === "postal"}
                  onChange={event => updatePiece(piece.reference, { postal_code: event.target.value })} />
              </label>
            </div>
          </fieldset>)}
          <label className="block text-sm font-semibold">Observaciones para el BL
            <textarea className={field} name="notes" maxLength={360} rows={2} />
          </label>
          <button className={primary} disabled={busy}>{busy ? "Guardando…" : "Guardar versión del BL y etiquetas"}</button>
        </fieldset>}
      </form>}
      {!!data?.history.length && <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4">
        <label className="min-w-0 flex-1 text-sm font-bold">Versiones guardadas
          <select className={field} value={record?.id ?? ""} onChange={event => {
            setRecord(data.history.find(item => item.id === event.target.value));
            setPieceReference("");
          }}>
            {data.history.map(item => <option value={item.id} key={item.id}>
              {item.snapshot.carrier} · {new Date(item.created_at).toLocaleString("es-US")}
            </option>)}
          </select>
        </label>
        <label className="min-w-0 flex-1 text-sm font-bold">Documento a imprimir
          <select className={field} value={pieceReference} onChange={event => setPieceReference(event.target.value)}>
            <option value="">BL · A4</option>
            {record?.snapshot.pieces.map(item => <option value={item.reference} key={item.reference}>Etiqueta 4×6 · {item.reference}</option>)}
          </select>
        </label>
        <button className={button} type="button" onClick={() => window.print()}>Imprimir / Guardar PDF</button>
      </div>}
    </div>
    {record && <CarrierDocumentPrint record={record} piece={selectedPiece} qr={qr?.recordId === record.id ? qr.url : ""} />}
  </main>;
}
