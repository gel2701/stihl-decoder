#!/usr/bin/env node
/**
 * scripts/wave10c_evidence_enrichment.mjs
 *
 * Wave 10C — measured evidence enrichment over the existing allowed sources.
 *
 * It reads the evidence archives, the independent source ledger and the two
 * committed owner-release documents, re-evaluates every candidate with the
 * current evidence rules (WAVE10C) and writes:
 *   - output/wave10c/wave10c_evidence_enrichment.json
 *   - output/wave10c/wave10c_evidence_enrichment.md
 *
 * It never writes the registry, the queue, the overlay or a source. Nothing is
 * activated here; activation stays behind the existing production authorisation.
 *
 * Usage:
 *   node scripts/wave10c_evidence_enrichment.mjs
 *   node scripts/wave10c_evidence_enrichment.mjs --rows
 */

import fs from 'node:fs';
import path from 'node:path';

import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import {
  EVIDENCE_RULES_VERSION,
  evaluateAmazonCandidate,
  loadOwnerRelease
} from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const withRows = args.includes('--rows');
const outDir = path.join(projectRoot, 'output', 'wave10c');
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

const statusCounts = {};
const reasonCounts = {};
const brandSources = {};
const brandStatuses = {};
const gtinSources = {};
const rows = [];
const seen = new Set();
const archiveByAsin = new Map();
const destinationRank = candidate => (candidate.delivery_destination_context === 'NL_CONFIRMED' ? 2 : (candidate.ships_to_nl === true ? 1 : 0));

for (const candidate of source.candidates) {
  // Keep the strongest archived row per ASIN: a second check of the same page
  // can carry the recorded destination that the first one lacks.
  const known = archiveByAsin.get(candidate.asin);
  if (!known || destinationRank(candidate) > destinationRank(known)) archiveByAsin.set(candidate.asin, candidate);
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
  statusCounts[evaluation.status] = (statusCounts[evaluation.status] || 0) + 1;
  for (const reason of evaluation.reasons || []) {
    const code = String(reason).split(':')[0];
    reasonCounts[code] = (reasonCounts[code] || 0) + 1;
  }
  const brandSource = candidate.brand_source || '(none)';
  brandSources[brandSource] = (brandSources[brandSource] || 0) + 1;
  const brandStatus = candidate.brand_evidence_status || '(none)';
  brandStatuses[brandStatus] = (brandStatuses[brandStatus] || 0) + 1;
  const gtinSource = candidate.gtin_source || '(none)';
  gtinSources[gtinSource] = (gtinSources[gtinSource] || 0) + 1;
  rows.push({
    part_number: candidate.part_number,
    asin: candidate.asin,
    marketplace: candidate.marketplace,
    status: evaluation.status,
    reasons: (evaluation.reasons || []).slice(0, 6),
    brand: candidate.brand || null,
    brand_source: candidate.brand_source || null,
    brand_evidence_status: candidate.brand_evidence_status || null,
    gtin: candidate.ean_gtin || null,
    gtin_source: candidate.gtin_source || null,
    manufacturer_part_number: candidate.manufacturer_part_number || null,
    independent_evidence_scope: candidate.independent_evidence_scope || null
  });
}

// The 29 runtime-overlay offers: 15 from the 113D release and 14 from the 115A
// release. Each gets one explicit decision under the current rules.
const overlay = [];
for (const releaseName of ['113d', '115a']) {
  const release = loadOwnerRelease(path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${releaseName}.json`));
  if (!release) {
    overlay.push({ release: releaseName, status: 'RELEASE_DOCUMENT_UNREADABLE', offers: 0, results: [] });
    continue;
  }
  const results = release.candidates.map(raw => {
    const archiveMatch = archiveByAsin.get(String(raw.asin || '').toUpperCase()) || null;
    const candidate = {
      ...raw,
      // Enrichment from the existing archive of the same ASIN. No page is fetched.
      // The archived row wins when it records the delivery destination that the
      // release document omitted; the release document stays the candidate source.
      delivery_status: archiveMatch?.delivery_status === 'SHIPS' ? 'SHIPS' : (raw.delivery_status || archiveMatch?.delivery_status || null),
      delivery_evidence: archiveMatch?.delivery_destination_context === 'NL_CONFIRMED'
        ? (archiveMatch?.delivery_evidence || raw.delivery_evidence || null)
        : (raw.delivery_evidence || archiveMatch?.delivery_evidence || null),
      delivery_destination_context: archiveMatch?.delivery_destination_context || raw.delivery_destination_context || null,
      delivery_evidence_date: archiveMatch?.delivery_evidence_date || raw.delivery_evidence_date || null,
      independent_evidence_url: raw.independent_evidence_url || archiveMatch?.independent_evidence_url || null,
      independent_evidence_scope: raw.independent_evidence_scope || archiveMatch?.independent_evidence_scope || null,
      independent_evidence_checked_at: raw.independent_evidence_checked_at || archiveMatch?.independent_evidence_checked_at || null,
      brand: raw.brand || archiveMatch?.brand || null,
      brand_source: raw.brand_source || archiveMatch?.brand_source || null
    };
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
    return {
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      status: evaluation.status,
      reasons: (evaluation.reasons || []).slice(0, 6),
      brand: candidate.brand || null,
      brand_source: candidate.brand_source || null,
      delivery_destination_context: candidate.delivery_destination_context || null,
      independent_evidence_scope: candidate.independent_evidence_scope || null,
      decision: evaluation.status === 'READY_FOR_ACTIVATION'
        ? 'KEEP_ACTIVE_FULLY_PROVEN'
        : (evaluation.status === 'REJECTED' ? 'REJECT_PROVEN_MISMATCH' : 'SUSPEND_AS_VERIFIED_BUY_LINK_KEEP_CANDIDATE')
    };
  });
  overlay.push({
    release: releaseName,
    approval_id: release.approval_id,
    offers: results.length,
    ready: results.filter(row => row.status === 'READY_FOR_ACTIVATION').length,
    needs_evidence: results.filter(row => row.status === 'NEEDS_EVIDENCE').length,
    rejected: results.filter(row => row.status === 'REJECTED').length,
    results
  });
}

const summary = {
  phase: 'WAVE10C',
  rules_version: EVIDENCE_RULES_VERSION,
  generated_at: new Date().toISOString(),
  source_status: source.status,
  archive_candidates_measured: rows.length,
  unique_parts: new Set(rows.map(row => row.part_number)).size,
  statuses: statusCounts,
  top_reasons: Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]).slice(0, 15),
  brand_evidence: {
    sources: brandSources,
    statuses: brandStatuses,
    stihl_total: rows.filter(row => /^stihl$/i.test(String(row.brand || ''))).length,
    recovered_from_title: rows.filter(row => row.brand_source === 'TITLE_PRODUCT_BRAND_MENTION').length,
    aftermarket_from_title: rows.filter(row => row.brand_source === 'TITLE_AFTERMARKET_BRAND_MENTION').length,
    store_name_only: rows.filter(row => row.brand_evidence_status === 'STORE_NAME_ONLY').length
  },
  gtin_evidence: gtinSources,
  rejected_recovery: {
    proven_mismatch: rows.filter(row => (row.reasons || []).includes('PROVEN_MISMATCH_DIFFERENT_PART_NUMBER')).length,
    reclassified_to_needs_evidence: rows.filter(row => (row.reasons || []).some(reason => String(reason).startsWith('TITLE_MISSING_PART_NUMBER'))).length
  },
  owner_release_overlay: overlay
};

fs.writeFileSync(path.join(outDir, 'wave10c_evidence_enrichment.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
if (withRows) {
  fs.writeFileSync(path.join(outDir, 'wave10c_evidence_enrichment_rows.json'), JSON.stringify({ generated_at: summary.generated_at, rows }, null, 2) + '\n', 'utf8');
}

const lines = [
  '# Wave 10C — bewijsverrijking (gemeten)',
  '',
  `Gemeten: ${summary.generated_at}`,
  `Bewijsregels: ${summary.rules_version}`,
  '',
  '| Meetpunt | Waarde |',
  '| --- | ---: |',
  `| Archiefkandidaten gemeten | ${summary.archive_candidates_measured} |`,
  `| Unieke onderdelen | ${summary.unique_parts} |`,
  ...Object.entries(statusCounts).map(([status, count]) => `| ${status} | ${count} |`),
  `| Merk vastgelegd uit titel (STIHL) | ${summary.brand_evidence.recovered_from_title} |`,
  `| Merk vastgelegd uit titel (aftermarket) | ${summary.brand_evidence.aftermarket_from_title} |`,
  `| Alleen winkelnaam, geen merk | ${summary.brand_evidence.store_name_only} |`,
  `| STIHL-merk totaal | ${summary.brand_evidence.stihl_total} |`,
  `| Gevalideerde GTIN toegevoegd | ${Object.entries(gtinSources).filter(([key]) => key !== '(none)').reduce((total, [, count]) => total + count, 0)} |`,
  `| Bewezen mismatch (andere onderdeelnummer in titel) | ${summary.rejected_recovery.proven_mismatch} |`,
  `| Herclassificatie naar NEEDS_EVIDENCE | ${summary.rejected_recovery.reclassified_to_needs_evidence} |`,
  '',
  '## Belangrijkste redenen',
  '',
  ...summary.top_reasons.map(([reason, count]) => `- \`${reason}\`: ${count}`),
  '',
  '## Uitkomst per overlay-aanbieding',
  '',
  ...overlay.flatMap(entry => [
    `### Release ${entry.release} (${entry.approval_id || 'onbekend'})`,
    '',
    `Aanbiedingen: ${entry.offers} · volledig bewezen: ${entry.ready ?? 0} · bewijs nodig: ${entry.needs_evidence ?? 0} · afgewezen: ${entry.rejected ?? 0}`,
    '',
    ...(entry.results || []).map(row => `- ${row.part_number} · ${row.asin} · ${row.marketplace} → **${row.status}** (${row.reasons.join(', ') || 'geen reden'})`),
    ''
  ])
];

fs.writeFileSync(path.join(outDir, 'wave10c_evidence_enrichment.md'), lines.join('\n') + '\n', 'utf8');
console.log(JSON.stringify({
  rules_version: EVIDENCE_RULES_VERSION,
  archive_candidates_measured: summary.archive_candidates_measured,
  statuses: statusCounts,
  brand: summary.brand_evidence,
  gtin: gtinSources,
  rejected_recovery: summary.rejected_recovery,
  overlay: overlay.map(entry => ({ release: entry.release, offers: entry.offers, ready: entry.ready, needs_evidence: entry.needs_evidence, rejected: entry.rejected }))
}, null, 2));
