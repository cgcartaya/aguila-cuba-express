import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
function load(path,mocks={}) {
 const module={exports:{}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,
 {module,exports:module.exports,require:name=>name in mocks?mocks[name]:require(name),Intl,Date});
 return module.exports;
}
const delivery=load('lib/shipping/remittance-delivery.ts');
const modes=load('lib/shipping/operation-mode.ts');
const fees=load('lib/shipping/extra-fee-calculation.ts');
const billing=load('lib/shipping/package-billing.ts',{'@/lib/shipping/extra-fee-calculation':fees});
const totals=load('lib/shipping/invoice-totals.ts');
const formatter=load('lib/notifications/remittance-whatsapp-message.ts',{'@/lib/shipping/remittance-delivery':delivery});
const products=[{product_id:'chicken',name:'Caja de pollo',quantity:1,unit_price:25}];
test('products-only operation needs products but neither cash, travel nor weight',()=>{
 const content=modes.operationContent('products');assert.equal(content.contains_package,true);assert.equal(content.contains_money,false);assert.equal(content.products_only,true);
 assert.equal(modes.resolveOperationTrip({...content,store_products:products},'old-trip'),null);
 assert.throws(()=>modes.resolveOperationTrip({...content,store_products:[]},null));
 const input=billing.normalizePackageBilling({...content,store_products:products,store_products_total:25,weight_lb:40,weight_subtotal:100,rate_per_lb:2.5,money_amount:100,money_total:110,money_commission:10,money_discount:0,extra_fees_total:0,discount_amount:0,amount_paid:25,package_contents:[{description:'stale parcel',quantity:1}]});
 assert.equal(input.weight_subtotal,0);assert.equal(input.money_amount,0);assert.equal(input.money_total,0);assert.equal(input.package_contents.length,0);assert.equal(totals.shipmentInvoiceTotals(input).total,25);
});
test('products-only WhatsApp lists the products without a fictitious remittance or origin',()=>{
 const message=formatter.remittanceWhatsappMessage('REF',{contains_money:false,store_products:products,recipient_name:'Ana'},0);
 assert.match(message,/Nuevo envío de productos/);assert.match(message,/1× Caja de pollo/);
 assert.doesNotMatch(message,/Origen|Remesa a entregar|Cambio manual|0\.00 USD/);
 assert.throws(()=>formatter.remittanceWhatsappMessage('REF',{contains_money:false,store_products:[]},0));
});
test('MN and mixed WhatsApp keep the delivery cash and remove the origin amount',()=>{
 for(const currency of ['CUP','MIXED']){
  const message=formatter.remittanceWhatsappMessage('REF',{contains_money:true,money_delivery_currency:currency,money_usd_to_cup:50,money_exchange_rate:920},100);
  assert.match(message,currency==='CUP'?/92,000\.00 CUP/:/50\.00 USD \+ 46,000\.00 CUP/);
  assert.doesNotMatch(message,/Origen|100\.00 USD/);
 }
});
test('invoice renders products without displaying zero cash',()=>{
 const Component=load('components/shipping/RemittanceDeliveryDetails.tsx',{'@/lib/shipping/remittance-delivery':delivery}).default;
 const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(Component,{value:{contains_money:false,money_amount:0,store_products:products}}));
 assert.match(html,/Caja de pollo/);assert.match(html,/25\.00/);assert.doesNotMatch(html,/Dinero a entregar/);
});
function renderShipmentForm(overrides = {}) {
 const empty=()=>null;
 const Component=load('components/admin/shipping/ShipmentForm.tsx',{
  '@/lib/shipping/operation-mode':modes,'@/lib/shipping/package-billing':billing,'@/lib/shipping/invoice-totals':totals,
  './RemittanceProductsEditor':{default:empty},'./PhysicalProductsEditor':{default:empty},'@/lib/shipping/remittance-delivery':delivery,
  '@/components/admin/shipping/ShipmentExtraFees':{default:empty},'@/lib/shipping/extra-fee-calculation':fees,
  '@/components/admin/shipping/PackageContentsEditor':{default:empty},'@/lib/shipping/package-label':load('lib/shipping/package-label.ts'),
  '@/lib/shipping/xpress-quote':load('lib/shipping/xpress-quote.ts',{'./product-weight':load('lib/shipping/product-weight.ts')}),
  '@/lib/shipping/weight-rate':load('lib/shipping/weight-rate.ts'),'@/components/admin/shipping/CustomerRecipientPicker':{default:()=>require('react').createElement('button',{type:'button'},'Nuevo cliente')},
  '@/lib/shipping/types':load('lib/shipping/types.ts'),
  '@/lib/shipping/customs-charges':load('lib/shipping/customs-charges.ts'),
  './CustomsCatalog':{default:empty},'./WfZasCustomsCatalog':{default:empty},'./PackagePiecesEditor':{default:empty},
  '@/lib/shipping/package-pieces':load('lib/shipping/package-pieces.ts',{'./package-label':load('lib/shipping/package-label.ts')}),
  '@/lib/luxury/folio-pricing':load('lib/luxury/folio-pricing.ts'),
 }).default;
 const props={storeId:'store',operationType:'products',allowRemittanceExtras:true,shipment:{store_products:products},drivers:[],settings:null,countries:[],provinces:[],municipalities:[],locations:[],serviceTypes:[],rates:[],extraFees:[],submitting:false,onSubmit:async()=>{}};
 return require('react-dom/server').renderToStaticMarkup(require('react').createElement(Component,{...props,...overrides}));
}
test('the form renders a products-only operation without forcing cash or parcel calculation',()=>{
 const html=renderShipmentForm();
 assert.match(html,/Productos de la tienda/);assert.doesNotMatch(html,/Cálculo del dinero|Cálculo del paquete|Monto enviado \(USD\)/);
});

test('a shipment without a required trip disables saving, while contact controls stay enabled',()=>{
 const page=fs.readFileSync('app/admin/(store)/shipping/new/page.tsx','utf8');
 assert.match(page,/<ShipmentForm saveBlocked=\{requiresTrip && !selectedTrip\}/);
 assert.doesNotMatch(page,/<fieldset disabled=\{requiresTrip && !selectedTrip\}/);
 const html=renderShipmentForm({shipment:undefined,operationType:'package',saveBlocked:true});
 assert.match(html,/<button type="button">Nuevo cliente<\/button>/);
 assert.match(html,/<button type="submit" disabled=""/);
 const ready=renderShipmentForm({shipment:undefined,operationType:'package',saveBlocked:false});
 assert.doesNotMatch(ready,/<button type="submit" disabled=""/);
});

const xpressDestination = {
 countries: [{ id: 'cu', code: 'CU', is_active: true }],
 provinces: [{ id: 'habana', country_id: 'cu', is_active: true }],
 municipalities: [{ id: 'playa', province_id: 'habana', is_active: true }],
};
const xpressShipment = { country_id: 'cu', province_id: 'habana', municipality_id: 'playa', weight_lb: 10 };

function xpressService(id, code, name, billing_mode = 'per_lb') {
 return { id, code: `xpress-${code}`, name, billing_mode, is_active: true };
}

function xpressRate(service_type_id, transport_mode, rate_per_lb, fixed_fee, scope = { scope_type: 'country' }) {
 return { service_type_id, transport_mode, rate_per_lb, fixed_fee, country_id: 'cu',
  minimum_weight_lb: 0, minimum_charge: 0, is_active: true, ...scope };
}

test('manual Xpress Express filters the service list and bills delivery once', () => {
 const rates = [xpressRate('fruit', 'express', 3.99, 0),
  xpressRate('fruit', 'express', 3.99, 15, { scope_type: 'municipality', municipality_id: 'playa' }),
  xpressRate('air', 'air', 2.75, 0)];
 const props = { ...xpressDestination, storeSlug: 'xpress', operationType: 'package', rates,
  shipment: { ...xpressShipment, service_type_id: 'fruit' },
  serviceTypes: [xpressService('fruit', 'frutas', 'Frutas frescas'), xpressService('air', 'carga', 'Carga aérea')],
 };
 const html = renderShipmentForm(props);
 assert.match(html, /Modalidad de envío/);
 assert.match(html, /Subtotal paquete<\/span><input[^>]+value="39\.90"/);
 assert.match(html, /Delivery por municipio \(USD\)<\/span><input[^>]+value="15\.00"/);
 assert.match(html, /<dt>Total<\/dt><dd>\$54\.90<\/dd>/);
 assert.equal((html.match(/value="air">Carga aérea<\/option>/g) || []).length, 1);
 assert.match(renderShipmentForm({ ...props, rates: [rates[0]] }), /Este destino no tiene tarifa de delivery/);
 assert.match(renderShipmentForm({ ...props, shipment: { ...props.shipment, municipality_id: null } }), /Selecciona la provincia y el municipio/);
 assert.doesNotMatch(renderShipmentForm({ ...props, storeSlug: 'another-store' }), /Modalidad de envío|Delivery por municipio/);
});

test('Xpress charges one provincial delivery for two boxes and preserves invoice units', () => {
 const html = renderShipmentForm({ ...xpressDestination, storeSlug: 'xpress', operationType: 'package',
  shipment: { ...xpressShipment, municipality_id: null, service_type_id: 'box', weight_lb: 0 },
  initialPackageQuantity: 2,
  serviceTypes: [xpressService('box', 'caja-121212', 'Caja 12×12×12', 'fixed'), xpressService('basics', 'basicos', 'Básicos')],
  rates: [xpressRate('box', 'sea', 0, 45), xpressRate('basics', 'sea', 1.49, 0),
   xpressRate('basics', 'sea', 1.49, 10, { scope_type: 'province', province_id: 'habana' })],
 });
 assert.match(html, /Tamaño de caja/);
 assert.match(html, /Cantidad de cajas<\/span><input[^>]+value="2"/);
 assert.doesNotMatch(html, /Peso \(lb/);
 assert.match(html, /Delivery por provincia \(USD\)<\/span><input[^>]+value="10\.00"/);
 assert.match(html, /<dt>Total<\/dt><dd>\$100\.00<\/dd>/);
 const item = billing.packageInvoiceUnits({ weight_lb: 0, rate_per_lb: 0, weight_subtotal: 90, package_quantity: 2 });
 assert.equal(item.quantity, 2);
 assert.equal(item.unit_price, 45);
});

test('Xpress uses provincial delivery for air cargo and municipal delivery for electronics', () => {
 const props = { ...xpressDestination, storeSlug: 'xpress', operationType: 'package',
  serviceTypes: [
   xpressService('air', 'carga', 'Carga aérea'),
   xpressService('tablet', 'tablets', 'Tablets', 'fixed'),
   xpressService('misc', 'miscelaneas', 'Misceláneas'),
  ],
  rates: [
   xpressRate('air', 'air', 2.75, 0),
   xpressRate('air', 'air', 2.75, 10, { scope_type: 'province', province_id: 'habana' }),
   xpressRate('tablet', 'express', 0, 50),
   xpressRate('misc', 'express', 5.99, 0),
   xpressRate('misc', 'express', 5.99, 15, { scope_type: 'municipality', municipality_id: 'playa' }),
  ],
 };
 const air = renderShipmentForm({ ...props, shipment: { ...xpressShipment, service_type_id: 'air', municipality_id: null } });
 assert.match(air, /<dt>Total<\/dt><dd>\$37\.50<\/dd>/);
 const electronics = renderShipmentForm({ ...props, shipment: { ...xpressShipment, service_type_id: 'tablet' }, initialPackageQuantity: 2 });
 assert.match(electronics, /Cantidad de unidades/);
 assert.match(electronics, /<dt>Total<\/dt><dd>\$115\.00<\/dd>/);
});

test('Xpress adds virtual products to the invoice alongside transport and delivery', () => {
 const props = { ...xpressDestination, storeSlug: 'xpress', operationType: 'package',
  shipment: { ...xpressShipment, service_type_id: 'air', store_products: [
   { product_id: 'oil', name: 'Aceite', quantity: 2, unit_price: 5 },
  ] },
  serviceTypes: [xpressService('air', 'carga', 'Carga aérea')],
  rates: [xpressRate('air', 'air', 2.75, 0),
   xpressRate('air', 'air', 2.75, 10, { scope_type: 'province', province_id: 'habana' })],
 };
 const html = renderShipmentForm(props);
 assert.match(html, /Contenido del paquete.*Productos de la tienda virtual/);
 assert.doesNotMatch(html, /Productos tienda física/);
 assert.match(html, /<dt>Total<\/dt><dd>\$47\.50<\/dd>/);
 assert.doesNotMatch(renderShipmentForm({ ...props, storeSlug: 'other', shipment: xpressShipment }), /Productos tienda física/);
});
