#!/usr/bin/env node
/**
 * scripts/phase115b_evidence_gaps.mjs
 *
 * Phase 115B section 7 — find the few resolvable evidence gaps, without a full
 * re-review of the 5,621 NEEDS_EVIDENCE combinations.
 *
 * The Phase 115 evidence reader keeps the FIRST archive check it sees for a
 * part-ASIN-marketplace key. Later phases may hold the same key with a real
 * delivery fact. This script measures exactly that: how many keys have a
 * recoverable delivery fact in a later, already-recorded check, and how many of
 * those concern a part that has no buy option at all today.
 *
 * It reads only. No network, no writes, no invented evidence.
 *
 * Usage: node scripts/phase115b_evidence_gaps.mjs [--production=path]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARCHIVE_PHASES, readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argValue = name => {
  const hit = args.find(arg => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : '';
};
const OUT_DIR = path.resolve(ROOT, argValue('out') || path.join('output', 'phase115b'));
const PRODUCTION_FILE = path.resolve(ROOT, argValue('production') || path.join(OUT_DIR, 'production_buyable_parts.json'));

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const keyOf = candidate => `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;

const production = readJson(PRODUCTION_FILE, { marketplace_by_part: {} });
const coveredParts = new Set(Object.keys(production.marketplace_by_part || {}));

const byKey = new Map();
let order = 0;
for (const phase of ARCHIVE_PHASES) {
  const result = readEvidenceArchiveSource({ phases: [phase], maxCandidates: 100000 });
  for (const candidate of result.candidates) {
    const key = keyOf(candidate);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ order: order++, phase, candidate });
  }
}

const registry = new VerifiedOfferRegistry({ productionActivationAllowed: false });
if (typeof registry.loadFromFile === 'function') {
  try { registry.loadFromFile(); } catch { /* fail closed */ }
}
const now = Date.now();

const multiCheck = [...byKey.entries()].filter(([, list]) => list.length > 1);
const recoverable = [];
for (const [key, list] of multiCheck) {
  const first = list[0].candidate;
  const firstHasNl = first.ships_to_nl === true;
  const laterWithNl = list.slice(1).find(entry => entry.candidate.ships_to_nl === true);
  if (firstHasNl || !laterWithNl) continue;
  const part = first.part_number;
  const evaluationFirst = evaluateAmazonCandidate({ candidate: first, registry, env: process.env, now });
  const evaluationLater = evaluateAmazonCandidate({ candidate: laterWithNl.candidate, registry, env: process.env, now });
  recoverable.push({
    key,
    part_number: part,
    marketplace: first.marketplace,
    asin: first.asin,
    part_has_buy_option: coveredParts.has(part),
    kept_phase: list[0].phase,
    kept_status: first.delivery_status,
    recovered_phase: laterWithNl.phase,
    recovered_evidence: String(laterWithNl.candidate.delivery_evidence || '').slice(0, 200),
    status_without_recovery: evaluationFirst.status,
    status_with_recovery: evaluationLater.status,
    reasons_without: (evaluationFirst.reasons || []).slice(0, 3),
    reasons_with: (evaluationLater.reasons || []).slice(0, 3)
  });
}

const statusFlip = recoverable.filter(row => row.status_with_recovery === 'READY_FOR_ACTIVATION' && row.status_without_recovery !== 'READY_FOR_ACTIVATION');
const uncoveredFlip = statusFlip.filter(row => !row.part_has_buy_option);

const summary = {
  schema_version: '1.0.0',
  phase: '115b',
  generated_at: new Date(now).toISOString(),
  policies: { reads_only: true, network_calls: 0, invented_evidence: false },
  production_snapshot: path.relative(ROOT, PRODUCTION_FILE),
  archive_keys: byKey.size,
  keys_with_multiple_checks: multiCheck.length,
  keys_with_recoverable_delivery_fact: recoverable.length,
  keys_that_flip_to_ready: statusFlip.length,
  uncovered_parts_that_flip: uncoveredFlip.length,
  recoverable_sample: recoverable.slice(0, 40),
  flips: statusFlip
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'phase115b_evidence_gaps.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  archive_keys: summary.archive_keys,
  keys_with_multiple_checks: summary.keys_with_multiple_checks,
  keys_with_recoverable_delivery_fact: summary.keys_with_recoverable_delivery_fact,
  keys_that_flip_to_ready: summary.keys_that_flip_to_ready,
  uncovered_parts_that_flip: summary.uncovered_parts_that_flip,
  flips: statusFlip.slice(0, 15).map(row => ({ key: row.key, kept: row.kept_status, with: row.status_with_recovery, markets: row.part_has_buy_option }))
}, null, 2));
