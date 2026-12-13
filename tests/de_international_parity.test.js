/**
 * tests/de_international_parity.test.js
 *
 * Full International Machine & Serial Database Parity (NL <-> DE) regression suite.
 * Verifies content equivalence, zero duplicate databases, German UI localization,
 * historical verification provenance framing, Machine Passport persistence & exports,
 * and market separation across all canonical catalog models and serial records.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.DE_INDEX_APPROVED = 'true';
process.env.AFFILIATE_ENABLED = 'true';
process.env.AMAZON_AFFILIATE_ENABLED = 'true';
process.env.EBAY_ENABLED = 'true';
process.env.EBAY_AFFILIATE_ENABLED = 'true';
process.env.AMAZON_ASSOCIATE_TAG_DE = process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21';

const {
  getDePublishedModels,
  getDeIndexableModels,
  getDeModelPath,
  getDeModelPartsPath,
  getDePassportPath
} = await import('../src/i18n/dePublication.js');
const {
  renderGermanHomePage,
  renderGermanModelSearchPage,
  renderGermanModelPage,
  renderGermanModelPartsPage,
  renderGermanDecoderPage,
  renderGermanPassportPage
} = await import('../src/components/de/GermanPages.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { generateDeSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { decodeStihlCode } = await import('../src/decoder.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const {
  buildPassportExportModel,
  renderStihlPassportHtml,
  buildPassportPdfContent
} = await import('../src/components/StihlPassportGenerator.js');
const { DOSSIER_STORAGE_KEY } = await import('../src/components/MachineDossierManager.js');

const BASE = 'https://www.stihldecoder.nl';
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
database.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));
const officialAnchorsDoc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'official_serial_anchors.json'), 'utf8'));
const officialAliasesDoc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'official_serial_input_aliases.json'), 'utf8'));

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}

test('all canonical NL machine models are published in German with matching slugs', () => {
  const deModels = getDePublishedModels(database);
  const deSlugs = new Set(deModels.map(m => m.slug));
  assert.equal(deModels.length, database.models.length);
  for (const model of database.models) {
    assert.ok(deSlugs.has(model.slug), `missing German publication for ${model.slug}`);
    assert.ok(getDeModelPath(model), `missing DE path for ${model.slug}`);
  }
});

test('publication (507) is separated from Google indexation (EVIDENCE_STORE_LINKED exclusion)', () => {
  const published = getDePublishedModels(database);
  const indexable = getDeIndexableModels(database);
  assert.equal(published.length, 507);
  assert.ok(indexable.length < published.length, 'unapproved EVIDENCE_STORE_LINKED records stay out of indexable set');

  const deSitemap = generateDeSitemapXml(BASE, database);
  const linkedExcluded = published.find(m => !indexable.some(idx => idx.slug === m.slug));
  assert.ok(linkedExcluded, 'expected at least one non-indexable linked model');
  assert.equal(deSitemap.includes(getDeModelPath(linkedExcluded)), false);

  const excludedHtml = renderGermanModelPage(linkedExcluded, database);
  assert.ok(excludedHtml.includes('<meta name="robots" content="noindex, follow">'));
  assert.equal(excludedHtml.includes('<link rel="alternate" hreflang="nl-NL"'), false);
});

test('German model pages cover petrol, battery, electric, 4-MIX, revisions, and historical models with NL content parity', () => {
  const representativeSlugs = ['ms-261', 'ms-150', 'ms-261-c-m', 'msa-120-c', 'mse-170', 'fs-130', '028'];
  for (const slug of representativeSlugs) {
    const model = database.models.find(m => m.slug === slug);
    if (!model) continue;
    const nlHtml = renderModelPageHtml(model, database, BASE);
    const deHtml = renderGermanModelPage(model, database);

    assert.ok(deHtml.includes(`STIHL ${model.model_name}`), `${slug}: German H1/title`);
    assert.ok(deHtml.includes('/de/maschinenpass/'), `${slug}: German passport CTA link`);
    assert.ok(!deHtml.includes('/stihl-paspoort/#maak='), `${slug}: no NL passport hash CTA leaked into DE`);

    // Spec parity: whenever NL shows verified displacement/power/weight, DE must also show them
    if (nlHtml.includes('Motorvermogen:')) {
      assert.ok(deHtml.includes('Leistung:'), `${slug}: DE model page must show Leistung`);
    }
    if (nlHtml.includes('Gewicht (Kaal motorblok):') && !nlHtml.includes('Nog niet betrouwbaar gedocumenteerd')) {
      assert.ok(deHtml.includes('Gewicht:'), `${slug}: DE model page must show Gewicht`);
    }
    if (nlHtml.includes('data-repair-intelligence="wave4"')) {
      assert.ok(deHtml.includes('data-repair-intelligence="wave4"'), `${slug}: DE model page must include Repair Intelligence`);
      assert.ok(!deHtml.includes('Aandraaimomenten'), `${slug}: DE repair intelligence must be translated`);
    }
    if (nlHtml.includes('data-service-kit-intelligence="wave6"')) {
      assert.ok(deHtml.includes('data-service-kit-intelligence="wave6"'), `${slug}: DE model page must include Service Kit Intelligence`);
    }
    if (nlHtml.includes('data-repair-to-parts="wave5"')) {
      assert.ok(deHtml.includes('data-repair-to-parts="wave5"'), `${slug}: DE model page must include Repair-to-Parts Intelligence`);
    }
    if (nlHtml.includes('data-variant-intelligence="wave4"')) {
      assert.ok(deHtml.includes('data-variant-intelligence="wave4"'), `${slug}: DE model page must include Variant Intelligence`);
      assert.ok(!deHtml.includes('Deze uitvoering bevat uitrustingskenmerken'), `${slug}: DE variants must not leak Dutch copy`);
    }
  }
});

test('German serial decoder reproduces official MY STIHL anchors with verification date and historical notice (never formatOnly)', () => {
  const anchorsMap = officialAnchorsDoc.anchors || officialAnchorsDoc.records || officialAnchorsDoc;
  const entries = Array.isArray(anchorsMap) ? anchorsMap : Object.values(anchorsMap || {});
  const myStihlAnchor = entries.find(a => a && a.serial_number && a.model_name && (a.verification_date || a.verified_at));
  assert.ok(myStihlAnchor, 'expected at least one verified serial anchor with verification_date in registry');

  const decoded = decodeStihlCode(myStihlAnchor.serial_number, database);
  assert.equal(decoded.success, true);
  assert.ok(decoded.officialAnchor, 'expected officialAnchor in decoded result');

  const deHtml = renderGermanDecoderPage(database, { input: myStihlAnchor.serial_number });
  assert.ok(deHtml.includes('data-de-decoder-badge="official"'), 'must display official verification badge');
  assert.equal(deHtml.includes('Nur Format- und Herkunftssignale'), false, 'official anchor must NEVER show formatOnly badge');
  assert.ok(deHtml.includes(myStihlAnchor.model_name), 'must show matched model name');
  assert.ok(deHtml.includes('data-de-historical-verification="true"'), 'must clarify historical archived MY STIHL verification');
  assert.ok(deHtml.includes('/de/maschinenpass/'), 'must link directly to German Machine Passport');
  assert.ok(!deHtml.includes('MODEL_NOT_IDENTIFIED') && !deHtml.includes('OFFICIAL_STIHL_LOOKUP'), 'must not leak raw internal status codes');
});

test('German serial decoder handles input aliases identically to NL', () => {
  const aliasList = Array.isArray(officialAliasesDoc)
    ? officialAliasesDoc
    : (Array.isArray(officialAliasesDoc.aliases) ? officialAliasesDoc.aliases : Object.values(officialAliasesDoc || {}));
  const sampleAlias = aliasList.find(a => a && (a.input_serial || a.alias_serial || a.input) && (a.official_serial || a.serial_number));
  if (sampleAlias) {
    const rawInput = sampleAlias.input_serial || sampleAlias.alias_serial || sampleAlias.input;
    const expectedOfficial = sampleAlias.official_serial || sampleAlias.serial_number;
    const nlDecoded = decodeStihlCode(rawInput, database);
    const deHtml = renderGermanDecoderPage(database, { input: rawInput });
    assert.equal(nlDecoded.success, true);
    assert.ok(deHtml.includes(expectedOfficial), 'must show normalized 9-digit official serial');
    assert.ok(deHtml.includes('data-de-alias-notice="true"'), 'must display German alias normalization notice');
  }
});

test('German serial decoder handles historical range serials and unknown valid serials properly', () => {
  const histHtml = renderGermanDecoderPage(database, { input: '113012345' });
  assert.ok(histHtml.includes('data-de-decoder-result="SERIAL_NUMBER"'));
  assert.ok(!histHtml.includes('MODEL_NOT_IDENTIFIED'));
  assert.ok(!histHtml.includes('PROBABLE_MODEL_SERIES'));

  const unknownHtml = renderGermanDecoderPage(database, { input: '199999999' });
  assert.ok(unknownHtml.includes('data-de-decoder-result="SERIAL_NUMBER"'));
  assert.ok(unknownHtml.includes('Werkcode'));
  assert.ok(unknownHtml.includes('Deutschland'));
  assert.ok(unknownHtml.includes('Nur Format- und Herkunftssignale') || unknownHtml.includes('Historische Seriennummernreihe'));
});

test('German Machine Passport & Meine Maschinen parity (without serial, with serial, shared storage key, no StopHeling claim)', () => {
  assert.equal(getDePassportPath(), '/de/maschinenpass/');
  assert.equal(DOSSIER_STORAGE_KEY, 'stihl_machine_dossiers_v2');

  const hubHtml = renderGermanPassportPage(database);
  assert.ok(hubHtml.includes('<html lang="de"'));
  assert.ok(hubHtml.includes("window.__STIHL_PASSPORT_LOCALE__ = 'de'"));
  assert.ok(hubHtml.includes('STIHL Maschinenpass erstellen'));
  assert.ok(hubHtml.includes('Meine Maschinen'));
  assert.equal(hubHtml.includes('stopheling.nl'), false, 'NL StopHeling URL must not appear on German passport hub');

  const noSerialExport = buildPassportExportModel({
    model: 'MS 170',
    identityStatus: 'USER_CONFIRMED_MODEL',
    owner_declared_year: 2018,
    purchase_year: 2021
  }, { locale: 'de', database });
  assert.equal(noSerialExport.locale, 'de');
  assert.equal(noSerialExport.serialText, 'Noch nicht hinzugefügt');
  assert.equal(noSerialExport.buildYearText, '2018');
  assert.equal(noSerialExport.purchaseYearText, '2021');
  assert.equal(noSerialExport.stopHelingUrl, null);
  assert.ok(noSerialExport.filename.startsWith('STIHL_Maschinenpass_'));

  const deCardHtml = renderStihlPassportHtml({
    model: 'MS 261',
    serialNumber: '184592301',
    identityStatus: 'USER_CONFIRMED_MODEL'
  }, database, { locale: 'de' });
  assert.ok(deCardHtml.includes('data-de-theft-note="true"'));
  assert.equal(deCardHtml.includes('stopheling.nl'), false);

  const dePdf = buildPassportPdfContent({
    model: 'MS 261',
    serialNumber: '184592301',
    owner_declared_year: 2019,
    purchase_year: 2022,
    identityStatus: 'USER_CONFIRMED_MODEL'
  }, { locale: 'de', database });
  assert.ok(dePdf.includes('STIHL MASCHINENPASS'));
  assert.ok(dePdf.includes('Kaufjahr: 2022'));
  assert.equal(dePdf.includes('StopHeling'), false);
});

test('German homepage exposes navigation to /de/maschinenpass/ and full 507 catalog', () => {
  const homeHtml = renderGermanHomePage(database);
  assert.ok(homeHtml.includes('href="/de/maschinenpass/"'));
  assert.ok(homeHtml.includes('data-de-pilot-models="507"'));
  const ms150 = database.models.find(m => m.slug === 'ms-150');
  if (ms150) {
    assert.ok(homeHtml.includes(getDeModelPath(ms150)));
  }
  const searchHtml = renderGermanModelSearchPage(database, { query: 'ts-500i' });
  assert.ok(searchHtml.includes('/de/doorslijpers/ts-500i/ersatzteile/'));
  const ts500iParts = renderGermanModelPartsPage(database.models.find(m => m.slug === 'ts-500i'), database);
  assert.ok(ts500iParts.includes('data-de-part='));
});

console.log(`\n===============================================================`);
console.log(`International Parity suites: ${passed + failed} | passed: ${passed} | failed: ${failed}`);
console.log(`===============================================================`);
if (failed > 0) process.exit(1);
