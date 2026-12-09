"use client";

import { Ban, Printer, Receipt } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import type { AccessStore } from "@/lib/admin/access";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import { SettlementsPanel } from "@/components/admin/billing/AgencySettlements";

// Estado de cuenta entre la agencia principal y una agencia hija.
//   Cargos: la parte de la principal de cada factura de la hija. Abonos: pagos que registra la principal.
// La principal lo abre desde Agencias hijas (y registra o anula pagos); la hija lo ve en
// Facturación → Cuenta con mi agencia principal (solo lectura).

type Movement =
  | { kind: "charge"; date: string; folioId: string; folio: number; customer: string; totalCents: number; cents: number }
  | { kind: "payment"; date: string; id: string; cents: number; method: string; reference: string | null; notes: string | null; voided: boolean; voidReason: string | null };
export type Statement = {
  linked?: boolean; parentId?: string; parentName: string; childName: string; canRecord: boolean;
  openingCents: number; balanceCents: number; chargesCents: number; paymentsCents: number; movements: Movement[];
};

const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format(Number(cents ?? 0) / 100);
const folioNumber = (value: number) => "#" + String(value).padStart(6, "0");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const buttonDark = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white hover:bg-[#0b2a55] disabled:opacity-50";

/** Vista del estado de cuenta. `parentId` + `childId` para la principal; solo `childId` para la hija. */
export function AgencyStatementView({ parentId, childId, onChanged }: { parentId?: string; childId: string; onChanged?: () => void }) {
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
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

  // Saldo después de cada movimiento (los pagos anulados no cuentan).
  const rows = useMemo(() => (data?.movements ?? []).reduce<{ movement: Movement; balance: number }[]>((list, movement) => {
    const previous = list.length ? list[list.length - 1].balance : Number(data?.openingCents ?? 0);
    const change = movement.kind === "charge" ? Number(movement.cents) : movement.voided ? 0 : -Number(movement.cents);
    return [...list, { movement, balance: previous + change }];
  }, []), [data]);

  async function record() {
    if (!parentId) return;
    const cents = Math.round(Number(payment.amount.replace(",", ".")) * 100);
    if (!Number.isFinite(cents) || cents < 1) return setError("Escribe el importe del pago.");
    if (!payment.method.trim()) return setError("Indica la forma de pago.");
    setSaving(true);
    setError("");
    const { data: value, error: cause } = await supabase.rpc("record_parent_child_payment", {
      p_parent: parentId, p_child: childId, p_id: paymentId, p_cents: cents, p_received_on: payment.receivedOn,
      p_method: payment.method.trim(), p_reference: payment.reference.trim() || null, p_notes: payment.notes.trim() || null,
    });
    setSaving(false);
    if (cause) return setError(cause.message);
    setData(value as Statement);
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
      <button type="button" className={button} onClick={() => window.print()}><Printer size={16} aria-hidden="true" />Imprimir</button>
    </div>
    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    {!data ? !error && <p className="text-sm text-slate-500">Cargando estado de cuenta…</p> : <>
      <p className="hidden text-lg font-black print:block">Estado de cuenta · {data.childName} con {data.parentName}{from || until ? ` · ${from || "inicio"} a ${until || "hoy"}` : ""}</p>
      <dl className="grid gap-3 sm:grid-cols-4">
        <Box label="Saldo inicial" value={money(data.openingCents)} />
        <Box label={`Parte de ${data.parentName}`} value={money(data.chargesCents)} />
        <Box label="Pagos recibidos" value={money(data.paymentsCents)} />
        <Box label="Saldo pendiente hoy" value={money(data.balanceCents)} tone={Number(data.balanceCents) > 0 ? "due" : "ok"} />
      </dl>

      {data.canRecord && parentId && <section className="rounded-2xl border border-slate-200 bg-white p-4 print:hidden" aria-label="Registrar pago">
        <h3 className="text-sm font-black text-slate-900">Registrar pago de {data.childName}</h3>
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
              <th className="px-4 py-2 text-right">Pago</th><th className="px-4 py-2 text-right">Saldo</th>{data.canRecord && parentId && <th className="px-4 py-2 print:hidden" />}</tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">Sin movimientos en este período.</td></tr>
              : rows.map(({ movement, balance }) => <tr key={movement.kind === "charge" ? movement.folioId : movement.id}
                className={"border-t border-slate-100 " + (movement.kind === "payment" && movement.voided ? "text-slate-400 line-through" : "")}>
                <td className="px-4 py-2 whitespace-nowrap">{movement.date}</td>
                <td className="px-4 py-2">{movement.kind === "charge"
                  ? <>Factura <span className="font-mono">{folioNumber(movement.folio)}</span> · {movement.customer}</>
                  : <>Pago · {movement.method}{movement.reference ? ` · ${movement.reference}` : ""}
                    {movement.voided && <span className="ml-1 no-underline">(anulado: {movement.voidReason})</span>}</>}</td>
                <td className="px-4 py-2 text-right tabular-nums">{movement.kind === "charge" ? money(movement.cents) : ""}</td>
                <td className="px-4 py-2 text-right tabular-nums">{movement.kind === "payment" ? money(movement.cents) : ""}</td>
                <td className="px-4 py-2 text-right font-bold tabular-nums">{money(balance)}</td>
                {data.canRecord && parentId && <td className="px-4 py-2 print:hidden">{movement.kind === "payment" && !movement.voided && (voiding?.id === movement.id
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
      <p className="text-xs text-slate-500">Los cargos son la parte de {data.parentName} en cada factura de {data.childName} (envíos, cajas, delivery y cargos), con el precio del día de la factura. Las facturas anuladas no cuentan.</p>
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
  return <main className="mx-auto max-w-5xl space-y-5 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0 print:hidden" eyebrow="Facturación" icon={Receipt} title="Cuenta con mi agencia principal"
      description="Tus cierres de cuenta, lo que debes, tus pagos y el detalle de cada factura." />
    {store.parent_store_id && <SettlementsPanel parentId={store.parent_store_id} childId={store.id} mode="child" />}
    <details className="rounded-2xl border border-slate-200 bg-white p-4" open={!store.parent_store_id}>
      <summary className="cursor-pointer text-sm font-black text-slate-900">Estado de cuenta corrido (todos los movimientos)</summary>
      <div className="mt-4"><AgencyStatementView childId={store.id} /></div>
    </details>
  </main>;
}
