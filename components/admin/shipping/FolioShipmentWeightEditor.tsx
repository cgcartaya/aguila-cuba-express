"use client";

import { useState } from "react";
import { currentWeight, editableWeightField, reweighShipment, type ReweighableLine, type ReweighPatch } from "@/lib/luxury/folio-reweigh";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number) => currency.format(cents / 100);

type EditorLine = ReweighableLine & {
  id: string; cents: number; discountCents?: number; gift?: boolean; offerCents?: number; additionalCents?: number;
  existingIndex?: number;
};

/**
 * Peso editable de un envío dentro del folio (al crear o al editar). Recalcula al instante con la
 * tarifa del renglón y muestra el efecto en el concepto y en la factura. El servidor valida al guardar.
 */
export default function FolioShipmentWeightEditor({ line, invoiceTotal, paidCents, onChange }: {
  line: EditorLine; invoiceTotal: number; paidCents?: number; onChange: (patch: ReweighPatch) => void;
}) {
  const field = editableWeightField(line);
  const [draft, setDraft] = useState(() => String(currentWeight(line)));
  const [error, setError] = useState("");
  const [original] = useState(() => currentWeight(line));
  if (!field) return null;

  const byBox = field === "boxWeightLb";
  const weightCents = line.returningOffer ? (line.offerCents ?? 0) + (line.additionalCents ?? 0)
    : byBox ? Math.round(line.units * line.unitPrice * 100) : Math.round(Number((line.units * line.unitPrice * 100).toFixed(6)));
  const extra = line.returningOffer ? line.handlingCents ?? 0 : 0;
  const discount = line.gift ? weightCents + extra : line.discountCents ?? 0;
  const changed = currentWeight(line) !== original;
  const label = field === "realWeightLb" ? "Peso real (lb)" : byBox ? (line.cargoType === "electronics" ? "Peso del equipo (lb)" : "Peso real de la caja (lb)") : "Peso (lb)";

  function apply(value: string) {
    setDraft(value);
    const weight = Number(value);
    if (value.trim() === "" || !Number.isFinite(weight)) { setError("Indica el peso."); return; }
    try {
      onChange(reweighShipment(line, weight));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Peso inválido.");
    }
  }

  return <details className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2" open={changed || Boolean(error)}>
    <summary className="cursor-pointer text-sm font-semibold text-slate-700">
      Corregir peso · {currentWeight(line)} lb{changed && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-900">antes {original} lb</span>}
    </summary>
    <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
      <label className="font-semibold">{label}
        <input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" type="number" inputMode="decimal"
          min={field === "realWeightLb" ? 0 : 0.01} max={byBox && line.cargoType === "electronics" ? 200 : 100000} step="0.01"
          value={draft} aria-invalid={Boolean(error)} onChange={event => apply(event.target.value)} />
      </label>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 self-end text-xs text-slate-700">
        <dt>Unidad</dt><dd className="text-right">{byBox ? `${line.unit} (peso informativo)` : "libra (lb)"}</dd>
        {field === "realWeightLb" && <><dt>Volumétrico</dt><dd className="text-right">{line.volumetricLb} lb · se cobra el mayor</dd></>}
        {byBox ? <><dt>Tarifa</dt><dd className="text-right">{currency.format(line.unitPrice)} por {line.unit}</dd></>
          : line.returningOffer ? <><dt>Tarifa</dt><dd className="text-right">{currency.format(line.offerRate ?? 0)}/lb hasta {line.offerLimitLb} lb, luego {currency.format(line.unitPrice)}/lb</dd></>
          : <><dt>Tarifa aplicada</dt><dd className="text-right">{currency.format(line.unitPrice)}/lb</dd></>}
        <dt>{byBox ? "Importe" : "Importe por peso"}</dt><dd className="text-right">{money(weightCents)}</dd>
        {extra > 0 && <><dt>Manejo del bulto</dt><dd className="text-right">{money(extra)}</dd></>}
        {discount > 0 && <><dt>{line.gift ? "Obsequio" : "Descuento"}</dt><dd className="text-right">−{money(discount)}</dd></>}
        <dt className="font-bold">Subtotal del concepto</dt><dd className="text-right font-bold">{money(line.cents)}</dd>
        <dt className="font-bold">Total de la factura</dt><dd className="text-right font-bold">{money(invoiceTotal)}</dd>
        {paidCents !== undefined && paidCents > 0 && <>
          <dt>Pagado</dt><dd className="text-right">{money(paidCents)}</dd>
          {invoiceTotal >= paidCents
            ? <><dt>Pendiente de cobro</dt><dd className="text-right">{money(invoiceTotal - paidCents)}</dd></>
            : <><dt className="text-amber-800">Excedente a devolver</dt><dd className="text-right text-amber-800">{money(paidCents - invoiceTotal)}</dd></>}
        </>}
      </dl>
    </div>
    {byBox && <p className="mt-1 text-xs text-slate-600">Esta modalidad se cobra por {line.unit}: el peso corrige bultos, etiquetas y la factura del proveedor, no el precio.</p>}
    {error && <p role="alert" className="mt-1 text-sm font-bold text-red-700">{error}</p>}
    {changed && line.existingIndex !== undefined && !error && <p className="mt-1 text-xs text-slate-600">
      Se guarda al pulsar «Guardar cambios». Se conservan aranceles, productos, descuentos, pagos y seguimiento.
    </p>}
  </details>;
}
