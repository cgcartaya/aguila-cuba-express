"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Archive, Building2, CheckCircle2, ChevronRight, CircleAlert, Container, Download, Eye, Layers, Pencil, Plus, RotateCcw, Save, Search, Tag, Trash2, Zap } from "lucide-react";
import {
  buttonClass, iconClass, inputClass, panelClass, priceUnits, primaryClass,
  ProviderName, providerPrice, StatusBadge, UseBadges, type ProviderDisplay,
} from "./provider-ui";
import type { CarrierProfile } from "@/lib/shipping/carrier-documents";
import FolioProviderSettings from "./FolioProviderSettings";
import ProviderShippingRates from "./ProviderShippingRates";
import { supabase } from "@/lib/supabase";

const fields = [
  { key: "name", label: "Nombre comercial", required: true, maxLength: 160 },
  { key: "legal_name", label: "Razón social" },
  { key: "internal_code", label: "Código interno" },
  { key: "contact_name", label: "Persona de contacto" },
  { key: "phone", label: "Teléfono", type: "tel" },
  { key: "whatsapp", label: "WhatsApp", type: "tel" },
  { key: "email", label: "Correo electrónico", type: "email" },
  { key: "address", label: "Dirección" },
  { key: "country_code", label: "Código de país (US, CU)", maxLength: 2, pattern: "[A-Za-z]{2}" },
  { key: "website_url", label: "Sitio web", type: "url", pattern: "https?://.+" },
  { key: "tracking_url", label: "URL de rastreo", type: "url", pattern: "https?://.+" },
  { key: "currency", label: "Moneda de liquidación (USD, CUP)", maxLength: 3, pattern: "[A-Za-z]{3}" },
  { key: "settlement_days", label: "Plazo de liquidación en días", type: "number", min: 0, max: 2147483647 },
  { key: "payment_terms", label: "Condiciones de pago" },
  { key: "notes", label: "Observaciones" },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  required?: boolean;
  maxLength?: number;
  type?: string;
  pattern?: string;
  min?: number;
  max?: number;
}>;

type UseFilter = "all" | "folios" | "envios" | "both";
type Provider = ProviderDisplay & { created_at: string; carrier_documents?: CarrierProfile | null } &
  Record<(typeof fields)[number]["key"], string | number | null>;

const iconButtonClass = `${buttonClass} size-11 px-0`;

function exportProviders(providers: Provider[]) {
  const rows = [
    ["Proveedor", "Estado", "Usos", "Precio base", "Moneda de liquidación", "Plazo de liquidación (días)", "Contacto", "Teléfono", "Correo"],
    ...providers.map(item => [
      item.name,
      item.is_active ? "Activo" : "Archivado",
      [item.use_folios && "Folios", item.use_shipping && "Envíos"].filter(Boolean).join(", "),
      providerPrice(item), item.currency, item.settlement_days, item.contact_name, item.phone, item.email,
    ]),
  ];
  const csv = rows.map(row => row.map(value => {
    const cell = String(value ?? "");
    const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(cell) ? `'${cell}` : cell;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "proveedores.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ProviderDirectory({ storeId, modules, initialUse }: {
  storeId: string;
  modules: { folios: boolean; shipping: boolean };
  initialUse: UseFilter;
}) {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [editor, setEditor] = useState<Provider | "new" | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [use, setUse] = useState(initialUse);
  const [status, setStatus] = useState("all");
  const [priceFilter, setPriceFilter] = useState("all");
  const [view, setView] = useState<"directory" | "assignment" | "details" | "edit">("directory");
  const [fromAssignment, setFromAssignment] = useState(false);
  const [sort, setSort] = useState<{ key: "name" | "status" | "price" | "days"; descending: boolean }>({ key: "name", descending: false });

  function openProvider(item: Provider | "new", next: "details" | "edit") {
    setError("");
    setEditor(item);
    if (view === "assignment" || view === "directory") setFromAssignment(view === "assignment");
    setView(next);
  }

  function closeProvider() {
    setEditor(null);
    setError("");
    setView(fromAssignment ? "assignment" : "directory");
  }

  function updateList(data: Provider) {
    setProviders(previous => [...(previous ?? []).filter(({ id }) => id !== data.id), data]
      .sort((first, second) => first.name.localeCompare(second.name, "es")));
  }

  useEffect(() => {
    let current = true;
    async function load() {
      const rows: Provider[] = [];
      for (let from = 0; current; from += 500) {
        const { data, error } = await supabase.from("shipping_logistics_providers")
          .select("*").eq("store_id", storeId).order("id").range(from, from + 499).returns<Provider[]>();
        if (!current) return;
        if (error) {
          setError("No se pudieron cargar los proveedores. Vuelve a abrir esta sección para reintentar.");
          return;
        }
        rows.push(...data);
        if (data.length < 500) break;
      }
      if (current) setProviders(rows.sort((a, b) => a.name.localeCompare(b.name, "es")));
    }
    void load();
    return () => { current = false; };
  }, [storeId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || saving || view !== "edit") return;
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(fields.map(({ key }) => {
      const value = String(form.get(key) ?? "").trim();
      if (!value) return [key, null];
      if (key === "settlement_days") return [key, Number(value)];
      return [key, key === "country_code" || key === "currency" ? value.toUpperCase() : value];
    }));
    if (!payload.name) {
      setError("Escribe el nombre comercial del proveedor.");
      return;
    }

    const existing = editor === "new" ? null : editor;
    const folios = modules.folios ? form.has("use_folios") : existing?.use_folios ?? false;
    const shipping = modules.shipping ? form.has("use_shipping") : existing?.use_shipping ?? false;
    if (!folios && !shipping) {
      setError("Elige al menos un uso para el proveedor.");
      return;
    }
    const amount = String(form.get("base_price_amount") ?? "");
    const currency = String(form.get("base_price_currency") ?? "").trim().toUpperCase();
    const unit = String(form.get("base_price_unit") ?? "");
    if (amount && (!/^[A-Z]{3}$/.test(currency) || !Object.hasOwn(priceUnits, unit))) {
      setError("Completa la moneda y la unidad del precio base.");
      return;
    }

    const documentProfile: CarrierProfile | null = form.has("carrier_documents_enabled") ? {
      bill_title: String(form.get("bill_title") ?? "").trim(),
      label_title: String(form.get("label_title") ?? "").trim(),
      origin: String(form.get("carrier_origin") ?? "").trim(),
      destination: String(form.get("carrier_destination") ?? "").trim(),
      label_code: String(form.get("label_code")) as CarrierProfile["label_code"],
    } : null;
    const values = {
      ...payload,
      ...(modules.shipping && (documentProfile || existing?.carrier_documents)
        ? { carrier_documents: documentProfile } : {}),
      base_price_amount: amount || null,
      base_price_currency: amount ? currency : null,
      base_price_unit: amount ? unit : null,
      ...(!existing || folios !== existing.use_folios ? { use_folios: folios } : {}),
      ...(!existing || shipping !== existing.use_shipping ? { use_shipping: shipping } : {}),
    };
    setSaving(true);
    setError("");
    try {
      const table = supabase.from("shipping_logistics_providers");
      const mutation = editor === "new"
        ? table.insert({ ...values, store_id: storeId })
        : table.update(values).eq("store_id", storeId).eq("id", editor.id);
      const { data, error: saveError } = await mutation.select("*").single<Provider>();
      if (saveError || !data) {
        setError(saveError?.code === "23505"
          ? "Ya existe un proveedor con ese código interno o nombre en Folios."
          : "No se pudo guardar el proveedor. Revisa los datos y tus permisos.");
        return;
      }
      updateList(data);
      if (modules.shipping && data.use_shipping) {
        setEditor(data);
        setView("details");
      } else {
        closeProvider();
      }
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(item: Provider, hasDependencies = false) {
    if (saving) return;
    if (item.is_active && !window.confirm(
      `${hasDependencies ? "El proveedor tiene dependencias. " : ""}¿Archivar a "${item.name}"? Se conservará su historial.`
    )) return;
    setSaving(true);
    setError("");
    try {
      const { data, error } = await supabase.from("shipping_logistics_providers")
        .update({ is_active: !item.is_active }).eq("store_id", storeId).eq("id", item.id)
        .select("*").single<Provider>();
      if (error || !data) setError("No se pudo cambiar el estado del proveedor. Revisa tus permisos.");
      else {
        updateList(data);
        setEditor(current => current && current !== "new" && current.id === data.id ? data : current);
      }
    } finally {
      setSaving(false);
    }
  }

  async function remove(item: Provider) {
    if (saving || !window.confirm(`¿Borrar definitivamente a "${item.name}"?`)) return;
    setSaving(true);
    setError("");
    let hasDependencies = false;
    try {
      const { data, error } = await supabase.from("shipping_logistics_providers")
        .delete().eq("store_id", storeId).eq("id", item.id).select("id").maybeSingle();
      if (error?.code === "23503") hasDependencies = true;
      else if (error || !data) setError("No se pudo borrar el proveedor. Revisa tus permisos.");
      else {
        setProviders(previous => previous?.filter(({ id }) => id !== item.id) ?? null);
        if (editor && editor !== "new" && editor.id === item.id) closeProvider();
      }
    } finally {
      setSaving(false);
    }
    if (hasDependencies && item.is_active) {
      await changeStatus(item, true);
      return;
    }
    if (hasDependencies) setError("El proveedor tiene dependencias y está archivado.");
  }

  const provider = editor === "new" ? null : editor;
  const searchText = search.trim().toLocaleLowerCase("es");
  const matching = providers?.filter(item =>
    item.name.toLocaleLowerCase("es").includes(searchText) &&
    (status === "all" || item.is_active === (status === "active")) &&
    (priceFilter === "all" || (item.base_price_amount !== null) === (priceFilter === "configured")) &&
    (use === "all" || (use === "folios" && item.use_folios) || (use === "envios" && item.use_shipping)
      || (use === "both" && item.use_folios && item.use_shipping))
  );
  const canChangeStatus = (item: Provider) =>
    (!item.use_shipping || modules.shipping) && (!item.use_folios || modules.folios);

  const ordered = matching?.sort((first, second) => {
    const comparisons = {
      name: first.name.localeCompare(second.name, "es"),
      status: Number(second.is_active) - Number(first.is_active),
      price: (first.base_price_amount ?? -1) - (second.base_price_amount ?? -1),
      days: (Number(first.settlement_days ?? -1)) - (Number(second.settlement_days ?? -1)),
    };
    return (sort.descending ? -1 : 1) * comparisons[sort.key];
  });
  const summaries = [
    { label: "Activos", value: providers?.filter(item => item.is_active).length, icon: CheckCircle2, color: "bg-green-50 text-green-900", selected: status === "active", select: () => { setStatus(status === "active" ? "all" : "active"); setPriceFilter("all"); } },
    { label: "Archivados", value: providers?.filter(item => !item.is_active).length, icon: Archive, color: "bg-slate-100 text-slate-800", selected: status === "archived", select: () => { setStatus(status === "archived" ? "all" : "archived"); setPriceFilter("all"); } },
    { label: "Con precio base", value: providers?.filter(item => item.base_price_amount !== null).length, icon: Tag, color: "bg-blue-50 text-blue-900", selected: priceFilter === "configured", select: () => { setPriceFilter(priceFilter === "configured" ? "all" : "configured"); setStatus("all"); } },
    { label: "Sin configurar", value: providers?.filter(item => item.base_price_amount === null).length, icon: CircleAlert, color: "bg-amber-50 text-amber-900", selected: priceFilter === "missing", select: () => { setPriceFilter(priceFilter === "missing" ? "all" : "missing"); setStatus("all"); } },
  ];
  const fieldLabelClass = "grid min-w-0 gap-1 text-sm font-medium text-slate-800";
  const headingClass = "text-3xl font-bold tracking-tight text-slate-950 md:text-4xl";
  const isEditing = view === "edit";
  const alert = error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>;

  return <>
    {modules.folios && providers && (view === "assignment" || fromAssignment) &&
      <div hidden={view !== "assignment"}>
        <FolioProviderSettings storeId={storeId} providers={providers.filter(item => item.use_folios)}
          onClose={() => { setView("directory"); setFromAssignment(false); }}
          onDetails={id => { const item = providers.find(candidate => candidate.id === id); if (item) openProvider(item, "details"); }} />
      </div>}
    {(isEditing || view === "details") && <form onSubmit={save} key={`${view}:${provider?.id ?? "new"}`} className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className={headingClass}>{isEditing ? provider ? "Editar proveedor" : "Nuevo proveedor" : "Ficha del proveedor"}</h1>
          <p className="mt-1 text-sm text-slate-600">Información comercial, condiciones operativas y usos del proveedor.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={saving} onClick={closeProvider}>{isEditing ? "Cancelar" : "Volver"}</button>
          {isEditing ? <button type="submit" disabled={saving} className={primaryClass}><Save size={17} aria-hidden="true" />{saving ? "Guardando…" : "Guardar cambios"}</button>
            : provider && <button type="button" className={primaryClass} disabled={saving} onClick={() => openProvider(provider, "edit")}><Pencil size={17} aria-hidden="true" /> Editar proveedor</button>}
        </div>
      </header>
      {alert}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(255px,28%)]">
        <div className="grid min-w-0 gap-4">
          <fieldset disabled={saving || !isEditing} className={`${panelClass} p-4 md:p-5`} aria-labelledby="provider-general">
            <h2 id="provider-general" className="mb-4 flex items-center gap-3 text-lg font-bold"><span className={iconClass}><Building2 size={20} aria-hidden="true" /></span>Información general</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
              {fields.slice(0, 11).map(({ key, label, ...props }) => (
                <label key={key} className={`${fieldLabelClass} ${key === "email" || key === "address" ? "sm:col-span-3" : "sm:col-span-2"}`}>
                  <span>{label}{"required" in props && <span className="ml-1 text-red-700">*</span>}</span>
                  <input {...props} className={inputClass} defaultValue={provider?.[key] ?? ""} name={key} />
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={saving || !isEditing} className={`${panelClass} p-4 md:p-5`} aria-labelledby="provider-terms">
            <h2 id="provider-terms" className="mb-4 flex items-center gap-3 text-lg font-bold"><span className={iconClass}><Layers size={20} aria-hidden="true" /></span>Condiciones operativas</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              {fields.slice(11, 14).map(({ key, label, ...props }) =>
                <label key={key} className={fieldLabelClass}>{label}
                  <input {...props} className={inputClass} defaultValue={provider?.[key] ?? ""} name={key} />
                </label>)}
              <label className={`${fieldLabelClass} sm:col-span-3`}>Observaciones
                <textarea className={`${inputClass} min-h-20 py-2`} defaultValue={provider?.notes ?? ""} name="notes" placeholder="Agrega observaciones o detalles adicionales…" />
              </label>
            </div>
          </fieldset>
          {modules.shipping && <fieldset disabled={saving || !isEditing} className={`${panelClass} p-4 md:p-5`}>
            <legend className="px-2 text-base font-bold">Documentos del transportista</legend>
            <label className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <input name="carrier_documents_enabled" type="checkbox" defaultChecked={Boolean(provider?.carrier_documents)} />
              Habilitar BL y etiquetas para los envíos de este proveedor
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={fieldLabelClass}>Título del BL
                <input name="bill_title" maxLength={80} className={inputClass}
                  defaultValue={provider?.carrier_documents?.bill_title ?? ""} placeholder="Conocimiento de embarque (BL)" />
              </label>
              <label className={fieldLabelClass}>Título de la etiqueta
                <input name="label_title" maxLength={60} className={inputClass}
                  defaultValue={provider?.carrier_documents?.label_title ?? ""} placeholder="Etiqueta de transporte" />
              </label>
              <label className={fieldLabelClass}>Origen habitual
                <input name="carrier_origin" maxLength={120} className={inputClass} defaultValue={provider?.carrier_documents?.origin ?? ""} />
              </label>
              <label className={fieldLabelClass}>Destino habitual
                <input name="carrier_destination" maxLength={120} className={inputClass} defaultValue={provider?.carrier_documents?.destination ?? ""} />
              </label>
              <label className={fieldLabelClass}>Código principal de etiqueta
                <select name="label_code" className={inputClass} defaultValue={provider?.carrier_documents?.label_code ?? "reference"}>
                  <option value="reference">Referencia de Perla</option>
                  <option value="hbl">HBL del transportista</option>
                  <option value="postal">Código de envío postal</option>
                </select>
              </label>
            </div>
          </fieldset>}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <fieldset disabled={saving || !isEditing} className={`${panelClass} p-4 md:p-5`} aria-labelledby="provider-uses">
              <h2 id="provider-uses" className="mb-2 flex items-center gap-3 text-lg font-bold"><span className={iconClass}><Container size={20} aria-hidden="true" /></span>Uso del proveedor</h2>
              <p className="mb-4 text-sm text-slate-600">
                {modules.shipping ? "Habilita Envíos para poder asignar tarifas al proveedor desde su ficha." : "Selecciona dónde se puede usar el proveedor."}
              </p>
              <div className="flex flex-wrap gap-2">
                {(modules.folios || provider?.use_folios) && <label className="flex min-h-11 items-center gap-2 rounded-lg bg-blue-50 px-3 text-sm font-medium">
                  <input type="checkbox" name="use_folios" disabled={!modules.folios} className="size-4 accent-blue-700"
                    defaultChecked={provider?.use_folios ?? (use === "folios" || use === "both" || !modules.shipping)} /> Folios
                </label>}
                {(modules.shipping || provider?.use_shipping) && <label className="flex min-h-11 items-center gap-2 rounded-lg bg-blue-50 px-3 text-sm font-medium">
                  <input type="checkbox" name="use_shipping" disabled={!modules.shipping} className="size-4 accent-blue-700"
                    defaultChecked={provider?.use_shipping ?? (use !== "folios" && modules.shipping)} /> Envíos
                </label>}
              </div>
            </fieldset>
            <fieldset disabled={saving || !isEditing} className={`${panelClass} p-4 md:p-5`} aria-labelledby="provider-price" aria-describedby="base-price-note">
              <h2 id="provider-price" className="mb-2 flex items-center gap-3 text-lg font-bold"><span className={iconClass}><Tag size={20} aria-hidden="true" /></span>Precio base (opcional)</h2>
              <p className="mb-4 text-sm text-slate-600">Importe de referencia interna.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className={fieldLabelClass}>Importe
                  <input name="base_price_amount" type="number" min="0" max="9999999999.999999" step="0.000001" placeholder="0.00"
                    className={inputClass} defaultValue={provider?.base_price_amount ?? ""} />
                </label>
                <label className={fieldLabelClass}>Moneda del precio
                  <input name="base_price_currency" maxLength={3} placeholder="USD" className={inputClass} defaultValue={provider?.base_price_currency ?? ""} />
                </label>
                <label className={fieldLabelClass}>Unidad
                  <select name="base_price_unit" className={inputClass} defaultValue={provider?.base_price_unit ?? ""}>
                    <option value="">Selecciona una unidad</option>
                    {Object.entries(priceUnits).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
              </div>
              <p id="base-price-note" className="mt-3 text-xs text-slate-600">Deja el importe vacío para conservarlo como «Sin configurar».</p>
            </fieldset>
          </div>
        </div>
        {provider && <aside className="grid gap-4">
          <section className={`${panelClass} p-4`} aria-label="Resumen de la ficha">
            <div className="space-y-2 rounded-xl bg-blue-50 p-3"><ProviderName name={provider.name} /><StatusBadge active={provider.is_active} /></div>
            <dl className="mt-2 divide-y divide-slate-200 text-sm">
              <div className="space-y-1 py-3"><dt className="text-slate-600">Uso del proveedor</dt><dd><UseBadges provider={provider} /></dd></div>
              <div className="py-3"><dt className="text-slate-600">Precio base</dt><dd className="font-semibold">{providerPrice(provider) ?? "Sin configurar"}</dd></div>
              <div className="py-3"><dt className="text-slate-600">Fecha de registro</dt><dd className="font-semibold">{provider.created_at ? new Date(provider.created_at).toLocaleString("es-US", { dateStyle: "medium", timeStyle: "short" }) : "—"}</dd></div>
              <div className="break-words py-3"><dt className="text-slate-600">Código interno</dt><dd className="font-semibold">{provider.internal_code ?? "—"}</dd></div>
            </dl>
          </section>
          {canChangeStatus(provider) && <section className={`${panelClass} space-y-3 p-4`}>
            <h2 className="flex items-center gap-3 text-lg font-bold"><span className={iconClass}><Zap size={19} aria-hidden="true" /></span>Acciones rápidas</h2>
            <button type="button" disabled={saving} className={`${buttonClass} w-full justify-start`} onClick={() => void changeStatus(provider)}>
              {provider.is_active ? <Archive size={17} aria-hidden="true" /> : <RotateCcw size={17} aria-hidden="true" />}
              {provider.is_active ? "Archivar proveedor" : "Reactivar proveedor"}
            </button>
            <button type="button" disabled={saving} className={`${buttonClass} w-full justify-start border-red-200 bg-red-50 text-red-800 hover:bg-red-100`} onClick={() => void remove(provider)}>
              <Trash2 size={17} aria-hidden="true" /> Eliminar
            </button>
          </section>}
        </aside>}
      </div>
    </form>}
    {view === "details" && modules.shipping && provider?.use_shipping &&
      <ProviderShippingRates key={provider.id} storeId={storeId} providerId={provider.id} editable={provider.is_active} />}
    {view === "directory" && <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div><h1 className={headingClass}>Proveedores</h1><p className="mt-1 text-sm text-slate-600">Administra el directorio, los usos y las condiciones de cada proveedor.</p></div>
        {providers && <div className="flex flex-wrap gap-2">
          {modules.folios && <button type="button" className={buttonClass} disabled={saving} onClick={() => setView("assignment")}><Layers size={17} aria-hidden="true" /> Por servicio</button>}
          <button type="button" className={buttonClass} disabled={!ordered?.length} onClick={() => exportProviders(ordered ?? [])}><Download size={17} aria-hidden="true" /> Exportar</button>
          <button type="button" className={primaryClass} disabled={saving} onClick={() => openProvider("new", "edit")}><Plus size={18} aria-hidden="true" /> Nuevo proveedor</button>
        </div>}
      </header>
      {alert}
      {!providers && !error && <p role="status">Cargando proveedores…</p>}
      {providers && <>
        <section aria-label="Filtros de proveedores" className={`${panelClass} grid items-end gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4 md:p-5`}>
          <label className={fieldLabelClass}>Buscar por nombre
            <span className="relative"><Search size={17} className="pointer-events-none absolute left-3 top-3.5 text-slate-500" aria-hidden="true" />
            <input type="search" className={`${inputClass} pl-9`} placeholder="Buscar proveedor…" value={search} onChange={event => setSearch(event.target.value)} /></span>
          </label>
          <label className={fieldLabelClass}>Uso
            <select value={use} className={inputClass} onChange={event => setUse(event.target.value as UseFilter)}>
              <option value="all">Todos los usos</option>
              {modules.folios && <option value="folios">Folios</option>}
              {modules.shipping && <option value="envios">Envíos</option>}
              {modules.folios && modules.shipping && <option value="both">Folios y Envíos</option>}
            </select>
          </label>
          <label className={fieldLabelClass}>Estado
            <select value={status} className={inputClass} onChange={event => setStatus(event.target.value)}>
              <option value="all">Todos los estados</option><option value="active">Activos</option><option value="archived">Archivados</option>
            </select>
          </label>
          <div className="flex items-center gap-3 rounded-xl bg-blue-100 p-3 text-blue-950"><Building2 size={23} aria-hidden="true" /><div className="text-sm">Total de proveedores <strong className="block text-xl leading-tight">{providers.length}</strong></div></div>
        </section>
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(220px,23%)]">
          <section className={`${panelClass} overflow-hidden p-3 sm:p-4`} aria-label="Directorio de proveedores" aria-busy={saving}>
            {priceFilter !== "all" && <button type="button" className={`${buttonClass} mb-3`} onClick={() => setPriceFilter("all")}>Quitar filtro de precio base</button>}
            <div role="region" aria-label="Tabla de proveedores" tabIndex={0} className="overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-blue-600">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-100 text-xs text-slate-800">
                  <tr>
                    {([["Proveedor", "name"], ["Estado", "status"], ["Usos"], ["Precio base", "price"], ["Moneda"], ["Plazo de liquidación", "days"], ["Contacto"], ["Acciones"]] as const).map(([label, key]) =>
                      <th key={label} scope="col" className="px-2 py-2.5" aria-sort={key === sort.key ? sort.descending ? "descending" : "ascending" : undefined}>
                        {key ? <button type="button" className="min-h-8 text-left hover:text-blue-800" onClick={() => setSort({ key, descending: key === sort.key && !sort.descending })}>{label} <span aria-hidden="true">{key === sort.key ? sort.descending ? "↓" : "↑" : "↕"}</span></button> : label}
                      </th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {ordered?.map(item => <tr key={item.id} className="hover:bg-blue-50/50">
                    <th scope="row" className="min-w-36 px-2 py-3"><ProviderName name={item.name} /></th>
                    <td className="px-2 py-3"><StatusBadge active={item.is_active} /></td>
                    <td className="min-w-18 px-2 py-3"><UseBadges provider={item} /></td>
                    <td className="min-w-20 px-2 py-3 tabular-nums">{providerPrice(item) ?? "—"}</td>
                    <td className="px-2 py-3">{item.currency ?? "—"}</td>
                    <td className="px-2 py-3 whitespace-nowrap">{item.settlement_days === null ? "—" : `${item.settlement_days} días`}</td>
                    <td className="min-w-20 px-2 py-3 [overflow-wrap:anywhere]"><div>{item.contact_name ?? "—"}</div><div className="text-xs text-slate-600">{item.phone || item.whatsapp || item.email || "—"}</div></td>
                    <td className="px-2 py-3">
                      <div className="flex gap-1">
                        <button type="button" disabled={saving} className={iconButtonClass} title="Ver ficha" aria-label={`Ver ficha de ${item.name}`} onClick={() => openProvider(item, "details")}><Eye size={16} /></button>
                        <button type="button" disabled={saving} className={iconButtonClass} title="Editar" aria-label={`Editar ${item.name}`} onClick={() => openProvider(item, "edit")}><Pencil size={16} /></button>
                        {canChangeStatus(item) && <>
                          <button type="button" disabled={saving} className={iconButtonClass} title={item.is_active ? "Archivar" : "Reactivar"} aria-label={`${item.is_active ? "Archivar" : "Reactivar"} ${item.name}`} onClick={() => void changeStatus(item)}>
                            {item.is_active ? <Archive size={16} /> : <RotateCcw size={16} />}
                          </button>
                          <button type="button" disabled={saving} className={`${iconButtonClass} text-red-800`} title="Eliminar" aria-label={`Eliminar ${item.name}`} onClick={() => void remove(item)}><Trash2 size={16} /></button>
                        </>}
                      </div>
                    </td>
                  </tr>)}
                  {ordered?.length === 0 && <tr><td colSpan={8} className="p-6 text-slate-600">{providers.length ? "No hay proveedores que coincidan con los filtros." : "Todavía no hay proveedores en el directorio."}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          <aside className={`${panelClass} p-4`}>
            <h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-slate-950"><Layers size={19} className="text-blue-800" aria-hidden="true" /> Resumen del directorio</h2>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
              {summaries.map(({ label, value, icon: Icon, color, selected, select }) => <button key={label}
                type="button" aria-pressed={selected} onClick={select} className={`flex items-center gap-3 rounded-xl p-3 text-left hover:ring-1 hover:ring-blue-600 focus-visible:outline-2 focus-visible:outline-blue-600 ${color} ${selected ? "ring-2 ring-blue-600" : ""}`}>
                <Icon size={22} aria-hidden="true" /><span className="flex-1 text-sm font-medium">{label}<strong className="block text-xl leading-tight">{value}</strong></span><ChevronRight size={17} aria-hidden="true" />
              </button>)}
            </div>
          </aside>
        </div>
      </>}
    </div>}
  </>;
}
