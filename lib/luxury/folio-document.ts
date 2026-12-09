import { luxuryOrigin } from "./hosts";
import { wfCargoOrigin } from "../saas/wfcargo-hosts";
import { normalizeHex } from "../admin/theme";
import { publicStoreOrigin, type BrandingStore } from "../saas/store-branding";
import { luxuryShippingTerms } from "./folio-shipping-terms";

export type FolioPrintContact = { name?: string; phone?: string | null; address?: string | null; province?: string | null; municipality?: string | null };
export type FolioDocumentDetails = {
  office?: string;
  attendedBy?: string;
  email?: string;
  identification?: string;
  notes?: string;
  terms?: string;
  /** Valor declarado del contenido, en USD ("50.00"). */
  declaredValue?: string;
  showRates?: boolean;
  showTracking?: boolean;
  showTiming?: boolean;
  showSignature?: boolean;
  /** Nota de la agencia para las facturas con remesas (se copia al emitir). */
  remittanceNote?: string;
};

export type RemittanceDeliveryMode = "usd" | "cup" | "mlc" | "classic";
export type FolioRemittanceDelivery = {
  mode: RemittanceDeliveryMode;
  cupRate?: number;
  cupAmount?: number;
  cardNumber?: string;
  bank?: string;
  cardHolder?: string;
};
export const remittanceDeliveryLabels: Record<RemittanceDeliveryMode, string> = {
  usd: "USD en efectivo", cup: "Moneda nacional (CUP)", mlc: "Tarjeta MLC", classic: "Recarga de tarjeta clásica",
};
export const remittanceBanks = ["BANDEC", "BPA", "Banco Metropolitano"] as const;

/** Servicios de turismo con fecha de inicio y fin. */
export const travelServiceKinds = ["flight_cuba", "flight_international", "flight_domestic", "hotel", "hotel_cuba", "car_rental", "cruise", "group_travel"] as const;
const travelDateLabels: Record<string, [string, string]> = {
  flight_cuba: ["Ida", "Regreso"], flight_international: ["Ida", "Regreso"], flight_domestic: ["Ida", "Regreso"],
  hotel: ["Entrada", "Salida"], hotel_cuba: ["Entrada", "Salida"], car_rental: ["Recogida", "Devolución"],
  cruise: ["Embarque", "Desembarque"], group_travel: ["Inicio", "Fin"],
};
export function isTravelService(kind: string) {
  return (travelServiceKinds as readonly string[]).includes(kind);
}
/** Etiquetas de la fecha de inicio y fin según el servicio (ida/regreso, entrada/salida…). */
export function serviceDateLabels(kind: string): [string, string] {
  return travelDateLabels[kind] ?? ["Fecha del servicio", "Fecha final"];
}
const cupFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Detalle de la entrega de una remesa. Con `full` se muestra el número completo de la tarjeta. */
export function remittanceDeliveryText(delivery: FolioRemittanceDelivery, full = false) {
  const label = remittanceDeliveryLabels[delivery.mode] ?? "Remesa";
  if (delivery.mode === "cup") return `${label} · ${cupFormat.format(delivery.cupAmount ?? 0)} CUP a entregar (tasa ${delivery.cupRate} CUP por USD)`;
  if (delivery.mode === "mlc" || delivery.mode === "classic") {
    const card = delivery.cardNumber ? (full ? delivery.cardNumber.replace(/(\d{4})(?=\d)/g, "$1 ") : `•••• ${delivery.cardNumber.slice(-4)}`) : "";
    return [label, card && `Tarjeta ${card}`, delivery.bank, delivery.cardHolder && `Titular ${delivery.cardHolder}`].filter(Boolean).join(" · ");
  }
  return label;
}

export type FolioDocumentLine = {
  gift?: boolean;
  discountCents?: number;
  kind: string;
  serviceOn?: string;
  serviceEnd?: string;
  remittanceDelivery?: FolioRemittanceDelivery;
  description: string;
  units: number;
  unit: string;
  unitPrice: number;
  cents: number;
  destination?: string;
  recipientId?: string;
  guide?: string;
  hbl?: string;
  boxWeightLb?: number;
  realWeightLb?: number;
  volumetricLb?: number;
  volumetricNote?: string;
  cargoType?: "general" | "durable" | "electronics";
  giftDiscount?: boolean;
  returningOffer?: boolean;
  offerRate?: number;
  offerLimitLb?: number;
  offerCents?: number;
  additionalCents?: number;
  handlingCents?: number;
  remittanceFeeCents?: number;
  serviceDetails?: Record<string, string>;
};

type FolioIssuerStore = BrandingStore & {
  parent_store_id?: string | null;
  primary_color?: string | null;
  secondary_color?: string | null;
};

type FolioIssuerSettings = { phone?: string | null; whatsapp?: string | null; email?: string | null; address?: string | null; city?: string | null };

export function usesLegacyFolioBrand(store: FolioIssuerStore) {
  return !store.parent_store_id && (store.slug === "wf-cago" || store.slug === "luxury-travel-point");
}

/** Luxury usa su marca fija; las demás agencias (WF incluida) imprimen sus colores y contactos. */
export function folioIssuerNeedsSettings(store: FolioIssuerStore) {
  return !usesLegacyFolioBrand(store) || store.slug === "wf-cago";
}

export function folioIssuer(store: FolioIssuerStore, settings?: FolioIssuerSettings | null) {
  if (usesLegacyFolioBrand(store) && store.slug !== "wf-cago") return { agency: null };
  const wf = usesLegacyFolioBrand(store);
  return {
    agency: wf ? "wf-cago" as const : null,
    issuer: {
      name: store.name?.trim() || "Agencia de envíos",
      logoUrl: wf ? wfFolioLogo : store.logo_url?.trim() || null,
      origin: wf ? wfCargoOrigin : publicStoreOrigin(store) || publicStoreOrigin({ subdomain: store.slug }),
      primary: normalizeHex(store.primary_color, "#102743"),
      secondary: normalizeHex(store.secondary_color, "#A57318"),
      phone: settings?.phone?.trim() || null,
      whatsapp: settings?.whatsapp?.trim() || null,
      email: settings?.email?.trim() || null,
      address: [settings?.address?.trim(), settings?.city?.trim()].filter(Boolean).join(", "),
    },
  };
}

export type FolioBrand = {
  name: string;
  logoUrl: string | null;
  origin: string | null;
  primary: string;
  secondary: string;
  phone: string | null;
  whatsapp?: string | null;
  email?: string | null;
  address: string;
};

export function folioIssuerContact(issuer: FolioBrand) {
  const phones = [issuer.phone && `Tel. ${issuer.phone}`, issuer.whatsapp && issuer.whatsapp !== issuer.phone && `WhatsApp ${issuer.whatsapp}`]
    .filter(Boolean).join(" · ");
  const web = [issuer.email, issuer.origin && new URL(issuer.origin).host].filter(Boolean).join(" · ");
  return [phones, web, issuer.address].filter((line): line is string => Boolean(line));
}

const transportNames: [RegExp, string][] = [[/a[eé]reo/i, "Aéreo"], [/mar[ií]timo/i, "Marítimo"]];

/** Resumen de envíos para el encabezado: modalidad, bultos y libras. Null si la factura no tiene envíos. */
export function folioShipmentSummary(invoice: Pick<FolioDocument, "lines" | "packages">) {
  const shipments = invoice.lines.filter(line => line.kind === "shipment");
  if (!shipments.length) return null;
  const modes = transportNames.filter(([pattern]) => shipments.some(line => pattern.test(line.description))).map(([, name]) => name);
  const packages = invoice.packages ?? [];
  const packageWeight = packages.reduce((sum, item) => sum + (Number(item.weightLb) || 0), 0);
  const lineWeight = shipments.reduce((sum, line) => sum + (line.unit === "lb" ? Number(line.units) || 0 : 0), 0);
  const weight = packageWeight > 0 ? packageWeight : lineWeight;
  return {
    mode: modes.length ? modes.join(" y ") : "Envío",
    pieces: packages.length || shipments.length,
    weightLb: weight > 0 ? Math.round(weight * 100) / 100 : null,
  };
}

export type FolioDocument = {
  issuer?: FolioBrand;
  agency?: "wf-cago" | null;
  folio: number;
  customer_name: string;
  sender_contact?: FolioPrintContact | null;
  recipient_contacts?: Record<string, FolioPrintContact>;
  document_details?: FolioDocumentDetails | null;
  created_at: string;
  issued_on?: string;
  customer_due_on?: string | null;
  is_test?: boolean;
  cancelled_at?: string | null;
  total_cents: number;
  paid_cents?: number;
  payment_control?: boolean;
  payments?: { publicMethod?: string | null; receivedOn?: string | null; reference?: string | null; cents: number; kind?: "refund" | null }[];
  lines: FolioDocumentLine[];
  /** Bultos de cada renglón de envío (line = posición del renglón, desde 1). */
  packages?: FolioDocumentPackage[];
};

export type FolioDocumentPackage = {
  line: number;
  pieceNumber: number;
  pieceCount: number;
  code: string;
  contents: string | null;
  weightLb: number | string | null;
  /** HAWB que asignó el proveedor a este bulto. */
  providerHawb?: string | null;
};

const travelServices = new Set<string>(travelServiceKinds);
export const luxuryFolioLogo = "/luxury/footer-logo-transparent.webp";
export const folioDocumentPath = (token: string) => `/api/luxury/facturas/${token}`;
export const wfFolioLogo = "/wfcargo/logo.webp";
export const folioDocumentLogo = ({ issuer, agency }: Pick<FolioDocument, "issuer" | "agency">) =>
  issuer ? issuer.logoUrl : agency === "wf-cago" ? wfFolioLogo : luxuryFolioLogo;
export const folioDocumentPrefix = ({ issuer, agency }: Pick<FolioDocument, "issuer" | "agency">) =>
  issuer ? "factura" : agency ?? "luxury";
export const folioDocumentUrl = (token: string, { issuer, agency }: Pick<FolioDocument, "issuer" | "agency">) =>
  (issuer ? issuer.origin || "https://perlamarketplace.com" : agency === "wf-cago" ? wfCargoOrigin : luxuryOrigin) + folioDocumentPath(token);
export const folioDocumentNumber = (folio: number) => String(folio).padStart(6, "0");
export const folioMoney = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const issueDate = new Intl.DateTimeFormat("es-US", { dateStyle: "medium", timeZone: "America/New_York" });
export const folioIssueDate = (timestamp: string) => issueDate.format(new Date(timestamp));
export const folioPaymentDate = (date?: string | null) => date ? folioIssueDate(`${date}T12:00:00Z`) : "";

export function folioDocumentInfo(invoice: FolioDocument) {
  const kinds = new Set(invoice.lines.map(line => line.kind));
  const shipping = kinds.has("shipment");
  const luxury = !invoice.issuer && invoice.agency !== "wf-cago";
  const travel = [...kinds].some(kind => travelServices.has(kind));
  const details = invoice.document_details ?? {};
  const paid = invoice.paid_cents ?? 0;
  const saldo = invoice.total_cents - paid;
  const status = invoice.cancelled_at ? "Factura cancelada" : !invoice.payment_control ? "Sin registro de pago"
    : saldo <= 0 ? "Pagada" : paid > 0 ? "Parcialmente pagada" : "Pendiente de pago";
  const categories = [...new Set([...kinds].flatMap(kind => {
    if (travelServices.has(kind)) return ["Turismo"];
    if (kind === "shipment" || kind === "customs" || kind === "pickup" || kind === "delivery") return ["Envíos"];
    if (kind === "passport") return ["Trámites consulares"];
    if (kind === "immigration") return ["Trámites migratorios"];
    if (kind === "remittance") return ["Remesas"];
    if (["product", "online_store", "havana_store"].includes(kind)) return ["Venta de productos"];
    return kind === "other" ? ["Otros servicios"] : [];
  }))];
  const signature = shipping || travel || kinds.has("passport") || kinds.has("immigration")
    || Boolean(invoice.payments?.some(payment => payment.publicMethod === "Crédito o débito"));
  return {
    travel, categories, paid, saldo, status,
    details: {
      ...details, office: details.office || (luxury ? "Lehigh Acres" : ""),
      terms: details.terms ?? (luxury && shipping ? luxuryShippingTerms : ""),
      showTracking: luxury && (details.showTracking ?? shipping),
      showTiming: luxury && (details.showTiming ?? shipping),
      showRates: luxury && (details.showRates ?? shipping),
      showSignature: details.showSignature ?? signature,
    },
  };
}

export function folioShippingBlocks(invoice: FolioDocument) {
  const { details } = folioDocumentInfo(invoice);
  const blocks: [string, string][] = [];
  if (details.showRates) {
    const offer = invoice.lines.some(line => line.returningOffer)
      ? " Consulta el desglose de la oferta aplicada, las libras extra a tarifa regular y el manejo por bulto."
      : "";
    blocks.push(["Tarifas de referencia", "Marítimo regular $1.99/lb · Aéreo regular $3.49/lb · Cajas doradas de 12, 15 y 22 pulgadas: $45, $70 y $160." + offer]);
  }
  if (details.showTracking) blocks.push(["Rastreo de envíos", "En LuxuryTravelPoint.com, entra a Envíos a Cuba → Consultar su envío. Elige la plataforma de rastreo e introduce el carné del destinatario. El HBL de la guía es opcional. Ayuda: +1 (239) 265-7294."]);
  if (details.remittanceNote?.trim() && invoice.lines.some(line => line.kind === "remittance"))
    blocks.push(["Cobertura y entrega de remesas", details.remittanceNote.trim()]);
  if (details.showTiming) blocks.push(["Plazos estimados", "Marítimo: 25 a 35 días hábiles desde la salida del barco. Isla de la Juventud: 25 a 45 días hábiles. Aéreo: 7 a 15 días hábiles desde la salida del avión. Los plazos son estimados y pueden variar por aduana, clima o cambios de transportista."]);
  return blocks;
}

export function folioLineDetails(line: FolioDocumentLine, { fullCard = false } = {}) {
  const details: string[] = [];
  if (line.gift) details.push("Obsequio");
  if (line.discountCents) details.push(`${line.giftDiscount ? "Obsequio del envío" : "Descuento del concepto"} · ${folioMoney(line.discountCents)}`);
  if (line.serviceOn) {
    const [start, end] = serviceDateLabels(line.kind);
    details.push(`${line.kind === "shipment" ? "Entrega estimada" : start} · ${folioPaymentDate(line.serviceOn)}`);
    if (line.serviceEnd) details.push(`${end} · ${folioPaymentDate(line.serviceEnd)}`);
  }
  if (line.remittanceDelivery) details.push(`Entrega · ${remittanceDeliveryText(line.remittanceDelivery, fullCard)}`);
  if (line.remittanceFeeCents !== undefined) details.push(`Cargo de remesa · ${folioMoney(line.remittanceFeeCents)}`);
  if (line.returningOffer) {
    details.push(`${Math.min(line.units, line.offerLimitLb ?? 70)} lb × ${folioMoney(Math.round((line.offerRate ?? 0) * 100))} · ${folioMoney(line.offerCents ?? 0)}`);
    if (line.units > (line.offerLimitLb ?? 70)) details.push(`${Number((line.units - (line.offerLimitLb ?? 70)).toFixed(2))} lb × ${folioMoney(Math.round(line.unitPrice * 100))} · ${folioMoney(line.additionalCents ?? 0)}`);
    details.push(`Manejo del bulto · ${folioMoney(line.handlingCents ?? 0)}`);
    const savings = Math.round(line.units * Math.round(line.unitPrice * 100)) - line.cents - (line.discountCents ?? 0);
    if (savings > 0) details.push(`Ahorro frente a tarifa regular · ${folioMoney(savings)}`);
  }
  for (const [name, value] of Object.entries(line.serviceDetails ?? {})) if (name !== "Zona") details.push(`${name} · ${value}`);
  if (line.cargoType) details.push(`Carga · ${line.cargoType === "durable" ? "Duradero"
    : line.cargoType === "electronics" ? "Teléfono, tablet o laptop (bulto independiente)" : "Aseo, alimentos, medicinas o miscelánea"}`);
  if (line.guide) details.push(`Guía · ${line.guide}`);
  if (line.hbl) details.push(`HBL · ${line.hbl}`);
  if (line.boxWeightLb !== undefined) details.push(`Peso real · ${line.boxWeightLb} lb`);
  if (line.volumetricLb !== undefined) details.push(`Peso real ${line.realWeightLb ?? 0} lb · volumétrico ${line.volumetricLb} lb (se cobra el mayor)`
    + (line.volumetricNote ? ` · ${line.volumetricNote}` : ""));
  if (line.destination) {
    const recipient = line.recipientId ? undefined : line.destination;
    if (recipient) details.push(`Destinatario · ${recipient}`);
  }
  return details;
}

export function folioTotals(invoice: { lines: Pick<FolioDocumentLine, "kind" | "cents" | "discountCents">[]; total_cents: number }): [string, number][] {
  const amounts = { surcharge: 0, discount: 0, tax: 0, rounding: 0 };
  let subtotal = 0;
  for (const line of invoice.lines) {
    if (line.kind === "surcharge" || line.kind === "discount" || line.kind === "tax" || line.kind === "rounding") amounts[line.kind] += line.cents;
    else {
      subtotal += line.cents + (line.discountCents ?? 0);
      amounts.discount -= line.discountCents ?? 0;
    }
  }
  return [
    ["Subtotal", subtotal],
    ...(["surcharge", "discount", "tax", "rounding"] as const).flatMap(kind => amounts[kind] === 0
      ? [] : [[{ surcharge: "Suplementos", discount: "Descuentos", tax: "Impuestos", rounding: "Ajuste de centavos" }[kind], amounts[kind]] as [string, number]]),
    ["Total USD", invoice.total_cents],
  ];
}

export function folioRecipientContact(invoice: FolioDocument, line: FolioDocumentLine): FolioPrintContact {
  const stored = line.recipientId ? invoice.recipient_contacts?.[line.recipientId] : undefined;
  const [name, ...address] = (line.destination ?? "").split(" · ");
  return { ...stored, name: stored?.name || name, address: stored?.address || address.join(" · ") };
}

export function folioRecipientGeography(contact: FolioPrintContact) {
  return [contact.province && `Provincia: ${contact.province}`, contact.municipality && `Municipio: ${contact.municipality}`]
    .filter(Boolean).join(" · ");
}
