import { DOCUMENT_TOKEN } from "@/lib/services/shipping-document-links";
import { getPublicStoreBranding } from "@/lib/services/store-branding";
import type { StoreBranding } from "@/lib/saas/store-branding";
import { supabase } from "@/lib/supabase";

export type PublicPaymentReceipt = {
  brand: StoreBranding;
  receipt: Record<string, any>;
  shipment: Record<string, any>;
  store_name: string;
};

export async function getPublicPaymentReceipt(folio: string) {
  if (!DOCUMENT_TOKEN.test(folio)) return { data: null, error: null };
  const { data, error } = await supabase.rpc("read_shipping_document", {
    p_token: folio,
    p_receipt: true,
  });

  if (error) {
    return { data: null, error };
  }

  const brand = await getPublicStoreBranding(data?.receipt?.store_id);
  return {
    data: data ? { ...data, brand, store_name: brand.name } as PublicPaymentReceipt : null,
    error: null,
  };
}
