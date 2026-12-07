"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { wfZasCustomsData, wfZasFixedSaleReferences, type ZasCustomsValue } from "@/lib/shipping/wf-zas-customs-data";

const modes = { air: "Aéreo", sea: "Marítimo", express: "Express" } as const;
type Mode = keyof typeof modes;
const modeKeys = Object.keys(modes) as Mode[];
const columns = { air: 3, sea: 4, express: 5 } as const;
const pageSize = 12;
const money = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const articles = wfZasCustomsData.map((row, id) => ({ row, id, search: normalize(row.slice(0, 2).join(" ")) }));

type Override = { amount_cents: number | null; restricted: boolean; inherited: boolean };
type Overrides = Record<string, Override>;
type Draft = Record<Mode, { amount: string; restricted: boolean }>;
const key = (article: string, mode: Mode) => `${mode}|${article}`;
const field = "min-h-10 w-28 rounded-lg border border-slate-300 px-2 py-1 text-sm";
const button = "min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold disabled:opacity-50";

function effective(base: ZasCustomsValue, override?: Override): ZasCustomsValue {
  if (!override) return base;
  return override.restricted ? "restricted" : override.amount_cents;
}

export default function WfZasCustomsCatalog({ storeId, transportMode, onSelect, canEdit = false }: {
  storeId?: string | null;
  transportMode?: string | null;
  onSelect?: (description: string, amount: number) => void;
  canEdit?: boolean;
}) {
  const [browseMode, setBrowseMode] = useState<Mode>("sea");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [overrides, setOverrides] = useState<Overrides>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const editable = canEdit && !onSelect && Boolean(storeId);

  useEffect(() => {
    if (!storeId) return;
    let active = true;
    void supabase.rpc("get_shipping_customs_overrides", { p_store: storeId }).then(({ data, error }) => {
      if (!active) return;
      if (error) {
        setError("No se pudieron cargar los cambios de aranceles de la agencia; se muestran los valores del PDF.");
        return;
      }
      const rows = (data ?? []) as { article: string; mode: Mode; amount_cents: number | null; restricted: boolean; inherited: boolean }[];
      setOverrides(Object.fromEntries(rows.map(row => [key(row.article, row.mode),
        { amount_cents: row.amount_cents, restricted: row.restricted, inherited: row.inherited }])));
    });
    return () => { active = false; };
  }, [storeId]);

  const terms = useMemo(() => normalize(query).trim().split(/\s+/).filter(Boolean), [query]);
  const mode = onSelect ? transportMode : browseMode;
  if (mode !== "air" && mode !== "sea" && mode !== "express") {
    return <p className="text-sm text-slate-600">Selecciona una modalidad aérea, marítima o express para ver sus aranceles.</p>;
  }

  const results = articles.filter(article => terms.every(term => article.search.includes(term)));
  const resetSelection = () => { setPage(0); setSelected(null); setQuantity("1"); setUnitPrice(""); setEditing(null); };
  const units = Number(quantity);
  const valueFor = (id: number, m: Mode) => effective(wfZasCustomsData[id][columns[m]], overrides[key(wfZasCustomsData[id][0], m)]);

  function startEdit(id: number) {
    setEditing(id);
    setNotice("");
    setError("");
    setDraft(Object.fromEntries(modeKeys.map(m => {
      const value = valueFor(id, m);
      return [m, { amount: typeof value === "number" ? (value / 100).toFixed(2) : "", restricted: value === "restricted" }];
    })) as Draft);
  }

  async function saveEdit(id: number, reset = false) {
    if (!storeId || !draft || busy) return;
    const [name] = wfZasCustomsData[id];
    const rows = modeKeys.map(m => {
      const base = wfZasCustomsData[id][columns[m]];
      const cents = Math.round(Number(draft[m].amount) * 100);
      const value: ZasCustomsValue = draft[m].restricted ? "restricted" : draft[m].amount.trim() ? cents : null;
      return { m, base, value, cents };
    });
    if (!reset && rows.some(r => !draft[r.m].restricted && draft[r.m].amount.trim()
      && (!/^\d+(?:\.\d{1,2})?$/.test(draft[r.m].amount.trim()) || r.cents <= 0 || r.cents > 10_000_000))) {
      setError("Escribe importes en USD mayores que 0, con hasta dos decimales.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const table = supabase.from("shipping_customs_mode_overrides");
      // Solo se guarda lo que difiere del PDF; lo igual al PDF o vacío vuelve al valor base.
      const upserts = reset ? [] : rows.filter(r => r.value !== null && r.value !== r.base)
        .map(r => ({ store_id: storeId, article: name, mode: r.m,
          amount_cents: r.value === "restricted" ? null : r.value as number, restricted: r.value === "restricted" }));
      const removals = reset ? modeKeys : rows.filter(r => r.value === null || r.value === r.base).map(r => r.m);
      if (removals.length) {
        const { error } = await table.delete().eq("store_id", storeId).eq("article", name).in("mode", removals);
        if (error) throw error;
      }
      if (upserts.length) {
        const { error } = await table.upsert(upserts);
        if (error) throw error;
      }
      setOverrides(current => {
        const next = { ...current };
        for (const m of removals) delete next[key(name, m)];
        for (const row of upserts) next[key(name, row.mode)] = { amount_cents: row.amount_cents, restricted: row.restricted, inherited: false };
        return next;
      });
      setEditing(null);
      setNotice(reset ? `«${name}» vuelve a los valores del PDF.` : `Aranceles de «${name}» guardados.`);
    } catch {
      setError("No se pudo guardar. Revisa que tengas permiso para editar los ajustes de envíos.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3 rounded-2xl border bg-white p-4">
    <h2 className="font-bold">Aranceles de WF Cargo · {modes[mode]}</h2>
    {editable && <p className="text-sm text-slate-600">Pulsa <strong>Editar</strong> en un artículo para cambiar su arancel en cada modalidad o marcarlo como restringido. Los cambios se usan al facturar.</p>}
    {!onSelect && <label className="block text-sm font-semibold">Modalidad
      <select className="ml-2 rounded border p-2" value={browseMode} onChange={event => {
        setBrowseMode(event.target.value as Mode);
        resetSelection();
      }}>
        {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>}
    <label className="block text-sm font-semibold">Buscar artículo
      <input type="search" className="mt-1 block w-full rounded-lg border p-2" value={query}
        onChange={event => { setQuery(event.target.value); resetSelection(); }}
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
    {!results.length && <p className="text-sm">No se encontraron artículos.</p>}
    <ul className="divide-y">
      {results.slice(page * pageSize, (page + 1) * pageSize).map(({ row, id }) => {
        const [name, category, unit] = row;
        const value = valueFor(id, mode);
        const override = overrides[key(name, mode)];
        const fixedSale = wfZasFixedSaleReferences[id]?.[columns[mode] - 3];
        const fixed = typeof value === "number";
        const suggestedCents = fixedSale ?? (fixed ? value : null);
        const priceCents = Math.round(Number(unitPrice) * 100);
        const total = Math.round(priceCents * units) / 100;
        const canAdd = /^\d+(?:\.\d{1,2})?$/.test(unitPrice) && units >= 0.01 && units <= 999
          && (unit !== "U" || Number.isInteger(units)) && total > 0 && total <= 1_000_000;
        return <li key={id} className="space-y-1 py-2">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold">{name}</p>
            {editable && editing !== id && <button type="button" className={button} disabled={busy}
              onClick={() => startEdit(id)}>Editar</button>}
          </div>
          <p className="text-xs text-slate-600">{category} · {fixed ? `${money.format(value / 100)} / ${unit}`
            : value === "restricted" ? "Restringido en esta modalidad"
            : value ? `Coeficiente de peso ${value.slice(7)} · Cálculo manual` : "Sin arancel fijo"}
            {override && (override.inherited ? " · ajustado por la agencia principal" : " · editado por la agencia")}</p>
          {fixedSale != null && <p className="text-xs text-slate-600">Tarifa de venta fija de ZAS: {money.format(fixedSale / 100)} / {unit}</p>}
          {editable && editing === id && draft && <div className="space-y-2 rounded-xl bg-slate-50 p-3">
            <div className="flex flex-wrap gap-4">
              {modeKeys.map(m => <fieldset key={m} className="space-y-1">
                <legend className="text-xs font-bold text-slate-700">{modes[m]}</legend>
                <label className="block text-xs">USD por {unit}
                  <input type="number" min="0.01" step="0.01" className={`${field} block`} value={draft[m].amount}
                    disabled={busy || draft[m].restricted}
                    onChange={event => setDraft({ ...draft, [m]: { ...draft[m], amount: event.target.value } })} />
                </label>
                <label className="flex items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={draft[m].restricted} disabled={busy}
                    onChange={event => setDraft({ ...draft, [m]: { ...draft[m], restricted: event.target.checked } })} />
                  Restringido
                </label>
              </fieldset>)}
            </div>
            <p className="text-xs text-slate-600">Deja un importe vacío para usar el valor del PDF.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy} onClick={() => void saveEdit(id)}>Guardar</button>
              <button type="button" className={button} disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
              {modeKeys.some(m => overrides[key(name, m)] && !overrides[key(name, m)].inherited) &&
                <button type="button" className={button} disabled={busy} onClick={() => void saveEdit(id, true)}>Volver a los valores del PDF</button>}
            </div>
          </div>}
          {onSelect && (selected === id ? <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">Cantidad ({unit})
              <input type="number" className="ml-2 w-24 rounded border p-1" min={unit === "U" ? 1 : 0.01}
                max={999} step={unit === "U" ? 1 : 0.01} value={quantity} onChange={event => setQuantity(event.target.value)} />
            </label>
            <label className="text-sm">Importe por {unit} (USD)
              <input type="number" className="ml-2 w-28 rounded border p-1" min="0.01" step="0.01"
                value={unitPrice} onChange={event => setUnitPrice(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
            </label>
            <button type="button" className="rounded border px-2 py-1 text-sm font-bold disabled:opacity-50"
              disabled={!canAdd}
              onClick={() => onSelect((units === 1 ? name : `${units} × ${name}`).slice(0, 160), total)}>
              {canAdd ? `Agregar ${money.format(total)}` : "Agregar cargo"}
            </button>
          </div> : <button type="button" className="rounded border px-2 py-1 text-sm"
            onClick={() => {
              setSelected(id);
              setQuantity("1");
              setUnitPrice(suggestedCents == null ? "" : (suggestedCents / 100).toFixed(2));
            }}>Seleccionar</button>)}
        </li>;
      })}
    </ul>
    {results.length > pageSize && <div className="flex items-center gap-3 text-sm">
      <button type="button" disabled={!page} onClick={() => setPage(page - 1)} className="disabled:opacity-50">Anterior</button>
      <span>{page + 1} de {Math.ceil(results.length / pageSize)}</span>
      <button type="button" disabled={(page + 1) * pageSize >= results.length}
        onClick={() => setPage(page + 1)} className="disabled:opacity-50">Siguiente</button>
    </div>}
  </div>;
}
