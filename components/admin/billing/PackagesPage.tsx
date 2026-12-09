"use client";

import { Ban, PackageCheck, PackageOpen, Printer, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import AdminPageHeader, { AdminHeaderStat, AdminHeaderStats, adminHeaderButton, adminHeaderPrimaryButton } from "@/components/admin/ui/AdminPageHeader";
import type { AccessStore } from "@/lib/admin/access";
import { supabase } from "@/lib/supabase";

// Facturación → Bultos: de qué factura, cliente y destinatario es cada bulto, cuáles siguen en el
// almacén y las salidas por lote (con manifiesto). Dar salida no quita el bulto de los generados del mes.

type Row = {
  id: string; store_id: string; agency_name: string; folio_id: string; folio: number; issued_on: string;
  customer_name: string | null; recipient_name: string | null; municipality: string | null; province: string | null;
  service: string; mode: "air" | "sea" | "other"; code: string; piece_number: number; piece_count: number;
  weight_lb: number | null; contents: string | null; provider_hawb: string | null;
  dispatch_number: number | null; dispatched_on: string | null; delivered_to: string | null;
};
type List = {
  isParent: boolean; total: number; rows: Row[];
  totals: { generated: number; generatedLb: number; inStore: number; inStoreLb: number; dispatched: number };
};
type Dispatch = {
  id: string; number: number; dispatchedOn: string; deliveredTo: string; notes: string | null;
  voidedAt: string | null; voidReason: string | null; count: number; weightLb: number;
};
type Manifest = Dispatch & { storeName: string; createdBy: string | null; packages: Omit<Row, "dispatch_number" | "dispatched_on" | "delivered_to">[] };
type Status = "in_store" | "dispatched" | "all";

const PAGE = 100;
const input = "min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm";
const modeLabel = { air: "Aéreo", sea: "Marítimo", other: "Otro" } as const;
const pounds = (value: number | null | undefined) => `${Number(value ?? 0).toLocaleString("es", { maximumFractionDigits: 2 })} lb`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const monthStart = () => today().slice(0, 8) + "01";
const shortDate = (value: string | null) => value ? new Date(value + "T12:00:00").toLocaleDateString("es", { day: "numeric", month: "short" }) : "—";
const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>'"]/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#039;", '"': "&quot;" })[character] || character);

export default function PackagesPage() {
  return <BillingGate unavailable="Bultos no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <Packages key={agency.id} store={agency} />}
  </BillingGate>;
}

function Packages({ store }: { store: AccessStore }) {
  const [from, setFrom] = useState(monthStart);
  const [until, setUntil] = useState(today);
  const [status, setStatus] = useState<Status>("in_store");
  const [mode, setMode] = useState("");
  const [agency, setAgency] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [list, setList] = useState<List | null>(null);
  const [dispatches, setDispatches] = useState<Dispatch[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [agencies, setAgencies] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    void Promise.all([
      supabase.rpc("list_billing_packages", {
        p_store: store.id, p_from: from || null, p_until: until || null, p_status: status === "all" ? null : status,
        p_mode: mode || null, p_agency: agency || null, p_search: query || null, p_limit: PAGE, p_offset: page * PAGE,
      }),
      supabase.rpc("list_billing_package_dispatches", { p_store: store.id, p_from: from || null, p_until: until || null }),
    ]).then(([rows, batches]) => {
      if (!active) return;
      setError(rows.error?.message || batches.error?.message || "");
      const data = rows.error ? null : rows.data as List;
      if (data?.rows.length) setAgencies(current => ({ ...current, ...Object.fromEntries(data.rows.map(row => [row.store_id, row.agency_name])) }));
      setList(data);
      setDispatches(batches.error ? [] : batches.data as Dispatch[]);
    }, () => { if (active) setError("No se pudieron cargar los bultos."); });
    return () => { active = false; };
  }, [store.id, from, until, status, mode, agency, query, page, version]);

  const refresh = useCallback(() => { setSelected(new Set()); setVersion(value => value + 1); }, []);
  const rows = useMemo(() => list?.rows ?? [], [list]);
  const selectable = rows.filter(row => !row.dispatch_number);
  const picked = rows.filter(row => selected.has(row.id));
  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allPicked = selectable.length > 0 && selectable.every(row => selected.has(row.id));

  async function printDispatch(id: string) {
    const { data, error: cause } = await supabase.rpc("get_billing_package_dispatch", { p_store: store.id, p_dispatch: id });
    if (cause || !data) { setError(cause?.message || "No se pudo abrir el manifiesto."); return; }
    printManifest(data as Manifest);
  }

  async function voidDispatch(batch: Dispatch) {
    const reason = window.prompt(`Motivo para anular la salida #${batch.number}. Sus ${batch.count} bultos vuelven al almacén.`);
    if (!reason?.trim()) return;
    const { error: cause } = await supabase.rpc("void_billing_package_dispatch", { p_store: store.id, p_dispatch: batch.id, p_reason: reason.trim() });
    if (cause) setError(cause.message); else refresh();
  }

  const totals = list?.totals;
  return <main className="mx-auto max-w-7xl space-y-5 p-4 pb-28 sm:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" icon={PackageOpen} title="Bultos"
      description="De qué factura, cliente y destinatario es cada bulto. Dar salida los saca del almacén; siguen contando como generados en su mes."
      actions={<button type="button" className={adminHeaderButton} onClick={refresh}><RefreshCw size={16} aria-hidden="true" />Actualizar</button>}
      stats={<AdminHeaderStats>
        <AdminHeaderStat label="Generados en el período" value={totals ? `${totals.generated} · ${pounds(totals.generatedLb)}` : "—"} />
        <AdminHeaderStat label="En almacén ahora" value={totals ? `${totals.inStore} · ${pounds(totals.inStoreLb)}` : "—"} tone="warning" />
        <AdminHeaderStat label="Con salida en el período" value={totals ? String(totals.dispatched) : "—"} tone="success" />
        <AdminHeaderStat label="Salidas en el período" value={dispatches ? String(dispatches.filter(item => !item.voidedAt).length) : "—"} />
      </AdminHeaderStats>} />

    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4" aria-label="Filtros">
      <div role="tablist" aria-label="Estado" className="flex flex-wrap gap-2">
        {([["in_store", "En almacén"], ["dispatched", "Con salida"], ["all", "Todos"]] as const).map(([value, label]) =>
          <button key={value} type="button" role="tab" aria-selected={status === value}
            className={"min-h-11 rounded-xl px-4 text-sm font-bold " + (status === value ? "bg-[#061b3a] text-white" : "border border-slate-300 text-slate-700 hover:bg-slate-50")}
            onClick={() => { setStatus(value); setPage(0); setSelected(new Set()); }}>{label}</button>)}
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); setPage(0); setQuery(search.trim()); }}>
        <label className="text-xs font-bold text-slate-600">Desde<input type="date" className={input + " mt-1 block"} value={from} max={until || undefined}
          onChange={event => { setFrom(event.target.value); setPage(0); }} /></label>
        <label className="text-xs font-bold text-slate-600">Hasta<input type="date" className={input + " mt-1 block"} value={until} min={from || undefined}
          onChange={event => { setUntil(event.target.value); setPage(0); }} /></label>
        <label className="text-xs font-bold text-slate-600">Vía<select className={input + " mt-1 block"} value={mode} onChange={event => { setMode(event.target.value); setPage(0); }}>
          <option value="">Todas</option><option value="sea">Marítimo</option><option value="air">Aéreo</option><option value="other">Otro</option>
        </select></label>
        {list?.isParent && <label className="text-xs font-bold text-slate-600">Agencia<select className={input + " mt-1 block"} value={agency}
          onChange={event => { setAgency(event.target.value); setPage(0); }}>
          <option value="">Todas</option>
          {Object.entries(agencies).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        <label className="min-w-56 flex-1 text-xs font-bold text-slate-600">Buscar
          <input className={input + " mt-1 block w-full"} value={search} onChange={event => setSearch(event.target.value)}
            placeholder="Código, folio, cliente, destinatario, municipio o HAWB" /></label>
        <button className={adminHeaderButton}><Search size={16} aria-hidden="true" />Buscar</button>
      </form>
      {status === "in_store" && <p className="text-xs text-slate-500">En almacén se ven todos los bultos pendientes, sin importar su fecha.</p>}
    </section>

    {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}

    {selected.size > 0 && <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-300 bg-white p-3 shadow-md">
      <p className="text-sm font-bold text-slate-800">{picked.length} {picked.length === 1 ? "bulto" : "bultos"} · {pounds(picked.reduce((sum, row) => sum + Number(row.weight_lb ?? 0), 0))}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={adminHeaderButton} onClick={() => setSelected(new Set())}>Quitar selección</button>
        <button type="button" className={adminHeaderPrimaryButton} onClick={() => setDispatching(true)}><PackageCheck size={16} aria-hidden="true" />Dar salida</button>
      </div>
    </div>}

    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-labelledby="packages-title">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <h2 id="packages-title" className="text-lg font-black text-slate-900">
          {status === "in_store" ? "En almacén" : status === "dispatched" ? "Con salida" : "Todos los bultos"}
          {list && <span className="ml-2 text-sm font-semibold text-slate-500">{list.total}</span>}</h2>
      </div>
      {!list ? <p role="status" className="p-4 text-sm text-slate-600">Cargando bultos…</p>
        : rows.length === 0 ? <p className="p-4 text-sm text-slate-600">No hay bultos con estos filtros.</p>
        : <div className="overflow-x-auto">
          <table className="w-full min-w-[64rem] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600"><tr>
              <th scope="col" className="px-3 py-2">{selectable.length > 0 && <input type="checkbox" aria-label="Elegir todos los bultos en almacén de esta página"
                checked={allPicked} onChange={() => setSelected(allPicked ? new Set() : new Set(selectable.map(row => row.id)))} className="h-5 w-5" />}</th>
              <th scope="col" className="px-3 py-2">Bulto</th>
              <th scope="col" className="px-3 py-2">Factura</th>
              {list.isParent && <th scope="col" className="px-3 py-2">Agencia</th>}
              <th scope="col" className="px-3 py-2">Cliente</th>
              <th scope="col" className="px-3 py-2">Destinatario</th>
              <th scope="col" className="px-3 py-2">Vía</th>
              <th scope="col" className="px-3 py-2 text-right">Peso</th>
              <th scope="col" className="px-3 py-2">Contenido</th>
              <th scope="col" className="px-3 py-2">HAWB</th>
              <th scope="col" className="px-3 py-2">Salida</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">{rows.map(row => <tr key={row.id} className={selected.has(row.id) ? "bg-sky-50" : undefined}>
              <td className="px-3 py-2">{!row.dispatch_number && <input type="checkbox" aria-label={`Elegir ${row.code}`} checked={selected.has(row.id)}
                onChange={() => toggle(row.id)} className="h-5 w-5" />}</td>
              <td className="px-3 py-2"><p className="font-mono text-xs font-bold">{row.code}</p>
                {row.piece_count > 1 && <p className="text-xs text-slate-500">Pieza {row.piece_number} de {row.piece_count}</p>}</td>
              <td className="px-3 py-2"><p className="font-bold">#{String(row.folio).padStart(6, "0")}</p><p className="text-xs text-slate-500">{shortDate(row.issued_on)}</p></td>
              {list.isParent && <td className="px-3 py-2">{row.agency_name}</td>}
              <td className="px-3 py-2">{row.customer_name || "—"}</td>
              <td className="px-3 py-2"><p>{row.recipient_name || "—"}</p>
                <p className="text-xs text-slate-500">{[row.municipality, row.province].filter(Boolean).join(", ")}</p></td>
              <td className="px-3 py-2"><p>{modeLabel[row.mode] ?? row.mode}</p><p className="text-xs text-slate-500">{row.service}</p></td>
              <td className="px-3 py-2 text-right tabular-nums">{row.weight_lb ? pounds(row.weight_lb) : "Peso sin registrar"}</td>
              <td className="max-w-48 px-3 py-2 text-xs text-slate-600"><span className="line-clamp-2 whitespace-pre-line">{row.contents || "—"}</span></td>
              <td className="px-3 py-2 font-mono text-xs">{row.provider_hawb || <span className="text-slate-500" style={{ fontFamily: "var(--font-inter), sans-serif" }}>Sin pasar</span>}</td>
              <td className="px-3 py-2">{row.dispatch_number
                ? <><p className="font-bold">#{row.dispatch_number}</p><p className="text-xs text-slate-500">{shortDate(row.dispatched_on)} · {row.delivered_to}</p></>
                : <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">En almacén</span>}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      {list && list.total > PAGE && <nav aria-label="Páginas de bultos" className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm">
        <span>{page * PAGE + 1}–{Math.min(list.total, (page + 1) * PAGE)} de {list.total}</span>
        <span className="flex gap-2">
          <button type="button" className={adminHeaderButton} disabled={page === 0} onClick={() => setPage(value => value - 1)}>Anterior</button>
          <button type="button" className={adminHeaderButton} disabled={(page + 1) * PAGE >= list.total} onClick={() => setPage(value => value + 1)}>Siguiente</button>
        </span>
      </nav>}
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-labelledby="dispatches-title">
      <h2 id="dispatches-title" className="text-lg font-black text-slate-900">Salidas del período</h2>
      {!dispatches ? <p role="status" className="mt-2 text-sm text-slate-600">Cargando salidas…</p>
        : dispatches.length === 0 ? <p className="mt-2 text-sm text-slate-600">Todavía no hay salidas en este período. Elige bultos en almacén y pulsa “Dar salida”.</p>
        : <ul className="mt-3 divide-y divide-slate-100">{dispatches.map(batch => <li key={batch.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div>
            <p className={"font-bold " + (batch.voidedAt ? "text-slate-400 line-through" : "text-slate-900")}>
              Salida #{batch.number} · {shortDate(batch.dispatchedOn)} · {batch.deliveredTo}</p>
            <p className="text-sm text-slate-600">{batch.count} {batch.count === 1 ? "bulto" : "bultos"} · {pounds(batch.weightLb)}{batch.notes ? ` · ${batch.notes}` : ""}</p>
            {batch.voidedAt && <p className="text-xs font-semibold text-red-700">Anulada: {batch.voidReason}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={adminHeaderButton} onClick={() => void printDispatch(batch.id)}><Printer size={16} aria-hidden="true" />Manifiesto</button>
            {!batch.voidedAt && <button type="button" className={adminHeaderButton} onClick={() => void voidDispatch(batch)}><Ban size={16} aria-hidden="true" />Anular</button>}
          </div>
        </li>)}</ul>}
    </section>

    {dispatching && <DispatchDialog storeId={store.id} packages={picked} onClose={() => setDispatching(false)}
      onDone={manifest => { setDispatching(false); refresh(); printManifest(manifest); }} />}
  </main>;
}

function DispatchDialog({ storeId, packages, onClose, onDone }: {
  storeId: string; packages: Row[]; onClose: () => void; onDone: (manifest: Manifest) => void;
}) {
  const [on, setOn] = useState(today);
  const [to, setTo] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    requestId.current ??= crypto.randomUUID();
    const { data, error: cause } = await supabase.rpc("create_billing_package_dispatch", {
      p_store: storeId, p_id: requestId.current, p_packages: packages.map(row => row.id),
      p_on: on, p_delivered_to: to.trim(), p_notes: notes.trim() || null,
    });
    setBusy(false);
    if (cause) { setError(cause.message); return; }
    onDone(data as Manifest);
  }

  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="dispatch-title">
    <form className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-xl" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="flex items-start justify-between gap-3">
        <div><h2 id="dispatch-title" className="text-xl font-black text-slate-900">Dar salida</h2>
          <p className="text-sm text-slate-600">{packages.length} {packages.length === 1 ? "bulto" : "bultos"} · {pounds(packages.reduce((sum, row) => sum + Number(row.weight_lb ?? 0), 0))}. Al guardar se abre el manifiesto para imprimir.</p></div>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Cerrar" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
      </div>
      <label className="block text-sm font-bold text-slate-700">Fecha de salida
        <input type="date" required className={input + " mt-1 block w-full"} value={on} max={today()} onChange={event => setOn(event.target.value)} /></label>
      <label className="block text-sm font-bold text-slate-700">Entregados a
        <input required maxLength={120} className={input + " mt-1 block w-full"} value={to} onChange={event => setTo(event.target.value)}
          placeholder="Ej.: almacén del proveedor, chofer, contenedor" /></label>
      <label className="block text-sm font-bold text-slate-700">Notas (opcional)
        <textarea maxLength={500} rows={2} className="mt-1 block w-full rounded-xl border border-slate-300 p-3 text-sm" value={notes} onChange={event => setNotes(event.target.value)} /></label>
      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={adminHeaderButton} onClick={onClose} disabled={busy}>Cancelar</button>
        <button className={adminHeaderPrimaryButton} disabled={busy || !to.trim()}><PackageCheck size={16} aria-hidden="true" />{busy ? "Guardando…" : "Confirmar salida"}</button>
      </div>
    </form>
  </div>;
}

function printManifest(manifest: Manifest) {
  const win = window.open("", "_blank", "width=1200,height=800");
  if (!win) { window.alert("Permite las ventanas emergentes para imprimir el manifiesto."); return; }
  const rows = manifest.packages.map((row, index) => `<tr>
    <td>${index + 1}</td><td><strong>${escapeHtml(row.code)}</strong></td>
    <td>#${escapeHtml(String(row.folio).padStart(6, "0"))}</td><td>${escapeHtml(row.agency_name)}</td>
    <td>${escapeHtml(row.customer_name)}</td>
    <td>${escapeHtml(row.recipient_name)}<br><small>${escapeHtml([row.municipality, row.province].filter(Boolean).join(", "))}</small></td>
    <td>${escapeHtml(modeLabel[row.mode] ?? row.mode)}</td><td style="text-align:right">${escapeHtml(row.weight_lb ? pounds(row.weight_lb) : "Peso sin registrar")}</td>
    <td>${escapeHtml(row.contents)}</td><td>${escapeHtml(row.provider_hawb)}</td></tr>`).join("");
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Salida ${escapeHtml(manifest.number)}</title><style>
    body{font-family:Arial,sans-serif;color:#0f172a;padding:24px}h1{margin:0}.meta{margin:8px 0 16px;color:#475569}
    table{width:100%;border-collapse:collapse;font-size:11px}th,td{border:1px solid #cbd5e1;padding:6px;text-align:left;vertical-align:top}
    th{background:#e2e8f0}small{color:#64748b}.sign{display:flex;gap:48px;margin-top:40px}.sign div{flex:1;border-top:1px solid #0f172a;padding-top:6px}
    @media print{body{padding:0}}</style></head><body>
    <h1>Salida de bultos #${escapeHtml(manifest.number)}${manifest.voidedAt ? " (ANULADA)" : ""}</h1>
    <div class="meta"><strong>${escapeHtml(manifest.storeName)}</strong> · ${escapeHtml(shortDate(manifest.dispatchedOn))} · Entregados a: <strong>${escapeHtml(manifest.deliveredTo)}</strong><br>
    ${escapeHtml(manifest.count)} bultos · ${escapeHtml(pounds(manifest.weightLb))}${manifest.notes ? " · " + escapeHtml(manifest.notes) : ""}${manifest.createdBy ? " · Registró: " + escapeHtml(manifest.createdBy) : ""}</div>
    <table><thead><tr><th>#</th><th>Bulto</th><th>Factura</th><th>Agencia</th><th>Cliente</th><th>Destinatario</th><th>Vía</th><th>Peso</th><th>Contenido</th><th>HAWB</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <div class="sign"><div>Entrega</div><div>Recibe</div></div>
    <script>window.onload=()=>{window.print()}</script></body></html>`);
  win.document.close();
}
