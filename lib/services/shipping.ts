import { normalizePackagePieces, packagePiecesWeight } from "@/lib/shipping/package-pieces";
import { customsChargesTotal, normalizeCustomsCharges } from "@/lib/shipping/customs-charges";
import { normalizePackageBilling, packageInvoiceUnits } from "@/lib/shipping/package-billing";
import { extraFeeQuantity } from "@/lib/shipping/extra-fee-calculation";
import { normalizePackageContents } from "@/lib/shipping/package-label";
import { shipmentInvoiceTotals } from "@/lib/shipping/invoice-totals";
import { supabase } from "@/lib/supabase";
import type { Shipment, ShipmentInput, ShippingDriver } from "@/lib/shipping/types";

function identity() {
  const id = crypto.randomUUID();
  return { id, trackingCode: `ACE-${id.replaceAll("-", "").slice(0, 8).toUpperCase()}` };
}

function paymentStatus(total: number, paid: number) {
  if (total > 0 && paid >= total) return "paid";
  if (paid > 0) return "partial";
  return "pending";
}

function roundMoney(value: number) {
  return Number(Math.max(Number(value || 0), 0).toFixed(2));
}

export function getShipmentsByStoreId(storeId: string) {
  return supabase.from("shipments").select("*").eq("store_id", storeId).is("deleted_at", null).order("order_number", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).returns<Shipment[]>();
}

export type ShipmentsPageFilters = {
  page: number; // 1-based
  pageSize: number;
  search?: string;
  status?: string; // "all" | ShippingStatus
  tripId?: string; // "all" | "unassigned" | uuid
  provinceId?: string;
  municipalityId?: string;
  locationId?: string;
  driverName?: string;
  contentType?: "all" | "package" | "money" | "mixed";
  paymentStatus?: string; // "all" | pending | partial | paid
  assignment?: "all" | "assigned" | "unassigned";
  dateFrom?: string; // yyyy-mm-dd
  dateTo?: string;
  sort?: "newest" | "oldest" | "order_asc" | "order_desc";
};

// Trae solo una página de envíos, con todos los filtros y el orden
// aplicados en el servidor (Supabase), en vez de traer la tienda
// completa y filtrar en el navegador. Devuelve también el conteo total
// que cumple los filtros (para pintar "página X de Y").
export async function getShipmentsPage(storeId: string, filters: ShipmentsPageFilters) {
  const search = filters.search?.trim();
  const shipments = search
    ? supabase.rpc("search_store_shipments", { p_store_id: storeId, p_search: search }, { count: "exact" })
    : supabase.from("shipments").select("*", { count: "exact" });

  let query = shipments.eq("store_id", storeId).is("deleted_at", null);

  if (filters.status === "pending_active") query = query.not("status", "in", "(delivered,issue,cancelled)");
  else if (filters.status && filters.status !== "all") query = query.eq("status", filters.status);

  if (filters.tripId && filters.tripId !== "all") {
    query = filters.tripId === "unassigned" ? query.is("trip_id", null) : query.eq("trip_id", filters.tripId);
  }

  if (filters.provinceId) query = query.eq("province_id", filters.provinceId);
  if (filters.municipalityId) query = query.eq("municipality_id", filters.municipalityId);
  if (filters.locationId) query = query.eq("shipping_location_id", filters.locationId);
  if (filters.driverName) query = query.eq("assigned_driver_name", filters.driverName);
  if (filters.paymentStatus && filters.paymentStatus !== "all") query = query.eq("payment_status", filters.paymentStatus);

  if (filters.assignment === "assigned") query = query.or("assigned_staff_id.not.is.null,assigned_driver_id.not.is.null,assigned_driver_name.not.is.null");
  if (filters.assignment === "unassigned") query = query.is("assigned_staff_id", null).is("assigned_driver_id", null).or("assigned_driver_name.is.null,assigned_driver_name.eq.").not("status", "in", "(delivered,cancelled)");

  if (filters.contentType === "package") query = query.eq("contains_package", true).eq("contains_money", false);
  if (filters.contentType === "money") query = query.eq("contains_money", true).eq("contains_package", false);
  if (filters.contentType === "mixed") query = query.eq("contains_package", true).eq("contains_money", true);

  if (filters.dateFrom) query = query.gte("created_at", `${filters.dateFrom}T00:00:00`);
  if (filters.dateTo) query = query.lte("created_at", `${filters.dateTo}T23:59:59`);

  if (filters.sort === "oldest") query = query.order("created_at", { ascending: true });
  else if (filters.sort === "order_asc") query = query.order("order_number", { ascending: true, nullsFirst: false });
  else if (filters.sort === "order_desc") query = query.order("order_number", { ascending: false, nullsFirst: true });
  else query = query.order("created_at", { ascending: false });

  const start = (filters.page - 1) * filters.pageSize;
  const end = start + filters.pageSize - 1;

  const result = await query.range(start, end);
  // Both query paths return rows from public.shipments.
  return { ...result, data: result.data as Shipment[] | null };
}

// Conteos livianos para las tarjetas del encabezado. Son consultas
// "head" (count-only), no traen filas, así que son baratas incluso con
// muchos envíos.
export async function getShipmentsSummaryCounts(storeId: string) {
  const base = () => supabase.from("shipments").select("id", { count: "exact", head: true }).eq("store_id", storeId).is("deleted_at", null);

  const [totalResult, pendingResult, unassignedResult] = await Promise.all([
    base(),
    base().neq("payment_status", "paid"),
    base().is("assigned_staff_id", null).is("assigned_driver_id", null).is("assigned_driver_name", null),
  ]);

  return {
    total: totalResult.count || 0,
    pending: pendingResult.count || 0,
    unassigned: unassignedResult.count || 0,
    error: totalResult.error || pendingResult.error || unassignedResult.error || null,
  };
}

export function getShipmentById(storeId: string, shipmentId: string) {
  return supabase.from("shipments").select("*").eq("store_id", storeId).eq("id", shipmentId).is("deleted_at", null).maybeSingle<Shipment>();
}

export function getShipmentItems(storeId: string, shipmentId: string) {
  return supabase
    .from("shipment_items")
    .select("*")
    .eq("store_id", storeId)
    .eq("shipment_id", shipmentId)
    .order("sort_order");
}

export function getShipmentFees(shipmentId: string) {
  return supabase.from("shipment_extra_fees").select("*").eq("shipment_id", shipmentId).order("created_at");
}

export async function getShippingDriversByStoreId(storeId: string) {
  const { data, error } = await supabase
    .from("staff_users")
    .select("id,first_name,last_name,username,status,legacy_app_user_id")
    .eq("store_id", storeId)
    .eq("role", "DELIVERY")
    .order("first_name", { ascending: true })
    .order("last_name", { ascending: true });

  const drivers: ShippingDriver[] = (data || []).map((staff) => ({
    id: staff.id,
    name: `${staff.first_name || ""} ${staff.last_name || ""}`.trim() || staff.username,
    username: staff.username,
    is_active: staff.status === "ACTIVE",
    legacy_driver_id: staff.legacy_app_user_id || null,
  }));

  return { data: drivers, error };
}

async function replaceItems(storeId: string, shipmentId: string, input: ShipmentInput) {
  const [itemsDelete, feesDelete] = await Promise.all([
    supabase.from("shipment_items").delete().eq("store_id", storeId).eq("shipment_id", shipmentId),
    supabase.from("shipment_extra_fees").delete().eq("shipment_id", shipmentId),
  ]);
  if (itemsDelete.error) throw itemsDelete.error;
  if (feesDelete.error) throw feesDelete.error;

  const rows: Record<string, unknown>[] = [];
  let sort = 1;
  if (input.contains_package && !input.products_only && input.package_billing_mode !== "fees_only") rows.push({ store_id: storeId, shipment_id: shipmentId, item_type: "PACKAGE", description: input.service_type_name || "Paquete", ...packageInvoiceUnits(input), subtotal: input.weight_subtotal, discount_amount: 0, total: input.weight_subtotal, metadata: { legacy_location: input.location }, sort_order: sort++ });
  if (input.package_delivery_fee) {
    const amount = input.package_delivery_fee;
    rows.push({
      store_id: storeId, shipment_id: shipmentId, item_type: "EXTRA_FEE",
      description: "Delivery por municipio", quantity: 1, unit: "servicio",
      unit_price: amount, subtotal: amount, discount_amount: 0, total: amount,
      metadata: { package_delivery: true }, sort_order: sort++,
    });
  }
  if (input.contains_money) rows.push({ store_id: storeId, shipment_id: shipmentId, item_type: "MONEY", description: input.money_total > Math.max(input.money_commission - input.money_discount, 0) + 0.005 ? "Remesa y comisión" : "Comisión por envío de dinero", quantity: 1, unit: "USD", unit_price: roundMoney(input.money_total + input.money_discount), subtotal: roundMoney(input.money_total + input.money_discount), discount_amount: input.money_discount, total: input.money_total, metadata: { discount_reason: input.money_discount_reason }, sort_order: sort++ });
  input.selected_fees.forEach((fee) => rows.push({ store_id: storeId, shipment_id: shipmentId, item_type: "EXTRA_FEE", description: fee.fee_name, quantity: extraFeeQuantity(fee.quantity), unit: "unidad", unit_price: fee.calculated_amount / extraFeeQuantity(fee.quantity), subtotal: fee.calculated_amount, discount_amount: 0, total: fee.calculated_amount, metadata: { fee_id: fee.fee_id }, sort_order: sort++ }));
  for (const charge of input.customs_charges || []) {
    rows.push({ store_id: storeId, shipment_id: shipmentId, item_type: "EXTRA_FEE", description: `Aduana · ${charge.description}`, quantity: 1, unit: "unidad", unit_price: charge.amount, subtotal: charge.amount, discount_amount: 0, total: charge.amount, metadata: { customs: true }, sort_order: sort++ });
  }
  if (input.discount_amount > 0) rows.push({ store_id: storeId, shipment_id: shipmentId, item_type: "DISCOUNT", description: input.discount_reason || "Descuento general", quantity: 1, unit: "descuento", unit_price: -input.discount_amount, subtotal: -input.discount_amount, discount_amount: input.discount_amount, total: -input.discount_amount, metadata: {}, sort_order: sort++ });
  if (rows.length) {
    const { error } = await supabase.from("shipment_items").insert(rows);
    if (error) throw error;
  }

  if (input.selected_fees.length) {
    const feeRows = input.selected_fees.map((fee) => ({
      store_id: storeId,
      shipment_id: shipmentId,
      fee_id: fee.fee_id,
      fee_name: fee.fee_name,
      quantity: extraFeeQuantity(fee.quantity),
      calculation_type: fee.calculation_type,
      configured_amount: roundMoney(fee.configured_amount),
      calculated_amount: roundMoney(fee.calculated_amount),
    }));
    const { error } = await supabase.from("shipment_extra_fees").insert(feeRows);
    if (error) throw error;
  }
}

async function save(storeId: string, shipmentId: string | null, input: ShipmentInput, userId?: string | null) {
  const now = new Date().toISOString();
  input = normalizePackageBilling(input);
  const pieces = input.package_pieces === undefined ? undefined : normalizePackagePieces(input.package_pieces);
  if (pieces?.length && (!input.contains_package || input.products_only || input.package_billing_mode === "fees_only"
    || packagePiecesWeight(pieces) !== Number(input.weight_lb))) {
    throw new Error("El peso del envío debe coincidir con el peso de sus bultos.");
  }
  const selectedFees = input.selected_fees.map(fee => {
    const quantity = extraFeeQuantity(fee.quantity);
    if (!Number.isFinite(fee.calculated_amount) || fee.calculated_amount < 0) throw new Error("El importe del cargo no es válido.");
    return { ...fee, quantity };
  });
  const customsCharges = input.contains_package && !input.products_only && input.package_billing_mode !== "fees_only"
    ? normalizeCustomsCharges(input.customs_charges)
    : [];
  if (input.package_quantity !== undefined
    && (!Number.isInteger(input.package_quantity) || input.package_quantity < 1 || input.package_quantity > 10000)) {
    throw new Error("La cantidad de unidades debe ser un entero entre 1 y 10000.");
  }
  const deliveryFee = input.contains_package && !input.products_only && input.package_billing_mode !== "fees_only"
    ? Number(input.package_delivery_fee ?? 0)
    : 0;
  if (!Number.isFinite(deliveryFee) || deliveryFee < 0) throw new Error("El cargo de delivery no es válido.");
  const configuredFeesTotal = selectedFees.reduce((sum, fee) => sum + fee.calculated_amount, 0);
  input = { ...input, selected_fees: selectedFees, customs_charges: customsCharges, package_delivery_fee: roundMoney(deliveryFee), extra_fees_total: roundMoney(configuredFeesTotal + customsChargesTotal(customsCharges) + deliveryFee) };
  const totals = shipmentInvoiceTotals(input);
  input = { ...input, discount_amount: totals.discount };
  const servicePrice = totals.total;
  const amountPaid = totals.paid;
  const balanceDue = totals.balance;

  // Un envío puede crearse sin viaje. El consecutivo general se asigna
  // igualmente y trip_order permanece nulo hasta que se asigne a uno.
  const tripId = input.trip_id ?? null;

  // IMPORTANTE: trip_id sólo se incluye en el payload cuando el llamador lo
  // especificó explícitamente. Si se defaulteara a null cada vez que el
  // formulario no lo trae (como pasa en la edición, que no gestiona viajes),
  // cada guardado desvincularía el envío de su viaje y rompería el
  // consecutivo (trip_order) sin que nadie lo pidiera. Para crear, trip_id
  // siempre se especifica (incluso null, válido para un envío sin viaje);
  // para actualizar, el cambio de viaje debe pedirse a propósito.
  const tripIdProvided = input.trip_id !== undefined;

  const data: Record<string, unknown> = {
    store_id: storeId,
    package_billing_mode: input.package_billing_mode || "weight",
    ...(input.package_contents !== undefined || !input.contains_package ? { package_contents: input.contains_package ? normalizePackageContents(input.package_contents) : [] } : {}),
    ...(pieces?.length || shipmentId && pieces !== undefined ? { package_pieces: pieces } : {}),
    customer_id: input.customer_id,
    recipient_id: input.recipient_id,
    location: input.location,
    country_id: input.country_id,
    province_id: input.province_id,
    municipality_id: input.municipality_id,
    shipping_location_id: input.shipping_location_id,
    // Igual que con weight_lb/rate_per_lb más abajo: si el envío ya no
    // incluye paquete, no puede quedar un tipo de paquete "fantasma"
    // (p.ej. "Normal") guardado de una edición anterior, porque eso
    // hace que las vistas que muestran el tipo por texto (como el
    // manifiesto de viaje) sigan diciendo "Paquete normal" aunque el
    // envío ahora sea solo de dinero.
    service_type_id: input.contains_package ? input.service_type_id : null,
    service_type_name: input.contains_package ? input.service_type_name : null,
    recipient_name: input.recipient_name.trim(),
    recipient_address: input.recipient_address.trim(),
    recipient_phone: input.recipient_phone.trim(),
    ...(input.recipient_phone_alt !== undefined ? { recipient_phone_alt: input.recipient_phone_alt?.trim() || null } : {}),
    recipient_identity_card: input.recipient_identity_card?.trim() || null,
    sender_name: input.sender_name.trim(),
    sender_phone: input.sender_phone.trim(),
    notes: input.notes.trim(),
    status: input.status,
    delivered: input.status === "delivered",
    delivered_date: input.status === "delivered" ? now : null,
    public_tracking_enabled: input.public_tracking_enabled,
    assigned_staff_id: input.assigned_staff_id,
    assigned_driver_id: input.assigned_driver_id,
    assigned_driver_name: input.assigned_driver_name,
    products_only: input.products_only ?? false,
    contains_package: input.contains_package,
    contains_money: input.contains_money,
    weight_lb: input.contains_package ? input.weight_lb : 0,
    rate_per_lb: input.contains_package ? input.rate_per_lb : 0,
    weight_subtotal: input.contains_package ? input.weight_subtotal : 0,
    money_delivery_currency: input.contains_money ? input.money_delivery_currency || 'USD' : 'USD',
    money_usd_to_cup: input.contains_money && input.money_delivery_currency === 'MIXED' ? input.money_usd_to_cup : input.money_delivery_currency === 'CUP' ? input.money_amount : 0,
    money_exchange_rate: input.contains_money && input.money_delivery_currency !== 'USD' ? input.money_exchange_rate : null,
    store_products: input.store_products || [],
    ...(input.physical_products !== undefined ? { physical_products: input.physical_products } : {}),
    money_amount: input.contains_money ? input.money_amount : 0,
    money_commission_rate: input.contains_money ? input.money_commission_rate : 0,
    money_commission: input.contains_money ? input.money_commission : 0,
    money_discount: input.contains_money ? input.money_discount : 0,
    money_discount_reason: input.contains_money ? input.money_discount_reason || null : null,
    money_total: input.contains_money ? input.money_total : 0,
    extra_fees_total: input.extra_fees_total,
    customs_charges: input.customs_charges,
    discount_amount: input.discount_amount,
    discount_reason: input.discount_reason || null,
    service_price: servicePrice,
    amount_paid: amountPaid,
    balance_due: balanceDue,
    payment_status: paymentStatus(servicePrice, amountPaid),
    payment_method: input.payment_method || null,
    updated_by: userId || null,
    updated_at: now,
  };

  if (!shipmentId) {
    const ids = identity();

    // V21: Supabase asigna order_number una sola vez y, cuando hay viaje,
    // asigna trip_order independientemente.
    const numberedRpc = (input.products_only || !!input.store_products?.length || !!input.physical_products?.length || input.contains_money && (input.money_delivery_currency === "CUP" || input.money_delivery_currency === "MIXED")) ? "create_remittance_numbered_shipment" : "create_numbered_shipment";
    const result = await supabase.rpc(pieces?.length ? "create_numbered_shipment_with_pieces" : numberedRpc, {
      ...(pieces?.length ? { p_use_remittance_rpc: numberedRpc === "create_remittance_numbered_shipment" } : {}),
      p_store_id: storeId,
      p_id: ids.id,
      p_tracking_code: ids.trackingCode,
      p_payload: {
        ...data,
        trip_id: tripId,
        created_date: now,
        created_by: userId || null,
      },
    });

    if (result.error) return { data: null, error: result.error };

    let shipment = (result.data || null) as Shipment | null;
    if (!shipment?.id) {
      return {
        data: null,
        error: { message: "El envío fue procesado, pero Supabase no devolvió el registro creado." },
      };
    }

    // El RPC create_numbered_shipment se encarga de reservar los consecutivos
    // generales y del viaje. Algunas versiones instaladas de esa función en
    // Supabase sólo copian una lista antigua de campos de p_payload y omiten
    // relaciones añadidas después, como customer_id, recipient_id y los datos
    // del repartidor. Eso hacía que el formulario enviara correctamente esos
    // valores, pero el registro recién creado los recibiera como null; al
    // editar, el UPDATE directo sí los guardaba y por eso parecían requerir una
    // segunda selección.
    //
    // Volvemos a persistir el payload normalizado sobre la fila ya numerada.
    // No incluimos trip_id: el RPC ya lo asignó junto con trip_order y no
    // debemos recalcular ni alterar esa relación en esta actualización.
    const persistedResult = await supabase
      .from("shipments")
      .update(data)
      .eq("store_id", storeId)
      .eq("id", shipment.id)
      .select("*")
      .single<Shipment>();

    if (persistedResult.error || !persistedResult.data) {
      return {
        data: shipment,
        error:
          persistedResult.error ||
          { message: "El envío fue creado, pero no se pudieron confirmar todos sus datos." },
      };
    }

    shipment = persistedResult.data;

    if (shipment.trip_id !== tripId) {
      return {
        data: shipment,
        error: { message: "El envío fue creado, pero el viaje devuelto no coincide con el seleccionado." },
      };
    }

    if (!shipment.order_number) {
      return {
        data: shipment,
        error: { message: "El envío fue creado, pero no recibió su consecutivo general." },
      };
    }

    if (tripId && !shipment.trip_order) {
      return {
        data: shipment,
        error: { message: "El envío fue creado, pero no recibió su posición dentro del viaje." },
      };
    }

    if (shipment.customer_id !== input.customer_id) {
      return {
        data: shipment,
        error: { message: "El envío fue creado, pero no conservó el cliente seleccionado." },
      };
    }

    if (shipment.recipient_id !== input.recipient_id) {
      return {
        data: shipment,
        error: { message: "El envío fue creado, pero no conservó el destinatario seleccionado." },
      };
    }

    if (
      shipment.assigned_staff_id !== input.assigned_staff_id ||
      shipment.assigned_driver_id !== input.assigned_driver_id ||
      shipment.assigned_driver_name !== input.assigned_driver_name
    ) {
      return {
        data: shipment,
        error: { message: "El envío fue creado, pero no conservó el repartidor seleccionado." },
      };
    }

    try {
      await replaceItems(storeId, shipment.id, input);
    } catch (itemError) {
      await supabase.from("shipments").delete().eq("store_id", storeId).eq("id", shipment.id);
      return {
        data: null,
        error: itemError instanceof Error ? itemError : { message: "No se pudieron guardar los artículos del envío." },
      };
    }

    return { data: shipment, error: null };
  }

  const updateData = tripIdProvided ? { ...data, trip_id: tripId } : data;
  const result = await supabase.from("shipments").update(updateData).eq("store_id", storeId).eq("id", shipmentId).select("*").single<Shipment>();
  if (!result.error) await replaceItems(storeId, shipmentId, input);
  return result;
}

export function createShipment(storeId: string, input: ShipmentInput, createdBy?: string | null) { return save(storeId, null, input, createdBy); }
export function updateShipment(storeId: string, shipmentId: string, input: ShipmentInput, updatedBy?: string | null) { return save(storeId, shipmentId, input, updatedBy); }
export function moveShipmentToTrash(storeId: string, shipmentId: string, deletedBy?: string | null) {
  return supabase.rpc("trash_shipments_v21", {
    p_store_id: storeId,
    p_shipment_ids: [shipmentId],
    p_deleted_by: deletedBy || null,
  });
}

export function getTrashedShipmentsByStoreId(storeId: string) {
  return supabase.from("shipments").select("*").eq("store_id", storeId).not("deleted_at", "is", null).order("deleted_at", { ascending: false }).returns<Shipment[]>();
}

export function restoreShipment(storeId: string, shipmentId: string) {
  return supabase.rpc("restore_shipment_v21", {
    p_store_id: storeId,
    p_shipment_id: shipmentId,
  });
}

export function permanentlyDeleteShipment(storeId: string, shipmentId: string) {
  return supabase.rpc("permanently_delete_shipment_v21", {
    p_store_id: storeId,
    p_shipment_id: shipmentId,
  });
}

export function updateShipmentStatus(
  storeId: string,
  shipmentId: string,
  status: Shipment["status"],
) {
  const now = new Date().toISOString();
  return supabase
    .from("shipments")
    .update({
      status,
      delivered: status === "delivered",
      delivered_date: status === "delivered" ? now : null,
      updated_at: now,
    })
    .eq("store_id", storeId)
    .eq("id", shipmentId)
    .is("deleted_at", null);
}

export function bulkUpdateShipmentStatus(
  storeId: string,
  shipmentIds: string[],
  status: Shipment["status"],
) {
  if (!shipmentIds.length) return Promise.resolve({ data: null, error: null });
  const now = new Date().toISOString();
  return supabase
    .from("shipments")
    .update({
      status,
      delivered: status === "delivered",
      delivered_date: status === "delivered" ? now : null,
      updated_at: now,
    })
    .eq("store_id", storeId)
    .in("id", shipmentIds)
    .is("deleted_at", null);
}

export function bulkMoveShipmentsToTrash(storeId: string, shipmentIds: string[], deletedBy?: string | null) {
  if (!shipmentIds.length) return Promise.resolve({ data: 0, error: null });
  return supabase.rpc("trash_shipments_v21", {
    p_store_id: storeId,
    p_shipment_ids: shipmentIds,
    p_deleted_by: deletedBy || null,
  });
}

export function bulkAssignShipmentDriver(
  storeId: string,
  shipmentIds: string[],
  driver: Pick<ShippingDriver, "id" | "name" | "legacy_driver_id"> | null,
) {
  if (!shipmentIds.length) return Promise.resolve({ data: null, error: null });
  return supabase
    .from("shipments")
    .update({
      assigned_staff_id: driver?.id || null,
      assigned_driver_id: driver?.legacy_driver_id || null,
      assigned_driver_name: driver?.name || null,
      updated_at: new Date().toISOString(),
    })
    .eq("store_id", storeId)
    .in("id", shipmentIds)
    .is("deleted_at", null);
}

export function bulkMoveShipmentsToTrip(
  storeId: string,
  shipmentIds: string[],
  tripId: string,
) {
  if (!shipmentIds.length) return Promise.resolve({ data: null, error: null });
  return supabase.rpc("move_shipments_to_trip_v21", {
    p_store_id: storeId,
    p_shipment_ids: shipmentIds,
    p_trip_id: tripId,
  });
}
