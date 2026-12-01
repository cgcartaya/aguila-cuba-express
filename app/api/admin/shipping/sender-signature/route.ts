import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { StoreMembership } from "@/lib/admin/access";
import { hasShippingPermission } from "@/lib/shipping/permissions";
import { supabaseAdmin } from "@/lib/supabase-admin";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const ids = z.object({ storeId: z.uuid(), shipmentId: z.string().trim().min(1).max(100) });
const issue = ids.extend({ channel: z.enum(["counter", "link"]) });

async function authorize(request: NextRequest, storeId: string) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data: { user } } = await supabaseAdmin.auth.getUser(token);
  if (!user) return null;
  const { data: profile } = await supabaseAdmin.from("profiles").select("active,role").eq("id", user.id).maybeSingle();
  if (!profile?.active) return null;
  if (profile.role === "super_admin") return user.id;

  const { data } = await supabaseAdmin.from("store_users").select("active,role,permissions")
    .eq("store_id", storeId).eq("user_id", user.id).eq("active", true).maybeSingle();
  const membership = data as StoreMembership | null;
  if (hasShippingPermission(membership, "shipping.edit") || hasShippingPermission(membership, "shipping.billing")) return user.id;
  return null;
}

export async function GET(request: NextRequest) {
  const parsed = ids.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return fail("Faltan los datos del envío.");
  const { storeId, shipmentId } = parsed.data;
  if (!(await authorize(request, storeId))) return fail("Tu cuenta no tiene acceso a estas firmas.", 403);

  const [settings, history, current] = await Promise.all([
    supabaseAdmin.from("shipping_settings").select("sender_signature_enabled").eq("store_id", storeId).maybeSingle(),
    supabaseAdmin.from("shipment_sender_signatures")
      .select("id,channel,created_at,expires_at,revoked_at,signed_at,signer_name,strokes,snapshot")
      .eq("shipment_id", shipmentId).eq("store_id", storeId)
      .or("signed_at.not.is.null,revoked_at.is.null").order("created_at", { ascending: false }).limit(10),
    supabaseAdmin.rpc("current_shipment_sender_signature", { p_store: storeId, p_shipment: shipmentId }),
  ]);
  if (settings.error || history.error || current.error) return fail("No se pudieron consultar las firmas.", 500);
  if (!current.data) return fail("No se encontró el envío.", 404);
  return NextResponse.json(
    { enabled: settings.data?.sender_signature_enabled ?? false, history: history.data, current: current.data, checkedAt: Date.now() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const parsed = issue.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Faltan los datos del envío.");
  const { storeId, shipmentId, channel } = parsed.data;
  const userId = await authorize(request, storeId);
  if (!userId) return fail("Tu cuenta no tiene permisos para solicitar firmas.", 403);

  const token = randomBytes(32).toString("hex");
  const { data, error } = await supabaseAdmin.rpc("issue_shipment_sender_signature", {
    p_store: storeId, p_shipment: shipmentId, p_user: userId, p_channel: channel,
    p_token_hash: createHash("sha256").update(token).digest("hex"),
  });
  if (error?.code === "22023") return fail(error.message, 409);
  if (error?.code === "P0002") return fail("No se encontró el envío.", 404);
  if (error) return fail("No se pudo preparar la firma.", 500);

  return NextResponse.json({ path: `/firmar-envio#${token}`, expiresAt: data }, { headers: { "Cache-Control": "no-store" } });
}
