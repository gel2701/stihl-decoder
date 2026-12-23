/**
 * src/passport/MachineGarage.js
 * Phase 131A — Mijn Machinegarage aggregator (browser-safe, pure).
 *
 * Brings the existing building blocks together without replacing them:
 *   - MachineDossierManager: local dossiers, reminders and effective service date
 *   - PassportMaintenanceIntelligence: evidence-separated personal maintenance plan
 *   - calendar export: existing RFC 5545 generator (no serial numbers / notes)
 *
 * Email reminders are DESIGN ONLY in this phase. Preferences can be stored
 * locally with explicit opt-in metadata, but no email is sent, no server
 * endpoint exists and commercial mail is always false.
 */

import {
  REMINDER_STATES,
  SOON_WINDOW_DAYS,
  evaluateReminderState,
  isWithinSoonWindow,
  calculateEffectiveLastServiceDate,
  calculateDossierTotalCostEur
} from '../components/MachineDossierManager.js';
import {
  buildPersonalMaintenancePlan,
  generatePassportMaintenancePlanIcs
} from './PassportMaintenanceIntelligence.js';
import { prioritizeMaintenanceParts } from '../parts/MaintenancePartPriority.js';

export const MACHINEGARAGE_SCHEMA_VERSION = 'machinegarage-v1';
export const MACHINEGARAGE_REMINDER_PREFS_KEY = 'stihl_machinegarage_reminder_prefs_v1';
export const MACHINEGARAGE_REMINDER_CONSENT_VERSION = 'machinegarage-email-2026-12';
export const MACHINEGARAGE_EMAIL_DELIVERY_ENABLED = false;
export const MACHINEGARAGE_COMMERCIAL_MAIL_ENABLED = false;

export const MACHINEGARAGE_FEATURE_STATUS = Object.freeze({
  aggregation: 'IMPLEMENTED_PURE_MODULE',
  calendar_export: 'IMPLEMENTED_REUSES_PASSPORT_ICS',
  local_reminder_preferences: 'IMPLEMENTED_LOCAL_ONLY',
  email_delivery: 'NOT_IMPLEMENTED_DESIGN_ONLY',
  commercial_mail: 'DISABLED'
});

function isGermanLocale(locale) {
  return String(locale || '').toLowerCase().startsWith('de');
}

function validIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function getDossierMachine(dossier) {
  return dossier && typeof dossier === 'object' && dossier.machine && typeof dossier.machine === 'object'
    ? dossier.machine
    : {};
}

function getModelContext(modelContextBySlug, slug) {
  if (!modelContextBySlug || !slug) return {};
  const value = modelContextBySlug[slug];
  return value && typeof value === 'object' ? value : {};
}

function getVerifiedOffers(item) {
  const raw = Array.isArray(item?.available_offers)
    ? item.available_offers
    : (Array.isArray(item?.offers) ? item.offers : []);
  return raw.filter((offer) => offer && typeof offer === 'object' && typeof offer.url === 'string' && offer.url);
}

function positiveYear(value) {
  const num = Number(value);
  return Number.isInteger(num) && num >= 1900 && num <= 2100 ? num : null;
}

/**
 * Keeps official confirmed build year and user-declared build year separated.
 * A user-declared year is never upgraded to an official value.
 */
function buildYearEvidence(machine) {
  const confirmed = positiveYear(machine?.verified_build_year);
  const declared = positiveYear(machine?.owner_declared_year ?? machine?.build_year);
  const value = confirmed ?? declared;
  return {
    value,
    source: confirmed ? 'OFFICIAL_VERIFIED' : (declared ? 'OWNER_DECLARED' : null),
    verified_build_year: confirmed,
    owner_declared_year: declared
  };
}

function normalizeMaintenanceHistory(dossier) {
  const events = Array.isArray(dossier?.maintenance?.events) ? dossier.maintenance.events : [];
  return events
    .filter((ev) => ev && typeof ev === 'object' && typeof ev.date === 'string')
    .map((ev) => ({
      date: ev.date,
      type: ev.type || 'GENERAL_SERVICE',
      label: String(ev.label || '').slice(0, 100),
      cost_eur: Number.isFinite(Number(ev.cost_eur)) && ev.cost_eur !== null && ev.cost_eur !== undefined
        ? Number(Number(ev.cost_eur).toFixed(2))
        : null
    }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 5);
}

function buildRelevantParts(serviceKits = [], repairLinks = []) {
  const out = [];
  const seen = new Set();

  // Official STIHL service kits first (fitment comes from the existing registry).
  for (const kit of (Array.isArray(serviceKits) ? serviceKits : [])) {
    const partNumber = kit?.part_number;
    if (!partNumber || seen.has(partNumber)) continue;
    const offers = getVerifiedOffers(kit);
    if (offers.length === 0) continue;
    seen.add(partNumber);
    out.push({
      part_number: partNumber,
      part_number_display: kit.part_number_display || kit.part_number_formatted || partNumber,
      part_name: String(kit.title || `Service Kit ${kit.kit_number || ''}`).trim(),
      kit_number: kit.kit_number || null,
      is_service_kit: true,
      available_offers: offers.slice(0, 2)
    });
    if (out.length >= 4) break;
  }

  // Then wear/maintenance parts from the existing model fitment links. Only
  // entries with an offer from the existing verified affiliate engine are kept.
  const prioritized = prioritizeMaintenanceParts(
    (Array.isArray(repairLinks) ? repairLinks : []).filter((link) => link && link.part_number && getVerifiedOffers(link).length > 0)
  );
  for (const link of prioritized) {
    if (out.length >= 6) break;
    if (seen.has(link.part_number)) continue;
    seen.add(link.part_number);
    out.push({
      part_number: link.part_number,
      part_number_display: link.part_number_display || link.part_number,
      part_name: String(link.part_name || link.spec_label || link.part_number).trim(),
      kit_number: null,
      is_service_kit: false,
      corroborated_by_fitment: Boolean(link.corroborated_by_fitment),
      available_offers: getVerifiedOffers(link).slice(0, 2)
    });
  }
  return out;
}

function normalizeReminders(dossier, todayStr) {
  const reminders = Array.isArray(dossier?.maintenance?.reminders) ? dossier.maintenance.reminders : [];
  return reminders
    .filter((reminder) => reminder && typeof reminder === 'object')
    .map((reminder) => {
      const state = evaluateReminderState(reminder, todayStr);
      const dueDate = reminder.due_date || null;
      const isSoon = state === REMINDER_STATES.GEPLAND
        && isWithinSoonWindow(dueDate, todayStr, SOON_WINDOW_DAYS);
      let garageState = 'PLANNED';
      if (state === REMINDER_STATES.AFGEROND) garageState = 'COMPLETED';
      else if (state === REMINDER_STATES.VERLOPEN) garageState = 'OVERDUE';
      else if (state === REMINDER_STATES.VANDAAG) garageState = 'DUE_TODAY';
      else if (isSoon) garageState = 'SOON';
      return {
        id: reminder.id || null,
        label: reminder.label || reminder.type || '',
        due_date: dueDate,
        state: garageState,
        completed: Boolean(reminder.completed)
      };
    });
}

/**
 * Builds the unified garage view for a list of dossiers.
 *
 * @param {Object} [options]
 * @param {Array<Object>} [options.dossiers]
 * @param {Object<string, Object>} [options.modelContextBySlug] optional canonical model context consumed by buildPersonalMaintenancePlan
 * @param {string} [options.locale]
 * @param {string} [options.todayStr]
 */
export function buildMachineGarage({
  dossiers = [],
  modelContextBySlug = {},
  locale = 'nl-NL',
  todayStr = null
} = {}) {
  const today = validIsoDate(todayStr) ? todayStr : new Date().toISOString().slice(0, 10);
  const list = Array.isArray(dossiers) ? dossiers.filter((dossier) => dossier && typeof dossier === 'object') : [];
  const machines = [];

  for (const dossier of list) {
    const machine = getDossierMachine(dossier);
    const identity = dossier && typeof dossier.identity === 'object' && dossier.identity ? dossier.identity : {};
    const modelSlug = String(machine.model_slug || identity.model_slug || dossier.model_slug || '').trim();
    const modelName = String(machine.model_name || identity.model_name || dossier.model_name || modelSlug || (isGermanLocale(locale) ? 'Maschine' : 'Machine')).trim();
    const nickname = String(machine.nickname || dossier.nickname || '').trim() || null;
    const context = getModelContext(modelContextBySlug, modelSlug);
    const effectiveLastServiceDate = calculateEffectiveLastServiceDate(dossier);
    const planInput = {
      modelSlug,
      modelName,
      category: context.category || machine.category || '',
      driveClassification: context.driveClassification || null,
      technicalSpecs: context.technicalSpecs || {},
      repairIntelligence: context.repairIntelligence || {},
      dossier: {
        ...dossier,
        effective_last_service_date: effectiveLastServiceDate
      },
      serviceKits: Array.isArray(context.serviceKits) ? context.serviceKits : [],
      repairLinks: Array.isArray(context.repairLinks) ? context.repairLinks : [],
      locale,
      todayStr: today
    };
    const plan = buildPersonalMaintenancePlan(planInput);
    const reminders = normalizeReminders(dossier, today);
    const repairs = Array.isArray(dossier.repairs) ? dossier.repairs.filter((repair) => repair && typeof repair === 'object') : [];
    const openRepairItems = repairs
      .filter((repair) => ['OPEN', 'IN_PROGRESS', 'UNRESOLVED'].includes(String(repair.status || '').toUpperCase()))
      .map((repair) => ({
        id: repair.id || null,
        date: repair.date || null,
        status: String(repair.status || 'OPEN').toUpperCase(),
        symptom_title: String(repair.symptom_title || '').slice(0, 140),
        cost_eur: repair.cost_eur !== null && repair.cost_eur !== undefined && Number.isFinite(Number(repair.cost_eur))
          ? Number(Number(repair.cost_eur).toFixed(2))
          : null
      }));
    const openRepairs = openRepairItems.length;
    const calendarDate = plan.next_scheduled_reminder?.due_date
      || plan.suggested_planning_check?.suggested_date
      || null;
    const maintenanceHistory = normalizeMaintenanceHistory(dossier);
    const relevantParts = buildRelevantParts(context.serviceKits, context.repairLinks);

    machines.push({
      dossier_id: dossier.id || dossier.dossier_id || null,
      model_slug: modelSlug || null,
      model_name: modelName,
      nickname,
      display_name: nickname || modelName,
      identity_status: identity.identity_status || machine.identity_status || dossier.identity_status || null,
      identity_source: identity.identity_source || machine.identity_source || dossier.identity_source || null,
      serial_status: machine.serial_status || dossier.serial_status || null,
      has_serial: Boolean(machine.serial_number || dossier.serial_number),
      build_year: buildYearEvidence(machine),
      effective_last_service_date: effectiveLastServiceDate,
      maintenance_urgency_status: plan.service_urgency_status,
      has_official_intervals: Boolean(plan.has_official_intervals),
      next_reminder: plan.next_scheduled_reminder || null,
      next_calendar_date: validIsoDate(calendarDate) ? calendarDate : null,
      reminders_due: reminders.filter((reminder) => reminder.state === 'OVERDUE' || reminder.state === 'DUE_TODAY').length,
      reminders_soon: reminders.filter((reminder) => reminder.state === 'SOON').length,
      reminders,
      open_repairs: openRepairs,
      open_repair_items: openRepairItems,
      maintenance_events_count: Array.isArray(dossier?.maintenance?.events) ? dossier.maintenance.events.length : 0,
      maintenance_history: maintenanceHistory,
      last_maintenance_event: maintenanceHistory[0] || null,
      total_cost_eur: calculateDossierTotalCostEur(dossier),
      calendar_export_available: validIsoDate(calendarDate),
      relevant_parts: relevantParts,
      plan
    });
  }

  const urgencyRank = {
    OVERDUE: 0,
    DUE_FOR_PLANNING: 1,
    SOON: 2,
    ON_TRACK: 3,
    NO_PLAN: 4
  };
  machines.sort((a, b) => {
    const rankDiff = (urgencyRank[a.maintenance_urgency_status] ?? 9) - (urgencyRank[b.maintenance_urgency_status] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    return String(a.display_name).localeCompare(String(b.display_name));
  });

  return {
    schema_version: MACHINEGARAGE_SCHEMA_VERSION,
    generated_for_date: today,
    locale: isGermanLocale(locale) ? 'de-DE' : 'nl-NL',
    email_delivery_enabled: MACHINEGARAGE_EMAIL_DELIVERY_ENABLED,
    commercial_mail_enabled: MACHINEGARAGE_COMMERCIAL_MAIL_ENABLED,
    summary: {
      machine_count: machines.length,
      overdue_reminders: machines.reduce((sum, item) => sum + item.reminders_due, 0),
      soon_reminders: machines.reduce((sum, item) => sum + item.reminders_soon, 0),
      open_repairs: machines.reduce((sum, item) => sum + item.open_repairs, 0),
      total_cost_eur: Number(machines.reduce((sum, item) => sum + item.total_cost_eur, 0).toFixed(2)),
      machines_with_calendar_export: machines.filter((item) => item.calendar_export_available).length,
      machines_with_relevant_parts: machines.filter((item) => item.relevant_parts.length > 0).length,
      email_reminders_enabled: false,
      commercial_mail_enabled: false
    },
    machines
  };
}

/**
 * Reuses the existing passport maintenance-plan .ics generator. Never includes
 * serial numbers, notes or commercial content.
 */
export function buildMachineGarageCalendarIcs({
  dossier,
  modelContext = {},
  locale = 'nl-NL',
  todayStr = null,
  uidOverride = null,
  dtstampOverride = null
} = {}) {
  if (!dossier || typeof dossier !== 'object') return null;
  const garage = buildMachineGarage({
    dossiers: [dossier],
    modelContextBySlug: dossier.model_slug ? { [dossier.model_slug]: modelContext } : {},
    locale,
    todayStr
  });
  const machine = garage.machines[0];
  if (!machine || !machine.next_calendar_date) return null;
  const taskTitle = machine.next_reminder?.label || machine.plan?.suggested_planning_check?.label || '';
  return generatePassportMaintenancePlanIcs({
    modelName: machine.model_name,
    dueDate: machine.next_calendar_date,
    taskTitle,
    locale,
    uidOverride,
    dtstampOverride
  });
}

/**
 * Default local reminder preferences: everything off, no email, no commercial
 * mailing. A user must opt in explicitly in a later phase.
 */
export function defaultReminderPreferences() {
  return {
    schema_version: 1,
    email_enabled: false,
    email: null,
    consent_version: null,
    consent_recorded_at: null,
    lead_days: 14,
    commercial_mail_enabled: false
  };
}

function isValidEmail(value) {
  return typeof value === 'string'
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Validates a privacy-minimal reminder preference object. Unknown keys are
 * dropped; commercial mail is always false; email requires explicit consent
 * metadata. No network or mail transport is touched.
 */
export function validateReminderPreferences(input) {
  const errors = [];
  const prefs = defaultReminderPreferences();
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['PREFERENCES_OBJECT_REQUIRED'], preferences: prefs };
  }
  if (input.email_enabled !== undefined) {
    if (typeof input.email_enabled !== 'boolean') errors.push('EMAIL_ENABLED_MUST_BE_BOOLEAN');
    else prefs.email_enabled = input.email_enabled;
  }
  if (input.lead_days !== undefined) {
    const lead = Number(input.lead_days);
    if (!Number.isInteger(lead) || lead < 1 || lead > 60) errors.push('LEAD_DAYS_OUT_OF_RANGE_1_60');
    else prefs.lead_days = lead;
  }
  if (input.commercial_mail_enabled === true) {
    errors.push('COMMERCIAL_MAIL_NOT_ALLOWED');
  }
  prefs.commercial_mail_enabled = false;

  if (input.email_enabled === true) {
    if (!isValidEmail(input.email)) errors.push('VALID_OPT_IN_EMAIL_REQUIRED');
    else prefs.email = String(input.email).trim().toLowerCase();
    if (input.consent_version !== MACHINEGARAGE_REMINDER_CONSENT_VERSION) {
      errors.push('EXPLICIT_CONSENT_VERSION_REQUIRED');
    } else {
      prefs.consent_version = MACHINEGARAGE_REMINDER_CONSENT_VERSION;
    }
    const recorded = input.consent_recorded_at;
    if (typeof recorded !== 'string' || Number.isNaN(Date.parse(recorded))) {
      errors.push('CONSENT_TIMESTAMP_REQUIRED');
    } else {
      prefs.consent_recorded_at = new Date(recorded).toISOString();
    }
  } else {
    prefs.email = null;
    prefs.consent_version = null;
    prefs.consent_recorded_at = null;
  }

  return { valid: errors.length === 0, errors, preferences: prefs };
}

export function loadReminderPreferences(customStorage = null) {
  const defaults = defaultReminderPreferences();
  try {
    const storage = customStorage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
    if (!storage || typeof storage.getItem !== 'function') return defaults;
    const raw = storage.getItem(MACHINEGARAGE_REMINDER_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const validated = validateReminderPreferences(parsed);
    return validated.valid ? validated.preferences : defaults;
  } catch {
    return defaults;
  }
}

export function saveReminderPreferences(customStorage, input) {
  const validated = validateReminderPreferences(input);
  if (!validated.valid) return { success: false, errors: validated.errors, preferences: defaultReminderPreferences() };
  try {
    const storage = customStorage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
    if (!storage || typeof storage.setItem !== 'function') {
      return { success: false, errors: ['STORAGE_NOT_AVAILABLE'], preferences: validated.preferences };
    }
    storage.setItem(MACHINEGARAGE_REMINDER_PREFS_KEY, JSON.stringify(validated.preferences));
    return { success: true, errors: [], preferences: validated.preferences };
  } catch {
    return { success: false, errors: ['STORAGE_WRITE_FAILED'], preferences: validated.preferences };
  }
}

/**
 * Design contract for future optional service reminders. No sender, no
 * marketing consent and no server-side email storage exists in Phase 131A.
 */
export function describeEmailReminderPolicy(locale = 'nl-NL') {
  const isGerman = isGermanLocale(locale);
  return {
    delivery_enabled: false,
    commercial_mail_enabled: false,
    opt_in: true,
    double_opt_in_required_before_delivery: true,
    purpose: isGerman ? 'Nur persönliche Wartungserinnerungen' : 'Alleen persoonlijke onderhoudsherinneringen',
    data_minimisation: ['email', 'consent_version', 'consent_recorded_at', 'lead_days'],
    explicitly_excluded: ['serial_number', 'notes', 'documents', 'purchase_history', 'marketing_profile'],
    unsubscribe: isGerman ? 'Jederzeit mit einem Klick (Link in jeder E-Mail)' : 'Altijd met één klik (link in elke e-mail)',
    commercial_mail: isGerman
      ? 'Nicht aktiviert; kommerzielle E-Mails erfordern eine separate, ausdrückliche Einwilligung.'
      : 'Niet geactiveerd; commerciële e-mails vereisen een aparte, expliciete toestemming.',
    local_storage_only: true,
    feature_status: MACHINEGARAGE_FEATURE_STATUS
  };
}
