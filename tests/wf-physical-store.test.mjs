import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('WF physical catalog converts weights and preserves stock across shipments and reimport', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema auth;
      create schema private;
      create function auth.jwt() returns jsonb language sql as $$select '{"role":"service_role"}'::jsonb$$;
      create function public.has_store_access(uuid) returns boolean language sql as $$select true$$;
      create table stores(id uuid primary key, slug text, subdomain text,
        is_active boolean default true, module_shipping_enabled boolean default true);
      create table products(store_id uuid, name text, category text, description text, price numeric,
        weight numeric, weight_unit text, is_active boolean, deleted_at date);
      create table physical_store_products(id uuid default gen_random_uuid(), store_id uuid, name text,
        category text, description text, price numeric, stock integer, is_active boolean, weight_lb numeric(9,2));
      create unique index on physical_store_products(store_id, lower(btrim(name)));
      create policy physical_catalog_access on physical_store_products using (true);
      create table shipments(store_id uuid, physical_products jsonb, physical_products_total numeric,
        delivered boolean, status text, deleted_at date, contains_package boolean, contains_money boolean,
        products_only boolean, trip_id uuid, store_products jsonb default '[]', weight_subtotal numeric,
        money_total numeric, extra_fees_total numeric, discount_amount numeric, service_price numeric,
        amount_paid numeric, balance_due numeric, payment_status text);
      insert into stores(id,slug) values (gen_random_uuid(),'wf-cago'), (gen_random_uuid(),'other');
      insert into products select id,'Producto','Categoría','Detalle',12,453.59237,'g',true,null from stores;
    `);
    const migration = readFileSync(new URL('../supabase/migrations/20261201210000_wf_physical_store.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    const stock = async () => (await db.query('select stock,weight_lb from physical_store_products')).rows;
    assert.deepEqual(await stock(), [{ stock: 500, weight_lb: '1.00' }]);

    await db.exec(`
      create trigger normalize_products before insert or update or delete on shipments
        for each row execute function private.normalize_physical_products();
      insert into shipments(store_id,physical_products,contains_package,products_only,weight_subtotal)
      select store_id,jsonb_build_array(jsonb_build_object('product_id',id,'quantity',2,'unit_price',12)),
        true,false,4 from physical_store_products;
    `);
    const { rows: [shipment] } = await db.query('select service_price,physical_products from shipments');
    assert.equal(Number(shipment.service_price), 28);
    assert.equal(shipment.physical_products[0].weight_lb, 1);
    assert.equal((await stock())[0].stock, 498);
    await db.exec(migration);
    assert.equal((await stock())[0].stock, 498);
    await db.exec("update shipments set status='cancelled'");
    assert.equal((await stock())[0].stock, 500);
  } finally {
    await db.close();
  }
});
