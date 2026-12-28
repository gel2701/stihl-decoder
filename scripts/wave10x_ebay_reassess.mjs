#!/usr/bin/env node
/**
 * Wave 10X — offline reassessment of the 97 Wave 10V checkpoints that Wave 10W
 * audited (24 REVIEW, 47 NO_LISTING_FOUND, 26 REJECT), without any API call.
 *
 * - Re-evaluates every stored candidate with the current approved matcher.
 * - Records interpretation errors separately from proven mismatches.
 * - Prepares the bounded alternative-query target list for the 47
 *   NO_LISTING_FOUND parts so the live acquisition can test them separately.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import {
  buildProductIdentityIndex,
  lookupIdentity,
  verifiedReplacementRows
} from '../src/affiliate/ProductIdentityIndex.js';

const outDir = path.join(projectRoot, 'output/wave10x/ebay');
fs.mkdirSync(outDir, { recursive: true });
const readJson = (filePath, fallback = null) => {
  try { return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback; } catch { return fallback; }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/\D/g, '');
const uniq = list => [...new Set(list)];

const snapshot = readJson(path.join(projectRoot, 'output/wave10x/prod/buyable_before.json'));
if (!snapshot) throw new Error('Missing Wave 10X buyable snapshot');
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm));

const catalogDoc = readJson(path.join(projectRoot, 'data/parts_catalog.json'), { parts: [] });
const catalogParts = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogByPart = new Map(catalogParts.map(part => [norm(part.part_number), part]));

const maintenance = readJson(path.join(projectRoot, 'data/maintenance_commerce.json'), { models: {} });
const manualEvidenceByPart = new Map();
for (const model of Object.values(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const part of item.parts || []) {
      const pn = norm(part.part_number);
      if (pn.length !== 11 || !model.model_name || !item.manual?.document_id || item.manual.page == null) continue;
      if (!manualEvidenceByPart.has(pn)) manualEvidenceByPart.set(pn, []);
      const entry = {
        model: model.model_name,
        document_id: item.manual.document_id,
        revision: item.manual.revision || null,
        page: item.manual.page,
        url: item.manual.page_url || null,
        basis: part.match_basis || null
      };
      if (!manualEvidenceByPart.get(pn).some(row => row.model === entry.model && row.document_id === entry.document_id && row.page === entry.page)) {
        manualEvidenceByPart.get(pn).push(entry);
      }
    }
  }
}

const supersessionsDoc = readJson(path.join(projectRoot, 'data/parts_supersessions.json'), { relations: [] });
const supersessions = Array.isArray(supersessionsDoc.relations) ? supersessionsDoc.relations : [];
const offerStore = readJson(path.join(projectRoot, 'data/affiliate/ebay_offers.json'), { offers: [] });
const offers = Array.isArray(offerStore.offers) ? offerStore.offers : Object.values(offerStore.offers || {});
const activeOffers = offers.filter(offer => offer && offer.status === 'ACTIVE');
const identityIndex = buildProductIdentityIndex({ catalogParts, storeOffers: activeOffers, supersessions });
const registry = readJson(path.join(projectRoot, 'data/affiliate/ebay_evidence_registry.json'), { items: {} });
const registryItems = registry.items && typeof registry.items === 'object' ? registry.items : {};
const gsc = readJson(path.join(projectRoot, 'output/phase119/gsc_priority.json'), { candidates: [] });
const gscRank = new Map((gsc.candidates || []).map((row, index) => [norm(row.part_number || row.part), row.rank ?? index + 1]));

const engine = new EbayHighVolumeEngine({
  apiClient: {},
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  enrich: false
});

function modelsFor(part) {
  const pn = norm(part);
  try {
    const summary = PartCatalogResolver.getPartCompatibilitySummary(pn);
    return uniq((summary?.compatible_models || []).map(model => model?.model_name).filter(Boolean).map(String));
  } catch { return []; }
}

function knownPartFor(part, doc = {}) {
  const pn = norm(part);
  const catalogPart = catalogByPart.get(pn);
  const manual = manualEvidenceByPart.get(pn) || [];
  return {
    part_number: pn,
    description: doc.catalog_name || catalogPart?.part_name || catalogPart?.part_name_de || '',
    category: catalogPart?.category || '',
    models: uniq([...modelsFor(pn), ...(Array.isArray(doc.models) ? doc.models : []).map(String)]),
    official_manual_models: manual.map(entry => entry.model),
    official_manual_evidence: manual
  };
}

function candidateToItem(part, candidate) {
  const detail = registryItems[candidate.item_id] || null;
  const marketplace = candidate.marketplace || candidate.marketplaceId || detail?.marketplace || null;
  const facts = lookupIdentity(identityIndex, part);
  const title = detail?.title || candidate.title || '';
  const mpn = (detail && detail.mpn) || candidate.mpn || '';
  const gtin = (detail && detail.gtin) || candidate.gtin || null;
  const affiliateUrl = candidate.affiliate_url || candidate.itemAffiliateWebUrl || detail?.affiliate_url || '';
  const priceValue = detail?.price ?? candidate.price ?? candidate.item_price ?? null;
  const currency = detail?.currency || candidate.currency || 'EUR';
  const evNl = candidate.shipping_nl_evidence || candidate.shipping_evidence || null;
  const evDe = candidate.shipping_de_evidence || candidate.shipping_evidence_de || null;
  return {
    item: {
      ...candidate,
      ...(detail || {}),
      itemId: candidate.item_id,
      item_id: candidate.item_id,
      part_number: part,
      marketplace,
      marketplaceId: marketplace,
      title,
      mpn,
      gtin,
      aspects: Array.isArray(detail?.aspects) ? detail.aspects : (Array.isArray(candidate.aspects) ? candidate.aspects : []),
      shipping_options: Array.isArray(detail?.shipping_options) ? detail.shipping_options : (Array.isArray(candidate.shipping_options) ? candidate.shipping_options : []),
      price: priceValue == null ? candidate.price : { value: priceValue, currency },
      item_price: priceValue ?? candidate.item_price ?? candidate.price,
      currency,
      affiliate_url: affiliateUrl,
      itemAffiliateWebUrl: affiliateUrl,
      delivery_country: candidate.delivery_country || (marketplace === 'EBAY_NL' ? 'NL' : marketplace === 'EBAY_DE' ? 'DE' : null),
      shipping_cost_nl: detail?.shipping_cost_nl ?? candidate.shipping_cost_nl ?? candidate.shipping_cost ?? null,
      shipping_cost_de: detail?.shipping_cost_de ?? candidate.shipping_cost_de ?? null,
      verified_replacements: verifiedReplacementRows(facts.replacements, part)
    },
    options: {
      evaluateBothMarkets: true,
      ...(evNl?.browse_delivery ? { browseDeliveryEvidenceNl: evNl.browse_delivery } : {}),
      ...(evDe?.browse_delivery ? { browseDeliveryEvidenceDe: evDe.browse_delivery } : {})
    }
  };
}

const checkpointDir = path.join(projectRoot, 'output/wave10v/ebay/live_checkpoints');
const files = fs.existsSync(checkpointDir)
  ? fs.readdirSync(checkpointDir).filter(name => /^\d{11}\.json$/.test(name)).sort()
  : [];
const decisionCounts = {};
const reasonCounts = {};
const reassessment = {
  schema_version: 'wave10x-ebay-reassessment-v1',
  generated_at: new Date().toISOString(),
  source: 'output/wave10v/ebay/live_checkpoints',
  checkpoints_scanned: 0,
  candidates_scanned: 0,
  decision_counts: decisionCounts,
  recovery: {
    new_offers: [],
    new_unique_parts: [],
    recovered_parts: []
  },
  review: {
    scanned_candidates: 0,
    still_needs_evidence: 0,
    recovered_active: 0,
    reason_counts: {}
  },
  reject: {
    scanned_candidates: 0,
    still_rejected: 0,
    reinterpreted_needs_evidence: 0,
    recovered_active: 0,
    reason_counts: {},
    interpretation_check: []
  },
  no_listing_found: {
    parts: [],
    alternative_strategy: 'local2 exact compact query first, dashed fallback only when the compact pass is not ACCEPT; max 4 search calls per part'
  },
  wave10w_recheck: null
};

function reasonList(candidate) {
  return Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [];
}
function bump(map, key) { map[key] = (map[key] || 0) + 1; }

const recoveryKeys = new Set();
const recoveryParts = new Set();
function recoverOffer(part, verdict, candidate) {
  if (buyable.has(part) || !verdict?.offer?.item_id || !verdict.offer.affiliate_url) return false;
  const marketplace = String(verdict.offer.marketplace || verdict.offer.marketplaceId || candidate.marketplace || '').toUpperCase();
  const key = `${part}|${marketplace}|${verdict.offer.item_id}`;
  if (recoveryKeys.has(key)) return false;
  recoveryKeys.add(key);
  recoveryParts.add(part);
  reassessment.recovery.new_offers.push({
    ...verdict.offer,
    part_number: part,
    marketplace,
    marketplace_id: marketplace,
    marketplaceId: marketplace,
    status: 'ACTIVE',
    decision: 'ACCEPT',
    source: 'WAVE10X_OFFLINE_RECOVERY',
    wave10x_origin: 'wave10v_reassessment',
    match_type: verdict.match_type,
    match_basis: verdict.match_basis || null
  });
  return true;
}

for (const file of files) {
  const doc = readJson(path.join(checkpointDir, file));
  if (!doc) continue;
  const part = norm(doc.part_number || file.slice(0, 11));
  const decision = doc.decision || (doc.complete ? 'UNKNOWN' : 'UNFINISHED');
  bump(decisionCounts, decision);
  reassessment.checkpoints_scanned += 1;
  if (buyable.has(part)) continue;
  const catalogPart = catalogByPart.get(part);
  const knownPart = knownPartFor(part, doc);
  const classification = engine.classifyPart(part, [knownPart]);
  const bucketMap = [
    ['review', 'review'],
    ['rejected', 'reject']
  ];

  if (decision === 'NO_LISTING_FOUND') {
    reassessment.no_listing_found.parts.push({
      part_number: part,
      part_name: doc.catalog_name || catalogPart?.part_name || catalogPart?.part_name_normalized || '',
      models: knownPart.models.slice(0, 8),
      gsc_priority_rank: gscRank.get(part) || null,
      previous_checkpoint: path.relative(projectRoot, path.join(checkpointDir, file))
    });
  }

  for (const [bucket, section] of bucketMap) {
    for (const candidate of (doc.candidates?.[bucket] || [])) {
      reassessment.candidates_scanned += 1;
      reassessment[section].scanned_candidates += 1;
      const oldReasons = reasonList(candidate);
      for (const reason of oldReasons) bump(reassessment[section].reason_counts, reason);
      const { item, options } = candidateToItem(part, candidate);
      const verdict = engine.evaluateOffer(item, part, classification, options);
      const recovered = verdict.decision === 'ACCEPT' && recoverOffer(part, verdict, candidate);
      if (verdict.decision === 'ACCEPT') {
        reassessment[section].recovered_active += 1;
      } else if (bucket === 'review') {
        reassessment[section].still_needs_evidence += 1;
      } else if (verdict.decision === 'NEEDS_EVIDENCE') {
        reassessment[section].reinterpreted_needs_evidence += 1;
        reassessment[section].interpretation_check.push({
          part_number: part,
          item_id: candidate.item_id,
          marketplace: candidate.marketplace,
          old_reasons: oldReasons,
          new_decision: verdict.decision,
          new_reason_codes: verdict.reason_codes,
          recovered
        });
      } else {
        reassessment[section].still_rejected += 1;
        if (oldReasons.some(reason => ['PART_NUMBER_MISMATCH', 'CONFLICTING_MPN', 'CONFLICTING_TITLE_PART_NUMBER', 'CONTRADICTORY_MATCH'].includes(reason)) === false) {
          reassessment[section].interpretation_check.push({
            part_number: part,
            item_id: candidate.item_id,
            marketplace: candidate.marketplace,
            old_reasons: oldReasons,
            new_decision: verdict.decision,
            new_reason_codes: verdict.reason_codes,
            recovered
          });
        }
      }
    }
  }
}

reassessment.recovery.new_unique_parts = [...recoveryParts].sort();
reassessment.recovery.recovered_parts = [...new Set(reassessment.recovery.new_offers.map(offer => offer.part_number))].sort();

// Recheck the 18 Wave 10W live/kit checkpoints too, offline only, so any
// remaining open REVIEW/NO_LISTING result from Wave 10W is captured.
const wave10wDirs = [
  path.join(projectRoot, 'output/wave10w/ebay/live_checkpoints'),
  path.join(projectRoot, 'output/wave10w/ebay/kit_recovery_checkpoints')
];
const wave10wFiles = wave10wDirs.flatMap(dir => fs.existsSync(dir)
  ? fs.readdirSync(dir).filter(name => /^\d{11}\.json$/.test(name)).map(name => path.join(dir, name))
  : []);
let wave10wScanned = 0;
let wave10wCandidates = 0;
let wave10wRecovered = 0;
for (const file of wave10wFiles) {
  const doc = readJson(file);
  if (!doc) continue;
  const part = norm(doc.part_number || path.basename(file).slice(0, 11));
  if (buyable.has(part)) continue;
  wave10wScanned += 1;
  const knownPart = knownPartFor(part, doc);
  const classification = engine.classifyPart(part, [knownPart]);
  for (const bucket of ['active', 'review', 'rejected']) {
    for (const candidate of (doc.candidates?.[bucket] || [])) {
      wave10wCandidates += 1;
      const { item, options } = candidateToItem(part, candidate);
      const verdict = engine.evaluateOffer(item, part, classification, options);
      if (verdict.decision === 'ACCEPT' && recoverOffer(part, verdict, candidate)) wave10wRecovered += 1;
    }
  }
}
reassessment.wave10w_recheck = {
  checkpoints_scanned: wave10wScanned,
  candidates_scanned: wave10wCandidates,
  recovered_offers: wave10wRecovered
};
reassessment.recovery.new_unique_parts = [...recoveryParts].sort();
reassessment.recovery.recovered_parts = [...new Set(reassessment.recovery.new_offers.map(offer => offer.part_number))].sort();

const plan = {
  schema_version: 'wave10x-no-listing-alternatives-v1',
  generated_at: new Date().toISOString(),
  policy: reassessment.no_listing_found.alternative_strategy,
  parts: reassessment.no_listing_found.parts.sort((a, b) => (a.gsc_priority_rank || 9999) - (b.gsc_priority_rank || 9999) || a.part_number.localeCompare(b.part_number))
};
writeJson(path.join(outDir, 'reassessment.json'), reassessment);
writeJson(path.join(outDir, 'no_listing_targets.json'), plan);
if (reassessment.recovery.new_offers.length > 0) {
  writeJson(path.join(outDir, 'offline_recovery.json'), reassessment.recovery);
}
console.log(JSON.stringify({
  checkpoints: reassessment.checkpoints_scanned,
  decisions: reassessment.decision_counts,
  candidates: reassessment.candidates_scanned,
  recovered_offers: reassessment.recovery.new_offers.length,
  recovered_parts: reassessment.recovery.new_unique_parts,
  review: { scanned: reassessment.review.scanned_candidates, recovered: reassessment.review.recovered_active, still_review: reassessment.review.still_needs_evidence },
  reject: { scanned: reassessment.reject.scanned_candidates, recovered: reassessment.reject.recovered_active, reinterpreted_needs_evidence: reassessment.reject.reinterpreted_needs_evidence, still_rejected: reassessment.reject.still_rejected },
  no_listing_parts: reassessment.no_listing_found.parts.length,
  wave10w_recheck: reassessment.wave10w_recheck
}, null, 2));
