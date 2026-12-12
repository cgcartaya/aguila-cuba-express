import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { readPaymentAvailability } from "@/lib/services/payment-availability";

const getCachedPaymentAvailability = unstable_cache(
  readPaymentAvailability,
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
