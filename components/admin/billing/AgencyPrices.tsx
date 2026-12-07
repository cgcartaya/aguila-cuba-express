"use client";

import { Lock, Plus, Tags, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import BillingGate from "@/components/admin/shipping/BillingGate";
import type { AccessStore } from "@/lib/admin/access";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";

// Precios para agencias (agencias hijas), en tres capas:
//   1. Precio base que la madre cobra a todas sus agencias (PriceListDialog).
//   2. Precio especial para una agencia concreta (AgencyOverridesDialog).
//   3. Precio de venta de la agencia hija, nunca por debajo del suyo (MyAgencyPricesPage).
// Los servicios salen de los tipos de servicio de la madre con tarifa a Cuba; nada fijo aquí.

type Unit = "lb" | "unit" | "recipient" | "article";
type PriceListService = { code: string; name: string; billingMode: string; unit: Unit; ownSaleCents: number | null; baseCents: number | null; active: boolean };
type PriceListCharge = { code: string; label: string; unit: Unit; baseCents: number; active: boolean; municipalityName: string | null };
type PriceList = { canEdit: boolean; services: PriceListService[]; charges: PriceListCharge[]; municipalities?: string[] };
type ChildItem = { type: "service" | "charge" | "customs"; code: string; label: string; unit: Unit; baseCents: number; overrideCents: number | null; effectiveCents: number; childSaleCents: number | null };
type MyItem = { type: "service" | "charge" | "customs"; code: string; label: string; unit: Unit; parentCents: number; saleCents: number | null; municipalityName?: string | null };
type MyPrices = { linked: boolean; parentName?: string; canEdit?: boolean; items?: MyItem[] };

const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? "—" : new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" }).format(cents / 100);
const unitLabel: Record<Unit, string> = { lb: "por lb", unit: "por unidad", recipient: "por destinatario", article: "por artículo" };
// En los cargos, "unit" significa una vez por factura.
const chargeUnitLabel = (unit: Unit) => unit === "unit" ? "por factura" : unitLabel[unit];
const toText = (cents: number | null | undefined) => cents === null || cents === undefined ? "" : (cents / 100).toFixed(2);
/** "" → null; texto no válido → NaN. */
const toCents = (text: string) => {
  const value = text.trim().replace(",", ".").replace("$", "");
  if (value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) : Number.NaN;
};
const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const buttonDark = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white hover:bg-[#0b2a55] disabled:opacity-50";
const th = "px-4 py-2";
const key = (item: { type: string; code: string }) => `${item.type}:${item.code}`;

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
    <div className="w-full max-w-4xl rounded-2xl bg-slate-50 shadow-2xl">
      <header className="flex items-center justify-between gap-3 rounded-t-2xl bg-white px-5 py-4">
        <h2 className="text-lg font-black text-slate-950">{title}</h2>
        <button type="button" className={button} onClick={onClose} aria-label="Cerrar"><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="space-y-4 p-4 sm:p-5">{children}</div>
    </div>
  </div>;
}

const Alert = ({ text }: { text: string }) => text
  ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{text}</p> : null;

// ---------- Madre: lista general ----------

type ChargeDraft = { key: string; code: string; label: string; unit: Unit; price: string; active: boolean; municipalityName: string };

export function PriceListDialog({ parent, onClose }: { parent: AccessStore; onClose: (changed: boolean) => void }) {
  const [list, setList] = useState<PriceList | null>(null);
  const [services, setServices] = useState<Record<string, string>>({});
  const [charges, setCharges] = useState<ChargeDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function apply(value: PriceList) {
    setList(value);
    setServices(Object.fromEntries(value.services.map(item => [item.code, item.active ? toText(item.baseCents) : ""])));
    setCharges(value.charges.map(item => ({ key: item.code, code: item.code, label: item.label, unit: item.unit, price: toText(item.baseCents), active: item.active, municipalityName: item.municipalityName ?? "" })));
  }
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_agency_price_list", { p_parent: parent.id }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      apply(data as PriceList);
    });
    return () => { active = false; };
  }, [parent.id]);

  const canEdit = Boolean(list?.canEdit);
  async function save() {
    if (!list) return;
    const serviceItems = [];
    for (const item of list.services) {
      const cents = toCents(services[item.code] ?? "");
      if (Number.isNaN(cents)) return setError(`Revisa el precio de ${item.name}.`);
      serviceItems.push({ code: item.code, cents });
    }
    const chargeItems = [];
    for (const item of charges) {
      const cents = toCents(item.price);
      if (!item.label.trim()) return setError("Cada cargo necesita un nombre.");
      // El cliente ve este nombre en su factura: dos cargos no pueden llamarse igual.
      if (charges.some(other => other !== item && other.label.trim().toLowerCase() === item.label.trim().toLowerCase()))
        return setError(`Hay dos cargos llamados "${item.label.trim()}". Ponle a cada uno un nombre distinto (p. ej. "Delivery Isla de la Juventud").`);
      if (cents === null || Number.isNaN(cents)) return setError(`Revisa el precio de ${item.label}.`);
      chargeItems.push({ code: item.code || null, label: item.label.trim(), unit: item.unit, cents, active: item.active,
        municipalityName: item.unit === "recipient" ? item.municipalityName || null : null });
    }
    setSaving(true);
    setError("");
    const { data, error: cause } = await supabase.rpc("save_agency_price_list", { p_parent: parent.id, p_services: serviceItems, p_charges: chargeItems });
    setSaving(false);
    if (cause) return setError(cause.message);
    apply(data as PriceList);
    toast.success("Precios para agencias guardados. Tus agencias ya los tienen.");
    onClose(true);
  }

  return <Dialog title="Precios para agencias" onClose={() => onClose(false)}>
    <Alert text={error} />
    {!list ? !error && <p className="text-sm text-slate-500">Cargando precios…</p> : <>
      <p className="text-sm text-slate-600">Lo que {parent.name} cobra a sus agencias. Cada agencia pone su propio precio de venta encima y no puede vender por debajo.
        Si a una agencia le haces un precio distinto, cámbialo en su tarjeta con «Precios de esta agencia».</p>

      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white" aria-label="Envíos">
        <h3 className="px-4 pt-3 text-sm font-black text-slate-900">Envíos a Cuba</h3>
        <p className="px-4 text-xs text-slate-500">Salen de tus servicios con tarifa a Cuba. Déjalo vacío si no lo ofreces a las agencias.</p>
        <table className="mt-2 w-full min-w-[36rem] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className={th}>Servicio</th><th className={th + " text-right"}>Tu precio al público</th><th className={th}>Precio para agencias (USD)</th></tr>
          </thead>
          <tbody>
            {list.services.length === 0 ? <tr><td colSpan={3} className="px-4 py-6 text-center text-slate-500">No tienes servicios con tarifa a Cuba.</td></tr>
              : list.services.map(item => <tr key={item.code} className="border-t border-slate-100">
                <td className="px-4 py-2 font-semibold">{item.name}<span className="ml-1 text-xs font-normal text-slate-500">{unitLabel[item.unit]}</span></td>
                <td className="px-4 py-2 text-right text-slate-600">{money(item.ownSaleCents)}</td>
                <td className="px-4 py-2"><input className={input} inputMode="decimal" disabled={!canEdit} placeholder="No se ofrece"
                  value={services[item.code] ?? ""} aria-label={`Precio para agencias de ${item.name}`}
                  onChange={e => setServices(current => ({ ...current, [item.code]: e.target.value }))} /></td>
              </tr>)}
          </tbody>
        </table>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Cargos">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">Cargos</h3>
            <p className="text-xs text-slate-500">Se añaden solos en las facturas de las agencias. Por destinatario: el de su municipio si hay uno (p. ej. Isla de la Juventud) o, si no, el general (puerta a puerta).</p>
          </div>
          {canEdit && <button type="button" className={button}
            onClick={() => setCharges(current => [...current, { key: crypto.randomUUID(), code: "", label: "", unit: "recipient", price: "", active: true, municipalityName: "" }])}>
            <Plus size={16} aria-hidden="true" />Agregar cargo</button>}
        </div>
        <div className="mt-3 space-y-2">
          {charges.length === 0 && <p className="text-sm text-slate-500">Sin cargos.</p>}
          {charges.map(item => {
            const update = (patch: Partial<ChargeDraft>) => setCharges(current => current.map(row => row.key === item.key ? { ...row, ...patch } : row));
            return <div key={item.key} className="grid gap-2 sm:grid-cols-[1fr_10rem_11rem_7rem_auto_auto] sm:items-center">
              <input className={input} disabled={!canEdit} value={item.label} placeholder="Nombre del cargo" aria-label="Nombre del cargo" onChange={e => update({ label: e.target.value })} />
              <select className={input} disabled={!canEdit} value={item.unit} aria-label="Se cobra" onChange={e => update({ unit: e.target.value as Unit })}>
                <option value="recipient">Por destinatario</option>
                <option value="unit">Por factura</option>
              </select>
              {item.unit === "recipient" ? <select className={input} disabled={!canEdit} value={item.municipalityName} aria-label="Municipio"
                onChange={e => update({ municipalityName: e.target.value })}>
                <option value="">Resto de municipios</option>
                {(list.municipalities ?? []).map(name => <option key={name} value={name}>Solo {name}</option>)}
              </select> : <span className="text-xs text-slate-500">Una vez por factura</span>}
              <input className={input} inputMode="decimal" disabled={!canEdit} value={item.price} placeholder="USD" aria-label={`Precio de ${item.label || "cargo"}`} onChange={e => update({ price: e.target.value })} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canEdit} checked={item.active} onChange={e => update({ active: e.target.checked })} />Activo</label>
              {canEdit && <button type="button" className={button} aria-label={`Quitar ${item.label || "cargo"}`}
                onClick={() => setCharges(current => current.filter(row => row.key !== item.key))}><Trash2 size={16} aria-hidden="true" /></button>}
            </div>;
          })}
        </div>
      </section>

      <p className="text-xs text-slate-500">Aranceles: se añadirán a esta lista en una fase siguiente. Si subes un precio por encima de lo que vende una agencia, su precio de venta sube solo hasta el tuyo.</p>
      {!canEdit && <p className="text-xs text-slate-500">Solo el dueño o un administrador de {parent.name} puede cambiar estos precios.</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={button} onClick={() => onClose(false)}>Cerrar</button>
        {canEdit && <button type="button" className={buttonDark} disabled={saving} onClick={() => void save()}>{saving ? "Guardando…" : "Guardar precios"}</button>}
      </div>
    </>}
  </Dialog>;
}

// ---------- Madre: precios especiales de una agencia ----------

export function AgencyOverridesDialog({ parent, agency, onClose }: { parent: AccessStore; agency: { storeId: string; name: string }; onClose: (changed: boolean) => void }) {
  const [items, setItems] = useState<ChildItem[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function apply(value: { canEdit: boolean; items: ChildItem[] }) {
    setCanEdit(value.canEdit);
    setItems(value.items);
    setDrafts(Object.fromEntries(value.items.map(item => [key(item), toText(item.overrideCents)])));
  }
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_agency_child_prices", { p_parent: parent.id, p_child: agency.storeId }).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      apply(data as { canEdit: boolean; items: ChildItem[] });
    });
    return () => { active = false; };
  }, [parent.id, agency.storeId]);

  async function save() {
    if (!items) return;
    const changes = [];
    for (const item of items) {
      const text = drafts[key(item)] ?? "";
      if (text === toText(item.overrideCents)) continue;
      const cents = toCents(text);
      if (Number.isNaN(cents)) return setError(`Revisa el precio de ${item.label}.`);
      changes.push({ type: item.type, code: item.code, cents });
    }
    if (changes.length === 0) return onClose(false);
    setSaving(true);
    setError("");
    const { error: cause } = await supabase.rpc("save_agency_child_prices", { p_parent: parent.id, p_child: agency.storeId, p_items: changes });
    setSaving(false);
    if (cause) return setError(cause.message);
    toast.success(`Precios de ${agency.name} guardados.`);
    onClose(true);
  }

  return <Dialog title={`Precios de ${parent.name} para ${agency.name}`} onClose={() => onClose(false)}>
    <Alert text={error} />
    {!items ? !error && <p className="text-sm text-slate-500">Cargando precios…</p> : items.length === 0
      ? <p className="text-sm text-slate-600">Todavía no tienes precios para agencias. Créalos con «Precios para agencias».</p> : <>
      <p className="text-sm text-slate-600">Deja vacío para usar tu precio general. Si pones un precio especial, {agency.name} no podrá vender por debajo de él.</p>
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className={th}>Concepto</th><th className={th + " text-right"}>Precio general</th><th className={th}>Precio especial (USD)</th>
              <th className={th + " text-right"}>Vende {agency.name}</th></tr>
          </thead>
          <tbody>
            {items.map(item => <tr key={key(item)} className="border-t border-slate-100">
              <td className="px-4 py-2 font-semibold">{item.label}<span className="ml-1 text-xs font-normal text-slate-500">{item.type === "charge" ? chargeUnitLabel(item.unit) : unitLabel[item.unit]}</span></td>
              <td className="px-4 py-2 text-right text-slate-600">{money(item.baseCents)}</td>
              <td className="px-4 py-2"><input className={input} inputMode="decimal" disabled={!canEdit} placeholder="General"
                value={drafts[key(item)] ?? ""} aria-label={`Precio especial de ${item.label}`}
                onChange={e => setDrafts(current => ({ ...current, [key(item)]: e.target.value }))} /></td>
              <td className="px-4 py-2 text-right">{item.type === "service" ? money(item.childSaleCents) : "—"}</td>
            </tr>)}
          </tbody>
        </table>
      </section>
      <div className="flex justify-end gap-2">
        <button type="button" className={button} onClick={() => onClose(false)}>Cerrar</button>
        {canEdit && <button type="button" className={buttonDark} disabled={saving} onClick={() => void save()}>{saving ? "Guardando…" : "Guardar"}</button>}
      </div>
    </>}
  </Dialog>;
}

// ---------- Hija: sus precios frente a los de su agencia principal ----------

export default function MyAgencyPricesPage() {
  return <BillingGate unavailable="Esta página no está disponible para esta agencia o tu usuario.">
    {({ agency }) => <MyAgencyPrices key={agency.id} store={agency} />}
  </BillingGate>;
}

function MyAgencyPrices({ store }: { store: AccessStore }) {
  const [data, setData] = useState<MyPrices | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState("");
  const [error, setError] = useState("");

  function apply(value: MyPrices) {
    setData(value);
    setDrafts(Object.fromEntries((value.items ?? []).filter(item => item.type !== "customs").map(item => [key(item), toText(item.saleCents)])));
  }
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_my_agency_prices", { p_child: store.id }).then(({ data: value, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      apply(value as MyPrices);
    });
    return () => { active = false; };
  }, [store.id]);

  const itemLabel = (item: MyItem) => item.type === "charge" && item.unit === "recipient"
    ? `${item.label} · ${item.municipalityName || "Resto de municipios"}` : item.label;

  async function save(item: MyItem) {
    const cents = toCents(drafts[key(item)] ?? "");
    if (cents === null || Number.isNaN(cents)) return setError(`Escribe un precio válido para ${itemLabel(item)}.`);
    if (cents < item.parentCents) return setError(`No puedes cobrar ${itemLabel(item)} por debajo de ${money(item.parentCents)}, el precio de ${data?.parentName}.`);
    setSavingKey(key(item));
    setError("");
    const { data: value, error: cause } = await supabase.rpc(item.type === "charge" ? "set_my_agency_charge_price" : "set_my_agency_service_price",
      { p_child: store.id, p_code: item.code, p_cents: cents });
    setSavingKey("");
    if (cause) return setError(cause.message);
    apply(value as MyPrices);
    toast.success(`Precio de ${itemLabel(item)} guardado.`);
  }

  const items = data?.items ?? [];
  const priceTable = (title: string, rows: MyItem[]) => <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white" aria-label={title}>
    <table className="w-full min-w-[40rem] text-left text-sm">
      <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
        <tr><th className={th}>{title}</th><th className={th + " text-right"}>Precio de {data?.parentName}</th><th className={th}>Tu precio (USD)</th>
          <th className={th + " text-right"}>Tu ganancia</th><th className={th}></th></tr>
      </thead>
      <tbody>
        {rows.map(item => {
          const id = key(item);
          const cents = toCents(drafts[id] ?? "");
          const valid = cents !== null && !Number.isNaN(cents);
          const below = valid && cents < item.parentCents;
          const dirty = (drafts[id] ?? "") !== toText(item.saleCents);
          return <tr key={id} className="border-t border-slate-100 align-top">
            <td className="px-4 py-2 font-semibold">{itemLabel(item)}<span className="ml-1 text-xs font-normal text-slate-500">
              {item.type === "charge" ? chargeUnitLabel(item.unit) : unitLabel[item.unit]}</span></td>
            <td className="px-4 py-2 text-right text-slate-600"><span className="inline-flex items-center gap-1"><Lock size={12} aria-hidden="true" />{money(item.parentCents)}</span></td>
            <td className="px-4 py-2">
              <input className={input + (below ? " border-red-400" : "")} inputMode="decimal" disabled={!data?.canEdit} value={drafts[id] ?? ""}
                aria-label={`Tu precio de ${itemLabel(item)}`} aria-invalid={below}
                onChange={e => setDrafts(current => ({ ...current, [id]: e.target.value }))} />
              {below && <span className="mt-1 block text-xs font-semibold text-red-700">No puede ser menor que {money(item.parentCents)}.</span>}
            </td>
            <td className={"px-4 py-2 text-right font-bold " + (below ? "text-red-700" : "text-emerald-700")}>{valid ? money(cents - item.parentCents) : "—"}</td>
            <td className="px-4 py-2">{data?.canEdit && <button type="button" className={buttonDark} disabled={!dirty || below || savingKey === id}
              onClick={() => void save(item)}>{savingKey === id ? "Guardando…" : "Guardar"}</button>}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </section>;
  const services = items.filter(item => item.type === "service");
  const deliveries = items.filter(item => item.type === "charge" && item.unit === "recipient");
  const perInvoice = items.filter(item => item.type === "charge" && item.unit !== "recipient");
  return <main className="mx-auto max-w-5xl space-y-5 p-4 pb-24 sm:p-6">
    <header>
      <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">Facturación</p>
      <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950"><Tags size={24} aria-hidden="true" />Precios de mi agencia principal</h1>
      {data?.linked && <p className="text-sm text-slate-500">Lo que te cobra {data.parentName} y tu precio de venta. La diferencia es tu ganancia.</p>}
    </header>
    <Alert text={error} />
    {!data ? !error && <p className="text-sm text-slate-500">Cargando precios…</p>
      : !data.linked ? <p className="text-sm text-slate-600">Esta agencia no está vinculada a una agencia principal.</p>
      : items.length === 0 ? <p className="text-sm text-slate-600">{data.parentName} todavía no ha publicado sus precios para agencias.</p> : <>
      {services.length > 0 && priceTable("Envío a Cuba", services)}
      {deliveries.length > 0 && <>
        {priceTable("Delivery", deliveries)}
        <p className="-mt-3 text-xs text-slate-500">El delivery se añade solo en tus facturas, una vez por destinatario en Cuba con envíos: el de su municipio si tiene uno
          (p. ej. Isla de la Juventud) y, si no, el de resto de municipios. {data.parentName} te cobra su precio por cada entrega.</p>
      </>}
      {perInvoice.length > 0 && priceTable("Cargos por factura", perInvoice)}
      <p className="text-xs text-slate-500">Tu precio de envío cambia todas tus tarifas a Cuba de ese servicio. Si quieres precios distintos por provincia, edítalos en tus tarifas de envío; nunca pueden quedar por debajo del precio de {data.parentName}.
        Tus cargos propios (p. ej. un cargo por servicio en cada factura) se ponen en Facturación → Cargos automáticos.
        {!data.canEdit && " Solo el dueño o un administrador puede cambiar los precios."}</p>
    </>}
  </main>;
}
