"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, Loader2, Sparkles, Table2, BarChart3 } from "lucide-react";

import { fetchRevenueOverview } from "@/lib/saas-insights/client";
import { monthLabel, usd, type RevenueOverview } from "@/lib/saas-insights/types";

const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

// Paleta validada (dataviz validate_palette.js, modo claro): azul / ámbar / verde.
const SERIES = [
  { key: "accrued", label: "Generado", color: "#2563eb" },
  { key: "billed", label: "Facturado", color: "#f59e0b" },
  { key: "collected", label: "Cobrado", color: "#10b981" },
] as const;

function HistoryChart({ months }: { months: RevenueOverview["months"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...months.flatMap((m) => [m.accrued, m.billed, m.collected]));
  const ticks = [1, 0.75, 0.5, 0.25, 0].map((f) => Math.round(max * f));
  const active = hover ?? months.length - 1;
  const m = months[active];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-4 text-xs font-bold text-slate-600">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
        {m && (
          <p className="text-xs font-semibold text-slate-600 tabular-nums">
            <strong className="text-[#0B1F4D]">{monthLabel(m.month, true)}</strong> · generado {usd(m.accrued)} · facturado{" "}
            {usd(m.billed)} · cobrado {usd(m.collected)}
          </p>
        )}
      </div>
      <div className="mt-4 grid grid-cols-[44px_1fr] gap-2">
        <div className="flex h-48 flex-col justify-between text-right text-[10px] font-bold text-slate-400 tabular-nums">
          {ticks.map((t, i) => (
            <span key={i}>${t}</span>
          ))}
        </div>
        <div className="relative h-48">
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
            {ticks.map((_, i) => (
              <div key={i} className={`border-t ${i === ticks.length - 1 ? "border-slate-300" : "border-dashed border-slate-100"}`} />
            ))}
          </div>
          <div className="relative flex h-full items-end gap-2" onMouseLeave={() => setHover(null)}>
            {months.map((month, i) => (
              <button
                type="button"
                key={month.month}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                aria-label={`${monthLabel(month.month, true)}: generado ${usd(month.accrued)}, facturado ${usd(month.billed)}, cobrado ${usd(month.collected)}`}
                className={`flex h-full flex-1 items-end justify-center gap-[2px] rounded-t-md px-0.5 ${i === active ? "bg-slate-50" : ""}`}
              >
                {SERIES.map((s) => {
                  const v = month[s.key];
                  return (
                    <span
                      key={s.key}
                      className="w-full max-w-[12px] rounded-t-[4px]"
                      style={{ height: `${(v / max) * 100}%`, minHeight: v > 0 ? 2 : 0, background: s.color }}
                    />
                  );
                })}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="ml-[52px] mt-1 flex gap-2">
        {months.map((month, i) => (
          <span key={month.month} className={`flex-1 text-center text-[10px] font-bold ${i === active ? "text-[#0B1F4D]" : "text-slate-400"}`}>
            {monthLabel(month.month)}
          </span>
        ))}
      </div>
    </div>
  );
}

function HistoryTable({ months }: { months: RevenueOverview["months"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm tabular-nums">
        <thead>
          <tr className="text-left text-[11px] font-bold uppercase text-slate-400">
            <th className="py-2">Mes</th>
            <th className="py-2 text-right">Suscripciones</th>
            <th className="py-2 text-right">Comisión ventas</th>
            <th className="py-2 text-right">Comisión envíos</th>
            <th className="py-2 text-right">Generado</th>
            <th className="py-2 text-right">Facturado</th>
            <th className="py-2 text-right">Cobrado</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {[...months].reverse().map((m) => (
            <tr key={m.month}>
              <td className="py-2 font-semibold">{monthLabel(m.month, true)}</td>
              <td className="py-2 text-right">{usd(m.subscription)}</td>
              <td className="py-2 text-right">{usd(m.orders)} <span className="text-xs text-slate-400">({m.orders_count})</span></td>
              <td className="py-2 text-right">{usd(m.shipping)} <span className="text-xs text-slate-400">({m.shipping_count})</span></td>
              <td className="py-2 text-right font-bold">{usd(m.accrued)}</td>
              <td className="py-2 text-right">{usd(m.billed)}</td>
              <td className="py-2 text-right">{usd(m.collected)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function BillingInsights({ storeId = "", refreshKey = 0 }: { storeId?: string; refreshKey?: number }) {
  const [data, setData] = useState<RevenueOverview | null>(null);
  const [error, setError] = useState("");
  const [asTable, setAsTable] = useState(false);

  useEffect(() => {
    let active = true;
    fetchRevenueOverview(12)
      .then((d) => active && (setData(d), setError("")))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const current = data?.current;
  const curStores = useMemo(
    () => (current?.stores || []).filter((s) => !storeId || s.store_id === storeId),
    [current, storeId],
  );
  const clients = useMemo(
    () => (data?.clients || []).filter((c) => !storeId || c.store_id === storeId),
    [data, storeId],
  );
  const agingRows = useMemo(
    () => (data?.aging.rows || []).filter((r) => !storeId || r.store_id === storeId),
    [data, storeId],
  );

  // Meses cerrados con ingreso generado que no llegó a facturarse.
  const unbilled = useMemo(() => {
    if (!data) return [];
    return data.months
      .slice(0, -1)
      .map((m) => ({ month: m.month, gap: Math.round((m.accrued - m.billed) * 100) / 100 }))
      .filter((m) => m.gap >= 1 && data.months.find((x) => x.month === m.month)!.invoices > 0);
  }, [data]);

  if (error)
    return (
      <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
        {error}
      </p>
    );

  if (!data || !current)
    return (
      <div className={`${card} flex items-center gap-2 text-sm text-slate-500`}>
        <Loader2 size={16} className="animate-spin" /> Cargando histórico de cobros…
      </div>
    );

  const monthName = monthLabel(current.month);
  const curTotal = curStores.reduce((s, r) => s + r.total, 0);
  const curProjected = curStores.reduce((s, r) => s + r.projected, 0);

  return (
    <div className="space-y-5">
      <section className={card}>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-indigo-500">Histórico</p>
            <h2 className="mt-1 text-xl font-extrabold text-[#0B1F4D]">Generado, facturado y cobrado · 12 meses</h2>
            <p className="mt-1 text-xs text-slate-500">
              Generado = suscripciones contratadas + comisiones de ventas y envíos del mes (misma regla que la factura).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAsTable((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600"
          >
            {asTable ? <BarChart3 size={14} /> : <Table2 size={14} />}
            {asTable ? "Ver gráfico" : "Ver tabla"}
          </button>
        </div>
        {asTable ? <HistoryTable months={data.months} /> : <HistoryChart months={data.months} />}
        {unbilled.length > 0 && (
          <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs font-semibold text-amber-800">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            Generado sin facturar en meses cerrados:{" "}
            {unbilled.map((u) => `${monthLabel(u.month, true)} ${usd(u.gap)}`).join(" · ")}. Revisa el ciclo de comisiones de esos meses.
          </p>
        )}
      </section>

      <section className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <article className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-violet-600">
                <Sparkles size={13} /> En curso
              </p>
              <h2 className="mt-1 text-lg font-extrabold text-[#0B1F4D]">Lo que vas a facturar en {monthName}</h2>
              <p className="text-xs text-slate-500">
                Día {current.day} de {current.days_in_month}. La proyección extiende las comisiones al ritmo actual.
              </p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-extrabold text-[#0B1F4D] tabular-nums">{usd(curTotal)}</p>
              <p className="text-xs font-semibold text-violet-700 tabular-nums">Proyección {usd(curProjected)}</p>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm tabular-nums">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase text-slate-400">
                  <th className="py-2">Cliente</th>
                  <th className="py-2 text-right">Suscripción</th>
                  <th className="py-2 text-right">Comisiones</th>
                  <th className="py-2 text-right">Acumulado</th>
                  <th className="py-2 text-right">Proyección</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {curStores.map((s) => {
                  const usage = s.orders + s.shipping;
                  const ops = s.orders_count + s.shipping_count;
                  return (
                    <tr key={s.store_id}>
                      <td className="py-2 font-semibold text-[#0B1F4D]">{s.name}</td>
                      <td className="py-2 text-right">{usd(s.subscription)}</td>
                      <td className="py-2 text-right">
                        {usd(usage)}
                        {ops > 0 && <span className="ml-1 text-xs text-slate-400">({ops} op.)</span>}
                      </td>
                      <td className="py-2 text-right font-bold">{usd(s.total)}</td>
                      <td className="py-2 text-right text-violet-700">
                        {usd(s.projected)}
                        {s.prev_usage > 0 && (
                          <span className="block text-[10px] text-slate-400">mes ant. comisiones {usd(s.prev_usage)}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!curStores.length && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      Sin importes este mes.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        <article className={card}>
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-rose-600">
            <CalendarClock size={13} /> Por cobrar
          </p>
          <h2 className="mt-1 text-lg font-extrabold text-[#0B1F4D]">Antigüedad de la deuda</h2>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {[
              ["Al día", data.aging.current, "bg-emerald-50 text-emerald-800"],
              ["1–15 días", data.aging.d1_15, "bg-amber-50 text-amber-800"],
              ["16–30 días", data.aging.d16_30, "bg-orange-50 text-orange-800"],
              ["+30 días", data.aging.d30p, "bg-rose-50 text-rose-800"],
            ].map(([label, value, tone]) => (
              <div key={label as string} className={`rounded-xl p-3 ${tone}`}>
                <p className="text-[11px] font-bold uppercase">{label}</p>
                <p className="mt-1 text-lg font-extrabold tabular-nums">{usd(value as number)}</p>
              </div>
            ))}
          </div>
          <ul className="mt-4 space-y-2 text-sm">
            {agingRows.map((r) => (
              <li key={r.invoice_id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 p-2.5">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[#0B1F4D]">{r.name}</p>
                  <p className="text-xs text-slate-400">
                    {r.number || "Borrador"} · {r.days_late > 0 ? `${r.days_late} día(s) de atraso` : `vence ${r.due_on}`}
                  </p>
                </div>
                <strong className="tabular-nums">{usd(r.balance)}</strong>
              </li>
            ))}
            {!agingRows.length && <li className="text-sm text-emerald-700">No hay saldo pendiente. 🎉</li>}
          </ul>
        </article>
      </section>

      <section className={card}>
        <p className="text-xs font-bold uppercase tracking-widest text-indigo-500">Clientes</p>
        <h2 className="mt-1 text-lg font-extrabold text-[#0B1F4D]">Ficha de pago por cliente</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm tabular-nums">
            <thead>
              <tr className="text-left text-[11px] font-bold uppercase text-slate-400">
                <th className="py-2">Cliente</th>
                <th className="py-2">Cliente desde</th>
                <th className="py-2 text-right">Mensualidad</th>
                <th className="py-2 text-right">Facturado total</th>
                <th className="py-2 text-right">Cobrado total</th>
                <th className="py-2 text-right">Saldo</th>
                <th className="py-2 text-right">Retraso medio</th>
                <th className="py-2 text-right">Último pago</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {clients.map((c) => (
                <tr key={c.store_id} className={c.is_active ? "" : "opacity-60"}>
                  <td className="py-2 font-semibold text-[#0B1F4D]">{c.name}</td>
                  <td className="py-2 text-slate-500">{c.since}</td>
                  <td className="py-2 text-right">{usd(c.monthly_price)}</td>
                  <td className="py-2 text-right">{usd(c.billed)}</td>
                  <td className="py-2 text-right font-bold">{usd(c.collected)}</td>
                  <td className={`py-2 text-right ${c.open_balance > 0 ? "font-bold text-rose-600" : "text-slate-400"}`}>
                    {usd(c.open_balance)}
                  </td>
                  <td className="py-2 text-right">
                    {c.avg_days_late === null ? (
                      <span className="text-slate-400">—</span>
                    ) : c.avg_days_late <= 0 ? (
                      <span className="font-semibold text-emerald-700">Puntual</span>
                    ) : (
                      <span className={c.avg_days_late > 10 ? "font-semibold text-rose-600" : "text-amber-700"}>
                        {c.avg_days_late} d
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-right text-slate-500">{c.last_paid_on || "Nunca"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
