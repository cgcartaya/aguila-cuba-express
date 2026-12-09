"use client";

import { Ban, Printer, Receipt } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import type { AccessStore } from "@/lib/admin/access";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

// Estado de cuenta entre la agencia principal y una agencia hija.
//   Cargos: la parte de la principal de cada factura de la hija. Abonos: pagos que registra la principal.
// La principal lo abre desde Agencias hijas (y registra o anula pagos); la hija lo ve en
// Facturación → Cuenta con mi agencia principal (solo lectura).

type Movement =
  | { kind: "charge"; date: string; folioId: string; folio: number; customer: string; totalCents: number; cents: number }
  | { kind: "adjustment"; date: string; id: string; cents: number; reason: string; sourceId: string; sourceKind: "charge" | "payment"; actor: string | null; actorName?: string | null }
  | { kind: "payment"; date: string; id: string; cents: number; method: string; reference: string | null; notes: string | null; voided: boolean; voidReason: string | null };
export type Statement = {
  linked?: boolean; parentId?: string; parentName: string; childName: string; canRecord: boolean;
  from?: string; until?: string; closedAt?: string;
  adjustmentsCents?: number;
  openingCents: number; closingCents: number; balanceCents: number; chargesCents: number; paymentsCents: number; movements: Movement[];
};

const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format(Number(cents ?? 0) / 100);
const folioNumber = (value: number) => "#" + String(value).padStart(6, "0");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const buttonDark = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white hover:bg-[#0b2a55] disabled:opacity-50";

/** Vista del estado de cuenta. `parentId` + `childId` para la principal; solo `childId` para la hija. */
export function AgencyStatementView({
  parentId, childId, initialFrom = "", initialUntil = "", readOnly = false, onChanged, onFolio,
}: {
  parentId?: string; childId: string; initialFrom?: string; initialUntil?: string; readOnly?: boolean;
  onChanged?: () => void; onFolio?: (id: string) => void;
}) {
  const [from, setFrom] = useState(initialFrom);
  const [until, setUntil] = useState(initialUntil);
  const [closing, setClosing] = useState<Statement | null>(null);
  const [months, setMonths] = useState<{ month: string }[]>([]);
  const [month, setMonth] = useState("");
  const [data, setData] = useState<Statement | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [payment, setPayment] = useState({ amount: "", receivedOn: today(), method: "", reference: "", notes: "" });
  const [paymentId, setPaymentId] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);

  useEffect(() => {
    let active = true;
    const request = parentId
      ? supabase.rpc("get_parent_child_statement", { p_parent: parentId, p_child: childId, p_from: from || null, p_until: until || null })
      : supabase.rpc("get_my_parent_statement", { p_child: childId, p_from: from || null, p_until: until || null });
    void request.then(({ data: value, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      setError("");
      setData(value as Statement);
    });
    return () => { active = false; };
  }, [parentId, childId, from, until, reload]);

  const accountParent = parentId || data?.parentId;
  useEffect(() => {
    if (!accountParent) return;
    let active = true;
    void supabase.rpc("list_parent_child_closings", { p_parent: accountParent, p_child: childId })
      .then(({ data: value, error: cause }) => {
        if (!active) return;
        if (cause) setError(cause.message);
        else setMonths(value ?? []);
      });
    return () => { active = false; };
  }, [accountParent, childId, reload]);

  async function loadClosing(save: boolean, selectedMonth: string) {
    if (!accountParent || !selectedMonth || saving) return;
    setSaving(true);
    setError("");
    const { data: value, error: cause } = await supabase.rpc(
      save ? "save_parent_child_closing" : "get_parent_child_closing",
      { p_parent: accountParent, p_child: childId, p_month: selectedMonth },
    );
    setSaving(false);
    if (cause || !value) return setError(cause?.message ?? "El cierre no está disponible.");
    setClosing(value as Statement);
    if (save) setReload(value => value + 1);
  }

  const visible = closing ?? data;
  const canRecord = !readOnly && !closing && Boolean(data?.canRecord && parentId);
  // Saldo después de cada movimiento (los pagos anulados no cuentan).
  const rows = useMemo(() => {
    let balance = Number(visible?.openingCents ?? 0);
    const entries: { movement: Movement; balance: number }[] = [];
    for (const movement of visible?.movements ?? []) {
      const change = movement.kind === "payment" ? (movement.voided ? 0 : -Number(movement.cents)) : Number(movement.cents);
      balance += change;
      entries.push({ movement, balance });
    }
    return entries;
  }, [visible]);

  function exportCsv() {
    if (!visible) return;
    const csvCell = (value: string | number) => {
      const text = String(value);
      const safe = typeof value === "string" && /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const entries = [
      ["Estado de cuenta", visible.childName, visible.parentName, visible.from ?? from, visible.until ?? until],
      ["Saldo inicial (USD)", Number(visible.openingCents) / 100],
      ["Cargos (USD)", Number(visible.chargesCents) / 100],
      ["Abonos (USD)", Number(visible.paymentsCents) / 100],
      ["Ajustes (USD)", Number(visible.adjustmentsCents ?? 0) / 100],
      ["Saldo al corte (USD)", Number(visible.closingCents) / 100],
      ["Fecha", "Movimiento", "Cliente o referencia", "Cargo (USD)", "Abono (USD)", "Ajuste (USD)", "Saldo (USD)"],
      ...rows.map(({ movement, balance }) => movement.kind === "charge"
        ? [movement.date, folioNumber(movement.folio), movement.customer, movement.cents / 100, "", "", balance / 100]
        : movement.kind === "payment"
          ? [movement.date, movement.method, movement.reference ?? "", "", movement.voided ? 0 : movement.cents / 100, "", balance / 100]
          : [movement.date, movement.actorName ? `${movement.reason} · ${movement.actorName}` : movement.reason, movement.sourceId, "", "", movement.cents / 100, balance / 100]),
    ];
    const url = URL.createObjectURL(new Blob(["\uFEFF", entries.map(row => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `estado-de-cuenta-${visible.until ?? until ?? today()}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportPdf() {
    if (!visible) return;
    try {
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF({ unit: "pt", format: "letter" });
      const left = 40;
      const right = pdf.internal.pageSize.getWidth() - left;
      const bottom = pdf.internal.pageSize.getHeight() - left;
      let y = 48;
      const write = (line: string, size = 10) => {
        pdf.setFontSize(size);
        for (const part of pdf.splitTextToSize(line, right - left) as string[]) {
          if (y + size > bottom) {
            pdf.addPage();
            y = 48;
          }
          pdf.text(part, left, y);
          y += size + 5;
        }
      };
      write(closing ? "Cierre de estado de cuenta" : "Estado de cuenta", 18);
      write(`${visible.childName} · ${visible.parentName}`, 13);
      write(`${visible.from || from || "Inicio"} a ${visible.until || until || today()}`);
      write(`Saldo inicial ${money(visible.openingCents)}  ·  Cargos ${money(visible.chargesCents)}  ·  Abonos ${money(visible.paymentsCents)}`);
      write(`Ajustes ${money(visible.adjustmentsCents)}  ·  Saldo al corte ${money(visible.closingCents)}`);
      if (!closing) write(`Saldo actual ${money(visible.balanceCents)}`);
      y += 10;
      write("Movimientos", 13);
      for (const { movement, balance } of rows) {
        const description = movement.kind === "charge"
          ? `Factura ${folioNumber(movement.folio)} · ${movement.customer}`
          : movement.kind === "adjustment" ? [movement.reason, movement.actorName].filter(Boolean).join(" · ")
          : `Abono · ${movement.method}${movement.reference ? ` · ${movement.reference}` : ""}${movement.voided ? " (anulado)" : ""}`;
        write(`${movement.date}  ·  ${description}  ·  ${money(movement.cents)}  ·  Saldo ${money(balance)}`);
      }
      pdf.save(`estado-de-cuenta-${visible.until || until || today()}.pdf`);
    } catch {
      setError("No se pudo exportar el PDF.");
    }
  }

  async function record() {
    if (!parentId) return;
    const cents = Math.round(Number(payment.amount.replace(",", ".")) * 100);
    if (!Number.isFinite(cents) || cents < 1) return setError("Escribe el importe del pago.");
    if (!payment.method.trim()) return setError("Indica la forma de pago.");
    setSaving(true);
    setError("");
    const { error: cause } = await supabase.rpc("record_parent_child_payment", {
      p_parent: parentId, p_child: childId, p_id: paymentId, p_cents: cents, p_received_on: payment.receivedOn,
      p_method: payment.method.trim(), p_reference: payment.reference.trim() || null, p_notes: payment.notes.trim() || null,
    });
    setSaving(false);
    if (cause) return setError(cause.message);
    setPayment({ amount: "", receivedOn: today(), method: payment.method, reference: "", notes: "" });
    setPaymentId(crypto.randomUUID());
    toast.success(`Pago de ${money(cents)} registrado.`);
    setReload(value => value + 1);
    onChanged?.();
  }

  async function voidPayment() {
    if (!parentId || !voiding) return;
    if (!voiding.reason.trim()) return setError("Indica el motivo de la anulación.");
    setSaving(true);
    const { error: cause } = await supabase.rpc("void_parent_child_payment", { p_parent: parentId, p_payment: voiding.id, p_reason: voiding.reason.trim() });
    setSaving(false);
    if (cause) return setError(cause.message);
    setVoiding(null);
    toast.success("Pago anulado.");
    setReload(value => value + 1);
    onChanged?.();
  }

  if (data && data.linked === false) return <p className="text-sm text-slate-600">Esta agencia no está vinculada a una agencia principal.</p>;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-2 print:hidden">
      <label className="text-xs font-bold text-slate-600">Desde<input type="date" className={input} value={from} max={until || undefined} onChange={e => setFrom(e.target.value)} /></label>
      <label className="text-xs font-bold text-slate-600">Hasta<input type="date" className={input} value={until} min={from || undefined} onChange={e => setUntil(e.target.value)} /></label>
      {(from || until) && <button type="button" className={button} onClick={() => { setFrom(""); setUntil(""); }}>Todo el historial</button>}
      <button type="button" className={button} disabled={!visible} onClick={() => void exportPdf()}><Printer size={16} aria-hidden="true" />Exportar PDF</button>
      <button type="button" className={button} disabled={!visible} onClick={exportCsv}>Exportar CSV</button>
    </div>
    {accountParent && (months.length > 0 || canRecord) && <div className="flex flex-wrap items-end gap-2 print:hidden">
      {months.length > 0 && <label className="text-xs font-bold text-slate-600">Cierres emitidos
        <select className={input} value={closing?.from ?? ""} disabled={saving}
          onChange={event => event.target.value ? void loadClosing(false, event.target.value) : setClosing(null)}>
          <option value="">Estado de cuenta actual</option>
          {months.map(entry => <option key={entry.month} value={entry.month}>{entry.month.slice(0, 7)}</option>)}
        </select>
      </label>}
      {canRecord && <>
        <label className="text-xs font-bold text-slate-600">Mes a cerrar
          <input className={input} type="month" value={month} onChange={event => setMonth(event.target.value)} />
        </label>
        <button type="button" className={button} disabled={!month || saving}
          onClick={() => void loadClosing(true, month + "-01")}>Emitir cierre</button>
      </>}
    </div>}
    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    {!visible ? !error && <p className="text-sm text-slate-500">Cargando estado de cuenta…</p> : <>
      <p className="hidden text-lg font-black print:block">Estado de cuenta · {visible.childName} con {visible.parentName}{(visible.from || from || until) ? ` · ${visible.from || from || "inicio"} a ${visible.until || until || "hoy"}` : ""}</p>
      {closing && <p className="font-semibold">Cierre emitido · {closing.from?.slice(0, 7)}</p>}
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Box label="Saldo inicial" value={money(visible.openingCents)} />
        <Box label={`Parte de ${visible.parentName}`} value={money(visible.chargesCents)} />
        <Box label="Pagos recibidos" value={money(visible.paymentsCents)} />
        {Boolean(visible.adjustmentsCents) && <Box label="Ajustes del período" value={money(visible.adjustmentsCents)} />}
        <Box label="Saldo al corte" value={money(visible.closingCents)} tone={Number(visible.closingCents) > 0 ? "due" : "ok"} />
        {!closing && <Box label="Saldo pendiente hoy" value={money(visible.balanceCents)} />}
      </dl>

      {canRecord && <section className="rounded-2xl border border-slate-200 bg-white p-4 print:hidden" aria-label="Registrar pago">
        <h3 className="text-sm font-black text-slate-900">Registrar pago de {visible.childName}</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-[8rem_10rem_1fr_1fr_auto] sm:items-end">
          <label className="text-xs font-bold text-slate-600">Importe (USD)<input className={input} inputMode="decimal" value={payment.amount}
            onChange={e => setPayment(current => ({ ...current, amount: e.target.value }))} /></label>
          <label className="text-xs font-bold text-slate-600">Fecha<input type="date" className={input} max={today()} value={payment.receivedOn}
            onChange={e => setPayment(current => ({ ...current, receivedOn: e.target.value }))} /></label>
          <label className="text-xs font-bold text-slate-600">Forma de pago<input className={input} list="statement-methods" value={payment.method} placeholder="Zelle, efectivo, transferencia…"
            onChange={e => setPayment(current => ({ ...current, method: e.target.value }))} /></label>
          <label className="text-xs font-bold text-slate-600">Referencia (opcional)<input className={input} value={payment.reference}
            onChange={e => setPayment(current => ({ ...current, reference: e.target.value }))} /></label>
          <button type="button" className={buttonDark} disabled={saving} onClick={() => void record()}><Receipt size={16} aria-hidden="true" />{saving ? "Guardando…" : "Registrar"}</button>
        </div>
        <datalist id="statement-methods"><option value="Zelle" /><option value="Efectivo" /><option value="Transferencia" /><option value="Cheque" /></datalist>
      </section>}

      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white" aria-label="Movimientos">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-2">Fecha</th><th className="px-4 py-2">Movimiento</th><th className="px-4 py-2 text-right">Cargo</th>
              <th className="px-4 py-2 text-right">Pago</th><th className="px-4 py-2 text-right">Ajuste</th><th className="px-4 py-2 text-right">Saldo</th>{canRecord && <th className="px-4 py-2 print:hidden" />}</tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={canRecord ? 7 : 6} className="px-4 py-6 text-center text-slate-500">Sin movimientos en este período.</td></tr>
              : rows.map(({ movement, balance }) => <tr key={movement.kind === "charge" ? movement.folioId : movement.id}
                className={"border-t border-slate-100 " + (movement.kind === "payment" && movement.voided ? "text-slate-400 line-through" : "")}>
                <td className="px-4 py-2 whitespace-nowrap">{movement.date}</td>
                <td className="px-4 py-2">{movement.kind === "charge"
                  ? <>Factura {onFolio ? <button type="button" className="font-mono font-bold underline" onClick={() => onFolio(movement.folioId)}>{folioNumber(movement.folio)}</button> : <span className="font-mono">{folioNumber(movement.folio)}</span>} · {movement.customer}</>
                  : movement.kind === "adjustment"
                    ? <>{movement.reason}{movement.actorName && ` · ${movement.actorName}`}{onFolio && movement.sourceKind === "charge" && <button type="button"
                      className="ml-2 font-bold underline" onClick={() => onFolio(movement.sourceId)}>Ver folio</button>}</>
                    : <>Pago · {movement.method}{movement.reference ? ` · ${movement.reference}` : ""}
                    {movement.voided && <span className="ml-1 no-underline">(anulado: {movement.voidReason})</span>}</>}</td>
                <td className="px-4 py-2 text-right tabular-nums">{movement.kind === "charge" ? money(movement.cents) : ""}</td>
                <td className="px-4 py-2 text-right tabular-nums">{movement.kind === "payment" ? money(movement.cents) : ""}</td>
                <td className="px-4 py-2 text-right tabular-nums">{movement.kind === "adjustment" ? money(movement.cents) : ""}</td>
                <td className="px-4 py-2 text-right font-bold tabular-nums">{money(balance)}</td>
                {canRecord && <td className="px-4 py-2 print:hidden">{movement.kind === "payment" && !movement.voided && (voiding?.id === movement.id
                  ? <span className="flex gap-1"><input className={input} placeholder="Motivo" value={voiding.reason} aria-label="Motivo de la anulación"
                      onChange={e => setVoiding({ id: movement.id, reason: e.target.value })} />
                    <button type="button" className={button} disabled={saving} onClick={() => void voidPayment()}>Anular</button>
                    <button type="button" className={button} onClick={() => setVoiding(null)}>No</button></span>
                  : <button type="button" className={button} onClick={() => setVoiding({ id: movement.id, reason: "" })} aria-label="Anular pago">
                    <Ban size={14} aria-hidden="true" />Anular</button>)}</td>}
              </tr>)}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-slate-500">Los cargos son la parte de {visible.parentName} en cada factura de {visible.childName} (envíos, cajas, delivery y cargos), con el precio del día de la factura. Las facturas anuladas no cuentan.</p>
    </>}
  </div>;
}

function Box({ label, value, tone }: { label: string; value: string; tone?: "due" | "ok" }) {
  return <div className={"rounded-2xl border p-4 " + (tone === "due" ? "border-amber-200 bg-amber-50" : tone === "ok" ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-white")}>
    <dt className="text-xs font-bold text-slate-500">{label}</dt>
    <dd className={"mt-1 text-2xl font-black tabular-nums " + (tone === "due" ? "text-amber-900" : tone === "ok" ? "text-emerald-800" : "text-slate-950")}>{value}</dd>
  </div>;
}

/** Página de la hija: Facturación → Cuenta con mi agencia principal. */
export default function MyParentStatementPage() {
  return <BillingGate unavailable="Esta página no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <ChildStatement key={agency.id} store={agency} />}
  </BillingGate>;
}

function ChildStatement({ store }: { store: AccessStore }) {
  const [accounts, setAccounts] = useState<{ id: string; name: string; active: boolean }[] | null>(null);
  const [parent, setParent] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.rpc("list_my_agency_accounts", { p_child: store.id }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) return setError(cause.message);
      setAccounts(data ?? []);
    });
    return () => { active = false; };
  }, [store.id]);

  const selected = parent || accounts?.[0]?.id;
  return <main className="mx-auto max-w-5xl space-y-5 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0 print:hidden" eyebrow="Facturación" icon={Receipt} title="Cuenta con mi agencia principal"
      description="Cargos, abonos y cierres de tus agencias principales." />
    {error && <p role="alert">{error}</p>}
    {accounts && accounts.length > 1 && <label className="block max-w-sm text-sm font-bold print:hidden">Agencia principal
      <select className={input} value={selected} onChange={event => setParent(event.target.value)}>
        {accounts.map(account => <option key={account.id} value={account.id}>{account.name}{account.active ? "" : " · Vínculo finalizado"}</option>)}
      </select>
    </label>}
    {selected && <AgencyStatementView key={selected} parentId={selected} childId={store.id} readOnly />}
    {accounts?.length === 0 && <p className="text-sm text-slate-600">Esta agencia aún no tiene estados de cuenta con una principal.</p>}
  </main>;
}
