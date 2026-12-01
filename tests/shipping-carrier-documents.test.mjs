import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("carrier profiles and document versions are tenant isolated and freeze bulto details", async () => {
  const db = new PGlite();
  const tenant = "10000000-0000-4000-8000-000000000001";
  const other = "10000000-0000-4000-8000-000000000002";
  const owner = "20000000-0000-4000-8000-000000000001";
  const operator = "20000000-0000-4000-8000-000000000002";
  const carrier = "30000000-0000-4000-8000-000000000001";
  const otherCarrier = "30000000-0000-4000-8000-000000000002";
  const id = "40000000-0000-4000-8000-000000000001";
  const profile = JSON.stringify({ label_code: "postal", bill_title: "BL de prueba" });
  const codes = {
    "PKG-00000018-AAAAAAAA": { hbl: "HBL-1", description: "Ropa", postal_code: "POST-1" },
    "PKG-00000018-BBBBBBBB": { hbl: "HBL-2", description: "Aseo", postal_code: "POST-2" },
  };
  async function session(user) {
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  }
  async function load(store = tenant, shipment = "shipment") {
    return (await db.query("select load_shipping_carrier_workspace($1,$2) result", [store, shipment])).rows[0].result;
  }
  async function create(entries = codes, provider = carrier, documentId = id) {
    return (await db.query("select create_shipping_carrier_document($1,'shipment',$2,$3,$4,$5) result",
      [tenant, provider, documentId, JSON.stringify({ origin: "Miami", destination: "La Habana", mbl: "MBL-1" }), JSON.stringify(entries)])).rows[0].result;
  }
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth; create schema private;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth, private to authenticated;
      create table stores (id uuid primary key, name text, is_active boolean, module_shipping_enabled boolean);
      create table profiles (id uuid primary key, active boolean, role text);
      create table store_users (store_id uuid, user_id uuid, active boolean, role text, permissions jsonb);
      create table shipping_logistics_providers (id uuid primary key, store_id uuid, name text, legal_name text,
        use_shipping boolean, is_active boolean, unique (store_id,id));
      grant select, update on shipping_logistics_providers to authenticated;
      create function private.can_manage_shipping_provider_costs(p_store uuid) returns boolean
        language sql stable security definer as $$
        select exists(select 1 from public.store_users where store_id=p_store and user_id=auth.uid() and role='OWNER')
      $$;
      create table shipping_trips (id uuid primary key, store_id uuid, origin text, destination text, transport_mode text, deleted_at timestamptz);
      create table shipments (id text primary key, store_id uuid, deleted_at timestamptz, contains_package boolean,
        products_only boolean, trip_id uuid, package_number bigint, tracking_code text, package_contents jsonb default '[]',
        package_pieces jsonb default '[]', weight_lb numeric, order_number bigint, public_tracking_enabled boolean,
        sender_name text, recipient_name text, recipient_address text, recipient_phone text, service_type_name text,
        balance_due numeric);
      insert into stores values ('${tenant}','Agencia',true,true), ('${other}','Otra tienda',true,true);
      insert into profiles values ('${owner}',true,'store_owner'), ('${operator}',true,'store_owner');
      insert into store_users values ('${tenant}','${owner}',true,'OWNER','{}'), ('${tenant}','${operator}',true,'OPERATIONS','{}');
      insert into shipping_logistics_providers values ('${carrier}','${tenant}','Operador inicial',null,true,true),
        ('${otherCarrier}','${other}','Operador ajeno',null,true,true);
      insert into shipments (id,store_id,contains_package,package_number,tracking_code,package_pieces,weight_lb,order_number,balance_due)
        values ('shipment','${tenant}',true,18,'ACE-TEST',
          '[{"id":"aaaaaaaa","weight_lb":25,"description":"Ropa","hbl":"HBL-1"},{"id":"bbbbbbbb","weight_lb":30,"description":"Aseo","hbl":""}]',55,123,70),
          ('legacy','${tenant}',true,19,'ACE-LEGACY','[]',15,124,40);
    `);
    await db.exec(await readFile("supabase/migrations/20261201040000_shipping_carrier_documents.sql", "utf8"));

    await session(operator);
    assert.equal((await load()).carriers.length, 0);
    await assert.rejects(db.query("update shipping_logistics_providers set carrier_documents=$1 where id=$2", [profile, carrier]), /permiso para configurar/);
    await session(owner);
    await db.query("update shipping_logistics_providers set carrier_documents=$1 where id=$2", [profile, carrier]);
    await session(operator);
    const workspace = await load();
    assert.equal(workspace.carriers[0].name, "Operador inicial");
    assert.deepEqual(workspace.pieces.map(item => [item.reference,item.weight_lb,item.hbl]), [
      ["PKG-00000018-AAAAAAAA",25,"HBL-1"], ["PKG-00000018-BBBBBBBB",30,""],
    ]);
    assert.equal((await load(tenant, "legacy")).pieces[0].reference, "PKG-00000019");
    await assert.rejects(load(other), /no tiene acceso/);
    await assert.rejects(create(codes, otherCarrier), /no está habilitado/);
    await assert.rejects(create({ "PKG-00000018-AAAAAAAA": codes["PKG-00000018-AAAAAAAA"] }), /bultos del envío cambiaron/);
    await assert.rejects(create({ ...codes, "PKG-00000018-BBBBBBBB": { ...codes["PKG-00000018-BBBBBBBB"], postal_code: "" } }), /código exigido/);
    const document = await create();
    assert.equal(document.snapshot.details.mbl, "MBL-1");
    assert.equal(document.snapshot.pieces[1].postal_code, "POST-2");
    assert.deepEqual(await create(), document);
    await assert.rejects(db.query("select * from shipping_carrier_documents"), /permission denied/);

    await db.exec("reset role");
    await db.query("update shipping_logistics_providers set name='Operador renombrado',is_active=false where id=$1", [carrier]);
    const untouched = await db.query("select balance_due::float8,(select count(*)::int from shipments) count from shipments where id='shipment'");
    assert.deepEqual(untouched.rows, [{ balance_due: 70, count: 2 }]);
    await session(operator);
    assert.equal((await load()).carriers.length, 0);
    assert.deepEqual((await load()).history, [document]);
  } finally {
    await db.close();
  }
});
