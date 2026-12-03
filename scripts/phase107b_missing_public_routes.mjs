/**
 * scripts/phase107b_missing_public_routes.mjs
 *
 * Fase 107B — classificeert ieder ACTIVE-onderdeel dat (nog) geen publieke
 * kooproute heeft. Meet exact zoals de template meet en wijzigt niets:
 * geen activatie, geen marketplace-verzoek, geen poort versoepeld.
 *
 * Gebruik:
 *   node scripts/phase107b_missing_public_routes.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { normalizePartNumber } from '../src/seo/KeywordIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportsDir = path.join(rootDir, 'reports');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

function loadFitments() {
  const doc = readJson('data/model_part_fitments.json');
  const fitments = [];
  for (const shard of doc.shard_files) {
    const text = zlib.gunzipSync(fs.readFileSync(path.join(rootDir, 'data', shard))).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      fitments.push(JSON.parse(line));
    }
  }
  return fitments;
}

const database = {
  ...readJson('data/stihl_database.json'),
  parts: readJson('data/parts_catalog.json').parts,
  parts_model_configurations: readJson('data/parts_model_configurations.json').configurations,
  model_part_fitments: loadFitments()
};

const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');

const activationEnabled = process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false';
const amazonRegistry = new VerifiedOfferRegistry({ productionActivationAllowed: activationEnabled });
amazonRegistry.importRegistry(readJson('data/affiliate/verified_amazon_registry.json'));
const amazonOffers = readJson('data/affiliate/verified_amazon_registry.json').offers;
const ebayOffers = readJson('data/affiliate/ebay_offers.json').offers;

const activeAmazon = new Map();
for (const offer of amazonOffers) {
  const key = normalizePartNumber(offer.part_number);
  if (!key) continue;
  if (amazonRegistry.getActiveOffers(key).length > 0) activeAmazon.set(key, true);
}

const activeEbay = new Map();
for (const offer of ebayOffers) {
  if (offer.status !== 'ACTIVE') continue;
  const key = normalizePartNumber(offer.part_number);
  if (!key) continue;
  activeEbay.set(key, true);
}

const activeParts = new Set([...activeAmazon.keys(), ...activeEbay.keys()]);

// Publieke dekking exact zoals de template: per model de auto-gekozen configuratie.
// Daarnaast wordt gemeten wat een bezoeker via de gelinkte configuratietabs op
// dezelfde pagina kan openen; die standen zijn echte publieke pagina's met
// dezelfde koopknoppen en een link vanaf de modelpagina.
const pageCache = new Map();
function collectParts(sections, target) {
  for (const section of sections) {
    for (const part of section.parts) {
      const normalized = normalizePartNumber(part.part_number);
      if (normalized) target.add(normalized);
    }
  }
}

function pageFor(model) {
  const key = model.slug;
  if (pageCache.has(key)) return pageCache.get(key);
  const configurations = PartCatalogResolver.getConfigurationsForModel(model, database);
  let sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  let autoConfig = null;
  if (sections.length === 0 && configurations.length > 0) {
    autoConfig = configurations[0].configuration_key;
    sections = PartCatalogResolver.getSectionsForModel(model, null, autoConfig, database);
  }
  const partNumbers = new Set();
  collectParts(sections, partNumbers);

  const configurationViews = [];
  const configurationLinkedParts = new Set(partNumbers);
  for (const configuration of configurations) {
    const configSections = PartCatalogResolver.getSectionsForModel(model, null, configuration.configuration_key, database);
    const configParts = new Set();
    collectParts(configSections, configParts);
    for (const part of configParts) configurationLinkedParts.add(part);
    configurationViews.push({
      configuration_key: configuration.configuration_key,
      variant_key: configuration.variant_key || null,
      display_label: configuration.display_label,
      sections: configSections.length,
      parts: configParts.size
    });
  }

  // Verified uitvoeringen (varianten) met een eigen tab op deze pagina.
  const variantViews = [];
  const linkedParts = new Set(configurationLinkedParts);
  for (const variant of PartCatalogResolver.getVerifiedVariantsForModel(model, database)) {
    const variantSections = PartCatalogResolver.getSectionsForModel(model, variant.variant_key, null, database);
    const variantParts = new Set();
    collectParts(variantSections, variantParts);
    for (const part of variantParts) linkedParts.add(part);
    variantViews.push({
      variant_key: variant.variant_key,
      variant_name: variant.variant_name,
      sections: variantSections.length,
      parts: variantParts.size
    });
  }

  const entry = {
    slug: model.slug,
    canonical_model_id: PartCatalogResolver.resolveCanonicalModelId(model, database),
    variant_key: PartCatalogResolver.resolveVariantKey(model, database),
    configurations: configurations.length,
    auto_configuration: autoConfig,
    sections: sections.length,
    parts: partNumbers,
    linked_parts: linkedParts,
    configuration_linked_parts: configurationLinkedParts,
    configuration_views: configurationViews,
    variant_views: variantViews
  };
  pageCache.set(key, entry);
  return entry;
}

const publicModels = database.models.filter((model) => model.category_slug);
const pagesByCanonical = new Map();
for (const model of publicModels) {
  const page = pageFor(model);
  if (!pagesByCanonical.has(page.canonical_model_id)) pagesByCanonical.set(page.canonical_model_id, []);
  pagesByCanonical.get(page.canonical_model_id).push(page);
}

const union = new Set();
const linkedUnion = new Set();
for (const pages of pagesByCanonical.values()) {
  for (const page of pages) {
    for (const part of page.parts) union.add(part);
    for (const part of page.linked_parts) linkedUnion.add(part);
  }
}

const fitmentsByPart = new Map();
for (const fitment of database.model_part_fitments) {
  const key = normalizePartNumber(fitment.part_number);
  if (!key) continue;
  if (!fitmentsByPart.has(key)) fitmentsByPart.set(key, []);
  fitmentsByPart.get(key).push(fitment);
}

const partsByNumber = new Map(database.parts.map((part) => [part.part_number, part]));
const publicModelByCanonical = new Map(publicModels.map((m) => [PartCatalogResolver.resolveCanonicalModelId(m, database), m]));

const missing = [...activeParts].filter((part) => !union.has(part)).sort();
const missingAfterLinkedViews = [...activeParts].filter((part) => !linkedUnion.has(part)).sort();

const categories = {};
for (const partNumber of missing) {
  const fitments = fitmentsByPart.get(partNumber) || [];
  const part = partsByNumber.get(partNumber);
  const models = [...new Set(fitments.map((f) => f.canonical_model_id))];
  const variantKeys = [...new Set(fitments.map((f) => f.variant_key || 'base'))];
  const configurationKeys = [...new Set(fitments.map((f) => f.configuration_key || 'base'))];
  const scopes = [...new Set(fitments.map((f) => f.fitment_scope))];

  let category;
  const details = {};

  if (!part) {
    category = 'PART_NOT_IN_CATALOG';
  } else if (fitments.length === 0) {
    category = 'NO_FITMENT_ROWS';
  } else if (models.every((modelId) => !publicModelByCanonical.has(modelId))) {
    category = 'NO_PUBLIC_MODEL_RECORD';
    details.models_without_public_page = models;
  } else {
    const publicPages = models.flatMap((modelId) => pagesByCanonical.get(modelId) || []);
    details.public_pages = publicPages.map((page) => ({
      slug: page.slug,
      variant_key: page.variant_key,
      configurations: page.configurations,
      auto_configuration: page.auto_configuration,
      sections: page.sections,
      parts: page.parts.size
    }));
    const renderedOnConfigTab = publicPages.some((page) => page.configuration_linked_parts.has(partNumber));
    const renderedOnVariantTab = publicPages.some((page) => page.linked_parts.has(partNumber));
    if (renderedOnConfigTab) {
      category = 'REACHABLE_VIA_LINKED_CONFIGURATION_TAB';
      details.via = 'configuration_tab';
    } else if (renderedOnVariantTab) {
      category = 'REACHABLE_VIA_LINKED_VARIANT_TAB';
      details.via = 'variant_tab';
    } else if (publicPages.every((page) => page.sections === 0)) {
      category = 'MODEL_PAGE_EMPTY';
    } else {
      category = 'FILTERED_OUT_BY_VARIANT';
      details.page_configuration_views = publicPages.map((page) => page.configuration_views);
    }
  }

  const bucket = (categories[category] ||= { count: 0, parts: [] });
  bucket.count += 1;
  bucket.parts.push({
    part_number: partNumber,
    part_name: part ? part.part_name : null,
    amazon_active: activeAmazon.has(partNumber),
    ebay_active: activeEbay.has(partNumber),
    fitment_count: fitments.length,
    models,
    variant_keys: variantKeys,
    configuration_keys: configurationKeys,
    fitment_scopes: scopes,
    details
  });
}

const report = {
  schema_version: '1.0.0',
  phase: '107B',
  generated_at: new Date().toISOString(),
  policy: {
    measurement_only: true,
    note: 'Classificatie van ACTIVE-onderdelen zonder publieke kooproute; geen activatie, geen marketplace-verzoek, geen poort gewijzigd.'
  },
  totals: {
    active_parts: activeParts.size,
    public_parts: union.size,
    reachable_active_parts: [...activeParts].filter((p) => union.has(p)).length,
    missing_active_parts: missing.length,
    public_parts_including_linked_views: linkedUnion.size,
    reachable_active_parts_including_linked_views: [...activeParts].filter((p) => linkedUnion.has(p)).length,
    missing_active_parts_including_linked_views: missingAfterLinkedViews.length,
    missing_after_linked_views_sample: missingAfterLinkedViews.slice(0, 50)
  },
  categories: Object.fromEntries(
    Object.entries(categories).map(([name, bucket]) => [name, { count: bucket.count, parts: bucket.parts }])
  )
};

fs.mkdirSync(reportsDir, { recursive: true });
const outPath = path.join(reportsDir, 'phase107b_missing_public_routes.json');
fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('Phase 107B — ACTIVE-onderdelen zonder publieke kooproute');
console.log(`  ACTIVE-onderdelen           : ${report.totals.active_parts}`);
console.log(`  publiek bereikbaar          : ${report.totals.reachable_active_parts}`);
console.log(`  ontbrekend                  : ${report.totals.missing_active_parts}`);
console.log(`  bereikbaar incl. gelinkte tabs           : ${report.totals.reachable_active_parts_including_linked_views}`);
console.log(`  ontbrekend incl. gelinkte tabs           : ${report.totals.missing_active_parts_including_linked_views}`);
for (const [name, bucket] of Object.entries(report.categories)) {
  console.log(`  ${name.padEnd(36)}: ${bucket.count}`);
}
console.log(`  rapport                     : ${path.relative(rootDir, outPath)}`);
