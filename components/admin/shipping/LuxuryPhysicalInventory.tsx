"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import type { PhysicalStoreProduct } from "@/lib/services/physical-store-products";

const movementLabels = {
  sale: "Venta", correction: "Corrección", cancellation: "Cancelación", restock: "Reposición", count: "Conteo físico",
} as const;

type Movement = {
  id: number;
  kind: keyof typeof movementLabels;
  delta: number;
  stock_after: number;
  folio_number: number | null;
  reason: string | null;
  occurred_at: string;
};

const date = new Intl.DateTimeFormat("es-US", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York",
});
const field = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
const button = "min-h-10 rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:opacity-50";
const pageSize = 20;

export default function LuxuryPhysicalInventory({ storeId, product, canManage, onRefresh, onClose }: {
  storeId: string;
  product: PhysicalStoreProduct;
  canManage: boolean;
  onRefresh: () => Promise<PhysicalStoreProduct[]>;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"restock" | "count">("restock");
  const [units, setUnits] = useState("");
  const [reason, setReason] = useState("");
  const [expected, setExpected] = useState(product.stock);
  const [history, setHistory] = useState<Movement[]>([]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const request = useRef<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setHistoryError("");
      void (async () => {
        try {
          const offset = page * pageSize;
          const { data, error } = await supabase.from("luxury_inventory_movements")
            .select("id,kind,delta,stock_after,folio_number,reason,occurred_at")
            .eq("store_id", storeId).eq("product_id", product.id)
            .order("id", { ascending: false }).range(offset, offset + pageSize).returns<Movement[]>();
          if (error) throw new Error(error.message);
          if (!active) return;
          setHistory((data ?? []).slice(0, pageSize));
          setMore((data?.length ?? 0) > pageSize);
        } catch {
          if (active) setHistoryError("No se pudo consultar el historial de inventario.");
        } finally {
          if (active) setLoading(false);
        }
      })();
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [storeId, product.id, page, version]);

  async function refresh() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const products = await onRefresh();
      const current = products.find(item => item.id === product.id);
      if (current) setExpected(current.stock);
      setPage(0);
      setVersion(value => value + 1);
    } catch {
      setError("No se pudieron actualizar las existencias.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || inFlight.current || units === "" || !reason.trim()) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      request.current ??= crypto.randomUUID();
      const { error } = await supabase.rpc("record_luxury_stock", {
        p_store: storeId, p_product: product.id, p_request: request.current, p_kind: kind,
        p_amount: Number(units), p_expected: kind === "count" ? expected : null, p_reason: reason.trim(),
      });
      if (error) throw new Error(error.message);
      request.current = null;
      setUnits("");
      setReason("");
      setMessage("Movimiento registrado.");
      setPage(0);
      setVersion(value => value + 1);
      try {
        const products = await onRefresh();
        const current = products.find(item => item.id === product.id);
        if (current) setExpected(current.stock);
      } catch {
        setError("El movimiento quedó guardado. Actualiza las existencias para ver el saldo nuevo.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar el movimiento.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4" aria-label="Movimientos de inventario">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="text-lg font-black">{product.name}</h2><p className="text-sm text-slate-600">{product.stock} unidades en inventario</p></div>
      <div className="flex gap-2">
        <button type="button" className={button} disabled={saving} onClick={() => void refresh()}>Actualizar existencias</button>
        <button type="button" className={button} disabled={saving} onClick={onClose}>Cerrar</button>
      </div>
    </div>
    {canManage && <form onSubmit={event => void save(event)}>
      <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-semibold">Movimiento
          <select className={field} value={kind} onChange={event => {
            request.current = null;
            setKind(event.target.value === "count" ? "count" : "restock");
            setUnits("");
            setExpected(product.stock);
          }}><option value="restock">Reposición</option><option value="count">Conteo físico</option></select>
        </label>
        <label className="text-sm font-semibold">{kind === "count" ? "Total contado" : "Unidades que entran"}
          <input className={field} type="number" required min={kind === "count" ? 0 : 1} max={2147483647} step={1}
            value={units} onChange={event => { request.current = null; setUnits(event.target.value); }} />
        </label>
        <label className="text-sm font-semibold">Motivo
          <input className={field} required maxLength={250} value={reason}
            onChange={event => { request.current = null; setReason(event.target.value); }} />
        </label>
        <button type="submit" className={button + " self-end"} disabled={!units || !reason.trim()}>Registrar movimiento</button>
      </fieldset>
      {kind === "count" && <p className="mt-2 text-sm text-slate-600">El conteo sustituye las {expected} unidades registradas al abrir el ajuste.</p>}
    </form>}
    {message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
    {(error || historyError) && <p role="alert" className="text-sm text-red-700">{error || historyError}</p>}
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left text-sm" aria-busy={loading}>
        <caption className="pb-2 text-left font-bold">Historial de movimientos</caption>
        <thead className="bg-slate-100"><tr>{["Fecha", "Movimiento", "Folio o motivo", "Unidades", "Saldo"].map(label =>
          <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">{history.map(movement => <tr key={movement.id}>
          <td className="whitespace-nowrap px-3 py-2">{date.format(new Date(movement.occurred_at))}</td>
          <td className="px-3 py-2">{movementLabels[movement.kind]}</td>
          <td className="break-words px-3 py-2">{movement.folio_number ? `#${String(movement.folio_number).padStart(6, "0")}` : movement.reason}</td>
          <td className="px-3 py-2 tabular-nums">{movement.delta > 0 ? "+" : ""}{movement.delta}</td>
          <td className="px-3 py-2 tabular-nums">{movement.stock_after}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {!loading && !historyError && !history.length && <p className="text-sm text-slate-600">Este producto todavía no tiene movimientos registrados.</p>}
    {(page > 0 || more) && <nav aria-label="Páginas de movimientos" className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={loading || !page} onClick={() => setPage(value => value - 1)}>Anterior</button>
      <button type="button" className={button} disabled={loading || !more} onClick={() => setPage(value => value + 1)}>Siguiente</button>
    </nav>}
  </section>;
}
