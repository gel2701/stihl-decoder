import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MACHINEGARAGE_COMMERCIAL_MAIL_ENABLED,
  MACHINEGARAGE_EMAIL_DELIVERY_ENABLED,
  MACHINEGARAGE_REMINDER_CONSENT_VERSION,
  MACHINEGARAGE_REMINDER_PREFS_KEY,
  buildMachineGarage,
  buildMachineGarageCalendarIcs,
  defaultReminderPreferences,
  validateReminderPreferences,
  loadReminderPreferences,
  saveReminderPreferences,
  describeEmailReminderPolicy
} from '../src/passport/MachineGarage.js';

function sampleDossier() {
  return {
    id: 'dossier_1',
    serial_number: '123456789',
    machine: {
      model_slug: 'ms-170',
      model_name: 'MS 170',
      nickname: 'Mijn zaag',
      usage_intensity: 'REGULAR'
    },
    maintenance: {
      last_service_date: '2026-01-01',
      events: [{ date: '2026-01-01', type: 'GENERAL_SERVICE', cost_eur: 20 }],
      reminders: [
        { id: 'r_overdue', due_date: '2026-12-15', type: 'CHAIN', label: 'Ketting controleren', completed: false },
        { id: 'r_soon', due_date: '2027-01-05', type: 'AIR_FILTER', label: 'Luchtfilter controleren', completed: false },
        { id: 'r_done', due_date: '2026-12-16', type: 'GENERAL_SERVICE', label: 'Afgerond', completed: true }
      ]
    },
    repairs: [{ status: 'OPEN' }, { status: 'RESOLVED' }]
  };
}

function fakeStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); }
  };
}

test('Phase 131A MachineGarage aggregates dossiers, reminders, maintenance intelligence and calendar export', () => {
  const dossier = sampleDossier();
  const nl = buildMachineGarage({
    dossiers: [dossier],
    modelContextBySlug: {
      'ms-170': { category: 'kettingzagen', driveClassification: { drive_type: 'PETROL_2STROKE' } }
    },
    locale: 'nl-NL',
    todayStr: '2026-12-20'
  });
  assert.equal(nl.schema_version, 'machinegarage-v1');
  assert.equal(nl.email_delivery_enabled, false);
  assert.equal(nl.commercial_mail_enabled, false);
  assert.equal(nl.summary.machine_count, 1);
  assert.equal(nl.summary.overdue_reminders, 1);
  assert.equal(nl.summary.soon_reminders, 1);
  assert.equal(nl.summary.open_repairs, 1);
  assert.equal(nl.summary.total_cost_eur, 20);
  assert.equal(nl.summary.email_reminders_enabled, false);
  assert.equal(nl.summary.commercial_mail_enabled, false);
  const machine = nl.machines[0];
  assert.equal(machine.dossier_id, 'dossier_1');
  assert.equal(machine.nickname, 'Mijn zaag');
  assert.equal(machine.model_slug, 'ms-170');
  assert.equal(machine.effective_last_service_date, '2026-01-01');
  assert.equal(machine.maintenance_urgency_status, 'OVERDUE');
  assert.equal(machine.calendar_export_available, true);
  assert.equal(machine.next_calendar_date, '2026-12-15');
  assert.ok(machine.plan);
  assert.ok(Array.isArray(machine.plan.general_guidance));

  const de = buildMachineGarage({
    dossiers: [dossier],
    modelContextBySlug: { 'ms-170': { category: 'kettingzagen', driveClassification: { drive_type: 'PETROL_2STROKE' } } },
    locale: 'de-DE',
    todayStr: '2026-12-20'
  });
  assert.equal(de.locale, 'de-DE');
  assert.equal(de.summary.machine_count, nl.summary.machine_count);
  assert.equal(de.summary.overdue_reminders, nl.summary.overdue_reminders);
  assert.equal(de.summary.soon_reminders, nl.summary.soon_reminders);
  assert.equal(de.summary.open_repairs, nl.summary.open_repairs);
  assert.notEqual(de.machines[0].plan.disclaimer, nl.machines[0].plan.disclaimer);
  assert.equal(de.email_delivery_enabled, false);

  const icsNl = buildMachineGarageCalendarIcs({
    dossier,
    locale: 'nl-NL',
    todayStr: '2026-12-20',
    uidOverride: 'phase131a-test@stihldecoder.nl',
    dtstampOverride: '20261220T000000Z'
  });
  assert.ok(icsNl.startsWith('BEGIN:VCALENDAR'));
  assert.ok(icsNl.includes('DTSTART;VALUE=DATE:20261215'));
  assert.ok(icsNl.includes('PRODID:-//STIHLDecoder//Machinepaspoort//NL'));
  assert.equal(icsNl.includes('123456789'), false, 'calendar export must not include serial numbers');
  const icsDe = buildMachineGarageCalendarIcs({
    dossier,
    locale: 'de-DE',
    todayStr: '2026-12-20',
    uidOverride: 'phase131a-test-de@stihldecoder.nl',
    dtstampOverride: '20261220T000000Z'
  });
  assert.ok(icsDe.includes('PRODID:-//STIHLDecoder//Maschinenpass//DE'));
});

test('Phase 131A email reminder preferences are local, opt-in and never commercial', () => {
  assert.equal(MACHINEGARAGE_EMAIL_DELIVERY_ENABLED, false);
  assert.equal(MACHINEGARAGE_COMMERCIAL_MAIL_ENABLED, false);
  const defaults = defaultReminderPreferences();
  assert.equal(defaults.email_enabled, false);
  assert.equal(defaults.commercial_mail_enabled, false);
  assert.equal(defaults.email, null);

  const commercial = validateReminderPreferences({ commercial_mail_enabled: true });
  assert.equal(commercial.valid, false);
  assert.ok(commercial.errors.includes('COMMERCIAL_MAIL_NOT_ALLOWED'));
  assert.equal(commercial.preferences.commercial_mail_enabled, false);

  const optInWithoutConsent = validateReminderPreferences({ email_enabled: true, email: 'owner@example.nl' });
  assert.equal(optInWithoutConsent.valid, false);
  assert.ok(optInWithoutConsent.errors.includes('EXPLICIT_CONSENT_VERSION_REQUIRED'));
  assert.ok(optInWithoutConsent.errors.includes('CONSENT_TIMESTAMP_REQUIRED'));

  const valid = validateReminderPreferences({
    email_enabled: true,
    email: 'Owner@Example.nl',
    consent_version: MACHINEGARAGE_REMINDER_CONSENT_VERSION,
    consent_recorded_at: '2026-12-20T12:00:00.000Z',
    lead_days: 14,
    commercial_mail_enabled: false,
    serial_number: 'must-be-dropped'
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.preferences.email, 'owner@example.nl');
  assert.equal(valid.preferences.commercial_mail_enabled, false);
  assert.equal(Object.hasOwn(valid.preferences, 'serial_number'), false);

  const storage = fakeStorage();
  const saved = saveReminderPreferences(storage, valid.preferences);
  assert.equal(saved.success, true);
  assert.equal(storage.getItem(MACHINEGARAGE_REMINDER_PREFS_KEY).includes('owner@example.nl'), true);
  assert.deepEqual(loadReminderPreferences(storage), valid.preferences);

  const badStorage = {
    getItem: () => '{"email_enabled":true,"commercial_mail_enabled":true,"email":"bad"}',
    setItem: () => {}
  };
  assert.deepEqual(loadReminderPreferences(badStorage), defaults);
  const policy = describeEmailReminderPolicy('nl-NL');
  assert.equal(policy.delivery_enabled, false);
  assert.equal(policy.commercial_mail_enabled, false);
  assert.equal(policy.opt_in, true);
  assert.equal(policy.double_opt_in_required_before_delivery, true);
  assert.ok(policy.explicitly_excluded.includes('serial_number'));
});
