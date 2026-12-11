"use client";

import EmptyState from "@/components/ui/EmptyState";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { toast } from "@/lib/ui/toast";
import Image from "next/image";
import { Ellipsis, FileSearch, FileText, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { supabase } from "@/lib/supabase";
import LuxuryFolioControls, { easternToday, earliestFolioPaymentDate, publicPaymentMethods, type FolioSettings, folioIsClosed } from "./LuxuryFolioControls";
import { luxuryCountryRate, luxuryOfferRegularRate, quoteLuxuryBulto, remittanceFeeCents } from "@/lib/luxury/folio-pricing";
import { decimalToCents, folioAdjustmentEligible, folioLineDiscountAllowed, folioLineDiscountBase } from "@/lib/luxury/folio-adjustments";
import { lineChoices, lineTypes, luxuryFolioServices, type LineType, type LuxuryFolioService, flightTripTypes, emptyFlightBaggage, flightBaggageText, customServiceFields, type FlightBaggage } from "@/lib/luxury/folio-services";
import LuxuryFolioDocumentActions from "./LuxuryFolioDocumentActions";
import FolioOverview from "@/components/admin/billing/FolioOverview";
import {
  folioPaymentDate, folioDocumentLogo, folioIssuerContact, folioDocumentInfo, folioShippingBlocks, folioTotals, isTravelService, remittanceBanks, remittanceDeliveryLabels,
  remittanceDeliveryText, serviceDateLabels, type FolioBrand, type FolioDocumentDetails, type FolioRemittanceDelivery, type RemittanceDeliveryMode,
} from "@/lib/luxury/folio-document";
import FolioServicesSettings from "./FolioServicesSettings";
import LuxuryFolioSupplierCosts from "./LuxuryFolioSupplierCosts";
import FolioShipmentWeightEditor from "./FolioShipmentWeightEditor";
import CustomsCatalog from "./CustomsCatalog";
import type { CustomsCatalogSelection } from "@/lib/shipping/agency-customs-pricing";
import PhysicalProductsEditor from "./PhysicalProductsEditor";
import { normalizeCustomsCharges, type CustomsCharge } from "@/lib/shipping/customs-charges";
import type { PhysicalProductLine } from "@/lib/shipping/remittance-delivery";
import CustomerRecipientPicker, { type CustomerSelection } from "./CustomerRecipientPicker";
import type { ShippingRecipient } from "@/lib/shipping/customer-types";
import LuxuryFolioRecipientSelect, { type FolioRecipient } from "./LuxuryFolioRecipientSelect";
import type { ShippingRate, ShippingServiceType, ShippingTrip } from "@/lib/shipping/types";
import AdminPageHeader, { adminHeaderButton } from "@/components/admin/ui/AdminPageHeader";
import { customsLineDescription } from "@/lib/billing/packaging";
import { defaultTripForMode, folioShipmentMode, tripAcceptsMode, tripsForMode, transportModeLabels } from "@/lib/billing/folio-trips";
import CustomsConcept from "@/components/shipping/CustomsConcept";

type Props = Omit<ComponentProps<typeof CustomerRecipientPicker>, "onApply"> & {
  wf?: boolean;
  brand: Pick<Folio, "agency" | "issuer">;
  isChildAgency: boolean;
  agencyName?: string;
  publicOrigin?: string | null;
  trips: ShippingTrip[];
  services: ShippingServiceType[];
  rates: ShippingRate[];
};

type Line = {
  id: string;
  kind: LineType | "customs" | "rounding" | "delivery" | "service_fee";
  /** Cargo por factura automático ('service_fee'): código del cargo en la configuración de la agencia. */
  chargeCode?: string;
  customsCatalog?: CustomsCatalogSelection;
  grossCents?: number;
  discountCents?: number;
  discountFixedCents?: number;
  discountBps?: number;
  invoiceDiscountBps?: number;
  gift?: boolean;
  giftUnitCostCents?: number;
  existingIndex?: number;
  /** Al editar: envío guardado (su índice) que este envío nuevo sustituye conservando su bulto. */
  replacesIndex?: number;
  financeKey?: string;
  /** Viaje del bulto (cada envío va en el viaje de su modalidad). */
  tripId?: string;
  /** Peso volumétrico (solo aéreo): se cobra el mayor entre el peso real y el volumétrico. */
  realWeightLb?: number;
  volumetricLb?: number;
  volumetricNote?: string;
  /** Servicio cancelado: queda solo su penalidad. */
  serviceCancelled?: boolean;
  cents?: number;
  productId?: string;
  providerId?: string;
  quotedRateId?: string;
  testSupplierCostCents?: number;
  providerName?: string;
  groupId?: string;
  recipientId?: string;
  serviceOn?: string;
  /** Fin del servicio (regreso, salida del hotel, devolución…). */
  serviceEnd?: string;
  remittanceDelivery?: FolioRemittanceDelivery;
  serviceId?: string;
  notes?: string;
  serviceDetails?: Record<string, string>;
  guide?: string;
  hbl?: string;
  /** Lo que lleva el paquete (opcional): pasa al contenido de sus bultos. */
  contents?: string;
  boxWeightLb?: number;
  cargoType?: "general" | "durable" | "electronics";
  /** Teléfono, tablet o laptop: bulto independiente con peso y tarifa arancelaria. */
  electronicsType?: ElectronicsType;
  /** Descuento del envío entregado como obsequio (se reporta como obsequio, no como descuento). */
  giftDiscount?: boolean;
  returningOffer?: boolean;
  offerRate?: number;
  offerLimitLb?: number;
  offerCents?: number;
  additionalCents?: number;
  handlingCents?: number;
  remittanceFeeCents?: number;
  description: string;
  destination?: string;
  units: number;
  unit: string;
  unitPrice: number;
};

type ElectronicsType = "phone" | "tablet" | "laptop";
/** Cargos automáticos: delivery por destinatario y cargo por factura (Facturación → Cargos automáticos). */
const autoKinds = new Set(["delivery", "service_fee"]);
type AutoCharge = { code: string; label: string; cents: number };
const electronicsLabels: Record<ElectronicsType, string> = { phone: "Teléfono celular", tablet: "Tablet", laptop: "Laptop" };
const electronicsPrefix = "electronics:";
const twoDecimals = (value: string) => /^\d+(?:\.\d{1,2})?$/.test(value);

type PrintContact = { name?: string; phone?: string | null; address?: string | null; province?: string | null; municipality?: string | null };

type FolioOption = { id: string; name: string; kind: "provider" | "method"; active: boolean };
type PaymentDraft = { id: string; methodId: string; publicMethod: string; receivedOn: string; amount: string; reference: string };
export type Folio = {
  agency?: "wf-cago" | null;
  issuer?: FolioBrand;
  payment_status?: keyof typeof paymentStatuses;
  document_details?: FolioDocumentDetails | null;
  is_test: boolean;
  revision: number;
  cancelled_at?: string | null;
  reopened_at?: string | null;
  trip_id?: string | null;
  customer_id: string;
  payment_control?: boolean;
  paid_cents?: number;
  payments?: { id?: string; methodId?: string; methodName: string; publicMethod?: string; receivedOn?: string; reference?: string; cents: number; kind?: "refund"; reason?: string }[];
  id: string;
  folio: number;
  customer_name: string;
  sender_contact?: PrintContact | null;
  recipient_contacts?: Record<string, PrintContact>;
  created_at: string;
  issued_on: string;
  customer_due_on?: string | null;
  total_cents: number;
  lines: (Omit<Line, "id"> & { cents: number })[];
};

const preferredProvider: Partial<Record<LineType, string>> = {
  shipment: "TBTM Envio Cargo",
  remittance: "YGD Travel & Multiservices LLC",
  passport: "Distric Cuba",
  product: "LTP USA",
  pickup: "LTP USA",
};

const historyServiceChoices = [...lineChoices, ["customs", "Cargo aduanal"], ["rounding", "Ajuste de centavos"]];
const paymentStatuses = {
  paid: "Pagado", partial: "Pago parcial", pending: "Pendiente", unrecorded: "Sin registro de pago",
};
type HistoryFilters = {
  search: string; from: string; to: string; providerId?: string; methodId?: string;
  serviceKind?: string; paymentStatus?: string; scope?: "test" | "all";
};
const paymentBadges = {
  paid: { label: "Pagada", tone: "bg-emerald-100 text-emerald-900" },
  partial: { label: "Parcial", tone: "bg-blue-100 text-blue-900" },
  pending: { label: "Pendiente", tone: "bg-amber-100 text-amber-900" },
  unrecorded: { label: "Sin registro", tone: "bg-slate-100 text-slate-700" },
  cancelled: { label: "Cancelada", tone: "bg-red-100 text-red-900" },
} as const;
const emptyFilters: HistoryFilters = { search: "", from: "", to: "" };
const historyPageSize = 15;
const dateFormat = new Intl.DateTimeFormat("es-US", { dateStyle: "medium", timeZone: "America/New_York" });
const folioLabel = (number: number) => String(number).padStart(6, "0");

const currency = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });
const field = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5";
const card = "space-y-4 rounded-2xl border border-slate-200 bg-white p-5";
const button = "rounded-xl bg-[#061b3a] px-4 py-2.5 font-bold text-white disabled:opacity-40";

/** Fecha (America/New_York) de la llegada estimada del viaje, en formato YYYY-MM-DD. */
function tripArrivalDate(trips: ShippingTrip[], tripId: string) {
  const value = trips.find(trip => trip.id === tripId)?.estimated_arrival_date;
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined
    : new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(date);
}

function grossLineCents(line: Line) {
  if (line.kind === "product") return Math.round(line.units * Math.round(line.unitPrice * 100));
  return line.grossCents ?? line.cents ?? Math.round(line.units * Math.round(line.unitPrice * 100));
}

function itemDiscountCents(line: Line) {
  return line.discountFixedCents ?? Math.round(folioLineDiscountBase(line, grossLineCents(line)) * (line.discountBps ?? 0) / 10000);
}

function lineCents(line: Line, eligible = 0) {
  if (line.invoiceDiscountBps) return -Math.round(eligible * line.invoiceDiscountBps / 10000);
  if (line.gift) return 0;
  return grossLineCents(line) - itemDiscountCents(line);
}

export default function LuxuryInvoicePreview({
  trips, services, rates, wf = false, brand, isChildAgency, agencyName = "", publicOrigin = null, ...picker
}: Props) {
  // Envío guardado (o aún sin guardar) que se está corrigiendo en el formulario de envío.
  const [replacing, setReplacing] = useState<Line | null>(null);
  const [contact, setContact] = useState<CustomerSelection | null>(null);
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [adjustmentMode, setAdjustmentMode] = useState("fixed");
  const [adjustmentAmount, setAdjustmentAmount] = useState("");
  const [lines, setRawLines] = useState<Line[]>([]);
  // Cargos automáticos de la agencia: por factura (fijos) y el delivery que le toca a cada destinatario.
  const [deliveries, setDeliveries] = useState<Record<string, AutoCharge | null>>({});
  // Copia para calcular los cargos dentro de las actualizaciones de los conceptos (se actualiza junto con el estado).
  const autoRef = useRef<{ invoiceCharges: AutoCharge[]; deliveries: Record<string, AutoCharge | null> }>({ invoiceCharges: [], deliveries: {} });
  const [recipients, setRecipients] = useState<FolioRecipient[]>([]);
  const [recipientId, setRecipientId] = useState("");
  const [lineType, setLineType] = useState<LineType | "">("");
  const [serviceId, setServiceId] = useState("");
  const [units, setUnits] = useState("1");
  const [cargoType, setCargoType] = useState<"general" | "durable">("general");
  const [guide, setGuide] = useState("");
  const [hbl, setHbl] = useState("");
  const [contents, setContents] = useState("");
  const [boxWeight, setBoxWeight] = useState("");
  // Luxury: peso real de cada caja dorada (una entrada por caja).
  const [boxWeights, setBoxWeights] = useState<string[]>([""]);
  // Peso volumétrico: artículos del catálogo de la agencia (TVs y otros) o cajas por medidas (pulgadas).
  const [volumetricCatalog, setVolumetricCatalog] = useState<{ id: string; name: string; weight_lb: number }[]>([]);
  const [volumetricItems, setVolumetricItems] = useState<{ key: string; itemId: string; qty: string }[]>([]);
  const [volumetricBoxes, setVolumetricBoxes] = useState<{ key: string; l: string; w: string; h: string; qty: string }[]>([]);
  const [serviceDetails, setServiceDetails] = useState<Record<string, string>>({});
  const [localPickup, setLocalPickup] = useState(true);
  // Remesa: modalidad de entrega (USD, CUP con la tasa del momento, MLC o tarjeta clásica).
  const [remitMode, setRemitMode] = useState<RemittanceDeliveryMode>("usd");
  const [cupRate, setCupRate] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [bank, setBank] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  // Turismo: fecha de inicio (ida, entrada…) y de fin (regreso, salida…).
  const [serviceStart, setServiceStart] = useState("");
  const [serviceEnd, setServiceEnd] = useState("");
  const [tripType, setTripType] = useState<(typeof flightTripTypes)[number]>("Ida y vuelta");
  const [baggage, setBaggage] = useState<FlightBaggage>(emptyFlightBaggage);
  // Reembolso del excedente cuando al editar lo cobrado supera el nuevo total.
  const [refund, setRefund] = useState({ methodId: "", publicMethod: "", receivedOn: "", reference: "", reason: "" });
  const refundId = useRef<string | null>(null);
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [products, setProducts] = useState<PhysicalProductLine[]>([]);
  const [showCustomsCatalog, setShowCustomsCatalog] = useState(false);
  const [customsShipmentId, setCustomsShipmentId] = useState<string | null>(null);
  const [customs, setCustoms] = useState<(CustomsCharge & { weight?: string; customsCatalog?: CustomsCatalogSelection })[]>([]);
  const [lineError, setLineError] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [customerDueOn, setCustomerDueOn] = useState("");
  const [quickStatusAction, setQuickStatusAction] = useState<"cancelled" | "reopened" | null>(null);
  const [testMode, setTestMode] = useState(false);
  const [editing, setEditing] = useState<Folio | null>(null);
  // Cambio de proveedor de un concepto al que ya se le pagó: el administrador decide qué hacer con ese pago.
  const [supplierChoice, setSupplierChoice] = useState<{ lineKey: string; message: string } | null>(null);
  const [folioNumber, setFolioNumber] = useState("");
  const [folioSettings, setFolioSettings] = useState<FolioSettings | null>(null);
  const [settingsError, setSettingsError] = useState("");
  const [saved, setSaved] = useState<Folio | null>(null);
  const [history, setHistory] = useState<Folio[] | null>([]);
  const [filters, setFilters] = useState(emptyFilters);
  const [appliedFilters, setAppliedFilters] = useState(emptyFilters);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [error, setError] = useState("");
  const request = useRef<string | null>(null);
  const savingRef = useRef(false);

  const [options, setOptions] = useState<FolioOption[]>([]);
  const [optionsError, setOptionsError] = useState("");
  const [providerRules, setProviderRules] = useState<Record<string, string[]>>({});
  const [rateProviders, setRateProviders] = useState<Record<string, string[]>>({});
  const [providerRulesError, setProviderRulesError] = useState("");
  const [payments, setPayments] = useState<PaymentDraft[]>([]);
  const providers = options.filter(option => option.kind === "provider");
  const activeProviders = providers.filter(option => option.active);
  const methods = options.filter(option => option.kind === "method");

  // Añade o quita los cargos automáticos según los conceptos: un delivery por destinatario con envíos
  // y, en facturas nuevas, cada cargo por factura una vez. Los de una factura ya guardada se conservan.
  function withAutoCharges(next: Line[]): Line[] {
    const { invoiceCharges: perInvoice, deliveries: byRecipient } = autoRef.current;
    const base = next.filter(line => !(autoKinds.has(line.kind) && line.existingIndex === undefined));
    const concepts = base.filter(line => !autoKinds.has(line.kind));
    if (!concepts.length) return base;
    const added: Line[] = [];
    const shipmentRecipients = [...new Set(concepts.filter(line => line.kind === "shipment" && line.recipientId).map(line => line.recipientId!))];
    for (const recipient of shipmentRecipients) {
      if (base.some(line => line.kind === "delivery" && line.recipientId === recipient)) continue;
      const charge = byRecipient[recipient];
      if (!charge) continue;
      const destination = base.find(line => line.recipientId === recipient)?.destination;
      added.push({ id: `auto-delivery-${recipient}`, kind: "delivery", recipientId: recipient, destination,
        description: charge.label, units: 1, unit: "destinatario", unitPrice: charge.cents / 100 });
    }
    if (!base.some(line => line.existingIndex !== undefined)) {
      for (const charge of perInvoice) {
        added.push({ id: `auto-fee-${charge.code}`, kind: "service_fee", chargeCode: charge.code,
          description: charge.label, units: 1, unit: "factura", unitPrice: charge.cents / 100 });
      }
    }
    return [...base, ...added];
  }
  function setLines(next: Line[] | ((current: Line[]) => Line[])) {
    setRawLines(current => withAutoCharges(typeof next === "function" ? next(current) : next));
  }

  function providerFor(line: Line) {
    if (line.providerId !== undefined || line.existingIndex !== undefined) return line.providerId || "";
    if ((line.gift && line.kind !== "shipment") || ["customs", "tax", "discount", "surcharge", "rounding", "delivery", "service_fee"].includes(line.kind)) return "";
    if (wf && line.kind === "shipment" && line.quotedRateId) {
      const assigned = (rateProviders[line.quotedRateId] ?? []).filter(id => activeProviders.some(option => option.id === id));
      if (assigned.length) return assigned.length === 1 ? assigned[0] : "";
    }
    const configured = providerRules[line.kind];
    if (configured) return configured.find(id => activeProviders.some(option => option.id === id)) ?? "";
    if (wf) return "";
    const definition = luxuryFolioServices[line.kind as LuxuryFolioService];
    const preferred = definition && "provider" in definition ? definition.provider
      : preferredProvider[line.kind as LineType];
    const normalize = (value: string) => value.trim().toLocaleLowerCase("es").normalize("NFD").replace(/\p{Diacritic}/gu, "");
    const match = preferred ? activeProviders.find(option => normalize(option.name) === normalize(preferred)) : undefined;
    return match?.id ?? (activeProviders.length === 1 ? activeProviders[0].id : "");
  }
  const paymentCents = payments.map(payment => Math.round(Number(payment.amount) * 100));
  const paid = paymentCents.reduce((sum, cents) => sum + cents, 0);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [result, rules, assignments] = await Promise.all([
        supabase.from("luxury_folio_options").select("id,name,kind,active")
          .eq("store_id", picker.storeId).order("name").returns<FolioOption[]>(),
        supabase.rpc("get_luxury_folio_service_providers", { p_store: picker.storeId }),
        wf ? supabase.rpc("get_wf_folio_rate_providers", { p_store: picker.storeId }) : null,
      ]);
      if (!active) return;
      setOptions(result.data ?? []);
      setProviderRules(rules.data ?? {});
      const byRate: Record<string, string[]> = {};
      const assignedOptions = (assignments?.data ?? []) as { rate_id: string; option_id: string }[];
      for (const { rate_id, option_id } of assignedOptions) {
        (byRate[rate_id] ??= []).push(option_id);
      }
      setRateProviders(byRate);
      setProviderRulesError(assignments?.error ? "No se pudieron cargar los proveedores vinculados a las tarifas."
        : rules.error ? "No se pudo cargar la configuración de proveedores por servicio." : "");
      setOptionsError(result.error ? "No se pudieron cargar proveedores y formas de pago." : "");
    })();
    return () => { active = false; };
  }, [picker.storeId, wf]);

  // La tasa de la última remesa en CUP sirve de punto de partida ("cambio del momento").
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("folio_volumetric_items").select("id,name,weight_lb").eq("store_id", picker.storeId)
      .eq("active", true).order("sort").order("name").returns<{ id: string; name: string; weight_lb: number }[]>()).then(({ data }) => {
      if (active) setVolumetricCatalog((data ?? []).map(item => ({ ...item, weight_lb: Number(item.weight_lb) })));
    });
    return () => { active = false; };
  }, [picker.storeId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.from("luxury_service_folios").select("lines").eq("store_id", picker.storeId)
      .contains("lines", JSON.stringify([{ remittanceDelivery: { mode: "cup" } }]))
      .order("created_at", { ascending: false }).limit(1).returns<{ lines: Line[] }[]>()).then(({ data }) => {
      const rate = data?.[0]?.lines.findLast(line => line.remittanceDelivery?.mode === "cup")?.remittanceDelivery?.cupRate;
      if (active && rate) setCupRate(current => current || String(rate));
    });
    return () => { active = false; };
  }, [picker.storeId]);

  // Cargos por factura activos de la agencia.
  useEffect(() => {
    let active = true;
    void supabase.rpc("get_folio_auto_charges", { p_store: picker.storeId }).then(({ data }) => {
      if (!active || !data) return;
      const charges = ((data as { charges?: (AutoCharge & { scope: string; active: boolean })[] }).charges ?? [])
        .filter(charge => charge.scope === "invoice" && charge.active && charge.cents > 0)
        .map(({ code, label, cents }) => ({ code, label, cents }));
      autoRef.current = { ...autoRef.current, invoiceCharges: charges };
      setRawLines(current => withAutoCharges(current));
    });
    return () => { active = false; };
  }, [picker.storeId]);

  // Delivery de cada destinatario con envíos (se consulta al servidor, que aplica la misma regla al guardar).
  const pendingDeliveries = [...new Set(lines.filter(line => line.kind === "shipment" && line.recipientId && !(line.recipientId in deliveries))
    .map(line => line.recipientId!))].sort().join(",");
  useEffect(() => {
    if (!pendingDeliveries) return;
    let active = true;
    const ids = pendingDeliveries.split(",");
    void supabase.rpc("get_folio_recipient_deliveries", { p_store: picker.storeId, p_recipients: ids }).then(({ data, error: cause }) => {
      if (!active || cause) return;
      const found = (data ?? {}) as Record<string, AutoCharge | null>;
      const merged = { ...autoRef.current.deliveries, ...Object.fromEntries(ids.map(id => [id, found[id] ?? null])) };
      autoRef.current = { ...autoRef.current, deliveries: merged };
      setDeliveries(merged);
      setRawLines(current => withAutoCharges(current));
    });
    return () => { active = false; };
  }, [pendingDeliveries, picker.storeId]);

  const loadSettings = useCallback(async () => {
    const { data, error: cause } = await supabase.rpc("luxury_folio_settings", { p_store: picker.storeId });
    if (cause) setSettingsError(cause.message);
    else {
      setFolioSettings(data as FolioSettings);
      setSettingsError("");
    }
  }, [picker.storeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadSettings(), 0);
    return () => window.clearTimeout(timer);
  }, [loadSettings]);

  function startEdit(invoice: Folio) {
    setTestMode(false);
    setIssuedOn(invoice.issued_on);
    setCustomerDueOn(invoice.customer_due_on ?? "");
    setEditing(invoice);
    closeCustomsEditor();
    setCustomer({ id: invoice.customer_id, name: invoice.customer_name });
    setContact(null);
    setRecipients([]);
    setRecipientId("");
    setLineType("");
    request.current = null;
    setReplacing(null);
    const draftLines: Line[] = invoice.lines.map((line, existingIndex) => ({ ...line, existingIndex, id: crypto.randomUUID(),
      // Folios sin viaje por bulto: el de cabecera si es de la modalidad del envío.
      tripId: line.kind !== "shipment" ? undefined : line.tripId ?? (invoice.trip_id
        && trips.some(trip => trip.id === invoice.trip_id && tripAcceptsMode(trip, shipmentMode(line))) ? invoice.trip_id : undefined) }));
    setLines(draftLines);
    // El viaje real de cada bulto (pudo moverse desde Envíos) manda sobre el guardado en el folio.
    void supabase.from("shipments").select("billing_line_key,trip_id").eq("store_id", picker.storeId)
      .eq("billing_folio_id", invoice.id).is("deleted_at", null).then(({ data }) => {
        const byKey = new Map((data ?? []).map(row => [row.billing_line_key as string, row.trip_id as string | null]));
        if (!byKey.size) return;
        setRawLines(current => current.map(line => line.financeKey && byKey.has(line.financeKey) && line.existingIndex !== undefined
          ? { ...line, tripId: byKey.get(line.financeKey) ?? undefined } : line));
      });
    setPayments([]);
    resetRefund();
    setSaved(null);
    setQuickStatusAction(null);
    setHistory(null);
    setError("");
  }

  function resetRefund() {
    refundId.current = null;
    setRefund({ methodId: "", publicMethod: "", receivedOn: easternToday(), reference: "", reason: "" });
  }

  function resetServiceForm() {
    setRemitMode("usd");
    setCardNumber("");
    setBank("");
    setCardHolder("");
    setServiceStart("");
    setServiceEnd("");
    setTripType("Ida y vuelta");
    setBaggage(emptyFlightBaggage);
  }

  function clearDraft() {
    request.current = null;
    setEditing(null);
    setCustomsShipmentId(null);
    setIssuedOn("");
    setCustomerDueOn("");
    setFolioNumber("");
    setLines([]);
    setAdjustmentAmount("");
    setAdjustmentMode("fixed");
    setPayments([]);
    setCustomer(null);
    setContact(null);
    setRecipients([]);
    setRecipientId("");
    setReplacing(null);
    setLineType("");
    setProducts([]);
    setCustoms([]);
    setShowCustomsCatalog(false);
    setAmount("");
    setGuide("");
    setCargoType("general");
    setHbl("");
    setContents("");
    setBoxWeight("");
    setBoxWeights([""]);
    setVolumetricItems([]);
    setVolumetricBoxes([]);
    setServiceDetails({});
    setLocalPickup(true);
    resetServiceForm();
    resetRefund();
    setNotes("");
    setLineError("");
  }

  function editPayment(id: string, values: Partial<Omit<PaymentDraft, "id">>) {
    setPayments(current => current.map(payment => payment.id === id ? { ...payment, ...values } : payment));
  }

  async function saveFolio(revisionOverride?: number) {
    if (!customer || !lines.length || savingRef.current) return;
    const revision = revisionOverride ?? editing?.revision ?? null;
    setSupplierChoice(null);
    if (lines.some(line => line.existingIndex === undefined && folioSettings?.disabledServices?.includes(line.kind))) {
      setError("Quita de la factura los conceptos de servicios desactivados o vuelve a activarlos.");
      return;
    }
    if (adjustmentError) {
      setError(adjustmentError);
      return;
    }
    if (payments.some((payment, index) => paymentCents[index] !== 0 && (!payment.methodId || !payment.publicMethod || !payment.receivedOn
      || !/^\d+(?:\.\d{1,2})?$/.test(payment.amount) || !Number.isSafeInteger(paymentCents[index]) || paymentCents[index] < 0)) || paid > total) {
      setError("Completa cada pago con una forma y un importe válido. La suma no puede superar el total.");
      return;
    }
    if (payments.some(payment => payment.receivedOn < earliestFolioPaymentDate(issuedOn || easternToday())
      || payment.receivedOn > easternToday())) {
      setError("La fecha del pago puede ser hasta 45 días antes de la emisión y no puede ser futura.");
      return;
    }
    if (customerDueOn && customerDueOn < (issuedOn || easternToday())) {
      setError("El vencimiento del cliente debe ser igual o posterior a la emisión.");
      return;
    }
    if (refundCents > 0 && refundBlocker) {
      setError(`Para guardar, ${refundBlocker}`);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError("");
    request.current ??= editing?.id ?? crypto.randomUUID();
    try {
      const draft = {
        p_id: request.current, p_store: picker.storeId, p_customer: customer.id,
        p_trip: editing ? editing.trip_id ?? null : lines.find(line => line.kind === "shipment" && line.tripId)?.tripId ?? null,
        p_lines: lines.map(line => ({ ...line, providerId: providerFor(line) })), p_total_cents: total,
      };
      if (editing && refundCents > 0) refundId.current ??= crypto.randomUUID();
      const { data, error: cause } = await (testMode
        ? supabase.rpc("write_wf_test_folio", draft)
        : editing && refundCents > 0 ? supabase.rpc("write_luxury_service_folio_refund", {
          p_id: draft.p_id, p_store: draft.p_store, p_customer: draft.p_customer, p_trip: draft.p_trip,
          p_lines: draft.p_lines, p_total_cents: draft.p_total_cents, p_revision: revision,
          p_issued_on: issuedOn || null, p_customer_due_on: customerDueOn || null,
          p_refund: { id: refundId.current, cents: refundCents, methodId: refund.methodId, publicMethod: refund.publicMethod,
            receivedOn: refund.receivedOn, reference: refund.reference, reason: refund.reason },
        })
        : supabase.rpc("write_luxury_service_folio_schedule", { ...draft,
        p_number: editing || !folioNumber ? null : Number(folioNumber),
        p_revision: revision,
        p_issued_on: issuedOn || null,
        p_customer_due_on: customerDueOn || null,
        // Un pago en $0 (p. ej. en una factura de $0) no se registra.
        p_payments: payments.map((payment, index) => ({
          id: payment.id, methodId: payment.methodId, publicMethod: payment.publicMethod,
          receivedOn: payment.receivedOn, cents: paymentCents[index], reference: payment.reference,
        })).filter(payment => payment.cents > 0),
      })).single<Folio>();
      if (cause || !data) throw new Error(cause?.message || "No se pudo guardar la factura.");
      clearDraft();
      toast.success(editing && refundCents > 0 ? `Cambios del folio #${folioLabel(data.folio)} guardados con un reembolso de ${currency.format(refundCents / 100)}.`
        : editing ? `Cambios del folio #${folioLabel(data.folio)} guardados.`
        : testMode ? `Factura de prueba #${folioLabel(data.folio)} guardada.` : `Factura #${folioLabel(data.folio)} guardada.`);
      setSaved(data);
      setHistory(null);
      void loadSettings();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "No se pudo guardar la factura.";
      const supplierPaid = /^PROVEEDOR_CON_PAGOS:([0-9a-f-]{36}) · (.*)$/.exec(message);
      if (supplierPaid && editing) {
        setSupplierChoice({ lineKey: supplierPaid[1], message: supplierPaid[2] });
        setError("");
      } else {
        setError(message);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function resolveSupplierChoice(mode: "move" | "remove_payments") {
    if (!editing || !supplierChoice || savingRef.current) return;
    const index = editing.lines.findIndex(line => line.financeKey === supplierChoice.lineKey);
    const line = lines.find(item => item.existingIndex === index);
    const providerId = line ? providerFor(line) : "";
    if (!providerId) {
      setError("Elige el proveedor nuevo del concepto antes de continuar.");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const { data, error: cause } = await supabase.rpc("move_luxury_folio_line_supplier", {
      p_store: picker.storeId, p_id: editing.id, p_revision: editing.revision,
      p_line: supplierChoice.lineKey, p_provider: providerId, p_mode: mode,
    }).single<Folio>();
    savingRef.current = false;
    setSaving(false);
    if (cause || !data) {
      setError(cause?.message || "No se pudo cambiar el proveedor.");
      return;
    }
    setSupplierChoice(null);
    setEditing(current => current ? { ...current, revision: data.revision, lines: data.lines } : current);
    // El concepto ya quedó con el proveedor nuevo: se guarda el resto de los cambios.
    await saveFolio(data.revision);
  }

  const loadHistory = useCallback(async (nextPage: number, criteria = emptyFilters) => {
    setLoadingHistory(true);
    setError("");
    try {
      const start = nextPage * historyPageSize;
      let query = supabase.from("luxury_service_folios").select("id,folio,customer_id,customer_name,created_at,issued_on,customer_due_on,total_cents,lines,sender_contact,recipient_contacts,payments,paid_cents,payment_control,payment_status,is_test,revision,cancelled_at,reopened_at,trip_id,document_details")
        .eq("store_id", picker.storeId);
      if (criteria.scope !== "all") query = query.eq("is_test", criteria.scope === "test");
      const search = criteria.search.trim();
      if (search) {
        const folio = Number(search);
        query = /^\d+$/.test(search) && Number.isSafeInteger(folio)
          ? query.eq("folio", folio)
          : query.ilike("customer_name", "%" + search.replace(/[\\%_]/g, "\\$&") + "%");
      }
      if (criteria.providerId) query = query.contains("lines", JSON.stringify([{ providerId: criteria.providerId }]));
      if (criteria.methodId) query = query.contains("payments", JSON.stringify([{ methodId: criteria.methodId }]));
      if (criteria.serviceKind) query = query.contains("lines", JSON.stringify([{ kind: criteria.serviceKind }]));
      if (criteria.paymentStatus) query = query.eq("payment_status", criteria.paymentStatus).is("cancelled_at", null);
      if (criteria.from) query = query.gte("issued_on", criteria.from);
      if (criteria.to) query = query.lte("issued_on", criteria.to);
      const { data, error: cause } = await query.order("folio", { ascending: false })
        .range(start, start + historyPageSize).returns<Folio[]>();
      if (cause) throw new Error(cause.message);
      setHistory((data || []).slice(0, historyPageSize));
      setHasMore((data || []).length > historyPageSize);
      setPage(nextPage);
      setAppliedFilters(criteria);
      setSaved(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cargar el historial.");
    } finally {
      setLoadingHistory(false);
    }
  }, [picker.storeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadHistory(0), 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory]);

  const availableServices = services.filter(service => service.is_active && (wf
    ? service.code.toLowerCase() !== "money" && ["per_lb", "fixed"].includes(service.billing_mode)
    : service.code.startsWith("luxury-")));
  const service = availableServices.find(item => item.id === serviceId);
  const electronicsType = !wf && serviceId.startsWith(electronicsPrefix)
    ? serviceId.slice(electronicsPrefix.length) as ElectronicsType : null;
  const fixed = service?.billing_mode === "fixed";
  const recipient = recipients.find(item => item.id === recipientId && item.is_active);
  const country = recipient?.country_id || (wf ? undefined : picker.countries.find(item => item.code === "CU")?.id);
  const rate = luxuryCountryRate(rates, service?.id, country);
  const price = Number(fixed ? rate?.fixed_fee : rate?.rate_per_lb);
  const invalidLineQuantity = lines.some(line => line.kind === "product"
    && (!Number.isInteger(line.units) || line.units < 1 || line.units > 999));
  const eligible = lines.reduce((sum, line) => sum + (folioAdjustmentEligible(line.kind) ? lineCents(line) : 0), 0);
  const calculatedLines = lines.map(line => ({ ...line, cents: lineCents(line, eligible), discountCents: itemDiscountCents(line) }));
  const total = calculatedLines.reduce((sum, line) => sum + line.cents, 0);
  // Al editar, si lo cobrado supera el nuevo total, el excedente se devuelve al cliente.
  const refundCents = editing ? Math.max(0, (editing.paid_cents ?? 0) - total) : 0;
  const refundBlocker = refundCents <= 0 ? ""
    : !folioSettings?.canManage ? `lo cobrado supera el nuevo total en ${currency.format(refundCents / 100)}: un administrador debe registrar el reembolso.`
    : !refund.methodId || !refund.publicMethod || !refund.receivedOn
      ? `registra el reembolso de ${currency.format(refundCents / 100)} (cuenta, forma y fecha).`
    : refund.reason.trim().length < 3 ? "escribe el motivo del reembolso." : "";
  const reductions = calculatedLines.reduce((sum, line) => sum - (["discount", "rounding"].includes(line.kind) ? line.cents : 0), 0);
  const rounded = calculatedLines.reduce((sum, line) => sum - (line.kind === "rounding" ? line.cents : 0), 0);
  const adjustmentError = lines.some(line => line.gift && line.kind === "product" && (line.giftUnitCostCents === undefined || !Number.isSafeInteger(line.giftUnitCostCents)
    || line.giftUnitCostCents < 0 || line.giftUnitCostCents > 100_000_000))
    ? "Indica el costo unitario de cada obsequio."
    : lines.some(line => line.kind === "remittance" && itemDiscountCents(line) > folioLineDiscountBase(line, grossLineCents(line)))
      ? "El descuento de una remesa no puede superar su cargo: el importe a entregar va completo."
    : lines.some(line => itemDiscountCents(line) > grossLineCents(line) && folioAdjustmentEligible(line.kind) ||
      (line.discountBps ?? 0) > 10000)
      ? "El descuento supera el importe del concepto."
      : rounded > 99 || reductions > eligible
        ? "Las rebajas se limitan al importe elegible y el ajuste de centavos a $0.99. Las remesas se cobran completas."
        : lines.some(line => line.invoiceDiscountBps && lineCents(line, eligible) === 0)
          ? "El descuento porcentual requiere conceptos elegibles."
          : "";
  const adjustmentValue = decimalToCents(adjustmentAmount);
  const adjustmentLimit = adjustmentMode === "rounding" ? Math.min(99 - rounded, eligible - reductions) : eligible - reductions;
  const newReduction = adjustmentMode === "percent" ? Math.round(eligible * adjustmentValue / 10000) : adjustmentValue;
  const canAddAdjustment = lines.length < 100 && Number.isSafeInteger(adjustmentValue) && newReduction > 0
    && newReduction <= adjustmentLimit && (adjustmentMode !== "percent" || adjustmentValue <= 10000);
  const updateLine = (id: string, patch: Partial<Line>) =>
    setLines(current => current.map(line => line.id === id ? { ...line, ...patch } : line));
  const addAdjustment = () => {
    if (!canAddAdjustment) return;
    const rounding = adjustmentMode === "rounding";
    const percent = adjustmentMode === "percent";
    setLines(current => [...current, {
      id: crypto.randomUUID(), kind: rounding ? "rounding" : "discount",
      description: rounding ? "Ajuste de centavos" : "Descuento",
      units: 1, unit: "servicio", unitPrice: percent ? 0 : -adjustmentValue / 100,
      invoiceDiscountBps: percent ? adjustmentValue : undefined,
    }]);
    setAdjustmentAmount("");
  };
  const sameCustomer = !customer || contact?.customer_id === customer.id;
  const usesCustomsWeight = wf && service?.billing_mode === "per_lb";
  const customsWeight = usesCustomsWeight
    ? customs.reduce((total, charge) => total + Math.round(Number(charge.weight ?? 0) * 100), 0) / 100 : 0;
  const validCustomsWeight = !usesCustomsWeight || customs.every(charge =>
    !charge.weight || /^\d+(?:\.\d{1,2})?$/.test(charge.weight) && Number(charge.weight) <= 100000);
  const realQuantity = usesCustomsWeight ? (Math.round(Number(units) * 100) + Math.round(customsWeight * 100)) / 100 : Number(units);
  // Peso volumétrico: solo envíos aéreos por libra; en marítimo se cobra el peso normal.
  const airPerLb = Boolean(service && !electronicsType && service.billing_mode === "per_lb" && /(^|-)(air|aereo)(-|$)/.test(service.code));
  const volumetricParts = airPerLb ? [
    ...volumetricItems.map(row => {
      const item = volumetricCatalog.find(entry => entry.id === row.itemId);
      const qty = Math.max(0, Math.trunc(Number(row.qty) || 0));
      return item && qty ? { label: `${item.name} ×${qty}`, lb: Math.round(item.weight_lb * qty * 100) / 100 } : null;
    }),
    ...volumetricBoxes.map(row => {
      const [l, w, h] = [Number(row.l), Number(row.w), Number(row.h)];
      const qty = Math.max(0, Math.trunc(Number(row.qty) || 0));
      if (!(l > 0 && w > 0 && h > 0) || !qty) return null;
      return { label: `Caja ${l}×${w}×${h} in ×${qty}`, lb: Math.ceil(l * w * h / 166) * qty };
    }),
  ].filter((part): part is { label: string; lb: number } => part !== null) : [];
  const volumetricLb = Math.round(volumetricParts.reduce((sum, part) => sum + part.lb, 0) * 100) / 100;
  const volumetricApplies = airPerLb && volumetricLb > 0;
  const quantity = volumetricApplies ? Math.max(realQuantity, volumetricLb) : realQuantity;
  const isOffer = !wf && Boolean(service?.code.startsWith("luxury-offer-"));
  const regularRate = rate && isOffer ? luxuryOfferRegularRate(rate, rates, availableServices) : undefined;
  const durable = Boolean(service?.code.endsWith("-durable"));
  const offerAllowsDurable = Boolean(service?.code.endsWith("-luxury"));
  const offer = rate && isOffer ? quoteLuxuryBulto(rate, regularRate, quantity) : null;
  const principal = /^\d+(?:\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : 0;
  const validRemittance = principal > 0 && principal <= 100_000_000;
  const structuredService = lineType && Object.hasOwn(luxuryFolioServices, lineType)
    ? luxuryFolioServices[lineType as LuxuryFolioService] : undefined;
  const freePickup = !wf && lineType === "pickup" && localPickup;
  const remittanceFee = !wf && validRemittance ? remittanceFeeCents(principal) : 0;
  const validBoxWeight = !boxWeight || (quantity === 1 && Number(boxWeight) >= 0.01 && Number(boxWeight) <= 100000
    && Math.abs(Number(boxWeight) * 100 - Math.round(Number(boxWeight) * 100)) < 0.000001);
  // Luxury: cada caja dorada lleva su peso real (la factura del proveedor suma el peso de las cajas).
  const luxuryBoxes = !wf && fixed;
  const validBoxWeights = !luxuryBoxes || (boxWeights.length === quantity && boxWeights.every(value =>
    twoDecimals(value) && Number(value) >= 0.01 && Number(value) <= 100000));
  const validDevice = Boolean(electronicsType) && twoDecimals(boxWeight) && Number(boxWeight) >= 0.01 && Number(boxWeight) <= 200
    && twoDecimals(amount) && Number(amount) > 0 && Number(amount) <= 1000000;
  const validQuantity = validCustomsWeight && Number(units) >= 0 && quantity <= 100000 && Number.isFinite(quantity) && quantity > 0 && (!fixed || Number.isInteger(quantity));
  const wrongTripLine = lines.find(line => {
    if (line.kind !== "shipment" || !line.tripId) return false;
    const trip = trips.find(item => item.id === line.tripId);
    return trip ? !tripAcceptsMode(trip, shipmentMode(line)) : false;
  });
  // Motivo visible de por qué el botón de guardar está desactivado (antes se desactivaba sin explicación).
  const openConcept = lineChoices.find(([type]) => type === lineType)?.[1] ?? "nuevo concepto";
  const saveBlocker = !customer ? "selecciona un cliente."
    : !lines.length ? "agrega al menos un concepto."
    : total < 0 ? "el total no puede ser negativo."
    : adjustmentError ? adjustmentError
    : invalidLineQuantity ? "la cantidad de cada producto debe estar entre 1 y 999."
    : lineType ? `tienes abierto el formulario «${openConcept}». Agrega ese concepto o ciérralo con «Cerrar».`
    : customsShipmentId ? "termina o cierra la edición de cargos aduanales."
    : wrongTripLine ? `el envío «${wrongTripLine.description}» está en un viaje de otra modalidad. Elige su viaje.`
    : refundBlocker ? refundBlocker
    : !editing && !testMode && !folioSettings?.nextNumber ? "un administrador debe configurar el primer número de folio en Facturación."
    : !editing && !testMode && folioNumber !== "" && !(Number.isInteger(Number(folioNumber)) && Number(folioNumber) >= 1)
      ? "el número de folio no es válido." : "";

  function closeCustomsEditor() {
    setCustomsShipmentId(null);
    setCustoms([]);
    setShowCustomsCatalog(false);
    setLineError("");
  }

  function addCustomsToShipment(shipment: Line) {
    try {
      const charges = normalizeCustomsCharges(customs, { allowZero: true });
      if (!charges.length) throw new Error("Añade un cargo aduanal con un importe válido.");
      if (lines.length + charges.length > 100) throw new Error("Puedes añadir hasta 100 conceptos por factura.");
      const entries: Line[] = charges.map((charge, index) => ({
        id: crypto.randomUUID(), kind: "customs", groupId: shipment.groupId,
        recipientId: shipment.recipientId, destination: shipment.destination,
        notes: charge.description, description: customsLineDescription(charge.description),
        customsCatalog: customs[index].customsCatalog,
        units: 1, unit: "cargo", unitPrice: charge.amount,
      }));
      setLines(current => [...current, ...entries]);
      closeCustomsEditor();
    } catch (cause) {
      setLineError(cause instanceof Error ? cause.message : "Revisa los cargos aduanales.");
    }
  }

  const customsShipment = lines.find(line => line.id === customsShipmentId);
  const cubaId = picker.countries.find(item => item.code === "CU")?.id;
  const customsCountry = customsShipment
    ? recipients.find(item => item.id === customsShipment.recipientId)?.country_id ?? cubaId : country;
  const customsRate = customsShipment ? luxuryCountryRate(rates, customsShipment.serviceId, customsCountry) : rate;
  function addCatalogCharge(description: string, amount: number, customsCatalog: CustomsCatalogSelection) {
    const charge = { description: description.slice(0, 160), amount, customsCatalog };
    setCustoms(current => {
      const emptyIndex = current.findIndex(item => !item.description.trim() && item.amount === 0);
      return emptyIndex === -1
        ? [...current, charge]
        : current.map((item, index) => index === emptyIndex ? charge : item);
    });
    setLineError("");
    setShowCustomsCatalog(false);
  }

  const customsEditor = (
    <div className="space-y-3 rounded-xl border p-4 sm:col-span-2">
      <h3 className="font-bold">Cargos aduanales</h3>
      {customs.map((charge, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
        <label className="text-sm font-bold">Duradero o artículo
          <input className={field} maxLength={160} value={charge.description} readOnly={Boolean(charge.customsCatalog)}
            onChange={event => setCustoms(current => current.map((item, i) => i === index ? { ...item, description: event.target.value } : item))} />
        </label>
        <label className="text-sm font-bold">Importe (USD)
          <input className={field} type="number" min="0" step="0.01" placeholder="0.00" value={charge.amount ?? ""}
            onChange={event => { const amount = Number(event.target.value); setCustoms(current => current.map((item, i) => i === index ? { ...item, amount } : item)); }} />
        </label>
        {usesCustomsWeight && !customsShipmentId && <label className="text-sm font-bold sm:col-span-2">
          Peso total del artículo (lb) · {service?.name}
          <input className={field} type="number" min="0" max="100000" step="0.01" value={charge.weight ?? ""}
            onChange={event => { const weight = event.target.value; setCustoms(current => current.map((item, i) => i === index ? { ...item, weight } : item)); }} />
        </label>}
        <button type="button" className="rounded-lg border px-3 py-2" onClick={() => setCustoms(current => current.filter((_, i) => i !== index))}>Quitar</button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg border px-3 py-2 font-bold"
          aria-expanded={showCustomsCatalog} disabled={customs.length >= 99 && !showCustomsCatalog}
          onClick={() => setShowCustomsCatalog(open => !open)}>
          {showCustomsCatalog ? "Cerrar catálogo" : "Buscar artículo en el catálogo"}
        </button>
        <button type="button" className="rounded-lg border px-3 py-2 font-bold" disabled={customs.length >= 99}
          onClick={() => setCustoms(current => [...current, { description: "", amount: 0 }])}>Añadir cargo manual</button>
      </div>
      {showCustomsCatalog && customs.length < 99 &&
        <CustomsCatalog storeId={picker.storeId} transportMode={customsRate?.transport_mode}
          allowModalities={!customsCountry || customsCountry === cubaId} onSelect={addCatalogCharge} />}
    </div>
  );

  function productLines(destination?: string, linkedRecipient?: string): Omit<Line, "id">[] {
    return products.map(item => ({
      kind: "product", productId: item.product_id, recipientId: linkedRecipient, destination,
      description: item.name, units: item.quantity, unit: "unidad", unitPrice: item.unit_price,
    }));
  }

  const validProducts = products.every(item => Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 999);
  // Motivos visibles de cada botón "Agregar …" desactivado: nunca se desactiva sin explicar por qué.
  const customerBlocker = !contact?.customer_id ? "selecciona un cliente."
    : !sameCustomer ? `el cliente del buscador no es el de esta factura (${customer?.name ?? ""}). Vuelve a seleccionarlo o quita los conceptos.`
    : "";
  const conceptBlocker = !folioSettings ? "cargando los ajustes de Facturación…"
    : customerBlocker || (customsShipmentId ? "termina o cierra la edición de cargos aduanales." : "");
  const productsBlocker = customerBlocker || (!products.length ? "elige al menos un producto."
    : !validProducts ? "la cantidad de cada producto debe estar entre 1 y 999." : "");
  const deviceBlocker = customerBlocker
    || (!(twoDecimals(boxWeight) && Number(boxWeight) >= 0.01 && Number(boxWeight) <= 200) ? "indica el peso del equipo (hasta 200 lb, con dos decimales)."
    : !(twoDecimals(amount) && Number(amount) > 0) ? "indica la tarifa arancelaria (mayor que $0)." : "");
  const shipmentBlocker = !sameCustomer ? customerBlocker
    : !service ? "selecciona una modalidad."
    : wf && !recipient?.country_id ? "selecciona un destinatario con país para cotizar."
    : !Number.isFinite(price) || price <= 0 ? "no hay tarifa para esta modalidad y destino. Revísala en Envíos → Ajustes."
    : !validCustomsWeight ? "el peso de cada artículo aduanal debe ser un número con hasta dos decimales."
    : !validQuantity ? (fixed ? "indica una cantidad entera mayor que cero." : "indica un peso mayor que cero (hasta 100,000 lb).")
    : isOffer && !offer ? "el peso no alcanza para esta oferta. Revisa el peso o elige otra modalidad."
    : fixed && !validBoxWeight ? "el peso de la caja no es válido; agrega una caja por renglón."
    : !validBoxWeights ? "indica el peso real de cada caja dorada."
    : !validProducts ? "la cantidad de cada producto debe estar entre 1 y 999." : "";
  const travelLine = Boolean(lineType) && isTravelService(lineType);
  const [startLabel, endLabel] = serviceDateLabels(lineType);
  const flightLine = Boolean(lineType?.startsWith("flight_"));
  const oneWay = flightLine && tripType === "Solo ida";
  const cardDigits = cardNumber.replace(/\D/g, "");
  const validCupRate = /^\d+(?:\.\d{1,4})?$/.test(cupRate) && Number(cupRate) > 0 && Number(cupRate) <= 100000;
  const remittanceDelivery: FolioRemittanceDelivery = remitMode === "cup" ? { mode: "cup", cupRate: Number(cupRate) }
    : remitMode === "mlc" || remitMode === "classic" ? { mode: remitMode, cardNumber: cardDigits, bank, cardHolder: cardHolder.trim() || undefined }
    : { mode: "usd" };
  const serviceBlocker = customerBlocker
    || (!freePickup && !validRemittance ? "indica un importe mayor que $0."
    : (lineType === "other" || (lineType === "pickup" && (wf || !localPickup))) && !notes.trim()
      ? (lineType === "other" ? "escribe el nombre del servicio." : "escribe el lugar de recogida.")
    : lineType === "remittance" && remitMode === "cup" && !validCupRate ? "indica la tasa de cambio (CUP por cada USD)."
    : lineType === "remittance" && (remitMode === "mlc" || remitMode === "classic") && !/^\d{16}$/.test(cardDigits)
      ? "el número de la tarjeta debe tener 16 dígitos."
    : lineType === "remittance" && (remitMode === "mlc" || remitMode === "classic") && !bank ? "elige el banco de la tarjeta."
    : travelLine && !serviceStart ? `indica la fecha de ${startLabel.toLowerCase()}.`
    : travelLine && serviceEnd && serviceEnd < serviceStart ? `la fecha de ${endLabel.toLowerCase()} no puede ser anterior a la de ${startLabel.toLowerCase()}.`
    : "");
  function addLines(...entries: Omit<Line, "id">[]) {
    if (!contact?.customer_id || !sameCustomer) return;
    if (lines.length + entries.length > 100) {
      setLineError("Puedes añadir hasta 100 conceptos por factura.");
      return;
    }
    const groupId = replacing?.groupId ?? (entries[0]?.kind === "shipment" ? crypto.randomUUID() : undefined);
    let replaced = false;
    const prepared: Line[] = entries.map(entry => {
      const line: Line = { ...entry, groupId, id: crypto.randomUUID() };
      if (line.kind !== "shipment") return line;
      // Cada envío va al viaje actual de su modalidad (o al que ya tenía, si sigue siendo compatible).
      const trip = defaultTripForMode(trips, shipmentMode(line), replacing?.tripId) || undefined;
      line.tripId = trip;
      line.serviceOn = replacing && trip === replacing.tripId && replacing.serviceOn ? replacing.serviceOn
        : trip ? tripArrivalDate(trips, trip) : undefined;
      if (replacing && !replaced) {
        // El primer envío sustituye al que se edita: conserva bulto, proveedor y descuentos.
        replaced = true;
        Object.assign(line, { replacesIndex: replacing.existingIndex ?? replacing.replacesIndex,
          providerId: replacing.providerId, providerName: replacing.providerName, gift: replacing.gift,
          discountFixedCents: replacing.discountFixedCents, discountBps: replacing.discountBps, giftDiscount: replacing.giftDiscount });
      }
      return line;
    });
    setCustomer({ id: contact.customer_id, name: contact.sender_name });
    setLines(current => {
      const at = replacing ? current.findIndex(item => item.id === replacing.id) : -1;
      return at === -1 ? [...current, ...prepared] : [...current.slice(0, at), ...prepared, ...current.slice(at + 1)];
    });
    setReplacing(null);
    setLineError("");
    setProducts([]);
    setCustoms([]);
    setShowCustomsCatalog(false);
    setRecipientId("");
    setUnits("1");
    setAmount("");
    setGuide("");
    setCargoType("general");
    setHbl("");
    setContents("");
    setBoxWeight("");
    setBoxWeights([""]);
    setVolumetricItems([]);
    setVolumetricBoxes([]);
    setServiceDetails({});
    setLocalPickup(true);
    resetServiceForm();
    setNotes("");
    setLineType("");
  }

  // Abre un envío (guardado o no) en el formulario, como al crearlo. Al guardar lo sustituye en su lugar.
  function editShipmentLine(line: Line) {
    closeCustomsEditor();
    setProducts([]);
    setVolumetricItems([]);
    setVolumetricBoxes([]);
    setServiceDetails({});
    resetServiceForm();
    setReplacing(line);
    setLineType("shipment");
    setRecipientId(line.recipientId ?? "");
    setServiceId(line.electronicsType ? electronicsPrefix + line.electronicsType : line.serviceId ?? "");
    setCargoType(line.cargoType === "durable" ? "durable" : "general");
    setGuide(line.guide ?? "");
    setHbl(line.hbl ?? "");
    setContents(line.contents ?? "");
    setNotes(line.electronicsType ? line.description.split(" · ").slice(1).join(" · ") : "");
    if (line.electronicsType) {
      setUnits("1");
      setBoxWeight(line.boxWeightLb ? String(line.boxWeightLb) : "");
      setAmount(String(line.unitPrice));
    } else if (line.unit === "lb") {
      setUnits(String(line.realWeightLb ?? line.units));
      setBoxWeight("");
      setBoxWeights([""]);
      setAmount("");
    } else {
      setUnits(String(line.units));
      setBoxWeight(line.boxWeightLb ? String(line.boxWeightLb) : "");
      setBoxWeights(Array.from({ length: Math.max(1, line.units) }, (_, index) => index === 0 && line.boxWeightLb ? String(line.boxWeightLb) : ""));
      setAmount("");
    }
    window.setTimeout(() => document.getElementById("luxury-invoice-concepts")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  }

  function selectDirectoryRecipient(recipient: FolioRecipient) {
    setRecipients(current => current.some(item => item.id === recipient.id) ? current : [...current, recipient]);
    setRecipientId(recipient.id);
  }

  function shipmentMode(line: Pick<Line, "serviceId" | "electronicsType" | "cargoType" | "recipientId">) {
    const country = recipients.find(item => item.id === line.recipientId)?.country_id
      ?? picker.countries.find(item => item.code === "CU")?.id;
    return folioShipmentMode(line, rates, country);
  }

  // Cada envío va en el viaje de su modalidad. Su fecha es la llegada estimada de ese viaje:
  // solo se reemplaza la que vino del viaje anterior o la que estaba vacía.
  function changeLineTrip(line: Line, nextTripId: string) {
    const previous = line.tripId ? tripArrivalDate(trips, line.tripId) : undefined;
    const next = nextTripId ? tripArrivalDate(trips, nextTripId) : undefined;
    updateLine(line.id, { tripId: nextTripId || undefined,
      ...(!line.serviceOn || line.serviceOn === previous ? { serviceOn: next ?? "" } : {}) });
  }

  function lineTripSelect(line: Line) {
    const mode = shipmentMode(line);
    const options = tripsForMode(trips, mode);
    const current = line.tripId ? trips.find(trip => trip.id === line.tripId) : undefined;
    const wrong = current && !tripAcceptsMode(current, mode);
    return <label className="mt-2 block max-w-md text-sm font-semibold">
      Viaje{mode ? ` · ${transportModeLabels[mode].toLowerCase()}` : ""}
      <select className={field} value={line.tripId ?? ""} aria-invalid={Boolean(wrong)}
        onChange={event => changeLineTrip(line, event.target.value)}>
        <option value="">Sin viaje asignado</option>
        {line.tripId && !options.some(trip => trip.id === line.tripId) && <option value={line.tripId}>
          {current ? `${current.trip_number} · ${current.name} (otra modalidad)` : "Viaje asignado (cerrado o no disponible)"}
        </option>}
        {options.map(trip => <option key={trip.id} value={trip.id}>{trip.trip_number} · {trip.name}</option>)}
      </select>
      {wrong && mode && <span role="alert" className="mt-1 block text-xs font-bold text-red-700">
        Este viaje es {transportModeLabels[current.transport_mode].toLowerCase()}: elige un viaje {transportModeLabels[mode].toLowerCase()}.
      </span>}
      {!options.length && <span className="mt-1 block text-xs font-normal text-slate-600">
        No hay viajes abiertos {mode ? `de modalidad ${transportModeLabels[mode].toLowerCase()}` : ""}. Créalo en Envíos → Viajes.
      </span>}
    </label>;
  }

  const recipientGeography = { countries: picker.countries, provinces: picker.provinces,
    municipalities: picker.municipalities, locations: picker.locations };

  // Al corregir un destinatario se actualiza su opción y las líneas ya agregadas para él.
  function recipientUpdated(updated: ShippingRecipient) {
    setRecipients(current => current.map(item => item.id === updated.id ? { ...item, ...updated } : item));
    // Su municipio pudo cambiar: se vuelve a consultar su delivery.
    setDeliveries(current => {
      const next = { ...current };
      delete next[updated.id];
      autoRef.current = { ...autoRef.current, deliveries: next };
      return next;
    });
    setRawLines(current => current.filter(line => !(line.kind === "delivery" && line.recipientId === updated.id && line.existingIndex === undefined)));
    const destination = [updated.name, updated.address].filter(Boolean).join(" · ");
    setLines(current => current.map(line => line.recipientId === updated.id && line.existingIndex === undefined
      ? { ...line, destination } : line));
    toast.success(`Destinatario ${updated.name} actualizado.`);
  }

  function applyContact(selection: CustomerSelection, customerRecipients: ShippingRecipient[]) {
    setContact(selection);
    setRecipients(customerRecipients);
    setRecipientId(selection.recipient_id || "");
  }

  async function deleteTestInvoice(invoice: Folio) {
    if (savingRef.current || !window.confirm("¿Borrar esta factura de prueba?")) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const { error: cause } = await supabase.rpc("delete_wf_test_folio", { p_store: picker.storeId, p_id: invoice.id });
      if (cause) throw new Error(cause.message);
      toast.success(`Factura de prueba #${folioLabel(invoice.folio)} borrada.`);
      setSaved(null);
      setFilters(current => ({ ...current, scope: "test" }));
      await loadHistory(0, { ...appliedFilters, scope: "test" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo borrar la factura de prueba.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <div className="space-y-5">
    <AdminPageHeader className="!mb-0 print:hidden" eyebrow="Facturación" title={history && !saved ? "Facturas con folio" : wf ? "Facturación" : "Facturas con folio"}
      actions={<>
      {(saved || history) && <button type="button" className={history && !saved ? "inline-flex min-h-11 items-center rounded-xl bg-amber-800 px-4 text-sm font-bold text-white hover:bg-amber-900" : adminHeaderButton} onClick={() => { setSaved(null); setHistory(null); setError(""); }}>
        <span className="inline-flex items-center gap-2"><Plus size={18} aria-hidden="true" />{editing || lines.length ? "Volver a la factura en curso" : "Nueva factura"}</span>
      </button>}
      {(!history || saved) && <button type="button" className={adminHeaderButton} disabled={saving || loadingHistory} onClick={() => void loadHistory(history ? page : 0, appliedFilters)}>Historial de folios</button>}
      </>} />
    {wf && !saved && !history && !editing && <label className="flex items-center gap-2 text-sm font-bold print:hidden">
      <input type="checkbox" checked={testMode} disabled={saving} onChange={event => {
        request.current = null;
        setTestMode(event.target.checked);
        setPayments([]);
        setError("");
      }} />
      Modo de prueba
      {testMode && <span className="font-normal">Guarda ejemplos en Historial → De prueba, con la fecha de hoy y sin pagos.</span>}
    </label>}
    <div className="print:hidden">
      {settingsError && <p role="alert" className="text-sm text-red-700">{settingsError}</p>}
      {folioSettings?.canManage && !saved && !history && !editing && <FolioServicesSettings
        storeId={picker.storeId} settings={folioSettings} onUpdate={loadSettings} />}
      {folioSettings && !saved && !editing && <LuxuryFolioControls storeId={picker.storeId}
        settings={folioSettings} onSettings={setFolioSettings} methods={methods} />}
      {providerRulesError && !saved && !history && <p role="alert" className="text-sm text-red-700">{providerRulesError}</p>}
    </div>
    {error && (saved || history) && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
    {saved ? <>
      <FolioOverview key={saved.id} storeId={picker.storeId} invoice={{ ...saved, ...brand }}
        agencyName={agencyName || (brand.agency ? "WF Cargo" : "Luxury Travel Point")} publicOrigin={publicOrigin}
        providerEnabled={!isChildAgency && brand.agency === "wf-cago"}
        onBack={() => { setSaved(null); setError(""); }}
        aside={<>
          <div id="folio-cobro" className="scroll-mt-4">
            {folioSettings && <LuxuryFolioControls key={saved.id} storeId={picker.storeId} settings={folioSettings}
              invoice={saved} initialStatusAction={quickStatusAction} methods={methods} onSettings={setFolioSettings} onUpdate={setSaved}
              onEdit={!editing && !lines.length ? startEdit : undefined} />}
          </div>
          <div id="folio-documento" className="scroll-mt-4">
            <LuxuryFolioDocumentActions key={saved.id} storeId={picker.storeId} invoice={{ ...saved, ...brand }} onUpdate={setSaved}
              agencyName={agencyName} publicOrigin={publicOrigin} standard={wf}
              canEdit={Boolean(folioSettings && !saved.is_test && !saved.cancelled_at && !folioIsClosed(saved, folioSettings))} />
          </div>
          {!isChildAgency && saved.lines.some(line => line.providerName) && <section className={card + " print:hidden"} aria-label="Proveedores registrados">
            <h2 className="font-black">Proveedores registrados</h2>
            <ul className="space-y-1 text-sm">
              {saved.lines.map((line, index) => line.providerName && <li key={index}>{line.description} · <strong>{line.providerName}</strong></li>)}
            </ul>
          </section>}
          {folioSettings?.canManage && !saved.is_test && <LuxuryFolioSupplierCosts key={saved.id} storeId={picker.storeId} invoice={saved}
            canEditCost={!saved.cancelled_at && !folioIsClosed(saved, folioSettings)} />}
          {wf && !isChildAgency && saved.is_test && <section className={card + " print:hidden"}>
            <h2 className="font-black">Costos y margen de prueba</h2>
            {saved.lines.filter(line => line.kind === "shipment").map((line, index) =>
              <p key={index}>{line.description} · {line.providerName || "Sin proveedor"} · {line.testSupplierCostCents == null
                ? "Costo pendiente de registrar"
                : `Costo ${currency.format(line.testSupplierCostCents / 100)} · Margen ${currency.format(((line.cents ?? 0) - line.testSupplierCostCents) / 100)}`}</p>)}
            {folioSettings?.canManage && <button type="button" className={button} disabled={saving}
              onClick={() => void deleteTestInvoice(saved)}>Borrar factura de prueba</button>}
          </section>}
        </>} />
      <h2 className="pt-2 text-sm font-black uppercase tracking-wider text-slate-400 print:hidden">Vista de la factura impresa</h2>
      <CompactInvoice invoice={{ ...saved, ...brand }} />
    </> : history ? <section className="space-y-5" aria-label="Historial de folios">
      <form className="grid grid-cols-2 items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:grid-cols-4"
        onSubmit={event => { event.preventDefault(); void loadHistory(0, filters); }}>
        <label className="col-span-2 min-w-0 text-sm font-bold text-slate-700">
          Folio o cliente
          <span className="relative mt-1 block">
            <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-amber-800" />
            <input type="search" className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3" value={filters.search} maxLength={100}
              onChange={event => setFilters(current => ({ ...current, search: event.target.value }))}
              placeholder="Buscar por folio o cliente" />
          </span>
        </label>
        <label className="text-sm font-bold text-slate-700">Desde
          <input type="date" className={field} value={filters.from} max={filters.to || undefined}
            onChange={event => setFilters(current => ({ ...current, from: event.target.value }))} />
        </label>
        <label className="text-sm font-bold text-slate-700">Hasta
          <input type="date" className={field} value={filters.to} min={filters.from || undefined}
            onChange={event => setFilters(current => ({ ...current, to: event.target.value }))} />
        </label>
        <label className="text-sm font-bold text-slate-700">Proveedor
          <select className={field} value={filters.providerId || ""} onChange={event => setFilters(current => ({ ...current, providerId: event.target.value }))}>
            <option value="">Todos</option>{providers.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold text-slate-700">Forma de pago
          <select className={field} value={filters.methodId || ""} onChange={event => setFilters(current => ({ ...current, methodId: event.target.value }))}>
            <option value="">Todas</option>{methods.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold text-slate-700">Tipo de servicio
          <select className={field} value={filters.serviceKind || ""} onChange={event => setFilters(current => ({ ...current, serviceKind: event.target.value }))}>
            <option value="">Todos</option>
            {historyServiceChoices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold text-slate-700">Estado de pago
          <select className={field} value={filters.paymentStatus || ""} onChange={event => setFilters(current => ({ ...current, paymentStatus: event.target.value }))}>
            <option value="">Todos</option>
            {Object.entries(paymentStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold text-slate-700">Tipo de folio
          <select className={field} value={filters.scope ?? "operational"} onChange={event => {
            const scope = event.target.value;
            setFilters(current => ({ ...current, scope: scope === "test" || scope === "all" ? scope : undefined }));
          }}>
            <option value="operational">Operativos</option><option value="test">De prueba</option><option value="all">Todos</option>
          </select>
        </label>
        <div className="col-span-2 flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3 lg:col-span-4">
          <button type="button" disabled={loadingHistory || (!Object.values(filters).some(Boolean) && !Object.values(appliedFilters).some(Boolean))}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            onClick={() => { setFilters(emptyFilters); void loadHistory(0); }}>Limpiar</button>
          <button type="submit" disabled={loadingHistory} className="rounded-xl bg-amber-800 px-4 py-2.5 font-bold text-white hover:bg-amber-900 disabled:opacity-50">Filtrar</button>
        </div>
      </form>
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm" aria-busy={loadingHistory}>
        <div className="overflow-x-auto rounded-t-2xl focus-visible:outline-2 focus-visible:outline-blue-700" role="region" aria-label="Lista de facturas" tabIndex={0}>
          <table className="w-full min-w-[65rem] text-left text-sm">
            <caption className="sr-only">Facturas con folio</caption>
            <thead className="border-b border-slate-200 bg-slate-50 text-[#061b3a]"><tr>
              <th scope="col" className="px-4 py-4">Folio</th>
              <th scope="col" className="px-4 py-4">Cliente</th>
              <th scope="col" className="px-3 py-4">Emisión</th>
              <th scope="col" className="px-3 py-4">Servicio y conceptos</th>
              <th scope="col" className="px-3 py-4">Proveedor</th>
              <th scope="col" className="px-3 py-4">Forma de pago</th>
              <th scope="col" className="whitespace-nowrap px-3 py-4 text-right">Total (USD)</th>
              <th scope="col" className="px-3 py-4 text-right">Pagado</th>
              <th scope="col" className="px-3 py-4 text-right">Saldo registrado</th>
              <th scope="col" className="px-4 py-4 text-right">Acciones</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-200">
              {history.map(invoice => {
                const paid = invoice.paid_cents ?? 0;
                const badge = paymentBadges[invoice.cancelled_at ? "cancelled" : invoice.payment_status ?? "unrecorded"];
                const canChange = folioSettings && !invoice.is_test && !invoice.cancelled_at;
                const closed = canChange ? folioIsClosed(invoice, folioSettings) : false;
                const canEdit = canChange && !closed && !editing && !lines.length;
                const canManage = canChange && folioSettings.canManage;
                const folio = folioLabel(invoice.folio);
                const menuId = `folio-actions-${invoice.id}`;

                return <tr key={invoice.id} className="hover:bg-slate-50/80 focus-within:bg-slate-50/80">
                  <th scope="row" className="px-4 py-4 font-black tabular-nums text-[#061b3a]">
                    #{folio}
                    {invoice.is_test && <span className="block text-xs font-semibold text-slate-600">De prueba</span>}
                  </th>
                  <td className="min-w-36 break-words px-4 py-4 font-semibold text-slate-900">{invoice.customer_name}</td>
                  <td className="whitespace-nowrap px-3 py-4 text-slate-600">{folioPaymentDate(invoice.issued_on)}</td>
                  <td className="px-3 py-4"><HistoryValues values={invoice.lines.map(line => line.description)}
                    serviceLabels={invoice.lines.filter(line => line.kind === "shipment").map(line => line.description)} /></td>
                  <td className="px-3 py-4"><HistoryValues values={invoice.lines.map(line => line.providerName)} /></td>
                  <td className="px-3 py-4"><HistoryValues preserveRepeated values={(invoice.payments ?? []).map(payment =>
                    payment.methodName + " · " + currency.format(payment.cents / 100))} /></td>
                  <td className="whitespace-nowrap px-3 py-4 text-right tabular-nums">{currency.format(invoice.total_cents / 100)}</td>
                  <td className="whitespace-nowrap px-3 py-4 text-right tabular-nums">{invoice.payment_control ? currency.format(paid / 100) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-4 text-right">
                    <div className="font-black tabular-nums text-[#061b3a]">
                      {invoice.payment_control && !invoice.cancelled_at ? currency.format((invoice.total_cents - paid) / 100) : "—"}
                    </div>
                    <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-bold ${badge.tone}`}>{badge.label}</span>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex justify-end gap-1.5">
                      <button type="button" className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-bold text-[#061b3a] hover:bg-slate-100"
                        onClick={() => { setQuickStatusAction(null); setSaved(invoice); }} aria-label={`Ver folio ${folio}`}>Ver</button>
                      {(canEdit || canManage) && <>
                        <button type="button" className="rounded-lg border border-slate-300 bg-white p-2 text-[#061b3a] hover:bg-slate-100"
                          popoverTarget={menuId} aria-label={`Más acciones del folio ${folio}`}><Ellipsis size={18} aria-hidden="true" /></button>
                        <div id={menuId} popover="auto" role="group" aria-label={`Acciones del folio ${folio}`}
                          className="w-max rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg supports-[position-area:block-end]:m-0 [position-area:block-end_span-inline-start] [position-try-fallbacks:flip-block]">
                          {canEdit && <button type="button" className="block w-full rounded-lg px-3 py-2.5 text-left font-semibold hover:bg-slate-100"
                            onClick={() => startEdit(invoice)}>Editar</button>}
                          {canManage && <button type="button" className={`block w-full rounded-lg px-3 py-2.5 text-left font-semibold hover:bg-slate-100 ${closed ? "" : "text-red-800"}`}
                            onClick={() => { setQuickStatusAction(closed ? "reopened" : "cancelled"); setSaved(invoice); }}>
                            {closed ? "Reabrir factura" : "Cancelar factura"}
                          </button>}
                        </div>
                      </>}
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        {loadingHistory && <SkeletonRows rows={6} label="Cargando historial…" className="m-4 border-0" />}
        {!loadingHistory && !error && !history.length && (Object.values(appliedFilters).some(Boolean)
          ? <EmptyState icon={FileSearch} className="m-4" title="Ninguna factura coincide" description="Prueba con otra búsqueda o cambia el rango de fechas."
              action={<button type="button" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50" onClick={() => { setFilters(emptyFilters); void loadHistory(0); }}>Quitar filtros</button>} />
          : <EmptyState icon={FileText} className="m-4" title="Todavía no hay facturas" description="Las facturas que guardes aparecerán aquí, con su saldo y su estado."
              action={<button type="button" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50" onClick={() => { setSaved(null); setHistory(null); setError(""); }}>Crear la primera factura</button>} />)}
        {history.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3">
          <span className="text-sm text-slate-600">{page * historyPageSize + 1}–{page * historyPageSize + history.length} · Página {page + 1}</span>
          <div className="flex flex-wrap gap-2">
            {page > 0 && <button type="button" className={button} disabled={loadingHistory} onClick={() => void loadHistory(page - 1, appliedFilters)}>Anterior</button>}
            {hasMore && <button type="button" className={button} disabled={loadingHistory} onClick={() => void loadHistory(page + 1, appliedFilters)}>Siguiente</button>}
          </div>
        </div>}
      </div>
    </section> : <fieldset disabled={saving} className="space-y-5">
    {editing ? <div className={card}>
      <p className="font-bold">Editar folio {folioLabel(editing.folio)} · {editing.customer_name}</p>
      <p className="text-sm text-slate-600">Mientras el folio esté abierto puedes cambiarlo todo como en una factura nueva: cliente, conceptos,
        y en cada envío su viaje, modalidad, destinatario y peso («Editar envío»). El bulto conserva su número y etiqueta.</p>
      <button type="button" className="rounded-lg border px-3 py-2" onClick={() => { clearDraft(); setSaved(editing); setError(""); }}>Salir de la edición</button>
    </div> : !testMode && <div className={card}>
      <label className="block max-w-xs text-sm font-bold">Número de folio
        <input className={field} type="text" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={folioNumber}
          placeholder={folioSettings?.nextNumber ? String(folioSettings.nextNumber) : "Sin configurar"}
          onChange={event => setFolioNumber(event.target.value.replace(/[^0-9]/g, ""))} />
      </label>
      <p className="text-sm text-slate-600">{folioSettings?.nextNumber
        ? "Deja el campo vacío para usar el siguiente consecutivo o escribe el número para esta factura."
        : "Un administrador debe configurar el próximo folio antes de emitir."}</p>
    </div>}
    {!testMode && <>
    <div className={card}>
      <label className="block max-w-xs text-sm font-bold">Fecha de emisión
        <input className={field} type="date" value={issuedOn || easternToday()} max={easternToday()} required
          readOnly={!folioSettings?.canManage} onChange={event => setIssuedOn(event.target.value)} />
      </label>
      <p className="text-sm text-slate-600">{editing
        ? `Registro en Perla · ${dateFormat.format(new Date(editing.created_at))}`
        : "Usa la fecha de la factura original si estás cargando un folio atrasado."}</p>
    </div>
    <div className={card}>
      <label className="block max-w-xs text-sm font-bold">Fecha límite de pago del cliente (opcional)
        <input className={field} type="date" min={issuedOn || easternToday()} value={customerDueOn}
          onChange={event => setCustomerDueOn(event.target.value)} />
      </label>
      <p className="text-sm text-slate-600">Puedes programarla para una fecha posterior. Los saldos pendientes se muestran en Finanzas.</p>
    </div>
    </>}
    <div id="luxury-invoice-customer" className="scroll-mt-24"><CustomerRecipientPicker {...picker} key={editing?.id ?? "nueva"}
      initialCustomerId={editing?.customer_id} inlineRecipientSelection onApply={applyContact}
      onCustomerUpdated={updated => {
        setContact(current => current?.customer_id === updated.id ? { ...current, sender_name: updated.name, sender_phone: updated.phone } : current);
        setCustomer(current => current?.id === updated.id ? { ...current, name: updated.name } : current);
        toast.success(`Cliente ${updated.customer_code} actualizado.`);
      }} /></div>
    {customer && !sameCustomer && contact?.customer_id && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
      <p className="min-w-0 flex-1">El cliente de esta factura es {customer.name}. ¿Quieres cambiarlo por {contact.sender_name}? Los conceptos se conservan.</p>
      <button type="button" className="rounded-lg border border-amber-400 bg-white px-3 py-2 font-bold"
        onClick={() => setCustomer({ id: contact.customer_id!, name: contact.sender_name })}>Usar a {contact.sender_name}</button>
    </div>}
    <section id="luxury-invoice-concepts" className={`${card} scroll-mt-24`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black text-slate-950">{replacing ? "Editar envío" : "Agregar a la factura"}</h2>
        {lineType && <button type="button" className="rounded-lg border px-3 py-2 text-sm font-bold" onClick={() => { setReplacing(null); setLineType(""); setProducts([]); setCustoms([]); setShowCustomsCatalog(false); setLineError(""); }}>Cerrar</button>}
      </div>
      {conceptBlocker && <p role="status" className="text-sm font-bold text-amber-800">Para agregar conceptos: {conceptBlocker}</p>}
      <div className="flex flex-wrap gap-2">
        {lineChoices.filter(([type]) => type !== "discount" && !folioSettings?.disabledServices?.includes(type)).map(([type, label]) => (
          <button key={type} type="button" disabled={Boolean(conceptBlocker)}
            aria-pressed={lineType === type} onClick={() => { if (type !== lineType) { setReplacing(null); setProducts([]); setCustoms([]); setShowCustomsCatalog(false); setLineError(""); setServiceDetails({}); setLocalPickup(true); resetServiceForm(); setAmount(""); setNotes(""); setLineType(type); } }}
            className={`rounded-xl border px-4 py-2.5 text-sm font-bold disabled:opacity-40 ${lineType === type ? "border-blue-700 bg-blue-50 text-blue-900" : "border-slate-300 text-slate-700"}`}>
            + {label}
          </button>
        ))}
      </div>
      {lineType === "shipment" && <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        {replacing && <p className="rounded-xl bg-blue-50 p-3 text-sm text-blue-900 sm:col-span-2">
          Editando «{replacing.description}». Cambia lo que necesites y pulsa «Guardar cambios del envío»; con «Cerrar» queda como estaba.
        </p>}
        <LuxuryFolioRecipientSelect key={contact?.customer_id} storeId={picker.storeId} label={wf ? "Destinatario de este envío" : "Destinatario de este envío (opcional)"}
          recipients={recipients} value={recipientId} onSelect={setRecipientId} onAdd={selectDirectoryRecipient} customerId={contact?.customer_id} geography={recipientGeography} onUpdated={recipientUpdated} />
        <label className="block text-sm font-bold">Modalidad
          <select className={field} value={serviceId} onChange={event => { setServiceId(event.target.value); setUnits(wf && availableServices.find(item => item.id === event.target.value)?.billing_mode === "per_lb" ? "" : "1"); setCargoType("general"); setBoxWeight(""); setBoxWeights([""]); setAmount(""); setNotes(""); }}>
            <option value="">Selecciona una modalidad</option>
            {availableServices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            {!wf && <optgroup label="Teléfonos, tablets y laptops (aéreo, van aparte)">
              {(Object.keys(electronicsLabels) as ElectronicsType[]).map(type => <option key={type} value={electronicsPrefix + type}>{electronicsLabels[type]}</option>)}
            </optgroup>}
          </select>
        </label>
        {service && <label className="block text-sm font-bold">{fixed ? (wf ? "Cantidad" : "Cantidad de cajas") : usesCustomsWeight ? "Peso restante del paquete (lb)" : "Peso en libras"}
          <input className={field} type="number" min={fixed ? "1" : "0.01"} max={luxuryBoxes ? "20" : undefined} step={fixed ? "1" : "0.01"}
            value={units} onChange={event => {
              setUnits(event.target.value);
              const count = Number(event.target.value);
              if (luxuryBoxes && Number.isInteger(count) && count >= 1 && count <= 20)
                setBoxWeights(current => Array.from({ length: count }, (_, index) => current[index] ?? ""));
            }} />
        </label>}
        {electronicsType && <>
          <p className="text-sm text-slate-700 sm:col-span-2">
            Cada {electronicsLabels[electronicsType].toLowerCase()} viaja como bulto independiente por avión, sin mezclarse con otra carga.
          </p>
          <label className="block text-sm font-bold">Peso del equipo (lb)
            <input className={field} type="number" min="0.01" max="200" step="0.01" value={boxWeight} onChange={event => setBoxWeight(event.target.value)} />
          </label>
          <label className="block text-sm font-bold">Tarifa arancelaria (USD)
            <input className={field} type="number" min="0.01" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} />
          </label>
          <label className="block text-sm font-bold sm:col-span-2">Marca o modelo (opcional)
            <input className={field} maxLength={80} value={notes} onChange={event => setNotes(event.target.value)} />
          </label>
        </>}
        {offerAllowsDurable && <label className="block text-sm font-bold">Tipo de carga
          <select className={field} value={cargoType} onChange={event => setCargoType(event.target.value === "durable" ? "durable" : "general")}>
            <option value="general">Aseo, alimentos, medicinas o miscelánea</option><option value="durable">Duradero</option>
          </select>
        </label>}
        {isOffer && <div className="text-sm sm:col-span-2" aria-live="polite">
          <p>{offerAllowsDurable ? "Aseo, comida, medicina, miscelánea y duraderos." : "Aseo, comida, medicina y miscelánea."}</p>
          {rate?.luxury_offer_lb != null && <p>Primeras {rate.luxury_offer_lb} lb por bulto a tarifa de oferta. Las libras adicionales se cobran a tarifa regular. Peso de referencia por bulto: hasta {rate.maximum_weight_lb} lb.</p>}
          {offer ? <LinePriceDetail line={{ ...offer, units: quantity, unitPrice: offer.regularRate, returningOffer: true }} />
            : <p className="text-red-700">{!rate ? "Configura una tarifa para el destino del envío."
              : !regularRate ? "Configura la tarifa regular que corresponde a esta oferta."
              : "Indica un peso válido con hasta dos decimales."}</p>}
        </div>}
        {luxuryBoxes && <fieldset className="grid gap-2 sm:col-span-2 sm:grid-cols-3">
          <legend className="text-sm font-bold">Peso real de cada caja (lb, obligatorio)</legend>
          {boxWeights.map((value, index) => <label key={index} className="block text-sm">Caja {index + 1}
            <input className={field} type="number" min="0.01" step="0.01" required value={value}
              onChange={event => { const next = event.target.value; setBoxWeights(current => current.map((item, i) => i === index ? next : item)); }} />
          </label>)}
          {!validBoxWeights && <p className="text-sm text-slate-600 sm:col-span-3">Indica el peso de todas las cajas: la factura del proveedor suma el peso de las cajas doradas.</p>}
        </fieldset>}
        {airPerLb && <details className="space-y-3 rounded-xl border border-slate-200 p-4 sm:col-span-2" open={volumetricApplies || undefined}>
          <summary className="cursor-pointer font-bold">Peso volumétrico (solo aéreo)</summary>
          <p className="text-sm text-slate-600">Por avión se cobra el mayor entre el peso real y el volumétrico. Agrega los artículos voluminosos
            (por ejemplo, un TV) o mide la caja en pulgadas (largo × ancho × alto ÷ 166).</p>
          {volumetricItems.map(row => <div key={row.key} className="flex flex-wrap items-end gap-2">
            <label className="block min-w-48 flex-1 text-sm font-semibold">Artículo
              <select className={field} value={row.itemId} onChange={event => setVolumetricItems(current =>
                current.map(item => item.key === row.key ? { ...item, itemId: event.target.value } : item))}>
                <option value="">Seleccionar</option>
                {volumetricCatalog.map(item => <option key={item.id} value={item.id}>{item.name} · {item.weight_lb} lb</option>)}
              </select>
            </label>
            <label className="block w-24 text-sm font-semibold">Cantidad
              <input className={field} type="number" min="1" step="1" value={row.qty} onChange={event => setVolumetricItems(current =>
                current.map(item => item.key === row.key ? { ...item, qty: event.target.value } : item))} />
            </label>
            <button type="button" className={button} onClick={() => setVolumetricItems(current => current.filter(item => item.key !== row.key))}>Quitar</button>
          </div>)}
          {volumetricBoxes.map(row => <div key={row.key} className="flex flex-wrap items-end gap-2">
            {(["l", "w", "h"] as const).map(side => <label key={side} className="block w-24 text-sm font-semibold">
              {side === "l" ? "Largo (in)" : side === "w" ? "Ancho (in)" : "Alto (in)"}
              <input className={field} type="number" min="1" step="0.5" value={row[side]} onChange={event => setVolumetricBoxes(current =>
                current.map(item => item.key === row.key ? { ...item, [side]: event.target.value } : item))} />
            </label>)}
            <label className="block w-24 text-sm font-semibold">Cajas
              <input className={field} type="number" min="1" step="1" value={row.qty} onChange={event => setVolumetricBoxes(current =>
                current.map(item => item.key === row.key ? { ...item, qty: event.target.value } : item))} />
            </label>
            <button type="button" className={button} onClick={() => setVolumetricBoxes(current => current.filter(item => item.key !== row.key))}>Quitar</button>
          </div>)}
          <div className="flex flex-wrap gap-2">
            {volumetricCatalog.length > 0 && <button type="button" className={button}
              onClick={() => setVolumetricItems(current => [...current, { key: crypto.randomUUID(), itemId: "", qty: "1" }])}>+ Artículo del catálogo</button>}
            <button type="button" className={button}
              onClick={() => setVolumetricBoxes(current => [...current, { key: crypto.randomUUID(), l: "", w: "", h: "", qty: "1" }])}>+ Caja por medidas</button>
          </div>
          {!volumetricCatalog.length && <p className="text-sm text-slate-600">Tu agencia aún no tiene artículos en el catálogo: un administrador los agrega en Facturación → Cargos automáticos.</p>}
          {volumetricApplies && <p className="text-sm font-bold" aria-live="polite">
            Peso real {realQuantity || 0} lb · volumétrico {volumetricLb} lb → se cobran {quantity} lb.
          </p>}
        </details>}
        <label className="block text-sm font-bold">Número de guía (opcional)
          <input className={field} value={guide} maxLength={80} onChange={event => setGuide(event.target.value)} />
        </label>
        <label className="block text-sm font-bold">HBL (opcional)
          <input className={field} value={hbl} maxLength={80} onChange={event => setHbl(event.target.value)} />
        </label>
        {!electronicsType && <label className="block text-sm font-bold sm:col-span-2">Contenido del paquete (opcional)
          <textarea className={field} rows={2} maxLength={1000} value={contents}
            placeholder="Ej.: ropa, 3 pomos de aceite, juguetes…" onChange={event => setContents(event.target.value)} />
        </label>}
        {service && !isOffer && <p className="text-sm text-slate-600">
          {Number.isFinite(price) ? currency.format(price) + (fixed ? (wf ? " por unidad" : " por caja") : " por libra")
            : "Configura una tarifa para el destino del envío."}
        </p>}
        {!electronicsType && !folioSettings?.disabledServices?.includes("product") && <details className="space-y-3 rounded-xl border p-4 sm:col-span-2" open={products.length > 0 || undefined}>
          <summary className="cursor-pointer font-bold">Productos de la tienda física en este envío</summary>
          <PhysicalProductsEditor storeId={picker.storeId} tracksStock luxuryStock value={products} onChange={setProducts}
            onUseWeight={fixed ? undefined : weight => setUnits(String(weight))} />
        </details>}
        {!electronicsType && customsEditor}
        {usesCustomsWeight && <p className="text-sm sm:col-span-2" aria-live="polite">
          Escribe en el peso restante solo las libras que aún no incluiste en los artículos con arancel.
          {validQuantity && Number.isFinite(price) && <> Peso facturable: {quantity} lb · Flete {currency.format(Math.round(quantity * price * 100) / 100)}.</>}
          {!validCustomsWeight && " Revisa el peso de los artículos: admite hasta dos decimales."}
        </p>}
        {electronicsType ? <button type="button" className={button} disabled={Boolean(deviceBlocker) || !validDevice}
          onClick={() => {
            const destination = recipient ? [recipient.name, recipient.address].filter(Boolean).join(" · ") : undefined;
            addLines({ kind: "shipment", electronicsType, recipientId: recipient?.id, destination,
              notes: notes.trim(),
              description: [electronicsLabels[electronicsType].toUpperCase(), notes.trim()].filter(Boolean).join(" · "),
              units: 1, unit: "unidad", unitPrice: Number(amount), cargoType: "electronics",
              boxWeightLb: Number(boxWeight), guide: guide.trim(), hbl: hbl.trim() });
          }}>{replacing ? "Guardar cambios del envío" : `Agregar ${electronicsLabels[electronicsType].toLowerCase()}`}</button>
        : <button type="button" className={button}
          disabled={Boolean(shipmentBlocker)}
          onClick={() => {
            if (!service) return;
            try {
              const destination = recipient ? [recipient.name, recipient.address].filter(Boolean).join(" · ") : undefined;
              const shipment: Omit<Line, "id"> = { kind: "shipment", recipientId: recipient?.id, serviceId: service.id,
                description: service.name,
                destination, quotedRateId: wf ? rate?.id : undefined, units: quantity, unit: fixed ? (wf ? "unidad" : "caja") : "lb", unitPrice: offer?.regularRate ?? price,
                cargoType: durable ? "durable" : offerAllowsDurable ? cargoType : fixed ? undefined : "general",
                guide: guide.trim(), hbl: hbl.trim(), contents: contents.trim() || undefined,
                boxWeightLb: fixed && boxWeight ? Number(boxWeight) : undefined,
                ...(volumetricApplies ? { realWeightLb: realQuantity, volumetricLb,
                  volumetricNote: volumetricParts.map(part => `${part.label} = ${part.lb} lb`).join(" · ").slice(0, 300) } : {}),
                ...(offer ? { ...offer, returningOffer: true } : {}) };
              // Luxury: una línea por caja dorada, cada una con su peso real.
              const shipments = luxuryBoxes
                ? boxWeights.map(weight => ({ ...shipment, units: 1, boxWeightLb: Number(weight) }))
                : [shipment];
              addLines(...shipments,
              ...(folioSettings?.disabledServices?.includes("product") ? [] : productLines(destination, recipient?.id)), ...normalizeCustomsCharges(customs, { allowZero: true }).map((charge, index) => ({
                kind: "customs" as const, recipientId: recipient?.id, destination, notes: charge.description,
                customsCatalog: customs[index].customsCatalog,
                description: customsLineDescription(charge.description), units: 1, unit: "cargo", unitPrice: charge.amount,
              })));
            } catch (cause) {
              setLineError(cause instanceof Error ? cause.message : "Revisa los cargos aduanales.");
            }
          }}>{replacing ? "Guardar cambios del envío" : "Agregar envío"}</button>}
        {(electronicsType ? deviceBlocker : shipmentBlocker) && <p role="status" className="self-center text-sm font-bold text-amber-800 sm:col-span-2">
          Para agregar: {electronicsType ? deviceBlocker : shipmentBlocker}
        </p>}
      </div>}
      {lineType === "product" && <div className="space-y-4 border-t pt-4">
        <PhysicalProductsEditor storeId={picker.storeId} tracksStock luxuryStock value={products} onChange={setProducts} />
        <button type="button" className={button} disabled={Boolean(productsBlocker)}
          onClick={() => addLines(...productLines())}>Agregar productos</button>
        {productsBlocker && <p role="status" className="text-sm font-bold text-amber-800">Para agregar: {productsBlocker}</p>}
      </div>}
      {lineType && lineType !== "shipment" && lineType !== "product" && <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        {lineType === "remittance" && <LuxuryFolioRecipientSelect key={contact?.customer_id} storeId={picker.storeId}
          label="Destinatario de la remesa (opcional)" recipients={recipients} value={recipientId}
          onSelect={setRecipientId} onAdd={selectDirectoryRecipient} customerId={contact?.customer_id} geography={recipientGeography} onUpdated={recipientUpdated} />}
        {!wf && lineType === "pickup" && <label className="block text-sm font-bold">Zona de recogida
          <select className={field} value={localPickup ? "local" : "outside"} onChange={event => setLocalPickup(event.target.value === "local")}>
            <option value="local">Lehigh Acres</option><option value="outside">Otra zona</option>
          </select>
        </label>}
        <label className="block text-sm font-bold">{lineType === "remittance" && !wf ? "Importe de la remesa (USD)" : "Importe a facturar (USD)"}
          <input className={field} type="number" min={freePickup ? "0" : "0.01"} step="0.01" value={freePickup ? "0.00" : amount}
            disabled={freePickup} onChange={event => setAmount(event.target.value)} />
        </label>
        {structuredService?.fields.filter(label => !(travelLine && label === "Fechas") && !customServiceFields.has(label)).map(label => <label key={label} className="block text-sm font-bold">{label}
          <input className={field} value={serviceDetails[label] ?? ""} maxLength={160}
            onChange={event => setServiceDetails(current => ({ ...current, [label]: event.target.value }))} />
        </label>)}
        {travelLine && <>
          {flightLine && <label className="block text-sm font-bold">Tipo de viaje
            <select className={field} value={tripType} onChange={event => {
              const next = event.target.value as (typeof flightTripTypes)[number];
              setTripType(next);
              if (next === "Solo ida") setServiceEnd("");
            }}>
              {flightTripTypes.map(option => <option key={option}>{option === "Solo ida" ? "Solo ida (OW)" : "Ida y vuelta (RT)"}</option>)}
            </select>
          </label>}
          <label className="block text-sm font-bold">{startLabel}
            <input className={field} type="date" required value={serviceStart} onChange={event => setServiceStart(event.target.value)} />
          </label>
          {!oneWay && <label className="block text-sm font-bold">{endLabel} (opcional)
            <input className={field} type="date" min={serviceStart || undefined} value={serviceEnd} onChange={event => setServiceEnd(event.target.value)} />
          </label>}
          {flightLine && <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3 sm:col-span-2">
            <legend className="px-1 text-sm font-bold">Equipaje incluido en el boleto</legend>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={baggage.personal}
                onChange={event => setBaggage(current => ({ ...current, personal: event.target.checked }))} />Artículo personal</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={baggage.carryOn}
                onChange={event => setBaggage(current => ({ ...current, carryOn: event.target.checked }))} />Carry-on</label>
              <label className="flex items-center gap-2">Maletas facturadas
                <input className="w-20 rounded-lg border border-slate-300 px-2 py-1" type="number" min="0" max="9" step="1" value={baggage.checked}
                  onChange={event => setBaggage(current => ({ ...current, checked: Math.max(0, Math.min(9, Math.trunc(Number(event.target.value) || 0))) }))} />
              </label>
            </div>
          </fieldset>}
          <p className="text-sm text-slate-600 sm:col-span-2">El servicio cuenta en los ingresos del mes de {startLabel.toLowerCase()} y aparece en la Agenda de servicios de ese día.</p>
        </>}
        {lineType === "remittance" && <>
          <label className="block text-sm font-bold">Modalidad de entrega
            <select className={field} value={remitMode} onChange={event => setRemitMode(event.target.value as RemittanceDeliveryMode)}>
              {(Object.keys(remittanceDeliveryLabels) as RemittanceDeliveryMode[]).map(mode => <option key={mode} value={mode}>{remittanceDeliveryLabels[mode]}</option>)}
            </select>
          </label>
          {remitMode === "cup" && <label className="block text-sm font-bold">Tasa de cambio (CUP por cada USD)
            <input className={field} type="number" min="0.0001" step="0.0001" value={cupRate} onChange={event => setCupRate(event.target.value)} />
            {validRemittance && validCupRate && <span className="mt-1 block font-normal text-slate-700" aria-live="polite">
              A entregar: {new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.round(principal * Number(cupRate)) / 100)} CUP
            </span>}
          </label>}
          {(remitMode === "mlc" || remitMode === "classic") && <>
            <label className="block text-sm font-bold">Número de la tarjeta
              <input className={field} inputMode="numeric" autoComplete="off" maxLength={19} value={cardNumber}
                onChange={event => setCardNumber(event.target.value.replace(/[^\d ]/g, ""))} placeholder="16 dígitos" />
            </label>
            <label className="block text-sm font-bold">Banco donde se carga la remesa
              <select className={field} value={bank} onChange={event => setBank(event.target.value)}>
                <option value="">Seleccionar</option>{remittanceBanks.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>
            <label className="block text-sm font-bold">Titular de la tarjeta (opcional)
              <input className={field} maxLength={120} value={cardHolder} onChange={event => setCardHolder(event.target.value)} />
            </label>
          </>}
        </>}
        <label className="block text-sm font-bold">{lineType === "other" ? "Nombre del servicio" : lineType === "pickup" && (wf || !localPickup) ? "Lugar de recogida" : "Detalle o referencia externa (opcional)"}
          <input className={field} value={notes} onChange={event => setNotes(event.target.value)} maxLength={200} />
        </label>
        {!wf && lineType === "remittance" && validRemittance && <p className="self-end text-sm" aria-live="polite">
          Cargo de remesa {currency.format(remittanceFee / 100)} · Total {currency.format((principal + remittanceFee) / 100)}
        </p>}
        {serviceBlocker && <p role="status" className="self-center text-sm font-bold text-amber-800 sm:col-span-2">Para agregar: {serviceBlocker}</p>}
        <button type="button" className={button} disabled={Boolean(serviceBlocker)}
          onClick={() => {
            const label = structuredService?.label ?? lineTypes[lineType as keyof typeof lineTypes];
            const description = [lineType === "other" ? "" : label, freePickup ? "Lehigh Acres" : "", notes.trim()].filter(Boolean).join(" · ");
            const details: Record<string, string> = Object.fromEntries(Object.entries(serviceDetails)
              .filter(([key]) => !customServiceFields.has(key)).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
            if (flightLine) {
              details["Tipo de viaje"] = tripType;
              if (flightBaggageText(baggage)) details["Equipaje"] = flightBaggageText(baggage);
            }
            addLines({ kind: lineType, notes: notes.trim(), description, units: 1, unit: "servicio",
              unitPrice: freePickup ? 0 : (lineType === "discount" ? -principal : principal) / 100,
              serviceDetails: lineType === "pickup" ? { Zona: freePickup ? "Lehigh Acres" : notes.trim() } : details,
              ...(travelLine ? { serviceOn: serviceStart, serviceEnd: (!oneWay && serviceEnd) || undefined } : {}),
              ...(lineType === "remittance" ? {
                recipientId: recipient?.id, destination: recipient ? [recipient.name, recipient.address].filter(Boolean).join(" · ") : undefined,
                cents: principal + remittanceFee, remittanceFeeCents: wf ? undefined : remittanceFee,
                remittanceDelivery: remitMode === "cup"
                  ? { ...remittanceDelivery, cupAmount: Math.round(principal * Number(cupRate)) / 100 } : remittanceDelivery,
              } : {}) });
          }}>Agregar servicio</button>
      </div>}
      {lineError && <p role="alert" className="text-sm font-bold text-red-700">{lineError}</p>}
    </section>
    <section className={card} aria-label="Vista previa de la factura">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black text-slate-950">Factura preliminar</h2>
        <p className="text-sm font-bold text-slate-600">{editing ? `Folio ${folioLabel(editing.folio)}` : "Folio pendiente"}</p>
      </div>
      <p className="text-sm text-slate-600">{customer?.name || contact?.sender_name || "Selecciona un cliente"}</p>
      {lines.length === 0 && <p className="text-sm text-slate-600">Agrega un envío o un servicio para ver el detalle.</p>}
      <ul className="divide-y divide-slate-200">
        {calculatedLines.map(line => autoKinds.has(line.kind) ? <li key={line.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 break-words">
            <p className="font-bold">{line.description}</p>
            <p className="text-sm text-slate-600">{line.kind === "delivery" ? `Delivery · ${line.destination ?? "destinatario"}` : "Cargo por factura"} · se añade solo</p>
          </div>
          <strong>{currency.format(line.cents / 100)}</strong>
        </li> : <li key={line.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 break-words">
            <p className="font-bold">{line.description}</p>
            {line.kind !== "rounding" && line.kind !== "discount" && <><label className="mt-1 block text-sm text-slate-600">Proveedor (opcional)
              <select className={field} value={providerFor(line)} onChange={event => {
                const providerId = event.target.value;
                setLines(current => current.map(item => item.id === line.id ? { ...item, providerId } : item));
              }}>
                <option value="">Sin proveedor</option>
                {line.providerId && !activeProviders.some(option => option.id === line.providerId) &&
                  <option value={line.providerId}>{line.providerName || "Proveedor registrado"}</option>}
                {activeProviders.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
              </select>
            </label>
            {wf && line.kind === "shipment" && line.quotedRateId
              && (rateProviders[line.quotedRateId]?.length ?? 0) > 1 && !providerFor(line)
              && <p className="mt-1 text-sm text-slate-600">Hay varios proveedores vinculados a esta tarifa. Elige quién hará el envío.</p>}
            {isTravelService(line.kind) ? <div className="mt-2 grid max-w-md gap-2 sm:grid-cols-2">
              <label className="block text-sm font-semibold">{serviceDateLabels(line.kind)[0]}
                <input className={field} type="date" required value={line.serviceOn ?? ""}
                  onChange={event => updateLine(line.id, { serviceOn: event.target.value })} />
              </label>
              {line.serviceDetails?.["Tipo de viaje"] !== "Solo ida" && <label className="block text-sm font-semibold">{serviceDateLabels(line.kind)[1]} (opcional)
                <input className={field} type="date" min={line.serviceOn || undefined} value={line.serviceEnd ?? ""}
                  onChange={event => updateLine(line.id, { serviceEnd: event.target.value })} />
              </label>}
            </div> : <>{line.kind === "shipment" && lineTripSelect(line)}
            <label className="mt-2 block max-w-xs text-sm font-semibold">{line.kind === "shipment" && line.tripId
              ? "Fecha estimada de entrega" : "Fecha del servicio (opcional)"}
              <input className={field} type="date" value={line.serviceOn ?? ""} onChange={event => {
                const serviceOn = event.target.value;
                setLines(current => current.map(item => item.id === line.id ? { ...item, serviceOn } : item));
              }} />
            </label></>}
            </>}
            {line.destination && <p className="text-sm text-slate-600">{line.destination}</p>}
            {line.kind === "shipment" && line.cargoType !== "electronics" && <label className="mt-2 block text-sm font-semibold">
              Contenido del paquete (opcional)
              <textarea className={field} rows={2} maxLength={1000} value={line.contents ?? ""}
                placeholder="Ej.: ropa, 3 pomos de aceite, juguetes…" onChange={event => {
                  const value = event.target.value;
                  setLines(current => current.map(item => item.id === line.id ? { ...item, contents: value || undefined } : item));
                }} />
            </label>}
            {editing && line.kind === "product" && line.existingIndex !== undefined ? <label className="my-2 block text-sm font-semibold">
              Cantidad de {line.description}
              <input type="number" min={1} max={999} step={1} className="ml-2 w-20 rounded-lg border px-2 py-1"
                value={line.units || ""} onChange={event => {
                  const quantity = Number(event.target.value);
                  setLines(current => current.map(item => item.id === line.id ? { ...item, units: quantity, cents: undefined, grossCents: undefined } : item));
                }} />
              <span className="ml-2 font-normal text-slate-600">{currency.format(line.gift ? 0 : line.unitPrice)} por unidad</span>
            </label> : !line.returningOffer && <p className="text-sm text-slate-600">{line.units} {line.unit} × {currency.format(line.gift ? 0 : line.kind === "discount" && line.invoiceDiscountBps ? line.cents / 100 : line.unitPrice)}</p>}
            <LinePriceDetail line={line} />
            {line.kind === "shipment" && <FolioShipmentWeightEditor key={line.id} line={line} invoiceTotal={total}
              paidCents={editing?.paid_cents} onChange={patch => updateLine(line.id, patch)} />}
            {folioLineDiscountAllowed(line.kind) && <details className="mt-2">
              <summary className="cursor-pointer text-sm font-semibold text-slate-700">
                {line.kind === "product" || line.kind === "shipment" ? "Descuento u obsequio"
                  : line.kind === "remittance" ? "Descuento en el cargo de la remesa" : "Descuento del concepto"}
              </summary>
              {line.kind === "remittance" && <p className="mt-1 text-xs text-slate-600">
                Rebaja solo el cargo{line.remittanceFeeCents !== undefined ? ` (${currency.format(line.remittanceFeeCents / 100)})` : ""}: el importe a entregar va completo. El % se calcula sobre el cargo.
              </p>}
              {(line.kind === "product" || line.kind === "shipment") && <label className="mt-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={Boolean(line.gift)} onChange={event => updateLine(line.id, {
                  gift: event.target.checked, discountFixedCents: undefined, discountBps: undefined, giftDiscount: undefined,
                })} />
                {line.kind === "shipment" ? "Obsequiar este envío completo" : "Marcar como obsequio"}
              </label>}
              {line.gift && line.kind === "shipment" ? <p className="mt-2 text-sm text-slate-600">
                No se cobra al cliente. Se paga igual al proveedor y su costo va a los obsequios del mes, una sola vez.
              </p> : line.gift ? <label className="mt-2 block text-sm">Costo unitario del obsequio (USD)
                <input className={field} type="number" min="0" max="1000000" step="0.01"
                  value={line.giftUnitCostCents === undefined ? "" : line.giftUnitCostCents / 100}
                  onChange={event => updateLine(line.id, { giftUnitCostCents: event.target.value === "" ? undefined : decimalToCents(event.target.value) })} />
              </label> : <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-sm">Descuento (USD)
                  <input className={field} type="number" min="0" step="0.01" value={line.discountFixedCents ? line.discountFixedCents / 100 : ""}
                    onChange={event => updateLine(line.id, {
                      discountFixedCents: decimalToCents(event.target.value) || undefined, discountBps: undefined,
                    })} />
                </label>
                <label className="text-sm">Descuento (%)
                  <input className={field} type="number" min="0" max="100" step="0.01" value={line.discountBps ? line.discountBps / 100 : ""}
                    onChange={event => updateLine(line.id, {
                      discountBps: decimalToCents(event.target.value) || undefined, discountFixedCents: undefined,
                    })} />
                </label>
                {line.kind === "shipment" && (line.discountFixedCents || line.discountBps) ? <label className="flex items-center gap-2 text-sm sm:col-span-2">
                  <input type="checkbox" checked={Boolean(line.giftDiscount)} onChange={event => updateLine(line.id, { giftDiscount: event.target.checked || undefined })} />
                  Este monto es un obsequio (se reporta en obsequios del mes, no como descuento)
                </label> : null}
              </div>}
            </details>}
            {editing && line.kind === "shipment" && !lineType && (
              customsShipmentId === line.id ? <div className="mt-3 space-y-3">
                {customsEditor}
                {lineError && <p role="alert" className="text-sm text-red-700">{lineError}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={button} onClick={() => addCustomsToShipment(line)}>Añadir a este envío</button>
                  <button type="button" className="rounded-lg border px-3 py-2" onClick={closeCustomsEditor}>Cancelar cargo</button>
                </div>
              </div> : <button type="button" className="mt-2 rounded-lg border px-3 py-2 text-sm font-bold"
                disabled={Boolean(customsShipmentId)} onClick={() => { closeCustomsEditor(); setCustomsShipmentId(line.id); }}>
                Añadir cargo aduanal
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <strong>{currency.format(line.cents / 100)}</strong>
            {line.kind === "shipment" && (replacing?.id === line.id
              ? <span className="rounded-lg bg-blue-100 px-3 py-2 text-sm font-bold text-blue-900">Editando arriba</span>
              : <button type="button" className="rounded-lg border px-3 py-2 text-sm font-bold text-slate-700"
                disabled={Boolean(lineType) || Boolean(customsShipmentId) || !sameCustomer}
                title={!sameCustomer ? "Selecciona primero al cliente de la factura" : undefined}
                aria-label={"Editar " + line.description} onClick={() => editShipmentLine(line)}>Editar envío</button>)}
            <button type="button" className="rounded-lg border px-3 py-2 text-sm font-bold text-slate-700"
              disabled={replacing?.id === line.id}
              aria-label={"Quitar " + line.description} onClick={() => {
                if (customsShipmentId === line.id) closeCustomsEditor();
                setLines(current => current.filter(item => item.id !== line.id && !(line.kind === "shipment" && line.groupId && item.groupId === line.groupId)));
                if (!editing && lines.every(item => item.id === line.id || (line.kind === "shipment" && line.groupId && item.groupId === line.groupId))) setCustomer(null);
              }}>Quitar</button>
          </div>
        </li>)}
      </ul>
      {eligible > 0 && <fieldset className="rounded-xl border p-3">
        <legend className="px-1 text-sm font-bold">Rebajas de la factura</legend>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">Tipo de rebaja
            <select className={field} value={adjustmentMode} onChange={event => setAdjustmentMode(event.target.value)}>
              <option value="fixed">Descuento (USD)</option>
              <option value="percent">Descuento (%)</option>
              <option value="rounding">Ajuste de centavos (USD)</option>
            </select>
          </label>
          <label className="text-sm">Importe {adjustmentMode === "percent" ? "(%)" : "(USD)"}
            <input className={field} type="number" min="0.01" step="0.01" value={adjustmentAmount}
              onChange={event => setAdjustmentAmount(event.target.value)} />
          </label>
          <button type="button" className={button} disabled={!canAddAdjustment} onClick={addAdjustment}>Aplicar rebaja</button>
          {adjustmentAmount && !canAddAdjustment && <p role="status" className="text-sm font-bold text-amber-800 sm:col-span-full">
            {adjustmentLimit <= 0 ? "No queda importe disponible para rebajar." : adjustmentMode === "percent" && adjustmentValue > 10000
              ? "El porcentaje no puede pasar de 100 %." : `La rebaja debe ser mayor que $0 y como máximo ${currency.format(adjustmentLimit / 100)}.`}
          </p>}
        </div>
        <p className="mt-1 text-xs text-slate-600">Disponible para esta rebaja: {currency.format(Math.max(0, adjustmentLimit) / 100)}.</p>
      </fieldset>}
      {adjustmentError && <p role="alert" className="text-sm text-red-700">{adjustmentError}</p>}
      <div className="border-t pt-4 text-right" aria-live="polite">
        <InvoiceAdjustments lines={calculatedLines} />
        <p className="text-xl font-black">Total {currency.format(total / 100)}</p>
      </div>
      {optionsError && <p role="alert" className="text-sm text-red-700">{optionsError}</p>}
      {!editing && !testMode && <div className="space-y-3 border-t pt-4">
        <h3 className="font-black">Pagos registrados</h3>
        {payments.map(payment => <div key={payment.id} className="grid gap-2 sm:grid-cols-4 sm:items-end">
          <label className="text-sm font-bold">Cuenta interna
            <select className={field} value={payment.methodId} onChange={event => editPayment(payment.id, { methodId: event.target.value })}>
              <option value="">Seleccionar</option>{methods.filter(option => option.active).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-bold">Forma visible al cliente
            <select className={field} value={payment.publicMethod} onChange={event => editPayment(payment.id, { publicMethod: event.target.value })}>
              <option value="">Seleccionar</option>{publicPaymentMethods.map(method => <option key={method}>{method}</option>)}
            </select>
          </label>
          <label className="text-sm font-bold">Fecha del pago
            <span className="block text-xs font-normal text-slate-600">Hasta 45 días antes de la emisión.</span>
            <input className={field} type="date" value={payment.receivedOn} min={earliestFolioPaymentDate(issuedOn || easternToday())} max={easternToday()}
              onChange={event => editPayment(payment.id, { receivedOn: event.target.value })} />
          </label>
          <label className="text-sm font-bold">Importe (USD)
            <input className={field} type="number" min="0.01" step="0.01" value={payment.amount} onChange={event => editPayment(payment.id, { amount: event.target.value })} />
          </label>
          <label className="text-sm font-bold">Referencia (opcional)
            <input className={field} maxLength={120} value={payment.reference} onChange={event => editPayment(payment.id, { reference: event.target.value })} />
          </label>
          <button type="button" className="rounded-lg border px-3 py-2" onClick={() => setPayments(current => current.filter(item => item.id !== payment.id))}>Quitar pago</button>
        </div>)}
        <button type="button" disabled={!methods.some(option => option.active) || payments.length >= 30} className="rounded-lg border px-3 py-2 font-bold disabled:opacity-50"
          onClick={() => setPayments(current => [...current, { id: crypto.randomUUID(), methodId: "", publicMethod: "", receivedOn: issuedOn || easternToday(),
            amount: (Math.max(0, total - paid) / 100).toFixed(2), reference: "" }])}>Agregar pago</button>
        {!methods.some(option => option.active) && !optionsError && <p className="text-sm text-slate-600">Agrega una opción en Folios → Formas de pago.</p>}
        {payments.length > 0 && <p className="text-sm font-bold">Pagado {currency.format(paid / 100)} · Saldo {currency.format((total - paid) / 100)}</p>}
      </div>}
      {editing && refundCents > 0 && <fieldset className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
        <legend className="px-1 font-black text-amber-900">Reembolso al cliente · {currency.format(refundCents / 100)}</legend>
        <p className="text-sm text-amber-900">
          Lo cobrado ({currency.format((editing.paid_cents ?? 0) / 100)}) supera el nuevo total ({currency.format(total / 100)}).
          Al guardar se registra la devolución del excedente como salida de la cuenta elegida, y el folio queda pagado.
        </p>
        {folioSettings?.canManage ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm font-bold">Cuenta de donde sale el dinero
            <select className={field} value={refund.methodId} onChange={event => setRefund(current => ({ ...current, methodId: event.target.value }))}>
              <option value="">Seleccionar</option>{methods.filter(option => option.active).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-bold">Forma visible al cliente
            <select className={field} value={refund.publicMethod} onChange={event => setRefund(current => ({ ...current, publicMethod: event.target.value }))}>
              <option value="">Seleccionar</option>{publicPaymentMethods.map(method => <option key={method}>{method}</option>)}
            </select>
          </label>
          <label className="text-sm font-bold">Fecha del reembolso
            <input className={field} type="date" max={easternToday()} value={refund.receivedOn}
              onChange={event => setRefund(current => ({ ...current, receivedOn: event.target.value }))} />
          </label>
          <label className="text-sm font-bold sm:col-span-2">Motivo
            <input className={field} maxLength={300} value={refund.reason} placeholder="Ej.: caja cobrada dos veces"
              onChange={event => setRefund(current => ({ ...current, reason: event.target.value }))} />
          </label>
          <label className="text-sm font-bold">Referencia (opcional)
            <input className={field} maxLength={120} value={refund.reference}
              onChange={event => setRefund(current => ({ ...current, reference: event.target.value }))} />
          </label>
        </div> : <p className="text-sm font-bold text-amber-900">Un administrador debe guardar este cambio para registrar el reembolso.</p>}
      </fieldset>}
      {error && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
      {supplierChoice && <div role="alertdialog" aria-label="Pago ya hecho al proveedor" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <p className="font-bold">{supplierChoice.message} ¿Qué hacemos con ese pago?</p>
        {folioSettings?.canManage ? <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={saving} onClick={() => void resolveSupplierChoice("move")}>
            Se le pagó al proveedor nuevo: pasar el pago
          </button>
          <button type="button" className={button} disabled={saving} onClick={() => void resolveSupplierChoice("remove_payments")}>
            El pago se registró por error: quitarlo
          </button>
          <button type="button" className={button} disabled={saving} onClick={() => setSupplierChoice(null)}>Dejar el proveedor anterior</button>
        </div> : <p>Un administrador debe decidir qué hacer con ese pago para cambiar el proveedor.</p>}
      </div>}
      <button type="button" className={button} disabled={saving || Boolean(saveBlocker)} onClick={() => void saveFolio()}>
        {saving ? "Guardando…" : editing ? "Guardar cambios" : testMode ? "Guardar factura de prueba" : "Guardar factura"}
      </button>
      {saveBlocker && !saving && <p role="status" className="text-sm font-bold text-amber-800">No se puede guardar todavía: {saveBlocker}</p>}
      {total === 0 && lines.length > 0 && !saveBlocker && <p className="text-sm text-slate-600">
        La factura queda en $0: no hace falta registrar ningún pago.
      </p>}
    </section>
    </fieldset>}
  </div>;
}


function CompactInvoice({ invoice }: { invoice: Folio }) {
  const info = folioDocumentInfo(invoice);
  const { issuer } = invoice;
  const logo = folioDocumentLogo(invoice);
  const recipients = new Map<string, PrintContact>();
  const recipientKeys = invoice.lines.map(line => {
    if (!line.destination) return null;
    const key = line.recipientId || line.destination;
    if (!recipients.has(key)) {
      const [name, ...address] = line.destination.split(" · ");
      recipients.set(key, {
        name, address: address.join(" · "),
        ...(line.recipientId ? invoice.recipient_contacts?.[line.recipientId] : undefined),
      });
    }
    return key;
  });
  const recipientList = [...recipients.entries()];
  const sender = { ...invoice.sender_contact, name: invoice.customer_name };
  const showRecipientReferences = recipientList.length > 1;

  return <article id="luxury-folio-print" className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-950 sm:p-6">
    <header className="grid gap-3 border-b border-amber-700 pb-3 sm:grid-cols-[1fr_2fr_1fr]"
      style={issuer ? { borderColor: issuer.secondary } : undefined}>
      {logo ? <Image src={logo} alt={issuer?.name || (invoice.agency ? "WF Cargo" : "Luxury Travel Point")}
        width={1008} height={659} unoptimized loading="eager"
        className="h-20 w-auto max-w-[50%] object-contain object-left print:h-[16mm]" /> : <div />}
      <div className="text-xs text-slate-700 sm:text-center">
        {issuer ? <>
          <h3 className="text-sm font-black" style={{ color: issuer.primary }}>{issuer.name}</h3>
          {folioIssuerContact(issuer).map((line, index) => <p key={index}>{line}</p>)}
        </> : invoice.agency ? <><h3 className="text-sm font-black text-[#102743]">WF Cargo</h3><p>wfcargoenviospsl.com</p></> : <>
        <h3 className="text-sm font-black text-[#102743]">Luxury Travel Point &amp; Services LLC</h3>
        <p>3418 51st St W, Lehigh Acres, FL 33971</p>
        <p>Tel. y WhatsApp +1 (239) 265-7294</p>
        <p>sales@luxurytravelpoint.com</p><p>www.LuxuryTravelPoint.com</p>
        {info.travel && <p className="font-bold">Seller of Travel · Registro ST46096</p>}</>}
      </div>
      <div className="shrink-0 sm:text-right">
        <p className="font-black">Factura · Folio {folioLabel(invoice.folio)}</p>
        <p>{folioPaymentDate(invoice.issued_on)}</p>
        {invoice.is_test && <p className="font-bold">Folio de prueba</p>}
        {invoice.cancelled_at && <p className="font-bold text-red-700">Factura cancelada</p>}
      </div>
    </header>
    <div className="grid gap-3 border-b border-slate-300 bg-slate-50 p-3 sm:grid-cols-2">
      <div className="min-w-0 break-words">
        <ContactBlock label="Datos del cliente" contact={sender} />
        {info.details.email && <p>{info.details.email}</p>}
        {info.details.identification && <p>Identificación · {info.details.identification}</p>}
      </div>
      <section className="min-w-0 break-words">
        <h3 className="text-xs font-black uppercase">Datos del servicio</h3>
        {info.categories.length > 0 && <p>Categoría · {info.categories.join(", ")}</p>}
        {info.details.office && <p>Oficina · {info.details.office}</p>}
        {info.details.attendedBy && <p>Atendido por · {info.details.attendedBy}</p>}
        <p className="font-bold">{info.status}</p>
        {invoice.customer_due_on && info.saldo > 0 && !invoice.cancelled_at &&
          <p>Vencimiento · {folioPaymentDate(invoice.customer_due_on)}</p>}
      </section>
      {recipientList.length > 0 && <div className="space-y-2">
        {recipientList.map(([key, contact], index) => <ContactBlock key={key}
          label={showRecipientReferences ? `Destinatario ${index + 1}` : "Destinatario"} contact={contact} />)}
      </div>}
    </div>
    <div className="overflow-x-auto">
    <table className="mt-3 w-full border-collapse text-left">
      <thead><tr className="border-b border-slate-400 bg-slate-100">
        <th scope="col" className="p-2">Concepto</th>
        <th scope="col" className="p-2 text-right">Cantidad</th>
        <th scope="col" className="p-2 text-right">Precio</th>
        <th scope="col" className="p-2 text-right">Importe</th>
      </tr></thead>
      <tbody>
        {invoice.lines.map((line, index) => <tr key={index} className="border-b border-slate-200">
          <td className="break-words p-2">
            <CustomsConcept description={line.description} />
            {line.serviceOn && <p className="text-xs">{line.kind === "shipment" ? "Entrega estimada" : serviceDateLabels(line.kind)[0]} · {folioPaymentDate(line.serviceOn)}
              {line.serviceEnd && ` · ${serviceDateLabels(line.kind)[1]} · ${folioPaymentDate(line.serviceEnd)}`}</p>}
            <LinePriceDetail line={line} fullCard={false} />
            {line.contents && <p className="whitespace-pre-line text-xs text-slate-600">Contenido · {line.contents}</p>}
            {showRecipientReferences && recipientKeys[index] && <span className="ml-1 text-xs text-slate-600">
              (Dest. {recipientList.findIndex(([key]) => key === recipientKeys[index]) + 1})
            </span>}
          </td>
          <td className="whitespace-nowrap p-2 text-right">{line.units} {line.unit === "unidad" ? "ud." : line.unit}</td>
          <td className="whitespace-nowrap p-2 text-right">{line.gift ? currency.format(0) : line.returningOffer ? "—" : currency.format(line.unitPrice)}</td>
          <td className="whitespace-nowrap p-2 text-right font-bold">{currency.format(line.cents / 100)}</td>
        </tr>)}
      </tbody>
    </table>
    </div>
    <div className="folio-total mt-3 text-right">
      <InvoiceAdjustments lines={invoice.lines} />
      <p className="text-base font-black">Total USD {currency.format(invoice.total_cents / 100)}</p>
      {invoice.payment_control ? <>
        {(invoice.payments ?? []).map((payment, index) => <p key={index}>{payment.kind === "refund" ? "Reembolso · " : ""}{payment.publicMethod ?? "Pago registrado"} · {currency.format(payment.cents / 100)}
          {payment.receivedOn && ` · ${payment.receivedOn}`}{payment.reference && ` · Ref. ${payment.reference}`}</p>)}
        <p className="font-bold">Pagado {currency.format((invoice.paid_cents ?? 0) / 100)}
          {!invoice.cancelled_at && ` · Saldo ${currency.format((invoice.total_cents - (invoice.paid_cents ?? 0)) / 100)}`}
        </p>
      </> : null}
    </div>
    <div className="mt-4 space-y-3">
      {info.details.notes && <section><h3 className="font-bold">Observaciones</h3><p className="whitespace-pre-wrap break-words">{info.details.notes}</p></section>}
      {folioShippingBlocks(invoice).map(([title, value]) => <section key={title}><h3 className="font-bold">{title}</h3><p className="whitespace-pre-wrap break-words">{value}</p></section>)}
      {info.details.terms.trim() && <details><summary className="cursor-pointer font-bold">Condiciones del servicio</summary>
        <p className="whitespace-pre-wrap break-words pt-2">{info.details.terms}</p></details>}
      {info.details.showSignature && <p className="border-t border-slate-300 pt-2 font-semibold">Firma del cliente · {invoice.customer_name}</p>}
    </div>
  </article>;
}

function ContactBlock({ label, contact }: { label: string; contact: PrintContact }) {
  return <section className="folio-contact min-w-0 break-words">
    <h3 className="text-xs font-black uppercase">{label}</h3>
    {contact.name && <p className="font-semibold">{contact.name}</p>}
    {contact.phone && <p>Tel. {contact.phone}</p>}
    {contact.address && <p>{contact.address}</p>}
    {contact.province && <p>Provincia: {contact.province}</p>}
    {contact.municipality && <p>Municipio: {contact.municipality}</p>}
  </section>;
}

function HistoryValues({ values, preserveRepeated = false, serviceLabels = [] }: { values: (string | null | undefined)[]; preserveRepeated?: boolean; serviceLabels?: string[] }) {
  const recorded = values.filter((value): value is string => Boolean(value));
  const distinct = preserveRepeated ? recorded : [...new Set(recorded)];
  if (!distinct.length) return <span className="text-slate-500">Sin registrar</span>;

  return <div className="min-w-28 max-w-56 space-y-1 break-words text-slate-700">
    {distinct.slice(0, 2).map((value, index) => <p key={index}>
      {serviceLabels.includes(value) ? <span className="inline-block rounded-md bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-900">{value}</span> : value}
    </p>)}
    {distinct.length > 2 && <details>
      <summary className="cursor-pointer font-semibold text-blue-900">Ver {distinct.length - 2} más</summary>
      {distinct.slice(2).map((value, index) => <p key={index} className="mt-1">{value}</p>)}
    </details>}
  </div>;
}

type PriceDetail = Pick<Line, "units" | "unitPrice" | "cents" | "returningOffer" | "offerRate" | "offerLimitLb" | "offerCents"
  | "gift" | "giftDiscount" | "discountCents" | "additionalCents" | "handlingCents" | "remittanceFeeCents" | "guide" | "hbl" | "boxWeightLb" | "serviceDetails" | "cargoType" | "realWeightLb" | "volumetricLb" | "volumetricNote"
  | "remittanceDelivery">;

function LinePriceDetail({ line, fullCard = true }: { line: PriceDetail; fullCard?: boolean }) {
  return <div className="space-y-0.5 text-xs text-slate-600">
    {line.gift && <p>Obsequio</p>}
    {!!line.discountCents && <p>{line.giftDiscount ? "Obsequio del envío" : "Descuento del concepto"} · {currency.format(line.discountCents / 100)}</p>}
    {line.remittanceDelivery && <p>Entrega · {remittanceDeliveryText(line.remittanceDelivery, fullCard)}</p>}
    {line.remittanceFeeCents !== undefined && <p>Cargo de remesa · {currency.format(line.remittanceFeeCents / 100)}</p>}
    {line.returningOffer && <>
      <p>{Math.min(line.units, line.offerLimitLb ?? 70)} lb × {currency.format(line.offerRate ?? 0)} · {currency.format((line.offerCents ?? 0) / 100)}</p>
      {line.units > (line.offerLimitLb ?? 70) && <p>{Number((line.units - (line.offerLimitLb ?? 70)).toFixed(2))} lb × {currency.format(line.unitPrice)} · {currency.format((line.additionalCents ?? 0) / 100)}</p>}
      <p>Manejo del bulto · {currency.format((line.handlingCents ?? 0) / 100)}</p>
    </>}
    {Object.entries(line.serviceDetails ?? {}).filter(([key]) => key !== "Zona").map(([key, value]) => <p key={key}>{key} · {value}</p>)}
    {line.cargoType && <p>Carga · {cargoLabel(line.cargoType)}</p>}
    {line.guide && <p>Guía · {line.guide}</p>}
    {line.hbl && <p>HBL · {line.hbl}</p>}
    {line.boxWeightLb !== undefined && <p>Peso real · {line.boxWeightLb} lb</p>}
    {line.volumetricLb !== undefined && <p>Peso real {line.realWeightLb ?? 0} lb · volumétrico {line.volumetricLb} lb (se cobra el mayor)
      {line.volumetricNote ? ` · ${line.volumetricNote}` : ""}</p>}
  </div>;
}

function cargoLabel(type: NonNullable<Line["cargoType"]>) {
  return type === "durable" ? "Duradero" : type === "electronics" ? "Teléfono, tablet o laptop (bulto independiente)"
    : "Aseo, alimentos, medicinas o miscelánea";
}

function InvoiceAdjustments({ lines }: { lines: Folio["lines"] }) {
  const adjustments = folioTotals({ lines, total_cents: 0 }).slice(0, -1);
  if (adjustments.length <= 1) return null;
  return <div className="text-sm">
    {adjustments.map(([label, cents]) => <p key={label}>{label} {currency.format(cents / 100)}</p>)}
  </div>;
}
