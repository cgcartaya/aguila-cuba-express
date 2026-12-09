import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const mother = '00000000-0000-4000-a000-000000000001';
const child = '00000000-0000-4000-a000-000000000002';
const outsider = '00000000-0000-4000-a000-000000000003';
const article = 'Aire Acondicionado Mayor de 1 tonelada y hasta 2 toneladas';

test('agencies inherit customs floors by article and mode while retaining independent pricing', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema private;
      grant usage on schema auth, private to authenticated;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.stores(id uuid primary key, slug text, name text, parent_store_id uuid,
        is_active boolean default true, module_shipping_enabled boolean default true);
      create table public.profiles(id uuid primary key, active boolean, role text);
      create table public.store_users(store_id uuid, user_id uuid, active boolean, role text, permissions jsonb);
      insert into public.stores(id,slug,name,parent_store_id) values
        ('${mother}','wf-cago','WF Cargo',null),
        ('${child}','hija','Agencia hija','${mother}'),
        ('${outsider}','otra','Otra agencia',null);
      insert into public.profiles values ('${mother}',true,'user'), ('${child}',true,'user'), ('${outsider}',true,'user');
      insert into public.store_users values
        ('${mother}','${mother}',true,'OWNER','{}'),
        ('${child}','${child}',true,'OWNER','{}'),
        ('${outsider}','${outsider}',true,'OWNER','{}');
    `);
    await db.exec(migration('20261129050000_shipping_customs_catalog_rates'));
    await db.exec(migration('20261207200000_shipping_customs_mode_overrides'));
    await db.exec(migration('20261209215000_child_agency_customs_prices'));

    const catalogue = readFileSync(new URL('../lib/shipping/wf-zas-customs-data.ts', import.meta.url), 'utf8')
      .split('\n').filter(line => line.startsWith('  ["')).map(line => JSON.parse(line.trim().replace(/,$/, '')));
    const { rows: references } = await db.query('select * from private.wf_customs_reference');
    const expected = new Map(catalogue.map(([name, , , ...prices]) => [name, prices]));
    assert.equal(references.length, expected.size);
    for (const reference of references) assert.deepEqual(reference.prices, expected.get(reference.article));

    await db.exec('set role authenticated');
    const as = id => db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    const read = async (id, allow = true) => (await db.query(
      'select public.get_agency_customs_pricing($1,$2) pricing', [id, allow])).rows[0].pricing;
    const save = (id, air, sea, express = null) => db.query('select public.save_agency_customs_modes($1,$2,$3,$4,$5)',
      [id, article, air === null ? null : JSON.stringify(air), sea === null ? null : JSON.stringify(sea),
        express === null ? null : JSON.stringify(express)]);
    const seaPrice = async () => (await read(child)).prices.find(row => row.article === article && row.mode === 'sea');
    const generic = (id, cents) => db.query(
      "insert into public.shipping_customs_catalog_rates values ($1,'item',$2) on conflict(store_id,article_id) do update set amount_cents=excluded.amount_cents",
      [id,cents]);
    await as(mother);
    await generic(mother, 2500);
    await as(child);
    assert.equal((await read(child)).parentName, 'WF Cargo');
    assert.equal((await seaPrice()).parentPrice, 2500);
    await assert.rejects(save(child, 3200, 2400), { code: '23514' });
    assert.equal((await read(child)).prices.find(row => row.article === article && row.mode === 'air').ownPrice, null);
    await assert.rejects(save(mother, null, 2000), { code: '42501' });
    await assert.rejects(read(mother), { code: '42501' });
    await assert.rejects(generic(child, 2400), { code: '23514' });
    assert.equal((await read(child, false)).prices[0].parentPrice, 2500);
    await generic(child, 2500);
    await save(child, null, 2500);
    assert.equal((await seaPrice()).ownPrice, 2500);
    await save(child, null, 3000);
    await as(mother);
    await save(mother, null, 3500, 'restricted');
    await as(child);
    assert.deepEqual(await seaPrice(), { article, mode: 'sea', ownPrice: 3000, parentPrice: 3500 });
    await assert.rejects(save(child, null, 3500, 2500), { code: '23514' });
    await save(child, null, 3500);
    await save(child, null, null);
    assert.equal((await seaPrice()).ownPrice, null);
    await as(outsider);
    assert.equal((await read(outsider)).parentName, null);
    await assert.rejects(read(child), { code: '42501' });
  } finally {
    await db.close();
  }
});
