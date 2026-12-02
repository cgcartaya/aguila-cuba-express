"use client";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Settings } from "lucide-react";
import { useRouter } from "next/navigation";

import ShipmentForm from "@/components/admin/shipping/ShipmentForm";
import ShipmentHistory from "@/components/admin/shipping/ShipmentHistory";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import { useStore } from "@/hooks/useStore";
import {
  getShipmentById,
  getShipmentFees,
  getShipmentItems,
  getShippingDriversByStoreId,
  updateShipment,
} from "@/lib/services/shipping";
import { getShippingConfiguration } from "@/lib/services/shipping-settings";
import type {
  Shipment,
  ShipmentFeeSelection,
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
} from "@/lib/shipping/types";

export default function EditShipmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();

  const {
    access,
    loading: accessLoading,
    isSuperAdmin,
    store: accessStore,
  } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();

  const [packageQuantity, setPackageQuantity] = useState(1);
  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [selectedFees, setSelectedFees] = useState<ShipmentFeeSelection[]>([]);
  const [drivers, setDrivers] = useState<ShippingDriver[]>([]);
  const [settings, setSettings] = useState<ShippingSettings | null>(null);
  const [countries, setCountries] = useState<ShippingCountry[]>([]);
  const [provinces, setProvinces] = useState<ShippingProvince[]>([]);
  const [municipalities, setMunicipalities] = useState<ShippingMunicipality[]>([]);
  const [locations, setLocations] = useState<ShippingLocation[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ShippingServiceType[]>([]);
  const [rates, setRates] = useState<ShippingRate[]>([]);
  const [extraFees, setExtraFees] = useState<ShippingExtraFee[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const activeStore = useMemo(
    () => (isSuperAdmin ? selectedStore || accessStore : accessStore),
    [accessStore, isSuperAdmin, selectedStore]
  );

  useEffect(() => {
    async function loadData() {
      if (!activeStore?.id) {
        setLoading(false);
        return;
      }

      setLoading(true);

      const [shipmentResult, feesResult, driversResult, config, itemsResult] =
        await Promise.all([
          getShipmentById(activeStore.id, id),
          getShipmentFees(id),
          getShippingDriversByStoreId(activeStore.id),
          getShippingConfiguration(activeStore.id),
          activeStore.slug === "xpress" ? getShipmentItems(activeStore.id, id) : null,
        ]);

      if (shipmentResult.error || !shipmentResult.data) {
        setErrorMessage("No se encontró el envío.");
        setShipment(null);
      } else if (itemsResult?.error) {
        setErrorMessage("No se pudo cargar el detalle del paquete.");
        setShipment(null);
      } else {
        const packageItem = itemsResult?.data?.find(item => item.item_type === "PACKAGE" && item.unit === "unidad");
        setPackageQuantity(Number(packageItem?.quantity ?? 1));
        setShipment(shipmentResult.data);
      }

      setSelectedFees(
        (feesResult.data || []).map((fee) => ({
          fee_id: fee.fee_id,
          fee_name: fee.fee_name,
          calculation_type: fee.calculation_type,
          quantity: Number(fee.quantity ?? 1),
          configured_amount: Number(fee.configured_amount),
          calculated_amount: Number(fee.calculated_amount),
        }))
      );
      setDrivers(driversResult.data || []);
      setSettings(config.settings);
      setCountries(config.countries);
      setProvinces(config.provinces);
      setMunicipalities(config.municipalities);
      setLocations(config.locations);
      setServiceTypes(config.serviceTypes);
      setRates(config.rates);
      setExtraFees(config.extraFees);
      setLoading(false);
    }

    if (!accessLoading && !storeLoading) void loadData();
  }, [accessLoading, storeLoading, activeStore?.id, activeStore?.slug, id]);

  async function submit(input: ShipmentInput) {
    if (!activeStore?.id || !shipment) {
      throw new Error("No se pudo resolver el envío.");
    }

    if (input.contains_package && !shipment.contains_package && !shipment.trip_id) throw new Error("Para registrar un paquete, crea una operación con viaje.");
    setSubmitting(true);
    const { error } = await updateShipment(
      activeStore.id,
      shipment.id,
      // ShipmentForm no expone el campo trip_id, así que hay que preservar
      // explícitamente el viaje actual del envío. Si no se hace, input.trip_id
      // llega undefined y save() lo convierte en null, desvinculando el envío
      // de su viaje en cada edición y rompiendo el consecutivo (trip_order).
      { ...input, trip_id: shipment.trip_id },
      access?.profile?.id
    );
    setSubmitting(false);

    if (error) throw new Error(error.message);

    // Antes esto mandaba siempre a /admin/shipping (dashboard general),
    // sacando al usuario del viaje que estaba viendo. Ahora vuelve a la
    // vista del viaje al que pertenece el envío, igual que hace la
    // pantalla de "Nuevo envío".
    if (shipment.trip_id) {
      router.push(`/admin/shipping/trips/${shipment.trip_id}`);
    } else {
      router.push(input.contains_money && !input.contains_package ? "/admin/shipping/shipments?content=money" : "/admin/shipping/shipments");
    }
    router.refresh();
  }

  if (loading || accessLoading || storeLoading) {
    return (
      <main className="p-10 text-center font-bold text-slate-500">
        <Loader2 className="mx-auto mb-3 animate-spin" />
        Cargando envío...
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 p-4 pb-24 md:p-6">
      <div className="mx-auto max-w-6xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/admin/shipping"
            className="inline-flex items-center gap-2 rounded-2xl border bg-white px-4 py-2.5 text-sm font-black"
          >
            <ArrowLeft size={18} />
            Volver
          </Link>

          <Link
            href="/admin/shipping/settings"
            className="inline-flex items-center gap-2 rounded-2xl border bg-white px-4 py-2.5 text-sm font-black"
          >
            <Settings size={18} />
            Ajustes
          </Link>
        </div>

        {errorMessage || !shipment ? (
          <div className="rounded-3xl bg-red-50 p-8 text-center font-bold text-red-700">
            {errorMessage || "Envío no disponible."}
          </div>
        ) : (
          <>
            <div className="mb-6">
              <p className="text-sm font-black text-blue-700">Operaciones</p>
              <h1 className="text-3xl font-black text-[#061b3a]">
                Editar envío
              </h1>
              <p className="text-sm font-semibold text-slate-500">
                {shipment.tracking_code}
              </p>
            </div>

            {shipment.billing_folio_id ? <div className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
              <p className="font-black">Este envío se creó desde un folio de Facturación.</p>
              <p className="mt-1 text-sm">El precio, los pagos y el cliente se cambian editando el folio. Aquí puedes cambiar el estado, el viaje y el repartidor desde la lista de envíos o el viaje.</p>
              <Link href="/admin/facturacion" className="mt-4 inline-flex rounded-2xl bg-[#061b3a] px-4 py-2.5 text-sm font-black text-white">Ir a Facturación</Link>
            </div> : <ShipmentForm storeSlug={activeStore?.slug} allowLuxuryPhysicalProducts={activeStore?.slug === "luxury-travel-point"} hasTrip={!!shipment.trip_id} allowRemittanceExtras={activeStore?.slug === "alvarez-travel"} allowMoneyDeliveryOptions={activeStore?.slug === "aguila" || activeStore?.slug === "alvarez-travel" || activeStore?.slug === "luxury-travel-point"}
          storeId={activeStore?.id || ""}
              shipment={shipment}
              drivers={drivers}
              settings={settings}
              countries={countries}
              provinces={provinces}
              municipalities={municipalities}
              locations={locations}
              serviceTypes={serviceTypes}
              rates={rates}
              extraFees={extraFees}
              initialPackageQuantity={packageQuantity}
              initialSelectedFees={selectedFees}
              initialCustomerId={shipment.customer_id ?? ""}
              initialRecipientId={shipment.recipient_id ?? ""}
              submitting={submitting}
              onSubmit={submit}
            />}

            {activeStore?.id && (
              <div className="mt-6">
                <ShipmentHistory storeId={activeStore.id} shipmentId={shipment.id} />
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
