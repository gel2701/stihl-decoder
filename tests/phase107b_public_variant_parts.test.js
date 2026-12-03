/**
 * Phase 107B — verified production variants on public model parts pages
 *
 * Verifies that a model parts page offers only the production variants that the
 * existing variant registry itself documents, that a variant view renders
 * strictly the fitments registered for that variant, and that a family without
 * registered variants stays unchanged. No variant is invented and no
 * compatibility is widened.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { renderModelPartsPageHtml } from '../src/components/ModelPartsPageTemplate.js';
import { getAllIndexablePartsList } from '../src/seo/PartIndexationRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parts_catalog.json'), 'utf8'));
const variantRegistry = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parts_model_variants.json'), 'utf8'));
const registryEntries = Array.isArray(variantRegistry) ? variantRegistry : variantRegistry.variants;
const ms180 = database.models.find((model) => model.slug === 'ms-180');
const mm55 = database.models.find((model) => model.slug === 'mm-55');

test('Phase 107B: een uitvoeringentab komt uitsluitend uit de bestaande variantregistry', () => {
  assert.ok(ms180, 'ms-180 must exist in the model registry');
  const variants = PartCatalogResolver.getVerifiedVariantsForModel(ms180, database);
  assert.ok(variants.length > 0, 'ms-180 must expose its registered variants');
  assert.ok(variants.every((variant) => variant.variant_key !== 'base'));
  assert.ok(variants.every((variant) => variant.part_count > 0));

  for (const variant of variants) {
    const registered = registryEntries.find((entry) =>
      String(entry.canonical_model_id || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') === 'ms_180'
      && String(entry.variant_key || '').toLowerCase().replace(/[^a-z0-9]+/g, '_') === variant.variant_key
    );
    assert.ok(registered, `variant ${variant.variant_key} must exist in the variant registry`);
    assert.equal(variant.variant_name, registered.variant_name);
  }

  const twoMix = variants.find((variant) => variant.variant_key === '2_mix');
  assert.ok(twoMix, 'MS 180 2-MIX must be offered as a registered variant');
  assert.equal(twoMix.variant_name, 'MS 180 2-MIX');
});

test('Phase 107B: een uitvoeringsweergave toont strikt die bewezen variantfitments', () => {
  const sections = PartCatalogResolver.getSectionsForModel(ms180, '2_mix', null, database);
  const parts = sections.flatMap((section) => section.parts);
  assert.ok(parts.length > 0, 'the MS 180 2-MIX view must not be empty');
  assert.ok(parts.every((part) => part.variant_key === '2_mix'));
  assert.ok(parts.every((part) => part.fitment_scope === 'EXACT_VARIANT' || part.fitment_scope === 'MULTI_VARIANT_EXPLICIT'));
});

test('Phase 107B: de uitvoeringspagina is publiek bereikbaar, indexeerbaar en gelinkt', () => {
  const sections = PartCatalogResolver.getSectionsForModel(ms180, '2_mix', null, database);
  const partNumber = sections[0].parts[0].part_number;

  const baseHtml = renderModelPartsPageHtml(ms180, database, 'https://www.stihldecoder.nl');
  assert.match(baseHtml, /\?variant=2_mix/, 'the base page must link the registered variant view');

  const variantHtml = renderModelPartsPageHtml(ms180, database, 'https://www.stihldecoder.nl', { variantKey: '2_mix' });
  assert.match(variantHtml, /<meta\s+name="robots"\s+content="index, follow"/);
  assert.match(variantHtml, /canonical" href="https:\/\/www\.stihldecoder\.nl\/kettingzagen\/ms-180\/onderdelen\/"/);
  assert.match(variantHtml, /MS 180 2-MIX<\/strong> uitvoering/);
  assert.ok(variantHtml.includes(partNumber), 'the variant view must render its verified part');
  assert.doesNotMatch(variantHtml, /Gegarandeerd passend op/);
});

test('Phase 107B: een familie zonder geregistreerde uitvoeringen blijft ongewijzigd', () => {
  assert.ok(mm55, 'mm-55 must exist in the model registry');
  assert.equal(PartCatalogResolver.getVerifiedVariantsForModel(mm55, database).length, 0);
  const html = renderModelPartsPageHtml(mm55, database, 'https://www.stihldecoder.nl');
  assert.doesNotMatch(html, /\?variant=/);
});

test('Phase 107B: canonieke catalogus en indexatie-invarianten blijven gelijk', () => {
  assert.equal(catalog.parts_count, 18480);
  assert.equal(catalog.parts.length, 18480);
  assert.equal(getAllIndexablePartsList().length, 843);
});
