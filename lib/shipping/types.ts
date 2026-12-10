import type { PackagePiece } from "./package-pieces";
import type { CustomsCharge } from "./customs-charges";
import type { PhysicalProductLine, RemittanceProduct } from "./remittance-delivery";
import type { PackageContentItem } from "@/lib/shipping/package-label";

export const SHIPPING_STATUSES = [
  "received_miami",
  "preparing",
  "in_transit",
  "received_cuba",
  "out_for_delivery",
  "delivered",
  "issue",
] as const;

export type ShippingStatus = (typeof SHIPPING_STATUSES)[number];
export const SHIPPING_TRIP_STATUSES = [
  "preparing",
  "in_transit",
  "received_cuba",
  "in_delivery",
  "completed",
  "cancelled",
] as const;

export type ShippingTripStatus = (typeof SHIPPING_TRIP_STATUSES)[number];

export type ShippingTrip = {
  id: string;
  store_id: string;
  trip_number: number;
  name: string;
  status: ShippingTripStatus;
  origin: string | null;
  destination: string | null;
  departure_date: string | null;
  estimated_arrival_date: string | null;
  actual_arrival_date: string | null;
  completed_at: string | null;
  driver_name: string | null;
  vehicle: string | null;
  transport_mode: "ground" | "air" | "sea" | "express" | "mixed" | "other";
  manifest_notes: string | null;
  is_active: boolean;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
};

export type ShippingTripInput = {
  name: string;
  origin: string;
  destination: string;
  departure_date: string;
  estimated_arrival_date: string;
  driver_name: string;
  vehicle: string;
  transport_mode: ShippingTrip["transport_mode"];
  manifest_notes: string;
  is_default?: boolean;
};

export type ShippingTripWithStats = ShippingTrip & {
  stats: {
    total_shipments: number;
    delivered_shipments: number;
    issue_shipments: number;
    pending_shipments: number;
    total_weight_lb: number;
    billed_total: number;
    paid_total: number;
    outstanding_total: number;
  };
};

export function getShippingTripStatusLabel(status: ShippingTripStatus | string) {
  const labels: Record<string, string> = {
    preparing: "Preparando salida",
    in_transit: "En tránsito hacia Cuba",
    received_cuba: "Recibido en Cuba",
    in_delivery: "En proceso de entrega",
    completed: "Finalizado",
    cancelled: "Cancelado",
  };
  return labels[status] || status;
}


export type Shipment = {
  /** Envío creado desde un folio de Facturación: el precio y los cobros viven en el folio. */
  billing_folio_id?: string | null;
  billing_line_key?: string | null;
  package_billing_mode?: "weight" | "fees_only";
  package_number?: number | string | null;
  package_contents?: PackageContentItem[];
  package_pieces?: PackagePiece[];
  customs_charges?: CustomsCharge[];
  id: string;
  store_id: string;
  trip_id: string | null;
  order_number: number | null;
  trip_order: number | null;
  customer_id: string | null;
  recipient_id: string | null;
  recipient_identity_card: string | null;
  location: string;
  country_id: string | null;
  province_id: string | null;
  municipality_id: string | null;
  shipping_location_id: string | null;
  service_type_id: string | null;
  service_type_name: string | null;
  recipient_name: string | null;
  recipient_address: string | null;
  recipient_phone: string | null;
  recipient_phone_alt?: string | null;
  sender_name: string | null;
  sender_phone: string | null;
  notes: string | null;
  delivered: boolean;
  created_date: string | null;
  delivered_date: string | null;
  delivery_photo_url: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  deleted_with_trip_id: string | null;
  tracking_code: string | null;
  status: ShippingStatus;
  public_tracking_enabled: boolean;
  assigned_staff_id: string | null;
  assigned_driver_id: string | null;
  assigned_driver_name: string | null;
  weight_lb: number;
  rate_per_lb: number;
  weight_subtotal: number;
  extra_fees_total: number;
  contains_package: boolean;
  products_only?: boolean;
  contains_money: boolean;
  money_delivery_currency?: 'USD' | 'CUP' | 'MIXED';
  money_usd_to_cup?: number;
  money_exchange_rate?: number | null;
  money_delivery_amount?: number;
  physical_products?: PhysicalProductLine[];
  physical_products_total?: number;
  store_products?: RemittanceProduct[];
  store_products_total?: number;
  money_amount: number;
  money_commission_rate: number;
  money_commission: number;
  money_discount: number;
  money_discount_reason: string | null;
  money_total: number;
  discount_amount: number;
  discount_reason: string | null;
  service_price: number;
  amount_paid: number;
  balance_due: number;
  payment_status: "pending" | "partial" | "paid";
  payment_method: string | null;
};

export type ShippingDriver = {
  id: string; // staff_users.id
  name: string;
  username: string;
  is_active: boolean;
  legacy_driver_id: string | null; // app_users.id mientras la APK vieja siga activa
};

export type ShippingCountry = {
  id: string;
  store_id: string;
  name: string;
  code: string;
  is_active: boolean;
  sort_order: number;
};

export type ShippingProvince = {
  id: string;
  store_id: string;
  country_id: string;
  name: string;
  code: string;
  is_active: boolean;
  sort_order: number;
};

export type ShippingMunicipality = {
  id: string;
  store_id: string;
  province_id: string;
  name: string;
  code: string;
  is_active: boolean;
  sort_order: number;
};

export type ShippingLocation = {
  id: string;
  store_id: string;
  municipality_id: string;
  name: string;
  legacy_code: string;
  is_active: boolean;
  sort_order: number;
};

export type ShippingServiceType = {
  id: string;
  store_id: string;
  name: string;
  code: string;
  legacy_prefix: string;
  billing_mode: "per_lb" | "fixed" | "percentage";
  is_active: boolean;
  sort_order: number;
};

export type ShippingRateScope =
  | "country"
  | "province"
  | "municipality"
  | "location";

export type ShippingRate = {
  id: string;
  store_id: string;
  scope_type: ShippingRateScope;
  country_id: string | null;
  province_id: string | null;
  municipality_id: string | null;
  location_id: string | null;
  service_type_id: string;
  transport_mode: "air" | "sea" | "express" | "ground" | "other";
  rate_per_lb: number;
  minimum_weight_lb: number;
  maximum_weight_lb: number | null;
  luxury_offer_lb?: number | null;
  weight_threshold_lb?: number | null;
  rate_at_or_above_threshold?: number | null;
  minimum_charge: number;
  fixed_fee: number;
  estimated_days_min: number | null;
  estimated_days_max: number | null;
  priority: number;
  is_active: boolean;
};

export type ShippingExtraFee = {
  id: string;
  store_id: string;
  name: string;
  code: string;
  amount: number;
  calculation_type: "fixed" | "per_lb" | "percentage";
  is_active: boolean;
  sort_order: number;
};

export type ShipmentFeeSelection = {
  quantity?: number;
  fee_id: string;
  fee_name: string;
  calculation_type: "fixed" | "per_lb" | "percentage";
  configured_amount: number;
  calculated_amount: number;
};

export type ShippingSettings = {
  sender_signature_enabled?: boolean;
  id: string;
  store_id: string;
  default_country_id: string | null;
  default_province_id: string | null;
  currency: string;
  phone_digits_min: number;
  phone_digits_max: number;
  default_rate_per_lb: number;
  money_fixed_fee_below?: number;
  money_fixed_fee?: number;
  money_include_principal?: boolean;
  money_threshold: number;
  money_rate_below_threshold: number;
  money_rate_at_or_above_threshold: number;
  allow_manual_discount: boolean;
  maximum_manual_discount: number | null;
};

export type ShipmentInput = {
  package_billing_mode?: "weight" | "fees_only";
  package_contents?: PackageContentItem[];
  package_pieces?: PackagePiece[];
  customs_charges?: CustomsCharge[];
  trip_id?: string | null;
  customer_id: string | null;
  recipient_id: string | null;
  recipient_identity_card: string;
  location: string;
  country_id: string | null;
  province_id: string | null;
  municipality_id: string | null;
  shipping_location_id: string | null;
  service_type_id: string | null;
  service_type_name: string | null;
  recipient_name: string;
  recipient_address: string;
  recipient_phone: string;
  recipient_phone_alt?: string | null;
  sender_name: string;
  sender_phone: string;
  notes: string;
  status: ShippingStatus;
  assigned_staff_id: string | null;
  assigned_driver_id: string | null;
  assigned_driver_name: string | null;
  public_tracking_enabled: boolean;
  weight_lb: number;
  rate_per_lb: number;
  weight_subtotal: number;
  extra_fees_total: number;
  package_delivery_fee?: number;
  package_quantity?: number;
  contains_package: boolean;
  products_only?: boolean;
  contains_money: boolean;
  money_delivery_currency?: 'USD' | 'CUP' | 'MIXED';
  money_usd_to_cup?: number;
  money_exchange_rate?: number | null;
  money_delivery_amount?: number;
  physical_products?: PhysicalProductLine[];
  physical_products_total?: number;
  store_products?: RemittanceProduct[];
  store_products_total?: number;
  money_amount: number;
  money_commission_rate: number;
  money_commission: number;
  money_discount: number;
  money_discount_reason: string;
  money_total: number;
  discount_amount: number;
  discount_reason: string;
  service_price: number;
  amount_paid: number;
  balance_due: number;
  payment_method: string;
  selected_fees: ShipmentFeeSelection[];
};

export function getShippingStatusLabel(status: ShippingStatus | string, moneyOnly = false) {
  if (moneyOnly && status === "preparing") return "Pendiente de entrega";
  const labels: Record<string, string> = {
    received_miami: "Recibido en Miami",
    preparing: "Preparando salida",
    in_transit: "En tránsito hacia Cuba",
    received_cuba: "Recibido en Cuba",
    out_for_delivery: "En reparto",
    delivered: "Entregado",
    issue: "Incidencia",
  };

  return labels[status] || status;
}

export function buildLegacyLocation(
  legacyCode: string,
  legacyPrefix: string
) {
  if (!legacyPrefix) return legacyCode;
  return `${legacyPrefix}${legacyCode}`;
}

export function calculateMoneyCommission(
  amount: number,
  settings: Pick<ShippingSettings, "money_threshold" | "money_rate_below_threshold" | "money_rate_at_or_above_threshold" | "money_fixed_fee_below" | "money_fixed_fee">
) {
  const safeAmount = Math.max(Number(amount || 0), 0);
  if (safeAmount <= 0) return { rate: 0, commission: 0 };
  if (safeAmount < Number(settings.money_fixed_fee_below ?? 0)) {
    return { rate: 0, commission: Number(Number(settings.money_fixed_fee ?? 0).toFixed(2)) };
  }
  const rate = safeAmount >= Number(settings.money_threshold ?? 1000)
    ? Number(settings.money_rate_at_or_above_threshold ?? 5)
    : Number(settings.money_rate_below_threshold ?? 8);
  return { rate, commission: Number(((safeAmount * rate) / 100).toFixed(2)) };
}

export type ShipmentItem = {
  id: string;
  store_id: string;
  shipment_id: string;
  item_type: "PACKAGE" | "MONEY" | "EXTRA_FEE" | "DISCOUNT";
  description: string;
  quantity: number;
  unit: string | null;
  unit_price: number;
  subtotal: number;
  discount_amount: number;
  total: number;
  metadata: Record<string, unknown>;
  sort_order: number;
};

export type ShipmentEventType =
  | "created"
  | "status_change"
  | "trip_change"
  | "trashed"
  | "restored"
  | "delivered";

export type ShipmentEvent = {
  id: string;
  shipment_id: string;
  event_type: ShipmentEventType | string;
  from_value: string | null;
  to_value: string | null;
  actor_id: string | null;
  created_at: string;
};

export function getShipmentEventLabel(event: ShipmentEvent): string {
  switch (event.event_type) {
    case "created":
      return "Envío creado";
    case "status_change":
      return `Estado: ${getShippingStatusLabel(event.from_value || "")} → ${getShippingStatusLabel(event.to_value || "")}`;
    case "trip_change":
      return event.to_value ? "Asignado a un viaje" : "Removido de su viaje";
    case "trashed":
      return "Enviado a la papelera";
    case "restored":
      return "Restaurado de la papelera";
    case "delivered":
      return "Marcado como entregado";
    default:
      return event.event_type;
  }
}
