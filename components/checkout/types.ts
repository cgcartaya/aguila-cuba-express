import type { USDeliveryAddress } from "@/lib/checkout/distance-delivery";
import type { DeliveryZone } from "@/lib/services/settings";

export type CheckoutForm = {
  name: string;
  email: string;
  phone: string;

  recipient_name: string;
  recipient_phone: string;
  recipient_phone_alt: string;

  city: string;
  reference: string;
  municipality: string;
  province: string;
  delivery_zone_id: string;
  exact_address: string;
  delivery_latitude: number | null;
  delivery_longitude: number | null;
  delivery_formatted_address: string;
  delivery_distance_meters: number | null;
  delivery_quoted_fee: number | null;
  us_delivery_address?: USDeliveryAddress;
  delivery_minimum_order?: number | null;
  notes: string;
};

export const emptyDeliveryQuote = {
  delivery_distance_meters: null,
  delivery_quoted_fee: null,
  delivery_minimum_order: null,
} satisfies Partial<CheckoutForm>;

export function hasConfirmedUSDelivery(form: Partial<CheckoutForm> | undefined) {
  return !!form?.us_delivery_address && !!form.delivery_formatted_address &&
    form.delivery_latitude != null && form.delivery_longitude != null &&
    form.delivery_distance_meters != null && form.delivery_quoted_fee != null &&
    form.delivery_minimum_order != null;
}

export type CheckoutCartItem = {
  id: string;
  name: string;
  price: number;
  base_price?: number;
  quantity: number;
  type: "product" | "combo";
  max_quantity_per_order?: number | null;
  minimum_order_exempt?: boolean | null;
  delivery_included?: boolean | null;
};

export type CheckoutTotals = {
  subtotal: number;
  minimumOrder: number;
  baseDeliveryFee: number;
  freeDeliveryFrom: number;
  hasFreeDelivery: boolean;
  shippingCost: number;
  finalTotal: number;
  missingAmount: number;
  minimumOrderExempt: boolean;
  deliveryIncludedForAllItems: boolean;
};

export type DeliveryAddressProps = {
  form: CheckoutForm;
  zones: DeliveryZone[];
  selectedZone: DeliveryZone | null;
  availableZones: DeliveryZone[];
  loadingZones: boolean;
  municipalityHasNoZones: boolean;
  showNotes?: boolean;
  onChange: (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >
  ) => void;
};
