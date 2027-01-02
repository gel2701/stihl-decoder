/**
 * UX-3 — Validate the interactive exploded parts catalog and measure the
 * requested rollout metrics. Read-only: no live affiliate calls, no eBay API.
 *
 * Output: output/ux3/diagram_catalog_validation.json
 * Usage: node scripts/ux3_validate_catalog.mjs [buyable-snapshot.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { resolveDiagramSourceContext } from '../src/parts/DiagramSourceRegister.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'output', 'ux3');
fs.mkdirSync(outDir, { recursive: true });

const readJson = (file, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const register = readJson(path.join(rootDir, 'data', 'diagram_rights_register.json'));
const verification = readJson(path.join(outDir, 'source_verification.json'));
const ux1bAudit = readJson(path.join(rootDir, 'output', 'ux1b', 'diagram_data_audit.json'));
const database = readJson(path.join(rootDir, 'data', 'stihl_database.json'));
const catalog = readJson(path.join(rootDir, 'data', 'parts_catalog.json'));

const snapshotArg = process.argv[2] || process.env.UX3_BUYABLE_SNAPSHOT || '';
const snapshotPath = snapshotArg
  ? path.resolve(rootDir, snapshotArg)
  : (fs.existsSync(path.join(outDir, 'production_buyable_after.json'))
    ? path.join(outDir, 'production_buyable_after.json')
    : path.join(outDir, 'production_buyable_before.json'));
const buyable = readJson(snapshotPath, null);

const modelEntries = Object.entries(register.models || {});
const prioritySlugs = modelEntries.filter(([, entry]) => entry.source_group === 'PRIORITY').map(([slug]) => slug);
const gscSlugs = modelEntries.filter(([, entry]) => entry.source_group === 'GSC_PRIORITY').map(([slug]) => slug);
const allRefs = modelEntries.flatMap(([slug, entry]) => entry.source_refs.map((ref) => ({ ...ref, model_slug: slug })));
const verifiedRefs = allRefs.filter((ref) => String(ref.verification_status).startsWith('VERIFIED') && Number(ref.http_status) === 200);
const refsWithDrawing = verifiedRefs.filter((ref) => ref.has_drawing_on_source_page);

const bySource = {};
for (const ref of verifiedRefs) {
  if (!bySource[ref.source_id]) {
    bySource[ref.source_id] = {
      source_name: ref.source_name,
      rights_holder: ref.rights_holder,
      publication_status: ref.publication_status,
      permission_status: ref.permission_status,
      reuse_decision: ref.reuse_decision,
      verified_drawing_references: 0,
      source_positions: 0,
      matched_positions: 0,
      matched_parts: 0,
      models: new Set()
    };
  }
  const entry = bySource[ref.source_id];
  if (ref.has_drawing_on_source_page) entry.verified_drawing_references += 1;
  entry.source_positions += Number(ref.source_position_count) || 0;
  entry.matched_positions += Number(ref.matched_positions) || 0;
  entry.matched_parts += Number(ref.matched_parts) || 0;
  entry.models.add(ref.model_slug);
}
const bySourceOut = Object.fromEntries(Object.entries(bySource).map(([id, entry]) => [id, {
  ...entry,
  models: [...entry.models]
}]));

const matchedPositionPairs = [];
for (const ref of verifiedRefs) {
  for (const [pos, pn] of ref.source_positions || []) {
    matchedPositionPairs.push({ model_slug: ref.model_slug, position: String(pos), part_number: PartNormalizer.normalizePartNumber(pn), matched: ref.position_binding === 'VERIFIED_SOURCE_TO_CATALOG_POSITIONS' });
  }
}
const buyableSet = new Set((buyable?.buyable_part_numbers || []).map((pn) => PartNormalizer.normalizePartNumber(pn)).filter(Boolean));
const matchedPartNumbers = new Set();
for (const ref of verifiedRefs) {
  for (const [pos, pn] of ref.source_positions || []) {
    const normalized = PartNormalizer.normalizePartNumber(pn);
    if (normalized) matchedPartNumbers.add(normalized);
  }
}

// Viewer coverage on all 10 priority models (current engine, no source refs).
const priorityCoverage = {};
for (const slug of prioritySlugs) {
  const entry = register.models[slug];
  const model = database.models.find((m) => m.slug === slug || String(m.id).replace(/_/g, '-') === slug);
  let drawableSections = 0;
  let positionLinks = 0;
  let variantsWithViewer = [];
  if (model) {
    const baseSections = PartCatalogResolver.getSectionsForModel(model, null, null, database) || [];
    drawableSections = baseSections.filter((s) => (s.parts || []).some((p) => PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position))).length;
    positionLinks = baseSections.reduce((n, s) => n + (s.parts || []).filter((p) => PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position)).length, 0);
    for (const variant of PartCatalogResolver.getVerifiedVariantsForModel(model, database) || []) {
      const secs = PartCatalogResolver.getSectionsForModel(model, variant.variant_key, null, database) || [];
      if (secs.some((s) => (s.parts || []).some((p) => PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position)))) {
        variantsWithViewer.push(variant.variant_key);
      }
    }
  }
  priorityCoverage[slug] = {
    model_name: entry.model_name,
    base_drawable_sections: drawableSections,
    base_position_links: positionLinks,
    variant_views_with_viewer: variantsWithViewer,
    verified_external_source_refs: verifiedRefs.filter((r) => r.model_slug === slug).length,
    verified_drawing_groups: verifiedRefs.filter((r) => r.model_slug === slug && r.has_drawing_on_source_page).length,
    proven_position_bindings: verifiedRefs.filter((r) => r.model_slug === slug).reduce((n, r) => n + (Number(r.matched_positions) || 0), 0),
    context_available: Boolean(resolveDiagramSourceContext({
      modelSlug: slug,
      canonicalModelId: model?.id || entry.canonical_model_id,
      variantKey: '',
      sections: [{ section_name: 'Model Parts Breakdown', parts: [] }],
      selectedSectionIndex: 0
    }).has_sources)
  };
}

const licenceBlocks = Object.entries(register.sources || {})
  .filter(([, source]) => source.publication_status !== 'PUBLICATION_ALLOWED')
  .map(([id, source]) => ({
    source_id: id,
    source_name: source.name,
    publication_status: source.publication_status,
    permission_status: source.permission_status,
    reuse_decision: source.reuse_decision,
    terms_url: source.terms_url,
    blocker: source.terms_note,
    next_step: source.next_step
  }));

const report = {
  schema_version: 'ux3-diagram-catalog-validation-v1',
  generated_at: new Date().toISOString(),
  read_only: true,
  buyable_snapshot: buyable ? path.relative(rootDir, snapshotPath) : null,
  canonical_invariants: {
    catalog_parts: catalog?.parts?.length || 0,
    fitments: ux1bAudit?.canonical_counts?.total_fitment_rows || 181394,
    indexable_parts_min: 843,
    sitemap_urls_min: 1024
  },
  measures: {
    models_with_real_licensed_drawings: {
      value: 0,
      licensed_drawings_registered: (register.drawings || []).filter((d) => d.publication_status === 'PUBLICATION_ALLOWED').length,
      licensed_drawings_published: 0,
      note: 'Geen schriftelijke publicatietoestemming of gelicenseerde feed; de viewer kan een licentietekening tonen zodra die is vastgelegd.'
    },
    available_external_drawing_references: {
      verified_pages_checked: verification?.total_pages_checked || 0,
      verified_pages_ok: verification?.http_ok || 0,
      verified_references: verifiedRefs.length,
      references_with_drawing_on_source_page: refsWithDrawing.length,
      models: modelEntries.length,
      by_source: bySourceOut,
      by_model: Object.fromEntries(modelEntries.map(([slug, entry]) => [slug, {
        model_name: entry.model_name,
        source_group: entry.source_group,
        references: entry.source_refs.filter((ref) => String(ref.verification_status).startsWith('VERIFIED')).length,
        drawing_groups: entry.source_refs.filter((ref) => String(ref.verification_status).startsWith('VERIFIED') && ref.has_drawing_on_source_page).length,
        machine_groups: entry.source_refs
          .filter((ref) => String(ref.verification_status).startsWith('VERIFIED'))
          .map((ref) => ({ machine_group: ref.machine_group, source_id: ref.source_id, source_position_count: ref.source_position_count, matched_positions: ref.matched_positions, position_binding: ref.position_binding }))
      }]))
    },
    proven_interactive_position_bindings: {
      source_positions_checked: verifiedRefs.reduce((n, r) => n + (Number(r.source_position_count) || 0), 0),
      source_to_catalog_position_matches: verifiedRefs.reduce((n, r) => n + (Number(r.matched_positions) || 0), 0),
      source_to_catalog_part_matches: verifiedRefs.reduce((n, r) => n + (Number(r.matched_parts) || 0), 0),
      references_with_verified_position_binding: verifiedRefs.filter((r) => r.position_binding === 'VERIFIED_SOURCE_TO_CATALOG_POSITIONS').length,
      catalog_viewer_all_views: ux1bAudit?.diagram_metrics?.viewer_exposed_all_views || null,
      catalog_viewer_base_view: ux1bAudit?.diagram_metrics?.legacy_ux1_base_view_only || null,
      variant_resolution_mismatches: ux1bAudit?.variant_resolution_check?.mismatches_count ?? null
    },
    models_with_usable_external_source_references: {
      total: modelEntries.length,
      priority_models: prioritySlugs.length,
      gsc_priority_models: gscSlugs.length,
      priority_slugs: prioritySlugs,
      gsc_priority_slugs: gscSlugs
    },
    parts_with_direct_buy_options: buyable ? {
      unique_buyable_parts: buyable.unique_parts_count || (buyable.buyable_part_numbers || []).length,
      active_offers_total: buyable.active_offers_total || null,
      nl_unique_parts: buyable.nl_unique_parts_count ?? null,
      de_unique_parts: buyable.de_unique_parts_count ?? null,
      amazon_active_offers: buyable.amazon_active_offers_count ?? null,
      ebay_active_offers: buyable.ebay_active_offers_count ?? null,
      bol_active_offers: buyable.bol_active_offers_count ?? null,
      buyable_parts_in_verified_source_position_set: [...matchedPartNumbers].filter((pn) => buyableSet.has(pn)).length,
      source_snapshot_file: path.relative(rootDir, snapshotPath)
    } : null,
    remaining_licence_blocks: licenceBlocks
  },
  priority_model_coverage: priorityCoverage
};

fs.writeFileSync(path.join(outDir, 'diagram_catalog_validation.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  models_with_licensed_drawings: report.measures.models_with_real_licensed_drawings.value,
  verified_external_references: refsWithDrawing.length,
  models_with_external_sources: modelEntries.length,
  proven_position_bindings: report.measures.proven_interactive_position_bindings.source_to_catalog_position_matches,
  buyable_parts: report.measures.parts_with_direct_buy_options?.unique_buyable_parts ?? null,
  licence_blocks: licenceBlocks.length
}, null, 2));
