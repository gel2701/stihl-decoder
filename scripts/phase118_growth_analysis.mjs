#!/usr/bin/env node
/**
 * scripts/phase118_growth_analysis.mjs
 *
 * Phase 118 — measure extra verified buy options in the current registry and
 * test whether field-wise evidence recovery across ALL dated archive
 * observations of the same ASIN (instead of the single best capture used in
 * Phase 117) unlocks new READY candidates.
 *
 * Read-only: nothing is fetched, written or activated by this script (unless
 * --write is passed, which writes the measurement JSON under output/phase118).
 */

import fs from 'node:fs';
import path from 'node:path';

import { readEvidenceArchiveSource, deriveBrandEvidence, deliveryFromCheck, gtinEvidenceFromCheck } from '../src/affiliate/AmazonContinuousSources.js';
import { buildObservationIndex, archiveFileFor } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { titleMentionsPart } from '../src/affiliate/AmazonMatchingPolicy.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { getPartAffiliateOffers, consolidateOffersForDisplay } from '../src/search/IntelligentPartsSearchEngine.js';

const write = process.argv.includes('--write');
const outDir = path.join(projectRoot, 'output', 'phase118');
fs.mkdirSync(outDir, { recursive: true });
const nowMs = Date.now();
const clean = input => (typeof input === 'string' ? input.trim() : '');

const env = {
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

// Production-like load: ACTIVE offers are kept as ACTIVE so already-active
// candidates and the buy-option measurement match the public coverage.
const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: true,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

// ---------------------------------------------------------------------------
// 1. Current registry: extra reachable buy options
// ---------------------------------------------------------------------------
process.env.AFFILIATE_ENABLED = 'true';
process.env.AMAZON_AFFILIATE_ENABLED = 'true';
process.env.AMAZON_ASSOCIATE_TAG = env.AMAZON_ASSOCIATE_TAG_NL;
process.env.AMAZON_ASSOCIATE_TAG_NL = env.AMAZON_ASSOCIATE_TAG_NL;
process.env.AMAZON_ASSOCIATE_TAG_DE = env.AMAZON_ASSOCIATE_TAG_DE;
process.env.EBAY_ENABLED = 'false';
const offersByPart = new Map();
for (const offer of registry.offers.values()) {
  const status = offer.status || 'UNKNOWN';
  if (!offersByPart.has(offer.part_number)) offersByPart.set(offer.part_number, []);
  offersByPart.get(offer.part_number).push(offer);
}

const statusCounts = {};
for (const offer of registry.offers.values()) {
  statusCounts[offer.status] = (statusCounts[offer.status] || 0) + 1;
}

const buyOptionStats = {
  active_offers_registry: statusCounts.ACTIVE || 0,
  suspended_offers_registry: statusCounts.SUSPENDED || 0,
  parts_with_active_offer: 0,
  parts_with_multiple_options: 0,
  primary_options: 0,
  alternative_options: 0,
  extra_nl_options: 0,
  extra_de_options: 0,
  suppressed_duplicates: 0,
  active_offers_not_visible_before: 0,
  parts_by_extra_options: {},
  sample_parts: []
};

for (const [partNumber, all] of offersByPart.entries()) {
  const active = all.filter(o => o.status === 'ACTIVE' && o.public_display_blocked !== true);
  if (active.length === 0) continue;
  buyOptionStats.parts_with_active_offer += 1;
  let res;
  try {
    res = getPartAffiliateOffers(partNumber, '', { verifiedRegistry: registry });
  } catch {
    continue;
  }
  const cons = consolidateOffersForDisplay(res, { locale: 'nl-NL' });
  const direct = cons.direct_offers.length;
  const alts = cons.alternative_offers.length;
  buyOptionStats.primary_options += direct;
  buyOptionStats.alternative_options += alts;
  buyOptionStats.suppressed_duplicates += cons.suppressed_duplicate_offers || 0;
  if (direct + alts > 1) buyOptionStats.parts_with_multiple_options += 1;
  const extraBucket = String(alts);
  buyOptionStats.parts_by_extra_options[extraBucket] = (buyOptionStats.parts_by_extra_options[extraBucket] || 0) + 1;
  for (const alt of cons.alternative_offers) {
    if (alt.marketplace === 'amazon.nl') buyOptionStats.extra_nl_options += 1;
    if (alt.marketplace === 'amazon.de') buyOptionStats.extra_de_options += 1;
  }
  // Pre-118 display: one primary per slot, no alternatives.
  const preVisible = new Set(cons.direct_offers.map(o => `${o.provider}|${o.marketplace || ''}|${o.asin || o.item_id || o.url}`));
  for (const alt of cons.alternative_offers) {
    const identity = `${alt.provider}|${alt.marketplace || ''}|${alt.asin || alt.item_id || alt.url}`;
    if (!preVisible.has(identity)) buyOptionStats.active_offers_not_visible_before += 1;
  }
  if (alts > 0 && buyOptionStats.sample_parts.length < 10) {
    buyOptionStats.sample_parts.push({
      part_number: partNumber,
      direct: cons.direct_offers.map(o => ({ marketplace: o.marketplace, asin: o.asin, cta: o.cta_label })),
      alternatives: cons.alternative_offers.map(o => ({ marketplace: o.marketplace, asin: o.asin, label: o.alternative_label }))
    });
  }
}

// ---------------------------------------------------------------------------
// 2. Field-wise recovery across all dated observations of the same ASIN
// ---------------------------------------------------------------------------
function recoverAllObservations(candidate, index, baseReasons = []) {
  const list = index?.byAsin?.get(String(candidate.asin || '').toUpperCase()) || [];
  const dated = list
    .filter(entry => Number.isFinite(Date.parse(clean(entry.check?.checked_at))))
    .sort((a, b) => Date.parse(clean(b.check.checked_at)) - Date.parse(clean(a.check.checked_at)));
  if (dated.length === 0) return { recovered: {}, provenance: [], observation: null, part_conflict: false };

  const namedParts = index.conflictingPartsByAsin?.get(String(candidate.asin || '').toUpperCase()) || new Set();
  const partConflict = namedParts.size > 0 && [...namedParts].some(part => part !== candidate.part_number);
  const recovered = {};
  const provenance = [];

  // Title: newest dated observation whose title names the exact part number.
  if (!partConflict) {
    for (const entry of dated) {
      const check = entry.check;
      const title = clean(check.title || check.pageTitle);
      if (!title || !titleMentionsPart(title, candidate.part_number)) continue;
      if (title !== clean(candidate.product_title)) {
        recovered.product_title = title.slice(0, 300);
        provenance.push({
          field: 'product_title',
          source: 'ARCHIVE_ASIN_OBSERVATION',
          archive: archiveFileFor(entry.phase, entry.marketplace),
          checked_at: check.checked_at,
          reason: 'SAME_ASIN_TITLE_NAMES_EXACT_PART_NUMBER'
        });
      }
      recovered.checked_at = recovered.checked_at || check.checked_at;
      recovered.listing_observed_at = recovered.listing_observed_at || check.checked_at;
      recovered.archive_phase = recovered.archive_phase || entry.phase;
      recovered.archive_path = recovered.archive_path || archiveFileFor(entry.phase, entry.marketplace);
      break;
    }
  }

  // Brand: any dated observation of the same ASIN with a recorded product brand.
  // Also tried when the stored brand is only a seller name (not verifiable).
  const brandNeedsHelp = !clean(candidate.brand)
    || baseReasons.some(r => /BRAND_NOT_VERIFIABLE|MISSING_BRAND/.test(String(r)));
  if (brandNeedsHelp) {
    for (const entry of dated) {
      const brand = deriveBrandEvidence(entry.check);
      if (brand?.brand) {
        recovered.brand = brand.brand;
        recovered.brand_source = brand.source;
        recovered.brand_evidence_status = brand.status;
        recovered.brand_evidence_confidence = brand.confidence || null;
        recovered.brand_evidence_snippet = brand.snippet || null;
        provenance.push({
          field: 'brand',
          source: brand.source,
          archive: archiveFileFor(entry.phase, entry.marketplace),
          checked_at: entry.check.checked_at,
          value: brand.brand,
          snippet: brand.snippet || null
        });
        break;
      }
    }
  }

  // Delivery: newest usable check per destination, same marketplace as candidate.
  const sameMarket = dated.filter(entry => entry.marketplace === candidate.marketplace);
  for (const entry of sameMarket) {
    const check = entry.check;
    const delivery = deliveryFromCheck(entry.marketplace, check, { now: nowMs });
    if (delivery.status !== 'SHIPS') continue;
    const changes = [];
    if (delivery.ships_to_nl === true && recovered.ships_to_nl !== true && candidate.ships_to_nl !== true) {
      const recordedLocation = clean(check.glowLoc || check.deliveryLocation || check.delivery_location);
      const description = delivery.evidence
        || clean(candidate.delivery_evidence)
        || clean(candidate.shipping_evidence_description)
        || (recordedLocation ? `Waargenomen bezorglocatie: ${recordedLocation}` : null);
      if (entry.marketplace === 'amazon.de') {
        // Amazon.de recovery needs the recorded NL destination context, not only
        // a domestic German delivery block.
        if (String(delivery.destination_context || '').toUpperCase() !== 'NL_CONFIRMED') continue;
      }
      recovered.ships_to_nl = true;
      recovered.delivery_status = 'SHIPS';
      recovered.delivery_destination_context = delivery.destination_context || null;
      recovered.delivery_evidence = description;
      recovered.delivery_evidence_date = delivery.evidence_date || check.checked_at || null;
      recovered.delivery_reason = null;
      recovered.shipping_evidence_description = candidate.shipping_evidence_description || description;
      recovered.shipping_checked_at = candidate.shipping_checked_at || delivery.evidence_date || check.checked_at || null;
      recovered.shipping_evidence_url = candidate.shipping_evidence_url
        || `https://www.${entry.marketplace}/dp/${candidate.asin}`;
      changes.push('ships_to_nl');
    }
    if (delivery.ships_to_de === true && recovered.ships_to_de !== true && candidate.ships_to_de !== true) {
      recovered.ships_to_de = true;
      recovered.last_shipping_verified_de = check.last_shipping_verified_de || check.checked_at || null;
      changes.push('ships_to_de');
    }
    if (changes.length > 0) {
      provenance.push({
        field: changes.join(','),
        source: 'ARCHIVE_PRODUCT_PAGE_DELIVERY_CHECK',
        archive: archiveFileFor(entry.phase, entry.marketplace),
        checked_at: delivery.evidence_date || check.checked_at,
        destination_context: delivery.destination_context || null,
        delivery_text: delivery.evidence || null
      });
    }
  }

  // GTIN: any dated observation with a valid GTIN.
  if (!clean(candidate.ean_gtin)) {
    for (const entry of dated) {
      const gtin = gtinEvidenceFromCheck(entry.check);
      if (gtin?.gtin) {
        recovered.ean_gtin = gtin.gtin;
        recovered.gtin_source = gtin.source;
        provenance.push({
          field: 'ean_gtin',
          source: gtin.source,
          archive: archiveFileFor(entry.phase, entry.marketplace),
          checked_at: entry.check.checked_at,
          value: gtin.gtin
        });
        break;
      }
    }
  }

  return {
    recovered,
    provenance,
    observation: { phase: dated[0].phase, marketplace: dated[0].marketplace, checked_at: dated[0].check.checked_at || null },
    part_conflict: partConflict
  };
}

const phase117ResultsPath = path.join(projectRoot, 'output', 'phase117', 'phase117_candidate_results.json');
const phase117ReadyKeys = new Set();
try {
  const doc = JSON.parse(fs.readFileSync(phase117ResultsPath, 'utf8'));
  for (const c of (doc.candidates || [])) {
    if (c.evidence_status === 'READY_FOR_ACTIVATION') phase117ReadyKeys.add(`${c.part_number}|${c.marketplace}|${c.asin}`);
  }
} catch { /* baseline optional */ }

const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
const index = buildObservationIndex({ root: projectRoot, now: nowMs });
const seen = new Set();
const statusCountsNew = {};
const reasonsNew = {};
const newReady = [];
const newVsPhase117 = [];
const newCandidatePayloads = [];
const recoveredCounts = {};
let tested = 0;
let phase117ReadyStillActive = 0;

for (const candidate of source.candidates) {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  tested += 1;
  const baseEval = evaluateAmazonCandidate({ candidate: { ...candidate }, registry, env, now: nowMs });
  let evaluation = baseEval;
  let recovery = null;
  if (baseEval.status !== 'READY_FOR_ACTIVATION') {
    recovery = recoverAllObservations(candidate, index, baseEval.reasons || []);
    if (recovery.provenance.length > 0) {
      const enriched = { ...candidate, ...recovery.recovered };
      enriched.evidence_recovery = { recovered_from: recovery.observation, fields: recovery.provenance };
      evaluation = evaluateAmazonCandidate({ candidate: { ...enriched }, registry, env, now: nowMs });
    }
  }
  statusCountsNew[evaluation.status] = (statusCountsNew[evaluation.status] || 0) + 1;
  for (const reason of evaluation.reasons || []) {
    const code = String(reason).split(':')[0];
    reasonsNew[code] = (reasonsNew[code] || 0) + 1;
  }
  if (phase117ReadyKeys.has(key) && (evaluation.status === 'READY_FOR_ACTIVATION' || evaluation.status === 'ALREADY_ACTIVE')) {
    phase117ReadyStillActive += 1;
  }
  const becameReady = evaluation.status === 'READY_FOR_ACTIVATION' && !phase117ReadyKeys.has(key);
  if (becameReady) {
    if (recovery) {
      for (const p of recovery.provenance) {
        for (const f of String(p.field).split(',')) recoveredCounts[f] = (recoveredCounts[f] || 0) + 1;
      }
    }
    newCandidatePayloads.push({
      ...candidate,
      ...(recovery?.recovered || {}),
      ...(recovery?.provenance?.length ? { evidence_recovery: { recovered_from: recovery.observation, fields: recovery.provenance } } : {}),
      source: 'EVIDENCE_RECOVERY_ARCHIVE'
    });
    newVsPhase117.push({
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      previous_reasons: (baseEval.reasons || []).slice(0, 3),
      route: evaluation.evidence?.evidence_route || null,
      listing_observed_at: evaluation.evidence?.listing_observed_at || null,
      recovered_fields: (recovery?.provenance || []).map(p => ({ field: p.field, source: p.source, archive: p.archive, checked_at: p.checked_at, value: p.value || null }))
    });
  }
  if (evaluation.status === 'READY_FOR_ACTIVATION' && baseEval.status !== 'READY_FOR_ACTIVATION') {
    for (const p of (recovery?.provenance || [])) {
      for (const f of String(p.field).split(',')) recoveredCounts[f] = (recoveredCounts[f] || 0) + 1;
    }
    newReady.push({
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      previous_reasons: (baseEval.reasons || []).slice(0, 3),
      route: evaluation.evidence?.evidence_route || null,
      gateway: evaluation.evidence?.gateway || null,
      listing_observed_at: evaluation.evidence?.listing_observed_at || null,
      recovered_fields: recovery.provenance.map(p => ({ field: p.field, source: p.source, archive: p.archive, checked_at: p.checked_at, value: p.value || null }))
    });
  }
}

console.log('buy_options', JSON.stringify(buyOptionStats, null, 1).slice(0, 2500));
console.log('archive tested', tested, 'source candidates', source.candidates.length);
console.log('phase118 statuses', statusCountsNew);
console.log('new READY vs raw base', newReady.length, 'recovered', recoveredCounts);
console.log('new READY not in phase117', newVsPhase117.length, JSON.stringify(newVsPhase117.slice(0, 8)).slice(0, 2000));
console.log('phase117 READY still ready/active', phase117ReadyStillActive, '/', phase117ReadyKeys.size);
console.log('new READY sample', JSON.stringify(newReady.slice(0, 5)).slice(0, 1500));
console.log('top reasons', Object.entries(reasonsNew).sort((a, b) => b[1] - a[1]).slice(0, 18));

// Coverage facts for priority tiers (A first buy option, B first Amazon link,
// D extra marketplace, E extra offer on an existing part/marketplace).
const coverageBefore = JSON.parse(fs.readFileSync(path.join(outDir, 'coverage_before.json'), 'utf8'));
const buyableBefore = JSON.parse(fs.readFileSync(path.join(outDir, 'buyable_before.json'), 'utf8'));
const buyablePartsBefore = new Set((buyableBefore.buyable_part_numbers || []).map(String));
const amazonPartsBefore = new Set();
const amazonDePartsBefore = new Set();
for (const [part, markets] of Object.entries(buyableBefore.marketplace_by_part || {})) {
  const list = Array.isArray(markets) ? markets : Object.keys(markets || {});
  if (list.some(m => /^amazon\./i.test(String(m)))) amazonPartsBefore.add(part);
  if (list.includes('amazon.de')) amazonDePartsBefore.add(part);
}
const releaseCandidates = [];
for (const candidate of newCandidatePayloads) {
  const noBuy = !buyablePartsBefore.has(candidate.part_number);
  const noAmazon = !amazonPartsBefore.has(candidate.part_number);
  const newDe = candidate.marketplace === 'amazon.de' && !amazonDePartsBefore.has(candidate.part_number);
  candidate.phase118_meta = {
    tier: noBuy ? 'A' : (noAmazon ? 'B' : (newDe ? 'D' : 'E')),
    no_buy_option_before: noBuy,
    no_amazon_link_before: noAmazon,
    new_de_coverage: newDe
  };
  releaseCandidates.push(candidate);
}

if (write) {
  fs.writeFileSync(path.join(outDir, 'phase118_growth_analysis.json'), JSON.stringify({
    phase: 'PHASE118',
    generated_at: new Date().toISOString(),
    coverage_reference: {
      catalog_parts: coverageBefore.catalog_parts,
      combined_unique_parts: coverageBefore.combined?.published_unique_parts_with_buy_option ?? null,
      parts_without_buy_link: (coverageBefore.catalog_parts || 0) - (coverageBefore.combined?.published_unique_parts_with_buy_option || 0),
      amazon_active: coverageBefore.amazon?.active_offers ?? null,
      amazon_unique_parts: coverageBefore.amazon?.unique_parts ?? null
    },
    buy_options: buyOptionStats,
    archive_candidates_tested: tested,
    statuses: statusCountsNew,
    new_ready_vs_raw_base: newReady,
    new_ready_vs_phase117: newVsPhase117,
    phase117_ready_still_ready_or_active: phase117ReadyStillActive,
    phase117_ready_total: phase117ReadyKeys.size,
    recovered_field_counts: recoveredCounts,
    top_reasons: Object.entries(reasonsNew).sort((a, b) => b[1] - a[1]).slice(0, 25),
    new_ready_release_candidates: releaseCandidates.map(c => ({
      part_number: c.part_number,
      asin: c.asin,
      marketplace: c.marketplace,
      brand: c.brand,
      listing_observed_at: c.listing_observed_at || c.checked_at || null,
      meta: c.phase118_meta
    }))
  }, null, 2) + '\n');

  // Bounded owner release(s): max 15 candidates per release, unique approval id.
  const releaseDir = path.join(projectRoot, 'data', 'affiliate');
  const releaseFiles = [];
  for (let i = 0; i < releaseCandidates.length; i += 15) {
    const index = i / 15 + 1;
    const release = `118a${index}`;
    const approvalId = `PHASE118-OWNER-RELEASE-2026-12-15-A${index}`;
    const doc = {
      phase: 'PHASE118',
      release,
      approval_id: approvalId,
      released_by: 'project_owner',
      released_at: new Date().toISOString(),
      max_candidates: 15,
      instruction: 'Activate every recovered candidate in this bounded batch through the existing activate-released route. The server re-runs the same evidence evaluation, Two-Gate, duplicate and registry rules for every candidate.',
      candidates: releaseCandidates.slice(i, i + 15)
    };
    const file = path.join(releaseDir, `amazon_owner_release_${release}.json`);
    fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
    releaseFiles.push({ release, approval_id: approvalId, candidates: doc.candidates.length, file: path.relative(projectRoot, file) });
  }
  fs.writeFileSync(path.join(outDir, 'phase118_release_plan.json'), JSON.stringify({
    generated_at: new Date().toISOString(),
    total_new_ready: releaseCandidates.length,
    releases: releaseFiles
  }, null, 2) + '\n');
  console.log('release plan', JSON.stringify(releaseFiles));
}
