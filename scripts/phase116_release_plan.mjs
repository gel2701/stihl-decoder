#!/usr/bin/env node
/**
 * scripts/phase116_release_plan.mjs
 *
 * Phase 116 — build the bounded owner releases for every candidate that the
 * restored practical matching policy proves.
 *
 * Order (owner instruction §7):
 *   1. parts without any Amazon or eBay buy option,
 *   2. parts without an Amazon link,
 *   3. GSC priority parts,
 *   4. extra Amazon marketplace coverage (amazon.de before amazon.nl),
 *   5. extra offers on already covered parts.
 * Within one pass a part gets one offer first; a second ASIN for the same part
 * follows only after every part has had its first pass.
 *
 * Every release holds at most 15 candidates, gets its own approval id, and is
 * re-evaluated by the server when it is activated. This script writes documents
 * only; it never activates anything.
 *
 * Usage:
 *   node scripts/phase116_release_plan.mjs            # preview
 *   node scripts/phase116_release_plan.mjs --write    # write the release documents
 *   node scripts/phase116_release_plan.mjs --write --releases 5
 */

import fs from 'node:fs';
import path from 'node:path';

import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { EVIDENCE_ROUTES, EVIDENCE_RULES_VERSION, MATCHING_POLICY_VERSION } from '../src/affiliate/AmazonMatchingPolicy.js';
import { evaluateAmazonCandidate, readDiscoveryPriorityParts } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const write = args.includes('--write');
const releasesArg = args.indexOf('--releases');
const maxReleases = releasesArg >= 0 ? Number(args[releasesArg + 1]) : null;
const suffixArg = args.indexOf('--suffix');
const suffix = suffixArg >= 0 ? String(args[suffixArg + 1] || 'a') : 'a';

export const RELEASE_MAX = 15;

const env = {
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: false,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

const now = Date.now();
const buyable = readJson(path.join(projectRoot, 'output', 'phase116', 'buyable_parts_before.json'));
const buyableParts = new Set((buyable?.buyable_part_numbers || []).map(value => String(value).replace(/[^0-9]/g, '')));
const amazonParts = new Set();
const amazonMarketByPart = new Map();
for (const [part, markets] of Object.entries(buyable?.marketplace_by_part || {})) {
  const list = Array.isArray(markets) ? markets : Object.keys(markets || {});
  const amazonMarkets = list.filter(market => /^amazon\./i.test(String(market)));
  if (amazonMarkets.length > 0) amazonParts.add(part);
  amazonMarketByPart.set(part, amazonMarkets);
}
const gscPriority = readDiscoveryPriorityParts({ force: true });

const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
const ready = [];
const seen = new Set();
for (const candidate of source.candidates) {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
  if (evaluation.status !== 'READY_FOR_ACTIVATION') continue;
  ready.push({ candidate, route: evaluation.evidence.evidence_route, offer: evaluation.offer });
}

function rank(row) {
  const part = row.candidate.part_number;
  if (!buyableParts.has(part)) return { tier: 0, label: 'FIRST_BUY_OPTION' };
  if (!amazonParts.has(part)) return { tier: 1, label: 'FIRST_AMAZON_LINK' };
  if (gscPriority.has(part)) return { tier: 2, label: 'GSC_PRIORITY' };
  const markets = amazonMarketByPart.get(part) || [];
  if (row.candidate.marketplace === 'amazon.de' && !markets.includes('amazon.de')) return { tier: 3, label: 'EXTRA_MARKETPLACE_DE' };
  if (row.candidate.marketplace === 'amazon.nl' && !markets.includes('amazon.nl')) return { tier: 3, label: 'EXTRA_MARKETPLACE_NL' };
  return { tier: 4, label: 'EXTRA_OFFER_COVERED_PART' };
}

const ranked = ready.map(row => ({ ...row, ...rank(row) }));
ranked.sort((a, b) => {
  if (a.tier !== b.tier) return a.tier - b.tier;
  const marketplaceOrder = row => (row.candidate.marketplace === 'amazon.de' ? 0 : 1);
  if (marketplaceOrder(a) !== marketplaceOrder(b)) return marketplaceOrder(a) - marketplaceOrder(b);
  return a.candidate.part_number.localeCompare(b.candidate.part_number);
});

// One offer per part first, then the remaining offers on already covered parts.
const firstPass = [];
const secondPass = [];
const partSeen = new Set();
for (const row of ranked) {
  if (partSeen.has(row.candidate.part_number)) secondPass.push(row);
  else {
    partSeen.add(row.candidate.part_number);
    firstPass.push(row);
  }
}
const ordered = [...firstPass, ...secondPass];

const releases = [];
for (let index = 0; index < ordered.length; index += RELEASE_MAX) {
  releases.push(ordered.slice(index, index + RELEASE_MAX));
}
const selected = Number.isSafeInteger(maxReleases) && maxReleases > 0 ? releases.slice(0, maxReleases) : releases;

const documents = selected.map((rows, index) => {
  const name = `116${suffix}${index + 1}`;
  const approvalId = `PHASE116-OWNER-RELEASE-2026-12-14-${suffix.toUpperCase()}${index + 1}`;
  return {
    name,
    approvalId,
    document: {
      schema_version: '1.0.0',
      phase: '116',
      approval_id: approvalId,
      released_by: 'owner instruction FASE 116 — Amazon Practical Matching Policy Restoration & Activation Recovery',
      released_at: new Date(now).toISOString(),
      instruction: 'Activate every Route A or Route B candidate in this bounded batch through the existing activate-released route. The server re-runs the same evidence evaluation, Two-Gate, duplicate check and registry rules for every candidate.',
      policy: 'AMAZON_PRACTICAL_MATCHING_ACCEPTED_ROUTES_INDEPENDENT_ASIN_VERIFIED_AND_AMAZON_LISTING_COMPATIBLE',
      evidence_rules_version: EVIDENCE_RULES_VERSION,
      matching_policy_version: MATCHING_POLICY_VERSION,
      max_candidates: RELEASE_MAX,
      selection_rule: 'first buy option, then first Amazon link, then GSC priority, then extra marketplace coverage (DE before NL), then extra offers on covered parts; one offer per part in the first pass',
      candidates: rows.map(row => ({
        part_number: row.candidate.part_number,
        asin: row.candidate.asin,
        marketplace: row.candidate.marketplace,
        product_title: row.candidate.product_title,
        brand: row.candidate.brand,
        brand_source: row.candidate.brand_source || null,
        manufacturer_part_number: row.candidate.manufacturer_part_number || null,
        manufacturer_part_number_source: row.candidate.manufacturer_part_number_source || null,
        ean_gtin: row.candidate.ean_gtin || null,
        delivery_status: row.candidate.delivery_status || null,
        delivery_evidence: row.candidate.delivery_evidence || null,
        delivery_destination_context: row.candidate.delivery_destination_context || null,
        delivery_evidence_date: row.candidate.delivery_evidence_date || null,
        ships_to_nl: row.candidate.ships_to_nl ?? null,
        ships_to_de: row.candidate.ships_to_de ?? null,
        shipping_evidence_de: row.candidate.shipping_evidence_de || null,
        last_shipping_verified_de: row.candidate.last_shipping_verified_de || null,
        checked_at: row.candidate.checked_at || null,
        listing_observed_at: row.candidate.checked_at || null,
        independent_evidence_url: row.candidate.independent_evidence_url || null,
        independent_evidence_scope: row.candidate.independent_evidence_scope || null,
        independent_evidence_checked_at: row.candidate.independent_evidence_checked_at || null,
        archive_phase: row.candidate.archive_phase || null,
        archive_path: row.candidate.archive_path || null,
        evidence_route_expected: row.route,
        priority_label: row.label
      }))
    }
  };
});

const plan = {
  phase: 'PHASE116',
  generated_at: new Date(now).toISOString(),
  rules_version: EVIDENCE_RULES_VERSION,
  matching_policy_version: MATCHING_POLICY_VERSION,
  ready_total: ready.length,
  releases_planned: releases.length,
  releases_written: documents.length,
  max_candidates_per_release: RELEASE_MAX,
  tiers: ordered.reduce((acc, row) => {
    acc[row.label] = (acc[row.label] || 0) + 1;
    return acc;
  }, {}),
  routes: ordered.reduce((acc, row) => {
    acc[row.route] = (acc[row.route] || 0) + 1;
    return acc;
  }, {}),
  releases: documents.map(entry => ({
    release: entry.name,
    approval_id: entry.approvalId,
    candidates: entry.document.candidates.length,
    marketplaces: entry.document.candidates.reduce((acc, row) => {
      acc[row.marketplace] = (acc[row.marketplace] || 0) + 1;
      return acc;
    }, {}),
    parts: entry.document.candidates.map(row => `${row.part_number}|${row.marketplace}|${row.asin}`)
  }))
};

if (write) {
  for (const entry of documents) {
    const file = path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${entry.name}.json`);
    fs.writeFileSync(file, JSON.stringify(entry.document, null, 2) + '\n', 'utf8');
  }
  fs.mkdirSync(path.join(projectRoot, 'output', 'phase116'), { recursive: true });
  fs.writeFileSync(
    path.join(projectRoot, 'output', 'phase116', 'phase116_release_plan.json'),
    JSON.stringify(plan, null, 2) + '\n',
    'utf8'
  );
}

console.log(JSON.stringify({
  ready_total: plan.ready_total,
  releases_planned: plan.releases_planned,
  releases_written: plan.releases_written,
  tiers: plan.tiers,
  routes: plan.routes,
  first_release: plan.releases[0] || null
}, null, 2));
if (!write) console.log('(preview only — add --write to create the documents)');
if (documents.length === 0) console.log('no release documents: no candidate passed the current rules');
if (plan.routes[EVIDENCE_ROUTES.NEEDS_EVIDENCE]) console.log('unexpected route C in a release');
