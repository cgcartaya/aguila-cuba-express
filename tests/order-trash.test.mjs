import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

test("trash only deletes the scoped parent and lets the FK remove its items", async () => {
  const source = fs.readFileSync("components/admin/OrdersManager.tsx", "utf8");
  const handler = source.slice(
    source.indexOf("async function deleteOrderPermanently"),
    source.indexOf("function shareOrderByWhatsapp"),
  );
  assert.match(handler, /if \(!isSuperAdmin\)/);
  assert.doesNotMatch(handler, /from\("order_items"\)/);
  assert.match(
    handler,
    /from\("orders"\)\s*\.delete\(\)\s*\.eq\("id", order.id\)\s*\.is\("source_shipment_id", null\)\s*\.eq\("store_id", storeId\)\s*\.not\("deleted_at", "is", null\)/,
  );
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated;
      create table orders(id int primary key, store_id int, deleted_at timestamptz, source_shipment_id int);
      create table order_items(order_id int references orders(id) on delete cascade);
      insert into orders values (1,1,now(),null),(2,2,now(),null),(3,1,null,null),(4,1,now(),42);
      insert into order_items select id from orders;
      grant select,delete on orders to authenticated;
      grant select on order_items to authenticated;
      set role authenticated;
    `);
    await assert.rejects(
      db.exec("delete from order_items"),
      /permission denied/,
    );
    for (const id of [2, 3, 4, 1]) {
      const result = await db.query(
        "delete from orders where id=$1 and store_id=1 and deleted_at is not null and source_shipment_id is null returning id",
        [id],
      );
      assert.equal(result.rows.length, id === 1 ? 1 : 0);
    }
    assert.deepEqual(
      (
        await db.query("select order_id from order_items order by order_id")
      ).rows.map((r) => r.order_id),
      [2, 3, 4],
    );
  } finally {
    await db.close();
  }
});
