"use client";

import dynamic from "next/dynamic";
import { CheckCircle2, Loader2, MapPin, Route, Search, ShoppingBag, Truck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { METERS_PER_MILE, type USDeliveryAddress } from "@/lib/checkout/distance-delivery";
import Price from "@/components/tienda/Price";
import { emptyDeliveryQuote, hasConfirmedUSDelivery, type CheckoutForm, type CheckoutTotals } from "./types";

const LocationPickerMap = dynamic(() => import("@/components/maps/LocationPickerMap"), { ssr: false });

const addressFields = [
  { name: "street", label: "Número y calle", autoComplete: "address-line1", maxLength: 160 },
  { name: "city", label: "Ciudad", autoComplete: "address-level2", maxLength: 100 },
  { name: "state", label: "Estado (2 letras)", autoComplete: "address-level1", maxLength: 2 },
  { name: "zip", label: "ZIP Code", autoComplete: "postal-code", maxLength: 10 },
] as const;

const emptyLocation = {
  ...emptyDeliveryQuote,
  delivery_latitude: null,
  delivery_longitude: null,
  delivery_formatted_address: "",
  exact_address: "",
  city: "",
};

type QuoteResponse = {
  address: USDeliveryAddress & { formattedAddress: string; latitude: number; longitude: number };
  distanceMeters: number;
  fee: number;
  minimumOrder: number;
  error?: string;
};

export function USDistanceDeliveryAddressForm({ catalog, form, totals, storeId, showNotes, onPatch, onAddProducts }: {
  catalog?: Record<string, string[]> | null;
  form: CheckoutForm;
  totals: CheckoutTotals;
  storeId: string;
  showNotes: boolean;
  onPatch: (patch: Partial<CheckoutForm>) => void;
  onAddProducts: () => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState<"locate" | "quote" | null>(null);
  const request = useRef<AbortController | null>(null);
  const [attempted, setAttempted] = useState(false);
  const saved = form.us_delivery_address ?? { street: "", city: "", state: "", zip: "" };
  const address = catalog ? { ...saved, state: "FL" } : saved;
  const cities = catalog?.[address.zip.slice(0, 5)];
  const suggestions = cities ?? [...new Set(Object.values(catalog ?? {}).flat())].sort();
  const issues = {
    street: /^\d+[a-z]?\s+\S/i.test(address.street.trim()) ? "" : "Falta el número de la propiedad o el nombre de la calle.",
    zip: /^\d{5}(-\d{4})?$/.test(address.zip.trim()) ? "" : "Escribe los 5 dígitos del ZIP.",
    city: address.city.trim() ? "" : "Escribe la ciudad o selecciona una sugerencia.",
    state: /^[a-z]{2}$/i.test(address.state.trim()) ? "" : "Indica las dos letras del estado.",
  };
  const hasPoint = form.delivery_latitude != null && form.delivery_longitude != null && !!form.delivery_formatted_address;
  const confirmed = hasConfirmedUSDelivery(form);
  const inputClass = "mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--store-accent)]";
  const actionClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--store-accent)] disabled:opacity-60";

  useEffect(() => () => request.current?.abort(), []);

  function cancelRequest() {
    request.current?.abort();
    request.current = null;
    setPending(null);
    setError("");
  }

  function changeAddress(name: keyof USDeliveryAddress, value: string) {
    cancelRequest();
    const next = { ...address, [name]: value };
    if (catalog && name === "zip") {
      const options = catalog[value.slice(0, 5)];
      if (options?.length && !options.some(city => city.toLowerCase() === address.city.trim().toLowerCase())) {
        next.city = options[0];
      }
    }
    onPatch({ ...emptyLocation, us_delivery_address: next });
  }

  async function lookup(action: "locate" | "quote") {
    if (request.current) return;
    setAttempted(true);
    const first = addressFields.find(({ name }) => issues[name]);
    if (first) {
      document.getElementById("checkout-" + first.name)?.focus();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(action);
    setError("");
    onPatch(action === "locate" ? emptyLocation : emptyDeliveryQuote);
    try {
      const response = await fetch("/api/checkout/delivery-distance/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action, storeId, address,
          latitude: form.delivery_latitude,
          longitude: form.delivery_longitude,
        }),
        signal: controller.signal,
      });
      const result: QuoteResponse = await response.json();
      if (request.current !== controller) return;
      if (!response.ok) {
        setError(result.error || "No pudimos verificar la entrega.");
        return;
      }
      const { latitude, longitude, formattedAddress, city } = result.address;
      onPatch({
        delivery_latitude: latitude,
        delivery_longitude: longitude,
        delivery_formatted_address: formattedAddress,
        exact_address: formattedAddress,
        city,
        ...(action === "quote" && {
          delivery_distance_meters: result.distanceMeters,
          delivery_quoted_fee: result.fee,
          delivery_minimum_order: result.minimumOrder,
        }),
      });
    } catch {
      if (request.current === controller) setError("No pudimos verificar la entrega. Inténtalo de nuevo.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }

  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-start gap-3 border-b border-slate-200 bg-[var(--store-accent-soft)] px-4 py-5 sm:px-6">
        <span className="rounded-xl bg-white p-2.5 text-[var(--store-accent)]"><MapPin size={22} aria-hidden="true" /></span>
        <div>
          <h2 className="text-xl font-black text-slate-950 sm:text-2xl">¿Dónde entregamos tu pedido?</h2>
          <p className="mt-1 text-sm text-slate-700">{catalog ? "Escribe tu calle y ZIP. Revisa la ciudad sugerida y confirma la ubicación en el mapa." : "Introduce tu dirección y confirma el punto exacto de entrega."}</p>
        </div>
      </header>

      <div className="space-y-5 px-4 py-5 sm:px-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {catalog && <datalist id="local-cities">{suggestions.map(city => <option key={city} value={city} />)}</datalist>}
          {(catalog ? [addressFields[0], addressFields[3], addressFields[1], addressFields[2]] : addressFields).map(({ name, label, autoComplete, maxLength }) => (
            <label key={name} className={`block min-w-0 text-sm font-semibold ${name === "street" ? "col-span-2 sm:col-span-4" : name === "city" ? "col-span-2" : ""}`}>
              {catalog && name === "state" ? "Estado" : label}
              <input
                name={name === "street" ? "us_delivery_address" : `us_${name}`}
                id={"checkout-" + name}
                readOnly={!!catalog && name === "state"}
                list={catalog && name === "city" ? "local-cities" : undefined}
                inputMode={name === "zip" ? "numeric" : undefined}
                aria-invalid={attempted && !!issues[name]}
                aria-describedby={attempted && issues[name] ? "issue-" + name : undefined}
                placeholder={name === "street" ? "Escribe el número y el nombre de la calle" : undefined}
                value={address[name]}
                autoComplete={autoComplete}
                autoCapitalize={name === "state" ? "characters" : "words"}
                maxLength={maxLength}
                onChange={(event) => changeAddress(name, event.target.value)}
                className={inputClass}
              />
              {attempted && issues[name] && <span role="alert" id={"issue-" + name} className="mt-1 block text-red-700">{issues[name]}</span>}
            </label>
          ))}
          {cities && cities.length > 1 && (
            <div className="col-span-full flex flex-wrap items-center gap-2 text-sm">
              <span>Ciudades para este ZIP</span>
              {cities.map(city => <button type="button" key={city} aria-pressed={address.city === city}
                className="min-h-11 rounded-xl border px-3 aria-pressed:bg-[var(--store-accent-soft)]"
                onClick={() => changeAddress("city", city)}>{city}</button>)}
            </div>
          )}
          <label className="col-span-2 block text-sm font-semibold">
            Apartamento, unidad o referencia (opcional)
            <input name="reference" autoComplete="address-line2" maxLength={200} value={form.reference}
              onChange={(event) => onPatch({ reference: event.target.value })} className={inputClass} />
          </label>
          {showNotes && (
            <label className="col-span-2 block text-sm font-semibold">
              Instrucciones para el repartidor (opcional)
              <textarea name="notes" value={form.notes} maxLength={500} rows={2}
                onChange={(event) => onPatch({ notes: event.target.value })} className={inputClass} />
            </label>
          )}
        </div>

        <button type="button" onClick={() => void lookup("locate")} disabled={!!pending || !storeId}
          className={`${actionClass} border border-slate-300 bg-white text-[var(--store-accent)] hover:bg-slate-50`}>
          {pending === "locate" ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
          {pending === "locate" ? "Buscando dirección…" : "Ubicar dirección en el mapa"}
        </button>

        {hasPoint && (
          <div className="space-y-3 border-t border-slate-200 pt-5">
            <p className="text-sm font-semibold text-slate-900">{form.delivery_formatted_address}</p>
            <p className="text-sm text-slate-600">Comprueba que el marcador esté situado en la entrada donde deseas recibir tu pedido.</p>
            <LocationPickerMap
              latitude={form.delivery_latitude}
              longitude={form.delivery_longitude}
              startLocked
              enableGeolocation
              showLocationHint={false}
              onChange={(latitude, longitude) => {
                cancelRequest();
                onPatch({ ...emptyDeliveryQuote, delivery_latitude: latitude, delivery_longitude: longitude });
              }}
              onClear={() => {
                cancelRequest();
                onPatch(emptyLocation);
              }}
            />
            <button type="button" onClick={() => void lookup("quote")} disabled={!!pending || confirmed}
              className={`${actionClass} w-full bg-[var(--store-accent)] text-white hover:brightness-90 sm:w-auto`}>
              {pending === "quote" ? <Loader2 size={16} className="animate-spin" /> : confirmed ? <CheckCircle2 size={16} /> : <Truck size={16} />}
              {pending === "quote" ? "Calculando entrega…" : confirmed ? "Ubicación confirmada" : "Confirmar ubicación y calcular entrega"}
            </button>
          </div>
        )}

        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800">{error}</p>}
        {!confirmed && !error && <p role="status" className="text-sm text-slate-600">{pending ? "Validando la entrega…" : "Ubicación pendiente de confirmación"}</p>}
        {confirmed && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="flex items-center gap-2 font-bold text-emerald-800"><CheckCircle2 size={18} /> Punto de entrega confirmado</h3>
            <dl className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-xl bg-white p-3">
                <dt className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><Route size={14} /> Distancia por carretera</dt>
                <dd className="mt-1 font-black">{((form.delivery_distance_meters ?? 0) / METERS_PER_MILE).toFixed(2)} millas</dd>
              </div>
              <div className="rounded-xl bg-white p-3">
                <dt className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><Truck size={14} /> Entrega</dt>
                <dd className="mt-1 font-black"><Price usd={totals.shippingCost} /></dd>
              </div>
              <div className="rounded-xl bg-white p-3">
                <dt className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><ShoppingBag size={14} /> Compra mínima</dt>
                <dd className="mt-1 font-black"><Price usd={totals.minimumOrder} /></dd>
              </div>
            </dl>
            {totals.missingAmount > 0 ? (
              <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900">
                <p role="status">Te faltan <Price usd={totals.missingAmount} /> para alcanzar la compra mínima de tu zona.</p>
                <progress aria-label="Progreso hacia la compra mínima" value={totals.subtotal} max={totals.minimumOrder} className="block w-full accent-amber-700" />
                <button type="button" onClick={onAddProducts} className="min-h-11 underline underline-offset-4">Agregar productos</button>
              </div>
            ) : <p role="status" className="text-sm font-semibold text-emerald-800">Tu pedido cumple la compra mínima.</p>}
            <p className="text-xs text-slate-600">
              Ruta de <a className="underline" href="https://project-osrm.org/">OSRM</a> con datos de{" "}
              <a className="underline" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
