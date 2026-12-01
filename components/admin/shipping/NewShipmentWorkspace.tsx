"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Plus,
  Route,
  Settings,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";

import { canUseWfBilling } from "@/lib/admin/wf-billing";
import { canAccessAdminPath } from "@/lib/admin/navigation-access";
import { resolveOperationTrip, type ShipmentOperationType } from "@/lib/shipping/operation-mode";
import ShipmentForm from "@/components/admin/shipping/ShipmentForm";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import { createShipment, getShippingDriversByStoreId } from "@/lib/services/shipping";
import { getShippingConfiguration } from "@/lib/services/shipping-settings";
import { getOpenShippingTripsByStoreId, getShippingTripById } from "@/lib/services/shipping-trips";
import type {
  ShipmentInput,
  ShippingCountry,
  ShippingDriver,
  ShippingExtraFee,
  ShippingLocation,
  ShippingMunicipality,
  ShippingProvince,
  ShippingRate,
  ShippingServiceType,
  ShippingSettings,
  ShippingTrip,
} from "@/lib/shipping/types";

function formatDate(value?: string | null) {
  if (!value) return "Salida sin definir";
  return new Intl.DateTimeFormat("es-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function modeLabel(mode: ShippingTrip["transport_mode"]) {
  return { air: "Aéreo", sea: "Marítimo", ground: "Terrestre", mixed: "Mixto", other: "Otro" }[mode];
}


export default function NewShipmentWorkspace({ billing = false }: { billing?: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialCustomerId = searchParams.get("customerId") || "";
  const initialRecipientId = searchParams.get("recipientId") || "";
  const requestedTripId = searchParams.get("tripId") || "";
  const { access, loading: accessLoading, isSuperAdmin, store: accessStore } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();

  const [drivers, setDrivers] = useState<ShippingDriver[]>([]);
  const [settings, setSettings] = useState<ShippingSettings | null>(null);
  const [countries, setCountries] = useState<ShippingCountry[]>([]);
  const [provinces, setProvinces] = useState<ShippingProvince[]>([]);
  const [municipalities, setMunicipalities] = useState<ShippingMunicipality[]>([]);
  const [locations, setLocations] = useState<ShippingLocation[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ShippingServiceType[]>([]);
  const [rates, setRates] = useState<ShippingRate[]>([]);
  const [extraFees, setExtraFees] = useState<ShippingExtraFee[]>([]);
  const [openTrips, setOpenTrips] = useState<ShippingTrip[]>([]);
  const [requestedOperationType, setOperationType] = useState<ShipmentOperationType>(searchParams.get("type") === "products" ? "products" : searchParams.get("type") === "money" ? "money" : "package");
  const directTripMode = Boolean(requestedTripId);
  const operationType = directTripMode && requestedOperationType === "products" ? "package" : requestedOperationType;
  const requiresTrip = directTripMode || operationType === "package" || operationType === "mixed";
  const [moneyTripId, setMoneyTripId] = useState("");
  const [selectedTripId, setSelectedTripId] = useState("");
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const billingPending = useRef(false);
  const [issued, setIssued] = useState<{ id: string; message: string } | null>(null);
  const [tripError, setTripError] = useState("");
  const [billingStoreId, setBillingStoreId] = useState<string>();
  const [billingConfigError, setBillingConfigError] = useState("");

  const activeStore = useMemo(
    () => (isSuperAdmin ? selectedStore || accessStore : accessStore),
    [accessStore, isSuperAdmin, selectedStore]
  );

  const billingAllowed = canUseWfBilling(activeStore, access?.storeMembership, isSuperAdmin);
  const chooseOptionalTrip = operationType === "money" && !directTripMode;
  const effectiveTripId = directTripMode ? requestedTripId : chooseOptionalTrip ? moneyTripId : selectedTripId;
  const selectedTrip = useMemo(
    () => openTrips.find((trip) => trip.id === effectiveTripId) || null,
    [openTrips, effectiveTripId]
  );

  const backHref = directTripMode
    ? `/admin/shipping/trips/${encodeURIComponent(requestedTripId)}`
    : "/admin/shipping/shipments";

  useEffect(() => {
    let current = true;
    async function loadData() {
      if (!activeStore?.id) {
        setLoadingConfig(false);
        return;
      }

      setLoadingConfig(true);
      setBillingConfigError("");
      setTripError("");
      setMoneyTripId("");

      const [driversResult, config, tripsResult, requestedTripResult] = await Promise.all([
        getShippingDriversByStoreId(activeStore.id),
        getShippingConfiguration(activeStore.id),
        getOpenShippingTripsByStoreId(activeStore.id),
        requestedTripId
          ? getShippingTripById(activeStore.id, requestedTripId)
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (!current) return;
      if (billing) setBillingStoreId(activeStore.id);
      if (billing && config.error) setBillingConfigError("No se pudo cargar la configuración de envíos. Recarga la página para reintentar.");
      setDrivers(driversResult.data || []);
      setSettings(config.settings);
      setCountries(config.countries);
      setProvinces(config.provinces);
      setMunicipalities(config.municipalities);
      setLocations(config.locations);
      setServiceTypes(config.serviceTypes);
      setRates(config.rates);
      setExtraFees(config.extraFees);

      if (tripsResult.error) {
        setOpenTrips([]);
        setTripError(tripsResult.error.message || "No se pudieron cargar los viajes abiertos.");
      } else {
        const preparingTrips = tripsResult.data || [];
        const requestedTrip = requestedTripResult.data as ShippingTrip | null;
        const requestedTripIsUsable = Boolean(
          requestedTrip &&
            requestedTrip.is_active &&
            !["completed", "cancelled"].includes(requestedTrip.status)
        );

        if (requestedTripId && requestedTripResult.error) {
          setTripError(requestedTripResult.error.message || "No se pudo cargar el viaje seleccionado.");
          setOpenTrips(preparingTrips);
          setSelectedTripId("");
        } else if (requestedTripId && !requestedTripIsUsable) {
          setTripError("Este viaje está cerrado, cancelado o ya no está disponible para registrar envíos.");
          setOpenTrips(preparingTrips);
          setSelectedTripId("");
        } else {
          const trips = requestedTripIsUsable && requestedTrip
            ? [requestedTrip, ...preparingTrips.filter((trip) => trip.id !== requestedTrip.id)]
            : preparingTrips;
          setOpenTrips(trips);

          const defaultTrip = trips.find((trip) => trip.is_default);
          const automaticallySelected = requestedTripIsUsable
            ? requestedTrip
            : defaultTrip || (trips.length === 1 ? trips[0] : null);
          setSelectedTripId(automaticallySelected?.id || "");
        }
      }

      setLoadingConfig(false);
    }

    if (!accessLoading && !storeLoading && (!billing || billingAllowed)) void loadData();
    return () => { current = false; };
  }, [accessLoading, storeLoading, activeStore?.id, requestedTripId, billing, billingAllowed]);

  async function submit(input: ShipmentInput) {
    if (!activeStore?.id) throw new Error("No se pudo resolver la empresa.");
    if (directTripMode && !selectedTrip) throw new Error("Este viaje no admite nuevos envíos.");
    const tripId = resolveOperationTrip(input, selectedTrip?.id);

    if (billing) {
      if (!billingAllowed) throw new Error("Tu usuario no puede emitir facturas para esta agencia.");
      if (billingPending.current || issued) return;
      billingPending.current = true;
    }
    setSubmitting(true);
    try {
      const { data, error } = await createShipment(
        activeStore.id,
        { ...input, trip_id: tripId },
        access?.profile?.id
      );

      if (billing && data?.id && error) {
        setIssued({ id: data.id, message: error.message });
        return;
      }
      if (error) throw new Error(error.message);
      if (!data?.id) throw new Error("El envío se creó sin devolver un identificador válido.");
      if (data.trip_id !== tripId) {
        const message = "El registro no quedó vinculado al viaje seleccionado.";
        if (billing) {
          setIssued({ id: data.id, message });
          return;
        }
        throw new Error("El envío se creó, pero no quedó vinculado al viaje seleccionado.");
      }

      if (billing) {
        setIssued({ id: data.id, message: "" });
        router.push(`/admin/shipping/${encodeURIComponent(data.id)}/invoice`);
        return;
      }

      router.push(tripId ? `/admin/shipping/trips/${tripId}?created=${encodeURIComponent(data.id)}` : `/admin/shipping/shipments?${input.products_only ? "" : "content=money&"}created=${encodeURIComponent(data.id)}`);
      router.refresh();
    } finally {
      billingPending.current = false;
      setSubmitting(false);
    }
  }

  if (billing && !accessLoading && !storeLoading && !billingAllowed) {
    return <main className="p-6">Facturación no está disponible para esta agencia o tu usuario.</main>;
  }

  if (billing && billingStoreId === activeStore?.id && billingConfigError) return <p className="p-6 text-red-700" role="alert">{billingConfigError}</p>;

  if (issued && billing) {
    const invoiceHref = `/admin/shipping/${encodeURIComponent(issued.id)}/invoice`;
    return <main className="space-y-3 p-6">
      <h1 className="text-xl font-black">Operación registrada</h1>
      {issued.message && <p role="alert">Revisa los datos de la operación antes de cobrar. {issued.message}</p>}
      <Link className="font-bold text-blue-700" href={invoiceHref}>Abrir factura registrada</Link>
    </main>;
  }

  if (accessLoading || storeLoading || loadingConfig || (billing && billingStoreId !== activeStore?.id)) {
    return (
      <main className="p-10 text-center font-bold text-slate-500">
        <Loader2 className="mx-auto mb-3 animate-spin" />
        Preparando formulario y viajes abiertos...
      </main>
    );
  }

  return <main className="min-h-screen bg-slate-50 p-4 pb-24 md:p-6"><div className="mx-auto max-w-6xl">
    {billing ? <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-black text-blue-700">Facturación</p>
          <h1 className="text-3xl font-black text-[#061b3a]">Nueva factura</h1>
        </div>
        <Link href={backHref} className="rounded-2xl border bg-white px-4 py-2.5 text-sm font-black">Ver operaciones</Link>
      </header>
    </> : <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link href={backHref} className="inline-flex items-center gap-2 rounded-2xl border bg-white px-4 py-2.5 text-sm font-black"><ArrowLeft size={18} /> Volver</Link>
        <Link href="/admin/shipping/settings" className="inline-flex items-center gap-2 rounded-2xl border bg-white px-4 py-2.5 text-sm font-black"><Settings size={18} /> Ajustes de envíos</Link>
      </div>
      <div className="mb-6"><p className="text-sm font-black text-blue-700">Operaciones</p><h1 className="text-3xl font-black text-[#061b3a]">Crear nuevo envío</h1></div>
    </>}
    <section className="mb-6 rounded-[2rem] border bg-white p-5 shadow-sm">
      <h2 className="text-xl font-black">¿Qué deseas registrar?</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{([
        ['package', 'Paquete', 'Requiere un viaje'],
        ['money', 'Envío de dinero', directTripMode ? 'Se agrega a este viaje' : 'Con viaje opcional'],
        ['mixed', 'Paquete y dinero', 'Incluye dinero en el paquete y requiere un viaje'],
        ...(!directTripMode && ['alvarez-travel', 'luxury-travel-point'].includes(activeStore?.slug || '') ? [['products', 'Solo productos de la tienda', 'Sin remesa, peso ni viaje']] as const : []),
      ] as const).map(([type, title, description]) => <button type="button" key={type} aria-pressed={operationType === type} onClick={() => setOperationType(type)} className={`rounded-2xl border p-4 text-left ${operationType === type ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-100' : 'border-slate-200'}`}><b className="block">{title}</b><span className="mt-1 block text-sm text-slate-500">{description}</span></button>)}</div>
    </section>
    {!requiresTrip && <section className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-900"><h2 className="font-black">{operationType === "products" ? "Entrega de productos de la tienda" : "Envío de dinero"}</h2><p className="mt-1 text-sm">{operationType === "products" ? activeStore?.slug === "luxury-travel-point"
        ? "Añade los productos de la tienda física y selecciona el destinatario para generar la factura."
        : "Añade los productos, asigna el destinatario y un repartidor. No hace falta enviar dinero. Se genera factura y una orden de tienda con su comisión." : "Registra el monto y la comisión, asigna un repartidor y gestiona la entrega. La operación tendrá su número y factura en la lista general."}</p></section>}
    {(requiresTrip || chooseOptionalTrip) && <>
      {tripError && <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 font-bold text-rose-700">{tripError}</div>}
      {openTrips.length === 0 || (directTripMode && !selectedTrip) ? <section className="mb-6 rounded-[2rem] border border-dashed border-slate-300 bg-white p-8 text-center">
        <Route className="mx-auto text-slate-300" size={48} /><h2 className="mt-3 text-xl font-black">{directTripMode ? 'Este viaje no admite nuevos envíos' : 'No hay viajes abiertos'}</h2>
        <p className="mt-2 text-slate-500">Crea un viaje abierto para registrar paquetes. Los envíos de dinero pueden registrarse sin viaje.</p>
        <Link href="/admin/shipping/trips/new" className="mt-4 inline-flex items-center gap-2 rounded-xl border px-4 py-3 font-bold"><Plus size={18} /> Crear viaje</Link>
      </section> : <section className="mb-6 rounded-[2rem] border bg-white p-5 shadow-sm">
        <h2 className="text-xl font-black">{chooseOptionalTrip ? "Viaje de la remesa (opcional)" : "Viaje del envío"}</h2>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {chooseOptionalTrip && <button type="button" aria-pressed={!selectedTrip} onClick={() => setMoneyTripId("")} className={`rounded-2xl border p-4 text-left font-bold ${!selectedTrip ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-100' : 'border-slate-200'}`}>Sin viaje</button>}
          {(directTripMode && selectedTrip ? [selectedTrip] : openTrips).map(trip => <button type="button" key={trip.id} onClick={() => chooseOptionalTrip ? setMoneyTripId(trip.id) : setSelectedTripId(trip.id)} aria-pressed={selectedTrip?.id === trip.id} className={`rounded-2xl border p-4 text-left ${selectedTrip?.id === trip.id ? 'border-blue-600 bg-blue-50' : 'border-slate-200'}`}>
          <div className="flex items-center justify-between gap-3"><b>Viaje {trip.trip_number} · {trip.name}</b>{selectedTrip?.id === trip.id && <CheckCircle2 size={20} className="text-blue-700" />}</div>
          <p className="mt-2 text-sm text-slate-600">{modeLabel(trip.transport_mode)} · {trip.origin || 'Origen sin definir'} → {trip.destination || 'Destino sin definir'}</p><p className="mt-1 text-xs text-slate-500">{formatDate(trip.departure_date)}</p>
        </button>)}</div>
        {!directTripMode && <Link href="/admin/shipping/trips/new" className="mt-4 inline-flex items-center gap-2 font-bold text-blue-700"><Plus size={18} /> Otro viaje</Link>}
      </section>}
      {requiresTrip && !selectedTrip && <p className="mb-5 rounded-2xl bg-amber-50 p-4 font-bold text-amber-800">Puedes registrar el cliente y el destinatario. Selecciona un viaje antes de guardar el envío.</p>}
    </>}
    {billing && <p className="mb-4 text-sm text-slate-700">
      Los servicios configurados se pueden agregar en «Cargos adicionales» de la factura.
      {canAccessAdminPath("/admin/shipping/settings", access?.storeMembership ?? null, isSuperAdmin) && <>
        {" "}<Link href="/admin/shipping/settings" className="font-semibold text-blue-700 underline">Administrar cargos</Link>
      </>}
    </p>}
    <ShipmentForm invoiceEntry={billing} saveBlocked={requiresTrip && !selectedTrip} storeSlug={activeStore?.slug} allowLuxuryPhysicalProducts={activeStore?.slug === "luxury-travel-point"} hasTrip={!!selectedTrip} allowRemittanceExtras={activeStore?.slug === "alvarez-travel"} allowMoneyDeliveryOptions={activeStore?.slug === "aguila" || activeStore?.slug === "alvarez-travel" || activeStore?.slug === "luxury-travel-point"} operationType={operationType} storeId={activeStore?.id || ''} drivers={drivers} settings={settings} countries={countries} provinces={provinces} municipalities={municipalities} locations={locations} serviceTypes={serviceTypes} rates={rates} extraFees={extraFees} initialCustomerId={initialCustomerId} initialRecipientId={initialRecipientId} submitting={submitting} onSubmit={submit} />
  </div></main>;
}
