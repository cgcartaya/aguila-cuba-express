export type StorePlan = "basic" | "pro" | "enterprise"

export type StorePaymentStatus = "pending" | "paid" | "overdue" | "cancelled"

export interface Store {
  id: string
  name: string
  slug: string
  domain: string | null
  subdomain: string | null

  meta_title: string | null
  meta_description: string | null
  og_image_url: string | null
  store_og_image_url: string | null
  order_og_image_url: string | null
  tracking_og_image_url: string | null

  logo_url: string | null
  favicon_url: string | null
  primary_color: string | null
  secondary_color: string | null
  is_active: boolean
  has_landing: boolean
  module_store_enabled: boolean
  module_shipping_enabled: boolean
  module_billing_enabled?: boolean
  parent_store_id?: string | null
  module_economy_enabled?: boolean
  module_analytics_enabled?: boolean
  module_marketing_enabled?: boolean
  has_child_agencies?: boolean
  /** Opciones de la tienda online (antes comprobaciones fijas por slug). */
  storefront_language_selector?: boolean
  storefront_combos_by_province?: boolean
  storefront_fresh_products_notice?: boolean
  storefront_order_request_mode?: boolean
  checkout_local_delivery_choice?: boolean
  checkout_boxes_and_combos?: boolean
  checkout_square_card_surcharge?: boolean
  checkout_fresh_express?: boolean
  /** Plantilla de la tienda online: clasica (básica) o supermercado (premium). */
  storefront_template?: "clasica" | "supermercado" | null
  module_pickups_enabled: boolean
  module_menu_enabled: boolean
  module_lockers_enabled: boolean
  locker_receiving_address: string | null
  locker_whatsapp: string | null
  module_procedures_enabled: boolean
  procedures_public_enabled: boolean
  module_reservas_enabled: boolean
  plan: StorePlan
  monthly_price: number | null

  platform_fee_enabled: boolean
  platform_fee_percent: number | null
  platform_order_fixed_fee?: number | null

  next_payment_date: string | null
  last_payment_date: string | null
  payment_status: StorePaymentStatus | null
  notes: string | null

  client_name: string | null
  client_phone: string | null
  client_email: string | null
}
