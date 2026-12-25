/**
 * MachineDossierManager.js
 * Browser-safe and Node.js-compatible manager for STIHL Machine Dossiers (Phase 38A & 38B).
 * Provides versioned localStorage management, transactional V1->V2 migration,
 * structured maintenance timeline, user-defined reminders, calendar (.ics) export,
 * atomic JSON backup import/export, and privacy-isolated evidence hydration.
 */

import { resolvePlantRecord } from '../plantResolver.js';

export const DOSSIER_STORAGE_KEY_V1 = 'stihl_machine_dossiers_v1';
export const DOSSIER_STORAGE_KEY_V2 = 'stihl_machine_dossiers_v2';
export const DOSSIER_STORAGE_KEY = DOSSIER_STORAGE_KEY_V2;

export const DOSSIER_SCHEMA_VERSION_V1 = 1;
export const DOSSIER_SCHEMA_VERSION_V2 = 2;
export const DOSSIER_SCHEMA_VERSION = DOSSIER_SCHEMA_VERSION_V2;

export const BACKUP_FORMAT_IDENTIFIER = 'stihldecoder-machine-backup';
export const BACKUP_FORMAT_VERSION = 1;

export const SOON_WINDOW_DAYS = 30;

// Maximum input and storage limits
export const MAX_BACKUP_BYTES = 1024 * 1024; // 1 MB
export const MAX_DOSSIERS = 100;
export const MAX_EVENTS_PER_DOSSIER = 100;
export const MAX_REMINDERS_PER_DOSSIER = 50;
export const MAX_REPAIRS_PER_DOSSIER = 50;
export const MAX_DOCUMENTS_PER_DOSSIER = 10;
export const MAX_NICKNAME_LENGTH = 50;
export const MAX_LABEL_LENGTH = 100;
export const MAX_NOTE_LENGTH = 500;

export const MIN_CALENDAR_YEAR = 1900;

export const USAGE_INTENSITIES = Object.freeze({
  HOBBY: 'HOBBY',
  REGULAR: 'REGULAR',
  PRO: 'PRO'
});

export const REPAIR_RECORD_STATUSES = Object.freeze({
  OPEN: 'OPEN',
  IN_PROGRESS: 'IN_PROGRESS',
  RESOLVED: 'RESOLVED',
  UNRESOLVED: 'UNRESOLVED'
});

export const BUILD_YEAR_SOURCES = Object.freeze({
  OWNER_DECLARED: 'OWNER_DECLARED',
  OFFICIAL_VERIFIED: 'OFFICIAL_VERIFIED',
  DERIVED_ESTIMATE: 'DERIVED_ESTIMATE',
  MODEL_PRODUCTION_PERIOD: 'MODEL_PRODUCTION_PERIOD'
});

export const IDENTITY_STATUSES = Object.freeze({
  EXACT_MODEL_IDENTIFIED: 'EXACT_MODEL_IDENTIFIED',
  USER_CONFIRMED_MODEL: 'USER_CONFIRMED_MODEL',
  MODEL_CONFIRMED: 'MODEL_CONFIRMED',
  VARIANT_UNCONFIRMED: 'VARIANT_UNCONFIRMED',
  PROBABLE_MODEL_SERIES: 'PROBABLE_MODEL_SERIES',
  USER_REPORTED_UNVERIFIED_MODEL: 'USER_REPORTED_UNVERIFIED_MODEL'
});

export const SERIAL_VERIFICATION_STATUSES = Object.freeze({
  SERIAL_OFFICIALLY_VERIFIED: 'SERIAL_OFFICIALLY_VERIFIED',
  SERIAL_UNVERIFIED: 'SERIAL_UNVERIFIED'
});

export const DOSSIER_SAVEABLE_IDENTITY_STATUSES = Object.freeze([
  IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED,
  IDENTITY_STATUSES.USER_CONFIRMED_MODEL,
  IDENTITY_STATUSES.MODEL_CONFIRMED,
  IDENTITY_STATUSES.VARIANT_UNCONFIRMED
]);

export const IDENTITY_SOURCES = Object.freeze({
  EXACT_CANONICAL_DECODE: 'EXACT_CANONICAL_DECODE',
  SERIAL_DECODE: 'SERIAL_DECODE',
  SERIAL_DECODE_ASSIST_CONFIRMED: 'SERIAL_DECODE_ASSIST_CONFIRMED',
  USER_CONFIRMED: 'USER_CONFIRMED',
  MODEL_PAGE_SELECTION: 'MODEL_PAGE_SELECTION',
  MANUAL_ENTRY: 'MANUAL_ENTRY'
});

export const MAINTENANCE_EVENT_TYPES = Object.freeze({
  GENERAL_SERVICE: 'GENERAL_SERVICE',
  SPARK_PLUG: 'SPARK_PLUG',
  AIR_FILTER: 'AIR_FILTER',
  FUEL_FILTER: 'FUEL_FILTER',
  CHAIN: 'CHAIN',
  BAR: 'BAR',
  CARBURETOR: 'CARBURETOR',
  FUEL_SYSTEM: 'FUEL_SYSTEM',
  STARTER: 'STARTER',
  CLUTCH: 'CLUTCH',
  CUTTING_ATTACHMENT: 'CUTTING_ATTACHMENT',
  OTHER: 'OTHER'
});

export const REMINDER_STATES = Object.freeze({
  GEPLAND: 'GEPLAND',
  VANDAAG: 'VANDAAG',
  VERLOPEN: 'VERLOPEN',
  AFGEROND: 'AFGEROND'
});

export function normalizeCostEur(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const num = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(num) || num < 0 || num > 100000) return null;
  return Number(num.toFixed(2));
}

export function normalizeOperatingHours(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const num = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(num) || num < 0 || num > 100000) return null;
  return Number(num.toFixed(1));
}

export function normalizeUsageIntensity(value) {
  const s = String(value || '').trim().toUpperCase();
  if (s === USAGE_INTENSITIES.HOBBY || s === USAGE_INTENSITIES.REGULAR || s === USAGE_INTENSITIES.PRO) {
    return s;
  }
  return null;
}

export function sanitizePartsReplacedList(parts) {
  if (!Array.isArray(parts)) return [];
  const out = [];
  for (const item of parts.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const pn = String(item.part_number || item.partNumber || '').trim().slice(0, 24);
    const name = String(item.part_name || item.partName || '').trim().slice(0, 100);
    if (!pn && !name) continue;
    out.push({
      part_number: pn || null,
      part_name: name || pn
    });
  }
  return out;
}

export function sanitizeDocumentsList(docs) {
  if (!Array.isArray(docs)) return [];
  const allowedTypes = new Set(['MANUAL', 'PURCHASE_PROOF', 'INVOICE', 'OTHER']);
  return docs.slice(0, MAX_DOCUMENTS_PER_DOSSIER)
    .filter((d) => d && typeof d === 'object' && String(d.title || '').trim())
    .map((d) => ({
      id: d.id ? String(d.id).slice(0, 48) : ('doc_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7)),
      title: String(d.title || '').trim().slice(0, 120),
      doc_type: allowedTypes.has(String(d.doc_type || '').toUpperCase()) ? String(d.doc_type).toUpperCase() : 'OTHER',
      date: typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date.trim()) ? d.date.trim() : null,
      url_or_note: d.url_or_note ? String(d.url_or_note).trim().slice(0, 300) : null,
      source: d.source ? String(d.source).trim().slice(0, 40) : 'USER_PROVIDED'
    }));
}

export function sanitizePurchaseProofRecord(proof) {
  if (!proof || typeof proof !== 'object') return null;
  const extractedDate = typeof proof.extracted_purchase_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(proof.extracted_purchase_date.trim())
    ? proof.extracted_purchase_date.trim()
    : null;
  return {
    proof_id: proof.proof_id ? String(proof.proof_id).slice(0, 48) : ('proof_' + Date.now().toString(36)),
    extracted_model: proof.extracted_model ? String(proof.extracted_model).trim().slice(0, 80) : null,
    extracted_serial_masked: proof.extracted_serial_masked ? String(proof.extracted_serial_masked).trim().slice(0, 30) : null,
    extracted_purchase_date: extractedDate,
    extracted_purchase_year: normalizeCalendarYear(proof.extracted_purchase_year ?? (extractedDate ? extractedDate.slice(0, 4) : null)),
    masked_summary: proof.masked_summary ? String(proof.masked_summary).trim().slice(0, 260) : null,
    confirmation_status: proof.confirmation_status === 'USER_CONFIRMED' ? 'USER_CONFIRMED' : 'PENDING',
    central_db_permission: Boolean(proof.central_db_permission),
    // Aankoopbewijs verhoogt NOOIT de officiële STIHL-serienummerstatus.
    official_serial_verified: false,
    recorded_at: proof.recorded_at || new Date().toISOString()
  };
}

export function sanitizeRepairRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const statusRaw = String(raw.status || REPAIR_RECORD_STATUSES.OPEN).trim().toUpperCase();
  const status = REPAIR_RECORD_STATUSES[statusRaw] || REPAIR_RECORD_STATUSES.OPEN;
  const cleanText = (val, maxLen) => (val ? String(val).trim().slice(0, maxLen) : null);
  const cleanStrArr = (arr, maxItems = 8, maxLen = 180) =>
    Array.isArray(arr) ? arr.slice(0, maxItems).map((s) => String(s || '').trim().slice(0, maxLen)).filter(Boolean) : [];
  const dateStr = (typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date.trim()))
    ? raw.date.trim()
    : getLocalTodayString();
  return {
    id: raw.id ? String(raw.id).slice(0, 48) : ('rep_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7)),
    date: dateStr,
    status,
    symptom_id: cleanText(raw.symptom_id || raw.symptomId, 60),
    symptom_title: cleanText(raw.symptom_title || raw.symptomTitle, 140) || 'Storing / reparatie',
    checks_performed: cleanStrArr(raw.checks_performed || raw.checksPerformed, 10, 200),
    // Mogelijke oorzaken blijven expliciet gescheiden van door gebruiker bevestigde oorzaak.
    possible_causes: cleanStrArr(raw.possible_causes || raw.possibleCauses, 10, 200),
    confirmed_cause: cleanText(raw.confirmed_cause || raw.confirmedCause, 240),
    parts_replaced: sanitizePartsReplacedList(raw.parts_replaced || raw.partsReplaced),
    cost_eur: normalizeCostEur(raw.cost_eur ?? raw.costEur),
    outcome: cleanText(raw.outcome, 240),
    updated_at: raw.updated_at || new Date().toISOString()
  };
}

export function calculateDossierTotalCostEur(dossier) {
  if (!dossier || typeof dossier !== 'object') return 0;
  let total = 0;
  const events = Array.isArray(dossier?.maintenance?.events) ? dossier.maintenance.events : [];
  for (const ev of events) {
    const c = normalizeCostEur(ev?.cost_eur);
    if (c !== null) total += c;
  }
  const repairs = Array.isArray(dossier?.repairs) ? dossier.repairs : [];
  for (const rep of repairs) {
    const c = normalizeCostEur(rep?.cost_eur);
    if (c !== null) total += c;
  }
  return Number(total.toFixed(2));
}

/**
 * Strict calendar date validator. Accepts actual calendar dates in YYYY-MM-DD format.
 * Rejects invalid dates like 2026-02-30, 2026-04-31, 2026-13-01, 0000-00-00.
 */
export function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  const isLeap = (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0));
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > daysInMonth[month - 1]) return false;
  return true;
}

/**
 * Local calendar date string (YYYY-MM-DD) based on local clock.
 * Zero timezone shifting.
 */
export function getLocalTodayString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Highest year that a build or purchase year may have. */
export function getMaxCalendarYear(now = new Date()) {
  return now.getFullYear();
}

/**
 * Normalizes a four-digit calendar year. Returns null for empty, malformed,
 * too old or future values. This helper never derives one year from another.
 */
export function normalizeCalendarYear(value, { min = MIN_CALENDAR_YEAR, max = getMaxCalendarYear() } = {}) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^\d{4}$/.test(text)) return null;
  const year = Number(text);
  if (year < min || year > max) return null;
  return year;
}

/**
 * Validates a user-entered year and returns a clear message when it is invalid.
 * An empty value is valid and means "not provided".
 */
export function validateYearInput(value, { label = 'Jaartal', min = MIN_CALENDAR_YEAR, max = getMaxCalendarYear() } = {}) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { valid: true, year: null, error: null };
  }
  const text = String(value).trim();
  if (!/^\d{4}$/.test(text)) {
    return { valid: false, year: null, error: `${label} moet een getal van vier cijfers zijn.` };
  }
  const year = Number(text);
  if (year < min) {
    return { valid: false, year: null, error: `${label} kan niet vóór ${min} liggen.` };
  }
  if (year > max) {
    return { valid: false, year: null, error: `${label} kan niet in de toekomst liggen (maximaal ${max}).` };
  }
  return { valid: true, year, error: null };
}

/** Alias used by callers that validate the owner-declared build year. */
export function validateBuildYearInput(value, options = {}) {
  return validateYearInput(value, { label: 'Bouwjaar', ...options });
}

function cleanYearOrThrow(value, label) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const check = validateYearInput(value, { label });
  if (!check.valid) throw new Error(check.error);
  return check.year;
}

/**
 * Returns non-blocking warnings when year data disagree. The stored values are
 * never changed by this function.
 */
export function getBuildYearWarnings({
  build_year = null,
  owner_declared_year = null,
  purchase_year = null,
  verified_build_year = null,
  production_period_start = null,
  production_period_end = null
} = {}) {
  const warnings = [];
  const buildYear = normalizeCalendarYear(build_year ?? owner_declared_year);
  const purchaseYear = normalizeCalendarYear(purchase_year);
  const verifiedYear = normalizeCalendarYear(verified_build_year);
  const startYear = normalizeCalendarYear(production_period_start);
  const endYear = normalizeCalendarYear(production_period_end);

  if (buildYear && verifiedYear && buildYear !== verifiedYear) {
    warnings.push(`Het door de eigenaar opgegeven bouwjaar (${buildYear}) wijkt af van het officieel geverifieerde bouwjaar (${verifiedYear}). Beide blijven bewaard.`);
  }
  if (buildYear && purchaseYear && buildYear > purchaseYear) {
    warnings.push(`Het opgegeven bouwjaar (${buildYear}) ligt na het aankoopjaar (${purchaseYear}). Controleer de gegevens.`);
  }
  if (buildYear && startYear && buildYear < startYear) {
    warnings.push(`Het opgegeven bouwjaar (${buildYear}) ligt vóór de gedocumenteerde productieperiode (vanaf ${startYear}).`);
  }
  if (buildYear && endYear && buildYear > endYear) {
    warnings.push(`Het opgegeven bouwjaar (${buildYear}) ligt na de gedocumenteerde productieperiode (tot ${endYear}).`);
  }
  return warnings;
}

/** Fills missing year fields without ever copying one year into another. */
export function ensureMachineYearFields(machine) {
  if (!machine || typeof machine !== 'object') return machine;
  // Older local records may carry an explicit build_year field. That field is
  // a build year, never a purchase year, so it can be adopted safely.
  if (!machine.owner_declared_year && machine.build_year !== undefined && machine.build_year !== null) {
    const legacyBuildYear = normalizeCalendarYear(machine.build_year);
    if (legacyBuildYear) {
      machine.owner_declared_year = legacyBuildYear;
      machine.build_year_source = BUILD_YEAR_SOURCES.OWNER_DECLARED;
    }
  }
  const yearFields = [
    'owner_declared_year',
    'purchase_year',
    'verified_build_year',
    'estimated_build_year',
    'production_period_start',
    'production_period_end'
  ];
  for (const field of yearFields) {
    if (machine[field] === undefined || machine[field] === null || machine[field] === '') {
      machine[field] = null;
    } else {
      machine[field] = normalizeCalendarYear(machine[field]);
    }
  }
  if (machine.build_year_source === undefined) {
    machine.build_year_source = machine.owner_declared_year ? BUILD_YEAR_SOURCES.OWNER_DECLARED : null;
  }
  if (!machine.owner_declared_year && machine.build_year_source === BUILD_YEAR_SOURCES.OWNER_DECLARED) {
    machine.build_year_source = null;
  }
  return machine;
}

/**
 * Evaluates the status of a reminder against a local calendar date.
 * Uses strict string comparison for YYYY-MM-DD.
 */
export function evaluateReminderState(reminder, todayStr = getLocalTodayString()) {
  if (!reminder || typeof reminder !== 'object') return REMINDER_STATES.GEPLAND;
  if (reminder.completed) return REMINDER_STATES.AFGEROND;
  const dueDate = reminder.due_date;
  if (!dueDate || !isValidCalendarDate(dueDate)) return REMINDER_STATES.GEPLAND;
  if (dueDate < todayStr) return REMINDER_STATES.VERLOPEN;
  if (dueDate === todayStr) return REMINDER_STATES.VANDAAG;
  return REMINDER_STATES.GEPLAND;
}

/**
 * Checks if a reminder due date falls within the upcoming 'soon' window (default 30 days).
 */
export function isWithinSoonWindow(dueDate, todayStr = getLocalTodayString(), windowDays = SOON_WINDOW_DAYS) {
  if (!isValidCalendarDate(dueDate) || !isValidCalendarDate(todayStr)) return false;
  if (dueDate < todayStr) return false; // Overdue is not soon
  const [y, m, d] = todayStr.split('-').map(Number);
  const target = new Date(y, m - 1, d + windowDays);
  const targetStr = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
  return dueDate <= targetStr;
}

/**
 * Calculates effective last service date for UI display.
 * Returns the most recent date between manual_last_service_date and latest maintenance event.
 * NEVER mutates or overwrites stored manual_last_service_date.
 */
export function calculateEffectiveLastServiceDate(dossier) {
  if (!dossier || !dossier.maintenance) return null;
  const manualDate = (dossier.maintenance.last_service_date && isValidCalendarDate(dossier.maintenance.last_service_date))
    ? dossier.maintenance.last_service_date
    : null;
  const events = Array.isArray(dossier.maintenance.events) ? dossier.maintenance.events : [];
  let latestEventDate = null;
  for (const ev of events) {
    if (ev && ev.date && isValidCalendarDate(ev.date)) {
      if (!latestEventDate || ev.date > latestEventDate) {
        latestEventDate = ev.date;
      }
    }
  }
  if (!manualDate) return latestEventDate;
  if (!latestEventDate) return manualDate;
  return latestEventDate > manualDate ? latestEventDate : manualDate;
}

/**
 * Deep recursive check for prototype pollution keys (__proto__, constructor, prototype).
 */
export function hasPrototypePollution(obj) {
  if (obj === null || typeof obj !== 'object') return false;
  if (Object.prototype.hasOwnProperty.call(obj, '__proto__') ||
      Object.prototype.hasOwnProperty.call(obj, 'constructor') ||
      Object.prototype.hasOwnProperty.call(obj, 'prototype')) {
    return true;
  }
  for (const key of Object.keys(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
    if (typeof obj[key] === 'object' && obj[key] !== null) {
      if (hasPrototypePollution(obj[key])) return true;
    }
  }
  return false;
}

/**
 * Generates a unique, non-semantic dossier ID.
 * Never derived from serial, model, or nickname.
 */
export function generateDossierId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  // Safe non-semantic fallback
  const rand1 = Math.random().toString(36).substring(2, 10);
  const rand2 = Math.random().toString(36).substring(2, 10);
  const rand3 = Math.random().toString(36).substring(2, 10);
  return 'dossier_' + Date.now().toString(36) + '_' + rand1 + rand2 + rand3;
}

/**
 * Validates the structure and version of a machine dossier (V1 or V2).
 */
export function validateDossierSchema(dossier, expectedVersion = DOSSIER_SCHEMA_VERSION_V2) {
  if (!dossier || typeof dossier !== 'object') return false;
  if (dossier.schema_version !== expectedVersion) return false;
  if (!dossier.dossier_id || typeof dossier.dossier_id !== 'string') return false;
  if (!dossier.identity || typeof dossier.identity !== 'object') return false;
  if (!dossier.identity.model_slug || !dossier.identity.model_name) return false;

  if (!DOSSIER_SAVEABLE_IDENTITY_STATUSES.includes(dossier.identity.identity_status)) return false;

  if (!dossier.machine || typeof dossier.machine !== 'object') return false;
  if (dossier.machine.serial_number !== null && dossier.machine.serial_number !== undefined && typeof dossier.machine.serial_number !== 'string') {
    return false;
  }
  if (!dossier.maintenance || typeof dossier.maintenance !== 'object') return false;
  if (!Array.isArray(dossier.maintenance.notes)) return false;

  if (expectedVersion === DOSSIER_SCHEMA_VERSION_V2) {
    if (!Array.isArray(dossier.maintenance.events)) return false;
    if (!Array.isArray(dossier.maintenance.reminders)) return false;
  }

  return true;
}

/**
 * Validates a single V1 dossier object for migration purposes.
 */
function validateV1Dossier(dossier) {
  return validateDossierSchema(dossier, DOSSIER_SCHEMA_VERSION_V1);
}

function sanitizeSerialRangeSuggestion(value) {
  if (!value || typeof value !== 'object') return null;
  const pick = (a, b) => (value[a] !== undefined && value[a] !== null && value[a] !== '') ? value[a] : (value[b] !== undefined && value[b] !== null && value[b] !== '' ? value[b] : null);
  const serialStart = pick('serialStart', 'serial_start');
  const serialEnd = pick('serialEnd', 'serial_end');
  if (!serialStart || !serialEnd) return null;
  return {
    rangeId: pick('rangeId', 'range_id'),
    officialModelName: pick('officialModelName', 'official_model_name'),
    canonicalModelId: pick('canonicalModelId', 'canonical_model_id'),
    canonicalModelLinked: value.canonicalModelLinked !== false && value.canonical_model_linked !== false,
    variant: pick('variant', 'variant'),
    variantUnconfirmed: Boolean(value.variantUnconfirmed ?? value.variant_unconfirmed),
    serialStart: String(serialStart).slice(0, 9),
    serialEnd: String(serialEnd).slice(0, 9),
    positiveControlPoints: Number(value.positiveControlPoints ?? value.positive_control_points ?? 0),
    evidenceDate: pick('evidenceDate', 'evidence_date'),
    evidenceStatus: pick('evidenceStatus', 'evidence_status') || 'SUPPORTED_SERIAL_RANGE',
    source: pick('source', 'source'),
    conflictFlags: Array.isArray(value.conflictFlags) ? value.conflictFlags.slice(0, 4).map(String) : (Array.isArray(value.conflict_flags) ? value.conflict_flags.slice(0, 4).map(String) : []),
    individualOfficialVerification: false,
    suggestionOnly: true
  };
}

/**
 * Creates a valid, normalized Machine Dossier object (V2 schema).
 */
export function createDossierObject({
  modelSlug,
  model_slug,
  modelName,
  model_name,
  category,
  seriesCode = null,
  series_code = null,
  identityStatus,
  identity_status,
  identitySource,
  identity_source,
  serialNumber = null,
  serial_number = null,
  nickname = null,
  purchaseYear = null,
  purchase_year = null,
  purchaseDate = null,
  purchase_date = null,
  usageIntensity = null,
  usage_intensity = null,
  operatingHours = null,
  operating_hours = null,
  documents = [],
  purchaseProof = null,
  purchase_proof = null,
  lastServiceDate = null,
  last_service_date = null,
  maintenance = null,
  officialProductName = null,
  official_product_name = null,
  verifiedAt = null,
  verified_at = null,
  officialSource = null,
  official_source = null,
  canonicalModelId = null,
  canonical_model_id = null,
  conflict = null,
  factoryCountry = null,
  factory_country = null,
  factoryLocation = null,
  factory_location = null,
  variant = null,
  variantUnconfirmed = false,
  variant_unconfirmed = false,
  supportedRange = null,
  supported_range = null,
  serialStatus = null,
  serial_status = null,
  condition = null,
  ownerDeclaredYear = null,
  owner_declared_year = null,
  buildYear = null,
  build_year = null,
  verifiedBuildYear = null,
  verified_build_year = null,
  estimatedBuildYear = null,
  estimated_build_year = null,
  productionPeriodStart = null,
  production_period_start = null,
  productionPeriodEnd = null,
  production_period_end = null,
  photos = [],
  share = null,
  notes = [],
  events = [],
  reminders = [],
  repairs = [],
  createdAt = new Date().toISOString()
}) {
  const mSlug = modelSlug || model_slug;
  const mName = modelName || model_name;
  const idStatus = identityStatus || identity_status || IDENTITY_STATUSES.MODEL_CONFIRMED;
  const idSource = identitySource || identity_source;
  const sNum = serialNumber != null ? serialNumber : serial_number;
  const pDateRaw = purchaseDate != null ? purchaseDate : purchase_date;
  const cleanPurchaseDate = (pDateRaw && isValidCalendarDate(String(pDateRaw).trim())) ? String(pDateRaw).trim() : null;
  const pYear = purchaseYear != null ? purchaseYear : (purchase_year != null ? purchase_year : (cleanPurchaseDate ? cleanPurchaseDate.slice(0, 4) : null));
  const cleanUsageIntensity = normalizeUsageIntensity(usageIntensity != null ? usageIntensity : usage_intensity);
  const cleanOperatingHours = normalizeOperatingHours(operatingHours != null ? operatingHours : operating_hours);
  const cleanDocuments = sanitizeDocumentsList(documents);
  const cleanPurchaseProof = sanitizePurchaseProofRecord(purchaseProof != null ? purchaseProof : purchase_proof);
  const oYear = ownerDeclaredYear != null ? ownerDeclaredYear : owner_declared_year;
  const bYearRaw = buildYear != null ? buildYear : (build_year != null ? build_year : oYear);
  const vBuildRaw = verifiedBuildYear != null ? verifiedBuildYear : verified_build_year;
  const eBuildRaw = estimatedBuildYear != null ? estimatedBuildYear : estimated_build_year;
  const prodStartRaw = productionPeriodStart != null ? productionPeriodStart : production_period_start;
  const prodEndRaw = productionPeriodEnd != null ? productionPeriodEnd : production_period_end;
  const sCode = seriesCode || series_code;
  const sDate = lastServiceDate || last_service_date || (maintenance && maintenance.last_service_date);
  const offProdName = officialProductName || official_product_name || null;
  const verDate = verifiedAt || verified_at || null;
  const offSrc = officialSource || official_source || null;
  const canonId = canonicalModelId || canonical_model_id || null;
  const fCountry = factoryCountry || factory_country || null;
  const fLocation = factoryLocation || factory_location || null;
  const cleanVariant = variant ? String(variant).trim().substring(0, 80) : null;
  const isVarUnconf = Boolean(variantUnconfirmed || variant_unconfirmed || idStatus === IDENTITY_STATUSES.VARIANT_UNCONFIRMED);
  const cleanSupportedRange = sanitizeSerialRangeSuggestion(supportedRange || supported_range);
  const resolvedSerialStatus = (serialStatus || serial_status) === SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED
    ? SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED
    : SERIAL_VERIFICATION_STATUSES.SERIAL_UNVERIFIED;
  const cleanCondition = condition ? String(condition).trim().substring(0, 40) : null;
  const safePhotos = Array.isArray(photos)
    ? photos.filter(p => typeof p === 'string' && /^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(p) && p.length <= 350000).slice(0, 3)
    : [];

  if (idStatus === IDENTITY_STATUSES.PROBABLE_MODEL_SERIES) {
    throw new Error('Cannot create final dossier from unconfirmed PROBABLE_MODEL_SERIES.');
  }

  const validStatuses = [
    IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED,
    IDENTITY_STATUSES.USER_CONFIRMED_MODEL,
    IDENTITY_STATUSES.MODEL_CONFIRMED,
    IDENTITY_STATUSES.VARIANT_UNCONFIRMED
  ];
  if (!validStatuses.includes(idStatus)) {
    throw new Error(`Invalid identity status: ${idStatus}`);
  }

  // Model page selection may carry USER_CONFIRMED_MODEL, MODEL_CONFIRMED or VARIANT_UNCONFIRMED
  if (idSource === IDENTITY_SOURCES.MODEL_PAGE_SELECTION && !DOSSIER_SAVEABLE_IDENTITY_STATUSES.includes(idStatus)) {
    throw new Error('Model page selection must have a confirmed model identity status.');
  }

  const cleanSerial = sNum ? String(sNum).trim().substring(0, 30) : null;
  const cleanNickname = nickname ? String(nickname).trim().substring(0, MAX_NICKNAME_LENGTH) : null;
  // Years are separate facts. Never copy the purchase year into the build year.
  const cleanYear = cleanYearOrThrow(pYear, 'Aankoopjaar');
  const cleanOwnerYear = cleanYearOrThrow(bYearRaw, 'Bouwjaar');
  const cleanVerifiedBuildYear = normalizeCalendarYear(vBuildRaw);
  const cleanEstimatedBuildYear = normalizeCalendarYear(eBuildRaw);
  const cleanProductionPeriodStart = normalizeCalendarYear(prodStartRaw);
  const cleanProductionPeriodEnd = normalizeCalendarYear(prodEndRaw);
  const cleanLastServiceDate = (sDate && isValidCalendarDate(String(sDate).trim())) ? String(sDate).trim() : null;
  const newId = generateDossierId();

  const formattedNotes = (notes || []).map((n) => {
    if (typeof n === 'string') {
      return {
        id: 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
        date: getLocalTodayString(),
        text: String(n).trim().substring(0, MAX_NOTE_LENGTH),
        category: 'NOTE'
      };
    }
    return {
      id: n.id || ('note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7)),
      date: isValidCalendarDate(n.date) ? n.date : getLocalTodayString(),
      text: String(n.text || '').trim().substring(0, MAX_NOTE_LENGTH),
      category: n.category ? String(n.category).trim() : 'NOTE'
    };
  });

  const cleanRepairs = (Array.isArray(repairs) ? repairs : [])
    .slice(0, MAX_REPAIRS_PER_DOSSIER)
    .map(sanitizeRepairRecord)
    .filter(Boolean);

  const dossier = {
    schema_version: DOSSIER_SCHEMA_VERSION_V2,
    dossier_id: newId,
    id: newId,
    identity: {
      model_slug: String(mSlug).trim().toLowerCase(),
      model_name: String(mName).trim(),
      variant: cleanVariant,
      variant_unconfirmed: isVarUnconf,
      category: category ? String(category).trim() : 'Onbekend',
      series_code: sCode ? String(sCode).trim() : null,
      identity_status: idStatus,
      identity_source: idSource || (idStatus === IDENTITY_STATUSES.USER_CONFIRMED_MODEL ? IDENTITY_SOURCES.USER_CONFIRMED : IDENTITY_SOURCES.EXACT_CANONICAL_DECODE),
      official_product_name: offProdName,
      official_source: offSrc,
      verified_at: verDate,
      canonical_model_id: canonId,
      serial_range_suggestion: cleanSupportedRange,
      conflict: conflict || null
    },
    machine: {
      serial_number: cleanSerial || null,
      serial_status: resolvedSerialStatus,
      nickname: cleanNickname || null,
      condition: cleanCondition || null,
      purchase_year: cleanYear,
      purchase_date: cleanPurchaseDate,
      usage_intensity: cleanUsageIntensity,
      operating_hours: cleanOperatingHours,
      documents: cleanDocuments,
      purchase_proof: cleanPurchaseProof,
      owner_declared_year: cleanOwnerYear,
      build_year_source: cleanOwnerYear ? BUILD_YEAR_SOURCES.OWNER_DECLARED : null,
      verified_build_year: cleanVerifiedBuildYear,
      estimated_build_year: cleanEstimatedBuildYear,
      production_period_start: cleanProductionPeriodStart,
      production_period_end: cleanProductionPeriodEnd,
      factory_country: fCountry,
      factory_location: fLocation,
      photos: safePhotos
    },
    maintenance: {
      last_service_date: cleanLastServiceDate || null,
      notes: formattedNotes,
      events: Array.isArray(events) ? events.slice(0, MAX_EVENTS_PER_DOSSIER) : [],
      reminders: Array.isArray(reminders) ? reminders.slice(0, MAX_REMINDERS_PER_DOSSIER) : []
    },
    repairs: cleanRepairs,
    share: share && typeof share === 'object' ? { ...share } : null,
    created_at: createdAt,
    updated_at: createdAt
  };

  // Top-level convenience getters (not source of truth)
  decorateDossierAliases(dossier);

  return dossier;
}

/**
 * Decorates a dossier object with read-time convenience aliases.
 * Source of truth remains strictly nested under identity, machine, maintenance, repairs.
 */
function decorateDossierAliases(d) {
  d.id = d.dossier_id;
  d.model_slug = d.identity.model_slug;
  d.model_name = d.identity.model_name;
  d.variant = d.identity.variant || null;
  d.variant_unconfirmed = Boolean(d.identity.variant_unconfirmed || d.identity.identity_status === IDENTITY_STATUSES.VARIANT_UNCONFIRMED);
  d.category = d.identity.category;
  d.series_code = d.identity.series_code;
  d.identity_status = d.identity.identity_status;
  d.identity_source = d.identity.identity_source;
  d.official_product_name = d.identity.official_product_name || null;
  d.verified_at = d.identity.verified_at || null;
  d.official_source = d.identity.official_source || null;
  d.canonical_model_id = d.identity.canonical_model_id || null;
  d.serial_range_suggestion = d.identity.serial_range_suggestion || null;
  d.conflict = d.identity.conflict || null;
  d.has_conflict = Boolean(d.identity.conflict && d.identity.conflict.has_conflict);
  d.serial_number = d.machine.serial_number;
  d.serial_status = d.machine.serial_status || SERIAL_VERIFICATION_STATUSES.SERIAL_UNVERIFIED;
  d.nickname = d.machine.nickname;
  d.condition = d.machine.condition || null;
  ensureMachineYearFields(d.machine);
  d.purchase_year = d.machine.purchase_year;
  d.purchase_date = d.machine.purchase_date || null;
  d.usage_intensity = d.machine.usage_intensity || null;
  d.operating_hours = d.machine.operating_hours ?? null;
  d.documents = Array.isArray(d.machine.documents) ? d.machine.documents : [];
  d.purchase_proof = d.machine.purchase_proof || null;
  d.owner_declared_year = d.machine.owner_declared_year || null;
  d.build_year = d.machine.owner_declared_year || null;
  d.build_year_source = d.machine.build_year_source || null;
  d.verified_build_year = d.machine.verified_build_year || null;
  d.estimated_build_year = d.machine.estimated_build_year || null;
  d.production_period_start = d.machine.production_period_start || null;
  d.production_period_end = d.machine.production_period_end || null;
  d.factory_country = d.machine.factory_country || null;
  d.factory_location = d.machine.factory_location || null;
  d.photos = Array.isArray(d.machine.photos) ? d.machine.photos : [];
  d.share = d.share || null;
  d.manual_last_service_date = d.maintenance.last_service_date;
  d.effective_last_service_date = calculateEffectiveLastServiceDate(d);
  d.last_service_date = d.maintenance.last_service_date;
  d.notes = d.maintenance.notes;
  d.events = d.maintenance.events;
  d.reminders = d.maintenance.reminders;
  d.repairs = Array.isArray(d.repairs) ? d.repairs : [];
  d.total_cost_eur = calculateDossierTotalCostEur(d);
  return d;
}

/**
 * Gets a reference to the active storage provider.
 */
function getStorage(customStorage = null) {
  if (customStorage) return customStorage;
  if (typeof localStorage !== 'undefined') return localStorage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  return null;
}

/**
 * Transactional migration from V1 to V2 schema.
 * Condition: executes ONLY when V2 key is completely absent (storage.getItem(V2_KEY) === null).
 * If V2 key exists (even if empty [] or corrupted), migration is strictly skipped.
 * V1 notes are never promoted to events.
 * V1 user values and identity semantics are 100% preserved.
 * V1 key is removed ONLY after V2 write and read-back validation succeed.
 */
export function migrateV1ToV2(storage) {
  if (!storage) return { success: false, reason: 'NO_STORAGE' };

  try {
    // Rule 6: Migrate ONLY when V2 key is absent
    if (storage.getItem(DOSSIER_STORAGE_KEY_V2) !== null) {
      return { success: true, migrated: false, reason: 'V2_KEY_ALREADY_EXISTS' };
    }

    const rawV1 = storage.getItem(DOSSIER_STORAGE_KEY_V1);
    if (rawV1 === null) {
      // Neither V1 nor V2 exists
      return { success: true, migrated: false, reason: 'NO_V1_DATA' };
    }

    let parsedV1;
    try {
      parsedV1 = JSON.parse(rawV1);
    } catch {
      return { success: false, migrated: false, reason: 'V1_CORRUPT_JSON' };
    }

    if (!Array.isArray(parsedV1)) {
      return { success: false, migrated: false, reason: 'V1_NOT_AN_ARRAY' };
    }

    // Filter and transform valid V1 items
    const v2Candidates = [];
    for (const item of parsedV1) {
      if (!validateV1Dossier(item)) continue;

      const v2 = {
        schema_version: DOSSIER_SCHEMA_VERSION_V2,
        dossier_id: item.dossier_id,
        id: item.dossier_id,
        identity: {
          model_slug: item.identity.model_slug,
          model_name: item.identity.model_name,
          category: item.identity.category || 'Onbekend',
          series_code: item.identity.series_code || null,
          identity_status: item.identity.identity_status,
          identity_source: item.identity.identity_source
        },
        machine: {
          serial_number: item.machine ? item.machine.serial_number : null,
          nickname: item.machine ? item.machine.nickname : null,
          // A legacy purchase year is never reinterpreted as a build year.
          purchase_year: item.machine ? normalizeCalendarYear(item.machine.purchase_year) : null,
          owner_declared_year: null,
          build_year_source: null,
          verified_build_year: null,
          estimated_build_year: null,
          production_period_start: null,
          production_period_end: null
        },
        maintenance: {
          last_service_date: item.maintenance ? item.maintenance.last_service_date : null,
          notes: (item.maintenance && Array.isArray(item.maintenance.notes)) ? item.maintenance.notes : [],
          events: [], // Rule 5: NEVER auto-promote notes to events
          reminders: []
        },
        created_at: item.created_at || new Date().toISOString(),
        updated_at: item.updated_at || new Date().toISOString()
      };

      if (!validateDossierSchema(v2, DOSSIER_SCHEMA_VERSION_V2)) {
        return { success: false, migrated: false, reason: 'V2_CANDIDATE_INVALID' };
      }

      v2Candidates.push(v2);
    }

    // Transactional step: write V2 once
    try {
      const v2Json = JSON.stringify(v2Candidates);
      storage.setItem(DOSSIER_STORAGE_KEY_V2, v2Json);

      // Read back and verify
      const readBack = storage.getItem(DOSSIER_STORAGE_KEY_V2);
      if (!readBack) throw new Error('V2 read-back verification failed');
      const parsedReadBack = JSON.parse(readBack);
      if (!Array.isArray(parsedReadBack) || parsedReadBack.length !== v2Candidates.length) {
        throw new Error('V2 read-back integrity mismatch');
      }

      // Success: Rule 9 clean up legacy V1 key
      storage.removeItem(DOSSIER_STORAGE_KEY_V1);
      return { success: true, migrated: true, count: v2Candidates.length };
    } catch (err) {
      // If V2 write/readback fails, Rule 9: DO NOT delete V1
      return { success: false, migrated: false, error: err.message };
    }
  } catch (err) {
    return { success: false, migrated: false, reason: 'STORAGE_ACCESS_ERROR', error: err.message };
  }
}

/**
 * Reads and validates all dossiers from localStorage.
 * Automatically performs transactional V1->V2 migration when V2 is absent.
 */
export function loadDossiers(customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return [];

  // Attempt migration if V2 does not exist
  try {
    migrateV1ToV2(storage);
  } catch {
    // Gracefully handle storage access restrictions
  }

  try {
    const raw = storage.getItem(DOSSIER_STORAGE_KEY_V2);
    if (!raw) return [];

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.warn('[MachineDossierManager] Corrupted V2 dossier JSON in storage, returning empty array.');
      return [];
    }

    if (!Array.isArray(parsed)) return [];

    // Filter to valid V2 dossiers and decorate with convenience aliases
    return parsed
      .filter((d) => validateDossierSchema(d, DOSSIER_SCHEMA_VERSION_V2))
      .map(decorateDossierAliases);
  } catch (err) {
    console.warn('[MachineDossierManager] Could not read localStorage:', err.message);
    return [];
  }
}

/**
 * Saves a new or updated dossier into localStorage.
 * Atomic and quota-safe.
 */
export function saveDossier(dossier, customStorage = null) {
  if (!validateDossierSchema(dossier, DOSSIER_SCHEMA_VERSION_V2)) {
    return { success: false, error: 'Ongeldig dossierschema.' };
  }

  const storage = getStorage(customStorage);
  if (!storage) {
    return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };
  }

  // Backup existing raw string for quota rollback
  const previousRaw = storage.getItem(DOSSIER_STORAGE_KEY_V2);

  try {
    const existing = loadDossiers(storage);
    const index = existing.findIndex((d) => d.dossier_id === dossier.dossier_id || d.id === dossier.dossier_id);

    // Prepare clean canonical object to save (strip top-level aliases to prevent diverging duplicate truth)
    const cleanToSave = serializeCanonicalDossier(dossier, new Date().toISOString());

    if (index >= 0) {
      existing[index] = cleanToSave;
    } else {
      if (existing.length >= MAX_DOSSIERS) {
        return { success: false, error: `Maximum aantal van ${MAX_DOSSIERS} machines bereikt.` };
      }
      existing.push(cleanToSave);
    }

    storage.setItem(DOSSIER_STORAGE_KEY_V2, JSON.stringify(existing));
    return { success: true, dossier: decorateDossierAliases(cleanToSave) };
  } catch (err) {
    // Rollback storage to previous valid state safely
    try {
      if (previousRaw !== null) {
        storage.setItem(DOSSIER_STORAGE_KEY_V2, previousRaw);
      } else {
        storage.removeItem(DOSSIER_STORAGE_KEY_V2);
      }
    } catch {}
    console.error('[MachineDossierManager] Storage write failed:', err);
    return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar (geheugen vol of fout).' };
  }
}

function serializeCanonicalDossier(dossier, updatedAtIso = null) {
  const cleanPurchaseDate = (typeof dossier?.machine?.purchase_date === 'string' && isValidCalendarDate(dossier.machine.purchase_date))
    ? dossier.machine.purchase_date
    : null;
  const cleanRepairs = (Array.isArray(dossier?.repairs) ? dossier.repairs : [])
    .slice(0, MAX_REPAIRS_PER_DOSSIER)
    .map(sanitizeRepairRecord)
    .filter(Boolean);
  return {
    schema_version: DOSSIER_SCHEMA_VERSION_V2,
    dossier_id: dossier.dossier_id,
    id: dossier.dossier_id,
    identity: {
      model_slug: dossier.identity.model_slug,
      model_name: dossier.identity.model_name,
      variant: dossier.identity.variant || null,
      variant_unconfirmed: Boolean(dossier.identity.variant_unconfirmed || dossier.identity.identity_status === IDENTITY_STATUSES.VARIANT_UNCONFIRMED),
      category: dossier.identity.category,
      series_code: dossier.identity.series_code,
      identity_status: dossier.identity.identity_status,
      identity_source: dossier.identity.identity_source,
      official_product_name: dossier.identity.official_product_name || null,
      official_source: dossier.identity.official_source || null,
      verified_at: dossier.identity.verified_at || null,
      canonical_model_id: dossier.identity.canonical_model_id || null,
      serial_range_suggestion: sanitizeSerialRangeSuggestion(dossier.identity.serial_range_suggestion),
      conflict: dossier.identity.conflict || null
    },
    machine: {
      serial_number: dossier.machine.serial_number,
      serial_status: dossier.machine.serial_status || SERIAL_VERIFICATION_STATUSES.SERIAL_UNVERIFIED,
      nickname: dossier.machine.nickname,
      condition: dossier.machine.condition || null,
      purchase_year: normalizeCalendarYear(dossier.machine.purchase_year),
      purchase_date: cleanPurchaseDate,
      usage_intensity: normalizeUsageIntensity(dossier.machine.usage_intensity),
      operating_hours: normalizeOperatingHours(dossier.machine.operating_hours),
      documents: sanitizeDocumentsList(dossier.machine.documents),
      purchase_proof: sanitizePurchaseProofRecord(dossier.machine.purchase_proof),
      owner_declared_year: normalizeCalendarYear(dossier.machine.owner_declared_year),
      build_year_source: dossier.machine.owner_declared_year
        ? (dossier.machine.build_year_source || BUILD_YEAR_SOURCES.OWNER_DECLARED)
        : null,
      verified_build_year: normalizeCalendarYear(dossier.machine.verified_build_year),
      estimated_build_year: normalizeCalendarYear(dossier.machine.estimated_build_year),
      production_period_start: normalizeCalendarYear(dossier.machine.production_period_start),
      production_period_end: normalizeCalendarYear(dossier.machine.production_period_end),
      factory_country: dossier.machine.factory_country || null,
      factory_location: dossier.machine.factory_location || null,
      photos: Array.isArray(dossier.machine.photos)
        ? dossier.machine.photos.filter(p => typeof p === 'string' && /^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(p) && p.length <= 350000).slice(0, 3)
        : []
    },
    maintenance: {
      last_service_date: dossier.maintenance.last_service_date,
      notes: Array.isArray(dossier.maintenance.notes) ? dossier.maintenance.notes : [],
      events: Array.isArray(dossier.maintenance.events) ? dossier.maintenance.events : [],
      reminders: Array.isArray(dossier.maintenance.reminders) ? dossier.maintenance.reminders : []
    },
    repairs: cleanRepairs,
    share: dossier.share && typeof dossier.share === 'object' ? {
      share_id: dossier.share.share_id || null,
      share_url: dossier.share.share_url || null,
      edit_token: dossier.share.edit_token || null,
      shared_at: dossier.share.shared_at || null
    } : null,
    created_at: dossier.created_at || new Date().toISOString(),
    updated_at: updatedAtIso || dossier.updated_at || new Date().toISOString()
  };
}

/**
 * Deletes a dossier by its unique ID.
 */
export function deleteDossier(dossierId, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const previousRaw = storage.getItem(DOSSIER_STORAGE_KEY_V2);

  try {
    const existing = loadDossiers(storage);
    const filtered = existing
      .filter((d) => d.dossier_id !== dossierId && d.id !== dossierId)
      .map((d) => serializeCanonicalDossier(d));

    storage.setItem(DOSSIER_STORAGE_KEY_V2, JSON.stringify(filtered));
    return { success: true };
  } catch (err) {
    if (previousRaw !== null) storage.setItem(DOSSIER_STORAGE_KEY_V2, previousRaw);
    return { success: false, error: 'Verwijderen mislukt.' };
  }
}

/**
 * Updates user-modifiable machine details without touching evidence.
 */
export function updateDossierUserData(dossierId, updates = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  if (updates.nickname !== undefined) {
    target.machine.nickname = updates.nickname ? String(updates.nickname).trim().substring(0, MAX_NICKNAME_LENGTH) : null;
  }
  if (updates.serial_number !== undefined) {
    target.machine.serial_number = updates.serial_number ? String(updates.serial_number).trim().substring(0, 30) : null;
  }
  // Owner-declared build year and purchase year are separate facts.
  // Setting one must never change the other, and neither may touch official or
  // derived year fields.
  const buildYearVal = updates.build_year !== undefined
    ? updates.build_year
    : (updates.buildYear !== undefined
        ? updates.buildYear
        : (updates.owner_declared_year !== undefined ? updates.owner_declared_year : undefined));
  if (buildYearVal !== undefined) {
    const check = validateBuildYearInput(buildYearVal);
    if (!check.valid) return { success: false, error: check.error };
    target.machine.owner_declared_year = check.year;
    target.machine.build_year_source = check.year ? BUILD_YEAR_SOURCES.OWNER_DECLARED : null;
  }
  const yearVal = updates.purchase_year !== undefined ? updates.purchase_year : updates.purchaseYear;
  if (yearVal !== undefined) {
    const check = validateYearInput(yearVal, { label: 'Aankoopjaar' });
    if (!check.valid) return { success: false, error: check.error };
    target.machine.purchase_year = check.year;
  }
  const purchaseDateVal = updates.purchase_date !== undefined ? updates.purchase_date : updates.purchaseDate;
  if (purchaseDateVal !== undefined) {
    const cleanPDate = purchaseDateVal ? String(purchaseDateVal).trim() : null;
    target.machine.purchase_date = (cleanPDate && isValidCalendarDate(cleanPDate)) ? cleanPDate : null;
    if (target.machine.purchase_date && target.machine.purchase_year === null) {
      target.machine.purchase_year = normalizeCalendarYear(target.machine.purchase_date.slice(0, 4));
    }
  }
  if (updates.usage_intensity !== undefined || updates.usageIntensity !== undefined) {
    target.machine.usage_intensity = normalizeUsageIntensity(
      updates.usage_intensity !== undefined ? updates.usage_intensity : updates.usageIntensity
    );
  }
  if (updates.operating_hours !== undefined || updates.operatingHours !== undefined) {
    target.machine.operating_hours = normalizeOperatingHours(
      updates.operating_hours !== undefined ? updates.operating_hours : updates.operatingHours
    );
  }
  const serviceDateVal = updates.last_service_date !== undefined
    ? updates.last_service_date
    : (updates.lastServiceDate !== undefined
        ? updates.lastServiceDate
        : (updates.maintenance && updates.maintenance.last_service_date !== undefined ? updates.maintenance.last_service_date : undefined));
  if (serviceDateVal !== undefined) {
    const cleanDate = serviceDateVal ? String(serviceDateVal).trim() : null;
    target.maintenance.last_service_date = (cleanDate && isValidCalendarDate(cleanDate)) ? cleanDate : null;
  }

  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Adds a generic user note to a dossier.
 */
export function addDossierNote(dossierId, noteText, noteDateOrCategory = null, customStorage = null) {
  if (!noteText || typeof noteText !== 'string' || !noteText.trim()) {
    return { success: false, error: 'Notitietekst mag niet leeg zijn.' };
  }

  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  const isDate = noteDateOrCategory && isValidCalendarDate(noteDateOrCategory);
  const dateVal = isDate ? noteDateOrCategory : getLocalTodayString();
  const categoryVal = (!isDate && noteDateOrCategory) ? String(noteDateOrCategory).trim() : 'NOTE';

  const newNote = {
    id: 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
    date: dateVal,
    text: String(noteText).trim().substring(0, MAX_NOTE_LENGTH),
    category: categoryVal
  };

  if (!target.maintenance.notes) target.maintenance.notes = [];
  target.maintenance.notes.unshift(newNote);
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Adds a structured maintenance event.
 * Never overwrites manual_last_service_date.
 */
export function addMaintenanceEvent(dossierId, { date, type, label, note, cost_eur = null, costEur = null, parts_replaced = [], partsReplaced = [] }, customStorage = null) {
  if (!isValidCalendarDate(date)) {
    return { success: false, error: 'Ongeldige onderhoudsdatum.' };
  }
  const eventType = MAINTENANCE_EVENT_TYPES[type] || MAINTENANCE_EVENT_TYPES.GENERAL_SERVICE;
  const cleanLabel = label ? String(label).trim().substring(0, MAX_LABEL_LENGTH) : 'Onderhoud uitgevoerd';
  const cleanNote = note ? String(note).trim().substring(0, MAX_NOTE_LENGTH) : null;
  const cleanCost = normalizeCostEur(cost_eur ?? costEur);
  const cleanParts = sanitizePartsReplacedList(parts_replaced?.length ? parts_replaced : partsReplaced);

  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  if (!Array.isArray(target.maintenance.events)) target.maintenance.events = [];
  if (target.maintenance.events.length >= MAX_EVENTS_PER_DOSSIER) {
    return { success: false, error: `Maximum van ${MAX_EVENTS_PER_DOSSIER} onderhoudsacties bereikt.` };
  }

  const newEvent = {
    id: 'event_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
    date,
    type: eventType,
    label: cleanLabel,
    note: cleanNote,
    cost_eur: cleanCost,
    parts_replaced: cleanParts,
    source: 'USER_PROVIDED'
  };

  // Add and maintain descending chronological order (newest first)
  target.maintenance.events.push(newEvent);
  target.maintenance.events.sort((a, b) => b.date.localeCompare(a.date));
  target.updated_at = new Date().toISOString();

  return saveDossier(target, storage);
}

/**
 * Updates an existing maintenance event.
 */
export function updateMaintenanceEvent(dossierId, eventId, updates = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target || !Array.isArray(target.maintenance.events)) return { success: false, error: 'Dossier of actie niet gevonden.' };

  const event = target.maintenance.events.find((e) => e.id === eventId);
  if (!event) return { success: false, error: 'Onderhoudsactie niet gevonden.' };

  if (updates.date !== undefined) {
    if (!isValidCalendarDate(updates.date)) return { success: false, error: 'Ongeldige onderhoudsdatum.' };
    event.date = updates.date;
  }
  if (updates.type !== undefined) {
    event.type = MAINTENANCE_EVENT_TYPES[updates.type] || MAINTENANCE_EVENT_TYPES.GENERAL_SERVICE;
  }
  if (updates.label !== undefined) {
    event.label = String(updates.label).trim().substring(0, MAX_LABEL_LENGTH);
  }
  if (updates.note !== undefined) {
    event.note = updates.note ? String(updates.note).trim().substring(0, MAX_NOTE_LENGTH) : null;
  }
  if (updates.cost_eur !== undefined || updates.costEur !== undefined) {
    event.cost_eur = normalizeCostEur(updates.cost_eur ?? updates.costEur);
  }
  if (updates.parts_replaced !== undefined || updates.partsReplaced !== undefined) {
    event.parts_replaced = sanitizePartsReplacedList(updates.parts_replaced ?? updates.partsReplaced);
  }

  target.maintenance.events.sort((a, b) => b.date.localeCompare(a.date));
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Deletes a maintenance event from a dossier.
 */
export function deleteMaintenanceEvent(dossierId, eventId, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target || !Array.isArray(target.maintenance.events)) return { success: false, error: 'Dossier niet gevonden.' };

  target.maintenance.events = target.maintenance.events.filter((e) => e.id !== eventId);
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Adds a user-defined reminder.
 * Reminder date is strictly chosen by user (zero interval inference).
 */
export function addReminder(dossierId, { dueDate, due_date, type, label, note }, customStorage = null) {
  const dateVal = dueDate || due_date;
  if (!isValidCalendarDate(dateVal)) {
    return { success: false, error: 'Ongeldige herinneringsdatum.' };
  }
  const remType = MAINTENANCE_EVENT_TYPES[type] || MAINTENANCE_EVENT_TYPES.GENERAL_SERVICE;
  const cleanLabel = label ? String(label).trim().substring(0, MAX_LABEL_LENGTH) : 'Gepland onderhoud';
  const cleanNote = note ? String(note).trim().substring(0, MAX_NOTE_LENGTH) : null;

  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  if (!Array.isArray(target.maintenance.reminders)) target.maintenance.reminders = [];
  if (target.maintenance.reminders.length >= MAX_REMINDERS_PER_DOSSIER) {
    return { success: false, error: `Maximum van ${MAX_REMINDERS_PER_DOSSIER} herinneringen bereikt.` };
  }

  const newReminder = {
    id: 'rem_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
    due_date: dateVal,
    type: remType,
    label: cleanLabel,
    note: cleanNote,
    source: 'USER_PROVIDED',
    completed: false,
    completed_at: null
  };

  target.maintenance.reminders.push(newReminder);
  target.maintenance.reminders.sort((a, b) => a.due_date.localeCompare(b.due_date));
  target.updated_at = new Date().toISOString();

  return saveDossier(target, storage);
}

/**
 * Updates a reminder.
 */
export function updateReminder(dossierId, reminderId, updates = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target || !Array.isArray(target.maintenance.reminders)) return { success: false, error: 'Dossier niet gevonden.' };

  const rem = target.maintenance.reminders.find((r) => r.id === reminderId);
  if (!rem) return { success: false, error: 'Herinnering niet gevonden.' };

  if (updates.due_date !== undefined || updates.dueDate !== undefined) {
    const dVal = updates.due_date !== undefined ? updates.due_date : updates.dueDate;
    if (!isValidCalendarDate(dVal)) return { success: false, error: 'Ongeldige herinneringsdatum.' };
    rem.due_date = dVal;
  }
  if (updates.type !== undefined) {
    rem.type = MAINTENANCE_EVENT_TYPES[updates.type] || MAINTENANCE_EVENT_TYPES.GENERAL_SERVICE;
  }
  if (updates.label !== undefined) {
    rem.label = String(updates.label).trim().substring(0, MAX_LABEL_LENGTH);
  }
  if (updates.note !== undefined) {
    rem.note = updates.note ? String(updates.note).trim().substring(0, MAX_NOTE_LENGTH) : null;
  }

  target.maintenance.reminders.sort((a, b) => a.due_date.localeCompare(b.due_date));
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Deletes a reminder.
 */
export function deleteReminder(dossierId, reminderId, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target || !Array.isArray(target.maintenance.reminders)) return { success: false, error: 'Dossier niet gevonden.' };

  target.maintenance.reminders = target.maintenance.reminders.filter((r) => r.id !== reminderId);
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Completes a reminder.
 * By default, completion does NOT automatically prove maintenance occurred.
 * If createEvent is true, explicitly creates an event with specified eventDate (or local today).
 */
export function completeReminder(dossierId, reminderId, { createEvent = false, eventDate = null, eventNote = null, costEur = null, cost_eur = null, partsReplaced = null, parts_replaced = null } = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target || !Array.isArray(target.maintenance.reminders)) return { success: false, error: 'Dossier niet gevonden.' };

  const rem = target.maintenance.reminders.find((r) => r.id === reminderId);
  if (!rem) return { success: false, error: 'Herinnering niet gevonden.' };

  const todayStr = getLocalTodayString();
  rem.completed = true;
  rem.completed_at = todayStr;

  if (createEvent) {
    const chosenDate = (eventDate && isValidCalendarDate(eventDate)) ? eventDate : todayStr;
    const newEvent = {
      id: 'event_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
      date: chosenDate,
      type: rem.type,
      label: rem.label || 'Onderhoud uitgevoerd',
      note: eventNote !== null && eventNote !== undefined ? String(eventNote).trim().substring(0, MAX_NOTE_LENGTH) : rem.note,
      source: 'USER_PROVIDED',
      cost_eur: normalizeCostEur(cost_eur ?? costEur),
      parts_replaced: sanitizePartsReplacedList(parts_replaced ?? partsReplaced)
    };
    if (!Array.isArray(target.maintenance.events)) target.maintenance.events = [];
    target.maintenance.events.push(newEvent);
    target.maintenance.events.sort((a, b) => b.date.localeCompare(a.date));
  }

  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Escapes text for RFC 5545 iCalendar values.
 */
export function escapeIcsText(str) {
  if (!str) return '';
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Generates an RFC 5545 compliant iCalendar (.ics) string for an all-day reminder.
 * Default summary: "Onderhoud STIHL <Model>".
 * Does NOT include serial numbers or private user notes by default.
 */
export function generateReminderIcs({ modelName, dueDate, type, label, uidOverride = null, dtstampOverride = null }) {
  if (!isValidCalendarDate(dueDate)) {
    throw new Error('Ongeldige datum voor kalenderexport');
  }
  const cleanModel = modelName ? String(modelName).trim() : 'Machine';
  const cleanDueDate = dueDate.replace(/-/g, ''); // YYYYMMDD
  const now = new Date();
  const dtstamp = dtstampOverride || (now.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z');
  const uid = uidOverride || ('rem_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 9) + '@stihldecoder.nl');
  const summary = escapeIcsText(`Onderhoud STIHL ${cleanModel}`);
  const safeLabel = String(label || '')
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/\b(?:www\.)?(?:amazon|ebay|amzn)\.[a-z0-9.-]+[^\s]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const description = escapeIcsText(safeLabel ? `Gepland: ${safeLabel}` : 'Gepland machine-onderhoud via STIHLDecoder');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//STIHLDecoder//Machine Dossier//NL',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART;VALUE=DATE:${cleanDueDate}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR'
  ];

  return lines.join('\r\n') + '\r\n';
}

/**
 * Exports stored user dossiers as a versioned JSON backup.
 * Excludes all technical evidence and official source snapshots.
 */
export function exportDossierBackup(customStorage = null, exportedAt = new Date().toISOString()) {
  const dossiers = loadDossiers(customStorage);

  const cleanDossiers = dossiers.map((d) => {
    const serialized = serializeCanonicalDossier(d, d.updated_at);
    // Keep backup lightweight & PII/photo safe while preserving all maintenance, repair & machine retention fields
    if (serialized.machine) delete serialized.machine.photos;
    delete serialized.share;
    return serialized;
  });

  return {
    format: BACKUP_FORMAT_IDENTIFIER,
    version: BACKUP_FORMAT_VERSION,
    exported_at: exportedAt,
    dossiers: cleanDossiers
  };
}

/**
 * Validates a backup payload against security and schema constraints.
 * Protects against oversized input, prototype pollution, malformed objects, and invalid models.
 */
export function validateBackupPayload(backupData) {
  if (!backupData || typeof backupData !== 'object') {
    return { valid: false, error: 'Ongeldig back-upformaat.' };
  }
  if (hasPrototypePollution(backupData)) {
    return { valid: false, error: 'Beveiligingsfout in back-upbestand.' };
  }
  if (backupData.format !== BACKUP_FORMAT_IDENTIFIER) {
    return { valid: false, error: 'Onbekend back-upformaat.' };
  }
  if (backupData.version !== BACKUP_FORMAT_VERSION) {
    return { valid: false, error: 'Niet-ondersteunde back-upversie.' };
  }
  if (!Array.isArray(backupData.dossiers)) {
    return { valid: false, error: 'Dossierlijst ontbreekt in back-up.' };
  }
  if (backupData.dossiers.length > MAX_DOSSIERS) {
    return { valid: false, error: `Te veel dossiers in back-up (maximaal ${MAX_DOSSIERS}).` };
  }

  const validStatuses = DOSSIER_SAVEABLE_IDENTITY_STATUSES;

  for (let i = 0; i < backupData.dossiers.length; i++) {
    const d = backupData.dossiers[i];
    if (!d || typeof d !== 'object') {
      return { valid: false, error: `Dossier #${i + 1} is ongeldig.` };
    }
    if (!d.dossier_id && !d.id) {
      return { valid: false, error: `Dossier #${i + 1} mist een identificatiecode.` };
    }
    if (!d.identity || typeof d.identity !== 'object') {
      return { valid: false, error: `Dossier #${i + 1} mist machine-identiteit.` };
    }
    if (!d.identity.model_slug || !d.identity.model_name) {
      return { valid: false, error: `Dossier #${i + 1} heeft geen geldig machinemodel.` };
    }
    if (!validStatuses.includes(d.identity.identity_status)) {
      return { valid: false, error: `Dossier #${i + 1} heeft een ongeldige identiteitsstatus (${d.identity.identity_status}).` };
    }
    if (!d.machine || typeof d.machine !== 'object') {
      return { valid: false, error: `Dossier #${i + 1} mist machinedetails.` };
    }
    if (!d.maintenance || typeof d.maintenance !== 'object') {
      return { valid: false, error: `Dossier #${i + 1} mist onderhoudsgegevens.` };
    }
    if (d.maintenance.events && (!Array.isArray(d.maintenance.events) || d.maintenance.events.length > MAX_EVENTS_PER_DOSSIER)) {
      return { valid: false, error: `Dossier #${i + 1} overschrijdt het maximum aantal onderhoudsacties.` };
    }
    if (d.maintenance.reminders && (!Array.isArray(d.maintenance.reminders) || d.maintenance.reminders.length > MAX_REMINDERS_PER_DOSSIER)) {
      return { valid: false, error: `Dossier #${i + 1} overschrijdt het maximum aantal herinneringen.` };
    }
    if (d.repairs && (!Array.isArray(d.repairs) || d.repairs.length > MAX_REPAIRS_PER_DOSSIER)) {
      return { valid: false, error: `Dossier #${i + 1} overschrijdt het maximum aantal reparaties.` };
    }
  }

  return { valid: true };
}

/**
 * Atomically imports a backup payload into localStorage.
 * Builds resulting candidate array strictly field-by-field.
 * Resolves ID collisions with new random UUIDs.
 * If validation fails or storage quota is exceeded, writes nothing.
 */
export function importDossierBackup(backupInput, customStorage = null) {
  let parsed;

  if (typeof backupInput === 'string') {
    const byteLength = (typeof Buffer !== 'undefined')
      ? Buffer.byteLength(backupInput, 'utf8')
      : new TextEncoder().encode(backupInput).length;

    if (byteLength > MAX_BACKUP_BYTES) {
      return { success: false, error: 'Back-upbestand is te groot (maximaal 1 MB).' };
    }

    try {
      parsed = JSON.parse(backupInput);
    } catch {
      return { success: false, error: 'Ongeldig JSON-bestand.' };
    }
  } else if (backupInput && typeof backupInput === 'object') {
    parsed = backupInput;
  } else {
    return { success: false, error: 'Ongeldige invoer voor back-up.' };
  }

  const validation = validateBackupPayload(parsed);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const storage = getStorage(customStorage);
  if (!storage) {
    return { success: false, error: 'Opslag op dit apparaat niet beschikbaar.' };
  }

  const previousRaw = storage.getItem(DOSSIER_STORAGE_KEY_V2);
  const existing = loadDossiers(storage);
  const existingIdSet = new Set(existing.map((d) => d.dossier_id));
  const importedIdSet = new Set();

  const safeImported = [];

  for (const item of parsed.dossiers) {
    let candidateId = item.dossier_id || item.id;
    // Rule 30: Detect collision against existing storage and within backup set
    if (!candidateId || existingIdSet.has(candidateId) || importedIdSet.has(candidateId)) {
      candidateId = generateDossierId();
    }
    importedIdSet.add(candidateId);

    const cleanEvents = (Array.isArray(item.maintenance.events) ? item.maintenance.events : []).map((e) => ({
      id: e.id || ('event_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7)),
      date: isValidCalendarDate(e.date) ? e.date : getLocalTodayString(),
      type: MAINTENANCE_EVENT_TYPES[e.type] || MAINTENANCE_EVENT_TYPES.GENERAL_SERVICE,
      label: e.label ? String(e.label).trim().substring(0, MAX_LABEL_LENGTH) : 'Onderhoud uitgevoerd',
      note: e.note ? String(e.note).trim().substring(0, MAX_NOTE_LENGTH) : null,
      cost_eur: normalizeCostEur(e.cost_eur),
      parts_replaced: sanitizePartsReplacedList(e.parts_replaced),
      source: 'USER_PROVIDED'
    }));

    const cleanReminders = (Array.isArray(item.maintenance.reminders) ? item.maintenance.reminders : []).map((r) => ({
      id: r.id || ('rem_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7)),
      due_date: isValidCalendarDate(r.due_date) ? r.due_date : getLocalTodayString(),
      type: MAINTENANCE_EVENT_TYPES[r.type] || MAINTENANCE_EVENT_TYPES.GENERAL_SERVICE,
      label: r.label ? String(r.label).trim().substring(0, MAX_LABEL_LENGTH) : 'Gepland onderhoud',
      note: r.note ? String(r.note).trim().substring(0, MAX_NOTE_LENGTH) : null,
      source: 'USER_PROVIDED',
      completed: Boolean(r.completed),
      completed_at: isValidCalendarDate(r.completed_at) ? r.completed_at : null
    }));

    const cleanNotes = (Array.isArray(item.maintenance.notes) ? item.maintenance.notes : []).map((n) => ({
      id: n.id || ('note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7)),
      date: isValidCalendarDate(n.date) ? n.date : getLocalTodayString(),
      text: String(n.text || '').trim().substring(0, MAX_NOTE_LENGTH),
      category: n.category ? String(n.category).trim() : 'NOTE'
    }));

    const cleanRepairs = (Array.isArray(item.repairs) ? item.repairs : [])
      .slice(0, MAX_REPAIRS_PER_DOSSIER)
      .map(sanitizeRepairRecord)
      .filter(Boolean);

    const cleanDossier = serializeCanonicalDossier({
      schema_version: DOSSIER_SCHEMA_VERSION_V2,
      dossier_id: candidateId,
      id: candidateId,
      identity: {
        model_slug: String(item.identity.model_slug).trim().toLowerCase(),
        model_name: String(item.identity.model_name).trim(),
        variant: item.identity.variant ? String(item.identity.variant).trim().slice(0, 80) : null,
        variant_unconfirmed: Boolean(item.identity.variant_unconfirmed),
        category: item.identity.category ? String(item.identity.category).trim() : 'Onbekend',
        series_code: item.identity.series_code ? String(item.identity.series_code).trim() : null,
        identity_status: item.identity.identity_status,
        identity_source: item.identity.identity_source,
        official_product_name: item.identity.official_product_name ? String(item.identity.official_product_name).trim() : null,
        official_source: item.identity.official_source ? String(item.identity.official_source).trim() : null,
        verified_at: item.identity.verified_at ? String(item.identity.verified_at).trim() : null,
        canonical_model_id: item.identity.canonical_model_id ? String(item.identity.canonical_model_id).trim() : null,
        conflict: item.identity.conflict && typeof item.identity.conflict === 'object' ? item.identity.conflict : null
      },
      machine: {
        serial_number: item.machine.serial_number ? String(item.machine.serial_number).trim().substring(0, 30) : null,
        serial_status: item.machine.serial_status === SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED
          ? SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED
          : SERIAL_VERIFICATION_STATUSES.SERIAL_UNVERIFIED,
        nickname: item.machine.nickname ? String(item.machine.nickname).trim().substring(0, MAX_NICKNAME_LENGTH) : null,
        condition: item.machine.condition ? String(item.machine.condition).trim().slice(0, 40) : null,
        purchase_year: normalizeCalendarYear(item.machine.purchase_year),
        purchase_date: (typeof item.machine.purchase_date === 'string' && isValidCalendarDate(item.machine.purchase_date)) ? item.machine.purchase_date : null,
        usage_intensity: normalizeUsageIntensity(item.machine.usage_intensity),
        operating_hours: normalizeOperatingHours(item.machine.operating_hours),
        documents: sanitizeDocumentsList(item.machine.documents),
        purchase_proof: sanitizePurchaseProofRecord(item.machine.purchase_proof),
        owner_declared_year: normalizeCalendarYear(item.machine.owner_declared_year ?? item.machine.build_year),
        build_year_source: normalizeCalendarYear(item.machine.owner_declared_year ?? item.machine.build_year)
          ? BUILD_YEAR_SOURCES.OWNER_DECLARED
          : null,
        // Keep the import line above as the only source of the owner build year.
        verified_build_year: normalizeCalendarYear(item.machine.verified_build_year),
        estimated_build_year: normalizeCalendarYear(item.machine.estimated_build_year),
        production_period_start: normalizeCalendarYear(item.machine.production_period_start),
        production_period_end: normalizeCalendarYear(item.machine.production_period_end),
        factory_country: item.machine.factory_country ? String(item.machine.factory_country).trim() : null,
        factory_location: item.machine.factory_location ? String(item.machine.factory_location).trim() : null
      },
      maintenance: {
        last_service_date: (item.maintenance.last_service_date && isValidCalendarDate(item.maintenance.last_service_date))
          ? item.maintenance.last_service_date
          : null,
        notes: cleanNotes,
        events: cleanEvents,
        reminders: cleanReminders
      },
      repairs: cleanRepairs,
      created_at: item.created_at || new Date().toISOString()
    }, new Date().toISOString());

    safeImported.push(cleanDossier);
  }

  // Combined candidate list
  const totalCombined = existing.concat(safeImported).map((d) => serializeCanonicalDossier(d));

  if (totalCombined.length > MAX_DOSSIERS) {
    return { success: false, error: `Import zou het maximum van ${MAX_DOSSIERS} machines overschrijden.` };
  }

  // Atomic write with quota protection
  try {
    storage.setItem(DOSSIER_STORAGE_KEY_V2, JSON.stringify(totalCombined));
    return { success: true, importedCount: safeImported.length, totalCount: totalCombined.length };
  } catch (err) {
    try {
      if (previousRaw !== null) storage.setItem(DOSSIER_STORAGE_KEY_V2, previousRaw);
    } catch {}
    return { success: false, error: 'Import mislukt: onvoldoende opslagruimte op dit apparaat.' };
  }
}

/**
 * Hydrates official evidence at read-time using ONLY the model_slug.
 * NEVER transmits serial numbers, nicknames, purchase year, or notes.
 */
export async function hydrateDossierEvidence(dossier, fetchFn = null) {
  if (!dossier || !dossier.identity || !dossier.identity.model_slug) {
    return { success: false, error: 'Geen model-identiteit aanwezig.' };
  }

  const modelSlug = dossier.identity.model_slug;
  const fn = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);

  if (!fn) {
    return { success: false, error: 'Fetch API niet beschikbaar.' };
  }

  try {
    // Privacy guarantee: request contains ONLY the model_slug
    const url = `/api/decode?code=${encodeURIComponent(modelSlug)}`;
    const response = await fn(url);
    if (!response.ok) {
      return { success: false, error: 'Officiële gegevens tijdelijk niet beschikbaar' };
    }
    const data = await response.json();

    if (!data || !data.success) {
      return { success: false, error: 'Officiële gegevens tijdelijk niet beschikbaar' };
    }

    return {
      success: true,
      evidence: {
        model: data.model || dossier.identity.model_name,
        category: data.category || dossier.identity.category,
        seriesCode: data.seriesCode || dossier.identity.series_code || null,
        sourceStatus: data.sourceStatus,
        sourceStatusLabel: data.sourceStatusLabel,
        technicalSpecs: data.technicalSpecs || {},
        publicEvidenceFields: data.publicEvidenceFields || {},
        publicEvidenceFacts: data.publicEvidenceFacts || [],
        publicEvidenceSummary: data.publicEvidenceSummary || null,
        driveClassification: data.driveClassification || null,
        evidenceStatuses: data.evidenceStatuses || null
      }
    };
  } catch (err) {
    return { success: false, error: 'Officiële gegevens tijdelijk niet beschikbaar' };
  }
}

/**
 * Safe DOM text rendering helper: Sets textContent on an element.
 * Guaranteed zero innerHTML injection for user-provided data.
 */
export function setSafeText(element, text, fallback = '—') {
  if (!element) return;
  element.textContent = text !== null && text !== undefined && String(text).trim() !== '' ? String(text) : fallback;
}

/**
 * Enriches an existing saved machine dossier with a serial number.
 *
 * Rules:
 * 1. Validates serial number format.
 * 2. Checks for official serial anchors (MY STIHL lookup).
 * 3. If official anchor exists:
 *    - If anchor canonical model matches stored model:
 *      Enriches with exact variant name (e.g. "MS 440-Z 3/8\" RIM Magnum Motorsäge"),
 *      canonical model ID ("stihl_ms_440"), verification date ("2026-09-22"),
 *      and sets identity_status: "EXACT_MODEL_IDENTIFIED".
 *    - If anchor canonical model conflicts with stored model (e.g. stored "MS 260" vs anchor "MS 440"):
 *      Detects IDENTITY_CONFLICT. Does NOT silently overwrite stored model!
 *      Sets identity.conflict with audit details.
 * 4. If no official anchor:
 *    - Historical ranges (HISTORICAL_PRODUCTION_RANGE) NEVER overwrite user-confirmed model.
 *    - Adds serial number and plant info without modifying user model.
 */
export function enrichDossierWithSerial(dossierId, serialNumber, databaseOrResult = null, options = {}, customStorage = null) {
  if (!serialNumber || typeof serialNumber !== 'string') {
    return { success: false, error: 'Serienummer ontbreekt.' };
  }

  const cleanSerial = serialNumber.trim().replace(/[^a-zA-Z0-9]/g, '');
  if (cleanSerial.length < 8 || cleanSerial.length > 15) {
    return { success: false, error: 'Ongeldig serienummerformaat (8-15 tekens vereist).' };
  }

  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  // Resolve decode result
  let decodeResult = null;
  if (options && typeof options.decodeFn === 'function') {
    decodeResult = options.decodeFn(cleanSerial, databaseOrResult);
  } else if (databaseOrResult && typeof databaseOrResult.success === 'boolean') {
    decodeResult = databaseOrResult;
  } else if (databaseOrResult && typeof databaseOrResult === 'object') {
    // Check official_serial_anchors array
    const anchors = Array.isArray(databaseOrResult.official_serial_anchors) ? databaseOrResult.official_serial_anchors : [];
    const matchedAnchor = anchors.find((a) => a.serial_number === cleanSerial);
    if (matchedAnchor) {
      decodeResult = {
        success: true,
        cleaned: cleanSerial,
        exactModel: matchedAnchor.model_name,
        resolvedModel: matchedAnchor.canonical_model_id,
        officialAnchor: {
          serialNumber: matchedAnchor.serial_number,
          officialProductName: matchedAnchor.model_name,
          modelName: matchedAnchor.model_name,
          canonicalModelId: matchedAnchor.canonical_model_id,
          verifiedAt: matchedAnchor.verification_date || matchedAnchor.verified_at || null,
          source: matchedAnchor.source || 'MY_STIHL'
        }
      };
    }
  }

  const factoryDigit = cleanSerial.length >= 1 ? cleanSerial.charAt(0) : null;
  const plantRecord = (databaseOrResult && factoryDigit) ? resolvePlantRecord(databaseOrResult, factoryDigit) : null;
  const factoryInfo = plantRecord ? {
    code: factoryDigit,
    country: plantRecord.country_name || plantRecord.country || null,
    location: plantRecord.plant_location || plantRecord.location || null
  } : (decodeResult?.factory?.country ? decodeResult.factory : null);
  const officialAnchor = decodeResult?.officialAnchor || null;

  if (officialAnchor) {
    const anchorCanonical = String(officialAnchor.canonicalModelId || decodeResult?.resolvedModel || '').toLowerCase().replace(/^stihl[-_]/, '').replace(/_/g, '-');
    const storedSlug = String(target.identity.model_slug || '').toLowerCase().replace(/^stihl[-_]/, '').replace(/_/g, '-');
    const storedName = String(target.identity.model_name || '').toLowerCase().replace(/^stihl\s+/, '').replace(/\s+/g, '-');
    const anchorName = String(officialAnchor.officialProductName || officialAnchor.modelName || '').toLowerCase();

    // Check if anchor model matches stored model
    const isModelMatch = storedSlug === anchorCanonical ||
                         storedName === anchorCanonical ||
                         anchorName.includes(storedSlug) ||
                         (storedSlug === 'ms-440' && anchorCanonical === 'ms-440');

    if (isModelMatch) {
      // Clean official enrichment
      target.machine.serial_number = cleanSerial;
      target.identity.identity_status = IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED;
      target.identity.identity_source = 'OFFICIAL_STIHL_LOOKUP';
      target.identity.official_product_name = officialAnchor.officialProductName || officialAnchor.modelName;
      target.identity.verified_at = officialAnchor.verifiedAt || null;
      target.identity.official_source = officialAnchor.source || 'MY_STIHL';
      target.identity.canonical_model_id = officialAnchor.canonicalModelId;
      target.identity.conflict = null;

      // An officially verified build year is stored separately. It never
      // overwrites or upgrades the owner-declared build year.
      const officialBuildYear = normalizeCalendarYear(
        officialAnchor.buildYear ?? officialAnchor.build_year ?? null
      );
      if (officialBuildYear) {
        target.machine.verified_build_year = officialBuildYear;
      }

      if (factoryInfo) {
        target.machine.factory_country = factoryInfo.country || null;
        target.machine.factory_location = factoryInfo.location || factoryInfo.facility || null;
      }

      target.updated_at = new Date().toISOString();
      const saveRes = saveDossier(target, storage);
      return {
        success: true,
        status: 'ENRICHED_OFFICIAL',
        officialModel: target.identity.official_product_name,
        dossier: saveRes.dossier
      };
    } else {
      // CONFLICT: e.g. stored MS 260 vs official MS 440
      // Lookup canonical model details from database
      let canonicalModelName = null;
      let canonicalCategory = null;
      let canonicalSeriesCode = null;
      const db = databaseOrResult || (typeof window !== 'undefined' ? window.__STIHL_DB__ : null);
      if (db && db.models) {
        const canonicalId = officialAnchor.canonicalModelId;
        const dbModel = Array.isArray(db.models)
          ? db.models.find(m => m.id === canonicalId || m.model_id === canonicalId || m.slug === anchorCanonical)
          : (db.models[canonicalId] || db.models[anchorCanonical]);
        if (dbModel) {
          canonicalModelName = dbModel.model_name || dbModel.name;
          canonicalCategory = dbModel.category || null;
          canonicalSeriesCode = dbModel.series_code || null;
        }
      }
      if (!canonicalModelName) {
        canonicalModelName = anchorCanonical.toUpperCase().replace(/^STIHL-?/, '').replace(/-/g, ' ');
      }

      const conflictData = {
        has_conflict: true,
        status: 'IDENTITY_CONFLICT',
        conflicting_serial: cleanSerial,
        stored_model_name: target.identity.model_name,
        stored_model_slug: target.identity.model_slug,
        official_product_name: officialAnchor.officialProductName || officialAnchor.modelName,
        official_model_name: officialAnchor.officialProductName || officialAnchor.modelName,
        official_canonical_id: officialAnchor.canonicalModelId,
        canonical_model_name: canonicalModelName,
        canonical_category: canonicalCategory,
        canonical_series_code: canonicalSeriesCode,
        official_verified_at: officialAnchor.verifiedAt || null,
        detected_at: getLocalTodayString()
      };

      // NEVER silently overwrite stored model!
      target.identity.conflict = conflictData;
      target.updated_at = new Date().toISOString();
      saveDossier(target, storage);

      return {
        success: false,
        status: 'IDENTITY_CONFLICT',
        message: 'Het ingevoerde serienummer is door STIHL gekoppeld aan een ander model.',
        storedModel: target.identity.model_name,
        officialModel: conflictData.official_product_name,
        conflictingSerial: cleanSerial,
        dossier: target
      };
    }
  }

  // Regular serial number enrichment (non-official anchor)
  target.machine.serial_number = cleanSerial;
  if (factoryInfo) {
    target.machine.factory_country = factoryInfo.country || null;
    target.machine.factory_location = factoryInfo.location || factoryInfo.facility || null;
  }
  // Level-B supported range is stored as suggestion metadata only. It never
  // overwrites the confirmed model or promotes the serial to official evidence.
  const rangeSuggestion = (decodeResult && (decodeResult.suggestionOnly || decodeResult.identityStatus === 'PROBABLE_MODEL_SERIES' || decodeResult.modelIdentityStatus === 'PROBABLE_MODEL_SERIES'))
    ? sanitizeSerialRangeSuggestion(decodeResult.supportedRange || decodeResult.serialResolution?.supportedRange || decodeResult)
    : null;
  target.identity.serial_range_suggestion = rangeSuggestion;
  // Historical and supported ranges do NOT overwrite stored model!
  target.identity.conflict = null;
  target.updated_at = new Date().toISOString();
  const saveRes = saveDossier(target, storage);

  return {
    success: true,
    status: 'ENRICHED_SERIAL',
    dossier: saveRes.dossier
  };
}

/**
 * Explicitly resolves an identity conflict on a machine dossier.
 * Options:
 * - 'SWITCH_TO_OFFICIAL': Accepts the official STIHL identity and switches model.
 * - 'KEEP_STORED': Keeps the user-stored model and clears the conflicting serial attempt.
 */
export function resolveDossierConflict(dossierId, resolutionAction, customStorage = null, database = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };
  if (!target.identity.conflict || !target.identity.conflict.has_conflict) {
    return { success: false, error: 'Geen actief conflict gevonden voor dit dossier.' };
  }

  const conflict = target.identity.conflict;

  if (resolutionAction === 'SWITCH_TO_OFFICIAL') {
    const canonicalId = conflict.official_canonical_id;
    const newSlug = canonicalId ? canonicalId.replace(/^stihl[-_]/, '').replace(/_/g, '-') : target.identity.model_slug;

    let canonicalModelName = conflict.canonical_model_name || null;
    let canonicalCategory = conflict.canonical_category || target.identity.category;
    let canonicalSeriesCode = conflict.canonical_series_code || target.identity.series_code;

    const db = database || (typeof window !== 'undefined' ? window.__STIHL_DB__ : null);
    if (db && db.models) {
      const dbModel = Array.isArray(db.models)
        ? db.models.find(m => m.id === canonicalId || m.model_id === canonicalId || m.slug === newSlug)
        : (db.models[canonicalId] || db.models[newSlug]);
      if (dbModel) {
        canonicalModelName = dbModel.model_name || dbModel.name;
        if (dbModel.category) canonicalCategory = dbModel.category;
        if (dbModel.series_code) canonicalSeriesCode = dbModel.series_code;
      }
    }

    if (!canonicalModelName) {
      canonicalModelName = newSlug.toUpperCase().replace(/^STIHL-?/, '').replace(/-/g, ' ');
    }

    target.identity.model_slug = newSlug;
    target.identity.model_name = canonicalModelName;
    target.identity.canonical_model_id = canonicalId;
    target.identity.category = canonicalCategory;
    target.identity.series_code = canonicalSeriesCode;
    target.identity.official_product_name = conflict.official_product_name || conflict.official_model_name;
    target.identity.verified_at = conflict.official_verified_at || null;
    target.identity.identity_status = IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED;
    target.identity.identity_source = 'OFFICIAL_STIHL_LOOKUP';
    target.machine.serial_number = conflict.conflicting_serial;
    target.identity.conflict = null;
    target.updated_at = new Date().toISOString();
    return saveDossier(target, storage);
  }

  if (resolutionAction === 'KEEP_STORED') {
    target.identity.conflict = null;
    target.updated_at = new Date().toISOString();
    return saveDossier(target, storage);
  }

  return { success: false, error: 'Onbekende resolutie-actie.' };
}

/**
 * Updates editable machine & passport fields (variant, serial, condition, year, photos, share metadata).
 */
export function updateDossierFields(dossierId, updates = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  if (updates.variant !== undefined) {
    target.identity.variant = updates.variant ? String(updates.variant).trim().substring(0, 80) : null;
  }
  if (updates.variant_unconfirmed !== undefined) {
    target.identity.variant_unconfirmed = Boolean(updates.variant_unconfirmed);
    if (updates.variant_unconfirmed && target.identity.identity_status !== IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED) {
      target.identity.identity_status = IDENTITY_STATUSES.VARIANT_UNCONFIRMED;
    }
  }
  if (updates.serial_number !== undefined) {
    target.machine.serial_number = updates.serial_number ? String(updates.serial_number).trim().substring(0, 30) : null;
  }
  if (updates.serial_status !== undefined) {
    target.machine.serial_status = updates.serial_status === SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED
      ? SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED
      : SERIAL_VERIFICATION_STATUSES.SERIAL_UNVERIFIED;
  }
  if (updates.nickname !== undefined) {
    target.machine.nickname = updates.nickname ? String(updates.nickname).trim().substring(0, MAX_NICKNAME_LENGTH) : null;
  }
  if (updates.condition !== undefined) {
    target.machine.condition = updates.condition ? String(updates.condition).trim().substring(0, 40) : null;
  }
  // Build year and purchase year are written independently. No fallback and
  // no equality coupling between them.
  const buildYearUpdate = updates.build_year !== undefined
    ? updates.build_year
    : updates.owner_declared_year;
  if (buildYearUpdate !== undefined) {
    const check = validateBuildYearInput(buildYearUpdate);
    if (!check.valid) return { success: false, error: check.error };
    target.machine.owner_declared_year = check.year;
    target.machine.build_year_source = check.year ? BUILD_YEAR_SOURCES.OWNER_DECLARED : null;
  }
  if (updates.purchase_year !== undefined) {
    const check = validateYearInput(updates.purchase_year, { label: 'Aankoopjaar' });
    if (!check.valid) return { success: false, error: check.error };
    target.machine.purchase_year = check.year;
  }
  if (updates.purchase_date !== undefined) {
    const pd = updates.purchase_date ? String(updates.purchase_date).trim() : null;
    if (pd !== null && !isValidCalendarDate(pd)) {
      return { success: false, error: 'Ongeldige aankoopdatum.' };
    }
    target.machine.purchase_date = pd;
    if (pd && !target.machine.purchase_year && updates.purchase_year === undefined) {
      target.machine.purchase_year = Number(pd.slice(0, 4));
    }
  }
  if (updates.usage_intensity !== undefined) {
    target.machine.usage_intensity = normalizeUsageIntensity(updates.usage_intensity);
  }
  if (updates.operating_hours !== undefined) {
    target.machine.operating_hours = normalizeOperatingHours(updates.operating_hours);
  }
  if (updates.documents !== undefined) {
    target.machine.documents = sanitizeDocumentsList(updates.documents);
  }
  if (updates.purchase_proof !== undefined) {
    target.machine.purchase_proof = sanitizePurchaseProofRecord(updates.purchase_proof);
  }
  if (Array.isArray(updates.repairs)) {
    target.repairs = updates.repairs.slice(0, MAX_REPAIRS_PER_DOSSIER).map((r) => sanitizeRepairRecord(r)).filter(Boolean);
  }
  if (Array.isArray(updates.photos)) {
    target.machine.photos = updates.photos
      .filter((p) => typeof p === 'string' && /^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(p) && p.length <= 350000)
      .slice(0, 3);
  }
  if (updates.share !== undefined) {
    target.share = updates.share && typeof updates.share === 'object' ? { ...updates.share } : null;
  }
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Adds a structured repair / guided diagnosis record to a machine dossier.
 */
export function addRepairRecord(dossierId, payload = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  if (!Array.isArray(target.repairs)) target.repairs = [];
  if (target.repairs.length >= MAX_REPAIRS_PER_DOSSIER) {
    return { success: false, error: `Maximum van ${MAX_REPAIRS_PER_DOSSIER} reparatierecords bereikt.` };
  }

  const sanitized = sanitizeRepairRecord(payload);
  if (!sanitized) return { success: false, error: 'Ongeldige reparatiegegevens.' };

  target.repairs.push(sanitized);
  target.repairs.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  target.updated_at = new Date().toISOString();
  const saved = saveDossier(target, storage);
  return saved.success ? { ...saved, repair: sanitized } : saved;
}

/**
 * Updates an existing repair / guided diagnosis record (resume/close/edit).
 */
export function updateRepairRecord(dossierId, repairId, updates = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target || !Array.isArray(target.repairs)) return { success: false, error: 'Dossier niet gevonden.' };

  const idx = target.repairs.findIndex((r) => r.id === repairId);
  if (idx < 0) return { success: false, error: 'Reparatierecord niet gevonden.' };

  const current = target.repairs[idx];
  const merged = sanitizeRepairRecord({
    ...current,
    ...updates,
    id: current.id,
    updated_at: new Date().toISOString()
  });
  if (!merged) return { success: false, error: 'Ongeldige reparatiegegevens.' };

  target.repairs[idx] = merged;
  target.repairs.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  target.updated_at = new Date().toISOString();
  const saved = saveDossier(target, storage);
  return saved.success ? { ...saved, repair: merged } : saved;
}

/**
 * Deletes a repair record from a dossier.
 */
export function deleteRepairRecord(dossierId, repairId, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target || !Array.isArray(target.repairs)) return { success: false, error: 'Dossier niet gevonden.' };

  target.repairs = target.repairs.filter((r) => r.id !== repairId);
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Adds a document reference to a dossier (metadata only, no raw uploaded file binary).
 */
export function addDossierDocument(dossierId, docPayload = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  const currentDocs = Array.isArray(target.machine?.documents)
    ? target.machine.documents
    : (Array.isArray(target.documents) ? target.documents : []);
  if (currentDocs.length >= MAX_DOCUMENTS_PER_DOSSIER) {
    return { success: false, error: `Maximum van ${MAX_DOCUMENTS_PER_DOSSIER} documenten bereikt.` };
  }

  const nextSanitized = sanitizeDocumentsList([...currentDocs, docPayload]);
  if (nextSanitized.length === currentDocs.length) {
    return { success: false, error: 'Documenttitel is verplicht.' };
  }

  target.machine.documents = nextSanitized;
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Removes a document reference from a dossier.
 */
export function deleteDossierDocument(dossierId, docId, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  const currentDocs = Array.isArray(target.machine?.documents)
    ? target.machine.documents
    : (Array.isArray(target.documents) ? target.documents : []);
  target.machine.documents = currentDocs.filter((d) => d.id !== docId);
  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}

/**
 * Applies a manually confirmed purchase-proof pilot extraction to an existing dossier.
 * Guarantees purchase proof NEVER elevates official_serial_verified / serial_status.
 */
export function applyPurchaseProofToDossier(dossierId, proofInput = {}, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'Opslaan op dit apparaat is niet beschikbaar.' };

  const existing = loadDossiers(storage);
  const target = existing.find((d) => d.dossier_id === dossierId || d.id === dossierId);
  if (!target) return { success: false, error: 'Dossier niet gevonden.' };

  const sanitizedProof = sanitizePurchaseProofRecord({
    ...proofInput,
    confirmation_status: 'USER_CONFIRMED',
    official_serial_verified: false
  });
  if (!sanitizedProof) return { success: false, error: 'Ongeldige aankoopbewijsgegevens.' };

  target.machine.purchase_proof = sanitizedProof;
  if (sanitizedProof.extracted_purchase_date) {
    target.machine.purchase_date = sanitizedProof.extracted_purchase_date;
    target.machine.purchase_year = sanitizedProof.extracted_purchase_year;
  } else if (sanitizedProof.extracted_purchase_year) {
    target.machine.purchase_year = sanitizedProof.extracted_purchase_year;
  }

  if (proofInput.confirmed_serial_number) {
    const cleanSerial = String(proofInput.confirmed_serial_number).trim().slice(0, 30);
    if (cleanSerial) {
      target.machine.serial_number = cleanSerial;
      if (target.machine.serial_status !== SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED) {
        target.machine.serial_status = SERIAL_VERIFICATION_STATUSES.SERIAL_UNVERIFIED;
      }
    }
  }

  target.updated_at = new Date().toISOString();
  return saveDossier(target, storage);
}
