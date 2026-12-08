import { publicSupabase } from "@/lib/supabase-public";
import { supabase } from "@/lib/supabase"
import type { Store } from "@/lib/saas/store-types"

const STORE_PUBLIC_FIELDS = `
  id,
  name,
  slug,
  domain,
  subdomain,
  meta_title,
  meta_description,
  og_image_url,
  store_og_image_url,
  order_og_image_url,
  tracking_og_image_url,
  logo_url,
  favicon_url,
  primary_color,
  secondary_color,
  is_active,
  has_landing,
  module_store_enabled,
  module_shipping_enabled,
  module_billing_enabled,
  module_analytics_enabled,
  module_marketing_enabled,
  has_child_agencies,
  storefront_language_selector,
  storefront_combos_by_province,
  storefront_fresh_products_notice,
  storefront_order_request_mode,
  checkout_local_delivery_choice,
  checkout_boxes_and_combos,
  checkout_square_card_surcharge,
  checkout_fresh_express,
  storefront_template,
  module_pickups_enabled,
  module_menu_enabled,
  module_lockers_enabled,
  locker_receiving_address,
  locker_whatsapp,
  module_procedures_enabled,
  procedures_public_enabled,
  module_reservas_enabled,
  plan,
  monthly_price,
  platform_fee_enabled,
  platform_fee_percent,
  payment_status,
  last_payment_date,
  next_payment_date,
  client_name,
  client_phone,
  client_email,
  notes,
  created_at
`

const STORE_ADMIN_FIELDS = `${STORE_PUBLIC_FIELDS},module_economy_enabled,parent_store_id` as const

export async function getStores(): Promise<Store[]> {
  const { data, error } = await supabase
    .from("stores")
    .select(STORE_ADMIN_FIELDS)
    .order("name", { ascending: true })

  if (error) {
    console.error("Error loading stores:", error)
    return []
  }

  return data as Store[]
}

export async function getStoreById(id: string): Promise<Store | null> {
  const { data, error } = await supabase
    .from("stores")
    .select(STORE_ADMIN_FIELDS)
    .eq("id", id)
    .maybeSingle()

  if (error) {
    console.error("Error loading store by id:", error)
    return null
  }

  return data as Store | null
}

function publicStoreWithCorrectedName(store: Store | null): Store | null {
  if (store?.slug === "wf-cago" && store.name?.trim().toLowerCase() === "wf cago") {
    return { ...store, name: "WF Cargo Envíos" }
  }
  return store
}

export async function getStoreBySlug(slug: string): Promise<Store | null> {
  const { data, error } = await publicSupabase
    .from("stores")
    .select(STORE_PUBLIC_FIELDS)
    .eq("slug", slug)
    .maybeSingle()

  if (error) {
    console.error("Error loading store by slug:", error)
    return null
  }

  return publicStoreWithCorrectedName(data as Store | null)
}

export async function getStoreByDomain(domain: string): Promise<Store | null> {
  const cleanDomain = domain.replace(/^www\./, "").toLowerCase().trim()

  const { data, error } = await publicSupabase
    .from("stores")
    .select(STORE_PUBLIC_FIELDS)
    .eq("domain", cleanDomain)
    .maybeSingle()

  if (error) {
    console.error("Error loading store by domain:", error)
    return null
  }

  return publicStoreWithCorrectedName(data as Store | null)
}

export async function getStoreBySubdomain(
  subdomain: string
): Promise<Store | null> {
  const cleanSubdomain = subdomain.toLowerCase().trim()

  const { data, error } = await publicSupabase
    .from("stores")
    .select(STORE_PUBLIC_FIELDS)
    .eq("subdomain", cleanSubdomain)
    .maybeSingle()

  if (error) {
    console.error("Error loading store by subdomain:", error)
    return null
  }

  return publicStoreWithCorrectedName(data as Store | null)
}



export async function createStore(store: {
  name: string
  slug: string
  domain?: string | null
  subdomain?: string | null
  meta_title?: string | null
  meta_description?: string | null
  og_image_url?: string | null
  store_og_image_url?: string | null
  order_og_image_url?: string | null
  tracking_og_image_url?: string | null
  logo_url?: string | null
  favicon_url?: string | null
  primary_color?: string | null
  secondary_color?: string | null
  plan: string
  monthly_price?: number | null
  is_active?: boolean
}) {
  const result = await supabase
    .from("stores")
    .insert({
      ...store,
      is_active: true,
    })
    .select(STORE_PUBLIC_FIELDS)
    .single()

  return result
}

export async function updateStore(
  id: string,
  store: {
    name?: string
    slug?: string
    domain?: string | null
    subdomain?: string | null
    meta_title?: string | null
    meta_description?: string | null
    og_image_url?: string | null
    store_og_image_url?: string | null
    order_og_image_url?: string | null
    tracking_og_image_url?: string | null
    logo_url?: string | null
    favicon_url?: string | null
    primary_color?: string | null
    secondary_color?: string | null
    is_active?: boolean
    has_landing?: boolean
    module_store_enabled?: boolean
    storefront_language_selector?: boolean
    storefront_combos_by_province?: boolean
    storefront_fresh_products_notice?: boolean
    storefront_order_request_mode?: boolean
    checkout_local_delivery_choice?: boolean
    checkout_boxes_and_combos?: boolean
    checkout_square_card_surcharge?: boolean
    checkout_fresh_express?: boolean
    storefront_template?: "clasica" | "supermercado"
    module_shipping_enabled?: boolean
    module_pickups_enabled?: boolean
    module_menu_enabled?: boolean
    module_lockers_enabled?: boolean
    locker_receiving_address?: string | null
    locker_whatsapp?: string | null
    module_procedures_enabled?: boolean
    procedures_public_enabled?: boolean
    module_reservas_enabled?: boolean
    module_billing_enabled?: boolean
    module_analytics_enabled?: boolean
    module_marketing_enabled?: boolean
    plan?: string
    monthly_price?: number | null
    platform_fee_enabled?: boolean
    platform_fee_percent?: number | null
    platform_order_fixed_fee?: number | null
    next_payment_date?: string | null
    last_payment_date?: string | null
    payment_status?: string | null
    notes?: string | null
    client_name?: string | null
    client_phone?: string | null
    client_email?: string | null
  }
) {
  const result = await supabase
    .from("stores")
    .update(store)
    .eq("id", id)
    .select(STORE_PUBLIC_FIELDS)
    .single()

  return result
}


function getSafeExtension(file: File, fallback = "png") {
  const extension = file.name.split(".").pop()?.toLowerCase().trim()
  return extension && /^[a-z0-9]+$/.test(extension) ? extension : fallback
}

function withCacheVersion(publicUrl: string) {
  const separator = publicUrl.includes("?") ? "&" : "?"
  return `${publicUrl}${separator}v=${Date.now()}`
}

async function removeLegacyStoreAssets(
  bucket: "store-logos" | "seo",
  storeId: string,
  keepPath: string,
  prefixes: string[]
) {
  const { data: files, error } = await supabase.storage
    .from(bucket)
    .list(storeId, { limit: 100 })

  if (error || !files?.length) return

  const pathsToRemove = files
    .filter((item) => {
      const fullPath = `${storeId}/${item.name}`
      return (
        fullPath !== keepPath &&
        prefixes.some((prefix) => item.name.startsWith(prefix))
      )
    })
    .map((item) => `${storeId}/${item.name}`)

  if (pathsToRemove.length > 0) {
    const { error: removeError } = await supabase.storage
      .from(bucket)
      .remove(pathsToRemove)

    if (removeError) {
      console.warn(`No se pudieron limpiar recursos antiguos en ${bucket}.`, removeError)
    }
  }
}

async function uploadStoreAsset(
  storeId: string,
  file: File,
  assetName: "logo" | "favicon"
) {
  const extension = getSafeExtension(file, assetName === "favicon" ? "ico" : "png")
  const filePath = `${storeId}/${assetName}.${extension}`

  const { error: uploadError } = await supabase.storage
    .from("store-logos")
    .upload(filePath, file, {
      upsert: true,
      cacheControl: "86400",
      contentType: file.type || undefined,
    })

  if (uploadError) {
    return {
      data: null,
      error: uploadError,
    }
  }

  await removeLegacyStoreAssets(
    "store-logos",
    storeId,
    filePath,
    [`${assetName}-`, `${assetName}.`]
  )

  const { data } = supabase.storage
    .from("store-logos")
    .getPublicUrl(filePath)

  return {
    data: withCacheVersion(data.publicUrl),
    error: null,
  }
}

export async function uploadStoreLogo(storeId: string, file: File) {
  return uploadStoreAsset(storeId, file, "logo")
}

export async function uploadStoreFavicon(storeId: string, file: File) {
  return uploadStoreAsset(storeId, file, "favicon")
}

type StoreSocialImageKind = "site" | "store" | "order" | "tracking"

const SOCIAL_IMAGE_FILENAMES: Record<StoreSocialImageKind, string> = {
  site: "og-image",
  store: "store-og-image",
  order: "order-og-image",
  tracking: "tracking-og-image",
}

async function uploadStoreSocialImage(
  storeId: string,
  file: File,
  kind: StoreSocialImageKind
) {
  const extension = getSafeExtension(file)
  const filename = SOCIAL_IMAGE_FILENAMES[kind]
  const filePath = `${storeId}/${filename}.${extension}`

  const { error: uploadError } = await supabase.storage
    .from("seo")
    .upload(filePath, file, {
      upsert: true,
      cacheControl: "86400",
      contentType: file.type || undefined,
    })

  if (uploadError) {
    return { data: null, error: uploadError }
  }

  await removeLegacyStoreAssets(
    "seo",
    storeId,
    filePath,
    kind === "site" ? ["open-graph-", "og-image."] : [`${filename}.`]
  )

  const { data } = supabase.storage.from("seo").getPublicUrl(filePath)

  return { data: withCacheVersion(data.publicUrl), error: null }
}

export function uploadStoreOgImage(storeId: string, file: File) {
  return uploadStoreSocialImage(storeId, file, "site")
}

export function uploadStorefrontOgImage(storeId: string, file: File) {
  return uploadStoreSocialImage(storeId, file, "store")
}

export function uploadStoreOrderOgImage(storeId: string, file: File) {
  return uploadStoreSocialImage(storeId, file, "order")
}

export function uploadStoreTrackingOgImage(storeId: string, file: File) {
  return uploadStoreSocialImage(storeId, file, "tracking")
}

/**
 * Resumen de comisión de plataforma generada por una tienda.
 * Toda orden existente cuenta, sin importar el método o estado de pago.
 * Al eliminarla definitivamente deja de contar porque la fila ya no existe.
 */
export async function getStorePlatformFeeSummary(storeId: string): Promise<{
  totalSales: number
  totalFee: number
  ordersCount: number
}> {
  const { data, error } = await supabase
    .from("orders")
    .select("total, platform_fee_amount")
    .eq("store_id", storeId)

  if (error || !data) {
    console.error("Error loading platform fee summary:", error)
    return { totalSales: 0, totalFee: 0, ordersCount: 0 }
  }

  const totalSales = data.reduce((sum, row) => sum + Number(row.total || 0), 0)
  const totalFee = data.reduce(
    (sum, row) => sum + Number((row as { platform_fee_amount?: number }).platform_fee_amount || 0),
    0
  )

  return {
    totalSales: Math.round(totalSales * 100) / 100,
    totalFee: Math.round(totalFee * 100) / 100,
    ordersCount: data.length,
  }
}

export async function markStoreAsPaid(
  id: string,
  paymentData: {
    payment_status: string
    last_payment_date: string
    next_payment_date: string
    is_active: boolean
  }
) {
  const result = await supabase
    .from("stores")
    .update(paymentData)
    .eq("id", id)

  return result
}
