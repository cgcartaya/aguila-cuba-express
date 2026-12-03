"use client";

import { useState, type ComponentProps } from "react";
import { supabase } from "@/lib/supabase";
import type { ShippingRecipient } from "@/lib/shipping/customer-types";
import { FolioRecipientEditor } from "./FolioContactEditors";

export type FolioRecipient = Pick<ShippingRecipient, "id" | "name" | "address" | "country_id" | "is_active">;

type Props = {
  storeId: string;
  label: string;
  recipients: FolioRecipient[];
  value: string;
  onSelect: (id: string) => void;
  onAdd: (recipient: FolioRecipient) => void;
  /** Permite corregir al destinatario seleccionado sin salir del folio. */
  customerId?: string | null;
  geography?: ComponentProps<typeof FolioRecipientEditor>["geography"];
  onUpdated?: (recipient: ShippingRecipient) => void;
};

const field = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5";

export default function LuxuryFolioRecipientSelect({ storeId, label, recipients, value, onSelect, onAdd, customerId, geography, onUpdated }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FolioRecipient[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function search() {
    if (busy || query.trim().length < 2) return;
    setBusy(true);
    setFailed(false);
    setResults(null);
    try {
      const { data, error } = await supabase.rpc("search_luxury_folio_recipients", {
        p_store: storeId, p_query: query.trim(),
      }).overrideTypes<FolioRecipient[], { merge: false }>();
      if (error) setFailed(true);
      else setResults(Array.isArray(data) ? data : []);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-2">
    <label className="block text-sm font-bold">{label}
      <span className="flex items-end gap-2">
      <select className={field} value={value} onChange={event => { setEditingId(null); onSelect(event.target.value); }}>
        <option value="">Selecciona un destinatario</option>
        {recipients.filter(item => item.is_active).map(item => <option key={item.id} value={item.id}>
          {[item.name, item.address].filter(Boolean).join(" · ")}
        </option>)}
      </select>
      {value && customerId && geography && onUpdated && <button type="button" aria-expanded={editingId === value}
        className="shrink-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-bold text-blue-800"
        onClick={() => setEditingId(current => current === value ? null : value)}>Editar</button>}
      </span>
    </label>
    {editingId && editingId === value && customerId && geography && onUpdated && <FolioRecipientEditor key={editingId}
      storeId={storeId} customerId={customerId} recipientId={editingId} geography={geography}
      onClose={() => setEditingId(null)} onSaved={recipient => { setEditingId(null); onUpdated(recipient); }} />}
    <details className="rounded-lg border p-2 text-sm">
      <summary className="cursor-pointer py-1 font-bold">Buscar en todo el directorio</summary>
      <label className="block">Nombre o teléfono
        <input className={field} type="search" maxLength={80} value={query} disabled={busy}
          onChange={event => { setQuery(event.target.value); setResults(null); setFailed(false); }}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void search(); } }} />
      </label>
      <button type="button" className="mt-2 rounded-lg border px-3 py-2 font-bold disabled:opacity-50"
        disabled={busy || query.trim().length < 2} onClick={() => void search()}>{busy ? "Buscando…" : "Buscar"}</button>
      {failed && <p role="alert" className="mt-2 text-red-700">No se pudo consultar el directorio.</p>}
      {results?.length === 0 && <p role="status" className="mt-2">Sin coincidencias.</p>}
      {Boolean(results?.length) && <ul className="mt-2 divide-y">
        {results?.map(item => <li key={item.id}>
          <button type="button" className="w-full break-words px-2 py-2 text-left hover:bg-slate-100"
            onClick={() => { onAdd(item); setResults(null); setQuery(""); }}>
            <strong>{item.name}</strong>{item.address && <span className="block">{item.address}</span>}
          </button>
        </li>)}
      </ul>}
    </details>
    <a href="#luxury-invoice-customer" className="inline-block text-sm font-bold text-blue-800 underline">Registrar un destinatario nuevo</a>
  </div>;
}
