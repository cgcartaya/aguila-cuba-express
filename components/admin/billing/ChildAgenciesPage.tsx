"use client";

import { Network, Plane, Receipt, RefreshCw, Search, Send, Settings2, Ship, Tags, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import FolioPackagesPanel from "@/components/admin/billing/FolioPackagesPanel";
import { AgencyOverridesDialog, PriceListDialog } from "@/components/admin/billing/AgencyPrices";
import { AgencyStatementView } from "@/components/admin/billing/AgencyStatement";
import type { Folio } from "@/components/admin/shipping/LuxuryInvoicePreview";
import type { AccessStore } from "@/lib/admin/access";
import type { FolioPackage } from "@/lib/billing/package-labels";
import { supabase } from "@/lib/supabase";
import AdminPageHeader, { AdminHeaderStat, AdminHeaderStats } from "@/components/admin/ui/AdminPageHeader";

// Agencias hijas: la tienda madre ve (solo lectura) las facturas de sus hijas, su parte de
// cada factura y pasa los bultos a su proveedor (SolvedCargo) con la extensión.

type AgencySummary = {
  storeId: string; name: string; slug: string; logoUrl: string | null; isActive: boolean; linked: boolean; domain: string;
  defaultUnitCostUsd: number | null; balanceCents: number; folios: number; totalCents: number; paidCents: number; parentCents: number;
  packages: number; packagesSent: number;
  customerCollectedCents: number; agencyPaidCents: number; closingCents: number;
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
const primaryButton = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-3 text-sm font-bold text-white hover:bg-slate-800";
const PAGE = 50;
const AGENCY_PAGE = 10;
const normalizeSearch = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es").trim();

export default function ChildAgenciesPage() {
  return <BillingGate unavailable="Agencias hijas no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <ChildAgencies key={agency.id} parent={agency} />}
  </BillingGate>;
}

function ChildAgencies({ parent }: { parent: AccessStore }) {
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [agencies, setAgencies] = useState<AgencySummary[] | null>(null);
  const [agencySearch, setAgencySearch] = useState("");
  const [agencyPage, setAgencyPage] = useState(0);
  const invoiceHeading = useRef<HTMLHeadingElement>(null);
  const [agencyFilter, setAgencyFilter] = useState("");
  const [status, setStatus] = useState<"" | "pending" | "sent" | "no_packages">("");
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
      if (cause) { setError(cause.message); setRows([]); setTotal(0); return; }
      const value = data as { total: number; rows: FolioRow[] };
      setRows(value.rows ?? []);
      setTotal(value.total ?? 0);
    });
    return () => { active = false; };
  }, [parent.id, agencyFilter, from, until, status, query, page, reload]);

  const totals = useMemo(() => (agencies ?? [])
    .filter(item => !agencyFilter || item.storeId === agencyFilter)
    .reduce((acc, item) => ({
      folios: acc.folios + Number(item.folios),
      totalCents: acc.totalCents + Number(item.totalCents),
      parentCents: acc.parentCents + Number(item.parentCents),
      pending: acc.pending + Number(item.packages) - Number(item.packagesSent),
      collected: acc.collected + Number(item.customerCollectedCents),
      paid: acc.paid + Number(item.agencyPaidCents),
      closing: acc.closing + Number(item.closingCents),
    }), { folios: 0, totalCents: 0, parentCents: 0, pending: 0, collected: 0, paid: 0, closing: 0 }), [agencies, agencyFilter]);

  const refresh = () => { setRows(null); setReload(value => value + 1); };

  const agencyTerm = normalizeSearch(agencySearch);
  const matchingAgencies = (agencies ?? []).filter(item =>
    (!agencyFilter || item.storeId === agencyFilter) && [item.name, item.domain, item.slug].some(value => normalizeSearch(value ?? "").includes(agencyTerm)));
  const visibleAgencyPage = Math.min(agencyPage, Math.max(0, Math.ceil(matchingAgencies.length / AGENCY_PAGE) - 1));
  const agencyOffset = visibleAgencyPage * AGENCY_PAGE;
  const activeAgency = agencies?.find(item => item.storeId === agencyFilter);
  const agencyColumns = [
    { label: "Facturas", value: (item: AgencySummary) => item.folios },
    { label: "Facturado", value: (item: AgencySummary) => money(item.totalCents) },
    { label: `Parte de ${parent.name}`, value: (item: AgencySummary) => money(item.parentCents), tone: "text-emerald-800" },
    { label: "Bultos en SolvedCargo", value: (item: AgencySummary) => `${item.packagesSent} de ${item.packages}` },
    { label: "Saldo pendiente", detail: "Todo el historial", value: (item: AgencySummary) => money(item.balanceCents), tone: "text-amber-900" },
  ];

  const agencyActions = (item: AgencySummary) => <div className="flex flex-wrap gap-2">
    <button type="button" className={primaryButton} onClick={() => {
      if (agencyFilter !== item.storeId || page !== 0) setRows(null);
      setAgencyFilter(item.storeId);
      setPage(0);
      invoiceHeading.current?.focus({ preventScroll: true });
      invoiceHeading.current?.scrollIntoView({ block: "start" });
    }}>Ver sus facturas</button>
    {item.linked && <button type="button" className={button} onClick={() => setFeesFor(item)}><Settings2 size={16} aria-hidden="true" />Precios</button>}
    <button type="button" className={button} onClick={() => setStatementFor(item)}><Receipt size={16} aria-hidden="true" />Estado de cuenta</button>
  </div>;

  const agencyIdentity = (item: AgencySummary) => <div className="flex min-w-0 items-center gap-3">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {item.logoUrl && <img src={item.logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-contain" />}
    <div className="min-w-0">
      <p className="break-words font-black text-slate-950">{item.name}</p>
      <p className="break-all text-xs font-normal text-slate-600">{item.domain}{!item.isActive && " · Inactiva"}{!item.linked && " · Vínculo finalizado"}</p>
    </div>
  </div>;

  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" icon={Network} title="Agencias hijas"
      description="Facturas, bultos y saldos de tus agencias."
      actions={<button type="button" className={button} onClick={() => setPriceList(true)}><Tags size={16} aria-hidden="true" />Precios para agencias</button>}
      stats={<AdminHeaderStats>
        <AdminHeaderStat label="Facturas del período" value={agencies ? String(totals.folios) : "—"} />
        <AdminHeaderStat label="Facturado por las agencias" value={agencies ? money(totals.totalCents) : "—"} />
        <AdminHeaderStat label="Cobrado a clientes" value={agencies ? money(totals.collected) : "—"} />
        <AdminHeaderStat label="Abonos de agencias" value={agencies ? money(totals.paid) : "—"} />
        <AdminHeaderStat label="Saldo al corte" value={agencies ? money(totals.closing) : "—"} />
        <AdminHeaderStat label={`Parte de ${parent.name}`} value={agencies ? money(totals.parentCents) : "—"} tone="success" />
        <AdminHeaderStat label="Bultos por pasar a SolvedCargo" value={agencies ? String(totals.pending) : "—"} tone="warning" />
      </AdminHeaderStats>} />
    <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <label className="text-xs font-bold text-slate-600">Agencia
            <select className={input} value={agencyFilter} onChange={e => { if (agencyFilter !== e.target.value || page !== 0) setRows(null); setAgencyFilter(e.target.value); setPage(0); }}>
              <option value="">Todas</option>
              {(agencies ?? []).map(item => <option key={item.storeId} value={item.storeId}>{item.name}</option>)}
            </select></label>
      <label className="text-xs font-bold text-slate-600">Desde<input type="date" className={input} value={from} max={until || undefined} onChange={e => { setFrom(e.target.value); setPage(0); }} /></label>
      <label className="text-xs font-bold text-slate-600">Hasta<input type="date" className={input} value={until} min={from || undefined} onChange={e => { setUntil(e.target.value); setPage(0); }} /></label>
      <button type="button" className={primaryButton} onClick={refresh}><RefreshCw size={16} aria-hidden="true" />Actualizar</button>
    </div>

    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}

    <ChildPackages parentId={parent.id} childId={agencyFilter} from={from} until={until} reload={reload}
      agencyName={agencies?.find(item => item.storeId === agencyFilter)?.name} />

    <section aria-labelledby="agency-summary-title" className="space-y-3">
      <h2 id="agency-summary-title" className="text-lg font-black text-slate-950">Resumen por agencia</h2>
      {agencies === null ? <p role="status" className="text-sm text-slate-600">Cargando agencias…</p>
        : agencies.length === 0 ? <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No hay agencias para mostrar.</p>
        : agencies.length === 1 ? <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="grid gap-4 xl:grid-cols-[minmax(10rem,1fr)_3fr]">
            {agencyIdentity(agencies[0])}
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {agencyColumns.map(column => <div key={column.label}>
                <dt className="text-xs font-semibold text-slate-600">
                  {column.label}{column.detail && <span className="block font-normal">{column.detail}</span>}
                </dt>
                <dd className={`text-lg font-black tabular-nums ${column.tone ?? "text-slate-950"}`}>{column.value(agencies[0])}</dd>
              </div>)}
            </dl>
          </div>
          {agencyActions(agencies[0])}
        </article> : <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-4">
            <label className="block max-w-sm text-xs font-bold text-slate-700">Buscar agencia
              <input type="search" className={input} value={agencySearch} placeholder="Nombre o dominio" onChange={e => {
                setAgencySearch(e.target.value);
                setAgencyPage(0);
              }} />
            </label>
          </div>
          {matchingAgencies.length ? <div className="overflow-x-auto" role="region" aria-label="Resumen de agencias" tabIndex={0}>
            <table className="w-full min-w-[56rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-700"><tr>
                <th scope="col" className="px-4 py-3">Agencia</th>
                {agencyColumns.map(column => <th key={column.label} scope="col" className="px-3 py-3 text-right">
                  {column.label}{column.detail && <span className="block font-normal">{column.detail}</span>}
                </th>)}
                <th scope="col" className="px-4 py-3">Acciones</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {matchingAgencies.slice(agencyOffset, agencyOffset + AGENCY_PAGE).map(item => <tr key={item.storeId}
                  className={agencyFilter === item.storeId ? "bg-sky-50" : "hover:bg-slate-50"}>
                  <th scope="row" className="min-w-40 px-4 py-3">{agencyIdentity(item)}</th>
                  {agencyColumns.map(column => <td key={column.label}
                    className={`whitespace-nowrap px-3 py-3 text-right font-bold tabular-nums ${column.tone ?? "text-slate-900"}`}>{column.value(item)}</td>)}
                  <td className="min-w-64 px-4 py-3">{agencyActions(item)}</td>
                </tr>)}
              </tbody>
            </table>
          </div> : <p role="status" className="p-5 text-sm text-slate-600">No hay agencias que coincidan con la búsqueda.</p>}
          {matchingAgencies.length > AGENCY_PAGE && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm">
            <span>{agencyOffset + 1}–{Math.min(agencyOffset + AGENCY_PAGE, matchingAgencies.length)} de {matchingAgencies.length} agencias</span>
            <div className="flex gap-2">
              <button type="button" className={button} disabled={visibleAgencyPage === 0} onClick={() => setAgencyPage(visibleAgencyPage - 1)}>Anterior</button>
              <button type="button" className={button} disabled={agencyOffset + AGENCY_PAGE >= matchingAgencies.length} onClick={() => setAgencyPage(visibleAgencyPage + 1)}>Siguiente</button>
            </div>
          </div>}
        </div>}
    </section>

    <section aria-labelledby="child-invoices-title" className="space-y-3">
      <h2 id="child-invoices-title" ref={invoiceHeading} tabIndex={-1} className="scroll-mt-24 text-lg font-black text-slate-950">
        {activeAgency ? `Facturas de ${activeAgency.name}` : "Facturas de agencias hijas"}
      </h2>
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-4">
          <label className="text-xs font-bold text-slate-600">SolvedCargo
            <select className={input} value={status} onChange={e => { setStatus(e.target.value as typeof status); setPage(0); }}>
              <option value="pending">Pendientes de pasar</option>
              <option value="sent">Ya pasadas</option>
              <option value="no_packages">Sin bultos</option>
              <option value="">Todas</option>
            </select></label>
          <form className="flex min-w-0 basis-full items-end gap-2 sm:flex-1" onSubmit={e => { e.preventDefault(); setQuery(search.trim()); setPage(0); }}>
            <label className="min-w-0 flex-1 text-xs font-bold text-slate-600">Buscar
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
                : rows.map(row => <tr key={row.id} className="border-t border-slate-100 hover:bg-sky-50/50">
                  <td className="px-4 py-2 font-bold">{row.agencyName}</td>
                  <td className="px-4 py-2">
                    <button type="button" className="min-h-10 font-mono font-bold text-sky-900 underline-offset-4 hover:underline"
                      onClick={() => setOpenFolio(row.id)} aria-label={`Ver folio ${folioNumber(row.folio)} de ${row.agencyName}`}>{folioNumber(row.folio)}</button>
                  </td>
                  <td className="px-4 py-2">{row.issuedOn}</td>
                  <td className="px-4 py-2">{row.customerName}</td>
                  <td className="px-4 py-2 text-slate-600">{row.recipients || "—"}</td>
                  <td className="px-4 py-2 text-right">{money(row.totalCents)}</td>
                  <td className="px-4 py-2 text-right font-bold text-emerald-700">{money(row.parentCents)}</td>
                  <td className="px-4 py-2 text-center">
                    {row.packages > row.packagesSent ? <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">
                      {row.packages - row.packagesSent} por pasar
                    </span> : <span className="whitespace-nowrap text-xs font-semibold text-slate-600">
                      {row.packages ? `${row.packagesSent} enviados` : "Sin bultos"}
                    </span>}
                    {row.packages > 0 && <button type="button"
                      className={button + " mx-auto mt-1 flex whitespace-nowrap"}
                      aria-label={`SolvedCargo · Folio ${folioNumber(row.folio)} de ${row.agencyName}`}
                      onClick={() => setOpenFolio(row.id)}>
                      <Send size={14} aria-hidden="true" />SolvedCargo
                    </button>}
                  </td>
                </tr>)}
            </tbody>
          </table>
        </div>
        {rows !== null && total > PAGE && <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm">
          <span>{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} de {total}</span>
          <div className="flex gap-2">
            <button type="button" className={button} disabled={page === 0} onClick={() => setPage(value => value - 1)}>Anterior</button>
            <button type="button" className={button} disabled={(page + 1) * PAGE >= total} onClick={() => setPage(value => value + 1)}>Siguiente</button>
          </div>
        </div>}
      </div>
    </section>

    {openFolio && <ChildFolioDialog parentId={parent.id} parentName={parent.name} folioId={openFolio}
      onClose={() => { setOpenFolio(null); refresh(); }} />}
    {feesFor && <AgencyOverridesDialog parent={parent} agency={feesFor} onClose={changed => { setFeesFor(null); if (changed) refresh(); }} />}
    {statementFor && <Dialog title={`Estado de cuenta · ${statementFor.name}`} onClose={() => { setStatementFor(null); refresh(); }}>
      <AgencyStatementView parentId={parent.id} childId={statementFor.storeId} initialFrom={from} initialUntil={until} onChanged={refresh} onFolio={id => { setStatementFor(null); setOpenFolio(id); }} />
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
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Bultos y libras de las agencias">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-lg font-black text-slate-950">Bultos y libras {agencyName ? `de ${agencyName}` : "del período"}</h2>
        <p className="text-xs text-slate-500">Cada caja, batería o bicicleta cuenta como un bulto aparte; el embalaje y los aranceles no son bultos. Usa las fechas de arriba.</p>
      </div>
    </div>
    {data.modes.length === 0 ? <p className="text-sm text-slate-500">No hay envíos en este período.</p> : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.modes.map(item => <div key={item.mode} className="rounded-2xl border border-sky-100 bg-sky-50 p-4">
        <p className="flex items-center gap-2 text-sm font-black text-slate-900">
          {item.mode === "air" && <Plane size={18} aria-hidden="true" />}
          {item.mode === "sea" && <Ship size={18} aria-hidden="true" />}
          {modeLabels[item.mode] ?? item.mode}
        </p>
        <p className="mt-1 text-2xl font-black tabular-nums">{item.packages} bultos</p>
        <p className="text-lg font-bold tabular-nums text-slate-700">{pounds(item.weightLb)}</p>
        <p className="mt-1 text-xs text-slate-500">{item.folios} facturas{Number(item.billedLb) > 0 && Number(item.billedLb) !== Number(item.weightLb)
          ? ` · cobradas ${pounds(item.billedLb)} (el peso de los bultos no coincide)` : ""}</p>
      </div>)}
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <p className="text-sm font-black text-slate-900">Total</p>
        <p className="mt-1 text-2xl font-black tabular-nums">{data.packages} bultos</p>
        <p className="text-lg font-bold tabular-nums text-slate-700">{pounds(data.weightLb)}</p>
        <p className="mt-1 text-xs text-slate-600">{data.folios} facturas</p>
      </div>
    </div>}
    {showAgencies && <details>
      <summary className="cursor-pointer py-2 text-sm font-bold text-sky-900">Desglose de bultos por agencia</summary>
      <div className="overflow-x-auto">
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
      </div>
    </details>}
  </section>;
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
      <FolioPackagesPanel storeId={data.folio.storeId} invoice={invoice} packages={packages} loading={false}
        editable={false} providerOnly onPackages={setPackages} printing={false} />
      <p className="text-xs text-slate-500">Los datos de la factura y de los bultos los corrige {data.agency.name}.</p>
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
    </>}
  </Dialog>;
}
