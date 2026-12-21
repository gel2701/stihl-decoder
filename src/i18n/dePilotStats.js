/**
 * src/i18n/dePilotStats.js
 *
 * Phase DE-1 — Coverage numbers for the German pilot.
 *
 * All numbers are computed from the canonical database and the committed offer
 * stores. Nothing is estimated: when a value cannot be read, the field is null
 * and the page omits it instead of printing a guessed number.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { getSafeModelSlug } from '../publicationRules.js';
import { auditOffersByMarket } from '../affiliate/MarketContext.js';
import { getEbayOfferStorePath } from '../affiliate/AffiliateStoragePaths.js';
import { mergeGermanEvidenceIntoOffers, loadGermanEvidenceSnapshot } from '../affiliate/GermanRepositoryEvidence.js';
import { getDePublishedModels } from './dePublication.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const cache = new Map();

function readJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Loads every offer record that can reach the public surface.
 *
 * The eBay store is read from the store the application actually serves
 * (`AFFILIATE_DATA_DIR` / `EBAY_OFFER_STORE_PATH` / `RENDER_DISK_PATH` / 
 * `/var/data`, see AffiliateStoragePaths). On a host with a persistent disk that
 * is the production store, so the published coverage numbers describe the pages
 * a visitor can really open instead of the store committed to the repository.
 * The repository store remains the fallback when no runtime store exists.
 *
 * @returns {Array<Object>}
 */
export function loadCommittedOffers() {
  const amazon = readJson(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'));
  const runtimeEbayPath = getEbayOfferStorePath();
  const ebay = readJson(runtimeEbayPath) || readJson(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'));
  const offers = [];
  if (Array.isArray(amazon?.offers)) offers.push(...amazon.offers);
  if (Array.isArray(ebay?.offers)) offers.push(...ebay.offers);
  return offers;
}

/**
 * Collects the German pilot coverage. Cached per database instance.
 *
 * @param {Object} database
 * @returns {{ models: number, parts: number, sections: number, partsByModel: Array<Object>, offers: Object|null }}
 */
export function collectGermanPilotStats(database = {}) {
  const cacheKey = database && typeof database === 'object' ? database : null;
  if (cacheKey && cache.has(cacheKey)) return cache.get(cacheKey);

  const models = getDePublishedModels(database);
  const partNumbers = new Set();
  let sections = 0;
  const partsByModel = [];

  // Phase 133: count the same deduplicated sections/parts directly from the
  // resolved parts list. getSectionsForModel also clones and sorts every part
  // for display, which is unnecessary here and dominated the cold /de/ render.
  const countModelParts = (partList) => {
    const sectionDedup = new Map();
    let modelParts = 0;
    for (const part of partList) {
      if (!part || !part.part_number) continue;
      partNumbers.add(part.part_number);
      const targets = (Array.isArray(part.resolved_sections) && part.resolved_sections.length > 0)
        ? part.resolved_sections
        : [{ section_key: part.section_key || 'algemeen' }];
      for (const target of targets) {
        const key = target?.section_key || 'algemeen';
        let seen = sectionDedup.get(key);
        if (!seen) {
          seen = new Set();
          sectionDedup.set(key, seen);
        }
        const dedupKey = `${part.part_number}::${part.diagram_position || ''}`;
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          modelParts += 1;
        }
      }
    }
    return { sections: sectionDedup.size, modelParts };
  };

  for (const model of models) {
    let partList = PartCatalogResolver.getPartsForModel(model, null, null, database);
    if (partList.length === 0) {
      const configurations = PartCatalogResolver.getConfigurationsForModel(model, database);
      if (configurations.length > 0 && configurations[0].configuration_key) {
        partList = PartCatalogResolver.getPartsForModel(model, null, configurations[0].configuration_key, database);
      }
    }
    const counted = countModelParts(partList);
    sections += counted.sections;
    partsByModel.push({
      slug: getSafeModelSlug(model) || model.slug || model.id,
      model: model.model_name,
      category: model.category_slug,
      parts: counted.modelParts,
      sections: counted.sections
    });
  }

  // The numbers must describe what the pages can actually serve, so the same
  // read-only German evidence fallback used by the provider is applied here.
  const storePath = getEbayOfferStorePath();
  const rawCommittedOffers = loadCommittedOffers();
  const germanSnapshot = loadGermanEvidenceSnapshot({ records: rawCommittedOffers });
  const committedOffers = mergeGermanEvidenceIntoOffers(rawCommittedOffers, {
    storePath,
    snapshot: germanSnapshot
  }).offers;
  let offers = null;
  if (committedOffers.length > 0) {
    const marketAudit = auditOffersByMarket(committedOffers);
    offers = {
      ...marketAudit,
      // Active-in-both is the intersection that is confirmed for NL and DE.
      active_in_both: marketAudit.both
    };
  }

  const stats = {
    models: models.length,
    parts: partNumbers.size,
    sections,
    partsByModel,
    offers
  };

  if (cacheKey) cache.set(cacheKey, stats);
  return stats;
}

/**
 * Clears the cache (tests only).
 */
export function resetGermanPilotStatsCache() {
  cache.clear();
}
