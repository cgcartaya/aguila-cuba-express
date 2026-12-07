"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  DollarSign,
  Edit3,
  Globe2,
  Loader2,
  MapPinned,
  MoreHorizontal,
  PackageOpen,
  Plus,
  Power,
  PowerOff,
  Save,
  Send,
  Settings2,
  Tags,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";

import { ALVAREZ_STORE_ID, isAlvarezShippingService } from "@/lib/shipping/alvarez-policy";
import { useAdminAccess } from "@/hooks/useAdminAccess";
import WfZasCustomsCatalog from "@/components/admin/shipping/WfZasCustomsCatalog";
import CustomsCatalog from "@/components/admin/shipping/CustomsCatalog";
import { providerAccess, shippingProvidersHref } from "@/lib/admin/navigation-access";
import { useStore } from "@/hooks/useStore";
import { invalidatePublicConfig } from "@/lib/cache/invalidate-public-config";
import {
  createCountry,
  createExtraFee,
  createLocation,
  createMunicipality,
  createProvince,
  createServiceType,
  deleteShippingConfigItem,
  deleteShippingRate,
  updateAllRatesMinimumWeight,
  updateServiceRatePerLb,
  getShippingConfiguration,
  renameShippingServiceType,
  setShippingConfigItemActive,
  updateActiveShipmentsStatusBulk,
  updateExtraFee,
  updateShippingRatePricing,
  upsertShippingRatesBulk,
  upsertShippingSettings,
} from "@/lib/services/shipping-settings";
import type {
  ShippingCountry,
  ShippingExtraFee,
  ShippingLocation,
  ShippingMunicipality,
  ShippingProvince,
  ShippingRate,
  ShippingServiceType,
  ShippingSettings,
} from "@/lib/shipping/types";
import AdminPageHeader from "@/components/admin/ui/AdminPageHeader";

export default function ShippingSettingsPage() {
  const {
    access,
    loading: accessLoading,
    isSuperAdmin,
    store: accessStore,
  } = useAdminAccess();
  const { store: selectedStore, loading: storeLoading } = useStore();

  const activeStore = useMemo(
    () => (isSuperAdmin ? selectedStore || accessStore : accessStore),
    [accessStore, isSuperAdmin, selectedStore],
  );

  if (accessLoading || storeLoading) return <p className="p-6" role="status">Cargando ajustes de envíos…</p>;
  if (!activeStore) return <p className="p-6">Selecciona una empresa.</p>;
  const canManageProviders = providerAccess(activeStore, access?.storeMembership, isSuperAdmin).shipping;
  return <AgencyShippingSettings key={activeStore.id} activeStore={activeStore} canManageProviders={canManageProviders} />;
}

const settingsSections = [
  ["rates", "Tarifas"],
  ["services", "Modalidades"],
  ["destinations", "Destinos"],
  ["general", "General y remesas"],
  ["fees", "Cargos adicionales"],
  ["customs", "Aranceles"],
  ["operations", "Estado de envíos"],
] as const;

const coverageLabels = {
  country: "País completo",
  province: "Provincia",
  municipality: "Municipio",
  location: "Lugar operativo",
};
const normalizeSearch = (value: string) =>
  value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
const billingLabels = { per_lb: "Por libra", fixed: "Precio fijo", percentage: "Porcentaje" };
const transportLabels = { air: "Aéreo", sea: "Marítimo", express: "Express", ground: "Terrestre", other: "Otro" };

function AgencyShippingSettings({ activeStore, canManageProviders }: {
  activeStore: { id: string; name: string; slug: string };
  canManageProviders: boolean;
}) {
  const [section, setSection] = useState<(typeof settingsSections)[number][0]>("rates");
  const [creatingRates, setCreatingRates] = useState(false);
  const [batchRates, setBatchRates] = useState(false);
  const [creatingService, setCreatingService] = useState(false);
  const [serviceSearch, setServiceSearch] = useState("");
  const [serviceBillingFilter, setServiceBillingFilter] = useState("");
  const [serviceStatusFilter, setServiceStatusFilter] = useState("");
  const [editingRate, setEditingRate] = useState<ShippingRate | null>(null);
  const rateServices = (service: ShippingServiceType) =>
    service.is_active && service.billing_mode !== "percentage" && service.code.toLowerCase() !== "money";
  const isAlvarez = activeStore?.id === ALVAREZ_STORE_ID;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingRateId, setDeletingRateId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  const [settings, setSettings] = useState<ShippingSettings | null>(null);
  const [countries, setCountries] = useState<ShippingCountry[]>([]);
  const [provinces, setProvinces] = useState<ShippingProvince[]>([]);
  const [municipalities, setMunicipalities] = useState<ShippingMunicipality[]>(
    [],
  );
  const [locations, setLocations] = useState<ShippingLocation[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ShippingServiceType[]>([]);
  const [rates, setRates] = useState<ShippingRate[]>([]);
  const [extraFees, setExtraFees] = useState<ShippingExtraFee[]>([]);

  const [selectedCountryId, setSelectedCountryId] = useState("");
  const [selectedProvinceId, setSelectedProvinceId] = useState("");
  const [selectedMunicipalityId, setSelectedMunicipalityId] = useState("");

  const [countryName, setCountryName] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [provinceName, setProvinceName] = useState("");
  const [provinceCode, setProvinceCode] = useState("");
  const [municipalityName, setMunicipalityName] = useState("");
  const [municipalityCode, setMunicipalityCode] = useState("");
  const [locationName, setLocationName] = useState("");
  const [legacyCode, setLegacyCode] = useState("");

  const [renamingServiceId, setRenamingServiceId] = useState<string | null>(null);
  const [newServiceName, setNewServiceName] = useState("");
  const [newCountryName, setNewCountryName] = useState("");
  const [newCountryCode, setNewCountryCode] = useState("");
  const [addingRateCountry, setAddingRateCountry] = useState(false);
  const [serviceName, setServiceName] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [legacyPrefix, setLegacyPrefix] = useState("");
  const [billingMode, setBillingMode] = useState<
    "per_lb" | "fixed" | "percentage"
  >("per_lb");

  const [rateScope, setRateScope] = useState<
    "country" | "province" | "municipality" | "location"
  >("country");
  const [selectedRateCountryIds, setSelectedRateCountryIds] = useState<
    string[]
  >([]);
  const [selectedRateProvinceIds, setSelectedRateProvinceIds] = useState<
    string[]
  >([]);
  const [selectedRateMunicipalityIds, setSelectedRateMunicipalityIds] =
    useState<string[]>([]);
  const [selectedRateLocationIds, setSelectedRateLocationIds] = useState<
    string[]
  >([]);
  const [municipalityProvinceFilters, setMunicipalityProvinceFilters] =
    useState<string[]>([]);
  const [rateTerritorySearch, setRateTerritorySearch] = useState("");
  const [selectedRateServiceIds, setSelectedRateServiceIds] = useState<
    string[]
  >([]);
  const [rateTransportMode, setRateTransportMode] = useState<
    ShippingRate["transport_mode"] | ""
  >("");
  const [ratePerLb, setRatePerLb] = useState(0);
  const [weightThreshold, setWeightThreshold] = useState("");
  const [thresholdRate, setThresholdRate] = useState("");
  const [minimumWeight, setMinimumWeight] = useState(0);
  const [maximumWeight, setMaximumWeight] = useState("");
  const [minimumCharge, setMinimumCharge] = useState(0);
  const [fixedFee, setFixedFee] = useState(0);
  const [estimatedDaysMin, setEstimatedDaysMin] = useState(7);
  const [estimatedDaysMax, setEstimatedDaysMax] = useState(15);
  const [ratePriority, setRatePriority] = useState(100);
  const selectedServices = serviceTypes.filter(service => selectedRateServiceIds.includes(service.id));
  const serviceResults = serviceTypes.filter(service =>
    normalizeSearch(service.name).includes(normalizeSearch(serviceSearch)) &&
    (!serviceBillingFilter || service.billing_mode === serviceBillingFilter) &&
    (!serviceStatusFilter || service.is_active === (serviceStatusFilter === "active")),
  );
  const fixedOnly = selectedServices.length > 0 && selectedServices.every(service => service.billing_mode === "fixed");
  const [showAllRateTerritories, setShowAllRateTerritories] = useState(false);
  const [showAllRateServices, setShowAllRateServices] = useState(false);
  const [updatingGlobalStatus, setUpdatingGlobalStatus] = useState(false);

  const [feeName, setFeeName] = useState("");
  const [feeCode, setFeeCode] = useState("");
  const [feeAmount, setFeeAmount] = useState(0);
  const [feeType, setFeeType] = useState<"fixed" | "per_lb" | "percentage">(
    "fixed",
  );
  const [editingFeeId, setEditingFeeId] = useState<string | null>(null);

  const [expandedLists, setExpandedLists] = useState<Record<string, boolean>>({
    countries: false,
    provinces: false,
    municipalities: false,
    locations: false,
  });

  const visibleProvinces = provinces.filter(
    (province) => province.country_id === selectedCountryId,
  );
  const visibleMunicipalities = municipalities.filter(
    (municipality) => municipality.province_id === selectedProvinceId,
  );
  const selectedProvinceMunicipalityIds = new Set(
    municipalities
      .filter((municipality) => municipality.province_id === selectedProvinceId)
      .map((municipality) => municipality.id),
  );

  const visibleLocations = locations.filter((location) =>
    selectedProvinceMunicipalityIds.has(location.municipality_id),
  );

  const activeRateCountries = countries.filter((item) => item.is_active);
  const activeRateProvinces = provinces.filter((item) => item.is_active);
  const activeRateMunicipalities = municipalities.filter(
    (item) => item.is_active,
  );
  const activeRateLocations = locations.filter((item) => item.is_active);

  const selectedRateTargetIds =
    rateScope === "country"
      ? selectedRateCountryIds
      : rateScope === "province"
        ? selectedRateProvinceIds
        : rateScope === "municipality"
          ? selectedRateMunicipalityIds
          : selectedRateLocationIds;

  const targetCatalog = { country: countries, province: provinces, municipality: municipalities, location: locations };
  const selectedTargetNames = targetCatalog[rateScope]
    .filter(target => selectedRateTargetIds.includes(target.id))
    .map(target => target.name);

  const rateTerritoryItems = (() => {
    const search = normalizeSearch(rateTerritorySearch);

    if (rateScope === "country") {
      return activeRateCountries
        .map((item) => ({
          id: item.id,
          label: item.name,
          description: item.code,
        }))
        .filter(
          (item) =>
            !search ||
            normalizeSearch(`${item.label} ${item.description}`).includes(search),
        );
    }

    if (rateScope === "province") {
      return activeRateProvinces
        .map((item) => ({
          id: item.id,
          label: item.name,
          description:
            countries.find((country) => country.id === item.country_id)?.name ||
            "Provincia",
        }))
        .filter(
          (item) =>
            !search ||
            normalizeSearch(`${item.label} ${item.description}`).includes(search),
        );
    }

    if (rateScope === "municipality") {
      return activeRateMunicipalities
        .filter((item) =>
          municipalityProvinceFilters.length
            ? municipalityProvinceFilters.includes(item.province_id)
            : true,
        )
        .map((item) => ({
          id: item.id,
          label: item.name,
          description:
            provinces.find((province) => province.id === item.province_id)
              ?.name || "Municipio",
        }))
        .filter(
          (item) =>
            !search ||
            normalizeSearch(`${item.label} ${item.description}`).includes(search),
        );
    }

    return activeRateLocations
      .map((item) => {
        const municipality = municipalities.find(
          (municipality) => municipality.id === item.municipality_id,
        );
        const province = provinces.find(
          (province) => province.id === municipality?.province_id,
        );
        return {
          id: item.id,
          label: item.name,
          description: [municipality?.name, province?.name, item.legacy_code]
            .filter(Boolean)
            .join(" · "),
        };
      })
      .filter(
        (item) =>
          !search ||
          normalizeSearch(`${item.label} ${item.description}`).includes(search),
      );
  })();

  function applyConfiguration(result: Awaited<ReturnType<typeof getShippingConfiguration>>) {
    if (result.error) {
      setMessage(result.error.message || "No se pudo cargar la configuración.");
      setIsError(true);
    }

    const resolvedSettings = result.settings || {
      id: "",
      store_id: activeStore.id,
      default_country_id: null,
      default_province_id: null,
      currency: "USD",
      phone_digits_min: 8,
      phone_digits_max: 15,
      default_rate_per_lb: 0,
      money_threshold: 1000,
      money_rate_below_threshold: 8,
      money_rate_at_or_above_threshold: 5,
      allow_manual_discount: true,
      maximum_manual_discount: null,
    };

    setSettings(resolvedSettings);
    setCountries(result.countries);
    setProvinces(result.provinces);
    setMunicipalities(result.municipalities);
    setLocations(result.locations);
    setServiceTypes(result.serviceTypes);
    setRates(result.rates);
    setExtraFees(result.extraFees);

    const initialCountry =
      selectedCountryId ||
      resolvedSettings.default_country_id ||
      result.countries[0]?.id ||
      "";

    const initialProvince =
      selectedProvinceId ||
      resolvedSettings.default_province_id ||
      result.provinces.find((item) => item.country_id === initialCountry)?.id ||
      "";

    const initialMunicipality =
      selectedMunicipalityId ||
      result.municipalities.find((item) => item.province_id === initialProvince)
        ?.id ||
      "";

    setSelectedCountryId(initialCountry);
    setSelectedProvinceId(initialProvince);
    setSelectedMunicipalityId(initialMunicipality);
    setLoading(false);
  }

  async function load() {
    applyConfiguration(await getShippingConfiguration(activeStore.id));
  }

  useEffect(() => {
    let current = true;
    void getShippingConfiguration(activeStore.id).then(result => {
      if (current) applyConfiguration(result);
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStore.id]);

  async function runAction(
    action: () => Promise<{ error: { message?: string } | null }>,
    successMessage: string,
  ) {
    setSaving(true);
    setMessage("");
    setIsError(false);

    try {
      const result = await action();

      if (result.error) {
        throw new Error(result.error.message || "No se pudo guardar.");
      }

      if (activeStore?.id) {
        await invalidatePublicConfig(activeStore.id, ["public-quote-config"]);
      }
      setMessage(successMessage);
      await load();
      return true;
    } catch (error) {
      const readable =
        error instanceof Error
          ? error.message
          : "No se pudo guardar el cambio.";
      setMessage(readable);
      setIsError(true);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function changeItemStatus(
    table:
      | "shipping_countries"
      | "shipping_provinces"
      | "shipping_municipalities"
      | "shipping_locations",
    id: string,
    currentActive: boolean,
    label: string,
  ) {
    await runAction(
      () => setShippingConfigItemActive(table, id, !currentActive),
      `${label} ${currentActive ? "desactivado" : "activado"}.`,
    );
  }

  async function permanentlyDeleteItem(
    table:
      | "shipping_countries"
      | "shipping_provinces"
      | "shipping_municipalities"
      | "shipping_locations",
    id: string,
    label: string,
  ) {
    const confirmed = window.confirm(
      `¿Eliminar definitivamente "${label}"?\n\n` +
        "Hazlo solamente si fue creado por error y todavía no se usa. " +
        "Si tiene datos relacionados, Supabase bloqueará la eliminación.",
    );

    if (!confirmed) return;

    await runAction(
      () => deleteShippingConfigItem(table, id),
      `${label} eliminado definitivamente.`,
    );
  }

  function toggleList(key: string) {
    setExpandedLists((current) => ({
      ...current,
      [key]: !current[key],
    }));
  }

  function toggleRateTarget(id: string) {
    const toggle = (current: string[]) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id];

    if (rateScope === "country") setSelectedRateCountryIds(toggle);
    if (rateScope === "province") setSelectedRateProvinceIds(toggle);
    if (rateScope === "municipality") setSelectedRateMunicipalityIds(toggle);
    if (rateScope === "location") setSelectedRateLocationIds(toggle);
  }

  function selectAllRateTargets() {
    const ids = rateTerritoryItems.map((item) => item.id);
    if (rateScope === "country") setSelectedRateCountryIds(ids);
    if (rateScope === "province") setSelectedRateProvinceIds(ids);
    if (rateScope === "municipality") setSelectedRateMunicipalityIds(ids);
    if (rateScope === "location") setSelectedRateLocationIds(ids);
  }

  function clearRateTargets() {
    if (rateScope === "country") setSelectedRateCountryIds([]);
    if (rateScope === "province") setSelectedRateProvinceIds([]);
    if (rateScope === "municipality") setSelectedRateMunicipalityIds([]);
    if (rateScope === "location") setSelectedRateLocationIds([]);
  }

  function toggleRateService(id: string) {
    setSelectedRateServiceIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }

  function startRateForService(serviceId?: string, transport: ShippingRate["transport_mode"] | "" = "") {
    setEditingRate(null);
    setRateScope("country");
    setSelectedRateCountryIds([]);
    setSelectedRateProvinceIds([]);
    setSelectedRateMunicipalityIds([]);
    setSelectedRateLocationIds([]);
    setMunicipalityProvinceFilters([]);
    setSelectedRateServiceIds(serviceId ? [serviceId] : []);
    setBatchRates(false);
    setRateTerritorySearch("");
    setShowAllRateTerritories(false);
    setShowAllRateServices(false);
    setAddingRateCountry(false);
    setRatePerLb(0);
    setFixedFee(0);
    setMinimumWeight(0);
    setMaximumWeight("");
    setMinimumCharge(0);
    setWeightThreshold("");
    setThresholdRate("");
    setEstimatedDaysMin(7);
    setEstimatedDaysMax(15);
    setRatePriority(100);
    setRateTransportMode(isAlvarez ? "air" : transport);
    setCreatingRates(true);
    setSection("rates");
  }

  function selectCountryForRate(id: string) {
    setSelectedRateCountryIds(current => {
      if (!batchRates) return [id];
      return current.includes(id) ? current : [...current, id];
    });
    setRateTerritorySearch("");
    setNewCountryName("");
    setNewCountryCode("");
    setAddingRateCountry(false);
  }

  async function addCountryForRate() {
    const name = newCountryName.trim();
    const code = newCountryCode.trim().toUpperCase();
    if (saving || !name || !/^[A-Z]{2}$/.test(code)) return;
    const country = countries.find(item => item.code.trim().toUpperCase() === code);
    if (country?.is_active) {
      selectCountryForRate(country.id);
      return;
    }
    if (country) {
      setMessage(`${country.name} está desactivado. Actívalo en Destinos para poder seleccionarlo.`);
      setIsError(true);
      return;
    }

    await runAction(async () => {
      const result = await createCountry(activeStore.id, name, code);
      if (result.data) selectCountryForRate(result.data.id);
      return result;
    }, `${name} se agregó y quedó seleccionado para esta tarifa.`);
  }

  function pickRateTarget(id: string) {
    const ids = id ? [id] : [];
    if (rateScope === "country") setSelectedRateCountryIds(ids);
    if (rateScope === "province") setSelectedRateProvinceIds(ids);
    if (rateScope === "municipality") setSelectedRateMunicipalityIds(ids);
    if (rateScope === "location") setSelectedRateLocationIds(ids);
    setRateTerritorySearch("");
  }

  function toggleBatchRates() {
    if (batchRates) {
      setSelectedRateCountryIds(ids => ids.slice(0, 1));
      setSelectedRateProvinceIds(ids => ids.slice(0, 1));
      setSelectedRateMunicipalityIds(ids => ids.slice(0, 1));
      setSelectedRateLocationIds(ids => ids.slice(0, 1));
      setSelectedRateServiceIds(ids => ids.slice(0, 1));
    }
    setRateTerritorySearch("");
    setBatchRates(!batchRates);
  }

  async function saveBulkRates() {
    if (saving || !activeStore?.id || !rateTransportMode) return;
    const transportMode = rateTransportMode;

    const combinations =
      selectedRateTargetIds.length * selectedRateServiceIds.length;

    if (!combinations) {
      setMessage("Selecciona al menos un destino y una modalidad.");
      setIsError(true);
      return;
    }

    if (!fixedOnly && selectedServices.some(service => service.billing_mode === "fixed")) {
      setMessage("Guarda las tarifas de precio fijo y las de precio por libra en operaciones distintas.");
      setIsError(true);
      return;
    }

    const confirmed = window.confirm(
      `Se guardarán ${combinations} combinaciones de tarifa.\n\n` +
        `${selectedRateTargetIds.length} territorio(s) × ` +
        `${selectedRateServiceIds.length} modalidad(es).\n\n` +
        `Transporte: ${transportLabels[transportMode]}.\n` +
        (fixedOnly ? `Precio fijo: $${fixedFee.toFixed(2)}.` : `Tarifa: $${ratePerLb.toFixed(2)} por libra.`),
    );

    if (!confirmed) return;

    const saved = await runAction(
      () =>
        upsertShippingRatesBulk({
          store_id: activeStore.id,
          scope_type: rateScope,
          target_ids: selectedRateTargetIds,
          service_type_ids: selectedRateServiceIds,
          transport_mode: transportMode,
          rate_per_lb: fixedOnly ? 0 : ratePerLb,
          weight_threshold_lb: fixedOnly || weightThreshold === "" ? null : Number(weightThreshold),
          rate_at_or_above_threshold: fixedOnly || thresholdRate === "" ? null : Number(thresholdRate),
          minimum_weight_lb: minimumWeight,
          maximum_weight_lb:
            maximumWeight === "" ? null : Number(maximumWeight),
          minimum_charge: minimumCharge,
          fixed_fee: fixedFee,
          estimated_days_min: estimatedDaysMin,
          estimated_days_max: estimatedDaysMax,
          priority: ratePriority,
        }),
      combinations === 1 ? "Tarifa guardada." : `${combinations} combinaciones de tarifa guardadas.`,
    );
    if (saved) setCreatingRates(false);
  }

  async function removeRate(rate: ShippingRate) {
    if (!activeStore?.id) return;

    const territory =
      rate.scope_type === "country"
        ? countries.find((item) => item.id === rate.country_id)?.name
        : rate.scope_type === "province"
          ? provinces.find((item) => item.id === rate.province_id)?.name
          : rate.scope_type === "municipality"
            ? municipalities.find((item) => item.id === rate.municipality_id)
                ?.name
            : locations.find((item) => item.id === rate.location_id)?.name;
    const service = serviceTypes.find(
      (item) => item.id === rate.service_type_id,
    )?.name;
    const method =
      rate.transport_mode === "air"
        ? "Aéreo"
        : rate.transport_mode === "sea"
          ? "Marítimo"
          : rate.transport_mode === "express"
            ? "Express"
            : rate.transport_mode;

    const confirmed = window.confirm(
      `¿Eliminar esta tarifa?\n\n${territory || "Territorio"} · ${service || "Servicio"} · ${method}\n$${Number(rate.rate_per_lb || 0).toFixed(2)}/lb\n\nEl cotizador público dejará de usarla inmediatamente. Esta acción no se puede deshacer.`,
    );

    if (!confirmed) return;

    setDeletingRateId(rate.id);
    await runAction(
      () => deleteShippingRate(activeStore.id, rate.id),
      "Tarifa eliminada correctamente.",
    );
    setDeletingRateId(null);
  }

  async function bulkUpdateMinimumWeight() {
    if (!activeStore?.id || !rates.length) return;

    const input = window.prompt(
      `Vas a cambiar el peso mínimo facturable en las ${rates.length} tarifa(s) configuradas, sin tocar el precio por libra ni el cobro mínimo de cada una.\n\nEscribe el nuevo peso mínimo en libras:`,
      "1",
    );

    if (input === null) return;

    const minimumWeightLb = Number(input.replace(",", "."));

    if (!Number.isFinite(minimumWeightLb) || minimumWeightLb < 0) {
      setMessage("Escribe un peso mínimo válido (0 o mayor).");
      setIsError(true);
      return;
    }

    const confirmed = window.confirm(
      `¿Aplicar ${minimumWeightLb} lb como peso mínimo facturable a las ${rates.length} tarifa(s) de esta tienda? Esta acción no se puede deshacer.`,
    );

    if (!confirmed) return;

    await runAction(
      () => updateAllRatesMinimumWeight(activeStore.id, minimumWeightLb),
      `Peso mínimo actualizado a ${minimumWeightLb} lb en ${rates.length} tarifa(s).`,
    );
  }

  async function bulkUpdateServicePrice(serviceId: string, transportMode: string, ratePerLb: number, count: number) {
    if (!activeStore?.id) return false;
    const service = serviceTypes.find((item) => item.id === serviceId);
    const method = transportLabels[transportMode as keyof typeof transportLabels] || transportMode;
    const confirmed = window.confirm(
      `¿Cambiar el precio de "${service?.name || "Modalidad"}" (${method}) a $${ratePerLb.toFixed(2)}/lb en sus ${count} destino(s)?\n\nEl cargo de entrega de cada destino no cambia. Se aplica a los pedidos nuevos desde ahora; los pedidos ya hechos conservan su precio.`,
    );
    if (!confirmed) return false;
    return runAction(
      () => updateServiceRatePerLb(activeStore.id, serviceId, transportMode, ratePerLb),
      `Precio de ${service?.name || "la modalidad"} actualizado a $${ratePerLb.toFixed(2)}/lb en ${count} destino(s).`,
    );
  }

  async function changeGlobalShipmentStatus(
    status: "in_transit" | "received_cuba" | "out_for_delivery",
    label: string,
  ) {
    if (!activeStore?.id) return;

    const confirmed = window.confirm(
      `¿Cambiar todos los envíos activos a "${label}"?\n\n` +
        "No se modificarán envíos entregados, con incidencia o en papelera.",
    );

    if (!confirmed) return;

    setUpdatingGlobalStatus(true);
    setMessage("");
    setIsError(false);

    try {
      const result = await updateActiveShipmentsStatusBulk(
        activeStore.id,
        status,
      );

      if (result.error) {
        throw new Error(
          result.error.message || "No se pudo cambiar el estado general.",
        );
      }

      const count = result.data?.length || 0;
      setMessage(
        count > 0
          ? `${count} envío(s) actualizado(s) a "${label}".`
          : "No había envíos activos que necesitaran cambio.",
      );
    } catch (error) {
      setIsError(true);
      setMessage(
        error instanceof Error
          ? error.message
          : "No se pudo cambiar el estado general.",
      );
    } finally {
      setUpdatingGlobalStatus(false);
    }
  }

  function startEditingFee(fee: ShippingExtraFee) {
    setEditingFeeId(fee.id);
    setFeeName(fee.name);
    setFeeCode(fee.code);
    setFeeAmount(Number(fee.amount || 0));
    setFeeType(fee.calculation_type);
    setMessage("");
    setIsError(false);
  }

  function cancelEditingFee() {
    setEditingFeeId(null);
    setFeeName("");
    setFeeCode("");
    setFeeAmount(0);
    setFeeType("fixed");
  }

  async function saveFee() {
    if (!activeStore?.id) return;

    if (!feeName.trim() || !feeCode.trim()) {
      setMessage("Escribe el nombre y el código del fee.");
      setIsError(true);
      return;
    }

    const action = editingFeeId
      ? () =>
          updateExtraFee(editingFeeId, {
            store_id: activeStore.id,
            name: feeName,
            code: feeCode,
            amount: feeAmount,
            calculation_type: feeType,
          })
      : () =>
          createExtraFee({
            store_id: activeStore.id,
            name: feeName,
            code: feeCode,
            amount: feeAmount,
            calculation_type: feeType,
          });

    await runAction(
      action,
      editingFeeId ? "Fee actualizado." : "Fee guardado.",
    );

    cancelEditingFee();
  }

  async function toggleFeeStatus(fee: ShippingExtraFee) {
    await runAction(
      () =>
        setShippingConfigItemActive(
          "shipping_extra_fees",
          fee.id,
          !fee.is_active,
        ),
      fee.is_active ? "Fee desactivado." : "Fee activado.",
    );
  }

  async function deleteFee(fee: ShippingExtraFee) {
    const confirmed = window.confirm(
      `¿Eliminar definitivamente "${fee.name}"?\n\n` +
        "Úsalo solamente si fue creado por error. Si ya está relacionado con " +
        "operaciones anteriores, Supabase puede bloquear la eliminación.",
    );

    if (!confirmed) return;

    await runAction(
      () => deleteShippingConfigItem("shipping_extra_fees", fee.id),
      "Fee eliminado.",
    );

    if (editingFeeId === fee.id) {
      cancelEditingFee();
    }
  }

  if (loading && !settings) {
    return (
      <main className="p-10 text-center font-bold text-slate-500">
        <Loader2 className="mx-auto mb-3 animate-spin" />
        Cargando ajustes de envíos...
      </main>
    );
  }

  if (!activeStore || !settings) {
    return (
      <main className="p-10 text-center font-bold text-slate-500">
        Selecciona una empresa.
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 p-4 pb-24 md:p-6">
      <div className="mx-auto max-w-7xl">
        <AdminPageHeader eyebrow="Envíos" title="Ajustes de envíos" description="Configura destinos, servicios, tarifas y fees." />

        <nav aria-label="Secciones de ajustes de envíos" className="mb-5 flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-2">
          {settingsSections.map(([key, label]) => (
            <button key={key} type="button" aria-current={section === key ? "page" : undefined}
              onClick={() => setSection(key)}
              className={`rounded-xl px-4 py-2.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-blue-600 ${section === key ? "bg-[#061b3a] text-white" : "text-slate-700 hover:bg-slate-100"}`}>
              {label}
            </button>
          ))}
          {canManageProviders && <Link href={shippingProvidersHref}
            className="rounded-xl px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600">
            Proveedores
          </Link>}
        </nav>

        {section === "customs" && (activeStore.slug === "wf-cago"
          ? <WfZasCustomsCatalog storeId={activeStore.id} canEdit /> : <CustomsCatalog storeId={activeStore.id} />)}

        {message && (
          <div role={isError ? "alert" : "status"}
            className={`mb-5 rounded-2xl p-4 text-sm font-black ${
              isError
                ? "border border-red-100 bg-red-50 text-red-700"
                : "border border-emerald-100 bg-emerald-50 text-emerald-700"
            }`}
          >
            {message}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-6" aria-busy={loading || saving}>
          <SettingsCard
            hidden={section !== "general"}
            title="Configuración general"
            icon={<Settings2 />}
            className="order-1 lg:col-span-2 xl:col-span-6"
          >
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <Field label="País predeterminado">
                <select
                  value={settings.default_country_id || ""}
                  onChange={(event) => {
                    const countryId = event.target.value || null;

                    setSettings((current) =>
                      current
                        ? {
                            ...current,
                            default_country_id: countryId,
                            default_province_id: null,
                          }
                        : current,
                    );

                    setSelectedCountryId(countryId || "");
                    setSelectedProvinceId("");
                    setSelectedMunicipalityId("");
                  }}
                  className={inputClass}
                >
                  <option value="">Sin predeterminar</option>
                  {countries.map((country) => (
                    <option key={country.id} value={country.id}>
                      {country.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Provincia predeterminada">
                <select
                  value={settings.default_province_id || ""}
                  onChange={(event) => {
                    const provinceId = event.target.value || null;

                    setSettings((current) =>
                      current
                        ? {
                            ...current,
                            default_province_id: provinceId,
                          }
                        : current,
                    );

                    setSelectedProvinceId(provinceId || "");
                    setSelectedMunicipalityId("");
                  }}
                  className={inputClass}
                >
                  <option value="">Sin predeterminar</option>
                  {provinces
                    .filter(
                      (province) =>
                        !settings.default_country_id ||
                        province.country_id === settings.default_country_id,
                    )
                    .map((province) => (
                      <option key={province.id} value={province.id}>
                        {province.name}
                      </option>
                    ))}
                </select>
              </Field>

              <Field label="Moneda">
                <input
                  value={settings.currency}
                  onChange={(event) =>
                    setSettings((current) =>
                      current
                        ? {
                            ...current,
                            currency: event.target.value.toUpperCase(),
                          }
                        : current,
                    )
                  }
                  className={inputClass}
                />
              </Field>

              <Field label="Máximo de dígitos del teléfono">
                <input
                  type="number"
                  min="6"
                  max="20"
                  value={settings.phone_digits_max}
                  onChange={(event) =>
                    setSettings((current) =>
                      current
                        ? {
                            ...current,
                            phone_digits_max: Number(event.target.value),
                          }
                        : current,
                    )
                  }
                  className={inputClass}
                />
              </Field>
            </div>

            <div className="mt-5 rounded-3xl border border-emerald-100 bg-emerald-50 p-4">
              <h3 className="font-black text-emerald-950">
                Reglas para envío de dinero
              </h3>
              <p className="mt-1 text-sm font-semibold text-emerald-900/70">
                El cargo fijo se aplica por debajo de su límite. Para los demás montos se usa el porcentaje correspondiente sobre todo el dinero enviado.
              </p>
              <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <Field label="Cargo fijo para montos menores de (USD)">
                  <input type="number" min="0" step="0.01" value={settings.money_fixed_fee_below ?? 0} onChange={(e) => setSettings((c) => c ? { ...c, money_fixed_fee_below: Number(e.target.value) } : c)} className={inputClass} />
                </Field>
                <Field label="Importe del cargo fijo (USD)">
                  <input type="number" min="0" step="0.01" value={settings.money_fixed_fee ?? 0} onChange={(e) => setSettings((c) => c ? { ...c, money_fixed_fee: Number(e.target.value) } : c)} className={inputClass} />
                </Field>
                <Field label="Límite para tasa reducida">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settings.money_threshold}
                    onChange={(e) =>
                      setSettings((c) =>
                        c
                          ? { ...c, money_threshold: Number(e.target.value) }
                          : c,
                      )
                    }
                    className={inputClass}
                  />
                </Field>
                <Field label="Tasa debajo del límite (%)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settings.money_rate_below_threshold}
                    onChange={(e) =>
                      setSettings((c) =>
                        c
                          ? {
                              ...c,
                              money_rate_below_threshold: Number(
                                e.target.value,
                              ),
                            }
                          : c,
                      )
                    }
                    className={inputClass}
                  />
                </Field>
                <Field label="Tasa desde el límite (%)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settings.money_rate_at_or_above_threshold}
                    onChange={(e) =>
                      setSettings((c) =>
                        c
                          ? {
                              ...c,
                              money_rate_at_or_above_threshold: Number(
                                e.target.value,
                              ),
                            }
                          : c,
                      )
                    }
                    className={inputClass}
                  />
                </Field>
                <Field label="Descuento manual máximo">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settings.maximum_manual_discount ?? ""}
                    onChange={(e) =>
                      setSettings((c) =>
                        c
                          ? {
                              ...c,
                              maximum_manual_discount:
                                e.target.value === ""
                                  ? null
                                  : Number(e.target.value),
                            }
                          : c,
                      )
                    }
                    className={inputClass}
                    placeholder="Sin límite"
                  />
                </Field>
              </div>
              <label className="mt-4 flex items-center gap-3 text-sm font-bold text-emerald-950">
                <input type="checkbox" checked={settings.money_include_principal ?? false} onChange={(e) => setSettings((c) => c ? { ...c, money_include_principal: e.target.checked } : c)} />
                Incluir el dinero enviado en el total a cobrar
              </label>
              <label className="mt-4 flex items-center gap-3 rounded-2xl bg-white p-4 text-sm font-black text-emerald-950">
                <input
                  type="checkbox"
                  checked={settings.allow_manual_discount}
                  onChange={(e) =>
                    setSettings((c) =>
                      c ? { ...c, allow_manual_discount: e.target.checked } : c,
                    )
                  }
                  className="h-5 w-5"
                />
                Permitir descuento manual en la comisión
              </label>
            </div>

            <label className="mb-4 flex items-start gap-3 rounded-xl border bg-white p-4 text-sm">
              <input type="checkbox" className="mt-1" checked={settings.sender_signature_enabled ?? false}
                onChange={event => setSettings(current => current ? { ...current, sender_signature_enabled: event.target.checked } : current)} />
              <span>
                <strong className="block">Habilitar firma del remitente</strong>
                Permite solicitar una firma desde la factura de envío, en mostrador o mediante enlace.
              </span>
            </label>

            <button
              disabled={saving}
              onClick={() =>
                void runAction(
                  () => upsertShippingSettings(activeStore.id, settings),
                  "Configuración general guardada.",
                )
              }
              className={primaryButton}
            >
              <Save size={18} />
              Guardar configuración
            </button>
          </SettingsCard>

          <SettingsCard
            hidden={section !== "destinations"}
            title="1. Países"
            icon={<Globe2 />}
            className="order-2 xl:col-span-2"
          >
            <p className={helpText}>
              Crea un país solamente si todavía no existe y añade los destinos
              que atiende tu agencia.
            </p>

            <div className="grid grid-cols-[minmax(0,1fr)_88px_48px] gap-2">
              <input
                value={countryName}
                onChange={(event) => setCountryName(event.target.value)}
                className={inputClass}
                placeholder="Ej. Cuba"
              />
              <input
                value={countryCode}
                onChange={(event) => setCountryCode(event.target.value)}
                className={inputClass}
                placeholder="Ej. CU"
              />
              <button
                disabled={saving || !countryName.trim() || !countryCode.trim()}
                onClick={() =>
                  void runAction(
                    () =>
                      createCountry(activeStore.id, countryName, countryCode),
                    "País guardado.",
                  )
                }
                className={smallButton}
                title="Agregar país"
              >
                <Plus size={18} />
              </button>
            </div>

            <ManageableSelectionList
              items={countries.map((item) => ({
                id: item.id,
                title: item.name,
                subtitle: item.code,
                isActive: item.is_active,
              }))}
              selectedId={selectedCountryId}
              onSelect={(id) => {
                setSelectedCountryId(id);
                setSelectedProvinceId("");
                setSelectedMunicipalityId("");
              }}
              onToggle={(item) =>
                void changeItemStatus(
                  "shipping_countries",
                  item.id,
                  item.isActive,
                  item.title,
                )
              }
              onDelete={(item) =>
                void permanentlyDeleteItem(
                  "shipping_countries",
                  item.id,
                  item.title,
                )
              }
              emptyText="Todavía no hay países."
              maxVisible={3}
              expanded={expandedLists.countries}
              onToggleExpanded={() => toggleList("countries")}
            />
          </SettingsCard>

          <SettingsCard
            hidden={section !== "destinations"}
            title="2. Provincias"
            icon={<MapPinned />}
            className="order-3 xl:col-span-2"
          >
            <p className={helpText}>
              Primero selecciona un país. Después crea o selecciona una
              provincia dentro de ese país.
            </p>

            <div className="rounded-2xl bg-slate-50 p-3 text-sm font-black text-slate-700">
              País seleccionado:{" "}
              {countries.find((item) => item.id === selectedCountryId)?.name ||
                "ninguno"}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_88px_48px] gap-2">
              <input
                value={provinceName}
                disabled={!selectedCountryId}
                onChange={(event) => setProvinceName(event.target.value)}
                className={inputClass}
                placeholder="Ej. Cienfuegos"
              />
              <input
                value={provinceCode}
                disabled={!selectedCountryId}
                onChange={(event) => setProvinceCode(event.target.value)}
                className={inputClass}
                placeholder="Código"
              />
              <button
                disabled={
                  saving ||
                  !selectedCountryId ||
                  !provinceName.trim() ||
                  !provinceCode.trim()
                }
                onClick={() =>
                  void runAction(
                    () =>
                      createProvince(
                        activeStore.id,
                        selectedCountryId,
                        provinceName,
                        provinceCode,
                      ),
                    "Provincia guardada.",
                  )
                }
                className={smallButton}
                title="Agregar provincia"
              >
                <Plus size={18} />
              </button>
            </div>

            <ManageableSelectionList
              items={visibleProvinces.map((item) => ({
                id: item.id,
                title: item.name,
                subtitle: item.code,
                isActive: item.is_active,
              }))}
              selectedId={selectedProvinceId}
              onSelect={(id) => {
                setSelectedProvinceId(id);
                setSelectedMunicipalityId("");
              }}
              onToggle={(item) =>
                void changeItemStatus(
                  "shipping_provinces",
                  item.id,
                  item.isActive,
                  item.title,
                )
              }
              onDelete={(item) =>
                void permanentlyDeleteItem(
                  "shipping_provinces",
                  item.id,
                  item.title,
                )
              }
              emptyText={
                selectedCountryId
                  ? "Este país todavía no tiene provincias."
                  : "Selecciona un país primero."
              }
              maxVisible={3}
              expanded={expandedLists.provinces}
              onToggleExpanded={() => toggleList("provinces")}
            />
          </SettingsCard>

          <SettingsCard
            hidden={section !== "destinations"}
            title="3. Municipios"
            icon={<MapPinned />}
            className="order-4 xl:col-span-2"
          >
            <p className={helpText}>
              Selecciona una provincia y crea los municipios que necesites.
            </p>

            <div className="rounded-2xl bg-slate-50 p-3 text-sm font-black text-slate-700">
              Estás administrando los municipios de:{" "}
              {provinces.find((item) => item.id === selectedProvinceId)?.name ||
                "ninguna"}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_88px_48px] gap-2">
              <input
                value={municipalityName}
                disabled={!selectedProvinceId}
                onChange={(event) => setMunicipalityName(event.target.value)}
                className={inputClass}
                placeholder="Ej. Cienfuegos"
              />
              <input
                value={municipalityCode}
                disabled={!selectedProvinceId}
                onChange={(event) => setMunicipalityCode(event.target.value)}
                className={inputClass}
                placeholder="Código"
              />
              <button
                disabled={
                  saving ||
                  !selectedProvinceId ||
                  !municipalityName.trim() ||
                  !municipalityCode.trim()
                }
                onClick={() =>
                  void runAction(
                    () =>
                      createMunicipality(
                        activeStore.id,
                        selectedProvinceId,
                        municipalityName,
                        municipalityCode,
                      ),
                    "Municipio guardado.",
                  )
                }
                className={smallButton}
                title="Agregar municipio"
              >
                <Plus size={18} />
              </button>
            </div>

            <ManageableSelectionList
              items={visibleMunicipalities.map((item) => ({
                id: item.id,
                title: item.name,
                subtitle: item.code,
                isActive: item.is_active,
              }))}
              selectedId={selectedMunicipalityId}
              onSelect={setSelectedMunicipalityId}
              onToggle={(item) =>
                void changeItemStatus(
                  "shipping_municipalities",
                  item.id,
                  item.isActive,
                  item.title,
                )
              }
              onDelete={(item) =>
                void permanentlyDeleteItem(
                  "shipping_municipalities",
                  item.id,
                  item.title,
                )
              }
              emptyText={
                selectedProvinceId
                  ? "Esta provincia todavía no tiene municipios."
                  : "Selecciona una provincia primero."
              }
              maxVisible={3}
              expanded={expandedLists.municipalities}
              onToggleExpanded={() => toggleList("municipalities")}
            />
          </SettingsCard>

          <SettingsCard
            hidden={section !== "destinations"}
            title="Destinos operativos (lista de la APK)"
            icon={<MapPinned />}
            className="order-6 xl:col-span-2"
          >
            <p className={helpText}>
              Aquí se muestra la lista plana que usará la APK. El municipio solo
              sirve para organizar el destino dentro de esta web.
            </p>

            <div className="rounded-2xl bg-slate-50 p-3 text-sm font-black text-slate-700">
              Provincia de la lista:{" "}
              {provinces.find((item) => item.id === selectedProvinceId)?.name ||
                "ninguna"}
              {" · "}
              Nuevo destino se guardará dentro de:{" "}
              {municipalities.find((item) => item.id === selectedMunicipalityId)
                ?.name || "selecciona un municipio"}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_110px_48px] gap-2">
              <input
                value={locationName}
                disabled={!selectedMunicipalityId}
                onChange={(event) => setLocationName(event.target.value)}
                className={inputClass}
                placeholder="Ej. Cienfuegos"
              />
              <input
                value={legacyCode}
                disabled={!selectedMunicipalityId}
                onChange={(event) => setLegacyCode(event.target.value)}
                className={inputClass}
                placeholder="Código APK: Cfgos"
              />
              <button
                disabled={
                  saving ||
                  !selectedMunicipalityId ||
                  !locationName.trim() ||
                  !legacyCode.trim()
                }
                onClick={() =>
                  void runAction(
                    () =>
                      createLocation(
                        activeStore.id,
                        selectedMunicipalityId,
                        locationName,
                        legacyCode,
                      ),
                    "Lugar guardado.",
                  )
                }
                className={smallButton}
                title="Agregar lugar"
              >
                <Plus size={18} />
              </button>
            </div>

            <ManageableSelectionList
              items={visibleLocations.map((item) => {
                const municipality = municipalities.find(
                  (candidate) => candidate.id === item.municipality_id,
                );

                return {
                  id: item.id,
                  title: item.name,
                  subtitle: `Código APK: ${item.legacy_code} · ${
                    municipality?.name || "Sin municipio"
                  }`,
                  isActive: item.is_active,
                };
              })}
              selectedId=""
              onSelect={() => undefined}
              onToggle={(item) =>
                void changeItemStatus(
                  "shipping_locations",
                  item.id,
                  item.isActive,
                  item.title,
                )
              }
              onDelete={(item) =>
                void permanentlyDeleteItem(
                  "shipping_locations",
                  item.id,
                  item.title,
                )
              }
              emptyText={
                selectedProvinceId
                  ? "Esta provincia todavía no tiene destinos operativos."
                  : "Selecciona una provincia primero."
              }
              selectable={false}
              maxVisible={3}
              expanded={expandedLists.locations}
              onToggleExpanded={() => toggleList("locations")}
            />
          </SettingsCard>

          <SettingsCard
            hidden={section !== "services"}
            title="Modalidades de envío"
            icon={<Tags />}
            className="lg:col-span-2 xl:col-span-6"
            plain
            action={
              <button
                type="button"
                className={primaryButton}
                disabled={saving}
                aria-expanded={creatingService}
                onClick={() => {
                  setRenamingServiceId(null);
                  setCreatingService((value) => !value);
                }}
              >
                <Plus size={18} /> Nueva modalidad
              </button>
            }
          >
            {creatingService && (
              <form
                className="space-y-4 rounded-2xl border border-slate-200 p-4"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const code =
                    serviceCode.trim() ||
                    serviceName
                      .normalize("NFD")
                      .replace(/[\u0300-\u036f]/g, "")
                      .toLowerCase()
                      .trim()
                      .replace(/[^a-z0-9]+/g, "-")
                      .replace(/^-|-$/g, "");
                  if (!code || !serviceName.trim()) {
                    setMessage("Escribe un nombre y un código interno con letras o números.");
                    setIsError(true);
                    return;
                  }
                  const saved = await runAction(
                    () => createServiceType(activeStore.id, serviceName, code, legacyPrefix, billingMode),
                    "Modalidad creada. Ya puedes agregarle una tarifa.",
                  );
                  if (saved) {
                    setServiceName("");
                    setServiceCode("");
                    setLegacyPrefix("");
                    setCreatingService(false);
                  }
                }}
              >
                <h3 className="font-bold text-slate-900">Nueva modalidad</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Nombre que verá el equipo">
                    <input
                      required
                      value={serviceName}
                      onChange={(event) => setServiceName(event.target.value)}
                      className={inputClass}
                      placeholder="Ej. Marítimo, Express o Caja dorada"
                    />
                  </Field>
                  <Field label="Cómo se cobra">
                    <select
                      value={billingMode}
                      onChange={(event) => setBillingMode(event.target.value as typeof billingMode)}
                      className={inputClass}
                    >
                      {Object.entries(billingLabels).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <details>
                  <summary className="cursor-pointer text-sm font-bold text-slate-700">
                    Código interno y prefijo APK
                  </summary>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Field label="Código interno (opcional)">
                      <input
                        value={serviceCode}
                        onChange={(event) => setServiceCode(event.target.value)}
                        className={inputClass}
                        placeholder="Se genera desde el nombre"
                      />
                    </Field>
                    <Field label="Prefijo APK (opcional)">
                      <input
                        value={legacyPrefix}
                        onChange={(event) => setLegacyPrefix(event.target.value)}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                </details>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={saving || !serviceName.trim()} className={primaryButton}>
                    Crear modalidad
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    className={smallButton}
                    onClick={() => setCreatingService(false)}
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}
            <div className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[2fr_1fr_1fr]">
              <Field label="Buscar modalidad">
                <input
                  type="search"
                  className={inputClass}
                  placeholder="Ej. Marítimo o Caja"
                  value={serviceSearch}
                  onChange={(event) => setServiceSearch(event.target.value)}
                />
              </Field>
              <Field label="Tipo de cobro">
                <select
                  className={inputClass}
                  value={serviceBillingFilter}
                  onChange={(event) => setServiceBillingFilter(event.target.value)}
                >
                  <option value="">Todos</option>
                  {Object.entries(billingLabels).map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Estado">
                <select
                  className={inputClass}
                  value={serviceStatusFilter}
                  onChange={(event) => setServiceStatusFilter(event.target.value)}
                >
                  <option value="">Todos</option>
                  <option value="active">Activas</option>
                  <option value="inactive">Inactivas</option>
                </select>
              </Field>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Modalidad
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Tipo de cobro
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Estado
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Acciones
                    </th>
                  </tr>
                </thead>
                {serviceResults.map((service) => (
                  <tbody key={service.id} className="border-t border-slate-200">
                    <tr>
                      <th scope="row" className="px-4 py-3 font-semibold text-slate-950">
                        {service.name}
                        {service.legacy_prefix && (
                          <span className="mt-0.5 block text-xs font-normal text-slate-600">
                            APK: {service.legacy_prefix}
                          </span>
                        )}
                      </th>
                      <td className="px-4 py-3">{billingLabels[service.billing_mode]}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${service.is_active ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}
                        >
                          {service.is_active ? "Activa" : "Inactiva"}
                        </span>
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap items-start gap-2">
                          {rateServices(service) && (
                            <button
                              type="button"
                              className="min-h-11 whitespace-nowrap px-2 text-sm font-semibold text-blue-800 hover:underline"
                              onClick={() => startRateForService(service.id)}
                            >
                              Configurar tarifa
                            </button>
                          )}
                          <details className="group/actions" name="shipping-service-actions">
                            <summary
                              aria-label={`Acciones de ${service.name}`}
                              className="grid min-h-11 min-w-11 cursor-pointer list-none place-items-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 [&::-webkit-details-marker]:hidden"
                            >
                              <MoreHorizontal size={18} aria-hidden="true" />
                            </summary>
                            <button
                              type="button"
                              className="inline-flex min-h-11 items-center gap-2 px-2 text-sm font-semibold text-blue-800 hover:underline"
                              aria-label={`Renombrar ${service.name}`}
                              onClick={(event) => {
                                event.currentTarget.closest("details")?.removeAttribute("open");
                                setCreatingService(false);
                                setNewServiceName(service.name);
                                setRenamingServiceId(service.id);
                              }}
                            >
                              <Edit3 size={16} /> Renombrar
                            </button>
                          </details>
                        </div>
                      </td>
                    </tr>
                    {renamingServiceId === service.id && (
                      <tr className="bg-slate-50">
                        <td colSpan={4} className="px-4 py-3">
                          <form
                            className="flex w-full flex-wrap items-end gap-2"
                            onSubmit={async (event) => {
                              event.preventDefault();
                              if (saving || !newServiceName.trim()) return;
                              const saved = await runAction(
                                () => renameShippingServiceType(activeStore.id, service.id, newServiceName),
                                "Nombre de la modalidad actualizado.",
                              );
                              if (saved) setRenamingServiceId(null);
                            }}
                          >
                            <Field label="Nombre de la modalidad">
                              <input
                                autoFocus
                                required
                                value={newServiceName}
                                onChange={(event) => setNewServiceName(event.target.value)}
                                className={inputClass}
                              />
                            </Field>
                            <button disabled={saving || !newServiceName.trim()} className={primaryButton}>
                              Guardar nombre
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              className={smallButton}
                              onClick={() => setRenamingServiceId(null)}
                            >
                              Cancelar
                            </button>
                          </form>
                        </td>
                      </tr>
                    )}
                  </tbody>
                ))}
              </table>
            </div>
            {!serviceResults.length && (
              <p className={helpText}>
                {serviceTypes.length
                  ? "No hay modalidades que coincidan con los filtros."
                  : "Todavía no hay modalidades."}
              </p>
            )}
          </SettingsCard>

          <SettingsCard
            hidden={section !== "rates"}
            title={creatingRates ? "Nueva tarifa" : "Tarifas de envío"}
            icon={<DollarSign />}
            className="order-5 lg:col-span-2 xl:col-span-6"
            plain
            action={
              !creatingRates && (
                <button type="button" className={primaryButton} onClick={() => startRateForService()}>
                  <Plus size={18} /> Nueva tarifa
                </button>
              )
            }
          >
            {editingRate && (
              <RatePriceEditor
                key={editingRate.id}
                rate={editingRate}
                service={serviceTypes.find((service) => service.id === editingRate.service_type_id)}
                onAddDestination={
                  serviceTypes.some(
                    (service) => service.id === editingRate.service_type_id && rateServices(service),
                  )
                    ? () => startRateForService(editingRate.service_type_id, editingRate.transport_mode)
                    : undefined
                }
                saving={saving}
                onCancel={() => setEditingRate(null)}
                onSave={async (values) => {
                  const saved = await runAction(
                    () => updateShippingRatePricing(activeStore.id, editingRate.id, values),
                    "Tarifa actualizada.",
                  );
                  if (saved) setEditingRate(null);
                }}
              />
            )}
            {creatingRates && (
              <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(15rem,1fr)]">
                <div className="min-w-0 space-y-4">
                  {selectedRateServiceIds.length === 1 && (
                    <ExistingServiceRates
                      key={selectedRateServiceIds[0]}
                      service={serviceTypes.find((service) => service.id === selectedRateServiceIds[0])}
                      rates={rates.filter((rate) => rate.service_type_id === selectedRateServiceIds[0])}
                      saving={saving}
                      onApply={bulkUpdateServicePrice}
                    />
                  )}
                  <RateFormSection title="Destino" icon={<MapPinned size={18} />}>
                    <div className="grid items-start gap-3 sm:grid-cols-2">
                      <Field label="Cobertura">
                        <select
                          value={rateScope}
                          className={inputClass}
                          onChange={(event) => {
                            setRateScope(event.target.value as typeof rateScope);
                            setRateTerritorySearch("");
                            setShowAllRateTerritories(false);
                          }}
                        >
                          <option value="country">País completo</option>
                          <option value="province">Provincias</option>
                          <option value="municipality">Municipios</option>
                          <option value="location">Lugares operativos (APK)</option>
                        </select>
                      </Field>
                      {!batchRates && (
                        <RateDestinationSelect
                          label={rateScope === "country" ? "País" : coverageLabels[rateScope]}
                          items={rateTerritoryItems}
                          selectedId={selectedRateTargetIds[0] ?? ""}
                          selectedLabel={selectedTargetNames[0]}
                          search={rateTerritorySearch}
                          onSearch={setRateTerritorySearch}
                          onSelect={pickRateTarget}
                        />
                      )}
                    </div>
                    {rateScope === "municipality" && (
                      <div className="rounded-3xl border border-blue-100 bg-blue-50/60 p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <h3 className="font-extrabold text-slate-950">Filtrar municipios por provincia</h3>
                            <p className="text-xs font-medium text-slate-500">
                              Puedes seleccionar varias provincias y después elegir municipios de todas ellas.
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setMunicipalityProvinceFilters(activeRateProvinces.map((item) => item.id))
                              }
                              className="rounded-xl bg-white px-3 py-2 text-xs font-bold text-blue-700 shadow-sm"
                            >
                              Todas
                            </button>
                            <button
                              type="button"
                              onClick={() => setMunicipalityProvinceFilters([])}
                              className="rounded-xl bg-white px-3 py-2 text-xs font-bold text-slate-600 shadow-sm"
                            >
                              Sin filtro
                            </button>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {activeRateProvinces.map((province) => {
                            const selected = municipalityProvinceFilters.includes(province.id);
                            return (
                              <button
                                type="button"
                                key={province.id}
                                onClick={() =>
                                  setMunicipalityProvinceFilters((current) =>
                                    selected
                                      ? current.filter((id) => id !== province.id)
                                      : [...current, province.id],
                                  )
                                }
                                className={`rounded-full border px-3 py-2 text-xs font-bold transition ${selected ? "border-blue-600 bg-blue-600 text-white" : "border-blue-200 bg-white text-blue-800"}`}
                              >
                                {province.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                      <button
                        type="button"
                        className="min-h-11 text-sm font-semibold text-blue-800 hover:underline"
                        aria-pressed={batchRates}
                        disabled={saving}
                        onClick={toggleBatchRates}
                      >
                        {batchRates ? "Volver a una sola tarifa" : "Aplicar a varios destinos"}
                      </button>
                    </div>
                    {rateScope === "country" && (
                      <>
                        <button
                          type="button"
                          className={smallButton}
                          aria-expanded={addingRateCountry}
                          onClick={() => setAddingRateCountry((current) => !current)}
                        >
                          {addingRateCountry ? "Cerrar alta de país" : "Agregar país"}
                        </button>
                        {addingRateCountry && (
                          <form
                            className="rounded-xl border border-slate-200 p-3"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void addCountryForRate();
                            }}
                          >
                            <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
                              <Field label="Nombre del país">
                                <input
                                  autoFocus
                                  required
                                  placeholder="Ej. Cuba"
                                  className={inputClass}
                                  value={newCountryName}
                                  onChange={(event) => setNewCountryName(event.target.value)}
                                />
                              </Field>
                              <Field label="Código ISO">
                                <input
                                  required
                                  minLength={2}
                                  maxLength={2}
                                  pattern="[A-Za-z]{2}"
                                  placeholder="Ej. CU"
                                  className={inputClass}
                                  value={newCountryCode}
                                  onChange={(event) => setNewCountryCode(event.target.value)}
                                />
                              </Field>
                            </div>
                            <button disabled={saving} className={`${primaryButton} mt-3`}>
                              Agregar y seleccionar
                            </button>
                          </form>
                        )}
                      </>
                    )}
                    {batchRates && (
                      <>
                        <Field
                          label={
                            rateScope === "country"
                              ? "Buscar país"
                              : rateScope === "province"
                                ? "Buscar provincia"
                                : rateScope === "municipality"
                                  ? "Buscar municipio"
                                  : "Buscar lugar operativo"
                          }
                        >
                          <input
                            value={rateTerritorySearch}
                            onChange={(event) => setRateTerritorySearch(event.target.value)}
                            className={inputClass}
                            placeholder="Escribe para filtrar..."
                          />
                        </Field>
                        <MultiSelectPanel
                          title={
                            rateScope === "country"
                              ? "Países"
                              : rateScope === "province"
                                ? "Provincias"
                                : rateScope === "municipality"
                                  ? "Municipios"
                                  : "Lugares operativos"
                          }
                          subtitle={`${selectedRateTargetIds.length} seleccionado(s)`}
                          items={rateTerritoryItems}
                          selectedIds={selectedRateTargetIds}
                          onToggle={toggleRateTarget}
                          onSelectAll={selectAllRateTargets}
                          onClear={clearRateTargets}
                          expanded={showAllRateTerritories}
                          onToggleExpanded={() => setShowAllRateTerritories((current) => !current)}
                        />
                      </>
                    )}
                  </RateFormSection>
                  <RateFormSection title="Modalidad y transporte" icon={<PackageOpen size={18} />}>
                    {isAlvarez && batchRates && (
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {serviceTypes
                          .filter((service) => service.is_active && isAlvarezShippingService(service.code))
                          .map((service) => (
                            <button
                              type="button"
                              key={service.id}
                              onClick={() => {
                                setRateTransportMode("air");
                                setSelectedRateServiceIds([service.id]);
                              }}
                              className={`rounded-2xl border p-4 text-left font-bold ${selectedRateServiceIds.includes(service.id) ? "border-blue-500 bg-blue-600 text-white" : "border-slate-200 text-slate-800"}`}
                            >
                              {service.name}
                            </button>
                          ))}
                      </div>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                      {!batchRates && (
                        <Field label={isAlvarez ? "Modalidad y contenido" : "Modalidad"}>
                          <select
                            className={inputClass}
                            aria-label={isAlvarez ? "Modalidad y contenido" : "Modalidad"}
                            value={selectedRateServiceIds[0] ?? ""}
                            onChange={(event) =>
                              setSelectedRateServiceIds(event.target.value ? [event.target.value] : [])
                            }
                          >
                            <option value="">Selecciona una modalidad</option>
                            {serviceTypes.filter(rateServices).map((service) => (
                              <option key={service.id} value={service.id}>
                                {service.name} · {billingLabels[service.billing_mode]}
                              </option>
                            ))}
                          </select>
                        </Field>
                      )}
                      {!isAlvarez && (
                        <Field label="Transporte">
                          <select
                            className={inputClass}
                            value={rateTransportMode}
                            onChange={(event) =>
                              setRateTransportMode(event.target.value as typeof rateTransportMode)
                            }
                          >
                            <option value="" disabled>
                              Selecciona el transporte
                            </option>
                            {Object.entries(transportLabels).map(([code, label]) => (
                              <option key={code} value={code}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </Field>
                      )}
                    </div>
                    {batchRates && (
                      <MultiSelectPanel
                        title={isAlvarez ? "Modalidades y categorías disponibles" : "Modalidades de envío"}
                        subtitle={`${selectedRateServiceIds.length} seleccionado(s)`}
                        items={serviceTypes.filter(rateServices).map((service) => ({
                          id: service.id,
                          label: service.name,
                          description: billingLabels[service.billing_mode],
                        }))}
                        selectedIds={selectedRateServiceIds}
                        onToggle={toggleRateService}
                        onSelectAll={() =>
                          setSelectedRateServiceIds(
                            serviceTypes.filter(rateServices).map((service) => service.id),
                          )
                        }
                        onClear={() => setSelectedRateServiceIds([])}
                        expanded={showAllRateServices}
                        onToggleExpanded={() => setShowAllRateServices((current) => !current)}
                      />
                    )}
                  </RateFormSection>
                  <RateFormSection title="Precio" icon={<Tags size={18} />}>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {!fixedOnly && (
                        <Field label="Precio por libra (USD)">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={ratePerLb}
                            onChange={(event) => setRatePerLb(Number(event.target.value))}
                            className={inputClass}
                          />
                        </Field>
                      )}
                      <Field label={fixedOnly ? "Precio fijo (USD)" : "Cargo fijo adicional (USD)"}>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={fixedFee}
                          onChange={(event) => setFixedFee(Number(event.target.value))}
                          className={inputClass}
                        />
                      </Field>
                    </div>
                    <details className="mt-4">
                      <summary className="cursor-pointer text-sm font-bold text-slate-700">
                        Límites, plazos y prioridad
                      </summary>
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        {!fixedOnly && (
                          <>
                            <Field label="Desde este peso (lb, opcional)">
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={weightThreshold}
                                onChange={(e) => setWeightThreshold(e.target.value)}
                                className={inputClass}
                                placeholder="Ej. 20"
                              />
                            </Field>
                            <Field label="Precio/lb desde ese peso">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={thresholdRate}
                                onChange={(e) => setThresholdRate(e.target.value)}
                                className={inputClass}
                                placeholder="Ej. 4"
                              />
                              <p className="mt-1 text-xs text-slate-500">
                                Se aplica al peso completo, incluido el umbral. Deja ambos campos vacíos para
                                tarifa única.
                              </p>
                            </Field>
                          </>
                        )}
                        <Field label="Peso mínimo facturable">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={minimumWeight}
                            onChange={(event) => setMinimumWeight(Number(event.target.value))}
                            className={inputClass}
                          />
                        </Field>
                        <Field label="Peso máximo (opcional)">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={maximumWeight}
                            onChange={(event) => setMaximumWeight(event.target.value)}
                            className={inputClass}
                          />
                        </Field>
                        <Field label="Cobro mínimo">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={minimumCharge}
                            onChange={(event) => setMinimumCharge(Number(event.target.value))}
                            className={inputClass}
                          />
                        </Field>
                        <Field label="Entrega mínima (días)">
                          <input
                            type="number"
                            min="0"
                            value={estimatedDaysMin}
                            onChange={(event) => setEstimatedDaysMin(Number(event.target.value))}
                            className={inputClass}
                          />
                        </Field>
                        <Field label="Entrega máxima (días)">
                          <input
                            type="number"
                            min="0"
                            value={estimatedDaysMax}
                            onChange={(event) => setEstimatedDaysMax(Number(event.target.value))}
                            className={inputClass}
                          />
                        </Field>
                        <Field label="Prioridad">
                          <input
                            type="number"
                            min="1"
                            value={ratePriority}
                            onChange={(event) => setRatePriority(Number(event.target.value))}
                            className={inputClass}
                          />
                        </Field>
                      </div>
                    </details>
                  </RateFormSection>
                </div>
                <aside
                  aria-label="Resumen de la tarifa"
                  className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 lg:sticky lg:top-4"
                >
                  <h3 className="text-lg font-bold text-slate-950">Resumen de la tarifa</h3>
                  <dl className="mt-3 divide-y divide-slate-200 border-y border-slate-200 text-sm">
                    <div className="py-3">
                      <dt className="font-semibold">Destino</dt>
                      <dd className="break-words text-slate-700">
                        {batchRates
                          ? `${selectedRateTargetIds.length} seleccionados · ${coverageLabels[rateScope]}`
                          : selectedTargetNames[0] || "Selecciona un destino"}
                      </dd>
                      {!batchRates && selectedTargetNames[0] && (
                        <dd className="text-slate-600">{coverageLabels[rateScope]}</dd>
                      )}
                    </div>
                    <div className="py-3">
                      <dt className="font-semibold">Modalidad</dt>
                      <dd className="break-words text-slate-700">
                        {batchRates
                          ? `${selectedServices.length} seleccionadas`
                          : selectedServices[0]?.name || "Selecciona una modalidad"}
                      </dd>
                    </div>
                    <div className="py-3">
                      <dt className="font-semibold">Transporte</dt>
                      <dd className="text-slate-700">
                        {rateTransportMode ? transportLabels[rateTransportMode] : "Selecciona el transporte"}
                      </dd>
                    </div>
                  </dl>
                  <div className="my-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50 p-3 text-blue-950">
                    <span className="text-sm font-semibold">
                      {fixedOnly ? "Precio fijo" : "Precio por libra"}
                    </span>
                    <strong className="text-xl tabular-nums">
                      ${(fixedOnly ? fixedFee : ratePerLb).toFixed(2)}
                      {!fixedOnly && " / lb"}
                    </strong>
                  </div>
                  {batchRates && (
                    <p className="mb-3 text-sm text-slate-600">
                      {selectedRateTargetIds.length * selectedRateServiceIds.length} combinaciones
                    </p>
                  )}
                  <button
                    type="button"
                    className={`${primaryButton} w-full justify-center`}
                    disabled={
                      saving ||
                      !selectedRateTargetIds.length ||
                      !selectedRateServiceIds.length ||
                      !rateTransportMode ||
                      (fixedOnly ? fixedFee < 0 : ratePerLb < 0)
                    }
                    onClick={() => void saveBulkRates()}
                  >
                    <Save size={18} /> {batchRates ? "Guardar tarifas" : "Guardar tarifa"}
                  </button>
                  <button
                    type="button"
                    className={`${smallButton} mt-2 w-full justify-center`}
                    disabled={saving}
                    onClick={() => setCreatingRates(false)}
                  >
                    Cancelar
                  </button>
                </aside>
              </div>
            )}
            {!creatingRates && (
              <CollapsibleRateList
                rates={rates}
                countries={countries}
                provinces={provinces}
                municipalities={municipalities}
                locations={locations}
                serviceTypes={serviceTypes}
                deletingRateId={deletingRateId}
                onEdit={(rate) => {
                  setCreatingRates(false);
                  setEditingRate(rate);
                }}
                onDelete={(rate) => void removeRate(rate)}
                onBulkUpdateMinimumWeight={() => void bulkUpdateMinimumWeight()}
                onBulkUpdateServicePrice={bulkUpdateServicePrice}
                saving={saving}
              />
            )}
          </SettingsCard>

          <SettingsCard
            hidden={section !== "operations"}
            title="Estado general de los envíos"
            icon={<Send />}
            className="order-8 xl:col-span-2"
          >
            <p className={helpText}>
              Funciona como el control de la APK. Con un solo botón cambia el
              estado de todos los envíos activos de esta empresa.
            </p>

            <div className="rounded-3xl border border-amber-100 bg-amber-50 p-4 text-sm font-semibold leading-6 text-amber-900">
              Los envíos entregados, con incidencia o enviados a la papelera se
              conservan sin cambios.
            </div>

            <div className="grid gap-3">
              <GlobalStatusButton
                icon={<Send size={20} />}
                title="En tránsito hacia Cuba"
                description="Los paquetes ya salieron."
                disabled={updatingGlobalStatus}
                onClick={() =>
                  void changeGlobalShipmentStatus(
                    "in_transit",
                    "En tránsito hacia Cuba",
                  )
                }
              />

              <GlobalStatusButton
                icon={<Warehouse size={20} />}
                title="Recibido en Cuba"
                description="La carga ya fue recibida."
                disabled={updatingGlobalStatus}
                onClick={() =>
                  void changeGlobalShipmentStatus(
                    "received_cuba",
                    "Recibido en Cuba",
                  )
                }
              />

              <GlobalStatusButton
                icon={<PackageOpen size={20} />}
                title="En reparto"
                description="Los paquetes salieron a entrega."
                disabled={updatingGlobalStatus}
                onClick={() =>
                  void changeGlobalShipmentStatus(
                    "out_for_delivery",
                    "En reparto",
                  )
                }
              />
            </div>

            {updatingGlobalStatus && (
              <div className="flex items-center gap-3 rounded-2xl bg-blue-50 p-4 text-sm font-bold text-blue-800">
                <Loader2 size={18} className="animate-spin" />
                Actualizando los envíos...
              </div>
            )}
          </SettingsCard>

          <SettingsCard
            hidden={section !== "fees"}
            title="Cargos adicionales"
            icon={<DollarSign />}
            className="order-9 xl:col-span-2"
          >
            <p className={helpText}>
              Cargos para equipos o servicios especiales: televisor,
              refrigerador, bicicleta, entrega especial, etc.
            </p>

            {editingFeeId && (
              <div className="flex flex-col gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-blue-700">
                    Editando fee
                  </p>
                  <p className="mt-1 font-extrabold text-blue-950">
                    {feeName || "Fee seleccionado"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={cancelEditingFee}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-2 text-sm font-bold text-blue-700"
                >
                  <X size={16} />
                  Cancelar edición
                </button>
              </div>
            )}

            <div className="grid gap-3">
              <Field label="Nombre del fee">
                <input
                  value={feeName}
                  onChange={(event) => setFeeName(event.target.value)}
                  className={inputClass}
                  placeholder="Ej. Televisor"
                />
              </Field>

              <Field label="Código interno">
                <input
                  value={feeCode}
                  onChange={(event) => setFeeCode(event.target.value)}
                  className={inputClass}
                  placeholder="Ej. tv"
                />
              </Field>

              <Field label="Importe">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={feeAmount}
                  onChange={(event) => setFeeAmount(Number(event.target.value))}
                  className={inputClass}
                />
              </Field>

              <Field label="Forma de cálculo">
                <select
                  value={feeType}
                  onChange={(event) =>
                    setFeeType(
                      event.target.value as "fixed" | "per_lb" | "percentage",
                    )
                  }
                  className={inputClass}
                >
                  <option value="fixed">Monto fijo</option>
                  <option value="per_lb">Por libra</option>
                  <option value="percentage">Porcentaje</option>
                </select>
              </Field>
            </div>

            <button
              type="button"
              disabled={saving || !feeName.trim() || !feeCode.trim()}
              onClick={() => void saveFee()}
              className={primaryButton}
            >
              {editingFeeId ? <Save size={18} /> : <Plus size={18} />}
              {editingFeeId ? "Guardar cambios" : "Guardar fee"}
            </button>

            <div className="space-y-3">
              {extraFees.map((fee) => (
                <article
                  key={fee.id}
                  className={`rounded-2xl border p-4 transition ${
                    fee.is_active
                      ? "border-slate-200 bg-slate-50"
                      : "border-slate-200 bg-slate-100 opacity-65"
                  }`}
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-extrabold text-slate-950">
                          {fee.name}
                        </h3>

                        {!fee.is_active && (
                          <span className="rounded-full bg-slate-200 px-2.5 py-1 text-[10px] font-extrabold uppercase text-slate-600">
                            Inactivo
                          </span>
                        )}
                      </div>

                      <p className="mt-1 text-xs font-medium text-slate-500">
                        Código: {fee.code} ·{" "}
                        {fee.calculation_type === "fixed"
                          ? "Monto fijo"
                          : fee.calculation_type === "per_lb"
                            ? "Por libra"
                            : "Porcentaje"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-extrabold text-emerald-700">
                        {fee.calculation_type === "percentage"
                          ? `${Number(fee.amount).toFixed(2)}%`
                          : fee.calculation_type === "per_lb"
                            ? `$${Number(fee.amount).toFixed(2)}/lb`
                            : `$${Number(fee.amount).toFixed(2)}`}
                      </span>

                      <button
                        type="button"
                        onClick={() => startEditingFee(fee)}
                        className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-3 py-2 text-sm font-bold text-blue-700 transition hover:bg-blue-50"
                      >
                        <Edit3 size={16} />
                        Editar
                      </button>

                      <button
                        type="button"
                        onClick={() => void toggleFeeStatus(fee)}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                        title={fee.is_active ? "Desactivar" : "Activar"}
                      >
                        {fee.is_active ? (
                          <PowerOff size={16} />
                        ) : (
                          <Power size={16} />
                        )}
                        {fee.is_active ? "Desactivar" : "Activar"}
                      </button>

                      <button
                        type="button"
                        onClick={() => void deleteFee(fee)}
                        className="inline-flex items-center gap-2 rounded-xl border border-red-100 bg-white px-3 py-2 text-sm font-bold text-red-600 transition hover:bg-red-50"
                      >
                        <Trash2 size={16} />
                        Eliminar
                      </button>
                    </div>
                  </div>
                </article>
              ))}

              {!extraFees.length && (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm font-medium text-slate-400">
                  Todavía no hay fees configurados.
                </div>
              )}
            </div>
          </SettingsCard>
        </div>
      </div>
    </main>
  );
}

const inputClass =
  "w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold shadow-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400";
const primaryButton =
  "mt-4 inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#061b3a] to-[#123D8D] px-5 py-3 text-sm font-black text-white shadow-md transition hover:-translate-y-0.5 hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-40";
const smallButton =
  "inline-flex items-center justify-center rounded-2xl bg-gradient-to-br from-[#061b3a] to-[#123D8D] px-4 py-3 text-white shadow-md transition hover:scale-[1.03] disabled:cursor-not-allowed disabled:opacity-30";
const helpText = "text-sm font-semibold leading-6 text-slate-500";

function SettingsCard({
  title,
  icon,
  children,
  className = "",
  hidden = false,
  plain = false,
  action,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  hidden?: boolean;
  plain?: boolean;
  action?: React.ReactNode;
}) {
  if (plain) return <section hidden={hidden} className={`min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 md:p-5">
      <h2 className="text-xl font-bold text-[#061b3a]">{title}</h2>
      {action}
    </div>
    <div className="space-y-4 p-4 md:p-5">{children}</div>
  </section>;

  return (
    <section hidden={hidden}
      className={`group overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg ${className}`}
    >
      <div className="border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white p-5 md:p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#061b3a] text-white shadow-md transition group-hover:scale-105">
            {icon}
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-blue-700">
              Configuración
            </p>
            <h2 className="text-xl font-black text-[#061b3a]">{title}</h2>
          </div>
        </div>
      </div>
      <div className="p-5 md:p-6">
        <div className="space-y-4">{children}</div>
      </div>
    </section>
  );
}

function RateFormSection({ title, icon, children }: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
    <h3 className="flex items-center gap-2 bg-slate-100 px-4 py-3 font-bold text-slate-950">{icon}{title}</h3>
    <div className="space-y-3 p-4">{children}</div>
  </section>;
}

function RateDestinationSelect({ label, items, selectedId, selectedLabel, search, onSearch, onSelect }: {
  label: string;
  items: MultiSelectItem[];
  selectedId: string;
  selectedLabel?: string;
  search: string;
  onSearch: (search: string) => void;
  onSelect: (id: string) => void;
}) {
  return <div className="min-w-0">
    <Field label={label}>
      <select aria-label={label} className={inputClass} value={selectedId} onChange={event => onSelect(event.target.value)}>
        <option value="">Selecciona un destino</option>
        {selectedId && selectedLabel && !items.some(item => item.id === selectedId) &&
          <option value={selectedId}>{selectedLabel}</option>}
        {items.map(item => <option key={item.id} value={item.id}>
          {[item.label, item.description].filter(Boolean).join(" · ")}
        </option>)}
      </select>
    </Field>
    <details className="mt-1">
      <summary className="min-h-9 cursor-pointer py-2 text-sm font-semibold text-blue-800">Buscar destino</summary>
      <input aria-label="Filtrar destinos" type="search" className={inputClass} value={search}
        onChange={event => onSearch(event.target.value)} placeholder="Nombre o código" />
      {!items.length && <p className="mt-1 text-sm text-slate-600">No hay destinos disponibles para esta búsqueda.</p>}
    </details>
  </div>;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-black text-slate-700">
        {label}
      </span>
      {children}
    </label>
  );
}

type ManageableItem = {
  id: string;
  title: string;
  subtitle: string;
  isActive: boolean;
};

function ManageableSelectionList({
  items,
  selectedId,
  onSelect,
  onToggle,
  onDelete,
  emptyText,
  selectable = true,
  maxVisible = 3,
  expanded = false,
  onToggleExpanded,
}: {
  items: ManageableItem[];
  selectedId: string;
  onSelect: (id: string) => void;
  onToggle: (item: ManageableItem) => void;
  onDelete: (item: ManageableItem) => void;
  emptyText: string;
  selectable?: boolean;
  maxVisible?: number;
  expanded?: boolean;
  onToggleExpanded?: () => void;
}) {
  if (!items.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm font-semibold text-slate-400">
        {emptyText}
      </div>
    );
  }

  const visibleItems = expanded ? items : items.slice(0, maxVisible);
  const hiddenCount = Math.max(items.length - maxVisible, 0);

  return (
    <div className="space-y-2">
      {visibleItems.map((item) => {
        const selected = selectedId === item.id;

        return (
          <div
            key={item.id}
            className={`flex items-center gap-2 rounded-2xl border p-2 transition ${
              selected
                ? "border-blue-400 bg-gradient-to-r from-blue-50 to-indigo-50 shadow-sm"
                : item.isActive
                  ? "border-slate-200 bg-white hover:border-blue-200 hover:shadow-sm"
                  : "border-slate-200 bg-slate-100 opacity-65"
            }`}
          >
            <button
              type="button"
              disabled={!selectable}
              onClick={() => onSelect(item.id)}
              className={`min-w-0 flex-1 rounded-xl px-3 py-2 text-left ${
                selectable ? "cursor-pointer" : "cursor-default"
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-black text-slate-800">
                <MapPinned size={16} className="shrink-0 text-blue-700" />
                <span className="truncate">{item.title}</span>
                {!item.isActive && (
                  <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] uppercase text-slate-600">
                    Inactivo
                  </span>
                )}
              </span>
              <span className="mt-1 block truncate pl-6 text-xs font-semibold text-slate-400">
                {item.subtitle}
              </span>
            </button>

            {selected && (
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white">
                <CheckCircle2 size={17} />
              </div>
            )}

            <button
              type="button"
              onClick={() => onToggle(item)}
              className="rounded-xl border bg-white p-2 text-slate-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
              title={item.isActive ? "Desactivar" : "Activar"}
            >
              {item.isActive ? <PowerOff size={17} /> : <Power size={17} />}
            </button>

            <button
              type="button"
              onClick={() => onDelete(item)}
              className="rounded-xl border border-red-100 bg-white p-2 text-red-500 transition hover:bg-red-50"
              title="Eliminar definitivamente"
            >
              <Trash2 size={17} />
            </button>
          </div>
        );
      })}

      {items.length > maxVisible && onToggleExpanded && (
        <button
          type="button"
          onClick={onToggleExpanded}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-blue-200 bg-blue-50/60 px-4 py-3 text-sm font-black text-blue-800 transition hover:bg-blue-100"
        >
          {expanded ? (
            <>
              <ChevronUp size={18} />
              Mostrar solo los primeros {maxVisible}
            </>
          ) : (
            <>
              <ChevronDown size={18} />
              Ver {hiddenCount} más
            </>
          )}
        </button>
      )}
    </div>
  );
}

type MultiSelectItem = {
  id: string;
  label: string;
  description?: string;
};

function MultiSelectPanel({
  title,
  subtitle,
  items,
  selectedIds,
  onToggle,
  onSelectAll,
  onClear,
  expanded,
  onToggleExpanded,
}: {
  title: string;
  subtitle: string;
  items: MultiSelectItem[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onClear: () => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const selected = new Set(selectedIds);
  const selectedItems = items.filter(item => selected.has(item.id));
  const orderedItems = [...selectedItems, ...items.filter(item => !selected.has(item.id))];
  const collapsedCount = Math.max(5, selectedItems.length);
  const visibleItems = expanded ? orderedItems : orderedItems.slice(0, collapsedCount);
  const hiddenCount = Math.max(items.length - collapsedCount, 0);

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-3 border-b bg-slate-50 px-4 py-3">
        <div>
          <h3 className="font-extrabold text-slate-950">{title}</h3>
          <p className="text-xs font-medium text-slate-500">{subtitle}</p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onSelectAll}
            className="rounded-xl bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 transition hover:bg-blue-100"
          >
            Todos
          </button>

          <button
            type="button"
            onClick={onClear}
            className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-600 transition hover:bg-slate-200"
          >
            Limpiar
          </button>
        </div>
      </div>

      <div className="space-y-2 p-3">
        {visibleItems.map((item) => {
          const selected = selectedIds.includes(item.id);

          return (
            <button
              type="button"
              key={item.id}
              onClick={() => onToggle(item.id)}
              className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-3 text-left transition ${
                selected
                  ? "border-blue-400 bg-blue-50"
                  : "border-slate-200 bg-white hover:border-blue-200"
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
                  selected
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 bg-white text-transparent"
                }`}
              >
                <CheckCircle2 size={15} />
              </span>

              <span className="min-w-0">
                <span className="block truncate text-sm font-bold text-slate-900">
                  {item.label}
                </span>
                {item.description && (
                  <span className="block truncate text-xs font-medium text-slate-400">
                    {item.description}
                  </span>
                )}
              </span>
            </button>
          );
        })}

        {!items.length && (
          <div className="rounded-2xl border border-dashed p-4 text-center text-sm font-medium text-slate-400">
            No hay opciones disponibles.
          </div>
        )}

        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={onToggleExpanded}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-blue-200 bg-blue-50/60 px-4 py-3 text-sm font-bold text-blue-700"
          >
            {expanded ? (
              <>
                <ChevronUp size={17} />
                Mostrar menos
              </>
            ) : (
              <>
                <ChevronDown size={17} />
                Ver {hiddenCount} más
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

function GlobalStatusButton({
  icon,
  title,
  description,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="group rounded-3xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50"
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-700 transition group-hover:bg-blue-700 group-hover:text-white">
        {icon}
      </div>

      <h3 className="mt-4 font-extrabold text-slate-950">{title}</h3>
      <p className="mt-1 text-sm font-medium leading-5 text-slate-500">
        {description}
      </p>
    </button>
  );
}

function CollapsibleRateList({
  rates,
  countries,
  provinces,
  municipalities,
  locations,
  serviceTypes,
  deletingRateId,
  onEdit,
  onDelete,
  onBulkUpdateMinimumWeight,
  onBulkUpdateServicePrice,
  saving,
}: {
  rates: ShippingRate[];
  countries: ShippingCountry[];
  provinces: ShippingProvince[];
  municipalities: ShippingMunicipality[];
  locations: ShippingLocation[];
  serviceTypes: ShippingServiceType[];
  deletingRateId: string | null;
  onEdit: (rate: ShippingRate) => void;
  onDelete: (rate: ShippingRate) => void;
  onBulkUpdateMinimumWeight: () => void;
  onBulkUpdateServicePrice: (serviceId: string, transportMode: string, ratePerLb: number, count: number) => Promise<boolean>;
  saving: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [priceGroupKey, setPriceGroupKey] = useState("");
  const [newPrice, setNewPrice] = useState("");
  // Una opción por modalidad por libra y método de envío, con sus precios actuales.
  const priceGroups = Array.from(rates.reduce((groups, rate) => {
    const service = serviceTypes.find((item) => item.id === rate.service_type_id);
    if (!service || service.billing_mode === "fixed" || rate.luxury_offer_lb != null) return groups;
    const key = `${service.id}|${rate.transport_mode}`;
    const group = groups.get(key) || { key, service, mode: rate.transport_mode, count: 0, prices: new Set<number>() };
    group.count += 1;
    group.prices.add(Number(rate.rate_per_lb || 0));
    return groups.set(key, group);
  }, new Map<string, { key: string; service: ShippingServiceType; mode: ShippingRate["transport_mode"]; count: number; prices: Set<number> }>()).values())
    .sort((a, b) => a.service.name.localeCompare(b.service.name, "es"));
  const priceGroup = priceGroups.find((group) => group.key === priceGroupKey);
  const priceLabel = (group: (typeof priceGroups)[number]) => {
    const prices = [...group.prices].sort((a, b) => a - b).map((price) => `$${price.toFixed(2)}`);
    return prices.length > 3 ? `${prices[0]} a ${prices[prices.length - 1]}` : prices.join(", ");
  };
  const [search, setSearch] = useState("");
  const rateRows = rates.map(rate => {
    const service = serviceTypes.find(item => item.id === rate.service_type_id);
    const territory = countries.find(item => item.id === rate.country_id)?.name
      || provinces.find(item => item.id === rate.province_id)?.name
      || municipalities.find(item => item.id === rate.municipality_id)?.name
      || locations.find(item => item.id === rate.location_id)?.name;
    return { rate, service, territory };
  }).filter(({ rate, service, territory }) =>
    [service?.name, territory, transportLabels[rate.transport_mode]].join(" ").toLowerCase().includes(search.trim().toLowerCase())
  );
  const visibleRates = expanded ? rateRows : rateRows.slice(0, 8);

  if (!rates.length) {
    return (
      <div className="rounded-2xl border border-dashed p-4 text-sm font-medium text-slate-400">
        Todavía no hay tarifas.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200">
      <div className="flex items-center justify-between bg-slate-50 px-4 py-3">
        <div>
          <h3 className="font-extrabold text-slate-950">
            Tarifas configuradas
          </h3>
          <p className="text-xs font-medium text-slate-500">
            {rateRows.length} tarifas
          </p>
        </div>

        {rateRows.length > 8 && (
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-bold text-blue-700 shadow-sm"
          >
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            {expanded ? "Mostrar menos" : `Ver ${rateRows.length - 8} más`}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 bg-white p-4">
        <Field label="Buscar por modalidad o destino">
          <input type="search" className="w-full rounded-xl border border-slate-300 px-3 py-2" value={search}
            onChange={event => { setSearch(event.target.value); setExpanded(false); }} placeholder="Ej. Caja dorada o Cuba" />
        </Field>
        <details className="text-sm">
          <summary className="cursor-pointer font-bold text-slate-700">Acciones masivas</summary>
          <div className="mt-2 space-y-3">
            <form className="space-y-2 rounded-2xl border border-slate-200 p-3" onSubmit={async (event) => {
              event.preventDefault();
              const price = Number(newPrice.replace(",", "."));
              if (!priceGroup || !Number.isFinite(price) || price < 0) return;
              if (await onBulkUpdateServicePrice(priceGroup.service.id, priceGroup.mode, price, priceGroup.count)) {
                setNewPrice("");
              }
            }}>
              <p className="font-bold text-slate-900">Cambiar precio por libra de una modalidad</p>
              <p className="text-xs text-slate-500">Cambia el precio en todos sus destinos a la vez. No toca el cargo de entrega de cada municipio.</p>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Modalidad">
                  <select required value={priceGroupKey} onChange={(event) => setPriceGroupKey(event.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2">
                    <option value="">Selecciona…</option>
                    {priceGroups.map((group) => (
                      <option key={group.key} value={group.key}>
                        {group.service.name} · {transportLabels[group.mode]} · ahora {priceLabel(group)}/lb
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Nuevo precio por libra (USD)">
                  <input required type="number" min="0" step="0.01" inputMode="decimal" value={newPrice}
                    onChange={(event) => setNewPrice(event.target.value)}
                    className="w-32 rounded-xl border border-slate-300 px-3 py-2" />
                </Field>
                <button disabled={saving || !priceGroup || newPrice === ""} className="rounded-xl bg-blue-700 px-3 py-2 font-bold text-white disabled:opacity-50">
                  Aplicar a {priceGroup ? `${priceGroup.count} destino(s)` : "todos"}
                </button>
              </div>
            </form>
            <button type="button" onClick={onBulkUpdateMinimumWeight} className="rounded-xl border px-3 py-2 font-bold">
              Aplicar peso mínimo a todas
            </button>
          </div>
        </details>
      </div>

      <div className="divide-y divide-slate-100">
        {!visibleRates.length && <p className="p-4 text-sm text-slate-600">No hay tarifas que coincidan con la búsqueda.</p>}
        {visibleRates.map(({ rate, service, territory }) => {
          const scopeLabel =
            rate.scope_type === "country"
              ? "País"
              : rate.scope_type === "province"
                ? "Provincia"
                : rate.scope_type === "municipality"
                  ? "Municipio"
                  : "Lugar APK";
          return (
            <div
              key={rate.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <div className="min-w-0">
                <p className="truncate font-bold text-slate-900">
                  {service?.name || "Modalidad"} · {territory || "Destino"}
                </p>
                <p className="text-xs font-medium text-slate-400">
                  {scopeLabel} · {transportLabels[rate.transport_mode]} · {rate.is_active ? "Activa" : "Inactiva"} · Mínimo:{" "}
                  {Number(rate.minimum_weight_lb || 0).toFixed(2)} lb · Cobro
                  mínimo: ${Number(rate.minimum_charge || 0).toFixed(2)} ·
                  Entrega: {rate.estimated_days_min ?? "?"}-
                  {rate.estimated_days_max ?? "?"} días
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span className="rounded-full bg-emerald-50 px-3 py-1.5 font-extrabold text-emerald-700">
                  {service?.billing_mode === "fixed"
                    ? `$${Number(rate.fixed_fee).toFixed(2)} fijo`
                    : `$${Number(rate.rate_per_lb).toFixed(2)}/lb`}
                  {rate.luxury_offer_lb != null && <span className="block text-xs">
                    Primeras {rate.luxury_offer_lb} lb · ${Number(rate.fixed_fee).toFixed(2)} por bulto · Extras a tarifa regular hasta {rate.maximum_weight_lb} lb en total
                  </span>}
                  {service?.billing_mode !== "fixed" && rate.weight_threshold_lb != null && <span className="block text-xs">Desde {rate.weight_threshold_lb} lb: ${Number(rate.rate_at_or_above_threshold).toFixed(2)}/lb</span>}
                </span>
                <button type="button" onClick={() => onEdit(rate)}
                  aria-label={`Editar tarifa de ${service?.name || "modalidad"} para ${territory || "destino"}`}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 font-bold text-blue-800 hover:bg-blue-50">
                  <Edit3 size={16} /> Editar
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(rate)}
                  disabled={deletingRateId === rate.id}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-red-200 bg-white text-red-600 transition hover:bg-red-50 disabled:cursor-wait disabled:opacity-50"
                  aria-label={`Eliminar tarifa de ${territory || "territorio"}`}
                  title="Eliminar tarifa"
                >
                  {deletingRateId === rate.id ? (
                    <Loader2 size={17} className="animate-spin" />
                  ) : (
                    <Trash2 size={17} />
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Al abrir "Configurar tarifa" de una modalidad que ya tiene precio, muestra el
 * precio actual y permite cambiarlo en todos sus destinos, para no confundirlo
 * con el formulario vacío de una tarifa nueva.
 */
function ExistingServiceRates({ service, rates, saving, onApply }: {
  service?: ShippingServiceType;
  rates: ShippingRate[];
  saving: boolean;
  onApply: (serviceId: string, transportMode: string, ratePerLb: number, count: number) => Promise<boolean>;
}) {
  const [prices, setPrices] = useState<Record<string, string>>({});
  if (!service || service.billing_mode === "fixed") return null;
  const groups = Array.from(rates.reduce((byMode, rate) => {
    if (rate.luxury_offer_lb != null) return byMode;
    const group = byMode.get(rate.transport_mode) || { mode: rate.transport_mode, count: 0, prices: new Set<number>() };
    group.count += 1;
    group.prices.add(Number(rate.rate_per_lb || 0));
    return byMode.set(rate.transport_mode, group);
  }, new Map<string, { mode: ShippingRate["transport_mode"]; count: number; prices: Set<number> }>()).values());
  if (!groups.length) return null;
  return (
    <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
      <div>
        <h3 className="font-black text-emerald-950">{service.name} ya tiene precio</h3>
        <p className="text-sm text-emerald-900">
          Para cambiar lo que se cobra, ponlo aquí y se aplica en todos sus destinos. El formulario de abajo es solo para agregar un destino nuevo.
        </p>
      </div>
      {groups.map((group) => {
        const current = [...group.prices].sort((a, b) => a - b).map((price) => `$${price.toFixed(2)}`);
        const value = prices[group.mode] ?? "";
        return (
          <form key={group.mode} className="flex flex-wrap items-end gap-3 rounded-xl bg-white p-3" onSubmit={async (event) => {
            event.preventDefault();
            const price = Number(value.replace(",", "."));
            if (!Number.isFinite(price) || price < 0) return;
            if (await onApply(service.id, group.mode, price, group.count)) setPrices((all) => ({ ...all, [group.mode]: "" }));
          }}>
            <div className="min-w-40">
              <p className="text-xs font-bold uppercase text-slate-500">{transportLabels[group.mode]} · {group.count} destino(s)</p>
              <p className="text-lg font-black text-slate-950">
                {current.length > 3 ? `${current[0]} a ${current[current.length - 1]}` : current.join(", ")} / lb
              </p>
            </div>
            <Field label="Nuevo precio por libra (USD)">
              <input required type="number" min="0" step="0.01" inputMode="decimal" value={value}
                onChange={(event) => setPrices((all) => ({ ...all, [group.mode]: event.target.value }))}
                className="w-32 rounded-xl border border-slate-300 px-3 py-2" />
            </Field>
            <button disabled={saving || value === ""} className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-50">
              Cambiar en todos
            </button>
          </form>
        );
      })}
    </section>
  );
}

type RatePricing = Parameters<typeof updateShippingRatePricing>[2];

function RatePriceEditor({ rate, service, saving, onCancel, onSave, onAddDestination }: {
  rate: ShippingRate;
  service?: ShippingServiceType;
  saving: boolean;
  onCancel: () => void;
  onAddDestination?: () => void;
  onSave: (values: RatePricing) => Promise<void>;
}) {
  const fixed = service?.billing_mode === "fixed";
  const promotion = rate.luxury_offer_lb != null;
  const mainField = fixed ? "fixed_fee" : "rate_per_lb";
  const [error, setError] = useState("");
  const input = "block w-full rounded-xl border border-slate-300 px-3 py-2";
  return <form className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/50 p-4" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => {
      const raw = form.get(name);
      return raw === "" || raw === null ? null : Number(raw);
    };
    const threshold = value("weight_threshold_lb");
    const alternate = value("rate_at_or_above_threshold");
    if (!fixed && (threshold === null) !== (alternate === null)) {
      setError("Completa el peso y el precio alternativo o deja ambos vacíos.");
      return;
    }
    const offerLimit = value("luxury_offer_lb");
    const maximum = value("maximum_weight_lb");
    if (promotion && (offerLimit === null || maximum === null || maximum < offerLimit)) {
      setError("El peso máximo debe ser igual o mayor al tramo promocional.");
      return;
    }
    setError("");
    const values: RatePricing = {
      [mainField]: value(mainField) ?? 0,
      minimum_weight_lb: promotion ? rate.minimum_weight_lb : value("minimum_weight_lb") ?? 0,
      maximum_weight_lb: maximum,
      ...(promotion && { luxury_offer_lb: offerLimit }),
      minimum_charge: promotion ? rate.minimum_charge : value("minimum_charge") ?? 0,
      ...(!fixed && {
        fixed_fee: value("fixed_fee") ?? 0,
        weight_threshold_lb: threshold,
        rate_at_or_above_threshold: alternate,
      }),
      estimated_days_min: value("estimated_days_min"),
      estimated_days_max: value("estimated_days_max"),
      priority: value("priority") ?? rate.priority,
    };
    const changes = Object.fromEntries(Object.entries(values).filter(([key, next]) => {
      const previous = rate[key as keyof RatePricing];
      return next !== (previous == null ? null : Number(previous));
    }));
    if (Object.keys(changes).length) void onSave(changes);
    else onCancel();
  }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-black text-slate-900">Editar precio · {service?.name || "Modalidad"}</h3>
      {onAddDestination && <button type="button" disabled={saving} onClick={onAddDestination}
        className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold text-blue-800">
        Agregar tarifa para otro destino
      </button>}
    </div>
    <Field label={fixed ? "Precio fijo (USD)" : promotion ? "Precio promocional por libra (USD)" : "Precio por libra (USD)"}>
      <input autoFocus name={mainField} type="number" min={promotion ? "0.01" : "0"} step="0.01" required defaultValue={rate[mainField]} className={input} />
    </Field>
    {promotion && <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Libras a precio promocional">
        <input name="luxury_offer_lb" type="number" min="0.01" step="0.01" required defaultValue={rate.luxury_offer_lb ?? ""} className={input} />
      </Field>
      <Field label="Máximo total por bulto (lb)">
        <input name="maximum_weight_lb" type="number" min="0.01" step="0.01" required defaultValue={rate.maximum_weight_lb ?? ""} className={input} />
      </Field>
      <Field label="Manejo por bulto (USD)">
        <input name="fixed_fee" type="number" min="0" step="0.01" required defaultValue={rate.fixed_fee} className={input} />
      </Field>
      <p className="text-sm text-slate-600 sm:col-span-3">Las libras extras se calculan con la tarifa regular {rate.transport_mode === "sea" ? "marítima" : "aérea"} vigente en este destino.</p>
    </div>}
    <details>
      <summary className="cursor-pointer text-sm font-bold text-slate-700">Peso, cargos y plazos</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {([
          ["minimum_weight_lb", "Peso mínimo facturable (lb)", "0.01"],
          ["maximum_weight_lb", "Peso máximo (lb)", "0.01"],
          ["minimum_charge", "Cobro mínimo (USD)", "0.01"],
          ...(!fixed ? [
            ["fixed_fee", "Cargo fijo adicional (USD)", "0.01"],
            ["weight_threshold_lb", "Peso para precio alternativo (lb)", "0.01"],
            ["rate_at_or_above_threshold", "Precio alternativo por libra (USD)", "0.01"],
          ] as const : []),
          ["estimated_days_min", "Entrega mínima (días)", "1"],
          ["estimated_days_max", "Entrega máxima (días)", "1"],
          ["priority", "Prioridad", "1"],
        ] as const).filter(([name]) => !promotion || ["estimated_days_min", "estimated_days_max", "priority"].includes(name))
          .map(([name, label, step]) => <Field key={name} label={label}>
          <input name={name} type="number" step={step} min={name === "weight_threshold_lb" ? "0.01" : "0"}
            defaultValue={rate[name] ?? ""} className={input} />
        </Field>)}
      </div>
    </details>
    {error && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button disabled={saving} className="rounded-xl bg-blue-700 px-4 py-2.5 font-bold text-white disabled:opacity-60">Guardar cambios</button>
      <button type="button" disabled={saving} onClick={onCancel} className="rounded-xl border bg-white px-4 py-2.5 font-bold">Cancelar</button>
    </div>
  </form>;
}
