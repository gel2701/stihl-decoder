#!/usr/bin/env node
/**
 * scripts/phase113a_review_candidates.mjs
 *
 * Phase 113A — reproducible review of the archived Amazon candidates.
 *
 * It re-uses the Phase 113 evaluation (the same Two-Gate, the same registry and
 * the same historical mismatch check) and writes three artefacts:
 *
 *   output/phase113a/phase113a_candidate_review.json   measured summary + READY list
 *   output/phase113a/PHASE113A_READY_CANDIDATES.md      every fully activatable candidate
 *   output/phase113a/PHASE113A_REJECTED_REVIEW.md       every rejection with its category
 *
 * Two measurements are reported:
 *
 *   baseline_conditions  the same conditions as the earlier local batch (no
 *                        ACTIVE offer in the working set), so the earlier
 *                        64 / 1.609 / 327 split can be audited;
 *   with_live_registry   the authoritative measurement against the committed
 *                        registry, which holds the real ACTIVE offers.
 *
 * Nothing is written to the queue, the registry or the overlay. The script only
 * measures. No network access.
 *
 * Usage:
 *   node scripts/phase113a_review_candidates.mjs
 *   node scripts/phase113a_review_candidates.mjs --max 500 --out /tmp/phase113a
 */

import fs from 'node:fs';
import path from 'node:path';

import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const value = (flag, fallback = null) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback);
const max = Math.max(1, Number(value('--max', 2000)) || 2000);
const outDir = path.resolve(value('--out', path.join(projectRoot, 'output', 'phase113a')));

const env = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

/**
 * Why a rejection is final. Only a proven wrong or contradictory match may stay
 * REJECTED; a candidate that only lacks evidence moves back to NEEDS_EVIDENCE.
 */
export const REJECTION_CATEGORIES = Object.freeze({
  WRONG_PART_NUMBER: 'Aantoonbaar verkeerd onderdeelnummer',
  WRONG_PRODUCT_TYPE: 'Aantoonbaar verkeerd fysisch onderdeeltype (complete machine)',
  HISTORICAL_ERROR: 'Historisch bevestigde fout',
  CONFLICTING_IDENTITY: 'Conflicterende merk- of MPN-identiteit',
  MISSING_EVIDENCE: 'Ontbrekend bewijs',
  AMBIGUOUS_MULTIPACK: 'Ambigue multipack of kit'
});

const FINAL_REJECTION_PATTERNS = [
  [/^INVALID_CANONICAL_PART$/, 'WRONG_PART_NUMBER'],
  [/^EXACT_PART_NUMBER_NOT_IN_TITLE$/, 'WRONG_PART_NUMBER'],
  [/^INVALID_ASIN$/, 'CONFLICTING_IDENTITY'],
  [/^UNSUPPORTED_MARKETPLACE$/, 'CONFLICTING_IDENTITY'],
  [/^INVALID_GTIN$/, 'CONFLICTING_IDENTITY'],
  [/^GTIN_MISMATCH/, 'CONFLICTING_IDENTITY'],
  [/^ASIN_MISMATCH/, 'CONFLICTING_IDENTITY'],
  [/^HISTORICAL_MISMATCH/, 'HISTORICAL_ERROR'],
  [/^PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE$/, 'WRONG_PRODUCT_TYPE'],
  [/^PRODUCT_TYPE_MISMATCH:/, 'AMBIGUOUS_MULTIPACK'],
  [/^AMBIGUOUS_KIT_OR_ASSEMBLY/, 'AMBIGUOUS_MULTIPACK'],
  [/^AMBIGUOUS_MULTIPLE_PART_NUMBERS$/, 'AMBIGUOUS_MULTIPACK'],
  [/^MULTIPLE_PART_NUMBERS_IN_TITLE$/, 'AMBIGUOUS_MULTIPACK'],
  [/^PACKAGE_QUANTITY_MISMATCH/, 'AMBIGUOUS_MULTIPACK'],
  [/^MULTIPACK_/, 'AMBIGUOUS_MULTIPACK']
];

/**
 * @param {Array<string>} reasons
 * @returns {string} one of REJECTION_CATEGORIES keys
 */
export function classifyRejection(reasons = []) {
  for (const reason of reasons) {
    for (const [pattern, category] of FINAL_REJECTION_PATTERNS) {
      if (pattern.test(String(reason))) return category;
    }
  }
  return 'MISSING_EVIDENCE';
}

const isFinalRejection = row => {
  const category = classifyRejection(row.reasons);
  return category !== 'MISSING_EVIDENCE' && category !== 'AMBIGUOUS_MULTIPACK';
};

function countStatuses(rows) {
  const counts = {};
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1;
  return counts;
}

function reviewPass(candidates, registry) {
  return candidates.map(candidate => {
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now: Date.parse('2026-12-13T12:00:00Z') });
    const partEntry = PartCatalogResolver.resolvePartNumber(candidate.part_number);
    return {
      candidate: {
        part_number: candidate.part_number,
        asin: candidate.asin,
        marketplace: candidate.marketplace,
        brand: candidate.brand,
        manufacturer_part_number: candidate.manufacturer_part_number,
        ean_gtin: candidate.ean_gtin,
        product_title: candidate.product_title,
        delivery_status: candidate.delivery_status,
        delivery_evidence: candidate.delivery_evidence || null,
        independent_evidence_url: candidate.independent_evidence_url || null,
        archive_phase: candidate.archive_phase,
        archive_path: candidate.archive_path
      },
      part_name: partEntry?.part_name || partEntry?.name || null,
      status: evaluation.status,
      reasons: evaluation.reasons,
      evidence: evaluation.evidence || {}
    };
  });
}

const source = readEvidenceArchiveSource({ maxCandidates: max });

// Pass 1 — the conditions of the earlier local batch: no ACTIVE offer is visible
// in the working set, so the old 64 / 1.609 / 327 split is reproducible.
const reported = reviewPass(source.candidates, { getOffer: () => null });

// Pass 2 — the authoritative measurement against the committed registry.
const liveRegistry = new VerifiedOfferRegistry({
  productionActivationAllowed: true,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
liveRegistry.loadFromFile();
const live = reviewPass(source.candidates, liveRegistry);

const activeOffers = liveRegistry.listOffers({ status: 'ACTIVE' });
const activeParts = new Set(activeOffers.map(offer => offer.part_number));
const liveByKey = new Map(live.map(row => [`${row.candidate.part_number}|${row.candidate.marketplace}|${row.candidate.asin}`, row]));

const reportedStatuses = countStatuses(reported);
const liveStatuses = countStatuses(live);

const reportedRejected = reported.filter(row => row.status === 'REJECTED');
const rejectedByCategory = {};
for (const row of reportedRejected) {
  const category = classifyRejection(row.reasons);
  rejectedByCategory[category] = (rejectedByCategory[category] || 0) + 1;
}
const reusable = reportedRejected.filter(row => !isFinalRejection(row));
const finalRejections = reportedRejected.filter(row => isFinalRejection(row));
// Every row that the earlier batch reported as REJECTED: the rows that stay
// rejected plus the ambiguous rows that now return to NEEDS_EVIDENCE. This set
// must match the 327 of the earlier local measurement.
// Rows that carry an unresolved ambiguity instead of a final rejection. They
// were rejected in the earlier batch and now continue as NEEDS_EVIDENCE.
const AMBIGUOUS_RE = /^(?:MULTIPLE_PART_NUMBERS_IN_TITLE$|AMBIGUOUS_MULTIPLE_PART_NUMBERS$|AMBIGUOUS_KIT_OR_ASSEMBLY|PACKAGE_QUANTITY_MISMATCH|PRODUCT_TYPE_MISMATCH:)/;
const ambiguousRows = reported.filter(row => row.status === 'NEEDS_EVIDENCE' && AMBIGUOUS_RE.test(String(row.reasons[0] || '')));
const legacyRejectedRows = [...reportedRejected, ...ambiguousRows];
const reasonHistogram = {};
for (const row of reportedRejected) {
  const key = String(row.reasons[0] || 'UNKNOWN');
  reasonHistogram[key] = (reasonHistogram[key] || 0) + 1;
}

const ready = live.filter(row => row.status === 'READY_FOR_ACTIVATION').map(row => ({
  part_number: row.candidate.part_number,
  asin: row.candidate.asin,
  marketplace: row.candidate.marketplace,
  part_name: row.part_name,
  brand: row.candidate.brand || null,
  oem_brand_classification: row.evidence.oem_brand_classification || null,
  manufacturer_part_number: row.candidate.manufacturer_part_number || null,
  ean_gtin: row.candidate.ean_gtin || null,
  product_title: row.candidate.product_title,
  delivery_status: row.candidate.delivery_status,
  delivery_evidence: row.candidate.delivery_evidence || null,
  independent_evidence_url: row.candidate.independent_evidence_url || null,
  archive_phase: row.candidate.archive_phase,
  archive_path: row.candidate.archive_path,
  gate1: row.evidence.gate1 ? 'PASS' : null,
  gate2: row.evidence.gate2 ? 'PASS' : null
}));

// The earlier READY set that is in fact already covered by an ACTIVE offer.
const earlierReady = reported.filter(row => row.status === 'READY_FOR_ACTIVATION');
const earlierReadyNowActive = earlierReady.filter(row => {
  const current = liveByKey.get(`${row.candidate.part_number}|${row.candidate.marketplace}|${row.candidate.asin}`);
  return current && current.status === 'ALREADY_ACTIVE';
});

const summary = {
  phase: '113A',
  generated_at: new Date().toISOString(),
  measured_candidates: reported.length,
  configured_maximum: max,
  source_status: source.status,
  baseline_conditions: {
    statuses: reportedStatuses,
    reclassified_from_rejected: ambiguousRows.length,
    ready_count: reportedStatuses.READY_FOR_ACTIVATION || 0,
    needs_evidence_count: reportedStatuses.NEEDS_EVIDENCE || 0,
    rejected_count: reportedStatuses.REJECTED || 0,
    rejected_by_category: rejectedByCategory,
    rejected_reason_histogram: reasonHistogram,
    stays_rejected: finalRejections.length,
    rejected_reusable_as_needs_evidence: reusable.length,
    reclassified_to_needs_evidence: reported.filter(row => row.status === 'NEEDS_EVIDENCE' && /^(?:AMBIGUOUS_|PACKAGE_QUANTITY_MISMATCH)/.test(String(row.reasons[0] || ''))).length
  },
  with_live_registry: {
    statuses: liveStatuses,
    ready_count: ready.length,
    ready_unique_parts: new Set(ready.map(item => item.part_number)).size,
    already_active_count: liveStatuses.ALREADY_ACTIVE || 0,
    needs_evidence_count: liveStatuses.NEEDS_EVIDENCE || 0,
    rejected_count: liveStatuses.REJECTED || 0
  },
  earlier_ready_now_already_active: earlierReadyNowActive.length,
  registry: {
    total_records: liveRegistry.listOffers({}).length,
    active: activeOffers.length,
    active_nl: activeOffers.filter(offer => (offer.marketplace || 'amazon.nl') === 'amazon.nl').length,
    active_de: activeOffers.filter(offer => offer.marketplace === 'amazon.de').length,
    unique_parts_with_active_offer: activeParts.size
  },
  ready
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'phase113a_candidate_review.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

const table = [
  '| # | Onderdeel | ASIN | Marktplaats | Merk | Type | Titel | Bewijs |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |'
];
ready.forEach((item, index) => {
  table.push(`| ${index + 1} | ${item.part_number} | ${item.asin} | ${item.marketplace} | ${item.brand} | ${item.oem_brand_classification} | ${String(item.product_title).replace(/\|/g, '/')} | ${item.independent_evidence_url ? 'onafhankelijke catalogus' : 'geen'} |`);
});
fs.writeFileSync(path.join(outDir, 'PHASE113A_READY_CANDIDATES.md'), [
  '# Fase 113A — volledig activeerbare kandidaten',
  '',
  `Gemeten: ${new Date().toISOString()} — ${reported.length} kandidaten uit bestaande archieven (bovengrens ${max}).`,
  '',
  `READY_FOR_ACTIVATION tegen de gecommitte registry: **${ready.length}** over **${summary.with_live_registry.ready_unique_parts}** unieke onderdelen.`,
  `ALREADY_ACTIVE: **${summary.with_live_registry.already_active_count}**.`,
  '',
  ...table,
  '',
  'Elke regel doorliep Gate 1 en Gate 2, heeft een exact onderdeelnummer in de titel,',
  'een verifieerbaar merk, een geldige GTIN of geen GTIN, een leveringsbewijs en een',
  'onafhankelijke catalogus-URL. Activatie staat uit tot de eigenaar die inschakelt.',
  ''
].join('\n'), 'utf8');

const rejectedLines = [
  '# Fase 113A — controle van de REJECTED-kandidaten',
  '',
  `Gemeten: ${new Date().toISOString()} — ${reportedRejected.length} kandidaten blijven REJECTED; ${ambiguousRows.length} kandidaten met alleen ontbrekend bewijs of een ambigue match gaan naar NEEDS_EVIDENCE.`,
  '',
  '| Categorie | Aantal | Besluit |',
  '| --- | --- | --- |'
];
const legacyByCategory = {};
for (const row of legacyRejectedRows) {
  const category = classifyRejection(row.reasons);
  legacyByCategory[category] = (legacyByCategory[category] || 0) + 1;
}
for (const [category, count] of Object.entries(legacyByCategory)) {
  const label = REJECTION_CATEGORIES[category] || category;
  const decision = ['MISSING_EVIDENCE', 'AMBIGUOUS_MULTIPACK'].includes(category)
    ? 'naar NEEDS_EVIDENCE (niet aantoonbaar onjuist)'
    : 'blijft REJECTED';
  rejectedLines.push(`| ${label} | ${count} | ${decision} |`);
}
const legacyReusable = legacyRejectedRows.filter(row => !isFinalRejection(row));
rejectedLines.push(
  '',
  `Blijft REJECTED: **${finalRejections.length}**. Opnieuw bruikbaar als NEEDS_EVIDENCE: **${legacyReusable.length}**.`,
  `Daarvan zijn er ${earlierReadyNowActive.length} van de eerdere ${earlierReady.length} READY-kandidaten in werkelijkheid al ALREADY_ACTIVE.`,
  '',
  '| Onderdeel | ASIN | Marktplaats | Reden | Categorie | Besluit |',
  '| --- | --- | --- | --- | --- | --- |'
);
for (const row of legacyRejectedRows) {
  const category = classifyRejection(row.reasons);
  const final = isFinalRejection(row);
  rejectedLines.push(`| ${row.candidate.part_number} | ${row.candidate.asin} | ${row.candidate.marketplace} | ${String(row.reasons.slice(0, 3).join('; ')).replace(/\|/g, '/')} | ${REJECTION_CATEGORIES[category]} | ${final ? 'REJECTED' : 'NEEDS_EVIDENCE'} |`);
}
rejectedLines.push('');
fs.writeFileSync(path.join(outDir, 'PHASE113A_REJECTED_REVIEW.md'), rejectedLines.join('\n'), 'utf8');

console.log(JSON.stringify({
  out: outDir,
  measured_candidates: reported.length,
  baseline_conditions: summary.baseline_conditions,
  with_live_registry: summary.with_live_registry,
  earlier_ready_now_already_active: summary.earlier_ready_now_already_active,
  registry: summary.registry
}, null, 2));
