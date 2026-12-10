#!/usr/bin/env node
/**
 * scripts/wave8_reconcile_commercial_stores.mjs
 *
 * Wave 8 — Production Affiliate Reconciliation.
 *
 * Why this exists: activation batches reported "new first buy links" that were
 * counted against the repository copy of the eBay store. The site does not read
 * that copy; it reads the persistent production store (`/var/data` on Render),
 * which is a different, larger set. Every commercial claim must therefore be
 * measured on the production store.
 *
 * This script:
 *   1. Measures the repository archive (offers, unique parts, duplicates, overlap).
 *   2. Reads the production coverage endpoint (aggregates only, no offer rows)
 *      and reports the real production numbers, or reports "not measured" when
 *      the endpoint is unavailable. It never guesses.
 *   3. Decomposes a wave delta against a "before" store: how many added offers,
 *      how many unique parts, how many parts already had a direct buy option, and
 *      how many were genuinely first buyable.
 *   4. Writes output/wave8/WAVE8_RECONCILIATION.json and a readable summary.
 *
 * Usage:
 *   node scripts/wave8_reconcile_commercial_stores.mjs
 *   node scripts/wave8_reconcile_commercial_stores.mjs --before-store /tmp/ebay_before.json
 *   node scripts/wave8_reconcile_commercial_stores.mjs --production <saved coverage json>
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayStoreSummary, streamEbayOfferRecords } from '../src/affiliate/EbayOfferStore.js';
import { resolveRuntimeActiveAmazonOffers } from '../src/databaseMonitor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave8');
const STORE_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
const AMAZON_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const CATALOG_PATH = path.join(ROOT, 'data', 'parts_catalog.json');
const PRODUCTION_URL = 'https://www.stihldecoder.nl/api/database-monitor/coverage.json';

const norm = (value) => PartNormalizer.normalizePartNumber(value) || String(value || '').replace(/[^0-9]/g, '');

function argVal(flag, fallback = null) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
}

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
}

async function readProduction(fileArg) {
  if (fileArg) {
    const doc = readJson(path.resolve(fileArg));
    return doc ? { source: 'file', data: doc } : { source: 'file', data: null, error: 'UNREADABLE' };
  }
  try {
    const response = await fetch(PRODUCTION_URL, { headers: { accept: 'application/json' } });
    if (!response.ok) return { source: 'url', data: null, error: `HTTP_${response.status}` };
    return { source: 'url', data: await response.json() };
  } catch (error) {
    return { source: 'url', data: null, error: error.message };
  }
}

/** Offers, unique parts, duplicate composite keys and item/part overlap in a store. */
function summarizeStore(filePath) {
  const summary = loadEbayStoreSummary(filePath, { includeRows: false });
  let records = 0;
  let active = 0;
  const keys = new Set();
  const duplicateKeys = [];
  const itemToParts = new Map();
  const partToItems = new Map();
  const activeParts = new Set();
  const marketplaces = {};

  streamEbayOfferRecords(filePath, (record) => {
    if (!record || typeof record !== 'object') return;
    records += 1;
    if (record.status !== 'ACTIVE') return;
    active += 1;
    const part = norm(record.part_number);
    const marketplace = String(record.marketplace || '').toUpperCase();
    const key = `${part}|${marketplace}|${record.item_id}`;
    if (keys.has(key)) duplicateKeys.push(key);
    keys.add(key);
    marketplaces[marketplace] = (marketplaces[marketplace] || 0) + 1;
    if (part) {
      activeParts.add(part);
      const itemKey = `${marketplace}|${record.item_id}`;
      if (!itemToParts.has(itemKey)) itemToParts.set(itemKey, new Set());
      itemToParts.get(itemKey).add(part);
      if (!partToItems.has(`${marketplace}|${part}`)) partToItems.set(`${marketplace}|${part}`, new Set());
      partToItems.get(`${marketplace}|${part}`).add(record.item_id);
    }
  });

  const listingsOnMultipleParts = [...itemToParts.entries()].filter(([, parts]) => parts.size > 1);
  const partsWithMultipleListings = [...partToItems.values()].filter((items) => items.size > 1).length;

  return {
    file: path.relative(ROOT, filePath),
    records,
    active_offers: active,
    marketplace_offers: marketplaces,
    unique_active_parts: activeParts.size,
    duplicate_composite_keys: duplicateKeys.length,
    listings_shared_across_parts: listingsOnMultipleParts.length,
    parts_with_multiple_listings: partsWithMultipleListings,
    active_parts: activeParts,
    unique_keys: keys.size,
    stream_active_offers: summary.active
  };
}

function amazonActiveParts() {
  const registry = readJson(AMAZON_PATH, { offers: [] });
  const offers = Array.isArray(registry?.offers) ? registry.offers : [];
  const active = resolveRuntimeActiveAmazonOffers(offers);
  const parts = new Set();
  const marketplaces = {};
  for (const offer of active) {
    const part = norm(offer.part_number);
    if (part) parts.add(part);
    const marketplace = offer.marketplace || 'unknown';
    marketplaces[marketplace] = (marketplaces[marketplace] || 0) + 1;
  }
  return { offers: active.length, parts, marketplaces };
}

/**
 * Decomposes the difference between the current store and a "before" store:
 * which offers and which parts are new, and how many of those parts already had
 * a direct buy option from Amazon or eBay.
 */
function decomposeDelta(beforePath, afterPath, amazonParts) {
  const before = summarizeStore(beforePath);
  const after = summarizeStore(afterPath);
  const beforeKeys = new Set();
  const beforeParts = before.active_parts;
  const activeOffers = [];

  streamEbayOfferRecords(afterPath, (record) => {
    if (!record || record.status !== 'ACTIVE') return;
    activeOffers.push({
      key: `${norm(record.part_number)}|${String(record.marketplace || '').toUpperCase()}|${record.item_id}`,
      part_number: norm(record.part_number),
      marketplace: String(record.marketplace || '').toUpperCase(),
      item_id: record.item_id,
      first_seen_at: record.first_seen_at || record.checked_at || null
    });
  });
  streamEbayOfferRecords(beforePath, (record) => {
    if (!record || record.status !== 'ACTIVE') return;
    beforeKeys.add(`${norm(record.part_number)}|${String(record.marketplace || '').toUpperCase()}|${record.item_id}`);
  });

  const addedOffers = activeOffers.filter((offer) => !beforeKeys.has(offer.key));
  const addedParts = new Set(addedOffers.map((offer) => offer.part_number).filter(Boolean));
  const alreadyAmazon = [...addedParts].filter((part) => amazonParts.has(part));
  const alreadyEbay = [...addedParts].filter((part) => beforeParts.has(part));
  const firstBuy = [...addedParts].filter((part) => !amazonParts.has(part) && !beforeParts.has(part));

  return {
    before: { active_offers: before.active_offers, unique_parts: before.unique_active_parts },
    after: { active_offers: after.active_offers, unique_parts: after.unique_active_parts },
    added_offers: addedOffers.length,
    added_offers_by_marketplace: addedOffers.reduce((acc, offer) => {
      acc[offer.marketplace] = (acc[offer.marketplace] || 0) + 1;
      return acc;
    }, {}),
    unique_parts_reached_by_added_offers: addedParts.size,
    added_parts_already_buyable_on_amazon: alreadyAmazon.length,
    added_parts_already_buyable_on_ebay: alreadyEbay.length,
    added_parts_first_buy_option: firstBuy.length,
    first_buy_part_numbers: firstBuy.sort(),
    measured_against: 'repository store (not the production store)'
  };
}

async function main() {
  const beforeStoreArg = argVal('--before-store', null);
  const productionArg = argVal('--production', null);

  const catalogDoc = readJson(CATALOG_PATH, { parts: [] });
  const catalogParts = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const amazon = amazonActiveParts();
  const repo = summarizeStore(STORE_PATH);
  const production = await readProduction(productionArg);

  const repoCombined = new Set([...amazon.parts, ...repo.active_parts]);

  const productionComparable = production.data
    ? {
      generated_at: production.data.generated_at,
      amazon_active_offers: production.data?.amazon?.active_offers ?? null,
      amazon_unique_parts: production.data?.amazon?.unique_parts ?? null,
      ebay_store_active_offers: production.data?.ebay?.store_active_offers ?? null,
      ebay_published_direct_offers: production.data?.ebay?.published_direct_offers ?? null,
      ebay_unique_parts: production.data?.ebay?.store_unique_parts ?? null,
      combined_parts_with_buy_option: production.data?.combined?.store_unique_parts_with_buy_option ?? null,
      published_combined_parts_with_buy_option: production.data?.combined?.published_unique_parts_with_buy_option ?? null,
      per_marketplace: production.data?.ebay?.marketplaces ?? null,
      gsc_priority_coverage: production.data?.gsc_priority_coverage ?? null
    }
    : null;

  const divergence = productionComparable
    ? {
      ebay_active_offers_production_minus_repo: productionComparable.ebay_store_active_offers === null
        ? null
        : productionComparable.ebay_store_active_offers - repo.active_offers,
      ebay_unique_parts_production_minus_repo: productionComparable.ebay_unique_parts === null
        ? null
        : productionComparable.ebay_unique_parts - repo.unique_active_parts,
      explanation: 'De productiestore is de meetbasis. Een positief verschil betekent dat de repository-copy aanbiedingen mist die productie al publiceert; een negatief verschil betekent dat de repository nieuwere aanbiedingen heeft die nog niet gepubliceerd zijn.'
    }
    : null;

  const delta = beforeStoreArg && fs.existsSync(path.resolve(beforeStoreArg))
    ? decomposeDelta(path.resolve(beforeStoreArg), STORE_PATH, amazon.parts)
    : null;

  const report = {
    schema_version: 'wave8-commercial-reconciliation-v1',
    generated_at: new Date().toISOString(),
    definitions: {
      active_offer: 'status ACTIVE in de persistente eBay-store',
      unique_part_with_buy_option: 'uniek onderdeelnummer met minimaal één directe Amazon- of eBay-link; een zoekfallback telt niet',
      first_buy_part: 'onderdeel dat vóór de batch geen enkele directe kooplink had',
      measurement_base: 'de actuele gecombineerde persistente productiestore, niet de repository-copy'
    },
    catalog_parts: catalogParts.length,
    repository: {
      ebay: {
        active_offers: repo.active_offers,
        marketplace_offers: repo.marketplace_offers,
        unique_active_parts: repo.unique_active_parts,
        duplicate_composite_keys: repo.duplicate_composite_keys,
        listings_shared_across_parts: repo.listings_shared_across_parts,
        parts_with_multiple_listings: repo.parts_with_multiple_listings
      },
      amazon: { active_offers: amazon.offers, marketplace_offers: amazon.marketplaces, unique_active_parts: amazon.parts.size },
      combined_unique_parts_with_buy_option: repoCombined.size
    },
    production: {
      source: production.source,
      error: production.error || null,
      values: productionComparable
    },
    divergence,
    wave_delta: delta,
    conclusions: []
  };

  if (delta) {
    report.conclusions.push(
      `De batch voegde ${delta.added_offers} aanbiedingen toe aan de repository-store, maar slechts ${delta.added_parts_first_buy_option} daarvan gaven een onderdeel zijn eerste directe kooplink.`
    );
    report.conclusions.push(
      `Van de ${delta.unique_parts_reached_by_added_offers} bereikte onderdelen hadden er ${delta.added_parts_already_buyable_on_amazon} al een Amazon-link en ${delta.added_parts_already_buyable_on_ebay} al een eBay-link.`
    );
    report.conclusions.push(
      'Het aantal aanbiedingen is dus geen eerste-kooplink-maatstaf; alleen unieke onderdelen zonder enige eerdere kooplink tellen.'
    );
  }
  if (divergence && divergence.ebay_active_offers_production_minus_repo !== null) {
    report.conclusions.push(
      `De productiestore en de repository-copy verschillen met ${divergence.ebay_active_offers_production_minus_repo} ACTIVE eBay-aanbiedingen; elke delta-claim moet daarom op productie worden gemeten.`
    );
  }
  if (!production.data) {
    report.conclusions.push(
      `Productiecijfers zijn niet gemeten (${production.error || 'onbekende fout'}); er zijn geen productiecijfers ingevuld.`
    );
  }

  writeJson(path.join(OUT_DIR, 'WAVE8_RECONCILIATION.json'), report);

  const lines = [
    '# Wave 8 — commerciële reconciliatie',
    '',
    `Gegenereerd: ${report.generated_at}`,
    '',
    '| Bron | ACTIVE eBay-aanbiedingen | Unieke eBay-onderdelen |',
    '| --- | ---: | ---: |',
    `| Repository-store | ${repo.active_offers} | ${repo.unique_active_parts} |`,
    productionComparable
      ? `| Productie (${production.source}) | ${productionComparable.ebay_store_active_offers} | ${productionComparable.ebay_unique_parts} |`
      : `| Productie | niet gemeten (${production.error || 'onbekend'}) | niet gemeten |`,
    '',
    `Amazon ACTIVE (runtime-poort): ${amazon.offers} aanbiedingen op ${amazon.parts.size} unieke onderdelen.`,
    `Gecombineerd in de repository: ${repoCombined.size} unieke onderdelen met een directe kooplink.`,
    ''
  ];
  if (delta) {
    lines.push(
      '## Golfdelta (repository)',
      '',
      `- Toegevoegde aanbiedingen: ${delta.added_offers} (${JSON.stringify(delta.added_offers_by_marketplace)})`,
      `- Unieke onderdelen in die aanbiedingen: ${delta.unique_parts_reached_by_added_offers}`,
      `- Daarvan al koopbaar op Amazon: ${delta.added_parts_already_buyable_on_amazon}`,
      `- Daarvan al koopbaar op eBay: ${delta.added_parts_already_buyable_on_ebay}`,
      `- Echte eerste kooplink: ${delta.added_parts_first_buy_option}`,
      ''
    );
  }
  lines.push('## Conclusies', '', ...report.conclusions.map((line) => `- ${line}`), '');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'WAVE8_RECONCILIATION.md'), lines.join('\n'), 'utf8');

  console.log(JSON.stringify({
    repository: report.repository,
    production: report.production,
    divergence,
    wave_delta: delta ? {
      added_offers: delta.added_offers,
      unique_parts: delta.unique_parts_reached_by_added_offers,
      already_amazon: delta.added_parts_already_buyable_on_amazon,
      already_ebay: delta.added_parts_already_buyable_on_ebay,
      first_buy: delta.added_parts_first_buy_option
    } : null
  }, null, 2));
}

main().catch((error) => {
  console.error('Wave 8 reconciliation failed:', error);
  process.exit(1);
});
