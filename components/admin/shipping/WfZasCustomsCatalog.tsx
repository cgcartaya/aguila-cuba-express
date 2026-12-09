"use client";

import { useMemo, useState } from "react";
import { effectiveCustomsPrice, type CustomsCatalogSelection, type CustomsPricing } from "@/lib/shipping/agency-customs-pricing";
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

type Draft = Record<Mode, { amount: string; restricted: boolean }>;
const key = (article: string, mode: Mode) => `${mode}|${article}`;
const field = "min-h-10 w-28 rounded-lg border border-slate-300 px-2 py-1 text-sm";
const button = "min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold disabled:opacity-50";

function priceLabel(price: ZasCustomsValue, unit: string) {
  if (typeof price === "number") return `${money.format(price / 100)} / ${unit}`;
  if (price === "restricted") return "Restringido";
  return price ? `Coeficiente de peso ${price.slice(7)}` : "Sin arancel fijo";
}

export default function WfZasCustomsCatalog({ storeId, pricing, transportMode, onSelect, onSaved }: {
  storeId: string;
  pricing: CustomsPricing;
  transportMode?: string | null;
  onSelect?: (description: string, amount: number, selection: CustomsCatalogSelection) => void;
  onSaved: () => void;
}) {
  const [browseMode, setBrowseMode] = useState<Mode>("sea");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const editable = pricing.canEdit && !onSelect;
  const linked = pricing.parentName !== null;
  const prices = useMemo(() => new Map(pricing.prices.map(price => [`${price.mode}|${price.article}`, price])), [pricing.prices]);

  const terms = useMemo(() => normalize(query).trim().split(/\s+/).filter(Boolean), [query]);
  const mode = onSelect ? transportMode : browseMode;
  if (mode !== "air" && mode !== "sea" && mode !== "express") {
    return <p className="text-sm text-slate-600">Selecciona una modalidad aérea, marítima o express para ver sus aranceles.</p>;
  }

  const results = articles.filter(article => terms.every(term => article.search.includes(term)));
  const resetSelection = () => { setPage(0); setSelected(null); setQuantity("1"); setUnitPrice(""); setEditing(null); };
  const units = Number(quantity);
  const parentPrice = (name: string, m: Mode) => prices.get(key(name, m))?.parentPrice ?? null;
  const valueFor = (id: number, m: Mode) => {
    const name = wfZasCustomsData[id][0];
    const own = prices.get(key(name, m))?.ownPrice;
    return linked ? effectiveCustomsPrice(own ?? null, parentPrice(name, m)) : own ?? wfZasCustomsData[id][columns[m]];
  };

  function startEdit(id: number) {
    setEditing(id);
    setNotice("");
    setError("");
    setDraft(Object.fromEntries(modeKeys.map(m => {
      const name = wfZasCustomsData[id][0];
      const minimum = parentPrice(name, m);
      const own = prices.get(key(name, m))?.ownPrice;
      const value = linked ? minimum === "restricted" ? minimum
        : own == null ? null : effectiveCustomsPrice(own, minimum) : valueFor(id, m);
      return [m, { amount: typeof value === "number" ? (value / 100).toFixed(2) : "", restricted: value === "restricted" }];
    })) as Draft);
  }

  async function saveEdit(id: number, reset = false) {
    if (!editable || !draft || busy) return;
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
      const values = Object.fromEntries(rows.map(({ m, base, value, cents }) => {
        const minimum = parentPrice(name, m);
        if (!reset && linked && typeof minimum === "number" && typeof value === "number" && cents < minimum) {
          throw new Error(`${modes[m]} requiere un precio igual o mayor a ${money.format(minimum / 100)}.`);
        }
        return [m, reset || minimum === "restricted" || (!linked && value === base) ? null : value];
      })) as Record<Mode, ZasCustomsValue>;
      const { error } = await supabase.rpc("save_agency_customs_modes", {
        p_store: storeId, p_article: name, p_air: values.air, p_sea: values.sea, p_express: values.express,
      });
      if (error) throw new Error(error.message);
      onSaved();
      setEditing(null);
      setNotice(reset ? `«${name}» vuelve a su arancel de referencia.` : `Aranceles de «${name}» guardados.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el arancel.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3 rounded-2xl border bg-white p-4">
    <h2 className="font-bold">Aranceles · {modes[mode]}</h2>
    {editable && linked && <p className="text-sm text-slate-600">El precio de {pricing.parentName} es el mínimo. Configura tu precio por artículo y modalidad.</p>}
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
        const minimum = parentPrice(name, mode);
        const fixedSale = wfZasFixedSaleReferences[id]?.[columns[mode] - 3];
        const fixed = typeof value === "number";
        const suggestedCents = (!linked && prices.get(key(name, mode))?.ownPrice == null ? fixedSale : null) ?? (fixed ? value : null);
        const priceCents = Math.round(Number(unitPrice) * 100);
        const total = Math.round(priceCents * units) / 100;
        const canAdd = /^\d+(?:\.\d{1,2})?$/.test(unitPrice) && units >= 0.01 && units <= 999 && Math.abs(Math.round(units * 100) / 100 - units) < 1e-8
          && (!linked || !fixed || priceCents >= value) && (unit !== "U" || Number.isInteger(units)) && total > 0 && total <= 1_000_000;
        return <li key={id} className="space-y-1 py-2">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-semibold">{name}</p>
            {editable && editing !== id && <button type="button" className={button} disabled={busy}
              onClick={() => startEdit(id)}>Editar</button>}
          </div>
          <p className="text-xs text-slate-600">{category}</p>
          {linked && <p className="text-sm text-slate-700">Precio de {pricing.parentName} · {priceLabel(minimum, unit)}</p>}
          <p className="text-sm font-semibold">{linked ? "Precio de tu agencia" : "Arancel"} · {priceLabel(value, unit)}</p>
          {!linked && fixedSale != null && <p className="text-xs text-slate-600">Tarifa de venta fija de ZAS: {money.format(fixedSale / 100)} / {unit}</p>}
          {editable && editing === id && draft && <div className="space-y-2 rounded-xl bg-slate-50 p-3">
            <div className="flex flex-wrap gap-4">
              {modeKeys.map(m => {
                const floor = parentPrice(name, m);
                return <fieldset key={m} className="space-y-1">
                <legend className="text-xs font-bold text-slate-700">{modes[m]}</legend>
                {linked && <p className="text-xs text-slate-600">Precio de la madre · {priceLabel(floor, unit)}</p>}
                <label className="block text-xs">{linked ? "Precio de tu agencia" : "Arancel"} (USD por {unit})
                  <input type="number" min={typeof floor === "number" ? floor / 100 : 0.01} step="0.01" className={`${field} block`} value={draft[m].amount}
                    placeholder={typeof floor === "number" ? (floor / 100).toFixed(2) : undefined}
                    disabled={busy || floor === "restricted" || draft[m].restricted}
                    onChange={event => setDraft({ ...draft, [m]: { ...draft[m], amount: event.target.value } })} />
                </label>
                <label className="flex items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={draft[m].restricted} disabled={busy || floor === "restricted"}
                    onChange={event => setDraft({ ...draft, [m]: { ...draft[m], restricted: event.target.checked } })} />
                  Restringido
                </label>
              </fieldset>; })}
            </div>
            <p className="text-xs text-slate-600">{linked ? "Deja un importe vacío para usar el precio de la madre." : "Deja un importe vacío para usar el valor del PDF."}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy} onClick={() => void saveEdit(id)}>Guardar</button>
              <button type="button" className={button} disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
              {modeKeys.some(m => prices.get(key(name, m))?.ownPrice != null) &&
                <button type="button" className={button} disabled={busy} onClick={() => void saveEdit(id, true)}>{linked ? "Usar precios de la madre" : "Volver a los valores del PDF"}</button>}
            </div>
          </div>}
          {onSelect && (!linked || value !== "restricted") && (selected === id ? <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">Cantidad ({unit})
              <input type="number" className="ml-2 w-24 rounded border p-1" min={unit === "U" ? 1 : 0.01}
                max={999} step={unit === "U" ? 1 : 0.01} value={quantity} onChange={event => setQuantity(event.target.value)} />
            </label>
            <label className="text-sm">Importe por {unit} (USD)
              <input type="number" className="ml-2 w-28 rounded border p-1" min={linked && fixed ? value / 100 : 0.01} step="0.01"
                value={unitPrice} onChange={event => setUnitPrice(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
            </label>
            <button type="button" className="rounded border px-2 py-1 text-sm font-bold disabled:opacity-50"
              disabled={!canAdd}
              onClick={() => onSelect((units === 1 ? name : `${units} × ${name}`).slice(0, 160), total, { article: name, quantity: units, mode })}>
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
