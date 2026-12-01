import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("signature requests are tenant scoped, consume one token and freeze the accepted invoice", async () => {
  const db = new PGlite();
  const tenant = "10000000-0000-4000-8000-000000000001";
  const other = "10000000-0000-4000-8000-000000000002";
  const user = "20000000-0000-4000-8000-000000000001";
  const [first, second, third, fourth, fifth] = ["a", "b", "c", "d", "e"].map(letter => letter.repeat(64));
  const strokes = [[[100, 100], [250, 250]]];
  const request = (token, store = tenant, channel = "link") =>
    db.query("select issue_shipment_sender_signature($1,'sample',$2,$3,$4)", [store, user, token, channel]);
  const view = async token => (await db.query("select use_shipment_sender_signature($1) result", [token])).rows[0].result;
  const sign = async (token, name) => (await db.query("select use_shipment_sender_signature($1,$2,$3) result",
    [token, name, JSON.stringify(strokes)])).rows[0].result;

  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table stores (id uuid primary key, name text);
      create table shipping_settings (store_id uuid primary key);
      create table shipments (id text primary key, store_id uuid, deleted_at timestamptz,
        order_number bigint, tracking_code text, sender_name text, recipient_name text, recipient_address text,
        location text, service_type_name text, weight_lb numeric, service_price numeric, notes text,
        package_contents jsonb default '[]', store_products jsonb default '[]', physical_products jsonb default '[]',
        amount_paid numeric default 0, recipient_identity_card text);
      create table shipment_items (id uuid default gen_random_uuid(), shipment_id text, store_id uuid, description text,
        quantity numeric, unit text, unit_price numeric, total numeric, sort_order int);
      grant select, update on shipments, shipping_settings, shipment_items to service_role;
      grant select on stores to service_role;
      insert into stores values ('${tenant}','Agencia de prueba'), ('${other}','Otra agencia');
      insert into shipping_settings values ('${tenant}'), ('${other}');
      insert into shipments (id,store_id,order_number,tracking_code,sender_name,service_price,recipient_identity_card)
        values ('sample','${tenant}',123,'ACE-SAMPLE','Ana',100,'ID PRIVADO');
      insert into shipment_items (shipment_id,store_id,description,quantity,unit,unit_price,total,sort_order)
        values ('sample','${tenant}','Transporte',40,'lb',2.50,100,1);
    `);
    await db.exec(await readFile("supabase/migrations/20261201030000_shipment_sender_signatures.sql", "utf8"));
    await db.exec("set role authenticated");
    await assert.rejects(request(first), /permission denied/);
    await assert.rejects(db.query("select * from shipment_sender_signatures"), /permission denied/);
    await db.exec("reset role; set role service_role");
    await assert.rejects(request(first), /desactivada/);
    await db.exec("update shipping_settings set sender_signature_enabled = true");
    await assert.rejects(request(first, other), /No se encontró el envío/);
    await request(first);
    const reviewed = await view(first);
    assert.equal(reviewed.status, "pending");
    assert.equal(reviewed.snapshot.total, 100);
    assert.equal(reviewed.snapshot.lines[0].description, "Transporte");
    assert.ok(!JSON.stringify(reviewed).includes("ID PRIVADO"));

    await request(second);
    assert.deepEqual(await view(first), { status: "unavailable" });
    await db.query("update shipment_sender_signatures set expires_at = now() - interval '1 minute' where token_hash=$1", [second]);
    assert.deepEqual(await sign(second, "Ana"), { status: "unavailable" });
    await request(third, tenant, "counter");
    await db.exec("update shipments set service_price = 120");
    assert.deepEqual(await sign(third, "Ana"), { status: "changed" });
    await request(fourth, tenant, "counter");
    await db.exec("update shipments set amount_paid = 30");
    assert.equal((await sign(fourth, "Ana")).status, "signed");
    assert.deepEqual(await sign(fourth, "Nombre duplicado"), { status: "signed" });
    await assert.rejects(request(fifth), /ya está firmada/);

    await db.exec("update shipment_items set description = 'Transporte nuevo'");
    await request(fifth);
    await db.exec("update shipping_settings set sender_signature_enabled = false");
    assert.deepEqual(await sign(fifth, "Ana"), { status: "unavailable" });

    const { rows } = await db.query("select signer_name,channel,snapshot,strokes from shipment_sender_signatures where signed_at is not null");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].signer_name, "Ana");
    assert.equal(rows[0].channel, "counter");
    assert.equal(rows[0].snapshot.total, 120);
    assert.equal(rows[0].snapshot.lines[0].description, "Transporte");
    assert.deepEqual(rows[0].strokes, strokes);
  } finally {
    await db.close();
  }
});
