/**
 * Phase 104 — Public Database Monitor (real coverage numbers only)
 *
 * Alle cijfers komen uit de bestaande databestanden en de canonieke database.
 * Ontbrekende bestanden worden als "niet gemeten" gemarkeerd, nooit als 0.
 * Er worden geen individuele serienummers, klantgegevens of vertrouwelijke
 * gegevens gepubliceerd; alleen aantallen en de datum van de laatste update.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DATABASE_MONITOR_PATH, PRIMARY_ORIGIN } from './config.js';
import { generateSitemapXml } from './components/SitemapGenerator.js';
import { getAllIndexablePartsList } from './seo/PartIndexationRegistry.js';
import { getPublishedCategories } from './publicationRules.js';

export { DATABASE_MONITOR_PATH };

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TRACKED_SOURCES = Object.freeze([
  {
    id: 'parts_catalog',
    label: 'Canonieke onderdelen',
    file: 'data/parts_catalog.json',
    description: 'Unieke STIHL-onderdeelnummers in de canonieke onderdelen catalogus.'
  },
  {
    id: 'model_part_fitments',
    label: 'Model-onderdeelkoppelingen',
    file: 'data/model_part_fitments.json',
    description: 'Gekoppelde combinaties van model, sectie en onderdeelnummer (gesharded opgeslagen).'
  },
  {
    id: 'verified_amazon_registry',
    label: 'Geverifieerde Amazon-records',
    file: 'data/affiliate/verified_amazon_registry.json',
    description: 'ASIN-records die de bestaande Two-Gate- en bewijscontroles hebben doorlopen.'
  },
  {
    id: 'ebay_offers',
    label: 'eBay-aanbiedingen',
    file: 'data/affiliate/ebay_offers.json',
    description: 'Aanbiedingen met een bewezen matchtype en bevestigde verzending naar Nederland.'
  }
]);

const MONITOR_CACHE_TTL_MS = 5 * 60 * 1000;
let monitorCache = null;

function readJsonFile(relativePath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8'));
  } catch {
    return null;
  }
}

function readUpdatedAt(relativePath) {
  try {
    return fs.statSync(path.join(ROOT_DIR, relativePath)).mtime;
  } catch {
    return null;
  }
}

function countSitemapUrls(database) {
  try {
    const xml = generateSitemapXml(PRIMARY_ORIGIN, database);
    const matches = xml.match(/<loc>/g);
    return matches ? matches.length : null;
  } catch {
    return null;
  }
}

/**
 * Verzamelt de dekking van de database. Alleen aantallen en datums.
 *
 * @param {object} database Canonieke database (`database.models`).
 * @param {object} options `cache: false` om de cache te omzeilen, `now` voor tests.
 */
export function collectDatabaseMonitorStats(database = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const useCache = options.cache !== false;

  if (useCache && monitorCache && now.getTime() - monitorCache.computedAt < MONITOR_CACHE_TTL_MS) {
    return monitorCache.stats;
  }

  const unavailable = [];
  const sources = [];

  const catalog = readJsonFile('data/parts_catalog.json');
  let canonicalPartCount = null;
  if (catalog && Array.isArray(catalog.parts)) {
    canonicalPartCount = Number.isFinite(catalog.parts_count)
      ? catalog.parts_count
      : catalog.parts.length;
  } else if (catalog && typeof catalog === 'object') {
    canonicalPartCount = Object.keys(catalog).length;
  }
  if (canonicalPartCount === null) unavailable.push('Canonieke onderdelen');

  const fitments = readJsonFile('data/model_part_fitments.json');
  const modelPartFitmentCount = fitments && Number.isFinite(fitments.fitments_count)
    ? fitments.fitments_count
    : null;
  if (modelPartFitmentCount === null) unavailable.push('Model-onderdeelkoppelingen');

  const verifiedRegistry = readJsonFile('data/affiliate/verified_amazon_registry.json');
  const verifiedAmazonOfferCount = verifiedRegistry && Array.isArray(verifiedRegistry.offers)
    ? verifiedRegistry.offers.length
    : null;
  if (verifiedAmazonOfferCount === null) unavailable.push('Geverifieerde Amazon-records');

  const ebayOffers = readJsonFile('data/affiliate/ebay_offers.json');
  const ebayTotalOffers = ebayOffers && ebayOffers.metrics && Number.isFinite(ebayOffers.metrics.total)
    ? ebayOffers.metrics.total
    : null;
  const ebayActiveOffers = ebayOffers && ebayOffers.metrics && Number.isFinite(ebayOffers.metrics.active)
    ? ebayOffers.metrics.active
    : null;
  if (ebayTotalOffers === null) unavailable.push('eBay-aanbiedingen');

  let indexableSeoPartCount = null;
  try {
    const list = getAllIndexablePartsList();
    indexableSeoPartCount = Array.isArray(list) ? list.length : null;
  } catch {
    indexableSeoPartCount = null;
  }
  if (indexableSeoPartCount === null) unavailable.push('Geïndexeerde SEO-onderdelen');

  const sitemapUrlCount = countSitemapUrls(database);
  if (sitemapUrlCount === null) unavailable.push('Sitemap-URL\'s');

  const modelCount = Array.isArray(database?.models) ? database.models.length : null;
  if (modelCount === null) unavailable.push('Modellen');

  let categoryCount = null;
  try {
    const categories = getPublishedCategories();
    categoryCount = Array.isArray(categories) ? categories.length : null;
  } catch {
    categoryCount = null;
  }
  if (categoryCount === null) unavailable.push('Categorieën');

  const sourceRows = TRACKED_SOURCES.map((source) => {
    const updatedAt = readUpdatedAt(source.file);
    return {
      ...source,
      updatedAt: updatedAt ? updatedAt.toISOString() : null
    };
  });

  const updateTimestamps = sourceRows
    .map((row) => (row.updatedAt ? new Date(row.updatedAt).getTime() : null))
    .filter((value) => Number.isFinite(value));
  const lastUpdateMs = updateTimestamps.length > 0 ? Math.max(...updateTimestamps) : null;
  const lastDataUpdate = lastUpdateMs ? new Date(lastUpdateMs).toISOString().slice(0, 10) : null;

  const stats = {
    generatedAt: now.toISOString(),
    lastDataUpdate,
    lastDataUpdateIso: lastUpdateMs ? new Date(lastUpdateMs).toISOString() : null,
    modelCount,
    categoryCount,
    canonicalPartCount,
    modelPartFitmentCount,
    indexableSeoPartCount,
    sitemapUrlCount,
    verifiedAmazonOfferCount,
    ebayTotalOffers,
    ebayActiveOffers,
    sources: sourceRows,
    unavailable
  };

  monitorCache = { computedAt: now.getTime(), stats };
  return stats;
}

export function resetDatabaseMonitorCache() {
  monitorCache = null;
}
