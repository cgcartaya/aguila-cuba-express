import type { ShippingRate, ShippingTrip } from "@/lib/shipping/types";

export type FolioTransportMode = ShippingTrip["transport_mode"];

type ShipmentLike = { serviceId?: string; electronicsType?: string; cargoType?: string };

/**
 * Modalidad de transporte de un envío del folio, igual que en la base (private.folio_service_mode):
 * equipos (teléfono, tablet, laptop) van por avión; si no, la de la tarifa del destino o la única
 * modalidad de las tarifas del servicio. `null` si no se puede saber.
 */
export function folioShipmentMode(line: ShipmentLike, rates: ShippingRate[], countryId?: string | null): FolioTransportMode | null {
  if (line.electronicsType || line.cargoType === "electronics") return "air";
  if (!line.serviceId) return null;
  const active = rates.filter(rate => rate.is_active && rate.service_type_id === line.serviceId);
  const destination = active.filter(rate => rate.scope_type === "country" && rate.country_id === countryId)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))[0];
  if (destination) return destination.transport_mode;
  const modes = [...new Set(active.map(rate => rate.transport_mode))];
  return modes.length === 1 ? modes[0] : null;
}

/** El viaje admite la modalidad (un viaje mixto admite cualquiera). */
export function tripAcceptsMode(trip: Pick<ShippingTrip, "transport_mode">, mode: FolioTransportMode | null) {
  return !mode || trip.transport_mode === mode || trip.transport_mode === "mixed";
}

export function tripsForMode(trips: ShippingTrip[], mode: FolioTransportMode | null) {
  return trips.filter(trip => tripAcceptsMode(trip, mode));
}

/** Viaje sugerido para un envío: el actual (por defecto) de su modalidad, o el único que la admite. */
export function defaultTripForMode(trips: ShippingTrip[], mode: FolioTransportMode | null, preferred?: string | null) {
  const options = tripsForMode(trips, mode);
  if (preferred && options.some(trip => trip.id === preferred)) return preferred;
  return options.find(trip => trip.is_default && trip.transport_mode === mode)?.id
    ?? options.find(trip => trip.is_default)?.id
    ?? (options.length === 1 ? options[0].id : "");
}

export const transportModeLabels: Record<FolioTransportMode, string> = {
  air: "Aéreo", sea: "Marítimo", express: "Express", ground: "Terrestre", mixed: "Mixto", other: "Otro",
};
