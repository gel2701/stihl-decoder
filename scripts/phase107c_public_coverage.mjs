/**
 * scripts/phase107c_public_coverage.mjs
 *
 * Fase 107C — publieke dekking van ACTIVE-onderdelen, gemeten met dezelfde
 * methodiek als fase 107B (modelpagina's + gelinkte configuratie-/uitvoeringstabs)
 * plus de bestaande onderdeelnummerindex (/onderdeelnummer/ ->
 * /onderdeelnummer/stihl-<serie>/ -> /onderdeelnummer/<onderdeel>/), die in deze
 * fase bereikbaar is gemaakt voor geverifieerde ACTIVE-onderdelen zonder publiek
 * modelrecord of zonder fitmentrijen.
 *
 * Alleen meten: geen activatie, geen marketplace-verzoek, geen poort versoepeld.
 *
 * Gebruik:
 *   node scripts/phase107c_public_coverage.mjs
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
const {
  getVerifiedIndexedParts,
  getVerifiedPartsBySeries
} = await import('../src/parts/VerifiedPartNumberIndex.js');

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

// Fitments per canonical model, used to reconstruct which uitvoeringentabs
// phase 107B already rendered (only EXACT_VARIANT / MULTI_VARIANT_EXPLICIT rows).
// This keeps the 107B baseline measurable in the same run, so the phase 107C
// change (configuration-only uitvoeringen such as MS 201 T) is separated from
// the part-number index instead of being counted as one blur.
const fitmentsByCanonical = new Map();
for (const fitment of database.model_part_fitments) {
  if (!fitmentsByCanonical.has(fitment.canonical_model_id)) fitmentsByCanonical.set(fitment.canonical_model_id, []);
  fitmentsByCanonical.get(fitment.canonical_model_id).push(fitment);
}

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

  const canonicalId = PartCatalogResolver.resolveCanonicalModelId(model, database);
  const legacyVariantKeys = new Set(
    (fitmentsByCanonical.get(canonicalId) || [])
      .filter((f) => f.fitment_scope === 'EXACT_VARIANT' || f.fitment_scope === 'MULTI_VARIANT_EXPLICIT')
      .map((f) => String(f.variant_key || '').toLowerCase())
      .filter((key) => key && key !== 'base')
  );

  const variantViews = [];
  const linkedParts = new Set(configurationLinkedParts);
  const legacyLinkedParts = new Set(configurationLinkedParts);
  for (const variant of PartCatalogResolver.getVerifiedVariantsForModel(model, database)) {
    const variantSections = PartCatalogResolver.getSectionsForModel(model, variant.variant_key, null, database);
    const variantParts = new Set();
    collectParts(variantSections, variantParts);
    for (const part of variantParts) linkedParts.add(part);
    if (legacyVariantKeys.has(variant.variant_key)) {
      for (const part of variantParts) legacyLinkedParts.add(part);
    }
    variantViews.push({
      variant_key: variant.variant_key,
      variant_name: variant.variant_name,
      legacy_tab: legacyVariantKeys.has(variant.variant_key),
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
    legacy_linked_parts: legacyLinkedParts,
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
const legacyLinkedUnion = new Set();
const configLinkedUnion = new Set();
for (const pages of pagesByCanonical.values()) {
  for (const page of pages) {
    for (const part of page.parts) union.add(part);
    for (const part of page.linked_parts) linkedUnion.add(part);
    for (const part of page.legacy_linked_parts) legacyLinkedUnion.add(part);
    for (const part of page.configuration_linked_parts) configLinkedUnion.add(part);
  }
}

// Onderdeelnummerindex: series met minstens één geverifieerd ACTIVE-onderdeel
// worden vanaf /onderdeelnummer/ gelinkt; de onderdelenseriepagina linkt ieder
// onderdeel naar zijn eigen onderdeelnummerpagina (HTTP 200, noindex).
const verifiedIndex = getVerifiedIndexedParts();
const verifiedSeries = getVerifiedPartsBySeries();
const partIndexUnion = new Set(verifiedIndex.keys());

const fitmentsByPart = new Map();
for (const fitment of database.model_part_fitments) {
  const key = normalizePartNumber(fitment.part_number);
  if (!key) continue;
  if (!fitmentsByPart.has(key)) fitmentsByPart.set(key, []);
  fitmentsByPart.get(key).push(fitment);
}

const partsByNumber = new Map(database.parts.map((part) => [part.part_number, part]));
const publicModelByCanonical = new Map(publicModels.map((m) => [PartCatalogResolver.resolveCanonicalModelId(m, database), m]));

const modelReachable = [...activeParts].filter((part) => union.has(part));
const modelLinkedReachable = [...activeParts].filter((part) => linkedUnion.has(part));
const legacyLinkedReachable = [...activeParts].filter((part) => legacyLinkedUnion.has(part));
const configTabReachable = [...activeParts].filter((part) => configLinkedUnion.has(part));
const newVariantTabReachable = modelLinkedReachable.filter((part) => !legacyLinkedUnion.has(part));
const indexOnlyReachable = [...activeParts].filter((part) => partIndexUnion.has(part) && !linkedUnion.has(part));
const totalReachable = new Set([...legacyLinkedReachable, ...modelLinkedReachable, ...indexOnlyReachable]);
const stillMissing = [...activeParts].filter((part) => !totalReachable.has(part)).sort();

const categories = {};
for (const partNumber of stillMissing) {
  const fitments = fitmentsByPart.get(partNumber) || [];
  const part = partsByNumber.get(partNumber);
  const models = [...new Set(fitments.map((f) => f.canonical_model_id))];
  let category;
  if (!part) category = 'PART_NOT_IN_CATALOG';
  else if (!verifiedIndex.has(partNumber)) category = 'NO_VERIFIED_INDEX_RECORD';
  else if (fitments.length === 0) category = 'NO_FITMENT_ROWS_AND_NO_INDEX';
  else if (models.every((modelId) => !publicModelByCanonical.has(modelId))) category = 'NO_PUBLIC_MODEL_RECORD_AND_NO_INDEX';
  else category = 'OTHER';
  const bucket = (categories[category] ||= { count: 0, parts: [] });
  bucket.count += 1;
  bucket.parts.push({
    part_number: partNumber,
    part_name: part ? part.part_name : null,
    amazon_active: activeAmazon.has(partNumber),
    ebay_active: activeEbay.has(partNumber),
    fitment_count: fitments.length,
    models
  });
}

const improvementGroups = {
  reachable_via_model_variant_tab: newVariantTabReachable.sort(),
  reachable_via_part_number_index: indexOnlyReachable.sort()
};

const report = {
  schema_version: '1.0.0',
  phase: '107C',
  generated_at: new Date().toISOString(),
  policy: {
    measurement_only: true,
    note: 'Meting van publieke bereikbaarheid; geen activatie, geen marketplace-verzoek, geen poort of bewijsnorm gewijzigd.'
  },
  instruments: {
    model_pages: 'Modelpagina’s, gelinkte configuratietabs en gelinkte uitvoeringentabs (fase 107B-methodiek).',
    part_number_index: '/onderdeelnummer/ -> /onderdeelnummer/stihl-<serie>/ -> /onderdeelnummer/<onderdeel>/ voor geverifieerde ACTIVE-onderdelen.'
  },
  totals: {
    active_parts: activeParts.size,
    reachable_before_canonical_view: modelReachable.length,
    reachable_before_including_linked_tabs: legacyLinkedReachable.length,
    reachable_including_config_tabs: configTabReachable.length,
    reachable_including_variant_tabs: modelLinkedReachable.length,
    reachable_via_part_number_index: indexOnlyReachable.length,
    reachable_after: totalReachable.size,
    missing_before_including_linked_views: activeParts.size - legacyLinkedReachable.length,
    missing_after: stillMissing.length,
    series_with_verified_parts: verifiedSeries.size
  },
  deltas: {
    new_reachable_parts: totalReachable.size - legacyLinkedReachable.length,
    new_reachable_via_model_variant_tab: newVariantTabReachable.length,
    new_reachable_via_part_number_index: indexOnlyReachable.length,
    still_missing: stillMissing.length
  },
  improvement_groups: improvementGroups,
  categories: Object.fromEntries(
    Object.entries(categories).map(([name, bucket]) => [name, { count: bucket.count, parts: bucket.parts }])
  )
};

fs.mkdirSync(reportsDir, { recursive: true });
const outPath = path.join(reportsDir, 'phase107c_public_coverage.json');
fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('Phase 107C — publieke dekking ACTIVE-onderdelen');
console.log(`  ACTIVE-onderdelen                        : ${report.totals.active_parts}`);
console.log(`  bereikbaar vóór (incl. gelinkte tabs)     : ${report.totals.reachable_before_including_linked_tabs}`);
console.log(`  waarvan via configuratietabs              : ${report.totals.reachable_including_config_tabs}`);
console.log(`  nieuw via uitvoeringentab                 : ${report.deltas.new_reachable_via_model_variant_tab}`);
console.log(`  nieuw via onderdeelnummerindex            : ${report.deltas.new_reachable_via_part_number_index}`);
console.log(`  bereikbaar ná (incl. gelinkte tabs)       : ${report.totals.reachable_after}`);
console.log(`  ontbrekend ná                             : ${report.totals.missing_after}`);
for (const [name, bucket] of Object.entries(report.categories)) {
  console.log(`  ${name.padEnd(40)}: ${bucket.count}`);
}
console.log(`  rapport                                  : ${path.relative(rootDir, outPath)}`);
