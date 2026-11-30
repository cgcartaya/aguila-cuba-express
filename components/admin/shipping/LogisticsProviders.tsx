"use client";

import { useEffect, useState, type FormEvent } from "react";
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
  { key: "currency", label: "Código de moneda (USD, CUP)", maxLength: 3, pattern: "[A-Za-z]{3}" },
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

type Provider = {
  id: string;
  is_active: boolean;
  name: string;
} & Record<(typeof fields)[number]["key"], string | number | null>;

const inputClass = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600";
const buttonClass = "min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50";

export default function LogisticsProviders({ storeId }: { storeId: string }) {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [editor, setEditor] = useState<Provider | "new" | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    async function load() {
      const result = await supabase.from("shipping_logistics_providers")
        .select("*").eq("store_id", storeId).order("name").returns<Provider[]>();
      if (!current) return;
      if (result.error) setError("No se pudieron cargar los proveedores. Vuelve a abrir esta sección para reintentar.");
      else setProviders(result.data);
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

    const values = { ...payload, is_active: form.has("is_active") };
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
          ? "Ya existe un proveedor con ese código interno."
          : "No se pudo guardar el proveedor. Revisa los datos y tus permisos.");
        return;
      }
      setProviders((previous) => [...(previous ?? []).filter(({ id }) => id !== data.id), data]
        .sort((first, second) => first.name.localeCompare(second.name, "es")));
      setEditor(null);
    } finally {
      setSaving(false);
    }
  }

  const provider = editor === "new" ? null : editor;
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-slate-900">Proveedores logísticos</h2>
        {providers && !editor && <button type="button" className={buttonClass} onClick={() => { setError(""); setEditor("new"); }}>Agregar proveedor</button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!providers && !error && <p role="status">Cargando proveedores…</p>}
      {providers?.length === 0 && !editor && <p className="text-sm text-slate-600">Todavía no hay proveedores registrados.</p>}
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
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="is_active" defaultChecked={provider?.is_active ?? true} />
              Proveedor activo
            </label>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className="min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50">
              {saving ? "Guardando…" : "Guardar proveedor"}
            </button>
            <button type="button" disabled={saving} className={buttonClass} onClick={() => { setEditor(null); setError(""); }}>Cancelar</button>
          </div>
        </form>
      ) : (
        <ul className="divide-y divide-slate-200">
          {providers?.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 break-words">
                <p className="font-semibold text-slate-900">{item.name}</p>
                <p className="text-sm text-slate-600">{item.is_active ? "Activo" : "Inactivo"}{item.internal_code && ` · ${item.internal_code}`}</p>
              </div>
              <button type="button" className={buttonClass} aria-label={`Editar ${item.name}`} onClick={() => { setError(""); setEditor(item); }}>Editar</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
