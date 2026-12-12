import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
function load(path, deps = {}, globals = {}) {
  const fixtureModule = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      module:fixtureModule,
      exports: fixtureModule.exports,
      require: (n) => {
        if (!(n in deps)) throw Error(n);
        return deps[n];
      },
      console,
      Error,
      ...globals,
    },
  );
  return fixtureModule.exports;
}
const weight = load("lib/shipping/product-weight.ts");
const xpress = load("lib/shipping/xpress-checkout.ts");
const wfDelivery = load("lib/checkout/wfcargo-delivery.ts", {
  "./cuba-provinces": load("lib/checkout/cuba-provinces.ts"),
});
const pricing = load("lib/storefront/product-quantity-pricing.ts");
const baseRate = {
  id: "rate-a",
  store_id: "a",
  service_type_id: "service-a",
  scope_type: "province",
  province_id: "province-a",
  country_id: null,
  municipality_id: null,
  location_id: null,
  transport_mode: "sea",
  rate_per_lb: 3,
  minimum_weight_lb: 10,
  maximum_weight_lb: 100,
  minimum_charge: 0,
  fixed_fee: 2,
  is_active: true,
};
function fixture() {
  return {
    stores: [{ id: "a", module_shipping_enabled: true, is_active: true }],
    products: [
      {
        id: "p",
        store_id: "a",
        name: "Aceite",
        weight: 1,
        weight_unit: "kg",
        is_active: true,
        deleted_at: null,
      },
      {
        id: "q",
        store_id: "a",
        name: "Atún",
        weight: 453.59237,
        weight_unit: "g",
        is_active: true,
        deleted_at: null,
      },
    ],
    combos: [
      {
        id: "c",
        store_id: "a",
        is_active: true,
        deleted_at: null,
        combo_items: [
          { product_id: "p", quantity: 2 },
          { product_id: "q", quantity: 3 },
        ],
      },
    ],
    shipping_rates: [{ ...baseRate }],
    shipping_service_types: [
      {
        id: "service-a",
        store_id: "a",
        name: "Miscelánea",
        code: "misc",
        billing_mode: "per_lb",
        is_active: true,
      },
    ],
    shipping_provinces: [
      {
        id: "province-a",
        store_id: "a",
        name: "Habana",
        country_id: "country-a",
        is_active: true,
      },
    ],
    shipping_countries: [
      { id: "country-a", store_id: "a", name: "Cuba", is_active: true },
    ],
  };
}
function api(data) {
  const calls = [];
  const db = {
    from(table) {
      const filters = [];
      calls.push({ table, filters });
      const q = {
        select() {
          return q;
        },
        eq(k, v) {
          filters.push((r) => r[k] === v);
          return q;
        },
        is(k, v) {
          filters.push((r) => r[k] === v);
          return q;
        },
        in(k, values) {
          filters.push((r) => values.includes(r[k]));
          return q;
        },
        maybeSingle() {
          return Promise.resolve({
            data:
              (data[table] || []).filter((r) =>
                filters.every((f) => f(r)),
              )[0] || null,
            error: null,
          });
        },
        then(resolve, reject) {
          return Promise.resolve({
            data: (data[table] || []).filter((r) => filters.every((f) => f(r))),
            error: null,
          }).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return load("lib/shipping/cart-shipping.ts", {
    "server-only": {},
    "@/lib/supabase-admin": { supabaseAdmin: db },
    "./product-weight": weight,
    "./xpress-checkout": xpress,
    "./alvarez-policy": {
      ALVAREZ_STORE_ID: "alvarez",
      alvarezShippingPolicy: () => ({ minimumWeight: 5 }),
    },
  });
}
const item = (id, quantity = 1) => ({
  item_type: "product",
  product_id: id,
  quantity,
});
test("grams, pounds and kilograms convert exactly without rounding each item", () => {
  assert.equal(weight.weightInPounds(453.59237, "g"), 1);
  assert.equal(weight.weightInPounds(0.45359237, "kg"), 1);
  assert.equal(weight.weightInPounds(2.5, "lb"), 2.5);
  for (const [n, u] of [
    [null, "lb"],
    [0, "g"],
    [-1, "kg"],
    [Infinity, "lb"],
    [1, "oz"],
  ])
    assert.throws(() => weight.weightInPounds(n, u));
});
test("minimum billing, minimum charge, threshold and max weight apply", () => {
  assert.equal(weight.shippingCharge(baseRate, 2).amount, 32);
  assert.equal(
    weight.shippingCharge({ ...baseRate, minimum_charge: 50 }, 2).amount,
    50,
  );
  assert.equal(
    weight.shippingCharge(
      { ...baseRate, weight_threshold_lb: 20, rate_at_or_above_threshold: 2 },
      20,
    ).amount,
    42,
  );
  assert.throws(() => weight.shippingCharge(baseRate, 101), /máximo/);
});
test("server weights include product quantities and combo components; client prices and weights are ignored", async () => {
  const { quoteCartShipping } = api(fixture());
  const r = await quoteCartShipping(
    "a",
    [
      { ...item("p", 2), weight: 0, price: 0 },
      { item_type: "combo", combo_id: "c", quantity: 2 },
    ],
    { rate_id: "rate-a", amount: 0 },
  );
  assert.ok(Math.abs(r.weight_lb - (6 / 0.45359237 + 6)) < 0.000001);
  assert.equal(r.amount, Number(((6 / 0.45359237 + 6) * 3 + 2).toFixed(2)));
  assert.equal(r.destination, "Cuba / Habana");
});
test("missing weight prevents quoting; cross-tenant products, tariffs and unavailable services fail closed", async () => {
  let data = fixture();
  data.products[0].weight = null;
  await assert.rejects(
    api(data).quoteCartShipping("a", [item("p")], { rate_id: "rate-a" }),
    /Aceite.*peso/,
  );
  data = fixture();
  data.products[0].store_id = "b";
  await assert.rejects(
    api(data).quoteCartShipping("a", [item("p")], { rate_id: "rate-a" }),
    /disponible/,
  );
  data = fixture();
  data.shipping_rates[0].store_id = "b";
  await assert.rejects(
    api(data).quoteCartShipping("a", [item("p")], { rate_id: "rate-a" }),
    /tarifa/,
  );
  data = fixture();
  data.shipping_service_types[0].is_active = false;
  await assert.rejects(
    api(data).quoteCartShipping("a", [item("p")], { rate_id: "rate-a" }),
    /servicio/,
  );
  data = fixture();
  data.shipping_countries[0].is_active = false;
  await assert.rejects(
    api(data).quoteCartShipping("a", [item("p")], { rate_id: "rate-a" }),
    /destino/,
  );
});
test("disabled shipping and invalid quantities cannot produce a quote", async () => {
  const data = fixture();
  data.stores[0].module_shipping_enabled = false;
  await assert.rejects(
    api(data).quoteCartShipping("a", [item("p")], { rate_id: "rate-a" }),
    /módulo/,
  );
  for (const qty of [0, -1, 1.2, 100001])
    await assert.rejects(
      api(fixture()).quoteCartShipping("a", [item("p", qty)], {
        rate_id: "rate-a",
      }),
      /Cantidad/,
    );
});
test("product percentage exemption preserves quantity pricing and other product fees", () => {
  const exempt = { platform_fee_exempt: true };
  assert.equal(
    pricing.getUnitPriceForQuantity(
      500,
      1,
      [],
      exempt.platform_fee_exempt ? 0 : 2.5,
    ),
    500,
  );
  assert.equal(
    pricing.getUnitPriceForQuantity(
      500,
      2,
      [{ min_quantity: 2, unit_price: 450 }],
      0,
    ),
    450,
  );
  assert.equal(pricing.getUnitPriceForQuantity(10, 1, [], 2.5), 10.25);
});
test("migration preserves old products and enforces units and positive weights in Postgres", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create table products(id int);create table orders(id int);insert into products values(1)",
    );
    await db.exec(
      fs.readFileSync(
        "supabase/migrations/20261108160017_product_weight_checkout_shipping.sql",
        "utf8",
      ),
    );
    const row = (await db.query("select * from products")).rows[0];
    assert.equal(row.weight, null);
    assert.equal(row.weight_unit, "lb");
    assert.equal(row.platform_fee_exempt, false);
    await assert.rejects(db.exec("update products set weight=-1"));
    await assert.rejects(db.exec("update products set weight_unit='oz'"));
    await db.exec(
      "update products set weight=0.4,weight_unit='lb',platform_fee_exempt=true",
    );
  } finally {
    await db.close();
  }
});
function orderHarness({ shipping = true, distanceDelivery = {} } = {}) {
  const data = fixture();
  data.stores[0] = {
    ...data.stores[0],
    name: "Store",
    slug: "store-a",
    module_store_enabled: true,
    platform_fee_enabled: true,
    platform_fee_percent: 2.5,
  };
  data.products[0] = {
    ...data.products[0],
    price: 500,
    stock: 20,
    combo_only: false,
    platform_fee_exempt: true,
    delivery_included: true,
  };
  data.products[1] = {
    ...data.products[1],
    price: 10,
    stock: 20,
    combo_only: false,
    platform_fee_exempt: false,
    delivery_included: true,
  };
  data.checkout_settings = [
    {
      store_id: "a",
      blocks: { customer: false },
      delivery_address_mode: "zone",
    },
  ];
  data.categories = [];
  data.product_price_tiers = [];
  data.delivery_zones = [
    {
      id: "zone",
      store_id: "a",
      province: "Habana",
      municipality: "Habana",
      is_active: true,
      delivery_fee: 15,
    },
  ];
  const writes = [];
  const rpcCalls = [];
  const db = {
    rpc: async (name) => {
      rpcCalls.push(name);
      return { data: { success: true }, error: null };
    },
    from(table) {
      let filters = [],
        op = "select",
        payload;
      const result = () => {
        if (op === "insert") {
          writes.push({ table, payload });
          return {
            data:
              table === "orders" || table === "menu_orders"
                ? { id: "order-id", order_number: "123" }
                : payload,
            error: null,
          };
        }
        if (op === "update") return { data: null, error: null };
        const rows = (data[table] || []).filter((r) =>
          filters.every((f) => f(r)),
        );
        return { data: rows, error: null };
      };
      const q = {
        select() {
          return q;
        },
        eq(k, v) {
          filters.push((r) => r[k] === v);
          return q;
        },
        is(k, v) {
          filters.push((r) => r[k] === v);
          return q;
        },
        in(k, v) {
          filters.push((r) => v.includes(r[k]));
          return q;
        },
        order() {
          return q;
        },
        insert(p) {
          op = "insert";
          payload = p;
          return q;
        },
        update() {
          op = "update";
          return q;
        },
        maybeSingle() {
          const r = result();
          return Promise.resolve({
            ...r,
            data: Array.isArray(r.data) ? r.data[0] || null : r.data,
          });
        },
        single() {
          return q.maybeSingle();
        },
        then(resolve, reject) {
          return Promise.resolve(result()).then(resolve, reject);
        },
      };
      return q;
    },
  };
  const cartApi = load("lib/shipping/cart-shipping.ts", {
    "server-only": {},
    "@/lib/supabase-admin": { supabaseAdmin: db },
    "./product-weight": weight,
    "./xpress-checkout": xpress,
    "./alvarez-policy": {
      ALVAREZ_STORE_ID: "alvarez",
      alvarezShippingPolicy: () => ({ minimumWeight: 5 }),
    },
  });
  const deferred = [];
  const notifications = [];
  const route = load("app/api/checkout/create-order/route.ts", {
    "next/server": { after: (callback) => deferred.push(callback), NextResponse: { json: Response.json } },
    crypto: { randomUUID: () => "device-id" },
    "@/lib/shareapp/server": { attributeOrder: async () => {} },
    "@/lib/supabase-admin": { supabaseAdmin: db },
    "@/lib/checkout/customer": {
      saveCheckoutCustomer: async () => ({
        data: { id: "customer-id" },
        error: null,
      }),
    },
    "@/lib/shipping/cart-shipping": cartApi,
    "@/lib/shipping/product-weight": weight,
    "@/lib/shipping/xpress-checkout": xpress,
    "@/lib/checkout/wfcargo-delivery": wfDelivery,
    "@/lib/lym/checkout": {},
    "@/lib/storefront/product-quantity-pricing": pricing,
    "@/lib/notifications/order-notification": {
      sendNewOrderNotification: async (notification) => notifications.push(notification),
    },
    "@/lib/notifications/customer-order-email": {},
    "@/lib/services/payment-availability": { readPaymentAvailability: async () => ({ available: data.stores[0].cardAvailable !== false }) },
    "@/lib/config/features": { ...load("lib/config/features.ts"), getPlatformOrderFixedFee: () => 0.5 },
    "@/lib/checkout/distance-delivery": distanceDelivery,
  });
  const body = {
    storeId: "a",
    form: {
      recipient_name: "Destinatario",
      recipient_phone: "123",
      exact_address: "Calle 1",
      province: "Habana",
      municipality: "Habana",
    },
    zoneId: "zone",
    items: [
      { ...item("p"), price: 0, platform_fee_exempt: false },
      { ...item("q"), price: 0, platform_fee_exempt: true },
    ],
    ...(shipping
      ? { productShipping: { rate_id: "rate-a", amount: 0, weight_lb: 0 } }
      : {}),
  };
  return {
    data,
    writes,
    deferred,
    notifications,
    rpcCalls,
    db,
    post: (overrides = {}) =>
      route.POST(
        new Request("https://store.test/api/checkout/create-order", {
          method: "POST",
          headers: { host: "store.test", "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, ...overrides }),
        }),
      ),
  };
}
test("actual checkout charges authoritative mixed prices plus weight shipping; included local delivery never waives freight", async () => {
  const h = orderHarness();
  const response = await h.post();
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.order.subtotal, 510.25);
  assert.equal(result.order.delivery_fee, 32);
  assert.equal(result.order.total, 542.25);
  assert.equal(result.order.platform_fee_amount, 0.75);
  const order = h.writes.find((x) => x.table === "orders").payload;
  assert.equal(order.shipping_details.shipping_rate_id, "rate-a");
  assert.equal(order.zone_name, "Cuba / Habana");
  const lines = h.writes.find((x) => x.table === "order_items").payload;
  assert.equal(lines[0].price, 500);
  assert.equal(lines[0].platform_fee_amount, 0);
  assert.equal(lines[1].price, 10.25);
  assert.equal(lines[1].platform_fee_amount, 0.25);
  assert.equal(h.notifications.length, 0);
  assert.equal(h.deferred.length, 1);
  const writesBeforeEmail = h.writes.length;
  await h.deferred[0]();
  assert.equal(h.writes.length, writesBeforeEmail);
  assert.equal(h.notifications.length, 1);
  const notification = h.notifications[0];
  assert.equal(notification.storeId, order.store_id);
  assert.equal(notification.subtotal, order.subtotal);
  assert.equal(notification.deliveryFee, order.delivery_fee);
  assert.equal(notification.discountAmount, order.discount_amount);
  assert.equal(notification.total, order.total);
  assert.match(notification.destination, /Cuba/);
  assert.deepEqual(
    JSON.parse(JSON.stringify(notification.items)),
    JSON.parse(JSON.stringify(lines.map((line) => ({
      product_name: line.product_name,
      item_type: line.item_type,
      quantity: line.quantity,
      unit_price: line.price,
      subtotal: line.subtotal,
    })))),
  );
});
test("ordinary checkout remains available and keeps its preexisting delivery-included rule", async () => {
  const h = orderHarness({ shipping: false });
  const response = await h.post();
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.order.delivery_fee, 0);
  assert.equal(result.order.total, 510.25);
  assert.equal(result.order.shipping_details, null);
});
test("missing shipping weight aborts before creating an order or reserving stock", async () => {
  const h = orderHarness();
  h.data.products[0].weight = null;
  const response = await h.post();
  assert.equal(response.status, 422);
  assert.match((await response.json()).message, /peso/);
  assert.equal(h.writes.length, 0);
});

const activationSql = fs.readFileSync(
  "supabase/activations/20261210220100_el_corral_criollo_delivery_mile_tiers.sql", "utf8",
);
const mileTiers = JSON.parse(activationSql.match(/'(\[\s*\{[\s\S]+?\])'::jsonb/)[1]);
const mileSettings = {
  delivery_address_mode: "distance",
  delivery_mile_tiers: mileTiers,
  delivery_origin_latitude: 25.860526833774,
  delivery_origin_longitude: -80.266590537238,
  enabled_delivery: true,
  enabled_cuba: false,
};
const usAddress = { street: "200 E Flagler St", city: "Miami", state: "FL", zip: "33131" };
const formattedAddress = "200 E FLAGLER ST, MIAMI, FL, 33131, USA";

const censusPoint = { latitude: 25.7744, longitude: -80.1906 };

function distanceHarness(distanceMeters, { valid = true, expectedAddress = usAddress, matchOverrides = {}, failRoute = false } = {}) {
  const calls = [];
  const distanceDelivery = load("lib/checkout/distance-delivery.ts", {}, {
    process: { env: {} },
    AbortSignal,
    URLSearchParams,
    fetch: async (url) => {
      calls.push(url);
      if (url.startsWith("https://geocoding.geo.census.gov/")) {
        assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
          ...expectedAddress,
          benchmark: "Public_AR_Current",
          format: "json",
        });
        return Response.json({ result: { addressMatches: valid ? [{
          matchedAddress: "200 E FLAGLER ST, MIAMI, FL, 33131",
          coordinates: { x: -80.1906, y: 25.7744 },
          addressComponents: { city: "MIAMI", state: "FL", zip: "33131", fromAddress: "200", toAddress: "254" },
          ...matchOverrides,
        }] : [] } });
      }
      assert.match(url, /route\/v1\/driving\//);
      if (failRoute) return Response.json({}, { status: 503 });
      const distance = typeof distanceMeters === "function" ? distanceMeters(url) : distanceMeters;
      return Response.json({ code: "Ok", routes: [{ distance, duration: 300 }] });
    },
  });
  const harness = orderHarness({ shipping: false, distanceDelivery });
  Object.assign(harness.data.checkout_settings[0], mileSettings);
  const quote = load("app/api/checkout/delivery-distance/quote/route.ts", {
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/supabase-admin": { supabaseAdmin: harness.db },
    "@/lib/checkout/distance-delivery": distanceDelivery,
  });
  return {
    ...harness,
    calls,
    distanceDelivery,
    quote: (body = { address: usAddress, ...censusPoint }) => quote.POST(new Request("https://store.test/quote", {
      method: "POST",
      body: JSON.stringify({ storeId: "a", ...body }),
    })),
  };
}

test("mile tiers use inclusive limits and unrounded road distances", async () => {
  const { distanceDelivery } = distanceHarness(0);
  assert.equal(distanceDelivery.validDeliveryMileTiers(mileTiers), true);
  assert.equal(distanceDelivery.validDeliveryMileTiers([...mileTiers].reverse()), false);
  assert.equal(distanceDelivery.validDeliveryMileTiers([{ upToMiles: 5, fee: -1, minimumOrder: 20 }]), false);
  const specs = [[5, 5, 20], [10, 10, 50], [15, 15, 100], [20, 20, 150], [30, 30, 200]];
  for (const [index, [limit, fee, minimum]] of specs.entries()) {
    const lowerLimit = index === 0 ? 0 : specs[index - 1][0];
    for (const distance of [((limit + lowerLimit) / 2) * 1609.344, limit * 1609.344]) {
      const response = await distanceHarness(distance).quote();
      assert.equal(response.status, 200);
      const quote = await response.json();
      assert.equal(quote.distanceMeters, distance);
      assert.equal(quote.fee, fee);
      assert.equal(quote.minimumOrder, minimum);
    }
    const response = await distanceHarness(limit * 1609.344 + 0.01).quote();
    if (index < specs.length - 1) {
      assert.equal(response.status, 200);
      assert.equal((await response.json()).fee, specs[index + 1][1]);
    } else {
      assert.equal(response.status, 422);
      assert.match((await response.json()).error, /fuera de cobertura.*30 millas/i);
    }
  }
});

test("quote requires a verified street number and never falls back to a ZIP or client coordinates", async () => {
  const h = distanceHarness(1200, { valid: false });
  const incomplete = await h.quote({ address: { ...usAddress, street: "E Flagler St" }, latitude: 1, longitude: 2 });
  assert.equal(incomplete.status, 422);
  assert.equal(h.calls.length, 0);
  const unverified = await h.quote();
  assert.equal(unverified.status, 422);
  assert.equal(h.calls.length, 1);
});

test("Census matches with a substituted address or a conflicting range fail before routing", async () => {
  for (const matchOverrides of [
    { matchedAddress: "202 E FLAGLER ST, MIAMI, FL, 33131" },
    { matchedAddress: "200 W FLAGLER ST, MIAMI, FL, 33131" },
    { addressComponents: { city: "MIAMI", state: "FL", zip: "33131", fromAddress: "201", toAddress: "255" } },
    { addressComponents: { city: "MIAMI", state: "FL", zip: "33132", fromAddress: "200", toAddress: "254" } },
  ]) {
    const h = distanceHarness(1200, { matchOverrides });
    assert.equal((await h.quote()).status, 422);
    assert.equal(h.calls.length, 1);
  }
});

test("8 miles quotes $10 and an $8 shortfall; server blocks $42 before any write or reserve", async () => {
  const h = distanceHarness(8 * 1609.344);
  const quote = await (await h.quote()).json();
  assert.equal(quote.fee, 10);
  assert.equal(quote.minimumOrder, 50);
  assert.equal(h.distanceDelivery.deliveryMinimumShortfall(42, quote.minimumOrder), 8);
  Object.assign(h.data.products[0], { price: 42, minimum_order_exempt: true });
  const response = await h.post({
    method: "delivery",
    intendedPaymentMethod: "card",
    items: [{ ...item("p"), price: 80 }],
    form: { us_delivery_address: usAddress, ...deliveryPointFields(censusPoint), delivery_quoted_fee: 10, delivery_minimum_order: 50, delivery_distance_meters: 1 },
  });
  assert.equal(response.status, 422);
  assert.match((await response.json()).message, /\$50.00.*\$8.00/);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.rpcCalls, []);
  assert.equal(h.calls.filter((url) => url.includes("geocoder/locations/address")).length, 2);
});

function deliveryPointFields(point) {
  return { delivery_latitude: point.latitude, delivery_longitude: point.longitude };
}

test("exact minimum permits the order, uses the server fee and stores the verified US address", async () => {
  const h = distanceHarness(8 * 1609.344);
  h.data.products[0].price = 50;
  h.data.stores[0].active_payment_provider = "clover";
  const response = await h.post({
    method: "delivery",
    items: [item("p")],
    form: {
      us_delivery_address: usAddress,
      city: "Ignore me",
      exact_address: "Ignore me",
      delivery_formatted_address: "Ignore me",
      delivery_latitude: 25.7745,
      delivery_longitude: -80.1906,
      delivery_quoted_fee: 10,
      delivery_minimum_order: 50,
      reference: "Apto 2",
    },
  });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const { payload } = h.writes.find(({ table }) => table === "orders");
  assert.equal(payload.subtotal, 50);
  assert.equal(payload.delivery_fee, 10);
  assert.equal(payload.total, 60);
  assert.equal(payload.checkout_payment_provider, "clover");
  assert.equal(payload.exact_address, formattedAddress);
  assert.equal(payload.delivery_formatted_address, formattedAddress);
  assert.equal(payload.delivery_latitude, 25.7745);
  assert.equal(payload.delivery_longitude, -80.1906);
  assert.equal(payload.delivery_distance_meters, Math.round(8 * 1609.344));
  assert.equal(payload.delivery_route_provider, "osrm");
  assert.ok(h.calls.some((url) => url.includes(";-80.1906,25.7745?")));
  assert.equal(payload.country, "Estados Unidos");
  assert.equal(payload.state, "FL");
  assert.equal(payload.municipality, "MIAMI");
  assert.match(payload.notes, /Apto 2/);
  assert.equal(h.writes.some(({ table }) => table === "delivery_address_catalog"), false);
});

test("server rejects invalid addresses, out-of-coverage addresses and disabled method overrides without mutations", async () => {
  for (const [distance, valid, method, pattern] of [
    [8 * 1609.344, false, "delivery", /verificar esa dirección/],
    [30 * 1609.344 + 0.01, true, "delivery", /fuera de cobertura/],
    [8 * 1609.344, true, "cuba", /método de entrega habilitado/],
  ]) {
    const h = distanceHarness(distance, { valid });
    const response = await h.post({ method, items: [item("p")], form: { us_delivery_address: usAddress, ...deliveryPointFields(censusPoint) } });
    assert.equal(response.status, 422);
    assert.match((await response.json()).message, pattern);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.rpcCalls, []);
  }
});

test("locating an address returns the Census point without requesting a route", async () => {
  const h = distanceHarness(0);
  const response = await h.quote({ address: usAddress, action: "locate" });
  assert.equal(response.status, 200);
  const { address, fee } = await response.json();
  assert.equal(address.formattedAddress, formattedAddress);
  assert.equal(address.latitude, censusPoint.latitude);
  assert.equal(address.longitude, censusPoint.longitude);
  assert.equal(fee, undefined);
  assert.equal(h.calls.length, 1);
});

test("confirmation requires numeric coordinates near the address and fails closed when routing fails", async () => {
  const h = distanceHarness(8.98 * 1609.344);
  assert.equal((await h.quote({ address: usAddress })).status, 422);
  assert.equal((await h.quote({ address: usAddress, ...censusPoint, longitude: null })).status, 422);
  assert.equal((await h.quote({ address: usAddress, ...censusPoint, latitude: "25.7744" })).status, 422);
  assert.equal(h.calls.length, 0);
  const distant = await h.quote({ address: usAddress, ...censusPoint, latitude: 25.8 });
  assert.equal(distant.status, 422);
  assert.match((await distant.json()).error, /marcador está demasiado lejos/);
  assert.equal(h.calls.length, 1);
  const failure = await distanceHarness(0, { failRoute: true }).quote();
  assert.equal(failure.status, 502);
  assert.equal((await failure.json()).fee, undefined);
});

test("nearby points cannot evade verified coverage, reduce the fee, or lower the minimum", async () => {
  const entrance = { ...censusPoint, latitude: 25.7745 };
  for (const [verifiedMiles, expected] of [[8.98, /cambia la tarifa/], [30.01, /fuera de cobertura/]]) {
    const h = distanceHarness((url) => (url.includes("25.7745?") ? 4.99 : verifiedMiles) * 1609.344);
    const response = await h.quote({ address: usAddress, ...entrance });
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, expected);
    assert.equal(h.calls.length, 3);
  }
});

test("8.98 miles and a $59 subtotal give a $69 order; altered quotes are rejected before writes", async () => {
  const h = distanceHarness(8.98 * 1609.344);
  h.data.products[0].price = 59;
  const form = {
    us_delivery_address: usAddress,
    ...deliveryPointFields(censusPoint),
    delivery_minimum_order: 50,
  };
  const request = { method: "delivery", items: [item("p")], intendedPaymentMethod: "card" };
  const altered = await h.post({ ...request, form: { ...form, delivery_quoted_fee: 0 } });
  assert.equal(altered.status, 409);
  assert.equal((await altered.json()).code, "DELIVERY_QUOTE_CHANGED");
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.rpcCalls, []);

  const response = await h.post({ ...request, form: { ...form, delivery_quoted_fee: 10, delivery_distance_meters: 1 } });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const { payload } = h.writes.find(({ table }) => table === "orders");
  assert.equal(payload.total, 69);
  assert.equal(payload.delivery_distance_meters, Math.round(8.98 * 1609.344));
});

test("JotaJota's proportional quote still bills the fraction of the additional kilometer", async () => {
  const h = distanceHarness(1200);
  Object.assign(h.data.checkout_settings[0], {
    delivery_mile_tiers: null,
    distance_base_km: 1,
    distance_base_fee: 200,
    distance_additional_fee_per_km: 100,
    max_delivery_distance_km: 10,
  });
  const quote = await h.quote({ latitude: 22.15, longitude: -80.44 });
  assert.equal(quote.status, 200);
  assert.equal((await quote.json()).fee, 220);
  assert.equal(h.calls.length, 1);

  const menuItem = { id: "dish", store_id: "a", name: "Plato", price: 500, stock: null, is_active: true };
  h.data.menu_items = [menuItem];
  const { createMenuOrder } = load("lib/services/menu-orders-public.ts", {
    "@/lib/supabase-admin": { supabaseAdmin: h.db },
    "@/lib/services/stores": { getStoreBySlug: async () => ({ id: "a", slug: "jotajota", module_menu_enabled: true, is_active: true }) },
    "@/lib/restaurant/server": {},
    "@/lib/restaurant/section": {},
    "@/lib/services/menu-availability-public": {
      getMenuAvailabilityMap: async () => ({}),
      getMenuChannelAvailabilityMap: async () => ({ dish: { delivery: true } }),
    },
    "@/lib/notifications/menu-order-email": {},
    "@/lib/checkout/distance-delivery": h.distanceDelivery,
  });
  const order = await createMenuOrder({
    storeSlug: "jotajota",
    orderType: "delivery",
    deliveryAddress: "Dirección de prueba",
    deliveryLatitude: 22.15,
    deliveryLongitude: -80.44,
    customerName: "Cliente",
    customerPhone: "55555555",
    lines: [{ menu_item_id: "dish", quantity: 1, selected_options: [] }],
  });
  assert.equal(order.ok, true, JSON.stringify(order));
  assert.equal(h.writes.find(({ table }) => table === "menu_orders").payload.delivery_fee, 220);
});

test("schema migration preserves proportional settings and separate activation updates only El Corral Criollo", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table stores (
        id int primary key, slug text unique, is_active boolean, module_store_enabled boolean,
        storefront_order_request_mode boolean, checkout_boxes_and_combos boolean, checkout_fresh_express boolean
      );
      create table checkout_settings (
        store_id int primary key references stores, enabled_delivery boolean, enabled_cuba boolean,
        enabled_pickup boolean, default_method text, delivery_address_mode text, show_delivery_price boolean,
        delivery_origin_address text, delivery_origin_latitude numeric, delivery_origin_longitude numeric,
        distance_base_fee numeric, updated_at timestamptz
      );
      insert into stores values
        (1, 'el-corral-criollo', true, true, false, false, false),
        (2, 'jotajota', true, true, false, false, false);
      insert into checkout_settings (store_id, delivery_address_mode, distance_base_fee) values (1, 'free', 0), (2, 'distance', 200);
    `);
    await db.exec(fs.readFileSync("supabase/migrations/20261210220000_checkout_delivery_mile_tiers.sql", "utf8"));
    assert.deepEqual((await db.query("select store_id from checkout_settings where delivery_mile_tiers is not null")).rows, []);
    await db.exec(activationSql);
    await db.exec(activationSql);
    const { rows: [corral, jota] } = await db.query("select * from checkout_settings order by store_id");
    assert.deepEqual(corral.delivery_mile_tiers, mileTiers);
    assert.equal(corral.default_method, "delivery");
    assert.equal(corral.enabled_delivery, true);
    assert.equal(corral.enabled_cuba, false);
    assert.equal(corral.enabled_pickup, false);
    assert.equal(corral.delivery_origin_address, "4165 E 8th Ave, Hialeah, FL 33013");
    assert.equal(jota.delivery_mile_tiers, null);
    assert.equal(jota.distance_base_fee, "200");
    assert.equal(jota.delivery_address_mode, "distance");
    await db.exec(fs.readFileSync("supabase/migrations/20261211230000_corral_checkout.sql", "utf8"));
    const { rows: [local, other] } = await db.query("select * from checkout_settings order by store_id");
    assert.equal(local.enabled_pickup, true);
    assert.ok(local.florida_zip_cities["33024"].includes("Pembroke Pines"));
    assert.ok(local.florida_zip_cities["33176"].includes("Kendall"));
    assert.equal(other.florida_zip_cities, null);
  } finally {
    await db.close();
  }
});

test("pickup requires activation and ignores previous delivery data", async () => {
  const h = distanceHarness(0);
  h.data.stores[0].active_payment_provider = "clover";
  const body = { method: "pickup", items: [item("p")], form: { exact_address: "old", delivery_quoted_fee: 99 } };
  assert.equal((await h.post(body)).status, 422);
  Object.assign(h.data.checkout_settings[0], { enabled_pickup: true, florida_zip_cities: {}, delivery_origin_address: "4165 E 8th Ave, Hialeah, FL 33013" });
  const response = await h.post(body);
  assert.equal(response.status, 200, await response.text());
  const order = h.writes.find(w => w.table === "orders").payload;
  assert.equal(order.delivery_fee, 0);
  assert.equal(order.checkout_payment_provider, "clover");
  assert.match(order.exact_address, /Recogida en tienda.*4165/);
  assert.equal(order.delivery_latitude, null);
  assert.equal(h.calls.length, 0);
});

test("Florida checkout verifies Pembroke Pines under its shared ZIP and rejects another state", async () => {
  const address = { street: "200 Pines Blvd", city: "Pembroke Pines", state: "FL", zip: "33024" };
  const h = distanceHarness(0, {
    expectedAddress: { ...address, city: "Hollywood" },
    matchOverrides: {
      matchedAddress: "200 PINES BLVD, HOLLYWOOD, FL, 33024",
      addressComponents: { city: "HOLLYWOOD", state: "FL", zip: "33024", fromAddress: "200", toAddress: "254" },
    },
  });
  h.data.checkout_settings[0].florida_zip_cities = { "33024": ["Hollywood", "Pembroke Pines"] };
  assert.equal((await h.quote({ action: "locate", address: { ...address, state: "GA" } })).status, 422);
  assert.equal((await h.quote({ action: "locate", address })).status, 200);
  assert.equal(h.calls.length, 1);
});

test("Corral requires card and includes handling, delivery and one Perla dollar in the order", async () => {
  const h = distanceHarness(8 * 1609.344);
  h.data.products[0].price = 88.01;
  Object.assign(h.data.stores[0], { slug: "el-corral-criollo", active_payment_provider: "clover" });
  const body = {
    method: "delivery", items: [item("p")],
    form: { us_delivery_address: usAddress, delivery_latitude: 25.7745, delivery_longitude: -80.1906, delivery_quoted_fee: 10, delivery_minimum_order: 50 },
  };
  assert.equal((await h.post(body)).status, 422);
  h.data.stores[0].cardAvailable = false;
  assert.equal((await h.post({ ...body, intendedPaymentMethod: "card" })).status, 503);
  assert.equal(h.writes.length, 0);
  h.data.stores[0].cardAvailable = true;
  const response = await h.post({ ...body, intendedPaymentMethod: "card", total: 1, customer_management_fee: 0 });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const { payload } = h.writes.find(({ table }) => table === "orders");
  assert.equal(payload.delivery_fee, 10);
  assert.equal(payload.customer_management_fee, 1.99);
  assert.equal(payload.platform_fee_amount, 1);
  assert.equal(payload.platform_fixed_fee_amount, 1);
  assert.equal(payload.total, 103.09);
});

test("only a single Corral test pickup waives handling, card and Perla fees", async () => {
  const id = "37c234b9-a2b5-467b-b3cd-e4986f334fd1";
  const { isCorralTestPickup } = load("lib/config/features.ts");
  const slug = "el-corral-criollo";
  for (const args of [[slug,false,[item(id)],0.05],["other",true,[item(id)],0.05],
    [slug,true,[item(id),item("q")],0.05],[slug,true,[item(id,2)],0.05],
    [slug,true,[item(id)],1],[slug,true,[item("p")],0.05]]) {
    assert.equal(isCorralTestPickup(...args),false);
  }
  const h = distanceHarness(0);
  Object.assign(h.data.stores[0], { slug, active_payment_provider: "clover" });
  Object.assign(h.data.products[0], { id, price: 0.05 });
  Object.assign(h.data.checkout_settings[0], { enabled_pickup: true, florida_zip_cities: {}, delivery_origin_address: "Test" });
  const response = await h.post({ method:"pickup", items:[item(id)], intendedPaymentMethod:"card", form:{} });
  assert.equal(response.status,200, await response.text());
  const order = h.writes.find(w => w.table === "orders").payload;
  assert.equal(order.total,0.05);
  for (const k of ["platform_fee_amount","platform_fixed_fee_amount","customer_management_fee","delivery_fee"]) assert.equal(order[k],0);
});
