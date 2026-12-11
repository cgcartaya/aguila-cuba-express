import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../lib/billing/folio-trips.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const module = { exports: {} };
vm.runInNewContext(outputText, { module, exports: module.exports });
const { folioShipmentMode, defaultTripForMode, tripsForMode } = module.exports;

const rate = (id, service, mode, country = 'cu') => ({ id, service_type_id: service, transport_mode: mode, is_active: true, scope_type: 'country', country_id: country, priority: 1 });
const rates = [rate('r1', 'air-misc', 'air'), rate('r2', 'sea-offer', 'sea')];
const trips = [
  { id: 'sea23', transport_mode: 'sea', is_default: false },
  { id: 'air23', transport_mode: 'air', is_default: false },
  { id: 'sea14', transport_mode: 'sea', is_default: true },
  { id: 'air14', transport_mode: 'air', is_default: true },
];

test('equipos y servicios toman su modalidad', () => {
  assert.equal(folioShipmentMode({ electronicsType: 'phone' }, rates, 'cu'), 'air');
  assert.equal(folioShipmentMode({ serviceId: 'air-misc' }, rates, 'cu'), 'air');
  assert.equal(folioShipmentMode({ serviceId: 'sea-offer' }, rates, 'mx'), 'sea');
  assert.equal(folioShipmentMode({}, rates, 'cu'), null);
});

test('un envío aéreo nunca sugiere un viaje marítimo', () => {
  assert.deepEqual(tripsForMode(trips, 'air').map(trip => trip.id), ['air23', 'air14']);
  assert.equal(defaultTripForMode(trips, 'air'), 'air14');
  assert.equal(defaultTripForMode(trips, 'air', 'air23'), 'air23');
  assert.equal(defaultTripForMode(trips, 'air', 'sea23'), 'air14');
});
