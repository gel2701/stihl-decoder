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
import { PART_COMPATIBILITY, computeCompatibilityStatus } from '../parts/PersonalPartsList.js';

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
  commercial_mail: 'DISABLED',
  personal_parts_list: 'IMPLEMENTED_LOCAL_ONLY',
  parts_watch: 'IMPLEMENTED_LOCAL_ONLY',
  personal_maintenance_tasks: 'IMPLEMENTED_LOCAL_ONLY'
});

export const MACHINEGARAGE_EMAIL_MESSAGE_CLASSES = Object.freeze({
  SERVICE: Object.freeze({
    id: 'SERVICE',
    requires_separate_opt_in: true,
    default_enabled: false,
    types: Object.freeze(['maintenance_reminder', 'parts_availability_notification', 'personal_parts_overview']),
    purpose: 'Transactionele serviceberichten die de gebruiker zelf heeft aangevraagd.'
  }),
  COMMERCIAL: Object.freeze({
    id: 'COMMERCIAL',
    requires_separate_opt_in: true,
    default_enabled: false,
    types: Object.freeze(['offer_digest', 'promotion', 'newsletter']),
    purpose: 'Commerciële communicatie; nooit standaard aan en nooit gekoppeld aan service-toestemming.'
  })
});

export const MACHINEGARAGE_EMAIL_RETENTION_POLICY = Object.freeze({
  provider_configured: false,
  active_delivery: false,
  double_opt_in_required: true,
  separate_consent_per_message_class: true,
  withdrawal: 'Altijd en zonder opgave van redenen; intrekking werkt direct en blokkeert verdere verzending.',
  unsubscribe: 'Unieke, niet-raadbare uitschrijflink per berichtklasse; één klik, zonder inloggen.',
  retention: {
    unconfirmed_opt_in_days: 7,
    consent_and_preferences_after_withdrawal_days: 30,
    delivery_logs_days: 30,
    bounced_or_complained_days: 7,
    availability_queue_days: 90
  },
  deletion: 'Verwijdering van e-mailadres en voorkeuren op verzoek; alleen een gehashte suppressie-sleutel (zonder e-mailadres) blijft maximaal 90 dagen om ongewenste herinschrijving te voorkomen.',
  minimal_storage: ['email', 'consent_version', 'consent_recorded_at', 'message_class', 'verified_at', 'withdrawn_at'],
  explicitly_excluded: ['serial_number', 'notes', 'dossier_content', 'documents', 'purchase_history', 'marketing_profile', 'part_list_contents']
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
  todayStr = null,
  savedParts = [],
  watchlist = [],
  personalTasks = []
} = {}) {
  const today = validIsoDate(todayStr) ? todayStr : new Date().toISOString().slice(0, 10);
  const list = Array.isArray(dossiers) ? dossiers.filter((dossier) => dossier && typeof dossier === 'object') : [];
  const safeSavedParts = Array.isArray(savedParts) ? savedParts.filter((item) => item && typeof item === 'object') : [];
  const safeWatchlist = Array.isArray(watchlist) ? watchlist.filter((item) => item && typeof item === 'object') : [];
  const safePersonalTasks = Array.isArray(personalTasks) ? personalTasks.filter((item) => item && typeof item === 'object') : [];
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
    const dossierId = dossier.id || dossier.dossier_id || null;
    const modelSlugLower = modelSlug.toLowerCase();
    const machineSavedParts = safeSavedParts
      .filter((item) => {
        if (item.machine_ref) return Boolean(dossierId && item.machine_ref === dossierId);
        const itemSlug = String(item.model_slug || '').toLowerCase();
        return Boolean(modelSlugLower && itemSlug && itemSlug === modelSlugLower);
      })
      .map((item) => {
        // Compatibility is never upgraded here: only a proven fitment link or an
        // explicitly stored proof counts. Missing proof stays explicitly unproven.
        const compatibility = computeCompatibilityStatus({
          modelSlug: modelSlugLower,
          modelName,
          provenModelSlugs: item.proven_model_slugs || [],
          provenModelNames: item.proven_model_names || [],
          requestedStatus: item.compatibility_status || null
        });
        return {
          id: item.id || null,
          part_number: String(item.part_number || ''),
          part_name: item.part_name || null,
          quantity: Number(item.quantity) || 1,
          status: item.status || 'SAVED',
          compatibility_status: item.compatibility_status === PART_COMPATIBILITY.CONFIRMED_BY_FITMENT && compatibility !== PART_COMPATIBILITY.CONFIRMED_BY_FITMENT
            ? PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL
            : (item.compatibility_status || compatibility),
          note: item.note || null,
          added_at: item.added_at || null,
          variant: item.variant || null
        };
      });
    const machineWatchlist = safeWatchlist
      .filter((item) => item.model_slug && String(item.model_slug).toLowerCase() === modelSlugLower)
      .map((item) => ({
        id: item.id || null,
        part_number: String(item.part_number || ''),
        part_name: item.part_name || null,
        status: item.status || 'NO_VERIFIED_OFFER',
        market: item.market || 'NL',
        last_checked_at: item.last_checked_at || null
      }));
    const machineTasks = safePersonalTasks
      .filter((task) => {
        const taskSlug = String(task.model_slug || '').toLowerCase();
        const taskRef = task.machine_ref || null;
        if (taskRef) return Boolean(dossierId && taskRef === dossierId);
        return Boolean(taskSlug && modelSlugLower && taskSlug === modelSlugLower);
      })
      .map((task) => ({
        id: task.id || null,
        label: String(task.label || '').slice(0, 140),
        due_date: validIsoDate(task.due_date) ? task.due_date : null,
        status: task.status === 'COMPLETED' ? 'COMPLETED' : 'PLANNED',
        source: 'USER_PLANNED',
        official_interval: false,
        cost_eur: Number.isFinite(Number(task.cost_eur)) && task.cost_eur !== null && task.cost_eur !== undefined ? Number(Number(task.cost_eur).toFixed(2)) : null,
        completed_at: task.completed_at || null,
        part_numbers: Array.isArray(task.part_numbers) ? task.part_numbers.map(String).filter(Boolean) : []
      }));
    const personalTasksPlanned = machineTasks.filter((task) => task.status === 'PLANNED');
    const personalTasksCompleted = machineTasks.filter((task) => task.status === 'COMPLETED');
    const personalTasksCost = Number(personalTasksCompleted.reduce((sum, task) => sum + (Number(task.cost_eur) || 0), 0).toFixed(2));
    const openSavedParts = machineSavedParts.filter((item) => item.status !== 'INSTALLED');

    machines.push({
      dossier_id: dossier.id || dossier.dossier_id || null,
      model_slug: modelSlug || null,
      model_name: modelName,
      nickname,
      display_name: nickname || modelName,
      identity_status: identity.identity_status || machine.identity_status || dossier.identity_status || null,
      identity_source: identity.identity_source || machine.identity_source || dossier.identity_source || null,
      serial_range_suggestion: identity.serial_range_suggestion || machine.serial_range_suggestion || dossier.serial_range_suggestion || null,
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
      saved_parts: machineSavedParts,
      saved_parts_count: machineSavedParts.length,
      open_saved_parts: openSavedParts.length,
      open_saved_parts_items: openSavedParts,
      watched_parts: machineWatchlist,
      watched_parts_count: machineWatchlist.length,
      personal_tasks: {
        planned: personalTasksPlanned,
        completed: personalTasksCompleted,
        planned_count: personalTasksPlanned.length,
        completed_count: personalTasksCompleted.length,
        total_cost_eur: personalTasksCost,
        source: 'USER_PLANNED_ONLY',
        official_intervals_separate: true
      },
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
      saved_parts_total: machines.reduce((sum, item) => sum + item.saved_parts_count, 0),
      open_saved_parts_total: machines.reduce((sum, item) => sum + item.open_saved_parts, 0),
      machines_with_saved_parts: machines.filter((item) => item.saved_parts_count > 0).length,
      watched_parts_total: machines.reduce((sum, item) => sum + item.watched_parts_count, 0),
      personal_tasks_planned: machines.reduce((sum, item) => sum + item.personal_tasks.planned_count, 0),
      personal_tasks_completed: machines.reduce((sum, item) => sum + item.personal_tasks.completed_count, 0),
      personal_tasks_total_cost_eur: Number(machines.reduce((sum, item) => sum + item.personal_tasks.total_cost_eur, 0).toFixed(2)),
      unsupported_saved_parts: safeSavedParts.filter((item) => !list.some((dossier) => {
        const did = dossier.id || dossier.dossier_id || null;
        const dSlug = String(dossier?.identity?.model_slug || dossier?.machine?.model_slug || dossier?.model_slug || '').toLowerCase();
        if (item.machine_ref) return Boolean(did && item.machine_ref === did);
        return Boolean(dSlug && String(item.model_slug || '').toLowerCase() === dSlug);
      })).length,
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
/**
 * RFC 5545 export for user-planned personal maintenance tasks. Only the
 * user-chosen label and date are exported: no notes, serial numbers, prices or
 * affiliate links. Official documented intervals are never mixed in here.
 */
export function buildPersonalTasksIcs(tasks = [], { locale = 'nl-NL', now = new Date(), uidPrefix = 'stihl-personal-task' } = {}) {
  const isGerman = isGermanLocale(locale);
  const list = (Array.isArray(tasks) ? tasks : []).filter((task) => task && validIsoDate(task.due_date) && String(task.label || '').trim() && task.status !== 'COMPLETED');
  if (list.length === 0) return null;
  const dtstamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const esc = (value) => String(value || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n').slice(0, 120);
  const fold = (line) => {
    if (line.length <= 74) return line;
    const parts = [];
    let rest = line;
    while (rest.length > 74) {
      parts.push(rest.slice(0, 74));
      rest = ' ' + rest.slice(74);
    }
    parts.push(rest);
    return parts.join('\r\n');
  };
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//STIHLDecoder//Machinegarage Personal Tasks//' + (isGerman ? 'DE' : 'NL'),
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:' + esc(isGerman ? 'Meine Wartungsaufgaben (eigene Erinnerungen)' : 'Mijn onderhoudstaken (eigen herinneringen)')
  ];
  for (const task of list) {
    const ymd = task.due_date.replace(/-/g, '');
    const uid = String(task.id || `${uidPrefix}-${ymd}`).replace(/[^a-zA-Z0-9_-]/g, '');
    lines.push('BEGIN:VEVENT');
    lines.push(fold(`UID:${esc(uid)}@stihldecoder.nl`));
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;VALUE=DATE:${ymd}`);
    lines.push('SUMMARY:' + esc((isGerman ? 'Eigene Erinnerung: ' : 'Eigen herinnering: ') + String(task.label || '').trim()));
    lines.push('DESCRIPTION:' + esc(isGerman ? 'Vom Benutzer geplante Erinnerung. Kein offizielles STIHL-Wartungsintervall.' : 'Door gebruiker geplande herinnering. Geen officieel STIHL-onderhoudsinterval.'));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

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
    provider_configured: false,
    opt_in: true,
    default_enabled: false,
    double_opt_in_required_before_delivery: true,
    purpose: isGerman ? 'Nur persönliche Wartungserinnerungen' : 'Alleen persoonlijke onderhoudsherinneringen',
    data_minimisation: ['email', 'consent_version', 'consent_recorded_at', 'lead_days'],
    explicitly_excluded: ['serial_number', 'notes', 'documents', 'purchase_history', 'marketing_profile'],
    unsubscribe: isGerman ? 'Jederzeit mit einem Klick (Link in jeder E-Mail)' : 'Altijd met één klik (link in elke e-mail)',
    commercial_mail: isGerman
      ? 'Nicht aktiviert; kommerzielle E-Mails erfordern eine separate, ausdrückliche Einwilligung.'
      : 'Niet geactiveerd; commerciële e-mails vereisen een aparte, expliciete toestemming.',
    local_storage_only: true,
    message_classes: MACHINEGARAGE_EMAIL_MESSAGE_CLASSES,
    separate_consent_per_class: true,
    consent_withdrawal: 'Intrekken kan altijd lokaal en zonder opgaaf van redenen; intrekking stopt verdere verzending direct.',
    retention: MACHINEGARAGE_EMAIL_RETENTION_POLICY.retention,
    deletion: MACHINEGARAGE_EMAIL_RETENTION_POLICY.deletion,
    feature_status: MACHINEGARAGE_FEATURE_STATUS
  };
}

/**
 * Full design-only email architecture: service vs commercial classes, separate
 * consent, withdrawal, unsubscribe, retention, deletion and minimal storage.
 * No provider, no transport, no server-side email storage.
 */
export function describeEmailReminderArchitecture(locale = 'nl-NL') {
  const policy = describeEmailReminderPolicy(locale);
  return {
    schema_version: 'machinegarage-email-architecture-v1',
    delivery_enabled: false,
    provider_configured: false,
    active_delivery: false,
    owner_consent_required_for_provider: true,
    default_state: 'OFF',
    message_classes: MACHINEGARAGE_EMAIL_MESSAGE_CLASSES,
    service_vs_commercial: {
      service: 'Alleen door de gebruiker aangevraagde herinneringen, beschikbaarheidsmeldingen en persoonlijke onderdelenoverzichten.',
      commercial: 'Aanbiedingen, digests en nieuwsbrieven; altijd aparte opt-in, nooit vooraf aangevinkt en nooit afgeleid van service-toestemming.'
    },
    consent: {
      model: 'DOUBLE_OPT_IN',
      separate_per_message_class: true,
      versioned: true,
      recorded_fields: ['email', 'message_class', 'consent_version', 'consent_recorded_at', 'verified_at'],
      withdrawal: policy.consent_withdrawal
    },
    unsubscribe: {
      one_click: true,
      login_required: false,
      scope: 'PER_MESSAGE_CLASS_AND_GLOBAL_SUPPRESSION',
      description: policy.unsubscribe
    },
    retention: MACHINEGARAGE_EMAIL_RETENTION_POLICY.retention,
    deletion: MACHINEGARAGE_EMAIL_RETENTION_POLICY.deletion,
    minimal_storage: MACHINEGARAGE_EMAIL_RETENTION_POLICY.minimal_storage,
    explicitly_excluded: MACHINEGARAGE_EMAIL_RETENTION_POLICY.explicitly_excluded,
    local_fallback: {
      local_reminders: 'IMPLEMENTED_LOCAL_ONLY',
      ics_export: 'IMPLEMENTED_EXISTING_GENERATOR',
      account_required: false
    },
    policy
  };
}
