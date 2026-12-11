#!/usr/bin/env node
/**
 * scripts/wave8e_evidence_recovery.mjs
 *
 * Wave 8E — recover NEEDS_EVIDENCE candidates without new search calls.
 *
 * The persistent ledger (`src/affiliate/NeedsEvidenceLedger.js`) stores a raw
 * item snapshot per candidate. This pass rebuilds the item from that snapshot,
 * runs the existing `EbayHighVolumeEngine.evaluateOffer()` again and activates
 * the candidate when every existing evidence condition now passes.
 *
 * Rules:
 *  - No Browse search call. Search results are never bought twice.
 *  - Offline by default. With `--live` a candidate that only lacks listing
 *    identity or shipping detail gets exactly one `getItem` call, from an
 *    explicit budget (the 20% Evidence Recovery slice of the day quota).
 *  - A candidate becomes REJECTED only when the evaluator proves the match is
 *    wrong. Every other non-ACCEPT stays NEEDS_EVIDENCE and stays in the ledger.
 *  - Nothing is published unless evaluateOffer() returns ACCEPT.
 *
 * Usage:
 *   node scripts/wave8e_evidence_recovery.mjs
 *   EBAY_ENABLED=true node scripts/wave8e_evidence_recovery.mjs \
 *     --live --max-get-items 200 --batch-id wave8e_recovery_01
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  classifyDelivery,
  loadNeedsEvidenceLedger,
  markRecovered,
  markReviewed,
  openCandidates,
  saveNeedsEvidenceLedger,
  snapshotItem,
  summarizeLedger
} from '../src/affiliate/NeedsEvidenceLedger.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8e');

const arg = (flag, def = null) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
};
const compact = value => String(value || '').replace(/[^0-9]/g, '');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadModels() {
  const Database = require('better-sqlite3');
  const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  const models = new Map();
  for (const row of db.prepare('SELECT id, model_name FROM models').all()) {
    models.set(String(row.id).replace(/^stihl_/, ''), row);
  }
  const fitments = db.prepare('SELECT canonical_model_id AS model_id, part_number FROM model_part_fitments').all();
  db.close();
  const modelsByPart = new Map();
  for (const row of fitments) {
    const pn = compact(row.part_number);
    const modelId = String(row.model_id || '').replace(/^stihl_/, '');
    const name = models.get(modelId)?.model_name;
    if (!name || !/^[A-Z]{2,3}\s?\d/i.test(name)) continue;
    if (!modelsByPart.has(pn)) modelsByPart.set(pn, []);
    const list = modelsByPart.get(pn);
    if (!list.includes(name) && list.length < 12) list.push(name);
  }
  return { modelsByPart };
}

function loadCatalog() {
  const doc = readJson(path.join(ROOT, 'data', 'parts_catalog.json'), { parts: [] });
  const list = Array.isArray(doc) ? doc : (doc.parts || []);
  const parts = new Map();
  for (const part of list) {
    const pn = compact(part.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    parts.set(pn, {
      part_number: pn,
      description: part.part_name || '',
      name_nl: part.part_name_normalized || '',
      name_de: part.part_name_de || '',
      category: part.category || ''
    });
  }
  return parts;
}

/** Rebuilds the item shape the evaluator reads from the stored snapshot. */
function itemFromSnapshot(record) {
  const raw = record.raw_item || {};
  return {
    item_id: raw.item_id || record.listing_id,
    marketplace: raw.marketplace || record.marketplace,
    title: raw.title || record.title || '',
    mpn: raw.mpn || '',
    brand: raw.brand || '',
    manufacturer: raw.manufacturer || '',
    gtin: raw.gtin || null,
    gtins: Array.isArray(raw.gtins) ? raw.gtins : [],
    price: raw.price && raw.price.value != null
      ? { value: raw.price.value, currency: raw.price.currency || 'EUR' }
      : undefined,
    seller: { username: raw.seller_name || '' },
    condition: raw.condition || undefined,
    shipping_options: Array.isArray(raw.shipping_options) ? raw.shipping_options : [],
    // Recorded NL delivery evidence from the search that produced the candidate.
    shipping_evidence: raw.shipping_evidence && raw.shipping_evidence.confirmed === true
      ? { browse_delivery: raw.shipping_evidence }
      : undefined,
    aspects: Array.isArray(raw.aspects) ? raw.aspects : [],
    itemAffiliateWebUrl: raw.affiliate_url || ''
  };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const live = process.argv.includes('--live');
  const publish = !process.argv.includes('--no-publish');
  const includeStale = process.argv.includes('--include-stale');
  const batchId = arg('--batch-id', `wave8e_recovery_${Date.now()}`);
  const maxCandidates = Number(arg('--max-candidates', '500'));
  const maxGetItems = live ? Number(arg('--max-get-items', '200')) : 0;
  const safetyMargin = Number(arg('--safety-margin', '30'));
  const marketplaces = arg('--marketplaces', '') ? arg('--marketplaces', '').split(',').map(s => s.trim()).filter(Boolean) : null;

  const ledgerPath = process.env.NEEDS_EVIDENCE_LEDGER_PATH || undefined;
  const storePath = getEbayOfferStorePath();
  const ledger = loadNeedsEvidenceLedger(ledgerPath);
  const storeBefore = loadEbayStoreSummary(storePath, { includeRows: true });
  const activeKeys = new Set(storeBefore.activeKeys || []);
  const activeParts = new Set(storeBefore.activeParts || []);
  const catalogParts = loadCatalog();
  const { modelsByPart } = loadModels();

  // The engine requires the client; offline mode simply never calls getItem().
  const client = new EbayBrowseApiClient();
  let getItems = 0;
  let getItemBudget = maxGetItems;
  if (live && getItemBudget > 0) {
    const quota = await client.getRateLimitQuota().catch(() => null);
    const remaining = quota?.search_quota ? Number(quota.search_quota.remaining) : null;
    if (remaining !== null) getItemBudget = Math.max(0, Math.min(getItemBudget, remaining - safetyMargin));
  }

  const engine = new EbayHighVolumeEngine({ apiClient: client, marketplaces: ['EBAY_NL', 'EBAY_DE'], batchDelayMs: 0 });
  const candidates = openCandidates(ledger, {
    limit: maxCandidates,
    includeStale,
    marketplaces
  });

  const accepted = [];
  const acceptedKeys = new Set();
  const result = {
    schema_version: 'wave8e-evidence-recovery-v1',
    batch_id: batchId,
    generated_at: new Date().toISOString(),
    mode: live ? 'LIVE_GET_ITEM' : 'OFFLINE_REUSE',
    ledger_before: summarizeLedger(ledger),
    examined: 0,
    activated: 0,
    accepted_not_published: 0,
    still_blocked: 0,
    rejected: 0,
    get_item_calls: 0,
    get_item_budget: getItemBudget,
    enriched: 0,
    blocked_reasons: {},
    activated_parts: [],
    activation_details: []
  };

  async function flush() {
    if (!publish || accepted.length === 0) return;
    const batch = accepted.splice(0, accepted.length);
    const res = saveEbayOfferStoreStreaming(storePath, batch, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
    if (res && res.error) throw new Error(`store write failed: ${res.error}`);
  }

  for (const record of candidates) {
    if (!catalogParts.has(record.part_number)) {
      markReviewed(ledger, record.key, {
        decision: 'REJECT',
        reason_codes: ['CANONICAL_PART_NUMBER'],
        note: 'PART_NOT_IN_CATALOG'
      });
      result.rejected += 1;
      continue;
    }
    const meta = catalogParts.get(record.part_number);
    const classification = engine.classifyPart(record.part_number, [{
      part_number: record.part_number,
      description: meta.description,
      category: meta.category,
      models: modelsByPart.get(record.part_number) || []
    }]);

    let item = itemFromSnapshot(record);
    let enriched = false;
    const needsDetail = !record.raw_item?.has_item_detail
      || (!record.raw_item?.mpn && !record.raw_item?.gtin)
      || (record.raw_item?.shipping_options || []).length === 0;
    if (live && needsDetail && getItems < getItemBudget) {
      const detail = await client.getItem(record.listing_id, { marketplace: record.marketplace, fieldgroupsProduct: true });
      getItems += 1;
      result.get_item_calls += 1;
      if (detail?.success && detail.item) {
        enriched = true;
        result.enriched += 1;
        item = { ...item, item_detail: detail.item };
        record.raw_item = snapshotItem({ ...item, item_detail: detail.item, marketplace: record.marketplace });
      }
    }

    result.examined += 1;
    const verdict = engine.evaluateOffer(item, record.part_number, classification);
    record.delivery = classifyDelivery(record.raw_item || item, record.marketplace);

    if (verdict.decision === 'ACCEPT') {
      const key = ebayOfferKey(item.item_id, record.marketplace, record.part_number);
      if (activeKeys.has(key) || acceptedKeys.has(key)) {
        markRecovered(ledger, { part_number: record.part_number, marketplace: record.marketplace }, {
          store_key: key,
          note: 'ALREADY_ACTIVE'
        });
        continue;
      }
      if (!publish) {
        // A dry run must leave the candidate eligible: RECOVERED is only written
        // after the offer is actually in the store (or already active).
        markReviewed(ledger, record.key, {
          decision: 'ACCEPT',
          blocking_reason: null,
          reason_codes: [],
          note: 'ACCEPT_PENDING_PUBLISH'
        });
        result.accepted_not_published += 1;
        continue;
      }
      accepted.push({
          ...verdict.offer,
          part_number: record.part_number,
          marketplace: record.marketplace,
          marketplaceId: record.marketplace,
          match_type: verdict.match_type,
          decision: 'ACCEPT',
          status: 'ACTIVE',
          evidence: { ...(verdict.offer.evidence || {}), strategy: 'EVIDENCE_RECOVERY', wave: '8E' },
          first_seen_at: record.original_evidence_at || new Date().toISOString(),
          recovered_at: new Date().toISOString(),
          recovered_from: 'NEEDS_EVIDENCE_LEDGER',
          source: 'WAVE8E_EVIDENCE_RECOVERY'
        });
      acceptedKeys.add(key);
      activeKeys.add(key);
      if (accepted.length >= 10) await flush();
      activeParts.add(record.part_number);
      markRecovered(ledger, { part_number: record.part_number, marketplace: record.marketplace }, {
        store_key: key,
        note: enriched ? 'EVIDENCE_COMPLETED_BY_GET_ITEM' : 'ACTIVATED_BY_EXISTING_EVIDENCE'
      });
      result.activated += 1;
      if (!result.activated_parts.includes(record.part_number)) result.activated_parts.push(record.part_number);
      result.activation_details.push({
        part_number: record.part_number,
        marketplace: record.marketplace,
        listing_id: record.listing_id,
        match_type: verdict.match_type,
        enriched,
        delivery: record.delivery
      });
      continue;
    }

    const blocker = verdict.first_blocking_step || verdict.reason_codes?.[0] || 'UNKNOWN';
    result.blocked_reasons[blocker] = (result.blocked_reasons[blocker] || 0) + 1;
    const updated = markReviewed(ledger, record.key, {
      decision: verdict.decision,
      blocking_reason: blocker,
      reason_codes: verdict.reason_codes || [],
      evidence_missing: verdict.evidence_gaps || record.evidence_missing
    });
    if (updated?.recovery?.status === 'REJECTED') result.rejected += 1;
    else result.still_blocked += 1;
  }
  await flush();

  const ledgerAfter = saveNeedsEvidenceLedger(ledger, ledgerPath);
  const storeAfter = loadEbayStoreSummary(storePath);
  const payload = {
    ...result,
    ledger_after: summarizeLedger(ledgerAfter),
    store: { active: storeAfter.active, nl: storeAfter.nl, de: storeAfter.de },
    budget: { max_get_items: maxGetItems, applied_get_item_budget: getItemBudget, used_get_items: getItems }
  };
  const file = path.join(OUT, `run_${batchId}_${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify({ file: path.relative(ROOT, file), ...payload }, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message);
  process.exit(1);
});
