"use client";

import { Network, Receipt, RefreshCw, Search, Settings2, Tags, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import FolioPackagesPanel from "@/components/admin/billing/FolioPackagesPanel";
import { AgencyOverridesDialog, PriceListDialog } from "@/components/admin/billing/AgencyPrices";
import { AgencyStatementView } from "@/components/admin/billing/AgencyStatement";
import type { Folio } from "@/components/admin/shipping/LuxuryInvoicePreview";
import type { AccessStore } from "@/lib/admin/access";
import type { FolioPackage } from "@/lib/billing/package-labels";
import { supabase } from "@/lib/supabase";

// Agencias hijas: la tienda madre ve (solo lectura) las facturas de sus hijas, su parte de
// cada factura y pasa los bultos a su proveedor (SolvedCargo) con la extensión.

type AgencySummary = {
  storeId: string; name: string; slug: string; logoUrl: string | null; isActive: boolean; domain: string;
  defaultUnitCostUsd: number | null; balanceCents: number; folios: number; totalCents: number; paidCents: number; parentCents: number;
  packages: number; packagesSent: number;
};
type FolioRow = {
  id: string; folio: number; storeId: string; agencyName: string; agencySlug: string; issuedOn: string; createdAt: string;
  customerName: string; recipients: string | null; totalCents: number; paidCents: number; paymentStatus: string | null;
  parentCents: number; packages: number; packagesSent: number;
};
type ChildFolio = {
  agency: { id: string; name: string; slug: string; logoUrl: string | null };
  folio: {
    id: string; folio: number; storeId: string; issuedOn: string; createdAt: string; customerName: string;
    senderContact: Folio["sender_contact"]; recipientContacts: Folio["recipient_contacts"]; lines: Folio["lines"];
    totalCents: number; paidCents: number; paymentStatus: string | null; cancelledAt: string | null; parentCents: number;
  };
  packages: FolioPackage[];
};

const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format((cents ?? 0) / 100);
const folioNumber = (value: number) => "#" + String(value).padStart(6, "0");
const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const PAGE = 50;

export default function ChildAgenciesPage() {
  return <BillingGate unavailable="Agencias hijas no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <ChildAgencies key={agency.id} parent={agency} />}
  </BillingGate>;
}

function ChildAgencies({ parent }: { parent: AccessStore }) {
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [agencies, setAgencies] = useState<AgencySummary[] | null>(null);
  const [agencyFilter, setAgencyFilter] = useState("");
  const [status, setStatus] = useState<"" | "pending" | "sent">("pending");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<FolioRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [openFolio, setOpenFolio] = useState<string | null>(null);
  const [feesFor, setFeesFor] = useState<AgencySummary | null>(null);
  const [priceList, setPriceList] = useState(false);
  const [statementFor, setStatementFor] = useState<AgencySummary | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_child_agencies_summary", { p_parent: parent.id, p_from: from || null, p_until: until || null })
      .then(({ data, error: cause }) => {
        if (!active) return;
        if (cause) { setError(cause.message); setAgencies([]); return; }
        setAgencies((data ?? []) as AgencySummary[]);
      });
    return () => { active = false; };
  }, [parent.id, from, until, reload]);

  useEffect(() => {
    let active = true;
    void supabase.rpc("list_child_folios", {
      p_parent: parent.id, p_child: agencyFilter || null, p_from: from || null, p_until: until || null,
      p_status: status || null, p_search: query || null, p_limit: PAGE, p_offset: page * PAGE,
    }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); setRows([]); return; }
      const value = data as { total: number; rows: FolioRow[] };
      setRows(value.rows ?? []);
      setTotal(value.total ?? 0);
    });
    return () => { active = false; };
  }, [parent.id, agencyFilter, from, until, status, query, page, reload]);

  const totals = useMemo(() => (agencies ?? []).reduce((acc, item) => ({
    folios: acc.folios + Number(item.folios), totalCents: acc.totalCents + Number(item.totalCents),
    parentCents: acc.parentCents + Number(item.parentCents), pending: acc.pending + Number(item.packages) - Number(item.packagesSent),
  }), { folios: 0, totalCents: 0, parentCents: 0, pending: 0 }), [agencies]);

  const refresh = () => { setRows(null); setReload(value => value + 1); };

  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-24 sm:p-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">Facturación</p>
        <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950"><Network size={24} aria-hidden="true" />Agencias hijas</h1>
        <p className="text-sm text-slate-500">Facturas de tus agencias, tu parte de cada una y los bultos para pasar a tu proveedor.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-bold text-slate-600">Desde<input type="date" className={input} value={from} onChange={e => { setFrom(e.target.value); setPage(0); }} /></label>
        <label className="text-xs font-bold text-slate-600">Hasta<input type="date" className={input} value={until} onChange={e => { setUntil(e.target.value); setPage(0); }} /></label>
        <button type="button" className={button} onClick={refresh}><RefreshCw size={16} aria-hidden="true" />Actualizar</button>
        <button type="button" className={button} onClick={() => setPriceList(true)}><Tags size={16} aria-hidden="true" />Precios para agencias</button>
      </div>
    </header>

    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Totales">
      <Stat label="Facturas" value={String(totals.folios)} />
      <Stat label="Facturado por las agencias" value={money(totals.totalCents)} />
      <Stat label={`Parte de ${parent.name}`} value={money(totals.parentCents)} highlight />
      <Stat label="Bultos sin pasar a SolvedCargo" value={String(totals.pending)} />
    </section>

    <ChildPackages parentId={parent.id} childId={agencyFilter} from={from} until={until} reload={reload}
      agencyName={agencies?.find(item => item.storeId === agencyFilter)?.name} />

    <section aria-label="Agencias" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {agencies === null ? <p className="text-sm text-slate-500">Cargando agencias…</p>
        : agencies.length === 0 ? <p className="text-sm text-slate-500">Todavía no tienes agencias hijas vinculadas.</p>
        : agencies.map(item => <article key={item.storeId} className={"rounded-2xl border bg-white p-4 " + (agencyFilter === item.storeId ? "border-sky-500 ring-2 ring-sky-100" : "border-slate-200")}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-black text-slate-950">{item.name}</h2>
              <p className="truncate text-xs text-slate-500">{item.domain}{!item.isActive && " · inactiva"}</p>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {item.logoUrl && <img src={item.logoUrl} alt="" className="h-10 w-10 rounded-lg object-contain" />}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div><dt className="text-xs text-slate-500">Facturas</dt><dd className="font-bold">{item.folios}</dd></div>
            <div><dt className="text-xs text-slate-500">Facturado</dt><dd className="font-bold">{money(item.totalCents)}</dd></div>
            <div><dt className="text-xs text-slate-500">Parte de {parent.name}</dt><dd className="font-black text-emerald-700">{money(item.parentCents)}</dd></div>
            <div><dt className="text-xs text-slate-500">Bultos en SolvedCargo</dt><dd className="font-bold">{item.packagesSent} / {item.packages}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-slate-500">Saldo pendiente (todo el historial)</dt>
              <dd className={"font-black " + (Number(item.balanceCents) > 0 ? "text-amber-800" : "text-emerald-700")}>{money(item.balanceCents)}</dd></div>
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => { setAgencyFilter(agencyFilter === item.storeId ? "" : item.storeId); setPage(0); }}>
              {agencyFilter === item.storeId ? "Ver todas" : "Ver sus facturas"}</button>
            <button type="button" className={button} onClick={() => setFeesFor(item)}><Settings2 size={16} aria-hidden="true" />Precios de esta agencia</button>
            <button type="button" className={button} onClick={() => setStatementFor(item)}><Receipt size={16} aria-hidden="true" />Estado de cuenta</button>
          </div>
        </article>)}
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white" aria-label="Facturas de las agencias">
      <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-4">
        <label className="text-xs font-bold text-slate-600">Agencia
          <select className={input} value={agencyFilter} onChange={e => { setAgencyFilter(e.target.value); setPage(0); }}>
            <option value="">Todas</option>
            {(agencies ?? []).map(item => <option key={item.storeId} value={item.storeId}>{item.name}</option>)}
          </select></label>
        <label className="text-xs font-bold text-slate-600">SolvedCargo
          <select className={input} value={status} onChange={e => { setStatus(e.target.value as typeof status); setPage(0); }}>
            <option value="pending">Pendientes de pasar</option>
            <option value="sent">Ya pasadas</option>
            <option value="">Todas</option>
          </select></label>
        <form className="flex min-w-[16rem] flex-1 items-end gap-2" onSubmit={e => { e.preventDefault(); setQuery(search.trim()); setPage(0); }}>
          <label className="flex-1 text-xs font-bold text-slate-600">Buscar
            <input className={input} value={search} onChange={e => setSearch(e.target.value)} placeholder="Cliente, destinatario, folio, código o HAWB" /></label>
          <button type="submit" className={button}><Search size={16} aria-hidden="true" />Buscar</button>
        </form>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[60rem] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-2">Agencia</th><th className="px-4 py-2">Folio</th><th className="px-4 py-2">Fecha</th>
              <th className="px-4 py-2">Cliente</th><th className="px-4 py-2">Destinatario</th><th className="px-4 py-2 text-right">Total</th>
              <th className="px-4 py-2 text-right">Parte de {parent.name}</th><th className="px-4 py-2 text-center">Bultos en SolvedCargo</th></tr>
          </thead>
          <tbody>
            {rows === null ? <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-500">Cargando…</td></tr>
              : rows.length === 0 ? <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-500">No hay facturas con estos filtros.</td></tr>
              : rows.map(row => <tr key={row.id} className="cursor-pointer border-t border-slate-100 hover:bg-sky-50/50" onClick={() => setOpenFolio(row.id)}>
                <td className="px-4 py-2 font-bold">{row.agencyName}</td>
                <td className="px-4 py-2 font-mono">{folioNumber(row.folio)}</td>
                <td className="px-4 py-2">{row.issuedOn}</td>
                <td className="px-4 py-2">{row.customerName}</td>
                <td className="px-4 py-2 text-slate-600">{row.recipients || "—"}</td>
                <td className="px-4 py-2 text-right">{money(row.totalCents)}</td>
                <td className="px-4 py-2 text-right font-bold text-emerald-700">{money(row.parentCents)}</td>
                <td className="px-4 py-2 text-center">
                  <span className={"rounded-full px-2 py-0.5 text-xs font-bold " + (row.packages > 0 && row.packagesSent === row.packages
                    ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800")}>{row.packagesSent} / {row.packages}</span>
                </td>
              </tr>)}
          </tbody>
        </table>
      </div>
      {total > PAGE && <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm">
        <span>{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} de {total}</span>
        <div className="flex gap-2">
          <button type="button" className={button} disabled={page === 0} onClick={() => setPage(value => value - 1)}>Anterior</button>
          <button type="button" className={button} disabled={(page + 1) * PAGE >= total} onClick={() => setPage(value => value + 1)}>Siguiente</button>
        </div>
      </div>}
    </section>

    {openFolio && <ChildFolioDialog parentId={parent.id} parentName={parent.name} folioId={openFolio}
      onClose={() => { setOpenFolio(null); refresh(); }} />}
    {feesFor && <AgencyOverridesDialog parent={parent} agency={feesFor} onClose={changed => { setFeesFor(null); if (changed) refresh(); }} />}
    {statementFor && <Dialog title={`Estado de cuenta · ${statementFor.name}`} onClose={() => { setStatementFor(null); refresh(); }}>
      <AgencyStatementView parentId={parent.id} childId={statementFor.storeId} />
    </Dialog>}
    {priceList && <PriceListDialog parent={parent} onClose={changed => { setPriceList(false); if (changed) refresh(); }} />}
  </main>;
}

// Bultos y libras (aéreo / marítimo) de las facturas de las agencias, con los filtros del panel.
type PackageStats = {
  folios: number; packages: number; weightLb: number;
  modes: { mode: string; folios: number; packages: number; weightLb: number; billedLb: number }[];
  agencies: { storeId: string; name: string; mode: string; folios: number; packages: number; weightLb: number }[];
};
const modeLabels: Record<string, string> = { sea: "Marítimo", air: "Aéreo", other: "Otros envíos" };
const pounds = (value: number) => new Intl.NumberFormat("es-US", { maximumFractionDigits: 2 }).format(Number(value) || 0) + " lb";

function ChildPackages({ parentId, childId, from, until, reload, agencyName }: {
  parentId: string; childId: string; from: string; until: string; reload: number; agencyName?: string;
}) {
  const [data, setData] = useState<PackageStats | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_child_package_statistics", { p_parent: parentId, p_child: childId || null, p_from: from || null, p_until: until || null })
      .then(({ data: value, error: cause }) => {
        if (!active) return;
        setError(cause?.message ?? "");
        setData(cause ? null : value as PackageStats);
      });
    return () => { active = false; };
  }, [parentId, childId, from, until, reload]);

  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (!data) return null;
  const showAgencies = !childId && new Set(data.agencies.map(item => item.storeId)).size > 1;
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4" aria-label="Bultos y libras de las agencias">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-lg font-black text-slate-950">Bultos y libras {agencyName ? `de ${agencyName}` : "de las agencias"}</h2>
        <p className="text-xs text-slate-500">Cada caja, batería o bicicleta cuenta como un bulto aparte; el embalaje y los aranceles no son bultos. Usa las fechas de arriba.</p>
      </div>
      <p className="text-sm font-bold text-slate-700">{data.packages} bultos · {pounds(data.weightLb)} · {data.folios} facturas</p>
    </div>
    {data.modes.length === 0 ? <p className="text-sm text-slate-500">No hay envíos en este período.</p> : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.modes.map(item => <div key={item.mode} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <p className="text-sm font-black text-slate-900">{modeLabels[item.mode] ?? item.mode}</p>
        <p className="mt-1 text-2xl font-black tabular-nums">{item.packages} bultos</p>
        <p className="text-lg font-bold tabular-nums text-slate-700">{pounds(item.weightLb)}</p>
        <p className="mt-1 text-xs text-slate-500">{item.folios} facturas{Number(item.billedLb) > 0 && Number(item.billedLb) !== Number(item.weightLb)
          ? ` · cobradas ${pounds(item.billedLb)} (el peso de los bultos no coincide)` : ""}</p>
      </div>)}
    </div>}
    {showAgencies && <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-slate-500">
          <tr><th className="py-2 pr-3">Agencia</th><th className="py-2 pr-3">Vía</th><th className="py-2 pr-3 text-right">Facturas</th>
            <th className="py-2 pr-3 text-right">Bultos</th><th className="py-2 text-right">Libras</th></tr>
        </thead>
        <tbody>
          {data.agencies.map(item => <tr key={item.storeId + item.mode} className="border-t border-slate-100">
            <td className="py-2 pr-3 font-semibold">{item.name}</td><td className="py-2 pr-3">{modeLabels[item.mode] ?? item.mode}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{item.folios}</td><td className="py-2 pr-3 text-right tabular-nums">{item.packages}</td>
            <td className="py-2 text-right tabular-nums">{pounds(item.weightLb)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </section>;
}

function Stat({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return <div className={"rounded-2xl border p-4 " + (highlight ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-white")}>
    <p className="text-xs font-bold text-slate-500">{label}</p>
    <p className={"mt-1 text-2xl font-black " + (highlight ? "text-emerald-800" : "text-slate-950")}>{value}</p>
  </div>;
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
    <div className="w-full max-w-5xl rounded-2xl bg-slate-50 shadow-2xl">
      <header className="flex items-center justify-between gap-3 rounded-t-2xl bg-white px-5 py-4">
        <h2 className="text-lg font-black text-slate-950">{title}</h2>
        <button type="button" className={button} onClick={onClose} aria-label="Cerrar"><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="space-y-4 p-4 sm:p-5">{children}</div>
    </div>
  </div>;
}

function ChildFolioDialog({ parentId, parentName, folioId, onClose }: { parentId: string; parentName: string; folioId: string; onClose: () => void }) {
  const [data, setData] = useState<ChildFolio | null>(null);
  const [packages, setPackages] = useState<FolioPackage[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_child_folio", { p_parent: parentId, p_folio: folioId }).then(({ data: value, error: cause }) => {
      if (!active) return;
      if (cause || !value) { setError(cause?.message || "No se pudo abrir la factura."); return; }
      const next = value as ChildFolio;
      setData(next);
      setPackages(next.packages ?? []);
    });
    return () => { active = false; };
  }, [parentId, folioId]);

  // El panel de Paquetes trabaja con el folio en el formato de Facturación.
  const invoice = useMemo(() => data ? ({
    id: data.folio.id, folio: data.folio.folio, is_test: false, revision: 0, customer_id: "", customer_name: data.folio.customerName,
    sender_contact: data.folio.senderContact, recipient_contacts: data.folio.recipientContacts ?? {},
    created_at: data.folio.createdAt, issued_on: data.folio.issuedOn, total_cents: data.folio.totalCents, lines: data.folio.lines ?? [],
    cancelled_at: data.folio.cancelledAt,
  } as Folio) : null, [data]);

  const title = data ? `${data.agency.name} · Folio ${folioNumber(data.folio.folio)}` : "Factura";
  return <Dialog title={title} onClose={onClose}>
    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    {!data || !invoice ? !error && <p className="text-sm text-slate-500">Cargando factura…</p> : <>
      <section className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-4">
        <div><p className="text-xs text-slate-500">Fecha</p><p className="font-bold">{data.folio.issuedOn}</p></div>
        <div><p className="text-xs text-slate-500">Cliente</p><p className="font-bold">{data.folio.customerName}</p></div>
        <div><p className="text-xs text-slate-500">Total de la agencia</p><p className="font-bold">{money(data.folio.totalCents)}</p></div>
        <div><p className="text-xs text-slate-500">Parte de {parentName}</p><p className="font-black text-emerald-700">{money(data.folio.parentCents)}</p></div>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white" aria-label="Renglones">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-2">Servicio</th><th className="px-4 py-2">Destino</th><th className="px-4 py-2">Proveedor</th>
              <th className="px-4 py-2 text-right">Cantidad</th><th className="px-4 py-2 text-right">Importe</th></tr>
          </thead>
          <tbody>
            {(data.folio.lines ?? []).map((line, index) => {
              const item = line as unknown as { description?: string; destination?: string; providerName?: string; units?: number; unit?: string; cents: number };
              return <tr key={index} className="border-t border-slate-100">
                <td className="px-4 py-2 font-semibold">{item.description || "—"}</td>
                <td className="px-4 py-2 text-slate-600">{item.destination || "—"}</td>
                <td className="px-4 py-2 text-slate-600">{item.providerName || "—"}</td>
                <td className="px-4 py-2 text-right">{item.units ?? "—"} {item.unit ?? ""}</td>
                <td className="px-4 py-2 text-right">{money(item.cents)}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </section>
      <FolioPackagesPanel storeId={data.folio.storeId} invoice={invoice} packages={packages} loading={false}
        editable={false} providerOnly onPackages={setPackages} printing={false} />
      <p className="text-xs text-slate-500">Solo lectura: los datos de la factura y de los bultos los corrige {data.agency.name}. Desde aquí se pasan los bultos a SolvedCargo y se guarda su HAWB.</p>
    </>}
  </Dialog>;
}
