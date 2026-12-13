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
import { mergeGermanEvidenceIntoOffers } from '../affiliate/GermanRepositoryEvidence.js';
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

  for (const model of models) {
    let modelSections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    if (modelSections.length === 0) {
      const configurations = PartCatalogResolver.getConfigurationsForModel(model, database);
      if (configurations.length > 0 && configurations[0].configuration_key) {
        modelSections = PartCatalogResolver.getSectionsForModel(model, null, configurations[0].configuration_key, database);
      }
    }
    let modelParts = 0;
    for (const section of modelSections) {
      sections += 1;
      for (const part of (section.parts || [])) {
        if (part?.part_number) {
          partNumbers.add(part.part_number);
          modelParts += 1;
        }
      }
    }
    partsByModel.push({
      slug: getSafeModelSlug(model) || model.slug || model.id,
      model: model.model_name,
      category: model.category_slug,
      parts: modelParts,
      sections: modelSections.length
    });
  }

  // The numbers must describe what the pages can actually serve, so the same
  // read-only German evidence fallback used by the provider is applied here.
  const committedOffers = mergeGermanEvidenceIntoOffers(loadCommittedOffers(), {
    storePath: getEbayOfferStorePath()
  }).offers;
  const offers = committedOffers.length > 0
    ? {
      ...auditOffersByMarket(committedOffers),
      // Active-in-both is the intersection that is confirmed for NL and DE.
      active_in_both: auditOffersByMarket(committedOffers).both
    }
    : null;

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
