#!/usr/bin/env node
/**
 * scripts/wave8d_model_scaling.mjs
 *
 * Wave 8D — scale the proven model-first search (Wave 8C MODEL_SWEEP).
 *
 * What is different from Wave 8C:
 *  - 200 items per Browse sweep instead of 100 (same evidence rules).
 *  - Deep pages: "STIHL <model>" has ~10.000 results; Wave 8C read only the
 *    first 200 (offset 0 and 100, limit 100). This runner reads offset 200, 400,
 *    600 and 800, so new listings are reached with the same query.
 *  - A coverage ledger records every (model, marketplace, query, offset) unit,
 *    so no unit is paid twice.
 *  - Per-model and per-variant measurement, so quota follows measured yield:
 *    pass 1 gives every model one unit, pass 2 spends the rest on the models
 *    that produced first buy links.
 *  - No OEM part ladder and no service-kit search: 100% of the page budget goes
 *    to the method that measured 7.42 calls per first link.
 *
 * Unchanged: every candidate goes through EbayHighVolumeEngine.evaluateOffer()
 * (Two-Gate), HistoricalMismatches, the evidence registry and the atomic store
 * merge. Nothing is loosened. Production-first: a part that live production
 * already sells is never searched or published again.
 *
 * Wave 8E additions (same runner, same engine):
 *  - every REVIEW candidate is written to the persistent NEEDS_EVIDENCE ledger
 *    with a raw item snapshot, so it is never lost again,
 *  - the Wave 8E priority models are searched first,
 *  - the day quota is split 75% model sweep / 20% evidence completion (getItem
 *    for stored candidates) / 5% new search variants, measured per batch.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/wave8d_model_scaling.mjs \
 *     --max-calls 4000 --safety-margin 100 --batch-id wave8e_01
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { extractPartNumbers } from '../src/affiliate/OfferEvidenceMatcher.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  buildCandidateRecord,
  loadNeedsEvidenceLedger,
  markRecovered,
  saveNeedsEvidenceLedger,
  summarizeLedger,
  upsertCandidate
} from '../src/affiliate/NeedsEvidenceLedger.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8d');
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const COVERAGE_FILE = process.env.WAVE8D_COVERAGE_FILE || path.join(OUT, 'coverage.json');

// Extra commercial attention requested in Wave 8C (GSC priority queue).
const GSC_PRIORITY = ['BR 600', 'MS 660', 'FS 45', 'HSA 45', 'MS 261', 'FS 55', 'MS 250', 'MS 180'];
// Wave 8E: explicit order for models that measured first buy links before.
const WAVE8E_PRIORITY = ['SR 450', 'MS 151', 'HS 46', 'TS 460', 'BT 360', 'MS 150', 'SR 320', 'HS 56', 'MM 55', 'TS 760'];
// Wave 8F: models with measured high yield get the first units.
const WAVE8F_PRIORITY = ['MS 500i', 'HS 46', 'MSE 220', 'MS 150', 'TS 760', 'BR 340', 'BT 45', 'HSA 56'];
const PRIORITY_MODELS = [...new Set([...WAVE8F_PRIORITY, ...WAVE8E_PRIORITY, ...GSC_PRIORITY])];

const arg = (flag, def = null) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
};
const compact = value => String(value || '').replace(/[^0-9]/g, '');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function emptyStrategy() {
  return { calls: 0, items_seen: 0, candidates: 0, unique_parts: 0, evaluated: 0, accept: 0, review: 0, reject: 0, enrich_calls: 0, first_links: 0, _parts: new Set(), _links: new Set() };
}

function finalize(metric) {
  metric.unique_parts = metric._parts.size;
  metric.first_links = metric._links.size;
  delete metric._parts;
  delete metric._links;
  metric.calls_per_first_link = metric.first_links ? Number((metric.calls / metric.first_links).toFixed(2)) : null;
}

function loadModels() {
  const Database = require('better-sqlite3');
  const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  const models = new Map();
  for (const row of db.prepare('SELECT id, slug, model_name, category FROM models').all()) {
    models.set(String(row.id).replace(/^stihl_/, ''), row);
  }
  const fitments = db.prepare('SELECT canonical_model_id AS model_id, part_number FROM model_part_fitments').all();
  db.close();
  const modelsByPart = new Map();
  for (const row of fitments) {
    const pn = compact(row.part_number);
    const modelId = String(row.model_id || '').replace(/^stihl_/, '');
    const name = models.get(modelId)?.model_name;
    if (!name || !/^[A-Z]{2,3}\s?\d/i.test(name)) continue;
    if (!modelsByPart.has(pn)) modelsByPart.set(pn, []);
    const list = modelsByPart.get(pn);
    if (!list.includes(name) && list.length < 12) list.push(name);
  }
  return { modelsByPart };
}

/**
 * Coverage ledger. Wave 8C read offset 0 and 100 (limit 100) of
 * "STIHL <model>" for its models, so those units are seeded as searched.
 */
function loadCoverage() {
  const doc = readJson(COVERAGE_FILE, { units: {} });
  const units = doc.units || {};
  const dir = path.join(ROOT, 'output', 'wave8c');
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!/^run_.*\.json$/.test(file)) continue;
      const run = readJson(path.join(dir, file), null);
      for (const model of run?.model_sweeps || []) {
        for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
          for (const offset of [0, 100]) {
            units[`${model.model_name}|${marketplace}|STIHL ${model.model_name}|${offset}`] = 'wave8c';
          }
        }
      }
    }
  } catch { /* no earlier runs */ }
  return units;
}

/**
 * Units for one model, cheapest first. Deep pages of the model query are the
 * proven high-yield route; the part-term variants are a small bonus.
 */
function buildUnits(modelName, units) {
  const q = modelName.replace(/\s+/g, ' ').trim();
  const out = [];
  // NL first: Wave 8D run 1 measured 69 of 69 first links on EBAY_NL. DE is
  // checked after the NL pages, with one unit per model in its own pass.
  for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
    // Wave 8E: page 1 (offset 0) is the proven Wave 8C start page. Models that
    // no earlier wave read start there, so a model whose result set is small is
    // not skipped by the deep page alone. A unit that is already in the
    // coverage ledger is never paid twice.
    const first = `${modelName}|${marketplace}|STIHL ${q}|0`;
    if (!units[first]) out.push({ marketplace, query: `STIHL ${q}`, offset: 0, kind: 'MODEL_FIRST' });
    for (const offset of [200, 400, 600, 800]) {
      const key = `${modelName}|${marketplace}|STIHL ${q}|${offset}`;
      if (!units[key]) out.push({ marketplace, query: `STIHL ${q}`, offset, kind: 'MODEL_DEEP' });
    }
  }
  for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
    const key = `${modelName}|${marketplace}|STIHL ${q} Ersatzteil|0`;
    if (!units[key]) out.push({ marketplace, query: `STIHL ${q} Ersatzteil`, offset: 0, kind: 'PART_TERM' });
  }
  return out;
}

function wasScanned(modelName, units) {
  return Boolean(units[`${modelName}|EBAY_NL|STIHL ${modelName}|0`]);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const maxCalls = Number(arg('--max-calls', '400'));
  const safetyMargin = Number(arg('--safety-margin', '60'));
  const batchId = arg('--batch-id', 'wave8d_01');
  const pageSize = Math.min(200, Number(arg('--page-size', '200')));
  const maxEnrichments = Number(arg('--max-enrichments', '60'));
  const maxModels = Number(arg('--max-models', '120'));
  const stallLimit = Number(arg('--stall-limit', '25'));
  const deOnly = process.argv.includes('--de-only');
  const publish = !process.argv.includes('--no-publish');
  const waveTag = arg('--wave', '8E');
  const evidenceShare = Number(arg('--evidence-share', '0.2'));
  const variantShare = Number(arg('--variant-share', '0.05'));

  const buyable = await fetchJson(BUYABLE_URL);
  const productionParts = new Set((buyable.buyable_part_numbers || []).map(compact).filter(Boolean));

  const catalogDoc = readJson(path.join(ROOT, 'data', 'parts_catalog.json'), { parts: [] });
  const catalogList = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogParts = new Map();
  for (const part of catalogList) {
    const pn = compact(part.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    catalogParts.set(pn, {
      part_number: pn,
      description: part.part_name || '',
      name_nl: part.part_name_normalized || '',
      name_de: part.part_name_de || '',
      category: part.category || ''
    });
  }

  const storePath = getEbayOfferStorePath();
  const storeBefore = loadEbayStoreSummary(storePath, { includeRows: true });
  const activeKeys = new Set(storeBefore.activeKeys || []);
  const activePartsBefore = new Set(storeBefore.activeParts || []);
  const pendingKeys = new Set();

  const missingParts = new Set([...catalogParts.keys()].filter(pn => !productionParts.has(pn) && !activePartsBefore.has(pn)));
  const { modelsByPart } = loadModels();

  const gapsByModel = new Map();
  for (const [pn, names] of modelsByPart) {
    if (!missingParts.has(pn)) continue;
    for (const name of names) gapsByModel.set(name, (gapsByModel.get(name) || 0) + 1);
  }
  const priorityRank = name => {
    const idx = PRIORITY_MODELS.indexOf(String(name).toUpperCase());
    return idx === -1 ? 99 : idx;
  };
  const modelTargets = [...gapsByModel.entries()]
    .map(([model_name, missing]) => ({ model_name, missing_parts: missing, priority: priorityRank(model_name) }))
    .sort((a, b) => (a.priority - b.priority) || (b.missing_parts - a.missing_parts))
    .slice(0, maxModels);

  // A model whose own parts are all covered still returns listings for other
  // models, so an operator can force it to the front of the queue.
  const forcedModels = String(arg('--force-models', '') || '').split(',').map(name => name.trim()).filter(Boolean);
  if (forcedModels.length > 0) {
    const present = new Set(modelTargets.map(target => target.model_name.toUpperCase()));
    for (const name of [...forcedModels].reverse()) {
      if (present.has(name.toUpperCase())) continue;
      modelTargets.unshift({ model_name: name, missing_parts: 0, priority: -1 });
    }
  }

  const client = new EbayBrowseApiClient();
  const quotaBefore = await client.getRateLimitQuota();
  const remaining = quotaBefore.search_quota ? Number(quotaBefore.search_quota.remaining) : null;
  const usable = remaining === null ? maxCalls : Math.max(0, Math.min(maxCalls, remaining - safetyMargin));
  if (usable <= 0) {
    console.log(JSON.stringify({ stopped: 'QUOTA_SAFETY_MARGIN_REACHED', remaining, safety_margin: safetyMargin }, null, 2));
    return;
  }

  // Wave 8E quota slices. The evidence slice pays getItem for stored candidates;
  // the variant slice keeps a small sample of new query forms. The rest is the
  // proven model sweep.
  const evidenceBudget = Math.max(0, Math.min(maxEnrichments, Math.floor(usable * evidenceShare)));
  const variantBudget = Math.max(0, Math.floor(usable * variantShare));
  let variantCalls = 0;

  const engine = new EbayHighVolumeEngine({ apiClient: client, marketplaces: ['EBAY_NL', 'EBAY_DE'], batchDelayMs: 0 });
  const strategy = emptyStrategy();
  const ledgerPath = process.env.NEEDS_EVIDENCE_LEDGER_PATH || undefined;
  const ledger = loadNeedsEvidenceLedger(ledgerPath);
  let persistedCandidates = 0;
  const coverageUnits = loadCoverage();
  const acceptedParts = new Set();
  const acceptedKeys = new Set();
  const accepted = [];
  const perModel = new Map();
  const perVariant = new Map();
  const modelTotals = new Map();
  // A model page that returns fewer items than the page size has no next page:
  // searching deeper offsets only buys empty answers.
  const shortPage = new Set();
  let skippedUnits = 0;
  let calls = 0;
  let enrichments = 0;
  let stopReason = null;
  let stall = 0;

  const row = name => {
    if (!perModel.has(name)) {
      perModel.set(name, { model: name, calls: 0, items_seen: 0, candidates: 0, evaluated: 0, accept: 0, review: 0, reject: 0, first_links: 0, units: 0, _links: new Set() });
    }
    return perModel.get(name);
  };
  const variantRow = key => {
    if (!perVariant.has(key)) perVariant.set(key, { variant: key, calls: 0, items_seen: 0, candidates: 0, first_links: 0 });
    return perVariant.get(key);
  };

  const partBoughtNow = pn => productionParts.has(pn) || activePartsBefore.has(pn) || acceptedParts.has(pn);

  async function flush() {
    if (!publish || accepted.length === 0) return;
    const offers = accepted.splice(0, accepted.length);
    const res = saveEbayOfferStoreStreaming(storePath, offers, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
    if (res && res.error) throw new Error(`store write failed: ${res.error}`);
  }

  function acceptOffer(name, verdict, pn, item, marketplace) {
    const key = ebayOfferKey(item.item_id, marketplace, pn);
    if (activeKeys.has(key) || acceptedKeys.has(key)) return false;
    accepted.push({
      ...verdict.offer,
      part_number: pn,
      marketplace,
      marketplaceId: marketplace,
      match_type: verdict.match_type,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      evidence: { ...(verdict.offer.evidence || {}), strategy: 'MODEL_SWEEP', wave: waveTag },
      first_seen_at: new Date().toISOString(),
      source: `WAVE${waveTag}_MODEL_SWEEP`
    });
    acceptedKeys.add(key);
    acceptedParts.add(pn);
    markRecovered(ledger, { part_number: pn, marketplace }, { store_key: key, note: 'ACTIVATED_BY_MODEL_SWEEP' });
    strategy.accept += 1;
    strategy._parts.add(pn);
    strategy._links.add(pn);
    const target = row(name);
    target.accept += 1;
    target._links.add(pn);
    return true;
  }

  async function evaluateModelCandidate(name, pn, item, marketplace, searchSource) {
    const meta = catalogParts.get(pn);
    const classification = engine.classifyPart(pn, [{
      part_number: pn,
      description: meta.description,
      category: meta.category,
      models: modelsByPart.get(pn) || []
    }]);
    const target = row(name);
    strategy.evaluated += 1;
    target.evaluated += 1;
    let verdict = engine.evaluateOffer(item, pn, classification);
    // The item the verdict was produced from: when getItem supplies the listing
    // identity, that paid detail must be what the ledger stores, otherwise a
    // later recovery pass would fetch the same listing again.
    let evidenceItem = item;
    // A title-only match is not proof: fetch the listing detail once and let the
    // existing evaluator decide again with the seller-declared MPN/GTIN.
    if (verdict.decision === 'REVIEW' && enrichments < evidenceBudget && calls + 1 < usable
      && Array.isArray(verdict.evidence_gaps) && verdict.evidence_gaps.includes('LISTING_MPN')) {
      enrichments += 1;
      calls += 1;
      strategy.calls += 1;
      strategy.enrich_calls += 1;
      target.calls += 1;
      const detail = await client.getItem(item.item_id, { marketplace, fieldgroupsProduct: true });
      if (detail.success && detail.item) {
        evidenceItem = { ...item, item_detail: detail.item };
        verdict = engine.evaluateOffer(evidenceItem, pn, classification);
      }
    }
    if (verdict.decision === 'ACCEPT') {
      if (partBoughtNow(pn)) return;
      if (acceptOffer(name, verdict, pn, item, marketplace)) {
        stall = 0;
        if (accepted.length >= 10) await flush();
      }
      return;
    }
    strategy[verdict.decision === 'REVIEW' ? 'review' : 'reject'] += 1;
    target[verdict.decision === 'REVIEW' ? 'review' : 'reject'] += 1;
    const key = ebayOfferKey(evidenceItem.item_id, marketplace, pn);
    if (verdict.decision === 'REVIEW' && !activeKeys.has(key)) {
      pendingKeys.add(key);
      const stored = upsertCandidate(ledger, buildCandidateRecord({
        part_number: pn,
        marketplace,
        item: evidenceItem,
        verdict,
        model_compatibility: modelsByPart.get(pn) || [],
        search_source: searchSource,
        batch_id: batchId
      }));
      if (stored) persistedCandidates += 1;
      if (persistedCandidates % 25 === 0) saveNeedsEvidenceLedger(ledger, ledgerPath);
    }
  }

  function parseCandidates(summaries) {
    const seen = new Set();
    const found = [];
    for (const summary of summaries) {
      const itemId = summary.item_id || summary.itemId;
      if (!itemId || seen.has(itemId)) continue;
      seen.add(itemId);
      const numbers = new Set([
        ...extractPartNumbers(summary.mpn || ''),
        ...extractPartNumbers(summary.title || '')
      ].filter(n => /^\d{11}$/.test(n)));
      // One distinct part number only: a listing that cites several numbers is
      // ambiguous and must never be attached to one of them.
      if (numbers.size !== 1) continue;
      const pn = [...numbers][0];
      if (!catalogParts.has(pn) || !missingParts.has(pn)) continue;
      found.push({ part_number: pn, item: summary });
    }
    return found;
  }

  async function runUnit(name, unit) {
    const unitKey = `${name}|${unit.marketplace}|${unit.query}|${unit.offset}`;
    if (unit.kind === 'MODEL_DEEP' && shortPage.has(`${name}|${unit.marketplace}`)) {
      coverageUnits[unitKey] = 'short_page';
      skippedUnits += 1;
      return { callsStopped: false, candidates: 0, newLinks: 0, total: 0, skipped: true };
    }
    const target = row(name);
    const variant = variantRow(`${unit.kind}|${unit.marketplace}|offset_${unit.offset}`);
    calls += 1;
    strategy.calls += 1;
    target.calls += 1;
    target.units += 1;
    variant.calls += 1;
    if (unit.kind === 'PART_TERM') variantCalls += 1;
    const res = await client.searchSweep({ query: unit.query, marketplace: unit.marketplace, limit: pageSize, offset: unit.offset });
    if (!res.success) {
      stopReason = res.http_status === 429 ? 'RATE_LIMITED' : `SWEEP_FAILED: ${(res.errors || []).join(' | ')}`;
      return { callsStopped: true };
    }
    coverageUnits[unitKey] = new Date().toISOString();
    const summaries = res.summaries || [];
    if (unit.offset === 0 && summaries.length < pageSize) shortPage.add(`${name}|${unit.marketplace}`);
    modelTotals.set(name, res.total || summaries.length);
    strategy.items_seen += summaries.length;
    variant.items_seen += summaries.length;
    target.items_seen += summaries.length;
    const candidates = parseCandidates(summaries);
    strategy.candidates += candidates.length;
    target.candidates += candidates.length;
    variant.candidates += candidates.length;
    for (const candidate of candidates) strategy._parts.add(candidate.part_number);
    const linksBefore = strategy._links.size;
    for (const candidate of candidates) {
      if (calls >= usable) { stopReason = 'CALL_BUDGET_REACHED'; break; }
      if (partBoughtNow(candidate.part_number)) continue;
      await evaluateModelCandidate(name, candidate.part_number, candidate.item, unit.marketplace, `${unit.query}@${unit.offset}|${unit.kind}|${batchId}`);
    }
    const newLinks = strategy._links.size - linksBefore;
    variant.first_links += newLinks;
    if (newLinks > 0) stall = 0;
    else stall += 1;
    console.log(`[wave8d] ${name} ${unit.marketplace} ${unit.kind}@${unit.offset} items=${summaries.length} cand=${candidates.length} links=${newLinks} calls=${calls} total_links=${strategy._links.size}`);
    return { callsStopped: false, candidates: candidates.length, newLinks, total: res.total || 0 };
  }

  await flush();

  // ---- Pass 1: one deep unit per model, in priority order -------------------
  const pass1 = new Map();
  for (const target of modelTargets) {
    if (calls >= usable || stopReason) break;
    const name = target.model_name;
    const units = buildUnits(name, coverageUnits).filter(unit => !deOnly || unit.marketplace === 'EBAY_DE');
    if (units.length === 0) continue;
    if (deOnly && calls + 1 >= usable) break;
    const result = await runUnit(name, units[0]);
    pass1.set(name, result);
    if (result.callsStopped) break;
  }
  await flush();

  // ---- Pass 2: the rest of the quota follows measured yield ----------------
  // Pass 1 stalls describe unproductive models, not an unproductive run: a new
  // model can start a new run of links, so the stall counter restarts here.
  stall = 0;
  const ranked = (deOnly ? [] : [...pass1.entries()])
    .filter(([, result]) => !result.callsStopped && (result.newLinks > 0 || result.candidates >= 2))
    .sort((a, b) => (b[1].newLinks - a[1].newLinks) || (b[1].candidates - a[1].candidates));
  for (const [name] of ranked) {
    if (calls >= usable || stopReason) break;
    if (stall >= stallLimit) { stopReason = 'YIELD_STALL'; break; }
    const seenTotal = modelTotals.get(name) || 0;
    const units = buildUnits(name, coverageUnits);
    for (const unit of units) {
      if (calls >= usable || stopReason) break;
      // A deferred unit is not searched: leave it out of the coverage ledger so
      // a later batch with a fresh variant budget can still scan it.
      if (unit.kind === 'PART_TERM' && variantCalls >= variantBudget) continue;
      if (unit.kind === 'MODEL_DEEP' && seenTotal > 0 && unit.offset >= seenTotal) {
        coverageUnits[`${name}|${unit.marketplace}|${unit.query}|${unit.offset}`] = 'beyond_total';
        continue;
      }
      const result = await runUnit(name, unit);
      if (result.callsStopped) break;
    }
  }
  await flush();

  // ---- Pass 3: explicit German check for the strongest models -------------
  if (!stopReason && !deOnly && calls + 2 < usable) {
    const german = [...perModel.entries()]
      .filter(([, entry]) => entry._links.size > 0)
      .sort((a, b) => b[1]._links.size - a[1]._links.size)
      .slice(0, 10);
    for (const [name] of german) {
      if (calls + 1 >= usable || stopReason) break;
      const key = `${name}|EBAY_DE|STIHL ${name}|200`;
      if (coverageUnits[key]) continue;
      const result = await runUnit(name, { marketplace: 'EBAY_DE', query: `STIHL ${name}`, offset: 200, kind: 'MODEL_DEEP' });
      if (result.callsStopped) break;
    }
  }
  await flush();

  const storeAfter = loadEbayStoreSummary(storePath);
  const activePartsAfter = storeAfter.activeParts instanceof Set ? storeAfter.activeParts : new Set();
  const newFirstLinks = [...activePartsAfter].filter(pn => !activePartsBefore.has(pn));
  const quotaAfter = await client.getRateLimitQuota().catch(() => null);

  finalize(strategy);
  const modelRows = [...perModel.values()].map(entry => {
    const links = entry._links.size;
    delete entry._links;
    return { ...entry, first_links: links, calls_per_first_link: links ? Number((entry.calls / links).toFixed(2)) : null };
  }).sort((a, b) => b.first_links - a.first_links);
  const variantRows = [...perVariant.values()].map(entry => ({
    ...entry,
    calls_per_first_link: entry.first_links ? Number((entry.calls / entry.first_links).toFixed(2)) : null
  }));
  fs.writeFileSync(COVERAGE_FILE, `${JSON.stringify({ updated_at: new Date().toISOString(), units: coverageUnits }, null, 2)}\n`);
  const ledgerSaved = saveNeedsEvidenceLedger(ledger, ledgerPath);

  const payload = {
    schema_version: 'wave8d-model-scaling-run-v1',
    batch_id: batchId,
    generated_at: new Date().toISOString(),
    production_snapshot: {
      generated_at: buyable.generatedAt,
      buyable_parts: buyable.unique_parts_count,
      ebay_active_parts: buyable.ebay_active_parts_count,
      ebay_active_offers: buyable.ebay_active_offers_count
    },
    quota: {
      before: quotaBefore.search_quota,
      after: quotaAfter?.search_quota || null,
      safety_margin: safetyMargin
    },
    budget: { max_calls: maxCalls, usable_calls: usable, used: calls, skipped_short_page_units: skippedUnits },
    // Real HTTP requests vs counted units: only HTTP requests spend quota.
    http: { requests: { ...client.httpRequests }, cache_hits: { ...client.cacheHits } },
    stopped: stopReason,
    totals: {
      calls,
      new_first_links: newFirstLinks.length,
      calls_per_first_link: newFirstLinks.length ? Number((calls / newFirstLinks.length).toFixed(2)) : null,
      enrich_calls: strategy.enrich_calls
    },
    strategy,
    models: modelRows,
    search_variants: variantRows,
    quota_allocation: {
      wave: waveTag,
      shares: {
        model_sweep: Number((1 - evidenceShare - variantShare).toFixed(2)),
        evidence_recovery: evidenceShare,
        new_variants: variantShare
      },
      budgets: { usable_calls: usable, evidence_calls: evidenceBudget, variant_calls: variantBudget },
      used: { enrich_calls: enrichments, variant_calls: variantCalls }
    },
    needs_evidence_ledger: {
      persisted: Object.keys(ledgerSaved.items || {}).length,
      batch_persisted: persistedCandidates,
      stats: summarizeLedger(ledgerSaved)
    },
    missing_parts_before: missingParts.size,
    new_first_link_parts: newFirstLinks,
    needs_evidence_seen: pendingKeys.size,
    store: { active: storeAfter.active, nl: storeAfter.nl, de: storeAfter.de }
  };
  const file = path.join(OUT, `run_${batchId}_${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify({
    file: path.relative(ROOT, file),
    stopped: payload.stopped,
    totals: payload.totals,
    strategy: {
      calls: strategy.calls,
      items_seen: strategy.items_seen,
      candidates: strategy.candidates,
      accept: strategy.accept,
      review: strategy.review,
      reject: strategy.reject,
      first_links: strategy.first_links
    },
    quota: { before: quotaBefore.search_quota?.remaining, after: quotaAfter?.search_quota?.remaining },
    store: payload.store,
    search_variants: variantRows,
    top_models: modelRows.slice(0, 8)
  }, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message);
  process.exit(1);
});
