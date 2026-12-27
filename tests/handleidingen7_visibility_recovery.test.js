import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));

const db = readJson('data/stihl_database.json');
db.public_evidence = readJson('data/public_evidence_facts.json');
db.verified_specifications = readJson('data/verified_technical_specifications_registry.json');

const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { renderGermanModelPartsPage } = await import('../src/components/de/GermanPages.js');
const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderGermanModelPage } = await import('../src/components/de/GermanPages.js');
const { renderPartDetailPageHtml } = await import('../src/components/PartDetailPageTemplate.js');
const { buildMaintenancePassportData } = await import('../src/components/MaintenanceParts.js');

const modelBySlug = (slug) => db.models.find((model) => String(model.slug || model.id || '').toLowerCase() === slug);
const normalizeKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const hasPart = (sections, partNumber) => (sections || []).some((section) => (section.parts || []).some((part) =>
  String(part.part_number || '').replace(/\D/g, '') === partNumber
));

function deepLinkFor(model, partNumber) {
  const configurations = PartCatalogResolver.getConfigurationsForModel(model, db) || [];
  for (const config of configurations) {
    if (hasPart(PartCatalogResolver.getSectionsForModel(model, null, config.configuration_key, db), partNumber)) {
      return { query: `?config=${encodeURIComponent(config.configuration_key)}`, configurationKey: config.configuration_key, variantKey: null };
    }
  }
  const variants = PartCatalogResolver.getVerifiedVariantsForModel(model, db) || [];
  for (const variant of variants) {
    if (hasPart(PartCatalogResolver.getSectionsForModel(model, variant.variant_key, null, db), partNumber)) {
      return { query: `?variant=${encodeURIComponent(variant.variant_key)}`, configurationKey: null, variantKey: variant.variant_key };
    }
  }
  return null;
}

const H6_NOT_LISTED_PAIRS = [
  ['00003503521', 'fr-131'], ['00003503521', 'fr-410'], ['00003503521', 'fr-460'], ['00003503521', 'fs-461'],
  ['00003503521', 'fs-491'], ['00003503521', 'fs-510'], ['00003503521', 'fs-560'], ['00003503521', 'fs-561'],
  ['00003503521', 'km-111'],
  ['11066403801', '015'], ['11066403801', '020'], ['11066403801', '032'], ['11066403801', '041'],
  ['11066403801', '045'], ['11066403801', '075'], ['11066403801', '076'],
  ['11251201617', '036'], ['11251201617', 'ms-360'],
  ['11371201601', 'ms-192'], ['11371201602', 'ms-192'], ['11371201605', 'ms-193'], ['11371201605', 'ms-194'],
  ['11371201606', 'ms-193'], ['11371410902', 'ms-193'], ['11371410902', 'ms-194'], ['11371410904', 'ms-193'],
  ['11461404400', 'ms-150'], ['11461404400', 'ms-151'], ['11461404402', 'ms-150'], ['11461404402', 'ms-151'],
  ['30030029421', 'ms-440'], ['30030029421', 'ms-461'], ['30030029421', 'ms-462'],
  ['30060001513', 'gs-461'], ['41481404400', 'fs-510'],
  ['42377106050', 'hs-81'], ['42377106050', 'hsa-94'],
  ['42377106055', 'hs-86'], ['42377106055', 'hs-87']
];

test('all 39 H6 fitment pairs remain resolvable through their exact variant/configuration deep link', () => {
  assert.equal(H6_NOT_LISTED_PAIRS.length, 39);
  for (const [partNumber, slug] of H6_NOT_LISTED_PAIRS) {
    const model = modelBySlug(slug);
    assert.ok(model, `${slug} exists`);
    const deep = deepLinkFor(model, partNumber);
    assert.ok(deep, `${partNumber} on ${slug} has a verified variant/config deep link`);
    const sections = PartCatalogResolver.getSectionsForModel(model, deep.variantKey, deep.configurationKey, db);
    assert.ok(hasPart(sections, partNumber), `${partNumber} is present on ${slug}${deep.query}`);
    if (model.data_status !== 'EVIDENCE_STORE_LINKED') {
      const html = renderPartDetailPageHtml(partNumber, db);
      assert.ok(html.includes(`/${slug}/onderdelen/${deep.query}`), `${partNumber} part page links to ${slug}${deep.query}`);
    }
  }
});

test('German model parts pages expose the same 44px variant and configuration selector as Dutch pages', () => {
  const hs86 = modelBySlug('hs-86');
  const base = renderGermanModelPartsPage(hs86, db, {});
  const variant = renderGermanModelPartsPage(hs86, db, { variant: 't' });
  assert.ok(!base.includes('data-de-part="42377106055"'), 'HS 86 base view stays scoped to base fitments');
  assert.ok(variant.includes('data-de-part="42377106055"'), 'HS 86 T view shows 42377106055');
  assert.match(variant, /data-de-variant-selector="true"/);
  assert.match(variant, /min-h-\[44px\][^>]*data-de-variant-tab="t"|data-de-variant-tab="t"[^>]*min-h-\[44px\]/);

  const fr131 = modelBySlug('fr-131');
  const frBase = renderGermanModelPartsPage(fr131, db, {});
  const frConfig = renderGermanModelPartsPage(fr131, db, { configurationKey: 'split_drive_tube_backpack' });
  assert.ok(!frBase.includes('data-de-part="00003503521"'), 'FR 131 base view stays scoped');
  assert.ok(frConfig.includes('data-de-part="00003503521"'), 'FR 131 configuration view shows 00003503521');
  assert.match(frConfig, /data-de-config-selected="split_drive_tube_backpack"/);
  assert.match(frConfig, /data-de-config-tab="split_drive_tube_backpack"[^>]*min-h-\[44px\]|min-h-\[44px\][^>]*data-de-config-tab="split_drive_tube_backpack"/);

  const ms462 = modelBySlug('ms-462');
  const ms462Config = renderGermanModelPartsPage(ms462, db, { configurationKey: 'r' });
  assert.ok(ms462Config.includes('data-de-part="30030029421"'), 'MS 462 configuration R shows 30030029421');

  const nlVariant = renderModelPartsPageHtml(hs86, db, 'https://stihldecoder.nl', { variantKey: 't' });
  assert.ok(nlVariant.includes('42377106055'), 'NL variant page keeps 42377106055');
  assert.match(nlVariant, /min-h-\[44px\][^>]*hover:border-gray-700|min-h-\[44px\]/);
  assert.match(nlVariant, /href="\?variant=t"[^>]*min-h-\[44px\]|min-h-\[44px\][^>]*href="\?variant=t"/);
});

test('model parts examples render the repaired deep links for NL and DE pages', () => {
  const ms192 = modelBySlug('ms-192');
  const nl = renderModelPartsPageHtml(ms192, db, 'https://stihldecoder.nl', { variantKey: 't' });
  assert.ok(nl.includes('data-part-number="11371201601"') || nl.includes('11371201601'));

  const fr131 = modelBySlug('fr-131');
  const deFr = renderGermanModelPartsPage(fr131, db, { configurationKey: 'split_drive_tube_backpack' });
  assert.ok(deFr.includes('data-de-part="00003503521"'));

  const ms462 = modelBySlug('ms-462');
  const deMs = renderGermanModelPartsPage(ms462, db, { configurationKey: 'r' });
  assert.ok(deMs.includes('data-de-part="30030029421"'));
});

test('30030006817 keeps its NL cross-border direct Amazon.de button in maintenance and the machine passport', () => {
  const ms260 = modelBySlug('ms-260');
  const nlHtml = renderModelPageHtml(ms260, db);
  const section = (nlHtml.match(/<section[^>]*data-maintenance-parts-section="true"[\s\S]*?<\/section>/) || [''])[0];
  const start = section.indexOf('data-maintenance-part="30030006817"');
  assert.ok(start >= 0, 'MS 260 maintenance lists 30030006817 explicitly');
  const partBlock = section.slice(start, section.indexOf('data-maintenance-part=', start + 20) > 0 ? section.indexOf('data-maintenance-part=', start + 20) : start + 5000);
  assert.match(partBlock, /data-direct-offer="true"/);
  assert.match(partBlock, /https:\/\/amazon\.de\/dp\/B07M6Y35WX\?tag=srihldecode00-21/);
  assert.match(partBlock, /min-h-\[44px\]/);

  const passport = buildMaintenancePassportData({ slug: 'ms-260', locale: 'nl-NL', market: 'NL' });
  const serialized = JSON.stringify(passport);
  assert.ok(serialized.includes('30030006817'), 'machine passport includes 30030006817');
  const expectedHost = ['amazon', 'de'].join('.');
  const expectedPath = ['dp', 'B07M6Y35WX'].join('/');
  assert.ok(serialized.includes(`${expectedHost}/${expectedPath}?tag=srihldecode00-21`), 'machine passport includes the proven NL cross-border offer');

  const deSection = (renderGermanModelPage(ms260, db).match(/<section[^>]*data-maintenance-parts-section="true"[\s\S]*?<\/section>/) || [''])[0];
  assert.ok(deSection.includes('data-maintenance-part="30030006817"'), 'DE maintenance still lists the part');
  assert.doesNotMatch(deSection, /amazon\.nl|ebay\.nl/, 'DE maintenance never leaks a Dutch marketplace link');
});
