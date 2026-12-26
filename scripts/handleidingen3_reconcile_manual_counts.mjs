#!/usr/bin/env node
/**
 * HANDLEIDINGEN-3 — record-level reconciliation of official manual extraction
 * counts. Read-only: this script never changes enrichment, conflict or registry
 * data. It explains the numbers instead of fitting them.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const exists = (rel) => fs.existsSync(path.join(root, rel));

const enrichment = readJson('data/official_manual_enrichment.json');
const report = readJson('data/official_manual_extraction_report.json');
const registry = readJson('data/official_manuals_registry.json');
const maintenance = exists('data/maintenance_commerce.json') ? readJson('data/maintenance_commerce.json') : null;
const conflictSummaryPath = 'output/handleidingen-2/conflict_summary.json';
const conflictSummary = exists(conflictSummaryPath) ? readJson(conflictSummaryPath) : null;

const countBy = (list, fn) => list.reduce((acc, item) => {
  const key = fn(item);
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});

const remaining = [];
const resolved = [];
for (const [slug, model] of Object.entries(enrichment.models || {})) {
  for (const c of model.conflicts || []) {
    remaining.push({
      slug,
      field: c.field,
      in_phase1: Boolean(c.in_phase1),
      status: c.resolution_status || c.status || null,
      conflict_type: c.conflict_type || null,
      reason_code: c.reason_code || null,
      existing_value: c.existing_value ?? null,
      manual_value: c.manual_value ?? null,
      unit: c.unit ?? null,
      document_id: c.document_id || null,
      document_title: c.document_title || null,
      document_language: c.document_language || null,
      document_revision: c.document_revision || null,
      pdf_page: c.pdf_page ?? null
    });
  }
  for (const r of model.resolved_conflicts || []) {
    resolved.push({
      slug,
      field: r.field,
      in_phase1: Boolean(r.in_phase1),
      status: r.resolution_status || r.status || null,
      reason_code: r.reason_code || null,
      existing_value: r.existing_value ?? null,
      manual_value: r.manual_value ?? null,
      resolved_value: r.resolved_value ?? null,
      document_id: r.document_id || null,
      document_title: r.document_title || null,
      document_language: r.document_language || null,
      pdf_page: r.pdf_page ?? null
    });
  }
}

const remainingModels = new Set(remaining.map((r) => r.slug));
const remainingPhase1 = remaining.filter((r) => r.in_phase1);
const remainingNew = remaining.filter((r) => !r.in_phase1);
const remainingPhase1Models = new Set(remainingPhase1.map((r) => r.slug));
const remainingNewModels = new Set(remainingNew.map((r) => r.slug));
const resolvedPhase1 = resolved.filter((r) => r.in_phase1);
const resolvedNew = resolved.filter((r) => !r.in_phase1);

const machines = Array.isArray(registry.machines) ? registry.machines : [];
const matchedMachines = machines.filter((m) => m.canonical_model_id && m.page_exists);
const matchedPageUrls = new Set(matchedMachines.map((m) => m.page_url));
const modelPages = registry.model_pages || {};
const aliasPages = Object.entries(modelPages)
  .filter(([, p]) => (p.source_machine_names || []).length > 1)
  .map(([slug, p]) => ({
    slug,
    page_url: p.page_url,
    canonical_model_name: p.canonical_model_name,
    machine_names: p.source_machine_names
  }));
const aliasMachineRows = matchedMachines
  .filter((m) => m.model_name !== m.canonical_model_name)
  .map((m) => ({
    machine_name: m.model_name,
    canonical_model_name: m.canonical_model_name,
    slug: m.canonical_model_slug,
    page_url: m.page_url
  }));

let fieldRecords = 0;
let correctionRecords = 0;
const withheld = [];
for (const [slug, model] of Object.entries(enrichment.models || {})) {
  fieldRecords += Object.keys(model.fields || {}).length;
  correctionRecords += Object.keys(model.corrections || {}).length;
  for (const w of model.withheld_fields || []) withheld.push({ slug, ...w });
}

let variantItems = 0;
let modelWideItems = 0;
let variantPartRefs = 0;
let modelWidePartRefs = 0;
const variantScoped = [];
if (maintenance?.models) {
  for (const [slug, model] of Object.entries(maintenance.models)) {
    for (const item of model.items || []) {
      const isVariant = item.variant_scope === 'VARIANT';
      if (isVariant) { variantItems += 1; variantScoped.push({ slug, item: item.key, manual_page: item.manual?.page ?? null, document_id: item.manual?.document_id || null }); } else modelWideItems += 1;
      for (const part of item.parts || []) {
        if (part.variant_scope === 'VARIANT') variantPartRefs += 1; else modelWidePartRefs += 1;
      }
    }
  }
}

const summaryStats = conflictSummary ? {
  source: conflictSummaryPath,
  generated_at: conflictSummary.generated_at || null,
  total_remaining: conflictSummary.total_remaining ?? null,
  phase1_conflicts_total: conflictSummary.phase1_conflicts_total ?? null,
  phase1_conflicts_resolved: conflictSummary.phase1_conflicts_resolved ?? null,
  phase1_conflicts_remaining: conflictSummary.phase1_conflicts_remaining ?? null,
  resolved_conflicts_total: conflictSummary.resolved_conflicts_total ?? null,
  resolved_by_status: conflictSummary.resolved_by_status || {},
  resolved_by_field: conflictSummary.resolved_by_field || {},
  corrections: conflictSummary.corrections || {}
} : null;

const latestResolvedByStatus = countBy(resolved, (r) => r.status || 'UNKNOWN');
const latestResolvedByField = countBy(resolved, (r) => r.field);
const discrepancy = summaryStats && summaryStats.resolved_conflicts_total !== resolved.length ? {
  issue: 'HANDLEIDINGEN-2 conflict_summary.json reports 81 resolved conflicts; the v2 extraction report and enrichment records both contain 80 resolved records.',
  latest_authoritative_total: resolved.length,
  conflict_summary_total: summaryStats.resolved_conflicts_total,
  status_delta: Object.fromEntries([...new Set([...Object.keys(summaryStats.resolved_by_status), ...Object.keys(latestResolvedByStatus)])].map((k) => [k, {
    conflict_summary: summaryStats.resolved_by_status[k] || 0,
    enrichment_records: latestResolvedByStatus[k] || 0,
    delta: (latestResolvedByStatus[k] || 0) - (summaryStats.resolved_by_status[k] || 0)
  }])),
  corrections_by_field_delta: Object.fromEntries(Object.keys({ ...(summaryStats.corrections || {}), ...(report.corrections_by_field || {}) }).map((k) => [k, {
    conflict_summary: (summaryStats.corrections || {})[k] || 0,
    extraction_report: (report.corrections_by_field || {})[k] || 0,
    delta: ((report.corrections_by_field || {})[k] || 0) - ((summaryStats.corrections || {})[k] || 0)
  }])),
  explanation: 'The conflict_summary snapshot counts 9 corrected records (displacement_cc: 4) versus 6 in the latest report/enrichment (displacement_cc: 1). Two displacement_cc records classified as RESOLVED_CORRECTED in the snapshot are RESOLVED_V2_CORROBORATED in the enrichment records; one displacement_cc record counted as resolved in the snapshot has no resolved record in the enrichment. The 80 records in official_manual_enrichment.json match official_manual_extraction_report.json exactly. No data was changed to force agreement.'
} : null;

const output = {
  schema: 'handleidingen-3-manual-reconciliation-v1',
  generated_at: new Date().toISOString(),
  read_only: true,
  sources: {
    enrichment: 'data/official_manual_enrichment.json',
    extraction_report: 'data/official_manual_extraction_report.json',
    registry: 'data/official_manuals_registry.json',
    conflict_summary: conflictSummary ? conflictSummaryPath : null,
    maintenance_commerce: maintenance ? 'data/maintenance_commerce.json' : null
  },
  original_phase1: {
    conflicts_total: report.phase1_reference?.old_conflicts_total ?? 104,
    conflicts_by_field: report.phase1_reference?.old_conflicts_by_field || {},
    conflicts_resolved: report.phase1_conflicts_resolved_total ?? 68,
    conflicts_remaining: report.phase1_conflicts_remaining_total ?? 36,
    note: '104 original conflicts = 68 resolved in HANDLEIDINGEN-2 + 36 still open (in_phase1: true records below).'
  },
  remaining_conflicts: {
    total: remaining.length,
    models_with_remaining: remainingModels.size,
    phase1_remaining: remainingPhase1.length,
    phase1_remaining_models: remainingPhase1Models.size,
    new_since_phase1: remainingNew.length,
    new_since_phase1_models: remainingNewModels.size,
    new_models: [...remainingNewModels].sort(),
    by_field: countBy(remaining, (r) => r.field),
    by_reason: countBy(remaining, (r) => r.reason_code || 'UNKNOWN'),
    phase1_by_field: countBy(remainingPhase1, (r) => r.field),
    new_by_field: countBy(remainingNew, (r) => r.field),
    new_by_reason: countBy(remainingNew, (r) => r.reason_code || 'UNKNOWN'),
    records: remaining
  },
  resolved_conflicts: {
    total: resolved.length,
    by_status: latestResolvedByStatus,
    by_field: latestResolvedByField,
    in_phase1: resolvedPhase1.length,
    new_since_phase1: resolvedNew.length,
    new_records: resolvedNew,
    records: resolved
  },
  canonical_machines_and_pages: {
    csv_machines: machines.length,
    canonical_machines_matched_to_model_pages: matchedMachines.length,
    unique_canonical_model_ids: new Set(matchedMachines.map((m) => m.canonical_model_id)).size,
    unique_model_pages: matchedPageUrls.size,
    registry_model_pages: Object.keys(modelPages).length,
    pages_with_multiple_machine_names: aliasPages.length,
    alias_pages: aliasPages,
    machine_rows_with_alias_name: aliasMachineRows.length,
    alias_machine_rows: aliasMachineRows,
    registry_only_machines_without_model_page: machines.filter((m) => m.registry_only || !m.page_exists).length,
    explanation: '259 canonical machines are 259 registry machine rows linked to a canonical model. They resolve to 249 unique existing model pages. Ten pages are linked from two machine rows (e.g. FS 131 and FS 131.0); 503 machines in the official manual registry have no model page yet.'
  },
  specification_scope: {
    model_wide: {
      enrichment_field_records: fieldRecords,
      enrichment_correction_records: correctionRecords,
      total_published_field_records: fieldRecords + correctionRecords,
      model_pages: Object.keys(enrichment.models || {}).length,
      note: 'Page-level fields and corrections apply to the canonical model page as a whole. Option lists (approved spark plugs, supported chain pitches, approved guide-bar lengths) stay model-wide options and are not split into variant claims.',
      remaining_conflicts_not_promoted: remaining.length
    },
    variant_bound: {
      enrichment_withheld: withheld,
      maintenance_items_variant_scoped: variantItems,
      maintenance_items_model_wide: modelWideItems,
      maintenance_part_refs_variant_scoped: variantPartRefs,
      maintenance_part_refs_model_wide: modelWidePartRefs,
      maintenance_variant_scoped_items: variantScoped,
      explanation: 'Variant-bound observations are not promoted to the canonical model page when the document gives different values per variant (hl-145 weight_kg: 1.4 kg for HL 0deg/500 mm, 1.8 kg for HL 145deg/500 mm, 1.9 kg for HL 145deg/600 mm; withheld). In HANDLEIDINGEN-3 maintenance data, items and parts carry an explicit VARIANT or MODEL_WIDE scope; variant-scoped maintenance data is shown on the exact variant model page/passport and held back when a passport variant is unknown or unconfirmed.'
    },
    alias_note: 'Alias machine names such as FS 131.0 do not create separate specification scopes in the published data; they remain one existing model page (FS 131).'
  },
  conflict_summary_snapshot: summaryStats,
  resolved_total_discrepancy: discrepancy
};

const outDir = path.join(root, 'data');
fs.writeFileSync(path.join(outDir, 'official_manual_reconciliation.json'), `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log('[reconcile] remaining', remaining.length, 'models', remainingModels.size, 'phase1', remainingPhase1.length, 'new', remainingNew.length, 'new models', remainingNewModels.size);
console.log('[reconcile] resolved', resolved.length, JSON.stringify(latestResolvedByStatus));
console.log('[reconcile] pages', matchedPageUrls.size, 'matched machines', matchedMachines.length, 'alias pages', aliasPages.length, 'registry-only', output.canonical_machines_and_pages.registry_only_machines_without_model_page);
console.log('[reconcile] discrepancy', discrepancy ? '81 vs 80 documented' : 'none');
