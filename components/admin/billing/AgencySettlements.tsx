"use client";

import { CalendarCheck, Check, Download, Eye, Paperclip, Printer, Receipt, Send, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";
import { settlementFileName, settlementPdf } from "@/lib/billing/settlement-pdf";

// Cierres de cuenta (liquidaciones) entre la agencia principal y una hija.
//   Principal: cierra la cuenta hasta una fecha, ve el desglose, confirma o rechaza los pagos que reporta la hija.
//   Hija: ve sus cierres, lo que debe y reporta sus pagos.
// Lo que no se paga pasa como "saldo anterior" al cierre siguiente.

type Status = "paid" | "partial" | "pending" | "overdue" | "carried";
export type SettlementRow = {
  id: string; periodFrom: string | null; periodUntil: string; dueOn: string | null; notes: string | null;
  openingCents: number; chargesCents: number; adjustmentsCents: number; paymentsCents: number; closingCents: number;
  paidAfterCents: number; remainingCents: number; isLatest: boolean; status: Status; folios: number; packages: number; closedAt: string;
};
type Report = {
  id: string; cents: number; paidOn: string; method: string; reference: string | null; notes: string | null;
  status: "pending" | "confirmed" | "rejected"; reportedAt: string; reportedBy: string | null; reviewedAt: string | null; reviewNote: string | null;
  proofPath: string | null;
};
type Overview = {
  parentName: string; childName: string; canManage: boolean; balanceCents: number; lastUntil: string | null;
  settlements: SettlementRow[]; reports: Report[];
};
type Breakdown = {
  folios: { id: string; folio: number; issuedOn: string; customer: string; totalCents: number; parentCents: number; packages: number }[];
  adjustments: { id: string; folio: number; issuedOn: string; customer: string; before: number; after: number; reason: string }[];
  payments: { id: string; date: string; cents: number; method: string; reference: string | null }[];
  voidedPayments: { id: string; date: string; cents: number; method: string; reason: string | null }[];
  services: { kind: string; description: string; unit: string; unitCents: number | null; units: number; lines: number; cents: number }[];
  modes: { mode: string; packages: number; weightLb: number; folios: number }[];
  packages: number;
};
type Preview = { periodFrom: string | null; periodUntil: string; openingCents: number; chargesCents: number; adjustmentsCents: number;
  paymentsCents: number; closingCents: number; breakdown: Breakdown };
type Detail = SettlementRow & { parentName: string; childName: string; breakdown: Breakdown; closedBy: string | null };

const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format(Number(cents ?? 0) / 100);
const pounds = (value: number) => new Intl.NumberFormat("es-US", { maximumFractionDigits: 2 }).format(Number(value) || 0) + " lb";
const number = (value: number) => new Intl.NumberFormat("es-US", { maximumFractionDigits: 2 }).format(Number(value) || 0);
const folioNumber = (value: number) => "#" + String(value).padStart(6, "0");
const todayNY = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const dateText = (value: string | null | undefined) => {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};
const addDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const lastDayOfPreviousMonth = () => {
  const [y, m] = todayNY().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
};

const STATUS: Record<Status, { label: string; tone: string }> = {
  paid: { label: "Pagado", tone: "bg-emerald-50 text-emerald-800" },
  partial: { label: "Pago parcial", tone: "bg-amber-50 text-amber-900" },
  pending: { label: "Por pagar", tone: "bg-sky-50 text-sky-900" },
  overdue: { label: "Vencido", tone: "bg-red-50 text-red-700" },
  carried: { label: "Pasó al cierre siguiente", tone: "bg-slate-100 text-slate-700" },
};
const MODE_LABEL: Record<string, string> = { sea: "Marítimo", air: "Aéreo", other: "Otros envíos" };
const UNIT_LABEL: Record<string, string> = { lb: "lb", unidad: "ud.", unit: "ud.", destinatario: "destinatario(s)", recipient: "destinatario(s)" };

const PROOF_BUCKET = "agency-payment-proofs";
const PROOF_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

async function openProof(path: string) {
  const { data, error } = await supabase.storage.from(PROOF_BUCKET).createSignedUrl(path, 600);
  if (error || !data?.signedUrl) return toast.error(error?.message ?? "No se pudo abrir el comprobante.");
  window.open(data.signedUrl, "_blank", "noopener");
}

const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const buttonDark = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white hover:bg-[#0b2a55] disabled:opacity-50";

/** Cierres de una pareja principal/hija. `mode` decide qué puede hacer quien lo ve. */
export function SettlementsPanel({ parentId, childId, mode, onChanged }: {
  parentId: string; childId: string; mode: "parent" | "child"; onChanged?: () => void;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const closeDetail = useCallback(() => setDetailId(null), []);

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_parent_child_settlements", { p_parent: parentId, p_child: childId }).then(({ data: value, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      setError("");
      setData(value as Overview);
    });
    return () => { active = false; };
  }, [parentId, childId, reload]);

  const refresh = useCallback((value?: Overview) => {
    if (value) setData(value);
    setReload(current => current + 1);
    onChanged?.();
  }, [onChanged]);

  if (error) return <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>;
  if (!data) return <p role="status" className="text-sm text-slate-500">Cargando cierres…</p>;

  const latest = data.settlements.find(item => item.isLatest) ?? null;
  const pending = data.reports.filter(item => item.status === "pending");
  const manage = mode === "parent" && data.canManage;

  return <section className="space-y-4" aria-label="Cierres de cuenta">
    <dl className="grid gap-3 sm:grid-cols-3">
      <Box label={latest ? `A pagar · cierre al ${dateText(latest.periodUntil)}` : "A pagar"}
        value={latest ? money(latest.remainingCents) : "Sin cierres"}
        hint={latest?.dueOn ? `Fecha límite ${dateText(latest.dueOn)}` : undefined}
        tone={latest && latest.remainingCents > 0 ? (latest.status === "overdue" ? "bad" : "due") : "ok"} />
      <Box label="Saldo hoy (incluye facturas sin cerrar)" value={money(data.balanceCents)} />
      <Box label="Pagos reportados por confirmar" value={String(pending.length)} tone={pending.length ? "due" : undefined} />
    </dl>

    {manage && <CloseForm parentId={parentId} childId={childId} childName={data.childName} lastUntil={data.lastUntil}
      onClosed={value => { refresh(); setDetailId(value.id); }} />}

    {mode === "child" && <ReportForm parentId={parentId} childId={childId} parentName={data.parentName}
      suggestedCents={latest?.remainingCents ?? 0} settlementId={latest?.remainingCents ? latest.id : null} onSent={refresh} />}

    <Reports reports={data.reports} manage={manage} parentId={parentId} parentName={data.parentName} onChanged={refresh} />

    <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white" aria-labelledby="settlements-title">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <h3 id="settlements-title" className="text-sm font-black text-slate-900">Cierres de cuenta</h3>
        {manage && latest && <UndoButton parentId={parentId} childId={childId} until={latest.periodUntil} onDone={refresh} />}
      </div>
      <table className="w-full min-w-[52rem] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr><th className="px-4 py-2">Período</th><th className="px-3 py-2 text-right">Facturas</th><th className="px-3 py-2 text-right">Bultos</th>
            <th className="px-3 py-2 text-right">A pagar</th><th className="px-3 py-2 text-right">Pagado después</th><th className="px-3 py-2 text-right">Queda</th>
            <th className="px-3 py-2">Estado</th><th className="px-4 py-2" /></tr>
        </thead>
        <tbody>
          {data.settlements.length === 0 ? <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-500">
            {manage ? "Todavía no has cerrado la cuenta de esta agencia." : `${data.parentName} todavía no ha cerrado tu cuenta.`}
          </td></tr> : data.settlements.map(item => <tr key={item.id} className="border-t border-slate-100">
            <td className="px-4 py-2 whitespace-nowrap">{item.periodFrom ? `${dateText(item.periodFrom)} – ` : "Hasta "}{dateText(item.periodUntil)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{item.folios}</td>
            <td className="px-3 py-2 text-right tabular-nums">{item.packages}</td>
            <td className="px-3 py-2 text-right font-bold tabular-nums">{money(item.closingCents)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{money(item.paidAfterCents)}</td>
            <td className="px-3 py-2 text-right font-bold tabular-nums">{money(item.remainingCents)}</td>
            <td className="px-3 py-2"><span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-black ${STATUS[item.status].tone}`}>{STATUS[item.status].label}</span></td>
            <td className="px-4 py-2 text-right"><button type="button" className={button} onClick={() => setDetailId(item.id)}><Eye size={14} aria-hidden="true" />Ver</button></td>
          </tr>)}
        </tbody>
      </table>
      <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
        Cada cierre incluye el saldo que quedó del anterior. Los pagos posteriores se aplican primero al cierre más antiguo.
      </p>
    </section>

    {detailId && <SettlementDetail settlementId={detailId} onClose={closeDetail} />}
  </section>;
}

function Box({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "due" | "ok" | "bad" }) {
  const styles = tone === "bad" ? "border-red-200 bg-red-50 text-red-700" : tone === "due" ? "border-amber-200 bg-amber-50 text-amber-900"
    : tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-white text-slate-950";
  return <div className={`rounded-2xl border p-4 ${styles}`}>
    <dt className="text-xs font-bold opacity-80">{label}</dt>
    <dd className="mt-1 text-2xl font-black tabular-nums">{value}</dd>
    {hint && <dd className="text-xs font-semibold opacity-80">{hint}</dd>}
  </div>;
}

function CloseForm({ parentId, childId, childName, lastUntil, onClosed }: {
  parentId: string; childId: string; childName: string; lastUntil: string | null; onClosed: (value: Detail) => void;
}) {
  const defaultUntil = (() => {
    const previousMonth = lastDayOfPreviousMonth();
    return lastUntil && lastUntil >= previousMonth ? todayNY() : previousMonth;
  })();
  const [until, setUntil] = useState(defaultUntil);
  const [dueOn, setDueOn] = useState(addDays(todayNY(), 10));
  const [notes, setNotes] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadPreview() {
    setBusy(true);
    setError("");
    const { data, error: cause } = await supabase.rpc("preview_parent_child_settlement", { p_parent: parentId, p_child: childId, p_until: until });
    setBusy(false);
    if (cause) { setPreview(null); return setError(cause.message); }
    setPreview(data as Preview);
  }

  async function close() {
    if (!preview) return;
    setBusy(true);
    setError("");
    const { data, error: cause } = await supabase.rpc("close_parent_child_settlement", {
      p_parent: parentId, p_child: childId, p_until: until, p_due_on: dueOn || null, p_notes: notes.trim() || null,
    });
    setBusy(false);
    if (cause) return setError(cause.message);
    toast.success(`Cuenta de ${childName} cerrada al ${dateText(until)}.`);
    setPreview(null);
    setNotes("");
    onClosed(data as Detail);
  }

  return <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-labelledby="close-title">
    <h3 id="close-title" className="flex items-center gap-2 text-sm font-black text-slate-900"><CalendarCheck size={16} aria-hidden="true" />Cerrar la cuenta de {childName}</h3>
    <p className="mt-1 text-xs text-slate-500">
      {lastUntil ? `Último cierre: ${dateText(lastUntil)}. ` : "Primer cierre: incluye todo lo anterior. "}
      Entran las facturas con fecha hasta el corte que no estaban en un cierre anterior.
    </p>
    <div className="mt-3 grid gap-2 sm:grid-cols-[10rem_10rem_1fr_auto] sm:items-end">
      <label className="text-xs font-bold text-slate-600">Cerrar hasta
        <input type="date" className={input} value={until} max={todayNY()} min={lastUntil ? addDays(lastUntil, 1) : undefined}
          onChange={e => { setUntil(e.target.value); setPreview(null); }} /></label>
      <label className="text-xs font-bold text-slate-600">Pagar antes del
        <input type="date" className={input} value={dueOn} min={until} onChange={e => setDueOn(e.target.value)} /></label>
      <label className="text-xs font-bold text-slate-600">Nota para la agencia (opcional)
        <input className={input} value={notes} maxLength={300} onChange={e => setNotes(e.target.value)} placeholder="Ej.: pagar por Zelle a…" /></label>
      <button type="button" className={button} disabled={busy || !until} onClick={() => void loadPreview()}><Eye size={16} aria-hidden="true" />Vista previa</button>
    </div>
    {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
    {preview && <div className="mt-4 space-y-3 rounded-2xl border border-sky-200 bg-sky-50/60 p-4">
      <Summary opening={preview.openingCents} charges={preview.chargesCents} adjustments={preview.adjustmentsCents}
        payments={preview.paymentsCents} closing={preview.closingCents} />
      <p className="text-sm text-slate-700">
        {preview.breakdown.folios.length} factura(s) nueva(s) · {preview.breakdown.packages} bulto(s)
        {preview.breakdown.modes.map(item => ` · ${MODE_LABEL[item.mode] ?? item.mode}: ${item.packages} bulto(s), ${pounds(item.weightLb)}`).join("")}
        {preview.breakdown.adjustments.length ? ` · ${preview.breakdown.adjustments.length} ajuste(s)` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonDark} disabled={busy} onClick={() => void close()}><Check size={16} aria-hidden="true" />{busy ? "Cerrando…" : `Cerrar al ${dateText(until)}`}</button>
        <button type="button" className={button} onClick={() => setPreview(null)}>Cancelar</button>
      </div>
      <p className="text-xs text-slate-600">Al cerrar se guarda una foto que no cambia. Si después se edita o anula una factura de este período, entra como ajuste en el cierre siguiente.</p>
    </div>}
  </section>;
}

function Summary({ opening, charges, adjustments, payments, closing }: { opening: number; charges: number; adjustments: number; payments: number; closing: number }) {
  const rows: [string, number, string?][] = [
    ["Saldo anterior", opening],
    ["Facturas del período", charges, "+"],
    ...(adjustments ? [["Ajustes de períodos anteriores", adjustments, adjustments > 0 ? "+" : "−"] as [string, number, string]] : []),
    ["Pagos del período", payments, "−"],
  ];
  return <dl className="space-y-1 text-sm">
    {rows.map(([label, cents, sign]) => <div key={label} className="flex justify-between gap-4">
      <dt className="text-slate-600">{sign ? `${sign} ` : ""}{label}</dt><dd className="tabular-nums">{money(Math.abs(cents))}</dd>
    </div>)}
    <div className="flex justify-between gap-4 border-t border-slate-300 pt-1 text-base font-black">
      <dt>A pagar en este cierre</dt><dd className="tabular-nums">{money(closing)}</dd>
    </div>
  </dl>;
}

function UndoButton({ parentId, childId, until, onDone }: { parentId: string; childId: string; until: string; onDone: (value?: Overview) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  async function undo() {
    setBusy(true);
    const { data, error } = await supabase.rpc("undo_last_parent_child_settlement", { p_parent: parentId, p_child: childId });
    setBusy(false);
    setAsking(false);
    if (error) return toast.error(error.message);
    toast.success("Cierre deshecho.");
    onDone(data as Overview);
  }
  return asking ? <span className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
    ¿Deshacer el cierre al {dateText(until)}? Sus facturas y pagos vuelven a quedar sin cerrar.
    <button type="button" className={button} disabled={busy} onClick={() => void undo()}>Sí, deshacer</button>
    <button type="button" className={button} onClick={() => setAsking(false)}>No</button>
  </span> : <button type="button" className={button} onClick={() => setAsking(true)}><Undo2 size={14} aria-hidden="true" />Deshacer último cierre</button>;
}

function ReportForm({ parentId, childId, parentName, suggestedCents, settlementId, onSent }: {
  parentId: string; childId: string; parentName: string; suggestedCents: number; settlementId: string | null; onSent: (value?: Overview) => void;
}) {
  const [amount, setAmount] = useState(suggestedCents > 0 ? (suggestedCents / 100).toFixed(2) : "");
  const [paidOn, setPaidOn] = useState(todayNY());
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [id, setId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function pickFile(next: File | null) {
    setError("");
    if (next && !PROOF_TYPES.includes(next.type)) { setFile(null); setFileKey(k => k + 1); return setError("El comprobante debe ser una foto (JPG, PNG, WEBP) o un PDF."); }
    if (next && next.size > 10 * 1024 * 1024) { setFile(null); setFileKey(k => k + 1); return setError("El comprobante no puede pasar de 10 MB."); }
    setFile(next);
  }

  async function send() {
    const cents = Math.round(Number(amount.replace(",", ".")) * 100);
    if (!Number.isFinite(cents) || cents < 1) return setError("Escribe el importe que pagaste.");
    if (!method.trim()) return setError("Indica cómo pagaste.");
    setBusy(true);
    setError("");
    let proofPath: string | null = null;
    if (file) {
      const extension = (file.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "");
      proofPath = `${parentId}/${childId}/${id}/comprobante.${extension || "pdf"}`;
      const upload = await supabase.storage.from(PROOF_BUCKET).upload(proofPath, file, { contentType: file.type, upsert: false });
      if (upload.error && !/exists/i.test(upload.error.message)) { setBusy(false); return setError(`No se pudo subir el comprobante: ${upload.error.message}`); }
    }
    const { data, error: cause } = await supabase.rpc("report_parent_child_payment", {
      p_child: childId, p_id: id, p_cents: cents, p_paid_on: paidOn, p_method: method.trim(),
      p_reference: reference.trim() || null, p_notes: notes.trim() || null, p_settlement: settlementId, p_proof_path: proofPath,
    });
    setBusy(false);
    if (cause) return setError(cause.message);
    toast.success(`Pago de ${money(cents)} enviado a ${parentName} para confirmar.`);
    setId(crypto.randomUUID());
    setReference("");
    setNotes("");
    setFile(null);
    setFileKey(k => k + 1);
    onSent(data as Overview);
  }

  return <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-labelledby="report-title">
    <h3 id="report-title" className="flex items-center gap-2 text-sm font-black text-slate-900"><Send size={16} aria-hidden="true" />Reportar un pago a {parentName}</h3>
    <p className="mt-1 text-xs text-slate-500">Cuando {parentName} lo confirme, se descuenta de lo que debes.</p>
    <div className="mt-3 grid gap-2 sm:grid-cols-[8rem_10rem_1fr_1fr] sm:items-end">
      <label className="text-xs font-bold text-slate-600">Importe (USD)<input className={input} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="text-xs font-bold text-slate-600">Fecha del pago<input type="date" className={input} max={todayNY()} value={paidOn} onChange={e => setPaidOn(e.target.value)} /></label>
      <label className="text-xs font-bold text-slate-600">Forma de pago<input className={input} list="report-methods" value={method} placeholder="Zelle, efectivo, transferencia…" onChange={e => setMethod(e.target.value)} /></label>
      <label className="text-xs font-bold text-slate-600">Referencia o confirmación<input className={input} value={reference} onChange={e => setReference(e.target.value)} /></label>
    </div>
    <div className="mt-2 grid gap-2 sm:grid-cols-2">
      <label className="text-xs font-bold text-slate-600">Comprobante (foto o PDF, recomendado)
        <input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className={input + " file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:font-bold"}
          onChange={e => pickFile(e.target.files?.[0] ?? null)} /></label>
      <label className="text-xs font-bold text-slate-600">Nota (opcional)<input className={input} value={notes} maxLength={300} onChange={e => setNotes(e.target.value)} /></label>
    </div>
    <datalist id="report-methods"><option value="Zelle" /><option value="Efectivo" /><option value="Transferencia" /><option value="Cheque" /></datalist>
    {error && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
    <button type="button" className={buttonDark + " mt-3"} disabled={busy} onClick={() => void send()}><Send size={16} aria-hidden="true" />{busy ? "Enviando…" : "Reportar pago"}</button>
  </section>;
}

function Reports({ reports, manage, parentId, parentName, onChanged }: {
  reports: Report[]; manage: boolean; parentId: string; parentName: string; onChanged: (value?: Overview) => void;
}) {
  const [rejecting, setRejecting] = useState<{ id: string; note: string } | null>(null);
  const [busy, setBusy] = useState("");
  if (!reports.length) return null;

  async function review(id: string, confirm: boolean, note?: string) {
    setBusy(id);
    const { data, error } = await supabase.rpc("review_parent_child_payment_report", { p_parent: parentId, p_report: id, p_confirm: confirm, p_note: note ?? null });
    setBusy("");
    if (error) return toast.error(error.message);
    toast.success(confirm ? "Pago confirmado." : "Pago rechazado.");
    setRejecting(null);
    onChanged(data as Overview);
  }

  const label = { pending: "Por confirmar", confirmed: "Confirmado", rejected: "Rechazado" } as const;
  const tone = { pending: "bg-amber-50 text-amber-900", confirmed: "bg-emerald-50 text-emerald-800", rejected: "bg-red-50 text-red-700" } as const;

  return <section className="rounded-2xl border border-slate-200 bg-white" aria-labelledby="reports-title">
    <h3 id="reports-title" className="border-b border-slate-100 px-4 py-3 text-sm font-black text-slate-900">Pagos reportados</h3>
    <ul className="divide-y divide-slate-100">
      {reports.map(item => <li key={item.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold text-slate-900">{money(item.cents)} · {item.method}{item.reference ? ` · ${item.reference}` : ""}
            <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-black ${tone[item.status]}`}>{label[item.status]}</span></p>
          <p className="text-xs text-slate-500">Pagado el {dateText(item.paidOn)} · reportado por {item.reportedBy ?? "la agencia"}
            {item.notes ? ` · ${item.notes}` : ""}{item.reviewNote ? ` · ${parentName}: ${item.reviewNote}` : ""}</p>
        </div>
        {item.proofPath ? <button type="button" className={button} onClick={() => void openProof(item.proofPath!)}><Paperclip size={14} aria-hidden="true" />Ver comprobante</button>
          : <span className="text-xs text-slate-400">Sin comprobante</span>}
        {manage && item.status === "pending" && (rejecting?.id === item.id
          ? <span className="flex flex-wrap gap-2"><input className={input + " w-56"} placeholder="Motivo del rechazo" value={rejecting.note} aria-label="Motivo del rechazo"
              onChange={e => setRejecting({ id: item.id, note: e.target.value })} />
            <button type="button" className={button} disabled={busy === item.id || !rejecting.note.trim()} onClick={() => void review(item.id, false, rejecting.note)}>Rechazar</button>
            <button type="button" className={button} onClick={() => setRejecting(null)}>No</button></span>
          : <span className="flex gap-2">
            <button type="button" className={buttonDark} disabled={busy === item.id} onClick={() => void review(item.id, true)}><Check size={14} aria-hidden="true" />Confirmar</button>
            <button type="button" className={button} onClick={() => setRejecting({ id: item.id, note: "" })}><X size={14} aria-hidden="true" />Rechazar</button>
          </span>)}
      </li>)}
    </ul>
  </section>;
}

/** Liquidación imprimible con el desglose del cierre. */
export function SettlementDetail({ settlementId, onClose }: { settlementId: string; onClose: () => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_parent_child_settlement", { p_settlement: settlementId }).then(({ data: value, error: cause }) => {
      if (!active) return;
      if (cause) return setError(cause.message);
      setData(value as Detail);
    });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { active = false; window.removeEventListener("keydown", onKey); };
  }, [settlementId, onClose]);

  function print() {
    if (!sheet.current) return;
    const styles = [...document.querySelectorAll('link[rel="stylesheet"], style')].map(node => node.outerHTML).join("");
    const win = window.open("", "_blank", "width=900,height=1000");
    if (!win) return toast.error("Permite las ventanas emergentes para imprimir.");
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Liquidación ${data?.childName ?? ""}</title>${styles}</head>`
      + `<body style="background:#fff;padding:24px">${sheet.current.outerHTML}</body></html>`);
    win.document.close();
    win.onload = () => { win.focus(); win.print(); };
  }

  function download() {
    if (!data) return;
    const pdf = settlementPdf({ ...data, statusLabel: STATUS[data.status].label });
    pdf.save(settlementFileName(data));
  }

  const b = data?.breakdown;
  return <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Liquidación">
    <div className="w-full max-w-4xl rounded-2xl bg-white shadow-2xl">
      <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <h2 className="text-lg font-black text-slate-950">Liquidación</h2>
        <div className="flex gap-2">
          <button type="button" className={buttonDark} disabled={!data} onClick={download}><Download size={16} aria-hidden="true" />Descargar PDF</button>
          <button type="button" className={button} disabled={!data} onClick={print}><Printer size={16} aria-hidden="true" />Imprimir</button>
          <button type="button" className={button} onClick={onClose} aria-label="Cerrar"><X size={18} aria-hidden="true" /></button>
        </div>
      </header>
      {error && <p role="alert" className="m-5 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
      {!data || !b ? !error && <p role="status" className="p-5 text-sm text-slate-500">Cargando liquidación…</p> : <div ref={sheet} className="space-y-5 p-5 text-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-slate-500">Liquidación · {data.parentName}</p>
            <p className="text-2xl font-black">{data.childName}</p>
            <p className="text-sm text-slate-600">Período: {data.periodFrom ? `${dateText(data.periodFrom)} al ` : "hasta el "}{dateText(data.periodUntil)}</p>
          </div>
          <div className="text-right text-sm">
            <p className={`inline-block rounded-full px-2.5 py-1 text-xs font-black ${STATUS[data.status].tone}`}>{STATUS[data.status].label}</p>
            <p className="mt-1 text-slate-600">Cerrada el {dateText(data.closedAt)}{data.closedBy ? ` por ${data.closedBy}` : ""}</p>
            {data.dueOn && <p className="font-bold">Pagar antes del {dateText(data.dueOn)}</p>}
          </div>
        </div>
        {data.notes && <p className="rounded-xl bg-slate-50 px-4 py-2 text-sm"><Receipt size={14} className="mr-1 inline" aria-hidden="true" />{data.notes}</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 p-4">
            <Summary opening={data.openingCents} charges={data.chargesCents} adjustments={data.adjustmentsCents} payments={data.paymentsCents} closing={data.closingCents} />
            <dl className="mt-2 space-y-1 border-t border-slate-200 pt-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-600">Pagado después del cierre</dt><dd className="tabular-nums">{money(data.paidAfterCents)}</dd></div>
              <div className="flex justify-between font-black"><dt>Queda por pagar</dt><dd className="tabular-nums">{money(data.remainingCents)}</dd></div>
            </dl>
          </div>
          <div className="rounded-2xl border border-slate-200 p-4">
            <p className="text-sm font-black">Bultos del período: {b.packages}</p>
            <table className="mt-2 w-full text-sm">
              <thead className="text-xs text-slate-500"><tr><th className="py-1 text-left">Vía</th><th className="py-1 text-right">Facturas</th><th className="py-1 text-right">Bultos</th><th className="py-1 text-right">Libras</th></tr></thead>
              <tbody>{b.modes.length ? b.modes.map(item => <tr key={item.mode} className="border-t border-slate-100">
                <td className="py-1">{MODE_LABEL[item.mode] ?? item.mode}</td><td className="py-1 text-right tabular-nums">{item.folios}</td>
                <td className="py-1 text-right tabular-nums">{item.packages}</td><td className="py-1 text-right tabular-nums">{pounds(item.weightLb)}</td>
              </tr>) : <tr><td colSpan={4} className="py-2 text-slate-500">Sin envíos en este período.</td></tr>}</tbody>
            </table>
            <p className="mt-2 text-xs text-slate-500">Las cajas cuentan como bulto aunque no lleven libras.</p>
          </div>
        </div>

        <Table title={`Desglose de lo que cobra ${data.parentName}`} empty="Sin conceptos."
          head={["Concepto", "Cantidad", `Precio ${data.parentName}`, "Importe"]} align={["left", "right", "right", "right"]}
          rows={b.services.map(item => [item.description, `${number(item.units)} ${UNIT_LABEL[item.unit] ?? item.unit}`,
            item.unitCents != null ? money(item.unitCents) : "—", money(item.cents)])}
          foot={["Total facturas del período", "", "", money(data.chargesCents)]} />

        <Table title="Facturas del período" empty="No hubo facturas nuevas."
          head={["Folio", "Fecha", "Cliente", "Bultos", "Total cliente", `Parte ${data.parentName}`]} align={["left", "left", "left", "right", "right", "right"]}
          rows={b.folios.map(item => [folioNumber(item.folio), dateText(item.issuedOn), item.customer, String(item.packages), money(item.totalCents), money(item.parentCents)])} />

        {b.adjustments.length > 0 && <Table title="Ajustes de períodos anteriores" empty=""
          head={["Folio", "Fecha", "Cliente", "Motivo", "Antes", "Ahora", "Diferencia"]} align={["left", "left", "left", "left", "right", "right", "right"]}
          rows={b.adjustments.map(item => [folioNumber(item.folio), dateText(item.issuedOn), item.customer, item.reason, money(item.before), money(item.after), money(item.after - item.before)])} />}

        {b.voidedPayments.length > 0 && <Table title="Pagos anulados de cierres anteriores" empty=""
          head={["Fecha", "Forma", "Motivo", "Importe"]} align={["left", "left", "left", "right"]}
          rows={b.voidedPayments.map(item => [dateText(item.date), item.method, item.reason ?? "", money(item.cents)])} />}

        <Table title="Pagos del período" empty="No hubo pagos en este período."
          head={["Fecha", "Forma", "Referencia", "Importe"]} align={["left", "left", "left", "right"]}
          rows={b.payments.map(item => [dateText(item.date), item.method, item.reference ?? "", money(item.cents)])} />
      </div>}
    </div>
  </div>;
}

function Table({ title, head, rows, align, foot, empty }: {
  title: string; head: string[]; rows: string[][]; align: ("left" | "right")[]; foot?: string[]; empty: string;
}) {
  return <section className="overflow-x-auto rounded-2xl border border-slate-200">
    <h3 className="border-b border-slate-100 px-4 py-2 text-sm font-black">{title}</h3>
    <table className="w-full min-w-[36rem] text-sm">
      <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
        <tr>{head.map((label, index) => <th key={label + index} className={`px-4 py-2 ${align[index] === "right" ? "text-right" : "text-left"}`}>{label}</th>)}</tr>
      </thead>
      <tbody>
        {rows.length === 0 ? <tr><td colSpan={head.length} className="px-4 py-3 text-slate-500">{empty}</td></tr>
          : rows.map((row, r) => <tr key={r} className="border-t border-slate-100">
            {row.map((cell, index) => <td key={index} className={`px-4 py-2 ${align[index] === "right" ? "text-right tabular-nums" : ""}`}>{cell}</td>)}
          </tr>)}
      </tbody>
      {foot && rows.length > 0 && <tfoot><tr className="border-t border-slate-300 font-black">
        {foot.map((cell, index) => <td key={index} className={`px-4 py-2 ${align[index] === "right" ? "text-right tabular-nums" : ""}`}>{cell}</td>)}
      </tr></tfoot>}
    </table>
  </section>;
}
