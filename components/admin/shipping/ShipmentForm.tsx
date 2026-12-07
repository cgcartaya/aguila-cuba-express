"use client";
import { operationContent, MONEY_DELIVERY_STATUSES, type ShipmentOperationType } from "@/lib/shipping/operation-mode";
import { normalizePackageBilling } from "@/lib/shipping/package-billing";
import { shipmentInvoiceTotals } from "@/lib/shipping/invoice-totals";
import CustomsCatalog from "./CustomsCatalog";
import WfZasCustomsCatalog from "./WfZasCustomsCatalog";
import PhysicalProductsEditor from "./PhysicalProductsEditor";
import RemittanceProductsEditor from "./RemittanceProductsEditor";
import { deliveryParts, productsTotal } from "@/lib/shipping/remittance-delivery";
import ShipmentExtraFees from "@/components/admin/shipping/ShipmentExtraFees";
import { customsChargesTotal, normalizeCustomsCharges } from "@/lib/shipping/customs-charges";
import { calculateExtraFee, extraFeeQuantity } from "@/lib/shipping/extra-fee-calculation";
import PackagePiecesEditor from "./PackagePiecesEditor";
import { normalizePackagePieces, packagePiecesWeight, type PackagePiece } from "@/lib/shipping/package-pieces";
import PackageContentsEditor from "@/components/admin/shipping/PackageContentsEditor";
import { normalizePackageContents } from "@/lib/shipping/package-label";
import { xpressFixedDeliveryService, xpressShipmentPrice } from "@/lib/shipping/xpress-quote";
import { luxuryCountryRate, luxuryOfferRegularRate, quoteLuxuryBulto } from "@/lib/luxury/folio-pricing";
import { weightRate } from "@/lib/shipping/weight-rate";

import { useRef, useState } from "react";
import { Banknote, Loader2, Package, Save } from "lucide-react";
import CustomerRecipientPicker from "@/components/admin/shipping/CustomerRecipientPicker";
import type {
  Shipment, ShipmentFeeSelection, ShipmentInput, ShippingCountry,
  ShippingDriver, ShippingExtraFee, ShippingLocation, ShippingMunicipality,
  ShippingProvince, ShippingRate, ShippingServiceType, ShippingSettings,
  ShippingStatus,
} from "@/lib/shipping/types";
import { buildLegacyLocation, calculateMoneyCommission, getShippingStatusLabel, SHIPPING_STATUSES } from "@/lib/shipping/types";

type Props = {
  allowRemittanceExtras?: boolean;
  allowLuxuryPhysicalProducts?: boolean;
  allowMoneyDeliveryOptions?: boolean;
  hasTrip?: boolean;
  operationType?: ShipmentOperationType;
  storeId: string;
  storeSlug?: string;
  initialPackageQuantity?: number;
  shipment?: Shipment | null;
  drivers: ShippingDriver[];
  settings: ShippingSettings | null;
  countries: ShippingCountry[];
  provinces: ShippingProvince[];
  municipalities: ShippingMunicipality[];
  locations: ShippingLocation[];
  serviceTypes: ShippingServiceType[];
  rates: ShippingRate[];
  extraFees: ShippingExtraFee[];
  initialSelectedFees?: ShipmentFeeSelection[];
  initialCustomerId?: string;
  initialRecipientId?: string;
  submitting: boolean;
  saveBlocked?: boolean;
  /** Motivo que se muestra cuando saveBlocked impide guardar. */
  saveBlockedReason?: string;
  onSubmit: (input: ShipmentInput) => Promise<void>;
};

export default function ShipmentForm(props: Props) {
  const { storeId, shipment, drivers, settings, countries, provinces, municipalities, locations, serviceTypes, rates, extraFees, initialSelectedFees = [], initialCustomerId = "", initialRecipientId = "", submitting, onSubmit } = props;
  const [showCustomsCatalog, setShowCustomsCatalog] = useState(false);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const [confirmNoCustomer, setConfirmNoCustomer] = useState(false);
  const [draft, setForm] = useState<ShipmentInput>({
    package_billing_mode: shipment?.package_billing_mode || "weight",
    package_contents: shipment?.package_contents || [],
    package_pieces: shipment?.package_pieces || [],
    customer_id: shipment?.customer_id || null,
    recipient_id: shipment?.recipient_id || null,
    recipient_identity_card: shipment?.recipient_identity_card || "",
    location: shipment?.location || "",
    country_id: shipment?.country_id || settings?.default_country_id || null,
    province_id: shipment?.province_id || settings?.default_province_id || null,
    municipality_id: shipment?.municipality_id || null,
    shipping_location_id: shipment?.shipping_location_id || null,
    service_type_id: shipment?.service_type_id || null,
    service_type_name: shipment?.service_type_name || null,
    recipient_name: shipment?.recipient_name || "",
    recipient_address: shipment?.recipient_address || "",
    recipient_phone: shipment?.recipient_phone || "",
    recipient_phone_alt: shipment?.recipient_phone_alt || "",
    sender_name: shipment?.sender_name || "",
    sender_phone: shipment?.sender_phone || "",
    notes: shipment?.notes || "",
    status: (shipment?.status || "preparing") as ShippingStatus,
    assigned_staff_id: shipment?.assigned_staff_id || null,
    assigned_driver_id: shipment?.assigned_driver_id || null,
    assigned_driver_name: shipment?.assigned_driver_name || null,
    public_tracking_enabled: shipment?.public_tracking_enabled ?? true,
    products_only: shipment?.products_only ?? false,
    contains_package: shipment?.contains_package ?? true,
    contains_money: shipment?.contains_money ?? false,
    weight_lb: Number(shipment?.weight_lb || 0),
    rate_per_lb: Number(shipment?.rate_per_lb || 0),
    weight_subtotal: Number(shipment?.weight_subtotal || 0),
    money_delivery_currency: shipment?.money_delivery_currency || 'USD',
    money_usd_to_cup: shipment?.money_usd_to_cup ?? 0,
    money_exchange_rate: shipment?.money_exchange_rate ?? null,
    physical_products: shipment?.physical_products,
    store_products: shipment?.store_products || [],
    store_products_total: Number(shipment?.store_products_total || 0),
    money_amount: Number(shipment?.money_amount || 0),
    money_commission_rate: Number(shipment?.money_commission_rate || 0),
    money_commission: Number(shipment?.money_commission || 0),
    money_discount: Number(shipment?.money_discount || 0),
    money_discount_reason: shipment?.money_discount_reason || "",
    money_total: Number(shipment?.money_total || 0),
    extra_fees_total: Number(shipment?.extra_fees_total || 0),
    discount_amount: Number(shipment?.discount_amount || 0),
    discount_reason: shipment?.discount_reason || "",
    service_price: Number(shipment?.service_price || 0),
    amount_paid: Number(shipment?.amount_paid || 0),
    balance_due: Number(shipment?.balance_due || 0),
    payment_method: shipment?.payment_method || "",
    selected_fees: initialSelectedFees,
    customs_charges: shipment?.customs_charges || [],
  });

  const [xpressMode, setXpressMode] = useState<string | null>(null);
  const [selectingBox, setSelectingBox] = useState(false);
  const [packageQuantity, setPackageQuantity] = useState(props.initialPackageQuantity ?? 1);

  const operation: ShipmentInput = props.operationType ? { ...draft, ...operationContent(props.operationType), status: (props.operationType === "money" || props.operationType === "products") && !(MONEY_DELIVERY_STATUSES as readonly string[]).includes(draft.status) ? "preparing" : draft.status } : draft;
  const pieces = operation.package_pieces || [];
  const selectedService = serviceTypes.find(item => item.id === operation.service_type_id);
  const canUsePieces = operation.contains_package && !operation.products_only
    && operation.package_billing_mode !== "fees_only" && !!selectedService
    && selectedService.billing_mode !== "fixed" && !selectedService.code.startsWith("luxury-offer-");
  const hasPieces = pieces.length > 0;
  const baseForm = canUsePieces && hasPieces ? { ...operation, weight_lb: packagePiecesWeight(pieces) } : operation;
  const showCustomsCharges = baseForm.contains_package && !baseForm.products_only && baseForm.package_billing_mode !== "fees_only";
  const customsCharges = baseForm.customs_charges || [];
  const feesOnly = baseForm.contains_package && baseForm.package_billing_mode === "fees_only";
  const [paymentReceived, setPaymentReceived] = useState(true);
  const canMarkRemittancePrepaid = !shipment && props.allowMoneyDeliveryOptions && !props.allowLuxuryPhysicalProducts
    && baseForm.contains_money && !baseForm.contains_package;
  const prepaidRemittance = canMarkRemittancePrepaid && paymentReceived;
  const moneyOnly = !!baseForm.products_only || baseForm.contains_money && !baseForm.contains_package;
  const usesLuxuryPromotion = props.allowLuxuryPhysicalProducts && selectedService?.code.startsWith("luxury-offer-");
  const luxuryPromotionRate = usesLuxuryPromotion ? luxuryCountryRate(rates, selectedService?.id, baseForm.country_id) : undefined;
  const luxuryRegular = luxuryPromotionRate ? luxuryOfferRegularRate(luxuryPromotionRate, rates, serviceTypes) : undefined;
  const luxuryQuote = luxuryPromotionRate ? quoteLuxuryBulto(luxuryPromotionRate, luxuryRegular, Number(baseForm.weight_lb)) : null;
  const keepLuxuryQuote = Boolean(usesLuxuryPromotion && shipment
    && shipment.service_type_id === baseForm.service_type_id
    && shipment.country_id === baseForm.country_id && Number(shipment.weight_lb) === Number(baseForm.weight_lb)
    && shipment.weight_subtotal > 0);
  const usesLuxuryRate = props.allowLuxuryPhysicalProducts && selectedService?.code.startsWith("luxury-");
  const xpress = props.storeSlug === "xpress";
  const wf = props.storeSlug === "wf-cago";
  const xpressBaseRates = xpress ? rates.filter(rate => rate.is_active && rate.scope_type === "country"
    && countries.some(country => country.id === rate.country_id && country.is_active && country.code.toUpperCase() === "CU")) : [];
  const xpressServices = serviceTypes.flatMap(service => {
    if (!xpress || !service.code.startsWith("xpress-") || (!service.is_active && service.id !== shipment?.service_type_id)) return [];
    const rate = xpressBaseRates.find(item => item.service_type_id === service.id);
    return rate ? [{ service, rate, box: service.code.startsWith("xpress-caja-") }] : [];
  });
  const xpressService = xpressServices.find(({ service }) => service.id === selectedService?.id);
  const activeXpressMode = xpressMode ?? xpressService?.rate.transport_mode ?? "";
  const modeServices = xpressServices.filter(({ rate }) => rate.transport_mode === activeXpressMode);
  const boxServices = modeServices.filter(({ box }) => box);
  const choosingBox = selectingBox || !!xpressService?.box;
  const usesXpressRate = xpress && showCustomsCharges && !!xpressService;
  const fixedXpress = usesXpressRate && selectedService?.billing_mode === "fixed";
  const fixedPackage = fixedXpress || usesLuxuryRate && selectedService?.billing_mode === "fixed";
  const legacyLuxuryPackage = props.allowLuxuryPhysicalProducts && selectedService?.code === "packages"
    && shipment?.service_type_id === selectedService.id;

  const express = activeXpressMode === "express";
  const province = provinces.find(item => item.id === baseForm.province_id && item.is_active
    && item.country_id === baseForm.country_id);
  const municipality = municipalities.find(item => item.id === baseForm.municipality_id && item.is_active
    && item.province_id === province?.id);
  const deliveryServiceId = fixedXpress
    ? serviceTypes.find(service => service.is_active && service.code === xpressFixedDeliveryService(activeXpressMode))?.id
    : selectedService?.id;
  const xpressRate = usesXpressRate && xpressService.rate.country_id === baseForm.country_id && province
    ? rates.find(rate => rate.is_active && rate.service_type_id === deliveryServiceId && rate.transport_mode === activeXpressMode
        && (express ? rate.scope_type === "municipality" && !!municipality && rate.municipality_id === municipality.id
          : rate.scope_type === "province" && rate.province_id === province.id))
    : undefined;
  const unitPrice = fixedXpress ? Number(xpressService.rate.fixed_fee) : null;
  const xpressPricing = xpressRate && (unitPrice === null || unitPrice > 0) && xpressShipmentPrice(unitPrice, xpressRate, fixedXpress ? packageQuantity : baseForm.weight_lb);
  let xpressRateError = "";
  if (usesXpressRate) {
    if (!province || (express && !municipality)) {
      xpressRateError = express ? "Selecciona la provincia y el municipio para calcular el delivery." : "Selecciona la provincia para calcular el delivery.";
    } else if (!xpressRate) {
      xpressRateError = "Este destino no tiene tarifa de delivery para la modalidad seleccionada.";
    } else if (!xpressPricing && (fixedXpress || baseForm.weight_lb > 0)) {
      xpressRateError = fixedXpress ? "Verifica el precio y escribe una cantidad entera entre 1 y 10000." : "El peso está fuera del rango permitido por esta tarifa.";
    }
  }
  const packageDeliveryFee = Number(xpressRate?.fixed_fee ?? 0);

  function selectXpressMode(mode: string) {
    setXpressMode(mode);
    setSelectingBox(false);
    const services = xpressServices.filter(({ rate }) => rate.transport_mode === mode);
    set("service_type_id", mode === "air" && services.length === 1 ? services[0].service.id : null);
  }

  function selectXpressItem(id: string) {
    setXpressMode(activeXpressMode);
    setSelectingBox(id === "boxes");
    set("service_type_id", id && id !== "boxes" ? id : null);
  }

  const { form, chosenTransport } = (() => {
    const location = locations.find(x => x.id === baseForm.shipping_location_id);
    const service = selectedService;
    const matchingRates = rates.filter(
      (item) => item.service_type_id === service?.id && item.is_active
    );
    const scopedRate =
      matchingRates.find(
        (item) =>
          item.scope_type === "location" &&
          item.location_id === baseForm.shipping_location_id
      ) ||
      matchingRates.find(
        (item) =>
          item.scope_type === "municipality" &&
          item.municipality_id === baseForm.municipality_id
      ) ||
      matchingRates.find(
        (item) =>
          item.scope_type === "province" &&
          item.province_id === baseForm.province_id
      ) ||
      matchingRates.find(
        (item) =>
          item.scope_type === "country" &&
          item.country_id === baseForm.country_id
      );
    const rate = usesXpressRate ? xpressRate : scopedRate;
    const effectiveWeight = fixedXpress || feesOnly || baseForm.products_only ? 0 : Math.max(Number(baseForm.weight_lb || 0), Number(rate?.minimum_weight_lb || 0));
    const specificRate = rate ? weightRate(rate, Number(baseForm.weight_lb || 0)) : 0;
    const fallbackRate = Number(settings?.default_rate_per_lb || 0);
    const ratePerLb = baseForm.contains_package && !baseForm.products_only && !feesOnly
      ? legacyLuxuryPackage ? shipment.rate_per_lb
        : fixedPackage || usesLuxuryPromotion ? 0
        : usesLuxuryRate || usesXpressRate ? specificRate
        : specificRate > 0 ? specificRate : fallbackRate
      : 0;
    const packageSubtotal = usesXpressRate
      ? xpressPricing ? xpressPricing.transport : 0
      : baseForm.contains_package && !baseForm.products_only && !feesOnly ? fixedPackage ? Number(rate?.fixed_fee ?? 0)
        : usesLuxuryPromotion ? keepLuxuryQuote ? Number(shipment?.weight_subtotal) : (luxuryQuote?.cents ?? 0) / 100
        : Math.max(effectiveWeight * ratePerLb, Number(rate?.minimum_charge || 0))
      : 0;
    const calculatedFees = baseForm.selected_fees.map(fee => calculateExtraFee(
      { ...fee, quantity: Number.isInteger(fee.quantity ?? 1) && (fee.quantity ?? 1) >= 1 && (fee.quantity ?? 1) <= 9999 ? fee.quantity ?? 1 : 1 },
      effectiveWeight, packageSubtotal,
    ));
    const feesTotal = packageDeliveryFee + calculatedFees.reduce((sum, fee) => sum + fee.calculated_amount, 0) + (showCustomsCharges ? customsChargesTotal(customsCharges) : 0);
    const money = settings ? calculateMoneyCommission(baseForm.money_amount, settings) : { rate: 0, commission: 0 };
    const maxDiscount = settings?.maximum_manual_discount;
    const requestedDiscount = settings?.allow_manual_discount ? Math.max(baseForm.money_discount, 0) : 0;
    const moneyDiscount = maxDiscount == null ? requestedDiscount : Math.min(requestedDiscount, Number(maxDiscount));
    const moneyTotal = baseForm.contains_money ? (settings?.money_include_principal ? baseForm.money_amount : 0) + Math.max(money.commission - moneyDiscount, 0) : 0;
    const productSubtotal = productsTotal(baseForm.store_products);
    const physicalSubtotal = productsTotal(baseForm.physical_products);
    const total = Math.max(packageSubtotal + moneyTotal + productSubtotal + physicalSubtotal + feesTotal - Math.max(baseForm.discount_amount, 0), 0);
    const amountPaid = prepaidRemittance ? total : Math.min(total, Math.max(baseForm.amount_paid, 0));
    const balance = Math.max(total - amountPaid, 0);
    const legacy = location ? buildLegacyLocation(location.legacy_code, baseForm.contains_package && !baseForm.products_only ? (service?.legacy_prefix || "") : "") : baseForm.location;

    const form: ShipmentInput = {
      ...baseForm,
      location: legacy,
      service_type_name: baseForm.products_only ? "Productos de la tienda" : feesOnly ? "Por artículo" : service?.name || baseForm.service_type_name,
      rate_per_lb: Number(ratePerLb.toFixed(2)),
      weight_subtotal: Number(packageSubtotal.toFixed(2)),
      selected_fees: calculatedFees.map((fee, index) => ({ ...fee, quantity: baseForm.selected_fees[index].quantity ?? 1 })),
      extra_fees_total: Number(feesTotal.toFixed(2)),
      package_delivery_fee: packageDeliveryFee,
      package_quantity: fixedXpress ? packageQuantity : undefined,
      weight_lb: fixedXpress ? 0 : baseForm.weight_lb,
      money_commission_rate: money.rate,
      money_commission: money.commission,
      money_discount: Number(moneyDiscount.toFixed(2)),
      money_total: Number(moneyTotal.toFixed(2)),
      physical_products_total: physicalSubtotal,
      store_products_total: productSubtotal,
      service_price: Number(total.toFixed(2)),
      amount_paid: Number(amountPaid.toFixed(2)),
      balance_due: Number(balance.toFixed(2)),
    };
    return { form, chosenTransport: rate?.transport_mode };
  })();
  let deliveryPreview: ReturnType<typeof deliveryParts> | null = null;
  try { deliveryPreview = deliveryParts(form); } catch { /* Incomplete manual rate is validated on submit. */ }
  const statusOptions: ShippingStatus[] = moneyOnly ? [...MONEY_DELIVERY_STATUSES] : [...SHIPPING_STATUSES];
  if (!statusOptions.includes(form.status)) statusOptions.push(form.status);
  const filteredProvinces = provinces.filter(x => !form.country_id || x.country_id === form.country_id);
  const filteredMunicipalities = municipalities.filter(x => !form.province_id || x.province_id === form.province_id);
  const filteredLocations = locations.filter(x => !form.municipality_id || x.municipality_id === form.municipality_id);

  const set = <K extends keyof ShipmentInput>(key: K, value: ShipmentInput[K]) => setForm(current => ({ ...current, [key]: value }));
  function updatePieces(next: PackagePiece[]) {
    setForm(current => ({
      ...current, package_pieces: next,
      weight_lb: next.length ? current.weight_lb : packagePiecesWeight(current.package_pieces || []),
    }));
  }

  const phone = (value: string) => value.replace(/\D/g, "").slice(0, settings?.phone_digits_max || 15);


  const canAddVirtualProducts = xpress && form.contains_package && !form.products_only;
  const canAddPhysicalProducts = wf ? form.contains_package && !form.products_only
    : xpress ? !!shipment?.physical_products?.length && form.contains_package && !form.products_only
    : props.allowLuxuryPhysicalProducts
    ? form.products_only || (form.contains_package ? props.hasTrip : form.contains_money)
    : props.allowRemittanceExtras && props.hasTrip && form.contains_package && !form.products_only;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || props.saveBlocked) return;
    setError("");
    if (!form.contains_package && !form.contains_money) return setError("Selecciona paquete, dinero o ambos.");
    if (hasPieces && !canUsePieces) return setError("Selecciona una tarifa regular por peso o quita los bultos para cambiar el tipo de operación.");
    if (xpressRateError) return setError(xpressRateError);
    if (xpress && showCustomsCharges && !usesXpressRate && (!selectedService || selectedService.code.startsWith("xpress-") || shipment?.service_type_id !== form.service_type_id)) {
      return setError("Selecciona la modalidad y el artículo o tamaño de caja.");
    }
    if (form.contains_package && !form.products_only && !feesOnly && (!form.service_type_id || (!fixedPackage && form.weight_lb <= 0))) return setError("Selecciona el tipo de paquete y un peso mayor que cero.");
    if (form.contains_package && !form.products_only && !feesOnly && usesLuxuryPromotion && !keepLuxuryQuote && !luxuryQuote) {
      return setError(luxuryPromotionRate && luxuryRegular
        ? "Indica un peso válido con hasta dos decimales."
        : "Selecciona el destino y configura las tarifas de oferta y regular en Ajustes de envíos.");
    }
    if (form.contains_package && !form.products_only && !feesOnly && usesLuxuryRate && form.weight_subtotal <= 0) {
      return setError("Selecciona Cuba para aplicar la tarifa de esta modalidad.");
    }
    if (form.products_only && !(props.allowLuxuryPhysicalProducts ? form.physical_products?.length : form.store_products?.length)) return setError('Añade al menos un producto de la tienda.');
    if (form.contains_money && form.money_amount <= 0) return setError("Escribe el monto de dinero enviado.");
    if (form.contains_money) {
      try { deliveryParts(form); }
      catch (cause) { return setError((cause as Error).message); }
    }
    if (xpress && form.store_products?.length && !canAddVirtualProducts) return setError("Añade los productos de la tienda virtual a un paquete.");
    if (form.physical_products?.length && !canAddPhysicalProducts) return setError("Quita los productos de la tienda física o selecciona una operación compatible.");
    if ([...(form.store_products || []), ...(form.physical_products || [])].some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 999)) return setError('Las cantidades de productos deben ser enteros entre 1 y 999.');
    if (!form.recipient_name.trim()) return setError("El destinatario es obligatorio.");
    if (form.recipient_phone_alt && form.recipient_phone_alt.length < (settings?.phone_digits_min || 1)) return setError("El teléfono alternativo del destinatario no es válido.");
    if (form.recipient_phone.length < (settings?.phone_digits_min || 1)) return setError("El teléfono del destinatario no es válido.");
    if (!form.customer_id && !confirmNoCustomer) {
      requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
      return setError("No seleccionaste un cliente del buscador arriba (el remitente quedó escrito a mano). Búscalo y dale clic al resultado, o marca la casilla de excepción abajo si de verdad no quieres vincularlo.");
    }
    try {
      form.selected_fees.forEach(fee => extraFeeQuantity(fee.quantity));
      const normalized = normalizePackageBilling(form);
      shipmentInvoiceTotals(normalized);
      const contents = normalized.contains_package && !normalized.products_only ? normalizePackageContents(normalized.package_contents) : [];
      const charges = showCustomsCharges ? normalizeCustomsCharges(customsCharges) : [];
      await onSubmit({ ...normalized, package_contents: contents, customs_charges: charges, package_pieces: normalizePackagePieces(pieces) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
      requestAnimationFrame(() => errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
    }
  }

  // Si el navegador bloquea el envío por un campo obligatorio, se dice cuál en el aviso de error.
  function reportInvalid(event: React.FormEvent<HTMLFormElement>) {
    const target = event.target as HTMLInputElement;
    const label = target.labels?.[0]?.textContent?.replace(/\s+/g, " ").trim() || target.getAttribute("aria-label") || target.name || "un campo obligatorio";
    setError(`Revisa «${label}»: ${target.validationMessage || "falta completar este dato."}`);
  }

  return <form onSubmit={submit} onInvalidCapture={reportInvalid} className="space-y-6">
    {error && <div ref={errorRef} className="rounded-2xl border border-red-200 bg-red-50 p-4 font-bold text-red-700">{error}</div>}

    <CustomerRecipientPicker
      key={storeId}
      storeId={storeId}
      countries={countries}
      provinces={provinces}
      municipalities={municipalities}
      locations={locations}
      initialPhone={form.sender_phone}
      initialCustomerId={initialCustomerId}
      initialRecipientId={initialRecipientId}
      onApply={(selection) =>
        setForm((current) => ({
          ...current,
          customer_id: selection.customer_id,
          recipient_id: selection.recipient_id,
          sender_name: selection.sender_name,
          sender_phone: selection.sender_phone,
          recipient_name: selection.recipient_name || current.recipient_name,
          recipient_phone: selection.recipient_phone || current.recipient_phone,
          recipient_phone_alt: selection.recipient_id && selection.recipient_id !== current.recipient_id
            ? selection.recipient_phone_alt || "" : current.recipient_phone_alt,
          recipient_address:
            selection.recipient_address || current.recipient_address,
          recipient_identity_card:
            selection.recipient_identity_card ||
            current.recipient_identity_card,
          country_id: selection.country_id || current.country_id,
          province_id: selection.province_id || current.province_id,
          municipality_id:
            selection.municipality_id || current.municipality_id,
          shipping_location_id:
            selection.shipping_location_id ||
            current.shipping_location_id,
          location: selection.location || current.location,
        }))
      }
    />

    {!props.operationType && <Section title="Contenido de la operación">
      <div className="grid gap-3 md:grid-cols-2">
        {(props.allowRemittanceExtras || (props.allowLuxuryPhysicalProducts && !props.hasTrip)) && <Toggle checked={!!form.products_only} onChange={value => setForm(current => ({ ...current, products_only: value, contains_package: true, contains_money: value ? false : current.contains_money }))} icon={<Package />} title="Solo productos de la tienda" />}
        <Toggle checked={form.contains_package} onChange={v => setForm(current => ({ ...current, contains_package: v, products_only: false }))} icon={<Package />} title="Incluye paquete" />
        <Toggle checked={form.contains_money} onChange={v => setForm(current => ({ ...current, contains_money: v, products_only: v ? false : current.products_only }))} icon={<Banknote />} title="Incluye dinero" />
      </div>
    </Section>}

    <Section title="Destino y destinatario">
      <div className="grid gap-4 md:grid-cols-3">
        <Select label="País" value={form.country_id || ""} onChange={v => { set("country_id", v || null); set("province_id", null); set("municipality_id", null); set("shipping_location_id", null); }} options={countries.filter(x=>x.is_active).map(x=>[x.id,x.name])} />
        <Select label="Provincia" value={form.province_id || ""} onChange={v => { set("province_id", v || null); set("municipality_id", null); set("shipping_location_id", null); }} options={filteredProvinces.filter(x=>x.is_active).map(x=>[x.id,x.name])} />
        <Select label="Municipio" value={form.municipality_id || ""} onChange={v => { set("municipality_id", v || null); set("shipping_location_id", null); }} options={filteredMunicipalities.filter(x=>x.is_active).map(x=>[x.id,x.name])} />
        <Select label="Lugar (opcional)" value={form.shipping_location_id || ""} onChange={v => set("shipping_location_id", v || null)} options={filteredLocations.filter(x=>x.is_active).map(x=>[x.id,x.name])} />
        {showCustomsCharges && xpress && <>
          <Select label="Modalidad de envío" value={activeXpressMode} onChange={selectXpressMode}
            options={[["express", "Express"], ["air", "Carga aérea"], ["sea", "Marítimo"]]} />
          {activeXpressMode && <>
            <Select label="¿Qué vas a enviar?" value={choosingBox ? "boxes" : form.service_type_id || ""} onChange={selectXpressItem}
              options={[...modeServices.filter(({ box }) => !box).map(({ service }) => [service.id, service.name]),
                ...(boxServices.length ? [["boxes", "Caja marítima"]] : [])]} />
            {choosingBox && <Select label="Tamaño de caja" value={form.service_type_id || ""} onChange={id => set("service_type_id", id || null)}
              options={boxServices.map(({ service }) => [service.id, service.name])} />}
          </>}
        </>}
        {form.contains_package && !form.products_only && !feesOnly && !xpress && <Select label="Tipo de paquete" value={form.service_type_id || ""} onChange={v => set("service_type_id", v || null)} options={serviceTypes.filter(x=>(x.is_active || x.id === shipment?.service_type_id) && x.code.toLowerCase() !== "money").map(x=>[x.id,x.name])} />}
        <Input label="Código APK" value={form.location} readOnly />
        <Input label="Destinatario" value={form.recipient_name} onChange={v=>set("recipient_name",v)} />
        <Input label="Teléfono destinatario" value={form.recipient_phone} onChange={v=>set("recipient_phone",phone(v))} inputMode="numeric" />
        <Input label="Teléfono alternativo (opcional)" value={form.recipient_phone_alt || ""} onChange={v=>set("recipient_phone_alt",phone(v))} inputMode="numeric" />
        <Input label="Dirección" value={form.recipient_address} onChange={v=>set("recipient_address",v)} />
      </div>
      <label className="block"><span className="mb-2 block text-sm font-black">Notas</span><textarea className={inputClass+" min-h-24"} value={form.notes} onChange={e=>set("notes",e.target.value)} /></label>
    </Section>

    <Section title="Remitente y operación">
      <div className="grid gap-4 md:grid-cols-2">
        <Input label="Remitente" value={form.sender_name} onChange={v=>set("sender_name",v)} />
        <Input label="Teléfono remitente" value={form.sender_phone} onChange={v=>set("sender_phone",phone(v))} inputMode="numeric" />
        <Select label="Estado" value={form.status} onChange={v=>set("status",v as ShippingStatus)} options={statusOptions.map(x=>[x,getShippingStatusLabel(x, moneyOnly)])} />
        <Select label="Repartidor" value={form.assigned_staff_id || ""} onChange={v=>{ const d=drivers.find(x=>x.id===v); set("assigned_staff_id",d?.id||null); set("assigned_driver_id",d?.legacy_driver_id||null); set("assigned_driver_name",d?.name||null); }} options={drivers.filter(x=>x.is_active).map(x=>[x.id,x.name])} />
      </div>
      {!form.customer_id && (
        <label className="mt-3 flex items-start gap-2 text-sm text-amber-700">
          <input
            type="checkbox"
            className="mt-1"
            checked={confirmNoCustomer}
            onChange={(e) => setConfirmNoCustomer(e.target.checked)}
          />
          <span>
            <strong>Sin cliente vinculado.</strong> Este remitente no viene del buscador de arriba, así que este envío no
            quedará ligado a un cliente en el CRM. Marca esto solo si es intencional (cliente eventual, sin registro).
          </span>
        </label>
      )}
    </Section>

    {form.contains_package && !form.products_only && <Section title="Cálculo del paquete">
      <div className="grid gap-3 sm:grid-cols-2">{([
        ['weight', xpress ? 'Tarifa de la modalidad' : 'Por peso', xpress ? 'Precio por libra o por unidad, más delivery' : 'Libras × tarifa, más los cargos seleccionados'],
        ['fees_only', 'Solo cargos por artículo', 'Teléfonos, laptops u otros artículos con fee fijo'],
      ] as const).map(([mode, title, description]) => <button type="button" key={mode} aria-pressed={(form.package_billing_mode || 'weight') === mode} onClick={() => setForm(current => ({ ...current, package_billing_mode: mode, selected_fees: mode === 'fees_only' ? current.selected_fees.filter(fee => fee.calculation_type === 'fixed') : current.selected_fees }))} className={`rounded-2xl border p-4 text-left ${form.package_billing_mode === mode ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}><b className="block">{title}</b><small className="mt-1 block text-slate-500">{description}</small></button>)}</div>
      {feesOnly ? <p className="rounded-2xl bg-blue-50 p-4 text-sm font-bold text-blue-900">No se requiere peso. Selecciona abajo el cargo de cada artículo y su cantidad. Solo se cobrarán esos cargos.</p> : <>
        <div className="grid gap-4 md:grid-cols-3">{fixedXpress ? <>
          <NumberInput label={choosingBox ? "Cantidad de cajas" : "Cantidad de unidades"} value={packageQuantity} step="1" onChange={setPackageQuantity} />
          <Input label="Precio por unidad (USD)" value={unitPrice?.toFixed(2) ?? ""} readOnly />
        </> : <>{canUsePieces && hasPieces ? <Input label="Peso total de los bultos (lb)" value={form.weight_lb.toFixed(2)} readOnly /> : <NumberInput label={fixedPackage ? "Peso (lb, opcional)" : "Peso (lb)"} value={form.weight_lb} onChange={v=>set('weight_lb',v)} />}{fixedPackage
          ? <Input label="Precio fijo por caja (USD)" value={form.weight_subtotal.toFixed(2)} readOnly />
          : !usesLuxuryPromotion && <Input label="Tarifa por libra" value={form.rate_per_lb.toFixed(2)} readOnly />}</>}<Input label="Subtotal paquete" value={form.weight_subtotal.toFixed(2)} readOnly /></div>
        {usesXpressRate && (xpressRateError
          ? <p role="status" className="rounded-2xl bg-amber-50 p-4 text-sm font-bold text-amber-800">{xpressRateError}</p>
          : <Input label={express ? "Delivery por municipio (USD)" : "Delivery por provincia (USD)"} value={packageDeliveryFee.toFixed(2)} readOnly />)}
        {usesLuxuryPromotion && luxuryPromotionRate && !keepLuxuryQuote && <p className="text-sm font-semibold text-slate-700">
          Primeras {luxuryPromotionRate.luxury_offer_lb} lb a ${Number(luxuryPromotionRate.rate_per_lb).toFixed(2)}/lb,
          manejo de ${Number(luxuryPromotionRate.fixed_fee).toFixed(2)} por bulto y libras adicionales a tarifa regular. Peso de referencia por bulto: hasta {luxuryPromotionRate.maximum_weight_lb} lb.
        </p>}
        {!xpress && !usesLuxuryPromotion && (fixedPackage ? form.weight_subtotal <= 0 : form.rate_per_lb <= 0) && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-800">No existe una tarifa para este destino y tipo de paquete. Configúrala en Ajustes de envíos.</div>}
      </>}
    </Section>}

    {showCustomsCharges && <Section title="Cargos aduanales">
      {customsCharges.map((charge, index) => (
        <div key={index} className="grid items-end gap-3 sm:grid-cols-[1fr_10rem_auto]">
          <Input label="Artículo" value={charge.description} onChange={description => set("customs_charges", customsCharges.map((item, i) => i === index ? { ...item, description } : item))} />
          <NumberInput label="Cargo (USD)" value={charge.amount} onChange={amount => set("customs_charges", customsCharges.map((item, i) => i === index ? { ...item, amount } : item))} />
          <button type="button" aria-label={`Quitar cargo ${index + 1}`} className="rounded-xl border px-3 py-2 text-sm font-bold" onClick={() => set("customs_charges", customsCharges.filter((_, i) => i !== index))}>Quitar</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={customsCharges.length >= 100} aria-expanded={showCustomsCatalog}
          className="rounded-xl border px-3 py-2 text-sm font-bold" onClick={() => setShowCustomsCatalog(!showCustomsCatalog)}>
          {showCustomsCatalog ? "Cerrar catálogo" : "Buscar artículo en el catálogo"}
        </button>
        <button type="button" disabled={customsCharges.length >= 100} className="rounded-xl border px-3 py-2 text-sm font-bold" onClick={() => set("customs_charges", [...customsCharges, { description: "", amount: 0 }])}>Añadir cargo manual</button>
      </div>
      {showCustomsCatalog && customsCharges.length < 100 && (wf && countries.some(country => country.id === form.country_id && country.code === "CU")
        ? <WfZasCustomsCatalog key={chosenTransport} storeId={storeId} transportMode={chosenTransport}
          onSelect={(description, amount) => {
            set("customs_charges", [...customsCharges, { description, amount }]);
            setShowCustomsCatalog(false);
          }} />
        : <CustomsCatalog key={storeId} storeId={storeId}
        onSelect={(article, amount) => {
          set("customs_charges", [...customsCharges, { description: article.name.slice(0, 160), amount: amount ?? 0 }]);
          setShowCustomsCatalog(false);
        }} />)}
    </Section>}

    {(canUsePieces || hasPieces) && <Section title="Bultos del envío">
      {hasPieces ? <>
        {!canUsePieces && <p className="text-sm font-semibold text-amber-800">Para conservar los bultos, selecciona una tarifa regular por peso.</p>}
        <PackagePiecesEditor pieces={pieces} packageNumber={shipment?.package_number} onChange={updatePieces} />
      </> : <button type="button" className="rounded-xl border border-blue-200 px-4 py-2 text-sm font-bold text-blue-800"
        onClick={() => updatePieces([
          { id: crypto.randomUUID().slice(0, 8), weight_lb: form.weight_lb, description: "", hbl: "" },
          { id: crypto.randomUUID().slice(0, 8), weight_lb: 0, description: "", hbl: "" },
        ])}>Dividir en bultos</button>}
    </Section>}
    {form.contains_package && !form.products_only && <Section title="Contenido del paquete"><PackageContentsEditor value={form.package_contents || []} onChange={value => set("package_contents", value)} /></Section>}

    {(canAddPhysicalProducts || !!form.physical_products?.length) &&
      <Section title="Productos tienda física">
        <PhysicalProductsEditor key={storeId} storeId={storeId} tracksStock={!props.allowLuxuryPhysicalProducts} isXpress={xpress} value={form.physical_products || []}
          onUseWeight={(props.allowLuxuryPhysicalProducts || wf) && selectedService?.billing_mode !== "fixed" && form.contains_package && !form.products_only && !feesOnly && !fixedPackage && !hasPieces
            ? weight => set("weight_lb", weight) : undefined} onChange={value => set("physical_products", value)} />
      </Section>}

    {(props.allowRemittanceExtras || canAddVirtualProducts || (xpress && !!form.store_products?.length)) && <Section title="Productos de la tienda virtual"><RemittanceProductsEditor key={storeId} storeId={storeId} value={form.store_products || []} onChange={value => set('store_products', value)} /></Section>}
    {form.contains_money && <Section title="Cálculo del dinero">
      {props.allowMoneyDeliveryOptions && <div className="mb-4 space-y-4">
        <label className="block text-sm font-bold">Moneda de entrega<select value={form.money_delivery_currency || 'USD'} onChange={event => set('money_delivery_currency', event.target.value as 'USD' | 'CUP' | 'MIXED')} className="mt-2 w-full rounded-xl border bg-white p-3"><option value="USD">Dólares estadounidenses (USD)</option><option value="CUP">Moneda nacional de Cuba (CUP / MN)</option><option value="MIXED">Mixta: efectivo USD + moneda nacional</option></select></label>
        {form.money_delivery_currency === 'MIXED' && <NumberInput label="De la remesa, USD que se convierten a MN" value={Number(form.money_usd_to_cup || 0)} onChange={value => set('money_usd_to_cup', value)} />}
        {(form.money_delivery_currency === 'CUP' || form.money_delivery_currency === 'MIXED') && <><NumberInput label="Cambio manual: CUP por cada 1 USD" value={Number(form.money_exchange_rate || 0)} onChange={value => set('money_exchange_rate', value)} /><p className="rounded-xl bg-emerald-50 p-4 font-bold text-emerald-900">{deliveryPreview?.convertedUsd.toFixed(2) ?? '—'} USD × {Number(form.money_exchange_rate || 0)} = {deliveryPreview?.cup.toLocaleString('en-US', { minimumFractionDigits: 2 }) ?? '—'} CUP a entregar{form.money_delivery_currency === 'MIXED' && <> + {deliveryPreview?.usd.toFixed(2) ?? '—'} USD en efectivo</>}</p><p className="text-sm text-slate-600">Tasa escrita por la agencia para esta operación. No se consulta ningún cambio automático. La comisión y los productos se cobran en USD.</p></>}
      </div>}
      <div className="grid gap-4 md:grid-cols-4"><NumberInput label="Monto enviado (USD)" value={form.money_amount} onChange={v=>set("money_amount",v)} /><Input label="Porcentaje" value={form.money_amount > 0 && form.money_amount < Number(settings?.money_fixed_fee_below ?? 0) ? "Cargo fijo" : `${form.money_commission_rate.toFixed(2)}%`} readOnly /><Input label="Comisión" value={form.money_commission.toFixed(2)} readOnly /><Input label="Total dinero" value={form.money_total.toFixed(2)} readOnly /></div>
      {settings?.allow_manual_discount && <div className="grid gap-4 md:grid-cols-2"><NumberInput label="Descuento comisión" value={form.money_discount} onChange={v=>set("money_discount",v)} /><Input label="Motivo descuento" value={form.money_discount_reason} onChange={v=>set("money_discount_reason",v)} /></div>}
      <div className="rounded-2xl bg-emerald-50 p-4 font-bold text-emerald-900">{form.money_amount > 0 && form.money_amount < Number(settings?.money_fixed_fee_below ?? 0) ? `Cargo fijo de ${Number(settings?.money_fixed_fee ?? 0).toFixed(2)} para montos menores de ${settings?.money_fixed_fee_below}.` : form.money_amount >= Number(settings?.money_threshold ?? 1000) ? `${settings?.money_rate_at_or_above_threshold ?? 5}% sobre todo el monto.` : `${settings?.money_rate_below_threshold ?? 8}% sobre el monto.`}</div>
    </Section>}

    <Section title="Rebaja y total de la factura">
      <ShipmentExtraFees fees={feesOnly ? extraFees.filter(fee => fee.calculation_type === "fixed") : extraFees} value={form.selected_fees} onChange={value => set("selected_fees", value)} />
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
        <div className="grid gap-4 md:grid-cols-2">
          <NumberInput label="Rebaja de la factura (USD)" value={form.discount_amount} onChange={v=>set("discount_amount",v)} />
          <Input label="Motivo de la rebaja (opcional)" value={form.discount_reason} onChange={v=>set("discount_reason",v)} />
        </div>
        <p className="mt-3 text-sm text-emerald-900">Escribe el importe de la oferta acordada con el cliente. Se resta una sola vez del total y aparece en la factura. Deja 0 si no hay rebaja.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {canMarkRemittancePrepaid && <label className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950 md:col-span-2">
          <input type="checkbox" checked={paymentReceived} onChange={event => setPaymentReceived(event.target.checked)} className="mt-1" />
          <span><strong>Pago recibido antes de registrar la remesa</strong><span className="mt-1 block">Se guardará pagada por el total de la factura, con saldo cero. Desmarca si necesitas registrar un pago parcial o pendiente.</span></span>
        </label>}
        {prepaidRemittance
          ? <Input label="Pagado (USD)" value={form.amount_paid.toFixed(2)} readOnly />
          : <NumberInput label="Pagado (USD)" value={form.amount_paid} onChange={v=>set("amount_paid",v)} />}
      </div>
    </Section>

    <Section title={shipment ? "Resumen de la operación" : "Revisión antes de crear la operación"}>
      <div className="grid gap-4 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <p className="font-semibold">Remitente</p>
          <p className="break-words">{form.sender_name.trim() || "Sin indicar"}</p>
        </div>
        <div className="min-w-0">
          <p className="font-semibold">Destinatario</p>
          <p className="break-words">{form.recipient_name.trim() || "Sin indicar"}</p>
          {form.recipient_address.trim() && <p className="break-words text-slate-600">{form.recipient_address}</p>}
          <p className="break-words text-slate-600">{[
            filteredMunicipalities.find(item => item.id === form.municipality_id)?.name,
            filteredProvinces.find(item => item.id === form.province_id)?.name,
            countries.find(item => item.id === form.country_id)?.name,
          ].filter(Boolean).join(", ")}</p>
        </div>
      </div>
      {form.contains_package && !form.products_only && (
        <p className="text-sm text-slate-700">
          <strong>Paquete</strong> · {[
            form.service_type_name || "Modalidad sin indicar",
            form.weight_lb > 0 && `${form.weight_lb} lb`,
            form.package_quantity && `${form.package_quantity} cajas`,
          ].filter(Boolean).join(" · ")}
        </p>
      )}
      <ShipmentCostSummary form={form} customs={showCustomsCharges ? customsChargesTotal(customsCharges) : 0} />
    </Section>

    {error && <div className="rounded-2xl border border-red-200 bg-red-50 p-4 font-bold text-red-700">{error}</div>}

    {props.saveBlocked && !submitting && <p role="status" className="font-bold text-amber-800">
      No se puede guardar todavía: {props.saveBlockedReason || "falta completar un dato obligatorio."}
    </p>}
    <button type="submit" disabled={submitting || props.saveBlocked} className="inline-flex items-center gap-2 rounded-2xl bg-[#061b3a] px-6 py-3 font-black text-white disabled:opacity-50">{submitting?<Loader2 className="animate-spin"/>:<Save/>}{shipment?"Guardar cambios":"Crear operación"}</button>
  </form>;
}

const usd = new Intl.NumberFormat("es-US", { style: "currency", currency: "USD" });

function ShipmentCostSummary({ form, customs }: { form: ShipmentInput; customs: number }) {
  let totals: ReturnType<typeof shipmentInvoiceTotals>;
  try {
    totals = shipmentInvoiceTotals(form);
  } catch (error) {
    return <p className="text-sm font-semibold text-red-700">{error instanceof Error ? error.message : "Revisa los importes de la operación."}</p>;
  }

  const delivery = form.package_delivery_fee ?? 0;
  const otherFees = Math.round(form.extra_fees_total * 100) - Math.round(delivery * 100) - Math.round(customs * 100);
  const charges: [string, number][] = [
    ["Transporte del paquete", form.contains_package ? form.weight_subtotal : 0],
    ["Remesa", form.contains_money ? form.money_total : 0],
    ["Productos de la tienda virtual", form.store_products_total ?? 0],
    ["Productos de la tienda física", form.physical_products_total ?? 0],
    ["Entrega", delivery],
    ["Aranceles aduanales", customs],
    ["Cargos adicionales", otherFees / 100],
  ];

  return <dl className="space-y-2 rounded-2xl bg-slate-50 p-4 text-sm text-slate-900">
    {charges.filter(([, amount]) => amount !== 0).map(([label, amount]) => (
      <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd>{usd.format(amount)}</dd></div>
    ))}
    <div className="flex justify-between gap-3"><dt>Subtotal</dt><dd>{usd.format(totals.subtotal)}</dd></div>
    {totals.discount > 0 && <div className="flex justify-between gap-3"><dt>Rebaja</dt><dd>{usd.format(-totals.discount)}</dd></div>}
    <div className="flex justify-between gap-3 border-t border-slate-200 pt-2 text-base font-bold"><dt>Total</dt><dd>{usd.format(totals.total)}</dd></div>
    <div className="flex justify-between gap-3"><dt>Pagado</dt><dd>{usd.format(totals.paid)}</dd></div>
    <div className="flex justify-between gap-3 font-semibold"><dt>Saldo pendiente</dt><dd>{usd.format(totals.balance)}</dd></div>
  </dl>;
}

const inputClass="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold outline-none";
function Section({title,children}:{title:string;children:React.ReactNode}){return <section className="rounded-[2rem] border bg-white p-5 shadow-sm"><h2 className="mb-4 text-xl font-black text-[#061b3a]">{title}</h2><div className="space-y-4">{children}</div></section>}
function Toggle({checked,onChange,icon,title}:{checked:boolean;onChange:(v:boolean)=>void;icon:React.ReactNode;title:string}){return <label className={`flex items-center gap-4 rounded-3xl border p-5 ${checked?"border-blue-500 bg-blue-50":""}`}><input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)}/>{icon}<span className="font-black">{title}</span></label>}
function Input({label,value,onChange,readOnly,inputMode}:{label:string;value:string;onChange?:(v:string)=>void;readOnly?:boolean;inputMode?:React.HTMLAttributes<HTMLInputElement>["inputMode"]}){return <label className="block"><span className="mb-2 block text-sm font-black">{label}</span><input className={readOnly?inputClass+" bg-slate-50":inputClass} value={value} readOnly={readOnly} inputMode={inputMode} onChange={e=>onChange?.(e.target.value)}/></label>}
function NumberInput({label,value,onChange,step="0.01"}:{label:string;value:number;onChange:(v:number)=>void;step?:string}){return <label className="block"><span className="mb-2 block text-sm font-black">{label}</span><input type="number" min="0" step={step} className={inputClass} value={value} onChange={e=>onChange(Number(e.target.value))}/></label>}
function Select({label,value,onChange,options}:{label:string;value:string;onChange:(v:string)=>void;options:(string[])[]}){return <label className="block"><span className="mb-2 block text-sm font-black">{label}</span><select className={inputClass} value={value} onChange={e=>onChange(e.target.value)}><option value="">Seleccionar</option>{options.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}
