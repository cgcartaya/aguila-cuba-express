"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Loader2, Send } from "lucide-react";

import {
  listMessages,
  sendMessage,
  setTicketStatus,
  SUPPORT_STATUS,
  supportDate,
  type SupportMessage,
  type SupportStatus,
  type SupportTicket,
} from "@/lib/support";

/** Conversación de un ticket. `platform` = la ve el super admin (puede cambiar el estado). */
export default function SupportConversation({
  ticket,
  platform,
  storeName,
  onChanged,
}: {
  ticket: SupportTicket;
  platform: boolean;
  storeName?: string;
  onChanged: () => void;
}) {
  const [messages, setMessages] = useState<SupportMessage[] | null>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    listMessages(ticket.id).then((result) => {
      if (!active) return;
      setError(result.error);
      setMessages(result.data);
    });
    return () => {
      active = false;
    };
  }, [ticket.id, revision]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    setError("");
    try {
      await sendMessage(ticket.id, reply, platform);
      setReply("");
      setRevision((value) => value + 1);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo enviar.");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(status: SupportStatus) {
    setError("");
    try {
      await setTicketStatus(ticket.id, status);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cambiar el estado.");
    }
  }

  const status = SUPPORT_STATUS[ticket.status];

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-slate-100 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-black text-[#071a3d]">{ticket.subject}</h2>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${status.tone}`}>{status.label}</span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {storeName ? `${storeName} · ` : ""}
          Abierta por {ticket.created_by_email || "usuario"} el {supportDate(ticket.created_at)}
        </p>
        {platform && (
          <div className="mt-3 flex flex-wrap gap-2">
            {(Object.keys(SUPPORT_STATUS) as SupportStatus[]).map((key) => (
              <button
                key={key}
                type="button"
                disabled={ticket.status === key}
                onClick={() => void changeStatus(key)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${ticket.status === key ? "border-[#071a3d] bg-[#071a3d] text-white" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
              >
                {SUPPORT_STATUS[key].label}
              </button>
            ))}
          </div>
        )}
      </header>

      <ol className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 p-4">
        {!messages ? (
          <li role="status" className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando conversación…</li>
        ) : (
          messages.map((message) => {
            const mine = message.from_platform === platform;
            return (
              <li key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${mine ? "bg-[#071a3d] text-white" : "border border-slate-200 bg-white text-slate-800"}`}>
                  <p className="whitespace-pre-line">{message.body}</p>
                  <p className={`mt-1 text-[11px] ${mine ? "text-white/60" : "text-slate-400"}`}>
                    {message.from_platform ? "Perla Marketplace" : message.author_email || "Agencia"} · {supportDate(message.created_at)}
                  </p>
                </div>
              </li>
            );
          })
        )}
      </ol>

      <form onSubmit={submit} className="border-t border-slate-100 p-3">
        {error && <p role="alert" className="mb-2 text-sm font-bold text-rose-700">{error}</p>}
        {!platform && ticket.status === "resolved" && (
          <p className="mb-2 text-xs text-slate-500">Esta solicitud está resuelta. Si escribes de nuevo, se vuelve a abrir.</p>
        )}
        <div className="flex gap-2">
          <label className="sr-only" htmlFor={`reply-${ticket.id}`}>Escribe tu mensaje</label>
          <textarea
            id={`reply-${ticket.id}`}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            rows={2}
            maxLength={4000}
            placeholder={platform ? "Responder a la agencia…" : "Escribe tu mensaje…"}
            className="min-h-11 flex-1 rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-blue-300"
          />
          <button disabled={busy || !reply.trim()} className="inline-flex items-center gap-2 self-end rounded-xl bg-[#071a3d] px-4 py-3 text-sm font-black text-white disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send size={16} />}
            Enviar
          </button>
        </div>
      </form>
    </div>
  );
}
