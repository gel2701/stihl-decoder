#!/usr/bin/env node
/**
 * scripts/de13_publication_audit.mjs
 *
 * Phase DE-13 — what the 77 new German model pages make visible.
 *
 * Measures with the same render functions and the same offer gate as the live
 * pages, exactly like the DE-12 audit. The batch is compared with the 70 German
 * models that were published before it.
 *
 * Output: data/affiliate/de13_publication.json
 *
 * Usage:
 *   node scripts/de13_publication_audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The audit renders the real German pages, so it needs the real German tag and
// the affiliate output switched on. Other environments keep their own settings.
if (!process.env.AMAZON_ASSOCIATE_TAG_DE) process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
if (process.env.AFFILIATE_ENABLED === undefined) process.env.AFFILIATE_ENABLED = 'true';
if (process.env.AMAZON_DIRECT_ASIN_ENABLED === undefined) process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const { getDePublishedModels, DE13_MODEL_SLUGS } = await import('../src/i18n/dePublication.js');
const { renderGermanModelPartsPage, renderGermanModelPage } = await import('../src/components/de/GermanPages.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { getSafeModelSlug } = await import('../src/publicationRules.js');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

const normalize = value => String(value || '').replace(/[^0-9]/g, '');
const de13 = new Set(DE13_MODEL_SLUGS);

const database = readJson('data/stihl_database.json');
const amazon = readJson('data/affiliate/verified_amazon_registry.json');
const ebay = readJson('data/affiliate/ebay_offers.json');
const activation = readJson('data/affiliate/de11_activation.json');

const de11Parts = new Set(
  (amazon.offers || [])
    .filter(offer => /^DE-?11/i.test(String(offer?.german_delivery_activation?.phase || '')))
    .map(offer => normalize(offer.part_number))
    .filter(Boolean)
);

const germanAmazonParts = new Set(
  (amazon.offers || [])
    .filter(offer => String(offer.marketplace || '').toLowerCase() === 'amazon.de')
    .filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE')
    .filter(offer => offer.public_display_blocked !== true && offer.pilot_active !== false)
    .filter(offer => offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED')
    .map(offer => normalize(offer.part_number))
    .filter(Boolean)
);

const germanEbayParts = new Set(
  (ebay.offers || [])
    .filter(offer => String(offer.marketplace || '').toUpperCase() === 'EBAY_DE')
    .filter(offer => offer.status === 'ACTIVE' && (!offer.decision || offer.decision === 'ACCEPT'))
    .filter(offer => offer.is_direct !== false)
    .filter(offer => offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED')
    .map(offer => normalize(offer.part_number))
    .filter(Boolean)
);

function partsOf(model) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const parts = new Set();
  for (const section of sections) {
    for (const part of (section.parts || [])) {
      const partNumber = normalize(part?.part_number);
      if (partNumber) parts.add(partNumber);
    }
  }
  return parts;
}

function measure(models, referenceParts) {
  const partSet = new Set();
  for (const model of models) {
    for (const partNumber of partsOf(model)) partSet.add(partNumber);
  }
  const amazonParts = [...partSet].filter(part => germanAmazonParts.has(part));
  const ebayParts = [...partSet].filter(part => germanEbayParts.has(part));
  const directParts = [...partSet].filter(part => germanAmazonParts.has(part) || germanEbayParts.has(part));
  const firstDirect = referenceParts
    ? directParts.filter(part => !referenceParts.has(part))
    : [];
  const firstAmazon = referenceParts
    ? amazonParts.filter(part => !referenceParts.has(part))
    : [];
  return {
    models: models.length,
    documented_parts: partSet.size,
    amazon_de_parts: amazonParts.length,
    ebay_de_parts: ebayParts.length,
    direct_german_parts: directParts.length,
    de11_parts_visible: [...partSet].filter(part => de11Parts.has(part)).length,
    de11_parts_direct: [...partSet].filter(part => de11Parts.has(part) && (germanAmazonParts.has(part) || germanEbayParts.has(part))).length,
    first_direct_german_parts: firstDirect.length,
    first_amazon_de_parts: firstAmazon.length,
    part_numbers: partSet
  };
}

const published = getDePublishedModels(database);
const batchModels = published.filter(model => de13.has(getSafeModelSlug(model)));
const beforeModels = published.filter(model => !de13.has(getSafeModelSlug(model)));

const before = measure(beforeModels);
const after = measure(published);
const batch = measure(batchModels, before.part_numbers);

const pageRows = [];
for (const model of batchModels) {
  const slug = getSafeModelSlug(model);
  const partsHtml = renderGermanModelPartsPage(model, database);
  const modelHtml = renderGermanModelPage(model, database);
  const relatedLinks = (modelHtml.match(/href="\/de\/[a-z-]+\/[a-z0-9-]+\/"/g) || []).length;
  pageRows.push({
    slug,
    model: model.model_name,
    category_slug: model.category_slug,
    data_status: model.data_status || null,
    documented_parts: (partsHtml.match(/data-de-part="/g) || []).length,
    direct_amazon_buttons: (partsHtml.match(/amazon\.de\/dp\//g) || []).length,
    direct_ebay_buttons: (partsHtml.match(/ebay\.[a-z.]+\/itm\//g) || []).length,
    shipping_search_notices: (partsHtml.match(/data-de-shipping-unconfirmed="/g) || []).length,
    related_model_links: relatedLinks,
    has_direct_german_button: /amazon\.de\/dp\/|ebay\.[a-z.]+\/itm\//.test(partsHtml)
  });
}

const report = {
  phase: 'DE-13',
  generated_at: new Date().toISOString(),
  source: {
    database: 'data/stihl_database.json',
    amazon: 'data/affiliate/verified_amazon_registry.json',
    ebay: 'data/affiliate/ebay_offers.json',
    activation: 'data/affiliate/de11_activation.json'
  },
  de11: {
    activated_offers: activation.activation?.offers_activated_for_germany ?? null,
    parts: de11Parts.size
  },
  before_published: {
    models: before.models,
    documented_parts: before.documented_parts,
    direct_german_parts: before.direct_german_parts,
    amazon_de_parts: before.amazon_de_parts,
    ebay_de_parts: before.ebay_de_parts
  },
  batch: {
    models: batch.models,
    documented_parts: batch.documented_parts,
    direct_german_parts: batch.direct_german_parts,
    amazon_de_parts: batch.amazon_de_parts,
    ebay_de_parts: batch.ebay_de_parts,
    de11_parts_visible: batch.de11_parts_visible,
    de11_parts_direct: batch.de11_parts_direct,
    parts_with_first_direct_german_option: batch.first_direct_german_parts,
    parts_with_first_amazon_de_option: batch.first_amazon_de_parts
  },
  after_published: {
    models: after.models,
    documented_parts: after.documented_parts,
    direct_german_parts: after.direct_german_parts,
    amazon_de_parts: after.amazon_de_parts,
    ebay_de_parts: after.ebay_de_parts,
    de11_parts_visible: after.de11_parts_visible,
    de11_parts_direct: after.de11_parts_direct
  },
  pages: pageRows
};

fs.mkdirSync(path.join(rootDir, 'data', 'affiliate'), { recursive: true });
fs.writeFileSync(path.join(rootDir, 'data', 'affiliate', 'de13_publication.json'), `${JSON.stringify(report, null, 2)}\n`);

console.log(`Published German models: ${before.models} -> ${after.models} (+${batch.models})`);
console.log(`Documented parts on those pages: ${before.documented_parts} -> ${after.documented_parts}`);
console.log(`Parts with a direct German buy option: ${before.direct_german_parts} -> ${after.direct_german_parts}`);
console.log(`  Amazon.de: ${before.amazon_de_parts} -> ${after.amazon_de_parts}`);
console.log(`  eBay.de:   ${before.ebay_de_parts} -> ${after.ebay_de_parts}`);
console.log(`First German direct option: ${batch.first_direct_german_parts} (of which first Amazon.de: ${batch.first_amazon_de_parts})`);
console.log(`DE-11 proofs on a published German page: ${before.de11_parts_visible} -> ${after.de11_parts_visible}`);
const withoutButton = pageRows.filter(row => !row.has_direct_german_button);
console.log(`New pages without a direct German button: ${withoutButton.length}${withoutButton.length ? ` (${withoutButton.map(row => row.slug).join(', ')})` : ''}`);
const thinRelated = pageRows.filter(row => row.related_model_links < 2);
console.log(`New pages with fewer than 2 related model links: ${thinRelated.length}${thinRelated.length ? ` (${thinRelated.map(row => row.slug).join(', ')})` : ''}`);
console.log('Written: data/affiliate/de13_publication.json');
