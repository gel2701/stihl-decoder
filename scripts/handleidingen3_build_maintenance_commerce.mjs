#!/usr/bin/env node
/**
 * HANDLEIDINGEN-3 — build the evidence-backed maintenance commerce dataset.
 *
 * Combines:
 *  - data/official_maintenance_extraction.json (explicit manual page evidence)
 *  - data/official_manual_enrichment.json (v2 vetted technical specs)
 *  - canonical STIHL fitments via PartCatalogResolver (proven part/model links)
 *  - data/parts_supersessions.json (only when scope applies to this model)
 *  - live offer resolution via the existing affiliate engine (for ordering/counts)
 *
 * Outputs:
 *  - data/maintenance_commerce.json (full, with audit records)
 *  - src/data/maintenanceCommerce.js (browser/server-safe subset)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { getPartAffiliateOffers } from '../src/search/IntelligentPartsSearchEngine.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
const writeJson = (rel, data) => {
  fs.mkdirSync(path.dirname(path.join(rootDir, rel)), { recursive: true });
  fs.writeFileSync(path.join(rootDir, rel), JSON.stringify(data, null, 2) + '\n', 'utf8');
};

const cliArgs = process.argv.slice(2);
function cliValue(name) {
  const prefix = `--${name}=`;
  const hit = cliArgs.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}
const extractionPath = cliValue('extraction') ? path.resolve(rootDir, cliValue('extraction')) : path.join(rootDir, 'data/official_maintenance_extraction.json');
const commerceOutputPath = cliValue('out-json') ? path.resolve(rootDir, cliValue('out-json')) : path.join(rootDir, 'data/maintenance_commerce.json');
const commerceJsPath = cliValue('out-js') ? path.resolve(rootDir, cliValue('out-js')) : path.join(rootDir, 'src/data/maintenanceCommerce.js');
const countsOutputPath = cliValue('out-counts') ? path.resolve(rootDir, cliValue('out-counts')) : path.join(rootDir, 'output/handleidingen-3/maintenance_commerce_counts.json');
const extraction = JSON.parse(fs.readFileSync(extractionPath, 'utf8'));
const enrichment = readJson('data/official_manual_enrichment.json');
const registry = readJson('data/official_manuals_registry.json');
const database = readJson('data/stihl_database.json');
const catalog = readJson('data/parts_catalog.json');
const supersessions = readJson('data/parts_supersessions.json');

const catalogByPart = new Map();
for (const part of (Array.isArray(catalog) ? catalog : (catalog.parts || []))) {
  if (part?.part_number) catalogByPart.set(String(part.part_number), part);
}

const PART_NAME_DE_OVERRIDES = new Map([
  ['Bougie', 'Zündkerze'],
  ['Luchtfilter', 'Luftfilter'],
  ['Brandstofzuigkop', 'Kraftstoff-Saugkopf']
]);

const compact = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
const normVariant = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

const docsIndex = new Map();
for (const [docId, doc] of Object.entries(registry.documents || {})) {
  docsIndex.set(docId, {
    document_id: docId,
    title: doc.title || doc.document_title || null,
    language: doc.language || doc.document_language || null,
    date: doc.date || doc.document_date || null,
    revision: doc.revision || doc.document_revision || null,
    revision_status: doc.revision_status || null,
    url: doc.url || doc.document_url || null
  });
}
for (const page of Object.values(registry.model_pages || {})) {
  for (const link of (page.links || [])) {
    if (!link.document_id) continue;
    const existing = docsIndex.get(link.document_id) || {};
    docsIndex.set(link.document_id, {
      ...existing,
      document_id: link.document_id,
      title: existing.title || link.title || null,
      language: existing.language || link.language || null,
      date: existing.date || link.date || null,
      url: existing.url || link.url || null
    });
  }
}

const LANG_LABEL = { nl: 'Nederlands', de: 'Deutsch', en: 'English', fr: 'Français', it: 'Italiano', es: 'Español' };

function docMetaFromExtraction(docId) {
  const doc = extraction.documents?.[docId];
  if (doc) return doc;
  const idx = docsIndex.get(docId);
  if (!idx) return null;
  const revMatch = String(docId).match(/0458-\d{3}-\d{4}(?:-[A-Z0-9]+)?/i);
  return {
    ...idx,
    language_label: LANG_LABEL[idx.language] || idx.language,
    revision: idx.revision || (revMatch ? revMatch[0].toUpperCase() : null),
    revision_status: idx.revision_status || (revMatch ? 'STATED_IN_PDF' : 'NOT_STATED_IN_PDF')
  };
}

function makeManualRef(docId, page, extra = {}) {
  const doc = docMetaFromExtraction(docId);
  if (!doc) return null;
  const url = doc.url || null;
  const pageNum = Number.isFinite(Number(page)) && Number(page) > 0 ? Number(page) : null;
  return {
    document_id: doc.document_id,
    title: doc.title || null,
    language: doc.language || null,
    language_label: doc.language_label || LANG_LABEL[doc.language] || doc.language || null,
    date: doc.date || null,
    revision: doc.revision || null,
    revision_status: doc.revision_status || null,
    url,
    page: pageNum,
    page_url: url && pageNum ? `${url}#page=${pageNum}` : url,
    ...extra
  };
}

function manualFromEvidence(field) {
  if (!field || !field.value) return null;
  const docId = field.document_id;
  if (!docId) return null;
  return makeManualRef(docId, field.pdf_page || field.pdf_pages?.[0], {
    title: field.document_title || null,
    language: field.document_language || null,
    revision: field.document_revision || null,
    revision_status: field.revision_status || null,
    section_heading: field.section_heading || null
  });
}

function vettedField(slug, key) {
  const model = enrichment.models?.[slug];
  const correction = model?.corrections?.[key];
  if (correction && correction.value != null) {
    return { ...correction, source: 'ENRICHMENT_CORRECTION' };
  }
  const field = model?.fields?.[key];
  if (field && field.value != null) {
    return { ...field, source: 'ENRICHMENT_FIELD' };
  }
  return null;
}

function extractedField(slug, key) {
  const f = extraction.models?.[slug]?.technical_fields?.[key];
  if (!f || f.value == null) return null;
  const docId = extraction.models[slug].document_id;
  return {
    value: f.value,
    unit: f.unit || null,
    pdf_page: f.page,
    document_id: docId,
    document_title: extraction.documents?.[docId]?.title || null,
    document_language: extraction.models[slug].language,
    document_revision: extraction.documents?.[docId]?.revision || null,
    revision_status: extraction.documents?.[docId]?.revision_status || null,
    raw_value: f.raw_text || null,
    extraction_status: 'EXTRACTED_WITH_PAGE_EVIDENCE',
    source: 'MAINTENANCE_EXTRACTION'
  };
}

function specField(slug, key) {
  return vettedField(slug, key) || extractedField(slug, key);
}

function slugFieldValue(field) {
  return field && field.value != null ? field.value : null;
}

function cleanSparkSpecText(spec) {
  return String(spec || '')
    .replace(/\b(?:Belangrijke|Wichtige|Important|Pi\u00e8ces|Componenti)\s+(?:componenten|Bauteile|components|importantes|importanti)\b[\s\S]*$/i, '')
    .replace(/\b0458-\d{3}-\d{4}(?:-[A-Z0-9]+)?\b[\s\S]*$/i, '')
    .replace(/\s*[-\u2013]\s*$/g, '')
    .trim();
}

function parsePlugTokens(spec) {
  if (!spec) return [];
  const raw = cleanSparkSpecText(spec)
    .replace(/\b(?:from|van|von|ab)\b.*$/i, '')
    .replace(/\s+(?=(?:STIHL|NGK|NKG|BOSCH|CHAMPION)\b)/gi, ',')
    .replace(/[()]/g, ',');
  const chunks = raw.split(/\s*(?:,|;|\boder\b|\bor\b|\bof\b|\bund\b|\ben\b)\s*/i).map((s) => s.trim()).filter(Boolean);
  const tokens = [];
  for (const rawChunk of chunks) {
    let chunk = rawChunk.replace(/\s+(?:de|nl|en|fr|it|es|deutsch|nederlands|english)\s*$/i, '').replace(/\s*[-\u2013]\s*$/g, '').trim();
    let rest = chunk;
    // strip a leading manufacturer word (STIHL, NGK, BOSCH, CHAMPION, NKG typo, etc.)
    const m = rest.match(/^([A-Za-z]{2,9})\s+(.+)$/);
    if (m && (/^(?:STIHL|NGK|NKG|BOSCH|CHAMPION|DENSO|EYQUEM)$/i.test(m[1]) || /^[A-Z]{2,5}$/.test(m[1]))) {
      rest = m[2];
    }
    const core = compact(rest);
    if (core.length < 3) continue;
    // A plug token needs a type digit and must not be generic warning prose
    // (e.g. "authorized by STIHL. Always press").
    if (!/\d/.test(rest)) continue;
    if (/authorized|always|press|replace|adjust|electrode|check|clean|only|approved|motor|bougie|z(?:ü|u)ndkerze|spark\s*plug/i.test(rest)) continue;
    if (!tokens.some((t) => t.core === core)) {
      tokens.push({ raw: chunk, core });
    }
  }
  return tokens;
}

function partPlugCore(partName) {
  const cleaned = String(partName || '')
    .replace(/^stihl\s+/i, '')
    .replace(/^(?:bougie|z(?:ü|u)ndkerze|spark\s*plug)\s*/i, '')
    .replace(/^\(.*$/, '')
    .replace(/\b(?:stihl|ngk|bosch|champion)\b/gi, ' ')
    .replace(/\(.*?\)/g, ' ');
  return compact(cleaned);
}

function parsePitch(value) {
  const s = String(value || '').toLowerCase().replace(/["”]/g, '').replace(/,/g, '.');
  if (/1\/4/.test(s)) return 0.25;
  if (/\.?325/.test(s) && !/3\/8/.test(s)) return 0.325;
  if (/3\/8/.test(s)) return 0.375;
  if (/\.?404/.test(s)) return 0.404;
  if (/1\/2/.test(s)) return 0.5;
  return null;
}

function partPitch(partName) {
  const s = String(partName || '');
  const m = s.match(/(?:^|[^0-9])(1\/4|3\/8|\.?325|\.?404)(?=\s*(?:"|”|LP|P\b|[^0-9]|$))/i);
  if (!m) return null;
  const raw = m[1];
  if (/^1\/4$/.test(raw)) return 0.25;
  if (/^3\/8$/.test(raw)) return 0.375;
  if (/^\.?325$/i.test(raw)) return 0.325;
  if (/^\.?404$/i.test(raw)) return 0.404;
  return null;
}

function partGaugeMm(partName) {
  const s = String(partName || '').replace(/,/g, '.');
  const mmMatches = [...s.matchAll(/(\d(?:\.\d)?)\s*mm\b/gi)].map((m) => Number(m[1])).filter((v) => v >= 0.8 && v <= 2.5);
  if (mmMatches.length > 0) return mmMatches[0];
  const inchMatches = [...s.matchAll(/(?:^|[^0-9])(0?\.?(?:043|050|063))(?=\s*(?:"|”|in\b))/gi)]
    .map((m) => {
      const v = m[1].replace(/[^0-9]/g, '');
      return (Number(v) / 1000) * 25.4;
    })
    .filter((v) => v >= 0.8 && v <= 2.5);
  if (inchMatches.length > 0) return inchMatches[0];
  return null;
}

function partBarLengthCm(partName) {
  const s = String(partName || '');
  const cm = s.match(/(\d{2,3})\s*cm\b/i);
  if (cm) return Number(cm[1]);
  const inch = s.match(/(\d{1,2})\s*(?:"|”|inch\b)/i);
  if (inch) return Math.round(Number(inch[1]) * 2.54 * 10) / 10;
  return null;
}

function getSupersessionForPart(partNumber, canonicalModelId, ownVariant) {
  const rels = Array.isArray(supersessions.relations) ? supersessions.relations : [];
  for (const rel of rels) {
    if (rel.public_active === false) continue;
    const involves = rel.from_part === partNumber || rel.to_part === partNumber;
    if (!involves) continue;
    const scope = rel.scope || {};
    const modelIds = Array.isArray(scope.model_ids) ? scope.model_ids : [];
    if (modelIds.length > 0 && !modelIds.includes(canonicalModelId)) continue;
    const variantKeys = Array.isArray(scope.variant_keys) ? scope.variant_keys.map(normVariant) : [];
    if (variantKeys.length > 0 && (!ownVariant || !variantKeys.includes(normVariant(ownVariant)))) continue;
    return {
      from_part: rel.from_part,
      to_part: rel.to_part,
      component: rel.component || null,
      relation: rel.relation || 'SUPERSEDED_BY',
      evidence_status: rel.evidence_status || null,
      source_document: rel.source_document || null,
      source_text: rel.source_text || null,
      serial_condition: scope.serial_condition || null,
      applicability: rel.applicability || null
    };
  }
  return null;
}

function offerSnapshot(partNumber, partName) {
  const result = { NL: 0, DE: 0, active_keys: [] };
  for (const market of ['NL', 'DE']) {
    try {
      const res = getPartAffiliateOffers(partNumber, partName, { market });
      const direct = Array.isArray(res?.direct_offers) ? res.direct_offers : [];
      const valid = direct.filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
      const sorted = sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
      result[market] = sorted.length;
      for (const o of sorted) {
        const key = `${String(o.provider || '').toLowerCase()}|${String(o.marketplace || '').toLowerCase()}|${o.asin || o.item_id || o.url}`;
        if (!result.active_keys.includes(key)) result.active_keys.push(key);
      }
    } catch { /* keep 0 */ }
  }
  return result;
}

function shortText(s, max = 220) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function partRef(part, extra = {}) {
  const pn = part.part_number;
  const cat = catalogByPart.get(pn);
  const rawName = part.part_name || cat?.part_name || pn;
  return {
    part_number: pn,
    part_number_display: PartNormalizer.formatPartNumber(pn) || pn,
    part_name: rawName,
    part_name_de: cat?.part_name_de || null,
    fitment_scope: part.fitment_scope || null,
    variant_key: part.variant_key || 'base',
    variant_scope: (part.variant_key && part.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE',
    section_name: part.section_name || null,
    ...extra
  };
}

function dedupeParts(parts) {
  const map = new Map();
  for (const p of parts) {
    if (!p?.part_number) continue;
    const prev = map.get(p.part_number);
    if (!prev) {
      map.set(p.part_number, p);
      continue;
    }
    // Prefer the most specific applicable row; keep model-wide only if no variant row exists.
    const prevVariant = prev.variant_key && prev.variant_key !== 'base';
    const currVariant = p.variant_key && p.variant_key !== 'base';
    if (!prevVariant && currVariant) map.set(p.part_number, p);
  }
  return [...map.values()];
}

function isServiceKitPart(part) {
  return /onderhoudsset|service\s*kit|wartungsset|teilesatz|reparatieset|reparatursatz/i.test(part?.part_name || '');
}

function buildModel(slug, model, modelParts, familyId, ownVariant) {
  const ex = extraction.models?.[slug];
  const page = registry.model_pages?.[slug];
  if (!ex || !page) return null;
  const docId = ex.document_id;
  const hasManual = Boolean(docId && extraction.documents?.[docId]);
  const maintenancePages = ex.maintenance_section?.pages || [];
  if (!hasManual || maintenancePages.length === 0) return null;

  const category = model.category_slug || page.category_slug || '';
  const isChainsaw = /kettingzagen/.test(category) && !/accu/.test(category);
  const isHedgeTrimmer = /heggenscharen/.test(category);
  const isBrushcutter = /bosmaaiers/.test(category);

  const items = [];
  const audit = { needs_evidence: [], contradictions: [], spec_only: [], skipped: [] };
  const applicableParts = dedupeParts(modelParts);
  const approvedChainCodes = (ex.approved_attachments?.chain_types || []).map((t) => t.code).filter(Boolean);
  const taskFor = (key) => (ex.maintenance_tasks || []).find((t) => t.task_key === key) || null;
  const intervalsFor = (key) => (ex.intervals || []).filter((i) => i.task_key === key);

  const addItem = (item) => {
    if (item) items.push(item);
  };

  // ---------------- Spark plug ----------------
  const sparkField = specField(slug, 'spark_plug');
  const gapField = specField(slug, 'electrode_gap_mm');
  const sparkTokens = sparkField && sparkField.value ? parsePlugTokens(sparkField.value) : [];
  const sparkGapValue = gapField && gapField.value != null ? gapField.value : null;
  if (sparkField && sparkField.value && (sparkTokens.length > 0 || sparkGapValue != null)) {
    const manual = manualFromEvidence(sparkField);
    const specTokens = sparkTokens;
    const candidates = applicableParts.filter((p) => /bougie|z(?:ü|u)ndkerze|spark\s*plug/i.test(p.part_name || '') && !isServiceKitPart(p) && !/kap|stecker|boot|stekker|connector|kabel|schl(?:ü|u)ssel|schlüssel/i.test(p.part_name || ''));
    const matched = [];
    for (const p of candidates) {
      const pCore = partPlugCore(p.part_name);
      const hit = specTokens.find((t) => pCore.includes(t.core) || compact(p.part_name).includes(t.core));
      if (hit) {
        matched.push(partRef(p, {
          part_spec: hit.raw,
          part_spec_code: hit.core,
          match_basis: 'MANUAL_APPROVED_PLUG_TYPE_IN_PROVEN_FITMENT'
        }));
        continue;
      }
      const exactish = pCore.length >= 4;
      if (exactish && specTokens.length > 0 && !specTokens.some((t) => compact(p.part_name).includes(t.core))) {
        const generic = specTokens.some((t) => t.core.startsWith(pCore) || pCore.startsWith(t.core));
        if (!generic) {
          audit.contradictions.push({
            bucket: 'spark_plug',
            part_number: p.part_number,
            part_name: p.part_name,
            reason: 'SPARK_PLUG_TYPE_NOT_IN_MANUAL_APPROVED_LIST',
            manual_spec: sparkField.value,
            variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE',
            fitment_scope: p.fitment_scope || null
          });
        } else {
          audit.needs_evidence.push({
            bucket: 'spark_plug',
            part_number: p.part_number,
            part_name: p.part_name,
            reason: 'GENERIC_SPARK_PLUG_NAME_NOT_EXACT_TYPE',
            manual_spec: sparkField.value,
            variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE',
            fitment_scope: p.fitment_scope || null
          });
        }
      } else if (!exactish) {
        audit.needs_evidence.push({
          bucket: 'spark_plug',
          part_number: p.part_number,
          part_name: p.part_name,
          reason: 'SPARK_PLUG_TYPE_NOT_IN_PART_NAME',
          manual_spec: sparkField.value,
          variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE',
          fitment_scope: p.fitment_scope || null
        });
      }
    }
    const gapValue = gapField && gapField.value != null ? gapField.value : null;
    const gapManual = gapField ? manualFromEvidence(gapField) : null;
    const item = {
      key: 'spark_plug',
      label_key: 'spark_plug',
      relation_status: matched.length > 0 ? 'EXPLICIT_PART_AND_MODEL' : 'SPEC_ONLY',
      variant_scope: matched.some((p) => p.variant_scope === 'VARIANT') ? 'VARIANT' : (matched.length ? 'MODEL_WIDE' : null),
      manual,
      spec: specTokens.length ? specTokens.map((t) => t.raw).join(', ') : null,
      spec_code: 'SPARK_PLUG',
      spec_details: {
        approved_types: specTokens.map((t) => t.raw),
        electrode_gap_mm: gapValue,
        electrode_gap_manual: gapManual,
        field_source: sparkField.source,
        field_page: sparkField.pdf_page || sparkField.pdf_pages?.[0] || null,
        field_revision: sparkField.document_revision || null,
        extraction_status: sparkField.extraction_status || null
      },
      parts: matched
    };
    addItem(item);
    if (matched.length === 0) audit.spec_only.push({ bucket: 'spark_plug', manual_page: manual?.page || null });
  }

  // ---------------- Air filter ----------------
  {
    const task = taskFor('air_filter');
    if (task) {
      const manual = makeManualRef(docId, task.page, { section_heading: 'maintenance' });
      const candidates = applicableParts.filter((p) => {
        const n = p.part_name || '';
        if (!/luchtfilter|luftfilter|air\s*filter/i.test(n)) return false;
        if (/onderhoudsset|service\s*kit|wartungsset/i.test(n)) return false;
        if (/deksel|cover|kap\b|voet|housing|schroef|bout|moer|filterplaat|behuizing|huis|\bbase\b|assembly|\bset\b|\bkit\b/i.test(n)) return false;
        return true;
      });
      const mapped = candidates.map((p) => {
        const n = p.part_name || '';
        const specCode = /hd2/i.test(n) ? 'HD2' : (/vlies/i.test(n) ? 'VLIES' : 'STANDARD');
        return partRef(p, {
          part_spec_code: `AIR_FILTER_${specCode}`,
          match_basis: 'PROVEN_MODEL_FITMENT_WITH_MANUAL_MAINTENANCE_TASK'
        });
      });
      if (mapped.length > 0) {
        addItem({
          key: 'air_filter',
          label_key: 'air_filter',
          relation_status: 'EXPLICIT_PART_AND_MODEL',
          variant_scope: mapped.some((p) => p.variant_scope === 'VARIANT') ? 'VARIANT' : 'MODEL_WIDE',
          manual,
          spec: null,
          spec_code: 'AIR_FILTER',
          spec_details: { manual_task: shortText(task.raw_text) },
          parts: mapped
        });
      } else {
        audit.skipped.push({ bucket: 'air_filter', reason: 'NO_PROVEN_AIR_FILTER_FITMENT_FOR_MODEL', manual_page: task.page });
      }
    }
  }

  // ---------------- Fuel filter / pickup body ----------------
  {
    const task = taskFor('fuel_filter');
    if (task) {
      const manual = makeManualRef(docId, task.page, { section_heading: 'maintenance' });
      const candidates = applicableParts.filter((p) => !isServiceKitPart(p) && /brandstoffilter|brandstofzuigkop|benzinefilter|aanzuigmond|zuigkop|saugkopf|pickup\s*body|fuel\s*filter|fuel\s*pick-?up|filter\s+in\s+fuel\s+tank/i.test(p.part_name || ''));
      const explicit = [];
      for (const p of candidates) {
        const n = p.part_name || '';
        const section = p.section_name || '';
        const explicitName = /brandstofzuigkop|brandstoffilter|benzinefilter|saugkopf|pickup\s*body|fuel\s*filter|fuel\s*pick-?up/i.test(n)
          || /brandstof|kraftstoff|fuel/i.test(section)
          || /brandstoffilter|brandstofzuigkop|benzinefilter|saugkopf|pickup|fuel/i.test(n) && !/^zuigkop$/i.test(n.trim());
        const catalogPart = catalogByPart.get(p.part_number);
        const catalogText = [catalogPart?.part_name, catalogPart?.part_name_normalized, catalogPart?.ghs_part_name, catalogPart?.part_name_de].filter(Boolean).join(' ');
        const catalogFuelExplicit = /\bfuel\s*(?:filter|pick-?up|pickup)\b|fuel\s*pickup|brandstofzuig|benzinefilter|brandstoffilter|kraftstofffilter/i.test(catalogText)
          && !/\boil\b|\u00f6l|olie/i.test(catalogText);
        if (explicitName || catalogFuelExplicit) {
          explicit.push(partRef(p, {
            part_spec_code: /brandstofzuigkop|saugkopf|pickup|zuigkop|aanzuigmond/i.test(`${n} ${catalogText}`) ? 'FUEL_PICKUP' : 'FUEL_FILTER',
            match_basis: explicitName
              ? 'PROVEN_MODEL_FITMENT_EXPLICIT_FUEL_FILTER_NAME'
              : 'PROVEN_MODEL_FITMENT_WITH_CATALOG_FUEL_FILTER_EVIDENCE',
            catalog_fuel_evidence: explicitName ? null : (catalogPart?.ghs_part_name || catalogPart?.part_name || null)
          }));
        } else {
          audit.needs_evidence.push({
            bucket: 'fuel_filter',
            part_number: p.part_number,
            part_name: p.part_name,
            reason: 'GENERIC_SUCTION_HEAD_NAME_OR_UNRESOLVED_SECTION',
            variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE',
            fitment_scope: p.fitment_scope || null
          });
        }
      }
      if (explicit.length > 0) {
        addItem({
          key: 'fuel_filter',
          label_key: 'fuel_filter',
          relation_status: 'EXPLICIT_PART_AND_MODEL',
          variant_scope: explicit.some((p) => p.variant_scope === 'VARIANT') ? 'VARIANT' : 'MODEL_WIDE',
          manual,
          spec: null,
          spec_code: 'FUEL_FILTER',
          spec_details: { manual_task: shortText(task.raw_text) },
          parts: explicit
        });
      }
    }
  }

  // ---------------- Chainsaw: chain and guide bar ----------------
  if (isChainsaw) {
    const pitchField = specField(slug, 'chain_pitch');
    const gaugeField = specField(slug, 'chain_gauge_mm');
    const barField = specField(slug, 'guide_bar_lengths_cm');
    const pitch = parsePitch(slugFieldValue(pitchField));
    const gauge = gaugeField ? Number(gaugeField.value) : null;

    if (pitch || gauge) {
      const chainCandidates = applicableParts.filter((p) => !isServiceKitPart(p) && /zaagketting|s(?:ä|a)gekette|saw\s*chain/i.test(p.part_name || '') && !/slijp|scherp|sharp|vijl|feile|sch(?:ä|a)rf|set\b/i.test(p.part_name || ''));
      const barCandidates = applicableParts.filter((p) => !isServiceKitPart(p) && /zaagblad|f(?:ü|u)hrungsschiene|guide\s*bar|schwert/i.test(p.part_name || '') && !/slijp|scherp|sharp|vijl|feile/i.test(p.part_name || ''));

      const checkChain = (p) => {
        const pPitch = partPitch(p.part_name);
        const pGauge = partGaugeMm(p.part_name);
        if (pitch && pPitch != null && Math.abs(pPitch - pitch) > 0.01) return { status: 'CONTRADICTORY', reason: 'CHAIN_PITCH_DIFFERS_FROM_MANUAL' };
        if (gauge && pGauge != null && Math.abs(pGauge - gauge) > 0.07) return { status: 'CONTRADICTORY', reason: 'CHAIN_GAUGE_DIFFERS_FROM_MANUAL' };
        const partCompact = compact(p.part_name);
        const approvedType = approvedChainCodes.find((code) => partCompact.includes(compact(code)));
        if (approvedType) return { status: 'MATCH', approvedType };
        if (pitch && pPitch == null) return { status: 'NEEDS_EVIDENCE', reason: 'CHAIN_PITCH_NOT_STATED_IN_PART_NAME' };
        if (gauge && pGauge == null) return { status: 'NEEDS_EVIDENCE', reason: 'CHAIN_GAUGE_NOT_STATED_IN_PART_NAME' };
        return { status: 'MATCH' };
      };
      const matchedChains = [];
      for (const p of chainCandidates) {
        const res = checkChain(p);
        if (res.status === 'MATCH') {
          matchedChains.push(partRef(p, {
            part_spec_code: 'SAW_CHAIN',
            part_pitch: partPitch(p.part_name),
            part_gauge_mm: partGaugeMm(p.part_name),
            approved_chain_type: res.approvedType || null,
            match_basis: res.approvedType
              ? 'MANUAL_APPROVED_CHAIN_TYPE_CODE_IN_PROVEN_FITMENT'
              : 'MANUAL_CHAIN_PITCH_GAUGE_MATCHES_PROVEN_FITMENT'
          }));
        } else if (res.status === 'CONTRADICTORY') {
          audit.contradictions.push({ bucket: 'chain', part_number: p.part_number, part_name: p.part_name, reason: res.reason, manual_pitch: pitch, manual_gauge_mm: gauge, variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE' });
        } else {
          audit.needs_evidence.push({ bucket: 'chain', part_number: p.part_number, part_name: p.part_name, reason: res.reason, manual_pitch: pitch, manual_gauge_mm: gauge, variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE' });
        }
      }
      if (matchedChains.length > 0) {
        const manual = manualFromEvidence(gaugeField) || manualFromEvidence(pitchField);
        addItem({
          key: 'chain',
          label_key: 'chain',
          relation_status: 'EXPLICIT_PART_AND_MODEL',
          variant_scope: matchedChains.some((p) => p.variant_scope === 'VARIANT') ? 'VARIANT' : 'MODEL_WIDE',
          manual,
          spec: [slugFieldValue(pitchField), gauge != null ? `${gauge} mm` : null].filter(Boolean).join(' · '),
          spec_code: 'CHAIN',
          spec_details: {
            chain_pitch: slugFieldValue(pitchField),
            chain_gauge_mm: gauge,
            field_source: (gaugeField?.source || pitchField?.source)
          },
          parts: matchedChains
        });
      }

      const manualLengths = Array.isArray(slugFieldValue(barField)) ? slugFieldValue(barField).map(Number) : [];
      const matchedBars = [];
      for (const p of barCandidates) {
        const pPitch = partPitch(p.part_name);
        const pGauge = partGaugeMm(p.part_name);
        const pLen = partBarLengthCm(p.part_name);
        if (manualLengths.length > 0 && pLen != null && !manualLengths.some((l) => Math.abs(l - pLen) <= 1.5)) {
          audit.contradictions.push({ bucket: 'guide_bar', part_number: p.part_number, part_name: p.part_name, reason: 'GUIDE_BAR_LENGTH_DIFFERS_FROM_MANUAL', manual_lengths_cm: manualLengths, part_length_cm: pLen, variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE' });
          continue;
        }
        if (pitch && pPitch != null && Math.abs(pPitch - pitch) > 0.01) {
          audit.contradictions.push({ bucket: 'guide_bar', part_number: p.part_number, part_name: p.part_name, reason: 'GUIDE_BAR_PITCH_DIFFERS_FROM_MANUAL', manual_pitch: pitch, variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE' });
          continue;
        }
        if (gauge && pGauge != null && Math.abs(pGauge - gauge) > 0.07) {
          audit.contradictions.push({ bucket: 'guide_bar', part_number: p.part_number, part_name: p.part_name, reason: 'GUIDE_BAR_GAUGE_DIFFERS_FROM_MANUAL', manual_gauge_mm: gauge, variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE' });
          continue;
        }
        if ((pitch && pPitch == null) || (gauge && pGauge == null)) {
          audit.needs_evidence.push({ bucket: 'guide_bar', part_number: p.part_number, part_name: p.part_name, reason: 'GUIDE_BAR_SPEC_NOT_STATED_IN_PART_NAME', variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE' });
          continue;
        }
        matchedBars.push(partRef(p, {
          part_spec_code: 'GUIDE_BAR',
          part_pitch: pPitch,
          part_gauge_mm: pGauge,
          part_length_cm: pLen,
          match_basis: 'MANUAL_CHAIN_SPEC_MATCHES_PROVEN_FITMENT'
        }));
      }
      if (matchedBars.length > 0) {
        const manual = manualFromEvidence(barField) || manualFromEvidence(gaugeField) || manualFromEvidence(pitchField);
        const lenLabel = manualLengths.length ? `${manualLengths.join('/')} cm` : null;
        addItem({
          key: 'guide_bar',
          label_key: 'guide_bar',
          relation_status: 'EXPLICIT_PART_AND_MODEL',
          variant_scope: matchedBars.some((p) => p.variant_scope === 'VARIANT') ? 'VARIANT' : 'MODEL_WIDE',
          manual,
          spec: [slugFieldValue(pitchField), gauge != null ? `${gauge} mm` : null, lenLabel].filter(Boolean).join(' · '),
          spec_code: 'GUIDE_BAR',
          spec_details: {
            chain_pitch: slugFieldValue(pitchField),
            chain_gauge_mm: gauge,
            guide_bar_lengths_cm: manualLengths,
            field_source: (barField?.source || gaugeField?.source || pitchField?.source)
          },
          parts: matchedBars
        });
      }
    }
  }

  // ---------------- Brushcutter: approved mowing heads (manual list + fitment) ----------------
  if (isBrushcutter) {
    const approved = ex.approved_attachments?.mowing_heads || [];
    if (approved.length > 0) {
      const manualPage = approved[0].page;
      const manual = makeManualRef(docId, manualPage, { section_heading: 'approved_combinations' });
      const headCandidates = applicableParts.filter((p) => {
        const n = p.part_name || '';
        if (isServiceKitPart(p)) return false;
        if (/beschermkap|deflector|guard|beschermer|snijdraad|maaibeschermer/i.test(n)) return false;
        return /autocut|polycut|supercut|trimcut|durocut|fixcut|maaikop|m(?:ä|a)hkopf|mowing\s*head/i.test(n);
      });
      const matchedKeys = new Set();
      for (const head of approved) {
        const matchedParts = headCandidates.filter((p) => compact(p.part_name).includes(head.normalized_key));
        if (matchedParts.length === 0) continue;
        matchedKeys.add(head.normalized_key);
        addItem({
          key: 'mowing_head',
          label_key: 'mowing_head',
          relation_status: 'EXPLICIT_PART_AND_MODEL',
          variant_scope: matchedParts.some((p) => p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE',
          manual,
          spec: head.name,
          spec_code: 'MOWING_HEAD',
          spec_details: {
            approved_attachment: head.name,
            approved_page: head.page,
            manual_raw: shortText(head.raw_text)
          },
          parts: matchedParts.map((p) => partRef(p, {
            part_spec: head.name,
            match_basis: 'MANUAL_APPROVED_ATTACHMENT_NAME_IN_PROVEN_FITMENT'
          }))
        });
      }
      for (const p of headCandidates) {
        const key = headCandidates.length ? compact(p.part_name) : '';
        const isApproved = approved.some((h) => key.includes(h.normalized_key));
        if (!isApproved) {
          audit.contradictions.push({
            bucket: 'mowing_head',
            part_number: p.part_number,
            part_name: p.part_name,
            reason: 'MOWING_HEAD_NOT_IN_MANUAL_APPROVED_COMBINATIONS',
            approved_heads: approved.map((h) => h.name),
            variant_scope: (p.variant_key && p.variant_key !== 'base') ? 'VARIANT' : 'MODEL_WIDE'
          });
        }
      }
    }
  }

  // ---------------- Hedge trimmer: cutter blades ----------------
  if (isHedgeTrimmer) {
    const bladeTask = taskFor('cutting_attachment') || taskFor('hedge_blades');
    const bladeCandidates = applicableParts.filter((p) => {
      const n = p.part_name || '';
      if (isServiceKitPart(p)) return false;
      if (!/messenset|schneidmesser|snijmes|snijmessen|messer\b/i.test(n)) return false;
      if (/bescherm|schutz|kap\b|cover|schroef|schraube|moer|mutter|bout|bolt|veer|feder|hebel|handgreep|griff|anschlag|f(?:ü|u)hrung|geleider|m(?:ä|a)hkopf|maaikop/i.test(n)) return false;
      return true;
    });
    const bladeParts = bladeCandidates.map((p) => {
      let qty = null;
      const m = String(p.part_name || '').match(/\((\d+)\s*(?:stuks|st(?:ü|u)ck|pieces|pcs)?\)/i);
      if (m) qty = Number(m[1]);
      if (qty == null) {
        const m2 = String(p.part_name || '').match(/(\d+)\s*(?:stuks|st(?:ü|u)ck|pieces|pcs)/i);
        if (m2) qty = Number(m2[1]);
      }
      return partRef(p, {
        part_spec_code: 'HEDGE_BLADE_SET',
        package_quantity: qty,
        match_basis: 'PROVEN_MODEL_VARIANT_FITMENT_BLADE_SET'
      });
    });
    if (bladeParts.length > 0 && bladeTask) {
      addItem({
        key: 'cutting_blade',
        label_key: 'cutting_blade',
        relation_status: 'EXPLICIT_PART_AND_MODEL',
        variant_scope: bladeParts.some((p) => p.variant_scope === 'VARIANT') ? 'VARIANT' : 'MODEL_WIDE',
        manual: makeManualRef(docId, bladeTask.page, { section_heading: 'maintenance' }),
        spec: null,
        spec_code: 'HEDGE_BLADES',
        spec_details: { manual_task: shortText(bladeTask.raw_text) },
        parts: bladeParts
      });
    }
  }

  // ---------------- Lubrication point with explicit interval ----------------
  {
    const intervals = intervalsFor('drive_head_lubrication');
    const task = taskFor('drive_head_lubrication');
    if (intervals.length > 0 && task) {
      const iv = intervals[0];
      addItem({
        key: 'lubrication',
        label_key: 'lubrication',
        relation_status: 'SPEC_ONLY',
        variant_scope: null,
        manual: makeManualRef(docId, iv.page, { section_heading: 'lubrication' }),
        spec: null,
        spec_code: 'GEARBOX_LUBRICATION',
        spec_details: {
          interval_hours: iv.interval_hours,
          interval_range_hours: iv.interval_range_hours,
          interval_text: iv.interval_text,
          manual_hours_text: iv.raw_text,
          task_page: task.page,
          parts_note: 'STIHL_SPECIAL_ACCESSORY_GEAR_GREASE_NO_PROVEN_CATALOG_FITMENT'
        },
        parts: []
      });
      audit.spec_only.push({ bucket: 'lubrication', interval_hours: iv.interval_hours, manual_page: iv.page });
    }
  }

  // ---------------- Supersession metadata per part (only applicable scope) ----------------
  for (const item of items) {
    for (const part of item.parts || []) {
      const rel = getSupersessionForPart(part.part_number, familyId, ownVariant);
      if (rel) part.supersession = rel;
    }
  }

  // Sort parts by live offer availability (NL then DE) for stable presentation order.
  for (const item of items) {
    for (const part of item.parts || []) {
      part.offer_snapshot = offerSnapshot(part.part_number, part.part_name);
    }
  }

  // Intervals: keep explicit, de-duplicated evidence with manual page.
  const intervals = (ex.intervals || []).map((iv) => ({
    task_key: iv.task_key,
    interval_hours: iv.interval_hours ?? null,
    interval_range_hours: iv.interval_range_hours || null,
    interval_text: iv.interval_text || null,
    page: iv.page,
    in_maintenance_section: Boolean(iv.in_maintenance_section),
    raw_text: shortText(iv.raw_text),
    manual: makeManualRef(docId, iv.page)
  }));

  if (items.length === 0 && intervals.length === 0) return null;

  return {
    model_slug: slug,
    model_name: page.canonical_model_name || model.model_name,
    canonical_model_id: familyId,
    category_slug: category,
    variant_key: ownVariant || null,
    manual: makeManualRef(docId, null),
    items,
    intervals,
    audit,
    extraction: {
      technical_status: ex.technical_status || null,
      maintenance_section_pages: maintenancePages,
      approved_attachments_pages: ex.approved_attachments?.pages || []
    }
  };
}

function main() {
  const models = {};
  let skippedModels = [];
  for (const [slug, exModel] of Object.entries(extraction.models || {})) {
    const model = (database.models || []).find((m) => m.slug === slug);
    if (!model) { skippedModels.push({ slug, reason: 'NO_CANONICAL_MODEL' }); continue; }
    const familyId = PartCatalogResolver.resolveCanonicalModelId(model, database);
    const ownVariant = PartCatalogResolver.resolveVariantKey(model, database);
    const parts = PartCatalogResolver.getPartsForModel(model, null, null, database);
    const built = buildModel(slug, model, parts, familyId, ownVariant);
    if (!built) {
      skippedModels.push({ slug, reason: extraction.models[slug]?.maintenance_section?.pages?.length ? 'NO_PUBLISHABLE_ITEMS' : 'NO_TEXT_MAINTENANCE_SECTION' });
      continue;
    }
    models[slug] = built;
  }

  // Reviewable stats
  const modelList = Object.values(models);
  const allParts = [];
  const partModelPairs = new Set();
  const uniqueParts = new Set();
  const itemCounts = {};
  let itemsTotal = 0, itemsWithParts = 0, itemsSpecOnly = 0, partsTotal = 0;
  let needsEvidence = 0, contradictions = 0;
  const offersByPart = new Map();
  const offerKeys = new Set();
  for (const m of modelList) {
    for (const item of m.items) {
      itemsTotal += 1;
      itemCounts[item.key] = (itemCounts[item.key] || 0) + 1;
      if ((item.parts || []).length > 0) itemsWithParts += 1;
      if (item.relation_status === 'SPEC_ONLY') itemsSpecOnly += 1;
      for (const p of item.parts || []) {
        partsTotal += 1;
        uniqueParts.add(p.part_number);
        partModelPairs.add(`${m.model_slug}|${p.part_number}`);
        allParts.push({ model: m.model_slug, ...p });
        const snap = p.offer_snapshot || { NL: 0, DE: 0, active_keys: [] };
        const prev = offersByPart.get(p.part_number) || { NL: 0, DE: 0, model_slugs: [], active_keys: [] };
        prev.NL = Math.max(prev.NL, snap.NL);
        prev.DE = Math.max(prev.DE, snap.DE);
        prev.model_slugs.push(m.model_slug);
        for (const k of snap.active_keys || []) {
          prev.active_keys.push(k);
          offerKeys.add(k);
        }
        offersByPart.set(p.part_number, prev);
      }
    }
    needsEvidence += (m.audit?.needs_evidence || []).length;
    contradictions += (m.audit?.contradictions || []).length;
  }

  const partOfferStats = [...offersByPart.entries()].map(([pn, v]) => ({ part_number: pn, NL: v.NL, DE: v.DE, model_count: new Set(v.model_slugs).size, active_offer_count: new Set(v.active_keys).size }));
  const counts = {
    models_in_extraction: Object.keys(extraction.models || {}).length,
    models_with_section: modelList.length,
    models_skipped: skippedModels.length,
    items_total: itemsTotal,
    items_with_proven_parts: itemsWithParts,
    items_spec_only: itemsSpecOnly,
    item_counts_by_key: itemCounts,
    proven_part_model_relations: partModelPairs.size,
    proven_part_refs_total: partsTotal,
    unique_proven_parts: uniqueParts.size,
    parts_with_nl_direct_offer: partOfferStats.filter((p) => p.NL > 0).length,
    parts_with_de_direct_offer: partOfferStats.filter((p) => p.DE > 0).length,
    parts_with_any_direct_offer: partOfferStats.filter((p) => p.NL > 0 || p.DE > 0).length,
    distinct_active_offers_reachable: offerKeys.size,
    intervals_total: modelList.reduce((n, m) => n + m.intervals.length, 0),
    intervals_explicit_hours: modelList.reduce((n, m) => n + m.intervals.filter((i) => i.interval_hours != null || (i.interval_range_hours || []).length).length, 0),
    needs_evidence_candidates: needsEvidence,
    contradictory_candidates: contradictions,
    models_with_any_direct_offer: modelList.filter((m) => m.items.some((it) => (it.parts || []).some((p) => p.offer_snapshot && (p.offer_snapshot.NL > 0 || p.offer_snapshot.DE > 0)))).length,
    models_with_nl_direct_offer: modelList.filter((m) => m.items.some((it) => (it.parts || []).some((p) => p.offer_snapshot && p.offer_snapshot.NL > 0))).length,
    models_with_de_direct_offer: modelList.filter((m) => m.items.some((it) => (it.parts || []).some((p) => p.offer_snapshot && p.offer_snapshot.DE > 0))).length
  };

  // Public subset without audit raw candidates and offer snapshots
  const publicModels = {};
  for (const [slug, m] of Object.entries(models)) {
    publicModels[slug] = {
      ...m,
      items: m.items.map((item) => ({
        ...item,
        parts: (item.parts || []).map((p) => {
          const { offer_snapshot, ...rest } = p;
          return rest;
        })
      })),
      audit: undefined
    };
  }

  const doc = {
    schema: 'maintenance-commerce-v1',
    generated_at: new Date().toISOString(),
    source_policy: 'Onderhoudsgegevens en intervallen alleen uit officiële STIHL-handleidingen met document, revisie, taal en pagina; onderdeelnummers alleen uit bewezen model-fitments (of toepasselijke supersessions); koopknoppen alleen via bestaande ACTIVE-affiliate registry per markt.',
    counts,
    skipped_models: skippedModels,
    models
  };
  fs.mkdirSync(path.dirname(commerceOutputPath), { recursive: true });
  fs.writeFileSync(commerceOutputPath, JSON.stringify(doc, null, 2) + '\n', 'utf8');

  if (commerceJsPath) {
    fs.mkdirSync(path.dirname(commerceJsPath), { recursive: true });
    const js = `/**\n * Generated by scripts/handleidingen3_build_maintenance_commerce.mjs\n * HANDLEIDINGEN-3 — official manual maintenance evidence and proven part links.\n * Do not edit by hand; regenerate from data/maintenance_commerce.json.\n */\nexport const MAINTENANCE_COMMERCE = ${JSON.stringify({ schema: doc.schema, generated_at: doc.generated_at, counts, models: publicModels }, null, 2)};\n\nexport default MAINTENANCE_COMMERCE;\n`;
    fs.writeFileSync(commerceJsPath, js, 'utf8');
  }

  fs.mkdirSync(path.dirname(countsOutputPath), { recursive: true });
  fs.writeFileSync(countsOutputPath, JSON.stringify({
    generated_at: doc.generated_at,
    counts,
    skipped_models: skippedModels,
    part_offer_stats: partOfferStats
  }, null, 2) + '\n', 'utf8');

  console.log('[build] models', counts.models_with_section, 'items', counts.items_total, 'with parts', counts.items_with_proven_parts, 'spec only', counts.items_spec_only);
  console.log('[build] proven model-part links', counts.proven_part_model_relations, 'unique parts', counts.unique_proven_parts, 'any offer', counts.parts_with_any_direct_offer, 'NL', counts.parts_with_nl_direct_offer, 'DE', counts.parts_with_de_direct_offer);
  console.log('[build] needs_evidence', counts.needs_evidence_candidates, 'contradictions', counts.contradictory_candidates, 'intervals', counts.intervals_total);
  console.log('[build] item counts', JSON.stringify(itemCounts));
}

main();
