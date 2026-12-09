"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { LifeBuoy, Loader2 } from "lucide-react";

import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";
import SupportConversation from "@/components/support/SupportConversation";
import { supabase } from "@/lib/supabase";
import { listTickets, SUPPORT_STATUS, supportDate, type SupportStatus, type SupportTicket } from "@/lib/support";

export default function SaasSupportPage() {
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [stores, setStores] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [statusFilter, setStatusFilter] = useState<SupportStatus | "pending" | "all">("pending");

  const refresh = useCallback(async () => {
    const result = await listTickets();
    setError(result.error);
    setTickets(result.data);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([listTickets(), supabase.from("stores").select("id,name")]).then(([result, storeList]) => {
      if (!active) return;
      setError(result.error);
      setTickets(result.data);
      setStores(new Map((storeList.data || []).map((store) => [store.id as string, store.name as string])));
    });
    return () => {
      active = false;
    };
  }, []);

  const visible = useMemo(
    () =>
      (tickets || []).filter((ticket) =>
        statusFilter === "all" ? true : statusFilter === "pending" ? ticket.status !== "resolved" : ticket.status === statusFilter,
      ),
    [tickets, statusFilter],
  );

  const waiting = (tickets || []).filter((ticket) => ticket.status !== "resolved" && ticket.last_from === "store").length;
  const selected = tickets?.find((ticket) => ticket.id === selectedId) || null;

  return (
    <main className="min-h-screen bg-[#f6f8fc] px-4 py-5 md:px-6 xl:px-8">
      <div className="mx-auto max-w-[1400px] space-y-5">
        <AdminPageHeader
          className="!mb-0"
          eyebrow="Atención a clientes"
          title="Soporte"
          description={tickets ? `${waiting} solicitud(es) esperando tu respuesta.` : "Solicitudes de ayuda de las agencias."}
        />

        {error && <p role="alert" className="rounded-2xl bg-rose-50 p-3 text-sm font-bold text-rose-700">{error}</p>}

        <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
          <section className="overflow-hidden rounded-[28px] border border-slate-200/80 bg-white">
            <div className="border-b border-slate-100 p-3">
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
                aria-label="Filtrar por estado"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold"
              >
                <option value="pending">Sin resolver</option>
                <option value="open">Abiertas</option>
                <option value="in_progress">En curso</option>
                <option value="resolved">Resueltas</option>
                <option value="all">Todas</option>
              </select>
            </div>
            {!tickets ? (
              <p role="status" className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
            ) : !visible.length ? (
              <p className="p-8 text-center text-sm text-slate-400">No hay solicitudes aquí.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {visible.map((ticket) => (
                  <li key={ticket.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(ticket.id)}
                      className={`w-full p-4 text-left hover:bg-slate-50 ${ticket.id === selectedId ? "bg-slate-50" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate font-bold text-[#071a3d]">{ticket.subject}</p>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black ${SUPPORT_STATUS[ticket.status].tone}`}>{SUPPORT_STATUS[ticket.status].label}</span>
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-500">
                        {stores.get(ticket.store_id) || "Tienda"} · {ticket.last_from === "store" && ticket.status !== "resolved" ? "Te toca responder" : "Respondida"} · {supportDate(ticket.last_message_at)}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="min-h-[520px] overflow-hidden rounded-[28px] border border-slate-200/80 bg-white">
            {selected ? (
              <SupportConversation
                key={selected.id}
                ticket={selected}
                platform
                storeName={stores.get(selected.store_id)}
                onChanged={() => void refresh()}
              />
            ) : (
              <div className="flex h-full min-h-[520px] flex-col items-center justify-center gap-2 text-sm text-slate-400">
                <LifeBuoy className="h-10 w-10" /> Elige una solicitud para responder.
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
