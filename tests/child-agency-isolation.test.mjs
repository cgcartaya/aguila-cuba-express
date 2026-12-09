import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = new URL('../supabase/migrations/', import.meta.url);
const migration = file => readFileSync(new URL(file + '.sql', migrations), 'utf8');
const definition = (file, name) => {
  const sql = migration(file);
  const start = sql.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, name);
  const end = sql.indexOf('\n$$;', start);
  assert.notEqual(end, -1, name);
  return 'create or replace ' + sql.slice(start, end + 4);
};
const relationships = '20261205160000_parent_child_agencies';
const statements = '20261205240000_parent_child_statement';
const packages = '20261205250000_child_package_statistics';
const uid = n => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;

test('historical folios stay with their issuer and billing principal, with server-side role checks', async () => {
  const db = new PGlite();
  const [parent, childA, childB, otherParent, unusedChild, paymentsOnly, historical, invoiceA, invoiceB,
    staff, restricted, childStaff, otherStaff, ownPackage, historicalPackage] = Array.from({ length: 15 }, (_, i) => uid(i + 1));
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
      create table public.stores(id uuid primary key, name text, slug text, logo_url text, domain text, subdomain text,
        parent_store_id uuid references public.stores(id), is_active bool default true, module_shipping_enabled bool default true,
        module_billing_enabled bool default true, has_child_agencies bool default false);
      create table public.profiles(id uuid, active bool, role text, full_name text);
      create table public.store_users(store_id uuid, user_id uuid, active bool, role text, permissions jsonb);
      create table private.store_parent_links(child_store_id uuid primary key, parent_store_id uuid, provider_id uuid,
        created_at timestamptz, default_unit_cost_usd numeric);
      create table private.parent_child_payments(id uuid primary key, parent_store_id uuid, child_store_id uuid,
        cents bigint, received_on date, method text, reference text, notes text, created_by uuid, created_at timestamptz default now(),
        voided_at timestamptz, voided_by uuid, void_reason text);
      create table public.luxury_service_folios(
        id uuid primary key, store_id uuid references public.stores(id), created_at timestamptz not null default now(),
        folio bigint, is_test bool default false, cancelled_at timestamptz, issued_on date default current_date,
        total_cents bigint default 2000, paid_cents bigint default 0, payment_status text default 'pending',
        payments jsonb default '[]', customer_id uuid, customer_name text, lines jsonb default '[]', recipient_contacts jsonb, sender_contact jsonb);
      create table public.shipping_service_types(id uuid, store_id uuid, billing_mode text, name text);
      create table public.shipping_rates(service_type_id uuid, transport_mode text);
      create table public.shipments(id uuid, tracking_code text, status text);
      create table public.shipping_customers(id uuid, store_id uuid, name text, phone text, address text, email text,
        birth_date date, identity_document text, name_parts jsonb);
      create table public.shipping_recipients(id uuid, store_id uuid, name text, phone text, address text,
        province_id uuid, municipality_id uuid, identity_card text, name_parts jsonb, address_parts jsonb);
      create table public.shipping_provinces(id uuid, name text);
      create table public.shipping_municipalities(id uuid, name text);
      create table private.billing_folio_packages(id uuid primary key, store_id uuid, folio_id uuid, line_key text, shipment_number int,
        piece_number int, code text, public_token uuid, shipment_id uuid, contents text, weight_lb numeric, length_in numeric,
        width_in numeric, height_in numeric, print_count int, last_printed_at timestamptz, provider_hawb text,
        provider_sent_at timestamptz, updated_at timestamptz);
      create function public.is_super_admin() returns boolean language sql as $$ select auth.uid() = '00000000-0000-4000-a000-000000000010'::uuid $$;
      create function private.billing_profile(uuid) returns text language sql as $$ select 'standard'::text $$;
      create function private.write_folio_with_mode(uuid,p_store uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)
      returns void language plpgsql as $$
      begin
        perform pg_advisory_xact_lock(hashtextextended(p_store::text, 0));
      end;
      $$;
      create function public.read_luxury_folio_document(p_token uuid) returns jsonb language sql stable security definer
      set search_path='' as $$
        select jsonb_build_object('folio', f.folio) from public.luxury_service_folios f where f.id = p_token
      $$;
      insert into public.stores(id, name, slug, parent_store_id) values
        ('${parent}', 'Parent', 'parent', null), ('${otherParent}', 'Other Parent', 'other', null),
        ('${childA}', 'Child A', 'child-a', '${parent}'), ('${childB}', 'Child B', 'child-b', '${parent}'),
        ('${unusedChild}', 'Unused child', 'unused-child', '${parent}'),
        ('${paymentsOnly}', 'Payments child', 'payments-child', '${parent}');
      insert into private.store_parent_links(child_store_id, parent_store_id, created_at) values
        ('${childA}', '${parent}', '2026-12-05'), ('${childB}', '${parent}', '2026-12-05');
      insert into public.profiles(id,active,role) values
        ('${staff}', true, 'store_owner'), ('${restricted}', true, 'store_owner'),
        ('${childStaff}', true, 'store_owner'), ('${otherStaff}', true, 'store_owner');
      insert into public.store_users values
        ('${parent}', '${staff}', true, 'OWNER', '{}'),
        ('${parent}', '${restricted}', true, 'OPERATIONS', '{"shipping.create":false}'),
        ('${childA}', '${childStaff}', true, 'OWNER', '{}'),
        ('${otherParent}', '${otherStaff}', true, 'OWNER', '{}');
      insert into public.luxury_service_folios (id, store_id, folio, created_at, lines) values
        ('${historical}', '${childA}', 1, '2026-12-04', '[{"kind":"shipment","units":4,"parentCents":777}]'),
        ('${invoiceA}', '${childA}', 2, '2026-12-06', '[{"kind":"shipment","units":2,"parentCents":1000}]'),
        ('${invoiceB}', '${childB}', 2, '2026-12-06', '[{"kind":"shipment","units":3,"parentCents":1500}]');
      insert into private.billing_folio_packages (id,store_id,folio_id,line_key,piece_number,provider_hawb) values
        ('${ownPackage}', '${childA}', '${invoiceA}', 'line-1', 1, 'EXAMPLE'),
        ('${historicalPackage}', '${childA}', '${historical}', 'line-1', 1, 'OLDER');
      insert into private.parent_child_payments(id,parent_store_id,child_store_id,cents,received_on,method) values
        (gen_random_uuid(), '${parent}', '${paymentsOnly}', 100, current_date, 'Cash');
    `);

    for (const [file, names] of [
      ['20261202160000_billing_module_general', ['private.can_access_luxury_folios']],
      ['20261205180000_agency_price_lists', ['private.is_store_owner_admin']],
      [relationships, ['private.is_store_parent_staff', 'private.is_parent_staff',
        'public.get_child_agencies_summary', 'public.list_child_folios', 'public.get_child_folio']],
      [statements, ['private.parent_child_charges', 'private.parent_child_balance', 'public.get_parent_child_statement', 'public.record_parent_child_payment']],
      ['20261205230000_child_parent_share', ['private.child_folio_parent_cents', 'public.get_my_parent_share']],
      [packages, ['private.folio_package_rows', 'public.get_child_package_statistics']],
      ['20261206020000_store_home_dashboard', ['public.get_store_home']],
    ]) {
      for (const name of names) await db.exec(definition(file, name));
    }
    await db.exec(migration('20261207000000_folio_issuer_and_solvedcargo_access'));
    await db.exec(migration('20261207020616_child_agency_isolation'));
    // Keep writer dependencies minimal while applying the real reconciliation migrations.
    await db.exec(`
      create function public.get_wf_shipping_folio_finances(p_store uuid,p_from date,p_until date)
      returns jsonb language plpgsql as $$
      declare link private.store_parent_links;
      begin
        select * into link from private.store_parent_links where child_store_id=p_store;
        return (select jsonb_agg(f.id) from public.luxury_service_folios f where f.store_id = p_store and not f.is_test);
      end;
      $$;
      create or replace function private.write_folio_with_mode(uuid,p_store uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)
      returns void language plpgsql as $$
      begin
        perform jsonb_build_object(
        'contents', nullif(left(btrim(line->>'contents'), 1000), ''),
        'fixture', 0);
      end;
      $$;
    `);
    await db.exec(definition(relationships, 'public.saas_set_parent_store'));
    await db.exec(definition(statements, 'public.void_parent_child_payment'));
    await db.exec(migration('20261207170000_billing_package_dispatches'));
    const packageSync = migration('20261208070000_folio_shipment_contents');
    await db.exec('alter table private.billing_folio_packages add column line_contents text;');
    await db.exec(packageSync.slice(packageSync.indexOf('create or replace function public.sync_billing_folio_packages'), packageSync.lastIndexOf('commit;')));
    await db.exec(migration('20261209220000_child_agency_reconciliation'));
    await db.exec(migration('20261209230000_child_agency_closings'));
    await db.exec(migration('20261210000000_child_agency_link_history'));
    await db.exec(migration('20261210010000_child_agency_closed_period_adjustments'));
    await db.exec('set role authenticated');
    const as = user => db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
    const list = (p = parent, c = null) => db.query('select public.list_child_folios($1, $2) data', [p, c]).then(r => r.rows[0].data);
    const summary = () => db.query('select public.get_child_agencies_summary($1) data', [parent]).then(r => r.rows[0].data);
    const detail = (p, f) => db.query('select public.get_child_folio($1,$2) data', [p, f]).then(r => r.rows[0].data);
    const stats = () => db.query('select public.get_child_package_statistics($1) data', [parent]).then(r => r.rows[0].data);
    const payload = (c, b) => db.query('select public.billing_folio_package_provider_payload($1,$2) data', [c, b]).then(r => r.rows[0].data);
    const saveHawb = (c, b) => db.query("select public.set_billing_folio_package_provider_hawb($1,$2,'NEW') data", [c, b]);
    const statementFor = (p, c) => db.query('select public.get_parent_child_statement($1,$2) data', [p, c]).then(r => r.rows[0].data);
    const denied = { code: '42501' };

    await as(staff);
    assert.deepEqual((await list()).rows.map(row => row.storeId).sort(), [childA, childB].sort());
    assert.equal((await list(parent, childA)).rows[0].id, invoiceA);
    assert.equal((await detail(parent, invoiceA)).packages[0].providerHawb, 'EXAMPLE');
    assert.equal((await summary()).find(row => row.storeId === childA).parentCents, 1000);
    assert.equal((await stats()).folios, 2);
    assert.equal((await statementFor(parent, childA)).balanceCents, 1000);
    assert.equal((await statementFor(parent, childB)).balanceCents, 1500);
    assert.equal((await payload(childA, ownPackage)).providerHawb, 'EXAMPLE');
    await saveHawb(childA, ownPackage);
    await assert.rejects(detail(parent, historical), /No se encontró la factura/);
    await assert.rejects(payload(childA, historicalPackage), denied);

    await as(restricted);
    for (const operation of [list, summary, stats, () => detail(parent, invoiceA), () => payload(childA, ownPackage),
      () => saveHawb(childA, ownPackage), () => statementFor(parent, childA)]) await assert.rejects(operation(), denied);
    await as(childStaff);
    await assert.rejects(list(), denied);
    await assert.rejects(payload(childA, ownPackage), denied);
    assert.equal((await statementFor(parent, childA)).balanceCents, 1000);
    await assert.rejects(statementFor(parent, childB), denied);
    await as(otherStaff);
    assert.equal((await list(otherParent, childA)).total, 0);
    await assert.rejects(detail(otherParent, invoiceA), /No se encontró la factura/);
    await assert.rejects(saveHawb(childA, ownPackage), denied);

    await db.exec('reset role');
    await db.query(`update public.store_users set permissions = '{"shipping.view":false}' where user_id = $1`, [restricted]);
    await db.exec('set role authenticated');
    await as(restricted);
    await assert.rejects(list(), denied);
    await db.exec('reset role');
    for (const id of [childA, paymentsOnly]) {
      await assert.rejects(db.query('update public.stores set parent_store_id = null where id = $1', [id]), { code: '23514' });
      await assert.rejects(db.query('update public.stores set parent_store_id = $1 where id = $2', [otherParent, id]), { code: '23514' });
    }
    await db.query("update public.luxury_service_folios set issued_on='2025-12-04' where id = $1", [invoiceA]);
    const one = async (query, args) => (await db.query(query, args)).rows[0].data;
    await db.exec('set role authenticated');
    await as(staff);
    assert.equal((await one("select public.list_child_folios($1,$2,null,null,null,'#000002') data", [parent, childA])).total, 1);
    assert.equal((await one("select public.list_child_folios($1,$2,null,null,'pending') data", [parent, childB])).total, 0);
    assert.equal((await one("select public.list_child_folios($1,$2,null,null,'no_packages') data", [parent, childB])).total, 1);
    const dispatch = args => one("select public.create_billing_package_dispatch($1,$2,array[$3]::uuid[],'2025-12-06','Receiver') data", args);
    assert.equal((await dispatch([parent, uid(31), ownPackage])).id, uid(31));
    assert.equal((await dispatch([parent, uid(31), ownPackage])).id, uid(31));
    const parcels = await one("select public.list_billing_packages($1,'2025-12-06','2025-12-06','dispatched') data", [parent]);
    assert.equal(parcels.total, 1);
    assert.equal(parcels.totals.dispatched, 1);
    assert.equal(parcels.totals.generated, 0);
    await as(childStaff);
    await assert.rejects(dispatch([childA, uid(32), ownPackage]), /ya tiene salida/);
    await as(staff);
    const closed = await one("select public.save_parent_child_closing($1,$2,'2025-12-01') data", [parent, childA]);
    assert.equal(closed.closingCents, 1000);
    await one("select public.record_parent_child_payment($1,$2,$3,400,'2026-01-01','Cash') data", [parent, childA, uid(33)]);
    const filtered = await one("select public.get_parent_child_statement($1,$2,'2025-12-01','2025-12-31') data", [parent, childA]);
    assert.equal(filtered.closingCents, 1000);
    assert.equal(filtered.balanceCents, 600);
    await one("select public.saas_set_parent_store($1,null) data", [childA]);
    assert.equal((await list(parent, childA)).rows[0].id, invoiceA);
    assert.equal((await summary()).find(agency => agency.storeId === childA).linked, false);
    await one("select public.record_parent_child_payment($1,$2,$3,100,'2026-01-02','Cash') data", [parent, childA, uid(34)]);
    assert.equal((await statementFor(parent, childA)).balanceCents, 500);
    await one("select public.record_parent_child_payment($1,$2,$3,200,'2025-12-05','Cash') data", [parent, childA, uid(35)]);
    const unchangedCutoff = await one(
      "select public.get_parent_child_statement($1,$2,'2025-12-01','2025-12-31') data", [parent, childA],
    );
    assert.equal(unchangedCutoff.closingCents, 1000);
    assert.equal(unchangedCutoff.adjustmentsCents, 200);
    assert.equal((await statementFor(parent, childA)).balanceCents, 300);
    assert.equal((await one("select public.get_parent_child_closing($1,$2,'2025-12-01') data", [parent, childA])).closingCents, 1000);
    await as(childStaff);
    assert.deepEqual(await one("select public.list_my_agency_accounts($1) data", [childA]),
      [{ id: parent, name: 'Parent', active: false }]);
    await as(otherStaff);
    await assert.rejects(one("select public.get_parent_child_closing($1,$2,'2025-12-01') data", [parent, childA]), denied);
    await db.exec('reset role');
    await assert.rejects(db.query('update public.luxury_service_folios set billing_parent_store_id = $1 where id = $2', [otherParent, invoiceA]), denied);
    await db.query('update public.stores set parent_store_id = $1 where id = $2', [otherParent, unusedChild]);
    const future = await db.query(
      'insert into public.luxury_service_folios (id, store_id, folio, billing_parent_store_id) values ($1,$2,1,$3) returning billing_parent_store_id',
      [uid(30), unusedChild, parent],
    );
    assert.equal(future.rows[0].billing_parent_store_id, otherParent);
  } finally {
    await db.close();
  }
});
