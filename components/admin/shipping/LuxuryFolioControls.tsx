"use client";

import { toast } from "@/lib/ui/toast";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import type { Folio } from "./LuxuryInvoicePreview";

export type FolioSettings = {
  nextNumber: number | null;
  canManage: boolean;
  disabledServices?: string[];
  closedMonths: Record<string, string>;
  /** Nota que se imprime en las facturas con remesas. */
  remittanceNote?: string | null;
  /** Condiciones que se copian a cada factura con envíos (perfil standard). */
  shippingTerms?: string | null;
  profile?: string | null;
};

export const publicPaymentMethods = [
  "Cash", "Cash App", "Zelle", "Crédito o débito", "Cheque", "Money order", "Transferencia bancaria",
];

const easternDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const eventTime = new Intl.DateTimeFormat("es-US", {
  timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short",
});
const money = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });

export function easternToday(date = new Date()) {
  const parts = easternDate.formatToParts(date);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
}

export function earliestFolioPaymentDate(issuedOn: string) {
  const date = new Date(`${issuedOn}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 45);
  return date.toISOString().slice(0, 10);
}

export function folioIsClosed(invoice: Folio, settings: FolioSettings) {
  const issuedOn = invoice.issued_on;
  const closedAt = settings.closedMonths[issuedOn.slice(0, 7) + "-01"];
  return Boolean(closedAt && (!invoice.reopened_at || Date.parse(invoice.reopened_at) <= Date.parse(closedAt)));
}

function previousMonth() {
  const monthStart = Date.parse(easternToday().slice(0, 7) + "-01T00:00:00Z");
  return new Date(monthStart - 1).toISOString().slice(0, 7);
}

const input = "mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
const button = "min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 font-bold disabled:opacity-50";
const card = "space-y-3 rounded-xl border border-slate-200 bg-white p-4 print:hidden";
const eventLabels = {
  issued: "Emisión", edited: "Edición de conceptos", payment: "Abono registrado", refund: "Reembolso al cliente",
  cancelled: "Cancelación", reopened: "Reapertura", document_edited: "Edición de la presentación", supplier_cost_changed: "Cambio de costo de proveedor", supplier_payment_corrected: "Corrección de pago a proveedor",
  payment_edited: "Corrección de pago", supplier_changed: "Cambio de proveedor", service_cancelled: "Servicio cancelado con penalidad",
};
// Servicios que se pueden cancelar dejando una penalidad (vuelos, autos, hoteles…).
const cancellableKinds = new Set(["flight_cuba", "flight_international", "flight_domestic", "hotel", "hotel_cuba", "car_rental",
  "cruise", "group_travel", "passport", "immigration", "other"]);
type FolioEvent = {
  id: number;
  action: keyof typeof eventLabels;
  occurred_at: string;
  detail: { reason?: string; cents?: number; fromProvider?: string; toProvider?: string; closedMonth?: boolean };
};

type Props = {
  storeId: string;
  settings: FolioSettings;
  onSettings: (settings: FolioSettings) => void;
  methods: { id: string; name: string; active: boolean }[];
  invoice?: Folio;
  initialStatusAction?: "cancelled" | "reopened" | null;
  onEdit?: (invoice: Folio) => void;
  onUpdate?: (invoice: Folio) => void;
};

export default function LuxuryFolioControls({
  storeId, settings, onSettings, methods, invoice, onEdit, onUpdate, initialStatusAction,
}: Props) {
  const [next, setNext] = useState("");
  const [month, setMonth] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [events, setEvents] = useState<FolioEvent[] | null>(null);
  const [eventsError, setEventsError] = useState("");
  const [statusAction, setStatusAction] = useState<"cancelled" | "reopened" | null>(initialStatusAction ?? null);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("");
  const [publicMethod, setPublicMethod] = useState("");
  const [receivedOn, setReceivedOn] = useState("");
  const [reference, setReference] = useState("");
  const [showPayment, setShowPayment] = useState(false);
  const [showRefund, setShowRefund] = useState(false);
  // Pago que se está corrigiendo (fecha, cuenta, forma, referencia o importe).
  const [correcting, setCorrecting] = useState<string | null>(null);
  // Servicio que se cancela con penalidad (por su clave de finanzas).
  const [cancelLine, setCancelLine] = useState<string | null>(null);
  const [penalty, setPenalty] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: boolean; message: string } | null>(null);
  // Los éxitos se avisan flotando; los errores se quedan junto a la acción.
  useEffect(() => { if (feedback && !feedback.error) toast.success(feedback.message); }, [feedback]);
  const inFlight = useRef(false);
  const paymentId = useRef<string | null>(null);
  const invoiceId = invoice?.id;
  const revision = invoice?.revision;
  const issuedOn = invoice?.issued_on ?? "";
  const closed = invoice ? folioIsClosed(invoice, settings) : false;
  const months = Object.keys(settings.closedMonths).sort().reverse();
  const open = invoice && !invoice.is_test && !invoice.cancelled_at && !closed;
  const activeMethods = methods.filter(method => method.active);
  const balance = invoice ? invoice.total_cents - (invoice.paid_cents ?? 0) : 0;
  const paidCents = invoice?.paid_cents ?? 0;
  // Un reembolso se registra aunque la factura esté cancelada (devolver lo cobrado), pero no en un mes cerrado.
  const canRefund = Boolean(invoice && settings.canManage && !invoice.is_test && !closed && paidCents > 0);

  useEffect(() => {
    if (!invoiceId) return;
    let active = true;
    void Promise.resolve(supabase.from("luxury_folio_events").select("id,action,occurred_at,detail")
      .eq("store_id", storeId).eq("folio_id", invoiceId).order("id", { ascending: false })
      .returns<FolioEvent[]>()).then(result => {
      if (!active) return;
      setEvents(result.data ?? []);
      setEventsError(result.error ? "No se pudo cargar el historial de cambios." : "");
    });
    return () => { active = false; };
  }, [storeId, invoiceId, revision]);

  async function submit(event: FormEvent, operation: () => Promise<void>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      await operation();
    } catch (cause) {
      setFeedback({ error: true, message: cause instanceof Error ? cause.message : "No se pudo guardar el cambio." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function updateSettings(nextNumber: number | null, closedMonth: string | null) {
    const { data, error } = await supabase.rpc("manage_luxury_folio_settings", {
      p_store: storeId, p_next: nextNumber, p_month: closedMonth,
    });
    if (error) throw new Error(error.message);
    onSettings(data as FolioSettings);
    setNext("");
    setConfirmClose(false);
    setFeedback({ message: nextNumber !== null ? "Próximo folio guardado." : "Mes cerrado." });
  }

  async function addPayment() {
    if (!invoice) return;
    const cents = Math.round(Number(amount) * 100);
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || cents < 1 || cents > balance) {
      throw new Error("Ingresa un importe mayor que cero y dentro del saldo pendiente.");
    }
    paymentId.current ??= crypto.randomUUID();
    const { data, error } = await supabase.rpc("add_luxury_folio_payment", {
      p_store: storeId, p_id: invoice.id,
      p_payment: { id: paymentId.current, cents, methodId, publicMethod, receivedOn, reference },
    }).single<Folio>();
    if (error || !data) throw new Error(error?.message || "No se pudo registrar el abono.");
    paymentId.current = null;
    setShowPayment(false);
    setFeedback({ message: "Abono registrado." });
    onUpdate?.(data);
  }

  const correctingPayment = invoice?.payments?.find(payment => payment.id === correcting);
  // En un mes cerrado solo un administrador corrige pagos, con motivo; queda en el historial.
  const canCorrect = Boolean(invoice && !invoice.is_test && !invoice.cancelled_at && (!closed || settings.canManage));

  function startCorrection(payment: NonNullable<Folio["payments"]>[number]) {
    if (!payment.id) return;
    setShowPayment(false);
    setShowRefund(false);
    setStatusAction(null);
    setFeedback(null);
    setCancelLine(null);
    setCorrecting(payment.id);
    setAmount((payment.cents / 100).toFixed(2));
    setMethodId(payment.methodId ?? "");
    setPublicMethod(payment.publicMethod ?? "");
    setReceivedOn(payment.receivedOn ?? easternToday());
    setReference(payment.reference ?? "");
    setReason("");
  }

  async function correctPayment() {
    if (!invoice || !correctingPayment?.id) return;
    const cents = Math.round(Number(amount) * 100);
    const maxCents = invoice.total_cents - paidCents + correctingPayment.cents;
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || cents < 1 || cents > maxCents) {
      throw new Error(`El importe debe ser mayor que cero y hasta ${money.format(maxCents / 100)}.`);
    }
    const monthClosed = closed || [receivedOn, correctingPayment.receivedOn ?? ""]
      .some(date => date && settings.closedMonths[date.slice(0, 7) + "-01"]);
    if (monthClosed && reason.trim().length < 3) throw new Error("El mes está cerrado: escribe el motivo de la corrección.");
    const { data, error } = await supabase.rpc("edit_luxury_folio_payment", {
      p_store: storeId, p_id: invoice.id, p_revision: invoice.revision,
      p_payment: { id: correctingPayment.id, cents, methodId, publicMethod, receivedOn, reference },
      p_reason: reason.trim() || null,
    }).single<Folio>();
    if (error || !data) throw new Error(error?.message || "No se pudo corregir el pago.");
    setCorrecting(null);
    setReason("");
    setFeedback({ message: "Pago corregido. El cambio quedó en el historial." });
    onUpdate?.(data);
  }

  const cancellable = (invoice?.lines ?? []).filter(line => line.financeKey && cancellableKinds.has(line.kind)
    && !line.serviceCancelled && line.cents > 0);
  const cancelTarget = cancellable.find(line => line.financeKey === cancelLine);
  const penaltyCents = /^\d+(?:\.\d{1,2})?$/.test(penalty) ? Math.round(Number(penalty) * 100) : Number.NaN;
  const cancelRefundCents = invoice && cancelTarget && Number.isFinite(penaltyCents)
    ? Math.max(0, paidCents - (invoice.total_cents - cancelTarget.cents + penaltyCents)) : 0;

  function startCancel() {
    setShowPayment(false);
    setShowRefund(false);
    setCorrecting(null);
    setStatusAction(null);
    setFeedback(null);
    setCancelLine(cancellable[0]?.financeKey ?? null);
    setPenalty("0.00");
    setReason("");
    setMethodId("");
    setPublicMethod("");
    setReceivedOn(easternToday());
    setReference("");
    paymentId.current = null;
  }

  async function cancelService() {
    if (!invoice || !cancelTarget?.financeKey) return;
    if (!Number.isFinite(penaltyCents) || penaltyCents < 0 || penaltyCents > cancelTarget.cents) {
      throw new Error(`La penalidad debe estar entre $0 y ${money.format(cancelTarget.cents / 100)}.`);
    }
    if (reason.trim().length < 3) throw new Error("Escribe el motivo de la cancelación.");
    if (cancelRefundCents > 0) paymentId.current ??= crypto.randomUUID();
    const { data, error } = await supabase.rpc("cancel_luxury_folio_service", {
      p_store: storeId, p_id: invoice.id, p_revision: invoice.revision, p_line: cancelTarget.financeKey,
      p_penalty_cents: penaltyCents, p_reason: reason.trim(),
      p_refund: cancelRefundCents > 0
        ? { id: paymentId.current, cents: cancelRefundCents, methodId, publicMethod, receivedOn, reference } : null,
    }).single<Folio>();
    if (error || !data) throw new Error(error?.message || "No se pudo cancelar el servicio.");
    paymentId.current = null;
    setCancelLine(null);
    setReason("");
    setFeedback({ message: cancelRefundCents > 0
      ? `Servicio cancelado. Reembolso de ${money.format(cancelRefundCents / 100)} registrado.` : "Servicio cancelado con su penalidad." });
    onUpdate?.(data);
  }

  async function addRefund() {
    if (!invoice) return;
    const cents = Math.round(Number(amount) * 100);
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || cents < 1 || cents > paidCents) {
      throw new Error("El reembolso debe ser mayor que cero y no puede superar lo cobrado.");
    }
    if (reason.trim().length < 3) throw new Error("Escribe el motivo del reembolso.");
    paymentId.current ??= crypto.randomUUID();
    const { data, error } = await supabase.rpc("refund_luxury_folio_payment", {
      p_store: storeId, p_id: invoice.id, p_revision: invoice.revision,
      p_refund: { id: paymentId.current, cents, methodId, publicMethod, receivedOn, reference, reason: reason.trim() },
    }).single<Folio>();
    if (error || !data) throw new Error(error?.message || "No se pudo registrar el reembolso.");
    paymentId.current = null;
    setShowRefund(false);
    setReason("");
    setFeedback({ message: "Reembolso registrado." });
    onUpdate?.(data);
  }

  async function updateStatus() {
    if (!invoice || !statusAction || !reason.trim()) return;
    const { data, error } = await supabase.rpc("update_luxury_folio_status", {
      p_store: storeId, p_id: invoice.id, p_revision: invoice.revision,
      p_action: statusAction, p_reason: reason.trim(),
    }).single<Folio>();
    if (error || !data) throw new Error(error?.message || "No se pudo cambiar el estado del folio.");
    setFeedback({ message: statusAction === "cancelled" ? "Factura cancelada." : "Folio reabierto." });
    setStatusAction(null);
    setReason("");
    onUpdate?.(data);
  }

  const message = feedback?.error && <p role="alert" className="text-sm text-red-700">{feedback.message}</p>;

  if (!invoice) {
    if (!settings.canManage) return null;
    return <details className={card}>
      <summary className="cursor-pointer font-bold">Consecutivo y cierre de mes</summary>
      <div className="grid gap-4 md:grid-cols-2">
        <form className="space-y-2" onSubmit={event => void submit(event, () => updateSettings(Number(next), null))}>
          <label className="block text-sm font-bold">Próximo folio operativo
            <input className={input} type="number" min="1" max="999999999" step="1" required
              value={next} placeholder={settings.nextNumber?.toString() ?? "Sin configurar"} onChange={event => setNext(event.target.value)} />
          </label>
          <button className={button} disabled={busy}>Guardar consecutivo</button>
        </form>
        <form className="space-y-2" onSubmit={event => void submit(event, () => updateSettings(null, month + "-01"))}>
          <label className="block text-sm font-bold">Mes de emisión
            <input className={input} type="month" required max={previousMonth()}
              value={month} onChange={event => { setMonth(event.target.value); setConfirmClose(false); }} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={confirmClose} onChange={event => setConfirmClose(event.target.checked)} />
            Confirmo el cierre de los folios de este mes
          </label>
          <button className={button} disabled={busy || !confirmClose}>Cerrar mes</button>
        </form>
      </div>
      {months.length > 0 && <p className="text-sm">Meses cerrados: {months.map(value => value.slice(0, 7)).join(", ")}</p>}
      {message}
    </details>;
  }

  return <section className={card} aria-label="Control del folio">
    <p className="font-bold">{invoice.is_test ? "Folio de prueba" : invoice.cancelled_at ? "Folio cancelado" : closed ? "Folio cerrado" : "Folio abierto"}</p>
    <div className="flex flex-wrap gap-2">
      {open && onEdit && <button type="button" className={button} disabled={busy} onClick={() => onEdit(invoice)}>Editar conceptos</button>}
      {open && balance > 0 && activeMethods.length > 0 && <button type="button" className={button} disabled={busy}
        onClick={() => {
          setStatusAction(null);
          setFeedback(null);
          if (!showPayment && !paymentId.current) {
            setAmount((balance / 100).toFixed(2));
            setReceivedOn(easternToday());
            setMethodId("");
            setPublicMethod("");
            setReference("");
          }
          setShowRefund(false);
          setCorrecting(null);
          setCancelLine(null);
          setShowPayment(!showPayment);
        }}>{showPayment ? "Ocultar abono" : "Registrar abono"}</button>}
      {canRefund && <button type="button" className={button} disabled={busy}
        onClick={() => {
          setStatusAction(null);
          setShowPayment(false);
          setFeedback(null);
          if (!showRefund) {
            paymentId.current = null;
            setAmount("");
            setReceivedOn(easternToday());
            setMethodId("");
            setPublicMethod("");
            setReference("");
            setReason("");
          }
          setCorrecting(null);
          setCancelLine(null);
          setShowRefund(!showRefund);
        }}>{showRefund ? "Ocultar reembolso" : "Registrar reembolso"}</button>}
      {open && settings.canManage && cancellable.length > 0 && <button type="button" className={button} disabled={busy}
        onClick={() => cancelLine ? setCancelLine(null) : startCancel()}>{cancelLine ? "Ocultar cancelación" : "Cancelar un servicio"}</button>}
      {settings.canManage && !invoice.is_test && !invoice.cancelled_at && <button type="button" className={button} disabled={busy}
        onClick={() => { setShowPayment(false); setShowRefund(false); setReason(""); setStatusAction(closed ? "reopened" : "cancelled"); setFeedback(null); }}>
        {closed ? "Reabrir folio" : "Cancelar factura"}
      </button>}
    </div>
    {/* Explica por qué no aparecen las acciones de edición o cobro. */}
    {!open && !invoice.cancelled_at && !invoice.is_test && <p role="status" className="text-sm text-slate-600">
      {closed ? `El mes de este folio está cerrado: ${settings.canManage ? "reábrelo" : "un administrador debe reabrirlo"} para editar conceptos o registrar abonos.`
        : "Este folio no se puede editar."}
    </p>}
    {open && balance > 0 && activeMethods.length === 0 && <p role="status" className="text-sm text-slate-600">
      Para registrar un abono, agrega una forma de pago activa en Facturación → Formas de pago.
    </p>}
    {showPayment && <form className="grid gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event => void submit(event, addPayment)}
      onInvalidCapture={event => { const field = event.target as HTMLInputElement;
        setFeedback({ error: true, message: `Revisa «${field.labels?.[0]?.textContent?.replace(/\s+/g, " ").trim() || "un campo"}»: ${field.validationMessage}` }); }}>
      <label className="text-sm font-bold">Cuenta interna
        <select className={input} value={methodId} required onChange={event => setMethodId(event.target.value)}>
          <option value="">Seleccionar</option>{activeMethods.map(method => <option key={method.id} value={method.id}>{method.name}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Forma visible al cliente
        <select className={input} value={publicMethod} required onChange={event => setPublicMethod(event.target.value)}>
          <option value="">Seleccionar</option>{publicPaymentMethods.map(method => <option key={method}>{method}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Fecha del pago
        <span className="block text-xs font-normal text-slate-600">Hasta 45 días antes de la emisión.</span>
        <input className={input} type="date" required min={earliestFolioPaymentDate(issuedOn)} max={easternToday()} value={receivedOn} onChange={event => setReceivedOn(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Importe (USD)
        <input className={input} type="number" required min="0.01" max={balance / 100} step="0.01" value={amount} onChange={event => setAmount(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Referencia (opcional)
        <input className={input} maxLength={120} value={reference} onChange={event => setReference(event.target.value)} />
      </label>
      <button className={button + " self-end"} disabled={busy}>Guardar abono</button>
    </form>}
    {showRefund && <form className="grid gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event => void submit(event, addRefund)}>
      <p className="text-sm text-slate-700 sm:col-span-2 lg:col-span-3">
        Devuelve al cliente lo cobrado de más (por ejemplo, un cobro duplicado). Sale de la cuenta elegida y rebaja lo pagado del folio.
        Cobrado hasta ahora: <strong>{money.format(paidCents / 100)}</strong>.
      </p>
      <label className="text-sm font-bold">Cuenta de donde sale el dinero
        <select className={input} value={methodId} required onChange={event => setMethodId(event.target.value)}>
          <option value="">Seleccionar</option>{activeMethods.map(method => <option key={method.id} value={method.id}>{method.name}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Forma visible al cliente
        <select className={input} value={publicMethod} required onChange={event => setPublicMethod(event.target.value)}>
          <option value="">Seleccionar</option>{publicPaymentMethods.map(method => <option key={method}>{method}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Fecha del reembolso
        <input className={input} type="date" required min={earliestFolioPaymentDate(issuedOn)} max={easternToday()} value={receivedOn} onChange={event => setReceivedOn(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Importe (USD)
        <input className={input} type="number" required min="0.01" max={paidCents / 100} step="0.01" value={amount} onChange={event => setAmount(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Motivo
        <input className={input} required minLength={3} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Referencia (opcional)
        <input className={input} maxLength={120} value={reference} onChange={event => setReference(event.target.value)} />
      </label>
      <button className={button + " self-end"} disabled={busy}>Guardar reembolso</button>
    </form>}
    {statusAction && <form className="space-y-3 border-t pt-3" onSubmit={event => void submit(event, updateStatus)}>
      {statusAction === "cancelled" && <p className="text-sm">El folio quedará en el historial. Los pagos registrados se conservan y cualquier devolución se gestiona por separado.</p>}
      <label className="block text-sm font-bold">Motivo
        <input className={input} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      {!reason.trim() && <p role="status" className="text-sm font-bold text-amber-800">Escribe el motivo para confirmar.</p>}
      <div className="flex gap-2">
        <button className={button} disabled={busy || !reason.trim()}>{statusAction === "reopened" ? "Confirmar reapertura" : "Confirmar cancelación"}</button>
        <button type="button" className={button} disabled={busy} onClick={() => setStatusAction(null)}>Volver</button>
      </div>
    </form>}
    {cancelLine && <form className="grid gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event => void submit(event, cancelService)}>
      <p className="text-sm text-slate-700 sm:col-span-2 lg:col-span-3">
        El servicio queda en la factura como «Penalidad por cancelación» con el importe que se retiene. Si lo cobrado supera el nuevo total, se registra el reembolso del resto.
        Si el proveedor cobra una penalidad distinta, ajusta su costo en el folio.
      </p>
      <label className="text-sm font-bold sm:col-span-2">Servicio
        <select className={input} value={cancelLine} required onChange={event => setCancelLine(event.target.value)}>
          {cancellable.map(line => <option key={line.financeKey} value={line.financeKey}>{line.description} · {money.format(line.cents / 100)}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Penalidad que se retiene (USD)
        <input className={input} type="number" required min="0" step="0.01" max={(cancelTarget?.cents ?? 0) / 100} value={penalty}
          onChange={event => setPenalty(event.target.value)} />
      </label>
      <label className="text-sm font-bold sm:col-span-2 lg:col-span-3">Motivo
        <input className={input} required minLength={3} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      {cancelRefundCents > 0 && <>
        <p className="text-sm font-bold text-amber-900 sm:col-span-2 lg:col-span-3">Reembolso al cliente: {money.format(cancelRefundCents / 100)}</p>
        <label className="text-sm font-bold">Cuenta de donde sale el dinero
          <select className={input} value={methodId} required onChange={event => setMethodId(event.target.value)}>
            <option value="">Seleccionar</option>{activeMethods.map(method => <option key={method.id} value={method.id}>{method.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold">Forma visible al cliente
          <select className={input} value={publicMethod} required onChange={event => setPublicMethod(event.target.value)}>
            <option value="">Seleccionar</option>{publicPaymentMethods.map(method => <option key={method}>{method}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold">Fecha del reembolso
          <input className={input} type="date" required min={earliestFolioPaymentDate(issuedOn)} max={easternToday()} value={receivedOn} onChange={event => setReceivedOn(event.target.value)} />
        </label>
        <label className="text-sm font-bold">Referencia (opcional)
          <input className={input} maxLength={120} value={reference} onChange={event => setReference(event.target.value)} />
        </label>
      </>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        <button className={button} disabled={busy}>Confirmar cancelación del servicio</button>
      </div>
    </form>}
    {correctingPayment && <form className="grid gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event => void submit(event, correctPayment)}>
      <p className="text-sm text-slate-700 sm:col-span-2 lg:col-span-3">
        Corrige el pago de {money.format(correctingPayment.cents / 100)} del {correctingPayment.receivedOn}. El cambio queda en el historial del folio.
        {closed && " El mes de este folio está cerrado: escribe el motivo."}
      </p>
      <label className="text-sm font-bold">Cuenta interna
        <select className={input} value={methodId} required onChange={event => setMethodId(event.target.value)}>
          <option value="">Seleccionar</option>
          {methods.filter(method => method.active || method.id === correctingPayment.methodId)
            .map(method => <option key={method.id} value={method.id}>{method.name}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Forma visible al cliente
        <select className={input} value={publicMethod} required onChange={event => setPublicMethod(event.target.value)}>
          <option value="">Seleccionar</option>{publicPaymentMethods.map(method => <option key={method}>{method}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Fecha del pago
        <input className={input} type="date" required min={earliestFolioPaymentDate(issuedOn)} max={easternToday()} value={receivedOn} onChange={event => setReceivedOn(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Importe (USD)
        <input className={input} type="number" required min="0.01" step="0.01"
          max={(invoice.total_cents - paidCents + correctingPayment.cents) / 100} value={amount} onChange={event => setAmount(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Referencia (opcional)
        <input className={input} maxLength={120} value={reference} onChange={event => setReference(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Motivo{closed ? "" : " (opcional)"}
        <input className={input} required={closed} minLength={closed ? 3 : undefined} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        <button className={button} disabled={busy}>Guardar corrección</button>
        <button type="button" className={button} disabled={busy} onClick={() => setCorrecting(null)}>Cancelar</button>
      </div>
    </form>}
    {message}
    {Boolean(invoice.payments?.length) && <details>
      <summary className="cursor-pointer text-sm font-bold">Detalle interno de pagos</summary>
      <ul className="mt-2 space-y-1 text-sm">
        {invoice.payments?.map((payment, index) => <li key={payment.id ?? index} className="flex flex-wrap items-center gap-2 break-words">
          <span>{[payment.kind === "refund" ? "Reembolso" : "", payment.receivedOn, payment.methodName, payment.publicMethod,
            money.format(payment.cents / 100), payment.reference, payment.reason].filter(Boolean).join(" · ")}</span>
          {canCorrect && payment.kind !== "refund" && payment.id && <button type="button" className="rounded border border-slate-300 px-2 py-0.5 text-xs font-bold"
            disabled={busy} onClick={() => startCorrection(payment)}>Corregir</button>}
        </li>)}
      </ul>
    </details>}
    {!invoice.is_test && settings.canManage && <FolioMargin storeId={storeId} folioId={invoice.id} revision={invoice.revision} />}
    {!invoice.is_test && <details>
      <summary className="cursor-pointer text-sm font-bold">Historial de cambios</summary>
      {eventsError && <p role="alert" className="text-sm text-red-700">{eventsError}</p>}
      {events === null && <p className="text-sm">Cargando historial…</p>}
      {events && <ul className="mt-2 space-y-1 text-sm">
        {events.map(event => <li key={event.id}>
          {eventTime.format(new Date(event.occurred_at))} · {eventLabels[event.action]}
          {event.detail.fromProvider && ` · ${event.detail.fromProvider} → ${event.detail.toProvider ?? ""}`}
          {event.detail.cents !== undefined && ` · ${money.format(event.detail.cents / 100)}`}
          {event.detail.closedMonth && " · mes cerrado"}
          {event.detail.reason && ` · ${event.detail.reason}`}
        </li>)}
      </ul>}
    </details>}
  </section>;
}

type Margin = { totalCents: number; supplierCents: number; expenseCents: number; marginCents: number;
  expenses: { id: string; description: string; category: string; cents: number; on: string; provider: string | null; pending: boolean }[] };

/** Utilidad del folio: total menos costos de proveedores y gastos ligados al folio en Finanzas. */
function FolioMargin({ storeId, folioId, revision }: { storeId: string; folioId: string; revision: number }) {
  const [margin, setMargin] = useState<Margin | null>(null);
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_luxury_folio_margin", { p_store: storeId, p_folio: folioId }).then(({ data }) => {
      if (active && data) setMargin(data as Margin);
    });
    return () => { active = false; };
  }, [storeId, folioId, revision]);
  if (!margin) return null;
  return <details>
    <summary className="cursor-pointer text-sm font-bold">Utilidad del folio · {money.format(margin.marginCents / 100)}</summary>
    <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-4">
      {([["Facturado", margin.totalCents], ["Costos de proveedores", margin.supplierCents], ["Gastos ligados", margin.expenseCents],
        ["Utilidad", margin.marginCents]] as const).map(([label, cents]) => <div key={label} className="rounded-lg bg-slate-50 p-2">
        <dt>{label}</dt><dd className="font-black tabular-nums">{money.format(cents / 100)}</dd>
      </div>)}
    </dl>
    {margin.expenses.length > 0 && <ul className="mt-2 space-y-1 text-sm text-slate-600">
      {margin.expenses.map(expense => <li key={expense.id}>{expense.on} · {expense.category} · {expense.description}
        {expense.provider ? ` · ${expense.provider}` : ""} · {money.format(expense.cents / 100)}{expense.pending ? " · por pagar" : ""}</li>)}
    </ul>}
    <p className="mt-1 text-xs text-slate-500">Los gastos se ligan a un folio al registrarlos en Finanzas (campo «Folio relacionado»).</p>
  </details>;
}
