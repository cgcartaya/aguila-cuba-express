import { supabase } from "@/lib/supabase";

export type SupportStatus = "open" | "in_progress" | "resolved";

export type SupportTicket = {
  id: string;
  store_id: string;
  created_by: string;
  created_by_email: string | null;
  subject: string;
  status: SupportStatus;
  last_from: "store" | "platform";
  last_message_at: string;
  created_at: string;
};

export type SupportMessage = {
  id: string;
  ticket_id: string;
  author_id: string;
  author_email: string | null;
  from_platform: boolean;
  body: string;
  created_at: string;
};

export const SUPPORT_STATUS: Record<SupportStatus, { label: string; tone: string }> = {
  open: { label: "Abierta", tone: "bg-rose-50 text-rose-700" },
  in_progress: { label: "En curso", tone: "bg-amber-50 text-amber-700" },
  resolved: { label: "Resuelta", tone: "bg-emerald-50 text-emerald-700" },
};

const TICKET_FIELDS = "id,store_id,created_by,created_by_email,subject,status,last_from,last_message_at,created_at";

export async function listTickets(storeId?: string) {
  let query = supabase.from("support_tickets").select(TICKET_FIELDS).order("last_message_at", { ascending: false }).limit(200);
  if (storeId) query = query.eq("store_id", storeId);
  const { data, error } = await query;
  return { data: (data as SupportTicket[]) || [], error: error?.message || "" };
}

export async function listMessages(ticketId: string) {
  const { data, error } = await supabase
    .from("support_messages")
    .select("id,ticket_id,author_id,author_email,from_platform,body,created_at")
    .eq("ticket_id", ticketId)
    .order("created_at");
  return { data: (data as SupportMessage[]) || [], error: error?.message || "" };
}

async function currentUserId() {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error("Inicia sesión nuevamente.");
  return id;
}

export async function createTicket(storeId: string, subject: string, body: string) {
  const userId = await currentUserId();
  const ticket = await supabase
    .from("support_tickets")
    .insert({ store_id: storeId, subject: subject.trim(), created_by: userId })
    .select(TICKET_FIELDS)
    .single();
  if (ticket.error) throw new Error(ticket.error.message);
  const message = await supabase
    .from("support_messages")
    .insert({ ticket_id: ticket.data.id, body: body.trim(), author_id: userId, from_platform: false });
  if (message.error) throw new Error(message.error.message);
  return ticket.data as SupportTicket;
}

export async function sendMessage(ticketId: string, body: string, fromPlatform: boolean) {
  const userId = await currentUserId();
  const { error } = await supabase
    .from("support_messages")
    .insert({ ticket_id: ticketId, body: body.trim(), author_id: userId, from_platform: fromPlatform });
  if (error) throw new Error(error.message);
}

export async function setTicketStatus(ticketId: string, status: SupportStatus) {
  const { error } = await supabase.from("support_tickets").update({ status }).eq("id", ticketId);
  if (error) throw new Error(error.message);
}

export function supportDate(value: string) {
  return new Date(value).toLocaleString("es-US", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
