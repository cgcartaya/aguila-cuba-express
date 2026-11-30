"use client";

import { useEffect, useState } from "react";
import { lineChoices, type LineType } from "@/lib/luxury/folio-services";
import { supabase } from "@/lib/supabase";

import { ArrowLeft, Check, CheckCircle2, Info, Layers, Search, Users, X } from "lucide-react";
import {
  buttonClass, iconClass, inputClass, panelClass, primaryClass,
  ProviderName, providerPrice, StatusBadge, UseBadges, type ProviderDisplay,
} from "./provider-ui";

export default function FolioProviderSettings({ storeId, providers, onClose, onDetails }: {
  storeId: string;
  providers: ProviderDisplay[];
  onClose: () => void;
  onDetails: (id: string) => void;
}) {
  const [settings, setSettings] = useState<{ canManage: boolean; rules: Record<string, string[]> } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [kind, setKind] = useState<LineType>("shipment");
  const [selection, setSelection] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const eligible = providers.filter(provider => provider.is_active);
  const ids = (selection ?? settings?.rules[kind] ?? []).filter(id => eligible.some(provider => provider.id === id));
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
    try {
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
    } finally {
      setBusy(false);
    }
  }

  const name = configurable.find(([key]) => key === kind)?.[1];
  const matching = providers.filter(provider =>
    provider.name.toLocaleLowerCase("es").includes(search.trim().toLocaleLowerCase("es")) &&
    (status === "all" || provider.is_active === (status === "active"))
  );
  const visibleIds = matching.filter(provider => provider.is_active).map(provider => provider.id);
  const selectedAll = visibleIds.length > 0 && visibleIds.every(id => ids.includes(id));
  const totals = [
    { label: "Asignados", value: ids.length, icon: CheckCircle2, color: "bg-green-50 text-green-900" },
    { label: "Disponibles", value: eligible.length - ids.length, icon: Layers, color: "bg-blue-50 text-blue-900" },
    { label: "Total", value: providers.length, icon: Users, color: "bg-blue-100 text-blue-950" },
  ];
  function updateSelection(next: string[]) {
    setSelection(next);
    setFeedback(null);
  }

  return <section className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-950 md:text-4xl">Proveedores por servicio</h1>
        <p className="mt-1 text-sm text-slate-600">Asigna los proveedores que participan en cada servicio de Folios.</p>
      </div>
      <button type="button" className={buttonClass} disabled={busy} onClick={onClose}><ArrowLeft size={17} aria-hidden="true" /> Volver al directorio</button>
    </header>
    {loadError && <p role="alert" className="text-red-800">No se pudo cargar la configuración de proveedores por servicio.</p>}
    {!settings && !loadError && <p role="status">Cargando proveedores por servicio…</p>}
    {settings && !settings.canManage && <p>Tu usuario no tiene permiso para gestionar proveedores por servicio.</p>}
    {settings?.canManage && <>
      <div className={`${panelClass} grid items-end gap-4 p-4 md:p-5 lg:grid-cols-[1fr_1fr_1.6fr]`}>
        <label className="grid min-w-0 gap-1 text-sm font-medium">Servicio
          <select className={inputClass} value={kind} disabled={busy} onChange={event => {
            setKind(event.target.value as LineType);
            setSelection(null);
            setFeedback(null);
          }}>
            {configurable.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-medium">Buscar proveedor
          <span className="relative"><Search size={17} className="pointer-events-none absolute left-3 top-3.5 text-slate-500" aria-hidden="true" />
          <input type="search" className={`${inputClass} pl-9`} placeholder="Buscar proveedor…" value={search} onChange={event => setSearch(event.target.value)} /></span>
        </label>
        <div className="grid grid-cols-3 gap-2">
          {totals.map(({ label, value, icon: Icon, color }) => <div key={label} className={`flex flex-wrap items-center gap-2 rounded-xl p-2.5 ${color}`}>
            <Icon size={20} aria-hidden="true" /><div className="text-xs">{label}<strong className="block text-xl">{value}</strong></div>
          </div>)}
        </div>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={`${panelClass} space-y-3 p-4 md:p-5`}>
          <h2 className="text-xl font-bold">Proveedores disponibles</h2>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex min-h-11 items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={selectedAll} disabled={busy || !visibleIds.length} className="size-4 accent-blue-700" onChange={() => updateSelection(
                selectedAll ? ids.filter(id => !visibleIds.includes(id)) : [...new Set([...ids, ...visibleIds])]
              )} /> Seleccionar visibles
            </label>
            <button type="button" className={buttonClass} disabled={busy || !ids.length} onClick={() => updateSelection([])}>Limpiar</button>
            <label className="flex items-center gap-2 text-sm font-medium sm:ml-auto">Estado
              <select className={inputClass} value={status} onChange={event => setStatus(event.target.value)}>
                <option value="all">Todos</option><option value="active">Activos</option><option value="archived">Archivados</option>
              </select>
            </label>
          </div>
          <div role="region" aria-label="Tabla de proveedores disponibles" tabIndex={0} className="overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-blue-600">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-100 text-xs text-slate-800">
                <tr>{["Seleccionar", "Proveedor", "Uso", "Estado", "Precio base", "Ficha"].map((heading, index) =>
                  <th key={heading} scope="col" className="px-2 py-3">{index === 0 || index === 5 ? <span className="sr-only">{heading}</span> : heading}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {matching.map(provider => <tr key={provider.id} className={ids.includes(provider.id) ? "bg-blue-50" : "hover:bg-slate-50"}>
                  <td className="px-2 py-2">
                    <input type="checkbox" aria-label={`Asignar ${provider.name}`} checked={ids.includes(provider.id)} disabled={busy || !provider.is_active}
                      className="size-4 accent-blue-700" onChange={event => updateSelection(event.target.checked ? [...ids, provider.id] : ids.filter(id => id !== provider.id))} />
                  </td>
                  <th scope="row" className="min-w-36 px-2 py-2"><ProviderName name={provider.name} /></th>
                  <td className="min-w-18 px-2 py-2"><UseBadges provider={provider} /></td>
                  <td className="px-2 py-2"><StatusBadge active={provider.is_active} /></td>
                  <td className="px-2 py-2">{providerPrice(provider) ?? "—"}</td>
                  <td className="px-2 py-2"><button type="button" title="Ver ficha" aria-label={`Ver ficha de ${provider.name}`}
                    className={`${buttonClass} size-11 px-0`} disabled={busy} onClick={() => onDetails(provider.id)}><Info size={17} aria-hidden="true" /></button></td>
                </tr>)}
                {!matching.length && <tr><td colSpan={6} className="px-3 py-5 text-slate-600">No hay proveedores que coincidan con los filtros.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <aside className={`${panelClass} space-y-4 p-4 md:p-5`}>
          <h2 className="flex items-center gap-3 text-lg font-bold"><span className={iconClass}><Layers size={21} aria-hidden="true" /></span>
            <span className="flex-1">Asignados a {name}</span><span className="rounded-full bg-blue-100 px-3 py-1 text-sm text-blue-900">{ids.length}</span>
          </h2>
          {ids.length === 0 && <p className="text-sm text-slate-600">Aún no hay proveedores seleccionados para este servicio.</p>}
          {ids.length > 0 && <>
            <ul className="grid gap-2">
              {ids.map((id, index) => {
                const provider = eligible.find(item => item.id === id);
                if (!provider) return null;
                return <li key={id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
                  <ProviderName name={provider.name} />
                  <div className="ml-auto flex items-center gap-2">
                    {index === 0 && <span className="rounded-full bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-900">Predeterminado</span>}
                    <button type="button" title="Quitar asignación" aria-label={`Quitar a ${provider.name}`} disabled={busy} className={`${buttonClass} size-11 px-0`}
                      onClick={() => updateSelection(ids.filter(candidate => candidate !== id))}><X size={17} aria-hidden="true" /></button>
                  </div>
                </li>;
              })}
            </ul>
            <label className="grid gap-1 text-sm font-medium">Proveedor predeterminado
              <select className={inputClass} value={ids[0]} disabled={busy} onChange={event => {
                const first = event.target.value;
                updateSelection([first, ...ids.filter(id => id !== first)]);
              }}>
                {eligible.filter(provider => ids.includes(provider.id)).map(provider =>
                  <option key={provider.id} value={provider.id}>{provider.name}</option>)}
              </select>
            </label>
          </>}
          <p className="flex gap-2 rounded-xl bg-blue-50 p-3 text-sm text-blue-950"><Info size={19} className="shrink-0" aria-hidden="true" />
            Los proveedores asignados estarán disponibles al registrar este servicio en Folios.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} disabled={busy || selection === null} onClick={() => { setSelection(null); setFeedback(null); }}>Cancelar</button>
            <button type="button" className={primaryClass} disabled={busy || selection === null} onClick={() => void save()}>
              <Check size={17} aria-hidden="true" /> {busy ? "Guardando…" : "Guardar asignación"}
            </button>
          </div>
          {feedback && <p role={feedback.ok ? "status" : "alert"} className={`text-sm ${feedback.ok ? "text-green-800" : "text-red-800"}`}>{feedback.message}</p>}
        </aside>
      </div>
    </>}
  </section>;
}
