/**
 * Wave 10P — Proven maintenance parts as commercial queue priority.
 *
 * Reads the published HANDLEIDINGEN-3/4 maintenance dataset (official STIHL
 * manuals with document, revision and page) and indexes only parts that are
 * explicitly linked to a model in that dataset. No compatibility, offer or
 * activation is created here; the commercial queue only ranks these proven
 * parts before generic maintenance-name matches.
 */

const norm = (value) => String(value ?? '').replace(/[^0-9]/g, '');

export const MAINTENANCE_GAP_CATEGORY_KEYS = Object.freeze([
  'spark_plug',
  'air_filter',
  'fuel_filter',
  'chain',
  'guide_bar',
  'cutting_blade',
  'mowing_head',
  'lubrication',
  'service_kit',
  'cleaning_maintenance'
]);

export function buildMaintenancePriorityIndex(doc) {
  const byPart = new Map();
  for (const [slug, model] of Object.entries(doc?.models || {})) {
    for (const item of model.items || []) {
      for (const part of item.parts || []) {
        const pn = norm(part?.part_number);
        if (!pn) continue;
        if (!byPart.has(pn)) {
          byPart.set(pn, {
            part_number: pn,
            item_keys: new Set(),
            models: new Set(),
            names: new Set(),
            manual_refs: []
          });
        }
        const entry = byPart.get(pn);
        entry.item_keys.add(String(item.key || 'unknown'));
        if (model.model_name) entry.models.add(String(model.model_name));
        for (const name of [part.part_name, part.part_name_de]) {
          if (name) entry.names.add(String(name));
        }
        const manual = item.manual || model.manual || null;
        if (manual?.document_id && manual?.page_url && manual?.page != null) {
          const already = entry.manual_refs.find((ref) => ref.document_id === manual.document_id && ref.page === manual.page && ref.model === model.model_name);
          if (!already) {
            entry.manual_refs.push({
              model: model.model_name || String(slug),
              document_id: manual.document_id,
              revision: manual.revision || null,
              date: manual.date || null,
              page: manual.page,
              page_url: manual.page_url
            });
          }
        }
      }
    }
  }
  for (const entry of byPart.values()) {
    entry.item_keys = [...entry.item_keys].sort();
    entry.models = [...entry.models].sort();
    entry.names = [...entry.names].sort();
  }
  return byPart;
}

export function applyMaintenancePriorityMeta(partMeta, maintenanceDoc) {
  const index = buildMaintenancePriorityIndex(maintenanceDoc);
  for (const [pn, entry] of index.entries()) {
    const meta = partMeta instanceof Map ? partMeta.get(pn) : partMeta?.[pn];
    if (!meta) continue;
    meta.maintenance_proven_priority = true;
    meta.maintenance_item_keys = entry.item_keys;
    meta.maintenance_manual_refs_count = entry.manual_refs.length;
  }
  return { index, applied: index.size };
}
