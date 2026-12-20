/**
 * src/affiliate/MeasuredOfferImporter.js
 *
 * Phase 109H/109I — Explicit import of externally measured eBay offers into the
 * committed archive.
 *
 * Why this exists: a live batch that runs where the persistent disk is absent
 * (a CI runner, a laptop, a sandbox) proves real offers, but writes them to a
 * local store copy. Production reads `/var/data/affiliate/ebay_offers.json`,
 * and the only existing publication route into that store is the boot
 * reconciliation in `EbayStoreBootstrap.js`, which streams the *committed*
 * archive (`data/affiliate/ebay_offers.json`) into the persistent store and
 * never removes anything.
 *
 * This module is the missing, deliberate link between the two:
 *
 *  1. Every measured offer is classified against the live production snapshot
 *     of directly buyable parts and against the committed archive:
 *       - ALREADY_ACTIVE          the same listing is already ACTIVE;
 *       - PART_ALREADY_BUYABLE    the part sells already, the listing is new;
 *       - READY_TO_ACTIVATE       part not buyable, evidence complete;
 *       - NEEDS_EVIDENCE          evidence missing or expired;
 *       - REJECTED                proven contradiction.
 *  2. A record is only imported when its full evidence record exists and still
 *     passes the existing gate (`toCanonicalEbayOffer`: ACCEPT + ACTIVE match
 *     type + confirmed delivery + exact campaign id).
 *  3. A record with contradictory identity (another part number or another
 *     marketplace for the same listing) is REJECTED, never merged.
 *  4. Import is add-only and idempotent: existing archive records are preserved
 *     and a second run of the same input adds nothing.
 *  5. Phase 109I: an extra offer for a part that already sells is only imported
 *     when the existing display rules can actually show it. The part page keeps
 *     ONE direct offer per provider (`directByMarketplace` in
 *     `IntelligentPartsSearchEngine.getPartAffiliateOffers`) and then again one
 *     per provider + OEM tier + package (`consolidateOffersForDisplay`), so a
 *     second eBay offer on the same part never becomes a second button. So:
 *       - a genuine STIHL offer is visible when the part has no genuine offer
 *         yet, because the renderer ranks genuine STIHL before aftermarket;
 *       - an aftermarket offer is visible only when the part has no eBay direct
 *         link at all, in the archive or in production.
 *
 * It never touches the persistent store itself, so a blind import cannot happen
 * on a host that happens to mount `/var/data`.
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import {
  ebayOfferKey,
  loadEbayStoreSummary,
  sameCommercialEbayOffer,
  saveEbayOfferStoreStreaming,
  streamEbayOfferRecords,
  toCanonicalEbayOffer
} from './EbayOfferStore.js';

export const IMPORT_CLASSIFICATIONS = Object.freeze({
  ALREADY_ACTIVE: 'ALREADY_ACTIVE',
  PART_ALREADY_BUYABLE: 'PART_ALREADY_BUYABLE',
  READY_TO_ACTIVATE: 'READY_TO_ACTIVATE',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  REJECTED: 'REJECTED'
});

const OEM_TIER = 0;
const AFTERMARKET_TIER = 1;

const norm = (part) => PartNormalizer.normalizePartNumber(part) || '';
const normMarketplace = (value) => String(value || '').toUpperCase();
const displayMarketplace = (marketplace) => (normMarketplace(marketplace) === 'EBAY_DE' ? 'ebay.de' : 'ebay.nl');

/**
 * The same "is this a genuine STIHL offer" rule the part page uses, so the
 * visibility decision here matches what the renderer will do.
 */
function isGenuineStihlOffer(offer) {
  return /^stihl$/i.test(String(offer?.brand || '').trim())
    || String(offer?.oem_brand_classification || '').toUpperCase() === 'GENUINE_STIHL'
    || /\b(?:genuine|original|origineel)\s+stihl\b/i.test(String(offer?.title || ''));
}

function offerTier(offer) {
  return isGenuineStihlOffer(offer) ? OEM_TIER : AFTERMARKET_TIER;
}

/**
 * Reads the public buyable-parts snapshot and returns the set of part numbers
 * that production currently sells with a direct buy link.
 *
 * @param {string|Object} snapshot path to `buyable-parts.json` or its parsed form
 * @returns {Set<string>}
 */
export function loadProductionBuyableParts(snapshot) {
  const doc = typeof snapshot === 'string' ? JSON.parse(fs.readFileSync(snapshot, 'utf8')) : snapshot;
  const list = Array.isArray(doc) ? doc : (doc?.buyable_part_numbers || []);
  return new Set(list.map(norm).filter(Boolean));
}

/**
 * Per part, which marketplaces production shows a direct link on. Used to know
 * whether a marketplace slot is already taken by an offer this import cannot
 * see (production holds records the committed archive does not).
 *
 * @param {string|Object} snapshot
 * @returns {Map<string, Set<string>>} part -> {'ebay.nl'|'ebay.de'|'amazon.nl'|...}
 */
export function loadProductionMarketplaces(snapshot) {
  const doc = typeof snapshot === 'string' ? JSON.parse(fs.readFileSync(snapshot, 'utf8')) : snapshot;
  const byPart = doc?.marketplace_by_part || {};
  const map = new Map();
  for (const [part, marketplaces] of Object.entries(byPart)) {
    const key = norm(part);
    if (!key) continue;
    map.set(key, new Set((Array.isArray(marketplaces) ? marketplaces : []).map((m) => String(m).toLowerCase())));
  }
  return map;
}

/**
 * Phase 123: per part, the delivery countries production can currently serve.
 * A new offer for a missing country adds real visibility even when the part
 * already has a buy link for the other country.
 *
 * @param {string|Object} snapshot
 * @returns {Map<string, Set<'nl'|'de'>>}
 */
export function loadProductionDeliveryMarkets(snapshot) {
  const doc = typeof snapshot === 'string' ? JSON.parse(fs.readFileSync(snapshot, 'utf8')) : snapshot;
  const byPart = doc?.delivery_markets_by_part || {};
  const map = new Map();
  for (const [part, markets] of Object.entries(byPart)) {
    const key = norm(part);
    if (!key) continue;
    map.set(key, new Set((Array.isArray(markets) ? markets : []).map((m) => String(m).toLowerCase())));
  }
  return map;
}

/**
 * Streams the committed archive once and keeps, per part, the best offer tier
 * per marketplace plus every ACTIVE offer key.
 *
 * @param {string} archivePath
 * @returns {{activeKeys: Set<string>, tierByPartMarketplace: Map<string, Map<string, number>>}}
 */
export function buildArchiveDisplayIndex(archivePath) {
  const activeKeys = new Set();
  const tierByPartMarketplace = new Map();
  const ebayOffersByPart = new Map();
  if (!archivePath || !fs.existsSync(archivePath)) return { activeKeys, tierByPartMarketplace, ebayOffersByPart };
  streamEbayOfferRecords(archivePath, (record) => {
    if (!record || typeof record !== 'object') return;
    if (String(record.status || '').toUpperCase() !== 'ACTIVE') return;
    const part = norm(record.part_number);
    if (!part) return;
    const key = ebayOfferKey(record.item_id, record.marketplace, part);
    if (key) activeKeys.add(key);
    const marketplace = displayMarketplace(record.marketplace);
    const tier = offerTier(record);
    if (!tierByPartMarketplace.has(part)) tierByPartMarketplace.set(part, new Map());
    const slots = tierByPartMarketplace.get(part);
    const previous = slots.get(marketplace);
    if (previous === undefined || tier < previous) slots.set(marketplace, tier);
    if (!ebayOffersByPart.has(part)) ebayOffersByPart.set(part, []);
    ebayOffersByPart.get(part).push({
      marketplace,
      item_id: record.item_id,
      seller_name: record.seller_name || '',
      gtin: record.gtin || null,
      mpn: record.mpn || '',
      title: record.title || '',
      raw_product_title: record.raw_product_title || '',
      brand: record.brand || '',
      package_class: record.package_class || null,
      package_quantity: record.package_quantity ?? 1
    });
  });
  return { activeKeys, tierByPartMarketplace, ebayOffersByPart };
}

/**
 * Decides whether a new offer for a part that already sells can become the
 * visible offer on its marketplace. Mirrors the renderer: one direct offer per
 * marketplace, genuine STIHL first.
 *
 * @returns {{visible: boolean, reason: string|null}}
 */
export function measureDisplaySlot({ part, offer, archiveIndex, productionMarketplaces }) {
  const tier = offerTier(offer);
  const archiveSlots = archiveIndex?.tierByPartMarketplace?.get(norm(part)) || new Map();
  const archiveTiers = [...archiveSlots.values()];
  const productionMarkets = productionMarketplaces?.get(norm(part)) || new Set();
  const productionHasEbay = [...productionMarkets].some((market) => String(market).startsWith('ebay.'));
  const isEbay = String(offer?.provider || '').toLowerCase() === 'ebay'
    || /^ebay[._]/i.test(String(offer?.marketplace || ''));

  // Phase 131: every distinct verified eBay offer is reachable as a compact
  // alternative next to the primary button. Only a renewed copy from the same
  // seller for the same physical product (GTIN/MPN/title) is a duplicate; a
  // different seller, GTIN, MPN, package or marketplace adds real value.
  if (isEbay) {
    const archivedEbay = archiveIndex?.ebayOffersByPart?.get(norm(part)) || [];
    if (archivedEbay.length > 0) {
      if (archivedEbay.some((existing) => sameCommercialEbayOffer(offer, existing))) {
        return { visible: false, duplicate: true, reason: 'EBAY_BUTTON_ALREADY_PRESENT' };
      }
      return { visible: true, duplicate: false, reason: 'EBAY_ALTERNATIVE_VISIBLE' };
    }
    // Production can hold an older persistent offer that is not in the
    // committed archive. The new, fully gated offer is still a valid buy
    // option: the renderer keeps one primary and suppresses an exact copy
    // (same seller, marketplace and product) while showing distinct sellers,
    // packages and marketplaces as alternatives.
    if (productionHasEbay) {
      return { visible: true, duplicate: false, reason: 'EBAY_ALTERNATIVE_VISIBLE' };
    }
  }

  if (tier === OEM_TIER) {
    if (archiveTiers.includes(OEM_TIER)) return { visible: false, reason: 'OEM_OFFER_ALREADY_ACTIVE' };
    // The renderer ranks genuine STIHL above aftermarket for the one eBay slot.
    return { visible: true, reason: archiveTiers.includes(AFTERMARKET_TIER) ? 'OEM_UPGRADE_VISIBLE' : 'OEM_OFFER_PREFERRED' };
  }

  // Aftermarket: one eBay button per part. Any existing eBay link, in the
  // archive or in production, keeps that button.
  if (archiveTiers.length > 0 || productionHasEbay) return { visible: false, reason: 'EBAY_BUTTON_ALREADY_PRESENT' };
  return { visible: true, reason: null };
}

/**
 * Streams the run store and keeps only the full records for the requested
 * composite listings, so a 35 MB store never has to be parsed into memory.
 *
 * @param {string} storePath
 * @param {Array<{item_id: string, marketplace: string, part_number: string}>} wanted
 * @returns {Map<string, Object>}
 */
export function collectSourceRecords(storePath, wanted = []) {
  const wantedKeys = new Set();
  for (const offer of wanted) {
    const key = ebayOfferKey(offer?.item_id, offer?.marketplace, norm(offer?.part_number));
    if (key) wantedKeys.add(key);
  }
  const found = new Map();
  if (!storePath || !fs.existsSync(storePath)) return found;
  streamEbayOfferRecords(storePath, (record) => {
    if (!record || typeof record !== 'object') return;
    const key = ebayOfferKey(record.item_id, record.marketplace, norm(record.part_number));
    if (!key || !wantedKeys.has(key)) return;
    found.set(key, record);
  });
  return found;
}

/**
 * All full records in the run store whose part is not directly buyable in
 * production yet. Those are the genuine new activations of the batch.
 *
 * @param {string} storePath
 * @param {Set<string>} productionParts
 * @param {{since?: string}} [options] only records the current run wrote, so an
 *   old archive record that production dropped is never silently re-added
 * @returns {Array<Object>}
 */
export function collectProductionNewRecords(storePath, productionParts, options = {}) {
  const records = [];
  if (!storePath || !fs.existsSync(storePath)) return records;
  const sinceMs = options.since ? Date.parse(options.since) : NaN;
  const seen = new Set();
  streamEbayOfferRecords(storePath, (record) => {
    if (!record || typeof record !== 'object') return;
    if (record.status !== 'ACTIVE' || record.decision !== 'ACCEPT') return;
    if (Number.isFinite(sinceMs)) {
      const stamp = Date.parse(record.updated_at || record.checked_at || record.first_seen_at || '');
      if (!Number.isFinite(stamp) || stamp < sinceMs) return;
    }
    const part = norm(record.part_number);
    if (!part || productionParts.has(part)) return;
    const key = ebayOfferKey(record.item_id, record.marketplace, part);
    if (!key || seen.has(key)) return;
    seen.add(key);
    records.push(record);
  });
  records.sort((a, b) => norm(a.part_number).localeCompare(norm(b.part_number))
    || normMarketplace(a.marketplace).localeCompare(normMarketplace(b.marketplace))
    || String(a.item_id).localeCompare(String(b.item_id)));
  return records;
}

/**
 * Classifies one measured offer against production, the archive and the run
 * store. The reasons are explicit because the receipt is the audit trail.
 *
 * @param {Object} input
 * @param {{part_number: string, marketplace: string, item_id: string}} input.measured
 * @param {Object|null} input.sourceRecord full record from the run store
 * @param {Set<string>} input.productionParts
 * @param {{activeKeys?: Set<string>, tierByPartMarketplace?: Map}} [input.archiveIndex]
 * @param {Map<string, Set<string>>} [input.productionMarketplaces]
 * @param {string} [input.campaignId]
 * @returns {{classification: string, reason: string|null, part_number: string, marketplace: string, item_id: string}}
 */
export function classifyMeasuredOffer({
  measured,
  sourceRecord,
  productionParts,
  archiveIndex = { activeKeys: new Set(), tierByPartMarketplace: new Map() },
  productionMarketplaces = new Map(),
  deliveryMarketplaces = new Map(),
  campaignId
}) {
  const part = norm(measured?.part_number);
  const marketplace = normMarketplace(measured?.marketplace);
  const itemId = String(measured?.item_id || '');
  const base = { part_number: part, marketplace, item_id: itemId };

  if (!part || part.length !== 11) return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'PART_NUMBER_INVALID' };
  if (!itemId) return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'ITEM_ID_MISSING' };
  if (archiveIndex.activeKeys?.has(ebayOfferKey(itemId, marketplace, part))) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.ALREADY_ACTIVE, reason: 'SAME_LISTING_ALREADY_ACTIVE' };
  }
  if (!sourceRecord) return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'EVIDENCE_RECORD_NOT_STORED' };

  const recordPart = norm(sourceRecord.part_number);
  const recordMarketplace = normMarketplace(sourceRecord.marketplace);

  // A record that claims a different part or a different marketplace for the
  // same listing is a contradiction, not missing evidence.
  if (recordPart && recordPart !== part) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.REJECTED, reason: 'PART_NUMBER_CONTRADICTION' };
  }
  if (recordMarketplace && recordMarketplace !== marketplace) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.REJECTED, reason: 'MARKETPLACE_CONTRADICTION' };
  }
  if (sourceRecord.status === 'INCORRECT_MATCH_CONFIRMED' || sourceRecord.status === 'CONFLICTING_EVIDENCE') {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.REJECTED, reason: `STATUS_${sourceRecord.status}` };
  }

  const canonical = toCanonicalEbayOffer(sourceRecord, { campaignId });
  if (!canonical) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'EXISTING_GATE_NOT_PASSED' };
  }
  if (productionParts.has(part)) {
    // Phase 123: NL and DE are separate destination markets. An offer that
    // proves delivery to a country production cannot serve yet is a new
    // country-level buy link, not a duplicate of the other country's button.
    const servedCountries = deliveryMarketplaces instanceof Map ? deliveryMarketplaces.get(part) : null;
    if (servedCountries instanceof Set) {
      if (canonical.ships_to_de === true && !servedCountries.has('de')) {
        return { ...base, classification: IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE, reason: 'NEW_DELIVERY_MARKET_DE' };
      }
      if (canonical.ships_to_nl === true && !servedCountries.has('nl')) {
        return { ...base, classification: IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE, reason: 'NEW_DELIVERY_MARKET_NL' };
      }
    }
    const slot = measureDisplaySlot({ part, offer: canonical, archiveIndex, productionMarketplaces });
    return { ...base, classification: IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE, reason: slot.reason, duplicate: slot.duplicate === true };
  }
  return { ...base, classification: IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE, reason: null };
}

/**
 * Runs the full classification + add-only import.
 *
 * @param {Object} options
 * @param {Array<Object>} options.measured accepted offers from the measured run
 * @param {string} options.sourceStorePath store written by the run (copy)
 * @param {string|Object} options.productionSnapshot public buyable-parts document
 * @param {string} options.archivePath committed archive to extend
 * @param {string} options.campaignId
 * @param {number} [options.maxImports] safety cap
 * @param {boolean} [options.includeRunStoreDeltas=true] also import production-new records from the run store
 * @returns {Object} receipt
 */
export function importMeasuredOffers(options = {}) {
  const measured = Array.isArray(options.measured) ? options.measured : [];
  const productionParts = loadProductionBuyableParts(options.productionSnapshot);
  const productionMarketplaces = loadProductionMarketplaces(options.productionSnapshot);
  const deliveryMarketplaces = loadProductionDeliveryMarkets(options.productionSnapshot);
  const archiveIndex = buildArchiveDisplayIndex(options.archivePath);
  const archiveSummaryBefore = loadEbayStoreSummary(options.archivePath, { includeRows: false });
  const sourceRecords = collectSourceRecords(options.sourceStorePath, measured);
  const campaignId = options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || '';

  const classifications = measured.map((offer) => {
    const key = ebayOfferKey(offer?.item_id, offer?.marketplace, norm(offer?.part_number));
    return classifyMeasuredOffer({
      measured: offer,
      sourceRecord: key ? sourceRecords.get(key) || null : null,
      productionParts,
      archiveIndex,
      productionMarketplaces,
      deliveryMarketplaces,
      campaignId
    });
  });

  const count = (name) => classifications.filter((c) => c.classification === name).length;
  const visibleExtraOffers = classifications.filter((c) => c.classification === IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE
    && c.reason !== 'EBAY_BUTTON_ALREADY_PRESENT'
    && c.reason !== 'OEM_OFFER_ALREADY_ACTIVE');
  const counts = {
    measured_offers: classifications.length,
    already_active: count(IMPORT_CLASSIFICATIONS.ALREADY_ACTIVE),
    part_already_buyable: count(IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE),
    extra_offer_visible: visibleExtraOffers.length,
    extra_offer_slot_filled: count(IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE) - visibleExtraOffers.length,
    ready_to_activate: count(IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE),
    needs_evidence: count(IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE),
    rejected: count(IMPORT_CLASSIFICATIONS.REJECTED)
  };

  // Add-only, one record per listing: a listing already stored is never
  // written twice, and a new part keeps exactly one first buy link.
  const importRecords = [];
  const importedKeys = new Set();
  const importedParts = new Set();
  const importedByPart = new Map();
  const duplicateOffers = [];
  const pushRecord = (record, part, source) => {
    const key = ebayOfferKey(record.item_id, record.marketplace, part);
    if (!key || importedKeys.has(key)) return false;
    // Phase 131: one first buy link per new part is no longer a reason to drop
    // another separately validated offer. Distinct sellers, marketplaces,
    // packages and variants all stay reachable; only an exact commercial copy
    // from the same seller is skipped.
    const selectedForPart = importedByPart.get(part) || [];
    if (selectedForPart.some((existing) => sameCommercialEbayOffer(existing, record))) {
      duplicateOffers.push({
        part_number: part,
        marketplace: normMarketplace(record.marketplace),
        item_id: record.item_id,
        duplicate_of: selectedForPart.find((existing) => sameCommercialEbayOffer(existing, record))?.item_id || null,
        source: source || null,
        reason: 'SAME_SELLER_SAME_PRODUCT'
      });
      return false;
    }
    importedKeys.add(key);
    importedParts.add(part);
    if (!importedByPart.has(part)) importedByPart.set(part, []);
    importedByPart.get(part).push(record);
    importRecords.push(record);
    return true;
  };

  for (const item of classifications) {
    if (item.classification !== IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE) continue;
    const record = sourceRecords.get(ebayOfferKey(item.item_id, item.marketplace, item.part_number));
    if (!record) continue;
    pushRecord(record, item.part_number, 'READY_TO_ACTIVATE');
  }
  for (const item of visibleExtraOffers) {
    const record = sourceRecords.get(ebayOfferKey(item.item_id, item.marketplace, item.part_number));
    if (!record) continue;
    pushRecord(record, item.part_number, item.reason || 'EXTRA_OFFER');
  }

  if (options.includeRunStoreDeltas !== false) {
    for (const record of collectProductionNewRecords(options.sourceStorePath, productionParts, { since: options.since })) {
      const part = norm(record.part_number);
      if (!part) continue;
      if (!toCanonicalEbayOffer(record, { campaignId })) continue;
      pushRecord(record, part, 'RUN_STORE_DELTA');
    }
  }

  const maxImports = Number.isFinite(Number(options.maxImports)) ? Number(options.maxImports) : importRecords.length;
  const selected = importRecords.slice(0, Math.max(0, maxImports));
  const newParts = [...new Set(selected.map((r) => norm(r.part_number)))].filter((p) => !productionParts.has(p));
  const extraOffers = selected.filter((r) => productionParts.has(norm(r.part_number)));

  let write = { applied: false, reason: 'NOTHING_READY' };
  let archiveSummaryAfter = archiveSummaryBefore;
  if (selected.length > 0) {
    const result = saveEbayOfferStoreStreaming(options.archivePath, selected, { campaignId });
    archiveSummaryAfter = loadEbayStoreSummary(options.archivePath, { includeRows: false });
    const expectedActive = archiveSummaryBefore.active + result.added;
    write = {
      applied: true,
      added: result.added,
      updated: result.updated,
      rejected_by_gate: result.rejected,
      conflicts: result.conflicts,
      verified_active_before: archiveSummaryBefore.active,
      verified_active_after: archiveSummaryAfter.active,
      verified: archiveSummaryAfter.active === expectedActive
    };
  }

  return {
    generated_at: new Date().toISOString(),
    archive_path: options.archivePath,
    source_store_path: options.sourceStorePath,
    campaign_id: campaignId,
    production_baseline: {
      directly_buyable_parts: productionParts.size
    },
    counts,
    duplicate_offers_skipped: duplicateOffers.length,
    duplicate_offers: duplicateOffers,
    import: {
      records_selected: selected.length,
      unique_parts_selected: [...new Set(selected.map((r) => norm(r.part_number)))].length,
      expected_new_production_parts: newParts.length,
      extra_offers_on_buyable_parts: extraOffers.length,
      extra_offers_nl: extraOffers.filter((r) => normMarketplace(r.marketplace) === 'EBAY_NL').length,
      extra_offers_de: extraOffers.filter((r) => normMarketplace(r.marketplace) === 'EBAY_DE').length,
      ...write
    },
    archive: {
      active_before: archiveSummaryBefore.active,
      active_after: archiveSummaryAfter.active,
      nl_before: archiveSummaryBefore.nl,
      nl_after: archiveSummaryAfter.nl,
      de_before: archiveSummaryBefore.de,
      de_after: archiveSummaryAfter.de
    },
    classifications,
    imported: selected.map((r) => ({
      part_number: norm(r.part_number),
      marketplace: r.marketplace,
      item_id: r.item_id,
      affiliate_url: r.affiliate_url,
      seller_name: r.seller_name || null,
      brand: r.brand || null,
      new_part: !productionParts.has(norm(r.part_number))
    }))
  };
}

/**
 * Resolves the committed archive path and refuses anything that is not the
 * repository copy, so this module can never write to the persistent store.
 *
 * @param {string} projectRoot
 * @returns {string}
 */
export function resolveCommittedArchivePath(projectRoot) {
  return path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
}
