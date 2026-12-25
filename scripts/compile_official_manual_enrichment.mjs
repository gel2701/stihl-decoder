/**
 * Fase HANDLEIDINGEN-1: merge official-manual PDF extraction results with the
 * existing trust layer. Only missing fields are added; existing equal values
 * are recorded as corroboration and differing values as conflicts without
 * overwriting the existing fact.
 *
 * Reads: data/official_manuals_registry.json, /tmp/official_manual_extractions/*.json
 * Writes: data/official_manual_enrichment.json,
 *         src/data/officialManualsEnrichment.js,
 *         data/official_manual_extraction_report.json
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { resolveTechnicalFields } from '../src/TechnicalFieldResolver.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const REGISTRY_PATH = path.join(ROOT, 'data/official_manuals_registry.json');
const DB_PATH = path.join(ROOT, 'data/stihl_database.json');
const PUBLIC_EVIDENCE_PATH = path.join(ROOT, 'data/public_evidence_facts.json');
const VERIFIED_SPECS_PATH = path.join(ROOT, 'data/verified_technical_specifications_registry.json');
const EXTRACTION_DIR = process.env.MANUAL_EXTRACTION_DIR || '/tmp/official_manual_extractions';
const OUT_JSON = path.join(ROOT, 'data/official_manual_enrichment.json');
const OUT_JS = path.join(ROOT, 'src/data/officialManualsEnrichment.js');
const OUT_REPORT = path.join(ROOT, 'data/official_manual_extraction_report.json');

const EXISTING_CORE_FIELDS = [
  'displacement_cc', 'power_kw', 'weight_kg', 'fuel_tank_ml', 'oil_tank_ml',
  'oil_mix_ratio', 'spark_plug', 'electrode_gap_mm', 'idle_speed_rpm', 'chain_pitch'
];
const NEW_TECHNICAL_FIELDS = [
  'drive_source', 'drive_mechanism', 'engine_type', 'engine_configuration',
  'fuel_min_octane_ron', 'fuel_max_ethanol_percent', 'guide_bar_lengths_cm',
  'blade_length_mm', 'air_velocity_m_s', 'air_flow_m3_h'
];
const ALL_PUBLIC_FIELDS = [...new Set([...EXISTING_CORE_FIELDS, ...NEW_TECHNICAL_FIELDS])];
const FUEL_ALIASES = {
  fuel_tank_ml: ['fuel_tank_l', 'fuel_tank_capacity_cm3'],
  oil_tank_ml: ['oil_tank_l', 'oil_tank_capacity_cm3']
};

const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
if (fs.existsSync(PUBLIC_EVIDENCE_PATH)) db.public_evidence = JSON.parse(fs.readFileSync(PUBLIC_EVIDENCE_PATH, 'utf8'));
if (fs.existsSync(VERIFIED_SPECS_PATH)) db.verified_specifications = JSON.parse(fs.readFileSync(VERIFIED_SPECS_PATH, 'utf8'));
const modelBySlug = new Map((db.models || []).map((model) => [model.slug, model]));

function normalizeComparable(field, value) {
  if (Array.isArray(value)) return JSON.stringify(value.map((v) => normalizeComparable(field, v)));
  if (typeof value === 'number') return String(Math.round(value * 10000) / 10000);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+(?:[.,]\d+)?$/.test(trimmed)) return String(Math.round(Number(trimmed.replace(',', '.')) * 10000) / 10000);
    return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  return JSON.stringify(value);
}

function toMillilitres(field, value) {
  if (value == null) return null;
  const num = typeof value === 'number' ? value : (typeof value === 'object' && 'value' in value ? Number(value.value) : Number(String(value).replace(',', '.')));
  if (!Number.isFinite(num)) return null;
  if (field === 'fuel_tank_ml' || field === 'oil_tank_ml') {
    const raw = typeof value === 'object' && value?.unit === 'l' ? num : null;
    // fuel_tank_l/oil_tank_l are stored as litres; converted by caller context.
    return raw != null ? raw * 1000 : num;
  }
  return num;
}

function getBaselineForField(baseline, field) {
  const publicField = baseline.publicEvidenceFields?.[field] || null;
  const specs = baseline.technicalSpecs || {};
  if (publicField?.evidence_status === 'OFFICIAL_CONFLICTED') {
    return { exists: true, conflicted: true, value: null, field, source: 'Bestaande bronconflict' };
  }
  if (specs[field] !== undefined && specs[field] !== null && specs[field] !== '') {
    return { exists: true, conflicted: false, value: specs[field], field, source: baseline.fieldProvenance?.[field]?.source || 'Bestaande technische registratie' };
  }
  for (const alias of FUEL_ALIASES[field] || []) {
    const aliasPublic = baseline.publicEvidenceFields?.[alias];
    if (aliasPublic?.evidence_status === 'OFFICIAL_CONFLICTED') {
      return { exists: true, conflicted: true, value: null, field: alias, source: 'Bestaande bronconflict' };
    }
    if (specs[alias] !== undefined && specs[alias] !== null && specs[alias] !== '') {
      let value = specs[alias];
      if ((alias === 'fuel_tank_l' || alias === 'oil_tank_l') && Number.isFinite(Number(value))) value = Number(value) * 1000;
      return { exists: true, conflicted: false, value, field: alias, source: baseline.fieldProvenance?.[alias]?.source || 'Bestaande technische registratie', converted_from: alias };
    }
  }
  if (publicField?.single_value_eligible && publicField.value != null && publicField.value !== '') {
    return { exists: true, conflicted: false, value: publicField.value, field, source: publicField.sourceDocumentTitle || 'Bestaande openbare bron' };
  }
  return { exists: false, conflicted: false, value: null, field, source: null };
}

function existingDriveSource(baseline) {
  const ps = baseline.driveClassification?.power_source;
  if (ps === 'PETROL') return 'PETROL';
  if (ps === 'BATTERY') return 'BATTERY';
  if (ps === 'ELECTRIC_CORDED' || ps === 'MAINS_ELECTRIC' || ps === 'ELECTRIC') return 'MAINS_ELECTRIC';
  return null;
}

function valuesEqual(field, manualValue, baselineValue) {
  if (field === 'drive_source') return normalizeComparable(field, manualValue) === normalizeComparable(field, baselineValue);
  return normalizeComparable(field, manualValue) === normalizeComparable(field, baselineValue);
}

const extractionFiles = fs.existsSync(EXTRACTION_DIR)
  ? fs.readdirSync(EXTRACTION_DIR).filter((file) => file.endsWith('.json')).sort()
  : [];
const extractedDocs = new Map();
for (const file of extractionFiles) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(EXTRACTION_DIR, file), 'utf8'));
    if (parsed.document_id) extractedDocs.set(parsed.document_id, parsed);
  } catch (error) {
    console.warn(`Kan extractiebestand ${file} niet lezen: ${error.message}`);
  }
}

const enrichment = {
  schema: 'official-stihl-manual-enrichment-v1',
  generated_at: new Date().toISOString(),
  evidence_type: 'OFFICIAL_STIHL_MANUAL',
  source_policy: 'Alleen waarden met expliciet model-/uitvoeringsbewijs en paginanummer uit een officiële STIHL-handleiding. Bestaande waarden worden nooit overschreven.',
  models: {}
};

const report = {
  schema: 'official-stihl-manual-extraction-report-v1',
  generated_at: new Date().toISOString(),
  extraction_documents_seen: extractedDocs.size,
  document_status: { ok: 0, failed: 0, no_models: 0 },
  model_status: {},
  fields_added_total: 0,
  fields_added_by_field: {},
  resolved_existing_missing_total: 0,
  resolved_new_missing_total: 0,
  conflicts_total: 0,
  conflicts_by_field: {},
  corroborations_total: 0,
  corroborations_by_field: {},
  drive_source_summary: { existing_unknown_before: 0, manual_added: 0, corroborated_existing: 0, conflicts: 0 },
  drive_mechanism_summary: { added: 0, models_with_existing_missing_before: 0, conflicts: 0 },
  needs_evidence_models: 0,
  needs_evidence_by_field: {},
  link_availability: {},
  document_revision: { stated: 0, not_stated: 0 },
  priority_progress: {},
  models_enriched: 0,
  models_with_conflicts: 0,
  models_with_remaining_needs_evidence: 0
};

// Pre-seed baseline stats for all linked canonical pages (including models without a successful extraction).
const baselineBySlug = new Map();
for (const [slug, page] of Object.entries(registry.model_pages || {})) {
  const model = modelBySlug.get(slug);
  if (!model) continue;
  const baseline = resolveTechnicalFields({
    exactModelObj: model,
    model_slug: slug,
    model: model.model_name,
    baseModel: model.model_name,
    resolvedModel: model.model_name,
    identityStatus: 'MODEL_CONFIRMED',
    category: model.category
  }, db, { includeSeriesSpecs: true, includeOfficialManuals: false });
  baselineBySlug.set(slug, baseline);
}

const modelsWithExtraction = new Map();
for (const doc of extractedDocs.values()) {
  if (!doc.document_id) continue;
  if (doc.error) { report.document_status.failed += 1; continue; }
  if (!Array.isArray(doc.models) || doc.models.length === 0) { report.document_status.no_models += 1; continue; }
  report.document_status.ok += 1;
  if (doc.document_revision) report.document_revision.stated += 1; else report.document_revision.not_stated += 1;
  for (const modelEntry of doc.models) {
    if (!modelsWithExtraction.has(modelEntry.slug)) modelsWithExtraction.set(modelEntry.slug, []);
    modelsWithExtraction.get(modelEntry.slug).push({ doc, modelEntry });
  }
}

// Track status for every linked model, including failures / no extraction cache.
for (const [slug, page] of Object.entries(registry.model_pages || {})) {
  const model = modelBySlug.get(slug);
  if (!model) continue;
  const baseline = baselineBySlug.get(slug);
  const records = modelsWithExtraction.get(slug) || [];
  const preferredLink = (page.links || []).find((l) => l.language === 'nl') || (page.links || []).find((l) => l.language === 'de') || (page.links || [])[0] || null;
  const documentId = preferredLink?.document_id || null;
  const doc = documentId ? extractedDocs.get(documentId) : null;
  const entry = {
    canonical_model_slug: slug,
    canonical_model_id: model.id || page.canonical_model_id || null,
    canonical_model_name: model.model_name || page.canonical_model_name,
    category_slug: page.category_slug || model.category_slug || null,
    page_url: page.page_url || null,
    source_documents: [],
    fields: {},
    conflicts: [],
    corroborations: [],
    needs_evidence: [],
    extraction_status: 'NEEDS_EVIDENCE',
    extraction_note: null
  };
  const record = records.find((r) => r.doc.document_id === documentId) || records[0] || null;
  const extraction = record?.modelEntry?.extraction || null;

  if (!doc) {
    entry.extraction_status = 'NO_EXTRACTION_CACHE';
    entry.extraction_note = 'Geen extractieresultaat beschikbaar voor het voorkeursdocument.';
    entry.needs_evidence = [...ALL_PUBLIC_FIELDS.filter((f) => !getBaselineForField(baseline, f).exists)];
  } else if (doc.error) {
    entry.extraction_status = 'EXTRACTION_FAILED';
    entry.extraction_note = `PDF/extractie mislukt: ${doc.error}`;
    entry.needs_evidence = [...ALL_PUBLIC_FIELDS.filter((f) => !getBaselineForField(baseline, f).exists)];
  } else if (!extraction) {
    entry.extraction_status = 'EXTRACTION_FAILED';
    entry.extraction_note = record?.modelEntry?.model_error || 'Geen modelresultaat in extractie.';
    entry.needs_evidence = [...ALL_PUBLIC_FIELDS.filter((f) => !getBaselineForField(baseline, f).exists)];
  } else {
    const linkStatus = doc.url && registry.documents?.[doc.document_id]?.link_check?.status;
    const linkOk = linkStatus === 'OK';
    entry.source_documents.push({
      document_id: doc.document_id,
      title: doc.title,
      language: doc.language,
      language_label: doc.language === 'nl' ? 'Nederlands' : doc.language === 'de' ? 'Deutsch' : doc.language === 'en' ? 'English' : doc.language,
      date: doc.date,
      document_revision: doc.document_revision || null,
      revision_status: doc.document_revision ? 'STATED_IN_PDF' : 'NOT_STATED_IN_PDF',
      url: doc.url,
      link_status: linkStatus || 'UNKNOWN',
      pages: doc.pages || 0
    });
    const baselineConflicts = new Set();
    for (const field of ALL_PUBLIC_FIELDS) {
      const fieldResult = extraction.fields?.[field];
      if (!fieldResult) continue;
      const base = getBaselineForField(baseline, field);
      let compareBase = base;
      if (field === 'drive_source') {
        const existingDrive = existingDriveSource(baseline);
        compareBase = existingDrive ? { exists: true, conflicted: false, value: existingDrive, field: 'driveClassification.power_source', source: 'Bestaande aandrijvingsclassificatie' } : { exists: false };
      }
      if (compareBase.exists) {
        if (compareBase.conflicted) {
          entry.conflicts.push({
            field,
            conflict_type: 'EXISTING_SOURCE_CONFLICT',
            existing_value: null,
            existing_field: compareBase.field,
            manual_value: fieldResult.value,
            unit: fieldResult.unit || null,
            document_id: doc.document_id,
            document_title: doc.title,
            document_language: doc.language,
            document_revision: doc.document_revision || null,
            pdf_page: fieldResult.pdf_page,
            raw_value: fieldResult.raw_value || null,
            status: 'CONFLICT_NOT_OVERWRITTEN'
          });
          baselineConflicts.add(field);
          continue;
        }
        if (valuesEqual(field, fieldResult.value, compareBase.value)) {
          if (field === 'drive_source' && linkOk) {
            // The existing drive classification is a categorical rule, not a
            // page-referenced technical field. Add the manual evidence as a
            // separate corroborating field without changing the classification.
            entry.fields[field] = {
              value: fieldResult.value,
              unit: fieldResult.unit || null,
              document_id: doc.document_id,
              document_title: doc.title,
              document_language: doc.language,
              document_date: doc.date || null,
              document_revision: doc.document_revision || null,
              revision_status: doc.document_revision ? 'STATED_IN_PDF' : 'NOT_STATED_IN_PDF',
              pdf_page: fieldResult.pdf_page,
              pdf_pages: fieldResult.pdf_pages || [fieldResult.pdf_page],
              label: fieldResult.label || field,
              raw_value: fieldResult.raw_value || null,
              evidence_type: 'OFFICIAL_STIHL_MANUAL',
              extraction_status: 'EXTRACTED_WITH_PAGE_EVIDENCE',
              extraction_method: 'PDF_TEXT_MODEL_SCOPED',
              document_url: doc.url,
              corroborates_existing_classification: true,
              existing_classification_value: compareBase.value
            };
          } else {
            entry.corroborations.push({
              field,
              existing_value: compareBase.value,
              existing_field: compareBase.field,
              manual_value: fieldResult.value,
              unit: fieldResult.unit || null,
              document_id: doc.document_id,
              pdf_page: fieldResult.pdf_page,
              status: 'CORROBORATES_EXISTING'
            });
          }
          continue;
        }
        entry.conflicts.push({
          field,
          conflict_type: 'VALUE_MISMATCH',
          existing_value: compareBase.value,
          existing_field: compareBase.field,
          existing_source: compareBase.source || null,
          manual_value: fieldResult.value,
          unit: fieldResult.unit || null,
          document_id: doc.document_id,
          document_title: doc.title,
          document_language: doc.language,
          document_revision: doc.document_revision || null,
          pdf_page: fieldResult.pdf_page,
          raw_value: fieldResult.raw_value || null,
          status: 'CONFLICT_NOT_OVERWRITTEN'
        });
        baselineConflicts.add(field);
        continue;
      }
      if (!linkOk) {
        entry.needs_evidence.push(`${field} (link niet geverifieerd)`);
        continue;
      }
      entry.fields[field] = {
        value: fieldResult.value,
        unit: fieldResult.unit || null,
        document_id: doc.document_id,
        document_title: doc.title,
        document_language: doc.language,
        document_date: doc.date || null,
        document_revision: doc.document_revision || null,
        revision_status: doc.document_revision ? 'STATED_IN_PDF' : 'NOT_STATED_IN_PDF',
        pdf_page: fieldResult.pdf_page,
        pdf_pages: fieldResult.pdf_pages || [fieldResult.pdf_page],
        label: fieldResult.label || field,
        raw_value: fieldResult.raw_value || null,
        evidence_type: 'OFFICIAL_STIHL_MANUAL',
        extraction_status: 'EXTRACTED_WITH_PAGE_EVIDENCE',
        extraction_method: 'PDF_TEXT_MODEL_SCOPED',
        document_url: doc.url
      };
    }
    // Extractor needs-evidence fields that are still missing after enrichment.
    for (const missingField of extraction.needs_evidence || []) {
      const base = getBaselineForField(baseline, missingField);
      if (!base.exists && !entry.fields[missingField] && !entry.needs_evidence.includes(missingField)) {
        entry.needs_evidence.push(missingField);
      }
    }
    entry.extraction_status = Object.keys(entry.fields).length > 0
      ? (entry.needs_evidence.length > 0 ? 'PARTIAL' : 'ENRICHED')
      : (entry.conflicts.length > 0 ? 'CONFLICT_ONLY' : (extraction.extraction_status || 'NEEDS_EVIDENCE'));
    entry.extraction_note = record?.modelEntry?.extraction?.extraction_note || null;
    entry.extractor_status = extraction.extraction_status || null;
    entry.extracted_language = doc.language;
    entry.extracted_document_id = doc.document_id;
    entry.pdf_pages = doc.pages || 0;
    entry.section_pages = extraction.section_pages || [];
  }

  enrichment.models[slug] = entry;
  report.model_status[entry.extraction_status] = (report.model_status[entry.extraction_status] || 0) + 1;

  for (const [field, evidence] of Object.entries(entry.fields)) {
    report.fields_added_total += 1;
    report.fields_added_by_field[field] = (report.fields_added_by_field[field] || 0) + 1;
    if (EXISTING_CORE_FIELDS.includes(field)) report.resolved_existing_missing_total += 1;
    if (NEW_TECHNICAL_FIELDS.includes(field)) report.resolved_new_missing_total += 1;
  }
  for (const conflict of entry.conflicts) {
    report.conflicts_total += 1;
    report.conflicts_by_field[conflict.field] = (report.conflicts_by_field[conflict.field] || 0) + 1;
  }
  report.corroborations_total += entry.corroborations.length;
  for (const c of entry.corroborations) {
    report.corroborations_by_field[c.field] = (report.corroborations_by_field[c.field] || 0) + 1;
    if (c.field === 'drive_source') report.drive_source_summary.corroborated_existing += 1;
  }
  for (const c of entry.conflicts) {
    if (c.field === 'drive_source') report.drive_source_summary.conflicts += 1;
    if (c.field === 'drive_mechanism') report.drive_mechanism_summary.conflicts += 1;
  }
  if (entry.fields.drive_source) report.drive_source_summary.manual_added += 1;
  if (entry.fields.drive_mechanism) report.drive_mechanism_summary.added += 1;
  if (entry.conflicts.length > 0) report.models_with_conflicts += 1;
  if (Object.keys(entry.fields).length > 0) report.models_enriched += 1;
  if (entry.needs_evidence.length > 0) {
    report.models_with_remaining_needs_evidence += 1;
    report.needs_evidence_models += 1;
    for (const field of entry.needs_evidence) {
      const cleanField = String(field).split(' ')[0];
      report.needs_evidence_by_field[cleanField] = (report.needs_evidence_by_field[cleanField] || 0) + 1;
    }
  }
}

// Language link availability on existing model pages (only verified OK links are publishable).
const linkAvailability = { total: 0, ok: 0, failed: 0, pending: 0, by_language: {} };
for (const page of Object.values(registry.model_pages || {})) {
  for (const link of page.links || []) {
    linkAvailability.total += 1;
    const status = link.link_status || 'PENDING';
    if (status === 'OK') linkAvailability.ok += 1;
    else if (status === 'FAILED') linkAvailability.failed += 1;
    else linkAvailability.pending += 1;
    if (!linkAvailability.by_language[link.language]) linkAvailability.by_language[link.language] = { total: 0, ok: 0, failed: 0, pending: 0 };
    linkAvailability.by_language[link.language].total += 1;
    if (status === 'OK') linkAvailability.by_language[link.language].ok += 1;
    else if (status === 'FAILED') linkAvailability.by_language[link.language].failed += 1;
    else linkAvailability.by_language[link.language].pending += 1;
  }
}
report.link_availability = linkAvailability;

// Before/after missing-field progress across all linked canonical model pages.
const progress = {
  existing_core_fields: { before_missing: 0, after_missing: 0, resolved: 0 },
  new_technical_fields: { before_missing: 0, after_missing: 0, resolved: 0 },
  all_fields: { before_missing: 0, after_missing: 0, resolved: 0 },
  by_field: {},
  models_complete_core_before: 0,
  models_complete_core_after: 0
};
for (const [slug, baseline] of baselineBySlug.entries()) {
  const entry = enrichment.models[slug];
  let coreMissingBefore = 0;
  let coreMissingAfter = 0;
  for (const field of EXISTING_CORE_FIELDS) {
    const base = getBaselineForField(baseline, field);
    const existsBefore = base.exists && !base.conflicted;
    const existsAfter = existsBefore || Boolean(entry?.fields?.[field]);
    if (!progress.by_field[field]) progress.by_field[field] = { category: 'existing', before_missing: 0, after_missing: 0, resolved: 0 };
    if (!existsBefore) { progress.existing_core_fields.before_missing += 1; progress.all_fields.before_missing += 1; progress.by_field[field].before_missing += 1; coreMissingBefore += 1; }
    if (!existsAfter) { progress.existing_core_fields.after_missing += 1; progress.all_fields.after_missing += 1; progress.by_field[field].after_missing += 1; coreMissingAfter += 1; }
    if (!existsBefore && existsAfter) { progress.existing_core_fields.resolved += 1; progress.all_fields.resolved += 1; progress.by_field[field].resolved += 1; }
  }
  if (coreMissingBefore === 0) progress.models_complete_core_before += 1;
  if (coreMissingAfter === 0) progress.models_complete_core_after += 1;
  for (const field of NEW_TECHNICAL_FIELDS) {
    const base = getBaselineForField(baseline, field);
    const existsBefore = base.exists && !base.conflicted;
    const existsAfter = existsBefore || Boolean(entry?.fields?.[field]);
    if (!progress.by_field[field]) progress.by_field[field] = { category: 'new', before_missing: 0, after_missing: 0, resolved: 0 };
    if (!existsBefore) { progress.new_technical_fields.before_missing += 1; progress.all_fields.before_missing += 1; progress.by_field[field].before_missing += 1; }
    if (!existsAfter) { progress.new_technical_fields.after_missing += 1; progress.all_fields.after_missing += 1; progress.by_field[field].after_missing += 1; }
    if (!existsBefore && existsAfter) { progress.new_technical_fields.resolved += 1; progress.all_fields.resolved += 1; progress.by_field[field].resolved += 1; }
  }
}
report.priority_progress = progress;
report.drive_source_summary.existing_unknown_before = [...baselineBySlug.values()].filter((b) => !existingDriveSource(b)).length;
report.drive_mechanism_summary.models_with_existing_missing_before = progress.by_field.drive_mechanism?.before_missing || 0;

// Preserve extraction language/count summaries.
report.registry_links = linkAvailability;
report.unique_documents = registry.counts?.unique_documents || 0;
report.canonical_models_linked = registry.counts?.canonical_models_matched || 0;
report.registry_only_machines = registry.counts?.registry_only_machines || 0;

fs.writeFileSync(OUT_JSON, `${JSON.stringify(enrichment, null, 2)}\n`);
fs.writeFileSync(OUT_REPORT, `${JSON.stringify(report, null, 2)}\n`);

// Browser-safe compact module for UI/resolver use.
const compactModels = {};
for (const [slug, entry] of Object.entries(enrichment.models)) {
  compactModels[slug] = {
    canonical_model_slug: entry.canonical_model_slug,
    canonical_model_id: entry.canonical_model_id,
    canonical_model_name: entry.canonical_model_name,
    category_slug: entry.category_slug,
    page_url: entry.page_url,
    extraction_status: entry.extraction_status,
    source_documents: entry.source_documents,
    fields: Object.fromEntries(Object.entries(entry.fields).map(([field, ev]) => [field, {
      value: ev.value,
      unit: ev.unit,
      document_id: ev.document_id,
      document_title: ev.document_title,
      document_language: ev.document_language,
      document_date: ev.document_date,
      document_revision: ev.document_revision,
      revision_status: ev.revision_status,
      pdf_page: ev.pdf_page,
      pdf_pages: ev.pdf_pages || [ev.pdf_page],
      label: ev.label,
      raw_value: ev.raw_value,
      evidence_type: ev.evidence_type,
      extraction_status: ev.extraction_status
    }])),
    conflicts: entry.conflicts.map((c) => ({
      field: c.field,
      conflict_type: c.conflict_type,
      existing_value: c.existing_value,
      manual_value: c.manual_value,
      unit: c.unit,
      pdf_page: c.pdf_page,
      status: c.status
    })),
    corroborations: entry.corroborations,
    needs_evidence: entry.needs_evidence
  };
}
const compactEnrichment = {
  schema: enrichment.schema,
  generated_at: enrichment.generated_at,
  evidence_type: 'OFFICIAL_STIHL_MANUAL',
  models: compactModels
};
const js = `/**\n * Auto-generated official STIHL manual enrichment (browser-safe pure data).\n * Fase HANDLEIDINGEN-1. Generated by scripts/compile_official_manual_enrichment.mjs\n */\nexport const OFFICIAL_MANUAL_ENRICHMENT = ${JSON.stringify(compactEnrichment)};\n\nexport default OFFICIAL_MANUAL_ENRICHMENT;\n`;
fs.writeFileSync(OUT_JS, js);

console.log(JSON.stringify({
  models: Object.keys(enrichment.models).length,
  models_enriched: report.models_enriched,
  model_status: report.model_status,
  fields_added_total: report.fields_added_total,
  fields_added_by_field: report.fields_added_by_field,
  conflicts_total: report.conflicts_total,
  conflicts_by_field: report.conflicts_by_field,
  corroborations_total: report.corroborations_total,
  priority_progress: {
    existing_core_fields: progress.existing_core_fields,
    new_technical_fields: progress.new_technical_fields,
    all_fields: progress.all_fields,
    models_complete_core_before: progress.models_complete_core_before,
    models_complete_core_after: progress.models_complete_core_after
  },
  link_availability: report.link_availability,
  document_status: report.document_status,
  document_revision: report.document_revision
}, null, 2));
