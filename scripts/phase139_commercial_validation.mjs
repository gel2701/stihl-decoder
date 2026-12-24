#!/usr/bin/env node
/**
 * scripts/phase139_commercial_validation.mjs
 *
 * Phase 139 — read-only commercial validation of every imported offer.
 * Checks exact product identity match basis, canonical part number, evidence
 * of delivery per market, affiliate parameters and archive status. No network
 * calls and no affiliate link is opened. Writes
 * output/phase139/commercial_validation.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const outDir = path.join(projectRoot, 'output', 'phase139');
const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const normMarketplace = (value) => String(value || '').toUpperCase();
const countBy = (rows, fn) => rows.reduce((acc, row) => {
  const key = String(fn(row) ?? 'UNKNOWN');
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});

const receiptFiles = fs.existsSync(outDir)
  ? fs.readdirSync(outDir).filter((name) => /^ebay_import_receipt.*\.json$/.test(name)).sort()
  : [];
const receipts = receiptFiles.map((name) => readJson(path.join(outDir, name), {}));
const archive = readJson(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'), { offers: [] });
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'), { parts: [] });
const catalogParts = new Set((catalog.parts || []).map((row) => norm(row.part_number)).filter(Boolean));

const importedSeen = new Set();
const importedRows = receipts.flatMap((doc) => (doc.imported || [])).filter((row) => {
  const key = `${norm(row.part_number)}|${normMarketplace(row.marketplace)}|${row.item_id}`;
  if (importedSeen.has(key)) return false;
  importedSeen.add(key);
  return true;
});

const archiveByKey = new Map();
for (const offer of (archive.offers || [])) {
  if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
  archiveByKey.set(`${norm(offer.part_number)}|${normMarketplace(offer.marketplace)}|${offer.item_id}`, offer);
}

const rows = [];
const failures = [];
for (const row of importedRows) {
  const part = norm(row.part_number);
  const marketplace = normMarketplace(row.marketplace);
  const offer = archiveByKey.get(`${part}|${marketplace}|${row.item_id}`);
  const url = String(offer?.affiliate_url || '');
  const expectedHost = marketplace === 'EBAY_NL' ? 'ebay.nl' : 'ebay.de';
  const expectedMkrid = marketplace === 'EBAY_NL' ? '1346-53482-19255-0' : '707-53477-19255-0';
  const hostOk = new RegExp(`^https://(?:www\\.)?${expectedHost.replace('.', '\\.')}/`, 'i').test(url);
  const trackingOk = hostOk && url.includes('campid=5339245312') && url.includes(`mkrid=${expectedMkrid}`);
  const catalogOk = /^\d{11}$/.test(part) && catalogParts.has(part);
  const identityBasis = offer?.match_type || null;
  const proof = offer?.product_evidence || {};
  const corroborated = Array.isArray(proof.corroboration) && proof.corroboration.length > 0;
  const confirmedNl = offer?.shipping_status === 'SHIPS_TO_NL_CONFIRMED' || offer?.ships_to_nl === true;
  const confirmedDe = offer?.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED' || offer?.ships_to_de === true;
  const rowFailures = [];
  if (!offer) rowFailures.push('NOT_ARCHIVED_ACTIVE');
  if (!catalogOk) rowFailures.push('NOT_CANONICAL_CATALOG_PART');
  if (!['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT'].includes(identityBasis)) rowFailures.push('IDENTITY_BASIS_WEAK');
  if (offer && offer.decision !== 'ACCEPT') rowFailures.push('NOT_ACCEPT');
  if (!trackingOk) rowFailures.push('AFFILIATE_PARAMETERS_INVALID');
  if (!confirmedNl && !confirmedDe) rowFailures.push('NO_CONFIRMED_MARKET');
  if (offer && offer.ships_to_nl === true && offer.shipping_status !== 'SHIPS_TO_NL_CONFIRMED') rowFailures.push('NL_DELIVERY_EVIDENCE_MISMATCH');
  if (offer && offer.ships_to_de === true && offer.shipping_status_de !== 'SHIPS_TO_DE_CONFIRMED') rowFailures.push('DE_DELIVERY_EVIDENCE_MISMATCH');
  if (rowFailures.length > 0) failures.push({ part_number: part, marketplace, item_id: row.item_id, failures: rowFailures });
  rows.push({
    part_number: part,
    marketplace,
    item_id: row.item_id,
    status: offer?.status || null,
    match_type: identityBasis,
    match_basis: offer?.match_basis || null,
    corroboration_sources: (proof.corroboration || []).map((source) => source.source),
    brand: offer?.brand || null,
    ships_to_nl: offer?.ships_to_nl === true,
    ships_to_de: offer?.ships_to_de === true,
    shipping_status_nl: offer?.shipping_status || null,
    shipping_status_de: offer?.shipping_status_de || null,
    affiliate_host_ok: hostOk,
    affiliate_tracking_ok: trackingOk,
    campaign_id: offer?.campaign_id || null,
    new_part: row.new_part === true
  });
}

const brandClass = (brand) => {
  const b = String(brand || '').trim().toLowerCase();
  if (!b) return 'UNKNOWN';
  if (b === 'stihl' || b === 'viking') return 'OEM_STIHL_GROUP';
  if (/genuine|original|oem/.test(b)) return 'OEM_CLAIMED_BY_SELLER';
  return 'AFTERMARKET_OR_THIRD_PARTY';
};

const summary = {
  schema_version: 'phase139-commercial-validation-v1',
  phase: '139',
  generated_at: new Date().toISOString(),
  network_calls: 0,
  affiliate_links_opened: false,
  imported_rows: rows.length,
  unique_parts: new Set(rows.map((row) => row.part_number)).size,
  by_marketplace: countBy(rows, (row) => row.marketplace),
  by_identity_match_type: countBy(rows, (row) => row.match_type),
  by_brand: countBy(rows, (row) => row.brand),
  by_brand_class: countBy(rows, (row) => brandClass(row.brand)),
  with_identity_corroboration: rows.filter((row) => row.corroboration_sources.length > 0).length,
  with_confirmed_nl_delivery: rows.filter((row) => row.ships_to_nl && row.shipping_status_nl === 'SHIPS_TO_NL_CONFIRMED').length,
  with_confirmed_de_delivery: rows.filter((row) => row.ships_to_de && row.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED').length,
  with_affiliate_parameters_valid: rows.filter((row) => row.affiliate_tracking_ok && row.campaign_id === '5339245312').length,
  with_canonical_catalog_part: rows.filter((row) => catalogParts.has(row.part_number)).length,
  failures,
  passed: failures.length === 0,
  rows
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'commercial_validation.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
const { rows: _rows, ...publicSummary } = summary;
console.log(JSON.stringify(publicSummary, null, 2));
if (!summary.passed) process.exit(1);
