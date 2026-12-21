#!/usr/bin/env node
/**
 * scripts/phase130_ledger_reconcile.mjs
 *
 * Phase 130 — reconcile the central NEEDS_EVIDENCE ledger with the imported
 * ACTIVE offers. An OPEN ledger entry whose exact marketplace + item_id +
 * part_number combination was imported as ACTIVE becomes RECOVERED; existing
 * evidence stays intact and every ledger entry keeps a traceable state.
 * Idempotent and offline (no network calls).
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const LEDGER_PATH = path.resolve(projectRoot, argValue('ledger', 'data/affiliate/needs_evidence_candidates.json'));
const ARCHIVE_PATH = path.resolve(projectRoot, argValue('archive', 'data/affiliate/ebay_offers.json'));
const RECEIPT_PATH = path.resolve(projectRoot, argValue('receipt', 'output/phase130/ebay_import_receipt.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase130/ledger_reconcile.json'));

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
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

const ledger = readJson(LEDGER_PATH);
if (!ledger || typeof ledger.items !== 'object') throw new Error('Ledger missing or invalid.');
const archive = loadEbayOfferStore(ARCHIVE_PATH);
const activeOffers = (archive.offers || []).filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE');
const activeKeys = new Map();
for (const offer of activeOffers) {
  const key = `${String(offer.marketplace || offer.marketplaceId || '').toUpperCase()}|${offer.item_id || offer.itemId || ''}|${norm(offer.part_number)}`;
  if (!key.endsWith('|')) activeKeys.set(key, offer);
}

const now = new Date().toISOString();
const recovered = [];
const alreadyRecovered = [];
let openStillOpen = 0;
for (const item of Object.values(ledger.items)) {
  const status = String(item.recovery?.status || 'OPEN').toUpperCase();
  if (status === 'RECOVERED') {
    alreadyRecovered.push(item.key);
    continue;
  }
  if (status !== 'OPEN') {
    openStillOpen += 1;
    continue;
  }
  const itemId = item.listing_id || item.raw_item?.item_id || '';
  const key = `${String(item.marketplace || '').toUpperCase()}|${itemId}|${norm(item.part_number)}`;
  const offer = activeKeys.get(key);
  if (!offer) {
    openStillOpen += 1;
    continue;
  }
  item.recovery = {
    ...(item.recovery || {}),
    status: 'RECOVERED',
    attempts: Number(item.recovery?.attempts || 0) + 1,
    last_attempt_at: now,
    last_decision: 'ACCEPT',
    recovered_at: now,
    store_key: `${norm(item.part_number)}:${item.marketplace}:${itemId}`,
    note: 'ACTIVATED_BY_PHASE130_IMPORT'
  };
  item.evidence_strategy = item.evidence_strategy || 'PHASE130_RECONCILED_ACTIVE';
  item.evidence_at = now;
  recovered.push({ key: item.key, part_number: norm(item.part_number), marketplace: item.marketplace, item_id: itemId });
}

const counts = { open: 0, recovered: 0, rejected: 0, stale: 0, total: 0 };
for (const item of Object.values(ledger.items)) {
  const status = String(item.recovery?.status || 'OPEN').toUpperCase();
  if (status === 'RECOVERED') counts.recovered += 1;
  else if (status === 'REJECTED') counts.rejected += 1;
  else if (status === 'STALE') counts.stale += 1;
  else counts.open += 1;
  counts.total += 1;
}
ledger.updated_at = now;
ledger.item_count = counts.total;
ledger.stats = { ...(ledger.stats || {}), ...counts, last_batch: 'phase130_ledger_reconcile' };
writeJson(LEDGER_PATH, ledger);

const receipt = readJson(RECEIPT_PATH, null);
const summary = {
  schema_version: 'phase130-ledger-reconcile-v1',
  phase: '130',
  generated_at: now,
  inputs: {
    ledger: path.relative(projectRoot, LEDGER_PATH),
    archive: path.relative(projectRoot, ARCHIVE_PATH),
    archive_active_offers: activeOffers.length,
    import_receipt: receipt ? path.relative(projectRoot, RECEIPT_PATH) : null
  },
  newly_recovered: recovered.length,
  newly_recovered_rows: recovered,
  already_recovered: alreadyRecovered.length,
  ledger_after: ledger.stats
};
writeJson(OUT_PATH, summary);
console.log(JSON.stringify({
  out: path.relative(projectRoot, OUT_PATH),
  newly_recovered: summary.newly_recovered,
  ledger_after: summary.ledger_after
}, null, 2));
