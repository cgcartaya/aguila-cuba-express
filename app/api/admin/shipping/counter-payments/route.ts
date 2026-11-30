import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { fail, shippingPaymentAccess } from "@/lib/services/shipping-payment-access";

const cents = z.number().int().positive().max(999_999_999_999).optional();
const payment = z.object({
  shipmentId: z.string().trim().min(1).max(100),
  requestId: z.uuid(),
  balanceCents: z.number().int().positive().max(999_999_999_999),
  amounts: z.strictObject({ cash: cents, zelle: cents, external_card: cents, other: cents }),
});

async function getShipment(shipmentId: string) {
  const { data } = await supabaseAdmin.from("shipments")
    .select("id, store_id, service_price, amount_paid, balance_due")
    .eq("id", shipmentId).is("deleted_at", null).maybeSingle();
  return data;
}

export async function GET(request: NextRequest) {
  const shipmentId = request.nextUrl.searchParams.get("shipmentId");
  if (!shipmentId) return fail("Falta el envío.");
  const shipment = await getShipment(shipmentId);
  if (!shipment) return fail("Envío no encontrado.", 404);
  const { denied } = await shippingPaymentAccess(request, shipment.store_id, true);
  if (denied) return denied;

  const [counter, receipts] = await Promise.all([
    supabaseAdmin.from("shipment_counter_payments").select("request_id, amounts, created_at")
      .eq("store_id", shipment.store_id).eq("shipment_id", shipment.id).order("created_at"),
    supabaseAdmin.from("payment_receipts")
      .select("id, amount, payment_method, stripe_checkout_session_id, clover_checkout_session_id, created_at")
      .eq("store_id", shipment.store_id).eq("shipment_id", shipment.id).order("created_at"),
  ]);
  if (counter.error || receipts.error) return fail("No se pudo consultar el historial de cobros.", 500);
  return NextResponse.json({
    balance: shipment.balance_due,
    paid: shipment.amount_paid,
    total: shipment.service_price,
    counter: counter.data,
    receipts: receipts.data.map(row => ({
      id: row.id, amount: row.amount, method: row.payment_method, date: row.created_at,
      online: Boolean(row.stripe_checkout_session_id || row.clover_checkout_session_id),
    })),
  });
}

export async function POST(request: NextRequest) {
  const parsed = payment.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Revisa los importes de pago.");
  const { shipmentId, requestId, balanceCents, amounts } = parsed.data;
  const shipment = await getShipment(shipmentId);
  if (!shipment) return fail("Envío no encontrado.", 404);
  const { denied, userId } = await shippingPaymentAccess(request, shipment.store_id, true);
  if (denied) return denied;

  const { error } = await supabaseAdmin.rpc("record_shipment_counter_payment", {
    p_store_id: shipment.store_id, p_shipment_id: shipment.id, p_request_id: requestId,
    p_recorded_by: userId, p_expected_balance_cents: balanceCents, p_amounts: amounts,
  });
  if (error?.code === "22023") return fail(error.message, 409);
  if (error?.code === "P0002") return fail("Envío no encontrado.", 404);
  if (error) return fail("No se pudo registrar el pago.", 500);
  return NextResponse.json({ ok: true });
}
