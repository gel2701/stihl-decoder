#!/usr/bin/env node
/**
 * scripts/phase123_verify_production.mjs
 *
 * Phase 123 — post-deploy production verification.
 * For every imported ACTIVE offer (new part or extra country/offer):
 *  - checks the public buyable snapshot (part buyable and expected country);
 *  - checks the actual NL part page (HTTP 200, part number, item id, campaign
 *    and direct buy link when NL delivery is confirmed; not shown as direct
 *    buy link when NL delivery is not confirmed);
 *  - checks the actual DE part page with the same rules for DE delivery.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const outDir = path.join(projectRoot, 'output', 'phase123');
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
    ships_to_de: record.ships_to_de === true,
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
  // A country page may only show this specific listing when that country's
  // delivery proof is present. A first buy link for the country must be the
  // exact imported listing. An extra offer on an already-buyable part may keep
  // the existing primary offer, but the page must show at least one valid
  // direct eBay buy link for the country.
  const nlVisibleRule = nlExpected
    ? (nlAnyDirect && (!firstNl || nlSelfVisible))
    : (!nlSelfVisible && (deliveryCountries.includes('nl') || !nlBadge));
  const deVisibleRule = deExpected
    ? (deAnyDirect && (!firstDe || deSelfVisible))
    : !deSelfVisible;
  const nlCheck = {
    url: nlUrl,
    http_status: nl.status,
    part_number_present: nl.text.includes(part),
    item_id_present: nl.text.includes(itemId.split('|')[1] || itemId),
    imported_offer_visible: nlSelfVisible,
    any_direct_ebay_offer_visible: nlAnyDirect,
    direct_ebay_offer_count: nlLinks.length,
    shipping_badge_visible: nlBadge,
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
    campaign_present: de.text.includes(`campid=${CAMPAIGN}`),
    expected_direct_buy_link: deExpected,
    expected_self_visible: firstDe,
    error: de.error || null
  };
  const nlPass = nlCheck.http_status === 200 && nlCheck.part_number_present && nlVisibleRule;
  const dePass = deCheck.http_status === 200 && deCheck.part_number_present && deVisibleRule;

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
  console.log(`[phase123-verify] ${part} ${marketplace} ${passed ? 'PASS' : 'FAIL'} nl=${nl.status} nl_self=${nlSelfVisible} nl_any=${nlAnyDirect} badge=${nlBadge} de=${de.status} de_self=${deSelfVisible} de_any=${deAnyDirect}`);
}

const passedCount = checks.filter(row => row.status === 'PASS').length;
const uniqueBuyable = snapshot.buyable_part_numbers || [];
const nlCoverage = [];
const deCoverage = [];
let neither = 0;
const catalogPartCount = baseline.canonical_parts || 18480;
for (const part of uniqueBuyable.map(norm)) {
  const countries = (deliveryMarketsByPart[part] || []).map(value => String(value).toLowerCase());
  if (countries.includes('nl')) nlCoverage.push(part);
  if (countries.includes('de')) deCoverage.push(part);
}
neither = Math.max(0, catalogPartCount - new Set([...nlCoverage, ...deCoverage]).size);
const nlSet = new Set(nlCoverage);
const deSet = new Set(deCoverage);
const afterCoverage = {
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  canonical_parts: catalogPartCount,
  strict_measured: {
    nl_total: nlSet.size,
    de_total: deSet.size,
    combined_total: new Set([...nlSet, ...deSet]).size,
    both_count: [...nlSet].filter(part => deSet.has(part)).length,
    nl_only_count: [...nlSet].filter(part => !deSet.has(part)).length,
    de_only_count: [...deSet].filter(part => !nlSet.has(part)).length,
    neither_count: neither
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
  }
};
writeJson(path.join(outDir, 'coverage_after.json'), afterCoverage);

const output = {
  schema_version: 'phase123-production-checks-v1',
  phase: '123',
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  snapshot: afterCoverage.snapshot_metrics,
  strict_coverage_after: afterCoverage.strict_measured,
  checked: checks.length,
  passed: passedCount,
  failed: checks.length - passedCount,
  nl_pages_checked: checks.length,
  de_pages_checked: checks.length,
  nl_expected_visible: checks.filter(row => row.ships_to_nl).length,
  de_expected_visible: checks.filter(row => row.ships_to_de).length,
  checks
};
writeJson(path.join(outDir, 'production_checks.json'), output);
console.log(JSON.stringify({
  checked: output.checked,
  passed: output.passed,
  failed: output.failed,
  nl_pages_checked: output.nl_pages_checked,
  de_pages_checked: output.de_pages_checked,
  nl_expected_visible: output.nl_expected_visible,
  de_expected_visible: output.de_expected_visible,
  snapshot: output.snapshot,
  strict_coverage_after: output.strict_coverage_after
}, null, 2));
if (output.failed > 0) process.exitCode = 1;
