export const luxuryFolioServices = {
  passport: { label: "Pasaporte", provider: "Distric Cuba", fields: ["Tipo de renovación", "Titular", "Número de orden"] },
  flight_cuba: { label: "Vuelo chárter a Cuba", provider: "Cubazul Air Charter", fields: ["Pasajeros", "Aerolínea", "Itinerario", "Fechas", "Localizador"] },
  flight_international: { label: "Vuelo internacional", provider: "American Airlines", fields: ["Pasajeros", "Aerolínea", "Itinerario", "Fechas", "Localizador"] },
  flight_domestic: { label: "Vuelo nacional", provider: "American Airlines", fields: ["Pasajeros", "Aerolínea", "Itinerario", "Fechas", "Localizador"] },
  hotel: { label: "Hotel", provider: "Restel", fields: ["Hotel", "Huéspedes", "Fechas", "Habitación", "Pasajeros por habitación", "Noches", "Precio por pasajero y noche", "Número de reserva"] },
  hotel_cuba: { label: "Hotel en Cuba", provider: "Enjoy Travel Cuba", fields: ["Hotel", "Huéspedes", "Fechas", "Habitación", "Pasajeros por habitación", "Noches", "Precio por pasajero y noche", "Número de reserva"] },
  car_rental: { label: "Renta de auto", provider: "Dimelo’s Cuba", fields: ["Fechas", "Categoría del vehículo", "Lugar de recogida", "Hora de recogida", "Lugar de devolución", "Confirmación"] },
  cruise: { label: "Crucero", provider: "CruisingPower", fields: ["Pasajeros", "Crucero", "Fechas", "Número de reserva"] },
  group_travel: { label: "Viaje en grupo", provider: "PJR Travel", fields: ["Pasajeros", "Paquete", "Fechas", "Número de reserva"] },
  immigration: { label: "Trámite migratorio", fields: ["Tipo de trámite", "Titular", "Detalle del trámite"] },
  online_store: { label: "Tienda online", fields: ["Número de orden", "Productos"] },
  havana_store: { label: "Tienda en La Habana", provider: "LTP Cuba", fields: ["Número de orden", "Productos"] },
} as const;

export type LuxuryFolioService = keyof typeof luxuryFolioServices;

export const lineTypes = {
  shipment: "Envío", product: "Tienda física", remittance: "Remesa", other: "Otro servicio",
  pickup: "Recogida a domicilio", surcharge: "Suplemento", discount: "Descuento", tax: "Impuesto",
} as const;
export type LineType = keyof typeof lineTypes | LuxuryFolioService;
export const lineChoices: [LineType, string][] = [
  ...Object.entries(lineTypes) as [keyof typeof lineTypes, string][],
  ...Object.entries(luxuryFolioServices).map(([kind, service]) => [kind as LuxuryFolioService, service.label] as const),
].map(([kind, label]) => [kind, label]);

