"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { LifeBuoy, Loader2, Plus } from "lucide-react";

import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import SupportConversation from "@/components/support/SupportConversation";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { createTicket, listTickets, SUPPORT_STATUS, supportDate, type SupportTicket } from "@/lib/support";

export default function StoreSupportPage() {
  const { isSuperAdmin, store: accessStore, loading: accessLoading } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();
  const activeStore = useMemo(() => (isSuperAdmin ? selectedStore || accessStore : accessStore), [isSuperAdmin, selectedStore, accessStore]);
  const storeId = activeStore?.id || "";

  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!storeId) return;
    const result = await listTickets(storeId);
    setError(result.error);
    setTickets(result.data);
  }, [storeId]);

  useEffect(() => {
    if (!storeId) return;
    let active = true;
    listTickets(storeId).then((result) => {
      if (!active) return;
      setError(result.error);
      setTickets(result.data);
    });
    return () => {
      active = false;
    };
  }, [storeId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!storeId) return;
    setBusy(true);
    setError("");
    try {
      const ticket = await createTicket(storeId, subject, body);
      setSubject("");
      setBody("");
      setCreating(false);
      await refresh();
      setSelectedId(ticket.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo enviar la solicitud.");
    } finally {
      setBusy(false);
    }
  }

  if (accessLoading || storeLoading) return <p className="p-6" role="status">Cargando…</p>;
  if (!activeStore) return <p className="p-6">Selecciona una tienda para ver su soporte.</p>;

  const selected = tickets?.find((ticket) => ticket.id === selectedId) || null;

  return (
    <main className="p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <AdminPageHeader
          eyebrow="Ayuda"
          icon={LifeBuoy}
          title="Soporte de Perla Marketplace"
          description="Cuéntanos qué necesitas o qué no funciona. Te respondemos aquí mismo."
          actions={
            <button
              type="button"
              onClick={() => {
                setCreating(true);
                setSelectedId("");
              }}
              className="inline-flex items-center gap-2 rounded-2xl bg-[#061b3a] px-4 py-3 text-sm font-black text-white"
            >
              <Plus size={16} /> Pedir ayuda
            </button>
          }
        />

        {error && <p role="alert" className="rounded-2xl bg-rose-50 p-3 text-sm font-bold text-rose-700">{error}</p>}

        <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
          <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
            <h2 className="border-b border-slate-100 p-4 text-sm font-black uppercase tracking-wide text-slate-500">Mis solicitudes</h2>
            {!tickets ? (
              <p role="status" className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
            ) : !tickets.length ? (
              <p className="p-6 text-center text-sm text-slate-400">Aún no has pedido ayuda.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {tickets.map((ticket) => (
                  <li key={ticket.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(ticket.id);
                        setCreating(false);
                      }}
                      className={`w-full p-4 text-left hover:bg-slate-50 ${ticket.id === selectedId ? "bg-slate-50" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate font-bold text-[#061b3a]">{ticket.subject}</p>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black ${SUPPORT_STATUS[ticket.status].tone}`}>{SUPPORT_STATUS[ticket.status].label}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {ticket.last_from === "platform" ? "Perla respondió" : "Esperando respuesta"} · {supportDate(ticket.last_message_at)}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="min-h-[460px] overflow-hidden rounded-3xl border border-slate-200 bg-white">
            {creating ? (
              <form onSubmit={submit} className="space-y-4 p-5">
                <h2 className="text-lg font-black text-[#061b3a]">Nueva solicitud</h2>
                <label className="block text-sm font-bold text-slate-700">
                  ¿Sobre qué es?
                  <input required minLength={3} maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Ej.: No puedo imprimir las etiquetas" className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-blue-300" />
                </label>
                <label className="block text-sm font-bold text-slate-700">
                  Cuéntanos con detalle
                  <textarea required minLength={3} maxLength={4000} rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Qué intentabas hacer, qué pasó y en qué pantalla." className="mt-1 w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-blue-300" />
                </label>
                <button disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-[#061b3a] px-5 py-3 text-sm font-black text-white disabled:opacity-50">
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />} Enviar solicitud
                </button>
              </form>
            ) : selected ? (
              <SupportConversation key={selected.id} ticket={selected} platform={false} onChanged={() => void refresh()} />
            ) : (
              <div className="flex h-full min-h-[460px] flex-col items-center justify-center gap-2 p-6 text-center text-sm text-slate-400">
                <LifeBuoy className="h-10 w-10" />
                Elige una solicitud o pulsa “Pedir ayuda”.
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
