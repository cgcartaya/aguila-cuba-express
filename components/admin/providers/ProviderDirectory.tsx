"use client";

import { useEffect, useState, type FormEvent } from "react";
import FolioProviderSettings from "./FolioProviderSettings";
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
  { key: "payment_terms", label: "Condiciones de pago" },
  { key: "currency", label: "Moneda de liquidación (USD, CUP)", maxLength: 3, pattern: "[A-Za-z]{3}" },
  { key: "settlement_days", label: "Plazo de liquidación en días", type: "number", min: 0, max: 2147483647 },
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

const priceUnits = {
  lb: "por libra",
  kg: "por kilogramo",
  box: "por caja",
  unit: "por unidad",
  fixed: "tarifa fija",
} as const;

type UseFilter = "all" | "folios" | "envios" | "both";
type Provider = {
  use_folios: boolean;
  use_shipping: boolean;
  base_price_amount: number | null;
  base_price_currency: string | null;
  base_price_unit: keyof typeof priceUnits | null;
  id: string;
  is_active: boolean;
  name: string;
} & Record<(typeof fields)[number]["key"], string | number | null>;

const inputClass = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600";
const buttonClass = "min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50";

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
    if (!editor || saving) return;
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

    const values = {
      ...payload,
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
      setEditor(null);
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
      else updateList(data);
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
      else setProviders(previous => previous?.filter(({ id }) => id !== item.id) ?? null);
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
    (use === "all" || (use === "folios" && item.use_folios) || (use === "envios" && item.use_shipping)
      || (use === "both" && item.use_folios && item.use_shipping))
  );
  const canChangeStatus = (item: Provider) =>
    (!item.use_shipping || modules.shipping) && (!item.use_folios || modules.folios);

  return (
    <>
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-slate-900">Directorio</h2>
          {providers && !editor && <button type="button" disabled={saving} className={buttonClass} onClick={() => { setError(""); setEditor("new"); }}>Agregar proveedor</button>}
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {!providers && !error && <p role="status">Cargando proveedores…</p>}
        {editor ? (
          <form onSubmit={save} className="space-y-4" key={provider?.id ?? "new"}>
            <h3 className="font-semibold">{provider ? "Editar proveedor" : "Nuevo proveedor"}</h3>
            <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map(({ key, label, ...props }) => (
                <label key={key} className="min-w-0 space-y-1 text-sm font-medium">
                  <span>{label}</span>
                  {key === "notes"
                    ? <textarea className={inputClass} defaultValue={provider?.[key] ?? ""} name={key} />
                    : <input {...props} className={inputClass} defaultValue={provider?.[key] ?? ""} name={key} />}
                </label>
              ))}
            </fieldset>
            <fieldset disabled={saving} className="flex flex-wrap gap-x-6">
              <legend className="text-sm font-semibold">Uso del proveedor</legend>
              {(modules.folios || provider?.use_folios) && <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" name="use_folios" disabled={!modules.folios}
                  defaultChecked={provider?.use_folios ?? (use === "folios" || use === "both" || !modules.shipping)} />
                Folios
              </label>}
              {(modules.shipping || provider?.use_shipping) && <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" name="use_shipping" disabled={!modules.shipping}
                  defaultChecked={provider?.use_shipping ?? (use !== "folios" && modules.shipping)} />
                Envíos
              </label>}
            </fieldset>
            <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-3" aria-describedby="base-price-note">
              <legend className="mb-2 text-sm font-semibold">Precio base (opcional)</legend>
              <label className="space-y-1 text-sm font-medium">Importe
                <input name="base_price_amount" type="number" min="0" max="9999999999.999999" step="0.000001"
                  className={inputClass} defaultValue={provider?.base_price_amount ?? ""} />
              </label>
              <label className="space-y-1 text-sm font-medium">Moneda del precio base
                <input name="base_price_currency" maxLength={3} placeholder="USD"
                  className={inputClass} defaultValue={provider?.base_price_currency ?? ""} />
              </label>
              <label className="space-y-1 text-sm font-medium">Unidad
                <select name="base_price_unit" className={inputClass} defaultValue={provider?.base_price_unit ?? ""}>
                  <option value="">Selecciona una unidad</option>
                  {Object.entries(priceUnits).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <p id="base-price-note" className="text-sm text-slate-600 sm:col-span-3">Referencia interna. Deja el importe vacío para conservarlo como «Sin configurar».</p>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={saving} className="min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50">
                {saving ? "Guardando…" : "Guardar proveedor"}
              </button>
              <button type="button" disabled={saving} className={buttonClass} onClick={() => { setEditor(null); setError(""); }}>Cancelar</button>
            </div>
          </form>
        ) : (
          <>
            {providers && <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm font-medium">Buscar por nombre
                <input type="search" className={inputClass} value={search} onChange={event => setSearch(event.target.value)} />
              </label>
              <label className="space-y-1 text-sm font-medium">Uso
                <select value={use} className={inputClass} onChange={event => setUse(event.target.value as UseFilter)}>
                  <option value="all">Todos los usos</option>
                  {modules.folios && <option value="folios">Folios</option>}
                  {modules.shipping && <option value="envios">Envíos</option>}
                  {modules.folios && modules.shipping && <option value="both">Folios y Envíos</option>}
                </select>
              </label>
              <label className="space-y-1 text-sm font-medium">Estado
                <select value={status} className={inputClass} onChange={event => setStatus(event.target.value)}>
                  <option value="all">Todos los estados</option>
                  <option value="active">Activos</option>
                  <option value="archived">Archivados</option>
                </select>
              </label>
            </div>}
            {matching?.length === 0 && <p className="text-sm text-slate-600">No hay proveedores que coincidan con los filtros.</p>}
            <ul className="divide-y divide-slate-200" aria-busy={saving}>
              {matching?.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 break-words">
                    <p className="font-semibold text-slate-900">{item.name}</p>
                    <p className="text-sm text-slate-600">
                      {item.is_active ? "Activo" : "Archivado"} · {item.use_folios && item.use_shipping ? "Folios y Envíos" : item.use_folios ? "Folios" : "Envíos"}
                      {item.internal_code && ` · ${item.internal_code}`}
                    </p>
                    <p className="text-sm text-slate-600">Precio base · {item.base_price_amount !== null && item.base_price_unit
                      ? `${item.base_price_amount.toLocaleString("es", { maximumFractionDigits: 6 })} ${item.base_price_currency} · ${priceUnits[item.base_price_unit]}`
                      : "Sin configurar"}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={saving} className={buttonClass} aria-label={`Editar ${item.name}`}
                      onClick={() => { setError(""); setEditor(item); }}>Editar</button>
                    {canChangeStatus(item) && <>
                      <button type="button" disabled={saving} className={buttonClass} onClick={() => void changeStatus(item)}>
                        {item.is_active ? "Archivar" : "Reactivar"}
                      </button>
                      <button type="button" disabled={saving} className={buttonClass} onClick={() => void remove(item)}>Borrar</button>
                    </>}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {modules.folios && (initialUse === "folios" || use === "folios") && providers &&
        <FolioProviderSettings storeId={storeId} providers={providers.filter(item => item.use_folios && item.is_active)} />}
    </>
  );
}
