import { supabase } from "@/lib/supabase";

export const DOCUMENT_TOKEN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export async function createShippingDocumentLink(shipmentId: string, receiptFolio?: string) {
  const { data, error } = await supabase.rpc("manage_shipping_document_link", {
    p_shipment_id: shipmentId,
    p_receipt_folio: receiptFolio ?? null,
  });
  if (error || typeof data !== "string" || !DOCUMENT_TOKEN.test(data)) {
    return null;
  }
  return `/${receiptFolio ? "recibo" : "factura"}/${data}`;
}
