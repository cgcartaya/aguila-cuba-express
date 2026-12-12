export type DistanceDeliverySettings = {
  delivery_origin_address: string;
  delivery_origin_latitude: number | null;
  delivery_origin_longitude: number | null;
  distance_base_km: number;
  distance_base_fee: number;
  distance_additional_fee_per_km: number;
  max_delivery_distance_km: number | null;
};

export type DeliveryRoute = {
  distanceMeters: number;
  durationSeconds: number | null;
  provider: "openrouteservice" | "osrm";
};

function finite(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeDistanceSettings(row: Record<string, unknown>): DistanceDeliverySettings {
  return {
    delivery_origin_address: String(row.delivery_origin_address || "").trim(),
    delivery_origin_latitude: finite(row.delivery_origin_latitude),
    delivery_origin_longitude: finite(row.delivery_origin_longitude),
    distance_base_km: Math.max(0, finite(row.distance_base_km) ?? 1),
    distance_base_fee: Math.max(0, finite(row.distance_base_fee) ?? 200),
    distance_additional_fee_per_km: Math.max(
      0,
      finite(row.distance_additional_fee_per_km) ?? 100
    ),
    max_delivery_distance_km:
      finite(row.max_delivery_distance_km) == null
        ? null
        : Math.max(0, finite(row.max_delivery_distance_km)!),
  };
}

/**
 * Cobra la distancia adicional de manera proporcional, no por kilómetros
 * completos. Trabajar en metros evita errores como convertir 1.2 km en 2 km.
 */
export function calculateDistanceDeliveryFee(
  distanceMeters: number,
  settings: Pick<
    DistanceDeliverySettings,
    "distance_base_km" | "distance_base_fee" | "distance_additional_fee_per_km"
  >
) {
  const safeMeters = Math.max(0, Number(distanceMeters || 0));
  const baseMeters = Math.max(0, settings.distance_base_km) * 1000;
  const additionalKm = Math.max(0, safeMeters - baseMeters) / 1000;
  return Math.round(
    (settings.distance_base_fee +
      additionalKm * settings.distance_additional_fee_per_km) *
      100
  ) / 100;
}

export async function getDrivingRoute(
  origin: { latitude: number; longitude: number },
  destination: { latitude: number; longitude: number },
  options: { osrmOnly?: boolean } = {}
): Promise<DeliveryRoute> {
  const orsKey = options.osrmOnly ? undefined : process.env.OPENROUTESERVICE_API_KEY;
  if (orsKey) {
    try {
      const response = await fetch(
        "https://api.openrouteservice.org/v2/directions/driving-car",
        {
          method: "POST",
          headers: {
            Authorization: orsKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            coordinates: [
              [origin.longitude, origin.latitude],
              [destination.longitude, destination.latitude],
            ],
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(9000),
        }
      );
      if (response.ok) {
        const payload = await response.json();
        const summary = payload?.routes?.[0]?.summary;
        const distanceMeters = Number(summary?.distance);
        if (summary?.distance != null && Number.isFinite(distanceMeters) && distanceMeters >= 0) {
          return {
            distanceMeters,
            durationSeconds: Number.isFinite(Number(summary?.duration))
              ? Number(summary.duration)
              : null,
            provider: "openrouteservice",
          };
        }
      }
    } catch (error) {
      console.error("OpenRouteService delivery route failed", error);
    }
  }

  const coordinates = `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`;
  const url = `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=false&steps=false`;
  const response = await fetch(url, {
    cache: "no-store",
    headers: { "User-Agent": "PerlaMarketplace-Delivery/1.0" },
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error("No se pudo calcular la ruta de entrega.");
  const payload = await response.json();
  const route = payload?.routes?.[0];
  const distanceMeters = Number(route?.distance);
  if (payload?.code !== "Ok" || route?.distance == null || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
    throw new Error("No encontramos una ruta en automóvil hasta esa ubicación.");
  }
  return {
    distanceMeters,
    durationSeconds: Number.isFinite(Number(route?.duration)) ? Number(route.duration) : null,
    provider: "osrm",
  };
}

export function validCoordinate(value: unknown, min: number, max: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export function normalizeCubanAddress(value: unknown) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(?:av|ave)\.?\b/g, "avenida")
    .replace(/\b(?:cl|cll)\.?\b/g, "calle")
    .replace(/\b(?:e\/|e\/|ent)\b/g, "entre")
    .replace(/\besq\.?\b/g, "esquina")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 240);
}

export const METERS_PER_MILE = 1609.344;

export type DeliveryMileTier = {
  upToMiles: number;
  fee: number;
  minimumOrder: number;
};

export type USDeliveryAddress = {
  street: string;
  city: string;
  state: string;
  zip: string;
};

export function validDeliveryMileTiers(value: unknown): value is DeliveryMileTier[] {
  return Array.isArray(value) && value.length > 0 && value.every((tier, index) =>
    tier && Number.isFinite(tier.upToMiles) &&
    tier.upToMiles > (index === 0 ? 0 : value[index - 1]?.upToMiles) &&
    Number.isFinite(tier.fee) && tier.fee >= 0 && tier.fee === Number(tier.fee.toFixed(2)) &&
    Number.isFinite(tier.minimumOrder) && tier.minimumOrder >= 0 && tier.minimumOrder === Number(tier.minimumOrder.toFixed(2))
  );
}

export function getDeliveryMileTier(distanceMeters: number, tiers: DeliveryMileTier[]) {
  return tiers.find(({ upToMiles }) => distanceMeters <= upToMiles * METERS_PER_MILE);
}

export function deliveryMinimumShortfall(subtotal: number, minimumOrder: number) {
  return Math.max(0, Math.round(minimumOrder * 100) - Math.round(subtotal * 100)) / 100;
}

export class DeliveryQuoteError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

type VerifiedUSDeliveryAddress = USDeliveryAddress & {
  formattedAddress: string;
  latitude: number;
  longitude: number;
};

type CensusAddressMatch = {
  matchedAddress: string;
  coordinates: { x: number; y: number };
  addressComponents: { city: string; state: string; zip: string; fromAddress: string; toAddress: string };
};

const streetAbbreviations: Record<string, string> = {
  STREET: "ST", AVENUE: "AVE", BOULEVARD: "BLVD", ROAD: "RD", DRIVE: "DR",
  COURT: "CT", PLACE: "PL", LANE: "LN", TERRACE: "TER", CIRCLE: "CIR",
  HIGHWAY: "HWY", PARKWAY: "PKWY", WAY: "WAY", TRAIL: "TRL",
  NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W",
  NORTHEAST: "NE", NORTHWEST: "NW", SOUTHEAST: "SE", SOUTHWEST: "SW",
};

function normalizeStreet(street: string) {
  return street.toUpperCase().replace(/[.']/g, "").split(/\s+/)
    .map((word) => streetAbbreviations[word] ?? word).join(" ");
}

export async function verifyUSDeliveryAddress(input: Partial<USDeliveryAddress> | undefined, catalog?: Record<string, string[]> | null): Promise<VerifiedUSDeliveryAddress> {
  const field = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const street = field(input?.street);
  const city = field(input?.city);
  const state = field(input?.state).toUpperCase();
  const zip = field(input?.zip);
  if (!/^\d+[a-z]?\s+\S/i.test(street) || street.length > 160 ||
      !city || city.length > 100 || !/^[A-Z]{2}$/.test(state) ||
      !/^\d{5}(-\d{4})?$/.test(zip)) {
    throw new DeliveryQuoteError("Ingresa el número y la calle, la ciudad, el estado de dos letras y un ZIP válido de EE. UU.", 422);
  }

  const zip5 = zip.slice(0, 5);
  if (catalog && state !== "FL") throw new DeliveryQuoteError("Solo entregamos en Florida (FL).", 422);
  const aliases = catalog?.[zip5] ?? [];
  const knownCity = aliases.some(name => name.toUpperCase() === city.toUpperCase());
  const params = new URLSearchParams({
    street, city: knownCity ? aliases[0] : city, state, zip: zip5, benchmark: "Public_AR_Current", format: "json",
  });
  const response = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/address?${params}`, {
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new DeliveryQuoteError("No pudimos verificar la dirección. Inténtalo de nuevo.", 502);

  const { result } = await response.json();
  const matches: CensusAddressMatch[] | undefined = result?.addressMatches;
  if (!Array.isArray(matches)) {
    throw new DeliveryQuoteError("No pudimos verificar la dirección. Inténtalo de nuevo.", 502);
  }

  const houseNumber = Number(street.match(/^\d+/)?.[0]);
  const matchingAddresses = matches.filter(({ matchedAddress, addressComponents, coordinates }) => {
    const matchedStreet = matchedAddress?.split(",")[0]?.trim();
    const from = Number(addressComponents?.fromAddress);
    const to = Number(addressComponents?.toAddress);
    // Census locates a number along a street segment using its address range.
    return matchedStreet && normalizeStreet(matchedStreet) === normalizeStreet(street) &&
      (addressComponents?.city?.toUpperCase() === city.toUpperCase() ||
        (knownCity && aliases.some(name => name.toUpperCase() === addressComponents?.city?.toUpperCase()))) &&
      addressComponents.state === state && addressComponents.zip === zip5 &&
      /^\d+$/.test(addressComponents.fromAddress) && /^\d+$/.test(addressComponents.toAddress) &&
      houseNumber >= Math.min(from, to) && houseNumber <= Math.max(from, to) &&
      (from % 2 !== to % 2 || houseNumber % 2 === from % 2) &&
      Number.isFinite(coordinates?.y) && Math.abs(coordinates.y) <= 90 &&
      Number.isFinite(coordinates?.x) && Math.abs(coordinates.x) <= 180;
  });
  if (matchingAddresses.length !== 1) {
    throw new DeliveryQuoteError("No pudimos verificar esa dirección. Revisa el número, la calle, la ciudad, el estado y el ZIP.", 422);
  }

  const [match] = matchingAddresses;
  return {
    street: match.matchedAddress.split(",")[0].trim(),
    city: match.addressComponents.city,
    state,
    zip: zip5,
    formattedAddress: `${match.matchedAddress}, USA`,
    latitude: match.coordinates.y,
    longitude: match.coordinates.x,
  };
}

// Census interpolates addresses along a street segment. Allow a nearby entrance
// adjustment while keeping the verified address as the coverage and pricing floor.
const US_ENTRANCE_RADIUS_METERS = 150;

export async function quoteUSDistanceDelivery(
  row: Record<string, unknown>,
  input: Partial<USDeliveryAddress> | undefined,
  point: { latitude: unknown; longitude: unknown },
) {
  const tiers = row.delivery_mile_tiers;
  const { delivery_origin_latitude: latitude, delivery_origin_longitude: longitude } = normalizeDistanceSettings(row);
  if (!validDeliveryMileTiers(tiers) || row.delivery_origin_latitude == null ||
      row.delivery_origin_longitude == null || latitude == null || longitude == null ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new DeliveryQuoteError("La tienda todavía no configuró los tramos o el punto de salida.", 409);
  }

  if (typeof point.latitude !== "number" || typeof point.longitude !== "number" ||
      validCoordinate(point.latitude, -90, 90) == null || validCoordinate(point.longitude, -180, 180) == null) {
    throw new DeliveryQuoteError("Confirma la ubicación de entrega en el mapa.", 422);
  }

  const verified = await verifyUSDeliveryAddress(input, row.florida_zip_cities as Record<string, string[]> | null);
  const radians = Math.PI / 180;
  const deltaLat = (point.latitude - verified.latitude) * radians;
  const deltaLon = (point.longitude - verified.longitude) * radians;
  const haversine = Math.sin(deltaLat / 2) ** 2 + Math.cos(verified.latitude * radians) *
    Math.cos(point.latitude * radians) * Math.sin(deltaLon / 2) ** 2;
  const offsetMeters = 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, haversine)));
  if (offsetMeters > US_ENTRANCE_RADIUS_METERS) {
    throw new DeliveryQuoteError("El marcador está demasiado lejos de la dirección. Verifica la dirección nuevamente y ajusta el punto cerca de la entrada.", 422);
  }

  const address = { ...verified, latitude: point.latitude, longitude: point.longitude };
  const origin = { latitude, longitude };
  const routeFor = (destination: VerifiedUSDeliveryAddress) => getDrivingRoute(origin, destination, { osrmOnly: true });
  const confirmedRoute = routeFor(address);
  const [route, verifiedRoute] = await Promise.all([
    confirmedRoute,
    offsetMeters === 0 ? confirmedRoute : routeFor(verified),
  ]);
  const tier = getDeliveryMileTier(route.distanceMeters, tiers);
  const verifiedTier = getDeliveryMileTier(verifiedRoute.distanceMeters, tiers);
  if (!tier || !verifiedTier) {
    throw new DeliveryQuoteError(
      `Esta dirección está fuera de cobertura. El máximo es de ${tiers[tiers.length - 1].upToMiles} millas por carretera.`,
      422
    );
  }
  if (tier.fee < verifiedTier.fee || tier.minimumOrder < verifiedTier.minimumOrder) {
    throw new DeliveryQuoteError("El punto elegido cambia la tarifa de la dirección verificada. Verifica la dirección y confirma un punto que corresponda a esa zona.", 422);
  }
  return { ...route, address, fee: tier.fee, minimumOrder: tier.minimumOrder };
}
