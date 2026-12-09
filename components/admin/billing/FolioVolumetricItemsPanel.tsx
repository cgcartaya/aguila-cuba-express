"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { toast } from "@/lib/ui/toast";

// Catálogo de peso volumétrico de la agencia (TVs y otros artículos voluminosos).
// Al facturar un envío aéreo, se cobra el mayor entre el peso real y el volumétrico.
type Item = { key: string; id?: string; name: string; weight: string; active: boolean };

const input = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export default function FolioVolumetricItemsPanel({ storeId, canEdit }: { storeId: string; canEdit: boolean }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("folio_volumetric_items").select("id,name,weight_lb,active").eq("store_id", storeId)
      .order("sort").order("name").returns<{ id: string; name: string; weight_lb: number; active: boolean }[]>()).then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) { setError(cause.message); return; }
      setItems((data ?? []).map(row => ({ key: row.id, id: row.id, name: row.name, weight: String(Number(row.weight_lb)), active: row.active })));
    });
    return () => { active = false; };
  }, [storeId]);

  const update = (key: string, patch: Partial<Item>) =>
    setItems(current => current?.map(item => item.key === key ? { ...item, ...patch } : item) ?? null);

  async function save() {
    if (!items) return;
    const invalid = items.findIndex(item => !item.name.trim() || !/^\d+(?:\.\d{1,2})?$/.test(item.weight.trim()) || Number(item.weight) <= 0);
    if (invalid >= 0) { setError(`Revisa el artículo ${invalid + 1}: nombre y peso en libras.`); return; }
    setSaving(true);
    setError("");
    const { data, error: cause } = await supabase.rpc("save_folio_volumetric_items", {
      p_store: storeId,
      p_items: items.map(item => ({ id: item.id ?? null, name: item.name.trim(), weightLb: Number(item.weight), active: item.active })),
    });
    setSaving(false);
    if (cause) { setError(cause.message); return; }
    const rows = (data ?? []) as { id: string; name: string; weight_lb: number; active: boolean }[];
    setItems(rows.map(row => ({ key: row.id, id: row.id, name: row.name, weight: String(Number(row.weight_lb)), active: row.active })));
    toast.success("Catálogo de peso volumétrico guardado.");
  }

  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-label="Peso volumétrico">
    <div>
      <h2 className="text-lg font-black text-[#061b3a]">Peso volumétrico (envíos aéreos)</h2>
      <p className="text-sm text-slate-600">Artículos voluminosos con su peso volumétrico. Al facturar por avión se cobra el mayor entre el peso real
        y el volumétrico; por barco se cobra el peso normal. También se puede medir una caja (largo × ancho × alto ÷ 166).</p>
    </div>
    {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
    {!items ? !error && <p className="text-sm text-slate-500">Cargando…</p> : <>
      {!items.length && <p className="text-sm text-slate-600">Todavía no hay artículos.</p>}
      {items.map((item, index) => <div key={item.key} className="grid gap-2 sm:grid-cols-[1fr_9rem_auto_auto] sm:items-center">
        <input className={input} aria-label={`Artículo ${index + 1}`} placeholder="Ej.: TV de 50 pulgadas" maxLength={80}
          disabled={!canEdit || saving} value={item.name} onChange={event => update(item.key, { name: event.target.value })} />
        <label className="flex items-center gap-2 text-sm">
          <input className={input} aria-label={`Peso volumétrico del artículo ${index + 1} en libras`} type="number" min="0.01" step="0.01"
            disabled={!canEdit || saving} value={item.weight} onChange={event => update(item.key, { weight: event.target.value })} />lb
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canEdit || saving} checked={item.active}
          onChange={event => update(item.key, { active: event.target.checked })} />Activo</label>
        {canEdit && <button type="button" className={button} disabled={saving} aria-label={`Quitar artículo ${index + 1}`}
          onClick={() => setItems(current => current?.filter(entry => entry.key !== item.key) ?? null)}><Trash2 className="h-4 w-4" /></button>}
      </div>)}
      {canEdit ? <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className={button} disabled={saving}
          onClick={() => setItems(current => [...(current ?? []), { key: crypto.randomUUID(), name: "", weight: "", active: true }])}>
          <Plus className="h-4 w-4" />Agregar artículo</button>
        <button type="button" disabled={saving} onClick={() => void save()}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#061b3a] px-4 text-sm font-bold text-white hover:bg-[#0b2a55] disabled:opacity-50">
          {saving ? "Guardando…" : "Guardar catálogo"}</button>
      </div> : <p className="text-xs text-slate-500">Solo el dueño o un administrador puede cambiar el catálogo.</p>}
    </>}
  </section>;
}
