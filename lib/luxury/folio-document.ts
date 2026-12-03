import { luxuryOrigin } from "./hosts";
import { wfCargoOrigin } from "../saas/wfcargo-hosts";
import { luxuryShippingTerms } from "./folio-shipping-terms";

export type FolioPrintContact = { name?: string; phone?: string | null; address?: string | null; province?: string | null; municipality?: string | null };
export type FolioDocumentDetails = {
  office?: string;
  attendedBy?: string;
  email?: string;
  identification?: string;
  notes?: string;
  terms?: string;
  showRates?: boolean;
  showTracking?: boolean;
  showTiming?: boolean;
  showSignature?: boolean;
};

export type FolioDocumentLine = {
  gift?: boolean;
  discountCents?: number;
  kind: string;
  serviceOn?: string;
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

export type FolioDocument = {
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
  payments?: { publicMethod?: string | null; receivedOn?: string | null; reference?: string | null; cents: number }[];
  lines: FolioDocumentLine[];
};

const travelServices = new Set(["flight_cuba", "flight_international", "flight_domestic", "hotel", "hotel_cuba", "car_rental", "cruise", "group_travel"]);
export const luxuryFolioLogo = "/luxury/footer-logo-transparent.webp";
export const folioDocumentPath = (token: string) => `/api/luxury/facturas/${token}`;
export const wfFolioLogo = "/wfcargo/logo.webp";
export const folioDocumentUrl = (token: string, agency?: FolioDocument["agency"]) =>
  (agency === "wf-cago" ? wfCargoOrigin : luxuryOrigin) + folioDocumentPath(token);
export const folioDocumentNumber = (folio: number) => String(folio).padStart(6, "0");
export const folioMoney = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const issueDate = new Intl.DateTimeFormat("es-US", { dateStyle: "medium", timeZone: "America/New_York" });
export const folioIssueDate = (timestamp: string) => issueDate.format(new Date(timestamp));
export const folioPaymentDate = (date?: string | null) => date ? folioIssueDate(`${date}T12:00:00Z`) : "";

export function folioDocumentInfo(invoice: FolioDocument) {
  const kinds = new Set(invoice.lines.map(line => line.kind));
  const shipping = kinds.has("shipment");
  const luxury = invoice.agency !== "wf-cago";
  const travel = [...kinds].some(kind => travelServices.has(kind));
  const details = invoice.document_details ?? {};
  const paid = invoice.paid_cents ?? 0;
  const saldo = invoice.total_cents - paid;
  const status = invoice.cancelled_at ? "Factura cancelada" : !invoice.payment_control ? "Sin registro de pago"
    : saldo <= 0 ? "Pagada" : paid > 0 ? "Parcialmente pagada" : "Pendiente de pago";
  const categories = [...new Set([...kinds].flatMap(kind => {
    if (travelServices.has(kind)) return ["Turismo"];
    if (kind === "shipment" || kind === "customs" || kind === "pickup") return ["Envíos"];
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
  if (details.showTiming) blocks.push(["Plazos estimados", "Marítimo: 25 a 35 días hábiles desde la salida del barco. Isla de la Juventud: 25 a 45 días hábiles. Aéreo: 7 a 15 días hábiles desde la salida del avión. Los plazos son estimados y pueden variar por aduana, clima o cambios de transportista."]);
  return blocks;
}

export function folioLineDetails(line: FolioDocumentLine) {
  const details: string[] = [];
  if (line.gift) details.push("Obsequio");
  if (line.discountCents) details.push(`${line.giftDiscount ? "Obsequio del envío" : "Descuento del concepto"} · ${folioMoney(line.discountCents)}`);
  if (line.serviceOn) details.push(`${line.kind === "shipment" ? "Entrega estimada" : "Fecha del servicio"} · ${folioPaymentDate(line.serviceOn)}`);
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
