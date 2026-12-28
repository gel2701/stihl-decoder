#!/usr/bin/env node
/**
 * Wave 10W — eBay matching forensics and offline recovery.
 *
 * No eBay API calls. Reads the stored checkpoints, evidence registry, offer
 * archive, catalog fitments, maintenance evidence and proven supersessions,
 * then re-runs the existing matching engine over the stored candidates.
 *
 * Outputs:
 *  - output/wave10w/ebay/forensics.json
 *  - output/wave10w/ebay/offline_recovery.json
 *  - output/wave10w/ebay/run_store_offline_recovery.json
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import {
  containsPartNumber,
  isOfficialPackListing
} from '../src/affiliate/OfferEvidenceMatcher.js';
import {
  buildProductIdentityIndex,
  lookupIdentity,
  verifiedReplacementRows
} from '../src/affiliate/ProductIdentityIndex.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
if (!process.env.EBAY_EPN_CAMPAIGN_ID) process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;

const outDir = path.join(projectRoot, 'output/wave10w/ebay');
fs.mkdirSync(outDir, { recursive: true });

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/\D/g, '');
const formatted = part => `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;
const uniq = list => [...new Set(list)];
const successorRowsForTarget = (facts, partNumber) => verifiedReplacementRows(
  (facts?.replacements || []).filter(row => row && row.direction === 'SUPERSEDED_BY'),
  partNumber
);

const snapshot = readJson(path.join(projectRoot, 'output/wave10w/prod/buyable_before.json'), null);
if (!snapshot) throw new Error('Missing production buyable snapshot output/wave10w/prod/buyable_before.json');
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
const activeSupersessions = supersessions.filter(relation => relation?.provenance_status === 'PROVENANCE_RECONFIRMED' && relation?.public_active === true);

const offerStore = readJson(path.join(projectRoot, 'data/affiliate/ebay_offers.json'), { offers: [] });
const offers = Array.isArray(offerStore.offers) ? offerStore.offers : Object.values(offerStore.offers || {});
const importReceipt = readJson(path.join(outDir, 'ebay_import_receipt.json'), { imported: [] });
const wave10wImportedKeys = new Set((importReceipt.imported || []).map(row => (
  `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`
)));
const isWave10wOffer = offer => Boolean(offer) && (
  String(offer.source || '').startsWith('WAVE10W')
  || Boolean(offer.wave10w_import_source)
  || Boolean(offer.wave10w_origin)
  || Boolean(offer.wave10w_stage)
  || wave10wImportedKeys.has(`${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`)
);
const activeOffers = offers.filter(offer => offer && offer.status === 'ACTIVE' && !isWave10wOffer(offer));
const activeOffersByPart = new Map();
const activeKeySet = new Set();
for (const offer of activeOffers) {
  const pn = norm(offer.part_number);
  if (!activeOffersByPart.has(pn)) activeOffersByPart.set(pn, []);
  activeOffersByPart.get(pn).push(offer);
  activeKeySet.add(`${pn}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`);
}

const registry = readJson(path.join(projectRoot, 'data/affiliate/ebay_evidence_registry.json'), { items: {} });
const registryItems = registry.items && typeof registry.items === 'object' ? registry.items : {};

const identityIndex = buildProductIdentityIndex({
  catalogParts,
  storeOffers: activeOffers,
  supersessions
});

const modelsCache = new Map();
function modelsFor(part, extra = []) {
  const pn = norm(part);
  let base = modelsCache.get(pn);
  if (!base) {
    base = [];
    try {
      const summary = PartCatalogResolver.getPartCompatibilitySummary(pn);
      for (const model of (summary?.compatible_models || [])) {
        if (model?.model_name) base.push(String(model.model_name));
      }
    } catch { /* catalog resolver is optional for forensics */ }
    modelsCache.set(pn, base);
  }
  return uniq([...base, ...(Array.isArray(extra) ? extra : [])].map(String).filter(Boolean));
}

function knownPartFor(part, description = '', extraModels = []) {
  const pn = norm(part);
  const catalogPart = catalogByPart.get(pn);
  const manual = manualEvidenceByPart.get(pn) || [];
  return {
    part_number: pn,
    description: description || catalogPart?.part_name || catalogPart?.part_name_de || '',
    category: catalogPart?.category || '',
    models: modelsFor(pn, extraModels),
    official_manual_models: manual.map(entry => entry.model),
    official_manual_evidence: manual
  };
}

const engine = new EbayHighVolumeEngine({
  apiClient: {},
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  enrich: false
});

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
    },
    has_detail: Boolean(detail)
  };
}

// ---------------------------------------------------------------------------
// 1. Wave 10V forensics (the 97 live checkpoints, no API calls).
// ---------------------------------------------------------------------------
const wave10vDir = path.join(projectRoot, 'output/wave10v/ebay/live_checkpoints');
const wave10vFiles = fs.existsSync(wave10vDir)
  ? fs.readdirSync(wave10vDir).filter(name => /^\d{11}\.json$/.test(name)).sort()
  : [];
const wave10vDocs = wave10vFiles.map(name => ({
  file: path.join(wave10vDir, name),
  doc: readJson(path.join(wave10vDir, name))
})).filter(entry => entry.doc);

const waveCategories = {
  no_search_results: [],
  exact_part_number_results: [],
  proven_wrong_matches: [],
  missing_compatibility_information: [],
  missing_shipping_evidence: [],
  incorrect_product_type_classification: [],
  wrongly_blocked_official_kits_and_multipacks: [],
  supersessions_and_replacement_numbers: [],
  technical_source_errors: []
};
const waveDecisionCounts = {};
const waveCandidateTotals = { active: 0, review: 0, rejected: 0 };
const waveSupersessionPartSet = new Set(activeSupersessions.flatMap(rel => [norm(rel.from_part), norm(rel.to_part)]));

for (const { doc } of wave10vDocs) {
  const part = norm(doc.part_number);
  const decision = doc.decision || (doc.complete ? 'UNKNOWN' : 'UNFINISHED');
  waveDecisionCounts[decision] = (waveDecisionCounts[decision] || 0) + 1;
  if (decision === 'NO_LISTING_FOUND') waveCategories.no_search_results.push({ part_number: part, decision });
  const candidateLists = { active: doc.candidates?.active || [], review: doc.candidates?.review || [], rejected: doc.candidates?.rejected || [] };
  for (const [bucket, list] of Object.entries(candidateLists)) {
    waveCandidateTotals[bucket] += list.length;
  }
  const catalogName = doc.catalog_name || catalogByPart.get(part)?.part_name || '';
  const errors = [
    ...(Array.isArray(doc.errors) ? doc.errors : []),
    ...Object.values(doc.marketplaces || {}).flatMap(state => Array.isArray(state?.errors) ? state.errors : [])
  ];
  if (errors.length > 0) {
    waveCategories.technical_source_errors.push({ part_number: part, stage: 'checkpoint', errors: uniq(errors).slice(0, 10) });
  }
  if (waveSupersessionPartSet.has(part)) {
    const facts = lookupIdentity(identityIndex, part);
    waveCategories.supersessions_and_replacement_numbers.push({
      part_number: part,
      replacement_numbers: (facts.replacements || []).map(row => row.number),
      stored_active_offers_for_target: (doc.candidates?.active || []).length
    });
  }
  for (const candidate of candidateLists.review) {
    const gaps = Array.isArray(candidate.evidence_gaps) ? candidate.evidence_gaps : [];
    const reasons = Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [];
    if (gaps.includes('MODEL_COMPATIBILITY_CORROBORATION')) {
      waveCategories.missing_compatibility_information.push({
        part_number: part, item_id: candidate.item_id, marketplace: candidate.marketplace,
        gaps, has_registry_detail: Boolean(registryItems[candidate.item_id])
      });
    }
    if (gaps.some(gap => gap === 'SHIPPING_TO_NL' || gap === 'SHIPPING_TO_DE')) {
      waveCategories.missing_shipping_evidence.push({
        part_number: part, item_id: candidate.item_id, marketplace: candidate.marketplace,
        gaps: gaps.filter(gap => gap === 'SHIPPING_TO_NL' || gap === 'SHIPPING_TO_DE')
      });
    }
    if (reasons.includes('DE_AFFILIATE_URL_UNAVAILABLE')) {
      waveCategories.technical_source_errors.push({
        part_number: part, item_id: candidate.item_id, stage: 'affiliate_url',
        reason: 'DE_AFFILIATE_URL_UNAVAILABLE'
      });
    }
  }
  for (const candidate of [...candidateLists.review, ...candidateLists.rejected]) {
    const title = String(candidate.title || '');
    const mpn = String(candidate.mpn || '');
    if (containsPartNumber(title, part) || containsPartNumber(mpn, part)) {
      waveCategories.exact_part_number_results.push({
        part_number: part, item_id: candidate.item_id, marketplace: candidate.marketplace,
        decision: candidate.decision, match_type: candidate.match_type || null
      });
    }
    const reasons = Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [];
    if (reasons.some(reason => [
      'PART_NUMBER_MISMATCH', 'CONFLICTING_TITLE_PART_NUMBER', 'CONFLICTING_MPN', 'CONTRADICTORY_MATCH'
    ].includes(reason))) {
      waveCategories.proven_wrong_matches.push({
        part_number: part, item_id: candidate.item_id, marketplace: candidate.marketplace,
        reasons: reasons.filter(reason => [
          'PART_NUMBER_MISMATCH', 'CONFLICTING_TITLE_PART_NUMBER', 'CONFLICTING_MPN', 'CONTRADICTORY_MATCH'
        ].includes(reason)),
        title: title.slice(0, 140)
      });
    }
    if (reasons.includes('PRODUCT_TYPE_CONFLICT')) {
      waveCategories.incorrect_product_type_classification.push({
        part_number: part, item_id: candidate.item_id, title: title.slice(0, 140)
      });
    }
    if (reasons.includes('BUNDLE_OR_KIT') && isOfficialPackListing(title, catalogName)) {
      waveCategories.wrongly_blocked_official_kits_and_multipacks.push({
        part_number: part, item_id: candidate.item_id, marketplace: candidate.marketplace,
        title: title.slice(0, 140), catalog_name: catalogName
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Offline reassessment and supersession recovery (no API calls).
// ---------------------------------------------------------------------------
function findLatestCheckpoints(rootDir, allowedParts) {
  const found = new Map();
  const walk = (dir, depth) => {
    if (depth > 6) return;
    // Wave 10W live results are not inputs to the offline recovery pass.
    if (path.resolve(dir).startsWith(path.resolve(outDir))) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!/^\d{11}\.json$/.test(entry.name)) continue;
      const part = entry.name.slice(0, 11);
      if (allowedParts && !allowedParts.has(part)) continue;
      const stat = fs.statSync(full);
      const existing = found.get(part);
      if (!existing || stat.mtimeMs > existing.mtime) found.set(part, { file: full, mtime: stat.mtimeMs });
    }
  };
  walk(rootDir, 0);
  return found;
}

const allZeroBuyParts = new Set([...buyable].length ? [] : []);
// Zero-buy parts mentioned by any stored checkpoint (plus workstock queues below).
for (const part of catalogByPart.keys()) {
  if (!buyable.has(part)) allZeroBuyParts.add(part);
}
const latestCheckpoints = findLatestCheckpoints(path.join(projectRoot, 'output'), allZeroBuyParts);

const recoveryOffers = new Map();
const newParts = new Set();
const reassessment = {
  scanned_checkpoints: 0,
  scanned_candidates: 0,
  active_from_review_or_reject: [],
  active_from_existing_candidate: [],
  identity_unlocked_needs_evidence: [],
  bundle_fix_needs_evidence: [],
  supersession_offers: [],
  errors: []
};

function addRecoveryOffer(part, offer, origin, extra = {}) {
  const pn = norm(part);
  if (buyable.has(pn) || !offer?.item_id || !offer?.affiliate_url) return false;
  const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
  const key = `${pn}|${marketplace}|${offer.item_id}`;
  if (recoveryOffers.has(key) || activeKeySet.has(key)) return false;
  // The same listing found on multiple marketplace/country targets is one
  // commercial offer for the part; never import it twice under two marketplaces.
  for (const existing of recoveryOffers.values()) {
    if (existing.part_number === pn && existing.item_id === offer.item_id) return false;
  }
  const record = {
    ...offer,
    part_number: pn,
    marketplace,
    marketplace_id: marketplace,
    marketplaceId: marketplace,
    status: 'ACTIVE',
    decision: 'ACCEPT',
    source: 'WAVE10W_OFFLINE_RECOVERY',
    checked_at: new Date().toISOString(),
    wave10w_origin: origin,
    ...extra
  };
  recoveryOffers.set(key, record);
  newParts.add(pn);
  return true;
}

for (const [part, entry] of latestCheckpoints.entries()) {
  if (buyable.has(part)) continue;
  const doc = readJson(entry.file);
  if (!doc || !doc.candidates) continue;
  reassessment.scanned_checkpoints += 1;
  const catalogPart = catalogByPart.get(part);
  const knownPart = knownPartFor(part, doc.catalog_name || catalogPart?.part_name || '', doc.models || []);
  const classification = engine.classifyPart(part, [knownPart]);
  for (const bucket of ['active', 'review', 'rejected']) {
    for (const candidate of (doc.candidates[bucket] || [])) {
      reassessment.scanned_candidates += 1;
      const { item, options, has_detail } = candidateToItem(part, candidate);
      const verdict = engine.evaluateOffer(item, part, classification, options);
      const row = {
        part_number: part,
        item_id: candidate.item_id,
        marketplace: candidate.marketplace,
        checkpoint: path.relative(projectRoot, entry.file),
        old_decision: candidate.decision || bucket,
        old_match_type: candidate.match_type || null,
        new_decision: verdict.decision,
        new_match_type: verdict.match_type,
        reason_codes: verdict.reason_codes,
        evidence_gaps: verdict.evidence_gaps,
        has_registry_detail: has_detail,
        title: String(item.title || '').slice(0, 140)
      };
      if (verdict.decision === 'ACCEPT' && verdict.offer) {
        const added = addRecoveryOffer(part, verdict.offer, `${bucket}_offline_reassessment`, {
          match_type: verdict.match_type,
          match_basis: verdict.match_basis,
          product_evidence: {
            match_type: verdict.match_type,
            corroboration: verdict.corroboration || [],
            contradictory_part_numbers: verdict.contradictory_part_numbers || []
          }
        });
        row.added_to_recovery = added;
        if (bucket === 'active') reassessment.active_from_existing_candidate.push(row);
        else reassessment.active_from_review_or_reject.push(row);
      } else {
        const oldReasons = Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [];
        if (bucket === 'rejected' && oldReasons.includes('BUNDLE_OR_KIT') && !verdict.reason_codes.includes('BUNDLE_OR_KIT')) {
          reassessment.bundle_fix_needs_evidence.push(row);
        }
        if (verdict.match_type !== (candidate.match_type || null)
          && ['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT'].includes(verdict.match_type)) {
          reassessment.identity_unlocked_needs_evidence.push(row);
        }
      }
    }
  }
}

// Proven supersessions: an existing ACTIVE offer for the successor can be
// offered on the zero-buy predecessor with the documented replacement note.
const supersessionZeroBuyEndpoints = [...new Set(activeSupersessions.flatMap(rel => [norm(rel.from_part), norm(rel.to_part)]))]
  .filter(part => part.length === 11 && !buyable.has(part));
for (const endpoint of supersessionZeroBuyEndpoints) {
  waveCategories.supersessions_and_replacement_numbers.push({
    part_number: endpoint,
    scope: 'all_zero_buy_supersession_endpoints',
    replacement_numbers: uniq(successorRowsForTarget(lookupIdentity(identityIndex, endpoint), endpoint).map(row => norm(row.replacement_part_number))).filter(n => n.length === 11),
    stored_active_offers_for_target: activeOffersByPart.get(endpoint)?.length || 0
  });
}
const supersessionRecoveryParts = uniq([...latestCheckpoints.keys(), ...supersessionZeroBuyEndpoints]);
for (const part of supersessionRecoveryParts) {
  if (buyable.has(part)) continue;
  const facts = lookupIdentity(identityIndex, part);
  const replacementNumbers = uniq(successorRowsForTarget(facts, part).map(row => norm(row.replacement_part_number))).filter(number => number.length === 11 && number !== part);
  if (replacementNumbers.length === 0) continue;
  const knownPart = knownPartFor(part);
  const classification = engine.classifyPart(part, [knownPart]);
  let picked = false;
  for (const replacementNumber of replacementNumbers) {
    if (picked) break;
    for (const offer of (activeOffersByPart.get(replacementNumber) || [])) {
      if (picked) break;
      const evNl = offer.shipping_nl_evidence || offer.shipping_evidence || null;
      const evDe = offer.shipping_de_evidence || offer.shipping_evidence_de || null;
      const item = {
        ...offer,
        part_number: part,
        verified_replacements: successorRowsForTarget(facts, part),
        target_part_number: part,
        search_part_number: replacementNumber
      };
      const verdict = engine.evaluateOffer(item, part, classification, {
        evaluateBothMarkets: true,
        ...(evNl?.browse_delivery ? { browseDeliveryEvidenceNl: evNl.browse_delivery } : {}),
        ...(evDe?.browse_delivery ? { browseDeliveryEvidenceDe: evDe.browse_delivery } : {})
      });
      if (verdict.decision !== 'ACCEPT' || !verdict.offer) continue;
      const added = addRecoveryOffer(part, verdict.offer, 'verified_supersession_existing_offer', {
        match_type: verdict.match_type,
        match_basis: verdict.match_basis,
        verified_replacements: successorRowsForTarget(facts, part),
        product_evidence: {
          match_type: verdict.match_type,
          corroboration: verdict.corroboration || [],
          contradictory_part_numbers: verdict.contradictory_part_numbers || []
        }
      });
      if (added) {
        reassessment.supersession_offers.push({
          part_number: part,
          replacement_part_number: replacementNumber,
          item_id: offer.item_id,
          marketplace: offer.marketplace,
          match_type: verdict.match_type,
          title: String(offer.title || '').slice(0, 140)
        });
        picked = true;
      }
    }
  }
}

const recoveryStorePath = path.join(outDir, 'run_store_offline_recovery.json');
fs.rmSync(recoveryStorePath, { force: true });
if (recoveryOffers.size > 0) {
  saveEbayOfferStoreStreaming(recoveryStorePath, [...recoveryOffers.values()], { campaignId: CAMPAIGN });
}

// ---------------------------------------------------------------------------
// 3. Procedure comparison with the successful earlier phases.
// ---------------------------------------------------------------------------
const phaseSummary = (phaseDir) => {
  const doc = readJson(path.join(projectRoot, 'output', phaseDir, 'ebay_acquisition.json'), null);
  if (!doc) return null;
  const parts = Array.isArray(doc.parts) ? doc.parts : [];
  const activeCandidates = parts.flatMap(row => Array.isArray(row.active_candidates) ? row.active_candidates : []);
  const matchTypes = {};
  for (const row of activeCandidates) {
    if (row.match_type) matchTypes[row.match_type] = (matchTypes[row.match_type] || 0) + 1;
  }
  return {
    source: `output/${phaseDir}/ebay_acquisition.json`,
    selected_count: doc.selected_count ?? null,
    completed_checkpoints: doc.completed_checkpoints ?? null,
    decision_counts: doc.decision_counts || {},
    active_offers_count: doc.active_offers_count ?? activeCandidates.length,
    review_candidates_count: doc.review_candidates_count ?? null,
    rejected_candidates_count: doc.rejected_candidates_count ?? null,
    max_enrichments_per_part: doc.max_enrichments_per_part ?? null,
    calls_this_invocation: doc.calls_this_invocation || null,
    active_match_types_from_parts: matchTypes
  };
};

const forensics = {
  schema_version: 'wave10w-ebay-forensics-v1',
  generated_at: new Date().toISOString(),
  production_snapshot: {
    generated_at: snapshot.generatedAt || null,
    commit: snapshot.commit || null,
    buyable_parts: buyable.size
  },
  wave10v_forensics: {
    checkpoints: wave10vDocs.length,
    decisions: waveDecisionCounts,
    candidate_totals: waveCandidateTotals,
    categories: Object.fromEntries(Object.entries(waveCategories).map(([key, rows]) => [key, { count: rows.length, rows: rows.slice(0, 200) }])),
    supersession_relations_active: activeSupersessions.length,
    zero_buy_supersession_endpoints: [...new Set(activeSupersessions.flatMap(rel => [norm(rel.from_part), norm(rel.to_part)]))].filter(part => !buyable.has(part))
  },
  offline_recovery: {
    store: recoveryOffers.size > 0 ? path.relative(projectRoot, recoveryStorePath) : null,
    scanned_checkpoints: reassessment.scanned_checkpoints,
    scanned_candidates: reassessment.scanned_candidates,
    accepted_offers: recoveryOffers.size,
    new_unique_parts: [...newParts].sort(),
    active_from_review_or_reject: reassessment.active_from_review_or_reject,
    active_from_existing_candidate: reassessment.active_from_existing_candidate,
    identity_unlocked_needs_evidence: reassessment.identity_unlocked_needs_evidence.slice(0, 200),
    bundle_fix_needs_evidence: reassessment.bundle_fix_needs_evidence.slice(0, 200),
    supersession_offers: reassessment.supersession_offers
  },
  supersessions: {
    total_relations: supersessions.length,
    active_reconfirmed: activeSupersessions.length,
    zero_buy_endpoints: [...new Set(activeSupersessions.flatMap(rel => [norm(rel.from_part), norm(rel.to_part)]))]
      .filter(part => !buyable.has(part))
      .map(part => {
        const relations = activeSupersessions.filter(rel => norm(rel.from_part) === part || norm(rel.to_part) === part);
        return {
          part_number: part,
          buyable: buyable.has(part),
          relations: relations.map(rel => ({
            from_part: norm(rel.from_part),
            to_part: norm(rel.to_part),
            source_id: rel.source_id || null,
            public_active: rel.public_active === true
          }))
        };
      })
  },
  procedure_comparison: {
    wave10v: {
      search_plan: 'one formatted query per part across 4 marketplace/delivery targets',
      max_enrichments_per_part: 2,
      metadata_passed: {
        catalog_fitment_models: false,
        official_manual_evidence: false,
        verified_replacements: false,
        catalog_category: false
      },
      active_offers: 0,
      calls: 530,
      checkpoints: 97
    },
    phase130: phaseSummary('phase130'),
    phase131: phaseSummary('phase131'),
    phase134: phaseSummary('phase134'),
    gap_findings: [
      'Wave 10V passed only queue/GSC model lists; catalog fitment models and official maintenance evidence were not injected.',
      'Wave 10V did not pass proven supersessions (verifiedReplacements) into candidate evaluation.',
      'Official kit/tool-set catalog products were rejected as loose bundles before enrichment.',
      'Bare model numbers and USG/HOS model families in model aspects did not corroborate identity.'
    ]
  }
};

writeJson(path.join(outDir, 'forensics.json'), forensics);
writeJson(path.join(outDir, 'offline_recovery.json'), forensics.offline_recovery);

console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'forensics.json')),
  wave10v: {
    checkpoints: forensics.wave10v_forensics.checkpoints,
    decisions: forensics.wave10v_forensics.decisions,
    candidates: forensics.wave10v_forensics.candidate_totals,
    category_counts: Object.fromEntries(Object.entries(forensics.wave10v_forensics.categories).map(([k, v]) => [k, v.count]))
  },
  offline_recovery: {
    scanned_checkpoints: forensics.offline_recovery.scanned_checkpoints,
    scanned_candidates: forensics.offline_recovery.scanned_candidates,
    accepted_offers: forensics.offline_recovery.accepted_offers,
    new_unique_parts: forensics.offline_recovery.new_unique_parts,
    active_from_review_or_reject: forensics.offline_recovery.active_from_review_or_reject.map(row => `${row.part_number}:${row.item_id}:${row.new_match_type}`),
    supersession_offers: forensics.offline_recovery.supersession_offers.map(row => `${row.part_number}<-${row.replacement_part_number}:${row.item_id}`),
    bundle_fix_needs_evidence: forensics.offline_recovery.bundle_fix_needs_evidence.length,
    identity_unlocked_needs_evidence: forensics.offline_recovery.identity_unlocked_needs_evidence.length
  },
  zero_buy_supersession_endpoints: forensics.supersessions.zero_buy_endpoints.map(row => row.part_number)
}, null, 2));
