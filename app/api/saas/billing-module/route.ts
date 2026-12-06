import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { BillingModuleConfig } from "@/lib/billing/platform-services";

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

const validFee = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 10000
  && Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;

export async function GET(request: NextRequest) {
  if (!await authorize(request)) return reply({ error: "Solo el superadministrador puede configurar Facturación." }, 403);
  const storeId = request.nextUrl.searchParams.get("store_id") || "";
  if (!uuid.test(storeId)) return reply({ error: "Tienda inválida." }, 400);
  const [store, settings] = await Promise.all([
    supabaseAdmin.from("stores").select("module_billing_enabled").eq("id", storeId).maybeSingle(),
    supabaseAdmin.from("billing_module_settings").select("profile,create_shipments,shipments_since,fee_per_folio").eq("store_id", storeId).maybeSingle(),
  ]);
  if (store.error || settings.error) return reply({ error: "No se pudo consultar la configuración de Facturación." }, 500);
  if (!store.data) return reply({ error: "Tienda no encontrada." }, 404);
  const data: BillingModuleConfig = {
    enabled: Boolean(store.data.module_billing_enabled),
    profile: settings.data?.profile === "luxury" ? "luxury" : "standard",
    create_shipments: Boolean(settings.data?.create_shipments),
    shipments_since: settings.data?.shipments_since ?? null,
    fee_per_folio: Number(settings.data?.fee_per_folio ?? 0),
  };
  return reply({ data });
}

export async function PUT(request: NextRequest) {
  const actor = await authorize(request);
  if (!actor) return reply({ error: "Solo el superadministrador puede configurar Facturación." }, 403);
  const body = await request.json().catch(() => null) as (Partial<BillingModuleConfig> & { store_id?: string }) | null;
  if (!body || !uuid.test(String(body.store_id || ""))
    || !["luxury", "standard"].includes(String(body.profile)) || typeof body.create_shipments !== "boolean"
    || !validFee(body.fee_per_folio)) {
    return reply({ error: "Revisa la configuración: la comisión por factura debe ser $0 o más, con máximo dos decimales." }, 400);
  }
  const storeId = body.store_id!;
  const { data: store } = await supabaseAdmin.from("stores").select("id").eq("id", storeId).maybeSingle();
  if (!store) return reply({ error: "Tienda no encontrada." }, 404);

  const now = new Date().toISOString();
  const { data: current } = await supabaseAdmin.from("billing_module_settings")
    .select("shipments_since,fee_per_folio,fee_since").eq("store_id", storeId).maybeSingle();
  const fee = Math.round(body.fee_per_folio! * 100) / 100;
  const settings = await supabaseAdmin.from("billing_module_settings").upsert({
    store_id: storeId, profile: body.profile, create_shipments: body.create_shipments,
    // Solo los folios nuevos crean envíos; nunca se generan envíos de folios antiguos.
    shipments_since: body.create_shipments ? current?.shipments_since ?? now : current?.shipments_since ?? null,
    fee_per_folio: fee,
    // La comisión (o su cambio) se aplica solo a las facturas emitidas desde ahora.
    fee_since: fee > 0 ? (Number(current?.fee_per_folio ?? 0) === fee && current?.fee_since ? current.fee_since : now) : null,
    updated_at: now, updated_by: actor,
  });
  if (settings.error) return reply({ error: "No se pudo guardar la configuración de Facturación." }, 500);

  // Al empezar a cobrar la comisión, la agencia recibe un "Cargo por servicio" por factura con ese
  // importe para trasladarlo a sus clientes. Es suyo: puede subirlo, desactivarlo o quitarlo.
  let serviceFeeCreated = false;
  if (fee > 0 && Number(current?.fee_per_folio ?? 0) === 0) {
    const created = await supabaseAdmin.from("folio_auto_charges").upsert({
      store_id: storeId, code: "cargo-por-servicio", label: "Cargo por servicio", scope: "invoice",
      cents: Math.round(fee * 100), active: true, sort: 100, updated_by: actor,
    }, { onConflict: "store_id,code", ignoreDuplicates: true }).select("id");
    serviceFeeCreated = !created.error && (created.data?.length ?? 0) > 0;
  }

  return reply({ ok: true, serviceFeeCreated });
}
