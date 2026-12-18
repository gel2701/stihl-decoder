#!/usr/bin/env node
/**
 * scripts/phase126_verify_production.mjs
 *
 * Phase 126 — post-deploy production verification.
 *
 * With zero new offers, verifies:
 *  - production version and buyable snapshot still match the measured baseline;
 *  - all earlier imported ACTIVE offers (251) are retained in archive and
 *    production snapshot for their confirmed delivery countries;
 *  - all 162 blocked P1 parts still have a live NL page (HTTP 200, part number)
 *    and their DE page has no direct eBay DE buy link and no DE delivery badge;
 *  - archive has no duplicate ACTIVE keys and Amazon stays 3,600 / 2,180.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore, loadEbayStoreSummary, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const BASE = 'https://www.stihldecoder.nl';
const CAMPAIGN = '5339245312';
const outDir = path.join(projectRoot, 'output', 'phase126');
const liveDir = path.join(outDir, 'live');

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const baseline = readJson(path.join(outDir, 'coverage_baseline.json'));
const checkpointIndex = readJson(path.join(outDir, 'checkpoint_index.json'));
const results = readJson(path.join(outDir, 'phase126_results.json'));
if (!baseline || !checkpointIndex || !results) throw new Error('Phase 126 preflight artifacts missing.');
const openParts = checkpointIndex.open_parts || [];

const fetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.json();
};
const fetchText = async (url) => {
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(25000) });
    const text = await response.text();
    return { ok: response.ok, status: response.status, text, error: null };
  } catch (error) {
    return { ok: false, status: null, text: '', error: error.message };
  }
};

const version = await fetchJson(`${BASE}/api/version`);
const snapshot = await fetchJson(`${BASE}/api/database-monitor/buyable-parts.json`);
const coveragePublic = await fetchJson(`${BASE}/api/database-monitor/coverage.json`);
writeJson(path.join(liveDir, 'version_after.json'), version);
writeJson(path.join(liveDir, 'buyable_after.json'), snapshot);
writeJson(path.join(liveDir, 'coverage_after_public.json'), coveragePublic);

const deliveryMarkets = snapshot.delivery_markets_by_part || {};
const nlSet = new Set();
const deSet = new Set();
for (const [part, markets] of Object.entries(deliveryMarkets)) {
  const key = norm(part);
  const set = new Set((Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()));
  if (set.has('nl')) nlSet.add(key);
  if (set.has('de')) deSet.add(key);
}
const strictAfter = {
  nl_total: nlSet.size,
  de_total: deSet.size,
  combined_total: new Set([...nlSet, ...deSet]).size,
  both_count: [...nlSet].filter(part => deSet.has(part)).length,
  nl_only_count: [...nlSet].filter(part => !deSet.has(part)).length,
  de_only_count: [...deSet].filter(part => !nlSet.has(part)).length,
  neither_count: Math.max(0, (baseline.canonical_parts || 18480) - new Set([...nlSet, ...deSet]).size)
};
const baselineStrict = baseline.strict_measured;
const delta = {
  nl_total: strictAfter.nl_total - baselineStrict.nl_total,
  de_total: strictAfter.de_total - baselineStrict.de_total,
  combined_total: strictAfter.combined_total - baselineStrict.combined_total,
  both_count: strictAfter.both_count - baselineStrict.both_count,
  nl_only_count: strictAfter.nl_only_count - baselineStrict.nl_only_count,
  de_only_count: strictAfter.de_only_count - baselineStrict.de_only_count,
  neither_count: strictAfter.neither_count - baselineStrict.neither_count
};
const snapshotMetrics = {
  unique_parts_count: snapshot.unique_parts_count ?? null,
  nl_unique_parts_count: snapshot.nl_unique_parts_count ?? null,
  de_unique_parts_count: snapshot.de_unique_parts_count ?? null,
  both_markets_parts_count: snapshot.both_markets_parts_count ?? null,
  nl_only_parts_count: snapshot.nl_only_parts_count ?? null,
  de_only_parts_count: snapshot.de_only_parts_count ?? null,
  ebay_active_offers_count: snapshot.ebay_active_offers_count ?? null,
  ebay_active_parts_count: snapshot.ebay_active_parts_count ?? null,
  amazon_active_offers_count: snapshot.amazon_active_offers_count ?? null,
  amazon_active_parts_count: snapshot.amazon_active_parts_count ?? null,
  active_offers_total: snapshot.active_offers_total ?? null
};
const coverageRetained = {
  baseline_nl: baselineStrict.nl_total,
  baseline_de: baselineStrict.de_total,
  baseline_combined: baselineStrict.combined_total,
  after_nl: strictAfter.nl_total,
  after_de: strictAfter.de_total,
  after_combined: strictAfter.combined_total,
  no_nl_loss: strictAfter.nl_total >= baselineStrict.nl_total,
  no_de_loss: strictAfter.de_total >= baselineStrict.de_total,
  no_combined_loss: strictAfter.combined_total >= baselineStrict.combined_total
};
const coverageAfter = {
  schema_version: 'phase126-coverage-after-v1',
  phase: '126',
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  production_commit: version.commit || null,
  source: 'production_snapshot',
  baseline_strict: baselineStrict,
  strict_measured: strictAfter,
  delta,
  snapshot_metrics: snapshotMetrics,
  first_buy_opportunities: {
    nl: 0,
    de: 0,
    combined: 0,
    extra_active_on_buyable_parts: 0,
    new_unique_ebay_parts: 0
  },
  amazon_unchanged: snapshot.amazon_active_offers_count === baseline.snapshot_metrics.amazon_active_offers_count
    && snapshot.amazon_active_parts_count === baseline.snapshot_metrics.amazon_active_parts_count,
  coverage_retained: coverageRetained
};
writeJson(path.join(liveDir, 'coverage_after.json'), coverageAfter);

// Retention of all earlier imported ACTIVE offers. First check the committed
// archive, then the live production snapshot for confirmed delivery countries.
const archivePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
const archive = loadEbayOfferStore(archivePath);
const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: false });
const archiveByKey = new Map((archive.offers || []).map(offer => [ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number), offer]));
const archiveKeys = new Set((archive.offers || []).map(offer => ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number)));
const receiptSources = [
  { label: 'phase123', path: 'output/phase123/ebay_import_receipt.json' },
  { label: 'phase124_offline', path: 'output/phase124/ebay_import_receipt.json' },
  { label: 'phase124_live', path: 'output/phase124/live/ebay_import_receipt.json' },
  { label: 'phase125_live', path: 'output/phase125/live/ebay_import_receipt.json' }
];
const buyableSet = new Set((snapshot.buyable_part_numbers || []).map(norm));
const retentionChecks = [];
for (const source of receiptSources) {
  const prior = readJson(path.join(projectRoot, source.path), { imported: [] });
  for (const row of prior.imported || []) {
    const part = norm(row.part_number);
    const marketplace = String(row.marketplace || '').toUpperCase();
    const record = archiveByKey.get(ebayOfferKey(row.item_id, marketplace, part)) || {};
    const countries = (deliveryMarkets[part] || []).map(value => String(value).toLowerCase());
    const expectsNl = record.ships_to_nl === true;
    const expectsDe = record.ships_to_de === true
      && record.shipping_evidence_de?.confirmed === true
      && Boolean(record.affiliate_url_de);
    const pass = Boolean(record && record.status === 'ACTIVE')
      && buyableSet.has(part)
      && (!expectsNl || countries.includes('nl'))
      && (!expectsDe || countries.includes('de'));
    retentionChecks.push({
      source: source.label,
      part_number: part,
      marketplace,
      item_id: row.item_id,
      archive_active: Boolean(record && record.status === 'ACTIVE'),
      prod_buyable: buyableSet.has(part),
      expects_nl: expectsNl,
      expects_de: expectsDe,
      prod_delivery_countries: countries,
      status: pass ? 'PASS' : 'FAIL'
    });
  }
}
const retentionPassed = retentionChecks.filter(row => row.status === 'PASS').length;

const directEbayLinks = (html) => {
  const links = [];
  for (const match of html.matchAll(/<a\b[^>]*>/g)) {
    const tag = match[0];
    if (!/data-provider="ebay"/i.test(tag)) continue;
    if (/data-offer-type="SEARCH_LINK"/i.test(tag)) continue;
    const href = (tag.match(/href="([^"]+)"/i) || [])[1] || '';
    if (!/https:\/\/www\.ebay\.(?:nl|de)\/itm\/\d+/i.test(href)) continue;
    links.push({ href, offer_type: (tag.match(/data-offer-type="([^"]+)"/i) || [])[1] || '', offer_id: (tag.match(/data-offer-id="([^"]*)"/i) || [])[1] || '' });
  }
  return links;
};

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const pageChecks = await mapLimit(openParts, 8, async (part) => {
  const nlUrl = `${BASE}/onderdeelnummer/${part}/`;
  const deUrl = `${BASE}/de/ersatzteil/${part}/`;
  const [nl, de] = await Promise.all([fetchText(nlUrl), fetchText(deUrl)]);
  const deLinks = directEbayLinks(de.text);
  const nlLinks = directEbayLinks(nl.text);
  const nlCheck = {
    url: nlUrl,
    http_status: nl.status,
    ok: nl.ok,
    part_number_present: nl.text.includes(part),
    direct_ebay_offer_count: nlLinks.length,
    error: nl.error || null
  };
  const deCheck = {
    url: deUrl,
    http_status: de.status,
    ok: de.ok,
    part_number_present: de.text.includes(part),
    direct_ebay_offer_count: deLinks.length,
    direct_ebay_offers: deLinks,
    confirmed_de_delivery_badge_visible: de.text.includes('Lieferung nach Deutschland bestätigt'),
    campaign_param_present: de.text.includes(`campid=${CAMPAIGN}`),
    error: de.error || null
  };
  const nlPass = nlCheck.http_status === 200 && nlCheck.part_number_present;
  const dePass = deCheck.http_status === 200
    && deCheck.part_number_present
    && deCheck.direct_ebay_offer_count === 0
    && deCheck.confirmed_de_delivery_badge_visible === false;
  return {
    part_number: part,
    nl: nlCheck,
    de: deCheck,
    nl_status: nlPass ? 'PASS' : 'FAIL',
    de_status: dePass ? 'PASS' : 'FAIL',
    status: nlPass && dePass ? 'PASS' : 'FAIL',
    checked_at: new Date().toISOString()
  };
});
const nlPagesPassed = pageChecks.filter(row => row.nl_status === 'PASS').length;
const dePagesPassed = pageChecks.filter(row => row.de_status === 'PASS').length;
const pageChecksPassed = pageChecks.filter(row => row.status === 'PASS').length;

const archiveIntegrity = {
  active: archiveSummary.active,
  active_parts: archiveSummary.activeParts.size,
  active_before: baseline.archive_active ?? 11379,
  active_parts_before: baseline.archive_active_parts ?? 4336,
  unchanged: archiveSummary.active === (baseline.archive_active ?? 11379)
    && archiveSummary.activeParts.size === (baseline.archive_active_parts ?? 4336),
  duplicate_composite_keys: (archive.offers || []).length - archiveKeys.size,
  no_duplicate_active_records: (archive.offers || []).length === archiveKeys.size
};

const productionChecks = {
  schema_version: 'phase126-production-checks-v1',
  phase: '126',
  generated_at: new Date().toISOString(),
  production_commit: version.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  new_offers_checked: 0,
  new_nl_pages_checked: 0,
  new_de_pages_checked: 0,
  open_checkpoint_pages: {
    parts_checked: pageChecks.length,
    nl_pages_checked: pageChecks.length,
    de_pages_checked: pageChecks.length,
    nl_passed: nlPagesPassed,
    de_passed: dePagesPassed,
    passed: pageChecksPassed,
    failed: pageChecks.length - pageChecksPassed,
    checks: pageChecks
  },
  retention: {
    checked: retentionChecks.length,
    passed: retentionPassed,
    failed: retentionChecks.length - retentionPassed,
    checks: retentionChecks
  },
  archive_integrity: archiveIntegrity,
  snapshot: snapshotMetrics,
  strict_coverage_after: strictAfter,
  coverage_retained: coverageRetained,
  amazon_unchanged: coverageAfter.amazon_unchanged,
  coverage_ok: coverageRetained.no_nl_loss && coverageRetained.no_de_loss && coverageRetained.no_combined_loss
};
writeJson(path.join(liveDir, 'production_checks.json'), productionChecks);

// Update machine-readable results with production verification.
results.generated_at = new Date().toISOString();
results.production_commit_verified = version.commit || null;
results.coverage_after = {
  source: 'production_snapshot',
  snapshot_generated_at: snapshot.generatedAt || null,
  production_commit: version.commit || null,
  strict_measured: strictAfter,
  snapshot_metrics: snapshotMetrics,
  delta,
  first_buy_opportunities: coverageAfter.first_buy_opportunities,
  coverage_retained: coverageRetained,
  amazon_unchanged: coverageAfter.amazon_unchanged
};
results.production_verification = {
  production_commit: version.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  new_offers_checked: 0,
  open_checkpoint_parts_checked: pageChecks.length,
  nl_pages_checked: pageChecks.length,
  de_pages_checked: pageChecks.length,
  pages_passed: pageChecksPassed,
  pages_failed: pageChecks.length - pageChecksPassed,
  retention_checked: retentionChecks.length,
  retention_passed: retentionPassed,
  retention_failed: retentionChecks.length - retentionPassed,
  archive_integrity: archiveIntegrity,
  amazon_unchanged: coverageAfter.amazon_unchanged,
  snapshot: snapshotMetrics,
  strict_coverage_after: strictAfter,
  coverage_retained: coverageRetained,
  artifact: 'output/phase126/live/production_checks.json'
};
writeJson(path.join(outDir, 'phase126_results.json'), results);

console.log(JSON.stringify({
  production_commit: version.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  new_offers_checked: 0,
  open_checkpoint_pages_checked: pageChecks.length,
  nl_pages_passed: nlPagesPassed,
  de_pages_passed: dePagesPassed,
  pages_passed: pageChecksPassed,
  pages_failed: pageChecks.length - pageChecksPassed,
  retention_checked: retentionChecks.length,
  retention_passed: retentionPassed,
  retention_failed: retentionChecks.length - retentionPassed,
  archive_integrity: archiveIntegrity,
  strict_coverage_after: strictAfter,
  delta,
  coverage_retained: coverageRetained,
  amazon_unchanged: coverageAfter.amazon_unchanged,
  snapshot: snapshotMetrics
}, null, 2));

const allPassed = pageChecks.length - pageChecksPassed === 0
  && retentionChecks.length - retentionPassed === 0
  && coverageRetained.no_nl_loss
  && coverageRetained.no_de_loss
  && coverageRetained.no_combined_loss
  && archiveIntegrity.no_duplicate_active_records
  && coverageAfter.amazon_unchanged;
if (!allPassed) process.exitCode = 1;
