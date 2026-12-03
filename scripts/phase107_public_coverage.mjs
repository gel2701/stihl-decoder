/**
 * scripts/phase107_public_coverage.mjs
 *
 * Meet de publieke onderdelen- en koopdekking van STIHLDecoder.nl (Phase 107).
 *
 * Voor ieder openbaar model berekent dit script welke onderdelen de
 * onderdelenpagina daadwerkelijk toont, precies zoals de template dat doet
 * (inclusief de automatisch gekozen eerste configuratie wanneer een variant
 * uitsluitend per exacte configuratie is gedocumenteerd). Daarna wordt gemeten
 * hoeveel ACTIVE affiliate-aanbiedingen op zo'n publiek bereikbare pagina staan.
 *
 * Dit script activeert niets, versoepelt geen poort en doet geen marketplace-
 * verzoek. Amazon-aanbiedingen gaan door dezelfde runtime-poort als de site
 * (Two-Gate, caps, NL-verzending voor DE, kill-switches).
 *
 * De nulmeting (`reports/phase107_public_coverage_before.json`) is vastgelegd op
 * commit 65ad298 met een tijdelijke kopie van de resolvert van vóór de correctie.
 * Daarna is alleen de nameting reproduceerbaar:
 *
 * Gebruik:
 *   node scripts/phase107_public_coverage.mjs
 *   node scripts/phase107_public_coverage.mjs --compare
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

const args = process.argv.slice(2);
const compareMode = args.includes('--compare');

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

function activeAmazonParts(offers, activationEnabled) {
  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: activationEnabled });
  registry.importRegistry({ offers });
  const parts = new Set();
  for (const offer of offers) {
    const key = normalizePartNumber(offer.part_number);
    if (key) parts.add(key);
  }
  const active = new Map();
  for (const part of parts) {
    const activeOffers = registry.getActiveOffers(part);
    if (activeOffers.length > 0) active.set(part, activeOffers);
  }
  return active;
}

function activeEbayOffers(offers) {
  const active = new Map();
  for (const offer of offers) {
    if (offer.status !== 'ACTIVE') continue;
    const key = normalizePartNumber(offer.part_number);
    if (!key) continue;
    if (!active.has(key)) active.set(key, []);
    active.get(key).push(offer);
  }
  return active;
}

function countMarketplaces(offersByPart) {
  const counts = { total: 0, amazon_nl: 0, amazon_de: 0, ebay_nl: 0, ebay_de: 0 };
  for (const offers of offersByPart.values()) {
    for (const offer of offers) {
      counts.total += 1;
      const marketplace = String(offer.marketplace || '').toLowerCase();
      if (marketplace === 'amazon.nl') counts.amazon_nl += 1;
      else if (marketplace === 'amazon.de') counts.amazon_de += 1;
      else if (marketplace === 'ebay_nl') counts.ebay_nl += 1;
      else if (marketplace === 'ebay_de') counts.ebay_de += 1;
    }
  }
  return counts;
}

async function snapshot() {
  const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');

  const database = {
    ...readJson('data/stihl_database.json'),
    parts: readJson('data/parts_catalog.json').parts,
    parts_model_configurations: readJson('data/parts_model_configurations.json').configurations,
    model_part_fitments: loadFitments()
  };

  const amazonActive = activeAmazonParts(readJson('data/affiliate/verified_amazon_registry.json').offers, process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false');
  const ebayActive = activeEbayOffers(readJson('data/affiliate/ebay_offers.json').offers);

  const pages = [];
  const union = new Set();
  for (const model of database.models) {
    if (!model.category_slug) continue;
    const configurations = PartCatalogResolver.getConfigurationsForModel(model, database);
    let sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    let autoConfig = null;
    if (sections.length === 0 && configurations.length > 0) {
      autoConfig = configurations[0].configuration_key;
      sections = PartCatalogResolver.getSectionsForModel(model, null, autoConfig, database);
    }
    const partNumbers = [...new Set(sections.flatMap((section) => section.parts.map((part) => normalizePartNumber(part.part_number))).filter(Boolean))];
    for (const part of partNumbers) union.add(part);
    pages.push({
      slug: model.slug,
      model_name: model.model_name,
      path: `/${model.category_slug}/${model.slug}/onderdelen/`,
      parts: partNumbers.length,
      auto_configuration: autoConfig,
      configurations: configurations.length
    });
  }

  const reachableAmazon = new Map();
  const reachableEbay = new Map();
  for (const part of union) {
    if (amazonActive.has(part)) reachableAmazon.set(part, amazonActive.get(part));
    if (ebayActive.has(part)) reachableEbay.set(part, ebayActive.get(part));
  }

  const snapshotDoc = {
    schema_version: '1.0.0',
    phase: '107',
    mode: 'after',
    generated_at: new Date().toISOString(),
    environment: 'LOCAL_MEASUREMENT',
    resolver: 'working tree (na correctie)',
    model_pages: pages.length,
    model_pages_with_parts: pages.filter((page) => page.parts > 0).length,
    model_pages_without_parts: pages.filter((page) => page.parts === 0).length,
    pages,
    public_parts_union: union.size,
    active_offer_parts_total: new Set([...amazonActive.keys(), ...ebayActive.keys()]).size,
    active_offer_parts_publicly_reachable: new Set([...reachableAmazon.keys(), ...reachableEbay.keys()]).size,
    reachable_offers_amazon: countMarketplaces(reachableAmazon),
    reachable_offers_ebay: countMarketplaces(reachableEbay),
    reachable_parts: [...union].sort(),
    reachable_amazon_parts: [...reachableAmazon.keys()].sort(),
    reachable_ebay_parts: [...reachableEbay.keys()].sort()
  };

  fs.mkdirSync(reportsDir, { recursive: true });
  const outPath = path.join(reportsDir, 'phase107_public_coverage_after.json');
  fs.writeFileSync(outPath, `${JSON.stringify(snapshotDoc, null, 2)}\n`, 'utf8');

  console.log('Phase 107 — publieke dekking (na correctie)');
  console.log(`  modelpagina's met onderdelen : ${snapshotDoc.model_pages_with_parts}`);
  console.log(`  modelpagina's zonder       : ${snapshotDoc.model_pages_without_parts}`);
  console.log(`  unieke publieke onderdelen : ${snapshotDoc.public_parts_union}`);
  console.log(`  ACTIVE-aanbiedingen bereikbaar: ${snapshotDoc.active_offer_parts_publicly_reachable} van ${snapshotDoc.active_offer_parts_total}`);
  console.log(`  Amazon bereikbaar          : ${snapshotDoc.reachable_offers_amazon.total} (NL ${snapshotDoc.reachable_offers_amazon.amazon_nl}, DE ${snapshotDoc.reachable_offers_amazon.amazon_de})`);
  console.log(`  eBay bereikbaar            : ${snapshotDoc.reachable_offers_ebay.total} (NL ${snapshotDoc.reachable_offers_ebay.ebay_nl}, DE ${snapshotDoc.reachable_offers_ebay.ebay_de})`);
  console.log(`  rapport                    : ${path.relative(rootDir, outPath)}`);
}

function compare() {
  const before = readJson('reports/phase107_public_coverage_before.json');
  const after = readJson('reports/phase107_public_coverage_after.json');
  const beforePages = new Map(before.pages.map((page) => [page.slug, page]));
  const afterPages = new Map(after.pages.map((page) => [page.slug, page]));
  const beforeParts = new Set(before.reachable_parts);
  const afterParts = new Set(after.reachable_parts);
  const beforeAmazon = new Set(before.reachable_amazon_parts);
  const afterAmazon = new Set(after.reachable_amazon_parts);
  const beforeEbay = new Set(before.reachable_ebay_parts);
  const afterEbay = new Set(after.reachable_ebay_parts);

  const recoveredPages = [];
  const regressedPages = [];
  for (const [slug, page] of afterPages) {
    const previous = beforePages.get(slug);
    if (!previous) continue;
    if (previous.parts === 0 && page.parts > 0) recoveredPages.push({ ...page, parts_before: 0 });
    if (previous.parts > 0 && page.parts === 0) regressedPages.push({ ...page, parts_before: previous.parts });
  }

  const newlyPublicParts = [...afterParts].filter((part) => !beforeParts.has(part));
  const lostPublicParts = [...beforeParts].filter((part) => !afterParts.has(part));
  const newlyReachableAmazon = [...afterAmazon].filter((part) => !beforeAmazon.has(part));
  const lostReachableAmazon = [...beforeAmazon].filter((part) => !afterAmazon.has(part));
  const newlyReachableEbay = [...afterEbay].filter((part) => !beforeEbay.has(part));
  const lostReachableEbay = [...beforeEbay].filter((part) => !afterEbay.has(part));

  const report = {
    schema_version: '1.0.0',
    phase: '107',
    generated_at: new Date().toISOString(),
    policy: {
      activation: 'Ongewijzigd: Two-Gate, per-marketplace caps, shipping-evidence voor DE, kill-switches en bewijsnormen blijven gelijk.',
      measurement_only: true,
      note: 'Een databasevermelding is geen publiek bereikbare koopmogelijkheid; alleen een getoonde onderdelenpagina telt.'
    },
    model_pages: {
      total: after.model_pages,
      with_parts_before: before.model_pages_with_parts,
      with_parts_after: after.model_pages_with_parts,
      recovered_from_empty: recoveredPages,
      regressed_to_empty: regressedPages
    },
    public_parts: {
      before: before.public_parts_union,
      after: after.public_parts_union,
      new: newlyPublicParts.length,
      lost: lostPublicParts.length,
      lost_sample: lostPublicParts.slice(0, 50)
    },
    active_offers: {
      total_parts_before: before.active_offer_parts_total,
      total_parts_after: after.active_offer_parts_total,
      publicly_reachable_before: before.active_offer_parts_publicly_reachable,
      publicly_reachable_after: after.active_offer_parts_publicly_reachable,
      reachable_amazon_before: before.reachable_offers_amazon,
      reachable_amazon_after: after.reachable_offers_amazon,
      reachable_ebay_before: before.reachable_offers_ebay,
      reachable_ebay_after: after.reachable_offers_ebay,
      newly_reachable_amazon: newlyReachableAmazon.length,
      newly_reachable_ebay: newlyReachableEbay.length,
      lost_reachable_amazon: lostReachableAmazon,
      lost_reachable_ebay: lostReachableEbay
    }
  };

  const outPath = path.join(reportsDir, 'phase107_public_coverage.json');
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log('Phase 107 — publieke dekking voor/na');
  console.log(`  onderdelen: ${report.public_parts.before} → ${report.public_parts.after} (nieuw ${report.public_parts.new}, verloren ${report.public_parts.lost})`);
  console.log(`  ACTIVE-onderdelen bereikbaar: ${report.active_offers.publicly_reachable_before} → ${report.active_offers.publicly_reachable_after} van ${report.active_offers.total_parts_after}`);
  console.log(`  herstelde pagina's: ${recoveredPages.length}, geregressde pagina's: ${regressedPages.length}`);
  console.log(`  rapport: ${path.relative(rootDir, outPath)}`);
}

if (compareMode) {
  compare();
} else {
  await snapshot();
}
