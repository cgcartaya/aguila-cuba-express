import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const mother = '00000000-0000-4000-a000-000000000001';
const child = '00000000-0000-4000-a000-000000000002';
const outsider = '00000000-0000-4000-a000-000000000003';
const island = '00000000-0000-4000-a000-000000000004';
const mainland = '00000000-0000-4000-a000-000000000005';
const latinoPack = '00000000-0000-4000-a000-000000000006';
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
        ('${child}','wfcargo1','Agencia hija','${mother}'),
        ('${latinoPack}','latino-pack','Latino Pack','${mother}'),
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

    await db.exec(`
      create table public.shipping_countries(id uuid primary key, code text);
      create table public.shipping_provinces(id uuid primary key, country_id uuid);
      create table public.shipping_municipalities(id uuid primary key, store_id uuid, province_id uuid, name text, is_active boolean);
      create table public.shipping_recipients(id uuid primary key, store_id uuid, country_id uuid, municipality_id uuid);
      create table public.shipping_rates(id uuid primary key, store_id uuid, service_type_id uuid, country_id uuid,
        is_active boolean, scope_type text, priority integer, transport_mode text);
      create table public.agency_wholesale_prices(parent_store_id uuid, concept_code text, label text,
        base_cents integer, sort integer, concept_type text, unit text, municipality_name text, active boolean);
      create table public.folio_auto_charges(id uuid default gen_random_uuid(), store_id uuid, code text,
        label text, scope text, municipality_id uuid, cents integer, sort integer, active boolean default true, parent_code text, unique(store_id,code));
      create table private.store_parent_links(child_store_id uuid);
      create function private.folio_recipient_delivery(uuid,uuid) returns public.folio_auto_charges
        language sql as $$ select null::public.folio_auto_charges $$;
      insert into public.agency_wholesale_prices values ('${mother}','delivery','Delivery','1000',0,'charge','recipient',null,true);
      insert into public.shipping_countries values ('${outsider}','CU');
      insert into public.shipping_provinces values ('${outsider}','${outsider}');
      insert into public.shipping_municipalities values
        ('${island}','${child}','${outsider}','Isla de la Juventud',true),
        ('${mother}','${mother}','${outsider}','Isla de la Juventud',true),
        ('${mainland}','${child}','${outsider}','La Habana',true);
      insert into public.shipping_recipients values
        ('${child}','${child}','${outsider}','${island}'),
        ('${mainland}','${child}','${outsider}','${mainland}'),
        ('${mother}','${mother}','${outsider}','${mother}'),
        ('${latinoPack}','${latinoPack}','${outsider}',null);
      insert into private.store_parent_links values ('${child}'), ('${latinoPack}');
      create function private.is_store_owner_admin(p_store uuid) returns boolean language sql stable as $$
        select p_store = auth.uid()
      $$;
      create function private.can_access_luxury_folios(p_store uuid) returns boolean language sql stable as $$
        select p_store = auth.uid()
      $$;
      create function public.get_folio_auto_charges(p_store uuid) returns jsonb language sql stable as $$
        select jsonb_build_object(
    'canEdit', private.is_store_owner_admin(p_store),
          'charges', '[]'::jsonb)
      $$;
      create function public.save_folio_auto_charges(p_store uuid, p_items jsonb) returns jsonb language sql as $$
        select public.get_folio_auto_charges(p_store)
      $$;
      create function private.write_folio_with_mode(
        p_id uuid,p_store uuid,p_customer uuid,p_trip uuid,p_lines jsonb,p_total bigint,p_payments jsonb,
        p_revision bigint,p_number integer,p_issue date,p_due date,p_test boolean
      ) returns jsonb language plpgsql as $$
      declare
        auto_recipient uuid;
        auto_charge public.folio_auto_charges;
        canonical jsonb := p_lines;
        line jsonb;
        detail jsonb := '{}';
        description text := 'fixture';
        rate public.shipping_rates;
      begin
        if false then
          description := 'Aduana · ' || description;
          perform jsonb_build_object(
      'productId', line->>'productId', 'groupId', line->>'groupId',
            'fixture', true);
        end if;
        -- Facturas nuevas: un delivery por destinatario en Cuba con envíos y cada cargo por factura una vez.
        if p_revision is null then
          for auto_recipient in select distinct (item->>'recipientId')::uuid from jsonb_array_elements(canonical) item
            where item->>'kind' = 'shipment'
          loop
      if (private.folio_recipient_delivery(p_store, auto_recipient)).id is not null and (select count(*) from jsonb_array_elements(canonical) item
                where item->>'kind' = 'delivery') <> 1 then
              raise exception 'Delivery duplicado o ausente';
            end if;
          end loop;
        end if;
        return canonical;
      end;
      $$;
    `);
    await db.exec(migration('20261209215500_folio_delivery_and_customs_share'));
    const delivery = await db.query('select cents from public.folio_auto_charges where store_id = $1', [mother]);
    assert.equal(delivery.rows[0].cents, 1000);

    const shipment = { kind: 'shipment', recipientId: child, groupId: child, customsTransportMode: 'sea' };
    const charge = { kind: 'customs', recipientId: child, groupId: child, cents: 5400,
      pendingCustomsCatalog: { article, mode: 'sea', quantity: 2 } };
    const share = async line => (await db.query('select private.folio_catalog_customs_share($1,$2,$3) amount',
      [child, JSON.stringify(line), JSON.stringify([shipment, line])])).rows[0].amount;
    assert.equal((await share(charge)).parentCents, 5000);
    await assert.rejects(share({ ...charge, cents: 4999 }), /precio configurado/);
    await assert.rejects(share({ ...charge, pendingCustomsCatalog: { ...charge.pendingCustomsCatalog, mode: 'air' } }), /modalidad/);
    const write = (lines, revision) => db.query(
      'select private.write_folio_with_mode(null,$1,null,null,$2,0,null,$3,null,null,null,false) folio',
      [child, JSON.stringify(lines), revision],
    );
    await assert.rejects(write([shipment, charge], null), /delivery positivo/);
    await db.query(`
      insert into public.folio_auto_charges(store_id,code,label,scope,municipality_id,cents,sort,parent_code) values
        ($1,'general','Delivery','recipient',null,1000,0,'delivery'),
        ($1,'isla','Delivery Isla','recipient',$2,1500,1,'delivery-2'),
        ($3,'general','Delivery','recipient',null,1250,0,'delivery')
    `, [child, island, latinoPack]);
    const quote = async (agency, recipient) => (await db.query(
      'select (private.folio_recipient_delivery($1,$2)).cents price', [agency, recipient],
    )).rows[0].price;
    assert.equal(await quote(child, child), 1500);
    assert.equal(await quote(child, mainland), null);
    assert.equal(await quote(mother, mother), 1000);
    assert.equal(await quote(latinoPack, latinoPack), 1250);
    await write([{ ...shipment, recipientId: mainland }], null);
    await assert.rejects(write([shipment, charge], null), /Delivery duplicado o ausente/);
    const folio = await write([shipment, charge, { kind: 'delivery', recipientId: child, cents: 1500 }], null);
    assert.equal(folio.rows[0].folio[1].parentCents, 5000);
    assert.equal(folio.rows[0].folio[1].pendingCustomsCatalog, undefined);
    assert.equal((await write([shipment, { kind: 'customs', cents: 6000, parentCents: 5000 }], 1)).rows[0].folio[1].parentCents, 5000);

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
    const changeCoverage = async (mode, ids) => (await db.query(
      "select public.save_folio_auto_charges_with_coverage($1,'[]'::jsonb,$2,$3) settings", [child, mode, ids],
    )).rows[0].settings.deliveryCoverage;
    await assert.rejects(changeCoverage('selected', [mother]), /municipio de Cuba de esta agencia/);
    assert.deepEqual(await changeCoverage('off', []), { mode: 'off', municipalityIds: [] });
    assert.equal(await quote(child, child), null);
    assert.deepEqual(await changeCoverage('all', []), { mode: 'all', municipalityIds: [] });
    assert.equal(await quote(child, mainland), 1000);
    assert.deepEqual(await changeCoverage('selected', [island]), { mode: 'selected', municipalityIds: [island] });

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
