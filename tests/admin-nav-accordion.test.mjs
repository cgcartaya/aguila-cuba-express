import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
function load(path,deps={}){const module={exports:{}};const source=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;vm.runInNewContext(source,{module,exports:module.exports,require:n=>n in deps?deps[n]:require(n)});return module.exports;}
const access=load('lib/admin/access.ts');
const permissions=load('lib/shipping/permissions.ts');
const wfHosts=load('lib/saas/wfcargo-hosts.ts');
const wfBilling=load('lib/admin/wf-billing.ts',{'@/lib/saas/wfcargo-hosts':wfHosts,'@/lib/shipping/permissions':permissions});
const navigationAccess=load('lib/admin/navigation-access.ts',{'@/lib/admin/access':access,'@/lib/shipping/permissions':permissions,'@/lib/admin/wf-billing':wfBilling});
const nav=load('lib/admin/nav-config.ts',{'@/lib/admin/navigation-access':navigationAccess,'@/lib/admin/wf-billing':wfBilling});
const accordion=load('components/admin/nav/AdminNavAccordion.tsx',{'@/lib/admin/nav-config':nav});
const store={slug:'alvarez-travel',module_store_enabled:true,module_shipping_enabled:true,module_analytics_enabled:true,module_marketing_enabled:true};
test('store sections combine analytics and reports without dropping links',()=>{
 const sections=nav.getVisibleAdminSections(store,false);assert.ok(sections.some(s=>s.title==='Tienda'));assert.equal(sections.some(s=>['Marketplace','Analítica','Reportes'].includes(s.title)),false);
 const links=sections.find(s=>s.title==='Analíticas').links.map(l=>l.href);assert.ok(links.includes('/admin/analytics'));assert.ok(links.includes('/admin/reportes/productos-mas-vendidos'));
 const withoutStore=nav.getVisibleAdminSections({...store,module_store_enabled:false},false);assert.equal(withoutStore.flatMap(s=>s.links).some(l=>l.href==='/admin/reportes/productos-mas-vendidos'),false);
});
test('all commercial marketing combinations retain their individual module gates inside one group',()=>{
 for(let mask=0;mask<8;mask++){
 const s={...store,module_marketing_posts_enabled:!!(mask&1),module_marketing_catalogs_enabled:!!(mask&2),module_marketing_analytics_enabled:!!(mask&4)};
 const sections=nav.getVisibleAdminSections(s,false);assert.equal(sections.filter(g=>g.title.startsWith('Marketing')).length,1);const links=sections.find(g=>g.title==='Marketing').links;
 for(const [bit,path] of [[1,'posts'],[2,'catalogs'],[4,'analytics']])assert.equal(links.some(l=>l.href==='/admin/marketing/commercial/'+path),!!(mask&bit));
 }
});
test('agency home and independent SaaS modules follow the active agency flags', () => {
  const agency = { id: 'latino', slug: 'latino-pack', parent_store_id: 'wf',
    module_store_enabled: false, module_shipping_enabled: true, module_billing_enabled: true };
  const owner = { store_id: agency.id, role: 'OWNER', active: true };
  for (const isSuperAdmin of [false, true]) {
    for (const analytics of [false, true]) {
      for (const marketing of [false, true]) {
        const sections = nav.getVisibleAdminSections({
          ...agency, module_analytics_enabled: analytics, module_marketing_enabled: marketing,
        }, isSuperAdmin, owner);
        const links = sections.flatMap(section => section.links.map(link => link.href));
        assert.ok(links.includes('/admin'));
        assert.ok(links.includes('/admin/facturacion'));
        assert.ok(links.includes('/admin/shipping'));
        assert.equal(links.includes('/admin/orders'), false);
        assert.equal(links.includes('/admin/analytics'), analytics);
        assert.equal(links.includes('/admin/marketing/promotions'), marketing);
        assert.equal(links.includes('/admin/reportes/productos-mas-vendidos'), false);
      }
    }
  }
});

test('active link chooses most specific path and ignores similar prefixes',()=>{
 const links=nav.getVisibleAdminSections(store,true).flatMap(s=>s.links);
 assert.equal(nav.activeAdminHref(links,'/admin/products/resenas'),'/admin/products/resenas');assert.equal(nav.activeAdminHref(links,'/admin/shipping/trips/abc'),'/admin/shipping/trips');assert.equal(nav.activeAdminHref(links,'/admin/products-fake'),null);
});
test('initial accordion opens only the current section with accessible controls, without changing the page',()=>{
 const sections=nav.getVisibleAdminSections(store,false);
 for(const path of ['/admin','/admin/shipping/trips','/admin/analytics']){
 const html=renderToStaticMarkup(React.createElement(accordion.AdminNavAccordion,{sections,pathname:path},sections.map(s=>React.createElement(accordion.AdminNavAccordionSection,{key:s.title,title:s.title},s.links.map(l=>React.createElement('a',{key:l.href,href:l.href},l.label))))));
 assert.equal((html.match(/aria-expanded="true"/g)||[]).length,1);assert.equal((html.match(/ hidden=""/g)||[]).length,sections.length-1);assert.ok(html.includes('aria-controls='));assert.ok(html.includes('type="button"'));
 }
});
test('grouping does not mutate source sections or duplicate links across renders',()=>{
 const before=JSON.stringify(nav.adminNavSections);for(let i=0;i<5;i++)nav.getVisibleAdminSections(store,true);assert.equal(JSON.stringify(nav.adminNavSections),before);
 const links=nav.getVisibleAdminSections(store,true).flatMap(s=>s.links.map(l=>l.href));assert.equal(new Set(links).size,links.length);
});

test('billing is one general menu gated by the billing module, not by store slug', () => {
 const luxury = {...store,id:'luxury',slug:'luxury-travel-point',module_billing_enabled:true};
 const owner = {store_id:'luxury',role:'OWNER',active:true};
 const section = nav.getVisibleAdminSections(luxury,false,owner).find(item=>item.title==='Facturación');
 assert.equal(section.links[0].href,'/admin/facturacion');
 assert.equal(nav.getVisibleAdminSections(luxury,false,owner).some(item=>item.title==='Folios'),false);
 assert.equal(nav.getVisibleAdminSections({...store,id:'luxury'},false,owner).some(item=>item.title==='Facturación'),false);
 assert.equal(nav.getVisibleAdminSections({...luxury,module_shipping_enabled:false},false,owner).some(item=>item.title==='Facturación'),false);
 assert.equal(navigationAccess.canAccessAdminPath('/admin/folios',{role:'ASSIGNER',active:true}),false);
 assert.equal(navigationAccess.canAccessAdminPath('/admin/facturacion/finanzas',{role:'OPERATIONS',active:true}),false);
});

test('provider entries share a directory and follow the active agency and user permissions', () => {
  const luxury = { ...store, id: 'luxury', slug: 'luxury-travel-point', module_billing_enabled: true };
  const owner = { store_id: luxury.id, role: 'OWNER', active: true };
  const hrefs = (agency, member, superAdmin = false) => nav.getVisibleAdminSections(agency, superAdmin, member)
    .flatMap(section => section.links.map(link => link.href));
  const path = '/admin/settings/providers';
  const folios = '/admin/facturacion/proveedores';

  // Con Facturación, el directorio aparece una sola vez (en Facturación).
  assert.equal(hrefs(luxury, owner).includes(path), false);
  assert.ok(hrefs(luxury, owner).includes(folios));
  assert.ok(hrefs(luxury, { ...owner, permissions: { 'shipping.settings': false } }).includes(folios));
  assert.ok(hrefs({ ...luxury, slug: 'agency' }, owner).includes(folios));
  assert.ok(hrefs({ ...luxury, module_billing_enabled: false }, owner).includes(path));
  assert.equal(hrefs({ ...luxury, module_billing_enabled: false }, owner).includes(folios), false);
  assert.equal(hrefs({ ...luxury, id: 'other' }, owner).includes(path), false);
  assert.equal(hrefs(luxury, { ...owner, role: 'OPERATIONS' }).includes(path), false);
  assert.equal(hrefs({ ...luxury, module_shipping_enabled: false }, null, true).includes(path), false);
});


test('billing entry is tenant-scoped and requires permission to create shipments', () => {
  const wf = { ...store, id: 'wf', slug: wfHosts.wfCargoStoreSlug, module_billing_enabled: true };
  const operator = { store_id: wf.id, role: 'OPERATIONS', active: true };
  const hasBilling = (agency, member, superAdmin = false) =>
    nav.getVisibleAdminSections(agency, superAdmin, member)
      .some(section => section.links.some(link => link.href === wfBilling.wfBillingHref));
  assert.equal(hasBilling(wf, operator), true);
  const section = member => nav.getVisibleAdminSections(wf, false, member).find(item => item.title === 'Facturación');
  assert.equal(section({ ...operator, role: 'OWNER' }).links.map(link => link.label).join('|'),
    'Facturas con folio|Agenda de servicios|Tienda física|Finanzas|Estadísticas|Proveedores|Formas de pago');
  assert.equal(section(operator).links.map(link => link.label).join('|'), 'Facturas con folio|Agenda de servicios|Estadísticas');
  const owner = { ...operator, role: 'OWNER' };
  assert.equal(nav.getVisibleAdminSections(wf, false, owner).some(group => group.title === 'Folios'), false);
  assert.equal(nav.getVisibleAdminSections(wf, true).some(group => group.title === 'Folios'), false);
  assert.equal(hasBilling(wf, { ...operator, role: 'VIEWER' }), false);
  assert.equal(hasBilling(wf, { ...operator, store_id: 'other' }), false);
  assert.equal(hasBilling(wf, { ...operator, permissions: { 'shipping.create': false } }), false);
  assert.equal(hasBilling({ ...wf, module_shipping_enabled: false }, null, true), false);
  // Cualquier agencia con el módulo activo puede usarlo; sin el módulo, ninguna.
  for (const slug of ['aguila', 'alvarez-travel', 'luxury-travel-point']) {
    assert.equal(hasBilling({ ...wf, slug }, null, true), true);
    assert.equal(hasBilling({ ...wf, slug, module_billing_enabled: false }, null, true), false);
  }
});
