import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { OFFICIAL_MANUALS_REGISTRY } from '../src/data/officialManualsRegistry.js';
import { OFFICIAL_MANUAL_ENRICHMENT } from '../src/data/officialManualsEnrichment.js';
import {
  getOfficialManualLinksForModel,
  getOfficialManualPageForModel,
  renderOfficialManualsSection
} from '../src/components/OfficialManuals.js';
import { resolveTechnicalFields } from '../src/TechnicalFieldResolver.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import { renderGermanModelPage } from '../src/components/de/GermanPages.js';
import { buildPassportViewModel } from '../src/components/StihlPassportGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

function loadDatabase() {
  const db = readJson('data/stihl_database.json');
  db.public_evidence = readJson('data/public_evidence_facts.json');
  db.verified_specifications = readJson('data/verified_technical_specifications_registry.json');
  return db;
}

const importReport = readJson('data/official_manuals_import_report.json');
const linkChecks = readJson('data/official_manual_link_checks.json');
const extractionReport = readJson('data/official_manual_extraction_report.json');
const db = loadDatabase();

function findModel(slug) {
  return db.models.find((model) => model.slug === slug) || null;
}

test('CSV import keeps exact counts, languages, categories and document URLs', () => {
  assert.deepEqual(importReport.validation.expected, importReport.validation.actual);
  assert.equal(importReport.validation.ok, true);
  assert.equal(importReport.counts.unique_machines, 762);
  assert.equal(importReport.counts.language_links.nl, 631);
  assert.equal(importReport.counts.language_links.de, 561);
  assert.equal(importReport.counts.language_links.en, 302);
  assert.equal(importReport.counts.categories, 18);
  assert.equal(importReport.counts.unique_documents, 879);
  assert.equal(Object.keys(OFFICIAL_MANUALS_REGISTRY.machines).length, 762);
  assert.equal(Object.keys(OFFICIAL_MANUALS_REGISTRY.documents).length, 879);
  assert.equal(importReport.counts.canonical_models_matched, 259);
  assert.equal(importReport.counts.registry_only_machines, 503);
  assert.equal(importReport.counts.unique_canonical_model_pages, 249);
  assert.equal(importReport.counts.phase2_links_added, 22);
  for (const machine of Object.values(OFFICIAL_MANUALS_REGISTRY.machines)) {
    assert.ok(machine.model_name, 'original model name/uitvoering is kept');
    assert.ok(machine.normalized_key, 'normalized match key is kept');
    if (machine.canonical_model_slug) {
      assert.ok(machine.canonical_model_name, 'matched model has its canonical model name');
      assert.equal(machine.page_exists, true);
    } else {
      assert.equal(machine.canonical_model_name, null);
      assert.equal(machine.registry_only, true);
    }
    assert.ok(machine.csv_category, 'category is kept');
    assert.ok(Array.isArray(machine.links) && machine.links.length > 0, 'official links are kept');
    for (const link of machine.links) {
      assert.ok(['nl', 'de', 'en', 'fr', 'it', 'es'].includes(link.language));
      assert.ok(link.url.startsWith('https://ssc.stihl.com/'), `official STIHL source: ${link.url}`);
      assert.ok(link.title, 'original document title is kept');
      assert.ok(link.document_id);
    }
  }
});

test('link checks cover every document and unreachable links are never rendered as working', () => {
  const checks = Object.values(linkChecks.checks);
  assert.equal(checks.length, 879);
  assert.ok(checks.every((result) => result.status === 'OK' && result.http_status >= 200 && result.http_status < 300));
  const source = fs.readFileSync(path.join(rootDir, 'src/components/OfficialManuals.js'), 'utf8');
  assert.ok(source.includes("if (link.link_status !== 'OK')"));
  assert.ok(source.includes('data-official-manual-unavailable='));
  assert.ok(source.includes("rel=\"noopener noreferrer\""));
});

test('variant matching is strict: MS 170 and MS 180 stay separate pages and variants are never auto-aliased', () => {
  const ms170 = OFFICIAL_MANUALS_REGISTRY.model_pages['ms-170'];
  const ms180 = OFFICIAL_MANUALS_REGISTRY.model_pages['ms-180'];
  assert.ok(ms170, 'MS 170 page is linked');
  assert.ok(ms180, 'MS 180 page is linked');
  assert.equal(ms170.canonical_model_slug, 'ms-170');
  assert.equal(ms180.canonical_model_slug, 'ms-180');
  assert.equal(ms170.canonical_model_name, 'MS 170');
  assert.equal(ms180.canonical_model_name, 'MS 180');
  const urlsKey = (page) => (page.links || []).map((link) => `${link.language}|${link.url}`).sort().join('||');
  assert.notEqual(urlsKey(ms170), urlsKey(ms180));
  const ms170Links = getOfficialManualLinksForModel('ms-170');
  assert.ok(ms170Links.groups.some((group) => group.language === 'nl'));
  const ms170Titles = (ms170.links || []).map((link) => link.title);
  const ms180Titles = (ms180.links || []).map((link) => link.title);
  assert.ok(!ms170Titles.some((title) => /C-BE|2-MIX/i.test(title)), 'MS 170 page does not receive variant-specific PDFs');
  assert.ok(!ms180Titles.some((title) => /C-BE|2-MIX/i.test(title)), 'MS 180 page does not receive variant-specific PDFs');
  for (const key of Object.keys(OFFICIAL_MANUALS_REGISTRY.machines)) {
    if (/2-MIX/i.test(key) || /C-BE/i.test(key)) {
      assert.ok(!/^(ms-170|ms-180)$/.test(OFFICIAL_MANUALS_REGISTRY.machines[key].canonical_model_slug || ''), `variant ${key} is not aliased to MS 170/MS 180`);
    }
  }
});

test('one PDF can support multiple models while duplicates are removed', () => {
  const docToSlugs = new Map();
  for (const [slug, page] of Object.entries(OFFICIAL_MANUALS_REGISTRY.model_pages)) {
    const seen = new Set();
    for (const link of page.links || []) {
      const key = `${link.language}|${link.url}`;
      assert.ok(!seen.has(key), `no duplicate link on ${slug}`);
      seen.add(key);
      if (!docToSlugs.has(link.document_id)) docToSlugs.set(link.document_id, new Set());
      docToSlugs.get(link.document_id).add(slug);
    }
  }
  assert.ok([...docToSlugs.values()].some((slugs) => slugs.size > 1), 'some shared PDFs support multiple models');
});

test('registry keeps models without a public model page', () => {
  assert.equal(importReport.counts.registry_only_machines, 503);
  const only = Object.values(OFFICIAL_MANUALS_REGISTRY.machines).filter((machine) => !machine.canonical_model_slug);
  assert.equal(only.length, 503);
  assert.ok(only.some((machine) => machine.links.some((link) => link.language === 'nl')));
});

test('NL model page renders the official manual block with NL first and direct official links', () => {
  const model = findModel('ms-170');
  assert.ok(model);
  const html = renderModelPageHtml(model, db);
  assert.ok(html.includes('Officiële STIHL-handleidingen'));
  assert.ok(html.includes('data-official-manuals-block="true"'));
  assert.ok(html.includes('data-official-manuals-locale="nl"'));
  const nlPos = html.indexOf('data-official-manuals-language-group="nl"');
  const dePos = html.indexOf('data-official-manuals-language-group="de"');
  assert.ok(nlPos > -1 && dePos > -1 && nlPos < dePos, 'NL language group comes before DE on a Dutch page');
  const anchors = [...html.matchAll(/<a href="([^"]+)"[^>]*data-official-stihl-pdf="true"[^>]*>/g)];
  assert.ok(anchors.length >= 2);
  for (const [, href] of anchors) {
    assert.ok(href.startsWith('https://ssc.stihl.com/'), `direct STIHL PDF source: ${href}`);
  }
  assert.ok(html.includes('Handleidingdatum:'));
  assert.ok(html.includes('niet het bouwjaar'));
  assert.ok(/<link rel="canonical"/.test(html), 'SEO canonical is preserved');
});

test('DE model page renders DE first with German heading and labels', () => {
  const model = findModel('ms-170');
  const html = renderGermanModelPage(model, db);
  assert.ok(html.includes('Offizielle STIHL-Handbücher'));
  assert.ok(html.includes('data-official-manuals-locale="de"'));
  const dePos = html.indexOf('data-official-manuals-language-group="de"');
  const nlPos = html.indexOf('data-official-manuals-language-group="nl"');
  assert.ok(dePos > -1 && nlPos > -1 && dePos < nlPos, 'DE language group comes before NL on a German page');
  const anchors = [...html.matchAll(/<a href="([^"]+)"[^>]*data-official-stihl-pdf="true"/g)];
  assert.ok(anchors.length >= 2);
  for (const [, href] of anchors) assert.ok(href.startsWith('https://ssc.stihl.com/'));
  assert.ok(html.includes('Datum der Anleitung:'));
  assert.ok(html.includes('nicht das Baujahr'));
  assert.ok(html.includes('Antriebsquelle (offizielle Anleitung)'));
});

test('missing preferred language falls back with an explicit language note', () => {
  const fallbackSlug = Object.entries(OFFICIAL_MANUALS_REGISTRY.model_pages).find(([, page]) => {
    const hasOk = (lang) => (page.links || []).some((link) => link.language === lang && link.link_status === 'OK');
    return !hasOk('nl') && (page.links || []).some((link) => link.link_status === 'OK');
  })?.[0];
  assert.ok(fallbackSlug, 'a linked model without an NL manual exists');
  const html = renderOfficialManualsSection({ model: { slug: fallbackSlug }, locale: 'nl' });
  assert.ok(html.includes('data-official-manuals-language-fallback="true"'));
  assert.ok(html.includes('geen Nederlandse handleiding beschikbaar'));
  assert.ok(!html.includes('data-official-manuals-language-group="nl"') || !/data-official-stihl-pdf="true"[^>]*hreflang="nl"/.test(html));
});

test('resolver adds manual fields with canonical model, value, document, revision, page and OFFICIAL_STIHL_MANUAL status', () => {
  const modelEntry = OFFICIAL_MANUAL_ENRICHMENT.models['ms-170'];
  assert.ok(modelEntry.fields.drive_mechanism);
  assert.equal(modelEntry.fields.drive_mechanism.evidence_type, 'OFFICIAL_STIHL_MANUAL');
  const ms170 = findModel('ms-170');
  const resolved = resolveTechnicalFields({ query: ms170.model_name, model: ms170.model_name, model_slug: ms170.slug, baseModel: ms170.model_name, modelObj: ms170, category: ms170.category }, db);
  const field = resolved.publicEvidenceFields.drive_mechanism;
  assert.ok(field, 'manual field is exposed by the resolver');
  assert.equal(field.evidence_status, 'OFFICIAL_DOCUMENTED');
  assert.equal(field.evidence_tier, 'OFFICIAL_STIHL_MANUAL');
  assert.equal(field.sourcePage, modelEntry.fields.drive_mechanism.pdf_page);
  assert.equal(field.sourceDocumentId, modelEntry.fields.drive_mechanism.document_id);
  assert.equal(field.sourceLanguage, modelEntry.fields.drive_mechanism.document_language);
  assert.equal(field.sourceRevision, modelEntry.fields.drive_mechanism.document_revision);
  assert.equal(resolved.technicalSpecs.drive_mechanism, modelEntry.fields.drive_mechanism.value);
  const facts = resolved.publicFacts.filter((fact) => fact.field === 'drive_mechanism');
  assert.ok(facts.length > 0);
  assert.equal(facts[facts.length - 1].printed_page, modelEntry.fields.drive_mechanism.pdf_page);
  assert.equal(facts[facts.length - 1].source_document_id, modelEntry.fields.drive_mechanism.document_id);
  assert.equal(facts[facts.length - 1].evidence_tier, 'OFFICIAL_STIHL_MANUAL');
});

test('resolver does not overwrite existing reliable facts on manual conflicts, and NEEDS_EVIDENCE models stay empty', () => {
  const conflictModel = Object.entries(OFFICIAL_MANUAL_ENRICHMENT.models).find(([slug, entry]) => findModel(slug) && entry.conflicts?.some((c) => c.field === 'weight_kg' && c.existing_value != null));
  assert.ok(conflictModel, 'a model with a weight conflict exists');
  const [slug, entry] = conflictModel;
  const model = findModel(slug);
  assert.ok(model);
  const ctx = { query: model.model_name, model: model.model_name, model_slug: model.slug, baseModel: model.model_name, modelObj: model, category: model.category };
  const baseline = resolveTechnicalFields(ctx, db, { includeOfficialManuals: false });
  const withManual = resolveTechnicalFields(ctx, db);
  assert.equal(withManual.technicalSpecs.weight_kg, baseline.technicalSpecs.weight_kg, 'existing weight is not overwritten');
  assert.ok(entry.conflicts.some((c) => c.field === 'weight_kg' && c.status === 'CONFLICT_NOT_OVERWRITTEN'));
  const conflictField = withManual.publicEvidenceFields.weight_kg;
  assert.equal(conflictField?.sourceDocumentId, baseline.publicEvidenceFields.weight_kg?.sourceDocumentId, 'conflicting manual is not published as the weight source');
  const needs = Object.entries(OFFICIAL_MANUAL_ENRICHMENT.models).find(([needsSlug, e]) => e.extraction_status === 'NEEDS_EVIDENCE' && findModel(needsSlug));
  assert.ok(needs);
  const needsModel = findModel(needs[0]);
  const needsCtx = { query: needsModel.model_name, model: needsModel.model_name, model_slug: needsModel.slug, baseModel: needsModel.model_name, modelObj: needsModel, category: needsModel.category };
  const resolvedNeeds = resolveTechnicalFields(needsCtx, db);
  assert.equal(Object.keys(needs[1].fields || {}).length, 0);
  assert.ok(!Object.keys(resolvedNeeds.publicEvidenceFields || {}).some((key) => key === 'drive_source' || key === 'drive_mechanism'));
});

test('drive source and drive mechanism are strictly separate fields and labels', () => {
  assert.ok(!Object.values(OFFICIAL_MANUAL_ENRICHMENT.models).some((entry) => entry.fields?.drive_source?.value === 'DRIVE_SHAFT'));
  const driveSourceModels = Object.values(OFFICIAL_MANUAL_ENRICHMENT.models).filter((entry) => entry.fields?.drive_source);
  assert.ok(driveSourceModels.length > 100);
  assert.ok(driveSourceModels.every((entry) => ['PETROL', 'BATTERY', 'MAINS_ELECTRIC', 'ELECTRIC'].includes(entry.fields.drive_source.value)));
  const mechanisms = new Set(Object.values(OFFICIAL_MANUAL_ENRICHMENT.models).map((entry) => entry.fields?.drive_mechanism?.value).filter(Boolean));
  assert.ok(mechanisms.size >= 2);
  assert.ok([...mechanisms].every((value) => ['CLUTCH', 'DRIVE_SHAFT', 'ANGLE_GEARBOX', 'BELT_DRIVE', 'TRANSMISSION', 'DIRECT_DRIVE'].includes(value)));
});

test('manual evidence adds page-referenced rows to the machine passport', () => {
  const model = findModel('ms-261-c-m');
  assert.ok(model);
  const entry = OFFICIAL_MANUAL_ENRICHMENT.models['ms-261-c-m'];
  assert.ok(entry.fields.drive_mechanism);
  const vm = buildPassportViewModel({
    model: model.model_name,
    model_slug: model.slug,
    resolvedModel: model.model_name,
    exactModel: model.model_name,
    identityStatus: 'MODEL_CONFIRMED',
    category: model.category
  }, db);
  const row = (vm.technicalSpecRows || []).find((item) => item.startsWith('Aandrijvingsmechanisme:'));
  assert.ok(row, 'manual drive mechanism row exists');
  assert.ok(row.includes('Koppeling'));
  assert.ok(row.includes(`p. ${entry.fields.drive_mechanism.pdf_page}`));
  assert.ok(row.includes(entry.fields.drive_mechanism.document_id.replace(/^STIHL-/, '')) || row.includes(entry.fields.drive_mechanism.document_id));
});

test('extraction report covers all matched models with explicit page evidence status', () => {
  assert.equal(extractionReport.document_status.ok, 399);
  assert.equal(extractionReport.document_status.failed, 0);
  assert.equal(extractionReport.canonical_models_linked, 259);
  assert.equal(extractionReport.unique_canonical_model_pages, 249);
  assert.equal(Object.keys(OFFICIAL_MANUAL_ENRICHMENT.models).length, 249);
  const statuses = new Set(Object.values(OFFICIAL_MANUAL_ENRICHMENT.models).map((entry) => entry.extraction_status));
  assert.deepEqual([...statuses].sort(), ['ENRICHED', 'NEEDS_EVIDENCE', 'PARTIAL']);
  for (const [slug, entry] of Object.entries(OFFICIAL_MANUAL_ENRICHMENT.models)) {
    assert.ok(entry.canonical_model_id, `canonical model id for ${slug}`);
    for (const [field, evidence] of Object.entries(entry.fields || {})) {
      assert.ok(evidence.value !== undefined && evidence.value !== null && evidence.value !== '', `${slug}.${field} has a value`);
      assert.equal(evidence.evidence_type, 'OFFICIAL_STIHL_MANUAL');
      assert.ok(evidence.document_id, `${slug}.${field} has document id`);
      assert.ok(evidence.pdf_page >= 1, `${slug}.${field} has page reference`);
      assert.ok(evidence.document_language, `${slug}.${field} has language`);
      assert.ok('document_revision' in evidence, `${slug}.${field} has revision status`);
      assert.equal(evidence.extraction_status, 'EXTRACTED_WITH_PAGE_EVIDENCE');
    }
    for (const conflict of entry.conflicts || []) {
      assert.equal(conflict.status, 'CONFLICT_NOT_OVERWRITTEN');
      assert.notEqual(conflict.evidence_type, 'OFFICIAL_STIHL_MANUAL');
      assert.ok(conflict.reason_code, `${slug}.${conflict.field} has an explicit reason code`);
      assert.ok(conflict.reason, `${slug}.${conflict.field} has an explicit reason`);
    }
    for (const correction of Object.values(entry.corrections || {})) {
      assert.ok(correction.pdf_page >= 1, `${slug} correction has a page reference`);
      assert.equal(correction.evidence_type, 'OFFICIAL_STIHL_MANUAL');
      assert.ok(correction.correction_reason_code, `${slug} correction has a reason code`);
    }
  }
});

test('phase-2 links stay strict: 22 safe additions, no variant/generation aliases and no new pages', () => {
  const linkReport = readJson('data/official_manual_model_links_report.json');
  assert.equal(linkReport.phase1_linked_models, 237);
  assert.equal(linkReport.linked_in_phase2, 22);
  assert.equal(linkReport.canonical_models_after_phase2, 259);
  assert.equal(linkReport.registry_only_after_phase2, 503);
  assert.equal(linkReport.new_pages_published, 0);
  const reportAdditions = new Set(linkReport.added.map((item) => `${item.source_machine_name}->${item.canonical_model_slug}`));
  for (const page of Object.values(OFFICIAL_MANUALS_REGISTRY.model_pages)) {
    for (const match of page.link_matches || []) {
      if (match.added_in_phase === 'HANDLEIDINGEN-2') {
        assert.ok(reportAdditions.has(`${match.source_machine_name}->${page.canonical_model_slug}`), `phase-2 match ${match.source_machine_name} is reported`);
        assert.ok(['SERIES_CODE_MATCH', 'SERIES_CODE_TITLE_MATCH', 'GENERATION_ZERO'].includes(match.rule));
      }
    }
  }
  for (const machine of Object.values(OFFICIAL_MANUALS_REGISTRY.machines)) {
    if (machine.linked_in_phase === 'HANDLEIDINGEN-2') {
      assert.ok(['SERIES_CODE_MATCH', 'SERIES_CODE_TITLE_MATCH', 'GENERATION_ZERO'].includes(machine.link_rule));
      assert.equal(machine.registry_only, false);
    }
  }
});

test('proven corrections are applied only through page-referenced manual corrections', () => {
  const correctionCases = [
    ['br-380', 'weight_kg', 9.1],
    ['fs-40', 'electrode_gap_mm', 0.5],
    ['fs-96', 'displacement_cc', 31.7],
    ['mm-55', 'power_kw', 0.75],
    ['ms-461', 'chain_pitch', '3/8"']
  ];
  for (const [slug, field, expected] of correctionCases) {
    const entry = OFFICIAL_MANUAL_ENRICHMENT.models[slug];
    assert.ok(entry?.corrections?.[field], `${slug}.${field} has a correction entry`);
    const model = findModel(slug);
    const resolved = resolveTechnicalFields({ exactModelObj: model, model_slug: slug, model: model.model_name, baseModel: model.model_name, resolvedModel: model.model_name, identityStatus: 'MODEL_CONFIRMED', category: model.category }, db);
    assert.equal(resolved.technicalSpecs[field], expected, `${slug}.${field} is corrected`);
    assert.equal(resolved.fieldProvenance[field]?.evidenceTier, 'OFFICIAL_STIHL_MANUAL');
    assert.equal(resolved.fieldProvenance[field]?.evidenceStatus, 'OFFICIAL_DOCUMENTED');
    assert.equal(resolved.publicEvidenceFields[field]?.sourcePage, entry.corrections[field].pdf_page);
    const baseline = resolveTechnicalFields({ exactModelObj: model, model_slug: slug, model: model.model_name, baseModel: model.model_name, resolvedModel: model.model_name, identityStatus: 'MODEL_CONFIRMED', category: model.category }, db, { includeOfficialManuals: false });
    assert.notEqual(baseline.technicalSpecs[field], expected, `${slug}.${field} baseline differed before correction`);
  }
  assert.ok(!OFFICIAL_MANUAL_ENRICHMENT.models['ms-400'].corrections.displacement_cc, 'ambiguous MS 400 revision values are not forced as corrections');
  for (const field of ['displacement_cc', 'power_kw', 'power_hp', 'weight_kg']) {
    const conflict = OFFICIAL_MANUAL_ENRICHMENT.models['ms-400'].conflicts.find((c) => c.field === field);
    assert.equal(conflict?.reason_code, 'MULTIPLE_OFFICIAL_REVISIONS', `${field} keeps multiple revisions`);
    assert.equal(conflict?.status, 'CONFLICT_NOT_OVERWRITTEN');
  }
  const ms400 = findModel('ms-400');
  const ms400resolved = resolveTechnicalFields({ exactModelObj: ms400, model_slug: 'ms-400', model: ms400.model_name, baseModel: ms400.model_name, resolvedModel: ms400.model_name, identityStatus: 'MODEL_CONFIRMED', category: ms400.category }, db);
  assert.equal(ms400resolved.technicalSpecs.displacement_cc, undefined, 'MS 400 keeps both generation options without a single value');
  assert.equal(ms400resolved.technicalSpecs.power_kw, undefined, 'MS 400 keeps both power options without a single value');
  const fs131 = OFFICIAL_MANUAL_ENRICHMENT.models['fs-131'].corrections.spark_plug;
  assert.ok(fs131.value.includes('NGK CMR 6 H') && fs131.value.includes('BOSCH USR 4AC'));
  const fs131resolved = resolveTechnicalFields({ exactModelObj: findModel('fs-131'), model_slug: 'fs-131', model: 'FS 131', baseModel: 'FS 131', resolvedModel: 'FS 131', identityStatus: 'MODEL_CONFIRMED', category: findModel('fs-131').category }, db);
  assert.ok(fs131resolved.technicalSpecs.spark_plug.includes('BOSCH USR 4AC'));
});

test('remaining conflicts keep the existing value and carry a field-specific reason', () => {
  assert.equal(extractionReport.conflicts_total, 68);
  assert.equal(extractionReport.corrections_total, 6);
  assert.equal(extractionReport.phase1_reference.old_conflicts_total, 104);
  assert.equal(extractionReport.phase1_conflicts_resolved_total, 68);
  assert.equal(extractionReport.phase1_conflicts_remaining_total, 36);
  assert.equal(extractionReport.phase1_conflicts_resolved_total + extractionReport.phase1_conflicts_remaining_total, 104);
  const sparkConflicts = Object.entries(OFFICIAL_MANUAL_ENRICHMENT.models)
    .flatMap(([slug, entry]) => (entry.conflicts || []).filter((c) => c.field === 'spark_plug').map((c) => ({ slug, c })));
  assert.deepEqual(sparkConflicts.map((x) => x.slug).sort(), ['fs-91', 'fs-96', 'km-130', 'ms-311']);
  for (const { slug, c } of sparkConflicts) {
    assert.equal(c.status, 'CONFLICT_NOT_OVERWRITTEN');
    assert.ok(c.reason_code && c.reason);
    const model = findModel(slug);
    const resolved = resolveTechnicalFields({ exactModelObj: model, model_slug: slug, model: model.model_name, baseModel: model.model_name, resolvedModel: model.model_name, identityStatus: 'MODEL_CONFIRMED', category: model.category }, db);
    assert.equal(resolved.technicalSpecs.spark_plug, resolveTechnicalFields({ exactModelObj: model, model_slug: slug, model: model.model_name, baseModel: model.model_name, resolvedModel: model.model_name, identityStatus: 'MODEL_CONFIRMED', category: model.category }, db, { includeOfficialManuals: false }).technicalSpecs.spark_plug, `${slug} baseline remains`);
  }
});

test('machine passport shows three evidence classes and never lets a manual verify serial, year or ownership', () => {
  const model = findModel('ms-461');
  for (const locale of ['nl', 'de']) {
    const vm = buildPassportViewModel({ model: model.model_name, model_slug: model.slug, resolvedModel: model.model_name, exactModel: model.model_name, identityStatus: 'MODEL_CONFIRMED', category: model.category, locale }, db);
    assert.ok(vm.evidenceClassSummary, 'evidenceClassSummary exists');
    assert.equal(vm.evidenceClassSummary.official_verified.labelNl, 'Officieel geverifieerd');
    assert.equal(vm.evidenceClassSummary.other_reliable_evidence.labelNl, 'Ander betrouwbaar bewijs');
    assert.equal(vm.evidenceClassSummary.not_established.labelNl, 'Niet vastgesteld');
    assert.equal(vm.evidenceClassSummary.other_reliable_evidence.labelDe, 'Andere zuverlässige Quelle');
    assert.ok(vm.evidenceClassSummary.other_reliable_evidence.items.some((item) => /handleiding|Anleitung/i.test(item)));
    assert.ok(vm.evidenceClassSummary.not_established.items.some((item) => /Productiejaar|Baujahr/i.test(item)));
    assert.ok(vm.evidenceClassSummary.not_established.items.some((item) => /Eigendom|Eigentum/i.test(item)));
    assert.ok(vm.evidenceClassSummary.not_established.items.some((item) => /Serien/i.test(item)));
    assert.ok(!vm.evidenceClassSummary.official_verified.items.some((item) => /handleiding|Anleitung/i.test(item)));
    assert.ok(vm.evidenceClassSummary.manualVerificationNote.includes(locale === 'de' ? 'Seriennummer' : 'serienummer'));
    const vmVerifiedYear = buildPassportViewModel({ model: model.model_name, model_slug: model.slug, resolvedModel: model.model_name, exactModel: model.model_name, identityStatus: 'MODEL_CONFIRMED', category: model.category, locale, verified_build_year: 2015 }, db);
    assert.ok(vmVerifiedYear.evidenceClassSummary.official_verified.items.some((item) => /2015/.test(item)), 'verified build year is in the official evidence class');
    assert.ok(!vmVerifiedYear.evidenceClassSummary.not_established.items.some((item) => /Productiejaar|Baujahr:/i.test(item)), 'verified build year is not listed as not established');
    assert.ok(vmVerifiedYear.evidenceClassSummary.not_established.items.some((item) => /Eigendom|Eigentum/i.test(item)), 'ownership remains not established');
  }
});

test('ambiguous multi-variant weight rows are withheld instead of leaking a wrong model weight', () => {
  const entry = OFFICIAL_MANUAL_ENRICHMENT.models['hl-145'];
  assert.ok(!entry.fields.weight_kg, 'hl-145 weight is not published');
  assert.ok(entry.needs_evidence.includes('weight_kg'), 'hl-145 weight remains NEEDS_EVIDENCE');
  assert.ok(entry.withheld_fields?.some((w) => w.field === 'weight_kg' && w.reason_code === 'AMBIGUOUS_VARIANT_WEIGHT_MULTIPLE_VALUES'));
  assert.ok(extractionReport.withheld_ambiguous_observations?.some((w) => w.slug === 'hl-145' && w.field === 'weight_kg'));
  const model = findModel('hl-145');
  const resolved = resolveTechnicalFields({ exactModelObj: model, model_slug: 'hl-145', model: model.model_name, baseModel: model.model_name, resolvedModel: model.model_name, identityStatus: 'MODEL_CONFIRMED', category: model.category }, db);
  assert.notEqual(resolved.technicalSpecs.weight_kg, 1.4);
  assert.equal(resolved.technicalSpecs.weight_kg ?? null, null);
});
