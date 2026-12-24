#!/usr/bin/env node
/**
 * scripts/phase139_gsc_workstock_analysis.mjs
 *
 * Phase 139 — read-only workstock analysis for the GSC-priority parts without
 * a production buy link. Reuses existing data only (no network calls, no
 * writes to production data):
 *  - production buyable snapshot (buyable_before.json);
 *  - GSC top-500 priority list (output/phase119/gsc_priority.json);
 *  - central needs-evidence ledger (data/affiliate/needs_evidence_candidates.json);
 *  - persistent eBay evidence registry (freshness per stored listing);
 *  - existing phase checkpoints (what has already been searched, when, with
 *    which query plan and which result);
 *  - proven STIHL supersession relations (data/parts_supersessions.json);
 *  - Amazon registry and eBay archive active offers for the part and for a
 *    proven replacement part;
 *  - knowledge-bank bundle overlap when present (output/phase132/kb_bundle).
 *
 * Output: output/phase139/gsc_workstock_analysis.json
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { loadSupersessionRelations } from '../src/affiliate/SupersessionOfferResolver.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const BUYABLE_PATH = path.resolve(projectRoot, argValue('buyable', 'output/phase139/buyable_before.json'));
const PRIORITY_PATH = path.resolve(projectRoot, argValue('priority', 'output/phase119/gsc_priority.json'));
const LEDGER_PATH = path.resolve(projectRoot, argValue('ledger', 'data/affiliate/needs_evidence_candidates.json'));
const ARCHIVE_PATH = path.resolve(projectRoot, argValue('archive', 'data/affiliate/ebay_offers.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase139/gsc_workstock_analysis.json'));
const CHECKPOINT_DIRS = String(argValue('checkpoint-dirs', [
  'output/phase129/live_checkpoints',
  'output/phase130/live_checkpoints',
  'output/phase130/checkpoints',
  'output/phase131/live_checkpoints',
  'output/phase132/checkpoints',
  'output/phase134/live_checkpoints',
  'output/phase138/expansion_checkpoints'
].join(','))).split(',').map(v => v.trim()).filter(Boolean);

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

const buyable = readJson(BUYABLE_PATH, {});
const priority = readJson(PRIORITY_PATH, { candidates: [] });
const ledger = readJson(LEDGER_PATH, { items: {} });
const archive = readJson(ARCHIVE_PATH, { offers: [] });
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'), { parts: [] });
const registry = new EbayEvidenceRegistry({ path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json') });

const buyableParts = new Set((buyable.buyable_part_numbers || []).map(norm).filter(Boolean));
const marketByPart = new Map();
for (const [part, markets] of Object.entries(buyable.delivery_markets_by_part || {})) {
  marketByPart.set(norm(part), new Set((Array.isArray(markets) ? markets : []).map(m => String(m).toLowerCase())));
}
const catalogByPart = new Map((catalog.parts || []).map(p => [norm(p.part_number), p]));

const archiveActiveByPart = new Map();
const archiveAllByPart = new Map();
for (const offer of (archive.offers || [])) {
  const part = norm(offer.part_number);
  if (!part) continue;
  if (!archiveAllByPart.has(part)) archiveAllByPart.set(part, []);
  archiveAllByPart.get(part).push(offer);
  if (String(offer.status || '').toUpperCase() === 'ACTIVE') {
    if (!archiveActiveByPart.has(part)) archiveActiveByPart.set(part, []);
    archiveActiveByPart.get(part).push(offer);
  }
}

// Active Amazon offers per part from the verified registry.
const amazonRegistry = readJson(path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json'), null);
const amazonOfferList = Array.isArray(amazonRegistry?.offers) ? amazonRegistry.offers
  : (Array.isArray(amazonRegistry?.registry?.offers) ? amazonRegistry.registry.offers
    : (amazonRegistry?.offers && typeof amazonRegistry.offers === 'object' ? Object.values(amazonRegistry.offers) : []));
const amazonActiveByPart = new Map();
for (const offer of amazonOfferList) {
  if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
  const parts = [offer.part_number, ...(Array.isArray(offer.part_numbers) ? offer.part_numbers : [])].map(norm).filter(Boolean);
  for (const part of new Set(parts)) {
    if (!amazonActiveByPart.has(part)) amazonActiveByPart.set(part, []);
    amazonActiveByPart.get(part).push({ asin: offer.asin, marketplace: offer.marketplace || 'amazon.nl', status: offer.status });
  }
}

// Supersession relations that are public and provenance-reconfirmed.
const publicRelations = loadSupersessionRelations().filter(rel =>
  rel.provenance_status === 'PROVENANCE_RECONFIRMED' &&
  rel.public_active === true &&
  rel.applicability !== 'EVIDENCE_ONLY_SCOPE_UNRESOLVED'
);
const supersessionFrom = new Map();
const supersessionTo = new Map();
for (const rel of publicRelations) {
  const from = norm(rel.from_part);
  const to = norm(rel.to_part);
  if (from) {
    if (!supersessionFrom.has(from)) supersessionFrom.set(from, []);
    supersessionFrom.get(from).push(rel);
  }
  if (to) {
    if (!supersessionTo.has(to)) supersessionTo.set(to, []);
    supersessionTo.get(to).push(rel);
  }
}

// Ledger items per part.
const ledgerByPart = new Map();
for (const [key, item] of Object.entries(ledger.items || {})) {
  const part = norm(item.part_number);
  if (!part) continue;
  if (!ledgerByPart.has(part)) ledgerByPart.set(part, []);
  ledgerByPart.get(part).push({ key, ...item });
}

// Existing checkpoints per part (first existing wins in the listed order).
const checkpointByPart = new Map();
const checkpointDirs = [];
for (const relDir of CHECKPOINT_DIRS) {
  const dir = path.resolve(projectRoot, relDir);
  if (!fs.existsSync(dir)) continue;
  checkpointDirs.push(relDir);
  for (const fileName of fs.readdirSync(dir)) {
    if (!fileName.endsWith('.json')) continue;
    const part = norm(fileName.replace(/\.json$/, ''));
    if (!part || checkpointByPart.has(part)) continue;
    const cp = readJson(path.join(dir, fileName));
    if (!cp) continue;
    checkpointByPart.set(part, { dir: relDir, checkpoint: cp });
  }
}

// Knowledge-bank overlap when the derived bundle is present locally.
const kbDir = path.join(projectRoot, 'output', 'phase132', 'kb_bundle');
const kbIndex = new Map();
let kbAvailable = false;
try {
  const extractedDir = path.join(kbDir, 'extracted-evidence');
  if (fs.existsSync(extractedDir)) {
    kbAvailable = true;
    for (const fileName of fs.readdirSync(extractedDir)) {
      const filePath = path.join(extractedDir, fileName);
      let records = [];
      if (fileName.endsWith('.jsonl')) {
        records = fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => {
          try { return JSON.parse(line); } catch { return null; }
        }).filter(Boolean);
      } else if (fileName.endsWith('.json')) {
        const doc = readJson(filePath);
        records = Array.isArray(doc) ? doc : (Array.isArray(doc?.records) ? doc.records : (Array.isArray(doc?.evidence) ? doc.evidence : []));
      }
      for (const rec of records) {
        const part = norm(rec.part_number || rec.partNumber || rec.mpn);
        if (!part) continue;
        if (!kbIndex.has(part)) kbIndex.set(part, []);
        kbIndex.get(part).push({
          kind: rec.fact_type || rec.type || rec.record_type || null,
          tier: rec.proof_status || rec.evidence_tier || rec.tier || null,
          source_type: rec.source_type || null,
          source_file: rec.source_file || null
        });
      }
    }
  }
} catch { /* bundle optional */ }

const gscCandidates = Array.isArray(priority?.candidates) ? priority.candidates : [];
const missing = gscCandidates
  .filter(c => !buyableParts.has(norm(c.part_number)))
  .sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0));

const now = Date.now();
const rows = [];
const decisionCounts = {};
const ledgerStatusCounts = {};
let totalLedgerOpen = 0;
let partsWithLedgerOpen = 0;
let partsWithFreshRegistry = 0;
let partsWithStaleRegistry = 0;
let partsWithProvenReplacement = 0;
let partsWithReplacementBuyable = 0;
let partsWithCheckpoint = 0;
let partsWithArchiveActive = 0;
let partsWithAmazonActive = 0;
let partsWithKb = 0;
let partsWithOnlyFormattedQueries = 0;
let partsWithUntriedSpellings = 0;

for (const candidate of missing) {
  const part = norm(candidate.part_number);
  const cpEntry = checkpointByPart.get(part) || null;
  const cp = cpEntry?.checkpoint || null;
  const ledgerItems = ledgerByPart.get(part) || [];
  const statuses = { OPEN: 0, RECOVERED: 0, REJECTED: 0 };
  for (const item of ledgerItems) {
    const status = String(item.recovery?.status || 'OPEN').toUpperCase();
    if (status === 'OPEN') statuses.OPEN += 1;
    else if (status === 'RECOVERED') statuses.RECOVERED += 1;
    else if (status === 'REJECTED') statuses.REJECTED += 1;
    ledgerStatusCounts[status] = (ledgerStatusCounts[status] || 0) + 1;
  }
  totalLedgerOpen += statuses.OPEN;
  if (statuses.OPEN > 0) partsWithLedgerOpen += 1;

  const openItems = ledgerItems.filter(item => String(item.recovery?.status || 'OPEN').toUpperCase() === 'OPEN');
  const evidenceStates = [];
  for (const item of openItems) {
    const itemId = item.listing_id || item.raw_item?.item_id || '';
    const record = itemId ? registry.entry(itemId) : null;
    const fetchedAt = Date.parse(record?.fetched_at || '');
    const fresh = Boolean(record && record.available !== false && Number.isFinite(fetchedAt) && (now - fetchedAt) <= registry.maxAgeMs);
    evidenceStates.push({
      key: item.key,
      marketplace: item.marketplace || null,
      item_id: itemId || null,
      registry_present: Boolean(record),
      registry_available: record ? record.available !== false : null,
      registry_fetched_at: record?.fetched_at || null,
      registry_fresh: fresh,
      blocking_reason: item.blocking_reason || null,
      next_evidence_step: item.recovery?.next_evidence_step || null
    });
  }
  const hasFresh = evidenceStates.some(e => e.registry_fresh);
  const hasStale = evidenceStates.some(e => e.registry_present && !e.registry_fresh);
  if (hasFresh) partsWithFreshRegistry += 1;
  if (hasStale) partsWithStaleRegistry += 1;

  // Checkpoint summary.
  let checkpointSummary = null;
  if (cp) {
    partsWithCheckpoint += 1;
    const decision = cp.decision || 'UNKNOWN';
    decisionCounts[decision] = (decisionCounts[decision] || 0) + 1;
    const plans = new Set();
    let queriesDone = 0;
    let queriesOpen = 0;
    const targetKeys = Object.keys(cp.marketplaces || {});
    for (const state of Object.values(cp.marketplaces || {})) {
      for (const entry of (state.planned_queries || [])) {
        plans.add(entry.query);
        if (entry.status === 'DONE') queriesDone += 1;
        else queriesOpen += 1;
      }
    }
    const planQueries = [...plans];
    const compact = part;
    const formatted = `${compact.slice(0, 4)} ${compact.slice(4, 7)} ${compact.slice(7)}`;
    const untried = [`STIHL ${compact}`, compact, formatted].filter(q => !planQueries.includes(q));
    if (untried.length > 0) partsWithUntriedSpellings += 1;
    if (planQueries.length <= 1) partsWithOnlyFormattedQueries += 1;
    checkpointSummary = {
      dir: cpEntry.dir,
      decision,
      complete: cp.complete === true,
      status: cp.status || null,
      mode: cp.mode || null,
      planned_at: cp.planned_at || null,
      updated_at: cp.updated_at || null,
      plans: planQueries,
      untried_queries: untried,
      targets: targetKeys.length,
      queries_done: queriesDone,
      queries_open: queriesOpen,
      active: (cp.candidates?.active || []).length,
      review: (cp.candidates?.review || []).length,
      rejected: (cp.candidates?.rejected || []).length,
      phase130_priority_band: cp.phase130_priority_band || null,
      phase130_live: cp.phase130_live || null
    };
  }

  // Archive / Amazon / supersession.
  const archiveActive = archiveActiveByPart.get(part) || [];
  const archiveAll = archiveAllByPart.get(part) || [];
  if (archiveActive.length > 0) partsWithArchiveActive += 1;
  const amazonActive = amazonActiveByPart.get(part) || [];
  if (amazonActive.length > 0) partsWithAmazonActive += 1;

  const fromRels = supersessionFrom.get(part) || [];
  const toRels = supersessionTo.get(part) || [];
  const replacements = [];
  for (const rel of fromRels) {
    const toPart = norm(rel.to_part);
    const markets = marketByPart.get(toPart) || new Set();
    replacements.push({
      direction: 'SUPERSEDED_BY',
      counterpart: toPart,
      source_document: rel.source_document || null,
      applicability: rel.applicability || null,
      counterpart_production_buyable: buyableParts.has(toPart),
      counterpart_markets: [...markets].sort(),
      counterpart_archive_active: (archiveActiveByPart.get(toPart) || []).length,
      counterpart_amazon_active: (amazonActiveByPart.get(toPart) || []).length
    });
  }
  for (const rel of toRels) {
    const fromPart = norm(rel.from_part);
    const markets = marketByPart.get(fromPart) || new Set();
    replacements.push({
      direction: 'REPLACES',
      counterpart: fromPart,
      source_document: rel.source_document || null,
      applicability: rel.applicability || null,
      counterpart_production_buyable: buyableParts.has(fromPart),
      counterpart_markets: [...markets].sort(),
      counterpart_archive_active: (archiveActiveByPart.get(fromPart) || []).length,
      counterpart_amazon_active: (amazonActiveByPart.get(fromPart) || []).length
    });
  }
  if (replacements.length > 0) partsWithProvenReplacement += 1;
  if (replacements.some(r => r.counterpart_production_buyable)) partsWithReplacementBuyable += 1;

  const kbRecords = kbIndex.get(part) || [];
  if (kbRecords.length > 0) partsWithKb += 1;

  const cat = catalogByPart.get(part) || {};
  rows.push({
    rank: Number(candidate.rank || 0),
    part_number: part,
    part_number_display: candidate.part_number_display || `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`,
    part_name: cat.part_name || candidate.part_name || null,
    part_name_normalized: cat.part_name_normalized || candidate.part_name_normalized || null,
    impressions: Number(candidate.impressions || 0),
    clicks: Number(candidate.clicks || 0),
    model_families: Array.isArray(candidate.model_families) ? candidate.model_families : [],
    in_catalog: Boolean(catalogByPart.get(part)),
    production_markets: [...(marketByPart.get(part) || new Set())].sort(),
    checkpoint: checkpointSummary,
    ledger: {
      total: ledgerItems.length,
      open: statuses.OPEN,
      recovered: statuses.RECOVERED,
      rejected: statuses.REJECTED,
      open_items: evidenceStates
    },
    archive: {
      active: archiveActive.length,
      total: archiveAll.length,
      active_marketplaces: [...new Set(archiveActive.map(o => o.marketplace))],
      statuses: archiveAll.reduce((acc, o) => {
        const key = String(o.status || 'UNKNOWN');
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {})
    },
    amazon_active: amazonActive.length,
    supersession: replacements,
    knowledge_bank_records: kbRecords.length
  });
}

const summary = {
  gsc_priority_total: gscCandidates.length,
  gsc_missing_buy_link: missing.length,
  gsc_measurement_start: priority?.gsc?.measurement_start || null,
  gsc_measurement_end: priority?.gsc?.measurement_end || null,
  parts_with_checkpoint: partsWithCheckpoint,
  checkpoint_decision_counts: decisionCounts,
  parts_with_only_one_planned_query: partsWithOnlyFormattedQueries,
  parts_with_untried_spelling_queries: partsWithUntriedSpellings,
  parts_with_open_ledger_items: partsWithLedgerOpen,
  open_ledger_items_on_gsc_parts: totalLedgerOpen,
  ledger_status_counts_on_gsc_parts: ledgerStatusCounts,
  parts_with_fresh_registry_evidence: partsWithFreshRegistry,
  parts_with_stale_registry_evidence: partsWithStaleRegistry,
  parts_with_proven_supersession: partsWithProvenReplacement,
  parts_with_proven_replacement_buyable: partsWithReplacementBuyable,
  parts_with_archive_active_offer: partsWithArchiveActive,
  parts_with_amazon_active_offer: partsWithAmazonActive,
  parts_with_kb_records: partsWithKb,
  knowledge_bank_bundle_available: kbAvailable,
  checkpoint_dirs_scanned: checkpointDirs
};

const output = {
  schema_version: 'phase139-gsc-workstock-analysis-v1',
  phase: '139',
  generated_at: new Date().toISOString(),
  inputs: {
    buyable: path.relative(projectRoot, BUYABLE_PATH),
    priority: path.relative(projectRoot, PRIORITY_PATH),
    ledger: path.relative(projectRoot, LEDGER_PATH),
    archive: path.relative(projectRoot, ARCHIVE_PATH)
  },
  summary,
  parts: rows
};
fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
console.log('\nTop 15 missing GSC parts:');
for (const row of rows.slice(0, 15)) {
  console.log(JSON.stringify({
    rank: row.rank,
    part: row.part_number,
    name: row.part_name,
    cp: row.checkpoint ? { decision: row.checkpoint.decision, complete: row.checkpoint.complete, plans: row.checkpoint.plans, updated: row.checkpoint.updated_at, review: row.checkpoint.review, rejected: row.checkpoint.rejected } : null,
    ledger: { open: row.ledger.open, recovered: row.ledger.recovered, rejected: row.ledger.rejected },
    supersession: row.supersession,
    archive_active: row.archive.active
  }));
}
