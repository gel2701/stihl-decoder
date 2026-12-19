/**
 * Orders verified model parts so maintenance items with high purchase intent
 * (spark plugs, filters, carburettors, starters, service kits) are considered
 * first for a model's buy route.
 *
 * This only changes display order inside the existing model-part relations.
 * It never adds compatibility and never bypasses the offer gates: every
 * candidate is still resolved through the normal verified-offer path.
 */

const MAINTENANCE_KIT_PATTERN = /\b(onderhoudsset|wartungsset|service\s?kit|revisieset|membraanset|carburateur-?revisieset|carburetor\s?kit)\b/i;
const MAINTENANCE_COMPONENT_PATTERN = /\b(bougie|bougiekap|bougiestekker|spark\s?plug|zündkerze|zuendkerze|luchtfilter|luftfilter|air\s?filter|brandstoffilter|fuel\s?filter|benzinefilter|carburateur|vergaser|carburetor|startkoord|startseil|starterpal|starthendel|startdeksel|handstarter|startmotor|starter)\b/i;

function partPriority(part = {}) {
  const text = [part.part_name, part.part_name_raw, part.part_name_de, part.part_name_en]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (MAINTENANCE_KIT_PATTERN.test(text)) return 3;
  if (MAINTENANCE_COMPONENT_PATTERN.test(text)) return 2;
  return 0;
}

/**
 * Returns a de-duplicated candidate list, maintenance items first and original
 * catalog order preserved within each priority group.
 *
 * @param {Array<Object>} parts
 * @returns {Array<Object>}
 */
export function prioritizeMaintenanceParts(parts = []) {
  const seen = new Set();
  const rows = [];
  for (const part of Array.isArray(parts) ? parts : []) {
    const partNumber = part?.part_number;
    if (!partNumber || seen.has(partNumber)) continue;
    seen.add(partNumber);
    rows.push({ part, index: rows.length, priority: partPriority(part) });
  }
  return rows
    .sort((a, b) => b.priority - a.priority || a.index - b.index)
    .map((entry) => entry.part);
}

export function isMaintenancePart(part = {}) {
  return partPriority(part) > 0;
}
