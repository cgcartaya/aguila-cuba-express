"use client";

import { useEffect, useRef, useState } from "react";
import { METERS_PER_MILE, type USDeliveryAddress } from "@/lib/checkout/distance-delivery";
import type { CheckoutForm, CheckoutTotals } from "./types";

const addressFields = [
  { name: "street", label: "Número y calle", autoComplete: "address-line1", maxLength: 160 },
  { name: "city", label: "Ciudad", autoComplete: "address-level2", maxLength: 100 },
  { name: "state", label: "Estado (2 letras)", autoComplete: "address-level1", maxLength: 2 },
  { name: "zip", label: "ZIP", autoComplete: "postal-code", maxLength: 10 },
] as const;

export function USDistanceDeliveryAddressForm({ form, totals, storeId, showNotes, onPatch }: {
  form: CheckoutForm;
  totals: CheckoutTotals;
  storeId: string;
  showNotes: boolean;
  onPatch: (patch: Partial<CheckoutForm>) => void;
}) {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const address = form.us_delivery_address ?? { street: "", city: "", state: "", zip: "" };
  const inputClass = "mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2 font-normal";

  useEffect(() => () => request.current?.abort(), []);

  function changeAddress(name: keyof USDeliveryAddress, value: string) {
    setError("");
    onPatch({
      us_delivery_address: { ...address, [name]: value },
      delivery_formatted_address: "",
      delivery_distance_meters: null,
      delivery_quoted_fee: null,
      delivery_minimum_order: null,
    });
  }

  async function quote() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    onPatch({ delivery_distance_meters: null, delivery_quoted_fee: null, delivery_minimum_order: null });
    try {
      const response = await fetch("/api/checkout/delivery-distance/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, address }),
        signal: controller.signal,
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(result.error || "No pudimos cotizar la entrega.");
        return;
      }
      onPatch({
        city: result.address.city,
        exact_address: result.address.formattedAddress,
        delivery_formatted_address: result.address.formattedAddress,
        delivery_distance_meters: result.distanceMeters,
        delivery_quoted_fee: result.fee,
        delivery_minimum_order: result.minimumOrder,
      });
    } catch {
      if (!controller.signal.aborted) setError("No pudimos cotizar la entrega. Inténtalo de nuevo.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        request.current = null;
      }
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border bg-white p-5">
      <h2 className="text-lg font-bold">Dirección de entrega en EE. UU.</h2>
      <fieldset disabled={loading} className="grid gap-3 sm:grid-cols-2">
        {addressFields.map(({ name, label, autoComplete, maxLength }) => (
          <label key={name} className={name === "street" ? "text-sm font-semibold sm:col-span-2" : "text-sm font-semibold"}>
            {label}
            <input
              name={name === "street" ? "us_delivery_address" : `us_${name}`}
              value={address[name]}
              autoComplete={autoComplete}
              maxLength={maxLength}
              onChange={(event) => changeAddress(name, event.target.value)}
              className={inputClass}
            />
          </label>
        ))}
      </fieldset>
      <label className="block text-sm font-semibold">
        Apartamento o referencia (opcional)
        <input name="reference" autoComplete="address-line2" maxLength={200} value={form.reference}
          onChange={(event) => onPatch({ reference: event.target.value })} className={inputClass} />
      </label>
      {showNotes && (
        <label className="block text-sm font-semibold">
          Notas del pedido (opcional)
          <textarea name="notes" value={form.notes} maxLength={500}
            onChange={(event) => onPatch({ notes: event.target.value })} className={inputClass} />
        </label>
      )}
      <button type="button" onClick={quote} disabled={loading}
        className="min-h-11 rounded-xl bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-60">
        {loading ? "Verificando dirección…" : "Verificar dirección y cotizar"}
      </button>
      {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
      {form.delivery_minimum_order != null && form.delivery_distance_meters != null && (
        <div role="status" className="space-y-1 rounded-xl bg-blue-50 p-4 text-sm">
          <p className="font-semibold">{form.delivery_formatted_address}</p>
          <p>Distancia por carretera: {(form.delivery_distance_meters / METERS_PER_MILE).toFixed(2)} millas</p>
          <p>Delivery: ${totals.shippingCost.toFixed(2)}</p>
          <p>Compra mínima: ${totals.minimumOrder.toFixed(2)}</p>
          <p className="text-xs text-slate-600">
            Ruta de <a className="underline" href="https://project-osrm.org/">OSRM</a> con datos de{" "}
            <a className="underline" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>.
          </p>
          {totals.missingAmount > 0 && <p className="font-bold">Te faltan ${totals.missingAmount.toFixed(2)} en productos.</p>}
        </div>
      )}
    </section>
  );
}
