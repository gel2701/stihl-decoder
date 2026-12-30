#!/usr/bin/env node
/**
 * Wave 10Z — offline reassessment of all paid checkpoints for zero-buy parts.
 *
 * No eBay API call is made. For every zero-buy part in the production snapshot
 * the latest stored checkpoint is re-evaluated with the current approved
 * matcher and the stored evidence registry (getItem details collected by
 * earlier waves). Only candidates that pass the unchanged acceptance rules are
 * reported as recoverable offers.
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
import { extractPartNumbers } from '../src/affiliate/OfferEvidenceMatcher.js';

const outDir = path.join(projectRoot, 'output/wave10z/ebay');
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

const snapshot = readJson(path.join(projectRoot, 'output/wave10z/prod/buyable_before.json'));
if (!snapshot) throw new Error('Missing Wave 10Z production snapshot');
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
const successorMap = new Map();
for (const relation of supersessions) {
  if (relation?.provenance_status !== 'PROVENANCE_RECONFIRMED' || relation?.public_active !== true) continue;
  const from = norm(relation.from_part);
  const to = norm(relation.to_part);
  if (from.length !== 11 || to.length !== 11 || from === to) continue;
  if (!successorMap.has(from)) successorMap.set(from, new Set());
  successorMap.get(from).add(to);
}

const offerStore = readJson(path.join(projectRoot, 'data/affiliate/ebay_offers.json'), { offers: [] });
const offers = Array.isArray(offerStore.offers) ? offerStore.offers : Object.values(offerStore.offers || {});
const activeOffers = offers.filter(offer => offer && offer.status === 'ACTIVE');
const identityIndex = buildProductIdentityIndex({ catalogParts, storeOffers: activeOffers, supersessions });
const registry = readJson(path.join(projectRoot, 'data/affiliate/ebay_evidence_registry.json'), { items: {} });
const registryItems = registry.items && typeof registry.items === 'object' ? registry.items : {};

const engine = new EbayHighVolumeEngine({
  apiClient: {},
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  enrich: false
});

// Latest checkpoint per zero-buy part across all earlier waves (never wave10z).
const latestByPart = new Map();
function walk(dir, depth) {
  if (depth > 7) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'wave10z') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(full, depth + 1); continue; }
    if (!/^\d{11}\.json$/.test(entry.name)) continue;
    const pn = entry.name.slice(0, 11);
    if (buyable.has(pn)) continue;
    const mtime = fs.statSync(full).mtimeMs;
    const prev = latestByPart.get(pn);
    if (!prev || mtime > prev.mtime) latestByPart.set(pn, { file: full, mtime });
  }
}
walk(path.join(projectRoot, 'output'), 0);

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

function isAllowedReplacement(part, offer) {
  if (offer.match_type !== 'VERIFIED_REPLACEMENT') return true;
  const allowed = successorMap.get(part) || new Set();
  const referenced = new Set([...extractPartNumbers(offer.mpn || ''), ...extractPartNumbers(offer.title || '')]);
  return [...allowed].some(number => referenced.has(number));
}

const decisionCounts = {};
const bucketCounts = { active: 0, review: 0, rejected: 0 };
const gapRecovered = [];
const rejectedRecovered = [];
const offerKeys = new Set();
const recoveredParts = new Set();
const recoveredOffers = [];
const rejectionReasonCounts = {};
const reviewReasonCounts = {};

function recover(part, verdict, candidate, bucket) {
  if (!verdict?.offer?.item_id || !verdict.offer.affiliate_url) return false;
  const offer = {
    ...verdict.offer,
    part_number: part,
    marketplace: String(verdict.offer.marketplace || verdict.offer.marketplaceId || candidate.marketplace || '').toUpperCase(),
    status: 'ACTIVE',
    decision: 'ACCEPT',
    source: 'WAVE10Z_OFFLINE_RECOVERY',
    wave10z_origin_bucket: bucket
  };
  offer.marketplace_id = offer.marketplace;
  offer.marketplaceId = offer.marketplace;
  if (!isAllowedReplacement(part, offer)) return false;
  const key = `${part}|${offer.marketplace}|${offer.item_id}`;
  if (offerKeys.has(key)) return false;
  offerKeys.add(key);
  recoveredParts.add(part);
  recoveredOffers.push(offer);
  return true;
}

for (const [part, info] of latestByPart) {
  const doc = readJson(info.file);
  if (!doc) continue;
  const decision = doc.decision || (doc.complete ? 'UNKNOWN' : 'UNFINISHED');
  decisionCounts[decision] = (decisionCounts[decision] || 0) + 1;
  const knownPart = knownPartFor(part, doc);
  const classification = engine.classifyPart(part, [knownPart]);
  for (const bucket of ['active', 'review', 'rejected']) {
    for (const candidate of (doc.candidates?.[bucket] || [])) {
      bucketCounts[bucket] += 1;
      const { item, options } = candidateToItem(part, candidate);
      const verdict = engine.evaluateOffer(item, part, classification, options);
      if (verdict.decision === 'ACCEPT') {
        const recovered = recover(part, verdict, candidate, bucket);
        if (recovered) {
          const row = {
            part_number: part,
            item_id: candidate.item_id,
            marketplace: verdict.offer.marketplace || verdict.offer.marketplaceId || candidate.marketplace || null,
            checkpoint: path.relative(projectRoot, info.file),
            previous_decision: decision,
            origin_bucket: bucket,
            match_type: verdict.match_type,
            title: item.title || '',
            had_registry_detail: Boolean(registryItems[candidate.item_id])
          };
          if (bucket === 'review') gapRecovered.push(row);
          else if (bucket === 'rejected') rejectedRecovered.push(row);
        }
      } else if (bucket === 'review') {
        const reasons = (verdict.reason_codes || []).join(',') || 'UNKNOWN';
        reviewReasonCounts[reasons] = (reviewReasonCounts[reasons] || 0) + 1;
      } else if (bucket === 'rejected') {
        const reasons = (verdict.reason_codes || []).join(',') || 'UNKNOWN';
        rejectionReasonCounts[reasons] = (rejectionReasonCounts[reasons] || 0) + 1;
      }
    }
  }
}

const result = {
  schema_version: 'wave10z-offline-reassessment-v1',
  generated_at: new Date().toISOString(),
  production_snapshot: { generated_at: snapshot.generatedAt || null, buyable_parts: buyable.size },
  api_calls: 0,
  zero_buy_checkpoints_inspected: latestByPart.size,
  checkpoint_decisions: decisionCounts,
  candidate_buckets: bucketCounts,
  recovered_offers: recoveredOffers,
  recovered_unique_parts: [...recoveredParts].sort(),
  recovered_from_review: gapRecovered,
  recovered_from_rejected: rejectedRecovered,
  remaining_review_reason_counts: reviewReasonCounts,
  remaining_rejected_reason_counts: rejectionReasonCounts
};
writeJson(path.join(outDir, 'offline_reassessment.json'), result);
console.log(JSON.stringify({
  inspected: result.zero_buy_checkpoints_inspected,
  buckets: bucketCounts,
  recovered_offers: recoveredOffers.length,
  recovered_unique_parts: result.recovered_unique_parts.length,
  recovered_from_review: gapRecovered.length,
  recovered_from_rejected: rejectedRecovered.length,
  review_reasons: reviewReasonCounts,
  parts: result.recovered_unique_parts
}, null, 2));
