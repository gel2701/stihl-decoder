#!/usr/bin/env node
/**
 * scripts/phase122_verify_production.mjs
 *
 * Phase 122 — post-deploy production verification for every new first buy link.
 * Checks the public buyable snapshot and the actual NL (and DE when applicable)
 * part pages: HTTP 200, canonical part number, eBay item id, EPN campaign and
 * a visible direct product link.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const outDir = path.join(projectRoot, 'output', 'phase122');
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';

const receipt = readJson(path.join(outDir, 'ebay_import_receipt.json'));
const archive = readJson(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'));
const archiveByKey = new Map((archive.offers || []).map(offer => [
  `${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`,
  offer
]));
const imported = (receipt.imported || []).filter(row => row.new_part).map(row => ({
  ...row,
  ...(archiveByKey.get(`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`) || {})
}));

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

const checks = [];
for (const row of imported) {
  const part = norm(row.part_number);
  const itemId = String(row.item_id || '');
  const numericId = itemId.split('|')[1] || itemId;
  const marketplace = String(row.marketplace || '').toUpperCase();
  const domain = marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl';
  const nlUrl = `${BASE}/onderdeelnummer/${part}/`;
  const nl = await fetchText(nlUrl);
  const nlItemPattern = new RegExp(`${domain.replace('.', '\\.')}/itm/${numericId}`);
  const nlCheck = {
    url: nlUrl,
    http_status: nl.status,
    part_number_present: nl.text.includes(part),
    item_id_present: nl.text.includes(numericId),
    campaign_present: nl.text.includes(`campid=${CAMPAIGN}`),
    direct_buy_link_visible: nlItemPattern.test(nl.text) && nl.text.includes(`campid=${CAMPAIGN}`),
    error: nl.error || null
  };

  let deCheck = null;
  const deRequired = row.ships_to_de === true;
  if (deRequired || marketplace === 'EBAY_DE') {
    const deUrl = `${BASE}/de/ersatzteil/${part}/`;
    const de = await fetchText(deUrl);
    deCheck = {
      url: deUrl,
      required: deRequired,
      http_status: de.status,
      part_number_present: de.text.includes(part),
      item_id_present: de.text.includes(numericId),
      campaign_present: de.text.includes(`campid=${CAMPAIGN}`),
      direct_buy_link_visible: nlItemPattern.test(de.text) && de.text.includes(`campid=${CAMPAIGN}`),
      error: de.error || null,
      note: deRequired ? null : 'ships_to_de=false; DE page is informational only'
    };
  }

  const snapshotMarkets = (marketplacesByPart[part] || []).map(m => String(m).toLowerCase());
  const snapshotCheck = {
    part_buyable: buyable.has(part),
    marketplaces: snapshotMarkets,
    expected_marketplace_present: snapshotMarkets.includes(marketplace === 'EBAY_DE' ? 'ebay.de' : 'ebay.nl')
  };

  const dePass = !deCheck || !deCheck.required || (
    deCheck.http_status === 200
    && deCheck.part_number_present
    && deCheck.item_id_present
    && deCheck.campaign_present
    && deCheck.direct_buy_link_visible
  );
  const passed = nlCheck.http_status === 200
    && nlCheck.part_number_present
    && nlCheck.item_id_present
    && nlCheck.campaign_present
    && nlCheck.direct_buy_link_visible
    && snapshotCheck.part_buyable
    && snapshotCheck.expected_marketplace_present
    && dePass;

  checks.push({
    part_number: part,
    marketplace,
    item_id: itemId,
    nl: nlCheck,
    de: deCheck,
    snapshot: snapshotCheck,
    status: passed ? 'PASS' : 'FAIL',
    checked_at: new Date().toISOString()
  });
  console.log(`[phase122-verify] ${part} ${marketplace} ${passed ? 'PASS' : 'FAIL'} nl=${nl.status} direct=${nlCheck.direct_buy_link_visible}`);
}

const passedCount = checks.filter(row => row.status === 'PASS').length;
const output = {
  schema_version: 'phase122-production-checks-v1',
  phase: '122',
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt,
  snapshot: {
    unique_parts_count: snapshot.unique_parts_count,
    amazon_active_offers_count: snapshot.amazon_active_offers_count,
    amazon_active_parts_count: snapshot.amazon_active_parts_count,
    ebay_active_offers_count: snapshot.ebay_active_offers_count,
    ebay_active_parts_count: snapshot.ebay_active_parts_count,
    active_offers_total: snapshot.active_offers_total
  },
  checked: checks.length,
  passed: passedCount,
  failed: checks.length - passedCount,
  checks
};
writeJson(path.join(outDir, 'production_checks.json'), output);
console.log(JSON.stringify({
  checked: output.checked,
  passed: output.passed,
  failed: output.failed,
  snapshot: output.snapshot
}, null, 2));
if (output.failed > 0) process.exitCode = 1;
