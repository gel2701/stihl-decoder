#!/usr/bin/env node
/**
 * scripts/de12_alternative_triage.mjs
 *
 * Phase DE-12 — triage of the 209 alternative ASINs that DE-11 recorded.
 *
 * DE-11 found these listings on Amazon.de for parts whose original ASIN never
 * proved German delivery. A new ASIN is a new offer, so it may only become
 * ACTIVE after the full Two-Gate product verification of `AGENTS.md` rules 3
 * and 4: an independent, non-marketplace source must link that exact ASIN to the
 * manufacturer, the MPN and the physical product.
 *
 * An Amazon title that names the part number is the seller's own claim. It is
 * useful input, but it cannot certify the ASIN. This script therefore records,
 * per candidate, exactly which proof is missing and keeps the candidate in
 * NEEDS_EVIDENCE. It never activates, never writes to the offer registry and
 * never marks a listing as rejected without proof that it is the wrong product.
 *
 * Output: data/affiliate/de12_alternative_status.json
 *
 * Usage:
 *   node scripts/de12_alternative_triage.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const ALT_PATH = path.join(rootDir, 'data', 'affiliate', 'de11_alternative_asins.json');
const REGISTRY_PATH = path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de12_alternative_status.json');

const normalize = value => String(value || '').replace(/[^0-9]/g, '');
const partNumbersIn = text => {
  const found = new Set();
  for (const match of String(text || '').matchAll(/(\d{4})[\s.\-–]?(\d{3})[\s.\-–]?(\d{4})/g)) {
    found.add(`${match[1]}${match[2]}${match[3]}`);
  }
  return [...found];
};

const alternatives = JSON.parse(fs.readFileSync(ALT_PATH, 'utf8'));
const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
const registryAsins = new Map();
for (const offer of (registry.offers || [])) {
  if (!registryAsins.has(offer.asin)) registryAsins.set(offer.asin, []);
  registryAsins.get(offer.asin).push(offer);
}

const rows = [];
const counts = {
  alternatives: 0,
  already_in_registry: 0,
  already_in_registry_same_part: 0,
  target_part_named_in_title: 0,
  other_part_named_in_title: 0,
  no_part_number_in_title: 0,
  missing_independent_source: 0,
  activated_by_this_phase: 0
};

for (const result of (alternatives.results || [])) {
  const target = normalize(result.part_number);
  for (const candidate of (result.candidates || [])) {
    counts.alternatives += 1;
    const asin = String(candidate.asin || '').toUpperCase();
    const existing = registryAsins.get(asin) || [];
    const samePart = existing.find(offer => normalize(offer.part_number) === target) || null;
    const titleParts = partNumbersIn(candidate.title || candidate.product_title || '');
    const namesTarget = Boolean(target) && titleParts.includes(target);
    const namesOther = titleParts.length > 0 && !namesTarget;

    if (existing.length > 0) counts.already_in_registry += 1;
    if (samePart) counts.already_in_registry_same_part += 1;
    if (namesTarget) counts.target_part_named_in_title += 1;
    if (namesOther) counts.other_part_named_in_title += 1;
    if (titleParts.length === 0) counts.no_part_number_in_title += 1;

    // The only independent sources stored for a part are the catalog pages of the
    // offers that already passed Two-Gate. They describe the part, not this ASIN,
    // so they cannot certify a different listing.
    const missingProof = [];
    if (!samePart) missingProof.push('ASIN_PRODUCT_IDENTITY_PROOF');
    missingProof.push('INDEPENDENT_NON_MARKETPLACE_SOURCE_LINKING_ASIN');
    if (!namesTarget) missingProof.push('LISTING_NAMES_PART_NUMBER');
    counts.missing_independent_source += 1;

    let decision;
    let status;
    if (samePart) {
      decision = 'ALREADY_ADJUDICATED';
      status = samePart.status;
    } else if (existing.length > 0) {
      decision = 'NEEDS_EVIDENCE';
      status = 'ASIN_IDENTITY_UNVERIFIED';
    } else {
      decision = 'NEEDS_EVIDENCE';
      status = 'ASIN_IDENTITY_UNVERIFIED';
    }

    rows.push({
      part_number: target,
      failed_asin: result.failed_asin || null,
      priority: result.priority || null,
      asin,
      title: candidate.title || candidate.product_title || null,
      deliverable_to_germany: candidate.deliverable === true,
      germany_delivery_text: candidate.delivery_location || null,
      part_numbers_named_in_title: titleParts,
      names_target_part_number: namesTarget,
      already_in_registry: existing.length > 0,
      registry_status: samePart ? samePart.status : (existing[0]?.status || null),
      decision,
      resulting_status: status,
      missing_proof: missingProof,
      why: samePart
        ? 'This ASIN is already a registry offer for the same part; it keeps its own adjudicated status.'
        : 'A new ASIN needs Two-Gate product verification with an independent non-marketplace source before it can become ACTIVE. An Amazon title alone is not that source.'
    });
  }
}

const report = {
  phase: 'DE-12',
  generated_at: new Date().toISOString(),
  source: {
    alternatives: 'data/affiliate/de11_alternative_asins.json',
    registry: 'data/affiliate/verified_amazon_registry.json'
  },
  policy: {
    two_gate_required: true,
    self_certification_forbidden: true,
    activation_by_this_phase: false,
    rejected_requires_proof: true
  },
  counts,
  rows
};

fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`);

console.log(`Alternatives triaged: ${counts.alternatives}`);
console.log(`  already in registry: ${counts.already_in_registry} (same part: ${counts.already_in_registry_same_part})`);
console.log(`  target part number named in title: ${counts.target_part_named_in_title}`);
console.log(`  only another part number named: ${counts.other_part_named_in_title}`);
console.log(`  no part number in title: ${counts.no_part_number_in_title}`);
console.log(`  missing independent source: ${counts.missing_independent_source}`);
console.log(`  activated: ${counts.activated_by_this_phase}`);
console.log('Written: data/affiliate/de12_alternative_status.json');
