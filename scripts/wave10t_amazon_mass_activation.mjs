#!/usr/bin/env node
/**
 * Wave 10T — Amazon Mass Activation & German Delivery Recovery.
 *
 * Re-evaluates the full evidence archive through the existing central
 * `evaluateAmazonCandidate()` under the owner policy "Amazon Local Delivery
 * First" (Wave 10T), deduplicates against the newest live production baseline
 * and every earlier owner release, ranks the remaining READY stock by the six
 * commercial priorities and writes bounded max-15 owner release documents.
 *
 * Read-only by default. Pass `--write-releases` to write
 * `data/affiliate/amazon_owner_release_wave10tN.json`.
 *
 * Usage:
 *   node scripts/wave10t_amazon_mass_activation.mjs
 *   node scripts/wave10t_amazon_mass_activation.mjs --write-releases
 *   node scripts/wave10t_amazon_mass_activation.mjs --max-rows=600 --write-releases
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { loadGermanDeliveryEvidence } from '../src/affiliate/GermanDeliveryEvidenceLedger.js';

export const MAX_PER_RELEASE = 15;
export const RELEASE_PREFIX = 'wave10t';
export const APPROVAL_PREFIX = 'WAVE10T-OWNER-RELEASE-2026-12-27';
export const LOCAL_DELIVERY_POLICY_VERSION = 'WAVE10T-LOCAL-MARKETPLACE-FIRST-2026-12-27';

export const COMMERCIAL_CATEGORIES = {
  FIRST_BUY_LINK: { priority: 1, label: 'FIRST_DIRECT_BUY_LINK_FOR_PART' },
  FIRST_DE_BUY: { priority: 2, label: 'FIRST_GERMAN_BUY_OPPORTUNITY' },
  FIRST_NL_BUY: { priority: 3, label: 'FIRST_DUTCH_BUY_OPPORTUNITY' },
  FIRST_AMAZON_LINK: { priority: 4, label: 'FIRST_AMAZON_BUY_LINK' },
  PRIORITY_PART: { priority: 5, label: 'MAINTENANCE_OR_GSC_PRIORITY_PART' },
  EXTRA_OFFER: { priority: 6, label: 'EXTRA_CORRECT_OFFER' }
};

// Proven product conflicts stay blocked (same set as Wave 10R/10S).
export const CONFLICT_PARTS = new Map([
  ['49505100301', 'Listing names Nilfisk RE-series machines instead of STIHL; proven conflict (Wave 10R)']
]);

export const CONFLICT_ASINS = new Map([
  ['41440300400|B075GHJH5J', 'Listing is a Bohrcraft DIN 371 M4 tap drill bit with coincident number; catalog part 41440300400 is a crankshaft'],
  ['00006421206|B0GJTSM5CF', 'Listing states .404 8T rim sprocket; catalog part 00006421206 is .404 7T'],
  ['11216402001|B0BLGVNQPQ', 'Listing states 7T clutch drum; catalog part 11216402001 is .325 8T'],
  ['12066421301|B0HRJ8B959', 'Listing states 3/8 6T sprocket; catalog part 12066421301 is 3/8 Picco 7T']
]);

export function candidateKey(candidate = {}) {
  const part = String(candidate.part_number || '').replace(/[^0-9]/g, '');
  const marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  const asin = String(candidate.asin || '').trim().toUpperCase();
  return `${part}|${marketplace}|${asin}`;
}

export function exclusionForCandidate(candidate = {}, priorReleaseKeys = new Set()) {
  const part = String(candidate.part_number || '').replace(/[^0-9]/g, '');
  if (CONFLICT_PARTS.has(part)) {
    return { blocked: true, reason: `PROVEN_CONFLICT:${CONFLICT_PARTS.get(part)}` };
  }
  const asin = String(candidate.asin || '').trim().toUpperCase();
  if (CONFLICT_ASINS.has(`${part}|${asin}`)) {
    return { blocked: true, reason: `PROVEN_CONFLICT:${CONFLICT_ASINS.get(`${part}|${asin}`)}` };
  }
  if (priorReleaseKeys.has(candidateKey(candidate))) {
    return { blocked: true, reason: 'ALREADY_IN_PRIOR_OWNER_RELEASE' };
  }
  return { blocked: false, reason: null };
}

export function categorizeCommercialNeed(partState = {}, flags = {}) {
  const markets = Array.isArray(partState.marketplaces) ? partState.marketplaces : [];
  const delivery = (Array.isArray(partState.deliveryMarkets) ? partState.deliveryMarkets : []).map(value => String(value).toLowerCase());
  const hasAny = markets.length > 0 || partState.buyable === true;
  const hasAmazon = markets.some(m => String(m).startsWith('amazon.'));
  const hasDe = delivery.includes('de');
  const hasNl = delivery.includes('nl');
  if (!hasAny) return 'FIRST_BUY_LINK';
  if (!hasDe) return 'FIRST_DE_BUY';
  if (!hasNl) return 'FIRST_NL_BUY';
  if (!hasAmazon) return 'FIRST_AMAZON_LINK';
  if (flags.priorityPart === true) return 'PRIORITY_PART';
  return 'EXTRA_OFFER';
}

export function categoryPriority(category) {
  return COMMERCIAL_CATEGORIES[category]?.priority ?? 99;
}

export function categoryLabel(category) {
  return COMMERCIAL_CATEGORIES[category]?.label ?? 'EXTRA_CORRECT_OFFER';
}

const SOURCE_RANK = { TITLE: 0, DESCRIPTION: 1, BULLETS: 1, TECHNICAL_SPECS: 1, OEM_REFERENCE: 1 };

function rowSourceRank(row) {
  const source = row?.listing_part_number_source || row?.offer?.listing_part_number_source || 'UNKNOWN';
  return SOURCE_RANK[source] ?? 2;
}

function rowObservedMs(row) {
  const raw = row?.listing_observed_at || row?.observed_at || row?.checked_at || row?.delivery_evidence_date || row?.candidate?.listing_observed_at || row?.candidate?.checked_at || '';
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

export function rankRows(rows = []) {
  return [...rows].sort((a, b) => {
    const byPriority = categoryPriority(a.category) - categoryPriority(b.category);
    if (byPriority !== 0) return byPriority;
    const bySource = rowSourceRank(a) - rowSourceRank(b);
    if (bySource !== 0) return bySource;
    const byDate = rowObservedMs(b) - rowObservedMs(a);
    if (byDate !== 0) return byDate;
    return String(a.asin || '').localeCompare(String(b.asin || ''));
  });
}

export function selectOnePerPart(rows = []) {
  const sorted = rankRows(rows);
  const seen = new Set();
  const selected = [];
  for (const row of sorted) {
    const part = String(row.part_number || '').replace(/[^0-9]/g, '');
    if (!part || seen.has(part)) continue;
    seen.add(part);
    selected.push(row);
  }
  return selected;
}

export function buildReleases(selected = [], options = {}) {
  const maxPerRelease = Math.min(Number(options.maxPerRelease) || MAX_PER_RELEASE, MAX_PER_RELEASE);
  const prefix = options.releasePrefix || RELEASE_PREFIX;
  const approvalPrefix = options.approvalPrefix || APPROVAL_PREFIX;
  const releasedAt = options.releasedAt || new Date().toISOString();
  const releases = [];
  for (let offset = 0; offset < selected.length; offset += maxPerRelease) {
    const index = releases.length + 1;
    const batch = selected.slice(offset, offset + maxPerRelease);
    const candidates = batch.map(row => buildReleaseCandidate(row));
    releases.push({
      schema_version: '1.0.0',
      phase: 'WAVE10T',
      approval_id: `${approvalPrefix}-R${index}`,
      release_name: `${prefix}${index}`,
      released_by: 'Wave 10T — Amazon Mass Activation & German Delivery Recovery',
      released_at: releasedAt,
      instruction: 'Bounded owner release of max 15 candidates from the full evidence archive under the owner policy Amazon Local Delivery First (LOCAL_MARKETPLACE_DEFAULT). Every candidate is re-evaluated by the central evaluateAmazonCandidate() and runReleasedActivation() at apply time; full archive source fields are preserved.',
      policy: 'AMAZON_LOCAL_DELIVERY_FIRST_LOCAL_MARKETPLACE_DEFAULT',
      delivery_policy_version: LOCAL_DELIVERY_POLICY_VERSION,
      evidence_rules_version: 'PHASE116-2026-12-14',
      matching_policy_version: 'WAVE10R-PRACTICAL-MATCHING-V2',
      max_candidates: maxPerRelease,
      selection_summary: {
        candidates: candidates.length,
        categories: candidates.reduce((acc, candidate) => {
          const key = candidate.wave10t_category || 'UNKNOWN';
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {})
      },
      candidates
    });
  }
  return releases;
}

export function buildReleaseCandidate(row = {}) {
  const candidate = { ...(row.candidate || row) };
  delete candidate.wave10s_category;
  delete candidate.wave10t_category;
  delete candidate.wave10t_flags;
  candidate.part_number = String(candidate.part_number || '').replace(/[^0-9]/g, '');
  candidate.asin = String(candidate.asin || '').trim().toUpperCase();
  candidate.marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  candidate.canonical_part_number = candidate.canonical_part_number || candidate.part_number;
  candidate.searched_part_number = candidate.searched_part_number || candidate.part_number;
  candidate.listing_observed_at = candidate.listing_observed_at
    || candidate.checked_at
    || candidate.delivery_evidence_date
    || null;
  candidate.evidence_route_expected = candidate.evidence_route_expected || 'AMAZON_LISTING_COMPATIBLE';
  candidate.priority = categoryPriority(row.category);
  candidate.priority_label = categoryLabel(row.category);
  candidate.wave10t_category = row.category || null;
  candidate.wave10t_flags = row.flags || null;
  candidate.release_note = `${row.category}${row.part_name ? ` — ${row.part_name}` : ''}${row.listing_part_number_source ? ` (part number in ${row.listing_part_number_source.toLowerCase()})` : ''}`;
  return candidate;
}

function readJson(relPath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectRoot, relPath), 'utf8'));
  } catch {
    return fallback;
  }
}

function readPriorReleaseKeys() {
  const keys = new Set();
  const perRelease = [];
  let files = 0;
  const dir = path.join(projectRoot, 'data', 'affiliate');
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/^amazon_owner_release_.*\.json$/.test(name)) continue;
    // Wave 10T's own generated releases are the output of this analysis, not
    // prior stock; excluding them keeps a rerun idempotent after writing them.
    if (/^amazon_owner_release_wave10t\d+\.json$/.test(name)) continue;
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      const candidates = Array.isArray(doc.candidates) ? doc.candidates : [];
      for (const item of candidates) keys.add(candidateKey(item));
      perRelease.push({ file: `data/affiliate/${name}`, candidates: candidates.length });
      files += 1;
    } catch { /* ignore unreadable release document */ }
  }
  return { keys, files, perRelease };
}

function partNameFor(part) {
  try {
    const entry = PartCatalogResolver.resolvePartNumber(part);
    return String(entry?.part_name_normalized || entry?.part_name || entry?.name || '') || null;
  } catch {
    return null;
  }
}

function readMaintenanceParts() {
  const parts = new Set();
  const doc = readJson('data/maintenance_commerce.json', {});
  for (const model of Object.values(doc?.models || {})) {
    for (const item of (Array.isArray(model?.items) ? model.items : [])) {
      for (const part of (Array.isArray(item?.parts) ? item.parts : [])) {
        const normalized = String(part?.part_number || '').replace(/[^0-9]/g, '');
        if (normalized.length === 11) parts.add(normalized);
      }
    }
  }
  return parts;
}

function readGscPriorityParts() {
  const parts = new Set();
  const doc = readJson('output/phase112_wave6/GSC_COMMERCIAL_WORKQUEUE.json', {});
  for (const row of (Array.isArray(doc?.priority_zero_link_top500) ? doc.priority_zero_link_top500 : [])) {
    const normalized = String(row?.part_number || '').replace(/[^0-9]/g, '');
    if (normalized.length === 11) parts.add(normalized);
  }
  return parts;
}

function readWave10sReassessed(registry, env, nowMs) {
  const dir = path.join(projectRoot, 'data', 'affiliate');
  const rows = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/^amazon_owner_release_wave10s\d+\.json$/.test(name)) continue;
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      for (const candidate of (Array.isArray(doc.candidates) ? doc.candidates : [])) rows.push(candidate);
    } catch { /* ignore */ }
  }
  const result = {
    released_rows: rows.length,
    reevaluated: 0,
    statuses: {},
    amazon_de_rows: 0,
    amazon_de_delivery_basis: {},
    amazon_de_with_actual_german_evidence: 0,
    amazon_de_with_local_default: 0,
    amazon_de_refused: 0,
    amazon_de_not_ready: 0
  };
  for (const candidate of rows) {
    const evaluation = evaluateAmazonCandidate({ candidate: { ...candidate }, registry, env, now: nowMs });
    result.reevaluated += 1;
    result.statuses[evaluation.status] = (result.statuses[evaluation.status] || 0) + 1;
    if (String(candidate.marketplace || '').toLowerCase() !== 'amazon.de') continue;
    result.amazon_de_rows += 1;
    if (evaluation.status !== 'READY_FOR_ACTIVATION') {
      result.amazon_de_not_ready += 1;
      continue;
    }
    const offer = evaluation.offer || {};
    const basis = offer.delivery_basis_de || offer.delivery_basis || 'UNKNOWN';
    result.amazon_de_delivery_basis[basis] = (result.amazon_de_delivery_basis[basis] || 0) + 1;
    if (basis === 'ACTUAL_DELIVERY_EVIDENCE') result.amazon_de_with_actual_german_evidence += 1;
    else if (basis === 'LOCAL_MARKETPLACE_DEFAULT') result.amazon_de_with_local_default += 1;
    else if (basis === 'EXPLICIT_DELIVERY_REFUSAL') result.amazon_de_refused += 1;
  }
  return result;
}

export function runAnalysis(options = {}) {
  const nowMs = Number(options.now) || Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const maxRows = Number.isFinite(Number(options.maxRows)) && Number(options.maxRows) > 0 ? Number(options.maxRows) : null;
  const env = {
    AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
    AMAZON_DIRECT_ASIN_ENABLED: 'true'
  };

  const baselineBuyable = readJson('output/wave10t/prod/buyable_now.json', {}) || {};
  const baselineCoverage = readJson('output/wave10t/prod/coverage_now.json', {}) || {};
  const marketplaceByPart = baselineBuyable.marketplace_by_part || {};
  const deliveryMarketsByPart = baselineBuyable.delivery_markets_by_part || {};
  const buyableParts = new Set(
    Array.isArray(baselineBuyable.buyable_part_numbers)
      ? baselineBuyable.buyable_part_numbers
      : Object.keys(marketplaceByPart)
  );

  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: true,
    registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
  });
  registry.loadFromFile();

  const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
  const seen = new Set();
  const archiveRows = [];
  for (const candidate of source.candidates) {
    const key = candidateKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    archiveRows.push(candidate);
  }

  const observationIndex = buildObservationIndex({ root: projectRoot });
  const prior = readPriorReleaseKeys();
  const maintenanceParts = readMaintenanceParts();
  const gscParts = readGscPriorityParts();

  const statuses = {};
  const reasons = {};
  const freshReadyRows = [];
  const freshReadyParts = new Set();
  let excludedActive = 0;
  let excludedPriorRelease = 0;
  let excludedConflict = 0;
  let readyRowsTotal = 0;
  let readyRowsPrior = 0;
  let readyRowsConflict = 0;
  const readyRowsByCategory = {};

  for (const raw of archiveRows) {
    const enriched = enrichCandidate(raw, observationIndex, { now: nowMs }).candidate;
    const evaluation = evaluateAmazonCandidate({ candidate: { ...enriched }, registry, env, now: nowMs });
    statuses[evaluation.status] = (statuses[evaluation.status] || 0) + 1;
    for (const reason of evaluation.reasons || []) {
      const code = String(reason).split(':')[0];
      reasons[code] = (reasons[code] || 0) + 1;
    }
    if (evaluation.status === 'ALREADY_ACTIVE') { excludedActive += 1; continue; }
    if (evaluation.status !== 'READY_FOR_ACTIVATION') continue;

    readyRowsTotal += 1;
    const part = enriched.part_number;
    const partState = {
      marketplaces: marketplaceByPart[part] || [],
      deliveryMarkets: deliveryMarketsByPart[part] || [],
      buyable: buyableParts.has(part)
    };
    const flags = {
      firstBuyLink: partState.marketplaces.length === 0 && !partState.buyable,
      firstGermanBuy: !partState.deliveryMarkets.map(String).map(v => v.toLowerCase()).includes('de'),
      firstDutchBuy: !partState.deliveryMarkets.map(String).map(v => v.toLowerCase()).includes('nl'),
      firstAmazonLink: !partState.marketplaces.some(m => String(m).startsWith('amazon.')),
      maintenancePart: maintenanceParts.has(part),
      gscPriorityPart: gscParts.has(part),
      priorityPart: maintenanceParts.has(part) || gscParts.has(part)
    };
    const category = categorizeCommercialNeed({ ...partState, buyable: false }, flags);
    readyRowsByCategory[category] = (readyRowsByCategory[category] || 0) + 1;

    const exclusion = exclusionForCandidate(enriched, prior.keys);
    if (exclusion.blocked) {
      if (String(exclusion.reason).startsWith('PROVEN_CONFLICT')) { excludedConflict += 1; readyRowsConflict += 1; }
      else { excludedPriorRelease += 1; readyRowsPrior += 1; }
      continue;
    }

    const offer = evaluation.offer || {};
    const listingSource = offer.listing_part_number_source || 'UNKNOWN';
    freshReadyRows.push({
      part_number: part,
      asin: enriched.asin,
      marketplace: enriched.marketplace,
      category,
      flags,
      part_name: partNameFor(part),
      listing_part_number_source: listingSource,
      observed_at: enriched.listing_observed_at || enriched.checked_at || enriched.delivery_evidence_date || null,
      product_title: enriched.product_title || null,
      offer_route: offer.evidence_route || 'AMAZON_LISTING_COMPATIBLE',
      delivery_basis: String(enriched.marketplace || '').toLowerCase() === 'amazon.de'
        ? (offer.delivery_basis_de || offer.delivery_basis || null)
        : (offer.delivery_basis_nl || offer.delivery_basis || null),
      previous_buyable: buyableParts.has(part),
      previous_marketplaces: partState.marketplaces,
      previous_delivery_markets: partState.deliveryMarkets,
      candidate: enriched
    });
    freshReadyParts.add(part);
  }

  const rankedFresh = rankRows(freshReadyRows);
  const selectedAll = maxRows ? rankedFresh.slice(0, maxRows) : rankedFresh;
  const onePerPart = selectOnePerPart(freshReadyRows);
  const onePerPartSelected = maxRows ? onePerPart.slice(0, maxRows) : onePerPart;
  const releases = buildReleases(selectedAll, { releasedAt: nowIso });

  const freshByCategory = {};
  for (const row of freshReadyRows) freshByCategory[row.category] = (freshByCategory[row.category] || 0) + 1;
  const freshPartsByCategory = {};
  for (const row of onePerPart) freshPartsByCategory[row.category] = (freshPartsByCategory[row.category] || 0) + 1;

  const crossCutting = {
    rows_adding_first_direct_buy_link: freshReadyRows.filter(r => r.flags.firstBuyLink).length,
    rows_adding_first_german_buy: freshReadyRows.filter(r => r.flags.firstGermanBuy).length,
    rows_adding_first_dutch_buy: freshReadyRows.filter(r => r.flags.firstDutchBuy).length,
    rows_adding_first_amazon_link: freshReadyRows.filter(r => r.flags.firstAmazonLink).length,
    rows_on_maintenance_parts: freshReadyRows.filter(r => r.flags.maintenancePart).length,
    rows_on_gsc_priority_parts: freshReadyRows.filter(r => r.flags.gscPriorityPart).length,
    rows_on_priority_parts: freshReadyRows.filter(r => r.flags.priorityPart).length,
    parts_adding_first_german_buy: new Set(freshReadyRows.filter(r => r.flags.firstGermanBuy).map(r => r.part_number)).size,
    parts_adding_first_dutch_buy: new Set(freshReadyRows.filter(r => r.flags.firstDutchBuy).map(r => r.part_number)).size,
    parts_adding_first_amazon_link: new Set(freshReadyRows.filter(r => r.flags.firstAmazonLink).map(r => r.part_number)).size
  };

  const ledger = loadGermanDeliveryEvidence({ now: nowMs });
  const registryActiveKeys = new Set(
    (Array.isArray(readJson('data/affiliate/verified_amazon_registry.json', {})?.offers)
      ? readJson('data/affiliate/verified_amazon_registry.json', {}).offers
      : [])
      .filter(o => o.status === 'ACTIVE')
      .map(candidateKey)
  );
  const priorOverlapWithRegistry = [...prior.keys].filter(key => registryActiveKeys.has(key)).length;

  const baselineDeliveryMarkets = {};
  for (const markets of Object.values(deliveryMarketsByPart)) {
    for (const market of (Array.isArray(markets) ? markets : [])) {
      const key = String(market).toLowerCase();
      baselineDeliveryMarkets[key] = (baselineDeliveryMarkets[key] || 0) + 1;
    }
  }

  const summary = {
    phase: 'WAVE10T_AMAZON_MASS_ACTIVATION_ANALYSIS',
    generated_at: new Date().toISOString(),
    evaluation_time: nowIso,
    policy: {
      name: 'AMAZON_LOCAL_DELIVERY_FIRST',
      version: LOCAL_DELIVERY_POLICY_VERSION,
      local_marketplace_default: 'amazon.nl in NL, amazon.de in DE and every Amazon marketplace in its own country',
      activation_condition: 'only an explicit, recorded delivery refusal blocks that local market',
      cross_border: 'separate recorded delivery evidence is still required'
    },
    baseline: {
      buyable_parts: buyableParts.size,
      active_offers_total: baselineBuyable.active_offers_total ?? null,
      amazon_active_offers: baselineCoverage?.amazon?.active_offers ?? baselineBuyable.amazon_active_offers_count ?? null,
      amazon_registry_offers: baselineCoverage?.amazon?.registry_offers ?? null,
      amazon_overlay_offers: baselineCoverage?.amazon?.overlay_offers ?? null,
      amazon_marketplaces: baselineCoverage?.amazon?.marketplaces || null,
      amazon_active_parts: baselineCoverage?.amazon?.unique_parts ?? baselineBuyable.amazon_active_parts_count ?? null,
      ebay_active_offers: baselineCoverage?.ebay?.store_active_offers ?? baselineCoverage?.ebay?.active_offers ?? baselineBuyable.ebay_active_offers_count ?? null,
      nl_buyable_parts: baselineBuyable.nl_unique_parts_count ?? null,
      de_buyable_parts: baselineBuyable.de_unique_parts_count ?? null,
      both_markets_parts: baselineBuyable.both_markets_parts_count ?? null,
      delivery_markets_by_part_counts: baselineDeliveryMarkets,
      generated_at: baselineBuyable.generatedAt || null,
      coverage_generated_at: baselineCoverage?.generated_at || null
    },
    live_production_reconciliation: {
      production_amazon_active_offers: baselineCoverage?.amazon?.active_offers ?? null,
      local_registry_offers: baselineCoverage?.amazon?.registry_offers ?? null,
      production_overlay_offers: baselineCoverage?.amazon?.overlay_offers ?? null,
      local_registry_active_keys: registryActiveKeys.size,
      prior_owner_release_files: prior.files,
      prior_owner_release_keys: prior.keys.size,
      prior_owner_release_keys_already_in_registry: priorOverlapWithRegistry,
      prior_owner_release_keys_not_in_registry: prior.keys.size - priorOverlapWithRegistry
    },
    archive: {
      rows: archiveRows.length,
      prior_owner_release_files: prior.files,
      prior_owner_release_keys: prior.keys.size,
      statuses,
      ready_rows_total: readyRowsTotal,
      ready_rows_already_in_prior_release: readyRowsPrior,
      ready_rows_proven_conflict: readyRowsConflict,
      excluded_already_active: excludedActive,
      excluded_prior_release: excludedPriorRelease,
      excluded_proven_conflict: excludedConflict,
      fresh_ready_rows: freshReadyRows.length,
      fresh_ready_parts: freshReadyParts.size,
      fresh_ready_rows_by_category: freshByCategory,
      fresh_ready_parts_by_category: freshPartsByCategory,
      ready_rows_by_category: readyRowsByCategory,
      cross_cutting: crossCutting,
      closing_reconciliation: {
        wave10s_ready_rows: 2398,
        wave10s_prior_release_exclusions: 137,
        wave10s_proven_conflict_exclusions: 5,
        wave10s_fresh_rows: 2256,
        formula: '2398 - 137 - 5 = 2256',
        wave10t_ready_rows: readyRowsTotal,
        wave10t_prior_release_exclusions: readyRowsPrior,
        wave10t_proven_conflict_exclusions: readyRowsConflict,
        wave10t_fresh_rows: freshReadyRows.length,
        wave10t_delta_vs_wave10s_fresh: freshReadyRows.length - 2256,
        delta_explanation: 'Wave 10T applies Amazon Local Delivery First (LOCAL_MARKETPLACE_DEFAULT): Amazon.nl and Amazon.de rows without a separate local shipping proof are now READY instead of NEEDS_EVIDENCE. Explicit refusals stay blocked and cross-border delivery still needs separate proof.'
      }
    },
    german_delivery_recovery: {
      ledger_files: ledger.files.length,
      ledger_rows_read: ledger.rows_read,
      ledger_rejected_rows: ledger.rejected ?? null,
      ledger_valid_asins: ledger.byAsin.size,
      ledger_files_list: ledger.files,
      archive_source: {
        status: source.status || null,
        candidates: source.candidates?.length ?? null,
        evidence_archive: source.evidence_archive || null
      },
      wave10s_release_reassessment: readWave10sReassessed(registry, env, nowMs)
    },
    selection: {
      categories: COMMERCIAL_CATEGORIES,
      selection_scope: maxRows ? `first ${maxRows} ranked fresh rows` : 'all fresh READY rows',
      all_fresh_rows: freshReadyRows.length,
      all_fresh_parts: onePerPart.length,
      selected_rows: selectedAll.length,
      selected_parts: new Set(selectedAll.map(r => r.part_number)).size,
      one_per_part_rows: onePerPartSelected.length,
      releases: releases.length,
      max_per_release: MAX_PER_RELEASE,
      first_release: releases[0]?.release_name || null,
      last_release: releases[releases.length - 1]?.release_name || null,
      selected_by_category: selectedAll.reduce((acc, row) => {
        acc[row.category] = (acc[row.category] || 0) + 1;
        return acc;
      }, {}),
      selected_by_marketplace: selectedAll.reduce((acc, row) => {
        acc[row.marketplace] = (acc[row.marketplace] || 0) + 1;
        return acc;
      }, {}),
      selected_by_delivery_basis: selectedAll.reduce((acc, row) => {
        const key = row.delivery_basis || 'UNKNOWN';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {})
    },
    releases: releases.map(release => ({
      release_name: release.release_name,
      approval_id: release.approval_id,
      candidates: release.candidates.length,
      selection_summary: release.selection_summary,
      parts: release.candidates.map(candidate => ({
        part_number: candidate.part_number,
        asin: candidate.asin,
        marketplace: candidate.marketplace,
        category: candidate.wave10t_category,
        part_name: candidate.release_note
      }))
    })),
    top_ready_need_reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 15),
    selected_rows_sample: {
      top: rankedFresh.slice(0, 30).map(row => ({
        part_number: row.part_number,
        asin: row.asin,
        marketplace: row.marketplace,
        category: row.category,
        flags: row.flags,
        part_name: row.part_name,
        listing_part_number_source: row.listing_part_number_source,
        observed_at: row.observed_at,
        previous_marketplaces: row.previous_marketplaces,
        previous_delivery_markets: row.previous_delivery_markets,
        delivery_basis: row.delivery_basis
      })),
      bottom: rankedFresh.slice(-15).map(row => ({
        part_number: row.part_number,
        asin: row.asin,
        marketplace: row.marketplace,
        category: row.category,
        flags: row.flags,
        part_name: row.part_name
      }))
    }
  };

  return { summary, releases, selectedRows: selectedAll, allFreshRows: rankedFresh };
}

function writeOutputs(result) {
  const outDir = path.join(projectRoot, 'output', 'wave10t');
  fs.mkdirSync(outDir, { recursive: true });
  const { summary } = result;
  fs.writeFileSync(
    path.join(outDir, 'mass_activation_analysis.json'),
    JSON.stringify(summary, null, 2) + '\n',
    'utf8'
  );
  const lines = [
    '# Wave 10T — Amazon Mass Activation & German Delivery Recovery Analysis',
    '',
    `Generated: ${summary.generated_at}`,
    `Evaluation time: ${summary.evaluation_time}`,
    `Policy: ${summary.policy.name} (${summary.policy.version})`,
    '',
    '## Baseline (live production at start)',
    '',
    `Active offers total: ${summary.baseline.active_offers_total}; Amazon active: ${summary.baseline.amazon_active_offers}; Amazon unique parts: ${summary.baseline.amazon_active_parts}; eBay active: ${summary.baseline.ebay_active_offers}`,
    `Amazon marketplaces: ${JSON.stringify(summary.baseline.amazon_marketplaces)}; registry offers: ${summary.baseline.amazon_registry_offers}; overlay offers: ${summary.baseline.amazon_overlay_offers}`,
    `Buyable parts: ${summary.baseline.buyable_parts}; NL: ${summary.baseline.nl_buyable_parts}; DE: ${summary.baseline.de_buyable_parts}; both: ${summary.baseline.both_markets_parts}`,
    '',
    '## Archive re-evaluation (central engine, Amazon Local Delivery First)',
    '',
    `Archive rows: ${summary.archive.rows} (deduped on part|marketplace|asin)`,
    `Statuses: ${JSON.stringify(summary.archive.statuses)}`,
    `READY rows: ${summary.archive.ready_rows_total}; excluded prior owner releases: ${summary.archive.ready_rows_already_in_prior_release}; excluded proven conflicts: ${summary.archive.ready_rows_proven_conflict}; fresh READY rows: ${summary.archive.fresh_ready_rows} / ${summary.archive.fresh_ready_parts} parts`,
    `Closing: Wave 10S 2398 READY - 137 prior release - 5 conflict = 2256 fresh; Wave 10T re-evaluation delta: ${summary.archive.closing_reconciliation.wave10t_delta_vs_wave10s_fresh >= 0 ? '+' : ''}${summary.archive.closing_reconciliation.wave10t_delta_vs_wave10s_fresh}`,
    '',
    '### Fresh READY by primary commercial category (ordered)',
    '',
    '| Priority | Category | Description | Rows | Parts (one per part) |',
    '| ---: | --- | --- | ---: | ---: |',
    ...Object.entries(COMMERCIAL_CATEGORIES).map(([category, meta]) =>
      `| ${meta.priority} | ${category} | ${meta.label} | ${summary.archive.fresh_ready_rows_by_category[category] || 0} | ${summary.archive.fresh_ready_parts_by_category[category] || 0} |`),
    '',
    '### Cross-cutting first-market impact (rows, not primary category)',
    '',
    `First direct buy link: ${summary.archive.cross_cutting.rows_adding_first_direct_buy_link}`,
    `First German buy opportunity: ${summary.archive.cross_cutting.rows_adding_first_german_buy} rows / ${summary.archive.cross_cutting.parts_adding_first_german_buy} parts`,
    `First Dutch buy opportunity: ${summary.archive.cross_cutting.rows_adding_first_dutch_buy} rows / ${summary.archive.cross_cutting.parts_adding_first_dutch_buy} parts`,
    `First Amazon link: ${summary.archive.cross_cutting.rows_adding_first_amazon_link} rows / ${summary.archive.cross_cutting.parts_adding_first_amazon_link} parts`,
    `Maintenance parts: ${summary.archive.cross_cutting.rows_on_maintenance_parts} rows; GSC priority parts: ${summary.archive.cross_cutting.rows_on_gsc_priority_parts} rows; priority parts total: ${summary.archive.cross_cutting.rows_on_priority_parts} rows`,
    '',
    '## German delivery recovery',
    '',
    `Ledger files: ${summary.german_delivery_recovery.ledger_files}; rows read: ${summary.german_delivery_recovery.ledger_rows_read}; valid ASINs: ${summary.german_delivery_recovery.ledger_valid_asins}; rejected rows: ${summary.german_delivery_recovery.ledger_rejected_rows}`,
    `Wave 10S release reassessment: ${JSON.stringify(summary.german_delivery_recovery.wave10s_release_reassessment)}`,
    '',
    '## Selection and bounded releases',
    '',
    `Selected rows: ${summary.selection.selected_rows} / ${summary.selection.selected_parts} parts (${summary.selection.selection_scope}); releases: ${summary.selection.releases} (max ${summary.selection.max_per_release} per release), ${summary.selection.first_release || '-'} .. ${summary.selection.last_release || '-'}`,
    `Selected by category: ${JSON.stringify(summary.selection.selected_by_category)}`,
    `Selected by marketplace: ${JSON.stringify(summary.selection.selected_by_marketplace)}`,
    `Selected by delivery basis: ${JSON.stringify(summary.selection.selected_by_delivery_basis)}`,
    '',
    '## Top READY need reasons (rows not READY)',
    '',
    ...summary.top_ready_need_reasons.map(([reason, count]) => `- \`${reason}\`: ${count}`)
  ];
  fs.writeFileSync(path.join(outDir, 'mass_activation_analysis.md'), lines.join('\n') + '\n', 'utf8');
  return outDir;
}

function writeReleases(releases) {
  const dir = path.join(projectRoot, 'data', 'affiliate');
  const manifest = [];
  for (const release of releases) {
    const file = path.join(dir, `amazon_owner_release_${release.release_name}.json`);
    const { release_name: releaseName, ...doc } = release;
    fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    manifest.push({
      release_name: releaseName,
      approval_id: doc.approval_id,
      file: `data/affiliate/amazon_owner_release_${releaseName}.json`,
      candidates: doc.candidates.length
    });
  }
  const outDir = path.join(projectRoot, 'output', 'wave10t');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'release_manifest.json'),
    JSON.stringify({ generated_at: new Date().toISOString(), releases: manifest }, null, 2) + '\n',
    'utf8'
  );
  return manifest;
}

function argValue(name, fallback = null) {
  const prefix = `--${name}=`;
  const hit = process.argv.find(arg => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function main() {
  const write = process.argv.includes('--write-releases');
  const maxRows = argValue('max-rows', null);
  const result = runAnalysis({ maxRows: maxRows ? Number(maxRows) : null });
  writeOutputs(result);
  const manifest = write ? writeReleases(result.releases) : null;
  console.log(JSON.stringify({
    baseline: result.summary.baseline,
    archive_statuses: result.summary.archive.statuses,
    ready_parts: result.summary.archive.fresh_ready_parts,
    fresh_ready_rows: result.summary.archive.fresh_ready_rows,
    fresh_categories: result.summary.archive.fresh_ready_rows_by_category,
    fresh_parts_by_category: result.summary.archive.fresh_ready_parts_by_category,
    cross_cutting: result.summary.archive.cross_cutting,
    closing: result.summary.archive.closing_reconciliation,
    german: result.summary.german_delivery_recovery.wave10s_release_reassessment,
    selection: {
      selected_rows: result.summary.selection.selected_rows,
      selected_parts: result.summary.selection.selected_parts,
      releases: result.summary.selection.releases,
      first: result.summary.selection.first_release,
      last: result.summary.selection.last_release,
      by_category: result.summary.selection.selected_by_category,
      by_marketplace: result.summary.selection.selected_by_marketplace,
      by_basis: result.summary.selection.selected_by_delivery_basis
    },
    releases_written: manifest ? manifest.length : null,
    top_reasons: result.summary.top_ready_need_reasons.slice(0, 8)
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
