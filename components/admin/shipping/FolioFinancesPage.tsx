"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { canUseWfBilling } from "@/lib/admin/wf-billing";
import { canAccessAdminPath } from "@/lib/admin/navigation-access";
import { supabase } from "@/lib/supabase";
import { luxuryFolioServices } from "@/lib/luxury/folio-services";
import LuxuryOutflowFields, {
  emptyOutflow, financeButton, financeCents, financeField, financeMoney, financePanel,
} from "@/components/admin/shipping/LuxuryOutflowFields";

type MoneyReport = {
  discounts?: number; rounding?: number; giftCosts?: number;
  billed: number; received: number; undatedReceipts: number; customerDue: number;
  supplierCosts: number; supplierPaid: number; supplierDue: number; expenses: number;
  providers: { provider_id: string; provider: string; cents: number; paid: number; due: number }[];
  monthly: { month: string; billed: number; received: number; supplier_paid: number; expenses: number; new_customers: number; returning_customers: number }[];
  services: { service: string; billed: number; costs: number }[];
  expenseCategories: { category: string; count: number; cents: number }[];
};
type ShippingProviderReport = {
  provider: string; billed: number; costs: number; paid: number; due: number; pending: number;
};
type Schedule = {
  revenue: { month: string; billed: number }[];
  alerts: { party: "customer" | "supplier"; folio: number; name: string; due_on: string | null; balance: number;
    status: "overdue" | "soon" | "pending" }[];
};
const dueStatus = { overdue: "Vencido", soon: "Vence en 7 días o menos", pending: "Pendiente" } as const;
type Expense = { id: string; description: string; category: string; cents: number; paid_on: string; method: string; reference?: string };
const serviceNames: Record<string, string> = {
  remittance: "Remesas", product: "Tienda física", customs: "Aduana", pickup: "Recogida",
  discount: "Descuentos", rounding: "Ajuste de centavos", tax: "Impuestos", surcharge: "Suplementos", other: "Otros servicios",
  ...Object.fromEntries(Object.entries(luxuryFolioServices).map(([key, service]) => [key, service.label])),
};

export default function FolioFinancesPage({ wf = false }: { wf?: boolean }) {
  const { access, store, isSuperAdmin, loading } = useAdminAccess();
  const { store: selected, loading: storeLoading } = useStore();
  const agency = isSuperAdmin ? selected || store : store;
  if (loading || storeLoading) return <p role="status" className="p-5">Cargando agencia…</p>;
  const member = access?.storeMembership ?? null;
  const allowed = wf ? canUseWfBilling(agency, member, isSuperAdmin) && (isSuperAdmin || ["OWNER", "ADMIN"].includes(member?.role ?? ""))
    : agency?.slug === "luxury-travel-point" && agency.module_shipping_enabled
      && canAccessAdminPath("/admin/folios/finanzas", member, isSuperAdmin);
  if (!agency || !allowed) return <p className="p-6">Finanzas no está disponible para esta agencia o tu usuario.</p>;
  return <FinanceReport key={agency.id} storeId={agency.id} wf={wf} />;
}

const expensePageSize = 20;
function FinanceReport({ storeId, wf }: { storeId: string; wf: boolean }) {
  const [filters, setFilters] = useState({ from: "", until: "" });
  const [range, setRange] = useState(filters);
  const [shippingProviders, setShippingProviders] = useState<ShippingProviderReport[]>([]);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [report, setReport] = useState<MoneyReport | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expensePage, setExpensePage] = useState(0);
  const [expenseMore, setExpenseMore] = useState(false);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => {
      setLoading(true);
      setError("");
      let query = supabase.from("luxury_operating_expenses")
        .select("id,description,category,cents,paid_on,method,reference").eq("store_id", storeId);
      if (range.from) query = query.gte("paid_on", range.from);
      if (range.until) query = query.lte("paid_on", range.until);
      const offset = expensePage * expensePageSize;
      const params = { p_store: storeId, p_from: range.from || null, p_until: range.until || null };
      void Promise.all([
        supabase.rpc("get_luxury_finance_report", params),
        supabase.rpc("get_luxury_folio_schedule_report", params),
        wf ? supabase.rpc("get_wf_shipping_folio_finances", params) : null,
        query.order("paid_on", { ascending: false }).order("id").range(offset, offset + expensePageSize).returns<Expense[]>(),
      ]).then(([stats, dates, shipping, expenseRows]) => {
        if (!active) return;
        setError(stats.error?.message || dates.error?.message || shipping?.error?.message || expenseRows.error?.message || "");
        setShippingProviders((shipping?.data ?? []) as ShippingProviderReport[]);
        setSchedule(dates.error ? null : dates.data as Schedule);
        setReport(stats.error ? null : stats.data as MoneyReport);
        setExpenses((expenseRows.data ?? []).slice(0, expensePageSize));
        setExpenseMore((expenseRows.data?.length ?? 0) > expensePageSize);
        setLoading(false);
      }, () => {
        if (!active) return;
        setError("No se pudo cargar el reporte.");
        setLoading(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timeout); };
  }, [storeId, wf, range, expensePage, version]);

  return <main className="mx-auto max-w-6xl space-y-4 p-4 pb-24 sm:p-6">
    <header>
      <h1 className="text-3xl font-black text-[#061b3a]">Finanzas de {wf ? "WF Cargo" : "Luxury"}</h1>
      <p className="text-sm text-slate-600">Facturación por emisión. Cobros, pagos a proveedores y gastos por fecha del movimiento.</p>
    </header>
    <form className={financePanel + " flex flex-wrap items-end gap-3"} onSubmit={event => {
      event.preventDefault(); setExpensePage(0); setRange({ ...filters });
    }}>
      <label className="text-sm font-bold">Desde
        <input type="date" className={financeField} value={filters.from} max={filters.until || undefined}
          onChange={event => setFilters(current => ({ ...current, from: event.target.value }))} />
      </label>
      <label className="text-sm font-bold">Hasta
        <input type="date" className={financeField} value={filters.until} min={filters.from || undefined}
          onChange={event => setFilters(current => ({ ...current, until: event.target.value }))} />
      </label>
      <button className={financeButton} disabled={loading}>Filtrar</button>
      <button type="button" className={financeButton} disabled={loading} onClick={() => {
        setExpensePage(0); setFilters({ from: "", until: "" }); setRange({ from: "", until: "" });
      }}>Todo el historial</button>
    </form>
    <ExpenseEntry storeId={storeId} onSaved={() => { setExpensePage(0); setVersion(value => value + 1); }} />
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {loading && <p role="status">Cargando movimientos…</p>}
    {report && !loading && !error && <>
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([
          ["Facturado", report.billed], ["Cobrado en el período", report.received],
          ["Descuentos", report.discounts ?? 0], ["Ajustes de centavos", report.rounding ?? 0],
          ["Costo de obsequios", report.giftCosts ?? 0],
          ["Margen tras costos registrados", report.billed - report.supplierCosts - (report.giftCosts ?? 0)],
          ["Costos de proveedores", report.supplierCosts], ["Pagado a proveedores", report.supplierPaid],
          ["Gastos operativos", report.expenses], ["Flujo neto registrado", report.received - report.supplierPaid - report.expenses],
          ["Por cobrar a la fecha", report.customerDue], ["Por pagar a la fecha", report.supplierDue],
        ] as const).map(([label, value]) => <div className="rounded-xl border border-slate-200 bg-white p-3" key={label}>
          <dt className="text-sm">{label}</dt><dd className="text-xl font-black tabular-nums">{financeMoney(value)}</dd>
        </div>)}
      </dl>
      <p className="text-sm text-slate-600">Los saldos actuales abarcan todos los folios activos. Los pagos ya realizados a proveedores se conservan en el flujo de caja aunque después se cancele la factura.</p>
      {report.undatedReceipts > 0 && <p className="text-sm text-amber-900">
        Cobros históricos sin fecha registrada · {financeMoney(report.undatedReceipts)}. Se muestran por separado del flujo por período.
      </p>}
      {schedule && <>
        <FinanceTable title="Vencimientos pendientes" headers={["Cuenta", "Folio", "Cliente o proveedor", "Vence", "Estado", "Saldo"]}
          rows={schedule.alerts.map(row => [row.party === "customer" ? "Por cobrar" : "Por pagar",
            String(row.folio).padStart(6, "0"), row.name, row.due_on ?? "Sin fecha",
            <span key="status" className={row.status === "overdue" ? "font-bold text-red-700" : row.status === "soon" ? "font-bold text-amber-800" : ""}>
              {dueStatus[row.status]}
            </span>, financeMoney(row.balance)])} />
        <FinanceTable title="Ingresos por fecha del servicio" headers={["Mes del servicio", "Importe de los conceptos"]}
          rows={schedule.revenue.map(row => [row.month, financeMoney(row.billed)])} />
      </>}
      <FinanceTable title="Comparación mensual" headers={["Mes", "Facturado", "Cobrado", "Pagado a proveedores", "Gastos", "Clientes nuevos", "Clientes recurrentes"]}
        rows={report.monthly.map(row => [row.month, financeMoney(row.billed), financeMoney(row.received), financeMoney(row.supplier_paid),
          financeMoney(row.expenses), row.new_customers, row.returning_customers])} />
      {wf && <>
        <FinanceTable title="Envíos facturados por proveedor en el período"
          headers={["Proveedor", "Facturado", "Costo registrado", "Pagado al proveedor", "Saldo registrado", "Margen bruto", "Conceptos sin costo"]}
          rows={shippingProviders.map(row => [row.provider, financeMoney(row.billed), financeMoney(row.costs),
            financeMoney(row.paid), financeMoney(row.due), row.pending ? "Pendiente" : financeMoney(row.billed - row.costs), row.pending])} />
        <p className="text-sm text-slate-600">Los pagos y saldos de esta tabla corresponden a los envíos facturados en el período. El margen se muestra antes de ajustes generales del folio y gastos operativos.</p>
      </>}
      <FinanceTable title="Cuentas por pagar por proveedor" headers={["Proveedor", "Costo", "Pagado", "Saldo"]}
        rows={report.providers.map(row => [row.provider, financeMoney(row.cents), financeMoney(row.paid), financeMoney(row.due)])} />
      <FinanceTable title="Facturación y costos por servicio" headers={["Servicio o modalidad", "Facturado", "Costo registrado", "Margen antes de gastos"]}
        rows={report.services.map(row => [serviceNames[row.service] ?? row.service, financeMoney(row.billed),
          financeMoney(row.costs), financeMoney(row.billed - row.costs)])} />
      <FinanceTable title="Gastos por categoría" headers={["Categoría", "Movimientos", "Importe"]}
        rows={report.expenseCategories.map(row => [row.category, row.count, financeMoney(row.cents)])} />
      <FinanceTable title="Historial de gastos operativos" headers={["Fecha", "Categoría", "Descripción", "Pago", "Importe"]}
        rows={expenses.map(row => [row.paid_on, row.category, row.description,
          [row.method, row.reference].filter(Boolean).join(" · "), financeMoney(row.cents)])}>
        {(expensePage > 0 || expenseMore) && <nav aria-label="Páginas de gastos" className="flex flex-wrap gap-2">
          <button type="button" className={financeButton} disabled={!expensePage} onClick={() => setExpensePage(value => value - 1)}>Anterior</button>
          <button type="button" className={financeButton} disabled={!expenseMore} onClick={() => setExpensePage(value => value + 1)}>Siguiente</button>
        </nav>}
      </FinanceTable>
    </>}
  </main>;
}

function FinanceTable({ title, headers, rows, children }: { title: string; headers: string[]; rows: ReactNode[][]; children?: ReactNode }) {
  return <section className={financePanel}>
    <h2 className="text-lg font-black text-[#061b3a]">{title}</h2>
    {rows.length ? <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] text-left text-sm">
        <caption className="sr-only">{title}</caption>
        <thead className="bg-slate-50"><tr>{headers.map(header => <th scope="col" className="px-3 py-2" key={header}>{header}</th>)}</tr></thead>
        <tbody className="divide-y">{rows.map((row, index) => <tr key={index}>
          {row.map((cell, i) => <td key={i} className="px-3 py-2 tabular-nums">{cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <p className="text-sm text-slate-600">Sin movimientos registrados.</p>}
    {children}
  </section>;
}

function ExpenseEntry({ storeId, onSaved }: { storeId: string; onSaved: () => void }) {
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [outflow, setOutflow] = useState(emptyOutflow);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const id = useRef<string | null>(null);
  const inFlight = useRef(false);

  async function save() {
    const cents = financeCents(outflow.amount);
    if (inFlight.current || !cents || !description.trim() || !category.trim()) return;
    inFlight.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      id.current ??= crypto.randomUUID();
      const { error } = await supabase.rpc("add_luxury_operating_expense", {
        p_store: storeId, p_id: id.current, p_description: description.trim(), p_category: category.trim(),
        p_cents: cents, p_on: outflow.date, p_method: outflow.method, p_reference: outflow.reference,
      });
      if (error) throw new Error(error.message);
      id.current = null;
      setDescription("");
      setCategory("");
      setOutflow(emptyOutflow());
      setFeedback({ error: false, text: "Gasto registrado." });
      onSaved();
    } catch (cause) {
      setFeedback({ error: true, text: cause instanceof Error ? cause.message : "No se pudo registrar el gasto." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <details className={financePanel}>
    <summary className="cursor-pointer font-bold">Registrar gasto operativo</summary>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-sm font-bold">Categoría
          <input className={financeField} required maxLength={80} value={category}
            onChange={event => { id.current = null; setCategory(event.target.value); }} />
        </label>
        <label className="text-sm font-bold">Descripción
          <input className={financeField} required maxLength={200} value={description}
            onChange={event => { id.current = null; setDescription(event.target.value); }} />
        </label>
        <LuxuryOutflowFields value={outflow} onChange={value => { id.current = null; setOutflow(value); }} />
        <button className={financeButton + " justify-self-start"}>{busy ? "Guardando…" : "Guardar gasto"}</button>
      </fieldset>
    </form>
    {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-red-700" : "text-slate-700"}>
      {feedback.text}
    </p>}
  </details>;
}
