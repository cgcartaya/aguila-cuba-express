"use client";

// Métricas = tendencias en el tiempo. Lo de "ahora mismo" vive en el dashboard.
// Usa la misma RPC que Facturación (saas_revenue_overview), así los números cuadran.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CircleDollarSign, Loader2, Percent, Repeat, Sparkles, Users } from "lucide-react";

import { fetchRevenueOverview } from "@/lib/saas-insights/client";
import { monthLabel, usd, type RevenueOverview } from "@/lib/saas-insights/types";

const card = "rounded-[24px] border border-slate-200/80 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.04)]";

// Paleta categórica validada (azul / ámbar / verde).
const SERIES = [
  { key: "subscription", label: "Suscripciones", color: "#2563eb" },
  { key: "orders", label: "Comisión ventas", color: "#f59e0b" },
  { key: "shipping", label: "Comisión envíos", color: "#10b981" },
] as const;

function Stat({ label, value, helper, icon: Icon, tone }: {
  label: string; value: string; helper: string; icon: typeof Users; tone: string;
}) {
  return (
    <article className={`${card} p-5`}>
      <span className={`grid h-11 w-11 place-items-center rounded-2xl ${tone}`}>
        <Icon size={19} />
      </span>
      <p className="mt-4 text-[11px] font-black uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-3xl font-black tracking-tight text-[#071a3d] tabular-nums">{value}</p>
      <p className="mt-1 text-xs font-semibold text-slate-400">{helper}</p>
    </article>
  );
}

function StackedMonths({ months }: { months: RevenueOverview["months"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...months.map((m) => m.accrued));
  const active = hover ?? months.length - 1;
  const m = months[active];
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-4 text-xs font-bold text-slate-600">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} /> {s.label}
            </span>
          ))}
        </div>
        {m && (
          <p className="text-xs font-semibold text-slate-600 tabular-nums">
            <strong className="text-[#071a3d]">{monthLabel(m.month, true)}: {usd(m.accrued)}</strong> · suscr. {usd(m.subscription)} ·
            ventas {usd(m.orders)} ({m.orders_count}) · envíos {usd(m.shipping)} ({m.shipping_count})
          </p>
        )}
      </div>
      <div className="mt-4 flex h-56 items-end gap-2 border-b border-slate-200" onMouseLeave={() => setHover(null)}>
        {months.map((month, i) => (
          <button
            type="button"
            key={month.month}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            aria-label={`${monthLabel(month.month, true)}: ${usd(month.accrued)}`}
            className={`flex h-full flex-1 flex-col items-center justify-end rounded-t-md ${i === active ? "bg-slate-50" : ""}`}
          >
            <span className="mb-1 text-[10px] font-bold text-slate-500 tabular-nums">
              {month.accrued > 0 ? `$${Math.round(month.accrued)}` : ""}
            </span>
            <span className="flex w-full max-w-[44px] flex-col-reverse gap-[2px]" style={{ height: `${(month.accrued / max) * 85}%` }}>
              {SERIES.map((s, idx) => {
                const v = month[s.key];
                if (!v) return null;
                return (
                  <span
                    key={s.key}
                    className={idx === SERIES.length - 1 || !SERIES.slice(idx + 1).some((n) => month[n.key] > 0) ? "rounded-t-[4px]" : ""}
                    style={{ flexGrow: v, flexBasis: 0, background: s.color, minHeight: 2 }}
                  />
                );
              })}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-1 flex gap-2">
        {months.map((month, i) => (
          <span key={month.month} className={`flex-1 text-center text-[10px] font-bold ${i === active ? "text-[#071a3d]" : "text-slate-400"}`}>
            {monthLabel(month.month)}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function SaasMetricsPage() {
  const [data, setData] = useState<RevenueOverview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchRevenueOverview(12).then(setData).catch((e: Error) => setError(e.message));
  }, []);

  const stats = useMemo(() => {
    if (!data) return null;
    const months = data.months;
    const cur = data.current;
    const closed = months.slice(0, -1).filter((m) => m.accrued > 0);
    const last = closed[closed.length - 1];
    const prev = closed[closed.length - 2];
    const growth = last && prev && prev.accrued ? ((last.accrued - prev.accrued) / prev.accrued) * 100 : null;
    const paying = cur.stores.filter((s) => s.total > 0).length;
    const usageShare = last && last.accrued ? ((last.orders + last.shipping) / last.accrued) * 100 : 0;
    return { cur, last, growth, paying, usageShare, arpu: paying ? cur.projected / paying : 0 };
  }, [data]);

  return (
    <main className="min-h-screen bg-[#f6f8fc] px-4 py-5 md:px-6 xl:px-8">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <section className={`${card} flex flex-col gap-5 p-6 lg:flex-row lg:items-center lg:justify-between`}>
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-600">Analítica SaaS</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight text-[#071a3d] md:text-4xl">Tendencias de la plataforma</h1>
            <p className="mt-2 max-w-2xl text-sm font-semibold text-slate-500">
              Cómo evoluciona tu ingreso mes a mes y de dónde viene. Mismas cifras que Facturación.
            </p>
          </div>
          <Link href="/admin/saas" className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-black text-slate-600 transition hover:bg-slate-50">
            <ArrowLeft size={16} /> Volver al dashboard
          </Link>
        </section>

        {error && <p role="alert" className="rounded-2xl bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</p>}

        {!data || !stats ? (
          !error && (
            <div className={`${card} flex items-center gap-2 p-6 text-sm font-semibold text-slate-500`}>
              <Loader2 className="animate-spin" size={16} /> Cargando tendencias…
            </div>
          )
        ) : (
          <>
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label={`Último mes cerrado (${stats.last ? monthLabel(stats.last.month) : "—"})`}
                value={usd(stats.last?.accrued || 0)}
                helper={stats.growth === null ? "Sin mes anterior para comparar" : `${stats.growth >= 0 ? "+" : ""}${stats.growth.toFixed(1)}% vs mes anterior`}
                icon={CircleDollarSign} tone="bg-blue-50 text-blue-700" />
              <Stat label={`Proyección ${monthLabel(stats.cur.month)}`} value={usd(stats.cur.projected)}
                helper={`Acumulado ${usd(stats.cur.accrued)} al día ${stats.cur.day}`}
                icon={Sparkles} tone="bg-violet-50 text-violet-700" />
              <Stat label="Ingreso por uso" value={`${stats.usageShare.toFixed(0)}%`}
                helper="Parte del último mes que vino de comisiones" icon={Percent} tone="bg-emerald-50 text-emerald-700" />
              <Stat label="Ingreso medio por cliente" value={usd(stats.arpu)}
                helper={`${stats.paying} clientes generando ingreso este mes · ${data.new_clients_this_month} nuevo(s)`}
                icon={Users} tone="bg-amber-50 text-amber-700" />
            </section>

            <section className={`${card} p-5`}>
              <p className="text-xs font-black uppercase tracking-wide text-blue-600">12 meses</p>
              <h2 className="mt-1 text-xl font-black text-[#071a3d]">Ingreso generado por fuente</h2>
              <div className="mt-4">
                <StackedMonths months={data.months} />
              </div>
            </section>

            <section className={`${card} overflow-hidden`}>
              <div className="border-b border-slate-100 p-5">
                <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-blue-600">
                  <Repeat size={13} /> Rendimiento por cliente
                </p>
                <h2 className="mt-1 text-xl font-black text-[#071a3d]">Quién te deja más este mes</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {data.current.stores.map((s) => {
                  const share = stats.cur.projected ? (s.projected / stats.cur.projected) * 100 : 0;
                  const usage = s.orders + s.shipping;
                  return (
                    <div key={s.store_id} className="grid gap-3 p-4 md:grid-cols-[1.2fr_2fr_.8fr] md:items-center">
                      <div>
                        <p className="font-black text-[#071a3d]">{s.name}</p>
                        <p className="text-xs font-semibold text-slate-400">
                          {s.orders_count} venta(s) · {s.shipping_count} envío(s)
                        </p>
                      </div>
                      <div className="flex h-3 overflow-hidden rounded-full bg-slate-100" title={`${share.toFixed(1)}% del ingreso proyectado`}>
                        {s.subscription > 0 && <span style={{ width: `${(s.subscription / Math.max(stats.cur.projected, 1)) * 100}%`, background: SERIES[0].color }} />}
                        {usage > 0 && <span className="ml-[2px]" style={{ width: `${((s.projected - s.subscription) / Math.max(stats.cur.projected, 1)) * 100}%`, background: SERIES[2].color }} />}
                      </div>
                      <div className="text-right">
                        <p className="font-black text-[#071a3d] tabular-nums">{usd(s.projected)}</p>
                        <p className="text-xs font-semibold text-slate-400 tabular-nums">{share.toFixed(1)}% · proyectado</p>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="border-t border-slate-100 px-5 py-3 text-xs font-semibold text-slate-400">
                Azul = suscripción fija · verde = comisiones proyectadas al cierre.
              </p>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
