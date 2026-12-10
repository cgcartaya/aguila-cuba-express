import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// Solo la función pura del recálculo (el resto de la migración depende del esquema completo).
const migration = readFileSync(new URL('../supabase/migrations/20261210181000_folio_shipment_weight_edit.sql', import.meta.url), 'utf8');
const reweigh = migration.slice(migration.indexOf('create or replace function private.folio_reweigh_shipment_line'),
  migration.indexOf('-- 2) Aplicarlo'));

async function withDb(run) {
  const db = new PGlite();
  try {
    await db.exec('create schema private;' + reweigh);
    await run(async (line, input) => (await db.query('select private.folio_reweigh_shipment_line($1::jsonb, $2::jsonb) as r',
      [JSON.stringify(line), JSON.stringify(input)])).rows[0].r);
  } finally { await db.close(); }
}

test('peso por libra: 33 lb × $1 pasa a 40 lb = $40 y conserva la tarifa histórica', () => withDb(async call => {
  const line = { kind: 'shipment', unit: 'lb', units: 33, unitPrice: 1, cents: 3300, financeKey: 'k' };
  const r = await call(line, { ...line, units: 40 });
  assert.equal(Number(r.units), 40);
  assert.equal(Number(r.cents), 4000);
  assert.equal(Number(r.unitPrice), 1);
  assert.equal(Number(r.weightCorrectedFromLb), 33);
}));

test('oferta: libras de oferta, excedente a tarifa regular y manejo fijo', () => withDb(async call => {
  const line = { kind: 'shipment', unit: 'lb', units: 29, unitPrice: 1.99, returningOffer: true, offerRate: 1, offerLimitLb: 70,
    offerCents: 2900, additionalCents: 0, handlingCents: 2000, cents: 4900 };
  let r = await call(line, { units: 34 });
  assert.equal(Number(r.cents), 5400);
  r = await call(line, { units: 75 });
  assert.equal(Number(r.offerCents), 7000);
  assert.equal(Number(r.additionalCents), 995);
  assert.equal(Number(r.cents), 9995);
}));

test('agencia hija: recalcula la parte de la agencia principal', () => withDb(async call => {
  const r = await call({ kind: 'shipment', unit: 'lb', units: 25, unitPrice: 1.5, cents: 3750, parentUnitCents: 150, parentCents: 3750 }, { units: 28.5 });
  assert.equal(Number(r.cents), 4275);
  assert.equal(Number(r.parentCents), 4275);
}));

test('volumétrico: se corrige el peso real y se cobra el mayor', () => withDb(async call => {
  const line = { kind: 'shipment', unit: 'lb', units: 20, unitPrice: 3, realWeightLb: 12, volumetricLb: 20, cents: 6000 };
  assert.equal(Number((await call(line, { realWeightLb: 15 })).cents), 6000);
  assert.equal(Number((await call(line, { realWeightLb: 25 })).cents), 7500);
  await assert.rejects(call(line, { units: 30 }), /peso real/);
}));

test('cajas: el peso es informativo y la cantidad no cambia aquí', () => withDb(async call => {
  const line = { kind: 'shipment', unit: 'caja', units: 1, unitPrice: 80, boxWeightLb: 60, cents: 8000 };
  const r = await call(line, { boxWeightLb: 61.25, units: 1 });
  assert.equal(Number(r.boxWeightLb), 61.25);
  assert.equal(Number(r.cents), 8000);
  await assert.rejects(call(line, { units: 2 }), /cantidad de cajas/);
}));

test('sin cambios de peso no toca el renglón y rechaza pesos inválidos', () => withDb(async call => {
  const line = { kind: 'shipment', unit: 'lb', units: 10, unitPrice: 2, cents: 2000 };
  assert.deepEqual(await call(line, { units: 10 }), line);
  await assert.rejects(call(line, { units: 0 }), /peso entre/);
  await assert.rejects(call(line, { units: 10.123 }), /peso entre/);
}));
