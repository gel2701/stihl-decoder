#!/usr/bin/env node
/**
 * scripts/phase102_build_queue.mjs
 *
 * Phase 102 — builds the live batches of this phase from the zero measurement.
 *
 * Two batches, in priority order:
 *
 *  targeted_00  — parts that were already researched but are still uncovered
 *                 and whose cached eBay item evidence now carries the part
 *                 number as the listing's manufacturer code (MPN). That is a
 *                 new usable evidence source, so the part may be reopened; a
 *                 title-only match is still not enough.
 *
 *  listing_mpn_00 — the title-only (LISTING_MPN) candidates of phase 101,
 *                 GSC-ranked, retried under the same conditions: the part is
 *                 only opened when a fresh listing exists, and its MPN still
 *                 has to be proven before anything becomes ACTIVE.
 *
 * A third group is measured but not built: parts with proven demand that were
 * never researched in phases 96–101 and have no buy link on either platform.
 * That group is empty (see PHASE102_QUEUE.json), which is reported as a result
 * rather than worked around.
 *
 * Output:
 *   output/phase102/batches/targeted_00.json
 *   output/phase102/batches/listing_mpn_00.json
 *   output/phase102/PHASE102_QUEUE.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase102');
fs.mkdirSync(path.join(OUT, 'batches'), { recursive: true });

const args = process.argv.slice(2);
const readArg = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const LISTING_MPN_LIMIT = Number(readArg('--listing-mpn-limit', 12));

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const normalize = value => PartNormalizer.normalizePartNumber(value);
const asSet = values => new Set([...values].map(normalize).filter(Boolean));

const baseline = readJson('output/phase102/PHASE102_BASELINE.json');
const phase101 = readJson('output/phase101/PHASE101_EBAY_ACTIVATION.json');

// --- live coverage, so a part covered since the baseline is never reopened ---
const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
const ebayParts = asSet(store.offers.filter(offer => offer.status === 'ACTIVE').map(offer => offer.part_number));
const amazonParts = asSet((readJson('data/affiliate/verified_amazon_registry.json').offers || [])
  .filter(offer => offer.status === 'ACTIVE')
  .map(offer => offer.part_number));
const combined = new Set([...ebayParts, ...amazonParts]);

// --- GSC context (same snapshot as the baseline, recorded by reference) -----
const priorityDoc = readJson('output/phase81/PHASE81_PRIORITY_MODELS.json');
const gscModelMap = new Map();
for (const model of (priorityDoc.models || [])) {
  const key = String(model.fitment_id || model.canonical_model_id || '').toLowerCase().replace(/^stihl_/, '');
  if (!key) continue;
  gscModelMap.set(key, {
    impressions: Number(model.gsc_impressions || 0),
    clicks: Number(model.gsc_clicks || 0),
    priority_score: Number(model.priority_score || 0)
  });
}

const catalogDoc = readJson('data/parts_catalog.json');
const catalogList = Array.isArray(catalogDoc) ? catalogDoc : catalogDoc.parts || [];
const catalogName = new Map();
for (const entry of catalogList) {
  const part = normalize(entry.part_number);
  if (part) catalogName.set(part, entry.part_name || entry.part_name_normalized || '');
}

const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
const fitments = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
db.close();
const modelsByPart = new Map();
for (const row of fitments) {
  const part = normalize(row.part_number);
  if (!part) continue;
  if (!modelsByPart.has(part)) modelsByPart.set(part, new Set());
  modelsByPart.get(part).add(row.canonical_model_id);
}

const buildHints = (part, name, models) => {
  const hints = [];
  if (name) {
    hints.push(`STIHL ${part} ${name}`.trim().slice(0, 120));
    hints.push(`${part} ${name}`.trim().slice(0, 120));
  }
  if (models[0] && name) hints.push(`STIHL ${models[0].replace(/_/g, ' ')} ${name}`.trim().slice(0, 120));
  return [...new Set(hints)].slice(0, 3);
};

const demandFields = part => {
  const models = [...(modelsByPart.get(part) || [])];
  const gscModels = models.filter(model => gscModelMap.has(model));
  return {
    models,
    model_count: models.length,
    gsc_priority_models: gscModels,
    gsc_model_count: gscModels.length,
    gsc_impressions: gscModels.reduce((max, model) => Math.max(max, gscModelMap.get(model)?.impressions || 0), 0),
    gsc_clicks: gscModels.reduce((sum, model) => sum + (gscModelMap.get(model)?.clicks || 0), 0),
    gsc_priority_score: gscModels.reduce((max, model) => Math.max(max, gscModelMap.get(model)?.priority_score || 0), 0),
    has_ebay_direct_link: false,
    has_amazon_direct_link: amazonParts.has(part),
    has_no_direct_link_anywhere: !amazonParts.has(part)
  };
};

const demandSort = (a, b) =>
  b.gsc_impressions - a.gsc_impressions
  || b.gsc_priority_score - a.gsc_priority_score
  || b.gsc_clicks - a.gsc_clicks
  || b.gsc_model_count - a.gsc_model_count
  || b.model_count - a.model_count
  || a.part_number.localeCompare(b.part_number);

// --- 1. targeted re-attempts ----------------------------------------------
const targeted = baseline.targeted_reattempts.parts
  .map(entry => {
    const part = normalize(entry.part_number);
    if (!part || combined.has(part)) return null;
    return {
      part_number: part,
      part_name: catalogName.get(part) || '',
      ...demandFields(part),
      reopen_reason: entry.reopen_reason,
      evidence_items: entry.items,
      evidence_marketplaces: entry.marketplaces,
      alternative_search_hints: buildHints(part, catalogName.get(part) || '', [...(modelsByPart.get(part) || [])])
    };
  })
  .filter(Boolean)
  .sort(demandSort);

// --- 2. LISTING_MPN probe --------------------------------------------------
const needsEvidenceByPart = new Map();
for (const offer of (phase101.needs_evidence_offers || [])) {
  const part = normalize(offer.part_number);
  if (!part) continue;
  const entry = needsEvidenceByPart.get(part) || { part_number: part, candidates: 0, item_ids: [], gaps: new Set() };
  entry.candidates += 1;
  if (entry.item_ids.length < 5) entry.item_ids.push(offer.item_id);
  for (const gap of (offer.evidence_gaps || [])) entry.gaps.add(gap);
  needsEvidenceByPart.set(part, entry);
}
const targetedNumbers = new Set(targeted.map(entry => entry.part_number));
const listingMpn = [...needsEvidenceByPart.values()]
  .filter(entry => !combined.has(entry.part_number))
  .filter(entry => !targetedNumbers.has(entry.part_number))
  .map(entry => ({
    part_number: entry.part_number,
    part_name: catalogName.get(entry.part_number) || '',
    ...demandFields(entry.part_number),
    reopen_reason: 'LISTING_MPN_PROBE',
    phase101_candidates: entry.candidates,
    phase101_item_ids: entry.item_ids,
    phase101_evidence_gaps: [...entry.gaps],
    alternative_search_hints: buildHints(entry.part_number, catalogName.get(entry.part_number) || '', [...(modelsByPart.get(entry.part_number) || [])])
  }))
  .filter(entry => entry.gsc_priority_models.length > 0)
  .sort(demandSort)
  .slice(0, LISTING_MPN_LIMIT);

const batches = [
  { id: 'targeted_00', purpose: 'reopen_on_manufacturer_code_evidence', parts: targeted },
  { id: 'listing_mpn_00', purpose: 'listing_mpn_candidates_same_conditions', parts: listingMpn }
].filter(batch => batch.parts.length > 0);

for (const batch of batches) {
  fs.writeFileSync(
    path.join(OUT, 'batches', `${batch.id}.json`),
    JSON.stringify({ batch_id: batch.id, phase: '102', purpose: batch.purpose, parts: batch.parts }, null, 2) + '\n',
    'utf8'
  );
}

const queueDoc = {
  phase: '102',
  generated_at: new Date().toISOString(),
  coverage_at_build: {
    ebay_parts: ebayParts.size,
    amazon_parts: amazonParts.size,
    combined_parts: combined.size
  },
  gsc: baseline.gsc,
  groups: {
    queue_59_resume: {
      batch: 'output/phase101/batches/queue_59.json',
      parts: baseline.queue_59_remainder.pending.length,
      pending_parts: baseline.queue_59_remainder.pending_parts,
      open_queries: baseline.queue_59_remainder.open_queries,
      note: 'Hervat met het bestaande fase 101-checkpoint; alleen open queries worden opnieuw gedaan.'
    },
    targeted_reattempts: {
      batch_ids: batches.filter(batch => batch.id.startsWith('targeted')).map(batch => batch.id),
      parts: targeted.length,
      with_amazon_link: targeted.filter(entry => entry.has_amazon_direct_link).length,
      without_any_link: targeted.filter(entry => entry.has_no_direct_link_anywhere).length,
      rules: 'Eerder onderzocht onderdeel, nog zonder eBay-link, past op een GSC-prioriteitsmodel, en de gecachte itemevidence noemt het onderdeelnummer als fabrikantcode (MPN).'
    },
    listing_mpn: {
      batch_ids: batches.filter(batch => batch.id.startsWith('listing_mpn')).map(batch => batch.id),
      parts: listingMpn.length,
      pool: [...needsEvidenceByPart.values()].filter(entry => !combined.has(entry.part_number)).length,
      rules: 'Titel-only kandidaten uit fase 101 (LISTING_MPN ontbrak), GSC-gerangschikt; een titel blijft onvoldoende, alleen bewezen MPN/modelextra bewijs kan nog tot ACTIVE leiden.'
    },
    new_selection: {
      parts: baseline.new_selection.pool,
      distinct_gsc_models: baseline.new_selection.distinct_gsc_models,
      rules: 'Nooit onderzocht in fase 96–101, geen eBay- en geen Amazon-kooplink, past op een GSC-prioriteitsmodel.',
      finding: baseline.new_selection.pool === 0
        ? 'Leeg: alle 813 onderdelen op GSC-prioriteitsmodellen zonder kooplink zijn in fase 96–101 al onderzocht. Er is geen ononderzocht deel van deze populatie meer.'
        : null
    }
  },
  batches: batches.map(batch => ({ batch_id: batch.id, purpose: batch.purpose, parts: batch.parts.length })),
  parts: {
    targeted: targeted.map(entry => ({
      part_number: entry.part_number,
      part_name: entry.part_name,
      gsc_impressions: entry.gsc_impressions,
      gsc_priority_models: entry.gsc_priority_models,
      has_amazon_direct_link: entry.has_amazon_direct_link,
      reopen_reason: entry.reopen_reason,
      evidence_items: entry.evidence_items.map(item => item.item_id)
    })),
    listing_mpn: listingMpn.map(entry => ({
      part_number: entry.part_number,
      part_name: entry.part_name,
      gsc_impressions: entry.gsc_impressions,
      gsc_priority_models: entry.gsc_priority_models,
      has_amazon_direct_link: entry.has_amazon_direct_link,
      phase101_candidates: entry.phase101_candidates
    }))
  }
};
fs.writeFileSync(path.join(OUT, 'PHASE102_QUEUE.json'), JSON.stringify(queueDoc, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  coverage_at_build: queueDoc.coverage_at_build,
  targeted: {
    parts: targeted.length,
    without_any_link: queueDoc.groups.targeted_reattempts.without_any_link,
    head: targeted.slice(0, 7).map(entry => `${entry.part_number}(${entry.gsc_impressions}i)`)
  },
  listing_mpn: {
    parts: listingMpn.length,
    pool: queueDoc.groups.listing_mpn.pool,
    head: listingMpn.slice(0, 5).map(entry => `${entry.part_number}(${entry.gsc_impressions}i/${entry.phase101_candidates}c)`)
  },
  new_selection: queueDoc.groups.new_selection.parts,
  batches: queueDoc.batches
}, null, 2));
