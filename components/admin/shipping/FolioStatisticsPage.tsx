"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import type { AccessStore } from "@/lib/admin/access";
import { luxuryFolioServices } from "@/lib/luxury/folio-services";
import { supabase } from "@/lib/supabase";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

type Entry = { label: string; count: number; cents: number };
type Statistics = {
  discounts?: number; rounding?: number; giftCosts?: number; giftUnits?: number;
  count: number; billed: number; paid: number; due: number; openCount: number;
  unrecorded: number; unrecordedCount: number;
  services: Entry[]; methods: Entry[]; debts: Entry[]; monthly: Entry[];
};

const money = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });
const usd = (cents: number) => money.format(cents / 100);
const serviceLabels: Record<string, string> = {
  shipment: "Envíos", product: "Tienda física", customs: "Cargos aduanales",
  discount: "Descuentos", rounding: "Ajustes de centavos",
  passport: "Pasaportes", remittance: "Remesas externas", other: "Otros servicios",
  pickup: "Recogida a domicilio", surcharge: "Suplementos", tax: "Impuestos",
  delivery: "Delivery a destinatarios", service_fee: "Cargos por factura",
  ...Object.fromEntries(Object.entries(luxuryFolioServices).map(([key, service]) => [key, service.label])),
};
const panel = "rounded-2xl border border-slate-200 bg-white p-4 sm:p-5";
type PackageMode = { mode: string; folios: number; packages: number; weightLb: number; billedLb: number };
type PackageService = { mode: string; service: string; folios: number; packages: number; weightLb: number };
type PackageFolio = { folio: number; modes: string[]; packages: number; weightLb: number };
type PackageStatistics = {
  folios: number;
  packages: number;
  weightLb: number;
  modes: PackageMode[];
  services: PackageService[];
  folioDetails?: PackageFolio[];
};
const modeLabels: Record<string, string> = { sea: "Marítimo", air: "Aéreo", other: "Otros envíos" };
const pounds = (value: number) => new Intl.NumberFormat("es-US", { maximumFractionDigits: 2 }).format(Number(value) || 0) + " lb";

export default function FolioStatisticsPage() {
  return <BillingGate unavailable="Estadísticas no está disponible para esta agencia o tu usuario.">
    {({ agency, profile }) => <StatisticsReport key={agency.id} storeId={agency.id} agency={agency} luxury={profile === "luxury"} />}
  </BillingGate>;
}

function StatisticsReport({ storeId, luxury }: { storeId: string; agency?: AccessStore; luxury: boolean }) {
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [range, setRange] = useState({ from: "", until: "" });
  const [result, setResult] = useState<Statistics | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_luxury_folio_statistics", {
      p_store: storeId, p_from: range.from || null, p_until: range.until || null,
    }).then(({ data, error: cause }) => {
      if (!active) return;
      setResult(cause ? null : data as Statistics);
      setError(cause?.message ?? "");
      setLoading(false);
    }, () => {
      if (!active) return;
      setResult(null);
      setError("No se pudo cargar el informe.");
      setLoading(false);
    });
    return () => { active = false; };
  }, [storeId, range]);

  function apply(nextFrom: string, nextUntil: string) {
    setLoading(true);
    setError("");
    setRange({ from: nextFrom, until: nextUntil });
  }

  return <main className="mx-auto max-w-6xl space-y-5 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" title="Estadísticas de folios"
      description="Cobros registrados en Folios. El período se basa en la fecha de emisión de la factura." />
    <form className={panel + " flex flex-wrap items-end gap-3"} onSubmit={event => { event.preventDefault(); apply(from, until); }}>
      <label className="text-sm font-bold">Desde
        <input className="mt-1 block rounded-xl border border-slate-300 p-2.5" type="date" value={from}
          max={until || undefined} onChange={event => setFrom(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Hasta
        <input className="mt-1 block rounded-xl border border-slate-300 p-2.5" type="date" value={until}
          min={from || undefined} onChange={event => setUntil(event.target.value)} />
      </label>
      <button disabled={loading} className="rounded-xl bg-[#061b3a] px-4 py-2.5 font-bold text-white disabled:opacity-50">Filtrar</button>
      <button type="button" disabled={loading} className="rounded-xl border px-4 py-2.5 font-bold disabled:opacity-50"
        onClick={() => { setFrom(""); setUntil(""); apply("", ""); }}>Todo el historial</button>
    </form>
    {!luxury && <ParentShareReport storeId={storeId} range={range} />}
    {!luxury && <PackagesReport storeId={storeId} range={range} />}
    {loading ? <p role="status">Cargando estadísticas…</p> : error ? <p role="alert" className="text-red-700">{error}</p> : result && <>
      <dl className="grid grid-cols-1 divide-y divide-white/15 rounded-2xl border border-amber-600 bg-[#061b3a] text-white sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        {[
          ["Facturado", usd(result.billed), result.count + " folios"],
          ["Cobrado de lo emitido", usd(result.paid), "Pagos de los folios del período"],
          ["Por cobrar", usd(result.due), result.openCount + " folios con saldo"],
          ["Sin registro de pago", usd(result.unrecorded), result.unrecordedCount + " folios"],
        ].map(([label, value, note]) => <div key={label} className="min-w-0 px-5 py-5">
          <dt className="text-sm font-bold text-amber-100">{label}</dt>
          <dd className="mt-1 text-2xl font-black tabular-nums">{value}</dd>
          <dd className="mt-1 text-xs text-slate-300">{note}</dd>
        </div>)}
      </dl>
      <dl className="grid grid-cols-1 gap-4 rounded-2xl border bg-white p-4 sm:grid-cols-3">
        <div><dt>Descuentos</dt><dd className="font-bold">{usd(result.discounts ?? 0)}</dd></div>
        <div><dt>Ajustes de centavos</dt><dd className="font-bold">{usd(result.rounding ?? 0)}</dd></div>
        <div><dt>Costo de obsequios</dt><dd className="font-bold">{usd(result.giftCosts ?? 0)} · {result.giftUnits ?? 0} unidades</dd></div>
      </dl>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <ServiceBars entries={result.services} total={result.billed} />
        <div className="grid min-w-0 gap-4">
          <PaymentChart entries={result.methods} total={result.paid} />
          <ReportTable title="Cuentas por cobrar" label="Cliente" countLabel="Folios" amountLabel="Por cobrar"
            entries={result.debts} emptyMessage="Sin saldos pendientes." />
        </div>
      </div>
      <ReportTable title="Cobros por mes de emisión" label="Mes" countLabel="Folios" amountLabel="Cobrado" entries={result.monthly} />
    </>}
  </main>;
}

// Agencia hija: lo facturado de los conceptos de su agencia principal, la parte de la principal y su
// ganancia. Es información interna (no sale en la factura del cliente). No se muestra si no es hija.
type ParentShare = { linked: boolean; parentName?: string; folios?: number; saleCents?: number; parentCents?: number;
  concepts?: { label: string; unit: string; units: number; saleCents: number; parentCents: number }[] };
function ParentShareReport({ storeId, range }: { storeId: string; range: { from: string; until: string } }) {
  const [data, setData] = useState<ParentShare | null>(null);
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_my_parent_share", { p_store: storeId, p_from: range.from || null, p_until: range.until || null })
      .then(({ data: value, error }) => { if (active) setData(error ? null : value as ParentShare); });
    return () => { active = false; };
  }, [storeId, range]);
  if (!data?.linked) return null;
  const sale = Number(data.saleCents ?? 0);
  const parent = Number(data.parentCents ?? 0);
  return <section className={panel + " space-y-4"} aria-label={`Cuenta con ${data.parentName}`}>
    <div>
      <h2 className="text-lg font-black text-[#061b3a]">Cuenta con {data.parentName}</h2>
      <p className="text-sm text-slate-600">Envíos y cargos de {data.parentName} en tus facturas del período. Uso interno: no aparece en la factura del cliente.</p>
    </div>
    <dl className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><dt className="text-sm font-bold text-slate-600">Cobrado a tus clientes</dt>
        <dd className="mt-1 text-2xl font-black tabular-nums">{usd(sale)}</dd><dd className="text-xs text-slate-500">{data.folios} facturas</dd></div>
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4"><dt className="text-sm font-bold text-amber-800">Parte de {data.parentName}</dt>
        <dd className="mt-1 text-2xl font-black tabular-nums text-amber-900">{usd(parent)}</dd></div>
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><dt className="text-sm font-bold text-emerald-800">Tu ganancia</dt>
        <dd className="mt-1 text-2xl font-black tabular-nums text-emerald-800">{usd(sale - parent)}</dd></div>
    </dl>
    {(data.concepts ?? []).length > 0 && <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-slate-500">
          <tr><th className="py-2 pr-3">Concepto</th><th className="py-2 pr-3 text-right">Cantidad</th><th className="py-2 pr-3 text-right">Cobrado</th>
            <th className="py-2 pr-3 text-right">Parte de {data.parentName}</th><th className="py-2 text-right">Ganancia</th></tr>
        </thead>
        <tbody>
          {(data.concepts ?? []).map(item => <tr key={item.label + item.unit} className="border-t border-slate-100">
            <td className="py-2 pr-3 font-semibold">{item.label}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{Number(item.units).toLocaleString("es-US")} {item.unit}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{usd(Number(item.saleCents))}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{usd(Number(item.parentCents))}</td>
            <td className="py-2 text-right font-bold tabular-nums">{usd(Number(item.saleCents) - Number(item.parentCents))}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </section>;
}

// Bultos y libras por vía. Cada bulto cuenta aparte; embalaje, rapeo y aranceles no son bultos.
function PackagesReport({ storeId, range }: { storeId: string; range: { from: string; until: string } }) {
  const [data, setData] = useState<PackageStatistics | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_folio_package_statistics", {
      p_store: storeId, p_from: range.from || null, p_until: range.until || null,
    }).then(({ data: value, error: cause }) => {
      if (!active) return;
      setData(cause ? null : value as PackageStatistics);
      setError(cause?.message ?? "");
    });
    return () => { active = false; };
  }, [storeId, range]);

  if (error) return <p role="alert" className="text-red-700">{error}</p>;
  if (!data) return <p role="status">Cargando bultos…</p>;
  return <section className={panel + " space-y-4"} aria-label="Bultos y libras">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-lg font-black text-[#061b3a]">Bultos y libras</h2>
        <p className="text-sm text-slate-600">Cada caja, batería o bicicleta cuenta como un bulto aparte. El embalaje (rapeo) y los aranceles no son bultos.</p>
      </div>
      <div className="text-right">
        <p className="text-sm font-bold text-slate-700">{data.packages} bultos · {pounds(data.weightLb)} · {data.folios} facturas</p>
        <Link href="/admin/facturacion/bultos" className="text-sm font-bold text-blue-800 underline">Ver cada bulto y darles salida</Link>
      </div>
    </div>
    {data.modes.length === 0 ? <p className="text-sm text-slate-500">No hay envíos en este período.</p> : <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.modes.map(item => <div key={item.mode} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-sm font-black text-[#061b3a]">{modeLabels[item.mode] ?? item.mode}</p>
          <p className="mt-1 text-2xl font-black tabular-nums">{item.packages} bultos</p>
          <p className="text-lg font-bold tabular-nums text-slate-700">{pounds(item.weightLb)}</p>
          <p className="mt-1 text-xs text-slate-500">{item.folios} facturas{Number(item.billedLb) > 0 && Number(item.billedLb) !== Number(item.weightLb)
            ? ` · cobradas ${pounds(item.billedLb)} (el peso de los bultos no coincide)` : ""}</p>
        </div>)}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="py-2 pr-3">Vía</th><th className="py-2 pr-3">Servicio</th><th className="py-2 pr-3 text-right">Facturas</th>
              <th className="py-2 pr-3 text-right">Bultos</th><th className="py-2 text-right">Libras</th></tr>
          </thead>
          <tbody>
            {data.services.map(item => <tr key={item.mode + item.service} className="border-t border-slate-100">
              <td className="py-2 pr-3">{modeLabels[item.mode] ?? item.mode}</td>
              <td className="py-2 pr-3 font-semibold">{item.service}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{item.folios}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{item.packages}</td>
              <td className="py-2 text-right tabular-nums">{pounds(item.weightLb)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {data.folioDetails && <details className="rounded-xl border border-slate-200 p-3">
        <summary className="cursor-pointer font-bold text-[#061b3a]">
          Ver folios incluidos ({data.folios})
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label="Folios incluidos en bultos y libras">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="py-2 pr-3">Folio</th>
                <th scope="col" className="py-2 pr-3">Vía</th>
                <th scope="col" className="py-2 pr-3 text-right">Bultos</th>
                <th scope="col" className="py-2 text-right">Libras</th>
              </tr>
            </thead>
            <tbody>
              {data.folioDetails.map(item => <tr key={item.folio} className="border-t border-slate-100">
                <th scope="row" className="py-2 pr-3 font-semibold tabular-nums">
                  #{String(item.folio).padStart(6, "0")}
                </th>
                <td className="py-2 pr-3">{item.modes.map(mode => modeLabels[mode] ?? mode).join(" / ")}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{item.packages}</td>
                <td className="py-2 text-right tabular-nums">{pounds(item.weightLb)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </details>}
    </>}
  </section>;
}

function ReportTable({ title, label, countLabel, amountLabel, entries, emptyMessage = "No hay datos en este período." }: {
  title: string; label: string; countLabel: string; amountLabel: string; entries: Entry[]; emptyMessage?: string;
}) {
  return <section className={panel + " min-w-0"}>
    <h2 className="text-lg font-black text-[#061b3a]">{title}</h2>
    {entries.length === 0 ? <p className="mt-3 text-sm text-slate-600">{emptyMessage}</p> : <div className="overflow-x-auto">
      <table className="mt-3 w-full text-left text-sm">
        <caption className="sr-only">{title}</caption>
        <thead className="border-b border-slate-200 text-slate-600"><tr>
          <th scope="col" className="py-2 pr-2">{label}</th>
          <th scope="col" className="px-2 py-2 text-right">{countLabel}</th>
          <th scope="col" className="py-2 text-right">{amountLabel}</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {entries.map((entry, index) => <tr key={entry.label + index}>
            <th scope="row" className="py-3 pr-2 font-semibold">{entry.label}</th>
            <td className="px-2 py-3 text-right tabular-nums">{entry.count}</td>
            <td className="whitespace-nowrap py-3 text-right font-bold tabular-nums">{usd(entry.cents)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </section>;
}

function ServiceBars({ entries, total }: { entries: Entry[]; total: number }) {
  const maximum = Math.max(1, ...entries.map(entry => entry.cents));
  return <section className={panel + " min-w-0"}>
    <h2 className="text-lg font-black text-[#061b3a]">Facturado por servicio</h2>
    {!entries.length && <p className="mt-3 text-sm text-slate-600">No hay datos en este período.</p>}
    <ul className="mt-4 space-y-4">
      {entries.map(entry => <li key={entry.label}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
          <span className="font-semibold text-slate-900">{serviceLabels[entry.label] ?? entry.label ?? "Sin clasificar"}</span>
          <span className="font-bold tabular-nums text-[#061b3a]">{usd(entry.cents)} {total > 0 && <span className="ml-1 text-xs font-medium text-slate-600">{(entry.cents / total * 100).toFixed(1)}%</span>}</span>
        </div>
        <div aria-hidden="true" className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-amber-600" style={{ width: `${entry.cents / maximum * 100}%` }} />
        </div>
        <p className="mt-1 text-xs text-slate-600">{entry.count} {entry.count === 1 ? "concepto" : "conceptos"}</p>
      </li>)}
    </ul>
  </section>;
}

const paymentColors = ["#a16207", "#183c63", "#0f766e", "#9333a0", "#b45353", "#64748b"];

function PaymentChart({ entries, total }: { entries: Entry[]; total: number }) {
  const segments = (total > 0 ? entries : []).reduce<{ end: number; stops: string[] }>((chart, entry, index) => {
    const end = Math.min(100, chart.end + entry.cents / total * 100);
    return { end, stops: [...chart.stops, `${paymentColors[index % paymentColors.length]} ${chart.end}% ${end}%`] };
  }, { end: 0, stops: [] });

  return <section className={panel + " min-w-0"}>
    <h2 className="text-lg font-black text-[#061b3a]">Cobros por forma de pago</h2>
    {total <= 0 || entries.length === 0 ? <p className="mt-3 text-sm text-slate-600">No hay cobros registrados en este período.</p> :
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <div className="grid h-32 w-32 shrink-0 place-items-center rounded-full"
          style={{ background: `conic-gradient(${segments.stops.join(", ")}, #e2e8f0 ${segments.end}% 100%)` }}>
          <p className="grid h-24 w-24 place-items-center break-all rounded-full bg-white px-2 text-center text-sm font-black tabular-nums text-[#061b3a]">{usd(total)}</p>
        </div>
        <ul className="min-w-0 flex-1 basis-40 space-y-2 text-sm">
          {entries.map((entry, index) => <li key={entry.label} className="flex items-start gap-2">
            <span aria-hidden="true" className="mt-1 size-3 shrink-0 rounded-sm"
              style={{ backgroundColor: paymentColors[index % paymentColors.length] }} />
            <div className="min-w-0 flex-1 break-words">
              <p className="font-semibold">{entry.label}</p>
              <p className="text-xs tabular-nums text-slate-600">{usd(entry.cents)} · {(entry.cents / total * 100).toFixed(1)}%</p>
            </div>
          </li>)}
        </ul>
      </div>}
  </section>;
}
