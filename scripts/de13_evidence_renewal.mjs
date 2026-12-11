#!/usr/bin/env node
/**
 * scripts/de13_evidence_renewal.mjs
 *
 * Phase DE-13 — Amazon.de delivery-evidence renewal planning.
 *
 * Reads the committed Amazon.de store and answers, without writing anything to
 * the registry:
 *
 *   - when each German delivery proof expires (activation + 30 days),
 *   - how many proofs expire on each day,
 *   - how many must be renewed per day to clear the backlog before the first
 *     expiry,
 *   - which ASINs the next bounded measurement batch should check (oldest proof
 *     first, so a restart never starves the earliest expiry).
 *
 * Only a real measurement can renew a proof; this script never extends one.
 *
 * Output: data/affiliate/de13_evidence_renewal_plan.json
 *
 * Usage:
 *   node scripts/de13_evidence_renewal.mjs --plan
 *   node scripts/de13_evidence_renewal.mjs --plan --batch=25 --json
 *   node scripts/de13_evidence_renewal.mjs --plan --now=2027-01-04T00:00:00Z
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { amazonGermanEvidenceTimestamp, summarizeAmazonGermanEvidence } from '../src/affiliate/AmazonDeEvidenceRefresh.js';
import { MAX_GERMAN_EVIDENCE_AGE_MS } from '../src/affiliate/VerifiedOfferRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const DAY_MS = 24 * 60 * 60 * 1000;
const REGISTRY_PATH = path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de13_evidence_renewal_plan.json');

function argValue(flag) {
  const prefix = `${flag}=`;
  const inline = process.argv.find(raw => raw.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

/**
 * @param {Array<Object>} offers
 * @param {Object} options
 * @returns {Object}
 */
export function buildRenewalPlan(offers, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const batchSize = Number(options.batchSize) || 25;

  const proofs = [];
  for (const offer of offers || []) {
    if (String(offer.marketplace || '').toLowerCase() !== 'amazon.de') continue;
    if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
    if (!(offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED')) continue;
    // The same timestamp the store and the refresh runner use: the moment the
    // German delivery fact was last verified.
    const evidenceAt = amazonGermanEvidenceTimestamp(offer);
    if (!Number.isFinite(evidenceAt) || evidenceAt <= 0) continue;
    proofs.push({
      asin: offer.asin,
      part_number: offer.part_number || null,
      phase: offer.german_delivery_activation?.phase || null,
      evidence_at: new Date(evidenceAt).toISOString(),
      expires_at: new Date(evidenceAt + MAX_GERMAN_EVIDENCE_AGE_MS).toISOString(),
      expires_ms: evidenceAt + MAX_GERMAN_EVIDENCE_AGE_MS
    });
  }
  proofs.sort((a, b) => a.expires_ms - b.expires_ms);

  const byDay = new Map();
  for (const proof of proofs) {
    const day = proof.expires_at.slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, { date: day, proofs: 0, phases: {} });
    const row = byDay.get(day);
    row.proofs += 1;
    if (proof.phase) row.phases[proof.phase] = (row.phases[proof.phase] || 0) + 1;
  }

  const days = [...byDay.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(row => {
      const expiry = Date.parse(`${row.date}T23:59:59Z`);
      const daysLeft = Math.max(1, Math.ceil((expiry - now) / DAY_MS));
      return {
        ...row,
        days_until_expiry: daysLeft,
        proofs_per_day_needed: Math.ceil(row.proofs / daysLeft)
      };
    });

  const firstExpiry = proofs.length > 0 ? proofs[0].expires_ms : null;
  const daysToFirstExpiry = firstExpiry === null ? null : Math.max(1, Math.ceil((firstExpiry - now) / DAY_MS));
  const summary = summarizeAmazonGermanEvidence(offers, { now });

  return {
    phase: 'DE-13',
    generated_at: new Date(now).toISOString(),
    mode: 'PLAN',
    registry: 'data/affiliate/verified_amazon_registry.json',
    max_age_days: Math.round(MAX_GERMAN_EVIDENCE_AGE_MS / DAY_MS),
    proofs: proofs.length,
    first_expiry: proofs.length > 0 ? proofs[0].expires_at : null,
    last_expiry: proofs.length > 0 ? proofs[proofs.length - 1].expires_at : null,
    days_to_first_expiry: daysToFirstExpiry,
    proofs_per_day_needed: proofs.length > 0 && daysToFirstExpiry ? Math.ceil(proofs.length / daysToFirstExpiry) : 0,
    evidence_state: summary,
    days,
    batch: {
      size: batchSize,
      asins: proofs.slice(0, batchSize).map(proof => ({
        asin: proof.asin,
        part_number: proof.part_number,
        expires_at: proof.expires_at,
        phase: proof.phase
      })),
      rule: 'Oldest proof first. A batch never renews a record without a new live observation.'
    },
    renewal_command: 'node scripts/de13_evidence_batch.cjs (cloud browser) then node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence data/affiliate/de13_evidence_raw.json --phase DE-13 --parts=<n>',
    fail_closed: true
  };
}

function main() {
  const nowArg = argValue('--now');
  const now = nowArg ? Date.parse(nowArg) : Date.now();
  const batchSize = Number(argValue('--batch') || 25);
  const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  const plan = buildRenewalPlan(registry.offers || [], { now, batchSize });

  fs.writeFileSync(OUT_PATH, `${JSON.stringify(plan, null, 2)}\n`);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  console.log(`German proofs: ${plan.proofs} · first expiry ${plan.first_expiry} (${plan.days_to_first_expiry} days)`);
  console.log(`To clear the backlog before the first expiry: ${plan.proofs_per_day_needed} proofs per day`);
  for (const row of plan.days) {
    console.log(`  ${row.date}: ${String(row.proofs).padStart(4)} proofs · ${row.days_until_expiry} days left · ${row.proofs_per_day_needed}/day · ${JSON.stringify(row.phases)}`);
  }
  console.log(`Next batch (${plan.batch.size} oldest proofs): ${plan.batch.asins.map(row => row.asin).slice(0, 8).join(', ')} ...`);
  console.log(`Written: ${path.relative(rootDir, OUT_PATH)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
