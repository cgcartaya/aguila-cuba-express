"use client";

import { useMemo, useState } from "react";
import { effectiveCustomsPrice, type CustomsCatalogSelection, type CustomsPricing } from "@/lib/shipping/agency-customs-pricing";
import { supabase } from "@/lib/supabase";
import { searchCustomsCatalog, type CustomsCatalogArticle } from "@/lib/shipping/customs-catalog";

const money = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });
const field = "min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm";
const button = "min-h-11 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold disabled:opacity-50";

export default function StandardCustomsCatalog({ storeId, pricing, onSelect, onSaved }: {
  storeId: string;
  pricing: CustomsPricing;
  onSelect?: (description: string, amount: number, selection: CustomsCatalogSelection) => void;
  onSaved: () => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<CustomsCatalogArticle | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const results = searchCustomsCatalog(query);
  const pageSize = 12;

  const prices = useMemo(() => new Map(pricing.prices.map(price => [price.article, price])), [pricing.prices]);
  const effectivePrice = (id: string) => effectiveCustomsPrice(prices.get(id)?.ownPrice ?? null, prices.get(id)?.parentPrice ?? null);
  const minimum = selected ? prices.get(selected.id)?.parentPrice : null;

  async function save(reset = false) {
    if (!selected || !pricing.canEdit || busy) return;
    const articleId = selected.id;
    const cents = Math.round(Number(amount) * 100);
    if (!reset && (!/^\d+(?:\.\d{1,2})?$/.test(amount) || cents <= 0 || cents > 2147483647)) {
      setError("Ingresa un cargo positivo en USD con hasta dos decimales.");
      return;
    }
    if (!reset && typeof minimum === "number" && cents < minimum) {
      setError(`El precio debe ser igual o mayor a ${money.format(minimum / 100)}.`);
      return;
    }
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const table = supabase.from("shipping_customs_catalog_rates");
      const { error } = reset
        ? await table.delete().eq("store_id", storeId).eq("article_id", articleId)
        : await table.upsert({ store_id: storeId, article_id: articleId, amount_cents: cents });
      if (error) throw new Error(error.message);
      onSaved();
      if (reset) setAmount(typeof minimum === "number" ? (minimum / 100).toFixed(2) : "");
      setNotice(reset ? "Cargo personalizado eliminado." : "Cargo de la agencia guardado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el arancel.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
      {!onSelect && <>
        <h2 className="text-lg font-bold">Catálogo de aranceles</h2>
        <p className="text-sm text-slate-600">
          {pricing.parentName
            ? `El precio de ${pricing.parentName} es el mínimo cuando tiene un arancel configurado.`
            : "Consulta los valores de referencia del Anexo II y configura el cargo en USD de tu agencia."}
        </p>
      </>}
      <label className="block space-y-1 text-sm font-bold">
        <span>Buscar artículo</span>
        <input type="search" className={field} placeholder="Celular, bicicleta, televisor…" value={query}
          onChange={event => { setQuery(event.target.value); setPage(0); }}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
      {selected && pricing.canEdit && <div className="space-y-2 rounded-xl bg-slate-50 p-3">
        <p className="text-sm font-bold">{selected.name}</p>
        {pricing.parentName && <p className="text-sm">Precio de {pricing.parentName} · {typeof minimum === "number" ? money.format(minimum / 100) : "Sin precio fijo"}</p>}
        <label className="block max-w-xs space-y-1 text-sm font-semibold">
          <span>Precio de tu agencia (USD)</span>
          <input className={field} type="number" min={typeof minimum === "number" ? minimum / 100 : 0.01} step="0.01" value={amount} disabled={busy}
            onChange={event => setAmount(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={button} type="button" disabled={busy} onClick={() => void save()}>Guardar cargo</button>
          {prices.get(selected.id)?.ownPrice != null &&
            <button className={button} type="button" disabled={busy} onClick={() => void save(true)}>Quitar cargo personalizado</button>}
        </div>
      </div>}
      {results.length === 0 && <p role="status" className="text-sm text-slate-600">No se encontraron artículos.</p>}
      <ul className="divide-y divide-slate-200">
        {results.slice(page * pageSize, (page + 1) * pageSize).map(article => {
          const rate = effectivePrice(article.id);
          const parentPrice = prices.get(article.id)?.parentPrice;
          const details = <>
            <span className="block text-sm font-semibold">{article.name}</span>
            <span className="block text-xs text-slate-600">
              {article.category} · {article.reference === null ? "Sin valor fijo en la tabla" : `Referencia: ${article.reference} USD / ${article.unit}`}
            </span>
            {pricing.parentName && <span className="block text-sm">Precio de {pricing.parentName} · {typeof parentPrice === "number" ? money.format(parentPrice / 100) : "Sin precio fijo"}</span>}
            {typeof rate === "number" && <span className="block text-sm font-semibold">Precio de tu agencia · {money.format(rate / 100)}</span>}
            {article.note && <span className="block text-xs text-slate-600">{article.note}</span>}
          </>;
          return (
          <li key={article.id}>
            {onSelect || pricing.canEdit ? <button type="button" disabled={busy}
              className="w-full rounded-lg px-2 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-2 disabled:opacity-60"
              onClick={() => {
                if (onSelect) {
                  onSelect(article.name.slice(0, 160), typeof rate === "number" ? rate / 100 : 0, { article: article.id, quantity: 1 });
                  return;
                }
                setSelected(article);
                setAmount(typeof rate === "number" ? (rate / 100).toFixed(2) : "");
                setError("");
                setNotice("");
              }}>
              {details}
            </button> : <div className="px-2 py-2.5">{details}</div>}
          </li>);
        })}
      </ul>
      {results.length > pageSize && <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
        <span className="text-sm">{page + 1} de {Math.ceil(results.length / pageSize)}</span>
        <button type="button" className={button} disabled={(page + 1) * pageSize >= results.length} onClick={() => setPage(page + 1)}>Siguiente</button>
      </div>}
    </div>
  );
}
