import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const store = randomUUID();
const owner = randomUUID();
const operator = randomUUID();
const outsider = randomUUID();
const customer = randomUUID();
const method = randomUUID();
const supplier = randomUUID();
const legacy = randomUUID();
const recipient = randomUUID();
const cuba = randomUUID();
const sea = randomUUID();
const air = randomUUID();
const box = randomUUID();
const physicalProduct = randomUUID();
const historicalProductFolio = randomUUID();
const invoiceId = randomUUID();

test('Luxury operational folios preserve their number, payments and audit through closing and cancellation', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create schema private;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table stores(id uuid primary key, slug text, is_active boolean, module_shipping_enabled boolean);
      create table profiles(id uuid primary key, role text, active boolean, full_name text);
      create table store_users(store_id uuid, user_id uuid, role text, active boolean);
      create table shipping_customers(id uuid, store_id uuid, name text, phone text, address text, is_active boolean,
        normalized_phone text, birth_date date, identity_document text, email text, notes text, updated_at timestamptz);
      create function normalize_shipping_phone(raw text) returns text language sql as $$
        select regexp_replace(coalesce(raw,''),'[^0-9]','','g')
      $$;
      create table shipping_recipients(id uuid, store_id uuid, country_id uuid, name text, address text, phone text, is_active boolean,
        normalized_phone text, identity_card text, province_id uuid, municipality_id uuid, shipping_location_id uuid,
        legacy_location text, notes text, updated_at timestamptz);
      create table shipping_countries(id uuid, store_id uuid, code text);
      insert into shipping_countries values ('${cuba}','${store}','CU');
      create table shipping_provinces(id uuid, store_id uuid, country_id uuid);
      create table shipping_municipalities(id uuid, store_id uuid, province_id uuid);
      create table shipping_locations(id uuid, store_id uuid, municipality_id uuid);
      create table shipping_customer_recipients(store_id uuid, customer_id uuid, recipient_id uuid, is_active boolean,
        is_favorite boolean, relationship text, updated_at timestamptz);
      create table shipping_trips(id uuid, store_id uuid, deleted_at timestamptz);
      create table shipping_service_types(id uuid default gen_random_uuid(), store_id uuid, code text, name text, billing_mode text,
        is_active boolean, sort_order int default 0, unique(store_id,code));
      create table shipping_rates(id uuid default gen_random_uuid(), store_id uuid, service_type_id uuid, is_active boolean, scope_type text,
        country_id uuid, priority int default 100, fixed_fee numeric, rate_per_lb numeric, transport_mode text,
        maximum_weight_lb numeric, minimum_weight_lb numeric, minimum_charge numeric, weight_threshold_lb numeric, rate_at_or_above_threshold numeric);
      create table shipments(id uuid default gen_random_uuid(), store_id uuid, service_type_id uuid, country_id uuid,
        contains_package boolean, products_only boolean, package_billing_mode text, weight_lb numeric,
        weight_subtotal numeric, rate_per_lb numeric, service_type_name text);
      create table physical_store_products(id uuid, store_id uuid, name text, price numeric, is_active boolean, stock integer not null default 0);
      grant select, insert, update on physical_store_products to authenticated;
      grant select on stores to authenticated;
      insert into stores values ('${store}', 'luxury-travel-point', true, true);
      insert into profiles values ('${owner}','user',true,'Administrador'), ('${operator}','user',true,'Operador de Luxury'), ('${outsider}','user',true,null);
      insert into store_users values ('${store}','${owner}','OWNER',true), ('${store}','${operator}','OPERATIONS',true);
      insert into shipping_customers values ('${customer}','${store}','Cliente de prueba',null,null,true);
      insert into physical_store_products values ('${physicalProduct}','${store}','Producto físico',10,true,0);
      insert into shipping_recipients values ('${recipient}','${store}','${cuba}','Destinatario de prueba','Dirección','555-1234',true);
      insert into shipping_service_types values
        ('${sea}','${store}','luxury-sea','Marítimo','per_lb',true),
        ('${air}','${store}','luxury-air','Aéreo','per_lb',true),
        ('${box}','${store}','luxury-gold-12','Caja dorada','fixed',true);
      insert into shipping_rates values
        (gen_random_uuid(),'${store}','${sea}',true,'country','${cuba}',0,0,1.99,'sea'),
        (gen_random_uuid(),'${store}','${air}',true,'country','${cuba}',0,0,2.99,'air'),
        (gen_random_uuid(),'${store}','${box}',true,'country','${cuba}',0,45,0,'sea');
    `);
    for (const name of [
      '20261125195000_luxury_service_folios', '20261125200000_luxury_folio_products_and_customs',
      '20261125210000_luxury_folio_print_contacts', '20261126100000_luxury_folio_providers_payments',
      '20261126110000_luxury_folio_payment_status', '20261126120000_luxury_folio_statistics',
    ]) {
      await db.exec(readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'));
    }
    await db.exec(`
      alter table luxury_service_folios alter column created_at set default current_setting('test.clock')::timestamptz;
      select set_config('test.clock','2026-11-28T16:00:00Z',false);
      insert into luxury_service_folios(id,store_id,customer_id,customer_name,lines,total_cents,created_by)
        values ('${legacy}','${store}','${customer}','Prueba','[]',12345,'${owner}');
      insert into luxury_folio_options(id,store_id,kind,name) values
        ('${method}','${store}','method','Cuenta interna'), ('${supplier}','${store}','provider','Proveedor de prueba');
    `);
    const migration = readFileSync(new URL('../supabase/migrations/20261128160000_luxury_folio_lifecycle.sql', import.meta.url), 'utf8');
    await db.exec(migration.replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261128170000_luxury_folio_service_pricing.sql', import.meta.url), 'utf8')
      .replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261128180000_luxury_folio_documents.sql', import.meta.url), 'utf8'));
    await db.exec(`
      insert into luxury_service_folios(id,store_id,folio,customer_id,customer_name,lines,total_cents,created_by,is_test)
        values ('${historicalProductFolio}','${store}',2,'${customer}','Histórico',
          '[{"kind":"product","productId":"${physicalProduct}","units":1,"unitPrice":10,"cents":1000}]',1000,'${owner}',true);
    `);
    await db.exec(readFileSync(new URL('../supabase/migrations/20261128190000_luxury_folio_inventory.sql', import.meta.url), 'utf8')
      .replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261128200000_luxury_folio_finances.sql', import.meta.url), 'utf8')
      .replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261128210000_luxury_contact_directory.sql', import.meta.url), 'utf8'));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261129020000_luxury_configurable_shipping_tariffs.sql', import.meta.url), 'utf8')
      .replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261129031000_luxury_folio_issue_dates.sql', import.meta.url), 'utf8')
      .replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261129033000_luxury_folio_payment_backdating.sql', import.meta.url), 'utf8')
      .replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    await db.exec(readFileSync(new URL('../supabase/migrations/20261130030000_luxury_shipping_offer_weight_reference.sql', import.meta.url), 'utf8')
      .replaceAll('now()', "current_setting('test.clock')::timestamptz"));
    const scalar = async (sql, params = []) => (await db.query(`select ${sql} as value`, params)).rows[0].value;
    const getService = code => scalar("(select id from shipping_service_types where store_id=$1 and code=$2)", [store,code]);
    const seaPromo = await getService('luxury-offer-sea-55');
    const airPromo = await getService('luxury-offer-air-special');
    const gold22 = await getService('luxury-gold-22');
    const seaLuxury = await getService('luxury-offer-sea-luxury');
    const airLuxury = await getService('luxury-offer-air-luxury');
    assert.equal(Number(await scalar("(select count(*) from shipping_service_types where store_id=$1 and is_active)", [store])),12);
    assert.equal(await scalar("(select name from shipping_service_types where id=$1)",[box]),"CAJITA DORADA 12X12X12");
    assert.equal(await scalar("(select rate_per_lb::text from shipping_rates where service_type_id=$1)",[air]),"3.49");
    const asUser = async user => {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub','${user}',false); set role authenticated`);
    };
    const settings = () => scalar('luxury_folio_settings($1)', [store]);
    const configure = (next, month = null) => scalar('manage_luxury_folio_settings($1,$2,$3)', [store, next, month]);
    const status = (invoice, action) => scalar('to_jsonb(update_luxury_folio_status($1,$2,$3,$4,$5))',
      [store, invoice.id, invoice.revision, action, 'Motivo de prueba']);
    const write = (id, lines, total, number = null, revision = null, payments = []) =>
      scalar("to_jsonb(write_luxury_service_folio($1,$2,$3,null,$4::jsonb,$5,$6::jsonb,$7,$8))",
        [id, store, customer, JSON.stringify(lines), total, JSON.stringify(payments), number, revision]);
    const addPayment = payload => scalar('to_jsonb(add_luxury_folio_payment($1,$2,$3::jsonb))',
      [store, invoiceId, JSON.stringify(payload)]);
    const statistics = () => scalar('get_luxury_folio_statistics($1)', [store]);
    const service = { kind: 'other', notes: 'Servicio', unitPrice: 200 };
    const payment = (cents, receivedOn) => ({
      id: randomUUID(), cents, methodId: method, publicMethod: 'Cash', receivedOn, reference: 'ABC',
    });

    await asUser(owner);
    assert.equal((await statistics()).count, 0);
    assert.equal(await scalar('(select is_test from luxury_service_folios where id = $1)', [legacy]), true);
    await assert.rejects(write(invoiceId, [service], 20000), /configurar el primer folio/);
    await configure(2601160);
    await asUser(operator);
    await assert.rejects(configure(2601166), /requiere un administrador/);
    const getLink = id => scalar('get_luxury_folio_document_link($1,$2)', [store, id]);
    const readDocument = token => scalar('read_luxury_folio_document($1)', [token]);
    await assert.rejects(getLink(legacy), /operativo no existe/);
    const initial = payment(8000, '2026-11-28');
    let invoice = await write(invoiceId, [service], 20000, 2601165, null, [initial]);
    assert.equal(invoice.folio, 2601165);
    assert.equal(invoice.document_details.attendedBy, 'Operador de Luxury');
    const token = await getLink(invoiceId);
    await assert.rejects(readDocument(token), /permission denied/);
    await db.exec('reset role; set role service_role');
    const firstPdf = await readDocument(token);
    assert.equal(firstPdf.paid_cents, 8000);
    assert.equal(firstPdf.payments[0].publicMethod, 'Cash');
    assert.equal(firstPdf.payments[0].methodName, undefined);
    assert.equal(firstPdf.lines[0].providerId, undefined);
    assert.equal(firstPdf.lines[0].financeKey, undefined);
    assert.equal(await readDocument(randomUUID()), null);
    await asUser(operator);
    assert.equal((await settings()).nextNumber, 2601166);
    assert.equal((await write(invoiceId, [service], 20000, 2601165)).revision, invoice.revision);
    await assert.rejects(write(randomUUID(), [service], 20000, 2601165), /ya está en uso/);

    await db.exec("select set_config('test.clock','2026-11-29T16:00:00Z',false)");
    const second = payment(12000, '2026-11-29');
    await assert.rejects(addPayment(payment(12001, '2026-11-29')), /supera el saldo/);
    invoice = await addPayment(second);
    assert.equal(invoice.folio, 2601165);
    assert.equal(invoice.paid_cents, 20000);
    assert.equal(invoice.payment_status, 'paid');
    assert.deepEqual(invoice.payments.map(row => row.receivedOn), ['2026-11-28', '2026-11-29']);
    assert.equal((await addPayment(second)).payments.length, 2);
    assert.equal(await getLink(invoiceId), token);
    await db.exec('reset role; set role service_role');
    const updatedPdf = await readDocument(token);
    assert.equal(updatedPdf.folio, firstPdf.folio);
    assert.equal(updatedPdf.paid_cents, 20000);
    await asUser(operator);
    await assert.rejects(addPayment({ ...second, cents: 11000 }), /otros datos/);
    await assert.rejects(write(invoiceId, [service], 20000, null, 0), /factura cambió/);
    invoice = await write(invoiceId, [{ existingIndex: 0 }], 20000, null, invoice.revision);
    assert.equal(invoice.lines[0].unitPrice, 200);
    assert.equal(invoice.payments.length, 2);
    await assert.rejects(write(invoiceId, [{ ...service, unitPrice: 100 }], 10000, null, invoice.revision), /superan el total/);
    assert.equal((await statistics()).paid, 20000);

    await asUser(owner);
    await assert.rejects(configure(null, '2026-11-01'), /mes anterior/);
    await db.exec("select set_config('test.clock','2026-12-01T16:00:00Z',false)");
    await configure(null, '2026-11-01');
    await asUser(operator);
    await assert.rejects(write(invoiceId, [service], 20000, null, invoice.revision), /operativo abierto/);
    await assert.rejects(status(invoice, 'reopened'), /requiere un administrador/);
    await asUser(owner);
    invoice = await status(invoice, 'reopened');
    invoice = await write(invoiceId, [{ existingIndex: 0 }], 20000, null, invoice.revision);
    await configure(null, '2026-11-01');
    await assert.rejects(write(invoiceId, [service], 20000, null, invoice.revision), /operativo abierto/);
    invoice = await status(invoice, 'reopened');
    invoice = await status(invoice, 'cancelled');
    assert.equal(invoice.paid_cents, 20000);
    assert.ok(invoice.cancelled_at);
    assert.equal((await statistics()).count, 0);
    assert.equal(Number(await scalar("(select count(*) from luxury_folio_events where folio_id=$1 and action='payment')", [invoiceId])), 1);
    const nextInvoice = await write(randomUUID(), [service], 20000);
    assert.equal(nextInvoice.folio, 2601166);

    const remittance = { kind: 'remittance', recipientId: recipient, unitPrice: 75 };
    const promo = { kind: 'shipment', serviceId: seaPromo, recipientId: recipient, units: 80,
      guide: 'GUIA-10', hbl: 'HBL-10' };
    const mixed = await write(randomUUID(), [remittance, promo, service], 39490);
    assert.deepEqual(mixed.lines.map(line => line.cents), [8500, 10990, 20000]);
    assert.equal(mixed.lines[0].remittanceFeeCents, 1000);
    assert.equal(mixed.lines[0].recipientId, recipient);
    assert.equal(mixed.lines[1].handlingCents, 2000);
    assert.equal(mixed.lines[1].guide, 'GUIA-10');
    assert.equal(mixed.lines[1].hbl, 'HBL-10');
    const cases = await write(randomUUID(), [
      { ...remittance, unitPrice: 99.99 }, { ...remittance, unitPrice: 100 }, { ...remittance, unitPrice: 150 },
      { ...promo, units: 70 }, { ...promo, serviceId: airPromo, units: 100 },
      { ...promo, serviceId: gold22, units: 1, returningOffer: false, boxWeightLb: 110 },
    ], 96899);
    assert.deepEqual(cases.lines.map(line => line.cents), [10999, 11000, 16500, 9000, 33400, 16000]);
    assert.equal(cases.lines[5].boxWeightLb, 110);
    const heavy = { ...promo, units: 150, cargoType: 'durable' };
    const heavyFolio = await write(randomUUID(), [
      { ...heavy, serviceId: seaLuxury },
      { ...heavy, serviceId: airLuxury },
    ], 75770);
    assert.deepEqual(heavyFolio.lines.map(line => [
      line.cargoType, line.offerCents, line.additionalCents, line.handlingCents, line.cents,
    ]), [
      ['durable', 7000, 15920, 2000, 24920],
      ['durable', 20930, 27920, 2000, 50850],
    ]);
    const heavyGeneral = await write(randomUUID(), [
      { ...promo, serviceId: seaLuxury, units: 110, cargoType: 'general' },
      { ...promo, units: 150 },
    ], 41880);
    assert.deepEqual(heavyGeneral.lines.map(line => [line.cargoType, line.cents]), [
      ['general', 16960], ['general', 24920],
    ]);
    await assert.rejects(write(randomUUID(), [{ ...promo, serviceId: sea, returningOffer: true }], 10990), /modalidad de oferta/);
    await db.exec('reset role');
    const applied = (await db.query(`insert into shipments(store_id,service_type_id,country_id,contains_package,products_only,
      package_billing_mode,weight_lb,weight_subtotal,rate_per_lb)
      values ($1,$2,$3,true,false,'weight',80,0,0) returning id,weight_subtotal::float8 as subtotal`,[store,seaPromo,cuba])).rows[0];
    assert.equal(applied.subtotal,109.90);
    await db.query("update shipping_rates set rate_per_lb=2.10 where service_type_id=$1",[sea]);
    assert.equal(Number(await scalar("(select weight_subtotal from shipments where id=$1)",[applied.id])),109.90);
    const recalculated = await db.query("update shipments set weight_lb=81 where id=$1 returning weight_subtotal::float8 as subtotal",[applied.id]);
    assert.equal(recalculated.rows[0].subtotal,113.10);
    await db.query("update shipping_rates set rate_per_lb=1.99 where service_type_id=$1",[sea]);
    const heavyShipment = await db.query("update shipments set weight_lb=110 where id=$1 returning weight_subtotal::float8 as subtotal",[applied.id]);
    assert.equal(heavyShipment.rows[0].subtotal,169.60);
    await asUser(owner);
    const withoutRecipients = await write(randomUUID(), [{ ...remittance, recipientId: null }, { ...promo, recipientId: null }], 19490);
    assert.deepEqual(withoutRecipients.lines.map(line => line.recipientId), [null, null]);
    assert.deepEqual(withoutRecipients.lines.map(line => line.cents), [8500,10990]);
    await assert.rejects(write(randomUUID(), [remittance], 7500), /total cambió/);

    const directory = await db.query('select id from search_luxury_folio_recipients($1,$2)', [store, 'destinatario']);
    assert.deepEqual(directory.rows.map(row => row.id), [recipient]);
    const travel = await write(randomUUID(), [
      { kind: 'flight_international', unitPrice: 120, serviceDetails: { Pasajeros: 'Cliente', Localizador: 'ABC12', Otro: 'ignorar' } },
      { kind: 'pickup', unitPrice: 99, serviceDetails: { Zona: 'Lehigh Acres' } },
      { kind: 'discount', unitPrice: -10 }, { kind: 'tax', unitPrice: 4 },
    ], 11400);
    assert.deepEqual(travel.lines[0].serviceDetails, { Pasajeros: 'Cliente', Localizador: 'ABC12' });
    assert.deepEqual(travel.lines.map(line => line.cents), [12000, 0, -1000, 400]);
    const twoBultos = await write(randomUUID(), [promo, { ...promo, units: 40 }], 16990);
    assert.deepEqual(twoBultos.lines.map(line => line.handlingCents), [2000, 2000]);

    const editDocument = revision => scalar('to_jsonb(update_luxury_folio_document($1,$2,$3,$4::jsonb))', [
      store, travel.id, revision, JSON.stringify({ office: 'Lehigh Acres', attendedBy: 'Agente', terms: 'Condiciones acordadas', showSignature: true }),
    ]);
    const edited = await editDocument(travel.revision);
    assert.equal(edited.document_details.terms, 'Condiciones acordadas');
    assert.equal(edited.revision, travel.revision + 1);
    await assert.rejects(editDocument(travel.revision), /factura cambió/);

    const stock = () => scalar("(select stock from physical_store_products where id = $1)", [physicalProduct]);
    const manualStock = (request, kind, amount, expected = null) =>
      scalar('to_jsonb(record_luxury_stock($1,$2,$3,$4,$5,$6,$7))',
        [store, physicalProduct, request, kind, amount, expected, 'Prueba de inventario']);
    const physicalLine = { kind: 'product', productId: physicalProduct, units: 3 };
    await asUser(operator);
    await assert.rejects(manualStock(randomUUID(), 'restock', 20), /administrador/);
    await assert.rejects(write(randomUUID(), [physicalLine], 3000), /Existencias insuficientes/);
    await asUser(owner);
    const opening = randomUUID();
    await manualStock(opening, 'count', 20, 0);
    await manualStock(opening, 'count', 20, 0);
    await assert.rejects(manualStock(opening, 'count', 21, 0), /ya se usó/);
    await assert.rejects(db.query('update physical_store_products set stock = 50 where id=$1', [physicalProduct]), /reposici.n o el conteo/);
    assert.equal(await stock(), 20);

    await asUser(operator);
    const stockFolio = randomUUID();
    let inventoryInvoice = await write(stockFolio, [physicalLine], 3000);
    assert.equal(await stock(), 17);
    await write(stockFolio, [physicalLine], 3000);
    assert.equal(await stock(), 17);
    inventoryInvoice = await write(stockFolio, [{ existingIndex: 0, units: 2 }], 2000, null, inventoryInvoice.revision);
    assert.equal(inventoryInvoice.lines[0].units, 2);
    assert.equal(await stock(), 18);
    await assert.rejects(write(stockFolio, [{ existingIndex: 0, units: 21 }], 21000, null, inventoryInvoice.revision), /Existencias insuficientes/);
    assert.equal(await stock(), 18);

    await asUser(owner);
    await assert.rejects(manualStock(randomUUID(), 'count', 15, 20), /El stock cambió/);
    inventoryInvoice = await status(inventoryInvoice, 'cancelled');
    assert.equal(await stock(), 20);
    await assert.rejects(status(inventoryInvoice, 'cancelled'), /factura cambió/);
    assert.equal(await stock(), 20);
    const movements = (await db.query("select kind, delta, stock_after from luxury_inventory_movements where folio_id=$1 order by id", [stockFolio])).rows;
    assert.deepEqual(movements, [
      { kind: 'sale', delta: -3, stock_after: 17 },
      { kind: 'correction', delta: 1, stock_after: 18 },
      { kind: 'cancellation', delta: 2, stock_after: 20 },
    ]);

    const restock = randomUUID();
    await manualStock(restock, 'restock', 2);
    await manualStock(restock, 'restock', 2);
    assert.equal(await stock(), 22);
    const shipmentProduct = { ...physicalLine, units: 2, recipientId: recipient, groupId: randomUUID() };
    const shipmentInventory = await write(randomUUID(), [
      { ...promo, groupId: shipmentProduct.groupId }, shipmentProduct, { ...physicalLine, units: 1 },
    ], 13990);
    assert.equal(await stock(), 19);
    await status(shipmentInventory, 'cancelled');
    assert.equal(await stock(), 22);

    await db.exec(`reset role; update luxury_service_folios set is_test = false,
      created_at = current_setting('test.clock')::timestamptz, issued_on = current_setting('test.clock')::date where id = '${historicalProductFolio}'`);
    await asUser(owner);
    const historical = await write(historicalProductFolio, [{ existingIndex: 0, units: 3 }], 3000, null, 0);
    assert.equal(await stock(), 20);
    await status(historical, 'cancelled');
    assert.equal(await stock(), 22);

    const report = (from, until) => scalar('get_luxury_finance_report($1,$2,$3)', [store,from,until]);
    await db.exec("select set_config('test.clock','2027-01-31T16:00:00Z',false)");
    const supplierFolio = randomUUID();
    const paidService = { ...service, providerId: supplier };
    let supplierInvoice = await write(supplierFolio, [paidService], 20000);
    const financeKey = supplierInvoice.lines[0].financeKey;
    assert.ok(financeKey);
    const setCost = (cents, expected = null) => scalar('set_luxury_supplier_cost($1,$2,$3,$4,$5)',
      [store,supplierFolio,financeKey,cents,expected]);
    await setCost(10000);
    await setCost(10000);
    await assert.rejects(setCost(11000), /costo cambió/);
    await assert.rejects(write(supplierFolio, [service], 20000, null, supplierInvoice.revision), /Retira el costo/);
    supplierInvoice = await write(supplierFolio, [{ existingIndex: 0, providerId: supplier }], 20000, null, supplierInvoice.revision);
    assert.equal(supplierInvoice.lines[0].financeKey, financeKey);
    await db.exec("select set_config('test.clock','2027-02-01T16:00:00Z',false)");
    const payout = (id, cents, date = '2027-02-01') => scalar('add_luxury_supplier_payment($1,$2,$3,$4,$5,$6,$7,$8)',
      [store,supplierFolio,financeKey,id,date,cents,'Zelle','Pago parcial']);
    const expense = id => scalar('add_luxury_operating_expense($1,$2,$3,$4,$5,$6,$7,$8)',
      [store,id,'Renta','Oficina','2027-02-01',1500,'Cash','FEB']);
    await configure(null, '2027-01-01');
    await assert.rejects(setCost(11000, 10000), /debe estar abierto/);
    await assert.rejects(payout(randomUUID(), 3000, '2027-01-31'), /mes cerrado/);
    const supplierPaymentId = randomUUID();
    await payout(supplierPaymentId, 3000);
    await payout(supplierPaymentId, 3000);
    await assert.rejects(payout(supplierPaymentId, 4000), /otro pago/);
    await assert.rejects(payout(randomUUID(), 7001), /saldo del proveedor/);
    const expenseId = randomUUID();
    await expense(expenseId);
    await expense(expenseId);
    await assert.rejects(scalar('to_jsonb(add_luxury_folio_payment($1,$2,$3::jsonb))',
      [store,supplierFolio,JSON.stringify(payment(8000, '2027-02-01'))]), /folio debe estar abierto/i);
    supplierInvoice = await status(supplierInvoice, 'reopened');
    await scalar('to_jsonb(add_luxury_folio_payment($1,$2,$3::jsonb))',
      [store,supplierFolio,JSON.stringify(payment(8000, '2027-02-01'))]);
    await assert.rejects(setCost(2999,10000), /por debajo/);
    const january = await report('2027-01-01','2027-01-31');
    assert.equal(january.billed,20000);
    assert.equal(january.received,0);
    assert.equal(january.supplierCosts,10000);
    const february = await report('2027-02-01','2027-02-28');
    assert.equal(february.billed,0);
    assert.equal(february.received,8000);
    assert.equal(february.supplierPaid,3000);
    assert.equal(february.supplierDue,7000);
    assert.equal(february.expenses,1500);
    assert.equal(february.providers[0].provider,'Proveedor de prueba');
    await asUser(operator);
    await assert.rejects(report(null,null), /requiere un administrador/);
    assert.equal(Number(await scalar('(select count(*) from luxury_folio_supplier_costs)')), 0);
    assert.equal(Number(await scalar("(select count(*) from luxury_folio_events where action='supplier_cost_changed')")), 0);

    const secondCustomer = randomUUID();
    await db.exec(`reset role;
      insert into shipping_customers(id,store_id,name,phone,is_active,normalized_phone,birth_date)
        values ('${secondCustomer}','${store}','Segundo cliente','5550900',true,'5550900','1980-01-01');
      insert into shipping_customer_recipients(store_id,customer_id,recipient_id,is_active,is_favorite,relationship) values
        ('${store}','${customer}','${recipient}',true,true,'Madre'), ('${store}','${secondCustomer}','${recipient}',true,false,'Hermana');
    `);
    await asUser(operator);
    const directoryFor = id => scalar('get_luxury_customer_directory($1,$2)', [store,id]);
    const changeContact = (id, entry, scope, active) => scalar('set_luxury_directory_status($1,$2,$3,$4,$5)', [store,id,entry,scope,active]);
    const updateRecipient = id => scalar('update_luxury_directory_recipient($1,$2,$3,$4::jsonb)', [
      store,id,recipient,JSON.stringify({ name:'Nombre corregido', phone:'555-0910',address:'Nueva dirección',country_id:cuba,relationship:'Tía',identity_card:'ABC123' }),
    ]);
    const updateCustomer = values => scalar('to_jsonb(update_luxury_directory_customer($1,$2,$3::jsonb))', [store,customer,JSON.stringify(values)]);
    assert.equal((await directoryFor(secondCustomer))[0].relationship,'Hermana');
    assert.equal((await updateRecipient(customer)).name,'Nombre corregido');
    assert.equal((await directoryFor(secondCustomer))[0].name,'Nombre corregido');
    assert.equal((await directoryFor(secondCustomer))[0].relationship,'Hermana');
    assert.equal((await directoryFor(customer))[0].relationship,'Tía');
    assert.equal((await updateCustomer({name:'Cliente corregido',phone:'555-0999'})).birth_date,null);
    await assert.rejects(updateCustomer({name:'Error',phone:'555-0900',birth_date:'1980-01-01'}), /otro cliente/);
    await changeContact(customer,recipient,'link',false);
    assert.equal((await directoryFor(customer))[0].link_active,false);
    assert.equal((await directoryFor(secondCustomer))[0].link_active,true);
    await assert.rejects(updateRecipient(customer), /no está vinculado/);
    await changeContact(customer,recipient,'link',true);
    await changeContact(customer,recipient,'recipient',false);
    assert.equal((await directoryFor(secondCustomer))[0].is_active,false);
    assert.equal((await directoryFor(secondCustomer))[0].link_active,true);
    await changeContact(customer,recipient,'recipient',true);
    assert.equal((await directoryFor(secondCustomer))[0].is_active,true);
    await changeContact(customer,null,'customer',false);
    await assert.rejects(write(randomUUID(), [service], 20000), /cliente activo/);
    await changeContact(customer,null,'customer',true);
    await db.exec('reset role; set role service_role');
    const historicalReceipt = await readDocument(token);
    assert.equal(historicalReceipt.customer_name,'Cliente de prueba');
    assert.equal(historicalReceipt.paid_cents,20000);
    await asUser(outsider);
    await assert.rejects(directoryFor(customer), /No tienes acceso/);
    await assert.rejects(updateRecipient(customer), /No tienes acceso/);

    const backdated = randomUUID();
    const datedWrite = (on, revision = null, payments = []) => scalar(
      'to_jsonb(write_luxury_service_folio_dated($1,$2,$3,null,$4::jsonb,$5,$6::jsonb,null,$7,$8))',
      [backdated,store,customer,JSON.stringify(revision === null ? [service] : [{ existingIndex: 0 }]),20000,
        JSON.stringify(payments),revision,on]);
    await db.exec("select set_config('test.clock','2027-04-30T16:00:00Z',false)");
    await asUser(operator);
    await assert.rejects(datedWrite('2027-04-20'), /administrador/);
    await asUser(owner);
    await assert.rejects(datedWrite('2027-05-01'), /futura/);
    await assert.rejects(datedWrite('2027-04-20',null,[payment(5000,'2027-03-05')]), /45 días/);
    const receipt = await datedWrite('2027-04-20',null,[payment(5000,'2027-03-06')]);
    const addDatedPayment = day => scalar('to_jsonb(add_luxury_folio_payment($1,$2,$3::jsonb))',
      [store,backdated,JSON.stringify(payment(1000,day))]);
    await assert.rejects(addDatedPayment('2027-03-05'), /45 días/);
    const withAbono = await addDatedPayment('2027-03-06');
    assert.deepEqual(withAbono.payments.map(row => row.receivedOn), ['2027-03-06','2027-03-06']);
    assert.equal(receipt.issued_on,'2027-04-20');
    assert.equal(receipt.created_at.slice(0,10),'2027-04-30');
    const reportRange = await report('2027-03-06','2027-04-21');
    assert.equal(reportRange.billed,20000);
    assert.equal(reportRange.received,6000);
    await assert.rejects(datedWrite('2027-04-21',withAbono.revision), /45 días/);
    const correctedDate = await datedWrite('2027-04-19',withAbono.revision);
    assert.equal(correctedDate.issued_on,'2027-04-19');
    assert.equal(correctedDate.created_at,receipt.created_at);
    const datedToken = await getLink(backdated);
    await db.exec('reset role; set role service_role');
    assert.equal((await readDocument(datedToken)).issued_on,'2027-04-19');
    await asUser(owner);
    const cancelledBackdated = await status(correctedDate,'cancelled');
    assert.ok(cancelledBackdated.cancelled_at);
    assert.equal((await report('2027-04-19','2027-04-21')).billed,0);

    const scheduleId = randomUUID();
    const scheduled = await scalar("to_jsonb(write_luxury_service_folio_schedule($1,$2,$3,null,$4::jsonb,20000,'[]'::jsonb,null,null,$5,$6))",
      [scheduleId,store,customer,JSON.stringify([{ ...service, providerId: supplier, serviceOn: '2027-05-15' }]),'2027-04-20','2027-05-05']);
    assert.equal(scheduled.customer_due_on,'2027-05-05');
    assert.equal(scheduled.lines[0].serviceOn,'2027-05-15');
    await scalar('set_luxury_supplier_cost_schedule($1,$2,$3,$4,$5,$6)',
      [store,scheduleId,scheduled.lines[0].financeKey,7000,null,'2027-04-26']);
    const calendar = await scalar('get_luxury_folio_schedule_report($1,$2,$3)',[store,'2027-05-01','2027-05-31']);
    assert.deepEqual(calendar.revenue,[{ month:'2027-05',billed:20000 }]);
    assert.ok(calendar.alerts.some(row => row.folio === scheduled.folio && row.party === 'customer' && row.status === 'soon'));
    assert.ok(calendar.alerts.some(row => row.folio === scheduled.folio && row.party === 'supplier' && row.status === 'overdue'));

    await asUser(outsider);
    await assert.rejects(getLink(invoiceId), /No tienes acceso/);
    assert.equal(Number(await scalar("(select count(*) from luxury_inventory_movements)")), 0);
    await assert.rejects(db.query('select * from search_luxury_folio_recipients($1,$2)', [store, 'destinatario']), /No tienes acceso/);
    await assert.rejects(addPayment(payment(1, '2026-12-01')), /No tienes acceso/);
    assert.equal(Number(await scalar('(select count(*) from luxury_folio_events)')), 0);
  } finally {
    await db.close();
  }
});
