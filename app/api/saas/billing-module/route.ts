import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { billableServiceKinds, type BillingModuleConfig } from "@/lib/billing/platform-services";

const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "no-store" } });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function authorize(request: NextRequest) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data.user) return null;
  const { data: profile } = await supabaseAdmin.from("profiles").select("role,active").eq("id", data.user.id).maybeSingle();
  return profile?.active && profile.role === "super_admin" ? data.user.id : null;
}

const validFee = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 10000
  && Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;

export async function GET(request: NextRequest) {
  if (!await authorize(request)) return reply({ error: "Solo el superadministrador puede configurar Facturación." }, 403);
  const storeId = request.nextUrl.searchParams.get("store_id") || "";
  if (!uuid.test(storeId)) return reply({ error: "Tienda inválida." }, 400);
  const [store, settings, rates] = await Promise.all([
    supabaseAdmin.from("stores").select("module_billing_enabled").eq("id", storeId).maybeSingle(),
    supabaseAdmin.from("billing_module_settings").select("profile,create_shipments,shipments_since").eq("store_id", storeId).maybeSingle(),
    supabaseAdmin.from("billing_platform_rates").select("service_kind,fee").eq("store_id", storeId),
  ]);
  if (store.error || settings.error || rates.error) return reply({ error: "No se pudo consultar la configuración de Facturación." }, 500);
  if (!store.data) return reply({ error: "Tienda no encontrada." }, 404);
  const data: BillingModuleConfig = {
    enabled: Boolean(store.data.module_billing_enabled),
    profile: settings.data?.profile === "luxury" ? "luxury" : "standard",
    create_shipments: Boolean(settings.data?.create_shipments),
    shipments_since: settings.data?.shipments_since ?? null,
    rates: Object.fromEntries((rates.data ?? []).map(rate => [rate.service_kind, Number(rate.fee)])),
  };
  return reply({ data });
}

export async function PUT(request: NextRequest) {
  const actor = await authorize(request);
  if (!actor) return reply({ error: "Solo el superadministrador puede configurar Facturación." }, 403);
  const body = await request.json().catch(() => null) as (Partial<BillingModuleConfig> & { store_id?: string }) | null;
  if (!body || !uuid.test(String(body.store_id || "")) || typeof body.enabled !== "boolean"
    || !["luxury", "standard"].includes(String(body.profile)) || typeof body.create_shipments !== "boolean"
    || !body.rates || typeof body.rates !== "object"
    || Object.entries(body.rates).some(([kind, fee]) => !billableServiceKinds.has(kind) || !validFee(fee))) {
    return reply({ error: "Revisa la configuración: cada comisión debe ser mayor que $0 y tener máximo dos decimales." }, 400);
  }
  const storeId = body.store_id!;
  const { data: store } = await supabaseAdmin.from("stores").select("id,module_shipping_enabled").eq("id", storeId).maybeSingle();
  if (!store) return reply({ error: "Tienda no encontrada." }, 404);
  if (body.enabled && !store.module_shipping_enabled) {
    return reply({ error: "Activa primero el módulo de Envíos: Facturación usa sus clientes, destinatarios y tarifas." }, 400);
  }

  const now = new Date().toISOString();
  const { data: current } = await supabaseAdmin.from("billing_module_settings")
    .select("shipments_since").eq("store_id", storeId).maybeSingle();
  const settings = await supabaseAdmin.from("billing_module_settings").upsert({
    store_id: storeId, profile: body.profile, create_shipments: body.create_shipments,
    // Solo los folios nuevos crean envíos; nunca se generan envíos de folios antiguos.
    shipments_since: body.create_shipments ? current?.shipments_since ?? now : current?.shipments_since ?? null,
    updated_at: now, updated_by: actor,
  });
  if (settings.error) return reply({ error: "No se pudo guardar la configuración de Facturación." }, 500);

  const kinds = Object.keys(body.rates);
  const removal = supabaseAdmin.from("billing_platform_rates").delete().eq("store_id", storeId);
  const removed = await (kinds.length ? removal.not("service_kind", "in", `(${kinds.join(",")})`) : removal);
  if (removed.error) return reply({ error: "No se pudieron actualizar las comisiones." }, 500);
  if (kinds.length) {
    const { error } = await supabaseAdmin.from("billing_platform_rates").upsert(
      kinds.map(kind => ({ store_id: storeId, service_kind: kind, fee: body.rates![kind], updated_at: now })),
      { onConflict: "store_id,service_kind" });
    if (error) return reply({ error: "No se pudieron guardar las comisiones." }, 500);
  }

  const { error } = await supabaseAdmin.from("stores").update({ module_billing_enabled: body.enabled }).eq("id", storeId);
  return error ? reply({ error: "No se pudo activar el módulo." }, 500) : reply({ ok: true });
}
