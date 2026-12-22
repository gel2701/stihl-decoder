#!/usr/bin/env node
/**
 * scripts/phase130_review_ledger.mjs
 *
 * Phase 130 — recover the REVIEW candidates from the Phase 129 live acquisition
 * checkpoints into the central NEEDS_EVIDENCE ledger (no network calls).
 *
 * Idempotent and add-only: existing entries are never downgraded or removed,
 * existing evidence is kept, and every imported candidate carries a traceable
 * source, original search timestamp and an OPEN recovery state so later batches
 * can continue from the exact missing evidence step.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const CHECKPOINT_DIR = path.resolve(projectRoot, argValue('checkpoints', 'output/phase129/live_checkpoints'));
const LEDGER_PATH = path.resolve(projectRoot, argValue('ledger', 'data/affiliate/needs_evidence_candidates.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase130/review_ledger_import.json'));
const PHASE_TAG = String(argValue('phase', '129')).replace(/[^0-9a-z]/gi, '') || '129';
const BATCH_LABEL = argValue('batch-label', 'phase130_review_ledger');

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

if (!fs.existsSync(LEDGER_PATH)) throw new Error(`Ledger not found: ${LEDGER_PATH}`);
const ledger = readJson(LEDGER_PATH);
if (!ledger || typeof ledger.items !== 'object' || !ledger.items) {
  throw new Error('Ledger has no items object.');
}

const checkpointFiles = fs.existsSync(CHECKPOINT_DIR)
  ? fs.readdirSync(CHECKPOINT_DIR).filter(name => name.endsWith('.json')).sort()
  : [];

const now = new Date().toISOString();
const imported = [];
const mergedExisting = [];
const duplicatesWithinRun = [];
let seenReviewEntries = 0;

for (const fileName of checkpointFiles) {
  const checkpointPath = path.join(CHECKPOINT_DIR, fileName);
  let checkpoint;
  try {
    checkpoint = readJson(checkpointPath);
  } catch {
    continue;
  }
  const checkpointPart = norm(checkpoint.part_number || fileName.replace(/\.json$/, ''));
  for (const candidate of (Array.isArray(checkpoint.candidates?.review) ? checkpoint.candidates.review : [])) {
    seenReviewEntries += 1;
    const part = norm(candidate.part_number || checkpointPart);
    const marketplace = String(candidate.marketplace || candidate.marketplaceId || '').toUpperCase();
    const itemId = String(candidate.item_id || candidate.itemId || '');
    if (!part || !marketplace || !itemId) continue;

    const key = `${marketplace}|${itemId}|${part}`;
    const shippingOptions = Array.isArray(candidate.shipping_options)
      ? candidate.shipping_options
      : (Array.isArray(candidate.shippingOptions) ? candidate.shippingOptions : []);
    const aspects = [
      ...(Array.isArray(candidate.aspects) ? candidate.aspects : []),
      ...(Array.isArray(candidate.localizedAspects) ? candidate.localizedAspects : [])
    ];
    const gaps = Array.isArray(candidate.evidence_gaps) ? candidate.evidence_gaps : [];
    const shippingConfirmed = candidate.shipping_status === 'SHIPS_TO_NL_CONFIRMED'
      || candidate.shipping_evidence?.confirmed === true
      || candidate.ships_to_nl === true;
    const evidenceMissing = [];
    if (gaps.some(gap => ['LISTING_MPN', 'MODEL_COMPATIBILITY_CORROBORATION', 'PRODUCT_IDENTITY_EVIDENCE', 'PRODUCT_IDENTITY_EVIDENCE_MISSING'].includes(gap))
      || candidate.first_blocking_step === 'PRODUCT_IDENTITY_EVIDENCE_MISSING') {
      evidenceMissing.push('PRODUCT_IDENTITY_EVIDENCE');
    }
    if (!shippingConfirmed) evidenceMissing.push('SHIPPING_TO_NL');

    const firstStep = candidate.first_blocking_step || candidate.reason_codes?.[0] || 'PRODUCT_IDENTITY_EVIDENCE';
    const blockingReason = firstStep === 'PRODUCT_IDENTITY_EVIDENCE_MISSING'
      ? 'PRODUCT_IDENTITY_EVIDENCE'
      : (firstStep === 'SHIPPING_NOT_CONFIRMED' ? 'SHIPPING_NOT_CONFIRMED' : firstStep);
    const rawItem = {
      item_id: itemId,
      marketplace,
      title: candidate.title || '',
      mpn: candidate.mpn || '',
      brand: candidate.brand || '',
      manufacturer: candidate.manufacturer || '',
      gtin: candidate.gtin ?? null,
      seller_name: candidate.seller_name || null,
      price: candidate.price ?? candidate.item_price ?? null,
      currency: candidate.currency || 'EUR',
      shipping_cost_nl: candidate.shipping_cost_nl ?? null,
      shipping_cost_de: candidate.shipping_cost_de ?? null,
      affiliate_url: candidate.affiliate_url || candidate.itemAffiliateWebUrl || '',
      item_url: candidate.item_url || null,
      shipping_options: shippingOptions,
      shipping_evidence: candidate.shipping_evidence || null,
      shipping_evidence_de: candidate.shipping_evidence_de || null,
      aspects,
      condition: candidate.condition || null,
      quantity: candidate.quantity ?? null,
      has_item_detail: candidate.enrichment?.attempted === true
    };
    const evidenceStrategy = candidate.enrichment?.source === 'REGISTRY'
      ? 'STORED_EVIDENCE'
      : (candidate.enrichment?.source === 'GET_ITEM' || candidate.enrichment?.source === 'GET_ITEM_MPN_ENRICHMENT'
        ? 'GET_ITEM_WITH_ZIP'
        : 'SEARCH_DELIVERY_NL');
    const entry = {
      key,
      part_number: part,
      marketplace,
      listing_id: itemId,
      asin: null,
      title: candidate.title || '',
      model_compatibility: Array.isArray(candidate.model_compatibility) ? candidate.model_compatibility : [],
      evidence: {
        match_type: candidate.match_type || 'TITLE_ONLY_NEEDS_EVIDENCE',
        mpn: candidate.mpn || null,
        brand: candidate.brand || null,
        gtin: candidate.gtin ?? null,
        price: candidate.price ?? candidate.item_price ?? null,
        currency: candidate.currency || 'EUR',
        shipping_status: candidate.shipping_status || null,
        shipping_status_de: candidate.shipping_status_de || null,
        affiliate_url_present: Boolean(candidate.affiliate_url || candidate.itemAffiliateWebUrl)
      },
      evidence_present: [
        'CANONICAL_PART_NUMBER',
        'TITLE_PART_NUMBER',
        candidate.brand ? 'BRAND' : null,
        candidate.affiliate_url ? 'AFFILIATE_URL' : null,
        shippingConfirmed ? 'SHIPPING_TO_NL' : null
      ].filter(Boolean),
      evidence_missing: evidenceMissing,
      evidence_gaps: gaps,
      blocking_reason: blockingReason,
      reason_codes: Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [],
      delivery: {
        nl: shippingConfirmed ? 'CONFIRMED' : (candidate.shipping_status || 'UNKNOWN'),
        de: candidate.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED' ? 'CONFIRMED' : (candidate.shipping_status_de || 'UNKNOWN'),
        destinations: candidate.shipping_evidence?.destinations || [],
        marketplace_audience: marketplace === 'EBAY_NL' ? 'NL' : 'DE'
      },
      raw_item: rawItem,
      search_source: `PHASE${PHASE_TAG}_LIVE_CHECKPOINT`,
      source: {
        phase: PHASE_TAG,
        checkpoint: path.relative(projectRoot, checkpointPath),
        checkpoint_decision: checkpoint.decision || null,
        original_match_type: candidate.match_type || null,
        first_blocking_step: firstStep,
        reason_codes: Array.isArray(candidate.reason_codes) ? candidate.reason_codes : []
      },
      batch_id: checkpoint[`phase${PHASE_TAG}_batch_id`] || checkpoint.phase130_batch_id || `phase${PHASE_TAG}_live`,
      original_evidence_at: candidate.checked_at || checkpoint[`phase${PHASE_TAG}_live_updated_at`] || now,
      next_evidence_step: blockingReason === 'SHIPPING_NOT_CONFIRMED'
        ? 'CONFIRM_SHIPPING_TO_DESTINATION_MARKET'
        : (evidenceMissing.includes('PRODUCT_IDENTITY_EVIDENCE')
          ? 'COLLECT_LISTING_MPN_GTIN_AND_MODEL_SPECIFIC_IDENTITY'
          : 'RESOLVE_FIRST_BLOCKING_STEP_WITH_NEW_EVIDENCE'),
      last_reviewed_at: now,
      review_count: 1,
      recovery: {
        status: 'OPEN',
        attempts: 0,
        last_attempt_at: null,
        last_decision: 'REVIEW',
        recovered_at: null,
        store_key: null,
        note: `IMPORTED_FROM_PHASE${PHASE_TAG}_LIVE_CHECKPOINT`
      },
      evidence_strategy: evidenceStrategy,
      evidence_at: now
    };

    const existing = ledger.items[key];
    if (existing) {
      const existingStatus = existing.recovery?.status || 'OPEN';
      const merged = { ...entry, ...existing };
      merged.evidence = { ...entry.evidence, ...(existing.evidence || {}) };
      merged.raw_item = { ...entry.raw_item, ...(existing.raw_item || {}) };
      merged.source = existing.source && typeof existing.source === 'object'
        ? { ...existing.source, phase130_import: entry.source }
        : { ...entry.source, prior_source: existing.source || existing.search_source || null };
      merged.evidence_present = [...new Set([...(existing.evidence_present || []), ...entry.evidence_present])];
      merged.evidence_missing = existing.evidence_missing?.length
        ? existing.evidence_missing
        : entry.evidence_missing;
      merged.recovery = {
        ...entry.recovery,
        ...(existing.recovery || {}),
        status: existingStatus,
        note: existingStatus === 'OPEN'
          ? 'PHASE130_REVIEW_CANDIDATE_ALREADY_PRESENT'
          : (existing.recovery?.note || 'PRESERVED_EXISTING_STATUS')
      };
      ledger.items[key] = merged;
      mergedExisting.push({ key, part_number: part, marketplace, item_id: itemId, status: existingStatus });
      continue;
    }

    ledger.items[key] = entry;
    imported.push({ key, part_number: part, marketplace, item_id: itemId, evidence_strategy: evidenceStrategy });
  }
}

// Deduplicate by canonical marketplace|item|part if a legacy entry had a different key.
const canonicalSeen = new Map();
for (const [key, item] of Object.entries(ledger.items)) {
  const canonical = `${String(item.marketplace || '').toUpperCase()}|${item.listing_id || item.raw_item?.item_id || ''}|${norm(item.part_number)}`;
  if (!canonical) continue;
  if (canonicalSeen.has(canonical) && canonicalSeen.get(canonical) !== key) {
    const keepKey = canonicalSeen.get(canonical);
    // Keep the entry that is not merely an OPEN duplicate when the other is recovered/rejected.
    const a = ledger.items[keepKey];
    const b = item;
    if ((b.recovery?.status || 'OPEN') !== 'OPEN' && (a.recovery?.status || 'OPEN') === 'OPEN') {
      ledger.items[keepKey] = b;
      delete ledger.items[key];
      duplicatesWithinRun.push({ kept: keepKey, removed: key });
    } else if ((a.recovery?.status || 'OPEN') === 'OPEN' && (b.recovery?.status || 'OPEN') === 'OPEN') {
      // Merge evidence while preserving the first key.
      ledger.items[keepKey] = {
        ...b,
        ...a,
        evidence: { ...(b.evidence || {}), ...(a.evidence || {}) },
        raw_item: { ...(b.raw_item || {}), ...(a.raw_item || {}) },
        evidence_present: [...new Set([...(a.evidence_present || []), ...(b.evidence_present || [])])],
        evidence_missing: [...new Set([...(a.evidence_missing || []), ...(b.evidence_missing || [])])]
      };
      delete ledger.items[key];
      duplicatesWithinRun.push({ kept: keepKey, removed: key });
    }
  } else {
    canonicalSeen.set(canonical, key);
  }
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
ledger.stats = { ...(ledger.stats || {}), ...counts, last_batch: BATCH_LABEL };
writeJson(LEDGER_PATH, ledger);

const summary = {
  schema_version: 'phase130-review-ledger-import-v1',
  phase: '130',
  generated_at: now,
  inputs: {
    checkpoints: path.relative(projectRoot, CHECKPOINT_DIR),
    checkpoint_files: checkpointFiles.length,
    ledger: path.relative(projectRoot, LEDGER_PATH)
  },
  seen_review_entries: seenReviewEntries,
  imported: imported.length,
  merged_existing: mergedExisting.length,
  duplicates_collapsed: duplicatesWithinRun.length,
  imported_parts: [...new Set(imported.map(row => row.part_number))].length,
  imported_by_marketplace: imported.reduce((acc, row) => {
    acc[row.marketplace] = (acc[row.marketplace] || 0) + 1;
    return acc;
  }, {}),
  imported_rows: imported,
  merged_existing_rows: mergedExisting,
  duplicates_collapsed_rows: duplicatesWithinRun,
  ledger_after: {
    stats: ledger.stats,
    item_count: Object.keys(ledger.items).length
  }
};
writeJson(OUT_PATH, summary);
console.log(JSON.stringify({
  out: path.relative(projectRoot, OUT_PATH),
  seen_review_entries: summary.seen_review_entries,
  imported: summary.imported,
  imported_parts: summary.imported_parts,
  imported_by_marketplace: summary.imported_by_marketplace,
  merged_existing: summary.merged_existing,
  duplicates_collapsed: summary.duplicates_collapsed,
  ledger_after: summary.ledger_after
}, null, 2));
