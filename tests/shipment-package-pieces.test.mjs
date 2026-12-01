import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("pieces preserve one shipment and reject inconsistent weights atomically", async () => {
  const db = new PGlite();
  const tenant = "10000000-0000-4000-8000-000000000001";
  const migration = await readFile("supabase/migrations/20261201020000_shipment_package_pieces.sql", "utf8");
  const pieces = [
    { id: "15abc012", weight_lb: 25.11, description: "Ropa", hbl: "" },
    { id: "adabc432", weight_lb: 30.2, description: "Aseo", hbl: "HBL-001" },
  ];
  const create = (id, weight, packages, remittance = false) => db.query(
    "select create_numbered_shipment_with_pieces($1,$2,'tracking',$3,$4) result",
    [tenant, id, JSON.stringify({ weight_lb: weight, package_pieces: packages }), remittance],
  );
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table shipments (
        id text primary key, store_id uuid, weight_lb numeric, contains_package boolean,
        products_only boolean default false, package_billing_mode text default 'weight'
      );
      grant select, update, insert on shipments to authenticated;
      create function create_numbered_shipment(p_tenant uuid, p_id text, p_tracking text, p_payload jsonb)
      returns jsonb language sql as $$
        insert into shipments(id,store_id,weight_lb,contains_package)
        values (p_id,p_tenant,(p_payload->>'weight_lb')::numeric,true) returning to_jsonb(shipments)
      $$;
      create function create_remittance_numbered_shipment(p_tenant uuid, p_id text, p_tracking text, p_payload jsonb)
      returns jsonb language sql as $$
        select create_numbered_shipment(p_tenant,p_id,p_tracking,p_payload)
      $$;
      insert into shipments(id,store_id,weight_lb,contains_package) values ('legacy','${tenant}',17,true);
    `);
    await db.exec(migration);
    await db.exec("set role anon");
    await assert.rejects(create("anon", 55.31, pieces), /permission denied/);
    await db.exec("reset role; set role authenticated");
    const { rows } = await create("new-shipment", 55.31, pieces);
    assert.deepEqual(rows[0].result.package_pieces, pieces);
    const mixed = await create("mixed", 55.31, pieces, true);
    assert.deepEqual(mixed.rows[0].result.package_pieces, pieces);
    await assert.rejects(create("wrong-weight", 55, pieces), /shipments_package_pieces_match_weight/);
    await assert.rejects(create("duplicate", 50.22, [pieces[0], pieces[0]]), /shipments_package_pieces_match_weight/);
    await assert.rejects(db.query("update shipments set weight_lb=9 where id='new-shipment'"), /shipments_package_pieces_match_weight/);
    await assert.rejects(db.query("update shipments set package_billing_mode='fees_only' where id='new-shipment'"), /shipments_package_pieces_match_weight/);
    assert.deepEqual((await db.query("select id,package_pieces from shipments order by id")).rows, [
      { id: "legacy", package_pieces: [] },
      { id: "mixed", package_pieces: pieces },
      { id: "new-shipment", package_pieces: pieces },
    ]);
    await db.query("update shipments set weight_lb=56.31, package_pieces=$1 where id='new-shipment'", [
      JSON.stringify([{ ...pieces[0], weight_lb: 26.11 }, pieces[1]]),
    ]);
    const updated = await db.query("select package_pieces from shipments where id='new-shipment'");
    assert.deepEqual(updated.rows[0].package_pieces.map(piece => piece.id), pieces.map(piece => piece.id));
  } finally {
    await db.close();
  }
});
