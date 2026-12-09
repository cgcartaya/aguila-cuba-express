"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import { supabase } from "@/lib/supabase";
import { luxuryFolioServices } from "@/lib/luxury/folio-services";
import LuxuryOutflowFields, {
  emptyOutflow, financeButton, financeCents, financeField, financeMoney, financePanel, useLuxuryAccounts,
} from "@/components/admin/shipping/LuxuryOutflowFields";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

type MoneyReport = {
  discounts?: number; rounding?: number; giftCosts?: number; giftExtraCosts?: number; supplierNotes?: number;
  giftBreakdown?: { product: number; shipment: number; amount: number };
  billed: number; received: number; undatedReceipts: number; customerDue: number;
  supplierCosts: number; supplierPaid: number; supplierDue: number; expenses: number;
  providers: { provider_id: string; provider: string; cents: number; paid: number; due: number }[];
  monthly: { month: string; billed: number; received: number; supplier_paid: number; expenses: number; gifts?: number; new_customers: number; returning_customers: number }[];
  // Solo en agencias hijas: lo que le toca a la principal (renglones de las facturas) y su estado de cuenta.
  parentName?: string; parentCosts?: number; parentPaid?: number; parentDue?: number;
  services: { service: string; billed: number; costs: number }[];
  expenseCategories: { category: string; count: number; cents: number }[];
};
type ShippingProviderReport = {
  provider: string; billed: number; costs: number; paid: number | null; due: number | null; pending: number; parentAgency?: boolean;
};
type Schedule = {
  revenue: { month: string; billed: number }[];
  alerts: { party: "customer" | "supplier"; folio: number; name: string; due_on: string | null; balance: number;
    status: "overdue" | "soon" | "pending" }[];
};
const dueStatus = { overdue: "Vencido", soon: "Vence en 7 días o menos", pending: "Pendiente" } as const;
type ExpenseType = "fixed" | "variable";
type Expense = { id: string; description: string; category: string; cents: number; paid_on: string; method: string | null; reference?: string;
  expense_type?: ExpenseType; template_id?: string | null; account_id?: string | null; folio_id?: string | null;
  provider_id?: string | null; provider_name?: string | null; settled_on?: string | null };
const expenseColumns = "id,description,category,cents,paid_on,method,reference,expense_type,template_id,account_id,folio_id,provider_id,provider_name,settled_on";
type ExpenseTemplate = { id: string; description: string; category: string; method: string | null; cents: number | null; active: boolean };
const expenseTypeLabels: Record<ExpenseType, string> = { fixed: "Fijo", variable: "Variable" };
const serviceNames: Record<string, string> = {
  remittance: "Remesas", product: "Tienda física", customs: "Aduana", pickup: "Recogida",
  delivery: "Delivery", service_fee: "Cargos por factura", packaging: "Envoltura y embalaje",
  discount: "Descuentos", rounding: "Ajuste de centavos", tax: "Impuestos", surcharge: "Suplementos", other: "Otros servicios",
  ...Object.fromEntries(Object.entries(luxuryFolioServices).map(([key, service]) => [key, service.label])),
};

export default function FolioFinancesPage() {
  return <BillingGate manage unavailable="Finanzas no está disponible para esta agencia o tu usuario.">
    {({ agency, standard }) => <FinanceReport key={agency.id} storeId={agency.id} agencyName={agency.name} wf={standard} />}
  </BillingGate>;
}

const expensePageSize = 20;
function FinanceReport({ storeId, wf }: { storeId: string; agencyName?: string; wf: boolean }) {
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
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [payingExpense, setPayingExpense] = useState<Expense | null>(null);
  const [expenseTotals, setExpenseTotals] = useState<Record<ExpenseType, number> | null>(null);
  const [expenseError, setExpenseError] = useState("");

  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => {
      setLoading(true);
      setError("");
      let query = supabase.from("luxury_operating_expenses")
        .select(expenseColumns).eq("store_id", storeId);
      if (range.from) query = query.gte("paid_on", range.from);
      if (range.until) query = query.lte("paid_on", range.until);
      const offset = expensePage * expensePageSize;
      const params = { p_store: storeId, p_from: range.from || null, p_until: range.until || null };
      let totalsQuery = supabase.from("luxury_operating_expenses").select("expense_type,cents").eq("store_id", storeId);
      if (range.from) totalsQuery = totalsQuery.gte("paid_on", range.from);
      if (range.until) totalsQuery = totalsQuery.lte("paid_on", range.until);
      void Promise.resolve(totalsQuery.limit(10000).returns<{ expense_type: ExpenseType; cents: number }[]>()).then(({ data }) => {
        if (!active || !data) return;
        setExpenseTotals(data.reduce((sum, row) => ({ ...sum, [row.expense_type]: sum[row.expense_type] + Number(row.cents) }),
          { fixed: 0, variable: 0 } as Record<ExpenseType, number>));
      });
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

  async function removeExpense(expense: Expense) {
    if (!window.confirm(`¿Borrar el gasto «${expense.description}» de ${financeMoney(expense.cents)} del ${expense.paid_on}? Queda en el historial.`)) return;
    setExpenseError("");
    let { error: cause } = await supabase.rpc("delete_luxury_operating_expense", { p_store: storeId, p_id: expense.id, p_reason: null });
    if (cause?.message.includes("mes está cerrado")) {
      const reason = window.prompt("El mes de este gasto está cerrado. Escribe el motivo para borrarlo:")?.trim();
      if (!reason) return;
      ({ error: cause } = await supabase.rpc("delete_luxury_operating_expense", { p_store: storeId, p_id: expense.id, p_reason: reason }));
    }
    if (cause) { setExpenseError(cause.message); return; }
    if (editingExpense?.id === expense.id) setEditingExpense(null);
    setVersion(value => value + 1);
  }

  return <main className="mx-auto max-w-6xl space-y-4 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" title="Finanzas"
      description="Facturación por emisión. Cobros, pagos a proveedores y gastos por fecha del movimiento."
      actions={<div className="flex flex-wrap gap-2">
        <Link href="/admin/facturacion/finanzas/cuentas" className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-[#061b3a]">
          Cuentas y traspasos
        </Link>
        {!wf && <Link href="/admin/facturacion/finanzas/liquidaciones" className="inline-flex min-h-10 items-center rounded-xl bg-[#061b3a] px-4 py-2 text-sm font-bold text-white">
          Liquidar proveedor por viaje
        </Link>}
      </div>} />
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
    <ExpenseEntry storeId={storeId} version={version} onSaved={() => { setExpensePage(0); setVersion(value => value + 1); }} />
    <FixedExpenses storeId={storeId} version={version} onSaved={() => { setExpensePage(0); setVersion(value => value + 1); }} />
    <PayableExpenses storeId={storeId} version={version} onPay={expense => { setExpenseError(""); setPayingExpense(expense); }} />
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {loading && <p role="status">Cargando movimientos…</p>}
    {report && !loading && !error && <>
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([
          ["Facturado", report.billed], ["Cobrado en el período", report.received],
          ["Descuentos", report.discounts ?? 0], ["Ajustes de centavos", report.rounding ?? 0],
          ["Obsequios del período", report.giftCosts ?? 0],
          // Los envíos regalados ya están en los costos del proveedor y los montos regalados ya
          // se rebajaron de lo facturado: solo el costo de los productos regalados se resta aquí.
          ["Margen tras costos registrados", report.billed - report.supplierCosts - (report.giftExtraCosts ?? report.giftCosts ?? 0)],
          ["Costos de proveedores", report.supplierCosts], ["Pagado a proveedores", report.supplierPaid],
          ["Gastos operativos", report.expenses], ["Flujo neto registrado", report.received - report.supplierPaid - report.expenses],
          ["Por cobrar a la fecha", report.customerDue], ["Por pagar a la fecha", report.supplierDue],
        ] as const).map(([label, value]) => <div className="rounded-xl border border-slate-200 bg-white p-3" key={label}>
          <dt className="text-sm">{label}</dt><dd className="text-xl font-black tabular-nums">{financeMoney(value)}</dd>
        </div>)}
      </dl>
      {report.giftBreakdown && (report.giftCosts ?? 0) > 0 && <p className="text-sm text-slate-600">
        Obsequios: productos {financeMoney(report.giftBreakdown.product)} · envíos regalados {financeMoney(report.giftBreakdown.shipment)} (incluidos en costos de proveedores)
        · montos de envío regalados {financeMoney(report.giftBreakdown.amount)} (ya rebajados de lo facturado). Cada obsequio se cuenta una sola vez en el margen.
      </p>}
      {report.parentName && <p className="rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-900">
        Lo que le toca a {report.parentName} en el período: {financeMoney(report.parentCosts ?? 0)} (envíos, delivery y cargos de su lista),
        incluido en costos de proveedores. Pagado en el período: {financeMoney(report.parentPaid ?? 0)}. Saldo a la fecha con {report.parentName}:{" "}
        <strong>{financeMoney(report.parentDue ?? 0)}</strong>. Los pagos a {report.parentName} se registran en su{" "}
        <Link className="font-bold underline" href="/admin/facturacion/cuenta-principal">estado de cuenta</Link>.
      </p>}
      {!!report.supplierNotes && <p className="text-sm text-slate-600">
        Notas de crédito/débito de proveedores en el período: {financeMoney(report.supplierNotes)} (incluidas en costos y pagos a proveedores).
      </p>}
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
      <FinanceTable title="Comparación mensual" headers={["Mes", "Facturado", "Cobrado", "Pagado a proveedores", "Gastos", "Obsequios", "Clientes nuevos", "Clientes recurrentes"]}
        rows={report.monthly.map(row => [row.month, financeMoney(row.billed), financeMoney(row.received), financeMoney(row.supplier_paid),
          financeMoney(row.expenses), financeMoney(row.gifts ?? 0), row.new_customers, row.returning_customers])} />
      {wf && <>
        <FinanceTable title="Envíos facturados por proveedor en el período"
          headers={["Proveedor", "Facturado", "Costo registrado", "Pagado al proveedor", "Saldo registrado", "Margen bruto", "Conceptos sin costo"]}
          rows={shippingProviders.map(row => [row.provider, financeMoney(row.billed), financeMoney(row.costs),
            row.paid === null ? "En estado de cuenta" : financeMoney(row.paid), row.due === null ? "En estado de cuenta" : financeMoney(row.due),
            row.pending ? "Pendiente" : financeMoney(row.billed - row.costs), row.pending])} />
        <p className="text-sm text-slate-600">Los pagos y saldos de esta tabla corresponden a los envíos facturados en el período. El margen se muestra antes de ajustes generales del folio y gastos operativos.</p>
      </>}
      <FinanceTable title="Cuentas por pagar por proveedor" headers={["Proveedor", "Costo", "Pagado", "Saldo"]}
        rows={report.providers.map(row => [row.provider, financeMoney(row.cents), financeMoney(row.paid), financeMoney(row.due)])} />
      <FinanceTable title="Facturación y costos por servicio" headers={["Servicio o modalidad", "Facturado", "Costo registrado", "Margen antes de gastos"]}
        rows={report.services.map(row => [serviceNames[row.service] ?? row.service, financeMoney(row.billed),
          financeMoney(row.costs), financeMoney(row.billed - row.costs)])} />
      <FinanceTable title="Gastos por categoría" headers={["Categoría", "Movimientos", "Importe"]}
        rows={report.expenseCategories.map(row => [row.category, row.count, financeMoney(row.cents)])} />
      {editingExpense && <ExpenseEntry key={editingExpense.id} storeId={storeId} version={version} expense={editingExpense}
        onCancel={() => setEditingExpense(null)}
        onSaved={() => { setEditingExpense(null); setVersion(value => value + 1); }} />}
      {payingExpense && <PayExpense key={payingExpense.id} storeId={storeId} expense={payingExpense}
        onCancel={() => setPayingExpense(null)} onPaid={() => { setPayingExpense(null); setVersion(value => value + 1); }} />}
      {expenseError && <p role="alert" className="text-sm text-red-700">{expenseError}</p>}
      {expenseTotals && <dl className="grid gap-2 sm:grid-cols-2">
        {(["fixed", "variable"] as const).map(kind => <div key={kind} className="rounded-xl border border-slate-200 bg-white p-3">
          <dt className="text-sm">Gastos {kind === "fixed" ? "fijos" : "variables"} del período</dt>
          <dd className="text-xl font-black tabular-nums">{financeMoney(expenseTotals[kind])}</dd>
        </div>)}
      </dl>}
      <FinanceTable title="Historial de gastos operativos" headers={["Fecha", "Categoría", "Descripción", "Pago", "Importe", ""]}
        rows={expenses.map(row => [row.paid_on, <span key="category">{row.category}
          <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-600">{expenseTypeLabels[row.expense_type ?? "variable"]}</span></span>, row.description,
          row.settled_on ? [row.method, row.reference, row.provider_name].filter(Boolean).join(" · ")
            : <span key="payable" className="font-bold text-amber-800">Por pagar · {row.provider_name}</span>, financeMoney(row.cents),
          <span key="actions" className="flex gap-1">
            {!row.settled_on && <button type="button" className="rounded border border-amber-400 px-2 py-1 text-xs font-bold text-amber-900"
              onClick={() => { setExpenseError(""); setPayingExpense(row); }}>Pagar</button>}
            <button type="button" className="rounded border border-slate-300 px-2 py-1 text-xs font-bold" onClick={() => { setExpenseError(""); setEditingExpense(row); }}>Editar</button>
            <button type="button" className="rounded border border-red-300 px-2 py-1 text-xs font-bold text-red-800" onClick={() => void removeExpense(row)}>Borrar</button>
          </span>])}>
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

const likePattern = (value: string) => value.replace(/[\\%_]/g, match => `\\${match}`);

function ExpenseEntry({ storeId, onSaved, expense, template, onCancel, version }: {
  storeId: string; onSaved: () => void; expense?: Expense; template?: ExpenseTemplate; onCancel?: () => void; version: number;
}) {
  const editing = Boolean(expense);
  const [description, setDescription] = useState(expense?.description ?? template?.description ?? "");
  const [category, setCategory] = useState(expense?.category ?? template?.category ?? "");
  const [outflow, setOutflow] = useState(expense ? {
    date: expense.paid_on, amount: (expense.cents / 100).toFixed(2), method: expense.method ?? "", reference: expense.reference ?? "",
    accountId: expense.account_id ?? "",
  } : template ? { ...emptyOutflow(template.cents ? (template.cents / 100).toFixed(2) : ""), method: template.method ?? "" } : emptyOutflow());
  const [expenseType, setExpenseType] = useState<ExpenseType>(expense?.expense_type ?? (template ? "fixed" : "variable"));
  // Al registrar un gasto fijo nuevo, se puede guardar para repetirlo cada mes.
  const [remember, setRemember] = useState(false);
  const [reason, setReason] = useState("");
  const accounts = useLuxuryAccounts(storeId);
  const providers = useLuxuryProviders(storeId);
  const [providerId, setProviderId] = useState(expense?.provider_id ?? "");
  // Un gasto con proveedor puede quedar por pagar; se paga después desde una cuenta.
  const [pending, setPending] = useState(Boolean(expense && !expense.settled_on));
  const [folioNumber, setFolioNumber] = useState("");
  const [suggestions, setSuggestions] = useState<{ categories: string[]; descriptions: string[] }>({ categories: [], descriptions: [] });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const id = useRef<string | null>(null);
  const inFlight = useRef(false);

  // Folio ligado (se muestra por número).
  useEffect(() => {
    if (!expense?.folio_id) return;
    let active = true;
    void Promise.resolve(supabase.from("luxury_service_folios").select("folio").eq("id", expense.folio_id)
      .maybeSingle<{ folio: number }>()).then(({ data }) => { if (active && data) setFolioNumber(String(data.folio)); });
    return () => { active = false; };
  }, [expense?.folio_id]);

  // Lo ya escrito antes se sugiere al escribir: los gastos fijos se repiten cada mes.
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("luxury_operating_expenses").select("category,description")
      .eq("store_id", storeId).order("paid_on", { ascending: false }).limit(400)
      .returns<{ category: string; description: string }[]>()).then(({ data }) => {
      if (!active || !data) return;
      setSuggestions({
        categories: [...new Set(data.map(row => row.category))].sort(),
        descriptions: [...new Set(data.map(row => row.description))].sort(),
      });
    });
    return () => { active = false; };
  }, [storeId, version]);

  async function duplicateReferenceOk() {
    const reference = outflow.reference.trim();
    if (!reference) return true;
    let query = supabase.from("luxury_operating_expenses").select("id,description,cents,paid_on")
      .eq("store_id", storeId).ilike("reference", likePattern(reference)).limit(3);
    if (expense) query = query.neq("id", expense.id);
    const { data } = await query.returns<{ id: string; description: string; cents: number; paid_on: string }[]>();
    if (!data?.length) return true;
    const list = data.map(row => `${row.paid_on} · ${row.description} · ${financeMoney(row.cents)}`).join("\n");
    return window.confirm(`Ya hay un gasto con la referencia «${reference}»:\n${list}\n\n¿Guardar de todos modos?`);
  }

  async function save() {
    const cents = financeCents(outflow.amount);
    if (inFlight.current || !cents || !description.trim() || !category.trim()) return;
    inFlight.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      if (!await duplicateReferenceOk()) return;
      let folioId: string | null = null;
      if (folioNumber.trim()) {
        const { data } = await supabase.from("luxury_service_folios").select("id").eq("store_id", storeId)
          .eq("folio", Number(folioNumber.trim())).eq("is_test", false).maybeSingle<{ id: string }>();
        if (!data) throw new Error(`No existe el folio ${folioNumber.trim()}.`);
        folioId = data.id;
      }
      const payload = {
        description: description.trim(), category: category.trim(), type: expenseType, cents, on: outflow.date,
        method: pending ? null : outflow.method, reference: outflow.reference, accountId: pending ? null : outflow.accountId || null,
        providerId: providerId || null, folioId, pending: pending && Boolean(providerId),
      };
      if (expense) {
        const { error } = await supabase.rpc("update_luxury_expense", {
          p_store: storeId, p_id: expense.id, p_expense: payload, p_reason: reason.trim() || null,
        });
        if (error) throw new Error(error.message);
        onSaved();
        return;
      }
      let templateId = template?.id ?? null;
      if (!templateId && remember && expenseType === "fixed") {
        const { data, error } = await supabase.rpc("save_luxury_expense_template", {
          p_store: storeId, p_id: null, p_description: description.trim(), p_category: category.trim(),
          p_method: outflow.method || null, p_cents: cents, p_active: true,
        }).single<ExpenseTemplate>();
        if (error || !data) throw new Error(error?.message || "No se pudo guardar el gasto fijo.");
        templateId = data.id;
      }
      id.current ??= crypto.randomUUID();
      const { error } = await supabase.rpc("save_luxury_expense", {
        p_store: storeId, p_id: id.current, p_expense: { ...payload, templateId },
      });
      if (error) throw new Error(error.message);
      // El gasto fijo recuerda el último importe y forma de pago: el mes siguiente sale igual.
      if (template && (template.cents !== cents || template.method !== outflow.method)) {
        await supabase.rpc("save_luxury_expense_template", {
          p_store: storeId, p_id: template.id, p_description: template.description, p_category: template.category,
          p_method: outflow.method || null, p_cents: cents, p_active: true,
        });
      }
      id.current = null;
      setDescription("");
      setCategory("");
      setOutflow(emptyOutflow());
      setExpenseType("variable");
      setRemember(false);
      setProviderId("");
      setPending(false);
      setFolioNumber("");
      setFeedback({ error: false, text: "Gasto registrado." });
      onSaved();
    } catch (cause) {
      setFeedback({ error: true, text: cause instanceof Error ? cause.message : "No se pudo guardar el gasto." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const form = <form onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="text-sm font-bold">Categoría
        <input className={financeField} required maxLength={80} value={category} list={`expense-categories-${editing ? "edit" : "new"}`}
          onChange={event => { id.current = null; setCategory(event.target.value); }} />
      </label>
      <label className="text-sm font-bold">Descripción
        <input className={financeField} required maxLength={200} value={description} list={`expense-descriptions-${editing ? "edit" : "new"}`}
          onChange={event => { id.current = null; setDescription(event.target.value); }} />
      </label>
      <datalist id={`expense-categories-${editing ? "edit" : "new"}`}>{suggestions.categories.map(value => <option key={value} value={value} />)}</datalist>
      <datalist id={`expense-descriptions-${editing ? "edit" : "new"}`}>{suggestions.descriptions.map(value => <option key={value} value={value} />)}</datalist>
      <label className="text-sm font-bold">Proveedor (opcional)
        <select className={financeField} value={providerId} onChange={event => {
          id.current = null; setProviderId(event.target.value); if (!event.target.value) setPending(false);
        }} disabled={editing && Boolean(expense && !expense.settled_on)}>
          <option value="">Sin proveedor</option>
          {providers.filter(item => item.active || item.id === providerId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Folio relacionado (opcional)
        <input className={financeField} inputMode="numeric" pattern="[0-9]*" maxLength={12} value={folioNumber} placeholder="Ej.: 2601196"
          onChange={event => { id.current = null; setFolioNumber(event.target.value.replace(/\D/g, "")); }} />
        <span className="block text-xs font-normal text-slate-600">Se descuenta de la utilidad de ese folio.</span>
      </label>
      {providerId && !editing && <label className="flex items-center gap-2 self-end text-sm font-bold">
        <input type="checkbox" checked={pending} onChange={event => { id.current = null; setPending(event.target.checked); }} />
        Todavía no se le paga (queda por pagar)
      </label>}
      {pending ? <>
        <label className="text-sm font-bold">Fecha del gasto
          <input className={financeField} required type="date" value={outflow.date}
            onChange={event => { id.current = null; setOutflow({ ...outflow, date: event.target.value }); }} />
        </label>
        <label className="text-sm font-bold">Importe (USD)
          <input className={financeField} required type="number" min="0.01" step="0.01" value={outflow.amount}
            onChange={event => { id.current = null; setOutflow({ ...outflow, amount: event.target.value }); }} />
        </label>
      </> : <LuxuryOutflowFields value={outflow} accounts={accounts} onChange={value => { id.current = null; setOutflow(value); }} />}
      <label className="text-sm font-bold">Tipo de gasto
        <select className={financeField} value={expenseType} disabled={Boolean(template)}
          onChange={event => { id.current = null; setExpenseType(event.target.value as ExpenseType); }}>
          <option value="fixed">Fijo (renta, póliza, Canva, teléfonos…)</option>
          <option value="variable">Variable (diesel, promoción, compras…)</option>
        </select>
      </label>
      {!editing && !template && expenseType === "fixed" && <label className="flex items-center gap-2 self-end text-sm font-bold">
        <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
        Repetir cada mes (guardar como gasto fijo)
      </label>}
      {editing && <label className="text-sm font-bold">Motivo (obligatorio si el mes está cerrado)
        <input className={financeField} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} />
      </label>}
      <div className="flex flex-wrap gap-2 self-end">
        <button className={financeButton}>{busy ? "Guardando…" : editing ? "Guardar cambios" : "Guardar gasto"}</button>
        {onCancel && <button type="button" className={financeButton} onClick={onCancel}>Cancelar</button>}
      </div>
    </fieldset>
  </form>;
  const message = feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-red-700" : "text-slate-700"}>
    {feedback.text}
  </p>;

  if (template) return <section className={financePanel} aria-label="Registrar gasto fijo">
    <h2 className="font-bold">Registrar gasto fijo · {template.description}</h2>
    <p className="text-sm text-slate-600">Revisa el importe de este mes y guarda.</p>
    {form}{message}
  </section>;
  if (expense) return <section className={financePanel} aria-label="Editar gasto operativo">
    <h2 className="font-bold">Editar gasto · {expense.paid_on} · {expense.description}</h2>
    <p className="text-sm text-slate-600">El cambio queda en el historial de gastos.</p>
    {form}{message}
  </section>;
  return <details className={financePanel}>
    <summary className="cursor-pointer font-bold">Registrar gasto operativo</summary>
    {form}{message}
  </details>;
}

function FixedExpenses({ storeId, version, onSaved }: { storeId: string; version: number; onSaved: () => void }) {
  const [templates, setTemplates] = useState<ExpenseTemplate[]>([]);
  const [registered, setRegistered] = useState<Record<string, { cents: number; paid_on: string }>>({});
  const [selected, setSelected] = useState<ExpenseTemplate | null>(null);
  const [error, setError] = useState("");
  const month = easternMonth();

  useEffect(() => {
    let active = true;
    void Promise.all([
      supabase.from("luxury_expense_templates").select("id,description,category,method,cents,active").eq("store_id", storeId)
        .eq("active", true).order("category").order("description").returns<ExpenseTemplate[]>(),
      supabase.from("luxury_operating_expenses").select("template_id,cents,paid_on").eq("store_id", storeId)
        .not("template_id", "is", null).gte("paid_on", `${month}-01`).lte("paid_on", `${month}-31`)
        .returns<{ template_id: string; cents: number; paid_on: string }[]>(),
    ]).then(([list, done]) => {
      if (!active) return;
      setError(list.error?.message || done.error?.message || "");
      setTemplates(list.data ?? []);
      setRegistered(Object.fromEntries((done.data ?? []).map(row => [row.template_id, { cents: Number(row.cents), paid_on: row.paid_on }])));
    });
    return () => { active = false; };
  }, [storeId, version, month]);

  async function deactivate(template: ExpenseTemplate) {
    if (!window.confirm(`¿Dejar de repetir «${template.description}» cada mes? Los gastos ya registrados se conservan.`)) return;
    const { error: cause } = await supabase.rpc("save_luxury_expense_template", {
      p_store: storeId, p_id: template.id, p_description: template.description, p_category: template.category,
      p_method: template.method, p_cents: template.cents, p_active: false,
    });
    if (cause) { setError(cause.message); return; }
    setTemplates(current => current.filter(item => item.id !== template.id));
  }

  if (!templates.length && !error) return null;
  const pending = templates.filter(template => !registered[template.id]).length;
  return <details className={financePanel} open={pending > 0 || undefined}>
    <summary className="cursor-pointer font-bold">Gastos fijos del mes ({month}) · {pending ? `${pending} por registrar` : "todos registrados"}</summary>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <ul className="divide-y">
      {templates.map(template => <li key={template.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <span><strong>{template.description}</strong> · {template.category}
          {template.cents ? ` · último ${financeMoney(template.cents)}` : ""}{template.method ? ` · ${template.method}` : ""}</span>
        <span className="flex flex-wrap items-center gap-2">
          {registered[template.id]
            ? <span className="font-bold text-emerald-800">Registrado · {registered[template.id].paid_on} · {financeMoney(registered[template.id].cents)}</span>
            : <button type="button" className={financeButton} onClick={() => setSelected(template)}>Registrar este mes</button>}
          <button type="button" className="rounded border border-slate-300 px-2 py-1 text-xs font-bold" onClick={() => void deactivate(template)}>No repetir</button>
        </span>
      </li>)}
    </ul>
    {selected && <ExpenseEntry key={selected.id} storeId={storeId} version={version} template={selected}
      onCancel={() => setSelected(null)} onSaved={() => { setSelected(null); onSaved(); }} />}
  </details>;
}

function easternMonth() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
}

type LuxuryProvider = { id: string; name: string; active: boolean };
function useLuxuryProviders(storeId: string) {
  const [providers, setProviders] = useState<LuxuryProvider[]>([]);
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("luxury_folio_options").select("id,name,active").eq("store_id", storeId)
      .eq("kind", "provider").order("name").returns<LuxuryProvider[]>()).then(({ data }) => { if (active) setProviders(data ?? []); });
    return () => { active = false; };
  }, [storeId]);
  return providers;
}

function PayExpense({ storeId, expense, onCancel, onPaid }: { storeId: string; expense: Expense; onCancel: () => void; onPaid: () => void }) {
  const accounts = useLuxuryAccounts(storeId);
  const [outflow, setOutflow] = useState(emptyOutflow((expense.cents / 100).toFixed(2)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function pay() {
    if (busy) return;
    setBusy(true);
    setError("");
    const { error: cause } = await supabase.rpc("pay_luxury_expense", {
      p_store: storeId, p_id: expense.id, p_on: outflow.date, p_account: outflow.accountId || null,
      p_method: outflow.method, p_reference: outflow.reference,
    });
    setBusy(false);
    if (cause) { setError(cause.message); return; }
    onPaid();
  }
  return <section className={financePanel} aria-label="Pagar gasto">
    <h2 className="font-bold">Pagar a {expense.provider_name} · {expense.description} · {financeMoney(expense.cents)}</h2>
    <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={event => { event.preventDefault(); void pay(); }}>
      <LuxuryOutflowFields value={outflow} onChange={setOutflow} accounts={accounts} hideAmount />
      <div className="flex flex-wrap gap-2 self-end">
        <button className={financeButton} disabled={busy}>{busy ? "Guardando…" : "Registrar pago"}</button>
        <button type="button" className={financeButton} onClick={onCancel}>Cancelar</button>
      </div>
    </form>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}

function PayableExpenses({ storeId, version, onPay }: { storeId: string; version: number; onPay: (expense: Expense) => void }) {
  const [rows, setRows] = useState<Expense[]>([]);
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("luxury_operating_expenses").select(expenseColumns).eq("store_id", storeId)
      .is("settled_on", null).order("paid_on").limit(200).returns<Expense[]>()).then(({ data }) => { if (active) setRows(data ?? []); });
    return () => { active = false; };
  }, [storeId, version]);
  if (!rows.length) return null;
  const total = rows.reduce((sum, row) => sum + row.cents, 0);
  return <details className={financePanel} open>
    <summary className="cursor-pointer font-bold">Gastos por pagar a proveedores · {rows.length} · {financeMoney(total)}</summary>
    <ul className="divide-y">
      {rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <span>{row.paid_on} · <strong>{row.provider_name}</strong> · {row.description} · {financeMoney(row.cents)}</span>
        <button type="button" className={financeButton} onClick={() => onPay(row)}>Pagar</button>
      </li>)}
    </ul>
  </details>;
}

