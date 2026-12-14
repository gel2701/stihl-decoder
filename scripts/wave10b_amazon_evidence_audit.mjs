#!/usr/bin/env node
/**
 * scripts/wave10b_amazon_evidence_audit.mjs
 *
 * Wave 10B §8 — reproducible audit of the evidence of the Amazon archive
 * candidates and of the 15 owner-released runtime-overlay offers.
 *
 * It only reads. It never writes the registry, the queue, the overlay or any
 * source. Purpose:
 *   - count the real status of every archive candidate under the strict rules;
 *   - show how many candidates depend on the three evidence defects that were
 *     found (invented MPN, part-level "independent" evidence, destinationless
 *     delivery proof);
 *   - re-check the 15 activated overlay offers against the same rules.
 *
 * Usage:
 *   node scripts/wave10b_amazon_evidence_audit.mjs
 *   node scripts/wave10b_amazon_evidence_audit.mjs --json
 */

import fs from 'node:fs';
import path from 'node:path';

import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const cliArgs = process.argv.slice(2);
const asJson = cliArgs.includes('--json');
const withRows = cliArgs.includes('--rows');
const outDir = path.join(projectRoot, 'output', 'wave10b');
fs.mkdirSync(outDir, { recursive: true });

const env = {
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: false,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

const now = Date.now();
const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
const seen = new Set();
const rows = [];
// Enrichment from the existing archive: a released candidate that lacks the
// recorded delivery location inherits it from the archive check of the same
// ASIN. No new page is fetched and nothing is invented.
const archiveByAsin = new Map();
for (const candidate of source.candidates) {
  if (!archiveByAsin.has(candidate.asin)) archiveByAsin.set(candidate.asin, candidate);
}

const NEW_EVIDENCE_RULES = new Set([
  'NL_DESTINATION_NOT_EVIDENCED',
  'INDEPENDENT_ASIN_RELATION_UNSUPPORTED',
  'NL_DELIVERY_EVIDENCE_STALE'
]);

for (const candidate of source.candidates) {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
  const reasons = evaluation.reasons || [];
  // Simulated legacy pipeline: the old importer filled the MPN with the searched
  // part number, treated any amazon.nl delivery block as NL proof and accepted
  // part-level independent evidence.
  const legacyCandidate = {
    ...candidate,
    manufacturer_part_number: candidate.manufacturer_part_number || candidate.canonical_part_number,
    delivery_status: candidate.delivery_status === 'UNKNOWN' && candidate.delivery_evidence ? 'SHIPS' : candidate.delivery_status,
    ships_to_nl: candidate.delivery_status === 'UNKNOWN' && candidate.delivery_evidence ? true : candidate.ships_to_nl,
    delivery_destination_context: candidate.delivery_destination_context || 'NL_CONFIRMED',
    independent_evidence_scope: undefined
  };
  const legacy = evaluateAmazonCandidate({ candidate: legacyCandidate, registry, env, now });
  rows.push({
    part_number: candidate.part_number,
    asin: candidate.asin,
    marketplace: candidate.marketplace,
    status: evaluation.status,
    reasons,
    legacy_status: legacy.status,
    manufacturer_part_number: candidate.manufacturer_part_number,
    manufacturer_part_number_source: candidate.manufacturer_part_number_source,
    independent_evidence_scope: candidate.independent_evidence_scope,
    delivery_status: candidate.delivery_status,
    delivery_destination_context: candidate.delivery_destination_context,
    delivery_evidence_date: candidate.delivery_evidence_date,
    depends_on_removed_evidence_rule: reasons.some(reason => NEW_EVIDENCE_RULES.has(reason))
  });
}

const countBy = (list, pick) => list.reduce((acc, row) => {
  const key = pick(row) || 'UNKNOWN';
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});

const reasonCounts = {};
for (const row of rows) {
  for (const reason of row.reasons) {
    const key = String(reason).split(':')[0];
    reasonCounts[key] = (reasonCounts[key] || 0) + 1;
  }
}

const statusCounts = countBy(rows, row => row.status);
const legacyStatusCounts = countBy(rows, row => row.legacy_status);

const releasePath = path.join(projectRoot, 'data', 'affiliate', 'amazon_owner_release_113d.json');
let overlayAudit = [];
let releaseDocument = null;
try {
  releaseDocument = JSON.parse(fs.readFileSync(releasePath, 'utf8'));
} catch {
  releaseDocument = null;
}
if (releaseDocument && Array.isArray(releaseDocument.candidates)) {
  overlayAudit = releaseDocument.candidates.map(raw => {
    const archiveMatch = archiveByAsin.get(String(raw.asin || '').toUpperCase()) || null;
    const candidate = {
      ...raw,
      delivery_destination_context: raw.delivery_destination_context || archiveMatch?.delivery_destination_context || null,
      delivery_evidence_date: raw.delivery_evidence_date || archiveMatch?.delivery_evidence_date || null,
      independent_evidence_scope: raw.independent_evidence_scope || archiveMatch?.independent_evidence_scope || null
    };
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
    return {
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      status: evaluation.status,
      reasons: evaluation.reasons,
      evidence_provenance: evaluation.offer?.evidence_provenance || null,
      delivery_evidence: candidate.delivery_evidence || null,
      delivery_destination_context: candidate.delivery_destination_context || null,
      independent_evidence_scope: candidate.independent_evidence_scope || null
    };
  });
}

const summary = {
  phase: 'WAVE10B',
  generated_at: new Date().toISOString(),
  source_status: source.status,
  source_errors: source.errors.length,
  archive_candidates_measured: rows.length,
  unique_parts: new Set(rows.map(row => row.part_number)).size,
  strict: {
    statuses: statusCounts,
    top_reasons: Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]).slice(0, 12),
    depends_on_removed_evidence_rule: rows.filter(row => row.depends_on_removed_evidence_rule).length,
    missing_observed_mpn: rows.filter(row => !row.manufacturer_part_number).length,
    independent_evidence_part_only: rows.filter(row => row.independent_evidence_scope === 'PART_ONLY').length,
    nl_destination_not_evidenced: rows.filter(row => row.status !== 'ACTIVE' && row.delivery_destination_context === 'MARKETPLACE_DEFAULT_ONLY').length
  },
  simulated_legacy_pipeline: {
    statuses: legacyStatusCounts,
    note: 'Simulation of the pre-Wave-10B import rule (searched part number as MPN, any amazon.nl delivery block as NL proof, part-level independent evidence accepted). This is not a measured production count.'
  },
  owner_release_overlay: {
    document: releaseDocument ? path.relative(projectRoot, releasePath) : null,
    candidates: overlayAudit.length,
    statuses: countBy(overlayAudit, row => row.status),
    missing_destination_evidence: overlayAudit.filter(row => row.marketplace === 'amazon.nl' && !row.delivery_destination_context).length,
    candidates_audited: overlayAudit
  }
};

fs.writeFileSync(path.join(outDir, 'amazon_evidence_audit.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
if (withRows) {
  fs.writeFileSync(path.join(outDir, 'amazon_evidence_audit_rows.json'), JSON.stringify({ generated_at: summary.generated_at, rows }, null, 2) + '\n', 'utf8');
}

const md = [
  '# Wave 10B — Amazon-bewijsaudit',
  '',
  `Gemeten: ${summary.generated_at}`,
  '',
  `| Meetpunt | Waarde |`,
  `| --- | ---: |`,
  `| Archiefkandidaten gemeten | ${summary.archive_candidates_measured} |`,
  `| Unieke onderdelen | ${summary.unique_parts} |`,
  `| READY_FOR_ACTIVATION (strikt) | ${statusCounts.READY_FOR_ACTIVATION || 0} |`,
  `| NEEDS_EVIDENCE (strikt) | ${statusCounts.NEEDS_EVIDENCE || 0} |`,
  `| REJECTED (strikt) | ${statusCounts.REJECTED || 0} |`,
  `| ALREADY_ACTIVE | ${statusCounts.ALREADY_ACTIVE || 0} |`,
  `| SOURCE_UNAVAILABLE | ${statusCounts.SOURCE_UNAVAILABLE || 0} |`,
  `| READY onder de gesimuleerde oude importregel | ${legacyStatusCounts.READY_FOR_ACTIVATION || 0} |`,
  `| Kandidaten die op een verwijderde bewijsregel leunden | ${summary.strict.depends_on_removed_evidence_rule} |`,
  `| Zonder werkelijk waargenomen MPN | ${summary.strict.missing_observed_mpn} |`,
  `| Onafhankelijk bewijs alleen op onderdeelniveau | ${summary.strict.independent_evidence_part_only} |`,
  `| Zonder NL-bestemmingsbewijs | ${summary.strict.nl_destination_not_evidenced} |`,
  '',
  '## Belangrijkste blokkaderedenen (strikt)',
  '',
  ...summary.strict.top_reasons.map(([reason, count]) => `- \`${reason}\`: ${count}`),
  '',
  '## Vrijgegeven overlay-batch van 15 (hercontrole)',
  '',
  `| Meetpunt | Waarde |`,
  `| --- | ---: |`,
  `| Kandidaten in het vrijgavedocument | ${summary.owner_release_overlay.candidates} |`,
  `| Nog steeds READY_FOR_ACTIVATION / ACTIVE | ${(summary.owner_release_overlay.statuses.READY_FOR_ACTIVATION || 0) + (summary.owner_release_overlay.statuses.ALREADY_ACTIVE || 0)} |`,
  `| NEEDS_EVIDENCE onder de strikte regel | ${summary.owner_release_overlay.statuses.NEEDS_EVIDENCE || 0} |`,
  `| Zonder vastgelegd NL-bestemmingsbewijs | ${summary.owner_release_overlay.missing_destination_evidence} |`,
  '',
  'Geen enkele bestaande ACTIVE-aanbieding is verwijderd of gedegradeerd. Deze audit',
  'legt vast welke aanbiedingen op bewijs rusten dat de strikte regel niet haalt.',
  ''
];
fs.writeFileSync(path.join(outDir, 'AMAZON_EVIDENCE_AUDIT.md'), md.join('\n'), 'utf8');

if (asJson) {
  console.log(JSON.stringify({ ...summary, owner_release_overlay: { ...summary.owner_release_overlay, candidates_audited: undefined } }, null, 2));
} else {
  console.log(md.join('\n'));
  console.log(`Uitvoer: ${path.relative(projectRoot, outDir)}`);
}
