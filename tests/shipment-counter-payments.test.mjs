import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("counter payments are atomic, retryable, tenant-scoped and compatible with online checkout", async () => {
  const db = new PGlite();
  const tenant = "10000000-0000-4000-8000-000000000001";
  const other = "10000000-0000-4000-8000-000000000002";
  const user = "20000000-0000-4000-8000-000000000001";
  const first = "30000000-0000-4000-8000-000000000001";
  const second = "30000000-0000-4000-8000-000000000002";
  const mixed = { cash: 2000, zelle: 1500 };
  const record = (id, balance, amounts, store = tenant) => db.query(
    "select public.record_shipment_counter_payment($1,'shipment',$2,$3,$4,$5)",
    [store, id, user, balance, JSON.stringify(amounts)],
  );
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table stores (id uuid primary key);
      create table shipments (id text primary key, store_id uuid, service_price numeric,
        amount_paid numeric, balance_due numeric, payment_status text, updated_at timestamptz, deleted_at timestamptz);
      create table shipment_payment_sessions (store_id text, shipment_id text, status text default 'pending',
        created_at timestamptz default now());
      create table clover_payment_sessions (store_id uuid, target_type text, target_id text, base_cents bigint,
        status text default 'creating', expires_at timestamptz default now()+interval '16 minutes');
      grant select, update on shipments to service_role;
      grant select, insert, update on shipment_payment_sessions, clover_payment_sessions to service_role;
      insert into stores values ('${tenant}'), ('${other}');
      insert into shipments values ('shipment','${tenant}',100,0,100,'pending',now(),null);
    `);
    await db.exec(await readFile("supabase/migrations/20261201010000_shipment_counter_payments.sql", "utf8"));
    await db.exec("set role authenticated");
    await assert.rejects(record(first, 10000, mixed), /permission denied/);
    await assert.rejects(db.query("select * from shipment_counter_payments"), /permission denied/);
    await db.exec("reset role; set role service_role");

    await assert.rejects(record(first, 10000, mixed, other), /Envío no encontrado/);
    await assert.rejects(record(first, 10000, { zelle: 10001 }), /supera lo pendiente/);
    await assert.rejects(record(first, 10000, { online_card: 2000 }), /importe positivo/);
    await record(first, 10000, mixed);
    await record(first, 10000, mixed);
    await assert.rejects(record(first, 10000, { cash: 1 }), /otros importes/);
    await assert.rejects(record(second, 10000, { other: 1 }), /saldo cambió/i);
    assert.deepEqual((await db.query("select amount_paid::float8, balance_due::float8, payment_status from shipments")).rows, [
      { amount_paid: 35, balance_due: 65, payment_status: "partial" },
    ]);
    await assert.rejects(db.query("update shipments set amount_paid = 0"), /cobros registrados/);

    await assert.rejects(db.query("insert into shipment_payment_sessions (store_id, shipment_id, expected_balance_cents) values ($1,'shipment',10000)", [tenant]), /saldo cambió/i);
    await assert.rejects(db.query("insert into clover_payment_sessions (store_id,target_type,target_id,base_cents) values ($1,'shipment','shipment',10000)", [tenant]), /saldo cambió/i);
    await db.query("insert into clover_payment_sessions (store_id,target_type,target_id,base_cents) values ($1,'shipment','shipment',6500)", [tenant]);
    await assert.rejects(record(second, 6500, { external_card: 6500 }), /cobro en línea pendiente/);
    await db.exec("update clover_payment_sessions set status = 'expired'");
    await db.query("insert into shipment_payment_sessions (store_id, shipment_id, expected_balance_cents) values ($1,'shipment',6500)", [tenant]);
    await assert.rejects(record(second, 6500, { external_card: 6500 }), /cobro en línea pendiente/);
    await db.exec("update shipment_payment_sessions set created_at = now() - interval '25 hours'");
    await record(second, 6500, { external_card: 6500 });
    assert.deepEqual((await db.query("select amount_paid::float8, balance_due::float8, payment_status from shipments")).rows, [
      { amount_paid: 100, balance_due: 0, payment_status: "paid" },
    ]);
    assert.deepEqual((await db.query("select amounts from shipment_counter_payments order by created_at")).rows, [
      { amounts: mixed }, { amounts: { external_card: 6500 } },
    ]);
  } finally {
    await db.close();
  }
});
