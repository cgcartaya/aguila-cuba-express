"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { easternToday, publicPaymentMethods } from "./LuxuryFolioControls";

export type OutflowDraft = { date: string; amount: string; method: string; reference: string; accountId?: string };
export const emptyOutflow = (amount = ""): OutflowDraft => ({
  date: easternToday(), amount, method: "", reference: "", accountId: "",
});
export const financeField = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2";
export const financeButton = "min-h-10 rounded-lg border border-slate-300 px-3 py-2 font-bold disabled:opacity-50";
export const financePanel = "space-y-3 rounded-xl border border-slate-200 bg-white p-4";
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const financeMoney = (cents: number) => money.format(cents / 100);

export function financeCents(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : 0;
}

/** Cuentas de la agencia (las «cuentas internas» de cobro) con su tipo para llevar saldo. */
export type AccountType = "cash" | "checking" | "saving" | "card" | "digital";
export type LuxuryAccount = { id: string; name: string; account_type: AccountType | null; active: boolean };
export const accountTypeLabels: Record<AccountType, string> = {
  cash: "Efectivo", checking: "Banco (checking)", saving: "Ahorros (saving)", card: "Tarjeta de crédito", digital: "Digital (Zelle, Cash App, Square…)",
};

/** Forma de pago que suele corresponder a cada cuenta (se puede cambiar). */
export function methodForAccount(account?: Pick<LuxuryAccount, "name" | "account_type">) {
  if (!account) return "";
  const name = account.name.toLowerCase();
  if (name.includes("zelle")) return "Zelle";
  if (name.includes("cash app")) return "Cash App";
  if (account.account_type === "cash") return "Cash";
  if (account.account_type === "card" || name.includes("square")) return "Crédito o débito";
  return "Transferencia bancaria";
}

export function useLuxuryAccounts(storeId: string) {
  const [accounts, setAccounts] = useState<LuxuryAccount[]>([]);
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("luxury_folio_options").select("id,name,account_type,active")
      .eq("store_id", storeId).eq("kind", "method").order("name").returns<LuxuryAccount[]>()).then(({ data }) => {
      if (active) setAccounts(data ?? []);
    });
    return () => { active = false; };
  }, [storeId]);
  return accounts;
}

export default function LuxuryOutflowFields({ value, onChange, max = 1000000, accounts, hideAmount = false }: {
  value: OutflowDraft; onChange: (value: OutflowDraft) => void; max?: number;
  /** Cuentas de la agencia: si alguna tiene tipo, se pide de qué cuenta sale el dinero. */
  accounts?: LuxuryAccount[]; hideAmount?: boolean;
}) {
  const usable = (accounts ?? []).filter(account => account.active || account.id === value.accountId);
  const tracked = usable.some(account => account.account_type);
  return <>
    {usable.length > 0 && <label className="text-sm font-bold">Cuenta de donde sale el dinero
      <select className={financeField} required={tracked} value={value.accountId ?? ""} onChange={event => {
        const account = usable.find(item => item.id === event.target.value);
        onChange({ ...value, accountId: event.target.value, method: value.method || methodForAccount(account) });
      }}>
        <option value="">{tracked ? "Seleccionar" : "Sin cuenta"}</option>
        {usable.map(account => <option key={account.id} value={account.id}>{account.name}
          {account.account_type ? ` · ${accountTypeLabels[account.account_type]}` : ""}</option>)}
      </select>
    </label>}
    <label className="text-sm font-bold">Fecha del pago
      <input className={financeField} required type="date" max={easternToday()} value={value.date}
        onChange={event => onChange({ ...value, date: event.target.value })} />
    </label>
    {!hideAmount && <label className="text-sm font-bold">Importe (USD)
      <input className={financeField} required type="number" min="0.01" max={max} step="0.01" value={value.amount}
        onChange={event => onChange({ ...value, amount: event.target.value })} />
    </label>}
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
