/**
 * src/affiliate/ProductIdentityIndex.js
 *
 * Wave 8G — product identity index.
 *
 * One read-only view over evidence the project already owns, keyed by canonical
 * STIHL part number:
 *
 *  - Dutch / German / English names and search aliases from the parts catalog,
 *  - GTIN / EAN / UPC numbers with the registry that proved them,
 *  - proven alternative (superseded) part numbers,
 *  - catalog models that use the part.
 *
 * This is not a matching engine. `OfferEvidenceMatcher` still makes every
 * decision; the index only answers "which independent facts do we already hold
 * about this part number?".
 *
 * Independence rule: a GTIN is accepted only from a source that ties it to the
 * part number by itself — a verified Amazon registry row, an ACTIVE eBay offer
 * whose listing MPN equals the part number, or a sourced archive dossier. A
 * GTIN that appears only on the candidate listing is never used to corroborate
 * that same listing.
 */

import { normalizeGtin } from './OfferEvidenceMatcher.js';

const compact = value => String(value ?? '').replace(/\D/g, '');

function emptyRecord(partNumber) {
  return {
    part_number: partNumber,
    formatted: `${partNumber.slice(0, 4)} ${partNumber.slice(4, 7)} ${partNumber.slice(7)}`,
    name_nl: '',
    name_en: '',
    name_de: '',
    aliases: [],
    gtins: [],
    replacements: [],
    models: [],
    fitments: [],
    evidence_sources: []
  };
}

function addGtin(record, rawGtin, source, itemId = null) {
  const normalized = normalizeGtin(rawGtin);
  if (!normalized) return false;
  let entry = record.gtins.find(g => g.value === normalized);
  if (!entry) {
    entry = { value: normalized, sources: [], item_ids: [] };
    record.gtins.push(entry);
  }
  if (!entry.sources.includes(source)) entry.sources.push(source);
  if (itemId && !entry.item_ids.includes(itemId)) entry.item_ids.push(itemId);
  return true;
}

function addSource(record, source) {
  if (!record.evidence_sources.includes(source)) record.evidence_sources.push(source);
}

/**
 * Builds the index from in-memory sources (pure; the runner does the file I/O).
 *
 * @param {Object} input
 * @param {Array} [input.catalogParts] parts_catalog entries
 * @param {Array} [input.storeOffers] eBay offer store rows
 * @param {Array} [input.amazonOffers] verified Amazon registry rows
 * @param {Array} [input.supersessions] parts_supersessions relations
 * @param {Map<string,string[]>} [input.modelsByPart]
 * @param {Array} [input.fitmentEvidence] part_fitment_evidence rows (variant/config/section proof)
 * @returns {{ parts: Map<string, Object>, stats: Object }}
 */
export function buildProductIdentityIndex(input = {}) {
  const parts = new Map();
  const ensure = partNumber => {
    let record = parts.get(partNumber);
    if (!record) {
      record = emptyRecord(partNumber);
      parts.set(partNumber, record);
    }
    return record;
  };

  const catalogParts = Array.isArray(input.catalogParts) ? input.catalogParts : [];
  for (const part of catalogParts) {
    const pn = compact(part?.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    const record = ensure(pn);
    if (part.part_name && !record.name_en) record.name_en = String(part.part_name).trim();
    if (part.part_name_normalized && !record.name_nl) record.name_nl = String(part.part_name_normalized).trim();
    if (part.part_name_de && !record.name_de) record.name_de = String(part.part_name_de).trim();
    addSource(record, 'PARTS_CATALOG');
  }

  for (const [rawPart, models] of (input.modelsByPart instanceof Map ? input.modelsByPart : new Map())) {
    const pn = compact(rawPart);
    if (!/^\d{11}$/.test(pn)) continue;
    const record = ensure(pn);
    for (const model of (Array.isArray(models) ? models : [])) {
      if (model && !record.models.includes(model)) record.models.push(model);
    }
    addSource(record, 'STIHL_MODEL_FITMENTS');
  }

  // Variant-level fitment proof. A catalog relation says "this part fits model
  // X"; the evidence row also says which variant and configuration the source
  // diagram showed. That is what a family claim must be checked against.
  const fitmentEvidence = Array.isArray(input.fitmentEvidence) ? input.fitmentEvidence : [];
  for (const row of fitmentEvidence) {
    const pn = compact(row?.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    const record = ensure(pn);
    const modelId = String(row.canonical_model_id || '').replace(/^stihl_/, '');
    const fitment = {
      model_id: modelId,
      variant_key: row.variant_key ? String(row.variant_key) : null,
      configuration_key: row.configuration_key ? String(row.configuration_key) : null,
      configuration_name: row.configuration_name ? String(row.configuration_name) : null,
      section_name: row.section_name ? String(row.section_name) : null,
      scope: row.fitment_scope ? String(row.fitment_scope) : null,
      source: row.source_id ? String(row.source_id) : null
    };
    if (!record.fitments.some(f => f.model_id === fitment.model_id
      && f.variant_key === fitment.variant_key
      && f.configuration_key === fitment.configuration_key
      && f.section_name === fitment.section_name)) {
      record.fitments.push(fitment);
    }
    addSource(record, 'STIHL_FITMENT_EVIDENCE');
  }

  const storeOffers = Array.isArray(input.storeOffers) ? input.storeOffers : [];
  for (const offer of storeOffers) {
    const pn = compact(offer?.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    if (offer.status && offer.status !== 'ACTIVE') continue;
    // Only an offer whose listing MPN equals the part number proves the pair.
    const exactMpn = offer.match_type === 'EXACT_MPN'
      || (offer.match_basis === 'MPN_EXACT' && compact(offer.mpn) === pn);
    if (!exactMpn) continue;
    const record = ensure(pn);
    const gtin = offer.gtin || offer.ean || (Array.isArray(offer.gtins) ? offer.gtins[0] : null);
    if (gtin) addGtin(record, gtin, 'EBAY_ACTIVE_EXACT_MPN', offer.item_id || null);
    if (offer.mpn) for (const alias of [String(offer.mpn).trim()]) {
      if (alias && !record.aliases.includes(alias)) record.aliases.push(alias);
    }
    addSource(record, 'EBAY_ACTIVE_EXACT_MPN');
  }

  const amazonOffers = Array.isArray(input.amazonOffers) ? input.amazonOffers : [];
  for (const offer of amazonOffers) {
    const pn = compact(offer?.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    const record = ensure(pn);
    if (addGtin(record, offer.ean_gtin, 'AMAZON_VERIFIED_REGISTRY')) addSource(record, 'AMAZON_VERIFIED_REGISTRY');
    for (const alias of [offer.manufacturer_part_number, offer.trade_number]) {
      const value = String(alias || '').trim();
      if (value && !record.aliases.includes(value)) record.aliases.push(value);
    }
  }

  // Wave 8I — shared knowledge bank. Only facts the bank marked as
  // DOCUMENTARY_CORROBORATION from an independent source reach this index; the
  // bank module already dropped unverified and marketplace-derived facts.
  const knowledgeBankParts = input.knowledgeBankEvidence?.parts instanceof Map
    ? input.knowledgeBankEvidence.parts
    : new Map();
  for (const [rawPart, entry] of knowledgeBankParts) {
    const pn = compact(rawPart);
    if (!/^\d{11}$/.test(pn)) continue;
    const record = ensure(pn);
    for (const gtin of (entry.gtins || [])) {
      if (addGtin(record, gtin.value, 'SHARED_KNOWLEDGE_BANK')) addSource(record, 'SHARED_KNOWLEDGE_BANK');
    }
    for (const model of (entry.models || [])) {
      if (model && !record.models.includes(model)) record.models.push(model);
    }
    for (const alternative of (entry.alternatives || [])) {
      const alt = compact(alternative);
      if (!/^\d{11}$/.test(alt) || alt === pn) continue;
      if (!record.replacements.some(r => r.number === alt)) {
        record.replacements.push({ number: alt, direction: 'SUPERSEDED_BY', source: 'SHARED_KNOWLEDGE_BANK', scope: null });
      }
    }
    addSource(record, 'SHARED_KNOWLEDGE_BANK');
  }

  const supersessions = Array.isArray(input.supersessions) ? input.supersessions : [];
  for (const relation of supersessions) {
    if (!relation || relation.provenance_status !== 'PROVENANCE_RECONFIRMED' || relation.public_active !== true) continue;
    const from = compact(relation.from_part);
    const to = compact(relation.to_part);
    if (!/^\d{11}$/.test(from) || !/^\d{11}$/.test(to) || from === to) continue;
    for (const [target, other, direction] of [[from, to, 'SUPERSEDED_BY'], [to, from, 'REPLACES']]) {
      const record = ensure(target);
      if (!record.replacements.some(r => r.number === other && r.direction === direction)) {
        record.replacements.push({
          number: other,
          direction,
          source: relation.source_id || 'STIHL_SUPERSESSION',
          scope: relation.scope || null
        });
      }
      addSource(record, 'STIHL_SUPERSESSION');
    }
  }

  const stats = {
    parts: parts.size,
    with_gtin: 0,
    with_replacement: 0,
    with_models: 0,
    with_fitment_evidence: 0,
    with_knowledge_bank: 0,
    gtin_count: 0,
    fitment_rows: 0,
    sources: {}
  };
  for (const record of parts.values()) {
    if (record.gtins.length > 0) stats.with_gtin += 1;
    stats.gtin_count += record.gtins.length;
    if (record.replacements.length > 0) stats.with_replacement += 1;
    if (record.models.length > 0) stats.with_models += 1;
    if (record.fitments.length > 0) stats.with_fitment_evidence += 1;
    if (record.evidence_sources.includes('SHARED_KNOWLEDGE_BANK')) stats.with_knowledge_bank += 1;
    stats.fitment_rows += record.fitments.length;
    for (const source of record.evidence_sources) stats.sources[source] = (stats.sources[source] || 0) + 1;
  }
  return { parts, stats };
}

/**
 * Facts for one part number, with the candidate listing excluded as a GTIN
 * source (no self-certification).
 *
 * @param {{ parts: Map<string, Object> }} index
 * @param {string} partNumber
 * @param {{ excludeItemIds?: string[] }} [options]
 * @returns {{ gtins: string[], replacements: Array<Object>, models: string[], names: string[], record: Object|null }}
 */
export function lookupIdentity(index, partNumber, options = {}) {
  const pn = compact(partNumber);
  const record = index?.parts?.get(pn) || null;
  if (!record) return { gtins: [], replacements: [], models: [], fitments: [], names: [], record: null };
  const excluded = new Set((options.excludeItemIds || []).filter(Boolean));
  const gtins = record.gtins
    .filter(entry => !(excluded.size > 0 && entry.item_ids.length > 0 && entry.item_ids.every(id => excluded.has(id))))
    .map(entry => entry.value);
  const names = [record.name_nl, record.name_en, record.name_de, ...record.aliases].filter(Boolean);
  return {
    gtins,
    replacements: record.replacements.slice(),
    models: record.models.slice(),
    fitments: record.fitments.slice(),
    names: [...new Set(names)],
    record
  };
}

/**
 * Replacement rows in the shape `classifyOffer` accepts (`verified: true`).
 *
 * @param {Array<Object>} replacements
 * @param {string} partNumber
 * @returns {Array<{part_number: string, replacement_part_number: string, verified: boolean}>}
 */
export function verifiedReplacementRows(replacements, partNumber) {
  const pn = compact(partNumber);
  return (Array.isArray(replacements) ? replacements : [])
    .map(row => ({
      part_number: pn,
      replacement_part_number: compact(row?.number),
      verified: true
    }))
    .filter(row => /^\d{11}$/.test(row.replacement_part_number));
}
