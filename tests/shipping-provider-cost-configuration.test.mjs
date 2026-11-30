import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("shipping configuration isolates tenants, restricts costs, and preserves rate history", async () => {
  const db = new PGlite();
  const store = "10000000-0000-0000-0000-000000000001";
  const otherStore = "10000000-0000-0000-0000-000000000002";
  const owner = "20000000-0000-0000-0000-000000000001";
  const otherOwner = "20000000-0000-0000-0000-000000000002";
  const operator = "20000000-0000-0000-0000-000000000003";

  try {
    await db.exec(`
      create schema private;
      create schema auth;
      create role anon;
      create role authenticated;
      grant usage on schema auth, private to authenticated;
      create function auth.uid() returns uuid language sql stable as
        'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
      create table public.stores (id uuid primary key, is_active boolean, module_shipping_enabled boolean);
      create table public.profiles (id uuid primary key, active boolean, role text);
      create table public.store_users (store_id uuid, user_id uuid, active boolean, role text, permissions jsonb);
      insert into stores values ('${store}',true,true), ('${otherStore}',true,true);
      insert into profiles values ('${owner}',true,'user'), ('${otherOwner}',true,'user'), ('${operator}',true,'user');
      insert into store_users values
        ('${store}','${owner}',true,'OWNER','{}'),
        ('${otherStore}','${otherOwner}',true,'OWNER','{}'),
        ('${store}','${operator}',true,'OPERATIONS','{}');
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261130180000_shipping_provider_cost_configuration.sql", import.meta.url), "utf8"));

    const authenticate = async (user) => {
      await db.exec("set role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
    };

    await authenticate(owner);
    const { rows: [provider] } = await db.query(
      "insert into shipping_logistics_providers(store_id, name) values ($1, 'Proveedor de prueba') returning id",
      [store],
    );
    const addRate = (storeId, amount, until = null) => db.query(
      `insert into shipping_provider_cost_rates
        (store_id, provider_id, concept, unit, amount, currency, valid_from, valid_until)
        values ($1, $2, 'Transporte', 'lb', $3, 'USD', '2026-11-30T00:00:00Z', $4)`,
      [storeId, provider.id, amount, until],
    );
    await addRate(store, "1.400001");
    await assert.rejects(addRate(store, "-1"), { code: "23514" });
    await assert.rejects(addRate(store, "1", "2026-11-29"), { code: "23514" });
    await assert.rejects(db.exec("update shipping_provider_cost_rates set amount = 9"), { code: "42501" });
    await assert.rejects(db.exec("delete from shipping_logistics_providers"), { code: "42501" });
    await db.exec("update shipping_logistics_providers set is_active = false");
    assert.deepEqual((await db.query("select amount from shipping_provider_cost_rates")).rows, [{ amount: "1.400001" }]);

    await authenticate(otherOwner);
    assert.equal((await db.query("select * from shipping_logistics_providers")).rows.length, 0);
    assert.equal((await db.query("select * from shipping_provider_cost_rates")).rows.length, 0);
    await assert.rejects(addRate(otherStore, "1"), { code: "23503" });

    await authenticate(operator);
    assert.equal((await db.query("select * from shipping_provider_cost_rates")).rows.length, 0);
    await assert.rejects(addRate(store, "1"), { code: "42501" });
    await db.exec("set role anon");
    await assert.rejects(db.exec("select * from shipping_provider_cost_rates"), { code: "42501" });
  } finally {
    await db.close();
  }
});
