#!/usr/bin/env node
/**
 * Wave 10V — Commercial Gap Acquisition.
 *
 * Re-evaluates the manually reviewed search-hit candidates and the READY
 * Amazon continuous queue items through the unchanged central
 * evaluateAmazonCandidate(), then writes bounded max-15 owner releases for
 * production activation. No matching policy, engine or queue logic changes.
 *
 * Read-only by default. Pass --write-releases to write the owner release
 * documents and output/wave10v files.
 *
 * Usage:
 *   node scripts/wave10v_commercial_gap_acquisition.mjs
 *   node scripts/wave10v_commercial_gap_acquisition.mjs --queue-ready=output/wave10v/prod/queue_ready.json --write-releases
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import {
  COMMERCIAL_CATEGORIES,
  categoryPriority,
  categoryLabel,
  candidateKey,
  normalizePart,
  categorizeCandidate,
  safetyFlagsForRow,
  exclusionForCandidate,
  readPrioritySets,
  buildEngineEnv,
  loadLocalRegistry,
  partStateFromSnapshot,
  candidateFromSearchHit,
  scanSearchHitArchive
} from './wave10u_first_buy_coverage.mjs';

export { COMMERCIAL_CATEGORIES, candidateKey, exclusionForCandidate };

export const PHASE = 'WAVE10V';
export const MAX_PER_RELEASE = 15;
export const RELEASE_PREFIX = 'wave10v';
export const APPROVAL_PREFIX = 'WAVE10V-OWNER-RELEASE-2026-12-27';
export const LOCAL_DELIVERY_POLICY_VERSION = 'WAVE10T-LOCAL-MARKETPLACE-FIRST-2026-12-27';

/**
 * READY queue keys that already appeared in an older owner release but never
 * became ACTIVE (the old apply required extra shipping evidence). Under the
 * approved Local Marketplace Default policy and the unchanged engine they are
 * READY again, so they may be released once more in Wave 10V.
 */
export const REACTIVATION_KEYS = new Set([
  '11410201203|amazon.de|B0B8XBT7W4',
  '42827016300|amazon.de|B0HRRCHZBR'
]);

/**
 * Manually reviewed search-hit candidates. Every row is re-evaluated through
 * the central engine at run time and at server apply time. Excluded on
 * purpose: multipacks (2er Pack), kits/combined sets, wrong product types
 * (starter cover vs rope rotor, 100 m rope vs 2.7x910 rope, carburettor sets),
 * the ambiguous single-vs-set HS45 blade rows and every row already used in a
 * prior owner release.
 */
export const REVIEWED_SELECTION = Object.freeze([
  // First German delivery for NL-only parts.
  { part_number: '11071911200', marketplace: 'amazon.de', asin: 'B0GZTK6L4M', category: 'FIRST_DE_BUY', note: 'Piston stop / crankshaft locking tool 14 mm; explicitly references 1107 191 1201 and 1107-191-1200' },
  { part_number: '11071911200', marketplace: 'amazon.de', asin: 'B0H4HTM1NJ', category: 'FIRST_DE_BUY', note: 'Piston stop tool 14 mm; explicitly references 1107 191 1201/1107-191-1200' },
  { part_number: '11073500500', marketplace: 'amazon.de', asin: 'B0B97JJJQL', category: 'FIRST_DE_BUY', note: 'Filler cap for 080/070/090; exact OEM 11073500500 in title' },
  { part_number: '11251602005', marketplace: 'amazon.de', asin: 'B08P8KXR5H', category: 'FIRST_DE_BUY', note: 'Clutch drum for MS341/MS361/TS410/TS420; exact 1125 160 2005 in title' },
  { part_number: '11351459001', marketplace: 'amazon.de', asin: 'B0HFB92FXM', category: 'FIRST_DE_BUY', note: 'Muffler screw for MS341/MS360/MS361/MS441; exact 1135 145 9001 in title' },
  { part_number: '42443500407', marketplace: 'amazon.de', asin: 'B0F7LMW45L', category: 'FIRST_DE_BUY', note: 'Fuel tank for BR350/BR430/BR450/SR430/SR450; exact 4244-350-0407 in title' },
  { part_number: '96400031190', marketplace: 'amazon.de', asin: 'B0DVZM4BWH', category: 'FIRST_DE_BUY', note: 'Oil seal 12x20x5; single seal, replaces 9640-003-1190' },
  { part_number: '96400031190', marketplace: 'amazon.de', asin: 'B0DVZM6SKR', category: 'FIRST_DE_BUY', note: 'Oil seal 12x20x5; single seal, replaces 9640-003-1190' },
  { part_number: '96400031745', marketplace: 'amazon.de', asin: 'B0DVZMDQ9M', category: 'FIRST_DE_BUY', note: 'Oil seal 17x28x7 for TS400; single seal, replaces 9640-003-1745' },
  { part_number: '96400031745', marketplace: 'amazon.de', asin: 'B0DVZMGPYR', category: 'FIRST_DE_BUY', note: 'Oil seal 17x28x7 for TS700/TS800; single seal, replaces 9640-003-1745' },
  { part_number: '96309511696', marketplace: 'amazon.de', asin: 'B0DVZNHTWM', category: 'FIRST_DE_BUY', note: 'Oil seal 15x26x7 for TS410/TS420; single seal, replaces 9630-951-1696' },

  // First Amazon buy link for a part that is only buyable through another marketplace.
  { part_number: '00003500534', marketplace: 'amazon.de', asin: 'B0GW78Z7MW', category: 'FIRST_AMAZON_LINK', note: 'Filler cap for MS150/MS151/MS201/MSA160/HTA65; exact 0000 350 0534 in title' },
  { part_number: '00003500534', marketplace: 'amazon.nl', asin: 'B0GW78Z7MW', category: 'FIRST_AMAZON_LINK', note: 'Filler cap for MS150/MS151/MS201/MSA160/HTA65; exact 0000 350 0534 in title' },
  { part_number: '00003503502', marketplace: 'amazon.nl', asin: 'B00QDQEQL4', category: 'FIRST_AMAZON_LINK', note: 'Stens pickup body / in-tank fuel filter; replaces 0000 350 3502' },
  { part_number: '00003503518', marketplace: 'amazon.nl', asin: 'B0GR4WRJ7Q', category: 'FIRST_AMAZON_LINK', note: 'Fuel filter for FR85/FR350/FR410/FR450/FR460/FR480 TCEM; exact 0000-350-3518 in title' },
  { part_number: '11211201618', marketplace: 'amazon.de', asin: 'B0GWSSH9ZY', category: 'FIRST_AMAZON_LINK', note: 'Fleece air filter for 024/026/MS240/MS260; exact 11211201618 in title' },
  { part_number: '11391201602', marketplace: 'amazon.de', asin: 'B0B9SWJ15M', category: 'FIRST_AMAZON_LINK', note: 'Air filter for MS171/MS181/MS211; replaces 1139 120 1602' },

  // Priority / extra correct offers.
  { part_number: '11071911201', marketplace: 'amazon.de', asin: 'B0DZH59RTK', category: 'PRIORITY_PART', note: 'Piston stop tool 14 mm; references 1107 191 1201; extra offer' },
  { part_number: '11271201621', marketplace: 'amazon.nl', asin: 'B00AZ0TN30', category: 'PRIORITY_PART', note: 'Air filter replacement for Stihl 1127-120-1621; single filter' },
  { part_number: '11271201621', marketplace: 'amazon.nl', asin: 'B08X723BXB', category: 'PRIORITY_PART', note: 'Air filter for MS290/MS310/MS390; replace 1127 120 1621' },
  { part_number: '11391201602', marketplace: 'amazon.de', asin: 'B08WKGBPQC', category: 'PRIORITY_PART', note: 'Air filter for MS171/MS181/MS211; exact 11391201602 and 1139-120-1602' },
  { part_number: '11441404402', marketplace: 'amazon.nl', asin: 'B0F43LBD53', category: 'PRIORITY_PART', note: 'HD2 air filter for MS500i/MS661/MS661C; exact 1144 140 4402 in title' },
  { part_number: '42821410300', marketplace: 'amazon.nl', asin: 'B0DFPG8GP9', category: 'PRIORITY_PART', note: 'Air filter for BR600/BR550/BR500; exact 4282 141 0300 in title' },
  { part_number: '42231410300', marketplace: 'amazon.nl', asin: 'B00ND7QB3C', category: 'PRIORITY_PART', note: 'Air filter for TS400; exact 4223-141-0300 in title' },
  { part_number: '42827900301', marketplace: 'amazon.de', asin: 'B0H4QB86FG', category: 'PRIORITY_PART', note: 'Throttle handle/grip for BR600/BR700/BR800/BR800X; exact 4282 790 0301 in title' }
]);

export function readPriorReleaseKeys(rootDir = projectRoot) {
  const keys = new Set();
  const perRelease = [];
  let files = 0;
  const dir = path.join(rootDir, 'data', 'affiliate');
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/^amazon_owner_release_.*\.json$/.test(name)) continue;
    // Wave 10V's own generated releases are output, not prior stock.
    if (/^amazon_owner_release_wave10v\d+\.json$/.test(name)) continue;
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      const candidates = Array.isArray(doc.candidates) ? doc.candidates : [];
      for (const item of candidates) {
        const key = candidateKey(item);
        if (key.split('|')[0].length === 11) keys.add(key);
      }
      perRelease.push({ file: `data/affiliate/${name}`, candidates: candidates.length });
      files += 1;
    } catch { /* ignore unreadable release document */ }
  }
  return { keys, files, perRelease };
}

export function candidateFromQueueReadyItem(item = {}) {
  const source = item.candidate && typeof item.candidate === 'object' ? item.candidate : {};
  const part = normalizePart(item.part_number || source.part_number);
  return {
    part_number: part,
    canonical_part_number: part,
    searched_part_number: part,
    asin: String(item.asin || source.asin || '').trim().toUpperCase(),
    marketplace: String(item.marketplace || source.marketplace || '').trim().toLowerCase(),
    product_title: source.product_title || source.title || item.title || '',
    brand: source.brand || item.brand || '',
    description: source.description || '',
    bullets: source.bullets || [],
    checked_at: source.checked_at || item.last_checked_at || null,
    listing_observed_at: source.listing_observed_at || source.checked_at || null,
    source: source.source || 'AMAZON_CONTINUOUS_QUEUE_READY',
    archive_path: source.archive_path || null,
    delivery_status: source.delivery_status || null,
    ships_to_nl: source.ships_to_nl,
    ships_to_de: source.ships_to_de,
    listing_part_number_source: source.listing_part_number_source || 'TITLE',
    evidence_route_expected: source.evidence_route_expected || 'AMAZON_LISTING_COMPATIBLE'
  };
}

export function buildReleaseCandidate(row = {}, reviewed = {}) {
  const candidate = { ...(row.candidate || candidateFromSearchHit(row)) };
  candidate.part_number = normalizePart(candidate.part_number || row.part_number || row.part);
  candidate.asin = String(candidate.asin || row.asin || '').trim().toUpperCase();
  candidate.marketplace = String(candidate.marketplace || row.marketplace || '').trim().toLowerCase();
  candidate.canonical_part_number = candidate.canonical_part_number || candidate.part_number;
  candidate.searched_part_number = candidate.searched_part_number || candidate.part_number;
  candidate.listing_observed_at = candidate.listing_observed_at || candidate.checked_at || null;
  candidate.evidence_route_expected = candidate.evidence_route_expected || 'AMAZON_LISTING_COMPATIBLE';
  const category = reviewed.category || row.category || 'EXTRA_OFFER';
  candidate.priority = categoryPriority(category);
  candidate.priority_label = categoryLabel(category);
  candidate.wave10v_category = category;
  candidate.wave10v_review_note = reviewed.note || row.review_note || null;
  candidate.release_note = `${category}${row.part_name ? ` — ${row.part_name}` : ''}${candidate.listing_part_number_source ? ` (part number in ${candidate.listing_part_number_source.toLowerCase()})` : ''}`;
  return candidate;
}

export function buildReleases(selectedRows = [], options = {}) {
  const maxPerRelease = Math.min(Number(options.maxPerRelease) || MAX_PER_RELEASE, MAX_PER_RELEASE);
  const prefix = options.releasePrefix || RELEASE_PREFIX;
  const approvalPrefix = options.approvalPrefix || APPROVAL_PREFIX;
  const releasedAt = options.releasedAt || new Date().toISOString();
  const sorted = [...selectedRows].sort((a, b) => {
    const byCategory = categoryPriority(a.category) - categoryPriority(b.category);
    if (byCategory !== 0) return byCategory;
    return String(a.part_number).localeCompare(String(b.part_number)) || String(a.asin).localeCompare(String(b.asin));
  });
  const releases = [];
  for (let offset = 0; offset < sorted.length; offset += maxPerRelease) {
    const index = releases.length + 1;
    const batch = sorted.slice(offset, offset + maxPerRelease);
    const candidates = batch.map(row => buildReleaseCandidate(row, row.reviewed || row));
    releases.push({
      schema_version: '1.0.0',
      phase: PHASE,
      approval_id: `${approvalPrefix}-R${index}`,
      release_name: `${prefix}${index}`,
      released_by: 'Wave 10V — Commercial Gap Acquisition',
      released_at: releasedAt,
      instruction: 'Bounded owner release of max 15 manually reviewed candidates from dated archived Amazon listing captures and READY continuous queue items. Every candidate is re-evaluated by the central evaluateAmazonCandidate() and runReleasedActivation() at apply time; no matching-policy change, no conflict activation, no existing ACTIVE offer removal.',
      policy: 'AMAZON_LOCAL_DELIVERY_FIRST_LOCAL_MARKETPLACE_DEFAULT',
      delivery_policy_version: LOCAL_DELIVERY_POLICY_VERSION,
      evidence_rules_version: 'PHASE116-2026-12-14',
      matching_policy_version: 'WAVE10R-PRACTICAL-MATCHING-V2',
      max_candidates: maxPerRelease,
      selection_summary: {
        candidates: candidates.length,
        categories: candidates.reduce((acc, candidate) => {
          const key = candidate.wave10v_category || 'UNKNOWN';
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {})
      },
      candidates
    });
  }
  return releases;
}

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};

function summarizeEbayRuns(rootDir) {
  const dir = path.join(rootDir, 'output', 'wave10v', 'ebay');
  const summary = { runs: [], checkpoints: {}, active_candidates: 0 };
  for (const name of ['acquisition_round1.json', 'acquisition.json']) {
    const doc = readJson(path.join(dir, name), null);
    if (!doc) continue;
    summary.runs.push({
      file: `output/wave10v/ebay/${name}`,
      processed_parts: doc.processed_parts ?? null,
      calls: doc.calls || null,
      quota_remaining: doc.quota_remaining ?? null,
      active_candidates_total: doc.active_candidates_total ?? 0
    });
    summary.active_candidates += Number(doc.active_candidates_total || 0);
  }
  const checkpointsDir = path.join(dir, 'live_checkpoints');
  if (fs.existsSync(checkpointsDir)) {
    for (const name of fs.readdirSync(checkpointsDir).filter(n => /^\d{11}\.json$/.test(n))) {
      const doc = readJson(path.join(checkpointsDir, name), {});
      const decision = doc.decision || 'UNKNOWN';
      summary.checkpoints[decision] = (summary.checkpoints[decision] || 0) + 1;
      summary.checkpoints.total = (summary.checkpoints.total || 0) + 1;
    }
  }
  const targets = readJson(path.join(dir, 'targets.json'), {});
  summary.target_workstock_parts = targets.zero_buy_queue_and_gsc_parts ?? null;
  summary.skipped_complete_checkpoint_parts = targets.skipped_complete_checkpoint_parts ?? null;
  summary.eligible_remaining_parts = targets.eligible_parts ?? null;
  return summary;
}

function summarizeQaSuspensions(rootDir) {
  const doc = readJson(path.join(rootDir, 'data', 'affiliate', 'amazon_qa_suspended_offers.json'), { suspended_offers: [] });
  const rows = Array.isArray(doc.suspended_offers) ? doc.suspended_offers : [];
  return {
    suspended_offers: rows.length,
    unique_parts: new Set(rows.map(row => normalizePart(row.part_number))).size,
    parts: [...new Set(rows.map(row => normalizePart(row.part_number)))].sort()
  };
}

async function main() {
  const args = process.argv.slice(2);
  const argValue = (name, fallback) => {
    const idx = args.indexOf(`--${name}`);
    if (idx >= 0 && args[idx + 1]) return args[idx + 1];
    const eq = args.find(a => a.startsWith(`--${name}=`));
    return eq ? eq.slice(name.length + 3) : fallback;
  };
  const writeReleasesFlag = args.includes('--write-releases');
  const snapshotPath = path.resolve(projectRoot, argValue('snapshot', 'output/wave10v_buyable_probe.json'));
  const queueReadyPath = argValue('queue-ready', 'output/wave10v/prod/queue_ready.json');
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data/parts_catalog.json'), 'utf8'));
  const catalogParts = Array.isArray(catalog) ? catalog : (catalog.parts || []);
  const catalogByPart = new Map(catalogParts.map(p => [normalizePart(p.part_number), p]));
  const catalogNameFor = part => String(catalogByPart.get(normalizePart(part))?.part_name || '');
  const env = buildEngineEnv(process.env);
  const registry = loadLocalRegistry(projectRoot);
  const prior = readPriorReleaseKeys(projectRoot);
  const prioritySets = readPrioritySets(projectRoot);
  const nowMs = Date.now();
  const partFlags = part => ({
    priorityPart: prioritySets.maintenance.has(part) || prioritySets.gsc.has(part),
    maintenancePart: prioritySets.maintenance.has(part),
    gscPriorityPart: prioritySets.gsc.has(part)
  });

  // 1. Search-hit capture archive: re-evaluate every hit with the unchanged engine.
  const hits = scanSearchHitArchive(projectRoot);
  const hitByKey = new Map();
  let readyArchiveRows = 0;
  for (const hit of hits.hits) {
    const candidate = candidateFromSearchHit(hit);
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now: nowMs });
    if (evaluation.status === 'READY_FOR_ACTIVATION') readyArchiveRows += 1;
    hitByKey.set(candidateKey(candidate), { hit, candidate, evaluation });
  }

  // 2. Reviewed selection.
  const selected = [];
  const skipped = [];
  const selectedKeys = new Set();
  for (const review of REVIEWED_SELECTION) {
    const key = candidateKey(review);
    const row = hitByKey.get(key);
    if (!row) {
      skipped.push({ ...review, reason: 'NOT_IN_SEARCH_HIT_CAPTURE_INVENTORY' });
      continue;
    }
    if (row.evaluation.status !== 'READY_FOR_ACTIVATION') {
      skipped.push({ ...review, reason: `ENGINE_${row.evaluation.status}` });
      continue;
    }
    const part = normalizePart(review.part_number);
    const ex = exclusionForCandidate(row.candidate, prior.keys);
    if (ex.blocked) {
      skipped.push({ ...review, reason: ex.reason });
      continue;
    }
    const catalogName = catalogNameFor(part);
    const reviewFlags = safetyFlagsForRow({ product_title: row.hit.title }, catalogName);
    if (reviewFlags.length > 0) {
      skipped.push({ ...review, reason: `REVIEW_SAFETY_FLAGS:${reviewFlags.join(',')}` });
      continue;
    }
    const state = partStateFromSnapshot(snapshot, part);
    const category = categorizeCandidate(row.candidate, state, partFlags(part));
    selected.push({
      ...row.hit,
      candidate: row.candidate,
      part_number: part,
      asin: row.hit.asin,
      marketplace: row.hit.marketplace,
      part_name: catalogName || null,
      category,
      source_kind: 'ARCHIVE_SEARCH_HIT',
      reviewed: { ...review, category }
    });
    selectedKeys.add(key);
  }

  // 3. Optional READY continuous queue items (read out via the read-only admin endpoint).
  const queueReady = readJson(path.resolve(projectRoot, queueReadyPath), null);
  const queueSummary = { file: queueReadyPath, available: Boolean(queueReady), ready_items: 0, selected: 0, skipped: [] };
  if (queueReady) {
    const items = Array.isArray(queueReady.items) ? queueReady.items : (Array.isArray(queueReady.queue_items?.items) ? queueReady.queue_items.items : []);
    queueSummary.ready_items = items.length;
    for (const item of items) {
      const candidate = candidateFromQueueReadyItem(item);
      const key = candidateKey(candidate);
      const part = candidate.part_number;
      if (!part || part.length !== 11) {
        queueSummary.skipped.push({ key, reason: 'INVALID_PART_NUMBER' });
        continue;
      }
      if (selectedKeys.has(key)) {
        queueSummary.skipped.push({ key, reason: 'DUPLICATE_SELECTED_KEY' });
        continue;
      }
      const ex = exclusionForCandidate(candidate, prior.keys);
      const reactivated = ex.blocked && ex.reason === 'ALREADY_IN_PRIOR_OWNER_RELEASE' && REACTIVATION_KEYS.has(key);
      if (ex.blocked && !reactivated) {
        queueSummary.skipped.push({ key, reason: ex.reason });
        continue;
      }
      const evaluation = evaluateAmazonCandidate({ candidate: { ...candidate }, registry, env, now: nowMs });
      if (evaluation.status !== 'READY_FOR_ACTIVATION') {
        queueSummary.skipped.push({ key, reason: `ENGINE_${evaluation.status}`, reasons: evaluation.reasons || [] });
        continue;
      }
      const catalogName = catalogNameFor(part);
      const reviewFlags = safetyFlagsForRow({ product_title: candidate.product_title }, catalogName);
      if (reviewFlags.length > 0) {
        queueSummary.skipped.push({ key, reason: `REVIEW_SAFETY_FLAGS:${reviewFlags.join(',')}` });
        continue;
      }
      const state = partStateFromSnapshot(snapshot, part);
      const category = categorizeCandidate(candidate, state, partFlags(part));
      selected.push({
        part_number: part,
        asin: candidate.asin,
        marketplace: candidate.marketplace,
        part_name: catalogName || null,
        category,
        candidate,
        source_kind: 'CONTINUOUS_QUEUE_READY',
        reviewed: {
          part_number: part,
          marketplace: candidate.marketplace,
          asin: candidate.asin,
          category,
          note: `${reactivated ? 'Reactivated READY queue item (earlier release wave10r2 never became active under the old shipping rule); ' : 'Continuous queue READY item: '}${(Array.isArray(item.last_reasons) ? item.last_reasons.join(',') : String(item.last_reasons || '')) || 'READY_FOR_ACTIVATION'}`
        }
      });
      selectedKeys.add(key);
      queueSummary.selected += 1;
    }
  }

  // 4. Bounded releases (max 15 candidates each).
  const releases = buildReleases(selected, { releasedAt: new Date().toISOString() });
  if (writeReleasesFlag) {
    for (const doc of releases) {
      const file = path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${doc.release_name}.json`);
      fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    }
  }

  const buyable = new Set((snapshot.buyable_part_numbers || []).map(normalizePart));
  const zeroBuy = catalogParts.map(p => normalizePart(p.part_number)).filter(p => p.length === 11 && !buyable.has(p)).sort();
  const buyableCount = buyable.size;
  const catalogTotal = catalogParts.length;
  const coveragePct = catalogTotal ? Number(((buyableCount / catalogTotal) * 100).toFixed(2)) : null;
  const gapTo50 = Math.max(0, Math.ceil(catalogTotal * 0.5) - buyableCount);

  const analysis = {
    phase: PHASE,
    generated_at: new Date().toISOString(),
    evaluation_time: new Date(nowMs).toISOString(),
    snapshot: {
      generated_at: snapshot.generatedAt || null,
      commit: snapshot.commit || null,
      unique_parts: snapshot.unique_parts_count ?? buyableCount,
      nl_parts: snapshot.nl_unique_parts_count ?? null,
      de_parts: snapshot.de_unique_parts_count ?? null,
      both_markets_parts: snapshot.both_markets_parts_count ?? null,
      active_offers_total: snapshot.active_offers_total ?? null,
      amazon_active_offers: snapshot.amazon_active_offers_count ?? null,
      ebay_active_offers: snapshot.ebay_active_offers_count ?? null,
      coverage_pct: coveragePct,
      gap_to_50_pct_parts: gapTo50,
      zero_buy_parts: zeroBuy.length
    },
    search_hit_archive: {
      capture_files: hits.files,
      dated_groups: hits.rawGroups,
      unique_hit_rows: hits.hits.length,
      ready_rows: readyArchiveRows
    },
    reviewed_selection: {
      rows: REVIEWED_SELECTION.length,
      selected: selected.filter(row => row.source_kind === 'ARCHIVE_SEARCH_HIT').length,
      skipped
    },
    queue_ready: queueSummary,
    releases: {
      max_per_release: MAX_PER_RELEASE,
      count: releases.length,
      names: releases.map(doc => doc.release_name),
      approvals: releases.map(doc => doc.approval_id),
      release_files: releases.map(doc => `data/affiliate/amazon_owner_release_${doc.release_name}.json`),
      candidates: releases.reduce((sum, doc) => sum + doc.candidates.length, 0),
      categories: releases.reduce((acc, doc) => {
        for (const [key, value] of Object.entries(doc.selection_summary.categories || {})) acc[key] = (acc[key] || 0) + value;
        return acc;
      }, {}),
      parts: [...new Set(releases.flatMap(doc => doc.candidates.map(c => c.part_number)))].sort(),
      rows: releases.flatMap(doc => doc.candidates.map(c => ({
        release: doc.release_name,
        approval_id: doc.approval_id,
        part_number: c.part_number,
        marketplace: c.marketplace,
        asin: c.asin,
        category: c.wave10v_category,
        title: c.product_title
      })))
    },
    prior_owner_releases: { files: prior.files, keys: prior.keys.size },
    ebay_zero_buy_run: summarizeEbayRuns(projectRoot),
    qa_suspensions: summarizeQaSuspensions(projectRoot),
    stihl_affiliate_program: {
      status: 'PENDING_OWNER_PROGRAM_DATA',
      approval_confirmed: false,
      product_feed_available: false,
      tracking_links_available: false,
      separate_infrastructure_built: false,
      reuse_plan: 'Reuse the central offer/manifest architecture (verified_amazon_registry / offer manifests and the buyable parts overlay) once the official STIHL programme supplies approved product data and tracking links. No fictional links and no unconfirmed access are added in Wave 10V.'
    },
    write_releases: writeReleasesFlag
  };

  if (writeReleasesFlag) {
    fs.writeFileSync(path.join(projectRoot, 'output', 'wave10v', 'analysis.json'), JSON.stringify(analysis, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify({
    snapshot: analysis.snapshot,
    reviewed: analysis.reviewed_selection,
    queue_ready: { available: queueSummary.available, ready_items: queueSummary.ready_items, selected: queueSummary.selected, skipped: queueSummary.skipped },
    releases: analysis.releases,
    ebay: analysis.ebay_zero_buy_run,
    prior_owner_release_files: prior.files
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
