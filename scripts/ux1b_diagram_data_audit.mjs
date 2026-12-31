/**
 * UX-1B — diagram data audit.
 *
 * Explains the difference between unique canonical part numbers, per-model
 * part counts, diagram position links and actually buyable parts, and checks
 * that viewer positions resolve to the right machine variant and part.
 *
 * Read-only. Output: output/ux1b/diagram_data_audit.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'output', 'ux1b');
fs.mkdirSync(outDir, { recursive: true });

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const sqlite = new DatabaseSync(path.join(rootDir, 'data', 'stihl_database.db'), { readOnly: true });
const q = (sql, ...args) => sqlite.prepare(sql).all(...args);
const normModel = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const normVariant = (v) => normModel(v || 'base') || 'base';

const fitments = q(`
  SELECT f.part_number, f.canonical_model_id, f.variant_key, f.configuration_key,
         f.section_key, f.section_name, f.diagram_position, f.fitment_scope, f.source_id
  FROM model_part_fitments f
`);

const catalogPartCount = q('SELECT COUNT(*) AS c FROM parts')[0].c;
const fitmentTotal = fitments.length;
const meaningfulFitments = [];
const positionPartsGlobal = new Set();
const modelPartWithPosition = new Set();
const modelSectionPartPosition = new Set();
const partPositionGlobal = new Set();
const positionValues = new Set();
const variantsByModel = new Map();
const scopes = {};
let baseFitments = 0;
let variantFitments = 0;

for (const row of fitments) {
  const scope = row.fitment_scope || 'UNKNOWN';
  scopes[scope] = (scopes[scope] || 0) + 1;
  const variant = normVariant(row.variant_key);
  if (variant === 'base') baseFitments += 1;
  else variantFitments += 1;
  if (variant !== 'base') {
    if (!variantsByModel.has(row.canonical_model_id)) variantsByModel.set(row.canonical_model_id, new Set());
    variantsByModel.get(row.canonical_model_id).add(variant);
  }
  if (!PartNormalizer.isMeaningfulDiagramPosition(row.diagram_position)) continue;
  const pos = PartNormalizer.normalizeDiagramPosition(row.diagram_position);
  const model = normModel(row.canonical_model_id);
  meaningfulFitments.push({ ...row, model, variant, pos });
  positionPartsGlobal.add(row.part_number);
  modelPartWithPosition.add(`${model}|${row.part_number}`);
  modelSectionPartPosition.add(`${model}|${row.section_key || ''}|${pos}|${row.part_number}`);
  partPositionGlobal.add(`${row.part_number}|${pos}`);
  positionValues.add(pos);
}

// Index raw fitments per model/variant/part for the viewer correctness check.
const rawPositionsByKey = new Map();
for (const row of meaningfulFitments) {
  const key = `${row.model}|${row.variant}|${row.part_number}`;
  if (!rawPositionsByKey.has(key)) rawPositionsByKey.set(key, new Set());
  rawPositionsByKey.get(key).add(row.pos);
  if (row.configuration_key) {
    const cfgKey = `${row.model}|config:${normModel(row.configuration_key)}|${row.part_number}`;
    if (!rawPositionsByKey.has(cfgKey)) rawPositionsByKey.set(cfgKey, new Set());
    rawPositionsByKey.get(cfgKey).add(row.pos);
  }
}

// Viewer coverage and legacy metric re-computation.
const priorityNames = new Set(['MS 170', 'MS 180', 'MS 192', 'MS 211', 'MS 260', 'MS 261', 'FS 65', 'FS 55', 'FS 85', 'TS 360']);
const allViewParts = new Set();
const allViewModelPart = new Set();
const allViewLinks = new Set();
let modelsWithParts = 0;
let modelsWithAnyViewer = 0;
let drawableViewSections = 0;
let modelsWithLegacyViewer = 0;
let legacyDrawableSections = 0;
let legacyPositionLinks = 0;
let legacyModelPartSum = 0;
const priority = {};
const variantCheck = { modelsChecked: 0, viewsChecked: 0, positionedNodesChecked: 0, totalMismatches: 0, mismatches: [], baseViewOwnVariantNodes: 0 };
const totalSectionsInViews = new Set();

function collectView(sections, viewKey, rawModelId, variantOrConfig, inferredVariantKey = null) {
  const nodeParts = new Set();
  let drawable = 0;
  let links = 0;
  let positionedNodes = 0;
  for (let si = 0; si < sections.length; si += 1) {
    const sec = sections[si];
    totalSectionsInViews.add(`${rawModelId}|${viewKey}|${sec.section_key || sec.section_name || si}`);
    const seen = new Set();
    let secDrawable = false;
    for (const part of sec.parts || []) {
      const pn = PartNormalizer.normalizePartNumber(part.part_number);
      if (!pn) continue;
      if (!PartNormalizer.isMeaningfulDiagramPosition(part.diagram_position)) continue;
      const pos = PartNormalizer.normalizeDiagramPosition(part.diagram_position);
      const linkKey = `${pn}:${pos}`;
      if (seen.has(linkKey)) continue;
      seen.add(linkKey);
      secDrawable = true;
      links += 1;
      positionedNodes += 1;
      allViewParts.add(pn);
      allViewModelPart.add(`${rawModelId}|${pn}`);
      allViewLinks.add(`${rawModelId}|${sec.section_key || sec.section_name || si}|${pn}|${pos}`);
      nodeParts.add(pn);
      // The base page also shows the model's own inferred variant rows (for
      // example MS 400 C-M): that is the existing catalog rule. Both raw
      // variant keys are valid for the base view; an explicit variant view
      // must match only its own variant key.
      const allowedKeys = variantOrConfig.kind === 'config'
        ? [`${rawModelId}|config:${variantOrConfig.key}|${pn}`]
        : (viewKey === 'base' && inferredVariantKey
          ? [`${rawModelId}|base|${pn}`, `${rawModelId}|${normVariant(inferredVariantKey)}|${pn}`]
          : [`${rawModelId}|${variantOrConfig.key}|${pn}`]);
      const matchedRawKey = allowedKeys.find((key) => rawPositionsByKey.get(key)?.has(pos));
      if (!matchedRawKey) {
        variantCheck.totalMismatches += 1;
        if (variantCheck.mismatches.length < 25) {
          variantCheck.mismatches.push({
            view: viewKey, model: rawModelId, part_number: pn, position: pos,
            expected_variant: variantOrConfig.kind === 'config' ? `config:${variantOrConfig.key}` : variantOrConfig.key,
            section: sec.section_name || sec.section_key || null
          });
        }
      } else if (viewKey === 'base' && inferredVariantKey && matchedRawKey.includes(`|${normVariant(inferredVariantKey)}|`)) {
        variantCheck.baseViewOwnVariantNodes += 1;
      }
    }
    if (secDrawable) drawable += 1;
  }
  return { drawable, links, positionedNodes, nodeParts };
}

const started = Date.now();
for (const model of database.models) {
  const rawModelId = PartCatalogResolver.resolveCanonicalModelId(model, database) || normModel(model.id);
  const baseSections = PartCatalogResolver.getSectionsForModel(model, null, null, database) || [];
  const basePartsCount = baseSections.reduce((sum, s) => sum + (s.parts || []).length, 0);
  if (basePartsCount > 0) modelsWithParts += 1;
  const variants = PartCatalogResolver.getVerifiedVariantsForModel(model, database) || [];
  const configurations = PartCatalogResolver.getConfigurationsForModel(model, database) || [];
  const inferredVariantKey = PartCatalogResolver.resolveVariantKey(model, database) || null;

  const base = collectView(baseSections, 'base', rawModelId, { kind: 'variant', key: 'base' }, inferredVariantKey);
  if (base.drawable > 0) {
    modelsWithLegacyViewer += 1;
    legacyDrawableSections += base.drawable;
    legacyPositionLinks += base.links;
    legacyModelPartSum += base.nodeParts.size;
  }
  const viewResults = [{ view: 'base', ...base }];
  for (const variant of variants) {
    const sections = PartCatalogResolver.getSectionsForModel(model, variant.variant_key, null, database) || [];
    const res = collectView(sections, `variant:${variant.variant_key}`, rawModelId, { kind: 'variant', key: normVariant(variant.variant_key) });
    if (res.drawable > 0) viewResults.push({ view: `variant:${variant.variant_key}`, ...res });
  }
  if (basePartsCount === 0 && configurations.length > 0) {
    const cfg = configurations[0];
    const sections = PartCatalogResolver.getSectionsForModel(model, null, cfg.configuration_key, database) || [];
    const res = collectView(sections, `config:${cfg.configuration_key}`, rawModelId, { kind: 'config', key: normModel(cfg.configuration_key) });
    if (res.drawable > 0) viewResults.push({ view: `config:${cfg.configuration_key}`, ...res });
  }
  const drawableViews = viewResults.filter((v) => v.drawable > 0);
  if (drawableViews.length > 0) modelsWithAnyViewer += 1;
  for (const v of drawableViews) {
    drawableViewSections += v.drawable;
    variantCheck.viewsChecked += 1;
    variantCheck.positionedNodesChecked += v.positionedNodes;
  }

  if (priorityNames.has(model.model_name)) {
    priority[model.slug || model.model_name] = {
      model: model.model_name,
      canonical_model_id: rawModelId,
      base_sections: baseSections.length,
      base_parts: basePartsCount,
      base_drawable_sections: base.drawable,
      base_position_links: base.links,
      variants: variants.map((v) => {
        const match = viewResults.find((r) => r.view === `variant:${v.variant_key}`);
        return {
          variant_key: v.variant_key,
          variant_name: v.variant_name,
          parts: (PartCatalogResolver.getSectionsForModel(model, v.variant_key, null, database) || []).reduce((s, sec) => s + (sec.parts || []).length, 0),
          drawable_sections: match ? match.drawable : 0,
          position_links: match ? match.links : 0
        };
      }),
      views_with_viewer: drawableViews.map((v) => v.view),
      unique_parts_exposed: [...new Set(drawableViews.flatMap((v) => [...v.nodeParts]))].length
    };
    variantCheck.modelsChecked += 1;
  }
}

// Reference: the base-view legacy stats of the UX-1 report (reproduced above).
// Buyable part intersection from the production snapshot.
let buyableSnapshotPath = path.join(outDir, 'production_after_buyable.json');
if (!fs.existsSync(buyableSnapshotPath)) buyableSnapshotPath = path.join(outDir, 'production_before_buyable.json');
const buyableSnapshot = fs.existsSync(buyableSnapshotPath) ? JSON.parse(fs.readFileSync(buyableSnapshotPath, 'utf8')) : null;
const buyableSet = new Set((buyableSnapshot?.buyable_part_numbers || []).map((p) => PartNormalizer.normalizePartNumber(p)).filter(Boolean));
const buyablePositioned = [...positionPartsGlobal].filter((p) => buyableSet.has(p));
const buyableExposed = [...allViewParts].filter((p) => buyableSet.has(p));
const supersessions = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parts_supersessions.json'), 'utf8'));
const supersessionRelations = supersessions.relations || [];

const report = {
  schema_version: 'ux1b-diagram-data-audit-v1',
  generated_at: new Date().toISOString(),
  runtime_ms: Date.now() - started,
  sources: {
    catalog: 'data/stihl_database.db (canonical parts + model_part_fitments)',
    buyable_snapshot: buyableSnapshot ? `${path.relative(rootDir, buyableSnapshotPath)} (${buyableSnapshot.generatedAt || buyableSnapshot.generated_at || 'unknown'})` : null,
    supersessions: 'data/parts_supersessions.json',
    position_rule: 'PartNormalizer.isMeaningfulDiagramPosition (numeric position only; no placeholder or range text)'
  },
  canonical_counts: {
    unique_catalog_part_numbers: catalogPartCount,
    total_fitment_rows: fitmentTotal,
    fitment_scope_rows: scopes,
    base_variant_fitment_rows: baseFitments,
    non_base_variant_fitment_rows: variantFitments,
    models_with_variant_rows: variantsByModel.size,
    model_variant_pairs: [...variantsByModel.values()].reduce((s, set) => s + set.size, 0),
    models_with_parts_base_view: modelsWithParts,
    meaningful_position_fitment_rows: meaningfulFitments.length,
    distinct_position_strings: positionValues.size
  },
  diagram_metrics: {
    distinct_part_numbers_with_any_meaningful_position: positionPartsGlobal.size,
    distinct_model_part_combinations_with_position: modelPartWithPosition.size,
    distinct_part_number_plus_position_global: partPositionGlobal.size,
    distinct_model_section_position_part_links_all_fitments: modelSectionPartPosition.size,
    legacy_ux1_base_view_only: {
      models_with_drawable_positions: modelsWithLegacyViewer,
      drawable_sections: legacyDrawableSections,
      position_links: legacyPositionLinks,
      sum_of_unique_parts_per_model: legacyModelPartSum
    },
    viewer_exposed_all_views: {
      views_with_drawable_positions: variantCheck.viewsChecked,
      models_with_any_viewer: modelsWithAnyViewer,
      drawable_view_sections: drawableViewSections,
      position_links: allViewLinks.size,
      distinct_part_numbers_exposed: allViewParts.size,
      distinct_model_part_combinations_exposed: allViewModelPart.size
    }
  },
  buyable: {
    snapshot_generated_at: buyableSnapshot?.generatedAt || null,
    unique_buyable_parts: buyableSet.size,
    active_offers_total: buyableSnapshot?.active_offers_total ?? null,
    buyable_parts_with_meaningful_position: buyablePositioned.length,
    buyable_parts_exposed_in_viewer: buyableExposed.length,
    share_of_buyable_parts_with_position_pct: buyableSet.size ? Number(((buyablePositioned.length / buyableSet.size) * 100).toFixed(2)) : null
  },
  variant_resolution_check: {
    models_checked_in_detail: variantCheck.modelsChecked,
    views_checked: variantCheck.viewsChecked,
    positioned_nodes_checked: variantCheck.positionedNodesChecked,
    mismatches_count: variantCheck.totalMismatches,
    base_view_own_variant_nodes: variantCheck.baseViewOwnVariantNodes,
    mismatches_sample: variantCheck.mismatches
  },
  priority_models: priority,
  supersessions: {
    relations_total: supersessionRelations.length,
    public_active: supersessionRelations.filter((r) => r.public_active).length,
    active_in_catalog: supersessionRelations.filter((r) => r.active_in_catalog).length
  }
};

report.explanation = {
  why_42569_is_larger_than_18480:
    '42.569 was de som van unieke onderdeelnummers per model in de basisweergave (model-onderdeelcombinaties). Hetzelfde OEM-nummer dat op meerdere modellen voorkomt, telt daarin meerdere keren. Het aantal wereldwijd unieke OEM-nummers met een betekenisvolle positie is ' + positionPartsGlobal.size + ' van de ' + catalogPartCount + ' catalogusnummers.',
  why_43431_differs_from_42569:
    '43.431 is het aantal unieke combinaties van onderdeelnummer + positienummer per drawbare sectie per model (basisweergave). Het verschil van ' + (legacyPositionLinks - legacyModelPartSum) + ' ontstaat doordat een onderdeel binnen hetzelfde model op meer dan één positie kan staan. Ook hier telt dezelfde combinatie per model opnieuw.',
  unique_oem_vs_variant_relations:
    catalogPartCount + ' unieke OEM-nummers staan tegenover ' + fitmentTotal + ' fitmentrelaties (waarvan ' + baseFitments + ' basis en ' + variantFitments + ' variantgebonden) over ' + variantsByModel.size + ' modellen met varianten.',
  positions_vs_buyable:
    'Van de ' + positionPartsGlobal.size + ' unieke onderdelen met een positie hebben er ' + buyablePositioned.length + ' een actieve koopmogelijkheid in de productiesnapshot (' + report.buyable.share_of_buyable_parts_with_position_pct + '% van de ' + buyableSet.size + ' koopbare onderdelen). Een cataloguspositie is dus geen garantie voor een kooplink.',
  viewer_variant_check:
    variantCheck.positionedNodesChecked + ' getekende posities in ' + variantCheck.viewsChecked + ' weergaven zijn gecontroleerd; afwijkingen: ' + variantCheck.totalMismatches + '.'
};

fs.writeFileSync(path.join(outDir, 'diagram_data_audit.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  runtime_ms: report.runtime_ms,
  canonical: report.canonical_counts,
  diagram: report.diagram_metrics,
  buyable: report.buyable,
  check: { views: variantCheck.viewsChecked, nodes: variantCheck.positionedNodesChecked, mismatches: variantCheck.totalMismatches },
  priority: Object.fromEntries(Object.entries(priority).map(([k, v]) => [k, { base_parts: v.base_parts, base_drawable: v.base_drawable_sections, views: v.views_with_viewer, variants: v.variants }]))
}, null, 2));
