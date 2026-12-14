#!/usr/bin/env node
/**
 * scripts/phase113b_activation_inventory.mjs
 *
 * Phase 113B — reproducible activation inventory for the candidates that Fase
 * 113A reported as READY_FOR_ACTIVATION.
 *
 * It does not re-open the technical evidence: that proof stays valid. It only
 * re-checks the production conditions that can change after the 113A review:
 *
 *   - the committed registry (is the exact offer already ACTIVE?),
 *   - Two-Gate on the current registry state,
 *   - the affiliate tag and the built link for the marketplace,
 *   - the delivery status in the stored evidence,
 *   - the remaining blockers.
 *
 * It never writes the queue, the registry or the overlay. The output is a
 * separate, reproducible activation list; automatic activation stays off.
 *
 * Usage:
 *   node scripts/phase113b_activation_inventory.mjs
 *   node scripts/phase113b_activation_inventory.mjs --json
 */

import fs from 'node:fs';
import path from 'node:path';

import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { buildCanonicalPartSearchUrl } from '../src/affiliate/AmazonAffiliateProvider.js';
import { validateAmazonLink } from '../src/affiliate/AmazonLinkValidator.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const outDir = path.resolve(path.join(projectRoot, 'output', 'phase113b'));

const reviewPath = path.join(projectRoot, 'output', 'phase113a', 'phase113a_candidate_review.json');
const previous = JSON.parse(fs.readFileSync(reviewPath, 'utf8'));
const ready = Array.isArray(previous.ready) ? previous.ready : [];

const env = {
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};
const tagFor = marketplace => (marketplace === 'amazon.de' ? env.AMAZON_ASSOCIATE_TAG_DE : env.AMAZON_ASSOCIATE_TAG_NL);

// Two-Gate reports its outcome as a map of named checks per gate, not as a
// boolean. A gate passes only when every recorded check is true.
const gatePassed = checks => Boolean(
  checks && typeof checks === 'object' && !Array.isArray(checks)
  && Object.keys(checks).length > 0
  && Object.values(checks).every(value => value === true)
);

const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: true,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

const now = Date.now();

const rows = ready.map(item => {
  const candidate = {
    part_number: item.part_number,
    asin: item.asin,
    marketplace: item.marketplace,
    brand: item.brand,
    manufacturer_part_number: item.manufacturer_part_number,
    ean_gtin: item.ean_gtin,
    product_title: item.product_title,
    delivery_status: item.delivery_status,
    delivery_evidence: item.delivery_evidence,
    delivery_destination_context: item.delivery_destination_context || null,
    delivery_evidence_date: item.delivery_evidence_date || item.checked_at || null,
    independent_evidence_url: item.independent_evidence_url,
    independent_evidence_scope: item.independent_evidence_scope || null,
    archive_phase: item.archive_phase,
    archive_path: item.archive_path
  };

  const deliveryText = String(candidate.delivery_evidence || '');
  // Wave 10B §8 Problem C: on amazon.de only an explicit Dutch destination
  // proves NL delivery, and it never proves German delivery.
  const hasNlDeliveryOnDe = candidate.marketplace === 'amazon.de'
    && candidate.cannotShipNl !== true
    && candidate.ships_to_nl !== false
    && (candidate.ships_to_nl === true || /bezorgen\s+in\s+nederland|levering\s+(?:naar|in)\s+nederland|lieferung\s+nach\s+(?:den\s+)?niederlande|delivery\s+to\s+the\s+netherlands/i.test(deliveryText));
  if (hasNlDeliveryOnDe) {
    candidate.ships_to_nl = true;
    candidate.shipping_evidence_url = `https://www.amazon.de/dp/${candidate.asin}`;
    candidate.shipping_checked_at = item.checked_at || new Date(now).toISOString();
  }
  const hasDeDelivery = candidate.marketplace === 'amazon.de' && candidate.ships_to_de === true;

  const existing = registry.getOffer(candidate.part_number, candidate.marketplace, candidate.asin);
  const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });

  const tag = tagFor(candidate.marketplace);
  const link = buildCanonicalPartSearchUrl(candidate.part_number, candidate.marketplace, env);
  const linkCheck = validateAmazonLink(link, { marketplace: candidate.marketplace, tag });

  const blockers = [];
  if (evaluation.status === 'ALREADY_ACTIVE') blockers.push('ALREADY_ACTIVE_IN_REGISTRY');
  else if (evaluation.status !== 'READY_FOR_ACTIVATION') {
    blockers.push(...(evaluation.reasons.length ? evaluation.reasons : [`ENGINE_STATUS_${evaluation.status}`]));
  }
  if (!linkCheck.valid) blockers.push(...(linkCheck.errors || ['INVALID_AFFILIATE_LINK']).map(String));
  if (String(candidate.delivery_status || '').toUpperCase() !== 'SHIPS' && !hasDeDelivery && !hasNlDeliveryOnDe) {
    blockers.push('DELIVERY_EVIDENCE_MISSING');
  }
  if (candidate.marketplace === 'amazon.de' && !hasDeDelivery && !hasNlDeliveryOnDe) {
    blockers.push('DE_OR_NL_DELIVERY_NOT_RECORDED');
  }

  const candidateBlockers = blockers.filter(reason => reason !== 'ACTIVATION_DISABLED_BY_POLICY');

  return {
    part_number: candidate.part_number,
    asin: candidate.asin,
    marketplace: candidate.marketplace,
    part_name: item.part_name,
    product_title: candidate.product_title,
    brand: candidate.brand,
    oem_brand_classification: item.oem_brand_classification,
    manufacturer_part_number: candidate.manufacturer_part_number,
    ean_gtin: candidate.ean_gtin,
    technical_match: {
      gate1: gatePassed(evaluation.evidence?.gate1) ? 'PASS' : 'FAIL',
      gate2: gatePassed(evaluation.evidence?.gate2) ? 'PASS' : 'FAIL',
      engine_status: evaluation.status,
      engine_reasons: evaluation.reasons
    },
    two_gate: gatePassed(evaluation.evidence?.gate1) && gatePassed(evaluation.evidence?.gate2) ? 'PASS' : 'FAIL',
    affiliate_authorization: {
      tag_present: Boolean(tag),
      link_valid: linkCheck.valid === true,
      link_errors: linkCheck.errors || []
    },
    shipping: {
      delivery_status: candidate.delivery_status || null,
      evidence: candidate.delivery_evidence || null
    },
    registry_status: existing ? existing.status || 'ACTIVE' : 'NOT_IN_REGISTRY',
    registry_offer: existing
      ? { asin: existing.asin, marketplace: existing.marketplace, affiliate_tag: existing.affiliate_tag || null }
      : null,
    remaining_blockers: candidateBlockers,
    activatable: candidateBlockers.length === 0
  };
});

const uniqueParts = new Set(rows.map(row => row.part_number));
const activatable = rows.filter(row => row.activatable);
const previouslyActive = rows.filter(row => row.registry_status === 'ALREADY_ACTIVE');
const withMultipleCandidates = Object.entries(
  rows.reduce((acc, row) => {
    acc[row.part_number] = (acc[row.part_number] || 0) + 1;
    return acc;
  }, {})
).filter(([, count]) => count > 1).map(([part]) => part);

const summary = {
  phase: '113B',
  generated_at: new Date().toISOString(),
  source_review: path.relative(projectRoot, reviewPath),
  reviewed_candidates: rows.length,
  unique_parts: uniqueParts.size,
  already_active: previouslyActive.length,
  fully_activatable: activatable.length,
  activatable_unique_parts: new Set(activatable.map(row => row.part_number)).size,
  blocked: rows.length - activatable.length - previouslyActive.length,
  parts_with_multiple_candidates: withMultipleCandidates,
  activation_allowed: false,
  activation_policy: 'Automatische activering blijft uit tot afzonderlijke vrijgave door de eigenaar.',
  registry: {
    total_records: registry.listOffers({}).length,
    active: registry.listOffers({ status: 'ACTIVE' }).length
  },
  candidates: rows
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'phase113b_activation_inventory.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

const lines = [
  '# Fase 113B — activatievoorraad van de READY-kandidaten',
  '',
  `Gemeten: ${summary.generated_at}`,
  '',
  `Bron: \`${summary.source_review}\`.`,
  '',
  `| Meetpunt | Aantal |`,
  `| --- | --- |`,
  `| Opnieuw gecontroleerd | ${summary.reviewed_candidates} |`,
  `| Unieke onderdelen | ${summary.unique_parts} |`,
  `| Inmiddels al ACTIVE in de registry | ${summary.already_active} |`,
  `| Volledig activeerbaar | ${summary.fully_activatable} over ${summary.activatable_unique_parts} onderdelen |`,
  `| Geblokkeerd door een productievoorwaarde | ${summary.blocked} |`,
  '',
  summary.parts_with_multiple_candidates.length
    ? `Onderdelen met meer dan één kandidaat: ${summary.parts_with_multiple_candidates.join(', ')}.`
    : 'Elk onderdeel heeft hoogstens één kandidaat.',
  '',
  '| # | Onderdeel | ASIN | Marktplaats | Two-Gate | Registry | Tag | Levering | Activeerbaar | Blokkades |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
];
rows.forEach((row, index) => {
  lines.push(`| ${index + 1} | ${row.part_number} | ${row.asin} | ${row.marketplace} | ${row.two_gate} | ${row.registry_status} | ${row.affiliate_authorization.tag_present ? 'aanwezig' : 'ontbreekt'} | ${row.shipping.delivery_status || 'onbekend'} | ${row.activatable ? 'ja' : 'nee'} | ${row.remaining_blockers.length ? row.remaining_blockers.join('; ') : '—'} |`);
});
lines.push(
  '',
  'Automatische activering staat uit. Deze lijst is alleen een voorraad: elke regel',
  'activeert pas na afzonderlijke vrijgave door de eigenaar en na een nieuwe',
  'Two-Gate-controle op het moment van activeren.',
  ''
);
fs.writeFileSync(path.join(outDir, 'PHASE113B_ACTIVATION_INVENTORY.md'), lines.join('\n'), 'utf8');

if (asJson) {
  console.log(JSON.stringify({ ...summary, candidates: undefined }, null, 2));
} else {
  console.log(`Fase 113B inventaris — ${summary.reviewed_candidates} kandidaten, ${summary.unique_parts} onderdelen`);
  console.log(`al ACTIVE: ${summary.already_active}  activeerbaar: ${summary.fully_activatable}  geblokkeerd: ${summary.blocked}`);
  for (const row of rows) {
    console.log(`${row.activatable ? 'READY ' : 'BLOCK '} ${row.part_number} ${row.asin} ${row.marketplace} ${row.registry_status} ${row.remaining_blockers.join('; ')}`);
  }
  console.log(`Uitvoer: ${path.relative(projectRoot, outDir)}`);
}
