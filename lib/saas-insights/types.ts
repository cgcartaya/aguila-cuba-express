// Tipos de las RPC public.saas_live_pulse / public.saas_revenue_overview
// (migración 20261203220000_saas_live_ops_and_revenue_insights.sql).

export type Compare = { today: number; last_week: number };

export type LivePulse = {
  generated_at: string;
  now_hour: number;
  kpis: {
    operations: Compare;
    orders: Compare & { amount_today: number };
    shipments: Compare;
    delivered: Compare;
    pickups: Compare & { done_today: number };
    folios: Compare & { amount_today: number };
    collected: Compare;
  };
  hours: { hour: number; today: number; last_week: number }[];
  stores: {
    store_id: string;
    name: string;
    logo_url: string | null;
    primary_color: string | null;
    is_active: boolean;
    today: number;
    last7: number;
    prev7: number;
    last_at: string | null;
    spark: number[];
  }[];
  alerts: {
    type: "dormant" | "drop" | "unlinked_shipments" | "stale_orders" | "stale_pickups";
    severity: "serious" | "warning";
    store_id: string;
    name: string;
    message: string;
    last_at?: string | null;
  }[];
};

export type ActivityKind =
  | "order_created"
  | "order_paid"
  | "shipment_created"
  | "shipment_status"
  | "shipment_delivered"
  | "pickup_requested"
  | "pickup_done"
  | "folio_created"
  | "payment_received"
  | "reservation_created"
  | "saas_payment";

export type Activity = {
  id: number;
  store_id: string | null;
  kind: ActivityKind | string;
  title: string;
  amount: number | null;
  created_at: string;
};

export type RevenueMonth = {
  month: string;
  subscription: number;
  orders: number;
  shipping: number;
  orders_count: number;
  shipping_count: number;
  accrued: number;
  billed: number;
  invoices: number;
  collected: number;
};

export type RevenueOverview = {
  generated_at: string;
  months: RevenueMonth[];
  current: {
    month: string;
    day: number;
    days_in_month: number;
    subscription: number;
    usage: number;
    accrued: number;
    projected: number;
    stores: {
      store_id: string;
      name: string;
      subscription: number;
      orders: number;
      orders_count: number;
      shipping: number;
      shipping_count: number;
      total: number;
      projected: number;
      prev_usage: number;
    }[];
  };
  aging: {
    current: number;
    d1_15: number;
    d16_30: number;
    d30p: number;
    rows: {
      invoice_id: string;
      number: string | null;
      store_id: string;
      name: string;
      balance: number;
      due_on: string;
      days_late: number;
    }[];
  };
  clients: {
    store_id: string;
    name: string;
    is_active: boolean;
    monthly_price: number;
    billed: number;
    collected: number;
    open_balance: number;
    invoices: number;
    avg_days_late: number | null;
    last_paid_on: string | null;
    since: string;
  }[];
  new_clients_this_month: number;
};

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];

export function monthLabel(key: string, withYear = false) {
  const [y, m] = key.split("-").map(Number);
  const label = MONTHS[(m || 1) - 1] || key;
  return withYear ? `${label} ${String(y).slice(2)}` : label;
}

export const usd = (value: number | string | null | undefined, digits = 2) =>
  Number(value || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

export function deltaPct(today: number, lastWeek: number) {
  if (!lastWeek) return today > 0 ? null : 0;
  return Math.round(((today - lastWeek) / lastWeek) * 100);
}

export function timeAgo(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "sin actividad";
  const diff = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (diff < 45) return "ahora";
  if (diff < 3600) return `hace ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.round(diff / 3600)} h`;
  return `hace ${Math.round(diff / 86400)} d`;
}
