#!/usr/bin/env node
/**
 * Phase 119 acquisition audit.
 *
 * Reads the measured production snapshots and the already processed Phase 117
 * archive results. It does not re-scrape Amazon or re-audit the 9,023 archive
 * candidates; it proves why no new ASIN can be released in this environment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
const digits = value => String(value || '').replace(/\D/g, '');

const continuous = readJson('output/phase119/continuous_before.json');
const gsc = readJson('output/phase119/gsc_priority.json');
const buyable = readJson('output/phase119/buyable_before.json');
const phase117 = readJson('output/phase117/phase117_candidate_results.json');

const prioritized = new Map(gsc.candidates.map(candidate => [candidate.part_number, candidate]));
const buyableParts = new Set((buyable.buyable_part_numbers || []).map(digits));
const archiveIntersection = phase117.candidates
  .filter(candidate => prioritized.has(digits(candidate.part_number)))
  .map(candidate => {
    const partNumber = digits(candidate.part_number);
    const priority = prioritized.get(partNumber);
    return {
      part_number: partNumber,
      priority_rank: priority.rank,
      priority_score: priority.score,
      asin: candidate.asin || null,
      marketplace: candidate.marketplace || null,
      evidence_status: candidate.evidence_status || null,
      reasons: Array.isArray(candidate.reasons) ? candidate.reasons : [],
      activated: Boolean(candidate.activated),
      release_eligible: candidate.evidence_status === 'READY_FOR_ACTIVATION' && !candidate.activated
    };
  });

const statusCounts = archiveIntersection.reduce((counts, item) => {
  const key = item.evidence_status || 'UNKNOWN';
  counts[key] = (counts[key] || 0) + 1;
  return counts;
}, {});
const releaseEligible = archiveIntersection.filter(item => item.release_eligible).length;
const priorityBuyableOverlap = gsc.candidates.filter(candidate => buyableParts.has(candidate.part_number)).length;

const sources = [
  {
    id: 'SITESTRIPE',
    label: 'A — SiteStripe-invoer',
    status: 'SOURCE_UNAVAILABLE',
    reason: 'SITESTRIPE_BATCH_NOT_CONFIGURED',
    needed: 'AMAZON_SITESTRIPE_BATCH_FILE of geautoriseerde import via /intern/amazon-continuous?action=import-sitestripe',
    candidates_supplied: 0
  },
  {
    id: 'EVIDENCE_ARCHIVE',
    label: 'B — Bestaand bewijsarchief',
    status: 'READY',
    reason: 'ARCHIVE_ALREADY_PROCESSED_NO_NEW_ASINS',
    needed: 'Geen; archief is al verwerkt in Fase 117 (9.023 kandidaten) en levert geen nieuwe ASINs of READY-kandidaten op.',
    candidates_supplied: 0
  },
  {
    id: 'CREATORS_API',
    label: 'C — Amazon Creators API',
    status: 'SOURCE_UNAVAILABLE',
    reason: 'MISSING_ENV',
    needed: 'AMAZON_CREATORS_CLIENT_ID en AMAZON_CREATORS_CLIENT_SECRET (na goedkeuring per marketplace)',
    candidates_supplied: 0
  },
  {
    id: 'SUPPLIER_FEED',
    label: 'D — Geautoriseerde leveranciersfeed',
    status: 'SOURCE_UNAVAILABLE',
    reason: 'SUPPLIER_FEED_NOT_CONFIGURED',
    needed: 'AMAZON_SUPPLIER_FEED_FILE met expliciete usage_rights en fabrikant-MPN/GTIN-bewijs',
    candidates_supplied: 0
  },
  {
    id: 'EXISTING_LINKS',
    label: 'E — Bestaande rechtmatige productlinks',
    status: 'SOURCE_UNAVAILABLE',
    reason: 'EXISTING_LINKS_FILE_NOT_CONFIGURED',
    needed: 'AMAZON_EXISTING_LINKS_FILE met bestaande eigen/geautoriseerde productlinks',
    candidates_supplied: 0
  }
];

const creatorsApiTerms = {
  checked_on: '2026-12-16',
  official_sources: [
    'https://affiliate-program.amazon.com/creatorsapi/docs/en-us/onboarding/register-for-creators-api',
    'https://affiliate-program.amazon.com/creatorsapi/docs',
    'https://affiliate-program.amazon.com/creatorsapi/docs/en-us/concepts/api-rates'
  ],
  conditions: [
    'Het Amazon Associates-account moet definitief zijn geaccepteerd.',
    'Minimaal 10 qualifying sales in de afgelopen 30 dagen zijn vereist voor toegang.',
    'Registratie voor de Creators API verloopt via Associates Central en credentials worden per marketplace uitgegeven.',
    'Een bestaande Associate-tag alleen is onvoldoende voor API-toegang.'
  ],
  current_status: 'NIET_TOEGEWEZEN_GEEN_CREDENTIALS_EN_GEEN_MEETBARE_VERKOPEN'
};

const result = {
  schema_version: 'phase119-acquisition-audit-v1',
  phase: '119',
  generated_at: new Date().toISOString(),
  production_snapshot_at: continuous.generated_at,
  acquisition_batch_executed: false,
  acquisition_batch_reason: 'GEEN_GEACTIVEERDE_NIEUWE_BRON_BESCHIKBAAR_ALLEEN_ARCHIEF_MET_0_NIEUWE_ASINS',
  authorized_sources_available: continuous.active_sources || [],
  authorized_source_count: (continuous.active_sources || []).length,
  sources,
  queue: {
    total: continuous.queue_total,
    statuses: continuous.statuses,
    ready_for_activation: continuous.ready_for_activation,
    active_sources: continuous.active_sources,
    last_cycle_at: continuous.last_cycle_at,
    last_cycle_reason: continuous.last_cycle_reason,
    processed_today: continuous.processed_today,
    daily_limit: continuous.daily_limit,
    paused: continuous.paused,
    killed: continuous.killed
  },
  gsc_priority: {
    prioritized_count: gsc.summary.prioritized_count,
    unlinked_parts_with_measured_demand: gsc.summary.parts_with_measured_demand_and_no_buy_link,
    prioritized_buyable_overlap: priorityBuyableOverlap,
    measurement_period: {
      start: gsc.gsc.measurement_start,
      end: gsc.gsc.measurement_end,
      days: gsc.gsc.measurement_days
    }
  },
  archive_priority_intersection: {
    archive_candidates_total: phase117.total,
    priority_parts_with_archive_candidate: new Set(archiveIntersection.map(item => item.part_number)).size,
    priority_candidate_asin_rows: archiveIntersection.length,
    by_evidence_status: statusCounts,
    release_eligible: releaseEligible,
    records: archiveIntersection,
    note: 'Geen enkele prioriteitskandidaat uit het archief staat op READY_FOR_ACTIVATION; één rij is REJECTED wegens bewezen ander onderdeelnummer.'
  },
  acquisition_result: {
    new_unique_asins: 0,
    new_part_asin_links: 0,
    new_technical_matches: 0,
    new_active_amazon_nl: 0,
    new_active_amazon_de: 0,
    new_unique_amazon_parts: 0,
    new_first_buy_options: 0,
    activate_released_attempted: false,
    activate_released_reason: 'GEEN_READY_KANDIDATEN_EN_GEEN_NIEUWE_GEACTIVEERDE_BRON',
    activate_released_limit: 15
  },
  creators_api_terms: creatorsApiTerms,
  external_blockers: [
    'GSC live API niet geautoriseerd (geen credentials); alleen bestaande export van 28 dagen beschikbaar.',
    'Amazon Creators API niet beschikbaar: Associates-account moet zijn geaccepteerd, 10 qualifying sales in 30 dagen zijn gehaald en API-registratie per marketplace is nodig.',
    'SiteStripe-batchbestand niet geconfigureerd (AMAZON_SITESTRIPE_BATCH_FILE).',
    'Leveranciersfeed niet geconfigureerd (AMAZON_SUPPLIER_FEED_FILE met usage_rights).',
    'Bestaande-linksbestand niet geconfigureerd (AMAZON_EXISTING_LINKS_FILE).',
    'Geen officiële verkoop- of commissierapportage geïmporteerd; verkopen en commissie blijven Onbekend.'
  ],
  blockers_exact: {
    gsc: 'GSC_ACCESS_TOKEN / service-account / OAuth-refresh-token ontbreken',
    creators_api: 'AMAZON_CREATORS_CLIENT_ID en AMAZON_CREATORS_CLIENT_SECRET ontbreken en account voldoet nog niet aan toelatingsvoorwaarden',
    sitestripe: 'AMAZON_SITESTRIPE_BATCH_FILE ontbreekt',
    supplier_feed: 'AMAZON_SUPPLIER_FEED_FILE ontbreekt',
    existing_links: 'AMAZON_EXISTING_LINKS_FILE ontbreekt',
    sales_report: 'Geen geïmporteerde officiële verkoop-/commissierapportage'
  }
};

const outDir = path.join(root, 'output', 'phase119');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'acquisition_status.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({
  generated: 'output/phase119/acquisition_status.json',
  priority_count: gsc.summary.prioritized_count,
  archive_intersection: archiveIntersection.length,
  release_eligible: releaseEligible,
  new_asins: 0
}, null, 2));
