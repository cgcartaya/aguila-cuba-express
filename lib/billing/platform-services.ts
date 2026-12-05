/** Configuración de Facturación de una tienda (panel SaaS → Billing y suscripción). */
export type BillingModuleConfig = {
  enabled: boolean;
  profile: "luxury" | "standard";
  create_shipments: boolean;
  shipments_since: string | null;
  /** Comisión de la plataforma por factura emitida (USD), sin importar el servicio. 0 = sin comisión. */
  fee_per_folio: number;
};
