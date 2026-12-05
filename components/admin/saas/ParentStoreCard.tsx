"use client";

import { Network } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

// Panel SaaS: vincular una tienda como agencia hija de otra (tienda madre). La madre pasa a ser
// el proveedor de envíos de la hija en Facturación, con la tarifa por defecto que se indique aquí
// (después la ajusta la madre en "Agencias hijas"). Guarda por su cuenta, aparte del formulario.

type StoreOption = { id: string; name: string; parent_store_id: string | null; is_active: boolean };

const input = "w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-900 outline-none focus:border-sky-400";

export default function ParentStoreCard({ storeId }: { storeId: string }) {
  const [stores, setStores] = useState<StoreOption[] | null>(null);
  const [current, setCurrent] = useState<string>("");
  const [parentId, setParentId] = useState("");
  const [cost, setCost] = useState("0");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function load() {
    const { data, error } = await supabase.from("stores").select("id,name,parent_store_id,is_active").order("name");
    if (error) { setMessage({ text: error.message, error: true }); setStores([]); return; }
    const list = (data ?? []) as StoreOption[];
    setStores(list);
    const self = list.find(item => item.id === storeId);
    setCurrent(self?.parent_store_id ?? "");
    setParentId(self?.parent_store_id ?? "");
  }
  useEffect(() => {
    let active = true;
    void supabase.from("stores").select("id,name,parent_store_id,is_active").order("name").then(({ data, error }) => {
      if (!active) return;
      if (error) { setMessage({ text: error.message, error: true }); setStores([]); return; }
      const list = (data ?? []) as StoreOption[];
      setStores(list);
      const self = list.find(item => item.id === storeId);
      setCurrent(self?.parent_store_id ?? "");
      setParentId(self?.parent_store_id ?? "");
    });
    return () => { active = false; };
  }, [storeId]);

  const children = (stores ?? []).filter(item => item.parent_store_id === storeId);
  // Una madre no puede ser hija, ni una hija ser madre (un solo nivel).
  const candidates = (stores ?? []).filter(item => item.id !== storeId && !item.parent_store_id);
  const currentName = stores?.find(item => item.id === current)?.name;

  async function save(nextParent: string | null) {
    const value = Number(cost.replace(",", "."));
    if (nextParent && (!Number.isFinite(value) || value < 0)) {
      setMessage({ text: "La tarifa de la madre debe ser un número mayor o igual que cero.", error: true });
      return;
    }
    if (!nextParent && !window.confirm(`¿Desvincular esta agencia de ${currentName}? ${currentName} dejará de ver sus facturas; el historial se conserva.`)) return;
    setSaving(true);
    setMessage(null);
    const { error } = await supabase.rpc("saas_set_parent_store", {
      p_child: storeId, p_parent: nextParent, p_default_unit_cost_usd: nextParent ? value : 0,
    });
    setSaving(false);
    if (error) { setMessage({ text: error.message, error: true }); return; }
    setMessage({ text: nextParent ? "Agencia vinculada. Se activó Facturación y la madre quedó como su proveedor de envíos. Recargando…" : "Agencia desvinculada. Recargando…", error: false });
    // Vincular activa Envíos y Facturación en la tienda: se recarga para que el formulario de
    // módulos no guarde después los valores viejos encima.
    await load();
    window.setTimeout(() => window.location.reload(), 1200);
  }

  return <div className="rounded-[24px] border border-slate-200 bg-slate-50/60 p-5">
    <div className="flex items-start gap-3">
      <span className="rounded-2xl bg-white p-2 text-sky-700 shadow-sm"><Network size={20} aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-black text-[#0f1f3d]">Agencia hija</h3>
        <p className="mt-1 text-sm text-slate-500">Vincula esta tienda a una tienda madre: la madre ve sus facturas (sin poder editarlas),
          cobra su parte de cada envío y pasa los bultos a su proveedor. Esta tienda sigue con su propio dominio, usuarios, clientes, tarifas y facturas.</p>
      </div>
    </div>

    {stores === null ? <p className="mt-4 text-sm text-slate-500">Cargando tiendas…</p> : children.length > 0 ? (
      <p className="mt-4 rounded-2xl bg-white px-4 py-3 text-sm text-slate-700">
        Esta tienda es <b>madre</b> de {children.length} agencia{children.length === 1 ? "" : "s"}: {children.map(item => item.name).join(", ")}.
        Una tienda madre no puede ser hija de otra.
      </p>
    ) : <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
      <label className="text-xs font-black uppercase tracking-wide text-slate-500">Tienda madre
        <select className={input} value={parentId} disabled={Boolean(current) || saving} onChange={e => setParentId(e.target.value)}>
          <option value="">Ninguna (tienda independiente)</option>
          {candidates.map(item => <option key={item.id} value={item.id}>{item.name}{!item.is_active ? " (inactiva)" : ""}</option>)}
        </select>
      </label>
      {!current && <label className="text-xs font-black uppercase tracking-wide text-slate-500">Parte de la madre (USD/lb)
        <input className={input} inputMode="decimal" value={cost} disabled={saving} onChange={e => setCost(e.target.value)} />
      </label>}
      {current
        ? <button type="button" disabled={saving} onClick={() => void save(null)}
            className="rounded-2xl border border-red-200 bg-white px-4 py-3 text-sm font-black text-red-700 hover:bg-red-50 disabled:opacity-50">
            {saving ? "Guardando…" : `Desvincular de ${currentName}`}</button>
        : <button type="button" disabled={saving || !parentId} onClick={() => void save(parentId)}
            className="rounded-2xl bg-[#0f1f3d] px-4 py-3 text-sm font-black text-white hover:bg-[#1b3566] disabled:opacity-50">
            {saving ? "Guardando…" : "Vincular como hija"}</button>}
    </div>}
    {current && <p className="mt-3 text-sm text-slate-600">Hija de <b>{currentName}</b>. Su parte por libra la ajusta {currentName} en Facturación → Agencias hijas.</p>}
    {message && <p role={message.error ? "alert" : "status"} className={"mt-3 rounded-2xl px-4 py-3 text-sm font-semibold " + (message.error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}>{message.text}</p>}
  </div>;
}
