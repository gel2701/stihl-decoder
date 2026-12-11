#!/usr/bin/env node
/**
 * scripts/de12_publication_audit.mjs
 *
 * Phase DE-12 — what the new German model pages make visible.
 *
 * Measures with the same render functions and the same offer gate as the live
 * pages: an offer counts as visible only when the German parts page would render
 * its direct buy button. The result separates
 *
 *   - documented parts per model,
 *   - parts with a direct Amazon.de button,
 *   - parts with a direct eBay.de button,
 *   - parts with any direct German channel,
 *   - DE-11 proofs that are now on a published German page,
 *   - parts whose first direct German buy option appears with this batch.
 *
 * Output: data/affiliate/de12_publication.json
 *
 * Usage:
 *   node scripts/de12_publication_audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The audit renders the real German pages, so it needs the real German tag and
// the affiliate output switched on. Other environments keep their own settings.
if (!process.env.AMAZON_ASSOCIATE_TAG_DE) process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
if (process.env.AFFILIATE_ENABLED === undefined) process.env.AFFILIATE_ENABLED = 'true';
// The registry serves direct offers only when the production activation flag is
// on. Production runs with it on, so the audit must measure the same surface.
if (process.env.AMAZON_DIRECT_ASIN_ENABLED === undefined) process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const { getDePublishedModels, DE12_MODEL_SLUGS } = await import('../src/i18n/dePublication.js');
const { renderGermanModelPartsPage } = await import('../src/components/de/GermanPages.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { getSafeModelSlug } = await import('../src/publicationRules.js');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

const normalize = value => String(value || '').replace(/[^0-9]/g, '');
const de12 = new Set(DE12_MODEL_SLUGS);

const database = readJson('data/stihl_database.json');
const amazon = readJson('data/affiliate/verified_amazon_registry.json');
const ebay = readJson('data/affiliate/ebay_offers.json');
const activation = readJson('data/affiliate/de11_activation.json');

const de11Asins = new Set();
for (const offer of (amazon.offers || [])) {
  if (/^DE-?11/i.test(String(offer?.german_delivery_activation?.phase || ''))) {
    de11Asins.add(offer.asin);
  }
}
const de11Offers = (amazon.offers || []).filter(offer => de11Asins.has(offer.asin));
const de11Parts = new Set(de11Offers.map(offer => normalize(offer.part_number)).filter(Boolean));

/** Parts with a direct German Amazon.de offer, as the German page gate sees it. */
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
  return { sections: sections.length, parts };
}

function measure(models) {
  const partSet = new Set();
  for (const model of models) {
    for (const partNumber of partsOf(model).parts) partSet.add(partNumber);
  }
  const amazonParts = [...partSet].filter(part => germanAmazonParts.has(part));
  const ebayParts = [...partSet].filter(part => germanEbayParts.has(part));
  const directParts = [...partSet].filter(part => germanAmazonParts.has(part) || germanEbayParts.has(part));
  const de11Visible = [...partSet].filter(part => de11Parts.has(part));
  const de11Direct = de11Visible.filter(part => germanAmazonParts.has(part) || germanEbayParts.has(part));
  return {
    models: models.length,
    documented_parts: partSet.size,
    amazon_de_parts: amazonParts.length,
    ebay_de_parts: ebayParts.length,
    direct_german_parts: directParts.length,
    de11_parts_visible: de11Visible.length,
    de11_parts_direct: de11Direct.length,
    part_numbers: partSet
  };
}

const published = getDePublishedModels(database);
const newModels = published.filter(model => de12.has(getSafeModelSlug(model)));
const oldModels = published.filter(model => !de12.has(getSafeModelSlug(model)));

const before = measure(oldModels);
const after = measure(published);
const batch = measure(newModels);

const firstDirectParts = [...batch.part_numbers]
  .filter(part => (germanAmazonParts.has(part) || germanEbayParts.has(part)))
  .filter(part => ![...before.part_numbers].includes(part));

const pageRows = [];
for (const model of newModels) {
  const html = renderGermanModelPartsPage(model, database);
  const directAmazon = (html.match(/amazon\.de\/dp\//g) || []).length;
  const directEbay = (html.match(/ebay\.[a-z.]+\/itm\//g) || []).length;
  const partsHtml = (html.match(/data-de-part="/g) || []).length;
  const searchOnly = (html.match(/data-de-shipping-unconfirmed="/g) || []).length;
  pageRows.push({
    slug: getSafeModelSlug(model),
    model: model.model_name,
    category_slug: model.category_slug,
    data_status: model.data_status || null,
    documented_parts: partsHtml,
    direct_amazon_buttons: directAmazon,
    direct_ebay_buttons: directEbay,
    shipping_search_notices: searchOnly,
    has_direct_german_button: directAmazon + directEbay > 0
  });
}

const report = {
  phase: 'DE-12',
  generated_at: new Date().toISOString(),
  source: {
    database: 'data/stihl_database.json',
    amazon: 'data/affiliate/verified_amazon_registry.json',
    ebay: 'data/affiliate/ebay_offers.json',
    activation: 'data/affiliate/de11_activation.json'
  },
  de11: {
    activated_offers: activation.activation?.offers_activated_for_germany ?? de11Offers.length,
    offers_in_registry: de11Offers.length,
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
    parts_with_first_direct_german_option: firstDirectParts.length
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
fs.writeFileSync(path.join(rootDir, 'data', 'affiliate', 'de12_publication.json'), `${JSON.stringify(report, null, 2)}\n`);

console.log(`Published German models: ${before.models} -> ${after.models} (+${batch.models})`);
console.log(`Documented parts on those pages: ${before.documented_parts} -> ${after.documented_parts}`);
console.log(`Parts with a direct German buy option: ${before.direct_german_parts} -> ${after.direct_german_parts}`);
console.log(`  Amazon.de: ${before.amazon_de_parts} -> ${after.amazon_de_parts}`);
console.log(`  eBay.de:   ${before.ebay_de_parts} -> ${after.ebay_de_parts}`);
console.log(`DE-11 proofs on a published German page: ${batch.de11_parts_visible} of ${report.de11.parts} parts`);
console.log(`DE-11 proofs with a direct German button: ${batch.de11_parts_direct}`);
console.log(`Parts with a first direct German option: ${firstDirectParts.length}`);
const withoutButton = pageRows.filter(row => !row.has_direct_german_button);
console.log(`New pages without a direct German button: ${withoutButton.length}${withoutButton.length ? ` (${withoutButton.map(row => row.slug).join(', ')})` : ''}`);
console.log('Written: data/affiliate/de12_publication.json');
