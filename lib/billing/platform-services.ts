import { lineTypes, luxuryFolioServices } from "@/lib/luxury/folio-services";

/** Servicios de Facturación a los que la plataforma puede cobrar comisión. */
export const billableServices: { kind: string; label: string }[] = [
  ...Object.entries(lineTypes).filter(([kind]) => kind !== "discount").map(([kind, label]) => ({ kind, label })),
  { kind: "customs", label: "Cargo aduanal" },
  ...Object.entries(luxuryFolioServices).map(([kind, service]) => ({ kind, label: service.label })),
];

export const billableServiceKinds = new Set(billableServices.map(service => service.kind));

export type BillingModuleConfig = {
  enabled: boolean;
  profile: "luxury" | "standard";
  create_shipments: boolean;
  shipments_since: string | null;
  rates: Record<string, number>;
};
