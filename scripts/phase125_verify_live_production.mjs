#!/usr/bin/env node
/**
 * scripts/phase125_verify_live_production.mjs
 *
 * Phase 125 — post-deploy production verification of the Wave 5 offers.
 * For every imported ACTIVE offer and every existing ACTIVE listing that gained
 * its second-country delivery proof:
 *  - checks the public buyable snapshot and coverage for NL and DE separately;
 *  - checks the actual NL page (HTTP 200, item id, campaign, direct NL buy link
 *    only when NL delivery is confirmed, badge only with confirmed NL proof);
 *  - checks the actual DE page (NL-only offers never become a direct DE link or
 *    DE badge; DE links carry the German campaign URL);
 *  - checks retention of all earlier Phase 123 and Phase 124 imported offers.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const liveDir = path.join(projectRoot, 'output', 'phase125', 'live');
const baseDir = path.join(projectRoot, 'output', 'phase125');
const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';

const receipt = readJson(path.join(liveDir, 'ebay_import_receipt.json'));
const archivePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
const archive = loadEbayOfferStore(archivePath);
const archiveByKey = new Map((archive.offers || []).map(offer => [
  ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number),
  offer
]));

const targetRows = [];
const seenTargets = new Set();
const addTarget = (row, sourceKind) => {
  const part = norm(row.part_number);
  const marketplace = String(row.marketplace || '').toUpperCase();
  const key = `${part}|${marketplace}|${row.item_id}`;
  if (!part || !marketplace || !row.item_id || seenTargets.has(key)) return;
  seenTargets.add(key);
  const record = archiveByKey.get(ebayOfferKey(row.item_id, marketplace, part)) || {};
  targetRows.push({
    part_number: part,
    marketplace,
    item_id: row.item_id,
    source_kind: sourceKind,
    new_part: row.new_part === true,
    ships_to_nl: record.ships_to_nl === true,
    ships_to_de: record.ships_to_de === true
      && record.shipping_evidence_de?.confirmed === true
      && Boolean(record.affiliate_url_de),
    affiliate_url_de: record.affiliate_url_de || null,
    shipping_nl_decision: record.shipping_status || null,
    shipping_de_decision: record.shipping_status_de || null
  });
};
for (const row of (receipt.imported || [])) addTarget(row, 'IMPORTED');
for (const row of (receipt.phase125_live_active_country_upgrades?.upgrades || [])) addTarget(row, 'ACTIVE_COUNTRY_UPGRADE');

const fetchText = async (url) => {
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(25000) });
    const text = await response.text();
    return { ok: response.ok, status: response.status, text };
  } catch (error) {
    return { ok: false, status: null, text: '', error: error.message };
  }
};

const versionResponse = await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(25000) });
if (!versionResponse.ok) throw new Error(`version HTTP ${versionResponse.status}`);
const version = await versionResponse.json();
writeJson(path.join(liveDir, 'version_after.json'), version);

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(25000) });
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(liveDir, 'buyable_after.json'), snapshot);
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm));
const marketplacesByPart = snapshot.marketplace_by_part || {};
const deliveryMarketsByPart = snapshot.delivery_markets_by_part || {};

const baselineSnapshot = readJson(path.join(liveDir, 'buyable_before_import.json'))
  || readJson(path.join(baseDir, 'buyable_after.json'))
  || {};
const baselineDelivery = baselineSnapshot.delivery_markets_by_part || {};
const baselineParts = (country) => new Set(Object.entries(baselineDelivery)
  .filter(([, markets]) => (Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()).includes(country))
  .map(([part]) => norm(part)));
const baselineNl = baselineParts('nl');
const baselineDe = baselineParts('de');

const directEbayLinks = (html) => {
  const links = [];
  for (const match of html.matchAll(/<a\b[^>]*>/g)) {
    const tag = match[0];
    if (!/data-provider="ebay"/i.test(tag)) continue;
    if (/data-offer-type="SEARCH_LINK"/i.test(tag)) continue;
    const href = (tag.match(/href="([^"]+)"/i) || [])[1] || '';
    const offerType = (tag.match(/data-offer-type="([^"]+)"/i) || [])[1] || '';
    const offerId = (tag.match(/data-offer-id="([^"]*)"/i) || [])[1] || '';
    if (!/https:\/\/www\.ebay\.(?:nl|de)\/itm\/\d+/i.test(href)) continue;
    if (!href.includes(`campid=${CAMPAIGN}`)) continue;
    links.push({ href, offer_type: offerType, offer_id: offerId });
  }
  return links;
};

const checks = [];
for (const row of targetRows) {
  const part = row.part_number;
  const itemId = String(row.item_id || '');
  const marketplace = row.marketplace;
  const nlUrl = `${BASE}/onderdeelnummer/${part}/`;
  const deUrl = `${BASE}/de/ersatzteil/${part}/`;
  const nl = await fetchText(nlUrl);
  const de = await fetchText(deUrl);
  const nlLinks = directEbayLinks(nl.text);
  const deLinks = directEbayLinks(de.text);
  const nlSelfVisible = nlLinks.some(link => link.offer_id === itemId);
  const deSelfVisible = deLinks.some(link => link.offer_id === itemId);
  const nlAnyDirect = nlLinks.length > 0;
  const deAnyDirect = deLinks.length > 0;
  const nlBadge = nl.text.includes('Verzending NL bevestigd');
  const deBadge = de.text.includes('Lieferung nach Deutschland bestätigt')
    || de.text.includes('Lieferstatus DE geprüft');
  const firstNl = row.ships_to_nl === true && !baselineNl.has(part);
  const firstDe = row.ships_to_de === true && !baselineDe.has(part);
  const deliveryCountries = (deliveryMarketsByPart[part] || []).map(value => String(value).toLowerCase());
  const nlExpected = row.ships_to_nl === true;
  const deExpected = row.ships_to_de === true;
  // A first buy link for a country must be this exact listing (self visible)
  // with the campaign URL. An extra offer on a part that already has a direct
  // buy link for that country only has to keep a valid direct link present.
  // An offer without that country's proof may never become that country's
  // direct link on a part that was not buyable there before.
  const nlVisibleRule = row.ships_to_nl === true
    ? (nlAnyDirect && (!firstNl || nlSelfVisible))
    : (baselineNl.has(part) ? nlAnyDirect : !nlSelfVisible);
  const deVisibleRule = row.ships_to_de === true
    ? (deAnyDirect && (!firstDe || deSelfVisible))
    : (baselineDe.has(part) ? deAnyDirect : !deSelfVisible);
  const nlBadgeRule = nlExpected
    ? (!nlBadge || nlAnyDirect)
    : (!nlBadge || deliveryCountries.includes('nl'));
  const deBadgeRule = deExpected
    ? (!deBadge || deAnyDirect)
    : (!deBadge || deLinks.some(link => /ebay\.de/i.test(link.href)));

  const nlCheck = {
    url: nlUrl,
    http_status: nl.status,
    part_number_present: nl.text.includes(part),
    item_id_present: nl.text.includes(itemId.split('|')[1] || itemId),
    imported_offer_visible: nlSelfVisible,
    any_direct_ebay_offer_visible: nlAnyDirect,
    direct_ebay_offer_count: nlLinks.length,
    shipping_badge_visible: nlBadge,
    shipping_badge_rule_pass: nlBadgeRule,
    campaign_present: nl.text.includes(`campid=${CAMPAIGN}`),
    expected_direct_buy_link: nlExpected,
    expected_self_visible: firstNl,
    error: nl.error || null
  };
  const deCheck = {
    url: deUrl,
    http_status: de.status,
    part_number_present: de.text.includes(part),
    item_id_present: de.text.includes(itemId.split('|')[1] || itemId),
    imported_offer_visible: deSelfVisible,
    any_direct_ebay_offer_visible: deAnyDirect,
    direct_ebay_offer_count: deLinks.length,
    shipping_badge_visible: deBadge,
    shipping_badge_rule_pass: deBadgeRule,
    campaign_present: de.text.includes(`campid=${CAMPAIGN}`),
    expected_direct_buy_link: deExpected,
    expected_self_visible: firstDe,
    error: de.error || null
  };
  const nlPass = nlCheck.http_status === 200
    && nlCheck.part_number_present
    && (!firstNl || (nlCheck.item_id_present && nlCheck.campaign_present))
    && nlVisibleRule
    && nlBadgeRule;
  const dePass = deCheck.http_status === 200
    && deCheck.part_number_present
    && (!firstDe || (deCheck.item_id_present && deCheck.campaign_present))
    && deVisibleRule
    && deBadgeRule;

  const snapshotMarkets = (marketplacesByPart[part] || []).map(value => String(value).toLowerCase());
  const expectedDisplayMarket = marketplace === 'EBAY_DE' ? 'ebay.de' : 'ebay.nl';
  const snapshotCheck = {
    part_buyable: buyable.has(part),
    delivery_countries: deliveryCountries,
    marketplace_present: snapshotMarkets.includes(expectedDisplayMarket),
    expected_nl: nlExpected,
    expected_de: deExpected,
    nl_delivery_confirmed_in_snapshot: nlExpected ? deliveryCountries.includes('nl') : true,
    de_delivery_confirmed_in_snapshot: deExpected ? deliveryCountries.includes('de') : true
  };
  const snapshotPass = snapshotCheck.part_buyable
    && snapshotCheck.marketplace_present
    && snapshotCheck.nl_delivery_confirmed_in_snapshot
    && snapshotCheck.de_delivery_confirmed_in_snapshot;
  const passed = nlPass && dePass && snapshotPass;
  checks.push({
    ...row,
    first_nl: firstNl,
    first_de: firstDe,
    nl: nlCheck,
    de: deCheck,
    snapshot: snapshotCheck,
    status: passed ? 'PASS' : 'FAIL',
    checked_at: new Date().toISOString()
  });
  console.log(`[phase125-live-verify] ${part} ${marketplace} ${passed ? 'PASS' : 'FAIL'} nl=${nl.status} nl_self=${nlSelfVisible} nl_any=${nlAnyDirect} nl_badge=${nlBadge} de=${de.status} de_self=${deSelfVisible} de_any=${deAnyDirect} de_badge=${deBadge}`);
}

// Retention: all earlier imported ACTIVE offers must still be buyable for their
// confirmed countries in the live production snapshot.
const retentionSources = [
  { label: 'phase123', rows: (readJson(path.join(projectRoot, 'output', 'phase123', 'ebay_import_receipt.json'))?.imported || []) },
  { label: 'phase124_offline', rows: (readJson(path.join(projectRoot, 'output', 'phase124', 'ebay_import_receipt.json'))?.imported || []) },
  { label: 'phase124_live', rows: (readJson(path.join(projectRoot, 'output', 'phase124', 'live', 'ebay_import_receipt.json'))?.imported || []) }
];
const retentionChecks = [];
for (const source of retentionSources) {
  for (const row of source.rows) {
    const part = norm(row.part_number);
    const key = ebayOfferKey(row.item_id, row.marketplace, part);
    const record = archiveByKey.get(key) || {};
    const countries = (deliveryMarketsByPart[part] || []).map(value => String(value).toLowerCase());
    const expectsNl = record.ships_to_nl === true;
    const expectsDe = record.ships_to_de === true
      && record.shipping_evidence_de?.confirmed === true
      && Boolean(record.affiliate_url_de);
    const pass = buyable.has(part)
      && (!expectsNl || countries.includes('nl'))
      && (!expectsDe || countries.includes('de'));
    retentionChecks.push({
      source: source.label,
      part_number: part,
      marketplace: String(row.marketplace || '').toUpperCase(),
      item_id: row.item_id,
      expects_nl: expectsNl,
      expects_de: expectsDe,
      prod_buyable: buyable.has(part),
      prod_delivery_countries: countries,
      status: pass ? 'PASS' : 'FAIL'
    });
  }
}
const retentionPassed = retentionChecks.filter(row => row.status === 'PASS').length;

const passedCount = checks.filter(row => row.status === 'PASS').length;
const uniqueBuyable = snapshot.buyable_part_numbers || [];
const nlSet = new Set();
const deSet = new Set();
for (const part of uniqueBuyable.map(norm)) {
  const countries = (deliveryMarketsByPart[part] || []).map(value => String(value).toLowerCase());
  if (countries.includes('nl')) nlSet.add(part);
  if (countries.includes('de')) deSet.add(part);
}
const baselineCoverage = readJson(path.join(baseDir, 'coverage_baseline.json'))?.strict_measured || null;
const catalogPartCount = readJson(path.join(baseDir, 'coverage_baseline.json'))?.canonical_parts || 18480;
const strictAfter = {
  nl_total: nlSet.size,
  de_total: deSet.size,
  combined_total: new Set([...nlSet, ...deSet]).size,
  both_count: [...nlSet].filter(part => deSet.has(part)).length,
  nl_only_count: [...nlSet].filter(part => !deSet.has(part)).length,
  de_only_count: [...deSet].filter(part => !nlSet.has(part)).length,
  neither_count: Math.max(0, catalogPartCount - new Set([...nlSet, ...deSet]).size)
};
const afterCoverage = {
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  production_commit: version.commit || null,
  canonical_parts: catalogPartCount,
  strict_measured: strictAfter,
  snapshot_metrics: {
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
  },
  coverage_retained: {
    baseline_nl: baselineCoverage?.nl_total ?? null,
    baseline_de: baselineCoverage?.de_total ?? null,
    baseline_combined: baselineCoverage?.combined_total ?? null,
    after_nl: nlSet.size,
    after_de: deSet.size,
    after_combined: new Set([...nlSet, ...deSet]).size,
    no_nl_loss: baselineCoverage ? nlSet.size >= baselineCoverage.nl_total : null,
    no_de_loss: baselineCoverage ? deSet.size >= baselineCoverage.de_total : null,
    no_combined_loss: baselineCoverage ? new Set([...nlSet, ...deSet]).size >= baselineCoverage.combined_total : null
  }
};
writeJson(path.join(liveDir, 'coverage_after.json'), afterCoverage);

const output = {
  schema_version: 'phase125-live-production-checks-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  production_commit: version.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  snapshot: afterCoverage.snapshot_metrics,
  strict_coverage_after: afterCoverage.strict_measured,
  coverage_retained: afterCoverage.coverage_retained,
  checked: checks.length,
  passed: passedCount,
  failed: checks.length - passedCount,
  nl_pages_checked: checks.length,
  de_pages_checked: checks.length,
  nl_expected_visible: checks.filter(row => row.ships_to_nl).length,
  de_expected_visible: checks.filter(row => row.ships_to_de).length,
  retained_from: retentionChecks.length,
  retention: {
    checked: retentionChecks.length,
    passed: retentionPassed,
    failed: retentionChecks.length - retentionPassed,
    checks: retentionChecks
  },
  checks
};
writeJson(path.join(liveDir, 'production_checks.json'), output);
console.log(JSON.stringify({
  production_commit: version.commit || null,
  checked: output.checked,
  passed: output.passed,
  failed: output.failed,
  retention_checked: output.retention.checked,
  retention_passed: output.retention.passed,
  retention_failed: output.retention.failed,
  strict_coverage_after: output.strict_coverage_after,
  coverage_retained: output.coverage_retained,
  snapshot: output.snapshot
}, null, 2));
const allPassed = output.failed === 0
  && output.retention.failed === 0
  && afterCoverage.coverage_retained.no_nl_loss !== false
  && afterCoverage.coverage_retained.no_de_loss !== false
  && afterCoverage.coverage_retained.no_combined_loss !== false;
if (!allPassed) process.exitCode = 1;
