/**
 * Phase 107 — public parts recovery regression suite
 *
 * Verifies that a model whose slug is a composed variant id (e.g. ms-201-t)
 * resolves to the base fitment family, renders its verified configuration
 * parts, and stays indexable instead of showing an empty catalog. Explicit
 * variant queries keep their own strict scope, and the canonical invariants
 * (18,480 parts, 843 indexable part pages) are unchanged.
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
const ms201t = database.models.find((model) => model.slug === 'ms-201-t');

test('Phase 107: een samengestelde variant-id resolvet naar de basis-familie met fitments', () => {
  assert.ok(ms201t, 'ms-201-t must exist in the model registry');
  assert.equal(PartCatalogResolver.resolveCanonicalModelId(ms201t, database), 'ms_201');
  assert.equal(PartCatalogResolver.resolveVariantKey(ms201t, database), 'tc_m');
});

test('Phase 107: de MS 201 TC-M-pagina toont zijn geverifieerde configuratieonderdelen', () => {
  const sections = PartCatalogResolver.getSectionsForModel(ms201t, null, null, database);
  const parts = sections.flatMap((section) => section.parts);
  assert.ok(parts.length > 0, 'ms-201-t must not render an empty catalog');

  const tcMParts = parts.filter((part) => part.variant_key === 'tc_m');
  assert.ok(tcMParts.length > 0, 'the TC-M configuration fitments must be rendered');
  assert.ok(tcMParts.every((part) => part.fitment_scope === 'EXACT_CONFIGURATION'));

  // The base-family catalog that was already public on variant pages is kept
  // next to the variant rows, so no verified part loses its public route.
  assert.ok(parts.some((part) => part.variant_key === 'base'));

  const configurations = PartCatalogResolver.getConfigurationsForModel(ms201t, database);
  assert.equal(configurations.length, 1);
  assert.equal(configurations[0].configuration_key, 'tophandle');
  assert.ok(configurations[0].part_count > 0);
});

test('Phase 107: de gerenderde onderdelenpagina is indexeerbaar en toont koopregels', () => {
  const html = renderModelPartsPageHtml(ms201t, database, 'https://www.stihldecoder.nl');
  assert.match(html, /<meta\s+name="robots"\s+content="index, follow"/);
  assert.match(html, /Canonieke Onderdelencatalogus/);
  assert.doesNotMatch(html, /Gegarandeerd passend op/);
  assert.ok((html.match(/\/onderdeelnummer\//g) || []).length > 0, 'rendered parts must link to part pages');
  assert.match(html, /\?config=tophandle/, 'configuration selector must link the verified configuration');
});

test('Phase 107: een expliciete variantquery blijft strikt binnen die variant', () => {
  const explicit = PartCatalogResolver.getPartsForModel('ms_201', 't', null, database);
  assert.ok(explicit.length > 0);
  assert.ok(explicit.every((part) => part.variant_key === 't'));
  assert.equal(explicit.some((part) => part.variant_key === 'base'), false);
});

test('Phase 107: canonieke catalogus en indexatie-invarianten blijven gelijk', () => {
  assert.equal(catalog.parts_count, 18480);
  assert.equal(catalog.parts.length, 18480);
  assert.equal(getAllIndexablePartsList().length, 843);
});
