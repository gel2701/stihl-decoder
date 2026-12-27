#!/usr/bin/env node
/**
 * HANDLEIDINGEN-6 — reproducible read-only production measurement.
 *
 * Captures before/after production counts and verifies the new maintenance
 * buy routes:
 *  - production buyable snapshot totals and unique buyable parts;
 *  - the original 80 proven maintenance parts and the 88 extra maintenance
 *    catalog targets;
 *  - preservation of all existing buyable parts, delivery markets and
 *    marketplaces;
 *  - direct eBay buy links on part pages and affected model parts pages;
 *  - remaining NEEDS_EVIDENCE ledger count and baseline zero-buy/missing-DE gaps.
 *
 * Run before deploy with --no-html to write production_before.json, then after
 * deploy with --before output/handleidingen-6/production_before.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const BASE = (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const CAMPAIGN = '5339245312';
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const outPath = path.resolve(rootDir, argValue('out', 'output/handleidingen-6/production_measure.json'));
const beforePath = argValue('before', 'output/handleidingen-6/production_before.json');
const skipHtml = flag('no-html');
const concurrency = Math.max(1, Math.min(8, Number(argValue('concurrency', '5')) || 5));

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

const maintenance = readJson(path.join(rootDir, 'data/maintenance_commerce.json'));
const targetsDoc = readJson(path.join(rootDir, 'output/handleidingen-6/ebay/targets.json'), { targets: [] });
const targets = targetsDoc.targets || [];
const ledger = readJson(path.join(rootDir, 'data/affiliate/needs_evidence_candidates.json'), { items: {} });
const openLedgerCount = Object.values(ledger.items || {})
  .filter(item => String(item.recovery?.status || 'OPEN').toUpperCase() === 'OPEN').length;

const baseParts = new Set();
const baseModels = new Map();
for (const [slug, model] of Object.entries(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const part of item.parts || []) {
      const pn = norm(part.part_number);
      if (!pn) continue;
      baseParts.add(pn);
      if (!baseModels.has(pn)) baseModels.set(pn, new Set());
      baseModels.get(pn).add(slug);
    }
  }
}
const extraTargets = targets.filter(t => t.source === 'CATALOG_MAINTENANCE_SCALE');
const scopeParts = new Set([...baseParts, ...extraTargets.map(t => t.part_number)]);
const targetByPart = new Map(targets.map(t => [t.part_number, t]));

function summarizeSnapshot(snapshot) {
  const delivery = snapshot.delivery_markets_by_part || {};
  const marketsOf = (part) => (delivery[part] || []).map(m => String(m).toLowerCase());
  const baseRows = [...baseParts].sort().map(part => {
    const m = marketsOf(part);
    return { part_number: part, nl: m.includes('nl'), de: m.includes('de'), markets: m };
  });
  const baseSummary = {
    total: baseRows.length,
    nl: baseRows.filter(r => r.nl).length,
    de: baseRows.filter(r => r.de).length,
    both: baseRows.filter(r => r.nl && r.de).length,
    any: baseRows.filter(r => r.markets.length > 0).length,
    zero_buy: baseRows.filter(r => r.markets.length === 0).map(r => r.part_number),
    nl_only: baseRows.filter(r => r.nl && !r.de).map(r => r.part_number),
    de_only: baseRows.filter(r => !r.nl && r.de).map(r => r.part_number)
  };
  const scopeRows = [...scopeParts].sort().map(part => {
    const m = marketsOf(part);
    return { part_number: part, nl: m.includes('nl'), de: m.includes('de'), markets: m };
  });
  const scopeSummary = {
    total: scopeRows.length,
    nl: scopeRows.filter(r => r.nl).length,
    de: scopeRows.filter(r => r.de).length,
    both: scopeRows.filter(r => r.nl && r.de).length,
    any: scopeRows.filter(r => r.markets.length > 0).length,
    zero_buy: scopeRows.filter(r => r.markets.length === 0).map(r => r.part_number)
  };
  return {
    totals: {
      active_offers: Number(snapshot.active_offers_total ?? NaN),
      amazon: Number(snapshot.amazon_active_offers_count ?? NaN),
      ebay: Number(snapshot.ebay_active_offers_count ?? NaN),
      unique_buyable_parts: Number(snapshot.unique_parts_count ?? NaN),
      nl_unique_parts: Number(snapshot.nl_unique_parts_count ?? NaN),
      de_unique_parts: Number(snapshot.de_unique_parts_count ?? NaN),
      both_markets_parts: Number(snapshot.both_markets_parts_count ?? NaN),
      nl_only_parts: Number(snapshot.nl_only_parts_count ?? NaN),
      de_only_parts: Number(snapshot.de_only_parts_count ?? NaN)
    },
    base80: baseSummary,
    scope: scopeSummary,
    generated_at: snapshot.generatedAt || null,
    snapshot_state: {
      buyable_part_numbers: snapshot.buyable_part_numbers || [],
      delivery_markets_by_part: snapshot.delivery_markets_by_part || {},
      marketplace_by_part: snapshot.marketplace_by_part || {}
    }
  };
}

async function fetchText(route) {
  const res = await fetch(`${BASE}${route}`, {
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'STIHLDecoder-readonly-handleidingen6-measure/1.0' }
  });
  return { route, status: res.status, text: await res.text() };
}
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

const decodeHref = (value) => value
  .replace(/&amp;/g, '&')
  .replace(/&#38;/g, '&')
  .replace(/&#x26;/gi, '&');

function directOffersInHtml(html, part, allowedHosts) {
  const partAttr = new RegExp(`data-part-number=["']${part}["']`);
  const direct = [];
  for (const match of html.matchAll(/<a\b[^>]*>/g)) {
    const tag = match[0];
    if (!partAttr.test(tag)) continue;
    const hrefRaw = (tag.match(/href=["']([^"']+)["']/) || [])[1] || '';
    const href = decodeHref(hrefRaw);
    try {
      const url = new URL(href);
      if (allowedHosts.some(host => url.hostname.replace(/^www\./, '').toLowerCase() === host)
        && url.pathname.startsWith('/itm/')
        && url.searchParams.get('campid') === CAMPAIGN) {
        direct.push({ host: url.hostname.replace(/^www\./, '').toLowerCase(), item_id: url.pathname.split('/')[2] || null });
      }
    } catch { /* ignore malformed */ }
  }
  return direct;
}

function deArticleState(html, part) {
  const articles = [...html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)].map(m => m[0]);
  const article = articles.find(a => new RegExp(`data-de-part=["']${part}["']`).test(a));
  if (!article) return { present: false, direct: false, offers: [] };
  const direct = /data-de-has-direct-offer=["']true["']/.test(article);
  const offers = directOffersInHtml(article, part, ['ebay.de']);
  return { present: true, direct, offers };
}

const versionRes = await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(20000) });
if (!versionRes.ok) throw new Error(`version HTTP ${versionRes.status}`);
const version = await versionRes.json();
const snapshotRes = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
if (!snapshotRes.ok) throw new Error(`buyable snapshot HTTP ${snapshotRes.status}`);
const snapshot = await snapshotRes.json();
const summary = summarizeSnapshot(snapshot);

const beforeDoc = beforePath ? readJson(path.resolve(rootDir, beforePath)) : null;
let comparison = null;
if (beforeDoc?.snapshot_state) {
  const beforeState = beforeDoc.snapshot_state;
  const beforeDelivery = beforeState.delivery_markets_by_part || {};
  const beforeMarkets = beforeState.marketplace_by_part || {};
  const afterDelivery = summary.snapshot_state.delivery_markets_by_part || {};
  const afterMarkets = summary.snapshot_state.marketplace_by_part || {};
  const beforeBuyable = new Set(beforeState.buyable_part_numbers || []);
  const afterBuyable = new Set(summary.snapshot_state.buyable_part_numbers || []);
  const lostBuyable = [...beforeBuyable].filter(p => !afterBuyable.has(p));
  const lostDelivery = [];
  const lostMarketplace = [];
  for (const [part, markets] of Object.entries(beforeDelivery)) {
    const now = new Set((afterDelivery[part] || []).map(m => String(m).toLowerCase()));
    for (const market of markets.map(m => String(m).toLowerCase())) {
      if (!now.has(market)) lostDelivery.push(`${part}:${market}`);
    }
  }
  for (const [part, markets] of Object.entries(beforeMarkets)) {
    const now = new Set((afterMarkets[part] || []).map(m => String(m).toLowerCase()));
    for (const market of markets.map(m => String(m).toLowerCase())) {
      if (!now.has(market)) lostMarketplace.push(`${part}:${market}`);
    }
  }
  const scopeGains = [];
  for (const part of scopeParts) {
    const b = (beforeDelivery[part] || []).map(m => String(m).toLowerCase());
    const a = (afterDelivery[part] || []).map(m => String(m).toLowerCase());
    if (b.length === 0 && a.length > 0) scopeGains.push({ part_number: part, type: 'NEW_BUYABLE', before: b, after: a });
    else if (a.includes('de') && !b.includes('de')) scopeGains.push({ part_number: part, type: 'NEW_DE_ROUTE', before: b, after: a });
    else if (a.includes('nl') && !b.includes('nl')) scopeGains.push({ part_number: part, type: 'NEW_NL_ROUTE', before: b, after: a });
  }
  const importedReceipt = readJson(path.join(rootDir, 'output/handleidingen-6/ebay/ebay_import_receipt.json'), { imported: [] });
  const importedKeys = new Set((importedReceipt.imported || []).map(x => `${x.part_number}|${x.marketplace}|${x.item_id}`));
  const archive = readJson(path.join(rootDir, 'data/affiliate/ebay_offers.json'), { offers: [] });
  const importedRows = (archive.offers || []).filter(o => importedKeys.has(`${o.part_number}|${o.marketplace}|${o.item_id}`));
  const newRouteParts = [...new Set(importedRows.map(o => o.part_number))].sort();
  comparison = {
    before_production: { commit: beforeDoc.production?.commit || null, measured_at: beforeDoc.measured_at || null },
    after_production: { commit: version.commit || null, deployed_at: version.deployed_at || null },
    totals_delta: Object.fromEntries(Object.keys(summary.totals).map(key => [key, summary.totals[key] - beforeDoc.totals[key]])),
    base80_preserved: JSON.stringify({ ...beforeDoc.base80, zero_buy: undefined, nl_only: undefined, de_only: undefined })
      === JSON.stringify({ ...summary.base80, zero_buy: undefined, nl_only: undefined, de_only: undefined }),
    lost_buyable_parts: lostBuyable,
    lost_delivery_markets: lostDelivery,
    lost_marketplaces: lostMarketplace,
    scope_gains: scopeGains,
    new_buyable_parts: scopeGains.filter(g => g.type === 'NEW_BUYABLE').map(g => g.part_number),
    new_de_route_parts: scopeGains.filter(g => g.type === 'NEW_DE_ROUTE' || g.type === 'NEW_BUYABLE').filter(g => g.after.includes('de')).map(g => g.part_number),
    new_nl_route_parts: scopeGains.filter(g => g.type === 'NEW_NL_ROUTE' || g.type === 'NEW_BUYABLE').filter(g => g.after.includes('nl')).map(g => g.part_number),
    imported_rows: importedRows.length,
    imported_parts: newRouteParts.length,
    imported_offer_markets: {
      nl: importedRows.filter(o => o.ships_to_nl === true).length,
      de: importedRows.filter(o => o.ships_to_de === true).length
    },
    unresolved_baseline: {
      zero_buy: summary.base80.zero_buy,
      missing_de_30030006817: !(summary.snapshot_state.delivery_markets_by_part?.['30030006817'] || []).includes('de')
    },
    remaining_needs_evidence: {
      open_ledger_items: openLedgerCount,
      open_ledger_parts: new Set(Object.values(ledger.items || {})
        .filter(item => String(item.recovery?.status || 'OPEN').toUpperCase() === 'OPEN')
        .map(item => norm(item.part_number)).filter(Boolean)).size
    }
  };

  // Verify every new imported route is present in production and renders a
  // direct eBay link on the relevant part page. Then verify new first / DE buy
  // links on the affected model parts pages.
  if (!skipHtml) {
    const routeChecks = [];
    for (const row of importedRows) {
      const part = row.part_number;
      const delivery = new Set((summary.snapshot_state.delivery_markets_by_part?.[part] || []).map(m => String(m).toLowerCase()));
      const marketplaces = new Set((summary.snapshot_state.marketplace_by_part?.[part] || []).map(m => String(m).toLowerCase()));
      const listingMarketplace = String(row.marketplace || '').toLowerCase().replace(/^ebay_/, 'ebay.');
      const expected = [];
      if (row.ships_to_nl === true) expected.push({ market: 'nl', hosts: ['ebay.nl', 'ebay.de'], marketplace: listingMarketplace, route: `/onderdeelnummer/${part}/` });
      if (row.ships_to_de === true) expected.push({ market: 'de', hosts: ['ebay.de'], marketplace: listingMarketplace, route: `/de/ersatzteil/${part}/` });
      for (const exp of expected) {
        const page = await fetchText(exp.route);
        const offers = page.status === 200 ? directOffersInHtml(page.text, part, exp.hosts) : [];
        routeChecks.push({
          part_number: part,
          item_id: row.item_id,
          marketplace: row.marketplace,
          expected_market: exp.market,
          production_delivery: delivery.has(exp.market),
          production_marketplace: marketplaces.has(exp.marketplace),
          part_page_route: exp.route,
          part_page_status: page.status,
          part_page_direct_links: offers
        });
      }
    }
    const routePassed = (c) => c.production_delivery && c.production_marketplace
      && c.part_page_status === 200 && c.part_page_direct_links.length > 0;
    const partPageChecks = {
      total: routeChecks.length,
      passed: routeChecks.filter(routePassed).length,
      failed: routeChecks.filter(c => !routePassed(c)),
      offers_total: importedRows.length,
      offers_visible: importedRows.filter(row => {
        const numeric = String(row.item_id).split('|')[1];
        return routeChecks.some(c => c.item_id === row.item_id && c.part_number === row.part_number
          && c.part_page_direct_links.some(o => o.item_id === numeric));
      }).length,
      offers_missing: importedRows.filter(row => {
        const numeric = String(row.item_id).split('|')[1];
        return !routeChecks.some(c => c.item_id === row.item_id && c.part_number === row.part_number
          && c.part_page_direct_links.some(o => o.item_id === numeric));
      }).map(row => row.item_id)
    };

    // Resolve fitment model ids to public model parts page routes.
    const db = new DatabaseSync(path.join(rootDir, 'data/stihl_database.db'), { readOnly: true });
    const models = db.prepare('SELECT id, slug, model_name, category_slug FROM models').all();
    const bySlug = new Map(models.map(m => [m.slug, m]));
    const byIdSuffix = new Map(models.map(m => [String(m.id).replace(/^stihl_/, ''), m]));
    const fitments = new Map();
    for (const part of newRouteParts) {
      const rows = db.prepare('SELECT DISTINCT canonical_model_id FROM model_part_fitments WHERE part_number = ?').all(part);
      const resolved = [];
      for (const row of rows) {
        const cid = row.canonical_model_id;
        const m = bySlug.get(String(cid).replace(/_/g, '-')) || byIdSuffix.get(String(cid));
        if (m) resolved.push(m);
      }
      fitments.set(part, [...new Map(resolved.map(m => [m.slug, m])).values()]);
    }
    db.close();

    const beforeDelivery = beforeState.delivery_markets_by_part || {};
    const pageCache = new Map();
    const getCached = async (route) => {
      if (!pageCache.has(route)) pageCache.set(route, await fetchText(route));
      return pageCache.get(route);
    };
    const newBuyable = new Set(comparison.new_buyable_parts);
    const modelLinkChecks = [];
    for (const part of newRouteParts) {
      const before = (beforeDelivery[part] || []).map(m => String(m).toLowerCase());
      const after = (summary.snapshot_state.delivery_markets_by_part?.[part] || []).map(m => String(m).toLowerCase());
      const modelsForPart = fitments.get(part) || [];
      for (const model of modelsForPart) {
        const nlRoute = `/${model.category_slug}/${model.slug}/onderdelen/`;
        const deRoute = `/de/${model.category_slug}/${model.slug}/ersatzteile/`;
        if (after.includes('nl') && (!before.includes('nl') || newBuyable.has(part))) {
          const page = await getCached(nlRoute);
          const offers = page.status === 200 ? directOffersInHtml(page.text, part, ['ebay.nl']) : [];
          const present = page.status === 200 && page.text.includes(`data-part-number="${part}"`);
          modelLinkChecks.push({
            part_number: part, route: nlRoute, lang: 'nl', kind: newBuyable.has(part) ? 'FIRST_BUY_LINK' : 'NEW_MARKET_LINK',
            model: model.model_name, status: page.status, part_present: present, direct_offers: offers
          });
        }
        if (after.includes('de') && !before.includes('de')) {
          const page = await getCached(deRoute);
          const state = page.status === 200 ? deArticleState(page.text, part) : { present: false, direct: false, offers: [] };
          modelLinkChecks.push({
            part_number: part, route: deRoute, lang: 'de', kind: newBuyable.has(part) ? 'FIRST_BUY_LINK' : 'NEW_DE_LINK',
            model: model.model_name, status: page.status, part_present: state.present, direct_offers: state.offers,
            de_has_direct_offer: state.direct
          });
        }
      }
    }
    const passedModelCheck = (c) => c.status === 200 && c.part_present && (c.lang === 'de' ? c.de_has_direct_offer === true : c.direct_offers.length > 0);
    const modelCheckState = (c) => {
      if (c.status !== 200) return 'failed';
      if (!c.part_present) return 'not_listed';
      return passedModelCheck(c) ? 'passed' : 'failed';
    };
    const passedModelChecks = modelLinkChecks.filter(c => modelCheckState(c) === 'passed');
    const failedModelChecks = modelLinkChecks.filter(c => modelCheckState(c) === 'failed');
    const notListedModelChecks = modelLinkChecks.filter(c => modelCheckState(c) === 'not_listed');
    comparison.part_pages = {
      scope: 'Every newly imported offer market checked on its NL/DE part detail page (HTTP + production delivery/marketplace + direct eBay link + campid); every imported item also checked on at least one delivered part page.',
      ...partPageChecks,
      checks: routeChecks
    };
    comparison.model_pages = {
      scope: 'Affected public model parts pages: first buy links for new buyable parts and new DE buy links for NL-only parts. Fitment-model pairs absent from the existing documentation-driven model parts list are reported separately as not_listed_on_model_page (no UI list changes were made).',
      total_checks: modelLinkChecks.length,
      passed: passedModelChecks.length,
      failed: failedModelChecks,
      not_listed_on_model_page: notListedModelChecks,
      first_buy_links: passedModelChecks.filter(c => c.kind === 'FIRST_BUY_LINK').length,
      new_de_links: passedModelChecks.filter(c => c.kind === 'NEW_DE_LINK').length,
      checks: modelLinkChecks
    };
  }
}

const output = {
  schema_version: 'handleidingen-6-production-measure-v1',
  measured_at: new Date().toISOString(),
  base_url: BASE,
  production: {
    commit: version.commit || null,
    deployed_at: version.deployed_at || null,
    environment: version.environment || null,
    database: version.database || null
  },
  targets_generated_at: targetsDoc.generated_at || null,
  ...summary,
  comparison
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify({
  out: path.relative(rootDir, outPath),
  production: output.production,
  totals: output.totals,
  base80: output.base80,
  scope: output.scope,
  comparison: comparison ? {
    totals_delta: comparison.totals_delta,
    base80_preserved: comparison.base80_preserved,
    lost_buyable_parts: comparison.lost_buyable_parts.length,
    lost_delivery_markets: comparison.lost_delivery_markets.length,
    lost_marketplaces: comparison.lost_marketplaces.length,
    new_buyable_parts: comparison.new_buyable_parts,
    new_de_route_parts: comparison.new_de_route_parts.length,
    new_nl_route_parts: comparison.new_nl_route_parts.length,
    imported_rows: comparison.imported_rows,
    imported_parts: comparison.imported_parts,
    unresolved_baseline: comparison.unresolved_baseline,
    remaining_needs_evidence: comparison.remaining_needs_evidence,
    part_pages: comparison.part_pages ? { total: comparison.part_pages.total, passed: comparison.part_pages.passed, failed: comparison.part_pages.failed.length, offers_visible: comparison.part_pages.offers_visible, offers_total: comparison.part_pages.offers_total, offers_missing: comparison.part_pages.offers_missing.length } : null,
    model_pages: comparison.model_pages ? {
      total_checks: comparison.model_pages.total_checks,
      passed: comparison.model_pages.passed,
      failed: comparison.model_pages.failed.length,
      not_listed_on_model_page: comparison.model_pages.not_listed_on_model_page.length,
      first_buy_links: comparison.model_pages.first_buy_links,
      new_de_links: comparison.model_pages.new_de_links
    } : null
  } : null
}, null, 2));
if (comparison && comparison.part_pages && comparison.part_pages.failed.length > 0) process.exitCode = 1;
if (comparison && comparison.part_pages && comparison.part_pages.offers_missing.length > 0) process.exitCode = 1;
if (comparison && comparison.model_pages && comparison.model_pages.failed.length > 0) process.exitCode = 1;
