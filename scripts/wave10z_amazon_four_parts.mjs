#!/usr/bin/env node
/**
 * Wave 10Z — re-evaluation of the four remaining Amazon zero-buy
 * NEEDS_EVIDENCE parts, using existing archives and the central matching
 * engine only. No matching-policy change, no live Amazon calls, no Creators
 * API calls, no activation (Agent 1 remains owner of Amazon activation).
 *
 * Targets: 41281400601, 11480201205, 11330201200, 00883421006.
 * Output: output/wave10z/amazon/four_parts.json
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
  loadLocalRegistry,
  normalizePart,
  scanSearchHitArchive
} from './wave10u_first_buy_coverage.mjs';

const TARGETS = ['41281400601', '11480201205', '11330201200', '00883421006'];
const targetSet = new Set(TARGETS);
const outDir = path.join(projectRoot, 'output/wave10z/amazon');
fs.mkdirSync(outDir, { recursive: true });

const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const normAsin = value => String(value || '').trim().toUpperCase();
const candidateKeyOf = (part, marketplace, asin) => `${part}|${String(marketplace || '').toLowerCase()}|${normAsin(asin)}`;

const snapshot = readJson(path.join(projectRoot, 'output/wave10z/prod/buyable_before.json'))
  || readJson(path.join(projectRoot, 'output/wave10y/prod/buyable_before.json'));
if (!snapshot) throw new Error('Missing production buyable snapshot.');
const buyable = new Set((snapshot.buyable_part_numbers || []).map(normalizePart));
const deliveryMarkets = snapshot.delivery_markets_by_part || {};
const marketplaceByPart = snapshot.marketplace_by_part || {};
const catalog = readJson(path.join(projectRoot, 'data/parts_catalog.json'), { parts: [] });
const catalogParts = Array.isArray(catalog) ? catalog : (catalog.parts || []);
const catalogByPart = new Map(catalogParts.map(part => [normalizePart(part.part_number), part]));

const env = buildEngineEnv(process.env);
const registry = loadLocalRegistry(projectRoot);
const nowMs = Date.now();

const candidatesByPart = new Map(TARGETS.map(pn => [pn, new Map()]));
const addCandidate = (pn, marketplace, asin, candidate, source) => {
  const part = normalizePart(pn);
  if (!targetSet.has(part) || !asin) return;
  const key = candidateKeyOf(part, marketplace, asin);
  const existing = candidatesByPart.get(part).get(key);
  if (existing) {
    if (!existing.sources.includes(source)) existing.sources.push(source);
    return;
  }
  candidatesByPart.get(part).set(key, {
    part_number: part,
    marketplace: String(marketplace || '').toLowerCase(),
    asin: normAsin(asin),
    candidate: { ...candidate, part_number: part, marketplace: String(marketplace || '').toLowerCase(), asin: normAsin(asin) },
    sources: [source]
  });
};

// 1. NEEDS_EVIDENCE rows (the four-part queue itself).
const needs = readJson(path.join(projectRoot, 'output/wave10x/amazon/needs_evidence_items.json'), { items: [] });
const needsRows = (needs.items || []).filter(row => targetSet.has(normalizePart(row.part_number)));
for (const row of needsRows) {
  addCandidate(row.part_number, row.marketplace, row.asin, row.candidate || {}, 'needs_evidence_queue');
}

// 2. Verified Amazon registry rows (all existing rows for the four parts).
const registryOffers = Array.isArray(registry) ? registry : (registry.offers || []);
for (const offer of registryOffers) {
  const pn = normalizePart(offer?.part_number);
  if (!targetSet.has(pn)) continue;
  addCandidate(pn, offer.marketplace, offer.asin, offer, 'verified_amazon_registry');
}

// 3. Product-check evidence archive (existing captures only).
const archive = readEvidenceArchiveSource({ maxCandidates: 20000 });
const observationIndex = buildObservationIndex({ root: projectRoot });
for (const raw of archive.candidates) {
  const pn = normalizePart(raw?.part_number);
  if (!targetSet.has(pn)) continue;
  const enriched = enrichCandidate(raw, observationIndex, { now: nowMs }).candidate;
  addCandidate(pn, enriched.marketplace, enriched.asin, enriched, 'product_check_archive');
}

// 4. Search-hit capture archive (alternative ASINs from existing captures only).
const hits = scanSearchHitArchive(projectRoot);
for (const hit of hits.hits || []) {
  const pn = normalizePart(hit.part);
  if (!targetSet.has(pn)) continue;
  const candidate = candidateFromSearchHit(hit);
  addCandidate(pn, candidate.marketplace, candidate.asin, candidate, 'search_hit_archive');
}

// 5. Evaluate every candidate through the unchanged central matching engine.
const parts = [];
for (const pn of TARGETS) {
  const cat = catalogByPart.get(pn) || {};
  const rows = [];
  for (const entry of candidatesByPart.get(pn).values()) {
    let evaluation;
    try {
      evaluation = evaluateAmazonCandidate({ candidate: { ...entry.candidate }, registry, env, now: nowMs });
    } catch (error) {
      evaluation = { status: 'EVALUATION_ERROR', reasons: [String(error?.message || error)], offer: null };
    }
    rows.push({
      key: candidateKeyOf(pn, entry.marketplace, entry.asin),
      marketplace: entry.marketplace,
      asin: entry.asin,
      sources: entry.sources,
      title: entry.candidate.product_title || entry.candidate.title || entry.candidate.product_name || '',
      brand: entry.candidate.brand || entry.candidate.manufacturer || null,
      package_quantity: entry.candidate.package_quantity ?? null,
      status: evaluation.status,
      reasons: evaluation.reasons || [],
      offer_ready: Boolean(evaluation.offer)
    });
  }
  const ready = rows.filter(row => row.status === 'READY_FOR_ACTIVATION');
  const statusCounts = {};
  for (const row of rows) statusCounts[row.status] = (statusCounts[row.status] || 0) + 1;
  parts.push({
    part_number: pn,
    catalog_part_name: cat.part_name || cat.part_name_normalized || null,
    catalog_part_name_de: cat.part_name_de || null,
    production_buyable: buyable.has(pn),
    delivery_markets: deliveryMarkets[pn] || [],
    marketplaces_in_production: marketplaceByPart[pn] || [],
    candidate_count: rows.length,
    status_counts: statusCounts,
    ready_candidates: ready.length,
    rows,
    conclusion: ready.length > 0 ? 'READY_FOR_AGENT1_ACTIVATION' : 'NO_NEW_READY_OFFER'
  });
}

// 6. Preserve the individual QA correction for 49505100301 and report the QA file state.
const qa = readJson(path.join(projectRoot, 'data/affiliate/amazon_qa_suspended_offers.json'), {});
const suspended = Array.isArray(qa.suspended_offers) ? qa.suspended_offers : [];
const nilfiskRows = suspended.filter(row => normalizePart(row.part_number) === '49505100301');

const report = {
  schema_version: 'wave10z-amazon-four-parts-v1',
  generated_at: new Date().toISOString(),
  production_snapshot: {
    generated_at: snapshot.generatedAt || snapshot.generated_at || null,
    buyable_parts: buyable.size
  },
  targets: TARGETS,
  policy: {
    matching_policy_changed: false,
    local_delivery_rules_unchanged: true,
    creators_api_used: false,
    live_amazon_calls: 0,
    activation_performed: false,
    activation_owner: 'Agent 1',
    existing_qa_correction_49505100301_preserved: nilfiskRows.length > 0,
    qa_suspended_offers_total: suspended.length,
    qa_suspended_49505100301_rows: nilfiskRows.length
  },
  sources_scanned: [
    'output/wave10x/amazon/needs_evidence_items.json',
    'data/affiliate/verified_amazon_registry.json',
    'product-check evidence archive',
    'search-hit capture archive',
    'data/affiliate/amazon_qa_suspended_offers.json'
  ],
  summary: {
    target_parts: TARGETS.length,
    zero_buy_targets: parts.filter(part => !part.production_buyable).length,
    total_candidates_evaluated: parts.reduce((sum, part) => sum + part.candidate_count, 0),
    ready_candidates: parts.reduce((sum, part) => sum + part.ready_candidates, 0),
    parts_with_new_ready_offer: parts.filter(part => part.ready_candidates > 0).length,
    conclusion: parts.some(part => part.ready_candidates > 0)
      ? 'READY_FOR_AGENT1_REVIEW'
      : 'NO_NEW_READY_OFFER_FROM_EXISTING_SOURCES'
  },
  parts
};

writeJson(path.join(outDir, 'four_parts.json'), report);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'four_parts.json')),
  summary: report.summary,
  parts: parts.map(part => ({
    part_number: part.part_number,
    catalog_part_name: part.catalog_part_name,
    candidates: part.candidate_count,
    status_counts: part.status_counts,
    conclusion: part.conclusion
  })),
  qa: report.policy
}, null, 2));
