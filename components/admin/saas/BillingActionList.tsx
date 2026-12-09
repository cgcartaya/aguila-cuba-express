"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, FilePlus2, MessageCircle } from "lucide-react";

import { billingRequest } from "@/lib/saas-billing/client";
import { balance, dateText, money, today, type Invoice } from "@/lib/saas-billing/model";

type StoreRow = { id: string; name: string; is_active?: boolean | null; monthly_price?: number | string | null; client_name?: string | null };
type Lifecycle = { store_id: string; state: string };

type Alert =
  | { kind: "overdue" | "upcoming"; invoice: Invoice; days: number }
  | { kind: "unbilled"; store: StoreRow; month: string };

const DAY = 86_400_000;

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
}

function previousMonth(day: string) {
  const [y, m] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 2, 1));
  return date.toISOString().slice(0, 10);
}

function monthLabel(month: string) {
  return new Date(`${month}T12:00:00Z`).toLocaleDateString("es-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * Cobros que requieren acción, sacados de las facturas SaaS reales:
 * facturas con saldo vencidas o por vencer (≤5 días) y clientes a los que
 * aún no se les emitió la factura del mes anterior.
 */
export default function BillingActionList() {
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    billingRequest("")
      .then((response) => response.json())
      .then((data: { stores: StoreRow[]; invoices: Invoice[]; lifecycle: Lifecycle[] }) => {
        if (!active) return;
        const now = today();
        const lastMonth = previousMonth(now);
        const archived = new Set(data.lifecycle.filter((row) => row.state === "archived").map((row) => row.store_id));
        const live = data.invoices.filter((invoice) => invoice.status !== "void" && invoice.status !== "draft");

        const invoiceAlerts: Alert[] = live
          .filter((invoice) => invoice.status === "pending" && balance(invoice) > 0)
          .map((invoice) => {
            const days = daysBetween(now, invoice.due_on);
            return { kind: days < 0 ? "overdue" : "upcoming", invoice, days } as Alert;
          })
          .filter((alert) => alert.kind === "overdue" || (alert.kind === "upcoming" && alert.days <= 5));

        const billedBefore = new Set(live.map((invoice) => invoice.store_id));
        const billedLastMonth = new Set(
          live.filter((invoice) => invoice.billing_month === lastMonth).map((invoice) => invoice.store_id),
        );
        const unbilled: Alert[] = data.stores
          .filter((store) => store.is_active !== false && !archived.has(store.id))
          .filter((store) => Number(store.monthly_price || 0) > 0 || billedBefore.has(store.id))
          .filter((store) => !billedLastMonth.has(store.id))
          .map((store) => ({ kind: "unbilled", store, month: lastMonth }));

        const order = { overdue: 0, upcoming: 1, unbilled: 2 };
        setAlerts([...invoiceAlerts, ...unbilled].sort((a, b) => order[a.kind] - order[b.kind]));
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-bold text-rose-700">No se pudieron cargar los cobros: {error}</p>;
  }
  if (!alerts) {
    return <p role="status" className="rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-slate-500">Revisando mensualidades…</p>;
  }
  if (!alerts.length) {
    return (
      <p className="flex items-center gap-2 rounded-2xl border border-emerald-100 bg-emerald-50 px-5 py-3 text-sm font-bold text-emerald-800">
        <CheckCircle2 size={16} />
        Mensualidades al día: sin facturas vencidas, ni por vencer en 5 días, ni clientes sin facturar el mes pasado.
      </p>
    );
  }

  const count = (kind: Alert["kind"]) => alerts.filter((alert) => alert.kind === kind).length;

  return (
    <section className="rounded-[28px] border border-slate-200/80 bg-white p-5 shadow-[0_8px_30px_rgba(15,23,42,0.04)]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-black uppercase tracking-wide text-amber-600">Cobros</p>
          <h2 className="mt-1 text-xl font-black text-[#071a3d]">Mensualidades que requieren acción</h2>
        </div>
        <span className="rounded-full bg-rose-50 px-3 py-1.5 text-xs font-black text-rose-600">
          {count("overdue")} vencida(s) · {count("upcoming")} por vencer · {count("unbilled")} sin facturar
        </span>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {alerts.map((alert) =>
          alert.kind === "unbilled" ? (
            <div key={`u-${alert.store.id}`} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="font-black text-[#071a3d]">{alert.store.name}</p>
              <p className="mt-1 text-sm font-semibold text-slate-500">Cliente: {alert.store.client_name || "Sin registrar"}</p>
              <p className="mt-1 text-sm font-bold text-slate-700">Sin factura de {monthLabel(alert.month)}</p>
              <div className="mt-3">
                <Link
                  href={`/admin/stores/billing?store=${alert.store.id}&new=1`}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#071a3d] px-4 py-2.5 text-sm font-black text-white"
                >
                  <FilePlus2 size={16} />
                  Emitir factura
                </Link>
              </div>
            </div>
          ) : (
            <div
              key={alert.invoice.id}
              className={`rounded-2xl border p-4 ${alert.kind === "overdue" ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50/60"}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-black text-[#071a3d]">{alert.invoice.store_name}</p>
                  <p className="mt-1 text-sm font-semibold text-slate-500">
                    {alert.invoice.number || "Factura"} · {alert.invoice.client_name || "Sin cliente"}
                  </p>
                  <p className={`mt-1 text-sm font-bold ${alert.kind === "overdue" ? "text-rose-700" : "text-amber-700"}`}>
                    {alert.kind === "overdue"
                      ? `Venció el ${dateText(alert.invoice.due_on)} (hace ${-alert.days} día(s))`
                      : alert.days === 0
                        ? "Vence hoy"
                        : `Vence en ${alert.days} día(s)`}
                  </p>
                </div>
                <p className="text-right text-xl font-black text-[#071a3d]">
                  {money(balance(alert.invoice))}
                  <span className="block text-xs font-bold text-slate-400">saldo</span>
                </p>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href={`/admin/stores/billing?store=${alert.invoice.store_id}&share=${alert.invoice.id}`}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-black text-white"
                >
                  <MessageCircle size={16} />
                  Cobrar por WhatsApp
                </Link>
                <Link
                  href={`/admin/stores/billing?store=${alert.invoice.store_id}`}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#071a3d] px-4 py-2.5 text-sm font-black text-white"
                >
                  Registrar pago
                </Link>
              </div>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
