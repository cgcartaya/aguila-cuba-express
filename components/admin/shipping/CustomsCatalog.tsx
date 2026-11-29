"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { searchCustomsCatalog, type CustomsCatalogArticle } from "@/lib/shipping/customs-catalog";

type Rates = Record<string, number>;
const field = "min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm";
const button = "min-h-11 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold disabled:opacity-50";

export default function CustomsCatalog({ storeId, onSelect }: {
  storeId: string;
  onSelect?: (article: CustomsCatalogArticle, amount?: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [rates, setRates] = useState<Rates | null>(null);
  const [selected, setSelected] = useState<CustomsCatalogArticle | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const results = searchCustomsCatalog(query);
  const pageSize = 12;

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabase.from("shipping_customs_catalog_rates")
        .select("article_id, amount_cents").eq("store_id", storeId);
      if (!active) return;
      if (error) {
        setError("No se pudieron cargar los cargos configurados para esta tienda.");
        return;
      }
      setRates(Object.fromEntries(data.map(row => [row.article_id, row.amount_cents / 100])));
    }
    void load();
    return () => { active = false; };
  }, [storeId]);

  async function save(reset = false) {
    if (!selected || !rates || busy) return;
    const articleId = selected.id;
    const cents = Math.round(Number(amount) * 100);
    if (!reset && (!/^\d+(?:\.\d{1,2})?$/.test(amount) || cents <= 0 || cents > 2147483647)) {
      setError("Ingresa un cargo positivo en USD con hasta dos decimales.");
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
      if (error) throw error;
      const updated = { ...rates };
      if (reset) delete updated[articleId];
      else updated[articleId] = cents / 100;
      setRates(updated);
      if (reset) setAmount("");
      setNotice(reset ? "Cargo personalizado eliminado." : "Cargo de la tienda guardado.");
    } catch {
      setError("No se pudo guardar el cambio. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
      {!onSelect && <>
        <h2 className="text-lg font-bold">Catálogo de aranceles</h2>
        <p className="text-sm text-slate-600">
          Consulta los valores de referencia del Anexo II y configura el cargo en USD que aplica tu tienda al artículo.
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
      {!rates && !error && <p role="status" className="text-sm">Cargando cargos de la tienda…</p>}
      {selected && <div className="space-y-2 rounded-xl bg-slate-50 p-3">
        <p className="text-sm font-bold">{selected.name}</p>
        <label className="block max-w-xs space-y-1 text-sm font-semibold">
          <span>Cargo de la tienda (USD)</span>
          <input className={field} type="number" min="0.01" step="0.01" value={amount} disabled={busy}
            onChange={event => setAmount(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={button} type="button" disabled={busy || !rates} onClick={() => void save()}>Guardar cargo</button>
          {rates?.[selected.id] !== undefined &&
            <button className={button} type="button" disabled={busy} onClick={() => void save(true)}>Quitar cargo personalizado</button>}
        </div>
      </div>}
      {results.length === 0 && <p role="status" className="text-sm text-slate-600">No se encontraron artículos.</p>}
      <ul className="divide-y divide-slate-200">
        {results.slice(page * pageSize, (page + 1) * pageSize).map(article => (
          <li key={article.id}>
            <button type="button" disabled={busy || (!rates && !error)}
              className="w-full rounded-lg px-2 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-2 disabled:opacity-60"
              onClick={() => {
                const rate = rates?.[article.id];
                if (onSelect) {
                  onSelect(article, rate);
                  return;
                }
                setSelected(article);
                setAmount(rate === undefined ? "" : String(rate));
                setNotice("");
              }}>
              <span className="block text-sm font-semibold">{article.name}</span>
              <span className="block text-xs text-slate-600">
                {article.category} · {article.reference === null ? "Sin valor fijo en la tabla" : `Referencia: ${article.reference} USD / ${article.unit}`}
                {rates?.[article.id] !== undefined && ` · Cargo de la tienda: ${rates[article.id]} USD`}
              </span>
              {article.note && <span className="block text-xs text-slate-600">{article.note}</span>}
            </button>
          </li>
        ))}
      </ul>
      {results.length > pageSize && <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
        <span className="text-sm">{page + 1} de {Math.ceil(results.length / pageSize)}</span>
        <button type="button" className={button} disabled={(page + 1) * pageSize >= results.length} onClick={() => setPage(page + 1)}>Siguiente</button>
      </div>}
    </div>
  );
}
