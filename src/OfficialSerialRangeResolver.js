import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultRangesPath = path.resolve(__dirname, '..', 'data', 'official_serial_ranges.json');

let cachedRanges = null;
let cachedDocument = null;

function normalizeDocument(doc) {
  const ranges = Array.isArray(doc) ? doc : (Array.isArray(doc?.ranges) ? doc.ranges : []);
  return ranges
    .filter((range) => range && /^\d{9}$/.test(String(range.serial_start || '')) && /^\d{9}$/.test(String(range.serial_end || '')))
    .map((range) => ({
      ...range,
      serial_start: String(range.serial_start),
      serial_end: String(range.serial_end),
      serial_start_num: Number(range.serial_start_num ?? range.serial_start),
      serial_end_num: Number(range.serial_end_num ?? range.serial_end)
    }))
    .sort((a, b) => a.serial_start_num - b.serial_start_num || a.serial_end_num - b.serial_end_num);
}

function loadDefaultDocument() {
  if (cachedDocument !== null) return cachedDocument;
  try {
    if (fs.existsSync(defaultRangesPath)) {
      cachedDocument = JSON.parse(fs.readFileSync(defaultRangesPath, 'utf8'));
      return cachedDocument;
    }
  } catch (err) {
    console.error('Warning: could not load official_serial_ranges.json:', err.message);
  }
  cachedDocument = { ranges: [] };
  return cachedDocument;
}

function loadDefaultRanges() {
  if (cachedRanges !== null) return cachedRanges;
  cachedRanges = normalizeDocument(loadDefaultDocument());
  return cachedRanges;
}

export function toPublicSupportedRangeSummary(range) {
  if (!range) return null;
  const linked = Boolean(range.canonical_model_linked);
  return {
    rangeId: range.range_id || range.rangeId || null,
    officialModelName: range.official_model_name || range.officialModelName || null,
    officialBaseModel: range.official_base_model || range.officialBaseModel || null,
    variant: range.variant ?? null,
    variantUnconfirmed: Boolean(range.variant_unconfirmed ?? range.variantUnconfirmed),
    canonicalModelId: range.canonical_model_id || range.canonicalModelId || null,
    canonicalModelLinked: linked,
    canonicalModelName: range.canonical_model_name || range.canonicalModelName || null,
    category: range.category || null,
    materialNumber: range.material_number || range.materialNumber || null,
    serialStart: String(range.serial_start || range.serialStart || ''),
    serialEnd: String(range.serial_end || range.serialEnd || ''),
    serialCount: Number(range.serial_count ?? range.serialCount ?? 0),
    positiveControlPoints: Number(range.positive_control_points ?? range.positiveControlPoints ?? 0),
    boundaryMethod: range.boundary_method || range.boundaryMethod || null,
    evidenceDate: range.evidence_date || range.evidenceDate || null,
    evidenceStatus: range.evidence_status || range.evidenceStatus || 'SUPPORTED_SERIAL_RANGE',
    evidenceLevel: range.evidence_level || range.evidenceLevel || 'LEVEL_B_SUPPORTED_SERIAL_RANGE',
    source: range.source || null,
    sourceUrl: range.source_url || range.sourceUrl || null,
    individualOfficialVerification: false,
    suggestionOnly: true,
    conflictFlags: Array.isArray(range.conflict_flags) ? range.conflict_flags : []
  };
}

export class OfficialSerialRangeResolver {
  static loadRanges(database = null, options = {}) {
    if (Array.isArray(options?.officialSerialRanges)) return normalizeDocument(options.officialSerialRanges);
    if (Array.isArray(database?.official_serial_ranges) && database.official_serial_ranges.length > 0) {
      return normalizeDocument(database.official_serial_ranges);
    }
    return loadDefaultRanges();
  }

  /**
   * Resolves a serial number against Level-B supported STIHL serial ranges.
   * These ranges are suggestions only and never claim individual STIHL verification.
   */
  static resolve(serialInput, database = null, options = {}) {
    if (serialInput == null) return null;
    const serial = String(serialInput).trim();
    if (!/^\d{9}$/.test(serial)) return null;

    const ranges = this.loadRanges(database, options);
    if (!ranges.length) return null;

    const numeric = Number(serial);
    if (!Number.isSafeInteger(numeric)) return null;

    let lo = 0;
    let hi = ranges.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ranges[mid].serial_start_num <= numeric) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (idx < 0) return null;

    const candidates = [];
    for (let i = idx; i >= 0; i--) {
      const range = ranges[i];
      if (range.serial_end_num < numeric) {
        if (i < idx - 2) break;
        continue;
      }
      if (range.serial_start_num <= numeric && numeric <= range.serial_end_num) {
        candidates.push(range);
      }
    }
    if (candidates.length === 0) return null;

    if (candidates.length > 1) {
      const distinctModels = new Set(candidates.map((r) => r.official_model_name));
      if (distinctModels.size > 1) {
        return {
          match_type: 'AMBIGUOUS_SUPPORTED_RANGE',
          isAmbiguous: true,
          range_id: null,
          model_id: null,
          model_name: null,
          range_display_name: null,
          candidate_model_ids: [],
          range_evidence_class: 'OFFICIAL_API_RANGE_DERIVATION',
          range_semantic_level: 'SUPPORTED_MODEL_SERIES_RANGE_CONFLICT',
          confidence: 'LOW',
          confidence_reason: 'Meerdere onderbouwde reeksen overlappen; geen automatische modelsuggestie.',
          source_status: 'SUPPORTED_STIHL_SERIAL_RANGE_CONFLICTED',
          serial_start: Math.min(...candidates.map((r) => r.serial_start_num)),
          serial_end: Math.max(...candidates.map((r) => r.serial_end_num)),
          generation: 'Mogelijk meerdere onderbouwde modelreeksen',
          matchReason: 'Serienummer valt binnen overlappende onderbouwde reeksen. Controleer het typeplaatje.',
          rangeMatches: candidates.map((r) => toPublicSupportedRangeSummary(r)),
          individual_official_verification: false,
          suggestion_only: true,
          yearStart: null,
          yearEnd: null,
          yearRangeFormatted: null
        };
      }
    }

    const range = candidates[0];
    const linked = Boolean(range.canonical_model_linked && range.canonical_model_id);
    const publicSummary = toPublicSupportedRangeSummary(range);
    const controlCount = Number(range.positive_control_points || 0);

    const resolved = {
      match_type: 'UNIQUE_SUPPORTED_RANGE_MATCH',
      range_id: range.range_id,
      model_id: linked ? range.canonical_model_id : null,
      model_name: range.official_model_name,
      range_display_name: range.official_model_name,
      candidate_model_ids: linked ? [range.canonical_model_id] : [],
      canonical_model_id: range.canonical_model_id,
      canonical_model_linked: linked,
      canonical_model_name: range.canonical_model_name || null,
      official_model_name: range.official_model_name,
      official_base_model: range.official_base_model || range.official_model_name,
      variant: range.variant ?? null,
      variant_unconfirmed: Boolean(range.variant_unconfirmed),
      category: range.category || 'STIHL Machine',
      material_number: range.material_number || null,
      serial_start: range.serial_start,
      serial_end: range.serial_end,
      positive_control_points: controlCount,
      boundary_method: range.boundary_method || null,
      evidence_date: range.evidence_date || null,
      source: range.source || null,
      source_url: range.source_url || null,
      evidence_status: range.evidence_status || 'SUPPORTED_SERIAL_RANGE',
      evidence_level: range.evidence_level || 'LEVEL_B_SUPPORTED_SERIAL_RANGE',
      range_evidence_class: 'OFFICIAL_API_RANGE_DERIVATION',
      range_semantic_level: 'SUPPORTED_MODEL_SERIES_RANGE',
      source_status: 'SUPPORTED_STIHL_SERIAL_RANGE',
      confidence: 'MEDIUM',
      confidence_reason: `Onderbouwde reeks met ${controlCount} positieve officiële controlepunten. Dit is een modelsuggestie op reeksniveau en geen individuele STIHL-verificatie van dit serienummer.`,
      generation: 'Onderbouwde serienummerreeks (officiële controlepunten)',
      yearStart: null,
      yearEnd: null,
      yearRangeFormatted: null,
      matchReason: 'Serienummer valt binnen een onderbouwde STIHL-serienummerreeks. Dit is een modelsuggestie op basis van officiële controlepunten en geen individuele STIHL-verificatie.',
      seriesSummary: 'Onderbouwde reeksmatch. Exacte uitvoering en bouwjaar zijn niet afgeleid uit de reeks; controleer het typeplaatje en bevestig het voorgestelde model.',
      individual_official_verification: false,
      suggestion_only: true,
      conflict_flags: Array.isArray(range.conflict_flags) ? range.conflict_flags : [],
      rangeMatches: [publicSummary],
      supportedRange: publicSummary
    };
    return resolved;
  }

  static getDocumentStatistics() {
    const doc = loadDefaultDocument();
    return {
      statistics: doc.statistics || null,
      conflicts: doc.conflicts || [],
      schema_version: doc.schema_version || null,
      evidence_date: doc.evidence_date || null
    };
  }
}
