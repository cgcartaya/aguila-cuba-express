"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";

const methods = {
  cash: "Efectivo",
  zelle: "Zelle",
  external_card: "Tarjeta cobrada fuera de Perla",
  other: "Otro método",
};
type Method = keyof typeof methods;
type Amounts = Partial<Record<Method, number>>;
type History = {
  balance: number;
  paid: number;
  total: number;
  counter: { request_id: string; amounts: Amounts }[];
  receipts: { id: string; amount: number; method: string; online: boolean }[];
};
const entries = Object.entries(methods) as [Method, string][];
const money = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });
const endpoint = "/api/admin/shipping/counter-payments";

async function headers() {
  const { data } = await supabase.auth.getSession();
  return { Authorization: `Bearer ${data.session?.access_token || ""}`, "Content-Type": "application/json" };
}

async function loadHistory(shipmentId: string): Promise<History> {
  const response = await fetch(`${endpoint}?shipmentId=${encodeURIComponent(shipmentId)}`, { headers: await headers() });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "No se pudo consultar el historial.");
  return result;
}

export default function CounterPayments({ shipmentId, onRecorded }: {
  shipmentId: string;
  onRecorded: () => void;
}) {
  const [history, setHistory] = useState<History>();
  const [draft, setDraft] = useState<Partial<Record<Method, string>>>({});
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const requestId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    loadHistory(shipmentId).then(result => {
      if (active) setHistory(result);
    }).catch(cause => {
      if (active) setError(cause.message);
    });
    return () => { active = false; };
  }, [shipmentId]);

  const balance = Math.round(Number(history?.balance ?? 0) * 100);
  const amounts: Amounts = {};
  for (const [method] of entries) {
    const value = Math.round(Number(draft[method] || 0) * 100);
    if (value > 0) amounts[method] = value;
  }
  const received = Object.values(amounts).reduce((sum, value) => sum + value, 0);
  const exceedsBalance = received > balance;

  async function record(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || received <= 0 || exceedsBalance) return;
    const id = requestId.current ?? crypto.randomUUID();
    requestId.current = id;
    setSending(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({ shipmentId, requestId: id, balanceCents: balance, amounts }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo registrar el pago.");
      onRecorded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar el pago.");
    } finally {
      setSending(false);
    }
  }

  return <div className="mt-4 space-y-4 text-sm">
    {error && <p role="alert" className="font-semibold text-rose-700">{error}</p>}
    {!history && !error && <p role="status">Cargando cobros…</p>}
    {history && <>
      <dl className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3">
        <div><dt>Total</dt><dd className="font-bold">{money.format(history.total)}</dd></div>
        <div><dt>Pagado</dt><dd className="font-bold">{money.format(history.paid || 0)}</dd></div>
        <div><dt>Saldo</dt><dd className="font-bold">{money.format(balance / 100)}</dd></div>
      </dl>
      <ul className="space-y-1">
        {history.counter.flatMap(payment => entries.filter(([key]) => payment.amounts[key]).map(([key, label]) => (
          <li key={`${payment.request_id}-${key}`} className="flex justify-between gap-2">
            <span>{label} · Mostrador</span><span>{money.format(Number(payment.amounts[key]) / 100)}</span>
          </li>
        )))}
        {history.receipts.map(receipt => (
          <li key={receipt.id} className="flex justify-between gap-2">
            <span>{receipt.method === "card" ? "Tarjeta" : receipt.method === "cash" ? "Efectivo" : receipt.method} · {receipt.online ? "En línea" : "Recibo"}</span>
            <span>{money.format(receipt.amount)}</span>
          </li>
        ))}
      </ul>
      {Math.round(Number(history.paid || 0) * 100) > history.counter.reduce((sum, item) => sum + Object.values(item.amounts).reduce((a, b) => a + b, 0), 0)
        + history.receipts.reduce((sum, receipt) => sum + Math.round(Number(receipt.amount) * 100), 0)
        && <p className="text-slate-600">Parte del importe pagado corresponde a registros anteriores sin desglose.</p>}
      {balance > 0 && <form onSubmit={record} className="space-y-3">
        <p className="text-slate-600">Introduce los importes que ya recibiste. Puedes registrar un abono o completar el saldo.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {entries.map(([key, label]) => <label key={key} className="font-semibold">
            {label}
            <input className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2"
              type="number" min="0" max={balance / 100} step="0.01" inputMode="decimal" disabled={sending}
              value={draft[key] ?? ""} onChange={event => {
                requestId.current = null;
                setDraft({ ...draft, [key]: event.target.value });
              }} />
          </label>)}
        </div>
        {exceedsBalance && <p className="text-rose-700">Los importes suman más que el saldo pendiente.</p>}
        <p aria-live="polite" className="font-semibold">A registrar {money.format(received / 100)} · Saldo después {money.format(Math.max(0, balance - received) / 100)}</p>
        <button className="rounded-xl bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50"
          disabled={sending || received <= 0 || exceedsBalance}>
          {sending ? "Registrando…" : "Registrar pago recibido"}
        </button>
      </form>}
    </>}
  </div>;
}
