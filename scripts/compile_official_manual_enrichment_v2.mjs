/**
 * Fase HANDLEIDINGEN-2: merge all v2 official-manual extraction observations
 * from every linked document per canonical model page.
 *
 * - Unanimous observations are added only when the field is still missing.
 * - Existing reliable fields are never overwritten unless a proven correction
 *   (official model-bound manual with page evidence) is listed in CORRECTIONS.
 * - Spark-plug lists and approved options are distinguished from real conflicts.
 * - Remaining conflicts stay CONFLICT_NOT_OVERWRITTEN with an explicit reason.
 *
 * Reads: data/official_manuals_registry.json,
 *        /tmp/official_manual_extractions_v2/*.json,
 *        current data/official_manual_enrichment.json (phase-1 reference)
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
const EXTRACTION_DIR = process.env.MANUAL_EXTRACTION_DIR || '/tmp/official_manual_extractions_v2';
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
  'blade_length_mm', 'air_velocity_m_s', 'air_flow_m3_h',
  'power_hp', 'chain_gauge_mm', 'blowing_force_n'
];
const ALL_PUBLIC_FIELDS = [...new Set([...EXISTING_CORE_FIELDS, ...NEW_TECHNICAL_FIELDS])];
const FUEL_ALIASES = {
  fuel_tank_ml: ['fuel_tank_l', 'fuel_tank_capacity_cm3'],
  oil_tank_ml: ['oil_tank_l', 'oil_tank_capacity_cm3']
};
const DRIVE_SOURCE_VALUES = new Set(['PETROL', 'BATTERY', 'MAINS_ELECTRIC', 'ELECTRIC']);
const DRIVE_MECHANISM_VALUES = new Set(['CLUTCH', 'DRIVE_SHAFT', 'ANGLE_GEARBOX', 'BELT_DRIVE', 'TRANSMISSION', 'DIRECT_DRIVE']);
const ENGINE_TYPE_VALUES = new Set(['TWO_STROKE', 'FOUR_STROKE_4_MIX', 'BRUSHLESS_ELECTRIC', 'ELECTRIC']);
const LANGUAGE_ORDER = { nl: 0, de: 1, en: 2, fr: 3, it: 3, es: 3 };
const WITHHELD_AMBIGUOUS_OBSERVATIONS = {
  'hl-145:weight_kg': {
    reason_code: 'AMBIGUOUS_VARIANT_WEIGHT_MULTIPLE_VALUES',
    reason: 'De tabelrij noemt gewichten voor HL 0° 500 mm (1,4 kg), HL 145° 500 mm (1,8 kg) en HL 145° 600 mm (1,9 kg). De HL 145-maat is niet eenduidig; de extractor koos ten onrechte 1,4 kg. Gewicht niet gepubliceerd.',
    candidate_values: [1.4, 1.8, 1.9]
  }
};

const FIELD_REASONS = {
  weight_kg: ['MEASUREMENT_OR_EQUIPMENT_DEFINITION', 'Gewichtsverschil door meetdefinitie (met/zonder accu, snijgarnituur of brandstof) of uitvoering; bestaande waarde blijft staan.'],
  power_kw: ['MEASUREMENT_STANDARD_OR_REVISION_DIFFERENCE', 'Vermogensverschil door meetnorm (ISO 7293/ISO 8893), toerental of revisie; bestaande waarde blijft staan.'],
  power_hp: ['MEASUREMENT_STANDARD_OR_REVISION_DIFFERENCE', 'Paardenkracht verschilt door omrekening, meetnorm of revisie; bestaande waarde blijft staan.'],
  idle_speed_rpm: ['REVISION_OR_SOURCE_DIFFERENCE', 'Stationair toerental verschilt tussen bron of revisie; bestaande waarde blijft staan.'],
  fuel_tank_ml: ['ROUNDING_OR_REVISION_DIFFERENCE', 'Brandstoftankinhoud verschilt licht door afronding of revisie; bestaande waarde blijft staan.'],
  oil_tank_ml: ['ROUNDING_OR_REVISION_DIFFERENCE', 'Olietankinhoud verschilt licht door afronding of revisie; bestaande waarde blijft staan.'],
  electrode_gap_mm: ['REVISION_OR_MEASUREMENT_DIFFERENCE', 'Elektrodenafstand verschilt tussen revisie of meetwijze; bestaande waarde blijft staan.'],
  chain_pitch: ['CHAIN_PITCH_OPTION_OR_REVISION_DIFFERENCE', 'Kettingsteek verschilt tussen uitvoering of revisie; bestaande waarde blijft staan.'],
  displacement_cc: ['MULTIPLE_OFFICIAL_REVISIONS', 'Meerdere officiële motorrevisies met verschillende cilinderinhoud; geen enkele waarde overschrijft de bestaande ambiguïteit.'],
  spark_plug: ['OFFICIAL_SOURCES_DISAGREE_ON_SPARK_PLUG', 'Officiële bronnen noemen verschillende bougies; geen automatische overschrijving.'],
  drive_source: ['DRIVE_CLASSIFICATION_DIFFERS_FROM_MANUAL', 'Aandrijvingsbron in de handleiding wijkt af van de bestaande classificatie; handmatige controle nodig.'],
  drive_mechanism: ['MECHANISM_DIFFERS_FROM_MANUAL', 'Mechanisme in de handleiding wijkt af van de bestaande bron; niet automatisch overschrijven.'],
  engine_type: ['ENGINE_TYPE_DIFFERS_FROM_MANUAL', 'Motortype in de handleiding wijkt af van de bestaande bron; controleren.'],
  engine_configuration: ['ENGINE_CONFIGURATION_DIFFERS_FROM_MANUAL', 'Motorconfiguratie wijkt af; controleren.']
};

// Proven corrections: existing value is demonstrably wrong or stale, and the
// model-bound official manual (page evidence) states the corrected value.
const CORRECTIONS = {
  'br-380:weight_kg': { value: 9.1, reason_code: 'OFFICIAL_MANUAL_CORRECTS_SECONDARY_WEIGHT', reason: 'Twee officiële BR 380-handleidingen (de/nl) noemen 9,1 kg; de bestaande 8,9 kg kwam uit een secundaire specsheet.' },
  'fr-350:displacement_cc': { value: 40.2, reason_code: 'OFFICIAL_MANUAL_CORRECTS_TABLE_ROW', reason: 'Officiële FR 350/450/480-handleiding p.137 noemt 40,2 cm³; de bestaande 30,8 cm³ hoorde bij een andere tabelrij.' },
  'fs-350:displacement_cc': { value: 40.2, reason_code: 'OFFICIAL_MANUAL_CORRECTS_TABLE_ROW', reason: 'Officiële FS 300/350/400/450/480-handleiding p.135 en STIHL-productgegevens noemen 40,2 cm³; 36,3 cm³ hoorde bij FS 200/360.' },
  'fs-40:displacement_cc': { value: 27.2, reason_code: 'OFFICIAL_MANUAL_CORRECTS_LEGACY_MODEL_MIX', reason: 'Officiële FS 40/50-handleiding noemt 27,2 cm³; de bestaande 30,2 cm³ kwam uit de gezamenlijke FS 36/40-handleiding en hoort bij de FS 36.' },
  'fs-40:electrode_gap_mm': { value: 0.5, reason_code: 'OFFICIAL_MANUAL_CORRECTS_LEGACY_MODEL_MIX', reason: 'Officiële FS 40/50-handleiding noemt 0,5 mm; de bestaande 0,8 mm hoorde bij de oudere FS 36/40-handleiding.' },
  'fs-96:displacement_cc': { value: 31.7, reason_code: 'OFFICIAL_MANUAL_PRECISION_CORRECTION', reason: 'Officiële FS 96-handleiding p.36 noemt 31,7 cm³; de bestaande 32 cm³ uit de onderdelenlijst was afgerond.' },
  'ms-400:displacement_cc': { value: 66.8, reason_code: 'OFFICIAL_MANUAL_CONFIRMS_FIRST_GENERATION', reason: 'De pagina represents de MS 400 C-M (eerste generatie 1140); de officiële MS 400 C-M-handleidingen (de p.32, nl p.29) noemen 66,8 cm³. De latere MS 400.1 C-M (62,6 cm³) is een aparte generatie.' },
  'ms-400:power_kw': { value: 4, reason_code: 'OFFICIAL_MANUAL_CONFIRMS_FIRST_GENERATION', reason: 'Officiële MS 400 C-M-handleiding p.29/32 noemt 4,0 kW voor de eerste generatie; 3,9 kW hoort bij de MS 400.1 C-M.' },
  'ms-400:weight_kg': { value: 5.8, reason_code: 'OFFICIAL_MANUAL_CONFIRMS_FIRST_GENERATION', reason: 'Officiële MS 400 C-M-handleiding noemt 5,8 kg voor de eerste generatie; 5,5 kg hoort bij de MS 400.1 C-M.' },
  'ms-400:power_hp': { value: 5.4, reason_code: 'OFFICIAL_MANUAL_CONFIRMS_FIRST_GENERATION', reason: 'Officiële MS 400 C-M-handleiding p.29 noemt 4,0 kW (5,4 pk) voor de eerste generatie.' },
  'mm-55:power_kw': { value: 0.75, reason_code: 'OFFICIAL_MANUAL_CORRECTS_THIRD_PARTY_HOSTED', reason: 'Officiële MM 55-handleiding p.79 noemt 0,75 kW; de bestaande 0,8 kW kwam uit een extern gehoste kopie.' },
  'fs-131:spark_plug': { value: 'NGK CMR 6 H, STIHL ZK C 10, BOSCH USR 4AC', preferredDocIds: ['STIHL-DVS_STIHL-ZBA-ZBA-0458-432-9421-B_ZBA_08_01', 'STIHL-DVS_STIHL-ZBA-ZBA-0458-432-0021-B_ZBA_07_01'], reason_code: 'OFFICIAL_MANUAL_RESOLVES_CONFLICT_WITH_COMPLETE_APPROVED_LIST', reason: 'De nieuwste officiële FS 131-handleiding (B-revisie) noemt de volledige goedgekeurde lijst; de oudere A-revisie noemt hiervan een subset. De bestaande bron was conflictueus zonder enkelvoudige waarde.' },
  'ms-461:chain_pitch': { value: '3/8"', preferredDocIds: ['STIHL-DVS_STIHL-ZBA-ZBA-0458-773-7621-A_ZBA_04_01', 'STIHL-DVS_STIHL-ZBA-ZBA-0458-773-7521-A_ZBA_04_01'], reason_code: 'OFFICIAL_MANUAL_CORRECTS_INVALID_PITCH', reason: 'Officiële MS 461-handleidingTechnische gegevens (p.103/153) noemt uitsluitend 3/8"; de bestaande 1/4" P is voor de MS 461 ongeldig.' }
};

const SPECIAL_RESOLUTIONS = {
  'ms-310:chain_pitch': { status: 'RESOLVED_APPROVED_OPTIONS', reason_code: 'MULTIPLE_SUPPORTED_CHAIN_PITCHES', reason: 'De officiële MS 290/310/390-handleiding noemt zowel .325" als 3/8"-zaagkettingen; de bestaande 3/8" is een geldige optie.' },
  'ms-390:chain_pitch': { status: 'RESOLVED_APPROVED_OPTIONS', reason_code: 'MULTIPLE_SUPPORTED_CHAIN_PITCHES', reason: 'De officiële MS 290/310/390-handleiding noemt zowel .325" als 3/8"-zaagkettingen; de bestaande 3/8" is een geldige optie.' },
  'fs-40:power_kw': { status: 'RESOLVED_EXTRACTION_ERROR', reason_code: 'SIBLING_MODEL_VALUE_MIXUP', reason: 'De handleiding noemt op dezelfde meertalige pagina 0,8 kW voor de FS 50; de bestaande 0,7 kW voor de FS 40 klopt.' }
};

const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
if (fs.existsSync(PUBLIC_EVIDENCE_PATH)) db.public_evidence = JSON.parse(fs.readFileSync(PUBLIC_EVIDENCE_PATH, 'utf8'));
if (fs.existsSync(VERIFIED_SPECS_PATH)) db.verified_specifications = JSON.parse(fs.readFileSync(VERIFIED_SPECS_PATH, 'utf8'));
const modelBySlug = new Map((db.models || []).map((model) => [model.slug, model]));

const PHASE1_JSON_PATH = path.join(ROOT, 'output/handleidingen-2/phase1_official_manual_enrichment.json');
const PHASE1_REPORT_PATH = path.join(ROOT, 'output/handleidingen-2/phase1_official_manual_extraction_report.json');
const OLD_JSON_PATH = fs.existsSync(PHASE1_JSON_PATH) ? PHASE1_JSON_PATH : OUT_JSON;
const OLD_REPORT_PATH = fs.existsSync(PHASE1_REPORT_PATH) ? PHASE1_REPORT_PATH : OUT_REPORT;
const oldEnrichment = fs.existsSync(OLD_JSON_PATH) ? JSON.parse(fs.readFileSync(OLD_JSON_PATH, 'utf8')) : { models: {} };
const oldReport = fs.existsSync(OLD_REPORT_PATH) ? JSON.parse(fs.readFileSync(OLD_REPORT_PATH, 'utf8')) : {};
const oldConflicts = [];
for (const [slug, entry] of Object.entries(oldEnrichment.models || {})) {
  for (const conflict of entry.conflicts || []) oldConflicts.push({ slug, field: conflict.field, conflict });
}
const oldConflictKeys = new Set(oldConflicts.map((item) => `${item.slug}:${item.field}`));
const oldPhase1Slugs = new Set(Object.keys(oldEnrichment.models || {}));

function sparkTokens(value) {
  let s = String(value || '').toUpperCase().replace(/\bNKG\b/g, 'NGK').replace(/\bNOK\b/g, 'NGK');
  const out = [];
  const brandRe = /\b(BOSCH|NGK|CHAMPION|STIHL|DENSO|NIPPON)\b/g;
  const marks = [];
  let m;
  while ((m = brandRe.exec(s))) marks.push({ idx: m.index, end: m.index + m[0].length });
  const canonical = (seg) => {
    let key = seg.replace(/[^A-Z0-9]/g, '');
    if (!key || !/[A-Z]/.test(key) || !/\d/.test(key) || key.length < 3) return null;
    if (key === 'WSR6') key = 'WSR6F';
    if (/^ZK/.test(key)) {
      const rest = key.slice(2);
      const letters = rest.replace(/\d/g, '');
      const digits = rest.replace(/[A-Z]/g, '');
      if (letters && digits) key = `ZK${[...letters].sort().join('')}${digits}`;
    }
    return key;
  };
  for (let i = 0; i < marks.length; i += 1) {
    let seg = s.slice(marks[i].end, i + 1 < marks.length ? marks[i + 1].idx : s.length);
    const cut = seg.search(/[;,\(\/–—\-:]|\b(?:VAN|VON|DE|DI|OF|ODER|OU|UND|AND|ET|OR|MIT|MET|WARM|WÄRMEWERT|HEAT|RANGE|OLD|ALT|NEU|NEW|SUPPRESSED|MANUELLER|DLENGEN|OLTANKINHALT|DISTANZA|FRA|ELETTRODI|ELEKTRODENABSTAND|ELEKTRODEAFSTAND)\b/);
    if (cut >= 0) seg = seg.slice(0, cut);
    const key = canonical(seg);
    if (key) out.push(key);
  }
  for (const mm of s.matchAll(/\bZK\s*(?:[A-Z]\s*)?\d+(?:\s*[A-Z])?\b/g)) {
    const key = canonical(mm[0]);
    if (key) out.push(key);
  }
  return [...new Set(out)];
}

function cleanSparkPlugValue(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  const cut = s.search(/\b(?:Wärmewert|Warmwert|WÄRMEWERT|Heat range|Distanza|distanza|Elektrodenabstand|electrode gap|Funkenstrecke|écart|espacement|afstand tussen)\b/i);
  if (cut >= 0) s = s.slice(0, cut).trim();
  // Multi-model tables can prefix rows with model names, e.g.
  // "HT 100, HT 101: Bosch USR 7 AC HT 130, HT 131: NGK CMR 6 H".
  s = s.replace(/^(?:[A-Z]{1,4}\s*\d{2,4}[A-Z0-9 .\/,&-]*?:\s*)+/, '');
  const brandAt = s.search(/\b(?:BOSCH|NGK|CHAMPION|STIHL|DENSO|NIPPON)\b/i);
  if (brandAt > 0) s = s.slice(brandAt);
  const modelAt = s.search(/\s+(?:MS|FS|BR|BG|HS|HL|HT|KM|TS|SR|FC|MM|BT|SE|RE|EL|BGA|BGC|BGE|FSA|FSE|HSA|HSE|HLA|MSA|MSE|TSA)\s*\d{2,4}\b/i);
  if (modelAt > 0) s = s.slice(0, modelAt);
  s = s.replace(/[\s,;:\/\-–]+$/g, '').trim();
  return s || String(raw || '').trim();
}

function normalizePitchString(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, '').replace(/[”“]/g, '"').replace(/^0\.325/, '.325').replace(/^0\.404/, '.404');
}

function normalizeForCompare(field, value) {
  if (field === 'spark_plug') {
    const tokens = sparkTokens(value).sort();
    return `SPARK:${tokens.join('|')}`;
  }
  if (Array.isArray(value)) return JSON.stringify(value.map(Number).sort((a, b) => a - b));
  if (typeof value === 'number') return String(Math.round(value * 10000) / 10000);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+(?:[.,]\d+)?$/.test(trimmed)) return String(Math.round(Number(trimmed.replace(',', '.')) * 10000) / 10000);
    if (field === 'chain_pitch') return normalizePitchString(trimmed);
    return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  return JSON.stringify(value);
}

function valuesEqual(field, a, b) {
  return normalizeForCompare(field, a) === normalizeForCompare(field, b);
}

function isAllowedFieldValue(field, value) {
  if (field === 'drive_source') return DRIVE_SOURCE_VALUES.has(value);
  if (field === 'drive_mechanism') return DRIVE_MECHANISM_VALUES.has(value);
  if (field === 'engine_type') return ENGINE_TYPE_VALUES.has(value);
  return true;
}

function getBaselineForField(baseline, field) {
  const publicField = baseline.publicEvidenceFields?.[field] || null;
  const specs = baseline.technicalSpecs || {};
  const prov = baseline.fieldProvenance?.[field] || {};
  const tier = prov.evidenceTier || prov.evidence_tier || publicField?.evidence_tier || null;
  const source = prov.source || publicField?.sourceDocumentTitle || publicField?.sourceDocumentId || null;
  if (publicField?.evidence_status === 'OFFICIAL_CONFLICTED' || prov.status === 'OFFICIAL_CONFLICTED' || prov.status === 'OFFICIAL_REVISION_AMBIGUOUS' || (Array.isArray(prov.conflictingValues) && prov.conflictingValues.length > 1)) {
    return { exists: true, conflicted: true, value: null, field, source, tier, conflictingValues: prov.conflictingValues || publicField?.values || null };
  }
  if (specs[field] !== undefined && specs[field] !== null && specs[field] !== '') {
    return { exists: true, conflicted: false, value: specs[field], field, source: source || 'Bestaande technische registratie', tier };
  }
  for (const alias of FUEL_ALIASES[field] || []) {
    const aliasPublic = baseline.publicEvidenceFields?.[alias];
    if (aliasPublic?.evidence_status === 'OFFICIAL_CONFLICTED') {
      return { exists: true, conflicted: true, value: null, field: alias, source, tier, conflictingValues: aliasPublic.values || null };
    }
    if (specs[alias] !== undefined && specs[alias] !== null && specs[alias] !== '') {
      let value = specs[alias];
      if ((alias === 'fuel_tank_l' || alias === 'oil_tank_l') && Number.isFinite(Number(value))) value = Number(value) * 1000;
      return { exists: true, conflicted: false, value, field: alias, source: baseline.fieldProvenance?.[alias]?.source || 'Bestaande technische registratie', tier, converted_from: alias };
    }
  }
  if (publicField?.single_value_eligible && publicField.value != null && publicField.value !== '') {
    return { exists: true, conflicted: false, value: publicField.value, field, source: source || 'Bestaande openbare bron', tier };
  }
  return { exists: false, conflicted: false, value: null, field, source: null, tier: null };
}

function existingDriveSource(baseline) {
  const ps = baseline.driveClassification?.power_source;
  if (ps === 'PETROL') return 'PETROL';
  if (ps === 'BATTERY') return 'BATTERY';
  if (ps === 'ELECTRIC_CORDED' || ps === 'MAINS_ELECTRIC' || ps === 'ELECTRIC') return 'MAINS_ELECTRIC';
  return null;
}

function linkStatusForDoc(doc, page) {
  const fromPage = (page.links || []).find((l) => l.document_id === doc.document_id)?.link_status;
  return fromPage || registry.documents?.[doc.document_id]?.link_check?.status || 'UNKNOWN';
}

const LANGUAGE_LABELS = { nl: 'Nederlands', de: 'Deutsch', en: 'English', fr: 'Français', it: 'Italiano', es: 'Español' };

function recordSort(a, b) {
  const la = LANGUAGE_ORDER[a.doc.language] ?? 9;
  const lb = LANGUAGE_ORDER[b.doc.language] ?? 9;
  const oka = linkStatusForDoc(a.doc, a.page) === 'OK' ? 0 : 1;
  const okb = linkStatusForDoc(b.doc, b.page) === 'OK' ? 0 : 1;
  if (oka !== okb) return oka - okb;
  if (la !== lb) return la - lb;
  return String(b.doc.date || '').localeCompare(String(a.doc.date || ''));
}

function fieldEvidence(rec, ev, field, extra = {}) {
  const doc = rec.doc;
  const linkStatus = rec.linkStatus || linkStatusForDoc(doc, rec.page || {});
  return {
    value: ev.value,
    unit: ev.unit || null,
    document_id: doc.document_id,
    document_title: doc.title,
    document_language: doc.language,
    document_language_label: LANGUAGE_LABELS[doc.language] || doc.language,
    document_date: doc.date || null,
    document_revision: doc.document_revision || null,
    revision_status: doc.document_revision ? 'STATED_IN_PDF' : 'NOT_STATED_IN_PDF',
    pdf_page: ev.pdf_page,
    pdf_pages: ev.pdf_pages || [ev.pdf_page],
    section_language: ev.section_language || null,
    label: ev.label || field,
    raw_value: ev.raw_value || null,
    evidence_type: 'OFFICIAL_STIHL_MANUAL',
    extraction_status: 'EXTRACTED_WITH_PAGE_EVIDENCE',
    extraction_method: ev.extraction_method || 'PDF_TEXT_MODEL_SCOPED',
    document_url: doc.url,
    link_status: linkStatus,
    ...extra
  };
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
  schema: 'official-stihl-manual-enrichment-v2',
  generated_at: new Date().toISOString(),
  evidence_type: 'OFFICIAL_STIHL_MANUAL',
  source_policy: 'Alleen waarden met expliciet model-/uitvoeringsbewijs en paginanummer uit een officiële STIHL-handleiding. Bestaande waarden worden alleen overschreven bij een bewezen correctie; overige conflicten blijven open met reden.',
  models: {}
};
const report = {
  schema: 'official-stihl-manual-extraction-report-v2',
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
  conflicts_by_reason: {},
  resolved_conflicts_total: 0,
  resolved_by_status: {},
  resolved_by_field: {},
  corrections_total: 0,
  corrections_by_field: {},
  phase1_reference: {
    old_conflicts_total: oldConflicts.length,
    old_conflicts_by_field: {},
    old_core_missing_after: oldReport.priority_progress?.existing_core_fields?.after_missing ?? null,
    old_complete_core_after: oldReport.priority_progress?.models_complete_core_after ?? null,
    old_models: Object.keys(oldEnrichment.models || {}).length
  },
  phase1_conflicts_resolved_total: 0,
  phase1_conflicts_remaining_total: 0,
  corroborations_total: 0,
  corroborations_by_field: {},
  drive_source_summary: { existing_unknown_before: 0, manual_added: 0, corroborated_existing: 0, conflicts: 0 },
  drive_mechanism_summary: { added: 0, models_with_existing_missing_before: 0, conflicts: 0 },
  needs_evidence_models: 0,
  needs_evidence_by_field: {},
  link_availability: {},
  document_revision: { stated: 0, not_stated: 0 },
  priority_progress: {},
  legacy_phase1_page_progress: {},
  models_enriched: 0,
  models_with_conflicts: 0,
  models_with_corrections: 0,
  models_with_resolved_conflicts: 0,
  models_with_remaining_needs_evidence: 0,
  withheld_ambiguous_observations: [],
  warnings: []
};
for (const item of oldConflicts) {
  report.phase1_reference.old_conflicts_by_field[item.field] = (report.phase1_reference.old_conflicts_by_field[item.field] || 0) + 1;
}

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

const obsCache = new Map();

for (const [slug, page] of Object.entries(registry.model_pages || {})) {
  const model = modelBySlug.get(slug);
  if (!model) continue;
  const baseline = baselineBySlug.get(slug);
  const records = (modelsWithExtraction.get(slug) || [])
    .map((r) => ({ ...r, page, linkStatus: linkStatusForDoc(r.doc, page) }))
    .sort(recordSort);
  const preferredRecord = records[0] || null;
  const entry = {
    canonical_model_slug: slug,
    canonical_model_id: model.id || page.canonical_model_id || null,
    canonical_model_name: model.model_name || page.canonical_model_name,
    category_slug: page.category_slug || model.category_slug || null,
    page_url: page.page_url || null,
    source_documents: [],
    fields: {},
    corrections: {},
    conflicts: [],
    resolved_conflicts: [],
    corroborations: [],
    needs_evidence: [],
    withheld_fields: [],
    extraction_status: 'NEEDS_EVIDENCE',
    extraction_note: null
  };

  for (const rec of records) {
    const doc = rec.doc;
    entry.source_documents.push({
      document_id: doc.document_id,
      title: doc.title,
      language: doc.language,
      language_label: LANGUAGE_LABELS[doc.language] || doc.language,
      date: doc.date || null,
      document_revision: doc.document_revision || null,
      revision_status: doc.document_revision ? 'STATED_IN_PDF' : 'NOT_STATED_IN_PDF',
      url: doc.url,
      link_status: rec.linkStatus,
      pages: doc.pages || 0
    });
  }

  // Group all observations over all linked documents per field.
  const obsByField = new Map();
  const withheldForModel = [];
  for (const rec of records) {
    const extraction = rec.modelEntry?.extraction;
    const fields = extraction?.fields || {};
    for (const [field, ev] of Object.entries(fields)) {
      if (!ALL_PUBLIC_FIELDS.includes(field)) continue;
      if (ev == null || ev.value === undefined || ev.value === null || ev.value === '') continue;
      if (!isAllowedFieldValue(field, ev.value)) {
        report.warnings.push(`Ongeldige waarde genegeerd: ${slug}.${field}=${JSON.stringify(ev.value)} (${rec.doc.document_id})`);
        continue;
      }
      const withheldDef = WITHHELD_AMBIGUOUS_OBSERVATIONS[`${slug}:${field}`];
      if (withheldDef) {
        withheldForModel.push({
          field,
          candidate_values: withheldDef.candidate_values,
          value_from_extractor: ev.value,
          document_id: rec.doc.document_id,
          pdf_page: ev.pdf_page,
          language: ev.section_language || rec.doc.language,
          raw_value: String(ev.raw_value || '').slice(0, 240),
          reason_code: withheldDef.reason_code,
          reason: withheldDef.reason
        });
        continue;
      }
      let valueDisplay = ev.value;
      if (field === 'spark_plug') valueDisplay = cleanSparkPlugValue(ev.raw_value || ev.value);
      const normKey = normalizeForCompare(field, valueDisplay);
      if (!obsByField.has(field)) obsByField.set(field, new Map());
      const groups = obsByField.get(field);
      if (!groups.has(normKey)) groups.set(normKey, { normKey, records: [], valueDisplay });
      else if (recordSort(rec, groups.get(normKey).records[0].rec) < 0) groups.get(normKey).valueDisplay = valueDisplay;
      groups.get(normKey).records.push({ rec, ev, value: valueDisplay });
    }
  }
  obsCache.set(slug, obsByField);
  for (const withheld of withheldForModel) {
    entry.withheld_fields.push({
      field: withheld.field,
      reason_code: withheld.reason_code,
      reason: withheld.reason,
      candidate_values: withheld.candidate_values,
      document_id: withheld.document_id,
      pdf_page: withheld.pdf_page
    });
    if (!entry.needs_evidence.includes(withheld.field)) entry.needs_evidence.push(withheld.field);
    report.withheld_ambiguous_observations.push({ slug, ...withheld });
  }

  const resolvedKeys = new Set();
  const remainingKeys = new Set();

  const pushResolved = (field, payload) => {
    const key = `${slug}:${field}`;
    const item = {
      field,
      in_phase1: oldConflictKeys.has(key),
      phase1_conflict: oldConflictKeys.has(key) ? oldConflicts.find((c) => `${c.slug}:${c.field}` === key)?.conflict || null : null,
      ...payload
    };
    if (oldConflictKeys.has(key)) item.status = item.resolution_status;
    entry.resolved_conflicts.push(item);
    if (resolvedKeys.has(key)) {
      entry.resolved_conflicts[entry.resolved_conflicts.length - 1] = item;
      return;
    }
    resolvedKeys.add(key);
  };
  const pushRemaining = (field, payload) => {
    const key = `${slug}:${field}`;
    entry.conflicts.push({
      field,
      in_phase1: oldConflictKeys.has(key),
      resolution_status: 'REMAINING',
      status: 'CONFLICT_NOT_OVERWRITTEN',
      ...payload
    });
    remainingKeys.add(key);
  };

  const chooseBestRecord = (candidates) => [...candidates].sort((a, b) => recordSort(a.rec, b.rec))[0];

  for (const [field, groupMap] of obsByField.entries()) {
    const groups = [...groupMap.values()];
    const key = `${slug}:${field}`;
    let base = getBaselineForField(baseline, field);
    if (field === 'drive_source') {
      const existingDrive = existingDriveSource(baseline);
      if (existingDrive) base = { exists: true, conflicted: false, value: existingDrive, field: 'driveClassification.power_source', source: 'Bestaande aandrijvingsclassificatie', tier: baseline.fieldProvenance?.drive_source?.evidenceTier || null };
    }
    const singleGroup = groups.length === 1 ? groups[0] : null;

    // Proven correction overrides a conflicting/stale baseline with a different value.
    if (CORRECTIONS[key] && !base.conflicted && (!base.exists || !valuesEqual(field, singleGroup?.valueDisplay ?? groups[0].valueDisplay, base.value))) {
      const def = CORRECTIONS[key];
      const wantNorm = normalizeForCompare(field, def.value);
      const matching = groups.filter((g) => g.normKey === wantNorm).flatMap((g) => g.records);
      if (matching.length === 0) {
        report.warnings.push(`Correctie niet in extracties gevonden: ${key} (${def.value})`);
      } else {
        const preferred = def.preferredDocIds
          ? matching.find((r) => def.preferredDocIds.includes(r.rec.doc.document_id)) || chooseBestRecord(matching)
          : chooseBestRecord(matching);
        const evidence = fieldEvidence(preferred.rec, preferred.ev, field, {
          value: def.value,
          raw_value: preferred.ev.raw_value || preferred.value || String(def.value)
        });
        entry.corrections[field] = {
          ...evidence,
          correction_reason_code: def.reason_code,
          correction_reason: def.reason,
          previous_value: base.conflicted ? null : base.value,
          previous_source: base.source || null,
          previous_tier: base.tier || null,
          previous_conflicting_values: base.conflictingValues || null
        };
        const manualDisplay = groups.map((g) => String(g.valueDisplay)).join(' | ');
        pushResolved(field, {
          conflict_type: (base.conflicted || !base.exists) ? 'EXISTING_SOURCE_CONFLICT' : 'VALUE_MISMATCH',
          resolution_status: 'RESOLVED_CORRECTED',
          reason_code: def.reason_code,
          reason: def.reason,
          existing_value: base.conflicted ? null : base.value,
          existing_source: base.source || null,
          existing_tier: base.tier || null,
          existing_conflicting_values: base.conflictingValues || null,
          manual_value: manualDisplay,
          resolved_value: def.value,
          document_id: evidence.document_id,
          document_title: evidence.document_title,
          document_language: evidence.document_language,
          document_revision: evidence.document_revision,
          pdf_page: evidence.pdf_page,
          raw_value: evidence.raw_value,
          evidence: { value: def.value, unit: evidence.unit, document_id: evidence.document_id, pdf_page: evidence.pdf_page, raw_value: evidence.raw_value, link_status: evidence.link_status }
        });
        continue;
      }
    }

    // Observation conflict between official documents.
    if (groups.length > 1) {
      if (field === 'spark_plug' && base.exists && !base.conflicted) {
        const baseTokens = sparkTokens(base.value);
        const matches = baseTokens.length > 0 && groups.some((g) => {
          const t = sparkTokens(g.valueDisplay);
          return t.length > 0 && (t.some((x) => baseTokens.includes(x)) || baseTokens.some((x) => t.includes(x)));
        });
        if (matches) {
          const best = chooseBestRecord(groups.flatMap((g) => g.records));
          const allValues = groups.map((g) => String(g.valueDisplay));
          pushResolved(field, {
            conflict_type: 'APPROVED_PLUG_OPTIONS_ACROSS_EDITIONS',
            resolution_status: 'RESOLVED_APPROVED_OPTIONS',
            reason_code: 'EXISTING_VALUE_IS_APPROVED_PLUG_OPTION',
            reason: 'De bestaande bougie is een geldige goedgekeurde optie; de handleidingen noemen aanvullende of gewijzigde opties per editie/uitvoering.',
            existing_value: base.value,
            existing_source: base.source || null,
            manual_value: allValues.join(' | '),
            manual_values: allValues,
            resolved_value: base.value,
            document_id: best.rec.doc.document_id,
            document_title: best.rec.doc.title,
            document_language: best.rec.doc.language,
            pdf_page: best.ev.pdf_page,
            raw_value: String(best.ev.raw_value || best.value || '').slice(0, 240),
            evidence: { value: best.value, document_id: best.rec.doc.document_id, pdf_page: best.ev.pdf_page }
          });
          continue;
        }
      }
      const best = chooseBestRecord(groups.flatMap((g) => g.records));
      const allValues = groups.map((g) => String(g.valueDisplay));
      const defaultReason = FIELD_REASONS[field] || ['OFFICIAL_MANUAL_VALUES_DISAGREE', 'Officiële handleidingen noemen verschillende waarden; geen automatische keuze.'];
      const reasonCode = field === 'spark_plug' ? 'MULTIPLE_APPROVED_SPARK_PLUG_OPTIONS_UNRESOLVED' : defaultReason[0];
      const reason = field === 'spark_plug'
        ? 'Officiële handleidingen noemen verschillende bougie-optellingen of uitvoeringen; geen enkelvoudige waarde vastgesteld.'
        : defaultReason[1];
      pushRemaining(field, {
        conflict_type: base.conflicted ? 'EXISTING_SOURCE_AND_MANUAL_VALUES_DISAGREE' : 'MANUAL_OBSERVATION_CONFLICT',
        existing_value: base.conflicted ? null : base.value,
        existing_source: base.source || null,
        existing_tier: base.tier || null,
        existing_conflicting_values: base.conflictingValues || null,
        manual_value: allValues.join(' | '),
        manual_values: groups.map((g) => ({
          value: g.valueDisplay,
          observations: g.records.map((r) => ({ value: r.value, document_id: r.rec.doc.document_id, pdf_page: r.ev.pdf_page, language: r.ev.section_language || r.rec.doc.language }))
        })),
        unit: best.ev.unit || null,
        document_id: best.rec.doc.document_id,
        document_title: best.rec.doc.title,
        document_language: best.rec.doc.language,
        document_revision: best.rec.doc.document_revision || null,
        pdf_page: best.ev.pdf_page,
        raw_value: String(best.ev.raw_value || best.value || '').slice(0, 240),
        reason_code: reasonCode,
        reason
      });
      continue;
    }

    const group = singleGroup;
    const best = chooseBestRecord(group.records);
    const manualValue = group.valueDisplay;

    if (base.exists) {
      if (base.conflicted) {
        const defaultReason = FIELD_REASONS[field] || ['UNRESOLVED_EXISTING_CONFLICT', 'Bestaande bron is conflictueus en de handleiding geeft geen eenduidige oplossing.'];
        const revisionConflict = Boolean(CORRECTIONS[key]);
        pushRemaining(field, {
          conflict_type: 'EXISTING_SOURCE_CONFLICT',
          existing_value: null,
          existing_source: base.source || null,
          existing_tier: base.tier || null,
          existing_conflicting_values: base.conflictingValues || null,
          manual_value: manualValue,
          unit: best.ev.unit || null,
          document_id: best.rec.doc.document_id,
          document_title: best.rec.doc.title,
          document_language: best.rec.doc.language,
          document_revision: best.rec.doc.document_revision || null,
          pdf_page: best.ev.pdf_page,
          raw_value: String(best.ev.raw_value || best.value || '').slice(0, 240),
          reason_code: revisionConflict ? 'MULTIPLE_OFFICIAL_REVISIONS' : (field === 'spark_plug' ? 'MULTIPLE_APPROVED_SPARK_PLUG_OPTIONS_UNRESOLVED' : defaultReason[0]),
          reason: revisionConflict
            ? 'Bestaande bron bevat meerdere officiële generaties/revisies; de handleiding bevestigt één generatie, maar de generieke modelpagina houdt beide opties zonder keuze.'
            : (field === 'spark_plug' ? 'Bestaande bron was conflictueus en de handleidingen noemen verschillende goedgekeurde bougies; geen keuze gemaakt.' : defaultReason[1])
        });
        continue;
      }
      if (valuesEqual(field, manualValue, base.value)) {
        if (field === 'drive_source' && best.rec.linkStatus === 'OK') {
          entry.fields[field] = fieldEvidence(best.rec, best.ev, field, {
            value: manualValue,
            corroborates_existing_classification: true,
            existing_classification_value: base.value,
            corroboration_count: group.records.length
          });
        } else {
          entry.corroborations.push({
            field,
            existing_value: base.value,
            existing_field: base.field,
            manual_value: manualValue,
            unit: best.ev.unit || null,
            document_id: best.rec.doc.document_id,
            pdf_page: best.ev.pdf_page,
            reason_code: 'MANUAL_CORROBORATES_EXISTING',
            status: 'CORROBORATES_EXISTING'
          });
        }
        continue;
      }

      // Special proven non-correction resolutions (approved options or extractor mix-up).
      if (SPECIAL_RESOLUTIONS[key]) {
        const special = SPECIAL_RESOLUTIONS[key];
        const evidence = fieldEvidence(best.rec, best.ev, field, { value: manualValue });
        pushResolved(field, {
          conflict_type: 'VALUE_MISMATCH',
          resolution_status: special.status,
          reason_code: special.reason_code,
          reason: special.reason,
          existing_value: base.value,
          existing_source: base.source || null,
          existing_tier: base.tier || null,
          manual_value: manualValue,
          resolved_value: base.value,
          document_id: evidence.document_id,
          document_title: evidence.document_title,
          document_language: evidence.document_language,
          document_revision: evidence.document_revision,
          pdf_page: evidence.pdf_page,
          raw_value: evidence.raw_value,
          evidence: { value: manualValue, unit: evidence.unit, document_id: evidence.document_id, pdf_page: evidence.pdf_page, raw_value: evidence.raw_value }
        });
        continue;
      }

      if (field === 'spark_plug') {
        const baseTokens = sparkTokens(base.value);
        const docTokens = sparkTokens(manualValue);
        const match = baseTokens.length > 0 && docTokens.length > 0 && (docTokens.some((x) => baseTokens.includes(x)) || baseTokens.some((x) => docTokens.includes(x)));
        if (match) {
          pushResolved(field, {
            conflict_type: 'APPROVED_PLUG_OPTIONS',
            resolution_status: 'RESOLVED_APPROVED_OPTIONS',
            reason_code: 'EXISTING_VALUE_IS_APPROVED_PLUG_OPTION',
            reason: 'De bestaande bougie is een geldige goedgekeurde optie; de handleiding noemt aanvullende of anders geformuleerde goedgekeurde opties.',
            existing_value: base.value,
            existing_source: base.source || null,
            manual_value: manualValue,
            resolved_value: base.value,
            document_id: best.rec.doc.document_id,
            document_title: best.rec.doc.title,
            document_language: best.rec.doc.language,
            document_revision: best.rec.doc.document_revision || null,
            pdf_page: best.ev.pdf_page,
            raw_value: String(best.ev.raw_value || best.value || '').slice(0, 240),
            evidence: { value: manualValue, unit: best.ev.unit || null, document_id: best.rec.doc.document_id, pdf_page: best.ev.pdf_page }
          });
          continue;
        }
      }

      const defaultReason = FIELD_REASONS[field] || ['UNRESOLVED_CONFLICT', 'Waarde wijkt af van bestaande bron; niet automatisch overschreven.'];
      pushRemaining(field, {
        conflict_type: 'VALUE_MISMATCH',
        existing_value: base.value,
        existing_source: base.source || null,
        existing_tier: base.tier || null,
        manual_value: manualValue,
        unit: best.ev.unit || null,
        document_id: best.rec.doc.document_id,
        document_title: best.rec.doc.title,
        document_language: best.rec.doc.language,
        document_revision: best.rec.doc.document_revision || null,
        pdf_page: best.ev.pdf_page,
        raw_value: String(best.ev.raw_value || best.value || '').slice(0, 240),
        reason_code: field === 'spark_plug' ? 'OFFICIAL_SOURCES_DISAGREE_ON_SPARK_PLUG' : defaultReason[0],
        reason: field === 'spark_plug' ? 'Bestaande bron en officiële handleiding noemen verschillende bougies zonder gedeelde goedgekeurde optie; geen overschrijving.' : defaultReason[1]
      });
      continue;
    }

    if (best.rec.linkStatus !== 'OK') {
      entry.needs_evidence.push(`${field} (link niet geverifieerd)`);
      continue;
    }
    entry.fields[field] = fieldEvidence(best.rec, best.ev, field, {
      value: manualValue,
      corroboration_count: group.records.length,
      corroborating_documents: [...new Set(group.records.map((r) => r.rec.doc.document_id))]
    });
  }

  // Fill needs-evidence from the extractor's own missing-field list.
  const primaryExtraction = preferredRecord?.modelEntry?.extraction || null;
  for (const missingField of primaryExtraction?.needs_evidence || []) {
    const base = getBaselineForField(baseline, missingField);
    if (!base.exists && !entry.fields[missingField] && !entry.corrections[missingField] && !entry.needs_evidence.includes(missingField)) {
      entry.needs_evidence.push(missingField);
    }
  }

  if (!preferredRecord) {
    entry.extraction_status = 'NEEDS_EVIDENCE';
    entry.extraction_note = 'Geen extractieresultaat beschikbaar voor een gekoppeld document.';
    entry.needs_evidence = ALL_PUBLIC_FIELDS.filter((field) => !getBaselineForField(baseline, field).exists);
  } else if (!primaryExtraction) {
    entry.extraction_status = 'NEEDS_EVIDENCE';
    entry.extraction_note = preferredRecord.modelEntry?.model_error || 'Geen modelresultaat in extractie.';
    entry.needs_evidence = ALL_PUBLIC_FIELDS.filter((field) => !getBaselineForField(baseline, field).exists);
  } else {
    if (Object.keys(entry.fields).length > 0) {
      entry.extraction_status = entry.needs_evidence.length > 0 ? 'PARTIAL' : 'ENRICHED';
    } else if (entry.conflicts.length > 0) {
      entry.extraction_status = 'CONFLICT_ONLY';
    } else if (Object.keys(entry.corrections).length > 0 || entry.resolved_conflicts.length > 0) {
      entry.extraction_status = 'ENRICHED';
    } else {
      entry.extraction_status = 'NEEDS_EVIDENCE';
    }
    entry.extraction_note = primaryExtraction.extraction_note || null;
    entry.extractor_status = primaryExtraction.extraction_status || null;
    entry.extracted_language = preferredRecord.doc.language;
    entry.extracted_document_id = preferredRecord.doc.document_id;
    entry.pdf_pages = preferredRecord.doc.pages || 0;
    entry.section_pages = primaryExtraction.section_pages || [];
  }

  enrichment.models[slug] = entry;
}

// Phase-1 conflict traceability: every unresolved old conflict is mapped to a
// remaining conflict; old conflicts that no longer reproduce are resolved here.
for (const old of oldConflicts) {
  const key = `${old.slug}:${old.field}`;
  const entry = enrichment.models[old.slug];
  if (!entry) continue;
  const inRemaining = entry.conflicts.some((c) => c.field === old.field);
  const inResolved = entry.resolved_conflicts.some((r) => r.field === old.field);
  if (inRemaining || inResolved) continue;
  const baseline = baselineBySlug.get(old.slug);
  const base = baseline ? getBaselineForField(baseline, old.field) : { exists: false, value: null };
  const groups = obsCache.get(old.slug)?.get(old.field) || new Map();
  const groupList = [...groups.values()];
  const currentCorroborated = entry.corroborations.some((c) => c.field === old.field)
    || Boolean(entry.fields[old.field]?.corroborates_existing_classification);
  const equalNow = groupList.length === 1 && base.exists && !base.conflicted && valuesEqual(old.field, groupList[0].valueDisplay, base.value);
  const status = currentCorroborated || equalNow ? 'RESOLVED_V2_CORROBORATED' : 'RESOLVED_V2_EXTRACTION_CORRECTION';
  const best = groupList.length === 1 ? [...groupList[0].records].sort((a, b) => recordSort(a.rec, b.rec))[0] : null;
  entry.resolved_conflicts.push({
    field: old.field,
    in_phase1: true,
    phase1_conflict: old.conflict,
    conflict_type: old.conflict.conflict_type || 'VALUE_MISMATCH',
    resolution_status: status,
    reason_code: status === 'RESOLVED_V2_CORROBORATED' ? 'V2_EXTRACTION_CORROBORATES_EXISTING' : 'V1_EXTRACTION_CONFLICT_NO_LONGER_REPRODUCED',
    reason: status === 'RESOLVED_V2_CORROBORATED'
      ? 'De vernieuwde v2-extractie bevestigt de bestaande waarde; het fase-1 conflict is daarmee opgelost.'
      : 'De vernieuwde v2-extractie reproduceert dit fase-1 conflict niet meer; de fase-1 extractie was onjuist of niet-modelgebonden.',
    existing_value: old.conflict.existing_value ?? (base.conflicted ? null : base.value ?? null),
    existing_source: base.source || old.conflict.existing_source || null,
    manual_value: old.conflict.manual_value ?? (groupList[0]?.valueDisplay ?? null),
    resolved_value: base.conflicted ? null : base.value ?? null,
    document_id: best?.rec.doc.document_id || old.conflict.document_id || null,
    document_title: best?.rec.doc.title || old.conflict.document_title || null,
    document_language: best?.rec.doc.language || old.conflict.document_language || null,
    document_revision: best?.rec.doc.document_revision || old.conflict.document_revision || null,
    pdf_page: best?.ev.pdf_page || old.conflict.pdf_page || null,
    raw_value: best ? String(best.ev.raw_value || best.value || '').slice(0, 240) : old.conflict.raw_value || null,
    status
  });
}

// Aggregate report and compact browser payload.
const compactModels = {};
for (const [slug, entry] of Object.entries(enrichment.models)) {
  report.model_status[entry.extraction_status] = (report.model_status[entry.extraction_status] || 0) + 1;
  for (const [field, evidence] of Object.entries(entry.fields)) {
    report.fields_added_total += 1;
    report.fields_added_by_field[field] = (report.fields_added_by_field[field] || 0) + 1;
    if (EXISTING_CORE_FIELDS.includes(field)) report.resolved_existing_missing_total += 1;
    if (NEW_TECHNICAL_FIELDS.includes(field)) report.resolved_new_missing_total += 1;
  }
  for (const [field, correction] of Object.entries(entry.corrections)) {
    report.corrections_total += 1;
    report.corrections_by_field[field] = (report.corrections_by_field[field] || 0) + 1;
  }
  for (const conflict of entry.conflicts) {
    report.conflicts_total += 1;
    report.conflicts_by_field[conflict.field] = (report.conflicts_by_field[conflict.field] || 0) + 1;
    report.conflicts_by_reason[conflict.reason_code] = (report.conflicts_by_reason[conflict.reason_code] || 0) + 1;
    if (conflict.in_phase1) report.phase1_conflicts_remaining_total += 1;
    if (conflict.field === 'drive_source') report.drive_source_summary.conflicts += 1;
    if (conflict.field === 'drive_mechanism') report.drive_mechanism_summary.conflicts += 1;
  }
  for (const resolved of entry.resolved_conflicts) {
    report.resolved_conflicts_total += 1;
    report.resolved_by_status[resolved.resolution_status] = (report.resolved_by_status[resolved.resolution_status] || 0) + 1;
    report.resolved_by_field[resolved.field] = (report.resolved_by_field[resolved.field] || 0) + 1;
    if (resolved.in_phase1) report.phase1_conflicts_resolved_total += 1;
  }
  report.corroborations_total += entry.corroborations.length;
  for (const c of entry.corroborations) {
    report.corroborations_by_field[c.field] = (report.corroborations_by_field[c.field] || 0) + 1;
    if (c.field === 'drive_source') report.drive_source_summary.corroborated_existing += 1;
  }
  if (entry.fields.drive_source) {
    if (entry.fields.drive_source.corroborates_existing_classification) report.drive_source_summary.corroborated_existing += 1;
    else report.drive_source_summary.manual_added += 1;
  }
  if (entry.fields.drive_mechanism) report.drive_mechanism_summary.added += 1;
  if (entry.conflicts.length > 0) report.models_with_conflicts += 1;
  if (Object.keys(entry.corrections).length > 0) report.models_with_corrections += 1;
  if (entry.resolved_conflicts.length > 0) report.models_with_resolved_conflicts += 1;
  if (Object.keys(entry.fields).length > 0) report.models_enriched += 1;
  if (entry.needs_evidence.length > 0) {
    report.models_with_remaining_needs_evidence += 1;
    report.needs_evidence_models += 1;
    for (const field of entry.needs_evidence) {
      const cleanField = String(field).split(' ')[0];
      report.needs_evidence_by_field[cleanField] = (report.needs_evidence_by_field[cleanField] || 0) + 1;
    }
  }

  compactModels[slug] = {
    canonical_model_slug: entry.canonical_model_slug,
    canonical_model_id: entry.canonical_model_id,
    canonical_model_name: entry.canonical_model_name,
    category_slug: entry.category_slug,
    page_url: entry.page_url,
    extraction_status: entry.extraction_status,
    source_documents: entry.source_documents,
    fields: entry.fields,
    corrections: entry.corrections,
    conflicts: entry.conflicts.map((c) => ({
      field: c.field,
      conflict_type: c.conflict_type,
      existing_value: c.existing_value,
      manual_value: c.manual_value,
      unit: c.unit || null,
      pdf_page: c.pdf_page,
      reason_code: c.reason_code,
      reason: c.reason,
      in_phase1: Boolean(c.in_phase1),
      status: c.status
    })),
    resolved_conflicts: entry.resolved_conflicts.map((r) => ({
      field: r.field,
      conflict_type: r.conflict_type,
      resolution_status: r.resolution_status,
      reason_code: r.reason_code,
      reason: r.reason,
      existing_value: r.existing_value,
      manual_value: r.manual_value,
      resolved_value: r.resolved_value,
      document_id: r.document_id,
      pdf_page: r.pdf_page,
      in_phase1: Boolean(r.in_phase1),
      status: r.resolution_status
    })),
    corroborations: entry.corroborations,
    needs_evidence: entry.needs_evidence,
    withheld_fields: entry.withheld_fields || []
  };
}

// Link availability on existing linked model pages (verified OK links only).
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

function computeProgress(slugs) {
  const progress = {
    existing_core_fields: { before_missing: 0, after_missing: 0, resolved: 0 },
    new_technical_fields: { before_missing: 0, after_missing: 0, resolved: 0 },
    all_fields: { before_missing: 0, after_missing: 0, resolved: 0 },
    by_field: {},
    models_complete_core_before: 0,
    models_complete_core_after: 0
  };
  for (const slug of slugs) {
    const baseline = baselineBySlug.get(slug);
    const entry = enrichment.models[slug];
    if (!baseline || !entry) continue;
    let coreMissingBefore = 0;
    let coreMissingAfter = 0;
    for (const field of EXISTING_CORE_FIELDS) {
      const base = getBaselineForField(baseline, field);
      const existsBefore = base.exists && !base.conflicted;
      const existsAfter = existsBefore || Boolean(entry.fields?.[field]) || Boolean(entry.corrections?.[field]);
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
      const existsAfter = existsBefore || Boolean(entry.fields?.[field]) || Boolean(entry.corrections?.[field]);
      if (!progress.by_field[field]) progress.by_field[field] = { category: 'new', before_missing: 0, after_missing: 0, resolved: 0 };
      if (!existsBefore) { progress.new_technical_fields.before_missing += 1; progress.all_fields.before_missing += 1; progress.by_field[field].before_missing += 1; }
      if (!existsAfter) { progress.new_technical_fields.after_missing += 1; progress.all_fields.after_missing += 1; progress.by_field[field].after_missing += 1; }
      if (!existsBefore && existsAfter) { progress.new_technical_fields.resolved += 1; progress.all_fields.resolved += 1; progress.by_field[field].resolved += 1; }
    }
  }
  return progress;
}

report.priority_progress = computeProgress(Object.keys(enrichment.models));
report.legacy_phase1_page_progress = {
  scope: 'phase1_237_pages',
  page_count: [...oldPhase1Slugs].filter((slug) => enrichment.models[slug]).length,
  ...computeProgress([...oldPhase1Slugs].filter((slug) => enrichment.models[slug]))
};
report.drive_source_summary.existing_unknown_before = [...baselineBySlug.values()].filter((b) => !existingDriveSource(b)).length;
report.drive_mechanism_summary.models_with_existing_missing_before = report.priority_progress.by_field.drive_mechanism?.before_missing || 0;
report.registry_links = linkAvailability;
report.unique_documents = registry.counts?.unique_documents || 0;
report.canonical_models_linked = registry.counts?.canonical_models_matched || 0;
report.unique_canonical_model_pages = Object.keys(registry.model_pages || {}).length;
report.registry_only_machines = registry.counts?.registry_only_machines || 0;

// Verify every phase-1 conflict is accounted for.
const unresolvedOld = oldConflicts.filter((old) => !enrichment.models[old.slug]?.resolved_conflicts?.some((r) => r.in_phase1 && r.field === old.field) && !enrichment.models[old.slug]?.conflicts?.some((c) => c.in_phase1 && c.field === old.field));
if (unresolvedOld.length > 0) {
  report.warnings.push(`Phase-1 conflicten niet toegewezen: ${unresolvedOld.map((o) => `${o.slug}:${o.field}`).join(', ')}`);
}

fs.writeFileSync(OUT_JSON, `${JSON.stringify(enrichment, null, 2)}\n`);
fs.writeFileSync(OUT_REPORT, `${JSON.stringify(report, null, 2)}\n`);

const compactEnrichment = {
  schema: enrichment.schema,
  generated_at: enrichment.generated_at,
  evidence_type: 'OFFICIAL_STIHL_MANUAL',
  models: compactModels
};
const js = `/**\n * Auto-generated official STIHL manual enrichment (browser-safe pure data).\n * Fase HANDLEIDINGEN-2. Generated by scripts/compile_official_manual_enrichment_v2.mjs\n */\nexport const OFFICIAL_MANUAL_ENRICHMENT = ${JSON.stringify(compactEnrichment)};\n\nexport default OFFICIAL_MANUAL_ENRICHMENT;\n`;
fs.writeFileSync(OUT_JS, js);

console.log(JSON.stringify({
  models: Object.keys(enrichment.models).length,
  models_enriched: report.models_enriched,
  model_status: report.model_status,
  fields_added_total: report.fields_added_total,
  fields_added_by_field: report.fields_added_by_field,
  withheld_ambiguous_observations_total: report.withheld_ambiguous_observations.length,
  corrections_total: report.corrections_total,
  corrections_by_field: report.corrections_by_field,
  conflicts_total: report.conflicts_total,
  conflicts_by_field: report.conflicts_by_field,
  conflicts_by_reason: report.conflicts_by_reason,
  resolved_conflicts_total: report.resolved_conflicts_total,
  resolved_by_status: report.resolved_by_status,
  resolved_by_field: report.resolved_by_field,
  phase1_reference: report.phase1_reference,
  phase1_conflicts_resolved_total: report.phase1_conflicts_resolved_total,
  phase1_conflicts_remaining_total: report.phase1_conflicts_remaining_total,
  corroborations_total: report.corroborations_total,
  drive_source_summary: report.drive_source_summary,
  drive_mechanism_summary: report.drive_mechanism_summary,
  priority_progress: {
    existing_core_fields: report.priority_progress.existing_core_fields,
    new_technical_fields: report.priority_progress.new_technical_fields,
    all_fields: report.priority_progress.all_fields,
    models_complete_core_before: report.priority_progress.models_complete_core_before,
    models_complete_core_after: report.priority_progress.models_complete_core_after
  },
  legacy_phase1_page_progress: {
    existing_core_fields: report.legacy_phase1_page_progress.existing_core_fields,
    new_technical_fields: report.legacy_phase1_page_progress.new_technical_fields,
    all_fields: report.legacy_phase1_page_progress.all_fields,
    models_complete_core_before: report.legacy_phase1_page_progress.models_complete_core_before,
    models_complete_core_after: report.legacy_phase1_page_progress.models_complete_core_after
  },
  link_availability: report.link_availability,
  warnings: report.warnings.slice(0, 15),
  warning_count: report.warnings.length
}, null, 2));
