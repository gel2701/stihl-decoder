#!/usr/bin/env node
/**
 * scripts/wave8h_evidence_recovery.mjs
 *
 * Wave 8H — maximum evidence recovery and commercial activation.
 *
 * Phases (each one is a flag, the offline phase always runs):
 *
 *  1. Re-classify every open NEEDS_EVIDENCE candidate with the enriched
 *     ProductIdentityIndex and record *all* missing proofs. Wave 8G filed 475
 *     candidates as shipping-blocked although they also lacked product
 *     identity; the ledger now keeps `blocking_reasons[]`.
 *  2. Safety review of the model-family corroboration that decided the Wave 8G
 *     activations: proven fitment, variant suffix, conflicting MPN aspects.
 *  3. `--live`: the proven postcode `getItem` for candidates whose identity is
 *     proven and whose NL delivery is not. Never for an unproven identity.
 *  4. `--discover`: three bounded pilots (newly listed STIHL parts, proven
 *     sellers, model pages). Every sweep enforces deliveryCountry:NL and goes
 *     through the same Two-Gate evaluator. A strategy stops when it stalls.
 *  5. Amazon: offline review of the non-ACTIVE registry rows only.
 *
 * Nothing is loosened: no GTIN self-certification, no invented evidence, no
 * bulk getItems, REJECTED only for proven wrong matches.
 *
 * Usage:
 *   node scripts/wave8h_evidence_recovery.mjs
 *   EBAY_ENABLED=true node scripts/wave8h_evidence_recovery.mjs --live --max-get-items 60
 *   EBAY_ENABLED=true node scripts/wave8h_evidence_recovery.mjs --discover --max-calls 300
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { evaluateShippingEvidence, SHIPPING_STATUS } from '../src/affiliate/EbayShippingEvidence.js';
import {
  classifyOffer,
  containsPartNumber,
  extractPartNumbers,
  isGtinPlaceholder,
  normalizeGtin
} from '../src/affiliate/OfferEvidenceMatcher.js';
import { buildProductIdentityIndex, lookupIdentity, verifiedReplacementRows } from '../src/affiliate/ProductIdentityIndex.js';
import { reviewModelFamilyEvidence } from '../src/affiliate/ModelFamilySafetyReview.js';
import { buildModelNameResolver } from '../src/affiliate/StihlModelNameResolver.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';
import {
  buildKnowledgeEvidenceIndex,
  loadDerivedEvidence,
  loadKnowledgeBankManifest
} from '../src/knowledge/SharedKnowledgeBank.js';
import {
  buildCandidateRecord,
  classifyDelivery,
  loadNeedsEvidenceLedger,
  markRecovered,
  markReviewed,
  openCandidates,
  saveNeedsEvidenceLedger,
  summarizeLedger,
  upsertCandidate
} from '../src/affiliate/NeedsEvidenceLedger.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8h');
const COVERAGE_FILE = process.env.WAVE8H_COVERAGE_FILE || path.join(OUT, 'coverage.json');
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';

const arg = (flag, def = null) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
};
const has = flag => process.argv.includes(flag);
const compact = value => String(value ?? '').replace(/\D/g, '');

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

function itemFromSnapshot(record) {
  const raw = record.raw_item || {};
  return {
    item_id: raw.item_id || record.listing_id,
    marketplace: raw.marketplace || record.marketplace,
    title: raw.title || record.title || '',
    mpn: raw.mpn || '',
    brand: raw.brand || '',
    manufacturer: raw.manufacturer || '',
    gtin: raw.gtin || null,
    gtins: Array.isArray(raw.gtins) ? raw.gtins : [],
    price: raw.price && raw.price.value != null ? { value: raw.price.value, currency: raw.price.currency || 'EUR' } : undefined,
    seller: { username: raw.seller_name || '' },
    condition: raw.condition || undefined,
    shipping_options: Array.isArray(raw.shipping_options) ? raw.shipping_options : [],
    shipping_evidence: raw.shipping_evidence && raw.shipping_evidence.confirmed === true
      ? { browse_delivery: raw.shipping_evidence }
      : undefined,
    aspects: Array.isArray(raw.aspects) ? raw.aspects : [],
    itemAffiliateWebUrl: raw.affiliate_url || ''
  };
}

const shippingOf = (options, browse = null) => evaluateShippingEvidence({
  shippingOptions: Array.isArray(options) ? options : [],
  browseDeliveryEvidence: browse && browse.confirmed === true ? browse : null
});

function evidencePresent({ item, verdict, shipping }) {
  const present = ['CANONICAL_PART_NUMBER'];
  if (containsPartNumber(item.title, item.part_number || '')) present.push('TITLE_PART_NUMBER');
  if (verdict?.match_type === 'EXACT_MPN') present.push('LISTING_MPN');
  if ((verdict?.corroboration || []).some(c => c.source === 'EBAY_ITEM_ASPECT_MPN')) present.push('LISTING_MPN');
  if ((verdict?.corroboration || []).some(c => c.source === 'EBAY_ITEM_ASPECT_OEM_REFERENCE')) present.push('OEM_CROSS_REFERENCE');
  if ((verdict?.corroboration || []).some(c => /MODEL/.test(c.source))) present.push('MODEL_COMPATIBILITY_CORROBORATION');
  if ((verdict?.corroboration || []).some(c => /GTIN/.test(c.source))) present.push('GTIN_CORROBORATED');
  if (shipping.status === SHIPPING_STATUS.CONFIRMED) present.push('SHIPPING_TO_NL');
  if (item.itemAffiliateWebUrl) present.push('AFFILIATE_URL');
  return present;
}

/** Every missing proof, not only the first one. */
function missingProofs({ verdict, shipping }) {
  const missing = [];
  if (verdict?.status !== 'ACTIVE') missing.push('PRODUCT_IDENTITY_EVIDENCE');
  if (shipping.status !== SHIPPING_STATUS.CONFIRMED) missing.push('SHIPPING_TO_NL');
  return missing;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const live = has('--live');
  const discover = has('--discover');
  const publish = !has('--no-publish');
  const batchId = arg('--batch-id', `wave8h_${Date.now()}`);
  const maxGetItems = Number(arg('--max-get-items', '60')) || 0;
  const maxCalls = Number(arg('--max-calls', '0')) || 0;
  const stallLimit = Number(arg('--stall-limit', '8')) || 8;
  const safetyMargin = Number(arg('--safety-margin', '400')) || 400;
  const pageSize = Math.min(200, Math.max(50, Number(arg('--page-size', '200')) || 200));
  const waveTag = String(arg('--wave', '8H')).toUpperCase();
  const maxEnrichments = Number(arg('--max-enrichments', '0')) || 0;
  const maxStoredCandidates = Number(arg('--max-stored-candidates', '200')) || 0;

  if ((live || discover) && process.env.EBAY_ENABLED !== 'true') {
    console.error('EBAY_ENABLED=true is required for a live or discovery run.');
    process.exit(2);
  }

  const Database = require('better-sqlite3');
  const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  const { resolve: resolveModelName } = buildModelNameResolver(
    db.prepare('SELECT id, model_name FROM models').all(),
    db.prepare('SELECT canonical_model_id, base_model_name FROM parts_model_variants').all()
  );
  const modelsByPart = new Map();
  for (const row of db.prepare('SELECT canonical_model_id AS model_id, part_number FROM model_part_fitments').all()) {
    const pn = compact(row.part_number);
    const name = resolveModelName(row.model_id);
    if (!name || !/^[A-Z]{2,3}\s?\d/i.test(name)) continue;
    if (!modelsByPart.has(pn)) modelsByPart.set(pn, []);
    const list = modelsByPart.get(pn);
    if (!list.includes(name) && list.length < 12) list.push(name);
  }
  const fitmentStmt = db.prepare(`SELECT part_number, canonical_model_id, variant_key, configuration_key,
    configuration_name, section_name, fitment_scope, source_id
    FROM part_fitment_evidence WHERE part_number = ? LIMIT 120`);
  const fitmentRowsFor = pn => fitmentStmt.all(pn);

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

  const ledgerPath = process.env.NEEDS_EVIDENCE_LEDGER_PATH || undefined;
  const storePath = getEbayOfferStorePath();
  const ledger = loadNeedsEvidenceLedger(ledgerPath);
  const storeBefore = loadEbayStoreSummary(storePath, { includeRows: true });
  const activeKeys = new Set(storeBefore.activeKeys || []);
  const activeParts = new Set(storeBefore.activeParts || []);
  const offersPerPart = new Map();
  for (const row of (storeBefore.rows || [])) {
    if (row?.status !== 'ACTIVE') continue;
    const pn = compact(row.part_number);
    offersPerPart.set(pn, (offersPerPart.get(pn) || 0) + 1);
  }

  const storeDoc = readJson(storePath, { offers: [] });
  const amazonDoc = readJson(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
  const amazonRows = Array.isArray(amazonDoc.offers) ? amazonDoc.offers : Object.values(amazonDoc.offers || {});
  const supersessionDoc = readJson(path.join(ROOT, 'data', 'parts_supersessions.json'), { relations: [] });
  const supersessions = Array.isArray(supersessionDoc.relations) ? supersessionDoc.relations : [];
  const verifiedReplacementsByPart = new Map();
  for (const relation of supersessions) {
    if (relation?.provenance_status !== 'PROVENANCE_RECONFIRMED' || relation.public_active !== true) continue;
    const from = compact(relation.from_part);
    const to = compact(relation.to_part);
    if (!/^\d{11}$/.test(from) || !/^\d{11}$/.test(to)) continue;
    if (!verifiedReplacementsByPart.has(from)) verifiedReplacementsByPart.set(from, new Set());
    if (!verifiedReplacementsByPart.has(to)) verifiedReplacementsByPart.set(to, new Set());
    verifiedReplacementsByPart.get(from).add(to);
    verifiedReplacementsByPart.get(to).add(from);
  }

  let candidates = openCandidates(ledger, { includeStale: has('--include-stale') });
  const candidateParts = [...new Set(candidates.map(record => compact(record.part_number)))];
  const candidateFitments = candidateParts.flatMap(pn => fitmentRowsFor(pn));
  // Wave 8I — the shared knowledge bank supplies documented facts when the
  // runtime can reach it. A missing manifest or an unreachable workstation
  // never turns into an invented fact; the runner then uses repository evidence
  // only and records the access status.
  const knowledgeBankAccess = resolveKnowledgeBank();
  let knowledgeBankIndex = null;
  let knowledgeBankReport = { status: knowledgeBankAccess.status, reason: knowledgeBankAccess.reason || null, path: knowledgeBankAccess.path };
  if (knowledgeBankAccess.status === 'READY') {
    const manifest = loadKnowledgeBankManifest(knowledgeBankAccess.path);
    const evidence = loadDerivedEvidence(knowledgeBankAccess.path);
    if (manifest.ok && evidence.ok) {
      const built = buildKnowledgeEvidenceIndex(evidence.records);
      knowledgeBankIndex = built;
      knowledgeBankReport = {
        status: 'READY',
        path: knowledgeBankAccess.path,
        files_verified: manifest.verify,
        records: evidence.records.length,
        invalid_records: evidence.invalid.length,
        stats: built.stats
      };
    } else {
      knowledgeBankReport = {
        status: manifest.ok ? evidence.status : manifest.status,
        path: knowledgeBankAccess.path,
        note: 'Knowledge bank reachable but not usable; repository evidence only.'
      };
    }
  }

  const index = buildProductIdentityIndex({
    catalogParts: catalogList,
    storeOffers: Array.isArray(storeDoc.offers) ? storeDoc.offers : [],
    amazonOffers: amazonRows,
    supersessions,
    modelsByPart,
    fitmentEvidence: candidateFitments,
    knowledgeBankEvidence: knowledgeBankIndex
  });

  const client = new EbayBrowseApiClient();
  const engine = new EbayHighVolumeEngine({ apiClient: client, marketplaces: ['EBAY_NL', 'EBAY_DE'], batchDelayMs: 0 });

  const quotaBefore = (live || discover) ? await client.getRateLimitQuota().catch(() => null) : null;
  const remaining = quotaBefore?.search_quota ? Number(quotaBefore.search_quota.remaining) : null;
  const getItemBudget = remaining === null ? maxGetItems : Math.max(0, Math.min(maxGetItems, remaining - safetyMargin));
  const discoveryBudget = remaining === null ? maxCalls : Math.max(0, Math.min(maxCalls, remaining - safetyMargin - getItemBudget));

  let productionParts = new Set();
  try {
    const buyable = await fetchJson(BUYABLE_URL);
    productionParts = new Set((buyable.buyable_part_numbers || []).map(compact).filter(Boolean));
  } catch {
    productionParts = new Set(activeParts);
  }

  const result = {
    schema_version: 'wave8h-evidence-recovery-v1',
    batch_id: batchId,
    generated_at: new Date().toISOString(),
    index: index.stats,
    quota_before: quotaBefore?.search_quota || null,
    production_before: {
      buyable_parts: productionParts.size,
      ebay_active: (storeBefore.rows || []).filter(row => row?.status === 'ACTIVE').length,
      ebay_nl: storeBefore.nl,
      ebay_de: storeBefore.de
    },
    candidates: {
      open_before: candidates.length,
      parts: candidateParts.length,
      classified: 0,
      identity_missing: 0,
      shipping_missing: 0,
      both_missing: 0,
      identity_only: 0,
      shipping_only: 0,
      activated: 0
    },
    sources: {
      available: {
        parts_catalog: catalogParts.size,
        stihl_database: 'data/stihl_database.db',
        fitments: 'model_part_fitments',
        fitment_evidence: 'part_fitment_evidence',
        supersessions: supersessions.length,
        amazon_registry: amazonRows.length,
        shared_knowledge_bank: knowledgeBankReport
      },
      missing: [
        'stihl_parts_knowledge_graph.json',
        'stihlusa_knowledge_graph.json',
        'stihl_local_library.db',
        'stihl_archive_documentation.db',
        'stihl_manuel_service_documentation.db',
        'stihl_opeforum_documentation.db',
        'stihl_scribd_documentation.db',
        'stihl_archive_official_documentation.zip',
        'stihl_archive_official_documentation_v2.zip',
        'stihl_gardenhirespares_chainsaws_archive.zip',
        'stihl_gardenhirespares_semantic_archive.zip',
        'stihl_models_documentation_archive.zip',
        'stihl_models_full_documentation_archive.zip',
        'stihl_scribd_official_documents_archive.zip',
        'stihlusa_semantic_archive.zip'
      ]
    },
    safety_review: {
      reviewed: 0,
      verified: 0,
      unproven_fitment: 0,
      conflicting_aspects: 0,
      variant_unproven: 0,
      seller_overreach: 0,
      demoted: 0,
      details: []
    },
    activations: { total: 0, EBAY_NL: 0, EBAY_DE: 0, by_strategy: {} },
    blocked_reasons: {},
    delivery: { NL_CONFIRMED: 0, UNKNOWN: 0, EXPLICITLY_EXCLUDED: 0 },
    live_probe: { attempted: 0, nl_confirmed: 0, excluded: 0, no_destination: 0, errors: 0 },
    discovery: null,
    amazon: null,
    calls: { get_item: 0, search: 0, enrichment: 0, oauth: 0 },
    activated_parts: [],
    store_before: {
      active: storeBefore.active,
      nl: storeBefore.nl,
      de: storeBefore.de,
      parts: activeParts.size
    }
  };

  const accepted = [];
  const acceptedKeys = new Set();
  const newParts = new Set();
  const newlyActivated = [];

  async function flush() {
    if (!publish || accepted.length === 0) return;
    const batch = accepted.splice(0, accepted.length);
    const res = saveEbayOfferStoreStreaming(storePath, batch, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
    if (res && res.error) throw new Error(`store write failed: ${res.error}`);
  }

  function activationRecord({ verdict, record, marketplace, strategy, wave, source }) {
    return {
      ...verdict.offer,
      part_number: record.part_number,
      marketplace,
      marketplaceId: marketplace,
      match_type: verdict.match_type,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      evidence: {
        ...(verdict.offer.evidence || {}),
        strategy,
        wave,
        identity_corroboration: (verdict.corroboration || []).map(c => c.source)
      },
      first_seen_at: record.original_evidence_at || new Date().toISOString(),
      recovered_at: new Date().toISOString(),
      source
    };
  }

  function activate({ verdict, record, marketplace, key, strategy, wave, source }) {
    if (activeKeys.has(key) || acceptedKeys.has(key)) return false;
    accepted.push(activationRecord({ verdict, record, marketplace, strategy, wave, source }));
    acceptedKeys.add(key);
    activeKeys.add(key);
    newlyActivated.push(key);
    if (!activeParts.has(record.part_number)) {
      activeParts.add(record.part_number);
      newParts.add(record.part_number);
      result.activated_parts.push(record.part_number);
    }
    result.activations.total += 1;
    result.activations[marketplace] = (result.activations[marketplace] || 0) + 1;
    result.activations.by_strategy[strategy] = (result.activations.by_strategy[strategy] || 0) + 1;
    offersPerPart.set(record.part_number, (offersPerPart.get(record.part_number) || 0) + 1);
    return true;
  }

  // ---------- Phase 1: full classification of every open candidate ----------
  for (const record of candidates) {
    if (!catalogParts.has(record.part_number)) {
      markReviewed(ledger, record.key, {
        decision: 'REJECT',
        reason_codes: ['CANONICAL_PART_NUMBER'],
        note: 'PART_NOT_IN_CATALOG',
        blocking_reasons: ['CANONICAL_PART_NUMBER']
      });
      continue;
    }
    const meta = catalogParts.get(record.part_number);
    const facts = lookupIdentity(index, record.part_number, { excludeItemIds: [record.listing_id] });
    const fitments = facts.fitments.length > 0 ? facts.fitments : fitmentRowsFor(record.part_number);
    const item = itemFromSnapshot(record);
    item.part_number = record.part_number;
    item.verified_replacements = verifiedReplacementRows(facts.replacements, record.part_number);
    const catalogModels = facts.models.length > 0 ? facts.models : (modelsByPart.get(record.part_number) || []);
    const classification = engine.classifyPart(record.part_number, [{
      part_number: record.part_number,
      description: meta.description,
      category: meta.category,
      models: catalogModels,
      gtins: facts.gtins
    }]);

    const baselineShipping = shippingOf(item.shipping_options, item.shipping_evidence?.browse_delivery || null);
    const verdict = engine.evaluateOffer(item, record.part_number, classification);
    const delivery = classifyDelivery({
      shipping_options: item.shipping_options,
      shipping_evidence: item.shipping_evidence
    }, record.marketplace);
    record.delivery = delivery;
    if (delivery.nl === 'CONFIRMED') result.delivery.NL_CONFIRMED += 1;
    else if (delivery.nl === 'DOES_NOT_SHIP') result.delivery.EXPLICITLY_EXCLUDED += 1;
    else result.delivery.UNKNOWN += 1;

    const missing = missingProofs({ verdict, shipping: baselineShipping });
    result.candidates.classified += 1;
    if (missing.includes('PRODUCT_IDENTITY_EVIDENCE')) result.candidates.identity_missing += 1;
    if (missing.includes('SHIPPING_TO_NL')) result.candidates.shipping_missing += 1;
    if (missing.length === 2) result.candidates.both_missing += 1;
    else if (missing[0] === 'PRODUCT_IDENTITY_EVIDENCE') result.candidates.identity_only += 1;
    else if (missing[0] === 'SHIPPING_TO_NL') result.candidates.shipping_only += 1;

    if (verdict.decision === 'ACCEPT') {
      const key = ebayOfferKey(item.item_id, record.marketplace, record.part_number);
      if (activate({
        verdict,
        record,
        marketplace: record.marketplace,
        key,
        strategy: 'ENRICHED_IDENTITY_INDEX',
        wave: waveTag,
        source: 'WAVE8H_EVIDENCE_RECOVERY'
      })) {
        result.candidates.activated += 1;
        markRecovered(ledger, { part_number: record.part_number, marketplace: record.marketplace }, {
          store_key: key,
          note: 'ACTIVATED_BY_ENRICHED_IDENTITY_INDEX'
        });
        if (accepted.length >= 10) await flush();
      }
      continue;
    }

    const blocker = missing[0] || verdict.first_blocking_step || 'UNKNOWN';
    result.blocked_reasons[blocker] = (result.blocked_reasons[blocker] || 0) + 1;
    // The old single reason is replaced by the full set of missing proofs.
    markReviewed(ledger, record.key, {
      decision: verdict.decision,
      blocking_reason: blocker,
      blocking_reasons: missing.length > 0 ? missing : [blocker],
      reason_codes: verdict.reason_codes || [],
      evidence_missing: missing,
      evidence_present: evidencePresent({ item, verdict, shipping: baselineShipping })
    });
  }
  await flush();

  // ---------- Phase 2: safety review of the Wave 8G family matches ----------
  const familyDriven = Object.values(ledger.items).filter(record =>
    (record?.identity_latest?.corroboration || []).some(c => /MODEL_FAMILY/.test(String(c.source))));
  for (const record of familyDriven) {
    const facts = lookupIdentity(index, record.part_number);
    const fitments = facts.fitments.length > 0 ? facts.fitments : fitmentRowsFor(record.part_number);
    const replacements = [...(verifiedReplacementsByPart.get(compact(record.part_number)) || [])];
    const review = reviewModelFamilyEvidence({
      targetPart: record.part_number,
      aspects: record.raw_item?.aspects || [],
      corroboration: record.identity_latest?.corroboration || [],
      fitments,
      verifiedReplacements: replacements
    });
    result.safety_review.reviewed += 1;
    if (review.verdict === 'VERIFIED') result.safety_review.verified += 1;
    if (review.verdict === 'UNPROVEN_FITMENT') result.safety_review.unproven_fitment += 1;
    if (review.verdict === 'CONFLICTING_ASPECT_PART_NUMBER') result.safety_review.conflicting_aspects += 1;
    if (review.unproven_variants.length > 0) result.safety_review.variant_unproven += 1;
    if (review.seller_overreach.length > 0) result.safety_review.seller_overreach += 1;
    record.identity_safety_review = { ...review, reviewed_at: new Date().toISOString() };
    if (review.verdict !== 'VERIFIED') {
      // Only a proven gap moves an offer back to NEEDS_EVIDENCE. The store keeps
      // an existing ACTIVE offer; the ledger records why the proof is contested.
      result.safety_review.demoted += 1;
      record.recovery = {
        ...record.recovery,
        status: 'NEEDS_EVIDENCE',
        note: `SAFETY_REVIEW_${review.verdict}`,
        last_decision: 'REVIEW'
      };
    }
    result.safety_review.details.push({
      part_number: record.part_number,
      listing_id: record.listing_id,
      marketplace: record.marketplace,
      verdict: review.verdict,
      matched_families: review.matched_families,
      proven_models: review.proven_models.slice(0, 6),
      unproven_variants: review.unproven_variants,
      seller_overreach: review.seller_overreach,
      conflicting_part_numbers: review.conflicting_part_numbers
    });
  }

  // ---------- Phase 3: targeted postcode shipping recovery ----------
  if (live && getItemBudget > 0) {
    for (const record of openCandidates(ledger, { includeStale: has('--include-stale') })) {
      if (result.calls.get_item >= getItemBudget) break;
      if (!catalogParts.has(record.part_number)) continue;
      const facts = lookupIdentity(index, record.part_number, { excludeItemIds: [record.listing_id] });
      const meta = catalogParts.get(record.part_number);
      const catalogModels = facts.models.length > 0 ? facts.models : (modelsByPart.get(record.part_number) || []);
      const classification = engine.classifyPart(record.part_number, [{
        part_number: record.part_number,
        description: meta.description,
        category: meta.category,
        models: catalogModels,
        gtins: facts.gtins
      }]);
      const item = itemFromSnapshot(record);
      item.part_number = record.part_number;
      item.verified_replacements = verifiedReplacementRows(facts.replacements, record.part_number);
      const before = engine.evaluateOffer(item, record.part_number, classification);
      // Identity must be proven; the offer is still REVIEW only because the
      // shipping fact is missing. `status` is the decision, not the identity.
      const IDENTITY_PROVEN = new Set(['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT']);
      if (!IDENTITY_PROVEN.has(before.match_type)) continue;
      const shipping = shippingOf(item.shipping_options, item.shipping_evidence?.browse_delivery || null);
      if (shipping.status === SHIPPING_STATUS.CONFIRMED) continue;

      const detail = await client.getItem(record.listing_id, {
        marketplace: record.marketplace === 'EBAY_DE' ? 'EBAY_DE' : 'EBAY_NL',
        fieldgroupsProduct: true
      });
      result.calls.get_item += 1;
      result.live_probe.attempted += 1;
      if (!detail.success || !detail.item) {
        result.live_probe.errors += 1;
        continue;
      }
      const detailShipping = shippingOf(detail.item.shipping_options);
      if (detailShipping.confirmed_to_nl) result.live_probe.nl_confirmed += 1;
      else if (detailShipping.status === SHIPPING_STATUS.DOES_NOT_SHIP) result.live_probe.excluded += 1;
      else result.live_probe.no_destination += 1;
      if (detailShipping.confirmed_to_nl) {
        record.raw_item = {
          ...record.raw_item,
          shipping_options: detail.item.shipping_options,
          shipping_evidence: {
            source: 'GET_ITEM_ZIP_CONTEXT',
            delivery_country: 'NL',
            confirmed: true,
            confirmed_at: new Date().toISOString()
          }
        };
        item.shipping_options = detail.item.shipping_options;
        item.shipping_evidence = { browse_delivery: record.raw_item.shipping_evidence };
        item.item_detail = detail.item;
        const after = engine.evaluateOffer(item, record.part_number, classification);
        if (after.decision === 'ACCEPT') {
          const key = ebayOfferKey(item.item_id, record.marketplace, record.part_number);
          if (activate({
            verdict: after,
            record,
            marketplace: record.marketplace,
            key,
            strategy: 'POSTCODE_GET_ITEM',
            wave: waveTag,
            source: 'WAVE8H_SHIPPING_RECOVERY'
          })) {
            markRecovered(ledger, { part_number: record.part_number, marketplace: record.marketplace }, {
              store_key: key,
              note: 'ACTIVATED_BY_POSTCODE_GET_ITEM'
            });
            if (accepted.length >= 10) await flush();
          }
        }
      }
    }
    await flush();
  }

  // ---------- Phase 4: bounded discovery pilots ----------
  if (discover && discoveryBudget > 0) {
    const coverage = readJson(COVERAGE_FILE, { units: {} });
    coverage.units = coverage.units && typeof coverage.units === 'object' ? coverage.units : {};
    const wave8d = readJson(path.join(ROOT, 'output', 'wave8d', 'coverage.json'), { units: {} });
    for (const [key, value] of Object.entries(wave8d.units || {})) {
      if (!coverage.units[key]) coverage.units[key] = `wave8d:${value}`;
    }

    const missingParts = new Set([...catalogParts.keys()]
      .filter(pn => !productionParts.has(pn) && !activeParts.has(pn)));
    const gapsByModel = new Map();
    for (const [pn, names] of modelsByPart) {
      if (!missingParts.has(pn)) continue;
      for (const name of names) gapsByModel.set(name, (gapsByModel.get(name) || 0) + 1);
    }
    const modelTargets = [...gapsByModel.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 80)
      .map(([model_name, missing]) => ({ model_name, missing_parts: missing }));

    const discoveryMarketplaces = String(arg('--marketplaces', 'EBAY_NL') || 'EBAY_NL')
      .split(',').map(value => value.trim().toUpperCase())
      .filter(value => value === 'EBAY_NL' || value === 'EBAY_DE');
    const sellerScores = new Map();
    for (const row of (storeBefore.rows || [])) {
      if (row?.status !== 'ACTIVE' || !row.seller_name) continue;
      const key = `${row.marketplace}|${row.seller_name}`;
      if (!sellerScores.has(key)) sellerScores.set(key, { marketplace: row.marketplace, seller: row.seller_name, offers: 0, parts: new Set() });
      const entry = sellerScores.get(key);
      entry.offers += 1;
      entry.parts.add(compact(row.part_number));
    }
    const forcedSellers = [...new Set(String(arg('--sellers', '') || '').split(',').map(value => value.trim()).filter(Boolean))];
    const topSellerPairs = [];
    if (forcedSellers.length > 0) {
      for (const marketplace of discoveryMarketplaces) {
        for (const seller of forcedSellers) topSellerPairs.push({ marketplace, seller });
      }
    } else {
      const maxSellers = Math.max(1, Number(arg('--max-sellers', '50')) || 50);
      const minSellerParts = Math.max(1, Number(arg('--min-seller-parts', '8')) || 8);
      for (const marketplace of discoveryMarketplaces) {
        const perMarket = [...sellerScores.values()]
          .filter(entry => entry.marketplace === marketplace && entry.parts.size >= minSellerParts)
          .sort((a, b) => b.parts.size - a.parts.size)
          .slice(0, maxSellers);
        for (const entry of perMarket) topSellerPairs.push({ marketplace, seller: entry.seller });
      }
    }
    const sellers = [...new Set(topSellerPairs.map(pair => pair.seller))];

    const requestedStrategies = new Set(
      String(arg('--strategies', 'NEWLY_LISTED,PROVEN_SELLER,MODEL_GAP') || '')
        .split(',').map(v => v.trim().toUpperCase()).filter(Boolean)
    );
    const strategies = [
      {
        id: 'NEWLY_LISTED',
        units: discoveryMarketplaces.flatMap(marketplace => [0, 200, 400, 600, 800, 1000]
          .map(offset => ({ marketplace, query: 'STIHL', offset, sort: 'newlyListed', kind: 'NEWLY_LISTED' })))
      },
      {
        id: 'PROVEN_SELLER',
        units: topSellerPairs.flatMap(({ marketplace, seller }) => [0, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400, 2600, 2800, 3000, 3200, 3400, 3600, 3800, 4000].map(offset => ({
          marketplace, query: 'STIHL', seller, offset, kind: 'PROVEN_SELLER'
        })))
      },
      {
        id: 'MODEL_GAP',
        units: discoveryMarketplaces.flatMap(marketplace => modelTargets.flatMap(target => [0, 200, 400, 600].map(offset => ({
          marketplace, query: `STIHL ${target.model_name}`, offset, kind: 'MODEL_GAP'
        }))))
      }
    ].filter(strategy => requestedStrategies.has(strategy.id));

    result.discovery = {
      budget: discoveryBudget,
      missing_parts: missingParts.size,
      sellers,
      models: modelTargets.slice(0, 20).map(t => t.model_name),
      strategies: {},
      activations: []
    };

    let calls = 0;
    let enrichments = 0;
    let persistedCandidates = 0;
    let stopReason = null;
    const discovered = new Map();
    const acceptPartKeys = new Set();
    const enrichedParts = new Set();
    const triedItems = new Set();

    const parseCandidates = summaries => {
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
        if (numbers.size !== 1) continue;
        const pn = [...numbers][0];
        if (!catalogParts.has(pn)) continue;
        if ((offersPerPart.get(pn) || 0) >= 3) continue;
        found.push({ part_number: pn, item: summary });
      }
      return found;
    };

    for (const strategy of strategies) {
      const metrics = { calls: 0, enrich_calls: 0, items: 0, candidates: 0, accept: 0, first_links: 0, reject: 0, review: 0, stall: 0, stopped: null };
      const groupStalls = new Map();
      const exhaustedGroups = new Set();
      result.discovery.strategies[strategy.id] = metrics;
      for (const unit of strategy.units) {
        if (calls >= discoveryBudget) { stopReason = 'CALL_BUDGET_REACHED'; break; }
        const groupKey = `${unit.kind}|${unit.marketplace}|${unit.seller || unit.query}`;
        if (exhaustedGroups.has(groupKey)) continue;
        if ((groupStalls.get(groupKey) || 0) >= stallLimit) {
          exhaustedGroups.add(groupKey);
          metrics.stall += 1;
          continue;
        }
        const unitKey = `${unit.kind}|${unit.marketplace}|${unit.seller || 'ALL'}|${unit.query}|${unit.sort || ''}|${unit.offset}`;
        if (coverage.units[unitKey]) continue;
        calls += 1;
        metrics.calls += 1;
        const res = await client.searchSweep({
          query: unit.query,
          marketplace: unit.marketplace,
          seller: unit.seller,
          limit: pageSize,
          offset: unit.offset,
          sort: unit.sort
        });
        if (!res.success) {
          stopReason = res.http_status === 429 ? 'RATE_LIMITED' : `SWEEP_FAILED:${(res.errors || []).join('|')}`;
          metrics.stopped = stopReason;
          break;
        }
        coverage.units[unitKey] = new Date().toISOString();
        const summaries = res.summaries || [];
        metrics.items += summaries.length;
        const found = parseCandidates(summaries);
        metrics.candidates += found.length;
        const linksBefore = metrics.first_links;
        for (const candidate of found) {
          if (triedItems.has(`${unit.marketplace}|${candidate.item.item_id}`)) continue;
          triedItems.add(`${unit.marketplace}|${candidate.item.item_id}`);
          const meta = catalogParts.get(candidate.part_number);
          const facts = lookupIdentity(index, candidate.part_number);
          const classification = engine.classifyPart(candidate.part_number, [{
            part_number: candidate.part_number,
            description: meta.description,
            category: meta.category,
            models: facts.models.length > 0 ? facts.models : (modelsByPart.get(candidate.part_number) || []),
            gtins: facts.gtins
          }]);
          let evidenceItem = candidate.item;
          let verdict = engine.evaluateOffer(evidenceItem, candidate.part_number, classification);
          // A title-only listing is not identity proof. Spend one getItem on the
          // most promising part, never twice for the same part.
          const canEnrich = verdict.decision === 'REVIEW'
            && enrichments < maxEnrichments
            && calls < discoveryBudget
            && !enrichedParts.has(candidate.part_number)
            && !productionParts.has(candidate.part_number)
            && (verdict.evidence_gaps || []).includes('LISTING_MPN');
          if (canEnrich) {
            enrichedParts.add(candidate.part_number);
            enrichments += 1;
            calls += 1;
            metrics.enrich_calls += 1;
            const detail = await client.getItem(candidate.item.item_id, {
              marketplace: unit.marketplace,
              fieldgroupsProduct: true
            });
            if (detail.success && detail.item) {
              evidenceItem = { ...candidate.item, item_detail: detail.item };
              verdict = engine.evaluateOffer(evidenceItem, candidate.part_number, classification);
            }
          }
          if (verdict.decision !== 'ACCEPT') {
            metrics[verdict.decision === 'REVIEW' ? 'review' : 'reject'] += 1;
            // Keep the valuable candidates: a part still without a buy link and
            // the evidence that was collected for it.
            if (verdict.decision === 'REVIEW'
              && persistedCandidates < maxStoredCandidates
              && !productionParts.has(candidate.part_number)) {
              const stored = upsertCandidate(ledger, buildCandidateRecord({
                part_number: candidate.part_number,
                marketplace: unit.marketplace,
                item: evidenceItem,
                verdict,
                model_compatibility: modelsByPart.get(candidate.part_number) || [],
                search_source: `${unit.query}@${unit.offset}|${strategy.id}|${batchId}`,
                batch_id: batchId
              }));
              if (stored) persistedCandidates += 1;
            }
            continue;
          }
          const key = ebayOfferKey(candidate.item.item_id, unit.marketplace, candidate.part_number);
          if (activeKeys.has(key) || acceptPartKeys.has(key)) continue;
          const wasFirst = !activeParts.has(candidate.part_number);
          if (!activate({
            verdict,
            record: { part_number: candidate.part_number },
            marketplace: unit.marketplace,
            key,
            strategy: strategy.id,
            wave: waveTag,
            source: `WAVE8H_${strategy.id}`
          })) continue;
          acceptPartKeys.add(key);
          metrics.accept += 1;
          if (wasFirst) metrics.first_links += 1;
          discovered.set(`${unit.marketplace}|${key}`, candidate.part_number);
          result.discovery.activations.push({
            part_number: candidate.part_number,
            item_id: candidate.item.item_id,
            marketplace: unit.marketplace,
            seller: unit.seller || candidate.item.seller_name || null,
            strategy: strategy.id
          });
          if (accepted.length >= 10) await flush();
        }
        if (metrics.first_links > linksBefore) groupStalls.set(groupKey, 0);
        else groupStalls.set(groupKey, (groupStalls.get(groupKey) || 0) + 1);
        if (summaries.length < pageSize) exhaustedGroups.add(groupKey);
        console.log(`[wave8h] ${strategy.id} ${unit.marketplace} ${unit.seller || 'ALL'} ${unit.query}@${unit.offset} items=${summaries.length} cand=${found.length} accept=${metrics.accept} links=${metrics.first_links} calls=${calls}`);
      }
      if (stopReason) break;
    }
    await flush();
    fs.writeFileSync(COVERAGE_FILE, `${JSON.stringify({ updated_at: new Date().toISOString(), units: coverage.units }, null, 2)}\n`);
    result.discovery.calls = calls;
    result.discovery.enrichments = enrichments;
    result.discovery.stored_candidates = persistedCandidates;
    result.discovery.stop_reason = stopReason;
    result.discovery.new_offers = [...discovered.values()].length;
    for (const metrics of Object.values(result.discovery.strategies)) {
      metrics.calls_per_first_link = metrics.first_links
        ? Number((metrics.calls / metrics.first_links).toFixed(2))
        : null;
    }
    result.calls.enrichment += enrichments;
    result.calls.search += Math.max(0, calls - enrichments);
  }

  // ---------- Phase 5: Amazon offline review ----------
  const nonActive = amazonRows.filter(row => row.status !== 'ACTIVE');
  const amazon = {
    rows: amazonRows.length,
    active: amazonRows.filter(row => row.status === 'ACTIVE').length,
    non_active: nonActive.length,
    by_status: {},
    both_gates_passed: 0,
    activatable_without_new_evidence: 0,
    blocked: {}
  };
  for (const row of nonActive) {
    amazon.by_status[row.status] = (amazon.by_status[row.status] || 0) + 1;
    const gate1 = row.gate_1_technical?.passed === true;
    const gate2 = row.gate_2_product?.passed === true;
    if (gate1 && gate2) amazon.both_gates_passed += 1;
    // Without a Creators API call nothing can re-prove availability or ASIN
    // identity. A suspended or research row therefore stays where it is.
    const blocker = row.status === 'INCORRECT_MATCH_CONFIRMED'
      ? 'PROVEN_WRONG_MATCH'
      : (row.status === 'SUSPENDED'
        ? 'AVAILABILITY_UNVERIFIABLE_WITHOUT_API'
        : (row.status === 'RESEARCH_REQUIRED' ? 'ASIN_IDENTITY_UNPROVEN' : 'PILOT_INACTIVE_DE_MARKET'));
    amazon.blocked[blocker] = (amazon.blocked[blocker] || 0) + 1;
  }
  result.amazon = amazon;

  // ---------- Finalize ----------
  const ledgerAfter = saveNeedsEvidenceLedger(ledger, ledgerPath);
  const storeAfter = loadEbayStoreSummary(storePath);
  const quotaAfter = (live || discover) ? await client.getRateLimitQuota().catch(() => null) : null;
  // Wave 11B: release the central quota lease on clean completion.
  const centralRelease = await client.finishBudgetLease().catch(() => null);
  result.central_quota_release = centralRelease || null;
  result.http = {
    requests: { ...client.httpRequests },
    cache_hits: { ...client.cacheHits }
  };
  result.calls.get_item = client.httpRequests.get_item || result.calls.get_item;
  result.calls.oauth = client.httpRequests.oauth || 0;
  result.store_after = {
    active: storeAfter.active,
    nl: storeAfter.nl,
    de: storeAfter.de,
    parts: storeAfter.activeParts instanceof Set ? storeAfter.activeParts.size : null
  };
  result.new_offers = newlyActivated.length;
  result.new_parts = newParts.size;
  result.ledger_after = summarizeLedger(ledgerAfter);
  result.quota_after = quotaAfter?.search_quota || null;
  result.calls_avoided = {
    offline_candidate_adjudications: result.candidates.classified,
    estimated_saved_get_item: result.candidates.classified
  };
  const file = path.join(OUT, `run_${batchId}_${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({
    file: path.relative(ROOT, file),
    candidates: result.candidates,
    index: result.index,
    safety_review: {
      reviewed: result.safety_review.reviewed,
      verified: result.safety_review.verified,
      unproven_fitment: result.safety_review.unproven_fitment,
      conflicting_aspects: result.safety_review.conflicting_aspects,
      variant_unproven: result.safety_review.variant_unproven,
      seller_overreach: result.safety_review.seller_overreach,
      demoted: result.safety_review.demoted
    },
    activations: result.activations,
    discovery: result.discovery && {
      calls: result.discovery.calls,
      stop_reason: result.discovery.stop_reason,
      strategies: result.discovery.strategies
    },
    amazon: result.amazon,
    live_probe: result.live_probe,
    calls: result.calls,
    store_after: result.store_after,
    ledger_after: result.ledger_after,
    quota_after: result.quota_after
  }, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch(error => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
