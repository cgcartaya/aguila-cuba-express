"use client";

import { useEffect, useState } from "react";
import { lineChoices, type LineType } from "@/lib/luxury/folio-services";
import { supabase } from "@/lib/supabase";

type Option = { id: string; name: string };

export default function FolioProviderSettings({ storeId, providers }: {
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
