#!/usr/bin/env node
/**
 * scripts/wave8c_high_yield_activation.mjs
 *
 * Wave 8C — high-yield eBay activation, measured per search strategy.
 *
 * Why this script exists: Wave 8B searched every missing part with the same
 * three-query OEM ladder and needed 48 Browse calls per new first buy link. This
 * runner turns the order around: it first sweeps whole machine models, reads the
 * part numbers that sellers already publish in those listings, maps them to the
 * canonical catalog and only then verifies the individual offer. One Browse call
 * can therefore surface several missing parts instead of one.
 *
 * What it does NOT change: every candidate still goes through
 * EbayHighVolumeEngine.evaluateOffer() (the existing Two-Gate check), the
 * existing HistoricalMismatches rules, the existing evidence registry and the
 * existing atomic store merge. Nothing is loosened.
 *
 * Production-first: a part that the live production snapshot already sells is
 * never searched or published again. The live snapshot is read from
 * /api/database-monitor/buyable-parts.json.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/wave8c_high_yield_activation.mjs \
 *     --max-calls 900 --safety-margin 500 --model-pages 2 --batch-id wave8c_a
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { extractPartNumbers } from '../src/affiliate/OfferEvidenceMatcher.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import { SERVICE_KITS_REGISTRY } from '../src/data/serviceKitsRegistry.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8c');
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';

const arg = (flag, def = null) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
};
const flag = name => process.argv.includes(name);

const compact = value => String(value || '').replace(/[^0-9]/g, '');
const isCanonicalPart = value => /^\d{11}$/.test(compact(value));

function readJson(rel, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function emptyMetrics() {
  return { calls: 0, items_seen: 0, part_numbers_found: 0, unique_parts: 0, evaluated: 0, accept: 0, review: 0, reject: 0, enrich_calls: 0, first_links: 0, reasons: {}, _parts: new Set(), _links: new Set() };
}

function finalizeMetrics(metric) {
  metric.unique_parts = metric._parts.size;
  metric.first_links = metric._links.size;
  delete metric._parts;
  delete metric._links;
  metric.calls_per_first_link = metric.first_links ? Number((metric.calls / metric.first_links).toFixed(2)) : null;
  return metric;
}

function loadModelTargets({ catalogParts, missingParts }, preferred = []) {
  const Database = require('better-sqlite3');
  const dbPath = path.join(ROOT, 'data', 'stihl_database.db');
  if (!fs.existsSync(dbPath)) return [];
  const db = new Database(dbPath, { readonly: true });
  const models = new Map();
  for (const row of db.prepare('SELECT id, slug, model_name, category FROM models').all()) {
    models.set(String(row.id).replace(/^stihl_/, ''), row);
  }
  const rows = db.prepare(`SELECT canonical_model_id, part_number, COUNT(*) AS n
    FROM model_part_fitments GROUP BY canonical_model_id, part_number`).all();
  db.close();

  const perModel = new Map();
  for (const row of rows) {
    const pn = compact(row.part_number);
    if (!missingParts.has(pn) || !catalogParts.has(pn)) continue;
    const modelId = String(row.canonical_model_id || '');
    if (!modelId) continue;
    if (!perModel.has(modelId)) perModel.set(modelId, new Set());
    perModel.get(modelId).add(pn);
  }
  const targets = [];
  for (const [modelId, parts] of perModel) {
    const meta = models.get(modelId);
    if (!meta || !meta.model_name) continue;
    // Only real machine designations (MS 261, FS 360, BR 600). Section codes
    // such as "090" are diagram sections, not machines.
    if (!/^[A-Z]{2,3}\s?\d/i.test(meta.model_name)) continue;
    targets.push({
      model_id: modelId,
      model_name: meta.model_name,
      category: meta.category || '',
      slug: meta.slug || null,
      missing_parts: parts.size,
      parts: [...parts]
    });
  }
  return targets.sort((a, b) => b.missing_parts - a.missing_parts);
}
function parseCandidateItems(summaries, { catalogParts, missingParts }) {
  const found = [];
  const seenItems = new Set();
  for (const summary of summaries) {
    const itemId = summary.item_id;
    if (!itemId || seenItems.has(itemId)) continue;
    seenItems.add(itemId);
    const fromMpn = extractPartNumbers(summary.mpn || '');
    const fromTitle = extractPartNumbers(summary.title || '');
    const all = [...new Set([...fromMpn, ...fromTitle])].filter(isCanonicalPart);
    // Exactly one distinct part number: a listing that cites several numbers is
    // ambiguous and must never be attached to one of them.
    if (all.length !== 1) continue;
    const pn = all[0];
    if (!catalogParts.has(pn) || !missingParts.has(pn)) continue;
    found.push({ part_number: pn, item: summary, matched_on: fromMpn.includes(pn) ? 'MPN' : 'TITLE' });
  }
  return found;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const maxCalls = Number(arg('--max-calls', '900'));
  const safetyMargin = Number(arg('--safety-margin', '500'));
  const modelPages = Number(arg('--model-pages', '2'));
  const modelLimit = Number(arg('--model-limit', '100'));
  const maxModels = Number(arg('--max-models', '16'));
  const maxPartLadderCalls = Number(arg('--max-part-ladder-calls', '480'));
  const preferredModels = String(arg('--models', ''))
    .split(',')
    .map(value => value.trim().toUpperCase())
    .filter(Boolean);
  const batchId = arg('--batch-id', 'wave8c_a');
  const maxEnrichments = Number(arg('--max-enrichments', '120'));
  const publish = !flag('--no-publish');

  const buyable = await fetchJson(BUYABLE_URL);
  const productionParts = new Set((buyable.buyable_part_numbers || []).map(compact).filter(Boolean));

  const catalogDoc = readJson('data/parts_catalog.json', { parts: [] });
  const catalogList = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogParts = new Map();
  for (const part of catalogList) {
    const pn = compact(part.part_number);
    if (!isCanonicalPart(pn)) continue;
    catalogParts.set(pn, {
      part_number: pn,
      description: part.part_name || '',
      name_nl: part.part_name_normalized || '',
      name_de: part.part_name_de || '',
      category: part.category || ''
    });
  }

  const storePath = arg('--store-path', null) ? path.resolve(ROOT, arg('--store-path')) : getEbayOfferStorePath();
  const storeBefore = loadEbayStoreSummary(storePath, { includeRows: true });
  const activeKeys = new Set(storeBefore.activeKeys);
  const existingKeys = new Set((storeBefore.rows || []).map(row => row.key));
  const activePartsBefore = new Set(storeBefore.activeParts);
  const pendingReviews = [];
  const reviewKeys = new Set();

  const missingParts = new Set([...catalogParts.keys()].filter(pn => !productionParts.has(pn) && !activePartsBefore.has(pn)));

  const client = new EbayBrowseApiClient();
  const quota = await client.getRateLimitQuota();
  const remaining = quota.search_quota ? Number(quota.search_quota.remaining) : null;
  const usable = remaining === null ? maxCalls : Math.max(0, Math.min(maxCalls, remaining - safetyMargin));
  if (usable <= 0) {
    console.log(JSON.stringify({ stopped: 'QUOTA_SAFETY_MARGIN_REACHED', remaining, safety_margin: safetyMargin }, null, 2));
    return;
  }

  const engine = new EbayHighVolumeEngine({ apiClient: client, marketplaces: ['EBAY_NL', 'EBAY_DE'], batchDelayMs: 0 });
  const strategies = { MODEL_SWEEP: emptyMetrics(), PART_LADDER: emptyMetrics(), SERVICE_KITS: emptyMetrics(), EVIDENCE_RECOVERY: emptyMetrics() };
  const variantStats = {};
  const accepted = [];
  const acceptedParts = new Set();
  const acceptedKeys = new Set();
  const calls = { total: 0, suspend_reason: null };
  let callsSinceActivation = 0;
  let enrichmentsUsed = 0;

  const partBoughtNow = pn => activePartsBefore.has(pn) || acceptedParts.has(pn) || productionParts.has(pn);

  async function publishCheckpoint() {
    if (!publish || (accepted.length === 0 && pendingReviews.length === 0)) return;
    const fresh = [...accepted.splice(0, accepted.length), ...pendingReviews.splice(0, pendingReviews.length)];
    const res = saveEbayOfferStoreStreaming(storePath, fresh, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
    if (res && res.error) throw new Error(`store write failed: ${res.error}`);
  }

  // NEEDS_EVIDENCE candidates are kept for a later recovery pass. They are only
  // added when the exact offer key is absent: an existing ACTIVE record must
  // never be downgraded by a new REVIEW observation.
  function keepReviewOffer(pn, result, item, marketplace) {
    const key = ebayOfferKey(item.item_id, marketplace, pn);
    if (existingKeys.has(key) || activeKeys.has(key) || reviewKeys.has(key)) return;
    reviewKeys.add(key);
    if (pendingReviews.length >= 300) return;
    pendingReviews.push({
      ...result.offer,
      part_number: pn,
      marketplace,
      marketplaceId: marketplace,
      decision: 'REVIEW',
      status: 'NEEDS_EVIDENCE',
      reason_codes: result.reason_codes,
      first_blocking_step: result.first_blocking_step,
      evidence_gaps: result.evidence_gaps,
      checked_at: new Date().toISOString()
    });
  }

  function acceptOffer(strategy, result, pn, item, marketplace) {
    const key = ebayOfferKey(item.item_id, marketplace, pn);
    if (activeKeys.has(key) || acceptedKeys.has(key)) return false;
    const offer = {
      ...result.offer,
      part_number: pn,
      marketplace,
      marketplaceId: marketplace,
      match_type: result.match_type,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      evidence: { ...(result.offer.evidence || {}), strategy },
      first_seen_at: new Date().toISOString(),
      source: `WAVE8C_${strategy}`
    };
    accepted.push(offer);
    acceptedKeys.add(key);
    acceptedParts.add(pn);
    strategies[strategy].accept += 1;
    strategies[strategy]._parts.add(pn);
    strategies[strategy]._links.add(pn);
    if (strategies[strategy].accept % 10 === 0) publishCheckpoint().catch(err => { calls.suspend_reason = `STORE_WRITE_FAILED: ${err.message}`; });
    return true;
  }

  function countOutcome(strategy, verdict) {
    if (verdict.decision === 'REVIEW') strategies[strategy].review += 1;
    else if (verdict.decision === 'REJECT') strategies[strategy].reject += 1;
    const code = verdict.first_blocking_step || verdict.decision;
    strategies[strategy].reasons[code] = (strategies[strategy].reasons[code] || 0) + 1;
  }

  async function evaluateCandidate({ strategy, pn, item, marketplace, allowEnrich = true }) {
    const meta = catalogParts.get(pn);
    const classification = engine.classifyPart(pn, [{
      part_number: pn,
      description: meta.description,
      category: meta.category,
      models: []
    }]);
    strategies[strategy].evaluated += 1;
    let verdict = engine.evaluateOffer(item, pn, classification);
    // A title-only match is not proof: fetch the listing detail once and let the
    // existing evaluator decide again with the seller-declared MPN/GTIN.
    if (verdict.decision === 'REVIEW' && allowEnrich && enrichmentsUsed < maxEnrichments
      && Array.isArray(verdict.evidence_gaps) && verdict.evidence_gaps.includes('LISTING_MPN')) {
      enrichmentsUsed += 1;
      strategies[strategy].enrich_calls += 1;
      calls.total += 1;
      const detail = await client.getItem(item.item_id, { marketplace, fieldgroupsProduct: true });
      if (detail.success && detail.item) {
        verdict = engine.evaluateOffer({ ...item, item_detail: detail.item }, pn, classification);
      }
    }
    if (verdict.decision === 'ACCEPT') {
      if (partBoughtNow(pn)) return;
      const ok = acceptOffer(strategy, verdict, pn, item, marketplace);
      if (ok) { callsSinceActivation = 0; return; }
      return;
    }
    countOutcome(strategy, verdict);
    if (verdict.decision === 'REVIEW' && verdict.offer) keepReviewOffer(pn, verdict, item, marketplace);
  }

  publishCheckpoint().catch(() => {});

  // ---------------------------------------------------------------- Phase A
  const modelTargets = (() => {
    const all = loadModelTargets({ catalogParts, missingParts });
    if (preferredModels.length === 0) return all.slice(0, maxModels);
    const byName = new Map(all.map(target => [target.model_name.toUpperCase(), target]));
    const ordered = [];
    for (const name of preferredModels) {
      const hit = byName.get(name);
      if (hit && !ordered.includes(hit)) ordered.push(hit);
    }
    return ordered.slice(0, maxModels);
  })();

  const progress = label => console.log(`[wave8c] ${label} calls=${calls.total} accept=${strategies.MODEL_SWEEP.accept} review=${strategies.MODEL_SWEEP.review} reject=${strategies.MODEL_SWEEP.reject}`);

  for (const target of modelTargets) {
    if (calls.total >= usable) { calls.suspend_reason = 'CALL_BUDGET_REACHED'; break; }
    if (callsSinceActivation > 120) { calls.suspend_reason = 'MODEL_SWEEP_YIELD_STALLED'; break; }
    progress(`model ${target.model_name}`);
    const label = target.model_name.replace(/\s+/g, ' ').trim();
    let productivePages = 0;
    let modelAccepts = 0;
    for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
      for (let page = 0; page < modelPages; page += 1) {
        if (calls.total >= usable) break;
        const res = await client.searchSweep({
          query: `STIHL ${label}`,
          marketplace,
          limit: modelLimit,
          offset: page * modelLimit
        });
        calls.total += 1;
        strategies.MODEL_SWEEP.calls += 1;
        if (!res.success) {
          calls.suspend_reason = `SWEEP_FAILED: ${(res.errors || []).join(' | ')}`;
          if (res.http_status === 429) calls.suspend_reason = 'RATE_LIMITED';
          break;
        }
        strategies.MODEL_SWEEP.items_seen += res.summaries.length;
        const candidates = parseCandidateItems(res.summaries, { catalogParts, missingParts });
        strategies.MODEL_SWEEP.part_numbers_found += candidates.length;
        for (const candidate of candidates) strategies.MODEL_SWEEP._parts.add(candidate.part_number);
        if (candidates.length > 0) productivePages += 1;
        for (const candidate of candidates) {
          if (calls.total >= usable) break;
          if (partBoughtNow(candidate.part_number)) continue;
          callsSinceActivation += 1;
          await evaluateCandidate({
            strategy: 'MODEL_SWEEP',
            pn: candidate.part_number,
            item: candidate.item,
            marketplace
          });
        }
        if (candidates.length === 0) break;
      }
    }
    modelAccepts = strategies.MODEL_SWEEP.accept;
    progress(`model done ${target.model_name} accepts_total=${modelAccepts}`);
    if (productivePages === 0) continue;
    await publishCheckpoint();
  }

  await publishCheckpoint();

  // ---------------------------------------------------------------- Phase B
  // Remaining high-value parts: the classic OEM ladder, only for parts that the
  // model sweep did not resolve. Each variant is measured separately and a
  // variant that keeps returning nothing is dropped for the rest of the run.
  const ladderParts = [...missingParts].filter(pn => !partBoughtNow(pn)).slice(0, 600);
  const variants = ['OEM_FORMATTED', 'OEM_COMPACT', 'OEM_STIHL', 'NAME_NL', 'NAME_DE', 'NAME_EN'];
  const variantDisabled = new Set();
  let ladderCalls = 0;
  let ladderIndex = 0;
  for (const pn of ladderParts) {
    if (calls.total >= usable) { calls.suspend_reason = 'CALL_BUDGET_REACHED'; break; }
    if (ladderCalls >= maxPartLadderCalls) { calls.suspend_reason = 'PART_LADDER_BUDGET_REACHED'; break; }
    if (callsSinceActivation > 160) { calls.suspend_reason = 'PART_LADDER_YIELD_STALLED'; break; }
    const meta = catalogParts.get(pn);
    if (!meta) continue;
    const formatted = `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`;
    const queryFor = {
      OEM_FORMATTED: formatted,
      OEM_COMPACT: pn,
      OEM_STIHL: `STIHL ${pn}`,
      NAME_NL: `STIHL ${meta.name_nl || meta.description}`.trim(),
      NAME_DE: `STIHL ${meta.name_de || meta.description}`.trim(),
      NAME_EN: `STIHL ${meta.description}`.trim()
    };
    let resolved = false;
    for (const variant of variants) {
      if (resolved) break;
      if (variantDisabled.has(variant)) continue;
      if (calls.total >= usable || ladderCalls >= maxPartLadderCalls) break;
      const query = queryFor[variant];
      if (!query || query.length < 5) continue;
      const vstat = (variantStats[variant] ||= { ...emptyMetrics(), disabled_reason: null });
      ladderIndex += 1;
      for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
        if (resolved) break;
        const res = await client.searchItems({
          partNumber: pn,
          seller: 'ALL',
          marketplace,
          limit: 10,
          queryPlan: [query],
          catalogModels: []
        });
        calls.total += 1;
        ladderCalls += 1;
        strategies.PART_LADDER.calls += 1;
        vstat.calls += 1;
        if (!res || !res.success) {
          calls.suspend_reason = `SEARCH_FAILED: ${(res?.errors || []).join(' | ')}`;
          if (res?.http_status === 429) calls.suspend_reason = 'RATE_LIMITED';
          continue;
        }
        const items = Array.isArray(res.items) ? res.items : [];
        vstat.items_seen += items.length;
        const matching = items.filter(item => {
          const numbers = new Set([...extractPartNumbers(item.title || ''), ...extractPartNumbers(item.mpn || '')].filter(isCanonicalPart));
          return numbers.size === 1 && numbers.has(pn);
        });
        vstat.part_numbers_found += matching.length;
        for (const item of matching) {
          if (resolved) break;
          callsSinceActivation += 1;
          await evaluateCandidate({ strategy: 'PART_LADDER', pn, item, marketplace });
          if (acceptedParts.has(pn)) resolved = true;
        }
        if (acceptedParts.has(pn)) resolved = true;
      }
      if (vstat.calls >= 60 && vstat.first_links === 0 && vstat.accept === 0) {
        variantDisabled.add(variant);
        vstat.disabled_reason = 'NO_YIELD_AFTER_60_CALLS';
      }
    }
    if (ladderIndex % 25 === 0) await publishCheckpoint();
  }

  await publishCheckpoint();

  // ---------------------------------------------------------------- Phase C
  // Official STIHL service kits are assemblies: they are not diagram parts, so
  // most of them are absent from the canonical catalog. They can still be sold
  // as a kit through their own official number, which is exactly what the kit
  // registry and the kit pages already read. Only kits with an official source
  // are searched; nothing is imported into the catalog.
  const kits = (SERVICE_KITS_REGISTRY?.kits || []).filter(kit => {
    const pn = compact(kit.part_number);
    return Boolean(kit.official_source_url) && isCanonicalPart(pn) && !productionParts.has(pn) && !activePartsBefore.has(pn);
  });
  const maxKitCalls = Number(arg('--max-kit-calls', '150'));
  let kitCalls = 0;
  let kitCallsSinceActivation = 0;
  const kitQueries = kit => {
    const pn = compact(kit.part_number);
    const formatted = `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`;
    const model = String((kit.models || [])[0]?.model_name || (kit.models || [])[0]?.slug || '').replace(/-/g, ' ').trim();
    return [
      `STIHL Service Kit ${kit.kit_number}`,
      `STIHL Wartungskit ${kit.kit_number}`,
      model ? `STIHL Wartungsset ${model}` : null,
      formatted,
      pn
    ].filter(Boolean);
  };

  for (const kit of kits) {
    if (calls.total >= usable || kitCalls >= maxKitCalls) break;
    if (kitCallsSinceActivation > 80) break;
    const pn = compact(kit.part_number);
    if (partBoughtNow(pn)) continue;
    let resolved = false;
    for (const query of kitQueries(kit)) {
      if (resolved || calls.total >= usable || kitCalls >= maxKitCalls) break;
      for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
        if (resolved) break;
        const res = await client.searchItems({
          partNumber: pn,
          seller: 'ALL',
          marketplace,
          limit: 10,
          queryPlan: [query],
          catalogModels: []
        });
        calls.total += 1;
        kitCalls += 1;
        strategies.SERVICE_KITS.calls += 1;
        if (!res || !res.success) continue;
        const items = Array.isArray(res.items) ? res.items : [];
        strategies.SERVICE_KITS.items_seen += items.length;
        const matching = items.filter(item => {
          const numbers = new Set([...extractPartNumbers(item.title || ''), ...extractPartNumbers(item.mpn || '')].filter(isCanonicalPart));
          return numbers.size === 1 && numbers.has(pn);
        });
        strategies.SERVICE_KITS.part_numbers_found += matching.length;
        for (const item of matching) {
          if (resolved) break;
          kitCallsSinceActivation += 1;
          const before = acceptedParts.has(pn);
          if (!catalogParts.has(pn)) {
            catalogParts.set(pn, { part_number: pn, description: kit.title || `STIHL Service Kit ${kit.kit_number}`, name_nl: kit.title || '', name_de: kit.title || '', category: 'service_kit' });
            missingParts.add(pn);
          }
          await evaluateCandidate({ strategy: 'SERVICE_KITS', pn, item, marketplace });
          if (!before && acceptedParts.has(pn)) { resolved = true; kitCallsSinceActivation = 0; }
        }
      }
    }
    await publishCheckpoint();
  }

  await publishCheckpoint();

  // ---------------------------------------------------------------- Phase D
  // Evidence recovery for candidates that were already found: the listing is
  // known, only the proof is incomplete. One getItem per candidate is the
  // cheapest possible path to a buy link, so this runs before any new search.
  const maxRecoveryCalls = Number(arg('--max-recovery-calls', '0'));
  if (maxRecoveryCalls > 0) {
    const storeNow = loadEbayStoreSummary(storePath, { includeRows: true });
    const reviewRows = (storeNow.rows || []).filter(row => row.status === 'NEEDS_EVIDENCE');
    let storeDoc = { offers: [] };
    try { storeDoc = JSON.parse(fs.readFileSync(storePath, 'utf8')); } catch { /* empty store */ }
    const offersList = Array.isArray(storeDoc) ? storeDoc : (storeDoc.offers || []);
    const byKey = new Map();
    for (const offer of offersList) {
      const key = ebayOfferKey(offer.item_id, offer.marketplace, compact(offer.part_number));
      if (offer.status === 'NEEDS_EVIDENCE') byKey.set(key, offer);
    }
    let recoveryCalls = 0;
    for (const row of reviewRows.slice(0, maxRecoveryCalls)) {
      if (calls.total >= usable || recoveryCalls >= maxRecoveryCalls) break;
      const offer = byKey.get(row.key);
      if (!offer) continue;
      const pn = compact(offer.part_number);
      if (partBoughtNow(pn)) continue;
      recoveryCalls += 1;
      calls.total += 1;
      strategies.EVIDENCE_RECOVERY.calls += 1;
      const detail = await client.getItem(offer.item_id, { marketplace: offer.marketplace, fieldgroupsProduct: true });
      if (!detail.success || !detail.item) { strategies.EVIDENCE_RECOVERY.reject += 1; continue; }
      const meta = catalogParts.get(pn) || { part_number: pn, description: offer.title || '', name_nl: '', name_de: '', category: '' };
      const classification = engine.classifyPart(pn, [{ part_number: pn, description: meta.description, category: meta.category, models: [] }]);
      const item = {
        item_id: offer.item_id,
        title: offer.title,
        item_detail: detail.item,
        marketplace: offer.marketplace,
        affiliate_url: offer.affiliate_url || offer.url,
        itemAffiliateWebUrl: offer.affiliate_url || offer.url,
        price: offer.price != null ? { value: offer.price, currency: offer.currency } : undefined,
        seller: { username: offer.seller_name },
        ships_to_nl: offer.shipping_status === 'SHIPS_TO_NL_CONFIRMED',
        shipping_status: offer.shipping_status
      };
      const verdict = engine.evaluateOffer(item, pn, classification);
      strategies.EVIDENCE_RECOVERY.evaluated += 1;
      if (verdict.decision === 'ACCEPT' && !partBoughtNow(pn)) {
        acceptOffer('EVIDENCE_RECOVERY', verdict, pn, item, offer.marketplace);
        callsSinceActivation = 0;
      } else if (verdict.decision === 'ACCEPT') {
        acceptOffer('EVIDENCE_RECOVERY', verdict, pn, item, offer.marketplace);
      } else {
        strategies.EVIDENCE_RECOVERY[verdict.decision === 'REVIEW' ? 'review' : 'reject'] += 1;
      }
    }
    await publishCheckpoint();
  }

  const storeAfter = loadEbayStoreSummary(storePath);
  const activePartsAfter = storeAfter.activeParts instanceof Set ? storeAfter.activeParts : new Set();
  const newFirstLinks = [...activePartsAfter].filter(pn => !activePartsBefore.has(pn));

  const totals = {
    calls: calls.total,
    new_first_links: newFirstLinks.length,
    calls_per_first_link: newFirstLinks.length ? Number((calls.total / newFirstLinks.length).toFixed(2)) : null
  };

  for (const metric of Object.values(strategies)) finalizeMetrics(metric);
  for (const metric of Object.values(variantStats)) finalizeMetrics(metric);

  const payload = {
    schema_version: 'wave8c-activation-run-v1',
    batch_id: batchId,
    generated_at: new Date().toISOString(),
    production_snapshot: {
      generated_at: buyable.generatedAt,
      buyable_parts: buyable.unique_parts_count,
      ebay_active_parts: buyable.ebay_active_parts_count
    },
    quota_before: quota.search_quota,
    budget: { max_calls: maxCalls, usable_calls: usable, safety_margin: safetyMargin, used: calls.total },
    stopped: calls.suspend_reason,
    totals,
    strategies,
    variants: variantStats,
    model_sweeps: modelTargets.map(t => ({ model_id: t.model_id, model_name: t.model_name, missing_parts: t.missing_parts })),
    accepted_parts: [...acceptedParts],
    needs_evidence_saved: reviewKeys.size,
    new_first_link_parts: newFirstLinks,
    store: { active: storeAfter.active, nl: storeAfter.nl, de: storeAfter.de }
  };

  const file = path.join(OUT, `run_${batchId}_${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify({ ...payload, file: path.relative(ROOT, file) }, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message);
  process.exit(1);
});
