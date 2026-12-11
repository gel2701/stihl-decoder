#!/usr/bin/env node
/**
 * scripts/de13_coverage_completion.mjs
 *
 * Phase DE-13 — German coverage completion.
 *
 * Answers three questions with committed data only:
 *
 *  1. Which unpublished German model page turns the most remaining DE-11
 *     delivery proofs into a visible, directly buyable part? The batch of
 *     `src/i18n/dePublication.js` (DE13_MODEL_SLUGS) is selected here.
 *  2. What is the real state of the DE-11 parts that have no documented model
 *     catalog entry? Are they proven by a fitment in the knowledge bank, do
 *     they only point at cutting attachments, or is there no relation at all?
 *  3. How do the DE-12 numbers 267 and 271 relate? Both are computed from the
 *     same committed registry, record by record.
 *
 * Everything comes from the documented parts catalog (`PartCatalogResolver`),
 * the Amazon.de and eBay.de stores and the DE-11 activation log. No relation is
 * invented: a part belongs to a model only when that model's catalog lists it,
 * and a compatibility claim on a part page needs a fitment in the knowledge
 * bank.
 *
 * Output: data/affiliate/de13_coverage_completion.json
 *
 * Usage:
 *   node scripts/de13_coverage_completion.mjs [--out <path>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildModelPartIndex,
  isGermanDirectAmazonOffer,
  isGermanDirectEbayOffer,
  normalizePartNumber,
  selectDe11Offers
} from './de12_coverage_analysis.mjs';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';
import { getSafeModelSlug } from '../src/publicationRules.js';
import { DE_PILOT_MODELS, DE12_MODEL_SLUGS, DE13_MODEL_SLUGS } from '../src/i18n/dePublication.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

/**
 * A model enters the DE-13 batch only when all three hold. They keep the
 * German catalog free of thin pages and of pages without a single German buy
 * button, and they keep the batch additive: every page must bring at least
 * three parts that no German page showed before.
 */
export const DE13_THRESHOLDS = Object.freeze({
  documented_parts: 60,
  direct_german_parts: 15,
  first_german_direct_parts: 3
});

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

const normalizeKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Maps a fitment model (`model_id` / `model_name`) to the canonical model
 * record. The knowledge bank stores ids such as `ms_210`; the database stores
 * slugs such as `ms-210`. Only an exact normalised match counts.
 *
 * @param {Array<Object>} models
 * @returns {Map<string, Object>}
 */
export function buildCompatModelIndex(models) {
  const index = new Map();
  for (const model of models) {
    for (const key of [getSafeModelSlug(model), model.slug, model.model_id, model.model_name]) {
      const normalized = normalizeKey(key);
      if (normalized && !index.has(normalized)) index.set(normalized, model);
    }
  }
  return index;
}

/**
 * @param {Object} database
 * @param {Array<Object>} amazonOffers
 * @param {Array<Object>} ebayOffers
 * @param {Object} options
 * @returns {Object}
 */
export function buildCoverage(database, amazonOffers, ebayOffers, options = {}) {
  const publishedSlugs = new Set(DE_PILOT_MODELS.map(entry => entry.slug));
  const batchSlugs = new Set(options.batchSlugs || DE13_MODEL_SLUGS);
  const { byPart, models } = buildModelPartIndex(database);

  const amazonParts = new Set(
    (amazonOffers || []).filter(isGermanDirectAmazonOffer).map(offer => normalizePartNumber(offer.part_number)).filter(Boolean)
  );
  const ebayParts = new Set(
    (ebayOffers || []).filter(isGermanDirectEbayOffer).map(offer => normalizePartNumber(offer.part_number)).filter(Boolean)
  );
  const directParts = new Set([...amazonParts, ...ebayParts]);

  const { phases, offers: de11Offers } = selectDe11Offers(amazonOffers || []);
  const de11Parts = new Set(de11Offers.map(offer => normalizePartNumber(offer.part_number)).filter(Boolean));

  const publishedParts = new Set();
  // The DE-13 batch is already declared in the publication list. "First German
  // buy option" therefore has to be measured against the catalog without the
  // batch, not against the catalog that includes it.
  const baselineSlugs = new Set([...publishedSlugs].filter(slug => !batchSlugs.has(slug)));
  const baselineParts = new Set();
  for (const model of models) {
    if (!publishedSlugs.has(model.slug)) continue;
    for (const part of model.part_numbers) publishedParts.add(part);
  }
  for (const model of models) {
    if (!baselineSlugs.has(model.slug)) continue;
    for (const part of model.part_numbers) baselineParts.add(part);
  }

  const rows = models.map(model => {
    const parts = [...model.part_numbers];
    const direct = parts.filter(part => directParts.has(part));
    const firstDirect = direct.filter(part => !baselineParts.has(part));
    const de11 = parts.filter(part => de11Parts.has(part));
    const eligible = Boolean(
      model.category_slug
      && model.data_status !== 'EVIDENCE_STORE_LINKED'
      && model.parts >= DE13_THRESHOLDS.documented_parts
      && direct.length >= DE13_THRESHOLDS.direct_german_parts
      && firstDirect.length >= DE13_THRESHOLDS.first_german_direct_parts
    );
    return {
      slug: model.slug,
      model: model.model,
      category_slug: model.category_slug,
      data_status: model.data_status,
      german_published: publishedSlugs.has(model.slug),
      documented_parts: model.parts,
      de11_parts: de11.length,
      amazon_de_parts: parts.filter(part => amazonParts.has(part)).length,
      ebay_de_parts: parts.filter(part => ebayParts.has(part)).length,
      direct_german_parts: direct.length,
      first_german_direct_parts: firstDirect.length,
      eligible_for_batch: eligible,
      batch_member: batchSlugs.has(model.slug)
    };
  });

  const unpublished = rows.filter(row => !row.german_published);
  const candidates = unpublished
    .filter(row => row.de11_parts > 0 || row.first_german_direct_parts > 0)
    .sort((a, b) => (
      (b.first_german_direct_parts - a.first_german_direct_parts)
      || (b.de11_parts - a.de11_parts)
      || (b.ebay_de_parts - a.ebay_de_parts)
      || a.slug.localeCompare(b.slug)
    ));

  const batchRows = rows.filter(row => batchSlugs.has(row.slug)).sort((a, b) => (
    (b.first_german_direct_parts - a.first_german_direct_parts) || a.slug.localeCompare(b.slug)
  ));

  const batchPartSet = new Set();
  for (const model of models) {
    if (!batchSlugs.has(model.slug)) continue;
    for (const part of model.part_numbers) batchPartSet.add(part);
  }

  const de11OnBatch = [...batchPartSet].filter(part => de11Parts.has(part));
  const de11StillOut = [...de11Parts].filter(part => !publishedParts.has(part) && !batchPartSet.has(part));
  const stillOutByModel = new Map();
  for (const part of de11StillOut) {
    for (const model of (byPart.get(part) || [])) {
      if (!stillOutByModel.has(model.slug)) {
        stillOutByModel.set(model.slug, {
          slug: model.slug,
          model: model.model,
          category_slug: model.category_slug,
          data_status: model.data_status,
          documented_parts: model.parts,
          de11_parts: 0,
          direct_german_parts: 0,
          reason: model.data_status === 'EVIDENCE_STORE_LINKED'
            ? 'EVIDENCE_STORE_LINKED'
            : 'BELOW_DE13_THRESHOLD'
        });
      }
      const row = stillOutByModel.get(model.slug);
      row.de11_parts += 1;
      if (directParts.has(part)) row.direct_german_parts += 1;
    }
  }

  return {
    de11: {
      phases,
      offers: de11Offers.length,
      parts: de11Parts.size,
      parts_on_published_models: [...de11Parts].filter(part => publishedParts.has(part)).length,
      parts_on_batch_models: de11OnBatch.length,
      parts_still_outside_catalog: de11StillOut.length,
      parts_without_documented_model: [...de11Parts].filter(part => !byPart.has(part)).length
    },
    totals: {
      models_in_database: (database?.models || []).length,
      german_published_models: publishedSlugs.size,
      german_published_parts: publishedParts.size,
      amazon_de_direct_parts: amazonParts.size,
      ebay_de_direct_parts: ebayParts.size,
      direct_german_parts: directParts.size
    },
    thresholds: DE13_THRESHOLDS,
    batch: {
      models: batchRows.length,
      slugs: batchRows.map(row => row.slug),
      documented_parts: batchPartSet.size,
      direct_german_parts: [...batchPartSet].filter(part => directParts.has(part)).length,
      first_german_direct_parts: [...batchPartSet].filter(part => directParts.has(part) && !baselineParts.has(part)).length,
      de11_parts_visible: de11OnBatch.length,
      rows: batchRows
    },
    eligible_not_in_batch: unpublished
      .filter(row => row.eligible_for_batch && !row.batch_member)
      .map(row => row.slug),
    candidates: candidates.slice(0, 60),
    still_outside_catalog: [...stillOutByModel.values()]
      .sort((a, b) => b.de11_parts - a.de11_parts || a.slug.localeCompare(b.slug))
  };
}

/**
 * Triages the DE-11 parts that have no documented model catalog entry.
 *
 * The knowledge bank can still hold a fitment for such a part: the model-level
 * relation is documented, but the fitment has no resolved diagram section, so it
 * never enters a model's parts page. That distinction decides whether the German
 * part page may show a confirmed-compatibility list.
 *
 * @param {Object} database
 * @param {Array<Object>} amazonOffers
 * @param {Object} options
 * @returns {Object}
 */
export function buildRelationEvidence(database, amazonOffers, options = {}) {
  const batchSlugs = new Set(options.batchSlugs || DE13_MODEL_SLUGS);
  const publishedSlugs = new Set(DE_PILOT_MODELS.map(entry => entry.slug));
  const { byPart, models } = buildModelPartIndex(database);
  const compatIndex = buildCompatModelIndex(database?.models || []);
  const beforeBatchSlugs = new Set([...publishedSlugs].filter(slug => !batchSlugs.has(slug)));
  const afterBatchSlugs = new Set([...publishedSlugs, ...batchSlugs]);
  const { offers: de11Offers } = selectDe11Offers(amazonOffers || []);
  const de11Parts = [...new Set(de11Offers.map(offer => normalizePartNumber(offer.part_number)).filter(Boolean))];
  const unmapped = de11Parts.filter(part => !byPart.has(part));

  const rows = [];
  for (const part of unmapped) {
    const resolved = PartCatalogResolver.resolvePartNumber(part, database);
    const compatibleModels = resolved?.compatible_models || [];
    const mappedModels = [];
    for (const entry of compatibleModels) {
      const model = compatIndex.get(normalizeKey(entry.slug || entry.model_id || entry.model_name));
      if (model && !mappedModels.some(candidate => getSafeModelSlug(candidate) === getSafeModelSlug(model))) {
        mappedModels.push(model);
      }
    }
    const publishedCompat = mappedModels.filter(model => beforeBatchSlugs.has(getSafeModelSlug(model)));
    const publishedCompatAfterBatch = mappedModels.filter(model => afterBatchSlugs.has(getSafeModelSlug(model)));
    // A historical mismatch is checked against the exact ASIN, title and GTIN of
    // the DE-11 offers for this part, never against the part number alone.
    const conflicting = de11Offers
      .filter(offer => normalizePartNumber(offer.part_number) === part)
      .some(offer => checkHistoricalMismatch(
        part,
        offer.asin,
        offer.product_title || '',
        offer.ean_gtin || ''
      ).isMismatch === true);

    let classification;
    if (conflicting) classification = 'CONFLICTING_EVIDENCE';
    else if (mappedModels.length > 0) classification = 'PROVEN_FITMENT';
    else if (compatibleModels.length > 0) classification = 'FITMENT_WITHOUT_MACHINE_MODEL';
    else classification = 'NEEDS_EVIDENCE';

    rows.push({
      part_number: part,
      part_name: resolved?.part_name || null,
      part_page_resolves: Boolean(resolved?.part_number),
      fitment_models: compatibleModels.length,
      canonical_models: mappedModels.map(model => model.model_name),
      published_compatible_models: publishedCompat.map(model => getSafeModelSlug(model)),
      published_compatible_models_after_batch: publishedCompatAfterBatch.map(model => getSafeModelSlug(model)),
      classification,
      publishes_new_relation: false
    });
  }

  const counts = rows.reduce((acc, row) => {
    acc[row.classification] = (acc[row.classification] || 0) + 1;
    return acc;
  }, {});

  return {
    parts: rows.length,
    counts,
    resolvable_part_pages: rows.filter(row => row.part_page_resolves).length,
    reachable_before_batch: rows.filter(row => row.published_compatible_models.length > 0).length,
    reachable_after_batch: rows.filter(row => row.published_compatible_models_after_batch.length > 0).length,
    new_relations_published: 0,
    rows
  };
}

/**
 * Record-level reconciliation of the DE-12 Amazon.de numbers.
 *
 * The DE-12 report mentioned 267 extra Amazon.de parts while the store total
 * moved from 790 to 1.061 (+271). Both figures are correct against a different
 * definition, and this block shows which parts make the difference.
 *
 * @param {Object} database
 * @param {Array<Object>} amazonOffers
 * @param {Array<Object>} ebayOffers
 * @returns {Object}
 */
export function buildDe12Reconciliation(database, amazonOffers, ebayOffers) {
  const { models } = buildModelPartIndex(database);
  const amazonParts = new Set(
    (amazonOffers || []).filter(isGermanDirectAmazonOffer).map(offer => normalizePartNumber(offer.part_number)).filter(Boolean)
  );
  const ebayParts = new Set(
    (ebayOffers || []).filter(isGermanDirectEbayOffer).map(offer => normalizePartNumber(offer.part_number)).filter(Boolean)
  );
  const de12Slugs = new Set(DE12_MODEL_SLUGS);
  const de13Slugs = new Set(DE13_MODEL_SLUGS);
  // The 43 German models that existed before DE-12.
  const beforeSlugs = new Set(
    DE_PILOT_MODELS.map(entry => entry.slug).filter(slug => !de12Slugs.has(slug) && !de13Slugs.has(slug))
  );

  const partsOf = slugs => {
    const set = new Set();
    for (const model of models) {
      if (!slugs.has(model.slug)) continue;
      for (const part of model.part_numbers) set.add(part);
    }
    return set;
  };

  const before = partsOf(beforeSlugs);
  const batch = partsOf(de12Slugs);
  const batchAmazon = [...batch].filter(part => amazonParts.has(part));
  // A part that already had an Amazon.de or eBay.de button on one of the 43
  // older pages is not a first German buy option, even when the Amazon.de set
  // grows because only eBay.de covered it before.
  const alreadyDirectOnOldPage = batchAmazon.filter(part => before.has(part) && (amazonParts.has(part) || ebayParts.has(part)));
  const amazonBefore = [...before].filter(part => amazonParts.has(part));
  const amazonAfter = [...new Set([...before, ...batch])].filter(part => amazonParts.has(part));

  // Every figure that a DE-12 report could have quoted, with the definition it
  // belongs to. A part counts once per definition, never twice.
  const perPageButtonSum = [...batch].reduce((total, part) => (amazonParts.has(part)
    ? total + [...models].filter(model => de12Slugs.has(model.slug) && model.part_numbers.has(part)).length
    : total), 0);
  const firstDirectAnyChannel = [...batch].filter(part => (
    (amazonParts.has(part) || ebayParts.has(part)) && !before.has(part)
  )).length;
  const de11Parts = new Set(
    (amazonOffers || [])
      .filter(offer => /^DE-?11/i.test(String(offer?.german_delivery_activation?.phase || '')))
      .map(offer => normalizePartNumber(offer.part_number))
      .filter(Boolean)
  );

  const definitions = {
    new_unique_amazon_de_parts_on_the_batch: batchAmazon.length - alreadyDirectOnOldPage.length,
    amazon_de_set_growth: amazonAfter.length - amazonBefore.length,
    per_page_amazon_button_instances: perPageButtonSum,
    first_german_direct_option_any_channel: firstDirectAnyChannel,
    de11_parts_on_a_published_page: [...de11Parts].filter(part => before.has(part) || batch.has(part)).length
  };

  return {
    amazon_de_parts_on_batch_pages: batchAmazon.length,
    of_those_with_an_existing_direct_german_option: alreadyDirectOnOldPage.length,
    new_amazon_button_parts_without_any_earlier_direct_option: batchAmazon.length - alreadyDirectOnOldPage.length,
    amazon_de_parts_before: amazonBefore.length,
    amazon_de_parts_after: amazonAfter.length,
    amazon_de_parts_delta: amazonAfter.length - amazonBefore.length,
    definitions,
    explanation: 'The batch pages carry 457 parts with a direct Amazon.de button. 186 of them already had that button on one of the 43 older pages, so 271 parts are new to the German Amazon.de surface (790 + 271 = 1.061). A figure of 267 cannot be reproduced from the committed registry under any of the definitions above: the closest figures are 271 (unique new Amazon.de parts), 337 (button instances, a shared part counted once per page) and 378 (parts with a first German buy option on any channel).',
    count_matches_267: Object.values(definitions).includes(267),
    count_matches_271: definitions.amazon_de_set_growth === 271
  };
}

function main() {
  const outFlagIndex = process.argv.indexOf('--out');
  const outPath = outFlagIndex > -1
    ? path.resolve(rootDir, process.argv[outFlagIndex + 1])
    : path.join(rootDir, 'data', 'affiliate', 'de13_coverage_completion.json');

  const database = readJson('data/stihl_database.json');
  const amazon = readJson('data/affiliate/verified_amazon_registry.json');
  const ebay = readJson('data/affiliate/ebay_offers.json');

  const coverage = buildCoverage(database, amazon.offers || [], ebay.offers || []);
  const enrichment = buildRelationEvidence(database, amazon.offers || []);
  const reconciliation = buildDe12Reconciliation(database, amazon.offers || [], ebay.offers || []);

  const report = {
    phase: 'DE-13',
    generated_at: new Date().toISOString(),
    source: {
      database: 'data/stihl_database.json',
      amazon: 'data/affiliate/verified_amazon_registry.json',
      ebay: 'data/affiliate/ebay_offers.json',
      publication: 'src/i18n/dePublication.js'
    },
    coverage,
    enrichment: { ...enrichment, rows: summarizeRows(enrichment) },
    enrichment_detail: enrichment.rows,
    de12_reconciliation: reconciliation
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

  const { de11, batch, totals } = coverage;
  console.log(`DE-11 proofs: ${de11.parts} parts (${de11.offers} offers)`);
  console.log(`  on a published German page: ${de11.parts_on_published_models}`);
  console.log(`  on a DE-13 batch model:     ${de11.parts_on_batch_models}`);
  console.log(`  still outside the catalog:  ${de11.parts_still_outside_catalog}`);
  console.log(`  without documented model:   ${de11.parts_without_documented_model}`);
  console.log(`German catalog: ${totals.german_published_models} models, ${totals.german_published_parts} documented parts`);
  console.log(`DE-13 batch: ${batch.models} models, ${batch.first_german_direct_parts} first German direct options, ${batch.de11_parts_visible} DE-11 parts`);
  console.log(`\nEnrichment: ${enrichment.parts} parts without a catalog model — ${JSON.stringify(enrichment.counts)}`);
  console.log(`  reachable through a published compatible model: ${enrichment.reachable_before_batch} -> ${enrichment.reachable_after_batch}`);
  console.log(`  new relations published: ${enrichment.new_relations_published}`);
  console.log(`\nDE-12 reconciliation: ${reconciliation.amazon_de_parts_on_batch_pages} Amazon parts on batch pages, `
    + `${reconciliation.of_those_with_an_existing_direct_german_option} already direct, `
    + `${reconciliation.new_amazon_button_parts_without_any_earlier_direct_option} new; `
    + `${reconciliation.amazon_de_parts_before} -> ${reconciliation.amazon_de_parts_after} (+${reconciliation.amazon_de_parts_delta})`);
  console.log(`  definitions: ${JSON.stringify(reconciliation.definitions)}`);
  console.log(`  a count of 267 is reproducible from this data: ${reconciliation.count_matches_267}`);
  console.log(`\nWritten: ${path.relative(rootDir, outPath)}`);
}

function summarizeRows(enrichment) {
  return enrichment.rows
    .filter(row => row.classification !== 'PROVEN_FITMENT' || row.published_compatible_models_after_batch.length > 0)
    .slice(0, 40);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
