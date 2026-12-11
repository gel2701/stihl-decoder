#!/usr/bin/env node
/**
 * scripts/wave8g_identity_recovery.mjs
 *
 * Wave 8G — product-identity recovery and evidence reuse.
 *
 * The Wave 8F measurement showed the wall is no longer shipping: 514 of 620
 * open candidates already ship to NL and only lack product-identity proof. This
 * runner therefore works offline first:
 *
 *  1. Build a product identity index from evidence the project already owns
 *     (parts catalog names, STIHL fitments, ACTIVE eBay offers with an exact
 *     MPN, the verified Amazon registry, proven supersessions).
 *  2. Re-read every stored raw_item with the current matcher: localized MPN
 *     fields, OEM cross-reference fields, model-family aspects and GTIN fields
 *     (check-digit validated, placeholders ignored).
 *  3. Re-adjudicate with `EbayHighVolumeEngine.evaluateOffer()` and publish what
 *     passes both gates. Nothing is inferred: a missing GTIN proves nothing.
 *  4. Only then spend Browse calls: `getItem` with the NL zip context for
 *     candidates whose identity is now proven but whose delivery is not, and a
 *     small discovery pilot on catalog GTIN queries.
 *
 * Rules kept: Two-Gate, no invented evidence, no self-certification (a GTIN on
 * the candidate listing never corroborates that same listing), REJECTED only for
 * proven wrong matches, and NEEDS_EVIDENCE rows stay in the ledger.
 *
 * Usage:
 *   node scripts/wave8g_identity_recovery.mjs                 # offline pass
 *   EBAY_ENABLED=true node scripts/wave8g_identity_recovery.mjs --live --max 40
 *   EBAY_ENABLED=true node scripts/wave8g_identity_recovery.mjs --discover --max-searches 20
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { evaluateShippingEvidence } from '../src/affiliate/EbayShippingEvidence.js';
import {
  classifyOffer,
  containsPartNumber,
  extractPartNumbers,
  isGtinPlaceholder,
  isBundleTitle,
  modelFamilyKeys,
  normalizeGtin,
  corroborateProductIdentity
} from '../src/affiliate/OfferEvidenceMatcher.js';
import { buildProductIdentityIndex, lookupIdentity, verifiedReplacementRows } from '../src/affiliate/ProductIdentityIndex.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  classifyDelivery,
  loadNeedsEvidenceLedger,
  markRecovered,
  markReviewed,
  openCandidates,
  saveNeedsEvidenceLedger,
  summarizeLedger
} from '../src/affiliate/NeedsEvidenceLedger.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8g');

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

function loadModelsAndCatalog() {
  const Database = require('better-sqlite3');
  const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  const names = new Map(db.prepare('SELECT id, model_name FROM models').all().map(row => [String(row.id).replace(/^stihl_/, ''), row.model_name]));
  const modelsByPart = new Map();
  for (const row of db.prepare('SELECT canonical_model_id AS model_id, part_number FROM model_part_fitments').all()) {
    const pn = compact(row.part_number);
    const name = names.get(String(row.model_id || '').replace(/^stihl_/, ''));
    if (!name || !/^[A-Z]{2,3}\s?\d/i.test(name)) continue;
    if (!modelsByPart.has(pn)) modelsByPart.set(pn, []);
    const list = modelsByPart.get(pn);
    if (!list.includes(name) && list.length < 12) list.push(name);
  }
  db.close();

  const doc = readJson(path.join(ROOT, 'data', 'parts_catalog.json'), { parts: [] });
  const parts = new Map();
  for (const part of (Array.isArray(doc) ? doc : (doc.parts || []))) {
    const pn = compact(part.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    parts.set(pn, {
      part_number: pn,
      description: part.part_name || '',
      name_nl: part.part_name_normalized || '',
      name_de: part.part_name_de || '',
      category: part.category || ''
    });
  }
  return { modelsByPart, catalogParts: parts, catalogRows: Array.isArray(doc) ? doc : (doc.parts || []) };
}

/** The item shape `evaluateOffer()` reads, rebuilt from the ledger snapshot. */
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

/**
 * Re-reads the stored aspects and counts what the current matcher recognises.
 * Used for the report: recognized international identifiers, ignored placeholders.
 */
function auditStoredEvidence(raw = {}) {
  const aspects = Array.isArray(raw.aspects) ? raw.aspects : [];
  const mpnFields = [];
  const modelFields = [];
  const gtinFields = [];
  let placeholders = 0;
  let invalidGtins = 0;
  for (const aspect of aspects) {
    const name = String(aspect?.name || '');
    const value = String(aspect?.value || '');
    if (/^(mpn|hersteller-?nummer|manufacturer'?s? part number|onderdeelnummer|nummer de pi|numero de pi|reference fabricant|r[eé]f[eé]rence fabricant|artikelnummer|teilenummer|part number)/i.test(name)) mpnFields.push({ name, value });
    if (/(modell|model|kompatib|compatib|geeignet|geschikt|passend|suitable|adapt|adatto|applicable)/i.test(name)) modelFields.push({ name, value });
    if (/(gtin|ean|upc|barcode|strichcode|barres|barre|barras)/i.test(name)) {
      gtinFields.push({ name, value });
      if (isGtinPlaceholder(value)) placeholders += 1;
      else if (!normalizeGtin(value)) invalidGtins += 1;
    }
  }
  return { mpnFields, modelFields, gtinFields, placeholders, invalidGtins };
}

function evidenceSnapshot({ item, identity, shipping, delivery, index }) {
  const present = ['CANONICAL_PART_NUMBER'];
  if (containsPartNumber(item.title, index.partNumber)) present.push('TITLE_PART_NUMBER');
  if (identity?.corroboration?.some(c => c.source === 'EBAY_ITEM_ASPECT_MPN')) present.push('LISTING_MPN');
  if (identity?.corroboration?.some(c => c.source === 'EBAY_ITEM_ASPECT_OEM_REFERENCE')) present.push('OEM_CROSS_REFERENCE');
  if (identity?.corroboration?.some(c => /MODEL/.test(c.source))) present.push('MODEL_COMPATIBILITY_CORROBORATION');
  if (identity?.corroboration?.some(c => /GTIN/.test(c.source))) present.push('GTIN_CORROBORATED');
  if (shipping.status === 'SHIPS_TO_NL_CONFIRMED') present.push('SHIPPING_TO_NL');
  if (item.itemAffiliateWebUrl) present.push('AFFILIATE_URL');
  if (delivery?.destinations?.includes('NL')) present.push('SHIPPING_DESTINATION_NL');
  const missing = [];
  if (identity?.status !== 'ACTIVE') missing.push('PRODUCT_IDENTITY_EVIDENCE');
  if (shipping.status !== 'SHIPS_TO_NL_CONFIRMED') missing.push('SHIPPING_TO_NL');
  return { present, missing };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const live = has('--live');
  const discover = has('--discover');
  const publish = !has('--no-publish');
  const maxCandidates = Number(arg('--max', '0')) || 0;
  const getItemBudgetArg = Number(arg('--max-get-items', '60'));
  const searchBudgetArg = Number(arg('--max-searches', '20'));
  const batchId = arg('--batch-id', `wave8g_${Date.now()}`);
  const safetyMargin = Number(arg('--safety-margin', '40'));

  if ((live || discover) && process.env.EBAY_ENABLED !== 'true') {
    console.error('EBAY_ENABLED=true is required for a live run.');
    process.exit(2);
  }

  const ledgerPath = process.env.NEEDS_EVIDENCE_LEDGER_PATH || undefined;
  const storePath = getEbayOfferStorePath();
  const ledger = loadNeedsEvidenceLedger(ledgerPath);
  const storeBefore = loadEbayStoreSummary(storePath, { includeRows: true });
  const activeKeys = new Set(storeBefore.activeKeys || []);
  const activeParts = new Set(storeBefore.activeParts || []);
  const { modelsByPart, catalogParts, catalogRows } = loadModelsAndCatalog();

  const storeDoc = readJson(storePath, { offers: [] });
  const amazonDoc = readJson(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
  const supersessionDoc = readJson(path.join(ROOT, 'data', 'parts_supersessions.json'), { relations: [] });
  const index = buildProductIdentityIndex({
    catalogParts: catalogRows,
    storeOffers: Array.isArray(storeDoc.offers) ? storeDoc.offers : [],
    amazonOffers: Array.isArray(amazonDoc.offers) ? amazonDoc.offers : Object.values(amazonDoc.offers || {}),
    supersessions: Array.isArray(supersessionDoc.relations) ? supersessionDoc.relations : [],
    modelsByPart
  });

  const client = new EbayBrowseApiClient();
  const engine = new EbayHighVolumeEngine({ apiClient: client, marketplaces: ['EBAY_NL', 'EBAY_DE'], batchDelayMs: 0 });

  const quota = (live || discover) ? await client.getRateLimitQuota().catch(() => null) : null;
  const remaining = quota?.search_quota ? Number(quota.search_quota.remaining) : null;
  const getItemBudget = remaining === null
    ? getItemBudgetArg
    : Math.max(0, Math.min(getItemBudgetArg, remaining - safetyMargin));
  const searchBudget = remaining === null
    ? searchBudgetArg
    : Math.max(0, Math.min(searchBudgetArg, Math.max(0, remaining - safetyMargin - getItemBudget)));

  let candidates = openCandidates(ledger, { includeStale: has('--include-stale') });
  if (maxCandidates > 0) candidates = candidates.slice(0, maxCandidates);

  const result = {
    schema_version: 'wave8g-identity-recovery-v1',
    batch_id: batchId,
    generated_at: new Date().toISOString(),
    index: index.stats,
    quota_before: quota?.search_quota || null,
    candidates: candidates.length,
    examined: 0,
    identity: {
      title_only_before: 0,
      corroborated_after: 0,
      by_source: {},
      international_mpn_fields: 0,
      international_model_fields: 0,
      gtin_fields: 0,
      gtin_placeholders_ignored: 0,
      gtin_invalid_ignored: 0,
      gtin_catalog_links: 0
    },
    activations: { total: 0, EBAY_NL: 0, EBAY_DE: 0, by_strategy: {} },
    blocked_reasons: {},
    calls: { get_item: 0, search: 0 },
    budgets: { get_item: getItemBudget, search: searchBudget },
    delivery: { NL_CONFIRMED: 0, UNKNOWN: 0, EXPLICITLY_EXCLUDED: 0 },
    live_probe: { attempted: 0, nl_confirmed: 0, excluded: 0, no_destination: 0, errors: 0 },
    activated_parts: [],
    discovery: null,
    http: null
  };

  const accepted = [];
  const acceptedKeys = new Set();
  const newParts = new Set();
  const newActiveKeys = [];

  async function flush() {
    if (!publish || accepted.length === 0) return;
    const batch = accepted.splice(0, accepted.length);
    const res = saveEbayOfferStoreStreaming(storePath, batch, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
    if (res && res.error) throw new Error(`store write failed: ${res.error}`);
  }

  function mergeShipping(record, item, options, evidence, source) {
    if (Array.isArray(options) && options.length > 0) {
      record.raw_item = { ...record.raw_item, shipping_options: options };
      item.shipping_options = options;
    }
    if (evidence && evidence.confirmed === true) {
      record.raw_item = { ...record.raw_item, shipping_evidence: evidence };
      item.shipping_evidence = { browse_delivery: evidence };
    }
    record.evidence_strategy = source;
    record.evidence_at = new Date().toISOString();
  }

  for (const record of candidates) {
    if (!catalogParts.has(record.part_number)) {
      markReviewed(ledger, record.key, { decision: 'REJECT', reason_codes: ['CANONICAL_PART_NUMBER'], note: 'PART_NOT_IN_CATALOG' });
      continue;
    }
    const meta = catalogParts.get(record.part_number);
    const identityFacts = lookupIdentity(index, record.part_number, { excludeItemIds: [record.listing_id] });
    const item = itemFromSnapshot(record);
    const audit = auditStoredEvidence(record.raw_item);
    result.identity.international_mpn_fields += audit.mpnFields.length;
    result.identity.international_model_fields += audit.modelFields.length;
    result.identity.gtin_fields += audit.gtinFields.length;
    result.identity.gtin_placeholders_ignored += audit.placeholders;
    result.identity.gtin_invalid_ignored += audit.invalidGtins;

    if (record.evidence?.match_type === 'TITLE_ONLY_NEEDS_EVIDENCE') result.identity.title_only_before += 1;

    // A verified replacement of the target is accepted only through the proven
    // supersession registry; the row shape is the one the matcher already reads.
    item.verified_replacements = verifiedReplacementRows(identityFacts.replacements, record.part_number);

    const baselineShipping = shippingOf(item.shipping_options, item.shipping_evidence?.browse_delivery || null);
    const baselineIdentity = classifyOffer({
      targetPart: record.part_number,
      title: item.title,
      mpn: item.mpn,
      gtin: item.gtin,
      gtins: item.gtins,
      aspects: item.aspects,
      catalogModels: identityFacts.models.length > 0 ? identityFacts.models : (modelsByPart.get(record.part_number) || []),
      catalogGtins: identityFacts.gtins,
      verifiedReplacements: item.verified_replacements
    });

    // Live probe: only when identity is already proven and shipping is not. A
    // candidate without product identity is never probed: the call cannot
    // activate it and would only spend quota.
    const identityProven = baselineIdentity.status === 'ACTIVE';
    const needsShipping = baselineShipping.status !== 'SHIPS_TO_NL_CONFIRMED';
    if (live && identityProven && needsShipping && result.calls.get_item < getItemBudget) {
      const detail = await client.getItem(record.listing_id, {
        marketplace: record.marketplace === 'EBAY_DE' ? 'EBAY_DE' : 'EBAY_NL',
        fieldgroupsProduct: true
      });
      result.calls.get_item += 1;
      result.live_probe.attempted += 1;
      if (detail.success && detail.item) {
        const detailShipping = shippingOf(detail.item.shipping_options);
        if (detailShipping.confirmed_to_nl) result.live_probe.nl_confirmed += 1;
        else if (detailShipping.status === 'SHIPPING_EXCLUDED_TO_NL') result.live_probe.excluded += 1;
        else result.live_probe.no_destination += 1;
        mergeShipping(record, item, detail.item.shipping_options, detailShipping.confirmed_to_nl ? {
          source: 'GET_ITEM_ZIP_CONTEXT',
          delivery_country: 'NL',
          confirmed: true,
          confirmed_at: new Date().toISOString()
        } : null, 'GET_ITEM_ZIP_CONTEXT');
        item.item_detail = detail.item;
      } else {
        result.live_probe.errors += 1;
      }
    }

    const classification = engine.classifyPart(record.part_number, [{
      part_number: record.part_number,
      description: meta.description,
      category: meta.category,
      models: identityFacts.models.length > 0 ? identityFacts.models : (modelsByPart.get(record.part_number) || []),
      gtins: identityFacts.gtins
    }]);

    result.examined += 1;
    const verdict = engine.evaluateOffer(item, record.part_number, classification);
    const delivery = classifyDelivery({
      shipping_options: item.shipping_options,
      shipping_evidence: item.shipping_evidence
    }, record.marketplace);
    record.delivery = delivery;
    if (delivery.nl === 'CONFIRMED') result.delivery.NL_CONFIRMED += 1;
    else if (delivery.nl === 'DOES_NOT_SHIP') result.delivery.EXPLICITLY_EXCLUDED += 1;
    else result.delivery.UNKNOWN += 1;

    const corroboration = corroborateProductIdentity({
      targetPart: record.part_number,
      aspects: item.aspects,
      gtin: item.gtin,
      gtins: item.gtins,
      catalogModels: identityFacts.models.length > 0 ? identityFacts.models : (modelsByPart.get(record.part_number) || []),
      catalogGtins: identityFacts.gtins
    });
    record.identity_latest = {
      match_type: verdict.match_type || baselineIdentity.match_type,
      corroboration: corroboration.map(c => ({ source: c.source, detail: c.detail, matched: c.matched })),
      audited_at: new Date().toISOString()
    };
    if (corroboration.length > 0) {
      result.identity.corroborated_after += 1;
      for (const c of corroboration) result.identity.by_source[c.source] = (result.identity.by_source[c.source] || 0) + 1;
      if (corroboration.some(c => c.source === 'EBAY_ITEM_GTIN_CORROBORATED')) result.identity.gtin_catalog_links += 1;
    }

    const shipping = evaluateShippingEvidence({
      shippingOptions: item.shipping_options,
      browseDeliveryEvidence: item.shipping_evidence?.browse_delivery || null
    });
    const snapshot = evidenceSnapshot({ item, identity: { ...baselineIdentity, status: verdict.status, corroboration }, shipping, delivery, index: { partNumber: record.part_number } });

    if (verdict.decision === 'ACCEPT') {
      const key = ebayOfferKey(item.item_id, record.marketplace, record.part_number);
      if (activeKeys.has(key) || acceptedKeys.has(key)) {
        markRecovered(ledger, { part_number: record.part_number, marketplace: record.marketplace }, { store_key: key, note: 'ALREADY_ACTIVE' });
        continue;
      }
      const strategy = record.evidence_strategy || 'STORED_EVIDENCE';
      accepted.push({
        ...verdict.offer,
        part_number: record.part_number,
        marketplace: record.marketplace,
        marketplaceId: record.marketplace,
        match_type: verdict.match_type,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        evidence: {
          ...(verdict.offer.evidence || {}),
          strategy: 'PRODUCT_IDENTITY_RECOVERY',
          wave: '8G',
          identity_corroboration: corroboration.map(c => c.source)
        },
        first_seen_at: record.original_evidence_at || new Date().toISOString(),
        recovered_at: new Date().toISOString(),
        recovered_from: 'NEEDS_EVIDENCE_LEDGER',
        source: 'WAVE8G_IDENTITY_RECOVERY'
      });
      acceptedKeys.add(key);
      activeKeys.add(key);
      newActiveKeys.push(key);
      if (!activeParts.has(record.part_number)) {
        activeParts.add(record.part_number);
        newParts.add(record.part_number);
        result.activated_parts.push(record.part_number);
      }
      result.activations.total += 1;
      result.activations[record.marketplace] = (result.activations[record.marketplace] || 0) + 1;
      result.activations.by_strategy[strategy] = (result.activations.by_strategy[strategy] || 0) + 1;
      if (accepted.length >= 10) await flush();
      markRecovered(ledger, { part_number: record.part_number, marketplace: record.marketplace }, {
        store_key: key,
        note: `ACTIVATED_BY_IDENTITY_EVIDENCE:${strategy}`
      });
      continue;
    }

    const blocker = verdict.first_blocking_step || verdict.reason_codes?.[0] || 'UNKNOWN';
    result.blocked_reasons[blocker] = (result.blocked_reasons[blocker] || 0) + 1;
    // Old reasons are replaced, never appended: a reason that the new evidence
    // cleared must disappear from the ledger.
    markReviewed(ledger, record.key, {
      decision: verdict.decision,
      blocking_reason: blocker,
      reason_codes: verdict.reason_codes || [],
      evidence_missing: snapshot.missing,
      evidence_present: snapshot.present
    });
    if (result.examined % 50 === 0) saveNeedsEvidenceLedger(ledger, ledgerPath);
  }
  await flush();

  // --- Discovery pilot: catalog GTIN queries for parts without a purchase ---
  if (discover && searchBudget > 0) {
    const buyable = new Set((storeBefore.rows || [])
      .filter(row => row?.status === 'ACTIVE')
      .map(row => compact(row.part_number)));
    const gtinTargets = [];
    for (const [pn, record] of index.parts) {
      if (buyable.has(pn)) continue;
      if (!catalogParts.has(pn)) continue;
      const entry = record.gtins.find(g => g.sources.some(s => s !== 'EBAY_ACTIVE_EXACT_MPN' || g.item_ids.length === 0));
      if (entry) gtinTargets.push({ part_number: pn, gtin: entry.value.replace(/^0+/, ''), formatted: record.formatted });
    }
    const strategies = { GTIN_QUERY: { targets: gtinTargets.length, calls: 0, items: 0, accepted: 0, new_parts: 0 } };
    let calls = 0;
    for (const target of gtinTargets.slice(0, searchBudget)) {
      if (calls >= searchBudget) break;
      const meta = catalogParts.get(target.part_number);
      const res = await client.searchItems({
        partNumber: target.part_number,
        seller: 'ALL',
        marketplace: 'EBAY_NL',
        limit: 10,
        queryPlan: [target.gtin],
        catalogModels: []
      });
      calls += 1;
      strategies.GTIN_QUERY.calls += 1;
      if (!res?.success) continue;
      strategies.GTIN_QUERY.items += (res.items || []).length;
      const identityFacts = lookupIdentity(index, target.part_number);
      const classification = engine.classifyPart(target.part_number, [{
        part_number: target.part_number,
        description: meta.description,
        category: meta.category,
        models: identityFacts.models.length > 0 ? identityFacts.models : (modelsByPart.get(target.part_number) || []),
        gtins: identityFacts.gtins
      }]);
      for (const item of (res.items || [])) {
        const verdict = engine.evaluateOffer(item, target.part_number, classification);
        if (verdict.decision !== 'ACCEPT') continue;
        const key = ebayOfferKey(item.item_id, 'EBAY_NL', target.part_number);
        if (activeKeys.has(key)) continue;
        accepted.push({
          ...verdict.offer,
          part_number: target.part_number,
          marketplace: 'EBAY_NL',
          marketplaceId: 'EBAY_NL',
          match_type: verdict.match_type,
          decision: 'ACCEPT',
          status: 'ACTIVE',
          evidence: { ...(verdict.offer.evidence || {}), strategy: 'GTIN_DISCOVERY', wave: '8G' },
          first_seen_at: new Date().toISOString(),
          recovered_at: new Date().toISOString(),
          source: 'WAVE8G_GTIN_DISCOVERY'
        });
        activeKeys.add(key);
        newActiveKeys.push(key);
        strategies.GTIN_QUERY.accepted += 1;
        if (!activeParts.has(target.part_number)) {
          activeParts.add(target.part_number);
          newParts.add(target.part_number);
          strategies.GTIN_QUERY.new_parts += 1;
        }
        result.activations.total += 1;
        result.activations.EBAY_NL += 1;
        result.activations.by_strategy.GTIN_DISCOVERY = (result.activations.by_strategy.GTIN_DISCOVERY || 0) + 1;
      }
      await flush();
    }
    result.calls.search += calls;
    result.discovery = { strategies };
  }

  const ledgerAfter = saveNeedsEvidenceLedger(ledger, ledgerPath);
  const storeAfter = loadEbayStoreSummary(storePath);
  const quotaAfter = (live || discover) ? await client.getRateLimitQuota().catch(() => null) : null;
  result.http = { requests: { ...client.httpRequests }, cache_hits: { ...client.cacheHits } };
  result.store = {
    active_before: storeBefore.active,
    active_after: storeAfter.active,
    new_offers: newActiveKeys.length,
    new_parts: newParts.size,
    nl: storeAfter.nl,
    de: storeAfter.de
  };
  result.ledger_after = summarizeLedger(ledgerAfter);
  result.quota_after = quotaAfter?.search_quota || null;
  result.calls_avoided = {
    // One `getItem` per candidate was the only way to re-read these facts before.
    offline_adjudications: result.examined,
    estimated_saved_get_item: result.examined
  };
  const file = path.join(OUT, `run_${batchId}_${Date.now()}.json`);
  const { rows, ...storeSummary } = storeBefore;
  result.store_before = storeSummary;
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({
    file: path.relative(ROOT, file),
    candidates: result.candidates,
    examined: result.examined,
    index: result.index,
    identity: result.identity,
    activations: result.activations,
    blocked_reasons: result.blocked_reasons,
    delivery: result.delivery,
    calls: result.calls,
    store: result.store,
    ledger_after: result.ledger_after,
    discovery: result.discovery,
    quota_after: result.quota_after
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exit(1);
});
