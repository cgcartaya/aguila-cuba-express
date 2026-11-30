import { DOCUMENT_TOKEN } from "@/lib/services/shipping-document-links";
import { getPublicStoreBranding } from "@/lib/services/store-branding";
import type { StoreBranding } from "@/lib/saas/store-branding";
import type { Shipment, ShipmentItem } from "@/lib/shipping/types";
import { supabase } from "@/lib/supabase";

export type PublicShippingInvoice = {
  brand: StoreBranding;
  store?: { name?: string; logo_url?: string | null };
  shipment: Shipment;
  items: ShipmentItem[];
};

export async function getPublicShippingInvoice(
  trackingCode: string
) {
  if (!DOCUMENT_TOKEN.test(trackingCode)) return { data: null, error: null };
  const { data, error } = await supabase.rpc("read_shipping_document", {
    p_token: trackingCode,
    p_receipt: false,
  });

  if (error) {
    return {
      data: null,
      error,
    };
  }

  const brand = await getPublicStoreBranding(data?.shipment?.store_id);
  return {
    data: data ? { ...data, brand } as PublicShippingInvoice : null,
    error: null,
  };
}
