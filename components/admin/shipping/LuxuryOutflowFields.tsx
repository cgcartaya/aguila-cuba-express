"use client";

import { easternToday, publicPaymentMethods } from "./LuxuryFolioControls";

export type OutflowDraft = { date: string; amount: string; method: string; reference: string };
export const emptyOutflow = (amount = ""): OutflowDraft => ({
  date: easternToday(), amount, method: "", reference: "",
});
export const financeField = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2";
export const financeButton = "min-h-10 rounded-lg border border-slate-300 px-3 py-2 font-bold disabled:opacity-50";
export const financePanel = "space-y-3 rounded-xl border border-slate-200 bg-white p-4";
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const financeMoney = (cents: number) => money.format(cents / 100);

export function financeCents(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : 0;
}

export default function LuxuryOutflowFields({ value, onChange, max = 1000000 }: {
  value: OutflowDraft; onChange: (value: OutflowDraft) => void; max?: number;
}) {
  return <>
    <label className="text-sm font-bold">Fecha del pago
      <input className={financeField} required type="date" max={easternToday()} value={value.date}
        onChange={event => onChange({ ...value, date: event.target.value })} />
    </label>
    <label className="text-sm font-bold">Importe (USD)
      <input className={financeField} required type="number" min="0.01" max={max} step="0.01" value={value.amount}
        onChange={event => onChange({ ...value, amount: event.target.value })} />
    </label>
    <label className="text-sm font-bold">Forma de pago
      <select className={financeField} required value={value.method} onChange={event => onChange({ ...value, method: event.target.value })}>
        <option value="">Seleccionar</option>{publicPaymentMethods.map(method => <option key={method}>{method}</option>)}
      </select>
    </label>
    <label className="text-sm font-bold">Referencia (opcional)
      <input className={financeField} maxLength={120} value={value.reference}
        onChange={event => onChange({ ...value, reference: event.target.value })} />
    </label>
  </>;
}
