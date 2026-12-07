import { supabase } from "@/lib/supabase";
import { folioDocumentNumber, folioDocumentPath, folioDocumentUrl, folioMoney, type FolioDocument } from "@/lib/luxury/folio-document";

export type FolioShipment = { line_key: string; shipment_id: string; tracking_code: string | null; status: string | null; recipient_name: string | null };
type ShareInvoice = Pick<FolioDocument, "agency" | "issuer" | "customer_name" | "folio" | "total_cents" | "paid_cents" | "sender_contact"> & { id: string };

/** Enlace privado (token) del PDF de la factura. */
export async function folioDocumentToken(storeId: string, folioId: string) {
  const { data, error } = await supabase.rpc("get_luxury_folio_document_link", { p_store: storeId, p_id: folioId });
  if (error || typeof data !== "string") throw new Error(error?.message || "No se pudo preparar el enlace de la factura.");
  return data;
}

export async function folioShipments(storeId: string, folioId: string) {
  const { data } = await supabase.rpc("get_billing_folio_shipments", { p_store: storeId, p_folio: folioId });
  return (data ?? []) as FolioShipment[];
}

export function folioWhatsAppMessage(invoice: ShareInvoice, agencyName: string, invoiceUrl: string, shipments: FolioShipment[], origin: string) {
  const balance = Math.max(invoice.total_cents - (invoice.paid_cents ?? 0), 0);
  return [
    `🧾 *${agencyName}*`,
    "",
    `Hola ${invoice.customer_name}, aquí tiene su factura #${folioDocumentNumber(invoice.folio)}.`,
    "",
    `Total de la factura: *${folioMoney(invoice.total_cents)}*`,
    `Saldo pendiente: *${folioMoney(balance)}*`,
    "",
    "📄 *Ver o descargar factura:*",
    invoiceUrl,
    ...(shipments.length ? ["", shipments.length === 1 ? "📦 *Rastrear el envío:*" : "📦 *Rastrear los envíos:*",
      ...shipments.flatMap(shipment => shipment.tracking_code ? [
        `${shipment.tracking_code}${shipment.recipient_name ? " · " + shipment.recipient_name : ""}`,
        `${origin}/rastrear/${encodeURIComponent(shipment.tracking_code)}`,
      ] : [])] : []),
  ].join("\n");
}

/**
 * Teléfono en formato internacional para wa.me. Los clientes se guardan con
 * 10 dígitos (EE. UU. sin el 1), así que se le antepone el 1.
 */
export function whatsAppDigits(phone: string | null | undefined) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length === 10 ? "1" + digits : digits;
}

/** URL de wa.me al teléfono del remitente con la factura y los rastreos. */
export async function folioWhatsAppUrl({ storeId, invoice, agencyName, publicOrigin, token, shipments }: {
  storeId: string; invoice: ShareInvoice; agencyName: string; publicOrigin: string | null;
  token?: string; shipments?: FolioShipment[];
}) {
  const link = token || await folioDocumentToken(storeId, invoice.id);
  const invoiceUrl = folioDocumentUrl(link, invoice);
  const origin = invoice.issuer?.origin || publicOrigin || new URL(invoiceUrl).origin;
  const message = folioWhatsAppMessage(invoice, invoice.issuer?.name || agencyName || "Factura", invoiceUrl, shipments ?? await folioShipments(storeId, invoice.id), origin);
  const phone = whatsAppDigits(invoice.sender_contact?.phone);
  return { url: `https://wa.me/${phone}?text=${encodeURIComponent(message)}`, token: link };
}

/**
 * Abre una pestaña en el clic (para que el navegador no la bloquee) y la
 * redirige cuando la URL está lista. Si falla, cierra la pestaña.
 */
export async function openInNewTab(resolve: () => Promise<string>) {
  const tab = window.open("", "_blank");
  try {
    const url = await resolve();
    if (tab) { tab.opener = null; tab.location.replace(url); } else window.location.assign(url);
  } catch (cause) {
    tab?.close();
    throw cause;
  }
}

export const folioPdfPath = folioDocumentPath;
