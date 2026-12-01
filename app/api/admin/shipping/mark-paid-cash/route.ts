import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { createPaymentReceipt } from "@/lib/services/receipts";

import { fail, shippingPaymentAccess } from "@/lib/services/shipping-payment-access";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const shipmentId = String(body.shipmentId || "").trim();
  if (!shipmentId) return fail("Falta el envío.");

  const { data: shipment, error: shipmentError } = await supabaseAdmin
    .from("shipments")
    .select("id, store_id, service_price, balance_due, payment_status")
    .eq("id", shipmentId)
    .is("deleted_at", null)
    .maybeSingle();

  if (shipmentError || !shipment) return fail("Envío no encontrado.", 404);

  const { denied, userId } = await shippingPaymentAccess(request, shipment.store_id);
  if (denied) return denied;

  if (shipment.payment_status === "paid") {
    return fail("Este envío ya está marcado como pagado.");
  }

  // Lo que se cobra AHORA en efectivo es el saldo pendiente, no
  // necesariamente el total de la factura — puede haber un pago parcial
  // anterior (efectivo o tarjeta).
  const amountCollectedNow = Number(shipment.balance_due || 0);

  const { data: updated, error: updateError } = await supabaseAdmin
    .from("shipments")
    .update({
      amount_paid: shipment.service_price,
      balance_due: 0,
      payment_status: "paid",
      payment_method: "cash",
    })
    .eq("id", shipmentId)
    .eq("store_id", shipment.store_id)
    .is("deleted_at", null)
    .eq("balance_due", shipment.balance_due)
    .neq("payment_status", "paid")
    .select("id")
    .maybeSingle();

  if (updateError) return fail("No se pudo marcar el envío como pagado.", 500);

  if (!updated) return fail("El saldo cambió. Actualiza el envío antes de cobrar.", 409);

  const { data: receipt, error: receiptError } = await createPaymentReceipt({
    storeId: shipment.store_id,
    shipmentId: shipment.id,
    amount: amountCollectedNow,
    paymentMethod: "cash",
    createdBy: userId,
  });

  if (receiptError) {
    // El envío ya quedó marcado como pagado; el recibo es un plus — no
    // tumbamos la respuesta si falla, pero sí avisamos.
    return NextResponse.json({ ok: true, folio: null, warning: "Pagado, pero no se pudo generar el recibo. Avisa para revisarlo." });
  }

  return NextResponse.json({ ok: true, folio: receipt?.folio || null });
}
