#!/usr/bin/env node
/**
 * scripts/de6_catalog_inventory.mjs
 *
 * Phase DE-6 — German catalog expansion inventory.
 *
 * Answers one question with committed data only: which models already published
 * on the Dutch site carry enough documented parts and confirmed German direct
 * offers to justify a German model + parts page?
 *
 * Priorities, in order:
 *   1. a measured German search query (the committed GSC snapshot, if present),
 *   2. the number of proven part numbers on the model's parts page,
 *   3. the number of parts with an ACTIVE Amazon.de or eBay.de offer whose
 *      German delivery is confirmed,
 *   4. the resulting number of parts that gain a direct German buy option.
 *
 * Nothing is inferred: an offer counts only when its own German shipping fact is
 * explicit, and a part counts only when the parts catalog really lists it.
 *
 * Usage:
 *   node scripts/de6_catalog_inventory.mjs [--out data/affiliate/de6_catalog_inventory.json]
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getSafeCategorySlug, getSafeModelSlug, getSafeModelPath } from '../src/publicationRules.js';
import { DE_PILOT_MODELS, getDeModelPath, getDeModelPartsPath } from '../src/i18n/dePublication.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const AMAZON_DE_MARKETPLACE = 'amazon.de';
const EBAY_DE_MARKETPLACE = 'EBAY_DE';
const REJECTED_OFFER_STATUSES = new Set([
  'INCORRECT_MATCH_CONFIRMED',
  'CONFLICTING_EVIDENCE',
  'ASIN_IDENTITY_UNVERIFIED',
  'INACTIVE',
  'REJECTED'
]);

function readJson(relativePath) {
  const full = path.join(rootDir, relativePath);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

/**
 * An Amazon.de offer is only a German direct offer when its own German delivery
 * fact is confirmed and the offer has not been adjudicated as a bad match.
 *
 * @param {Object} offer
 * @returns {boolean}
 */
export function isGermanDirectAmazonOffer(offer) {
  if (!offer || offer.marketplace !== AMAZON_DE_MARKETPLACE) return false;
  // Mirror VerifiedOfferRegistry.getActiveOffers(): only ACTIVE offers that are not
  // hidden from public display can become a direct link, so a suspended or staged
  // offer must never inflate the buyable-parts count.
  if (String(offer.status || '').toUpperCase() !== 'ACTIVE') return false;
  if (offer.public_display_blocked === true) return false;
  if (offer.pilot_active === false) return false;
  if (REJECTED_OFFER_STATUSES.has(String(offer.status).toUpperCase())) return false;
  return offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED';
}

/**
 * @param {Object} offer
 * @returns {boolean}
 */
export function isGermanDirectEbayOffer(offer) {
  if (!offer || offer.marketplace !== EBAY_DE_MARKETPLACE) return false;
  if (offer.status !== 'ACTIVE') return false;
  if (offer.decision && offer.decision !== 'ACCEPT') return false;
  return offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED';
}

function normalizePartNumber(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

/**
 * @returns {{ amazon: Map<string, number>, ebay: Map<string, number> }}
 */
export function loadGermanDirectOfferIndex() {
  const amazon = new Map();
  const ebay = new Map();

  const amazonRegistry = readJson('data/affiliate/verified_amazon_registry.json');
  for (const offer of (amazonRegistry?.offers || [])) {
    if (!isGermanDirectAmazonOffer(offer)) continue;
    const part = normalizePartNumber(offer.part_number);
    if (!part) continue;
    amazon.set(part, (amazon.get(part) || 0) + 1);
  }

  const ebayStore = readJson('data/affiliate/ebay_offers.json');
  for (const offer of (ebayStore?.offers || [])) {
    if (!isGermanDirectEbayOffer(offer)) continue;
    const part = normalizePartNumber(offer.part_number);
    if (!part) continue;
    ebay.set(part, (ebay.get(part) || 0) + 1);
  }

  return { amazon, ebay };
}

function buildInventory(database) {
  const deSlugs = new Set(DE_PILOT_MODELS.map(entry => entry.slug));
  const { amazon, ebay } = loadGermanDirectOfferIndex();
  const rows = [];

  for (const model of (database.models || [])) {
    const slug = getSafeModelSlug(model);
    const categorySlug = getSafeCategorySlug(model);
    if (!slug || !categorySlug) continue;
    if (model.data_status === 'EVIDENCE_STORE_LINKED') continue;

    const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    const partNumbers = new Set();
    for (const section of sections) {
      for (const part of (section.parts || [])) {
        const partNumber = normalizePartNumber(part?.part_number);
        if (partNumber) partNumbers.add(partNumber);
      }
    }

    let amazonParts = 0;
    let ebayParts = 0;
    let buyableParts = 0;
    for (const partNumber of partNumbers) {
      const hasAmazon = amazon.has(partNumber);
      const hasEbay = ebay.has(partNumber);
      if (hasAmazon) amazonParts += 1;
      if (hasEbay) ebayParts += 1;
      if (hasAmazon || hasEbay) buyableParts += 1;
    }

    rows.push({
      slug,
      model: model.model_name,
      category_slug: categorySlug,
      series_code: model.series_code || null,
      data_status: model.data_status || null,
      sections: sections.length,
      parts: partNumbers.size,
      amazon_de_parts: amazonParts,
      ebay_de_parts: ebayParts,
      buyable_parts: buyableParts,
      german_published: deSlugs.has(slug),
      nl_path: getSafeModelPath(model),
      de_path: deSlugs.has(slug) ? getDeModelPath(model) : null,
      de_parts_path: deSlugs.has(slug) ? getDeModelPartsPath(model) : null
    });
  }

  const published = rows.filter(row => row.german_published);
  const candidates = rows
    .filter(row => !row.german_published && row.parts > 0)
    .sort((a, b) => (
      (b.buyable_parts - a.buyable_parts)
      || (b.parts - a.parts)
      || a.slug.localeCompare(b.slug)
    ));

  return {
    generated_at: new Date().toISOString(),
    source: {
      database: 'data/stihl_database.json',
      amazon: 'data/affiliate/verified_amazon_registry.json',
      ebay: 'data/affiliate/ebay_offers.json'
    },
    totals: {
      models_in_database: (database.models || []).length,
      german_published_models: published.length,
      models_with_parts: rows.filter(row => row.parts > 0).length,
      candidates_with_parts: candidates.length,
      german_direct_amazon_parts: amazon.size,
      german_direct_ebay_parts: ebay.size
    },
    published,
    candidates
  };
}

function main() {
  const outFlagIndex = process.argv.indexOf('--out');
  const outPath = outFlagIndex > -1
    ? path.resolve(rootDir, process.argv[outFlagIndex + 1])
    : path.join(rootDir, 'data', 'affiliate', 'de6_catalog_inventory.json');

  const database = readJson('data/stihl_database.json');
  const inventory = buildInventory(database);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(inventory, null, 2)}\n`);

  const { totals } = inventory;
  console.log(`German published models: ${totals.german_published_models}`);
  console.log(`Models with a documented parts catalog: ${totals.models_with_parts}`);
  console.log(`Unpublished German candidates with parts: ${totals.candidates_with_parts}`);

  const current = inventory.published
    .slice()
    .sort((a, b) => b.buyable_parts - a.buyable_parts);
  console.log('\nPublished German models (parts / buyable parts):');
  for (const row of current) {
    console.log(`  ${row.slug.padEnd(12)} ${String(row.parts).padStart(4)} parts  ${String(row.buyable_parts).padStart(4)} buyable  (${row.amazon_de_parts} amazon.de, ${row.ebay_de_parts} ebay.de)`);
  }

  console.log('\nTop 25 candidates (parts / buyable parts):');
  for (const row of inventory.candidates.slice(0, 25)) {
    console.log(`  ${row.slug.padEnd(14)} ${String(row.parts).padStart(4)} parts  ${String(row.buyable_parts).padStart(4)} buyable  (${row.amazon_de_parts} amazon.de, ${row.ebay_de_parts} ebay.de)`);
  }

  console.log(`\nWritten: ${path.relative(rootDir, outPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
