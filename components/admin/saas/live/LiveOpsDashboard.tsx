"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarCheck,
  CheckCircle2,
  CircleDollarSign,
  FileText,
  Loader2,
  MoonStar,
  Package,
  PackageCheck,
  Radio,
  Receipt,
  ShoppingBag,
  Truck,
  TrendingDown,
  TrendingUp,
  UserX,
  Wallet,
  Zap,
} from "lucide-react";

import { supabase } from "@/lib/supabase";
import {
  fetchActivity,
  fetchLivePulse,
  fetchRevenueOverview,
} from "@/lib/saas-insights/client";
import {
  deltaPct,
  timeAgo,
  usd,
  type Activity,
  type LivePulse,
  type RevenueOverview,
} from "@/lib/saas-insights/types";

const card =
  "rounded-[24px] border border-slate-200/80 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.04)]";

const KIND_META: Record<string, { icon: typeof Package; tone: string; label: string }> = {
  order_created: { icon: ShoppingBag, tone: "bg-amber-50 text-amber-700", label: "Orden" },
  order_paid: { icon: CircleDollarSign, tone: "bg-emerald-50 text-emerald-700", label: "Pago orden" },
  shipment_created: { icon: Package, tone: "bg-blue-50 text-blue-700", label: "Envío" },
  shipment_status: { icon: Truck, tone: "bg-indigo-50 text-indigo-700", label: "En camino" },
  shipment_delivered: { icon: PackageCheck, tone: "bg-emerald-50 text-emerald-700", label: "Entregado" },
  pickup_requested: { icon: Truck, tone: "bg-orange-50 text-orange-700", label: "Recogida" },
  pickup_done: { icon: CheckCircle2, tone: "bg-emerald-50 text-emerald-700", label: "Recogido" },
  folio_created: { icon: FileText, tone: "bg-violet-50 text-violet-700", label: "Folio" },
  payment_received: { icon: Receipt, tone: "bg-emerald-50 text-emerald-700", label: "Cobro" },
  reservation_created: { icon: CalendarCheck, tone: "bg-pink-50 text-pink-700", label: "Reserva" },
  saas_payment: { icon: Wallet, tone: "bg-[#071a3d] text-white", label: "Pago SaaS" },
};

const FILTERS: { key: string; label: string; kinds: string[] }[] = [
  { key: "all", label: "Todo", kinds: [] },
  { key: "shipping", label: "Envíos", kinds: ["shipment_created", "shipment_status", "shipment_delivered"] },
  { key: "orders", label: "Órdenes", kinds: ["order_created", "order_paid"] },
  { key: "pickups", label: "Recogidas", kinds: ["pickup_requested", "pickup_done"] },
  { key: "money", label: "Cobros y folios", kinds: ["payment_received", "folio_created", "saas_payment"] },
];

function Delta({ today, lastWeek, money = false }: { today: number; lastWeek: number; money?: boolean }) {
  const pct = deltaPct(today, lastWeek);
  const label = money ? usd(lastWeek, 0) : lastWeek;
  if (pct === null)
    return <span className="text-[11px] font-bold text-emerald-700">Nuevo · sem. pasada {label}</span>;
  const up = pct >= 0;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${up ? "text-emerald-700" : "text-rose-600"}`}>
      {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
      {up ? "+" : ""}
      {pct}% <span className="font-semibold text-slate-400">vs {label} sem. pasada</span>
    </span>
  );
}

function Kpi({
  label,
  value,
  sub,
  icon: Icon,
  tone,
  today,
  lastWeek,
  money,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: typeof Package;
  tone: string;
  today: number;
  lastWeek: number;
  money?: boolean;
}) {
  return (
    <article className={`${card} p-4`}>
      <div className="flex items-center gap-2">
        <span className={`grid h-9 w-9 place-items-center rounded-xl ${tone}`}>
          <Icon size={17} />
        </span>
        <p className="text-[11px] font-black uppercase tracking-wide text-slate-400">{label}</p>
      </div>
      <p className="mt-3 text-3xl font-black tracking-tight text-[#071a3d] tabular-nums">{value}</p>
      {sub && <p className="text-xs font-semibold text-slate-500">{sub}</p>}
      <div className="mt-1.5">
        <Delta today={today} lastWeek={lastWeek} money={money} />
      </div>
    </article>
  );
}

function Sparkline({ values, color = "#2563eb" }: { values: number[]; color?: string }) {
  const max = Math.max(1, ...values);
  const w = 112;
  const h = 28;
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const points = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-7 w-28" aria-hidden>
      <polyline points={points} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function HourlyChart({ hours, nowHour }: { hours: LivePulse["hours"]; nowHour: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...hours.map((h) => Math.max(h.today, h.last_week)));
  const active = hover ?? nowHour;
  const current = hours[active];
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4 text-[11px] font-bold text-slate-500">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" /> Hoy
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded bg-slate-400" /> Mismo día sem. pasada
          </span>
        </div>
        {current && (
          <p className="text-xs font-bold text-slate-600 tabular-nums">
            {String(current.hour).padStart(2, "0")}:00 · hoy {current.today} · sem. pasada {current.last_week}
          </p>
        )}
      </div>
      <div className="relative mt-3 flex h-36 items-end gap-[2px] border-b border-slate-200" onMouseLeave={() => setHover(null)}>
        {hours.map((h) => {
          const future = h.hour > nowHour;
          return (
            <button
              type="button"
              key={h.hour}
              onMouseEnter={() => setHover(h.hour)}
              onFocus={() => setHover(h.hour)}
              aria-label={`${h.hour}:00 hoy ${h.today}, semana pasada ${h.last_week}`}
              className="relative flex h-full flex-1 items-end justify-center rounded-t-[3px] hover:bg-slate-50"
            >
              {!future && (
                <span
                  className={`w-full max-w-[14px] rounded-t-[4px] ${h.hour === active ? "bg-blue-700" : "bg-blue-600"}`}
                  style={{ height: `${(h.today / max) * 100}%`, minHeight: h.today ? 3 : 0 }}
                />
              )}
              <span
                className="absolute left-1/2 h-0.5 w-[70%] -translate-x-1/2 rounded bg-slate-400"
                style={{ bottom: `calc(${(h.last_week / max) * 100}% - 1px)` }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] font-bold text-slate-400 tabular-nums">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>23</span>
      </div>
    </div>
  );
}

const ALERT_ICON = {
  dormant: MoonStar,
  drop: TrendingDown,
  unlinked_shipments: UserX,
  stale_orders: ShoppingBag,
  stale_pickups: Truck,
} as const;

export default function LiveOpsDashboard() {
  const [pulse, setPulse] = useState<LivePulse | null>(null);
  const [revenue, setRevenue] = useState<RevenueOverview | null>(null);
  const [feed, setFeed] = useState<Activity[]>([]);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [live, setLive] = useState<"connecting" | "live" | "polling">("connecting");
  const [filter, setFilter] = useState("all");
  const [now, setNow] = useState(() => Date.now());
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadPulse = useCallback(async () => {
    try {
      setPulse(await fetchLivePulse());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const loadRevenue = useCallback(async () => {
    try {
      setRevenue(await fetchRevenueOverview(6));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const loadFeed = useCallback(async () => {
    try {
      const rows = await fetchActivity(60);
      setFeed((prev) => {
        const known = new Set(prev.map((r) => r.id));
        const added = rows.filter((r) => !known.has(r.id)).map((r) => r.id);
        if (prev.length && added.length) setFresh(new Set(added));
        return rows;
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  // Refresca el pulso poco después de cada evento nuevo (agrupa ráfagas).
  const schedulePulse = useCallback(() => {
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => void loadPulse(), 4000);
  }, [loadPulse]);

  useEffect(() => {
    const boot = setTimeout(() => {
      void loadPulse();
      void loadRevenue();
      void loadFeed();
    }, 0);
    // No consultar la base de datos mientras la pestaña está oculta;
    // al volver a la pestaña se refresca todo de inmediato.
    const visible = () => document.visibilityState !== "hidden";
    const pulseEvery = setInterval(() => {
      if (visible()) void loadPulse();
    }, 60_000);
    const revenueEvery = setInterval(() => {
      if (visible()) void loadRevenue();
    }, 300_000);
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    const onVisible = () => {
      if (!visible()) return;
      void loadPulse();
      void loadFeed();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(boot);
      clearInterval(pulseEvery);
      clearInterval(revenueEvery);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", onVisible);
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
    };
  }, [loadPulse, loadRevenue, loadFeed]);

  // Realtime sobre platform_activity; si no conecta, sondeo cada 20 s.
  useEffect(() => {
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      setLive("polling");
      if (!poll)
        poll = setInterval(() => {
          if (document.visibilityState !== "hidden") void loadFeed().then(schedulePulse);
        }, 20_000);
    };
    const channel = supabase
      .channel(`saas-live-activity-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "platform_activity" },
        (payload) => {
          const row = payload.new as Activity;
          setFeed((prev) => (prev.some((r) => r.id === row.id) ? prev : [row, ...prev].slice(0, 100)));
          setFresh(new Set([row.id]));
          schedulePulse();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setLive("live");
          if (poll) {
            clearInterval(poll);
            poll = null;
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          startPolling();
        }
      });
    const fallback = setTimeout(() => setLive((s) => (s === "connecting" ? (startPolling(), "polling") : s)), 10_000);
    return () => {
      clearTimeout(fallback);
      if (poll) clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [loadFeed, schedulePulse]);

  useEffect(() => {
    if (!fresh.size) return;
    const t = setTimeout(() => setFresh(new Set()), 4000);
    return () => clearTimeout(t);
  }, [fresh]);

  const storeById = useMemo(
    () => new Map((pulse?.stores || []).map((s) => [s.store_id, s])),
    [pulse],
  );

  const visibleFeed = useMemo(() => {
    const kinds = FILTERS.find((f) => f.key === filter)?.kinds || [];
    return (kinds.length ? feed.filter((r) => kinds.includes(r.kind)) : feed).slice(0, 40);
  }, [feed, filter]);

  const k = pulse?.kpis;
  const ranking = (pulse?.stores || []).filter((s) => s.is_active && (s.last7 > 0 || s.prev7 > 0 || s.today > 0));
  const quietStores = (pulse?.stores || []).filter((s) => s.is_active && !s.last7 && !s.prev7 && !s.today);
  const cur = revenue?.current;

  return (
    <div className="space-y-5">
      {error && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
          {error}
        </p>
      )}

      {/* Pulso de hoy */}
      <section aria-label="Pulso de hoy" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        {!k ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={`${card} h-[150px] animate-pulse bg-slate-50`} />
          ))
        ) : (
          <>
            <Kpi label="Operaciones hoy" value={k.operations.today} icon={Zap} tone="bg-blue-50 text-blue-700"
              today={k.operations.today} lastWeek={k.operations.last_week} sub="Todas las tiendas" />
            <Kpi label="Envíos registrados" value={k.shipments.today} icon={Package} tone="bg-indigo-50 text-indigo-700"
              today={k.shipments.today} lastWeek={k.shipments.last_week}
              sub={`${k.delivered.today} entregado(s) hoy`} />
            <Kpi label="Órdenes" value={k.orders.today} icon={ShoppingBag} tone="bg-amber-50 text-amber-700"
              today={k.orders.today} lastWeek={k.orders.last_week} sub={`${usd(k.orders.amount_today)} en ventas`} />
            <Kpi label="Folios emitidos" value={k.folios.today} icon={FileText} tone="bg-violet-50 text-violet-700"
              today={k.folios.today} lastWeek={k.folios.last_week} sub={`${usd(k.folios.amount_today)} facturado`} />
            <Kpi label="Recogidas" value={k.pickups.today} icon={Truck} tone="bg-orange-50 text-orange-700"
              today={k.pickups.today} lastWeek={k.pickups.last_week}
              sub={`${k.pickups.done_today} completada(s) hoy`} />
            <Kpi label="Cobrado por tiendas" value={usd(k.collected.today, 0)} icon={Receipt}
              tone="bg-emerald-50 text-emerald-700" today={k.collected.today} lastWeek={k.collected.last_week} money
              sub="Recibos de pago de hoy" />
          </>
        )}
      </section>

      <section className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        {/* Feed en vivo */}
        <article className={`${card} flex min-h-[560px] flex-col overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
            <div>
              <p className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-blue-600">
                <Radio size={14} /> Actividad en vivo
              </p>
              <h2 className="mt-1 text-xl font-black text-[#071a3d]">Lo que está pasando ahora</h2>
            </div>
            <span
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-black ${
                live === "live" ? "bg-emerald-50 text-emerald-700" : live === "polling" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-500"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${live === "live" ? "animate-pulse bg-emerald-500" : live === "polling" ? "bg-amber-500" : "bg-slate-400"}`} />
              {live === "live" ? "En vivo" : live === "polling" ? "Actualizando cada 20 s" : "Conectando…"}
            </span>
          </div>

          <div className="flex flex-wrap gap-2 px-5 pt-4">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`rounded-full px-3 py-1.5 text-xs font-black transition ${
                  filter === f.key ? "bg-[#071a3d] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <ol className="flex-1 divide-y divide-slate-100 overflow-y-auto px-2 py-2" style={{ maxHeight: 620 }}>
            {!feed.length && (
              <li className="grid place-items-center p-10 text-sm font-semibold text-slate-400">
                <Loader2 className="mb-2 animate-spin" size={18} />
                Esperando actividad…
              </li>
            )}
            {feed.length > 0 && !visibleFeed.length && (
              <li className="p-10 text-center text-sm font-semibold text-slate-400">Sin actividad de este tipo recientemente.</li>
            )}
            {visibleFeed.map((row) => {
              const meta = KIND_META[row.kind] || { icon: Zap, tone: "bg-slate-100 text-slate-600", label: row.kind };
              const Icon = meta.icon;
              const store = row.store_id ? storeById.get(row.store_id) : null;
              return (
                <li
                  key={row.id}
                  className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 transition-colors duration-1000 ${
                    fresh.has(row.id) ? "bg-blue-50" : ""
                  }`}
                >
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${meta.tone}`}>
                    <Icon size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-[#071a3d]">{row.title}</p>
                    <p className="truncate text-xs font-semibold text-slate-400">
                      {store?.name || "Plataforma"} · {meta.label}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    {row.amount != null && Number(row.amount) > 0 && (
                      <p className="text-sm font-black text-[#071a3d] tabular-nums">{usd(row.amount)}</p>
                    )}
                    <p className="text-[11px] font-semibold text-slate-400" title={new Date(row.created_at).toLocaleString("es")}>
                      {timeAgo(row.created_at, now)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </article>

        <div className="space-y-5">
          {/* Actividad por hora */}
          <article className={`${card} p-5`}>
            <p className="text-xs font-black uppercase tracking-wide text-slate-400">Ritmo del día</p>
            <h2 className="mt-1 text-lg font-black text-[#071a3d]">Operaciones por hora</h2>
            <div className="mt-4">
              {pulse ? (
                <HourlyChart hours={pulse.hours} nowHour={pulse.now_hour} />
              ) : (
                <div className="h-44 animate-pulse rounded-xl bg-slate-50" />
              )}
            </div>
          </article>

          {/* Alertas inteligentes */}
          <article className={`${card} p-5`}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-rose-600">Atención</p>
                <h2 className="mt-1 text-lg font-black text-[#071a3d]">Alertas inteligentes</h2>
              </div>
              {pulse && (
                <span className={`rounded-full px-3 py-1 text-xs font-black ${pulse.alerts.length ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-700"}`}>
                  {pulse.alerts.length || "Sin"} alerta(s)
                </span>
              )}
            </div>
            <ul className="mt-4 space-y-2">
              {pulse && !pulse.alerts.length && (
                <li className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
                  <CheckCircle2 size={16} /> Todo en orden: ninguna tienda dormida ni pendientes atascados.
                </li>
              )}
              {pulse?.alerts.map((a, i) => {
                const Icon = ALERT_ICON[a.type] || AlertTriangle;
                return (
                  <li
                    key={`${a.type}-${a.store_id}-${i}`}
                    className={`flex items-start gap-3 rounded-2xl border p-3 ${
                      a.severity === "serious" ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50/60"
                    }`}
                  >
                    <Icon size={16} className={`mt-0.5 shrink-0 ${a.severity === "serious" ? "text-rose-600" : "text-amber-700"}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[#071a3d]">{a.message}</p>
                      <p className="text-[11px] font-black uppercase tracking-wide text-slate-400">
                        {a.severity === "serious" ? "Riesgo de pérdida de cliente" : "Revisar"}
                        {a.last_at ? ` · última actividad ${timeAgo(a.last_at, now)}` : ""}
                      </p>
                    </div>
                    <Link href={`/admin/stores/${a.store_id}/edit`} className="shrink-0 text-xs font-black text-blue-600 hover:underline">
                      Ver
                    </Link>
                  </li>
                );
              })}
            </ul>
          </article>

          {/* Ingreso del mes (misma fuente que Facturación y Métricas) */}
          <article className={`${card} p-5`}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-violet-600">Tu ingreso</p>
                <h2 className="mt-1 text-lg font-black text-[#071a3d]">Generado este mes</h2>
              </div>
              <Link href="/admin/stores/billing" className="inline-flex items-center gap-1 text-xs font-black text-blue-600 hover:underline">
                Facturación <ArrowRight size={13} />
              </Link>
            </div>
            {cur ? (
              <>
                <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-2">
                  <div>
                    <p className="text-3xl font-black text-[#071a3d] tabular-nums">{usd(cur.accrued)}</p>
                    <p className="text-xs font-semibold text-slate-500">
                      {usd(cur.subscription)} suscripciones + {usd(cur.usage)} comisiones
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-black uppercase tracking-wide text-slate-400">Proyección al cierre</p>
                    <p className="text-xl font-black text-violet-700 tabular-nums">{usd(cur.projected)}</p>
                  </div>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" title={`Día ${cur.day} de ${cur.days_in_month}`}>
                  <div className="h-full rounded-full bg-violet-500" style={{ width: `${(cur.day / cur.days_in_month) * 100}%` }} />
                </div>
                <p className="mt-1 text-[11px] font-semibold text-slate-400">
                  Día {cur.day} de {cur.days_in_month}. Importes devengados, se cobran al facturar el cierre.
                </p>
              </>
            ) : (
              <div className="mt-3 h-20 animate-pulse rounded-xl bg-slate-50" />
            )}
          </article>
        </div>
      </section>

      {/* Ranking de tiendas */}
      <section className={`${card} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-blue-600">Tiendas</p>
            <h2 className="mt-1 text-xl font-black text-[#071a3d]">Quién está operando</h2>
            <p className="text-sm font-semibold text-slate-400">Operaciones = envíos, órdenes, folios, recogidas y reservas.</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-[11px] font-black uppercase tracking-wide text-slate-400">
                <th className="px-5 py-3">Tienda</th>
                <th className="px-3 py-3 text-right">Hoy</th>
                <th className="px-3 py-3 text-right">7 días</th>
                <th className="px-3 py-3 text-right">vs 7 previos</th>
                <th className="px-3 py-3">Últimos 14 días</th>
                <th className="px-5 py-3 text-right">Última actividad</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!pulse &&
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="px-5 py-4">
                      <div className="h-6 animate-pulse rounded bg-slate-50" />
                    </td>
                  </tr>
                ))}
              {ranking.map((s) => {
                const pct = deltaPct(s.last7, s.prev7);
                return (
                  <tr key={s.store_id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <span
                          className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-xl text-white"
                          style={{ backgroundColor: s.primary_color || "#071a3d" }}
                        >
                          {s.logo_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={s.logo_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <Building2 size={16} />
                          )}
                        </span>
                        <span className="font-black text-[#071a3d]">{s.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-black tabular-nums text-[#071a3d]">{s.today}</td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums text-slate-600">{s.last7}</td>
                    <td className="px-3 py-3 text-right">
                      {pct === null ? (
                        <span className="text-xs font-black text-emerald-700">Nuevo</span>
                      ) : (
                        <span className={`text-xs font-black tabular-nums ${pct >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                          {pct >= 0 ? "+" : ""}
                          {pct}%
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <Sparkline values={s.spark} />
                    </td>
                    <td className="px-5 py-3 text-right text-xs font-semibold text-slate-500">{timeAgo(s.last_at, now)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {quietStores.length > 0 && (
          <p className="border-t border-slate-100 px-5 py-3 text-xs font-semibold text-slate-400">
            Sin operaciones en 14 días: {quietStores.map((s) => s.name).join(", ")}.
          </p>
        )}
      </section>
    </div>
  );
}
