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

const checks = [];
for (const row of imported) {
  const part = row.part_number;
  const itemId = String(row.item_id || '');
  const numericId = itemId.split('|')[1] || itemId;
  const marketplace = row.marketplace;
  const domain = marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl';
  const itemPattern = new RegExp(`${domain.replace('.', '\\.')}/itm/${numericId}`);
  const nlUrl = `${BASE}/onderdeelnummer/${part}/`;
  const deUrl = `${BASE}/de/ersatzteil/${part}/`;
  const nl = await fetchText(nlUrl);
  const de = await fetchText(deUrl);

  const nlDirectLinkVisible = itemPattern.test(nl.text) && nl.text.includes(`campid=${CAMPAIGN}`);
  const deDirectLinkVisible = itemPattern.test(de.text) && de.text.includes(`campid=${CAMPAIGN}`);
  const nlCheck = {
    url: nlUrl,
    http_status: nl.status,
    part_number_present: nl.text.includes(part),
    item_id_present: nl.text.includes(numericId),
    campaign_present: nl.text.includes(`campid=${CAMPAIGN}`),
    direct_buy_link_visible: nlDirectLinkVisible,
    expected_direct_buy_link: row.ships_to_nl === true,
    error: nl.error || null
  };
  const deCheck = {
    url: deUrl,
    http_status: de.status,
    part_number_present: de.text.includes(part),
    item_id_present: de.text.includes(numericId),
    campaign_present: de.text.includes(`campid=${CAMPAIGN}`),
    direct_buy_link_visible: deDirectLinkVisible,
    expected_direct_buy_link: row.ships_to_de === true,
    error: de.error || null
  };
  const visibleRule = (check, expected) => (expected
    ? check.direct_buy_link_visible === true && check.item_id_present === true && check.campaign_present === true
    : check.direct_buy_link_visible === false);
  const nlPass = nlCheck.http_status === 200
    && nlCheck.part_number_present === true
    && visibleRule(nlCheck, row.ships_to_nl === true);
  const dePass = deCheck.http_status === 200
    && deCheck.part_number_present === true
    && visibleRule(deCheck, row.ships_to_de === true);

  const deliveryCountries = (deliveryMarketsByPart[part] || []).map(value => String(value).toLowerCase());
  const snapshotMarkets = (marketplacesByPart[part] || []).map(value => String(value).toLowerCase());
  const expectedDisplayMarket = marketplace === 'EBAY_DE' ? 'ebay.de' : 'ebay.nl';
  const snapshotCheck = {
    part_buyable: buyable.has(part),
    delivery_countries: deliveryCountries,
    marketplace_present: snapshotMarkets.includes(expectedDisplayMarket),
    expected_nl: row.ships_to_nl === true,
    expected_de: row.ships_to_de === true,
    nl_delivery_confirmed_in_snapshot: row.ships_to_nl ? deliveryCountries.includes('nl') : true,
    de_delivery_confirmed_in_snapshot: row.ships_to_de ? deliveryCountries.includes('de') : true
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
    new_part: row.new_part === true,
    nl: nlCheck,
    de: deCheck,
    snapshot: snapshotCheck,
    status: passed ? 'PASS' : 'FAIL',
    checked_at: new Date().toISOString()
  });
  console.log(`[phase123-verify] ${part} ${marketplace} ${passed ? 'PASS' : 'FAIL'} nl=${nl.status} nl_direct=${nlDirectLinkVisible}/${row.ships_to_nl} de=${de.status} de_direct=${deDirectLinkVisible}/${row.ships_to_de}`);
}

const passedCount = checks.filter(row => row.status === 'PASS').length;
const uniqueBuyable = snapshot.buyable_part_numbers || [];
const nlCoverage = [];
const deCoverage = [];
let neither = 0;
const baseline = readJson(path.join(outDir, 'coverage_baseline.json'));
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
