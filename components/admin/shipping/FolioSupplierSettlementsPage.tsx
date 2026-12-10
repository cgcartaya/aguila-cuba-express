"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/lib/ui/toast";
import BillingGate from "@/components/admin/shipping/BillingGate";
import { easternToday, publicPaymentMethods } from "@/components/admin/shipping/LuxuryFolioControls";
import {
  financeButton, financeCents, financeField, financeMoney, financePanel, methodForAccount, useLuxuryAccounts,
} from "@/components/admin/shipping/LuxuryOutflowFields";
import { supabase } from "@/lib/supabase";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

// Liquidación de proveedores por viaje: reproduce la factura del proveedor
// (aérea miscelánea, aérea duradero, aérea teléfonos y marítima) a partir de los
// folios del viaje, y aplica el pago de una vez. Si la factura real no coincide,
// la diferencia queda como nota de crédito o débito.

type Category = "air_misc" | "air_durable" | "air_electronics" | "sea" | "express" | "ground" | "other";
type Charge = "lb" | "box" | "electronics" | "customs";
const categoryLabels: Record<Category, string> = {
  air_misc: "CARGA AÉREA - MISCELÁNEA",
  air_durable: "CARGA AÉREA - DURADERO",
  air_electronics: "CARGA AÉREA - TELÉFONOS/TABLET/LAPTOP",
  sea: "CARGA MARÍTIMA - MISCELÁNEA Y DURADERO",
  express: "CARGA EXPRESS",
  ground: "CARGA TERRESTRE",
  other: "OTRA MODALIDAD",
};
const modeLabels: Record<string, string> = {
  air: "Aéreo", sea: "Marítimo", express: "Express", ground: "Terrestre", mixed: "Mixto", other: "Otro",
};
const chargeLabels: Record<Charge, string> = {
  lb: "Por libra", box: "Por caja", electronics: "Por equipo", customs: "Adicional de aduana",
};
const zoneLabels = { any: "Cualquier destino", havana: "Habana, Artemisa y Mayabeque", provinces: "Demás provincias" } as const;
const deviceLabels = { phone: "Teléfono", tablet: "Tablet", laptop: "Laptop" } as const;

type Statement = {
  groups: { category: Category; pieces: number; weightLb: number; missingWeight: number; cents: number;
    rows: { label: string; quantity: number; priceCents: number; cents: number }[] }[];
  lines: { folioId: string; folio: number; lineKey: string; customer: string; description: string; destination?: string;
    province?: string | null; packageNumber?: number | null; category: Category | null; weightLb: number; pieces: number; computedCents: number;
    targetCents: number; registeredCents: number | null; paidCents: number; gift: boolean; blocking: string[]; warnings: string[] }[];
  transportMode?: string; pieces: number; weightLb: number; pendingCents: number;
  inconsistencies: { folio: number; lineKey: string; description: string; packageNumber: number | null;
    serviceMode: string | null; message: string; settled: boolean }[];
  computedCents: number; tariffCents: number; previouslyPaidCents: number; blockingCount: number;
  customsWithOwnCost: { folio: number; description: string }[];
  settlements: { id: string; paidOn: string; method: string; reference?: string | null; computedCents: number;
    invoiceCents: number; noteCents: number; paidCents: number; noteReason?: string | null; lineCount: number; folios?: number[] }[];
};
type Trip = { id: string; trip_number: number; name: string; transport_mode: string; status: string };
type Provider = { id: string; name: string; active: boolean };
type Tariff = {
  id: string; provider_id: string; category: Category; charge: Charge; zone: keyof typeof zoneLabels;
  service_code: string | null; electronics_type: keyof typeof deviceLabels | null; keywords: string | null;
  label: string; price_cents: number; sort: number; active: boolean;
};
type BoxService = { code: string; name: string };

const quantityFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const folioLabel = (value: number) => String(value).padStart(6, "0");
const unitPrice = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(cents / 100);

export default function FolioSupplierSettlementsPage() {
  return <BillingGate manage unavailable="La liquidación de proveedores no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <Settlements key={agency.id} storeId={agency.id} agencyName={agency.name} />}
  </BillingGate>;
}

function Settlements({ storeId }: { storeId: string; agencyName?: string }) {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [boxes, setBoxes] = useState<BoxService[]>([]);
  const [tripId, setTripId] = useState("");
  const [selectedProviderId, setProviderId] = useState("");
  // El resumen recuerda para qué viaje/proveedor se cargó y solo se muestra si coincide.
  const [statementState, setStatement] = useState<{ key: string; data: Statement } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingStatement, setLoadingStatement] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  const loadTariffs = useCallback(async () => {
    const { data, error: cause } = await supabase.from("folio_supplier_tariffs")
      .select("id,provider_id,category,charge,zone,service_code,electronics_type,keywords,label,price_cents,sort,active")
      .eq("store_id", storeId).order("category").order("sort").order("label").returns<Tariff[]>();
    if (cause) setError(cause.message);
    else setTariffs(data ?? []);
  }, [storeId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [tripRows, providerRows, boxRows] = await Promise.all([
        supabase.from("shipping_trips").select("id,trip_number,name,transport_mode,status")
          .eq("store_id", storeId).is("deleted_at", null).order("trip_number", { ascending: false }).limit(60).returns<Trip[]>(),
        supabase.from("luxury_folio_options").select("id,name,active").eq("store_id", storeId)
          .eq("kind", "provider").order("name").returns<Provider[]>(),
        supabase.from("shipping_service_types").select("code,name").eq("store_id", storeId)
          .eq("billing_mode", "fixed").eq("is_active", true).order("name").returns<BoxService[]>(),
      ]);
      await loadTariffs();
      if (!active) return;
      setTrips(tripRows.data ?? []);
      setProviders(providerRows.data ?? []);
      setBoxes(boxRows.data ?? []);
      setError(tripRows.error?.message || providerRows.error?.message || "");
      setLoading(false);
    })();
    return () => { active = false; };
  }, [storeId, loadTariffs]);

  // Por defecto, el proveedor que ya tiene tarifas (normalmente el de envíos).
  const providersWithTariffs = useMemo(() => new Set(tariffs.map(tariff => tariff.provider_id)), [tariffs]);
  const providerId = selectedProviderId
    || providers.find(provider => provider.active && providersWithTariffs.has(provider.id))?.id || "";
  const statementKey = tripId && providerId ? `${tripId}:${providerId}:${version}` : "";

  useEffect(() => {
    if (!statementKey) return;
    let active = true;
    const timeout = window.setTimeout(() => {
      setLoadingStatement(true);
      setError("");
      void supabase.rpc("get_folio_supplier_statement", { p_store: storeId, p_trip: tripId, p_provider: providerId })
        .then(({ data, error: cause }) => {
          if (!active) return;
          setLoadingStatement(false);
          if (cause) { setStatement(null); setError(cause.message); }
          else setStatement({ key: statementKey, data: data as Statement });
        });
    }, 0);
    return () => { active = false; window.clearTimeout(timeout); };
  }, [storeId, tripId, providerId, statementKey]);

  const trip = trips.find(item => item.id === tripId);
  const provider = providers.find(item => item.id === providerId);
  const loadedStatement = statementState?.key === statementKey ? statementState.data : null;
  const statement = loadedStatement?.transportMode ? loadedStatement : null;

  return <main className="mx-auto max-w-6xl space-y-4 p-4 pb-24 sm:p-6">
    <AdminPageHeader className="!mb-0" eyebrow="Facturación" title="Liquidación de proveedores por viaje"
      breadcrumbs={[{ label: "Finanzas", href: "/admin/facturacion/finanzas" }, { label: "Liquidaciones" }]}
      description="Consulta los bultos asignados al viaje y calcula el pago con las tarifas del proveedor." />
    {loading ? <p role="status">Cargando viajes y proveedores…</p> : <section className={financePanel + " grid gap-3 sm:grid-cols-2"}>
      <label className="text-sm font-bold">Viaje
        <select className={financeField} value={tripId} onChange={event => setTripId(event.target.value)}>
          <option value="">Selecciona un viaje</option>
          {trips.map(item => <option key={item.id} value={item.id}>#{item.trip_number} · {item.name} · {modeLabels[item.transport_mode] ?? item.transport_mode}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Proveedor
        <select className={financeField} value={providerId} onChange={event => setProviderId(event.target.value)}>
          <option value="">Selecciona un proveedor</option>
          {providers.filter(item => item.active || item.id === providerId).map(item => <option key={item.id} value={item.id}>
            {item.name}{providersWithTariffs.has(item.id) ? "" : " (sin tarifas)"}
          </option>)}
        </select>
      </label>
    </section>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {loadingStatement && <p role="status">Armando el resumen…</p>}
    {loadedStatement && !statement && <p role="alert" className="text-red-700">
      La validación por modalidad no está disponible. Actualiza la migración de liquidaciones antes de continuar.
    </p>}
    {statement && trip && provider && !loadingStatement && <>
      <StatementView statement={statement} trip={trip} provider={provider} />
      {statement.lines.length > 0 && <ApplyPayment key={`${tripId}-${providerId}-${statement.computedCents}-${version}`}
        storeId={storeId} trip={trip} provider={provider} statement={statement}
        onApplied={() => setVersion(value => value + 1)} />}
      <SettlementHistory storeId={storeId} statement={statement} onVoided={() => setVersion(value => value + 1)} />
    </>}
    {provider && <TariffEditor storeId={storeId} provider={provider} boxes={boxes}
      tariffs={tariffs.filter(tariff => tariff.provider_id === provider.id)}
      onSaved={async () => { await loadTariffs(); setVersion(value => value + 1); }} />}
  </main>;
}

function StatementView({ statement, trip, provider }: { statement: Statement; trip: Trip; provider: Provider }) {
  const blocking = statement.lines.filter(line => line.blocking.length);
  const missingWeight = statement.lines.filter(line => line.warnings.includes("Falta el peso real"));
  const differences = statement.lines.filter(line => line.registeredCents !== null && line.registeredCents !== line.computedCents);
  const folios = Array.from(new Set(statement.lines.map(line => line.folio)));
  const mode = statement.transportMode ?? trip.transport_mode;
  const settledCents = statement.settlements.reduce((total, row) => total + row.paidCents, 0);
  return <section className="space-y-4">
    <article className={financePanel}>
      <h2 className="text-lg font-black text-[#061b3a]">Viaje #{trip.trip_number} · {trip.name}</h2>
      <p className="text-sm font-semibold text-slate-600">{modeLabels[mode] ?? mode} · {provider.name}</p>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Bultos", statement.pieces],
          ["Peso total", `${quantityFormat.format(statement.weightLb)} lb`],
          ["Costo por tarifa", financeMoney(statement.tariffCents)],
          ["Abonos a bultos pendientes", financeMoney(statement.previouslyPaidCents)],
          ["Saldo según tarifa", financeMoney(statement.pendingCents)],
          ["Pagos de liquidaciones previas", financeMoney(settledCents)],
        ].map(([label, value]) => <div key={label}>
          <dt className="text-slate-600">{label}</dt><dd className="text-base font-black tabular-nums">{value}</dd>
        </div>)}
      </dl>
      {folios.length > 0
        ? <p className="text-sm"><strong>Folios incluidos</strong> · {folios.map(folioLabel).join(", ")}</p>
        : <p className="text-sm">No hay bultos válidos pendientes de liquidar para este viaje y proveedor.</p>}
    </article>
    {(statement.inconsistencies ?? []).length > 0 && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      <p className="font-bold">Asignaciones que requieren revisión</p>
      <p>Para bultos pendientes, verifica el manifiesto y corrige el viaje en Envíos antes de pagar. Para bultos ya liquidados, revisa el historial en Finanzas.</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">{statement.inconsistencies.map(line => <li key={line.lineKey}>
        Folio {folioLabel(line.folio)}{line.packageNumber != null && ` · Bulto #${line.packageNumber}`} · {line.description}
        {line.serviceMode && ` (${modeLabels[line.serviceMode] ?? line.serviceMode})`} · {line.message}
        {line.settled && <strong> · Liquidado</strong>}
      </li>)}</ul>
    </div>}
    {statement.groups.map(group => <article key={group.category} className={financePanel}>
      <h2 className="text-lg font-black text-[#061b3a]">{categoryLabels[group.category]}</h2>
      <p className="text-sm font-bold">{group.pieces} bultos · {quantityFormat.format(group.weightLb)} lb
        {group.missingWeight > 0 && <span className="ml-2 font-normal text-amber-800">({group.missingWeight} sin peso real registrado)</span>}
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">Folios y servicios de la categoría</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {statement.lines.filter(line => line.category === group.category).map(line => <li key={line.lineKey}>
            Folio {folioLabel(line.folio)}{line.packageNumber != null && ` · Bulto #${line.packageNumber}`} · {line.description} · {financeMoney(line.computedCents)}
          </li>)}
        </ul>
      </details>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="bg-slate-50"><tr>
            <th scope="col" className="px-3 py-2">Descripción del cargo</th>
            <th scope="col" className="px-3 py-2 text-right">Cant.</th>
            <th scope="col" className="px-3 py-2 text-right">Precio</th>
            <th scope="col" className="px-3 py-2 text-right">Total</th>
          </tr></thead>
          <tbody className="divide-y">
            {group.rows.map(row => <tr key={row.label + row.priceCents}>
              <td className="px-3 py-2">{row.label}</td>
              <td className="px-3 py-2 text-right tabular-nums">{quantityFormat.format(row.quantity)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{unitPrice(row.priceCents)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{financeMoney(row.cents)}</td>
            </tr>)}
            <tr className="font-black"><td className="px-3 py-2" colSpan={3}>TOTAL</td>
              <td className="px-3 py-2 text-right tabular-nums">{financeMoney(group.cents)}</td></tr>
          </tbody>
        </table>
      </div>
    </article>)}
    {blocking.length > 0 && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <p className="font-bold">Envíos que requieren corrección antes de pagar</p>
      <ul className="list-disc pl-5">{blocking.map(line => <li key={line.lineKey}>
        Folio {folioLabel(line.folio)} · {line.description}: {line.blocking.join(", ")}
      </li>)}</ul>
    </div>}
    {missingWeight.length > 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
      {missingWeight.length} caja(s) o equipo(s) sin peso real: el peso total del resumen queda incompleto.
      Edita esos folios para anotar cuánto pesa cada caja.
    </p>}
    {statement.customsWithOwnCost.length > 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
      Hay cargos aduanales con un costo de proveedor propio ({statement.customsWithOwnCost.map(item => `folio ${folioLabel(item.folio)}`).join(", ")}).
      El resumen conserva estos cargos en su costo independiente.
    </p>}
    {statement.lines.length > 0 && <details className={financePanel}>
      <summary className="cursor-pointer font-bold">Detalle por envío ({statement.lines.length})
        {differences.length > 0 && <span className="ml-2 font-normal text-amber-800">· {differences.length} con costo registrado distinto a la tarifa</span>}
      </summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead className="bg-slate-50"><tr>
            {["Folio", "Cliente", "Envío", "Provincia", "Peso (lb)", "Según tarifa", "Registrado", "Pagado"].map(header =>
              <th scope="col" key={header} className="px-3 py-2">{header}</th>)}
          </tr></thead>
          <tbody className="divide-y">{statement.lines.map(line => <tr key={line.lineKey}
            className={line.blocking.length ? "bg-red-50" : line.registeredCents !== null && line.registeredCents !== line.computedCents ? "bg-amber-50" : ""}>
            <td className="px-3 py-2 tabular-nums">{folioLabel(line.folio)}</td>
            <td className="px-3 py-2">{line.customer}</td>
            <td className="px-3 py-2">{line.description}{line.gift && <span className="ml-1 font-bold text-emerald-800">· Obsequio</span>}
              {line.blocking.length > 0 && <span className="block text-xs font-bold text-red-800">{line.blocking.join(" · ")}</span>}
              {!line.blocking.length && line.registeredCents !== null && line.registeredCents !== line.computedCents
                && <span className="block text-xs font-bold text-amber-800">El costo registrado no coincide con la tarifa del proveedor.</span>}
              {line.warnings.filter(text => text.startsWith("Sin provincia")).map(text =>
                <span key={text} className="block text-xs text-slate-600">{text}</span>)}
            </td>
            <td className="px-3 py-2">{line.province ?? "—"}</td>
            <td className="px-3 py-2 tabular-nums">{quantityFormat.format(line.weightLb)}</td>
            <td className="px-3 py-2 tabular-nums">{financeMoney(line.computedCents)}</td>
            <td className="px-3 py-2 tabular-nums">{line.registeredCents === null ? "—" : financeMoney(line.registeredCents)}</td>
            <td className="px-3 py-2 tabular-nums">{financeMoney(line.paidCents)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-slate-600">Al aplicar el pago, el costo de cada envío se iguala a la tarifa del proveedor.</p>
    </details>}
  </section>;
}

function ApplyPayment({ storeId, trip, provider, statement, onApplied }: {
  storeId: string; trip: Trip; provider: Provider; statement: Statement; onApplied: () => void;
}) {
  const [invoice, setInvoice] = useState((statement.computedCents / 100).toFixed(2));
  const [paidOn, setPaidOn] = useState(easternToday());
  const [method, setMethod] = useState("Cash");
  const accounts = useLuxuryAccounts(storeId);
  const [accountId, setAccountId] = useState("");
  const tracked = accounts.some(account => account.active && account.account_type);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useRef<string | null>(null);
  const invoiceCents = /^\d+(?:\.\d{1,2})?$/.test(invoice) ? financeCents(invoice) : NaN;
  const note = Number.isFinite(invoiceCents) ? invoiceCents - statement.computedCents : 0;
  const toPay = Number.isFinite(invoiceCents) ? invoiceCents - statement.previouslyPaidCents : 0;
  const blocked = statement.blockingCount > 0;

  async function apply() {
    if (busy || blocked || !Number.isFinite(invoiceCents) || toPay < 0 || (note !== 0 && !reason.trim()) || !method || !paidOn) return;
    const summary = `Pagar ${financeMoney(toPay)} a ${provider.name} por el viaje #${trip.trip_number}`
      + (note ? ` con una nota de ${note > 0 ? "débito" : "crédito"} de ${financeMoney(Math.abs(note))}` : "") + "?";
    if (!window.confirm("¿" + summary)) return;
    setBusy(true);
    setError("");
    id.current ??= crypto.randomUUID();
    const { error: cause } = await supabase.rpc("apply_checked_folio_supplier_settlement", {
      p_store: storeId, p_trip: trip.id, p_provider: provider.id, p_id: id.current,
      p_expected_lines: Object.fromEntries(statement.lines.map(line =>
        [line.lineKey, [line.targetCents, line.paidCents, line.computedCents, line.weightLb, line.pieces, line.category]])),
      p_expected_cents: statement.computedCents, p_invoice_cents: invoiceCents, p_on: paidOn, p_method: method,
      p_reference: reference.trim() || null, p_note_reason: reason.trim() || null, p_account: accountId || null,
    });
    setBusy(false);
    if (cause) { setError(cause.message); return; }
    id.current = null;
    toast.success(`Pago del viaje #${trip.trip_number} aplicado a ${provider.name}.`);
    onApplied();
  }

  return <section className={financePanel}>
    <h2 className="text-lg font-black text-[#061b3a]">Aplicar pago al proveedor</h2>
    <dl className="grid gap-2 text-sm sm:grid-cols-3">
      <div><dt>Costo aplicable de los envíos</dt><dd className="text-lg font-black tabular-nums">{financeMoney(statement.computedCents)}</dd></div>
      <div><dt>Ya pagado a estos envíos</dt><dd className="text-lg font-black tabular-nums">{financeMoney(statement.previouslyPaidCents)}</dd></div>
      <div><dt>A pagar ahora</dt><dd className="text-lg font-black tabular-nums">{financeMoney(Math.max(0, toPay))}</dd></div>
    </dl>
    {statement.computedCents !== statement.tariffCents && <p className="text-sm text-slate-600">
      Algunos envíos ya tenían pagado más que su tarifa; se conserva lo pagado como su costo.
    </p>}
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void apply(); }}>
      <label className="text-sm font-bold">Total de la factura del proveedor (USD)
        <input className={financeField} required type="number" min="0" step="0.01" value={invoice} onChange={event => setInvoice(event.target.value)} />
      </label>
      <label className="text-sm font-bold">Fecha del pago
        <input className={financeField} required type="date" max={easternToday()} value={paidOn} onChange={event => setPaidOn(event.target.value)} />
      </label>
      {accounts.some(account => account.active) && <label className="text-sm font-bold">Cuenta de donde sale el dinero
        <select className={financeField} required={tracked} value={accountId} onChange={event => {
          setAccountId(event.target.value);
          const account = accounts.find(item => item.id === event.target.value);
          if (account) setMethod(methodForAccount(account));
        }}>
          <option value="">{tracked ? "Seleccionar" : "Sin cuenta"}</option>
          {accounts.filter(account => account.active).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </label>}
      <label className="text-sm font-bold">Forma de pago
        <select className={financeField} required value={method} onChange={event => setMethod(event.target.value)}>
          {publicPaymentMethods.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Referencia (opcional)
        <input className={financeField} maxLength={120} value={reference} onChange={event => setReference(event.target.value)}
          placeholder="Número de factura del proveedor" />
      </label>
      {note !== 0 && <label className="text-sm font-bold sm:col-span-2">
        Motivo de la nota de {note > 0 ? "débito" : "crédito"} por {financeMoney(Math.abs(note))}
        <input className={financeField} required maxLength={300} value={reason} onChange={event => setReason(event.target.value)}
          placeholder={note > 0 ? "Ej.: el proveedor cobró libras de más" : "Ej.: el proveedor descontó una caja"} />
      </label>}
      {toPay < 0 && <p className="text-sm text-red-700 sm:col-span-2">La factura no puede ser menor que lo ya pagado a estos envíos.</p>}
      {blocked && <p className="text-sm text-red-700 sm:col-span-2">Corrige las asignaciones, cargos o tarifas señalados en el resumen.</p>}
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{error}</p>}
      <button className="min-h-11 rounded-xl bg-[#061b3a] px-4 py-2.5 font-bold text-white disabled:opacity-40 sm:col-span-2"
        disabled={busy || blocked || !Number.isFinite(invoiceCents) || toPay < 0 || (note !== 0 && !reason.trim())}>
        {busy ? "Aplicando…" : `Aplicar pago de ${financeMoney(Math.max(0, toPay))}`}
      </button>
    </form>
  </section>;
}

function SettlementHistory({ storeId, statement, onVoided }: { storeId: string; statement: Statement; onVoided: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!statement.settlements.length) return null;
  async function voidSettlement(id: string) {
    if (busy || !window.confirm("¿Anular esta liquidación? Se eliminan sus pagos y los envíos vuelven a quedar pendientes. El costo por tarifa se conserva.")) return;
    setBusy(id);
    const { error } = await supabase.rpc("void_folio_supplier_settlement", { p_store: storeId, p_id: id });
    setBusy(null);
    if (error) toast.error(error.message);
    else { toast.success("Liquidación anulada."); onVoided(); }
  }
  return <section className={financePanel}>
    <h2 className="text-lg font-black text-[#061b3a]">Liquidaciones aplicadas en este viaje</h2>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[44rem] text-left text-sm">
        <thead className="bg-slate-50"><tr>
          {["Fecha", "Pago", "Envíos", "Según tarifa", "Factura", "Nota", "Pagado", ""].map(header =>
            <th scope="col" key={header} className="px-3 py-2">{header}</th>)}
        </tr></thead>
        <tbody className="divide-y">{statement.settlements.map(row => <tr key={row.id}>
          <td className="px-3 py-2">{row.paidOn}</td>
          <td className="px-3 py-2">{[row.method, row.reference].filter(Boolean).join(" · ")}</td>
          <td className="px-3 py-2 tabular-nums">
            {row.folios?.length ? <details>
              <summary className="cursor-pointer">{row.lineCount} envíos</summary>
              <p className="mt-1 text-xs">Folios · {row.folios.map(folioLabel).join(", ")}</p>
            </details> : row.lineCount}
          </td>
          <td className="px-3 py-2 tabular-nums">{financeMoney(row.computedCents)}</td>
          <td className="px-3 py-2 tabular-nums">{financeMoney(row.invoiceCents)}</td>
          <td className="px-3 py-2">{row.noteCents ? `${row.noteCents > 0 ? "Débito" : "Crédito"} ${financeMoney(Math.abs(row.noteCents))}${row.noteReason ? " · " + row.noteReason : ""}` : "—"}</td>
          <td className="px-3 py-2 tabular-nums">{financeMoney(row.paidCents)}</td>
          <td className="px-3 py-2"><button type="button" className={financeButton} disabled={busy === row.id}
            onClick={() => void voidSettlement(row.id)}>Anular</button></td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

const emptyTariff = { category: "air_misc" as Category, charge: "lb" as Charge, zone: "any" as keyof typeof zoneLabels,
  service_code: "", electronics_type: "phone" as keyof typeof deviceLabels, keywords: "", label: "", price: "" };

function TariffEditor({ storeId, provider, tariffs, boxes, onSaved }: {
  storeId: string; provider: Provider; tariffs: Tariff[]; boxes: BoxService[]; onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(emptyTariff);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof typeof emptyTariff>(key: K, value: (typeof emptyTariff)[K]) => setDraft(current => ({ ...current, [key]: value }));

  function edit(tariff: Tariff) {
    setEditingId(tariff.id);
    setDraft({ category: tariff.category, charge: tariff.charge, zone: tariff.zone, service_code: tariff.service_code ?? "",
      electronics_type: tariff.electronics_type ?? "phone", keywords: tariff.keywords ?? "", label: tariff.label,
      price: (tariff.price_cents / 100).toFixed(2) });
  }

  async function save(values: Record<string, unknown>, id: string | null) {
    setBusy(true);
    setError("");
    const { error: cause } = await supabase.rpc("save_folio_supplier_tariff", { p_store: storeId, p_id: id, p_values: values });
    setBusy(false);
    if (cause) { setError(cause.message); return false; }
    await onSaved();
    return true;
  }

  async function submit() {
    if (!draft.label.trim() || !/^\d+(?:\.\d{1,2})?$/.test(draft.price)) return setError("Indica el concepto y el precio.");
    const ok = await save({ provider_id: provider.id, category: draft.category, charge: draft.charge,
      zone: draft.charge === "lb" ? draft.zone : "any", service_code: draft.service_code, electronics_type: draft.electronics_type,
      keywords: draft.keywords, label: draft.label.trim(), price: draft.price }, editingId);
    if (ok) { setDraft(emptyTariff); setEditingId(null); toast.success("Tarifa guardada."); }
  }

  function detail(tariff: Tariff) {
    if (tariff.charge === "lb") return zoneLabels[tariff.zone];
    if (tariff.charge === "box") return boxes.find(box => box.code === tariff.service_code)?.name ?? tariff.service_code;
    if (tariff.charge === "electronics" && tariff.electronics_type) return deviceLabels[tariff.electronics_type];
    return `Cargos aduanales que digan: ${tariff.keywords}`;
  }

  return <details className={financePanel} open={!tariffs.length || undefined}>
    <summary className="cursor-pointer text-lg font-black text-[#061b3a]">Tarifas de {provider.name}</summary>
    <p className="text-sm text-slate-600">
      Lo que el proveedor le cobra a la agencia. El resumen del viaje se calcula con estas tarifas; al cambiarlas no se tocan las liquidaciones ya aplicadas.
    </p>
    {tariffs.length ? <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="bg-slate-50"><tr>
          {["Categoría", "Concepto", "Se aplica", "Precio", "Activa", ""].map(header => <th scope="col" key={header} className="px-3 py-2">{header}</th>)}
        </tr></thead>
        <tbody className="divide-y">{tariffs.map(tariff => <tr key={tariff.id} className={tariff.active ? "" : "text-slate-400"}>
          <td className="px-3 py-2">{categoryLabels[tariff.category]}</td>
          <td className="px-3 py-2">{tariff.label}<br /><span className="text-xs">{chargeLabels[tariff.charge]}</span></td>
          <td className="px-3 py-2">{detail(tariff)}</td>
          <td className="px-3 py-2 tabular-nums">{unitPrice(tariff.price_cents)}{tariff.charge === "lb" ? "/lb" : ""}</td>
          <td className="px-3 py-2"><input type="checkbox" aria-label={`Tarifa ${tariff.label} activa`} checked={tariff.active} disabled={busy}
            onChange={event => void save({ provider_id: tariff.provider_id, category: tariff.category, charge: tariff.charge, zone: tariff.zone,
              service_code: tariff.service_code, electronics_type: tariff.electronics_type, keywords: tariff.keywords, label: tariff.label,
              price: (tariff.price_cents / 100).toFixed(2), active: event.target.checked }, tariff.id)} /></td>
          <td className="px-3 py-2"><button type="button" className={financeButton} onClick={() => edit(tariff)}>Editar</button></td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="text-sm">Este proveedor todavía no tiene tarifas.</p>}
    <form className="grid gap-3 border-t pt-3 sm:grid-cols-3" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <h3 className="font-bold sm:col-span-3">{editingId ? "Editar tarifa" : "Agregar tarifa"}</h3>
      <label className="text-sm font-bold">Categoría
        <select className={financeField} value={draft.category} onChange={event => set("category", event.target.value as Category)}>
          {(Object.keys(categoryLabels) as Category[]).map(key => <option key={key} value={key}>{categoryLabels[key]}</option>)}
        </select>
      </label>
      <label className="text-sm font-bold">Tipo de cobro
        <select className={financeField} value={draft.charge} onChange={event => set("charge", event.target.value as Charge)}>
          {(Object.keys(chargeLabels) as Charge[]).map(key => <option key={key} value={key}>{chargeLabels[key]}</option>)}
        </select>
      </label>
      {draft.charge === "lb" && <label className="text-sm font-bold">Destino
        <select className={financeField} value={draft.zone} onChange={event => set("zone", event.target.value as keyof typeof zoneLabels)}>
          {(Object.keys(zoneLabels) as (keyof typeof zoneLabels)[]).map(key => <option key={key} value={key}>{zoneLabels[key]}</option>)}
        </select>
      </label>}
      {draft.charge === "box" && <label className="text-sm font-bold">Caja
        <select className={financeField} required value={draft.service_code} onChange={event => set("service_code", event.target.value)}>
          <option value="">Seleccionar</option>{boxes.map(box => <option key={box.code} value={box.code}>{box.name}</option>)}
        </select>
      </label>}
      {draft.charge === "electronics" && <label className="text-sm font-bold">Equipo
        <select className={financeField} value={draft.electronics_type} onChange={event => set("electronics_type", event.target.value as keyof typeof deviceLabels)}>
          {(Object.keys(deviceLabels) as (keyof typeof deviceLabels)[]).map(key => <option key={key} value={key}>{deviceLabels[key]}</option>)}
        </select>
      </label>}
      {draft.charge === "customs" && <label className="text-sm font-bold">Palabras del cargo aduanal (separadas por coma)
        <input className={financeField} required value={draft.keywords} onChange={event => set("keywords", event.target.value)} placeholder="bocina, equipo de musica" />
      </label>}
      <label className="text-sm font-bold">Concepto en la factura
        <input className={financeField} required maxLength={120} value={draft.label} onChange={event => set("label", event.target.value)} />
      </label>
      <label className="text-sm font-bold">Precio (USD{draft.charge === "lb" ? " por libra" : ""})
        <input className={financeField} required type="number" min="0" step="0.01" value={draft.price} onChange={event => set("price", event.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-3">{error}</p>}
      <div className="flex flex-wrap gap-2 sm:col-span-3">
        <button className={financeButton} disabled={busy}>{editingId ? "Guardar cambios" : "Agregar tarifa"}</button>
        {editingId && <button type="button" className={financeButton} onClick={() => { setEditingId(null); setDraft(emptyTariff); }}>Cancelar</button>}
      </div>
    </form>
  </details>;
}
