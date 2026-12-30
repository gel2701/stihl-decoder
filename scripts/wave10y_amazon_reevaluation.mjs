#!/usr/bin/env node
/**
 * Wave 10Y — offline Amazon re-evaluation of the remaining commercial stock.
 *
 * Scope (no matching-policy change, no API calls, no captcha bypass):
 *  - the 1,482 NEEDS_EVIDENCE rows and their 613 unique parts,
 *  - official kits / multipacks classification,
 *  - the 41 Wave 10X recovered complete-machine component rows (production check),
 *  - zero-buy parts with any Amazon archive capture (product checks + search hits),
 *  - alternative ASINs from existing archives through the central
 *    evaluateAmazonCandidate() route.
 *
 * Output: output/wave10y/amazon/reevaluation.json
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import {
  buildEngineEnv,
  candidateFromSearchHit,
  candidateKey,
  CONFLICT_PARTS,
  exclusionForCandidate,
  loadLocalRegistry,
  normalizePart,
  readPriorReleaseKeys,
  scanSearchHitArchive
} from './wave10u_first_buy_coverage.mjs';

const outDir = path.join(projectRoot, 'output/wave10y/amazon');
fs.mkdirSync(outDir, { recursive: true });
const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};

const snapshot = readJson(path.join(projectRoot, 'output/wave10y/prod/buyable_before.json'));
if (!snapshot) throw new Error('Missing output/wave10y/prod/buyable_before.json');
const buyable = new Set((snapshot.buyable_part_numbers || []).map(normalizePart));
const deliveryMarkets = snapshot.delivery_markets_by_part || {};
const marketplaceByPart = snapshot.marketplace_by_part || {};
const catalog = readJson(path.join(projectRoot, 'data/parts_catalog.json'), { parts: [] });
const catalogParts = Array.isArray(catalog) ? catalog : (catalog.parts || []);
const catalogByPart = new Map(catalogParts.map(part => [normalizePart(part.part_number), part]));

const env = buildEngineEnv(process.env);
const registry = loadLocalRegistry(projectRoot);
const prior = readPriorReleaseKeys(projectRoot);
const nowMs = Date.now();

// 1. NEEDS_EVIDENCE classification.
const needs = readJson(path.join(projectRoot, 'output/wave10x/amazon/needs_evidence_items.json'), { items: [] });
const needsRows = needs.items || [];
const needsByReason = {};
const needsByPart = new Map();
for (const row of needsRows) {
  const pn = normalizePart(row.part_number);
  if (!needsByPart.has(pn)) needsByPart.set(pn, []);
  needsByPart.get(pn).push(row);
  for (const raw of (row.last_reasons || [])) {
    const reason = String(raw).split(':')[0];
    needsByReason[reason] = (needsByReason[reason] || 0) + 1;
  }
}
const needsZeroBuy = [...needsByPart.keys()].filter(pn => !buyable.has(pn));
const needsZeroBuyRows = needsRows
  .filter(row => !buyable.has(normalizePart(row.part_number)))
  .map(row => ({
    part_number: normalizePart(row.part_number),
    asin: row.asin,
    marketplace: row.marketplace,
    reasons: row.last_reasons || [],
    title: row.candidate?.product_title || '',
    part_name: catalogByPart.get(normalizePart(row.part_number))?.part_name || ''
  }));

// Official kit / multipack split based on catalog names and row reasons.
const kitNameRe = /\b(?:kit|set|satz|pakket|bundle|dichtungssatz|reparatursatz|service\s?kit|wartungsset|tune[- ]?up|maintenance\s?kit)\b/i;
const officialKitParts = [...needsByPart.keys()].filter(pn => kitNameRe.test(String(catalogByPart.get(pn)?.part_name || '')));
const multipackRows = needsRows.filter(row => (row.last_reasons || []).some(r => /PACKAGE_QUANTITY_MISMATCH|MULTI_PACK|PACKAGE/.test(String(r))));

// 2. Recovered complete-machine component rows from Wave 10X: production presence check.
const recoveredDoc = readJson(path.join(projectRoot, 'output/wave10x/amazon/reconcile_apply_after_fix.json'), { changes: [] });
const recovered = (recoveredDoc.changes || [])
  .filter(row => row.previous_status === 'REJECTED' && row.status === 'READY_FOR_ACTIVATION')
  .map(row => ({
    key: row.key,
    part_number: normalizePart(row.part_number),
    asin: row.asin,
    marketplace: row.marketplace,
    part_buyable_now: buyable.has(normalizePart(row.part_number)),
    delivery_markets: deliveryMarkets[normalizePart(row.part_number)] || [],
    marketplaces: marketplaceByPart[normalizePart(row.part_number)] || []
  }));
const recoveredParts = [...new Set(recovered.map(row => row.part_number))];

// 3. Full product-check evidence archive re-evaluation (central engine, no policy change).
const archive = readEvidenceArchiveSource({ maxCandidates: 20000 });
const observationIndex = buildObservationIndex({ root: projectRoot });
const archiveStatuses = {};
const archiveZeroBuy = [];
for (const raw of archive.candidates) {
  const c = enrichCandidate(raw, observationIndex, { now: nowMs }).candidate;
  const part = normalizePart(c.part_number);
  if (!part) continue;
  if (buyable.has(part)) continue;
  const evaluation = evaluateAmazonCandidate({ candidate: { ...c }, registry, env, now: nowMs });
  archiveStatuses[evaluation.status] = (archiveStatuses[evaluation.status] || 0) + 1;
  if (evaluation.status === 'READY_FOR_ACTIVATION') {
    const exclusion = exclusionForCandidate(c, prior.keys);
    archiveZeroBuy.push({
      source: 'product_check_archive',
      part_number: part,
      asin: c.asin,
      marketplace: c.marketplace,
      title: c.product_title || c.title || '',
      part_name: catalogByPart.get(part)?.part_name || '',
      status: evaluation.status,
      excluded: exclusion.blocked,
      exclusion_reason: exclusion.reason,
      candidate: c
    });
  }
}

// 4. Search-hit capture archive re-evaluation for zero-buy parts (alternative ASINs).
const hits = scanSearchHitArchive(projectRoot);
const searchHitStatuses = {};
const readyHitRows = [];
const seenHitKeys = new Set();
const zeroBuyHitStats = { zero_buy_parts_with_hits: 0, evaluated: 0 };
const zeroBuyHitParts = new Set();
for (const hit of hits.hits) {
  const part = normalizePart(hit.part);
  if (!part) continue;
  const candidate = candidateFromSearchHit(hit);
  const key = `${part}|${String(candidate.marketplace || '').toLowerCase()}|${String(candidate.asin || '').toUpperCase()}`;
  if (!buyable.has(part)) {
    zeroBuyHitParts.add(part);
    zeroBuyHitStats.evaluated += 1;
  }
  const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now: nowMs });
  searchHitStatuses[evaluation.status] = (searchHitStatuses[evaluation.status] || 0) + 1;
  if (buyable.has(part) || evaluation.status !== 'READY_FOR_ACTIVATION') continue;
  if (seenHitKeys.has(key)) continue;
  seenHitKeys.add(key);
  const exclusion = exclusionForCandidate(candidate, prior.keys);
  readyHitRows.push({
    source: 'search_hit_archive',
    part_number: part,
    asin: candidate.asin,
    marketplace: candidate.marketplace,
    title: candidate.product_title || candidate.title || '',
    part_name: catalogByPart.get(part)?.part_name || '',
    status: evaluation.status,
    excluded: exclusion.blocked,
    exclusion_reason: exclusion.reason,
    candidate
  });
}
zeroBuyHitStats.zero_buy_parts_with_hits = zeroBuyHitParts.size;

// 5. Merge all READY zero-buy candidates, dedupe by key.
const readyByKey = new Map();
for (const row of [...archiveZeroBuy, ...readyHitRows]) {
  const key = `${row.part_number}|${String(row.marketplace || '').toLowerCase()}|${String(row.asin || '').toUpperCase()}`;
  if (!readyByKey.has(key)) readyByKey.set(key, row);
}
const readyZeroBuy = [...readyByKey.values()];
const readyAvailable = readyZeroBuy.filter(row => !row.excluded);

// 6. Specific re-check of 49505100301 (Nilfisk conflict).
const nilfiskReview = {
  part_number: '49505100301',
  catalog_part_name: catalogByPart.get('49505100301')?.part_name || '',
  production_buyable_before_correction: buyable.has('49505100301'),
  production_delivery_markets: deliveryMarkets['49505100301'] || [],
  production_marketplaces: marketplaceByPart['49505100301'] || [],
  archived_listing: {
    asin: 'B0HN7SMWL3',
    marketplaces: ['amazon.nl', 'amazon.de'],
    title_de: 'Messing Steuerkolben für Nilfisk RE130 RE110 RE100 Hochdruckreiniger Ersatzteil 49505100301 Präzise Druckregelung Langlebig Einfache Montage Direkt passend',
    title_nl: 'Messing stuurzuiger voor Nilfisk RE130 RE110 RE100 hogedrukreiniger reserveonderdeel 49505100301 nauwkeurige drukregeling duurzaam eenvoudige montage direct passend',
    brand: 'Moliuoly',
    observed_at: '2026-11-17T13:04:41.807Z',
    source_archive: 'output/phase89/product_checks_amazon_de.json'
  },
  assessment: 'NO_VALID_NEW_EVIDENCE',
  conclusion: 'The archived listing names Nilfisk RE130/RE110/RE100 high-pressure cleaners and brand Moliuoly; it names no STIHL machine. This is the proven Wave 10R Nilfisk conflict explicitly kept excluded by owner policy. Wave 10X activated the two rows through Route B without the non-STIHL manufacturer exclusion. Corrected in Wave 10Y by an individual QA suspension of only this part|marketplace|ASIN combination.',
  correction: {
    mechanism: 'data/affiliate/amazon_qa_suspended_offers.json (existing individual QA suspension)',
    reason: 'NON_STIHL_MANUFACTURER_CONFLICT',
    rows: [
      { part_number: '49505100301', marketplace: 'amazon.nl', asin: 'B0HN7SMWL3' },
      { part_number: '49505100301', marketplace: 'amazon.de', asin: 'B0HN7SMWL3' }
    ],
    existing_qa_suspensions_preserved: 10
  }
};

const report = {
  schema_version: 'wave10y-amazon-reevaluation-v1',
  generated_at: new Date().toISOString(),
  production_snapshot: {
    generated_at: snapshot.generatedAt || null,
    buyable_parts: buyable.size
  },
  policy: {
    matching_policy_changed: false,
    creators_api_used: false,
    captcha_bypassed: false,
    multipack_rule_unchanged: true,
    existing_qa_suspensions_preserved: true
  },
  needs_evidence: {
    rows: needsRows.length,
    unique_parts: needsByPart.size,
    zero_buy_parts: needsZeroBuy.length,
    zero_buy_parts_list: needsZeroBuy,
    zero_buy_rows: needsZeroBuyRows,
    rows_by_reason: needsByReason,
    official_kit_catalog_parts_in_needs: officialKitParts.length,
    multipack_rows: multipackRows.length,
    multipack_rule: 'Existing policy: a multipack is not activated as a single piece; the Phase 116 test requires multipacks to stay NEEDS_EVIDENCE.'
  },
  recovered_complete_machine_rows: {
    rows: recovered.length,
    unique_parts: recoveredParts.length,
    all_parts_buyable_in_production: recovered.every(row => row.part_buyable_now),
    rows: recovered
  },
  product_check_archive_zero_buy: {
    evaluated_candidates: archive.candidates.length,
    statuses_for_zero_buy_parts: archiveStatuses,
    ready_rows: archiveZeroBuy.length
  },
  search_hit_archive_zero_buy: {
    total_hits: hits.hits.length,
    zero_buy_parts_with_hits: zeroBuyHitStats.zero_buy_parts_with_hits,
    zero_buy_hits_evaluated: zeroBuyHitStats.evaluated,
    statuses_all_hits: searchHitStatuses,
    ready_rows: readyHitRows.length
  },
  ready_zero_buy: {
    total: readyZeroBuy.length,
    available_not_excluded: readyAvailable.length,
    excluded: readyZeroBuy.filter(row => row.excluded).map(row => ({
      part_number: row.part_number,
      asin: row.asin,
      marketplace: row.marketplace,
      exclusion_reason: row.exclusion_reason
    })),
    rows: readyZeroBuy.map(({ candidate, ...rest }) => rest)
  },
  part_49505100301_review: nilfiskReview
};
writeJson(path.join(outDir, 'reevaluation.json'), report);
if (readyAvailable.length > 0) {
  writeJson(path.join(outDir, 'ready_candidates.json'), readyAvailable);
}
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'reevaluation.json')),
  needs_rows: report.needs_evidence.rows,
  needs_zero_buy_parts: report.needs_evidence.zero_buy_parts,
  recovered_rows: report.recovered_complete_machine_rows.rows,
  recovered_all_buyable: report.recovered_complete_machine_rows.all_parts_buyable_in_production,
  archive_zero_statuses: archiveStatuses,
  search_hit_zero_ready: readyHitRows.length,
  ready_zero_buy_total: readyZeroBuy.length,
  ready_zero_buy_available: readyAvailable.length,
  ready_zero_buy_excluded: report.ready_zero_buy.excluded
}, null, 2));
