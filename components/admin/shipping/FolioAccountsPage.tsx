"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import { easternToday } from "@/components/admin/shipping/LuxuryFolioControls";
import {
  accountTypeLabels, financeButton, financeCents, financeField, financeMoney, financePanel, type AccountType,
} from "@/components/admin/shipping/LuxuryOutflowFields";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";

// Facturación → Finanzas → Cuentas y traspasos.
// Las cuentas son las «cuentas internas» con que se cobra; con tipo y saldo inicial llevan saldo:
// suben con los cobros y traspasos que entran, bajan con gastos, pagos a proveedores, reembolsos y traspasos que salen.
// La tarjeta de crédito lleva saldo negativo (lo que se debe).

type Account = { id: string; name: string; active: boolean; type: AccountType | null; openingCents: number; openingOn: string | null; balanceCents: number | null };
type Movement = { on: string; kind: string; cents: number; label: string; refId: string | null; folioId: string | null };
type Transfer = { id: string; kind: "transfer" | "capital_in" | "owner_draw"; from_account_id: string | null; to_account_id: string | null;
  cents: number; transfer_on: string; reference: string | null; note: string | null };

const transferKinds = { transfer: "Traspaso entre cuentas", capital_in: "Inyección de capital", owner_draw: "Retiro de utilidades" } as const;

export default function FolioAccountsPage() {
  return <BillingGate manage unavailable="Cuentas no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <Accounts key={agency.id} storeId={agency.id} />}
  </BillingGate>;
}

function Accounts({ storeId }: { storeId: string }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([
      supabase.rpc("get_luxury_accounts", { p_store: storeId }),
      supabase.from("luxury_account_transfers").select("id,kind,from_account_id,to_account_id,cents,transfer_on,reference,note")
        .eq("store_id", storeId).order("transfer_on", { ascending: false }).order("recorded_at", { ascending: false }).limit(50).returns<Transfer[]>(),
    ]).then(([list, moves]) => {
      if (!active) return;
      setError(list.error?.message || moves.error?.message || "");
      setAccounts((list.data ?? []) as Account[]);
      setTransfers(moves.data ?? []);
    });
    return () => { active = false; };
  }, [storeId, version]);

  const refresh = () => setVersion(value => value + 1);
  const tracked = (accounts ?? []).filter(account => account.type);
  const nameOf = (id: string | null) => accounts?.find(account => account.id === id)?.name ?? "—";
  const cash = tracked.filter(account => account.type !== "card").reduce((sum, account) => sum + (account.balanceCents ?? 0), 0);
  const debt = tracked.filter(account => account.type === "card").reduce((sum, account) => sum + (account.balanceCents ?? 0), 0);

  async function removeTransfer(transfer: Transfer) {
    if (!window.confirm(`¿Borrar «${transferKinds[transfer.kind]}» de ${financeMoney(transfer.cents)} del ${transfer.transfer_on}? Queda en el historial.`)) return;
    let { error: cause } = await supabase.rpc("delete_luxury_account_transfer", { p_store: storeId, p_id: transfer.id, p_reason: null });
    if (cause?.message.includes("mes está cerrado")) {
      const reason = window.prompt("El mes está cerrado. Escribe el motivo para borrar el traspaso:")?.trim();
      if (!reason) return;
      ({ error: cause } = await supabase.rpc("delete_luxury_account_transfer", { p_store: storeId, p_id: transfer.id, p_reason: reason }));
    }
    if (cause) { setError(cause.message); return; }
    refresh();
  }

  return <main className="mx-auto max-w-6xl space-y-4 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" title="Cuentas y traspasos"
      description="Saldo de cada cuenta: cobros, gastos, pagos a proveedores y traspasos."
      actions={<Link href="/admin/facturacion/finanzas" className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold">Volver a Finanzas</Link>} />
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!accounts ? !error && <p role="status">Cargando cuentas…</p> : <>
      {tracked.length > 0 && <dl className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-3"><dt className="text-sm">Dinero en cuentas</dt>
          <dd className="text-xl font-black tabular-nums">{financeMoney(cash)}</dd></div>
        <div className="rounded-xl border border-slate-200 bg-white p-3"><dt className="text-sm">Deuda en tarjetas</dt>
          <dd className="text-xl font-black tabular-nums">{financeMoney(-debt)}</dd></div>
      </dl>}
      <AccountList storeId={storeId} accounts={accounts} onSaved={refresh} onOpen={setSelected} />
      {tracked.length > 0 && <TransferForm storeId={storeId} accounts={tracked.filter(account => account.active)} onSaved={refresh} />}
      {selected && <AccountMovements key={selected + version} storeId={storeId} account={accounts.find(account => account.id === selected)!}
        onClose={() => setSelected("")} />}
      <section className={financePanel}>
        <h2 className="text-lg font-black text-[#061b3a]">Traspasos recientes</h2>
        {transfers.length ? <div className="overflow-x-auto"><table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="bg-slate-50"><tr>{["Fecha", "Tipo", "Sale de", "Entra a", "Importe", "Nota", ""].map(header =>
            <th key={header} scope="col" className="px-3 py-2">{header}</th>)}</tr></thead>
          <tbody className="divide-y">{transfers.map(transfer => <tr key={transfer.id}>
            <td className="px-3 py-2">{transfer.transfer_on}</td>
            <td className="px-3 py-2">{transferKinds[transfer.kind]}</td>
            <td className="px-3 py-2">{transfer.from_account_id ? nameOf(transfer.from_account_id) : "—"}</td>
            <td className="px-3 py-2">{transfer.to_account_id ? nameOf(transfer.to_account_id) : "—"}</td>
            <td className="px-3 py-2 tabular-nums">{financeMoney(transfer.cents)}</td>
            <td className="px-3 py-2">{[transfer.note, transfer.reference].filter(Boolean).join(" · ")}</td>
            <td className="px-3 py-2"><button type="button" className="rounded border border-red-300 px-2 py-1 text-xs font-bold text-red-800"
              onClick={() => void removeTransfer(transfer)}>Borrar</button></td>
          </tr>)}</tbody>
        </table></div> : <p className="text-sm text-slate-600">Todavía no hay traspasos.</p>}
      </section>
    </>}
  </main>;
}

function AccountList({ storeId, accounts, onSaved, onOpen }: {
  storeId: string; accounts: Account[]; onSaved: () => void; onOpen: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: "", type: "" as AccountType | "", opening: "", openingOn: easternToday() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function start(account?: Account) {
    setError("");
    setEditing(account?.id ?? "new");
    setDraft({
      name: account?.name ?? "", type: account?.type ?? "",
      opening: account ? (Math.abs(account.openingCents) / 100).toFixed(2) : "0.00",
      openingOn: account?.openingOn ?? `${easternToday().slice(0, 7)}-01`,
    });
  }

  async function save() {
    if (busy || !draft.type) return;
    const cents = financeCents(draft.opening);
    if (!/^\d+(?:\.\d{1,2})?$/.test(draft.opening)) { setError("Escribe el saldo inicial (puede ser 0)."); return; }
    setBusy(true);
    setError("");
    const { error: cause } = await supabase.rpc("save_luxury_account", {
      p_store: storeId, p_id: editing === "new" ? null : editing, p_name: draft.name.trim() || null, p_type: draft.type,
      // La tarjeta guarda lo que se debe como saldo negativo.
      p_opening_cents: draft.type === "card" ? -cents : cents, p_opening_on: draft.openingOn,
    });
    setBusy(false);
    if (cause) { setError(cause.message); return; }
    toast.success("Cuenta guardada.");
    setEditing(null);
    onSaved();
  }

  return <section className={financePanel}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-black text-[#061b3a]">Cuentas</h2>
      <button type="button" className={financeButton} onClick={() => start()}>+ Agregar cuenta</button>
    </div>
    <p className="text-sm text-slate-600">Ponle tipo y saldo inicial a cada cuenta. Desde esa fecha, cada cobro, gasto, pago a proveedor y traspaso mueve su saldo.</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[40rem] text-left text-sm">
      <thead className="bg-slate-50"><tr>{["Cuenta", "Tipo", "Saldo inicial", "Saldo actual", ""].map(header =>
        <th key={header} scope="col" className="px-3 py-2">{header}</th>)}</tr></thead>
      <tbody className="divide-y">{accounts.map(account => <tr key={account.id} className={account.active ? "" : "text-slate-400"}>
        <td className="px-3 py-2 font-bold">{account.name}{!account.active && " (inactiva)"}</td>
        <td className="px-3 py-2">{account.type ? accountTypeLabels[account.type] : <span className="text-amber-800">Sin configurar</span>}</td>
        <td className="px-3 py-2 tabular-nums">{account.type ? `${financeMoney(account.type === "card" ? -account.openingCents : account.openingCents)}${account.type === "card" ? " de deuda" : ""} · ${account.openingOn}` : "—"}</td>
        <td className="px-3 py-2 font-black tabular-nums">{account.balanceCents === null ? "—"
          : account.type === "card" ? `${financeMoney(-account.balanceCents)} de deuda` : financeMoney(account.balanceCents)}</td>
        <td className="px-3 py-2"><span className="flex flex-wrap gap-1">
          <button type="button" className="rounded border border-slate-300 px-2 py-1 text-xs font-bold" onClick={() => start(account)}>
            {account.type ? "Editar" : "Configurar"}</button>
          {account.type && <button type="button" className="rounded border border-slate-300 px-2 py-1 text-xs font-bold" onClick={() => onOpen(account.id)}>Movimientos</button>}
        </span></td>
      </tr>)}</tbody>
    </table></div>
    {editing && <form className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="text-sm font-bold">Nombre
        <input className={financeField} required={editing === "new"} maxLength={100} value={draft.name}
          onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Ej.: Chase Checking" />
      </label>
      <label className="text-sm font-bold">Tipo
        <select className={financeField} required value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as AccountType })}>
          <option value="">Seleccionar</option>
          {(Object.keys(accountTypeLabels) as AccountType[]).map(type => <option key={type} value={type}>{accountTypeLabels[type]}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">{draft.type === "card" ? "Deuda inicial (USD)" : "Saldo inicial (USD)"}
        <input className={financeField} required type="number" min="0" step="0.01" value={draft.opening}
          onChange={event => setDraft({ ...draft, opening: event.target.value })} />
      </label>
      <label className="text-sm font-bold">Fecha del saldo inicial
        <input className={financeField} required type="date" max={easternToday()} value={draft.openingOn}
          onChange={event => setDraft({ ...draft, openingOn: event.target.value })} />
      </label>
      <p className="text-xs text-slate-600 sm:col-span-2 lg:col-span-4">Solo cuentan los movimientos desde esa fecha. Lo registrado antes sin cuenta no cambia el saldo.</p>
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2 lg:col-span-4">{error}</p>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <button className={financeButton} disabled={busy}>{busy ? "Guardando…" : "Guardar cuenta"}</button>
        <button type="button" className={financeButton} onClick={() => setEditing(null)}>Cancelar</button>
      </div>
    </form>}
  </section>;
}

function TransferForm({ storeId, accounts, onSaved }: { storeId: string; accounts: Account[]; onSaved: () => void }) {
  const [kind, setKind] = useState<keyof typeof transferKinds>("transfer");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(easternToday());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useRef<string | null>(null);

  async function save() {
    const cents = financeCents(amount);
    if (busy || !cents) return;
    setBusy(true);
    setError("");
    id.current ??= crypto.randomUUID();
    const { error: cause } = await supabase.rpc("save_luxury_account_transfer", {
      p_store: storeId, p_id: id.current, p_kind: kind,
      p_from: kind === "capital_in" ? null : from || null, p_to: kind === "owner_draw" ? null : to || null,
      p_cents: cents, p_on: on, p_reference: reference, p_note: note,
    });
    setBusy(false);
    if (cause) { setError(cause.message); return; }
    id.current = null;
    setAmount("");
    setReference("");
    setNote("");
    toast.success(`${transferKinds[kind]} registrado.`);
    onSaved();
  }

  return <details className={financePanel}>
    <summary className="cursor-pointer font-bold">Registrar traspaso, inyección de capital o retiro de utilidades</summary>
    <p className="text-sm text-slate-600">Ejemplos: de Zelle a Cash para pagar a un proveedor en efectivo, de checking a saving, pagar la tarjeta desde checking,
      poner capital en la cuenta o retirar utilidades.</p>
    <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="text-sm font-bold">Tipo
        <select className={financeField} value={kind} onChange={event => { id.current = null; setKind(event.target.value as keyof typeof transferKinds); }}>
          {(Object.keys(transferKinds) as (keyof typeof transferKinds)[]).map(item => <option key={item} value={item}>{transferKinds[item]}</option>)}
        </select>
      </label>
      {kind !== "capital_in" && <label className="text-sm font-bold">Sale de
        <select className={financeField} required value={from} onChange={event => { id.current = null; setFrom(event.target.value); }}>
          <option value="">Seleccionar</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </label>}
      {kind !== "owner_draw" && <label className="text-sm font-bold">Entra a
        <select className={financeField} required value={to} onChange={event => { id.current = null; setTo(event.target.value); }}>
          <option value="">Seleccionar</option>{accounts.filter(account => kind !== "transfer" || account.id !== from)
            .map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </label>}
      <label className="text-sm font-bold">Importe (USD)
        <input className={financeField} required type="number" min="0.01" step="0.01" value={amount}
          onChange={event => { id.current = null; setAmount(event.target.value); }} />
      </label>
      <label className="text-sm font-bold">Fecha
        <input className={financeField} required type="date" max={easternToday()} value={on} onChange={event => { id.current = null; setOn(event.target.value); }} />
      </label>
      <label className="text-sm font-bold">Referencia (opcional)
        <input className={financeField} maxLength={120} value={reference} onChange={event => { id.current = null; setReference(event.target.value); }} />
      </label>
      <label className="text-sm font-bold sm:col-span-2">Nota (opcional)
        <input className={financeField} maxLength={300} value={note} onChange={event => { id.current = null; setNote(event.target.value); }}
          placeholder="Ej.: pago al proveedor en cash" />
      </label>
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2 lg:col-span-3">{error}</p>}
      <button className={financeButton + " justify-self-start"} disabled={busy}>{busy ? "Guardando…" : "Registrar"}</button>
    </form>
  </details>;
}

function AccountMovements({ storeId, account, onClose }: { storeId: string; account: Account; onClose: () => void }) {
  const [from, setFrom] = useState(`${easternToday().slice(0, 7)}-01`);
  const [until, setUntil] = useState("");
  const [range, setRange] = useState({ from, until });
  const [data, setData] = useState<{ startingCents: number; from: string; movements: Movement[] } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_luxury_account_movements", {
      p_store: storeId, p_account: account.id, p_from: range.from || null, p_until: range.until || null,
    }).then(({ data: result, error: cause }) => {
      if (!active) return;
      setError(cause?.message ?? "");
      setData(cause ? null : result as { startingCents: number; from: string; movements: Movement[] });
    });
    return () => { active = false; };
  }, [storeId, account.id, range]);

  // Saldo después de cada movimiento.
  const balances = (data?.movements ?? []).reduce<number[]>((list, movement) =>
    [...list, (list.at(-1) ?? data?.startingCents ?? 0) + movement.cents], []);
  const sign = account.type === "card" ? -1 : 1;
  return <section className={financePanel} aria-label={`Movimientos de ${account.name}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-black text-[#061b3a]">Movimientos · {account.name}</h2>
      <button type="button" className={financeButton} onClick={onClose}>Cerrar</button>
    </div>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); setRange({ from, until }); }}>
      <label className="text-sm font-bold">Desde<input type="date" className={financeField} value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label className="text-sm font-bold">Hasta<input type="date" className={financeField} value={until} onChange={event => setUntil(event.target.value)} /></label>
      <button className={financeButton}>Ver</button>
    </form>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {data && <div className="overflow-x-auto"><table className="w-full min-w-[36rem] text-left text-sm">
      <thead className="bg-slate-50"><tr>{["Fecha", "Movimiento", "Importe", account.type === "card" ? "Deuda" : "Saldo"].map(header =>
        <th key={header} scope="col" className="px-3 py-2">{header}</th>)}</tr></thead>
      <tbody className="divide-y">
        <tr><td className="px-3 py-2">{data.from}</td><td className="px-3 py-2 text-slate-600">Saldo al inicio del período</td><td />
          <td className="px-3 py-2 font-bold tabular-nums">{financeMoney(sign * data.startingCents)}</td></tr>
        {data.movements.map((movement, index) => {
          return <tr key={`${movement.refId}-${index}`}>
            <td className="px-3 py-2">{movement.on}</td>
            <td className="px-3 py-2">{movement.label}</td>
            <td className={`px-3 py-2 tabular-nums ${movement.cents < 0 ? "text-red-800" : "text-emerald-800"}`}>{financeMoney(movement.cents)}</td>
            <td className="px-3 py-2 font-bold tabular-nums">{financeMoney(sign * balances[index])}</td>
          </tr>;
        })}
      </tbody>
    </table></div>}
  </section>;
}
