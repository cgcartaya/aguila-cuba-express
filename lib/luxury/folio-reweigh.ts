/**
 * Corrección del peso de un envío de folio. Espejo de private.folio_reweigh_shipment_line (servidor):
 * recalcula con la tarifa guardada en el propio renglón (precio por libra, oferta y manejo, parte de la
 * agencia principal), nunca con la tarifa de hoy. El servidor vuelve a calcular y valida el total.
 */
export type ReweighableLine = {
  kind: string;
  unit: string;
  units: number;
  unitPrice: number;
  cargoType?: string;
  boxWeightLb?: number;
  realWeightLb?: number;
  volumetricLb?: number;
  returningOffer?: boolean;
  offerRate?: number;
  offerLimitLb?: number;
  handlingCents?: number;
  parentUnitCents?: number;
};

export type WeightField = "units" | "realWeightLb" | "boxWeightLb";

export type ReweighPatch = {
  units?: number; realWeightLb?: number; boxWeightLb?: number; cents?: number; grossCents?: undefined;
  offerCents?: number; additionalCents?: number; parentCents?: number;
};

const hundredths = (value: number) => Math.round(value * 100);
const twoDecimals = (value: number) => Number.isFinite(value) && Math.abs(value * 100 - hundredths(value)) < 1e-6;
const cents = (value: number) => Math.round(Number(value.toFixed(6)));

/** Qué peso se edita en este renglón: libras cobradas, peso real (volumétrico) o peso de la caja/equipo. */
export function editableWeightField(line: ReweighableLine): WeightField | null {
  if (line.kind !== "shipment") return null;
  if (line.unit === "lb") return line.volumetricLb !== undefined ? "realWeightLb" : "units";
  if (line.boxWeightLb !== undefined && (line.cargoType === "electronics" || line.units === 1)) return "boxWeightLb";
  return null;
}

export function currentWeight(line: ReweighableLine) {
  const field = editableWeightField(line);
  return field ? Number(line[field] ?? 0) : 0;
}

/** Devuelve los campos a actualizar o lanza un Error con un mensaje para el operador. */
export function reweighShipment(line: ReweighableLine, weight: number): ReweighPatch {
  const field = editableWeightField(line);
  if (!field) throw new Error("Este concepto no tiene un peso editable.");
  const max = field === "boxWeightLb" && line.cargoType === "electronics" ? 200 : 100000;
  const min = field === "realWeightLb" ? 0 : 0.01;
  if (!twoDecimals(weight) || weight < min || weight > max) {
    throw new Error(`Indica un peso entre ${min} y ${max.toLocaleString("en-US")} lb, con hasta dos decimales.`);
  }
  if (field === "boxWeightLb") return { boxWeightLb: weight };

  const units = field === "realWeightLb" ? Math.max(weight, hundredths(line.volumetricLb ?? 0) / 100) : weight;
  const patch: ReweighPatch = field === "realWeightLb" ? { realWeightLb: weight, units } : { units };
  let gross: number;
  if (line.returningOffer) {
    const limit = Number(line.offerLimitLb ?? 0);
    patch.offerCents = cents(Math.min(units, limit) * Number(line.offerRate ?? 0) * 100);
    patch.additionalCents = cents(Math.max(units - limit, 0) * line.unitPrice * 100);
    gross = patch.offerCents + patch.additionalCents + (line.handlingCents ?? 0);
  } else {
    gross = cents(units * line.unitPrice * 100);
  }
  if (gross < 1) throw new Error("El importe del envío debe ser de al menos un centavo.");
  if (line.parentUnitCents !== undefined) patch.parentCents = cents(units * line.parentUnitCents);
  return { ...patch, cents: gross, grossCents: undefined };
}
