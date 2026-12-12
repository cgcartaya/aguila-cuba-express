import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";

test("activation stays in one store, protects null orders and preserves pending Square assignments", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
 create table stores(id uuid primary key,active_payment_provider text);
 create table store_square_settings(store_id uuid,location_id text,connection_status text);
 create table store_clover_settings(store_id uuid,merchant_id text,environment text,enabled boolean,private_token text,webhook_secret text);
 create table orders(store_id uuid,checkout_payment_provider text,payment_status text,deleted_at timestamptz,status text);
 insert into stores values ('00000000-0000-0000-0000-000000000001',null),('00000000-0000-0000-0000-000000000002','stripe');
 insert into store_square_settings select id,null,'connected' from stores;
 insert into store_clover_settings select id,'demo','sandbox',false,'mock','secret' from stores;
 insert into orders select id,null,'pending',null,'pending' from stores;`);
    await db.exec(
      fs.readFileSync(
        "supabase/migrations/20261212090000_payment_center.sql",
        "utf8",
      ),
    );
    const call = async (expr) =>
      (await db.query(`select ${expr} as ok from stores order by id limit 1`))
        .rows[0].ok;
    const square = "set_store_checkout_provider(id,'square')",
      clover = "activate_store_clover(id,'demo','sandbox')";
    assert.equal(await call(square), false);
    assert.equal(await call(clover), false);
    await db.exec(
      "update store_square_settings set location_id='L'; update orders set checkout_payment_provider='square'",
    );
    assert.equal(await call(square), true);
    assert.equal(await call(clover), true);
    assert.deepEqual(
      (
        await db.query(
          "select active_payment_provider,enabled from stores join store_clover_settings on id=store_id order by id",
        )
      ).rows,
      [
        { active_payment_provider: "clover", enabled: true },
        { active_payment_provider: "stripe", enabled: false },
      ],
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int as n from orders where checkout_payment_provider='square' and payment_status='pending'",
        )
      ).rows[0].n,
      2,
    );
    assert.equal(await call("set_store_checkout_provider(id,null)"), true);
  } finally {
    await db.close();
  }
});
test("Clover blanks preserve credentials and other stores are denied", async () => {
  const saved = {
    store_id: "a",
    private_token: "mock",
    webhook_secret: "secret",
    merchant_id: "MERCHANT1",
    environment: "sandbox",
    enabled: true,
  };
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
    from(table) {
      let id;
      const q = {
        select: () => q,
        eq: (key, val) => {
          if (key === "store_id") id = val;
          return q;
        },
        maybeSingle: async () => ({
          data:
            table === "profiles"
              ? { active: true }
              : id !== "a"
                ? null
                : table === "store_users"
                  ? { role: "OWNER" }
                  : saved,
        }),
        update: (row) => {
          assert.equal(
            "private_token" in row ||
              "webhook_secret" in row ||
              "enabled" in row,
            false,
          );
          Object.assign(saved, row);
          return q;
        },
      };
      return q;
    },
  };
  const exports = {};
  const code = ts.transpileModule(
    fs.readFileSync("app/api/admin/shipping-settings/clover/route.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  vm.runInNewContext(code, {
    exports,
    require: () => ({
      supabaseAdmin: db,
      NextResponse: { json: (data, opts) => opts?.status ?? 200 },
      revalidateTag() {},
    }),
  });
  const post = (store_id) =>
    exports.POST({
      headers: { get: () => "Bearer demo" },
      json: async () => ({ store_id, privateToken: "  ", webhookSecret: "" }),
    });
  assert.equal(await post("a"), 200);
  assert.equal(await post("b"), 403);
  assert.equal(saved.store_id, "a");
  assert.equal(saved.private_token, "mock");
  assert.equal(saved.webhook_secret, "secret");
  assert.equal(saved.enabled, true);
});

test("pay-with-card follows the existing order, including automatic legacy selection", async () => {
  const code = ts.transpileModule(
    fs.readFileSync("app/api/checkout/pay-with-card/route.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  for (const [assigned, enabled, expected, corral] of [
    [null, true, "clover"],
    [null, false, "stripe"],
    ["stripe", true, "stripe"],
    ["clover", false, "blocked"],
    ["clover", true, "clover"],
    ["square", true, "square"],
    ["square", true, "square", true],
    ["clover", true, "clover", true],
    ["stripe", false, "stripe", true],
  ]) {
    const exports = {};
    const calls = [];
    const mock = {
      "@/lib/config/features": {
        CORRAL: { slug: "el-corral-criollo", handling: 1.99 },
      },
      "@/lib/shipping/xpress-checkout": {
        customerManagementFeeLines: (amount) => [{ label: "Handling", amount }],
      },
      "next/server": {
        NextResponse: { json: (data, opts) => opts?.status || 200 },
      },
      "@/lib/supabase-admin": {
        supabaseAdmin: {
          from(table) {
            const q = {
              select: () => q,
              is: () => q,
              eq: () => q,
              maybeSingle: async () => ({
                data:
                  table === "orders"
                    ? {
                        id: "order",
                        checkout_payment_provider: assigned,
                        total: corral ? 103.09 : 60,
                        ...(corral
                          ? {
                              subtotal: 90,
                              delivery_fee: 10,
                              discount_amount: 1.99,
                              customer_management_fee: 1.99,
                            }
                          : {}),
                        payment_method: "card",
                        payment_status: "pending",
                      }
                    : {
                        active_payment_provider: "square",
                        slug: corral ? "el-corral-criollo" : "demo",
                      },
              }),
            };
            return q;
          },
        },
      },
      "@/lib/services/clover-admin": {
        getCloverSettings: async () => ({ enabled }),
        createCloverCheckout: async (_, input) => {
          assert.equal(input.amountCents, corral ? 10309 : 6000);
          assert.equal(input.includedCardFeeCents, corral ? 309 : undefined);
          calls.push("clover");
          return "fake";
        },
      },
      "@/lib/services/square-checkout": {
        createSquareCheckout: async (input) => {
          assert.equal(input.amountCents, corral ? 10309 : 6000);
          calls.push("square");
          return "fake";
        },
      },
      "@/lib/saas/store-metadata": {
        getStorePublicBaseUrl: () => "https://example.test",
      },
      "@/lib/services/stripe-admin": {
        getStoreStripeContext: () => {
          calls.push("stripe");
          if (!corral) return null;
          return {
            applyPlatformFee: true,
            stripe: {
              checkout: {
                sessions: {
                  create: async (session) => {
                    assert.equal(session.payment_intent_data, undefined);
                    assert.deepEqual(
                      Array.from(
                        session.line_items,
                        (i) => i.price_data.unit_amount,
                      ),
                      [9801, 199, 309],
                    );
                    return { url: "fake" };
                  },
                },
              },
            },
          };
        },
      },
    };
    vm.runInNewContext(code, {
      exports,
      URL,
      require: (name) => mock[name] || {},
    });
    const result = await exports.POST({
      headers: { get: () => "https://example.test" },
      nextUrl: { origin: "https://example.test" },
      json: async () => ({ storeId: "store", orderId: "order", total: 1 }),
    });
    assert.deepEqual(calls, expected === "blocked" ? [] : [expected]);
    if (corral) assert.equal(result, 200);
    if (expected === "blocked") assert.equal(result, 503);
  }
});

test("provider POST separates tenant blockers, RPC errors and confirmed writes", async () => {
  const store = "00000000-0000-0000-0000-000000000001";
  let rpc = { data: false };
  let saved = "stripe";
  const filters = [];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "admin" } } }) },
    rpc: async (name, args) => {
      assert.equal(name, "activate_store_clover");
      assert.equal(args.p_store_id, store);
      return rpc;
    },
    from(table) {
      const filter = (...args) => {
        if (table === "orders") filters.push(args);
        return q;
      };
      const q = {
        select: () => q,
        eq: filter,
        is: filter,
        not: filter,
        order: () => q,
        limit: async () => ({
          data: [{ order_number: "ORD-A" }, { id: "B" }],
          count: 2,
        }),
        single: async () => ({ data: { active_payment_provider: saved } }),
      };
      return q;
    },
  };
  const exports = {};
  const code = ts.transpileModule(
    fs.readFileSync("app/api/admin/payment-settings/square/route.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  vm.runInNewContext(code, {
    exports,
    require: () => ({
      supabaseAdmin: db,
      canManageSquare: async (_, id) => id === store,
      getCloverSettings: async () => ({
        merchant_id: "demo",
        environment: "sandbox",
        enabled: false,
        private_token: "mock",
        webhook_secret: "mock",
      }),
      NextResponse: { json: (body, { status }) => ({ status, body }) },
      revalidateTag() {},
    }),
  });
  const post = (store_id = store) =>
    exports.POST({
      headers: { get: () => "Bearer demo" },
      json: async () => ({ store_id, action: "provider", provider: "clover" }),
    });
  assert.equal((await post(store.replace("1", "2"))).status, 403);
  const blocked = await post();
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /ORD-A, B/);
  assert.deepEqual(filters, [
    ["store_id", store],
    ["checkout_payment_provider", null],
    ["payment_status", "pending"],
    ["deleted_at", null],
    ["status", "in", "(cancelled,canceled)"],
  ]);
  rpc = { error: { code: "PGRST202", message: "private" } };
  const failed = await post();
  assert.equal(failed.status, 503);
  assert.match(failed.body.error, /PGRST202/);
  assert.doesNotMatch(failed.body.error, /private/);
  rpc = { data: true };
  assert.equal((await post()).status, 409);
  saved = "clover";
  const confirmed = await post();
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.provider, saved);
});
