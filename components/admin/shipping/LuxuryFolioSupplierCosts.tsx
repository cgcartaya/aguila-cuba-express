"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { Folio } from "./LuxuryInvoicePreview";
import LuxuryOutflowFields, { emptyOutflow, financeButton, financeCents, financeField, financeMoney, financePanel, useLuxuryAccounts } from "./LuxuryOutflowFields";
import SupplierPaymentCorrectionDialog, { type CorrectablePayment, type PaymentCorrection } from "./SupplierPaymentCorrectionDialog";

type Cost = { line_key: string; cents: number; due_on?: string | null };
type SupplierPayment = CorrectablePayment & { line_key: string };

export default function LuxuryFolioSupplierCosts({ storeId, invoice, canEditCost }: {
  storeId: string; invoice: Folio; canEditCost: boolean;
}) {
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<{ costs: Cost[]; payments: SupplierPayment[]; corrections: PaymentCorrection[] } | null>(null);
  const [correcting, setCorrecting] = useState<SupplierPayment | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ key: string; mode: "cost" | "payment" } | null>(null);
  const [costInput, setCostInput] = useState("");
  const [supplierDueOn, setSupplierDueOn] = useState("");
  const [outflow, setOutflow] = useState(emptyOutflow);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const request = useRef<string | null>(null);
  const accounts = useLuxuryAccounts(storeId);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      supabase.from("luxury_folio_supplier_costs").select("line_key,cents,due_on")
        .eq("store_id", storeId).eq("folio_id", invoice.id).returns<Cost[]>(),
      supabase.from("luxury_folio_supplier_payments").select("id,line_key,cents,paid_on,method,reference,account_id,settlement_id")
        .eq("store_id", storeId).eq("folio_id", invoice.id).order("paid_on", { ascending: false }).returns<SupplierPayment[]>(),
      supabase.from("folio_supplier_payment_corrections").select("id,payment_ids,before,after,reason,occurred_at")
        .eq("store_id", storeId).contains("folio_ids", [invoice.id]).order("occurred_at", { ascending: false }).returns<PaymentCorrection[]>(),
    ]).then(([costs, payments, corrections]) => {
      if (!active) return;
      if (costs.error || payments.error) {
        setError(costs.error?.message || payments.error?.message || "No se pudieron cargar los costos.");
        return;
      }
      setError("");
      // El historial de correcciones es informativo: si falla, los pagos se muestran igual.
      setData({ costs: costs.data ?? [], payments: payments.data ?? [], corrections: corrections.error ? [] : corrections.data ?? [] });
    }, () => { if (active) setError("No se pudieron cargar los costos."); });
    return () => { active = false; };
  }, [storeId, invoice.id, invoice.revision, version]);

  const lines = invoice.lines.filter(line => line.financeKey && line.providerId);
  const total = data?.costs.reduce((sum, item) => sum + item.cents, 0) ?? 0;
  const paid = data?.payments.reduce((sum, item) => sum + item.cents, 0) ?? 0;

  async function save(remove = false) {
    if (inFlight.current || !editing || !data) return;
    const previous = data.costs.find(item => item.line_key === editing.key)?.cents ?? null;
    const cents = financeCents(editing.mode === "cost" ? costInput : outflow.amount);
    if (!remove && !cents) return;
    if (editing.mode === "cost" && !canEditCost) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      request.current ??= crypto.randomUUID();
      const result = editing.mode === "cost"
        ? await supabase.rpc("set_luxury_supplier_cost_schedule", {
          p_store: storeId, p_folio: invoice.id, p_line: editing.key, p_expected: previous, p_cents: remove ? null : cents, p_due_on: supplierDueOn || null,
        })
        : await supabase.rpc("add_luxury_supplier_payment_from_account", {
          p_store: storeId, p_folio: invoice.id, p_line: editing.key, p_id: request.current,
          p_on: outflow.date, p_cents: cents, p_method: outflow.method, p_reference: outflow.reference,
          p_account: outflow.accountId || null,
        });
      if (result.error) throw new Error(result.error.message);
      request.current = null;
      setEditing(null);
      setFeedback("Movimiento guardado.");
      setData(null);
      setVersion(value => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <section className={financePanel + " print:hidden"} aria-label="Costos y pagos a proveedores">
    <h2 className="text-lg font-black text-[#061b3a]">Costos y pagos a proveedores</h2>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {feedback && <p role="status" className="text-sm text-slate-700">{feedback}</p>}
    {!data && !error && <p role="status">Cargando costos…</p>}
    {data && <>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {[
          ["Costo total", total], ["Pagado a proveedores", paid], ["Saldo por pagar", invoice.cancelled_at ? 0 : total - paid],
        ].map(([label, cents]) => <div key={label} className="rounded-lg bg-slate-50 p-3">
          <dt>{label}</dt><dd className="font-black">{financeMoney(Number(cents))}</dd>
        </div>)}
      </dl>
      {!lines.length && <p className="text-sm text-slate-600">Asigna un proveedor al editar los conceptos del folio para poder registrar sus costos.</p>}
      {lines.map(line => {
        const key = line.financeKey!;
        const cost = data.costs.find(item => item.line_key === key);
        const payments = data.payments.filter(item => item.line_key === key);
        const due = (cost?.cents ?? 0) - payments.reduce((sum, item) => sum + item.cents, 0);
        return <div key={key} className="space-y-2 border-t pt-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="font-bold">{line.description}</p><p>{line.providerName || "Proveedor"} · {cost ? financeMoney(cost.cents) : "Costo pendiente de registrar"}</p>
              {cost && !invoice.cancelled_at && <p className="text-slate-600">Saldo · {financeMoney(due)}
                {cost.due_on && ` · Vence ${cost.due_on}`}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {canEditCost && <button type="button" className={financeButton} disabled={busy}
                onClick={() => { setEditing({ key, mode: "cost" }); setCostInput(cost ? (cost.cents / 100).toFixed(2) : ""); setSupplierDueOn(cost?.due_on ?? ""); setError(""); }}>
                {cost ? "Editar costo" : "Registrar costo"}
              </button>}
              {!invoice.cancelled_at && due > 0 && <button type="button" className={financeButton} disabled={busy}
                onClick={() => { request.current = null; setEditing({ key, mode: "payment" }); setOutflow(emptyOutflow((due / 100).toFixed(2))); setError(""); }}>
                Registrar pago
              </button>}
            </div>
          </div>
          {payments.length > 0 && <ul className="space-y-1 text-slate-600">{payments.map(payment => {
            const account = accounts.find(item => item.id === payment.account_id);
            const fixes = data.corrections.filter(item => item.payment_ids.includes(payment.id));
            return <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{payment.paid_on} · {payment.method}{account && ` · ${account.name}`} · {financeMoney(payment.cents)}
                {payment.reference && ` · Ref. ${payment.reference}`}
                {payment.settlement_id && <span className="ml-1 rounded bg-slate-100 px-1.5 text-xs font-bold">Liquidación</span>}
                {fixes.length > 0 && <span className="ml-1 rounded bg-amber-50 px-1.5 text-xs font-bold text-amber-800"
                  title={fixes.map(item => `${new Date(item.occurred_at).toLocaleString("es-US")}: ${item.before.method} → ${item.after.method} · ${item.reason}`).join("\n")}>
                  Corregido</span>}
              </span>
              {!invoice.cancelled_at && <button type="button" className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold"
                disabled={busy} aria-label={`Editar pago de ${financeMoney(payment.cents)} del ${payment.paid_on}`}
                onClick={() => { setFeedback(""); setCorrecting(payment); }}>Editar pago</button>}
            </li>;
          })}</ul>}
          {editing?.key === key && <form className="rounded-lg bg-slate-50 p-3" onSubmit={event => { event.preventDefault(); void save(); }}>
            <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
              {editing.mode === "cost" ? <><label className="font-bold">Costo total de este concepto (USD)
                <input required className={financeField} type="number" min="0.01" max="1000000" step="0.01" value={costInput}
                  onChange={event => setCostInput(event.target.value)} />
              </label><label className="font-bold">Fecha límite de pago al proveedor (opcional)
                <input className={financeField} type="date" min={invoice.issued_on} value={supplierDueOn}
                  onChange={event => setSupplierDueOn(event.target.value)} />
              </label></> : <LuxuryOutflowFields value={outflow} max={Math.min(due / 100, 1000000)} accounts={accounts}
                onChange={value => { request.current = null; setOutflow(value); }} />}
              <div className="flex flex-wrap items-end gap-2">
                <button className={financeButton}>Guardar</button>
                {editing.mode === "cost" && cost && !payments.length &&
                  <button type="button" className={financeButton} onClick={() => void save(true)}>Retirar costo</button>}
                <button type="button" className={financeButton} onClick={() => setEditing(null)}>Cerrar</button>
              </div>
            </fieldset>
          </form>}
        </div>;
      })}
    </>}
    {correcting && <SupplierPaymentCorrectionDialog storeId={storeId} payment={correcting} accounts={accounts}
      onClose={() => setCorrecting(null)}
      onSaved={count => {
        setCorrecting(null);
        setFeedback(count > 1 ? `Forma de pago corregida en los ${count} pagos de la liquidación.` : "Forma de pago corregida.");
        setData(null);
        setVersion(value => value + 1);
      }} />}
  </section>;
}
