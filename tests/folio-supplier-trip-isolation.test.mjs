import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = new URL('../supabase/migrations/', import.meta.url);
const read = name => readFileSync(new URL(name, migrations), 'utf8');
const settlement = read('20261203190000_folio_supplier_settlements.sql');
const reassignment = read('20261209220422_folio_trip_reassignment.sql');
const migration = read('20261210194944_supplier_settlement_trip_isolation.sql');
const schema = `
  create schema private;
  create schema auth;
  create role anon;
  create role authenticated;
  create role service_role;
  create table stores (id uuid primary key);
  create table shipping_trips (id uuid primary key, store_id uuid, trip_number bigint,
    transport_mode text check (transport_mode in ('air', 'sea', 'ground', 'mixed', 'other')),
    deleted_at timestamptz, is_active bool default true);
  create table shipping_service_types (id uuid, store_id uuid, code text);
  create table shipping_rates (id uuid default gen_random_uuid(), store_id uuid, service_type_id uuid,
    transport_mode text, is_active bool default true, country_id uuid, scope_type text, priority integer);
  create table shipping_recipients (id uuid, store_id uuid, province_id uuid, municipality_id uuid, country_id uuid);
  create table shipping_provinces (id uuid, name text);
  create table shipping_municipalities (id uuid, name text);
  create table billing_module_settings (store_id uuid, create_shipments bool, shipments_since timestamptz,
    fee_per_folio numeric, fee_since timestamptz);
  create table shipping_platform_charges (shipment_id text primary key, store_id uuid,
    tracking_code text, operation_type text, amount numeric);
  create table luxury_folio_options (id uuid primary key, store_id uuid, kind text, name text);
  create table luxury_service_folios (id uuid primary key, store_id uuid, folio bigint, trip_id uuid,
    lines jsonb, is_test bool default false, cancelled_at timestamptz, customer_name text default 'Fixture',
    recipient_contacts jsonb default '{}', customer_id uuid, paid_cents bigint default 0,
    created_at timestamptz default now());
  create table shipments (id text primary key, store_id uuid, trip_id uuid, billing_folio_id uuid,
    billing_line_key uuid, package_number bigint, deleted_at timestamptz, deleted_by uuid,
    contains_package bool default true, service_type_id uuid, service_type_name text, service_price numeric,
    weight_subtotal numeric, amount_paid numeric, weight_lb numeric, rate_per_lb numeric, balance_due numeric,
    payment_status text, updated_by uuid, updated_at timestamptz, trip_order integer, tracking_code text, location text, country_id uuid, province_id uuid,
    municipality_id uuid, customer_id uuid, recipient_id uuid, notes text, status text, public_tracking_enabled bool,
    contains_money bool, package_billing_mode text, created_date text, created_by uuid);
  create unique index billing_shipment_key on shipments (billing_folio_id, billing_line_key);
  create table luxury_folio_supplier_costs (folio_id uuid, line_key uuid, store_id uuid, provider_id uuid,
    provider_name text, service_kind text, cents bigint, primary key (folio_id, line_key));
  create table luxury_folio_supplier_payments (id uuid primary key, folio_id uuid, line_key uuid, store_id uuid,
    cents bigint, paid_on date, method text, reference text, recorded_by uuid, settlement_id uuid);
  create table luxury_folio_events (folio_id uuid, store_id uuid, action text, actor uuid, detail jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select '00000000-0000-0000-0000-000000000999'::uuid $$;
  create function private.can_manage_luxury_folios(p_store uuid) returns bool language sql stable as
    $$ select p_store::text = current_setting('test.store', true) $$;
  create function public.has_store_access(p_store uuid) returns bool language sql stable as
    $$ select private.can_manage_luxury_folios(p_store) $$;
  create function public.normalize_shipping_trip_orders(uuid, uuid) returns void language sql as $$ select $$;
  create function private.billing_profile(uuid) returns text language sql as $$ select 'fixture'::text $$;
  create function private.folio_text_key(text) returns text language sql as $$ select lower(trim($1)) $$;
  create function private.validate_luxury_cash_outflow(uuid,date,bigint,text) returns void language sql as $$ select $$;
  create function private.luxury_folio_closed(luxury_service_folios) returns bool language sql as $$ select false $$;
`;
const tables = settlement.slice(settlement.indexOf('create table if not exists public.folio_supplier_tariffs'),
  settlement.indexOf('-- 3. Gestión'));
const oldFunctions = settlement.slice(settlement.indexOf('create or replace function private.folio_supplier_statement'),
  settlement.indexOf('grant execute on function public.apply_folio_supplier_settlement('));
const oldReassignment = reassignment.slice(reassignment.indexOf('create function'),
  reassignment.indexOf('create function public.apply_checked'));
const uuid = id => `00000000-0000-0000-0000-${String(id).padStart(12, '0')}`;
const [agency, otherAgency, air, sea, express, air2, mixed, foreignTrip, provider, otherProvider, foreignProvider] =
  Array.from({ length: 11 }, (_, i) => uuid(i + 1));
const historyTrip = uuid(12);
const [airService, seaService, expressService] = [uuid(20), uuid(21), uuid(22)];
const line = (key, serviceId, options = {}) => ({
  kind: 'shipment', financeKey: uuid(key), serviceId, unit: 'lb', units: 10, cents: 2000,
  description: 'Servicio', providerId: provider, ...options,
});

test('liquidación por bulto y modo en PostgreSQL aislado', async t => {
  const db = new PGlite();
  try {
    await db.exec(schema + tables + oldFunctions + oldReassignment);
    await db.exec(`
      create function public.apply_folio_supplier_settlement_from_account(
        uuid, uuid, uuid, uuid, bigint, bigint, date, text, text, text, uuid
      ) returns public.folio_supplier_settlements language sql as
      $$ select public.apply_folio_supplier_settlement($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) $$;
      insert into stores values ('${agency}'), ('${otherAgency}');
      insert into shipping_trips (id, store_id, trip_number, transport_mode) values
        ('${air}', '${agency}', 1, 'air'), ('${sea}', '${agency}', 2, 'sea'),
        ('${express}', '${agency}', 3, 'other'), ('${air2}', '${agency}', 4, 'air'),
        ('${mixed}', '${agency}', 5, 'mixed'), ('${foreignTrip}', '${otherAgency}', 1, 'air'),
        ('${historyTrip}', '${agency}', 6, 'air');
      insert into shipping_service_types values
        ('${airService}', '${agency}', 'aereo'), ('${seaService}', '${agency}', 'maritimo'),
        ('${expressService}', '${agency}', 'express');
      insert into shipping_rates (store_id, service_type_id, transport_mode) values
        ('${agency}', '${airService}', 'air'), ('${agency}', '${seaService}', 'sea'),
        ('${agency}', '${expressService}', 'express');
      insert into luxury_folio_options values ('${provider}', '${agency}', 'provider', 'A'),
        ('${otherProvider}', '${agency}', 'provider', 'B'), ('${foreignProvider}', '${otherAgency}', 'provider', 'C');
      select set_config('test.store', '${agency}', false);
    `);
    const folio = async (number, trip, lines, { isTest = false, cancelled = false, store = agency } = {}) => {
      await db.query(`insert into luxury_service_folios (id, store_id, folio, trip_id, lines, is_test, cancelled_at)
        values ($1,$2,$3,$4,$5,$6,case when $7 then now() end)`,
      [uuid(number), store, number, trip, JSON.stringify(lines), isTest, cancelled]);
    };
    await folio(100, air, [line(200, seaService)]);
    await db.query(`insert into shipments (id, store_id, trip_id, billing_folio_id, billing_line_key, package_number)
      values ('historical', $1, $2, $3, $4, 101)`, [agency, air, uuid(100), uuid(200)]);
    await folio(99, historyTrip, [line(199, seaService)]);
    await db.exec(`
      insert into shipments (id, store_id, trip_id, billing_folio_id, billing_line_key, package_number)
        values ('settled', '${agency}', '${historyTrip}', '${uuid(99)}', '${uuid(199)}', 98);
      insert into folio_supplier_settlements
        (id,store_id,trip_id,provider_id,provider_name,computed_cents,previously_paid_cents,invoice_cents,note_cents,
         paid_cents,paid_on,method,statement)
        values ('${uuid(998)}','${agency}','${historyTrip}','${provider}','A',1000,0,1000,0,1000,'2026-11-16',
          'Efectivo','{"lines":[{"folio":99,"category":"sea"}]}');
      insert into folio_supplier_settlement_lines values ('${uuid(998)}','${agency}','${uuid(99)}','${uuid(199)}',1000);
    `);
    const savedHistory = (await db.query('select * from folio_supplier_settlements')).rows;
    await db.exec(migration);
    await db.exec(`
      create trigger zz_sync_billing_folio_operations after insert or update of lines,cancelled_at,paid_cents,trip_id
        on public.luxury_service_folios for each row execute function private.sync_billing_folio_operations();
      update shipping_trips set transport_mode = 'express' where id = '${express}';
      insert into billing_module_settings values ('${agency}', true, '2000-01-01', null, null);
      insert into folio_supplier_tariffs (store_id, provider_id, category, charge, zone, price_cents, label, keywords)
        values ('${agency}', '${provider}', 'air_misc', 'lb', 'any', 220, 'Air', null),
        ('${agency}', '${provider}', 'sea', 'lb', 'any', 100, 'Sea', null),
        ('${agency}', '${provider}', 'express', 'lb', 'any', 300, 'Express', null),
        ('${agency}', '${provider}', 'sea', 'customs', 'any', 500, 'Aduana mar', 'bocina'),
        ('${agency}', '${provider}', 'air_misc', 'customs', 'any', 700, 'Aduana aire', 'bocina'),
        ('${agency}', '${otherProvider}', 'air_misc', 'lb', 'any', 100, 'Air', null);
    `);
    const statement = async (trip, selectedProvider = provider, store = agency) => (
      await db.query('select public.get_folio_supplier_statement($1,$2,$3) as value', [store, trip, selectedProvider])
    ).rows[0].value;
    const move = async (key, trip) => {
      const { rows: [shipment] } = await db.query('select id from shipments where billing_line_key=$1', [uuid(key)]);
      return db.query('select id from public.move_shipments_to_trip_v21($1,$2,$3)', [agency, [shipment.id], trip]);
    };
    const pay = (trip, snapshot, key, amount = snapshot.computedCents) => {
      const lines = Object.fromEntries(snapshot.lines.map(item => [item.lineKey, [
        item.targetCents, item.paidCents, item.computedCents, item.weightLb, item.pieces, item.category,
      ]]));
      return db.query(`select (public.apply_checked_folio_supplier_settlement(
        $1,$2,$3,$4,$5,$6,$7,'2026-11-16','Efectivo',null,null,null)).id as id`,
      [agency, trip, provider, uuid(key), JSON.stringify(lines), snapshot.computedCents, amount]);
    };

    await t.test('un bulto histórico incompatible se excluye y bloquea el pago directo', async () => {
      const result = await statement(air);
      assert.deepEqual(result.lines, []);
      assert.equal(result.tariffCents, 0);
      assert.equal(result.blockingCount, 1);
      assert.equal(result.inconsistencies[0].packageNumber, 101);
      await assert.rejects(pay(air, result, 700), /asignaciones/);
      await assert.rejects(move(200, air2), /modalidad compatible/);
      await move(200, sea);
      assert.equal((await statement(air)).blockingCount, 0);
    });
    await t.test('un marítimo ya liquidado en un viaje aéreo queda en el historial y jamás vuelve al total', async () => {
      const result = await statement(historyTrip);
      assert.deepEqual(result.groups, []);
      assert.equal(result.pendingCents, 0);
      assert.equal(result.blockingCount, 0);
      assert.equal(result.inconsistencies[0].settled, true);
      assert.deepEqual(result.settlements[0].folios, [99]);
      await assert.rejects(move(199, sea), /pago a proveedor/);
      assert.deepEqual((await db.query('select * from folio_supplier_settlements')).rows, savedHistory);
    });
    await t.test('viaje exclusivamente aéreo, con su tarifa y unidades', async () => {
      await folio(101, air, [line(201, airService)]);
      const result = await statement(air);
      assert.deepEqual(result.groups.map(group => group.category), ['air_misc']);
      assert.deepEqual([result.pieces, result.weightLb, result.pendingCents], [1, 10, 2200]);
    });
    await t.test('viaje exclusivamente marítimo y proveedor de varias modalidades', async () => {
      const result = await statement(sea);
      assert.deepEqual(result.groups.map(group => group.category), ['sea']);
      assert.equal(result.computedCents, 1000);
    });
    await t.test('express usa su propia modalidad y tarifas', async () => {
      await folio(102, express, [line(202, expressService)]);
      assert.deepEqual((await statement(express)).groups.map(group => group.category), ['express']);
      assert.equal((await statement(express)).computedCents, 3000);
      await assert.rejects(move(202, air), /modalidad compatible/);
    });
    await t.test('folio mixto: el bulto incompatible nace sin viaje y se puede reasignar al correcto', async () => {
      await folio(103, air, [line(203, airService), line(204, seaService, { groupId: 'mar' }), {
        kind: 'customs', groupId: 'mar', financeKey: uuid(205), description: 'Aduana · bocina', cents: 300,
      }]);
      const result = await statement(air);
      assert.deepEqual(result.lines.map(item => item.lineKey), [uuid(201), uuid(203)]);
      assert.equal(result.inconsistencies[0].folio, 103);
      assert.equal(result.blockingCount, 1);
      await move(204, sea);
      assert.equal((await statement(air)).blockingCount, 0);
      assert.equal((await statement(air)).computedCents, 4400);
      assert.equal((await statement(sea)).computedCents, 2500);
    });
    await t.test('reasignación individual y edición de cabecera conservan los viajes separados', async () => {
      await db.query('update luxury_service_folios set trip_id=$1 where id=$2', [air2, uuid(103)]);
      assert.deepEqual((await statement(air2)).lines.map(item => item.lineKey), [uuid(203)]);
      assert.ok((await statement(sea)).lines.some(item => item.lineKey === uuid(204)));
      await assert.rejects(db.query(
        'update luxury_service_folios set lines=jsonb_set(lines,\'{1,serviceId}\',to_jsonb($1::text)) where id=$2',
      [airService, uuid(103)]), /incompatible/);
    });
    await t.test('un adicional compartido se cobra una vez y se bloquea si sus bultos se separan', async () => {
      await folio(104, air, [line(206, airService, { groupId: 'aire' }), line(207, airService, { groupId: 'aire' }), {
        kind: 'customs', groupId: 'aire', financeKey: uuid(208), description: 'Aduana · bocina', cents: 300,
      }]);
      assert.equal((await statement(air)).computedCents, 7300);
      await move(207, air2);
      assert.equal((await statement(air)).blockingCount, 1);
      assert.equal((await statement(air2)).blockingCount, 1);
      await move(207, air);
    });
    await t.test('los filtros de proveedor excluyen otros servicios del mismo folio', async () => {
      await folio(105, air, [line(209, airService, { providerId: otherProvider })]);
      assert.equal((await statement(air)).computedCents, 7300);
      assert.equal((await statement(air, otherProvider)).computedCents, 1000);
    });
    await t.test('test y cancelados se excluyen incluso con cabecera del mismo viaje', async () => {
      await folio(106, air, [line(210, airService)], { isTest: true });
      await folio(107, air, [line(211, airService)]);
      await db.query('update luxury_service_folios set cancelled_at=now() where id=$1', [uuid(107)]);
      assert.equal((await statement(air)).computedCents, 7300);
    });
    await t.test('los pagos previos reducen el saldo y los pagos repetidos son idempotentes', async () => {
      await db.query(`insert into luxury_folio_supplier_costs values ($1,$2,$3,$4,'A','shipment',2200);
        `, [uuid(101), uuid(201), agency, provider]);
      await db.query(`insert into luxury_folio_supplier_payments (id,folio_id,line_key,store_id,cents)
        values ($1,$2,$3,$4,500)`, [uuid(701), uuid(101), uuid(201), agency]);
      const result = await statement(air);
      assert.equal(result.previouslyPaidCents, 500);
      assert.equal(result.pendingCents, 6800);
      const first = await pay(air, result, 702);
      assert.equal((await pay(air, result, 702)).rows[0].id, first.rows[0].id);
      await assert.rejects(pay(air, result, 703), /cambiaron/);
      await assert.rejects(pay(air2, result, 702), /otra liquidación/);
      const current = await statement(air);
      assert.equal(current.lines.length, 0);
      assert.equal(current.settlements[0].paidCents, 6800);
      assert.deepEqual(current.settlements[0].folios, [101, 104]);
      await assert.rejects(move(201, air2), /pago a proveedor/);
    });
    await t.test('la agencia no puede consultar otro viaje ni cobrar a un proveedor de otro tenant', async () => {
      await folio(108, foreignTrip, [line(212, airService, { providerId: foreignProvider })], { store: otherAgency, isTest: true });
      await assert.rejects(statement(foreignTrip), /no pertenece/);
      await assert.rejects(statement(foreignTrip, foreignProvider, otherAgency), /administrador/);
      await assert.rejects(statement(air, foreignProvider), /proveedor no pertenece/);
      await assert.rejects(move(203, foreignTrip), /otra tienda/);
    });
    await t.test('un viaje mixto admite aéreo y marítimo, cada uno con su categoría', async () => {
      await folio(109, mixed, [line(213, airService), line(214, seaService)]);
      assert.deepEqual((await statement(mixed)).groups.map(group => group.category), ['air_misc', 'sea']);
    });
    await t.test('un folio sin tracking conserva una cabecera compatible y rechaza una incompatible', async () => {
      await db.query('update billing_module_settings set create_shipments=false where store_id=$1', [agency]);
      await folio(110, air2, [line(215, airService)]);
      assert.ok((await statement(air2)).lines.some(item => item.lineKey === uuid(215)));
      await assert.rejects(folio(111, air2, [line(216, seaService)]), /incompatible/);
    });
  } finally {
    await db.close();
  }
});
