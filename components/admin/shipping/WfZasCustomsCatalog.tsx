"use client";

import { useState } from "react";
import { wfZasCustomsData, wfZasFixedSaleReferences } from "@/lib/shipping/wf-zas-customs-data";

const modes = { air: "Aéreo", sea: "Marítimo", express: "Express" } as const;
type Mode = keyof typeof modes;
const columns = { air: 3, sea: 4, express: 5 } as const;
const pageSize = 12;
const money = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const articles = wfZasCustomsData.map((row, id) => ({ row, id, search: normalize(row.slice(0, 2).join(" ")) }));

export default function WfZasCustomsCatalog({ transportMode, onSelect }: {
  transportMode?: string | null;
  onSelect?: (description: string, amount: number) => void;
}) {
  const [browseMode, setBrowseMode] = useState<Mode>("sea");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const mode = onSelect ? transportMode : browseMode;
  if (mode !== "air" && mode !== "sea" && mode !== "express") {
    return <p className="text-sm text-slate-600">Selecciona una modalidad aérea, marítima o express para ver sus aranceles.</p>;
  }

  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const results = articles.filter(article => terms.every(term => article.search.includes(term)));
  const resetSelection = () => { setPage(0); setSelected(null); setQuantity("1"); setUnitPrice(""); };
  const units = Number(quantity);

  return <div className="space-y-3 rounded-2xl border bg-white p-4">
    <h2 className="font-bold">Aranceles de WF Cargo · {modes[mode]}</h2>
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
    {!results.length && <p className="text-sm">No se encontraron artículos.</p>}
    <ul className="divide-y">
      {results.slice(page * pageSize, (page + 1) * pageSize).map(({ row, id }) => {
        const [name, category, unit] = row;
        const value = row[columns[mode]];
        const fixedSale = wfZasFixedSaleReferences[id]?.[columns[mode] - 3];
        const fixed = typeof value === "number";
        const suggestedCents = fixedSale ?? (fixed ? value : null);
        const priceCents = Math.round(Number(unitPrice) * 100);
        const total = Math.round(priceCents * units) / 100;
        const canAdd = /^\d+(?:\.\d{1,2})?$/.test(unitPrice) && units >= 0.01 && units <= 999
          && (unit !== "U" || Number.isInteger(units)) && total > 0 && total <= 1_000_000;
        return <li key={id} className="space-y-1 py-2">
          <p className="text-sm font-semibold">{name}</p>
          <p className="text-xs text-slate-600">{category} · {fixed ? `${money.format(value / 100)} / ${unit}`
            : value === "restricted" ? "Restringido en esta modalidad"
            : value ? `Coeficiente de peso ${value.slice(7)} · Cálculo manual` : "Sin arancel fijo en el PDF"}</p>
          {fixedSale != null && <p className="text-xs text-slate-600">Tarifa de venta fija de ZAS: {money.format(fixedSale / 100)} / {unit}</p>}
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
