"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { publicPaymentMethods } from "./LuxuryFolioControls";
import { accountTypeLabels, financeButton, financeField, financeMoney, methodForAccount, type LuxuryAccount } from "./LuxuryOutflowFields";

export type CorrectablePayment = {
  id: string; cents: number; paid_on: string; method: string; reference?: string | null;
  account_id?: string | null; settlement_id?: string | null;
};
export type PaymentCorrection = {
  id: string; payment_ids: string[]; reason: string; occurred_at: string;
  before: { method: string; accountName?: string | null }; after: { method: string; accountName?: string | null };
};

/** Corrige método, cuenta y referencia de un pago a proveedor ya registrado. El importe y la fecha no cambian. */
export default function SupplierPaymentCorrectionDialog({ storeId, payment, accounts, onClose, onSaved }: {
  storeId: string; payment: CorrectablePayment; accounts: LuxuryAccount[];
  onClose: () => void; onSaved: (count: number) => void;
}) {
  const settlement = Boolean(payment.settlement_id);
  const [method, setMethod] = useState(payment.method);
  const [accountId, setAccountId] = useState(payment.account_id ?? "");
  // En una liquidación la referencia guardada lleva el prefijo «Liquidación viaje N»: solo se edita la parte libre.
  const [reference, setReference] = useState((payment.reference ?? "").replace(/^Liquidación viaje [^·]*(?: · )?/, ""));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<string | null>(null);
  const first = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const usable = accounts.filter(account => account.active || account.id === payment.account_id);
  const tracked = usable.some(account => account.account_type);
  const changed = method !== payment.method || (accountId || null) !== (payment.account_id ?? null)
    || reference.trim() !== (payment.reference ?? "").replace(/^Liquidación viaje [^·]*(?: · )?/, "").trim();
  const canSave = changed && method && reason.trim().length >= 3 && (!tracked || accountId) && !busy;
  const accountName = (id?: string | null) => accounts.find(account => account.id === id)?.name;

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError("");
    request.current ??= crypto.randomUUID();
    const { data, error: cause } = await supabase.rpc("correct_folio_supplier_payment", {
      p_store: storeId, p_payment: payment.id, p_request: request.current, p_method: method,
      p_account: accountId || null, p_reference: reference, p_reason: reason,
    });
    setBusy(false);
    if (cause) { setError(cause.message); return; }
    onSaved(Array.isArray(data?.paymentIds) ? data.paymentIds.length : 1);
  }

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={event => {
    if (event.target === event.currentTarget && !busy) onClose();
  }}>
    <div role="dialog" aria-modal="true" aria-labelledby="supplier-payment-fix-title"
      className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
      <div>
        <h3 id="supplier-payment-fix-title" className="text-lg font-black text-[#061b3a]">Editar pago al proveedor</h3>
        <p className="text-sm text-slate-600">Corrige cómo se pagó. El importe y la fecha se conservan; no se crea otro pago.</p>
      </div>
      <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-sm">
        <div><dt className="text-slate-600">Importe</dt><dd className="font-black">{financeMoney(payment.cents)}</dd></div>
        <div><dt className="text-slate-600">Fecha</dt><dd className="font-black">{payment.paid_on}</dd></div>
        <div><dt className="text-slate-600">Forma de pago actual</dt><dd className="font-bold">{payment.method}</dd></div>
        <div><dt className="text-slate-600">Cuenta actual</dt><dd className="font-bold">{accountName(payment.account_id) ?? "Sin cuenta"}</dd></div>
      </dl>
      {settlement && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        Este pago salió de una liquidación de viaje. La corrección se aplica a la liquidación completa y a todos sus pagos.
      </p>}
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset className="grid gap-3" disabled={busy}>
          <label className="text-sm font-bold">Nueva forma de pago
            <select ref={first} className={financeField} required value={method} onChange={event => { request.current = null; setMethod(event.target.value); }}>
              {publicPaymentMethods.map(option => <option key={option}>{option}</option>)}
            </select>
          </label>
          {usable.length > 0 && <label className="text-sm font-bold">Cuenta de donde salió el dinero
            <select className={financeField} required={tracked} value={accountId} onChange={event => {
              request.current = null;
              const account = usable.find(item => item.id === event.target.value);
              setAccountId(event.target.value);
              if (account && method === payment.method) setMethod(methodForAccount(account) || method);
            }}>
              <option value="">{tracked ? "Seleccionar" : "Sin cuenta"}</option>
              {usable.map(account => <option key={account.id} value={account.id}>{account.name}
                {account.account_type ? ` · ${accountTypeLabels[account.account_type]}` : ""}</option>)}
            </select>
          </label>}
          <label className="text-sm font-bold">Referencia (opcional)
            <input className={financeField} maxLength={100} value={reference} onChange={event => { request.current = null; setReference(event.target.value); }} />
          </label>
          <label className="text-sm font-bold">Motivo de la corrección
            <textarea className={financeField} required minLength={3} maxLength={300} rows={2} value={reason}
              placeholder="Ej.: se registró como Cash pero se pagó por Zelle"
              onChange={event => { request.current = null; setReason(event.target.value); }} />
          </label>
        </fieldset>
        {error && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
        {!changed && <p className="text-sm text-slate-600">Cambia la forma de pago, la cuenta o la referencia para guardar.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={financeButton} disabled={busy} onClick={onClose}>Cancelar</button>
          <button className={financeButton + " bg-[#061b3a] text-white"} disabled={!canSave} aria-busy={busy}>
            {busy ? "Guardando…" : "Guardar corrección"}
          </button>
        </div>
      </form>
    </div>
  </div>;
}
