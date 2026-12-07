import { supabase } from "@/lib/supabase";
import type {
  ShippingCountry,
  ShippingExtraFee,
  ShippingLocation,
  ShippingMunicipality,
  ShippingProvince,
  ShippingRate,
  ShippingServiceType,
  ShippingSettings,
} from "@/lib/shipping/types";

async function getProviderCatalogRates(storeId: string) {
  const rates: ShippingRate[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase.from("shipping_rates").select("*")
      .eq("store_id", storeId).order("id").range(from, from + 499).returns<ShippingRate[]>();
    if (error) return { data: null, error };
    rates.push(...data);
    if (data.length < 500) return { data: rates, error: null };
  }
}

export async function getShippingConfiguration(storeId: string, { includeInactiveRates = false } = {}) {
  const [
    settings,
    countries,
    provinces,
    municipalities,
    locations,
    serviceTypes,
    rates,
    extraFees,
  ] = await Promise.all([
    supabase
      .from("shipping_settings")
      .select("*")
      .eq("store_id", storeId)
      .maybeSingle<ShippingSettings>(),

    supabase
      .from("shipping_countries")
      .select("*")
      .eq("store_id", storeId)
      .order("sort_order")
      .returns<ShippingCountry[]>(),

    supabase
      .from("shipping_provinces")
      .select("*")
      .eq("store_id", storeId)
      .order("sort_order")
      .returns<ShippingProvince[]>(),

    supabase
      .from("shipping_municipalities")
      .select("*")
      .eq("store_id", storeId)
      .order("sort_order")
      .returns<ShippingMunicipality[]>(),

    supabase
      .from("shipping_locations")
      .select("*")
      .eq("store_id", storeId)
      .order("sort_order")
      .returns<ShippingLocation[]>(),

    supabase
      .from("shipping_service_types")
      .select("*")
      .eq("store_id", storeId)
      .order("sort_order")
      .returns<ShippingServiceType[]>(),

    includeInactiveRates ? getProviderCatalogRates(storeId) : supabase
      .from("shipping_rates")
      .select("*")
      .eq("store_id", storeId)
      .eq("is_active", true)
      .returns<ShippingRate[]>(),

    supabase
      .from("shipping_extra_fees")
      .select("*")
      .eq("store_id", storeId)
      .order("sort_order")
      .returns<ShippingExtraFee[]>(),
  ]);

  return {
    settings: settings.data || null,
    countries: countries.data || [],
    provinces: provinces.data || [],
    municipalities: municipalities.data || [],
    locations: locations.data || [],
    serviceTypes: serviceTypes.data || [],
    rates: rates.data || [],
    extraFees: extraFees.data || [],
    error:
      settings.error ||
      countries.error ||
      provinces.error ||
      municipalities.error ||
      locations.error ||
      serviceTypes.error ||
      rates.error ||
      extraFees.error ||
      null,
  };
}

export async function upsertShippingSettings(
  storeId: string,
  input: Partial<ShippingSettings>,
) {
  return supabase
    .from("shipping_settings")
    .upsert(
      {
        store_id: storeId,
        ...(input.sender_signature_enabled === undefined ? {} : { sender_signature_enabled: input.sender_signature_enabled }),
        default_country_id: input.default_country_id || null,
        default_province_id: input.default_province_id || null,
        currency: input.currency || "USD",
        phone_digits_min: input.phone_digits_min ?? 8,
        phone_digits_max: input.phone_digits_max ?? 15,
        default_rate_per_lb: input.default_rate_per_lb ?? 0,
        money_fixed_fee_below: input.money_fixed_fee_below ?? 0,
        money_fixed_fee: input.money_fixed_fee ?? 0,
        money_include_principal: input.money_include_principal ?? false,
        money_threshold: input.money_threshold ?? 1000,
        money_rate_below_threshold: input.money_rate_below_threshold ?? 8,
        money_rate_at_or_above_threshold:
          input.money_rate_at_or_above_threshold ?? 5,
        allow_manual_discount: input.allow_manual_discount ?? true,
        maximum_manual_discount: input.maximum_manual_discount ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "store_id" },
    )
    .select("*")
    .single<ShippingSettings>();
}

export async function createCountry(
  storeId: string,
  name: string,
  code: string,
) {
  return supabase.from("shipping_countries").insert({
    store_id: storeId,
    name: name.trim(),
    code: code.trim().toUpperCase(),
  }).select("id").single<Pick<ShippingCountry, "id">>();
}

export async function createProvince(
  storeId: string,
  countryId: string,
  name: string,
  code: string,
) {
  return supabase.from("shipping_provinces").insert({
    store_id: storeId,
    country_id: countryId,
    name: name.trim(),
    code: code.trim(),
  });
}

export async function createMunicipality(
  storeId: string,
  provinceId: string,
  name: string,
  code: string,
) {
  return supabase.from("shipping_municipalities").insert({
    store_id: storeId,
    province_id: provinceId,
    name: name.trim(),
    code: code.trim(),
  });
}

export async function createLocation(
  storeId: string,
  municipalityId: string,
  name: string,
  legacyCode: string,
) {
  return supabase.from("shipping_locations").insert({
    store_id: storeId,
    municipality_id: municipalityId,
    name: name.trim(),
    legacy_code: legacyCode.trim(),
  });
}

export async function createServiceType(
  storeId: string,
  name: string,
  code: string,
  legacyPrefix: string,
  billingMode: "per_lb" | "fixed" | "percentage",
) {
  return supabase.from("shipping_service_types").insert({
    store_id: storeId,
    name: name.trim(),
    code: code.trim(),
    legacy_prefix: legacyPrefix.trim(),
    billing_mode: billingMode,
  });
}

export async function renameShippingServiceType(storeId: string, serviceId: string, name: string) {
  return supabase.from("shipping_service_types").update({ name: name.trim() })
    .eq("store_id", storeId).eq("id", serviceId).select("id").single();
}

export async function upsertShippingRate(input: {
  store_id: string;
  scope_type: "country" | "province" | "municipality" | "location";
  target_id: string;
  service_type_id: string;
  transport_mode: "air" | "sea" | "express" | "ground" | "other";
  rate_per_lb: number;
  minimum_weight_lb: number;
  maximum_weight_lb?: number | null;
  weight_threshold_lb?: number | null;
  rate_at_or_above_threshold?: number | null;
  minimum_charge: number;
  fixed_fee?: number;
  estimated_days_min?: number | null;
  estimated_days_max?: number | null;
  priority?: number;
}) {
  return upsertShippingRatesBulk({
    store_id: input.store_id,
    scope_type: input.scope_type,
    target_ids: [input.target_id],
    service_type_ids: [input.service_type_id],
    transport_mode: input.transport_mode,
    rate_per_lb: input.rate_per_lb,
    minimum_weight_lb: input.minimum_weight_lb,
    maximum_weight_lb: input.maximum_weight_lb ?? null,
    minimum_charge: input.minimum_charge,
    fixed_fee: input.fixed_fee ?? 0,
    estimated_days_min: input.estimated_days_min ?? null,
    estimated_days_max: input.estimated_days_max ?? null,
    priority: input.priority ?? 100,
  });
}

export async function createExtraFee(input: {
  store_id: string;
  name: string;
  code: string;
  amount: number;
  calculation_type: "fixed" | "per_lb" | "percentage";
}) {
  return supabase.from("shipping_extra_fees").insert(input);
}

export async function updateExtraFee(
  id: string,
  input: {
    store_id: string;
    name: string;
    code: string;
    amount: number;
    calculation_type: "fixed" | "per_lb" | "percentage";
  },
) {
  return supabase
    .from("shipping_extra_fees")
    .update({
      name: input.name.trim(),
      code: input.code.trim(),
      amount: input.amount,
      calculation_type: input.calculation_type,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("store_id", input.store_id)
    .select("*")
    .single();
}

export async function toggleShippingConfigItem(
  table:
    | "shipping_countries"
    | "shipping_provinces"
    | "shipping_municipalities"
    | "shipping_locations"
    | "shipping_service_types"
    | "shipping_extra_fees",
  id: string,
  isActive: boolean,
) {
  return supabase.from(table).update({ is_active: isActive }).eq("id", id);
}

export type ShippingConfigTable =
  | "shipping_countries"
  | "shipping_provinces"
  | "shipping_municipalities"
  | "shipping_locations"
  | "shipping_service_types"
  | "shipping_extra_fees";

export async function setShippingConfigItemActive(
  table: ShippingConfigTable,
  id: string,
  isActive: boolean,
) {
  return supabase
    .from(table)
    .update({
      is_active: isActive,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
}

export async function deleteShippingConfigItem(
  table: ShippingConfigTable,
  id: string,
) {
  return supabase.from(table).delete().eq("id", id);
}

export async function deleteShippingRate(storeId: string, rateId: string) {
  return supabase
    .from("shipping_rates")
    .delete()
    .eq("id", rateId)
    .eq("store_id", storeId);
}

/**
 * Actualiza SOLO el peso mínimo facturable en TODAS las tarifas ya
 * existentes de la tienda, sin tocar rate_per_lb, minimum_charge ni
 * ningún otro campo. Pensado para cuando cambia una política general
 * (ej. "todo pasa a mínimo 1 lb") y hacerlo tarifa por tarifa desde el
 * formulario sería tedioso.
 */
export async function updateAllRatesMinimumWeight(
  storeId: string,
  minimumWeightLb: number,
) {
  return supabase
    .from("shipping_rates")
    .update({
      minimum_weight_lb: minimumWeightLb,
      updated_at: new Date().toISOString(),
    })
    .eq("store_id", storeId)
    .select("id");
}

/**
 * Cambia el precio por libra de una modalidad en TODOS sus destinos de un
 * método de envío (país, provincias, municipios y lugares). No toca el cargo
 * fijo de entrega de cada destino ni las demás condiciones de la tarifa.
 */
export async function updateServiceRatePerLb(
  storeId: string,
  serviceTypeId: string,
  transportMode: string,
  ratePerLb: number,
) {
  return supabase
    .from("shipping_rates")
    .update({ rate_per_lb: ratePerLb, updated_at: new Date().toISOString() })
    .eq("store_id", storeId)
    .eq("service_type_id", serviceTypeId)
    .eq("transport_mode", transportMode)
    .select("id");
}

export async function upsertShippingRatesBulk(input: {
  store_id: string;
  scope_type: "country" | "province" | "municipality" | "location";
  target_ids: string[];
  service_type_ids: string[];
  transport_mode: "air" | "sea" | "express" | "ground" | "other";
  rate_per_lb: number;
  minimum_weight_lb: number;
  maximum_weight_lb?: number | null;
  weight_threshold_lb?: number | null;
  rate_at_or_above_threshold?: number | null;
  minimum_charge: number;
  fixed_fee?: number;
  estimated_days_min?: number | null;
  estimated_days_max?: number | null;
  priority?: number;
}) {
  const targetIds = Array.from(new Set(input.target_ids.filter(Boolean)));
  const serviceTypeIds = Array.from(
    new Set(input.service_type_ids.filter(Boolean)),
  );

  if (!targetIds.length) {
    throw new Error("Selecciona al menos un territorio.");
  }

  if (!serviceTypeIds.length) {
    throw new Error("Selecciona al menos un tipo de paquete.");
  }

  const threshold = input.weight_threshold_lb;
  const discounted = input.rate_at_or_above_threshold;
  if ((threshold == null) !== (discounted == null) || (threshold != null && (!Number.isFinite(threshold) || threshold <= 0 || !Number.isFinite(discounted) || Number(discounted) < 0))) {
    throw new Error("Completa ambos campos del umbral: peso mayor que cero y precio por libra no negativo.");
  }

  if (input.rate_per_lb < 0) {
    throw new Error("La tarifa por libra no puede ser negativa.");
  }

  const targetColumn:
    | "country_id"
    | "province_id"
    | "municipality_id"
    | "location_id" =
    input.scope_type === "country"
      ? "country_id"
      : input.scope_type === "province"
        ? "province_id"
        : input.scope_type === "municipality"
          ? "municipality_id"
          : "location_id";

  const rows = targetIds.flatMap((targetId) =>
    serviceTypeIds.map((serviceTypeId) => ({
      store_id: input.store_id,
      scope_type: input.scope_type,
      country_id: input.scope_type === "country" ? targetId : null,
      province_id: input.scope_type === "province" ? targetId : null,
      municipality_id: input.scope_type === "municipality" ? targetId : null,
      location_id: input.scope_type === "location" ? targetId : null,
      service_type_id: serviceTypeId,
      transport_mode: input.transport_mode,
      rate_per_lb: input.rate_per_lb,
      minimum_weight_lb: input.minimum_weight_lb,
      maximum_weight_lb: input.maximum_weight_lb ?? null,
      weight_threshold_lb: input.weight_threshold_lb ?? null,
      rate_at_or_above_threshold: input.rate_at_or_above_threshold ?? null,
      minimum_charge: input.minimum_charge,
      fixed_fee: input.fixed_fee ?? 0,
      estimated_days_min: input.estimated_days_min ?? null,
      estimated_days_max: input.estimated_days_max ?? null,
      priority: input.priority ?? 100,
      is_active: true,
      updated_at: new Date().toISOString(),
    })),
  );

  const { data: existing, error: existingError } = await supabase
    .from("shipping_rates")
    .select(
      "id,service_type_id,transport_mode,country_id,province_id,municipality_id,location_id",
    )
    .eq("store_id", input.store_id)
    .eq("scope_type", input.scope_type)
    .eq("transport_mode", input.transport_mode)
    .in(targetColumn, targetIds)
    .in("service_type_id", serviceTypeIds);

  if (existingError) return { data: null, error: existingError };

  const existingByKey = new Map(
    (existing || []).map((row) => [
      `${row[targetColumn as keyof typeof row]}:${row.service_type_id}:${row.transport_mode}`,
      row.id,
    ]),
  );

  const updates = rows.filter((row) =>
    existingByKey.has(
      `${row[targetColumn]}:${row.service_type_id}:${row.transport_mode}`,
    ),
  );
  const inserts = rows.filter(
    (row) =>
      !existingByKey.has(
        `${row[targetColumn]}:${row.service_type_id}:${row.transport_mode}`,
      ),
  );

  const updateResults = await Promise.all(
    updates.map((row) =>
      supabase
        .from("shipping_rates")
        .update(row)
        .eq("store_id", input.store_id)
        .eq(
          "id",
          existingByKey.get(
            `${row[targetColumn]}:${row.service_type_id}:${row.transport_mode}`,
          )!,
        ),
    ),
  );

  const updateError = updateResults.map((result) => result.error).find(Boolean);
  if (updateError) return { data: null, error: updateError };

  if (!inserts.length) return { data: updates, error: null };

  return supabase.from("shipping_rates").insert(inserts).select("*");
}

export type BulkShippingStatus =
  | "in_transit"
  | "received_cuba"
  | "out_for_delivery";

export async function updateActiveShipmentsStatusBulk(
  storeId: string,
  status: BulkShippingStatus,
) {
  const mutableStatuses = [
    "received_miami",
    "preparing",
    "in_transit",
    "received_cuba",
    "out_for_delivery",
  ];

  return supabase
    .from("shipments")
    .update({
      status,
      delivered: false,
      delivered_date: null,
      updated_at: new Date().toISOString(),
    })
    .eq("store_id", storeId)
    .is("deleted_at", null)
    .eq("delivered", false)
    .in("status", mutableStatuses)
    .select("id,tracking_code,status");
}

export async function updateShippingRatePricing(
  storeId: string,
  rateId: string,
  pricing: Partial<Pick<ShippingRate,
    "rate_per_lb" | "fixed_fee" | "minimum_weight_lb" | "maximum_weight_lb"
    | "minimum_charge" | "weight_threshold_lb" | "rate_at_or_above_threshold"
    | "estimated_days_min" | "estimated_days_max" | "priority" | "luxury_offer_lb"
  >>,
) {
  return supabase.from("shipping_rates")
    .update({ ...pricing, updated_at: new Date().toISOString() })
    .eq("store_id", storeId)
    .eq("id", rateId)
    .select("id")
    .single();
}
