"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { canAccessAdminPath } from "@/lib/admin/navigation-access";
import { lineChoices, type LineType } from "@/lib/luxury/folio-services";
import { supabase } from "@/lib/supabase";

type Option = { id: string; name: string; active: boolean };

export default function FolioCatalogPage() {
  const { catalog } = useParams<{ catalog: string }>();
  const { access, store, isSuperAdmin, loading } = useAdminAccess();
  const { store: selected, loading: storeLoading } = useStore();
  const agency = isSuperAdmin ? selected || store : store;
  const kind = catalog === "proveedores" ? "provider" : catalog === "formas-de-pago" ? "method" : null;

  if (loading || storeLoading) return <p role="status">Cargando agencia…</p>;
  if (!kind || agency?.slug !== "luxury-travel-point" || !agency.module_shipping_enabled
    || !canAccessAdminPath("/admin/folios", access?.storeMembership ?? null, isSuperAdmin)) {
    return <p className="p-6">Catálogo no disponible.</p>;
  }
  return <Catalog key={agency.id + kind} storeId={agency.id} kind={kind} />;
}

function Catalog({ storeId, kind }: { storeId: string; kind: "provider" | "method" }) {
  const [options, setOptions] = useState<Option[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const label = kind === "provider" ? "Proveedor" : "Forma de pago";

  useEffect(() => {
    let current = true;
    void (async () => {
      const result = await supabase.from("luxury_folio_options").select("id,name,active")
        .eq("store_id", storeId).eq("kind", kind).order("name").returns<Option[]>();
      if (!current) return;
      setOptions(result.data ?? []);
      setError(result.error?.message ?? "");
      setBusy(false);
    })();
    return () => { current = false; };
  }, [storeId, kind]);

  async function save(option?: Option) {
    if (busy) return;
    const value = name.trim();
    if (!option && !value) return;
    setBusy(true);
    setError("");
    try {
      const table = supabase.from("luxury_folio_options");
      const query = option
        ? table.update({ active: !option.active }).eq("store_id", storeId).eq("kind", kind).eq("id", option.id)
        : table.insert({ store_id: storeId, kind, name: value });
      const { data, error: cause } = await query.select("id,name,active").single<Option>();
      if (cause || !data) throw new Error(cause?.code === "23505" ? "Ese nombre ya existe. Si está inactivo, puedes reactivarlo." : cause?.message || "No se pudo guardar.");
      setOptions(current => [...current.filter(item => item.id !== data.id), data].sort((a, b) => a.name.localeCompare(b.name, "es")));
      if (!option) setName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="mx-auto max-w-4xl space-y-5 p-5">
    <h1 className="text-3xl font-black text-slate-950">{kind === "provider" ? "Proveedores" : "Formas de pago"}</h1>
    <form className="flex flex-wrap items-end gap-3 rounded-2xl border bg-white p-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="flex-1 text-sm font-bold">{label}
        <input required maxLength={100} className="mt-1 block w-full rounded-xl border p-2.5" value={name} onChange={event => setName(event.target.value)} />
      </label>
      <button disabled={busy || !name.trim()} className="rounded-xl bg-slate-950 px-4 py-2.5 font-bold text-white disabled:opacity-50">Agregar</button>
    </form>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {kind === "provider" && <FolioProviderSettings storeId={storeId} providers={options.filter(option => option.active)} />}
    <ul aria-busy={busy} className="divide-y rounded-2xl border bg-white px-4">
      {options.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <span><strong>{item.name}</strong> · {item.active ? "Activo" : "Inactivo"}</span>
        <button type="button" disabled={busy} onClick={() => void save(item)} className="rounded-lg border px-3 py-2 font-bold disabled:opacity-50">
          {item.active ? "Desactivar" : "Reactivar"}
        </button>
      </li>)}
      {!busy && !error && !options.length && <li className="py-4">Todavía no hay opciones registradas.</li>}
    </ul>
  </main>;
}

function FolioProviderSettings({ storeId, providers }: {
  storeId: string;
  providers: Option[];
}) {
  const [settings, setSettings] = useState<{ canManage: boolean; rules: Record<string, string[]> } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [kind, setKind] = useState<LineType>("shipment");
  const [selection, setSelection] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const ids = (selection ?? settings?.rules[kind] ?? []).filter(id => providers.some(provider => provider.id === id));
  const configurable = lineChoices.filter(([key]) => !["tax", "discount", "surcharge"].includes(key));

  useEffect(() => {
    let current = true;
    void (async () => {
      const [access, rules] = await Promise.all([
        supabase.rpc("luxury_folio_settings", { p_store: storeId }),
        supabase.rpc("get_luxury_folio_service_providers", { p_store: storeId }),
      ]);
      if (!current) return;
      if (access.error || rules.error) setLoadError(true);
      else setSettings({ canManage: Boolean(access.data?.canManage), rules: rules.data ?? {} });
    })();
    return () => { current = false; };
  }, [storeId]);

  async function save() {
    setBusy(true);
    setFeedback(null);
    const { error } = await supabase.rpc("set_luxury_folio_service_providers", {
      p_store: storeId, p_kind: kind, p_ids: ids,
    });
    if (!error) {
      setSettings(current => current && ({
        ...current,
        rules: { ...current.rules, [kind]: ids },
      }));
      setSelection(null);
    }
    setFeedback({ ok: !error, message: error ? "No se pudo guardar la configuración." : "Proveedores guardados." });
    setBusy(false);
  }

  if (loadError) return <p role="alert" className="text-red-700">No se pudo cargar la configuración de proveedores por servicio.</p>;
  if (!settings) return <p role="status" className="text-sm">Cargando proveedores por servicio…</p>;
  if (!settings.canManage) return null;

  return <details className="space-y-3 rounded-2xl border bg-white p-4">
    <summary className="cursor-pointer font-bold">Proveedores por servicio</summary>
    <label className="block text-sm font-semibold">Servicio
      <select className="mt-1 block w-full rounded-xl border p-2.5" value={kind} disabled={busy} onChange={event => {
        setKind(event.target.value as LineType);
        setSelection(null);
        setFeedback(null);
      }}>
        {configurable.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    <fieldset className="space-y-1" disabled={busy}>
      <legend className="text-sm font-semibold">Proveedores del servicio</legend>
      {!providers.length && <p className="text-sm text-slate-600">Agrega o reactiva un proveedor en esta página.</p>}
      {providers.map(provider => <label key={provider.id} className="flex min-h-9 items-center gap-2 text-sm">
        <input type="checkbox" checked={ids.includes(provider.id)} onChange={event => {
          setSelection(event.target.checked ? [...ids, provider.id] : ids.filter(id => id !== provider.id));
          setFeedback(null);
        }} />
        {provider.name}
      </label>)}
    </fieldset>
    {ids.length > 0 && <label className="block text-sm font-semibold">Proveedor predeterminado
      <select className="mt-1 block w-full rounded-xl border p-2.5" value={ids[0]} disabled={busy} onChange={event => {
        const first = event.target.value;
        setSelection([first, ...ids.filter(id => id !== first)]);
        setFeedback(null);
      }}>
        {providers.filter(provider => ids.includes(provider.id)).map(provider =>
          <option key={provider.id} value={provider.id}>{provider.name}</option>)}
      </select>
    </label>}
    <button type="button" className="rounded-xl bg-slate-950 px-4 py-2.5 font-bold text-white disabled:opacity-50" disabled={busy || selection === null} onClick={() => void save()}>
      Guardar proveedores
    </button>
    {feedback && <p role={feedback.ok ? "status" : "alert"} className="text-sm">{feedback.message}</p>}
  </details>;
}
