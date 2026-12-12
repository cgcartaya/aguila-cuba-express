import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const exports = {};
  const js = ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  vm.runInNewContext(js, {
    exports,
    require: (name) => mocks[name] || require(name),
  });
  return exports;
}
const features = load("lib/config/features.ts");
const { OrderSummary } = load("components/checkout/OrderSummary.tsx", {
  "@/lib/config/features": features,
  "@/lib/shipping/xpress-checkout": load("lib/shipping/xpress-checkout.ts"),
  "@/components/checkout/DiscountCouponBox": { DiscountCouponBox: () => null },
  "@/components/checkout/ZelleIcon": { default: () => null },
  "@/components/tienda/Price": { default: ({ usd }) => usd.toFixed(2) },
  "@/contexts/CurrencyContext": { useCurrency: () => ({ currency: "USD" }) },
});
test("card-only summary shows the gross total after discount and no transfer fallback", () => {
  const render = (overrides) =>
    renderToStaticMarkup(
      createElement(OrderSummary, {
        cart: [],
        totals: { subtotal: 90, shippingCost: 10, finalTotal: 100 },
        appliedDiscount: { discountAmount: 1.99 },
        managementFee: 1.99,
        cardOnly: true,
        payWith: "card",
        cardPaymentAvailable: true,
        cardSurchargeRate: 0.03,
        canCheckout: true,
        ...overrides,
      }),
    );
  const trial = render({
    totals: { subtotal: 0.05, shippingCost: 0, finalTotal: 0.05 },
    managementFee: 0, cardSurchargeRate: 0, appliedDiscount: null,
  });
  assert.match(trial, /0\.05 USD/);
  assert.doesNotMatch(trial, /Handling Fee|Credit Card Fee|Zelle|3 %/);
  const html = render({});
  assert.match(html, /Online Order Handling Fee/);
  assert.match(html, /Credit Card Fee/);
  assert.match(html, /103\.09 USD/);
  assert.doesNotMatch(html, /Zelle/);
  assert.match(
    render({ cardPaymentAvailable: false }),
    /disabled=""[^>]*>Pago con tarjeta no disponible/,
  );
  assert.match(
    render({ cardOnly: false, managementFee: 0, cardSurchargeRate: 0.025 }),
    /Zelle/,
  );
});
test("a rounded 3% deduction from the gross amount restores the base to the cent", () => {
  for (let base = 199; base <= 100000; base++) {
    const gross = base + features.corralCardFeeCents(base);
    assert.equal(gross - Math.round((gross * 3) / 100), base);
  }
});
