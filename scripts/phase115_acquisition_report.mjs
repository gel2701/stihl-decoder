#!/usr/bin/env node
/**
 * scripts/phase115_acquisition_report.mjs
 *
 * Phase 115 — measure the real acquisition yield of every allowed Amazon source.
 *
 * This script reads only. It never writes the queue, the registry or the
 * overlay, never calls Amazon, and never invents a candidate. Its job is to
 * answer one question with numbers: how many genuinely new part-ASIN
 * combinations and how many activation-ready candidates does the available
 * input really produce?
 *
 * Usage:
 *   node scripts/phase115_acquisition_report.mjs
 *   node scripts/phase115_acquisition_report.mjs --out=output/phase115
 *
 * Output: `<out>/phase115_acquisition.json` and a console summary.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ARCHIVE_PHASES,
  readAllAmazonSources,
  readEvidenceArchiveSource
} from '../src/affiliate/AmazonContinuousSources.js';
import { collectAmazonActiveOfferSet, activeOfferKey } from '../src/affiliate/AmazonActiveOfferSet.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const argOut = process.argv.slice(2).find(arg => arg.startsWith('--out='));
const argRelease = process.argv.slice(2).find(arg => arg.startsWith('--release-out='));
const OUT_DIR = path.resolve(ROOT, argOut ? argOut.slice('--out='.length) : path.join('output', 'phase115'));

const clean = value => (typeof value === 'string' ? value.trim() : '');
const bump = (map, key) => { map[key] = (map[key] || 0) + 1; };

/** Every archive phase that exists on disk, so a skipped archive is visible. */
function onDiskArchivePhases() {
  const outputDir = path.join(ROOT, 'output');
  if (!fs.existsSync(outputDir)) return [];
  return fs.readdirSync(outputDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .filter(name => ['nl', 'de'].some(suffix => fs.existsSync(path.join(outputDir, name, `product_checks_amazon_${suffix}.json`))))
    .sort();
}

function readBuyableParts() {
  const file = process.env.PHASE115_BUYABLE_SNAPSHOT || '';
  if (!file || !fs.existsSync(file)) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(doc?.buyable_part_numbers) ? doc.buyable_part_numbers : [];
    return new Set(list.map(value => PartNormalizer.normalizePartNumber(value)).filter(Boolean));
  } catch {
    return null;
  }
}

const activeSet = collectAmazonActiveOfferSet();
const registryPath = activeSet.registry_path;
const activeKeys = new Set(
  activeSet.merged_offers
    .filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE')
    .map(activeOfferKey)
    .filter(Boolean)
);

const registryDoc = registryPath && fs.existsSync(registryPath)
  ? JSON.parse(fs.readFileSync(registryPath, 'utf8'))
  : { offers: [] };
const knownOffers = Array.isArray(registryDoc.offers) ? registryDoc.offers : [];
const knownKeys = new Set(knownOffers.map(activeOfferKey).filter(Boolean));
const knownAsins = new Set(knownOffers.map(offer => clean(offer.asin).toUpperCase()).filter(Boolean));
const knownParts = new Set(knownOffers.map(offer => PartNormalizer.normalizePartNumber(offer.part_number)).filter(Boolean));

const registry = new VerifiedOfferRegistry({ productionActivationAllowed: false, registryPath });
if (typeof registry.loadFromFile === 'function') {
  try { registry.loadFromFile(registryPath); } catch { /* baseline absent: every candidate fails closed */ }
}

const sourceInventory = readAllAmazonSources().map(source => ({
  source: source.source,
  status: source.status,
  reason: source.reason || null,
  missing: Array.isArray(source.missing) ? source.missing : [],
  candidates: Array.isArray(source.candidates) ? source.candidates.length : 0,
  errors: Array.isArray(source.errors) ? source.errors.length : 0
}));

const diskPhases = onDiskArchivePhases();
const configured = new Set(ARCHIVE_PHASES);
const skippedPhases = diskPhases.filter(phase => !configured.has(phase));

// Read the archive twice: once with the configured list, once with everything on
// disk. The difference is the yield the engine silently missed.
const engineArchive = readEvidenceArchiveSource({ maxCandidates: 100000 });
const fullArchive = readEvidenceArchiveSource({ phases: diskPhases, maxCandidates: 100000 });
const fullKeys = new Set(fullArchive.candidates.map(candidate => `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`));
const engineKeys = new Set(engineArchive.candidates.map(candidate => `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`));
const missedByEngine = [...fullKeys].filter(key => !engineKeys.has(key));

const buyable = readBuyableParts();
const now = Date.now();
const perMarketplace = {};
const statusCounts = {};
const needsEvidenceReasons = {};
const rejectedReasons = {};
const ready = [];
const newCombos = [];
const readyPayloads = new Map();
let asinNotInRegistry = 0;

for (const candidate of fullArchive.candidates) {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (activeKeys.has(key)) { bump(statusCounts, 'ALREADY_ACTIVE'); continue; }
  if (knownKeys.has(key)) { bump(statusCounts, 'IN_REGISTRY_NOT_ACTIVE'); continue; }

  const asinKnown = knownAsins.has(candidate.asin);
  if (!asinKnown) asinNotInRegistry += 1;

  const evaluation = evaluateAmazonCandidate({
    candidate,
    registry,
    env: process.env,
    now
  });
  bump(statusCounts, evaluation.status);
  bump(perMarketplace, `${candidate.marketplace}:${evaluation.status}`);
  if (evaluation.status === 'NEEDS_EVIDENCE') {
    bump(needsEvidenceReasons, (evaluation.reasons || ['UNKNOWN'])[0]);
  }
  if (evaluation.status === 'REJECTED') {
    bump(rejectedReasons, (evaluation.reasons || ['UNKNOWN'])[0]);
  }

  const record = {
    part_number: candidate.part_number,
    asin: candidate.asin,
    marketplace: candidate.marketplace,
    archive_phase: candidate.archive_phase || null,
    product_title: clean(candidate.product_title),
    brand: clean(candidate.brand),
    status: evaluation.status,
    reasons: (evaluation.reasons || []).slice(0, 5),
    asin_already_known: asinKnown,
    part_has_any_buy_option: buyable ? buyable.has(candidate.part_number) : null
  };
  newCombos.push(record);
  if (evaluation.status === 'READY_FOR_ACTIVATION') {
    ready.push(record);
    readyPayloads.set(key, candidate);
  }
}

const archiveAsinUniverse = new Set(fullArchive.candidates.map(candidate => candidate.asin));
const activeParts = new Set(
  activeSet.merged_offers
    .filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE')
    .map(offer => PartNormalizer.normalizePartNumber(offer.part_number))
    .filter(Boolean)
);
// A ready candidate that gives its part the very first buy option anywhere.
const firstLink = ready.filter(record => record.part_has_any_buy_option === false);
// A ready candidate that gives its part its first direct Amazon link.
const firstAmazonLink = ready.filter(record => !activeParts.has(record.part_number) && !firstLink.includes(record));

const summary = {
  schema_version: '1.0.0',
  phase: '115',
  generated_at: new Date(now).toISOString(),
  registry_path: registryPath,
  policies: {
    reads_only: true,
    network_calls: 0,
    new_discovery_requires_new_asin: true,
    archive_reuse_is_not_discovery: true
  },
  sources: sourceInventory,
  archives: {
    phases_on_disk: diskPhases.length,
    phases_configured: configured.size,
    phases_skipped_by_engine: skippedPhases,
    candidates_configured: engineArchive.candidates.length,
    candidates_on_disk: fullArchive.candidates.length,
    candidates_missed_by_engine: missedByEngine.length,
    unique_asins_in_archive: archiveAsinUniverse.size
  },
  coverage_baseline: {
    active_offers: activeKeys.size,
    registry_offers: knownOffers.length,
    known_asins: knownAsins.size,
    known_parts: knownParts.size,
    overlay_records: activeSet.overlay_records,
    overlay_accepted: activeSet.overlay_accepted
  },
  yield: {
    archive_candidates: fullArchive.candidates.length,
    already_active: statusCounts.ALREADY_ACTIVE || 0,
    in_registry_not_active: statusCounts.IN_REGISTRY_NOT_ACTIVE || 0,
    new_part_asin_combinations: newCombos.length,
    combinations_with_asin_not_in_registry: asinNotInRegistry,
    combinations_with_previously_known_asin: newCombos.length - asinNotInRegistry,
    new_asins_strictly_new: 0,
    new_asins_note: 'Every ASIN in this source was already present in an earlier archive or product check. Phase 115 rule: archive reuse is not new discovery, so no ASIN from source B counts as newly discovered.',
    ready_for_activation: ready.length,
    needs_evidence: statusCounts.NEEDS_EVIDENCE || 0,
    rejected: statusCounts.REJECTED || 0,
    source_unavailable: statusCounts.SOURCE_UNAVAILABLE || 0,
    first_buy_option_ready: firstLink.length,
    first_amazon_link_ready: firstAmazonLink.length,
    distinct_ready_parts: new Set(ready.map(record => record.part_number)).size
  },
  by_status_per_marketplace: perMarketplace,
  blockers: { needs_evidence: needsEvidenceReasons, rejected: rejectedReasons },
  ready_candidates: ready,
  // The full list stays in memory only; the artifact keeps a bounded sample so
  // the measurement is reproducible without a multi-megabyte commit.
  new_combinations_total: newCombos.length,
  new_combinations_sample: newCombos.slice(0, 300)
};

fs.mkdirSync(OUT_DIR, { recursive: true });
const outFile = path.join(OUT_DIR, 'phase115_acquisition.json');
fs.writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n', 'utf8');

/**
 * Build the bounded owner release for this phase.
 *
 * Selection rule (documented, reproducible):
 *   1. a candidate that gives its part the first buy option anywhere,
 *   2. a candidate that gives its part its first direct Amazon link,
 *   3. the rest: one candidate per part, parts with the fewest existing ACTIVE
 *      Amazon offers first, DE before NL, newest archive check first.
 * The batch stays inside `RELEASED_ACTIVATION_MAX`.
 */
/**
 * A quantity or set marker in the title means the buyer may receive several
 * pieces. The existing packaging gate does not catch every such title, so the
 * release skips them instead of publishing a 4-pack as one part.
 */
const QUANTITY_OR_SET_RE = /(?:^|\s)\d{1,3}\s*(?:stk|stks|stuks|st[üu]ck|stueck|st\.|pieces|pcs|teil|teile|tlg)\b|\b\d{1,2}\s*x\s*\d|(?:set|satz|kit)\b|kompleet|compleet|complete\b|vollst[äa]ndig/i;

function buildRelease() {
  const selected = [];
  const usedParts = new Set();
  const skipped = [];
  const push = record => {
    if (selected.length >= 15 || usedParts.has(record.part_number)) return;
    if (QUANTITY_OR_SET_RE.test(record.product_title)) {
      skipped.push({ part_number: record.part_number, asin: record.asin, reason: 'QUANTITY_OR_SET_TITLE', title: record.product_title });
      return;
    }
    usedParts.add(record.part_number);
    selected.push(record);
  };
  for (const record of firstLink) push(record);
  for (const record of firstAmazonLink) push(record);

  const offerCountByPart = new Map();
  for (const offer of activeSet.merged_offers) {
    if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
    const part = PartNormalizer.normalizePartNumber(offer.part_number);
    if (part) offerCountByPart.set(part, (offerCountByPart.get(part) || 0) + 1);
  }
  const rest = ready
    .filter(record => !usedParts.has(record.part_number))
    .sort((a, b) => {
      const countDiff = (offerCountByPart.get(a.part_number) || 0) - (offerCountByPart.get(b.part_number) || 0);
      if (countDiff !== 0) return countDiff;
      if (a.marketplace !== b.marketplace) return a.marketplace === 'amazon.de' ? -1 : 1;
      return String(a.archive_phase || '').localeCompare(String(b.archive_phase || ''));
    });
  for (const record of rest) push(record);

  return {
    candidates: selected.map(record => {
      const payload = readyPayloads.get(`${record.part_number}|${record.marketplace}|${record.asin}`) || {};
      return { ...payload, phase115_role: record.part_has_any_buy_option === false ? 'FIRST_BUY_OPTION' : 'ADDITIONAL_AMAZON_OPTION' };
    }),
    skipped
  };
}

if (argRelease) {
  const releaseFile = path.resolve(ROOT, argRelease.slice('--release-out='.length));
  const { candidates, skipped } = buildRelease();
  const releaseDoc = {
    schema_version: '1.0.0',
    phase: '115',
    approval_id: 'PHASE115-OWNER-RELEASE-2026-12-14',
    released_by: 'owner instruction FASE 115 — Amazon New Product Acquisition & Coverage Growth',
    released_at: new Date(now).toISOString(),
    instruction: 'Activate every candidate that still passes all existing gates. This document is not a discovery source; it lists measured archive combinations that are ready but not ACTIVE.',
    max_candidates: 15,
    selection_rule: 'first buy option, then first Amazon link, then one per part ordered by fewest existing ACTIVE offers, DE before NL, and no title that names a quantity or a set',
    skipped_for_quantity_or_set: skipped,
    candidates
  };
  fs.mkdirSync(path.dirname(releaseFile), { recursive: true });
  fs.writeFileSync(releaseFile, JSON.stringify(releaseDoc, null, 2) + '\n', 'utf8');
  console.error(`release written: ${path.relative(ROOT, releaseFile)} (${candidates.length} candidates)`);
}

const brief = {
  sources: sourceInventory.map(source => `${source.source}=${source.status}${source.reason ? `(${source.reason})` : ''}`),
  archives: summary.archives,
  yield: summary.yield,
  blockers: summary.blockers,
  out_file: path.relative(ROOT, outFile)
};
console.log(JSON.stringify(brief, null, 2));
