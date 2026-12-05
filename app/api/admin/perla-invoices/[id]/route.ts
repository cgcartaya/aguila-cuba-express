import { supabaseAdmin } from "@/lib/supabase-admin";
import { invoicePdf } from "@/lib/saas-billing/pdf";
import type { Invoice } from "@/lib/saas-billing/model";

export const runtime = "nodejs";

// PDF de una factura de Perla para los miembros de la tienda facturada ("Mi cuenta con Perla").
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const fail = (message: string, status: number) => new Response(message, { status, headers });

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!uuid.test(id)) return fail("Factura no válida.", 400);
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return fail("No se recibió la sesión.", 401);
  const { data: auth } = await supabaseAdmin.auth.getUser(token);
  if (!auth.user) return fail("Sesión inválida.", 401);

  const { data: invoice } = await supabaseAdmin.from("saas_subscription_invoices").select("*")
    .eq("id", id).in("status", ["pending", "paid"]).maybeSingle();
  if (!invoice) return fail("Factura no encontrada.", 404);

  const [{ data: profile }, { data: membership }] = await Promise.all([
    supabaseAdmin.from("profiles").select("role,active").eq("id", auth.user.id).maybeSingle(),
    supabaseAdmin.from("store_users").select("active").eq("store_id", invoice.store_id).eq("user_id", auth.user.id).eq("active", true).maybeSingle(),
  ]);
  if (!profile?.active || (profile.role !== "super_admin" && !membership)) return fail("No tienes acceso a esta factura.", 403);

  return new Response(new Uint8Array(await invoicePdf(invoice as Invoice)), {
    headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${invoice.number}.pdf"` },
  });
}
