#!/usr/bin/env node
/**
 * scripts/phase124_verify_production.mjs
 *
 * Phase 124 — post-deploy production verification.
 *  - Checks the public buyable snapshot and coverage for every imported ACTIVE
 *    offer (NL and DE separately).
 *  - Checks the actual NL part page (HTTP 200, part number, item id, campaign,
 *    direct NL buy link, badge only with confirmed NL proof).
 *  - Checks the actual DE part page: an NL-only offer must not be shown there as
 *    a direct buy link, and no DE badge without confirmed DE proof.
 *  - Checks that all 38 Phase 123 imported offers are still buyable in
 *    production for their confirmed countries.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const outDir = path.join(projectRoot, 'output', 'phase124');
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';

const receipt = readJson(path.join(outDir, 'ebay_import_receipt.json'));
const archive = loadEbayOfferStore(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'));
const archiveByKey = new Map((archive.offers || []).map(offer => [
  ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number),
  offer
]));
const imported = (receipt.imported || []).map(row => {
  const key = ebayOfferKey(row.item_id, row.marketplace, norm(row.part_number));
  const record = archiveByKey.get(key) || {};
  return {
    ...row,
    part_number: norm(row.part_number),
    marketplace: String(row.marketplace || '').toUpperCase(),
    ships_to_nl: record.ships_to_nl === true,
    ships_to_de: record.ships_to_de === true
      && record.shipping_evidence_de?.confirmed === true
      && Boolean(record.affiliate_url_de),
    affiliate_url_de: record.affiliate_url_de || null
  };
});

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
writeJson(path.join(outDir, 'version_after.json'), version);

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(25000) });
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_after.json'), snapshot);
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm));
const marketplacesByPart = snapshot.marketplace_by_part || {};
const deliveryMarketsByPart = snapshot.delivery_markets_by_part || {};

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

const baseline = readJson(path.join(outDir, 'coverage_baseline.json'));
const beforeSnapshot = readJson(path.join(outDir, 'buyable_before.json'));
const baselineDelivery = beforeSnapshot.delivery_markets_by_part || {};
const baselineParts = (country) => new Set(Object.entries(baselineDelivery)
  .filter(([, markets]) => (Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()).includes(country))
  .map(([part]) => norm(part)));
const baselineNl = baselineParts('nl');
const baselineDe = baselineParts('de');

const checks = [];
for (const row of imported) {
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
  const deBadge = de.text.includes('Lieferstatus DE geprüft');
  const firstNl = row.ships_to_nl === true && !baselineNl.has(part);
  const firstDe = row.ships_to_de === true && !baselineDe.has(part);
  const deliveryCountries = (deliveryMarketsByPart[part] || []).map(value => String(value).toLowerCase());
  const nlExpected = row.ships_to_nl === true;
  const deExpected = row.ships_to_de === true;
  const nlVisibleRule = nlExpected
    ? (nlAnyDirect && (!firstNl || nlSelfVisible))
    : (!nlSelfVisible && (deliveryCountries.includes('nl') || !nlBadge));
  const deVisibleRule = deExpected
    ? (deAnyDirect && (!firstDe || deSelfVisible))
    : !deSelfVisible;
  // Badge may only be visible when a confirmed direct offer for that country
  // exists on the page. An NL-only listing may not trigger a DE badge and a
  // DE-only listing may not trigger an NL badge.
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
    && (!nlExpected || (nlCheck.item_id_present && nlCheck.campaign_present))
    && nlVisibleRule
    && nlBadgeRule;
  const dePass = deCheck.http_status === 200
    && deCheck.part_number_present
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
    part_number: part,
    marketplace,
    item_id: itemId,
    ships_to_nl: row.ships_to_nl,
    ships_to_de: row.ships_to_de,
    first_nl: firstNl,
    first_de: firstDe,
    new_part: row.new_part === true,
    nl: nlCheck,
    de: deCheck,
    snapshot: snapshotCheck,
    status: passed ? 'PASS' : 'FAIL',
    checked_at: new Date().toISOString()
  });
  console.log(`[phase124-verify] ${part} ${marketplace} ${passed ? 'PASS' : 'FAIL'} nl=${nl.status} nl_self=${nlSelfVisible} nl_badge=${nlBadge} de=${de.status} de_self=${deSelfVisible} de_badge=${deBadge}`);
}

// Retention: all Phase 123 imported ACTIVE offers must still be buyable for
// their confirmed countries in the live production snapshot.
const phase123Receipt = readJson(path.join(projectRoot, 'output', 'phase123', 'ebay_import_receipt.json'));
const retentionChecks = [];
for (const row of (phase123Receipt.imported || [])) {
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
const retentionPassed = retentionChecks.filter(row => row.status === 'PASS').length;

const passedCount = checks.filter(row => row.status === 'PASS').length;
const uniqueBuyable = snapshot.buyable_part_numbers || [];
const nlCoverage = [];
const deCoverage = [];
const catalogPartCount = baseline.canonical_parts || 18480;
for (const part of uniqueBuyable.map(norm)) {
  const countries = (deliveryMarketsByPart[part] || []).map(value => String(value).toLowerCase());
  if (countries.includes('nl')) nlCoverage.push(part);
  if (countries.includes('de')) deCoverage.push(part);
}
const nlSet = new Set(nlCoverage);
const deSet = new Set(deCoverage);
const afterCoverage = {
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  production_commit: version.commit || null,
  canonical_parts: catalogPartCount,
  strict_measured: {
    nl_total: nlSet.size,
    de_total: deSet.size,
    combined_total: new Set([...nlSet, ...deSet]).size,
    both_count: [...nlSet].filter(part => deSet.has(part)).length,
    nl_only_count: [...nlSet].filter(part => !deSet.has(part)).length,
    de_only_count: [...deSet].filter(part => !nlSet.has(part)).length,
    neither_count: Math.max(0, catalogPartCount - new Set([...nlSet, ...deSet]).size)
  },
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
  coverage_retained: afterCoverageRetentionCheck()
};
function afterCoverageRetentionCheck() {
  let result = {
    baseline_nl: baseline.strict_measured.nl_total,
    baseline_de: baseline.strict_measured.de_total,
    baseline_combined: baseline.strict_measured.combined_total,
    after_nl: nlSet.size,
    after_de: deSet.size,
    after_combined: new Set([...nlSet, ...deSet]).size
  };
  result.no_nl_loss = result.after_nl >= result.baseline_nl;
  result.no_de_loss = result.after_de >= result.baseline_de;
  result.no_combined_loss = result.after_combined >= result.baseline_combined;
  return result;
}
writeJson(path.join(outDir, 'coverage_after.json'), afterCoverage);

const output = {
  schema_version: 'phase124-production-checks-v1',
  phase: '124',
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
  retention: {
    checked: retentionChecks.length,
    passed: retentionPassed,
    failed: retentionChecks.length - retentionPassed,
    checks: retentionChecks
  },
  checks
};
writeJson(path.join(outDir, 'production_checks.json'), output);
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
  && afterCoverage.coverage_retained.no_nl_loss
  && afterCoverage.coverage_retained.no_de_loss
  && afterCoverage.coverage_retained.no_combined_loss;
if (!allPassed) process.exitCode = 1;
