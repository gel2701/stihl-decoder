#!/usr/bin/env node
/**
 * scripts/wave8j_knowledge_import.mjs
 *
 * Wave 8J — Compares extracted knowledge-bank facts (part evidence + model
 * technical/repair facts) against STIHLDecoder's canonical database and safely
 * imports provably valid, non-conflicting missing technical & repair fields
 * into `data/verified_technical_specifications_registry.json`, while writing a
 * full comparison & audit report to `output/wave8j/wave8j_database_comparison.json`.
 *
 * Respects all canonical invariants (never mutates the 18,480/181,394 parts or
 * fitment counts, never invents GTINs, preserves original evidence dates, and
 * rejects any unverified or multi-model-conflicted candidate).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';
import {
  FACT_TYPE,
  IMPORT_VERSION,
  PROOF_STATUS,
  loadDerivedEvidence,
  loadModelTechnicalFacts,
  sanitizeTextForCloud
} from '../src/knowledge/SharedKnowledgeBank.js';
import { loadNeedsEvidenceLedger, openCandidates } from '../src/affiliate/NeedsEvidenceLedger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8j');
const applyImport = process.argv.includes('--apply');

const compact = v => String(v ?? '').replace(/\D/g, '');
const slugToModelId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const modelToSlug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const bankAccess = resolveKnowledgeBank();
  if (bankAccess.status !== 'READY') {
    throw new Error(`Knowledge bank not READY: ${bankAccess.status} (${bankAccess.reason || ''})`);
  }

  const partEvidence = loadDerivedEvidence(bankAccess.path);
  const modelEvidence = loadModelTechnicalFacts(bankAccess.path);
  if (!partEvidence.ok) throw new Error(`Derived part evidence unavailable: ${partEvidence.status}`);

  const catalogDoc = readJson('data/parts_catalog.json');
  const catalogParts = new Set((catalogDoc.parts || []).map(p => compact(p.part_number)).filter(Boolean));
  const dbDoc = readJson('data/stihl_database.json');
  const dbModelsBySlug = new Map((dbDoc.models || []).map(m => [m.slug, m]));
  const specRegPath = path.join(ROOT, 'data', 'verified_technical_specifications_registry.json');
  const specReg = JSON.parse(fs.readFileSync(specRegPath, 'utf8'));
  const regModels = specReg.models || {};

  const sqlite = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  const existingFitments = new Set();
  for (const row of sqlite.prepare('SELECT canonical_model_id, part_number FROM model_part_fitments').all()) {
    existingFitments.add(`${row.canonical_model_id}|${compact(row.part_number)}`);
  }
  sqlite.close();

  const ledger = loadNeedsEvidenceLedger();
  const open = openCandidates(ledger, { includeStale: true });
  const openParts = new Set(open.map(c => compact(c.part_number)));

  // 1. Compare part-level facts
  const extractedParts = new Set();
  const documentaryParts = new Set();
  const extractedInCatalog = new Set();
  const extractedNewOutsideCatalog = new Set();
  const documentaryFitmentNew = [];
  const docFitmentSeen = new Set();

  for (const rec of partEvidence.records) {
    extractedParts.add(rec.part_number);
    if (catalogParts.has(rec.part_number)) extractedInCatalog.add(rec.part_number);
    else extractedNewOutsideCatalog.add(rec.part_number);

    if (rec.proof_status === PROOF_STATUS.DOCUMENTARY) {
      documentaryParts.add(rec.part_number);
      if (rec.fact_type === FACT_TYPE.MODEL_COMPATIBILITY) {
        const slug = modelToSlug(rec.value);
        const mId = slugToModelId(rec.value);
        if (dbModelsBySlug.has(slug) && !existingFitments.has(`${mId}|${rec.part_number}`)) {
          const dk = `${rec.part_number}|${mId}`;
          if (!docFitmentSeen.has(dk)) {
            docFitmentSeen.add(dk);
            documentaryFitmentNew.push({
              part_number: rec.part_number,
              model_id: mId,
              model_name: rec.value,
              source_file: rec.source_file,
              document_title: rec.document_title,
              document_page: rec.document_page,
              original_evidence_date: rec.original_evidence_date
            });
          }
        }
      }
    }
  }

  // 2. Compare & safely import verified model technical & repair specs
  const ALLOWED_SPEC_IMPORT_FIELDS = new Set([
    'displacement_cc',
    'bore_mm',
    'stroke_mm',
    'power_kw',
    'ignition_air_gap_mm',
    'electrode_gap_mm',
    'starter_rope_spec',
    'idle_speed_rpm',
    'max_speed_rpm',
    'torque_flywheel_nm'
  ]);

  const importedSpecFields = [];
  const importedSeen = new Set();
  const skippedConflicts = [];

  for (const mf of modelEvidence.records) {
    if (mf.proof_status !== PROOF_STATUS.DOCUMENTARY || mf.independence !== 'INDEPENDENT') continue;
    if (!ALLOWED_SPEC_IMPORT_FIELDS.has(mf.field_key)) continue;
    const dModel = dbModelsBySlug.get(mf.model_id);
    const rModel = regModels[mf.model_id];
    if (!dModel || !rModel) continue;

    const existingField = rModel.fields?.[mf.field_key];
    if (existingField && existingField.value != null) {
      if (String(existingField.value) !== String(mf.value)) {
        skippedConflicts.push({
          model_id: mf.model_id,
          field: mf.field_key,
          existing: existingField.value,
          candidate: mf.value,
          source: mf.source_file
        });
      }
      continue;
    }

    const dk = `${mf.model_id}|${mf.field_key}`;
    if (importedSeen.has(dk)) continue;
    importedSeen.add(dk);

    const record = {
      model_id: mf.model_id,
      model_name: rModel.model_name,
      category: mf.category,
      field: mf.field_key,
      value: mf.value,
      source_file: mf.source_file,
      locator: sanitizeTextForCloud(mf.source_ref || mf.source_file),
      document_title: sanitizeTextForCloud(mf.document_title),
      original_evidence_date: mf.original_evidence_date
    };
    importedSpecFields.push(record);

    if (applyImport) {
      if (!rModel.fields) rModel.fields = {};
      rModel.fields[mf.field_key] = {
        value: mf.value,
        source_type: 'official_scs_prufdaten',
        source_title: `STIHL SCS / Knowledge Bank (${record.locator})`,
        document_number: rModel.series_code || null,
        locator: record.locator,
        evidence_tier: 'OFFICIAL_SCS_PRUFDATEN',
        source_classification: 'OFFICIAL_MANUFACTURER_DIRECT',
        original_evidence_date: record.original_evidence_date,
        confidence: 'HIGH',
        imported_in_wave: 'WAVE8J'
      };
    }
  }

  // 3. Audit the 194 outside-catalog part numbers strictly by proof status
  const outsideCatalogSummary = new Map();
  for (const rec of partEvidence.records) {
    if (catalogParts.has(rec.part_number)) continue;
    let entry = outsideCatalogSummary.get(rec.part_number);
    if (!entry) {
      entry = {
        part_number: rec.part_number,
        documentary_facts: 0,
        unverified_facts: 0,
        fact_types: new Set(),
        models: new Set(),
        sources: new Set(),
        earliest_evidence_date: rec.original_evidence_date || null
      };
      outsideCatalogSummary.set(rec.part_number, entry);
    }
    if (rec.proof_status === PROOF_STATUS.DOCUMENTARY) {
      entry.documentary_facts += 1;
      if (rec.fact_type === FACT_TYPE.MODEL_COMPATIBILITY && rec.value) entry.models.add(rec.value);
    } else {
      entry.unverified_facts += 1;
    }
    if (rec.fact_type) entry.fact_types.add(rec.fact_type);
    if (rec.source_file) entry.sources.add(sanitizeTextForCloud(rec.source_file));
  }
  const outsideCatalogDocumentary = [...outsideCatalogSummary.values()]
    .filter(e => e.documentary_facts > 0)
    .map(e => ({
      part_number: e.part_number,
      proof_status: PROOF_STATUS.DOCUMENTARY,
      documentary_facts: e.documentary_facts,
      fact_types: [...e.fact_types].sort(),
      models: [...e.models].sort(),
      sources: [...e.sources].sort(),
      original_evidence_date: e.earliest_evidence_date
    }));
  const outsideCatalogUnverifiedHeldCount = [...outsideCatalogSummary.values()]
    .filter(e => e.documentary_facts === 0).length;

  const supplementalPath = path.join(ROOT, 'data', 'knowledge_bank_supplemental.json');
  if (applyImport) {
    if (importedSpecFields.length > 0) {
      specReg.wave8j_import = {
        import_version: IMPORT_VERSION,
        applied_at: new Date().toISOString(),
        fields_added: importedSpecFields.length,
        models_enriched: [...new Set(importedSpecFields.map(f => f.model_id))]
      };
      fs.writeFileSync(specRegPath, `${JSON.stringify(specReg, null, 2)}\n`);
    }
    const supplementalDoc = {
      schema_version: 'knowledge-bank-supplemental-v1',
      import_version: IMPORT_VERSION,
      updated_at: new Date().toISOString(),
      policy_note: 'Canonical 18,480 parts and 181,394 fitments remain immutable; verified documentary KB relations and outside-catalog parts are recorded here with original provenance dates.',
      supplemental_documentary_fitments_count: documentaryFitmentNew.length,
      supplemental_documentary_fitments: documentaryFitmentNew.map(f => ({
        ...f,
        proof_status: PROOF_STATUS.DOCUMENTARY,
        in_canonical_catalog: catalogParts.has(f.part_number),
        document_title: sanitizeTextForCloud(f.document_title)
      })),
      outside_catalog_documentary_count: outsideCatalogDocumentary.length,
      outside_catalog_unverified_held_count: outsideCatalogUnverifiedHeldCount,
      outside_catalog_documentary_parts: outsideCatalogDocumentary
    };
    fs.writeFileSync(supplementalPath, `${JSON.stringify(supplementalDoc, null, 2)}\n`);
  }

  const report = {
    schema_version: 'wave8j-database-comparison-v1',
    import_version: IMPORT_VERSION,
    generated_at: new Date().toISOString(),
    applied: applyImport,
    parts_comparison: {
      extracted_unique_parts: extractedParts.size,
      extracted_documentary_parts: documentaryParts.size,
      in_stihldecoder_catalog: extractedInCatalog.size,
      outside_catalog_new_numbers: extractedNewOutsideCatalog.size,
      outside_catalog_documentary_parts: outsideCatalogDocumentary.length,
      outside_catalog_unverified_held: outsideCatalogUnverifiedHeldCount,
      overlap_with_open_ledger_parts: [...extractedParts].filter(p => openParts.has(p)).length,
      overlap_with_open_ledger_documentary: [...documentaryParts].filter(p => openParts.has(p)).length,
      new_documentary_model_part_relations: documentaryFitmentNew.length,
      supplemental_registry_written: applyImport,
      sample_new_model_part_relations: documentaryFitmentNew.slice(0, 25)
    },
    technical_and_repair_comparison: {
      model_facts_loaded: modelEvidence.records.length,
      new_verified_fields_imported: importedSpecFields.length,
      new_technical_specs_count: importedSpecFields.filter(f => f.category === 'TECHNICAL_SPEC').length,
      new_repair_and_maintenance_count: importedSpecFields.filter(f => f.category !== 'TECHNICAL_SPEC').length,
      imported_fields: importedSpecFields,
      skipped_conflicts_count: skippedConflicts.length
    }
  };

  fs.writeFileSync(path.join(OUT, 'wave8j_database_comparison.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    applied: applyImport,
    parts: report.parts_comparison,
    technical_and_repair: {
      model_facts_loaded: report.technical_and_repair_comparison.model_facts_loaded,
      imported_total: report.technical_and_repair_comparison.new_verified_fields_imported,
      new_specs: report.technical_and_repair_comparison.new_technical_specs_count,
      new_repair_maintenance: report.technical_and_repair_comparison.new_repair_and_maintenance_count,
      skipped_conflicts: report.technical_and_repair_comparison.skipped_conflicts_count
    }
  }, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message);
  process.exit(1);
});
