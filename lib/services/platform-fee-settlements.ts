import { supabase } from "@/lib/supabase"

export type PlatformFeeSettlement = {
  id: string
  store_id: string
  period_start: string
  period_end: string
  sales_amount: number
  fee_amount: number
  registered_at: string
  notes: string | null
}

export type PendingPlatformFee = {
  periodStart: string
  salesAmount: number
  feeAmount: number
  ordersCount: number
}

export async function getPendingPlatformFee(
  storeId: string
): Promise<PendingPlatformFee> {
  const { data, error } = await supabase.rpc("get_store_pending_platform_fee", {
    p_store_id: storeId,
  })

  if (error || !data) {
    console.error("Error loading pending platform fee:", error)
    return { periodStart: "", salesAmount: 0, feeAmount: 0, ordersCount: 0 }
  }

  return data as PendingPlatformFee
}

export async function getPlatformFeeSettlementHistory(
  storeId: string
): Promise<PlatformFeeSettlement[]> {
  const { data, error } = await supabase
    .from("platform_fee_settlements")
    .select(
      "id, store_id, period_start, period_end, sales_amount, fee_amount, registered_at, notes"
    )
    .eq("store_id", storeId)
    .order("period_end", { ascending: false })

  if (error || !data) {
    console.error("Error loading settlement history:", error)
    return []
  }

  return data as PlatformFeeSettlement[]
}

/**
 * Cierra el periodo pendiente y lo marca como pagado. Úsalo solo
 * cuando YA recibiste el dinero de la tienda por ese acumulado.
 */
export async function registerPlatformFeeSettlement(
  storeId: string,
  notes?: string
) {
  const pending = await getPendingPlatformFee(storeId)

  if (pending.feeAmount <= 0) {
    return {
      data: null,
      error: { message: "No hay comisión pendiente por registrar." },
    }
  }

  const periodEnd = new Date().toISOString()

  const result = await supabase
    .from("platform_fee_settlements")
    .insert({
      store_id: storeId,
      period_start: pending.periodStart,
      period_end: periodEnd,
      sales_amount: pending.salesAmount,
      fee_amount: pending.feeAmount,
      notes: notes?.trim() || null,
    })
    .select(
      "id, store_id, period_start, period_end, sales_amount, fee_amount, registered_at, notes"
    )
    .single()

  return result
}
