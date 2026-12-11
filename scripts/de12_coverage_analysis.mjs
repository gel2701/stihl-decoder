#!/usr/bin/env node
/**
 * scripts/de12_coverage_analysis.mjs
 *
 * Phase DE-12 — Amazon coverage analysis.
 *
 * Answers one question with committed data only: where do the German delivery
 * proofs of DE-11 land, and which unpublished German model page would turn the
 * most of them into a visible, directly buyable part?
 *
 * The mapping part -> model comes from the documented parts catalog
 * (`PartCatalogResolver`). Nothing is inferred: a part belongs to a model only
 * when that model's documented catalog lists it.
 *
 * Output: data/affiliate/de12_coverage_analysis.json
 *
 * Usage:
 *   node scripts/de12_coverage_analysis.mjs [--out <path>]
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

export const AMAZON_DE_MARKETPLACE = 'amazon.de';
export const EBAY_DE_MARKETPLACE = 'EBAY_DE';

function readJson(relativePath) {
  const full = path.join(rootDir, relativePath);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

export function normalizePartNumber(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

const isActive = offer => String(offer?.status || '').toUpperCase() === 'ACTIVE';

export function hasGermanDeliveryProof(offer) {
  return offer?.ships_to_de === true || offer?.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED';
}

export function isGermanDirectAmazonOffer(offer) {
  if (!offer || String(offer.marketplace || '').toLowerCase() !== AMAZON_DE_MARKETPLACE) return false;
  if (!isActive(offer)) return false;
  if (offer.public_display_blocked === true) return false;
  if (offer.pilot_active === false) return false;
  return hasGermanDeliveryProof(offer);
}

export function isGermanDirectEbayOffer(offer) {
  if (!offer || String(offer.marketplace || '').toUpperCase() !== EBAY_DE_MARKETPLACE) return false;
  if (!isActive(offer)) return false;
  if (offer.decision && offer.decision !== 'ACCEPT') return false;
  if (offer.is_direct === false) return false;
  return hasGermanDeliveryProof(offer);
}

/**
 * The offers whose German proof was written by DE-11: the activation log records
 * 874 offers, each carrying its own phase marker.
 *
 * @param {Array<Object>} offers
 * @returns {Array<Object>}
 */
export function selectDe11Offers(offers) {
  const phases = new Set();
  for (const offer of offers) {
    const phase = String(offer?.german_delivery_activation?.phase || '').toUpperCase();
    if (phase) phases.add(phase);
  }
  const de11Phases = [...phases].filter(phase => /^DE-?11/.test(phase));
  const selected = offers.filter(offer => {
    const phase = String(offer?.german_delivery_activation?.phase || '').toUpperCase();
    return de11Phases.includes(phase);
  });
  return { phases: [...phases].sort(), de11Phases: de11Phases.sort(), offers: selected };
}

/**
 * part number -> array of model rows whose documented catalog lists it.
 *
 * @param {Object} database
 * @returns {{ byPart: Map<string, Array<Object>>, models: Array<Object> }}
 */
export function buildModelPartIndex(database) {
  const byPart = new Map();
  const models = [];
  for (const model of (database?.models || [])) {
    const slug = getSafeModelSlug(model);
    const categorySlug = getSafeCategorySlug(model);
    if (!slug || !categorySlug) continue;

    const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    const partNumbers = new Set();
    for (const section of sections) {
      for (const part of (section.parts || [])) {
        const partNumber = normalizePartNumber(part?.part_number);
        if (partNumber) partNumbers.add(partNumber);
      }
    }

    const row = {
      slug,
      model: model.model_name,
      category_slug: categorySlug,
      data_status: model.data_status || null,
      nl_path: getSafeModelPath(model),
      parts: partNumbers.size,
      sections: sections.length,
      part_numbers: partNumbers
    };
    models.push(row);
    for (const partNumber of partNumbers) {
      if (!byPart.has(partNumber)) byPart.set(partNumber, []);
      byPart.get(partNumber).push(row);
    }
  }
  return { byPart, models };
}

function buildAnalysis(database, amazonOffers, ebayOffers) {
  const publishedSlugs = new Set(DE_PILOT_MODELS.map(entry => entry.slug));
  const { byPart, models } = buildModelPartIndex(database);

  const { phases, de11Phases, offers: de11Offers } = selectDe11Offers(amazonOffers);

  const amazonPartIndex = new Map();
  for (const offer of amazonOffers) {
    if (!isGermanDirectAmazonOffer(offer)) continue;
    const part = normalizePartNumber(offer.part_number);
    if (!part) continue;
    if (!amazonPartIndex.has(part)) amazonPartIndex.set(part, []);
    amazonPartIndex.get(part).push(offer);
  }

  const ebayPartIndex = new Map();
  for (const offer of ebayOffers) {
    if (!isGermanDirectEbayOffer(offer)) continue;
    const part = normalizePartNumber(offer.part_number);
    if (!part) continue;
    if (!ebayPartIndex.has(part)) ebayPartIndex.set(part, []);
    ebayPartIndex.get(part).push(offer);
  }

  const de11Parts = new Set();
  const de11Asins = new Set();
  const unmappedOffers = [];
  const publishedModelHits = [];
  const modelHits = new Map();

  for (const offer of de11Offers) {
    const part = normalizePartNumber(offer.part_number);
    if (!part) continue;
    de11Parts.add(part);
    de11Asins.add(offer.asin);
    const partModels = byPart.get(part) || [];
    if (partModels.length === 0) {
      unmappedOffers.push({ asin: offer.asin, part_number: part, title: offer.product_title || null });
      continue;
    }
    for (const model of partModels) {
      if (publishedSlugs.has(model.slug)) {
        publishedModelHits.push({ asin: offer.asin, part_number: part, model: model.model });
        continue;
      }
      if (!modelHits.has(model.slug)) modelHits.set(model.slug, new Set());
      modelHits.get(model.slug).add(part);
    }
  }

  const rows = [];
  for (const model of models) {
    const de11ModelParts = [];
    for (const partNumber of model.part_numbers) {
      if (de11Parts.has(partNumber)) de11ModelParts.push(partNumber);
    }
    const amazonParts = [];
    const ebayParts = [];
    const buyableParts = [];
    const firstDirectParts = [];
    for (const partNumber of model.part_numbers) {
      const hasAmazon = amazonPartIndex.has(partNumber);
      const hasEbay = ebayPartIndex.has(partNumber);
      if (hasAmazon) amazonParts.push(partNumber);
      if (hasEbay) ebayParts.push(partNumber);
      if (hasAmazon || hasEbay) buyableParts.push(partNumber);
      if (de11Parts.has(partNumber) && !hasEbay && (!hasAmazon || isDe11Part(partNumber))) {
        // The part is first buyable through DE-11 only when no eBay.de offer and
        // no earlier German Amazon proof existed.
        const priorAmazon = (amazonPartIndex.get(partNumber) || [])
          .some(offer => !de11Asins.has(offer.asin));
        if (!priorAmazon && !hasEbay) firstDirectParts.push(partNumber);
      }
    }

    rows.push({
      slug: model.slug,
      model: model.model,
      category_slug: model.category_slug,
      data_status: model.data_status,
      german_published: publishedSlugs.has(model.slug),
      nl_path: model.nl_path,
      de_model_path: publishedSlugs.has(model.slug) ? getDeModelPath(model) : null,
      de_parts_path: publishedSlugs.has(model.slug) ? getDeModelPartsPath(model) : null,
      documented_parts: model.parts,
      de11_parts: de11ModelParts.length,
      amazon_de_parts: amazonParts.length,
      ebay_de_parts: ebayParts.length,
      buyable_parts: buyableParts.length,
      first_direct_parts: firstDirectParts.length,
      de11_part_numbers: de11ModelParts
    });
  }

  // de11Parts membership is checked through the set above; helper kept explicit
  // so the predicate reads the same way as the other German gates.
  function isDe11Part(partNumber) {
    return de11Parts.has(partNumber);
  }

  const candidates = rows
    .filter(row => !row.german_published && row.documented_parts > 0)
    .sort((a, b) => (
      (b.first_direct_parts - a.first_direct_parts)
      || (b.de11_parts - a.de11_parts)
      || (b.ebay_de_parts - a.ebay_de_parts)
      || (b.buyable_parts - a.buyable_parts)
      || a.slug.localeCompare(b.slug)
    ));

  const published = rows.filter(row => row.german_published);

  return {
    generated_at: new Date().toISOString(),
    source: {
      database: 'data/stihl_database.json',
      amazon: 'data/affiliate/verified_amazon_registry.json',
      ebay: 'data/affiliate/ebay_offers.json',
      activation: 'data/affiliate/de11_activation.json'
    },
    de11: {
      activation_phases: phases,
      selected_phases: de11Phases,
      offers: de11Offers.length,
      unique_asins: de11Asins.size,
      unique_parts: de11Parts.size,
      parts_in_documented_catalog: [...de11Parts].filter(part => byPart.has(part)).length,
      parts_without_documented_model: [...de11Parts].filter(part => !byPart.has(part)).length,
      parts_on_published_german_models: new Set(publishedModelHits.map(hit => hit.part_number)).size,
      offers_on_published_german_models: publishedModelHits.length,
      parts_on_unpublished_models: new Set([...modelHits.values()].flatMap(set => [...set])).size,
      unmapped_offer_sample: unmappedOffers.slice(0, 20),
      unmapped_offer_count: unmappedOffers.length
    },
    totals: {
      models_in_database: (database?.models || []).length,
      models_with_parts: rows.filter(row => row.documented_parts > 0).length,
      german_published_models: published.length,
      german_published_parts: published.reduce((sum, row) => sum + row.documented_parts, 0),
      amazon_de_direct_parts: amazonPartIndex.size,
      ebay_de_direct_parts: ebayPartIndex.size
    },
    published,
    candidates
  };
}

function main() {
  const outFlagIndex = process.argv.indexOf('--out');
  const outPath = outFlagIndex > -1
    ? path.resolve(rootDir, process.argv[outFlagIndex + 1])
    : path.join(rootDir, 'data', 'affiliate', 'de12_coverage_analysis.json');

  const database = readJson('data/stihl_database.json');
  const amazon = readJson('data/affiliate/verified_amazon_registry.json');
  const ebay = readJson('data/affiliate/ebay_offers.json');
  const analysis = buildAnalysis(database, amazon?.offers || [], ebay?.offers || []);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(analysis, null, 2)}\n`);

  const { de11, totals } = analysis;
  console.log(`DE-11 offer phases: ${de11.activation_phases.join(', ')}`);
  console.log(`DE-11 offers: ${de11.offers} · ASINs ${de11.unique_asins} · parts ${de11.unique_parts}`);
  console.log(`Parts in a documented catalog: ${de11.parts_in_documented_catalog} · without model: ${de11.parts_without_documented_model}`);
  console.log(`Parts on published German models: ${de11.parts_on_published_german_models} (${de11.offers_on_published_german_models} offers)`);
  console.log(`Parts on unpublished models: ${de11.parts_on_unpublished_models}`);
  console.log(`Models: ${totals.models_in_database} in database, ${totals.models_with_parts} with parts, ${totals.german_published_models} German published`);
  console.log('\nTop 20 unpublished candidates (first-direct / DE-11 parts / eBay.de parts / parts):');
  for (const row of analysis.candidates.slice(0, 20)) {
    console.log(`  ${row.slug.padEnd(14)} ${String(row.model).padEnd(10)} ${String(row.first_direct_parts).padStart(4)} fd  ${String(row.de11_parts).padStart(4)} de11  ${String(row.ebay_de_parts).padStart(4)} ebay  ${String(row.documented_parts).padStart(4)} parts  [${row.data_status || '-'}]`);
  }
  console.log(`\nWritten: ${path.relative(rootDir, outPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
