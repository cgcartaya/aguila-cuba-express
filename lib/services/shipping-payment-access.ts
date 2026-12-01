import { NextRequest, NextResponse } from "next/server";
import type { StoreMembership } from "@/lib/admin/access";
import { hasShippingPermission } from "@/lib/shipping/permissions";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

// Mismo patrón de autenticación que el resto de app/api/admin/*, pero sin
// restringir por rol: cualquier miembro activo de la tienda puede cobrar
// en efectivo durante una recogida (no solo OWNER/ADMIN).
export async function shippingPaymentAccess(request: NextRequest, storeId: string, counter = false) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { denied: fail("No se recibió la sesión.", 401), userId: null as string | null };
  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data.user) return { denied: fail("Sesión inválida.", 401), userId: null };
  const { data: profile } = await supabaseAdmin.from("profiles").select("role,active").eq("id", data.user.id).maybeSingle();
  if (!profile?.active) return { denied: fail("Usuario inactivo.", 403), userId: null };
  if (profile.role === "super_admin") return { denied: null, userId: data.user.id };
  const { data: membership } = await supabaseAdmin.from("store_users").select("*").eq("store_id", storeId).eq("user_id", data.user.id).eq("active", true).maybeSingle();
  if (!membership) return { denied: fail("No tienes acceso a esta tienda.", 403), userId: null };
  if (["ASSIGNER", "SHIPPING_CATALOG"].includes(membership.role)) return { denied: fail("Tu rol solo permite asignar repartidores.", 403), userId: null };
  if (counter && !hasShippingPermission(membership as StoreMembership, "shipping.billing")
    && !hasShippingPermission(membership as StoreMembership, "shipping.edit")) {
    return { denied: fail("Tu rol no permite gestionar cobros de mostrador.", 403), userId: null };
  }
  return { denied: null, userId: data.user.id };
}
