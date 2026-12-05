"use client";

import { Network, RefreshCw, Search, Settings2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import FolioPackagesPanel from "@/components/admin/billing/FolioPackagesPanel";
import type { Folio } from "@/components/admin/shipping/LuxuryInvoicePreview";
import type { AccessStore } from "@/lib/admin/access";
import type { FolioPackage } from "@/lib/billing/package-labels";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";

// Agencias hijas: la tienda madre ve (solo lectura) las facturas de sus hijas, su parte de
// cada factura y pasa los bultos a su proveedor (SolvedCargo) con la extensión.

type AgencySummary = {
  storeId: string; name: string; slug: string; logoUrl: string | null; isActive: boolean; domain: string;
  defaultUnitCostUsd: number | null; folios: number; totalCents: number; paidCents: number; parentCents: number;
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
type FeeRate = {
  rateId: string; service: string; billingMode: string; scope: string; destination: string; transportMode: string | null;
  pricePerLb: number | null; fixedFee: number | null; isActive: boolean; parentCostUsd: number | null;
};
type Fees = { linked: boolean; canEdit?: boolean; parentName?: string; defaultUnitCostUsd?: number; rates?: FeeRate[] };

const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format((cents ?? 0) / 100);
const usd = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : new Intl.NumberFormat("es-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(value);
const folioNumber = (value: number) => "#" + String(value).padStart(6, "0");
const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const buttonDark = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white hover:bg-[#0b2a55] disabled:opacity-50";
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
      </div>
    </header>

    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Totales">
      <Stat label="Facturas" value={String(totals.folios)} />
      <Stat label="Facturado por las agencias" value={money(totals.totalCents)} />
      <Stat label={`Parte de ${parent.name}`} value={money(totals.parentCents)} highlight />
      <Stat label="Bultos sin pasar a SolvedCargo" value={String(totals.pending)} />
    </section>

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
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => { setAgencyFilter(agencyFilter === item.storeId ? "" : item.storeId); setPage(0); }}>
              {agencyFilter === item.storeId ? "Ver todas" : "Ver sus facturas"}</button>
            <button type="button" className={button} onClick={() => setFeesFor(item)}><Settings2 size={16} aria-hidden="true" />Tarifa de {parent.name}</button>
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
    {feesFor && <ParentFeesDialog agency={feesFor} parentName={parent.name} onClose={changed => { setFeesFor(null); if (changed) refresh(); }} />}
  </main>;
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

function ParentFeesDialog({ agency, parentName, onClose }: { agency: AgencySummary; parentName: string; onClose: (changed: boolean) => void }) {
  const [fees, setFees] = useState<Fees | null>(null);
  const [defaultCost, setDefaultCost] = useState("");
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.rpc("get_child_parent_fees", { p_child: agency.storeId }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      const value = data as Fees;
      setFees(value);
      setDefaultCost(value.defaultUnitCostUsd?.toString() ?? "0");
      setCosts(Object.fromEntries((value.rates ?? []).map(rate => [rate.rateId, rate.parentCostUsd?.toString() ?? ""])));
    });
    return () => { active = false; };
  }, [agency.storeId]);

  const canEdit = Boolean(fees?.canEdit);
  async function save() {
    if (!fees) return;
    const parse = (value: string) => value.trim() === "" ? null : Number(value.replace(",", "."));
    const def = parse(defaultCost);
    if (def === null || !Number.isFinite(def) || def < 0) return setError("La tarifa por defecto debe ser un número mayor o igual que cero.");
    const changed = (fees.rates ?? []).filter(rate => (costs[rate.rateId] ?? "") !== (rate.parentCostUsd?.toString() ?? ""));
    const items = [];
    for (const rate of changed) {
      const value = parse(costs[rate.rateId] ?? "");
      if (value === null || !Number.isFinite(value) || value < 0) return setError(`Revisa la tarifa de ${rate.service} · ${rate.destination}.`);
      items.push({ rateId: rate.rateId, costUsd: value });
    }
    setSaving(true);
    setError("");
    const { error: cause } = await supabase.rpc("set_child_parent_fees", { p_child: agency.storeId, p_default_unit_cost_usd: def, p_rates: items });
    setSaving(false);
    if (cause) return setError(cause.message);
    toast.success(`Tarifa de ${parentName} para ${agency.name} guardada.`);
    onClose(true);
  }

  return <Dialog title={`Tarifa de ${parentName} para ${agency.name}`} onClose={() => onClose(false)}>
    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    {!fees ? !error && <p className="text-sm text-slate-500">Cargando tarifas…</p> : !fees.linked ? <p>Esta agencia no está vinculada.</p> : <>
      <p className="text-sm text-slate-600">Lo que le toca a {parentName} por cada libra (o unidad) que factura {agency.name}. {agency.name} ve esta tarifa pero no la puede cambiar,
        y cada factura suya separa sola su parte y la de {parentName}.</p>
      <label className="block max-w-xs text-sm font-bold text-slate-700">Tarifa por defecto (USD por lb o unidad)
        <input className={input} inputMode="decimal" disabled={!canEdit} value={defaultCost} onChange={e => setDefaultCost(e.target.value)} />
        <span className="mt-1 block text-xs font-normal text-slate-500">Se aplica sola a las tarifas nuevas que cree la agencia.</span>
      </label>
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-2">Servicio</th><th className="px-4 py-2">Destino</th><th className="px-4 py-2 text-right">Precio de la agencia</th>
              <th className="px-4 py-2">Parte de {parentName} (USD)</th></tr>
          </thead>
          <tbody>
            {(fees.rates ?? []).length === 0 ? <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">La agencia todavía no tiene tarifas.</td></tr>
              : (fees.rates ?? []).map(rate => <tr key={rate.rateId} className="border-t border-slate-100">
                <td className="px-4 py-2 font-semibold">{rate.service}{!rate.isActive && <span className="ml-1 text-xs text-slate-400">(inactiva)</span>}</td>
                <td className="px-4 py-2 text-slate-600">{rate.destination}{rate.transportMode ? ` · ${rate.transportMode}` : ""}</td>
                <td className="px-4 py-2 text-right">{rate.billingMode === "fixed" ? `${usd(rate.fixedFee)} / unidad` : `${usd(rate.pricePerLb)} / lb`}</td>
                <td className="px-4 py-2"><input className={input} inputMode="decimal" disabled={!canEdit} value={costs[rate.rateId] ?? ""}
                  onChange={e => setCosts(current => ({ ...current, [rate.rateId]: e.target.value }))} aria-label={`Parte de ${parentName} para ${rate.service} ${rate.destination}`} /></td>
              </tr>)}
          </tbody>
        </table>
      </section>
      {!canEdit && <p className="text-xs text-slate-500">Solo el dueño o un administrador de {parentName} puede cambiar esta tarifa.</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={button} onClick={() => onClose(false)}>Cerrar</button>
        {canEdit && <button type="button" className={buttonDark} disabled={saving} onClick={() => void save()}>{saving ? "Guardando…" : "Guardar tarifa"}</button>}
      </div>
    </>}
  </Dialog>;
}
