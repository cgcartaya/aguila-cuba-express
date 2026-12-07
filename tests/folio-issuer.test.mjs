import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import QRCode from 'qrcode';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import ts from 'typescript';

const root = process.cwd();
const require = createRequire(import.meta.url);

function load(file, mocks = {}, globals = {}) {
  const path = resolve(root, file);
  const compiled = { exports: {} };
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, {
    module: compiled, exports: compiled.exports, URL, Buffer, Response, process, AbortSignal, ...globals,
    require(name) {
      if (name in mocks) return mocks[name];
      if (!name.startsWith('.') && !name.startsWith('@/')) return require(name);
      const location = name.startsWith('@/') ? resolve(root, name.slice(2)) : resolve(dirname(path), name);
      return load(extname(location) ? location : location + '.ts', mocks, globals);
    },
  }, { filename: path });
  return compiled.exports;
}

const document = load('lib/luxury/folio-document.ts');
const token = 'aabbccdd-1234-4123-a123-123456789012';
const store = {
  id: '5d6de98a-c123-4a42-9512-ccae6eb98906', name: 'Latino Pack', slug: 'latino-pack',
  subdomain: 'latino-pack', parent_store_id: 'parent', primary_color: '#182760', secondary_color: '#C66A24',
  logo_url: 'https://storage.example/storage/v1/object/public/store-logos/5d6de98a-c123-4a42-9512-ccae6eb98906/logo.png',
};
const contact = { phone: '(305) 555-0102', address: '100 Main St', city: 'Miami' };
const folio = {
  id: 'folio', store_id: store.id, agency: 'wf-cago', folio: 123, customer_name: 'Cliente de prueba',
  created_at: '2026-12-01T15:00:00Z', issued_on: '2026-12-01', total_cents: 1600,
  sender_contact: { phone: '(305) 555-0101' },
  lines: [{ kind: 'shipment', description: 'Marítimo', units: 8, unit: 'lb', unitPrice: 2, cents: 1600 }],
};
const childInvoice = { ...folio, ...document.folioIssuer(store, contact) };
const childUrl = `https://latino-pack.perlamarketplace.com/api/luxury/facturas/${token}`;

test('the issuer supplies the private link, tracking domain and WhatsApp identity', async () => {
  const { folioWhatsAppUrl } = load('lib/billing/folio-share.ts', { '@/lib/supabase': {} });
  assert.equal(document.folioDocumentUrl(token, childInvoice), childUrl);
  const result = await folioWhatsAppUrl({
    storeId: store.id, invoice: childInvoice, agencyName: 'WF Cargo', publicOrigin: 'https://wfcargoenviospsl.com', token,
    shipments: [{ tracking_code: 'PKG-123' }],
  });
  const message = new URL(result.url).searchParams.get('text');
  assert.match(message, /\*Latino Pack\*/);
  assert.ok(message.includes(childUrl));
  assert.ok(message.includes('https://latino-pack.perlamarketplace.com/rastrear/PKG-123'));
  assert.doesNotMatch(message, /WF Cargo|wfcargoenviospsl\.com/i);
  assert.equal(document.folioIssuer({ ...store, domain: 'Latino.example' }).issuer.origin, 'https://latino.example');
  assert.equal(document.folioIssuer({ ...store, subdomain: null }).issuer.origin, 'https://latino-pack.perlamarketplace.com');
  assert.equal(document.folioDocumentLogo(childInvoice), store.logo_url);
});

test('the token route uses Latino Pack’s PDF artwork, contact and QR from the issuer row', async () => {
  const image = await sharp({ create: { width: 24, height: 12, channels: 3, background: '#153f44' } }).png().toBuffer();
  const qrTargets = [];
  const { GET } = load('app/api/luxury/facturas/[token]/route.ts', {
    '@/lib/supabase-admin': { supabaseAdmin: {
      async rpc(name, params) {
        assert.equal(name, 'read_luxury_folio_document');
        assert.equal(params.p_token, token);
        return { data: folio };
      },
      from(table) {
        return {
          select() { return this; },
          eq(field, value) {
            if (field === 'store_id' || field === 'id') assert.equal(value, store.id);
            return this;
          },
          async maybeSingle() { return { data: table === 'stores' ? store : contact }; },
        };
      },
    } },
    qrcode: { async toDataURL(value, options) {
      qrTargets.push(value);
      return QRCode.toDataURL(value, options);
    } },
  }, {
    process: { cwd: () => root, env: { NEXT_PUBLIC_SUPABASE_URL: 'https://storage.example' } },
    async fetch(url) {
      assert.equal(String(url), store.logo_url);
      return new Response(image);
    },
  });

  const response = await GET(new Request(childUrl), { params: Promise.resolve({ token }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.match(response.headers.get('content-disposition'), /factura-folio-000123\.pdf/);
  const pdf = Buffer.from(await response.arrayBuffer()).toString('latin1');
  assert.match(pdf, /Factura Latino Pack/);
  assert.doesNotMatch(pdf, /WF Cargo|wfcargoenviospsl/);
  assert.ok(pdf.includes(childUrl));
  assert.equal((pdf.match(/\/Subtype \/Image/g) || []).length, 2);
  assert.deepEqual(qrTargets, [childUrl]);
  assert.equal(document.folioIssuerContact(childInvoice.issuer).join(' | '),
    'latino-pack.perlamarketplace.com | Tel. (305) 555-0102 | 100 Main St, Miami');
});

test('WF Cargo and Luxury keep their legacy logos and private domains', () => {
  for (const [slug, logo, host] of [
    ['wf-cago', '/wfcargo/logo.webp', 'wfcargoenviospsl.com'],
    ['luxury-travel-point', '/luxury/footer-logo-transparent.webp', 'luxurytravelpoint.com'],
  ]) {
    const brand = document.folioIssuer({ slug, domain: 'unused.example' });
    assert.equal(brand.issuer, undefined);
    assert.equal(document.folioDocumentLogo(brand), logo);
    assert.equal(document.folioDocumentUrl(token, brand), `https://${host}/api/luxury/facturas/${token}`);
  }
});

test('the saved invoice view shows the issuing agency’s logo and contact', () => {
  const Overview = load('components/admin/billing/FolioOverview.tsx', {
    '@/components/ui/AnimatedNumber': () => null,
    './FolioPackagesPanel': () => null,
    '@/lib/ui/toast': {},
    '@/lib/supabase': {},
    '@/lib/luxury/folio-document': document,
  }).default;
  const markup = renderToStaticMarkup(React.createElement(Overview, {
    storeId: store.id, invoice: childInvoice, agencyName: 'WF Cargo', providerEnabled: false,
  }));
  assert.match(markup, /Latino Pack/);
  assert.ok(markup.includes(store.logo_url));
  assert.ok(markup.includes(store.primary_color));
  assert.ok(markup.includes(store.secondary_color));
  assert.match(markup, /100 Main St, Miami/);
  assert.doesNotMatch(markup, /WF Cargo|wfcargoenviospsl/);
});

test('only the parent views expose SolvedCargo and child labels remain available', async () => {
  const packageLabels = load('lib/billing/package-labels.ts');
  const packages = [{ id: 'package', code: 'PKG-123', lineKey: 'line-1', providerHawb: 'WF-HIDDEN', pieceNumber: 1, pieceCount: 1 }];
  let extensionInstalled = true;
  const Panel = load('components/admin/billing/FolioPackagesPanel.tsx', {
    '@/components/ui/Skeleton': {},
    '@/lib/ui/toast': {},
    '@/lib/supabase': {},
    '@/lib/billing/package-labels': packageLabels,
    '@/lib/luxury/folio-document': document,
    '@/lib/shipping/types': { getShippingStatusLabel: () => '' },
    '@/lib/billing/solvedcargo-bridge': { useSolvedCargoExtension: enabled => enabled && extensionInstalled ? '1.6.2' : null },
  }).default;
  const own = { storeId: store.id, invoice: childInvoice, packages, editable: true, loading: false, onPrint() {} };
  const child = renderToStaticMarkup(React.createElement(Panel, own));
  assert.doesNotMatch(child, /SolvedCargo|HAWB|WF-HIDDEN|data-perla-solvedcargo/);
  assert.match(child, /Etiqueta/);
  for (const parent of [
    { ...own, providerEnabled: true, invoice: { ...folio, issuer: undefined } },
    { ...own, providerOnly: true, editable: false, onPrint: undefined },
  ]) {
    const markup = renderToStaticMarkup(React.createElement(Panel, parent));
    assert.match(markup, /SolvedCargo/);
    assert.match(markup, /HAWB WF-HIDDEN/);
  }
  const pending = renderToStaticMarkup(React.createElement(Panel, {
    ...own, providerOnly: true, packages: [{ ...packages[0], providerHawb: null }],
  }));
  assert.match(pending, /Sin HAWB/);
  extensionInstalled = false;
  const withoutExtension = renderToStaticMarkup(React.createElement(Panel, {
    ...own, providerOnly: true, editable: false, onPrint: undefined,
  }));
  assert.match(withoutExtension, /activa la extensión Perla → SolvedCargo/);
  assert.match(withoutExtension, /<button[^>]+disabled=""[^>]+title="Llenar la reserva de este bulto en SolvedCargo"/);
  const label = await packageLabels.createPackageLabelsPdf({
    invoice: childInvoice, packages, agencyName: store.name, origin: childInvoice.issuer.origin,
  });
  const pdf = Buffer.from(await label.arrayBuffer()).toString('latin1');
  assert.match(pdf, /LATINO PACK/);
  assert.match(pdf, /PKG-123/);
  assert.doesNotMatch(pdf, /HAWB|WF-HIDDEN/);
});

test('the extension only marks an opted-in panel and only forwards its packages', () => {
  const origin = 'https://perlamarketplace.com';
  const dataset = {};
  const pageMessages = [];
  const backgroundMessages = [];
  let panelOpen = false;
  let updatePanel, onMessage, onProviderMessage;
  const window = {
    addEventListener(event, callback) { if (event === 'message') onMessage = callback; },
    postMessage(message) { pageMessages.push(message); },
  };
  vm.runInNewContext(readFileSync('extensions/solvedcargo/perla.js', 'utf8'), {
    window, location: { origin }, CSS: { escape: String },
    document: {
      documentElement: { dataset },
      querySelector(selector) {
        return panelOpen && (!selector.includes('package=') || selector.includes('"own-package"'))
          ? { dataset: {} } : null;
      },
    },
    MutationObserver: class { constructor(callback) { updatePanel = callback; } observe() {} },
    setInterval() {},
    chrome: { runtime: {
      id: 'extension',
      getManifest: () => ({ version: '1.6.2' }),
      onMessage: { addListener(callback) { onProviderMessage = callback; } },
      async sendMessage(message) { backgroundMessages.push(message); },
    } },
  });
  const send = packageId => onMessage({ source: window, origin,
    data: { source: 'perla-app', type: 'fill', payload: { packageId } } });
  const returnHawb = packageId => onProviderMessage({ type: 'hawb', packageId, hawb: '1234' });

  send('own-package');
  returnHawb('own-package');
  assert.equal(dataset.perlaSolvedcargo, undefined);
  assert.equal(backgroundMessages.length, 0);
  assert.equal(pageMessages.length, 0);
  panelOpen = true;
  updatePanel();
  assert.equal(dataset.perlaSolvedcargo, '1.6.2');
  send('different-package');
  returnHawb('different-package');
  send('own-package');
  returnHawb('own-package');
  assert.equal(backgroundMessages.length, 1);
  assert.equal(pageMessages.length, 1);
  panelOpen = false;
  updatePanel();
  assert.equal(dataset.perlaSolvedcargo, undefined);
});

test('the migration restricts both provider RPCs and omits HAWB for child staff in PostgreSQL', async () => {
  const db = new PGlite();
  const parent = '00000000-0000-4000-a000-000000000001';
  const child = '00000000-0000-4000-a000-000000000002';
  const ownPackage = '00000000-0000-4000-a000-000000000003';
  const childPackage = '00000000-0000-4000-a000-000000000004';
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema private;
      create table stores(id uuid primary key, is_active boolean, parent_store_id uuid);
      insert into stores values ('${parent}', true, null), ('${child}', true, '${parent}');
      create table shipments(id uuid, tracking_code text, status text);
      create table luxury_service_folios(id uuid, store_id uuid, folio integer, cancelled_at timestamptz,
        customer_id uuid, customer_name text, lines jsonb, recipient_contacts jsonb, sender_contact jsonb);
      insert into luxury_service_folios (id, store_id, folio, lines) values
        ('${parent}', '${parent}', 1, '[{"description":"Marítimo"}]'),
        ('${child}', '${child}', 2, '[{"description":"Marítimo"}]');
      create table shipping_customers(id uuid, store_id uuid, name text, phone text, address text, email text,
        birth_date date, identity_document text, name_parts jsonb);
      create table shipping_recipients(id uuid, store_id uuid, name text, phone text, address text, province_id uuid,
        municipality_id uuid, identity_card text, name_parts jsonb, address_parts jsonb);
      create table shipping_provinces(id uuid, name text);
      create table shipping_municipalities(id uuid, name text);
      create table private.billing_folio_packages(id uuid, store_id uuid, folio_id uuid, line_key text, shipment_number int,
        piece_number int, code text, public_token uuid, shipment_id uuid, contents text, weight_lb numeric, length_in numeric,
        width_in numeric, height_in numeric, print_count int, last_printed_at timestamptz, provider_hawb text,
        provider_sent_at timestamptz, updated_at timestamptz);
      insert into private.billing_folio_packages (id, store_id, folio_id, line_key, provider_hawb) values
        ('${ownPackage}', '${parent}', '${parent}', 'line-1', null),
        ('${childPackage}', '${child}', '${child}', 'line-1', 'EXISTING');
      create function private.can_access_luxury_folios(uuid) returns boolean language sql as $$
        select $1::text = current_setting('test.access_store')
      $$;
      create function private.is_parent_staff(uuid) returns boolean language sql as $$
        select exists (select 1 from public.stores where id = $1 and parent_store_id::text = current_setting('test.access_store'))
      $$;
      create function public.read_luxury_folio_document(p_token uuid) returns jsonb language sql stable security definer
      set search_path='' as $$
        select jsonb_build_object('folio', f.folio) from public.luxury_service_folios f where f.id = p_token
      $$;
      revoke all on function public.read_luxury_folio_document(uuid) from public, anon, authenticated;
      grant execute on function public.read_luxury_folio_document(uuid) to service_role;
    `);
    await db.exec(readFileSync('supabase/migrations/20261207000000_folio_issuer_and_solvedcargo_access.sql', 'utf8'));
    const access = id => db.query("select set_config('test.access_store', $1, false)", [id]);
    const payload = (storeId, packageId) => db.query('select billing_folio_package_provider_payload($1, $2) as data', [storeId, packageId]);
    const setHawb = (storeId, packageId) => db.query('select set_billing_folio_package_provider_hawb($1, $2, $3) as data', [storeId, packageId, 'NEW-HAWB']);
    await access(child);
    const packages = await db.query('select private.billing_folio_packages_json($1) as data', [child]);
    assert.equal(packages.rows[0].data[0].id, childPackage);
    assert.equal('providerHawb' in packages.rows[0].data[0], false);
    await db.exec('set role authenticated');
    await assert.rejects(payload(child, childPackage), { code: '42501' });
    await assert.rejects(setHawb(child, childPackage), { code: '42501' });
    await access(parent);
    assert.equal((await payload(parent, ownPackage)).rows[0].data.packageId, ownPackage);
    assert.equal((await payload(child, childPackage)).rows[0].data.providerHawb, 'EXISTING');
    assert.equal((await setHawb(child, childPackage)).rows[0].data[0].providerHawb, 'NEW-HAWB');
    await assert.rejects(payload(parent, childPackage), /No se encontró el bulto/);
    await assert.rejects(db.query('select read_luxury_folio_document($1)', [child]), { code: '42501' });
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select read_luxury_folio_document($1) as data', [child])).rows[0].data.store_id, child);
  } finally {
    await db.close();
  }
});
