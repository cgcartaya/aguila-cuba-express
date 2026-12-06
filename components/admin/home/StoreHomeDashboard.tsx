"use client";

import {
  AlertTriangle, ArrowRight, BadgeCheck, CalendarClock, CheckCircle2, ClipboardList, FilePlus2, Inbox, Loader2,
  Network, PackageCheck, PackageOpen, Plane, Receipt, Ship, ShoppingCart, Star, Truck, UserPlus, Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { AccessStore } from "@/lib/admin/access";
import type { AdminSection } from "@/lib/admin/nav-config";
import { getStoreTheme } from "@/lib/admin/theme";
import { supabase } from "@/lib/supabase";

// Panel general: lo que pide atención hoy y el pulso del negocio, según los módulos activos de la
// agencia. Datos de get_store_home (una sola consulta). Sin permiso de dinero no hay importes.

type Period = "day" | "week" | "month";
type Attention = { key: string; count: number; cents?: number; since?: string | null; own?: number; children?: number; soon?: number; name?: string };
type Home = {
  storeName: string; today: string; period: Period; canSeeMoney: boolean; attention: Attention[];
  kpis: { source?: "billing" | "shipping" | "store"; invoicedCents?: number; invoicedPrevCents?: number; collectedCents?: number;
    collectedPrevCents?: number; receivableCents?: number; count?: number; countPrev?: number; newCustomers?: number };
  modes: { mode: string; packages: number; weightLb: number }[];
  daily: { day: string; cents: number }[];
  trip: { id: string; name: string; mode: string | null; departure: string | null; status: string; total: number; pending: number } | null;
  agencies: { id: string; name: string; today: number; period: number; parentCents: number | null; balanceCents: number | null }[] | null;
  parent: { name: string; balanceCents: number } | null;
  perla: { monthUsd: number; openBalanceUsd: number } | null;
};

const usd = (cents: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD", maximumFractionDigits: Math.abs(Number(cents ?? 0)) >= 100000 ? 0 : 2 }).format(Number(cents ?? 0) / 100);
const count = (value: number | null | undefined) => Number(value ?? 0).toLocaleString("es-US");
const pounds = (value: number) => `${new Intl.NumberFormat("es-US", { maximumFractionDigits: 0 }).format(Number(value) || 0)} lb`;
const periodLabels: Record<Period, string> = { day: "Hoy", week: "7 días", month: "30 días" };
const previousLabels: Record<Period, string> = { day: "ayer", week: "los 7 días anteriores", month: "los 30 días anteriores" };

function ago(value?: string | null) {
  if (!value) return "";
  const days = Math.floor((Date.now() - new Date(value.length === 10 ? value + "T12:00:00" : value).getTime()) / 86_400_000);
  return days <= 0 ? "desde hoy" : days === 1 ? "desde ayer" : `desde hace ${days} días`;
}

function greeting() {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/New_York" }).format(new Date()));
  return hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";
}

// Cada pendiente: texto, detalle, adónde lleva y cuán urgente es.
function describe(item: Attention): { icon: LucideIcon; tone: "danger" | "warning" | "neutral"; title: string; detail: string; href: string; action: string } | null {
  switch (item.key) {
    case "overdue": return { icon: AlertTriangle, tone: "danger", title: `${count(item.count)} ${item.count === 1 ? "factura vencida" : "facturas vencidas"} por cobrar`,
      detail: `${usd(item.cents)} · vencen ${ago(item.since)}`, href: "/admin/facturacion/estadisticas", action: "Ver cuentas" };
    case "solved": return { icon: PackageOpen, tone: "warning", title: `${count(item.count)} ${item.count === 1 ? "bulto" : "bultos"} sin pasar a SolvedCargo`,
      detail: item.children ? `${count(item.own)} tuyos · ${count(item.children)} de agencias hijas` : `De facturas ${ago(item.since)}`,
      href: item.children && !item.own ? "/admin/facturacion/agencias" : "/admin/facturacion", action: "Pasar" };
    case "orders": return { icon: ShoppingCart, tone: "warning", title: `${count(item.count)} ${item.count === 1 ? "orden pendiente" : "órdenes pendientes"} en la tienda`,
      detail: `La más antigua ${ago(item.since)}`, href: "/admin/orders", action: "Ver órdenes" };
    case "pickups": return { icon: Truck, tone: item.soon ? "danger" : "warning", title: `${count(item.count)} ${item.count === 1 ? "recogida sin atender" : "recogidas sin atender"}`,
      detail: item.soon ? `${count(item.soon)} para hoy o mañana` : `La más antigua ${ago(item.since)}`, href: "/admin/pickups", action: "Atender" };
    case "lockers": return { icon: PackageCheck, tone: "neutral", title: `${count(item.count)} ${item.count === 1 ? "paquete" : "paquetes"} en el casillero sin despachar`,
      detail: `Recibidos ${ago(item.since)}`, href: "/admin/casillero", action: "Despachar" };
    case "procedures": return { icon: ClipboardList, tone: "neutral", title: `${count(item.count)} ${item.count === 1 ? "trámite nuevo" : "trámites nuevos"}`,
      detail: `El más antiguo ${ago(item.since)}`, href: "/admin/tramites", action: "Revisar" };
    case "reservations": return { icon: CalendarClock, tone: "warning", title: `${count(item.count)} ${item.count === 1 ? "reserva por confirmar" : "reservas por confirmar"}`,
      detail: `La más antigua ${ago(item.since)}`, href: "/admin/reservas/solicitudes", action: "Confirmar" };
    case "reviews": return { icon: Star, tone: "neutral", title: `${count(item.count)} ${item.count === 1 ? "reseña por aprobar" : "reseñas por aprobar"}`,
      detail: `La más antigua ${ago(item.since)}`, href: "/admin/products/resenas", action: "Moderar" };
    case "suppliers": return { icon: Receipt, tone: "neutral", title: `Debes ${usd(item.cents)} a ${item.count === 1 ? "un proveedor" : `${count(item.count)} proveedores`}`,
      detail: "Costos de envíos facturados", href: "/admin/facturacion/finanzas", action: "Ver finanzas" };
    case "children": return { icon: Network, tone: "neutral", title: `Tus agencias hijas te deben ${usd(item.cents)}`,
      detail: `${count(item.count)} ${item.count === 1 ? "agencia con saldo" : "agencias con saldo"}`, href: "/admin/facturacion/agencias", action: "Estado de cuenta" };
    case "parent": return { icon: Network, tone: "warning", title: `Le debes ${usd(item.cents)} a ${item.name}`,
      detail: "Parte de tus facturas", href: "/admin/facturacion/cuenta-principal", action: "Ver cuenta" };
    default: return null;
  }
}

const tones = {
  danger: "bg-red-50 text-red-700 ring-red-100",
  warning: "bg-amber-50 text-amber-700 ring-amber-100",
  neutral: "bg-slate-100 text-slate-600 ring-slate-200",
};

function Change({ current, previous, period }: { current?: number; previous?: number; period: Period }) {
  const now = Number(current ?? 0);
  const before = Number(previous ?? 0);
  if (!before) return <span className="text-xs text-slate-500">Sin datos de {previousLabels[period]}</span>;
  const change = Math.round(((now - before) / before) * 100);
  return <span className={"text-xs font-bold " + (change >= 0 ? "text-emerald-700" : "text-red-700")}>
    {change >= 0 ? "+" : ""}{change}% frente a {previousLabels[period]}</span>;
}

export default function StoreHomeDashboard({ store, sections }: { store: AccessStore; sections: AdminSection[] }) {
  const [period, setPeriod] = useState<Period>("week");
  const [home, setHome] = useState<Home | null>(null);
  const [error, setError] = useState("");
  const theme = getStoreTheme(store);

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_store_home", { p_store: store.id, p_period: period }).then(({ data, error: cause }) => {
      if (!active) return;
      setError(cause ? "No se pudo cargar el resumen. Vuelve a intentarlo en un momento." : "");
      if (!cause) setHome(data as Home);
    });
    return () => { active = false; };
  }, [store.id, period]);

  const items = useMemo(() => (home?.attention ?? []).map(item => ({ item, info: describe(item) }))
    .filter((entry): entry is { item: Attention; info: NonNullable<ReturnType<typeof describe>> } => entry.info !== null)
    .sort((a, b) => ["danger", "warning", "neutral"].indexOf(a.info.tone) - ["danger", "warning", "neutral"].indexOf(b.info.tone)), [home]);

  const hasLink = (href: string) => sections.some(section => section.links.some(link => link.href === href));
  const quick = [
    hasLink("/admin/facturacion") && { href: "/admin/facturacion", label: "Nueva factura", icon: FilePlus2 },
    hasLink("/admin/shipping/shipments") && { href: "/admin/shipping/new", label: "Nuevo envío", icon: Ship },
    hasLink("/admin/customers") && { href: "/admin/customers", label: "Clientes", icon: UserPlus },
  ].filter(Boolean) as { href: string; label: string; icon: LucideIcon }[];

  if (!home) {
    return error ? <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm font-semibold text-red-700">{error}</p>
      : <div className="flex h-64 items-center justify-center text-slate-400"><Loader2 className="animate-spin" size={28} aria-label="Cargando resumen" /></div>;
  }

  const kpis = home.kpis;
  const money = home.canSeeMoney;
  const maxDay = Math.max(1, ...home.daily.map(day => Number(day.cents)));
  const todayCents = home.daily.at(-1)?.cents ?? 0;
  const todayLine = [kpis.source === "billing" ? "facturas" : kpis.source === "shipping" ? "envíos" : "órdenes"];
  const countLabel = kpis.source === "billing" ? "Facturas" : kpis.source === "shipping" ? "Envíos" : "Órdenes";

  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-sm font-semibold capitalize text-slate-500">
          {new Date(home.today + "T12:00:00").toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" })}</p>
        <h1 className="text-2xl font-black text-[#061b3a] sm:text-3xl">{greeting()}, {home.storeName}</h1>
        {money && kpis.source && <p className="mt-1 text-sm text-slate-600">Hoy llevas {usd(todayCents)} en {todayLine[0]}.
          {items.length ? ` Tienes ${items.length} ${items.length === 1 ? "asunto" : "asuntos"} por atender.` : " Todo al día."}</p>}
      </div>
      {quick.length > 0 && <div className="flex flex-wrap gap-2">
        {quick.map(({ href, label, icon: Icon }, index) => <Link key={href} href={href}
          className={"inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-bold transition " + (index === 0 ? "shadow-sm hover:opacity-90" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50")}
          style={index === 0 ? { backgroundColor: theme.primary, color: theme.textOnPrimary } : undefined}>
          <Icon size={17} aria-hidden="true" />{label}</Link>)}
      </div>}
    </header>

    <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="attention-heading">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id="attention-heading" className="flex items-center gap-2 text-lg font-black text-[#061b3a]"><Inbox size={20} aria-hidden="true" />Requiere tu atención</h2>
        {items.length > 0 && <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-black text-red-700">{items.length} {items.length === 1 ? "pendiente" : "pendientes"}</span>}
      </div>
      {items.length === 0 ? <p className="flex items-center gap-2 py-3 text-sm font-semibold text-emerald-700"><CheckCircle2 size={18} aria-hidden="true" />Todo al día. No hay nada pendiente.</p>
        : <ul className="divide-y divide-slate-100">
          {items.map(({ item, info }) => <li key={item.key} className="flex flex-wrap items-center gap-3 py-3">
            <span className={"grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 " + tones[info.tone]}><info.icon size={19} aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-slate-900">{info.title}</p>
              <p className="text-sm text-slate-500">{info.detail}</p>
            </div>
            <Link href={info.href} className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700 hover:bg-slate-50">
              {info.action}<ArrowRight size={15} aria-hidden="true" /></Link>
          </li>)}
        </ul>}
    </section>

    {kpis.source && <section aria-labelledby="business-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="business-heading" className="text-lg font-black text-[#061b3a]">Tu negocio</h2>
        <div role="group" aria-label="Período" className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
          {(Object.keys(periodLabels) as Period[]).map(value => <button key={value} type="button" aria-pressed={period === value}
            onClick={() => setPeriod(value)}
            className={"min-h-9 rounded-lg px-3 text-sm font-bold transition " + (period === value ? "text-white" : "text-slate-600 hover:bg-slate-50")}
            style={period === value ? { backgroundColor: "#061b3a" } : undefined}>{periodLabels[value]}</button>)}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {money && <Metric label={kpis.source === "store" ? "Vendido" : "Facturado"} value={usd(kpis.invoicedCents)}
          foot={<Change current={kpis.invoicedCents} previous={kpis.invoicedPrevCents} period={home.period} />} />}
        {money && kpis.collectedCents !== undefined && <Metric label="Cobrado" value={usd(kpis.collectedCents)}
          foot={<span className="text-xs text-slate-500">Por cobrar en total: {usd(kpis.receivableCents)}</span>} />}
        <Metric label={countLabel} value={count(kpis.count)} foot={<Change current={kpis.count} previous={kpis.countPrev} period={home.period} />} />
        {kpis.newCustomers !== undefined && <Metric label="Clientes nuevos" value={count(kpis.newCustomers)}
          foot={<span className="text-xs text-slate-500">En {periodLabels[home.period] === "Hoy" ? "el día" : `los últimos ${periodLabels[home.period]}`}</span>} />}
      </div>
      {home.modes.length > 0 && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {home.modes.map(item => <div key={item.mode} className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-sky-50 text-sky-700">
            {item.mode === "air" ? <Plane size={20} aria-hidden="true" /> : item.mode === "sea" ? <Ship size={20} aria-hidden="true" /> : <PackageOpen size={20} aria-hidden="true" />}</span>
          <div><p className="text-sm font-bold text-slate-500">{item.mode === "air" ? "Aéreo" : item.mode === "sea" ? "Marítimo" : "Otros envíos"}</p>
            <p className="text-xl font-black tabular-nums text-slate-900">{count(item.packages)} bultos · {pounds(item.weightLb)}</p></div>
        </div>)}
      </div>}
      {money && home.daily.length > 0 && <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <p className="mb-3 text-sm font-bold text-slate-500">{kpis.source === "store" ? "Vendido" : "Facturado"} por día · últimos 14 días</p>
        <div className="flex h-28 items-end gap-1.5" role="img" aria-label="Gráfica de los últimos 14 días">
          {home.daily.map((day, index) => <div key={day.day} className="group relative flex h-full flex-1 items-end">
            <div className="w-full rounded-t-md transition-all" title={`${new Date(day.day + "T12:00:00").toLocaleDateString("es", { day: "numeric", month: "short" })}: ${usd(day.cents)}`}
              style={{ height: `${Math.max(3, (Number(day.cents) / maxDay) * 100)}%`, backgroundColor: index === home.daily.length - 1 ? theme.primary : "#cbd5e1" }} />
          </div>)}
        </div>
        <div className="mt-1 flex justify-between text-xs text-slate-400"><span>hace 14 días</span><span>hoy</span></div>
      </div>}
    </section>}

    {(home.trip || home.agencies?.length || home.parent || home.perla) && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Resúmenes">
      {home.trip && <Panel icon={home.trip.mode === "air" ? Plane : Ship} title="Viaje actual" href={`/admin/shipping/trips/${home.trip.id}`}>
        <p className="text-sm text-slate-500">{home.trip.name}{home.trip.departure ? ` · sale ${new Date(home.trip.departure).toLocaleDateString("es", { day: "numeric", month: "short" })}` : ""}</p>
        <p className="mt-2 font-bold text-slate-900">{count(home.trip.total)} envíos · {count(home.trip.pending)} sin entregar</p>
        <div className="mt-2 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-emerald-500"
          style={{ width: `${home.trip.total ? Math.round(((home.trip.total - home.trip.pending) / home.trip.total) * 100) : 0}%` }} /></div>
      </Panel>}
      {home.agencies && home.agencies.length > 0 && <Panel icon={Network} title="Agencias hijas" href="/admin/facturacion/agencias">
        <ul className="space-y-1.5 text-sm">
          {home.agencies.slice(0, 4).map(agency => <li key={agency.id} className="flex justify-between gap-2">
            <span className="truncate font-semibold text-slate-800">{agency.name}</span>
            <span className="shrink-0 text-slate-500">{count(agency.today)} hoy{money && agency.balanceCents ? ` · debe ${usd(agency.balanceCents)}` : ""}</span>
          </li>)}
        </ul>
        {money && <p className="mt-2 text-xs text-slate-500">Tu parte en {periodLabels[home.period].toLowerCase()}: {usd(home.agencies.reduce((sum, a) => sum + Number(a.parentCents ?? 0), 0))}</p>}
      </Panel>}
      {home.parent && <Panel icon={Network} title={`Cuenta con ${home.parent.name}`} href="/admin/facturacion/cuenta-principal">
        <p className="text-sm text-slate-500">Saldo pendiente</p>
        <p className={"text-2xl font-black " + (home.parent.balanceCents > 0 ? "text-amber-800" : "text-emerald-700")}>{usd(home.parent.balanceCents)}</p>
      </Panel>}
      {home.perla && <Panel icon={Wallet} title="Mi cuenta con Perla" href="/admin/mi-cuenta-perla">
        <p className="text-sm text-slate-500">Acumulado este mes</p>
        <p className="text-2xl font-black text-slate-900">{usd(Math.round(Number(home.perla.monthUsd) * 100))}</p>
        <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">{Number(home.perla.openBalanceUsd) > 0
          ? <>Facturas pendientes: {usd(Math.round(Number(home.perla.openBalanceUsd) * 100))}</>
          : <><BadgeCheck size={14} className="text-emerald-600" aria-hidden="true" />Facturas de Perla al día</>}</p>
      </Panel>}
    </section>}
  </div>;
}

function Metric({ label, value, foot }: { label: string; value: string; foot: React.ReactNode }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4">
    <p className="text-sm font-bold text-slate-500">{label}</p>
    <p className="mt-1 text-2xl font-black tabular-nums text-[#061b3a]">{value}</p>
    <div className="mt-1">{foot}</div>
  </div>;
}

function Panel({ icon: Icon, title, href, children }: { icon: LucideIcon; title: string; href: string; children: React.ReactNode }) {
  return <Link href={href} className="group block rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-slate-300 hover:shadow-sm">
    <p className="mb-2 flex items-center justify-between gap-2 font-black text-[#061b3a]">
      <span className="flex items-center gap-2"><Icon size={18} aria-hidden="true" />{title}</span>
      <ArrowRight size={16} className="text-slate-400 transition group-hover:translate-x-0.5" aria-hidden="true" /></p>
    {children}
  </Link>;
}
