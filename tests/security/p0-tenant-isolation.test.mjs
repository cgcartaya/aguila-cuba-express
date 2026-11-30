import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("P0 migrations isolate two stores and preserve authorized documents and assets", async () => {
  const db = new PGlite();
  const tenantA = "10000000-0000-4000-8000-000000000001";
  const tenantB = "10000000-0000-4000-8000-000000000002";
  const owner = "20000000-0000-4000-8000-000000000001";
  const reader = "20000000-0000-4000-8000-000000000002";
  const customer = "30000000-0000-4000-8000-000000000001";
  const orderA = "40000000-0000-4000-8000-000000000001";
  const orderB = "40000000-0000-4000-8000-000000000002";
  const productA = "50000000-0000-4000-8000-000000000001";
  const productB = "50000000-0000-4000-8000-000000000002";

  async function useRole(role, user = "") {
    await db.exec(`reset role; set role ${role};`);
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  }

  async function read(sql, args = []) {
    return (await db.query(sql, args)).rows;
  }

  async function rowCount(sql, args = []) {
    return (await db.query(sql, args)).affectedRows;
  }

  try {
    await db.exec(await readFile("tests/security/p0-fixture.sql", "utf8"));
    await db.exec(`
      insert into public.stores values ('${tenantA}', true), ('${tenantB}', true);
      insert into public.profiles (id, active, role) values ('${owner}', true, 'store_owner'), ('${reader}', true, 'store_owner');
      insert into public.store_users (store_id, user_id, role, active) values
        ('${tenantA}', '${owner}', 'OWNER', true), ('${tenantA}', '${reader}', 'VIEWER', true);
      insert into public.shipments (id, store_id, customer_id, tracking_code, recipient_identity_card)
        values ('test-a', '${tenantA}', '${customer}', 'TRACK-A', 'private'), ('test-b', '${tenantB}', null, 'TRACK-B', 'private');
      insert into public.store_settings (id,store_id,store_name,zelle_info,order_notification_email)
        values (gen_random_uuid(), '${tenantA}', 'A', 'private-a', 'a@example.test'),
               (gen_random_uuid(), '${tenantB}', 'B', 'private-b', 'b@example.test');
      insert into public.payment_receipts (id,shipment_id,store_id,folio,amount)
        values (gen_random_uuid(), 'test-a', '${tenantA}', 'R-A', 25), (gen_random_uuid(), 'test-b', '${tenantB}', 'R-B', 25);
      insert into public.orders values ('${orderA}', '${tenantA}'), ('${orderB}', '${tenantB}');
      insert into public.order_items values (gen_random_uuid(), '${orderA}'), (gen_random_uuid(), '${orderB}');
      insert into public.products values ('${productA}', '${tenantA}'), ('${productB}', '${tenantB}');
      insert into public.product_images values (gen_random_uuid(), '${productA}'), (gen_random_uuid(), '${productB}');
      insert into storage.objects (bucket_id,name) values
        ('product-images', '${productA}/a.png'),
        ('product-images', '${productB}/b.png'),
        ('banner-images', '${tenantA}/a.png'),
        ('delivery-photos', 'TRACK-A/proof.png');
    `);
    for (const migration of ["20261130040752_p0_public_projections", "20261130040754_p0_tenant_permissions"]) {
      await db.exec(await readFile(`supabase/migrations/${migration}.sql`, "utf8"));
    }

    await useRole("anon");
    for (const table of ["shipments", "store_settings", "order_items"]) {
      await assert.rejects(read(`select * from public.${table}`), /permission denied/);
      await assert.rejects(read(`delete from public.${table}`), /permission denied/);
    }
    assert.deepEqual(await read("select store_name from storefront_settings order by store_name"), [{ store_name: "A" }, { store_name: "B" }]);
    await assert.rejects(read("select zelle_info from storefront_settings"), /does not exist/);
    await assert.rejects(read("select order_notification_email from storefront_settings"), /does not exist/);
    await assert.rejects(read("select get_public_payment_receipt('R-A')"), /permission denied/);
    await assert.rejects(read("select get_public_shipping_invoice('TRACK-A')"), /permission denied/);
    await assert.rejects(read("select manage_shipping_document_link('test-a')"), /permission denied/);
    await assert.rejects(read("insert into storage.objects(bucket_id,name) values ('product-images',$1)", [`${productA}/new.png`]), /row-level security/);
    assert.equal(await rowCount("delete from storage.objects where bucket_id = 'banner-images'"), 0);
    assert.equal((await read("select * from storage.objects where bucket_id = 'delivery-photos'")).length, 0);

    await useRole("authenticated", owner);
    assert.deepEqual(await read("select id from shipments"), [{ id: "test-a" }]);
    assert.equal(await rowCount("update shipments set location = 'Cuba' where id = 'test-a'"), 1);
    assert.equal(await rowCount("update shipments set location = 'Cuba' where id = 'test-b'"), 0);
    assert.equal(await rowCount("delete from shipments where id = 'test-b'"), 0);
    await assert.rejects(read("insert into shipments (id,store_id) values ('new-b',$1)", [tenantB]), /row-level security/);
    assert.equal(await rowCount("update store_settings set zelle_info = 'new' where store_id = $1", [tenantA]), 1);
    assert.equal(await rowCount("update store_settings set zelle_info = 'new' where store_id = $1", [tenantB]), 0);
    assert.deepEqual(await read("select order_id from order_items"), [{ order_id: orderA }]);
    await assert.rejects(read("insert into order_items values (gen_random_uuid(),$1)", [orderB]), /permission denied/);
    assert.equal(await rowCount("delete from product_images where product_id = $1", [productB]), 0);
    assert.equal(await rowCount("delete from storage.objects where bucket_id = 'product-images' and name = $1", [`${productB}/b.png`]), 0);
    assert.equal(await rowCount("insert into storage.objects(bucket_id,name) values ('product-images',$1)", [`${productA}/new.png`]), 1);
    assert.equal(await rowCount("insert into storage.objects(bucket_id,name) values ('product-images',$1)", [`tenants/${tenantA}/menu/new.png`]), 1);
    await assert.rejects(read("insert into storage.objects(bucket_id,name) values ('product-images',$1)", [`tenants/${tenantB}/menu/new.png`]), /row-level security/);
    await assert.rejects(read("select manage_shipping_document_link('test-b')"), { code: '42501' });
    await assert.rejects(read("select manage_shipping_document_link('test-a', 'R-B')"), { code: '42501' });
    const [{ token }] = await read("select manage_shipping_document_link('test-a') as token");
    const [{ receipt }] = await read("select manage_shipping_document_link('test-a','R-A') as receipt");

    await useRole("authenticated", reader);
    assert.equal(await rowCount("update shipments set location = 'changed'"), 0);
    assert.equal(await rowCount("update store_settings set zelle_info = 'changed'"), 0);
    await assert.rejects(read("select manage_shipping_document_link('test-a')"), { code: '42501' });

    await useRole("anon");
    const [{ invoice }] = await read("select read_shipping_document($1,false) as invoice", [token]);
    assert.equal(invoice.shipment.tracking_code, "TRACK-A");
    assert.equal(Object.hasOwn(invoice.shipment, "recipient_identity_card"), false);
    assert.deepEqual(await read("select read_shipping_document($1,true) as receipt", [token]), [{ receipt: null }]);
    const [{ document }] = await read("select read_shipping_document($1,true) as document", [receipt]);
    assert.equal(document.receipt.folio, "R-A");
    assert.deepEqual(document.shipment, { tracking_code: "TRACK-A" });

    await useRole("service_role");
    const [{ portalToken }] = await read("select create_customer_shipping_document_link($1,$2,'test-a') as \"portalToken\"", [tenantA, customer]);
    assert.ok(portalToken);
    assert.deepEqual(await read("select create_customer_shipping_document_link($1,$2,'test-b') as token", [tenantA, customer]), [{ token: null }]);
    assert.equal(await rowCount("insert into storage.objects (bucket_id,name) values ('delivery-photos','TRACK-A/authorized.png')"), 1);
    assert.equal(await rowCount("insert into order_items values (gen_random_uuid(),$1)", [orderA]), 1);

    await useRole("authenticated", owner);
    await read("select manage_shipping_document_link('test-a',null,true)");
    await db.exec("reset role;");
    await db.query("update private.p0_document_links set expires_at = now() - interval '1 second' where token = $1", [receipt]);
    await useRole("anon");
    assert.deepEqual(await read("select read_shipping_document($1,false) as document", [token]), [{ document: null }]);
    assert.deepEqual(await read("select read_shipping_document($1,true) as document", [receipt]), [{ document: null }]);
  } finally {
    await db.close();
  }
});
