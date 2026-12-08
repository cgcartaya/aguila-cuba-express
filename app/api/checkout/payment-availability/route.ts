import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getCloverSettings } from "@/lib/services/clover-admin";
import { squareCheckoutAvailable } from "@/lib/services/square-checkout";
import { getStoreStripeContext } from "@/lib/services/stripe-admin";

const getCachedPaymentAvailability = unstable_cache(
  async (storeId: string) => {
    const { data: store } = await supabaseAdmin
      .from("stores")
      .select("slug, storefront_order_request_mode, checkout_square_card_surcharge, stripe_mode, stripe_account_id, stripe_charges_enabled, stripe_direct_secret_key, active_payment_provider")
      .eq("id", storeId)
      .maybeSingle();

    if (!store || store.storefront_order_request_mode === true) return { available: false };
    if (store.active_payment_provider === "square") return {
      available: await squareCheckoutAvailable(storeId).catch(() => false),
      ...(store.checkout_square_card_surcharge === false ? { cardSurchargeRate: 0 } : {}),
    };
    if (store.active_payment_provider === "stripe") return { available: Boolean(getStoreStripeContext(store)) };
    const clover = await getCloverSettings(storeId);
    const cloverAvailable = Boolean(clover?.enabled && clover.private_token && clover.webhook_secret);
    if (store.active_payment_provider === "clover") return { available: cloverAvailable };
    return { available: cloverAvailable || Boolean(getStoreStripeContext(store)) };
  },
  ["payment-availability-v6"],
  { revalidate: 60, tags: ["payment-availability"] },
);

export async function GET(request: NextRequest) {
  const storeId = String(request.nextUrl.searchParams.get("storeId") || "").trim();
  if (!storeId) return NextResponse.json({ available: false }, { headers: { "Cache-Control": "no-store" } });

  const availability = await getCachedPaymentAvailability(storeId);
  return NextResponse.json(
    availability,
    { headers: { "Cache-Control": "no-store" } },
  );
}
