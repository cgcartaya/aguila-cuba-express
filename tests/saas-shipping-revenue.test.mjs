import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

function load(path, dependencies = {}) {
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, console, require: name => dependencies[name] ?? require(name) });
  return module.exports;
}

const migration = fs.readFileSync('supabase/migrations/20261203220000_saas_live_ops_and_revenue_insights.sql', 'utf8');

test('platform revenue has one SQL source that mirrors the invoice quote rules', () => {
  const accrual = migration.slice(migration.indexOf('create or replace function private.saas_month_accrual'), migration.indexOf('-- 3a.'));
  // Same rules as private.saas_billing_quote: NY month bounds, shipping-only stores, LYM confirmation date,
  // shipment-sourced orders excluded, settlement cutoff, and shipping charges at their historical price.
  for (const rule of [
    "at time zone 'America/New_York'",
    "subdomain in ('alvarez-travel', 'alvares-travel')",
    'coalesce(o.lym_confirmed_at, o.created_at)',
    'o.source_shipment_id is null',
    'platform_fee_settlements',
    'public.shipping_platform_charges',
  ]) assert.ok(accrual.includes(rule), `missing rule: ${rule}`);
  // Totals are aggregated in SQL, so the old 1000-row API page limit cannot truncate them.
  assert.match(accrual, /sum\(c\.amount\)/);
  // Dashboard, billing insights and metrics must all read it through the same RPC.
  for (const file of ['components/admin/saas/live/LiveOpsDashboard.tsx', 'components/admin/saas/BillingInsights.tsx', 'app/admin/(saas)/saas/metrics/page.tsx'])
    assert.match(fs.readFileSync(file, 'utf8'), /fetchRevenueOverview/);
  assert.equal(fs.existsSync('components/admin/saas/SaasPlatformRevenue.tsx'), false);
});

test('activity triggers never block the operation that fired them', () => {
  const triggers = [...migration.matchAll(/create or replace function private\.(trg_activity_\w+)\(\)[\s\S]*?end \$\$;/g)];
  assert.ok(triggers.length >= 7);
  for (const [body, name] of triggers) {
    assert.match(body, /exception when others then null;/, `${name} must swallow errors`);
    assert.match(body, /return null;\s*end \$\$;$/, `${name} must be an AFTER trigger returning null`);
  }
  assert.match(migration, /for select to authenticated[\s\S]*role = 'super_admin'/);
  assert.match(migration, /revoke all on function public\.saas_live_pulse\(uuid\) from public, anon, authenticated/);
});

test('insight helpers format deltas, months and relative times', () => {
  const { deltaPct, monthLabel, timeAgo } = load('lib/saas-insights/types.ts');
  assert.equal(deltaPct(15, 10), 50);
  assert.equal(deltaPct(5, 10), -50);
  assert.equal(deltaPct(3, 0), null);
  assert.equal(deltaPct(0, 0), 0);
  assert.equal(monthLabel('2026-12'), 'dic');
  assert.equal(monthLabel('2026-09', true), 'sept 26');
  const now = Date.parse('2026-12-03T18:00:00Z');
  assert.equal(timeAgo('2026-12-03T17:59:40Z', now), 'ahora');
  assert.equal(timeAgo('2026-12-03T17:30:00Z', now), 'hace 30 min');
  assert.equal(timeAgo('2026-12-01T18:00:00Z', now), 'hace 2 d');
  assert.equal(timeAgo(null, now), 'sin actividad');
});
