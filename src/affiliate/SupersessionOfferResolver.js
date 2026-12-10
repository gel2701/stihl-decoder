/**
 * src/affiliate/SupersessionOfferResolver.js
 *
 * Integrates the canonical STIHL supersession ledger (data/parts_supersessions.json)
 * with verified Amazon and eBay affiliate registries.
 *
 * Guarantees:
 *   - Only PROVENANCE_RECONFIRMED, public_active, non-unresolved-scope relations are surfaced.
 *   - Explicitly exposes version, serial-number, and model differences between the superseded
 *     and replacement part numbers.
 *   - Never presents a replacement part misleadingly as the identical original part number:
 *     every returned offer carries match_type = 'VERIFIED_REPLACEMENT' and explicit replacement metadata.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { defaultVerifiedOfferRegistry } from './VerifiedOfferRegistry.js';
import { loadEbayCachedOffers } from './EbayOfferStore.js';
import { getEbayOfferStorePath } from './AffiliateStoragePaths.js';
import { AMAZON_MARKETPLACE_TAGS } from '../search/IntelligentPartsSearchEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_SUPERSESSIONS_PATH = path.join(ROOT, 'data', 'parts_supersessions.json');

let cachedRelations = null;
let cachedRelationsMap = null;
let cachedEbayStoreCache = { storePath: null, mtimeMs: null, deMtimeMs: null, map: null };

function safeMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function getCachedEbayOffers(storePath) {
  const dePath = path.join(path.dirname(storePath), 'de_ebay_evidence.json');
  const mtimeMs = safeMtimeMs(storePath);
  const deMtimeMs = safeMtimeMs(dePath);
  if (
    cachedEbayStoreCache.map instanceof Map &&
    cachedEbayStoreCache.storePath === storePath &&
    cachedEbayStoreCache.mtimeMs === mtimeMs &&
    cachedEbayStoreCache.deMtimeMs === deMtimeMs
  ) {
    return cachedEbayStoreCache.map;
  }
  const map = loadEbayCachedOffers(storePath);
  cachedEbayStoreCache = { storePath, mtimeMs, deMtimeMs, map };
  return map;
}

/**
 * Loads canonical STIHL supersession relations from data/parts_supersessions.json.
 * @param {string} [filePath]
 * @returns {Array<Object>}
 */
export function loadSupersessionRelations(filePath = DEFAULT_SUPERSESSIONS_PATH) {
  if (filePath === DEFAULT_SUPERSESSIONS_PATH && cachedRelations !== null) {
    return cachedRelations;
  }
  try {
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const rels = Array.isArray(doc?.relations) ? doc.relations : [];
    if (filePath === DEFAULT_SUPERSESSIONS_PATH) {
      cachedRelations = rels;
      cachedRelationsMap = null;
    }
    return rels;
  } catch {
    return [];
  }
}

/**
 * Formats human-readable difference and scope notes between an old and replacement part execution.
 * @param {Object} rel
 * @returns {string}
 */
export function formatSupersessionDifferenceNl(rel) {
  if (!rel || typeof rel !== 'object') return '';
  const parts = [];
  if (rel.scope?.serial_condition?.serial) {
    parts.push(`Vervanging geldt vanaf serienummer ${rel.scope.serial_condition.serial} (${rel.scope.serial_condition.raw_text || 'officiële STIHL TI'}).`);
  } else if (Array.isArray(rel.scope?.model_ids) && rel.scope.model_ids.length > 0) {
    parts.push(`Gedocumenteerde toepasselijkheid voor: ${rel.scope.model_ids.map(m => m.toUpperCase().replace(/_/g, ' ')).join(', ')}.`);
  }
  if (rel.source_text) {
    parts.push(`Officiële toelichting (${rel.source_document || 'STIHL TI'}): "${rel.source_text}".`);
  }
  parts.push('Let op: dit betreft het officiële opvolgende onderdeelnummer, niet het exact identieke oude nummer. Controleer uitvoering en serienummer voor montage.');
  return parts.join(' ');
}

/**
 * Checks if two canonical 11-digit part numbers belong to an explicit, provenance-reconfirmed
 * supersession relationship (in either direction).
 *
 * @param {string} partA
 * @param {string} partB
 * @param {Array<Object>} [relations]
 * @returns {Object|null}
 */
export function findProvenSupersessionBetween(partA, partB, relations = loadSupersessionRelations()) {
  const a = PartNormalizer.normalizePartNumber(partA);
  const b = PartNormalizer.normalizePartNumber(partB);
  if (!a || !b || a === b) return null;
  for (const rel of relations) {
    if (rel.provenance_status !== 'PROVENANCE_RECONFIRMED' || !rel.public_active) continue;
    if (rel.applicability === 'EVIDENCE_ONLY_SCOPE_UNRESOLVED') continue;
    const f = PartNormalizer.normalizePartNumber(rel.from_part);
    const t = PartNormalizer.normalizePartNumber(rel.to_part);
    if ((f === a && t === b) || (f === b && t === a)) {
      return rel;
    }
  }
  return null;
}

/**
 * Resolves verified ACTIVE replacement offers for a superseded STIHL part number without altering
 * the underlying 1-to-1 registry metrics or presenting replacement listings as exact same-MPN hits.
 *
 * @param {string} rawPartNumber
 * @param {Object} [options]
 * @returns {Object}
 */
export function resolveVerifiedReplacementForPart(rawPartNumber, options = {}) {
  const pn = PartNormalizer.normalizePartNumber(rawPartNumber);
  if (!pn) return { has_supersession: false, replacement_offers: [] };

  let rel = null;
  if (!options.relations) {
    if (!cachedRelationsMap) {
      const rels = loadSupersessionRelations();
      const map = new Map();
      for (const r of rels) {
        if (r.provenance_status !== 'PROVENANCE_RECONFIRMED' || r.public_active !== true) continue;
        if (r.applicability === 'EVIDENCE_ONLY_SCOPE_UNRESOLVED') continue;
        const from = PartNormalizer.normalizePartNumber(r.from_part);
        if (from && !map.has(from)) map.set(from, r);
      }
      cachedRelationsMap = map;
    }
    rel = cachedRelationsMap.get(pn) || null;
  } else {
    rel = options.relations.find(r =>
      PartNormalizer.normalizePartNumber(r.from_part) === pn &&
      r.provenance_status === 'PROVENANCE_RECONFIRMED' &&
      r.public_active === true &&
      r.applicability !== 'EVIDENCE_ONLY_SCOPE_UNRESOLVED'
    ) || null;
  }
  if (!rel) {
    return { has_supersession: false, replacement_offers: [] };
  }

  const toPart = PartNormalizer.normalizePartNumber(rel.to_part);
  const toFormatted = PartNormalizer.formatPartNumber(toPart) || toPart;
  const fromFormatted = PartNormalizer.formatPartNumber(pn) || pn;
  const diffNote = formatSupersessionDifferenceNl(rel);

  const registry = options.verifiedRegistry || defaultVerifiedOfferRegistry;
  if (registry && registry.offers?.size === 0 && typeof registry.loadFromFile === 'function') {
    try { registry.loadFromFile(); } catch { /* ignore */ }
  }

  const offers = [];
  if (registry && typeof registry.getOffers === 'function') {
    const amCandidates = registry.getOffers(toPart).filter(o => o.status === 'ACTIVE');
    for (const o of amCandidates) {
      const mkt = String(o.marketplace || 'amazon.nl').toLowerCase();
      if (mkt === 'amazon.de' && o.shipping_to_nl_status !== 'SHIPS_TO_NL_CONFIRMED') continue;
      const tag = o.affiliate_tag || AMAZON_MARKETPLACE_TAGS[mkt] || AMAZON_MARKETPLACE_TAGS['amazon.nl'];
      offers.push({
        provider: 'amazon',
        marketplace: mkt,
        asin: o.asin,
        url: o.direct_affiliate_url || `https://www.${mkt}/dp/${o.asin}?tag=${encodeURIComponent(tag)}`,
        brand: o.brand || o.manufacturer || null,
        oem_brand_classification: o.oem_brand_classification || null,
        shipping_to_nl_status: o.shipping_to_nl_status || null,
        match_type: 'VERIFIED_REPLACEMENT',
        is_replacement_offer: true,
        is_verified: true,
        replaced_part_number: pn,
        replaced_part_formatted: fromFormatted,
        replacement_part_number: toPart,
        replacement_part_formatted: toFormatted,
        difference_summary_nl: diffNote,
        label: `Officiële vervanger (${toFormatted}) op ${mkt === 'amazon.de' ? 'Amazon.de' : 'Amazon.nl'}`
      });
    }
  }

  const ebMap = options.ebayCachedOffers || getCachedEbayOffers(options.ebayStorePath || getEbayOfferStorePath());
  if (ebMap instanceof Map && ebMap.has(toPart)) {
    const ebCandidates = (ebMap.get(toPart) || []).filter(o => o.status === 'ACTIVE' && o.ships_to_nl === true);
    for (const o of ebCandidates.slice(0, 2)) {
      const mkt = String(o.marketplace || 'ebay.nl').toLowerCase();
      offers.push({
        provider: 'ebay',
        marketplace: mkt,
        item_id: o.item_id,
        url: o.affiliate_url || o.itemAffiliateWebUrl,
        brand: o.brand || o.seller_name || null,
        seller_name: o.seller_name || null,
        match_type: 'VERIFIED_REPLACEMENT',
        is_replacement_offer: true,
        is_verified: true,
        replaced_part_number: pn,
        replaced_part_formatted: fromFormatted,
        replacement_part_number: toPart,
        replacement_part_formatted: toFormatted,
        difference_summary_nl: diffNote,
        label: `Officiële vervanger (${toFormatted}) op ${mkt === 'ebay.de' ? 'eBay.de' : 'eBay.nl'}`
      });
    }
  }

  return {
    has_supersession: true,
    relation: rel.relation || 'SUPERSEDED_BY',
    from_part: pn,
    from_part_formatted: fromFormatted,
    to_part: toPart,
    to_part_formatted: toFormatted,
    component: rel.component || null,
    applicability: rel.applicability,
    provenance_status: rel.provenance_status,
    source_document: rel.source_document || null,
    source_text: rel.source_text || null,
    scope: rel.scope || null,
    difference_summary_nl: diffNote,
    replacement_offers: offers
  };
}
