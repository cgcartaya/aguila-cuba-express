"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Loader2, Megaphone, Send, Trash2 } from "lucide-react";

import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import type { Announcement } from "@/components/admin/AnnouncementBanner";
import { supabase } from "@/lib/supabase";

type StoreOption = { id: string; name: string };

const TONE_LABEL = { info: "Información", success: "Novedad", warning: "Importante" } as const;
const input = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-300";

function localInputToIso(value: string) {
  return value ? new Date(value).toISOString() : null;
}

export default function AnnouncementsPage() {
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [reads, setReads] = useState<Map<string, number>>(new Map());
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tone, setTone] = useState<Announcement["tone"]>("info");
  const [endsAt, setEndsAt] = useState("");
  const [allStores, setAllStores] = useState(true);
  const [targets, setTargets] = useState<string[]>([]);

  const fetchAll = useCallback(async () => {
    const [announcements, dismissals, storeList] = await Promise.all([
      supabase.from("platform_announcements").select("*").order("created_at", { ascending: false }).limit(100),
      supabase.from("platform_announcement_dismissals").select("announcement_id"),
      supabase.from("stores").select("id,name").eq("is_active", true).order("name"),
    ]);
    const counts = new Map<string, number>();
    for (const row of dismissals.data || []) {
      const id = row.announcement_id as string;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    return {
      error: announcements.error?.message || "",
      items: (announcements.data as Announcement[]) || [],
      counts,
      stores: (storeList.data as StoreOption[]) || [],
    };
  }, []);

  const apply = useCallback((data: Awaited<ReturnType<typeof fetchAll>>) => {
    setError(data.error);
    setItems(data.items);
    setReads(data.counts);
    setStores(data.stores);
    setNow(Date.now());
  }, []);

  useEffect(() => {
    let active = true;
    fetchAll().then((data) => active && apply(data));
    return () => {
      active = false;
    };
  }, [fetchAll, apply]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!allStores && !targets.length) return setError("Elige al menos una tienda o marca 'Todas las tiendas'.");
    setBusy(true);
    setError("");
    const { error: cause } = await supabase.from("platform_announcements").insert({
      title: title.trim(),
      body: body.trim(),
      tone,
      ends_at: localInputToIso(endsAt),
      target_store_ids: allStores ? null : targets,
    });
    setBusy(false);
    if (cause) return setError(cause.message);
    setTitle("");
    setBody("");
    setTone("info");
    setEndsAt("");
    setAllStores(true);
    setTargets([]);
    apply(await fetchAll());
  }

  async function toggle(item: Announcement) {
    const { error: cause } = await supabase.from("platform_announcements").update({ active: !item.active }).eq("id", item.id);
    if (cause) return setError(cause.message);
    apply(await fetchAll());
  }

  async function remove(item: Announcement) {
    if (!confirm(`¿Borrar el aviso "${item.title}"?`)) return;
    const { error: cause } = await supabase.from("platform_announcements").delete().eq("id", item.id);
    if (cause) return setError(cause.message);
    apply(await fetchAll());
  }

  const storeName = (id: string) => stores.find((store) => store.id === id)?.name || "Tienda";

  return (
    <main className="min-h-screen bg-[#f6f8fc] px-4 py-5 md:px-6 xl:px-8">
      <div className="mx-auto max-w-[1200px] space-y-5">
        <AdminPageHeader
          className="!mb-0"
          eyebrow="Comunicación"
          title="Avisos a clientes"
          description="Mensajes que salen arriba en el panel de las agencias: novedades, mantenimientos o recordatorios."
        />

        <form onSubmit={create} className="space-y-4 rounded-[28px] border border-slate-200/80 bg-white p-5">
          <h2 className="text-lg font-black text-[#071a3d]">Nuevo aviso</h2>
          <div className="grid gap-4 md:grid-cols-[1fr_200px]">
            <label className="block text-sm font-bold text-slate-700">
              Título
              <input required minLength={3} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={`${input} mt-1`} placeholder="Ej.: Mantenimiento esta noche" />
            </label>
            <label className="block text-sm font-bold text-slate-700">
              Tipo
              <select value={tone} onChange={(e) => setTone(e.target.value as Announcement["tone"])} className={`${input} mt-1`}>
                <option value="info">Información (azul)</option>
                <option value="success">Novedad (verde)</option>
                <option value="warning">Importante (amarillo)</option>
              </select>
            </label>
          </div>
          <label className="block text-sm font-bold text-slate-700">
            Mensaje
            <textarea required minLength={3} maxLength={1000} rows={3} value={body} onChange={(e) => setBody(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-blue-300" />
          </label>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block text-sm font-bold text-slate-700">
              Quitar automáticamente el (opcional)
              <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={`${input} mt-1`} />
            </label>
            <fieldset className="text-sm font-bold text-slate-700">
              <legend>¿A quién?</legend>
              <label className="mt-2 flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={allStores} onChange={(e) => setAllStores(e.target.checked)} className="h-4 w-4" />
                Todas las tiendas
              </label>
            </fieldset>
          </div>
          {!allStores && (
            <div className="grid gap-2 rounded-2xl border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-3">
              {stores.map((store) => (
                <label key={store.id} className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={targets.includes(store.id)}
                    onChange={(e) => setTargets((current) => (e.target.checked ? [...current, store.id] : current.filter((id) => id !== store.id)))}
                  />
                  {store.name}
                </label>
              ))}
            </div>
          )}
          {error && <p role="alert" className="text-sm font-bold text-rose-700">{error}</p>}
          <button disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-[#071a3d] px-5 py-3 text-sm font-black text-white disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send size={16} />}
            Publicar aviso
          </button>
        </form>

        <section className="overflow-hidden rounded-[28px] border border-slate-200/80 bg-white">
          <h2 className="border-b border-slate-100 p-5 text-lg font-black text-[#071a3d]">Avisos publicados</h2>
          {!items ? (
            <p role="status" className="flex items-center gap-2 p-6 text-sm font-bold text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
          ) : !items.length ? (
            <p className="flex flex-col items-center gap-2 p-10 text-sm text-slate-400"><Megaphone className="h-8 w-8" /> Aún no has publicado avisos.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {items.map((item) => {
                const live = item.active && Date.parse(item.starts_at) <= now && (!item.ends_at || Date.parse(item.ends_at) > now);
                return (
                  <li key={item.id} className="flex flex-col gap-3 p-5 md:flex-row md:items-start">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-black text-[#071a3d]">{item.title}</p>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-black text-slate-600">{TONE_LABEL[item.tone]}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${live ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                          {live ? "Visible" : item.active ? "Vencido" : "Pausado"}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{item.body}</p>
                      <p className="mt-2 text-xs text-slate-400">
                        {item.target_store_ids ? `Para: ${item.target_store_ids.map(storeName).join(", ")}` : "Para: todas las tiendas"}
                        {item.ends_at && ` · Hasta ${new Date(item.ends_at).toLocaleString("es-US")}`}
                        {` · Leído por ${reads.get(item.id) || 0} usuario(s)`}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button type="button" onClick={() => void toggle(item)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
                        {item.active ? "Pausar" : "Reactivar"}
                      </button>
                      <button type="button" onClick={() => void remove(item)} aria-label={`Borrar ${item.title}`} className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
