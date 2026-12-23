import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';

import {
  buildMachineGarage,
  buildMachineGarageCalendarIcs
} from '../src/passport/MachineGarage.js';
import {
  createDossierObject,
  exportDossierBackup,
  importDossierBackup,
  loadDossiers,
  DOSSIER_STORAGE_KEY_V2
} from '../src/components/MachineDossierManager.js';
import { summarizeAnalyticsRows, EVENT_TYPES } from '../src/components/AnalyticsTracker.js';

process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.DE_INDEX_APPROVED = 'true';

const PRIMARY_ORIGIN = 'https://www.stihldecoder.nl';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
}

function httpRequest(baseUrl, pathname, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(pathname, baseUrl);
    const req = http.request(u, { method, headers: { Host: u.host, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function sampleDossier(overrides = {}) {
  const base = {
    schema_version: 2,
    dossier_id: 'dos_p136_1',
    id: 'dos_p136_1',
    identity: {
      model_slug: 'ms-261',
      model_name: 'MS 261',
      category: 'Kettingzagen',
      identity_status: 'EXACT_MODEL_IDENTIFIED',
      identity_source: 'OFFICIAL_STIHL_LOOKUP'
    },
    machine: {
      serial_number: '184592301',
      serial_status: 'SERIAL_UNVERIFIED',
      nickname: 'Pro Zaag',
      owner_declared_year: 2019,
      verified_build_year: null,
      usage_intensity: 'PRO',
      photos: []
    },
    maintenance: {
      last_service_date: '2026-09-01',
      events: Array.from({ length: 7 }).map((_, idx) => ({
        id: `ev_${idx}`,
        date: `2026-0${idx + 1}-10`,
        type: 'SPARK_PLUG',
        label: `Beurt ${idx + 1}`,
        note: 'PRIVATE_NOTE_SHOULD_NOT_EXPORT',
        cost_eur: 10 + idx
      })),
      reminders: [
        { id: 'rem_1', due_date: '2027-02-01', type: 'GENERAL_SERVICE', label: 'Jaarlijkse inspectie', completed: false }
      ],
      notes: [{ id: 'note_1', date: '2026-09-01', text: 'PRIVATE_NOTE_SHOULD_NOT_EXPORT' }]
    },
    repairs: [
      { id: 'rep_1', status: 'OPEN', date: '2026-10-01', symptom_title: 'Start moeilijk' },
      { id: 'rep_2', status: 'UNRESOLVED', date: '2026-10-02', symptom_title: 'Onbekend geluid' },
      { id: 'rep_3', status: 'RESOLVED', date: '2026-09-02', symptom_title: 'Klaar' }
    ]
  };
  return {
    ...base,
    ...overrides,
    identity: { ...base.identity, ...(overrides.identity || {}) },
    machine: { ...base.machine, ...(overrides.machine || {}) },
    maintenance: { ...base.maintenance, ...(overrides.maintenance || {}) },
    repairs: overrides.repairs || base.repairs
  };
}

async function run() {
  // 1. Pure garage aggregator: evidence separation, history, repairs, parts prioritization & calendar privacy
  const verifiedDossier = sampleDossier({
    machine: { verified_build_year: 2018, owner_declared_year: 2019, serial_status: 'SERIAL_OFFICIALLY_VERIFIED' }
  });
  const modelOnlyDossier = sampleDossier({
    dossier_id: 'dos_p136_2',
    id: 'dos_p136_2',
    identity: {
      model_slug: 'hsa-45',
      model_name: 'HSA 45',
      category: 'Accu-kettingzagen',
      identity_status: 'USER_CONFIRMED_MODEL',
      identity_source: 'USER_CONFIRMED'
    },
    machine: {
      serial_number: null,
      serial_status: 'SERIAL_UNVERIFIED',
      nickname: null,
      owner_declared_year: 2022,
      verified_build_year: null
    },
    maintenance: { last_service_date: null, events: [], reminders: [], notes: [] },
    repairs: []
  });

  const garage = buildMachineGarage({
    dossiers: [verifiedDossier, modelOnlyDossier],
    modelContextBySlug: {
      'ms-261': {
        category: 'Kettingzagen',
        serviceKits: [
          {
            kit_number: '1140 007 4100',
            part_number: '11400074100',
            title: 'Service Kit 36',
            available_offers: [
              { provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/dp/TEST?tag=test-21', asin: 'TEST' },
              { provider: 'ebay', marketplace: 'ebay.nl', url: '', listing_id: 'INVALID' }
            ]
          }
        ],
        repairLinks: [
          {
            part_number: '00003500525',
            part_name: 'Zündkerze',
            available_offers: [{ provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/dp/SPARK?tag=test-21' }]
          },
          {
            part_number: '99999999999',
            part_name: 'Ohne Angebot',
            available_offers: [{ provider: 'amazon', url: '' }]
          }
        ]
      }
    },
    locale: 'nl-NL',
    todayStr: '2026-12-22'
  });

  assert.equal(garage.summary.machine_count, 2);
  assert.equal(garage.summary.open_repairs, 2);
  assert.equal(garage.summary.machines_with_relevant_parts, 1);
  assert.equal(garage.email_delivery_enabled, false);
  assert.equal(garage.commercial_mail_enabled, false);

  const ms261 = garage.machines.find((m) => m.model_slug === 'ms-261');
  const hsa45 = garage.machines.find((m) => m.model_slug === 'hsa-45');
  assert.ok(ms261 && hsa45);
  assert.equal(ms261.build_year.source, 'OFFICIAL_VERIFIED');
  assert.equal(ms261.build_year.value, 2018);
  assert.equal(ms261.build_year.owner_declared_year, 2019);
  assert.equal(hsa45.build_year.source, 'OWNER_DECLARED');
  assert.equal(hsa45.build_year.value, 2022);
  assert.equal(hsa45.identity_status, 'USER_CONFIRMED_MODEL');
  assert.equal(hsa45.serial_status, 'SERIAL_UNVERIFIED');
  assert.equal(hsa45.has_serial, false);
  assert.equal(ms261.serial_status, 'SERIAL_OFFICIALLY_VERIFIED');

  assert.equal(ms261.maintenance_history.length, 5);
  assert.ok(ms261.maintenance_history[0].date >= ms261.maintenance_history[1].date);
  assert.ok(ms261.maintenance_history.every((ev) => !('note' in ev)));
  assert.equal(ms261.open_repairs, 2);
  assert.ok(ms261.open_repair_items.some((r) => r.status === 'UNRESOLVED'));

  assert.ok(ms261.relevant_parts.length >= 2);
  assert.equal(ms261.relevant_parts[0].is_service_kit, true);
  assert.equal(ms261.relevant_parts[0].part_number, '11400074100');
  assert.equal(ms261.relevant_parts[0].available_offers.length, 1, 'offers without URL must be excluded');
  assert.ok(ms261.relevant_parts.some((p) => p.part_number === '00003500525'));
  assert.equal(ms261.relevant_parts.some((p) => p.part_number === '99999999999'), false);
  assert.equal(hsa45.relevant_parts.length, 0);

  const ics = buildMachineGarageCalendarIcs({
    dossier: verifiedDossier,
    modelContext: { category: 'Kettingzagen' },
    locale: 'nl-NL',
    todayStr: '2026-12-22',
    uidOverride: 'phase136@stihldecoder.nl',
    dtstampOverride: '20261222T000000Z'
  });
  assert.ok(ics && ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270201'));
  for (const secret of ['184592301', 'PRIVATE_NOTE_SHOULD_NOT_EXPORT', 'amazon.', 'ebay.', 'http://', 'https://']) {
    assert.equal(ics.includes(secret), false, `calendar export must not contain ${secret}`);
  }

  const deIcs = buildMachineGarageCalendarIcs({
    dossier: verifiedDossier,
    locale: 'de-DE',
    todayStr: '2026-12-22',
    uidOverride: 'phase136-de@stihldecoder.nl',
    dtstampOverride: '20261222T000000Z'
  });
  assert.ok(deIcs.includes('PRODID:-//STIHLDecoder//Maschinenpass//DE'));

  // 2. Local-first backup/import keeps existing V2 dossiers intact
  const storage = createMemoryStorage();
  const created = createDossierObject({
    modelSlug: 'ms-170',
    modelName: 'MS 170',
    category: 'Kettingzagen',
    identityStatus: 'USER_CONFIRMED_MODEL',
    ownerDeclaredYear: 2018
  });
  const backup = exportDossierBackup(createMemoryStorage({ [DOSSIER_STORAGE_KEY_V2]: JSON.stringify([created]) }));
  const importTarget = createMemoryStorage();
  const imp = importDossierBackup(JSON.stringify(backup), importTarget);
  assert.equal(imp.success, true);
  const restored = loadDossiers(importTarget);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].machine.owner_declared_year, 2018);
  assert.equal(restored[0].identity.identity_status, 'USER_CONFIRMED_MODEL');

  // 3. Analytics summary exposes the 8 requested Machinegarage counters without PII
  assert.ok(EVENT_TYPES.MACHINEGARAGE_OPENED);
  assert.ok(EVENT_TYPES.MACHINEGARAGE_CALENDAR_EXPORT);
  assert.ok(EVENT_TYPES.MACHINEGARAGE_PARTS_CLICK);
  assert.ok(EVENT_TYPES.MACHINEGARAGE_AFFILIATE_CLICK);

  const newEventTypes = [
    'machinegarage_opened',
    'machine_added',
    'passport_exported',
    'maintenance_added',
    'maintenance_plan_created',
    'machinegarage_calendar_export',
    'machinegarage_parts_click',
    'machinegarage_affiliate_click'
  ];
  const fakeRows = newEventTypes.map((ev, idx) => ({
    id: idx + 1,
    event_type: ev,
    metadata: JSON.stringify({
      model_slug: 'ms-261',
      market: 'NL',
      page_path: '/stihl-paspoort/',
      section_context: 'machinegarage',
      serial_number: '184592301_SHOULD_NOT_APPEAR'
    }),
    timestamp: new Date().toISOString(),
    is_test: 0
  }));
  const summary = summarizeAnalyticsRows(fakeRows);
  assert.equal(summary.machinegarage_usage.opened, 1);
  assert.equal(summary.machinegarage_usage.machines_added, 1);
  assert.equal(summary.machinegarage_usage.passports_exported, 1);
  assert.equal(summary.machinegarage_usage.maintenance_registered, 1);
  assert.equal(summary.machinegarage_usage.reminders_created, 1);
  assert.equal(summary.machinegarage_usage.calendar_exports, 1);
  assert.equal(summary.machinegarage_usage.parts_clicks, 1);
  assert.equal(summary.machinegarage_usage.affiliate_clicks, 1);
  assert.equal(JSON.stringify(summary.machinegarage_usage).includes('184592301'), false);

  // 4. Live HTTP contract: redirect, hub SSR NL/DE parity, privacy, allowlist and telemetry
  const { server } = await import('../server.js');
  const addr = await new Promise((resolve) => {
    if (server.listening) resolve(server.address());
    else server.once('listening', () => resolve(server.address()));
  });
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    for (const alias of ['/mijn-machines', '/mijn-machines/']) {
      const redir = await httpRequest(baseUrl, alias);
      assert.equal(redir.status, 301, `${alias} must redirect permanently`);
      assert.equal(redir.headers.location, `${PRIMARY_ORIGIN}/stihl-paspoort/`);
    }
    const redirQuery = await httpRequest(baseUrl, '/mijn-machines/?utm=test');
    assert.equal(redirQuery.status, 301);
    assert.equal(redirQuery.headers.location, `${PRIMARY_ORIGIN}/stihl-paspoort/?utm=test`);

    const nlHub = await httpRequest(baseUrl, '/stihl-paspoort/');
    assert.equal(nlHub.status, 200);
    for (const marker of [
      'id="machinegarage-journey"',
      'id="machinegarage-overview"',
      'id="machinegarage-overview-body"',
      'id="machinegarage-reminder-prep"',
      'data-reminder-email-status="not-active"',
      'data-garage-journey-step="serial"',
      'data-garage-journey-step="parts"',
      'Mijn Machinegarage',
      'machinegarage_opened',
      'machinegarage_affiliate_click',
      'buildMachineGarage',
      'buildMachineGarageCalendarIcs'
    ]) {
      assert.ok(nlHub.text.includes(marker), `NL hub missing ${marker}`);
    }
    assert.ok(!nlHub.text.includes('type="email"'), 'hub must not collect e-mail addresses');
    assert.ok(!/name=["']email["']/i.test(nlHub.text), 'hub must not render e-mail inputs');
    assert.ok(nlHub.text.includes('/src/passport/MachineGarage.js'));

    const deHub = await httpRequest(baseUrl, '/de/meine-maschinen/');
    assert.equal(deHub.status, 200);
    assert.ok(deHub.text.includes('<html lang="de"'));
    assert.ok(deHub.text.includes('rel="canonical" href="https://www.stihldecoder.nl/de/maschinenpass/"'));
    assert.ok(deHub.text.includes('id="machinegarage-journey"'));
    assert.ok(deHub.text.includes('Meine Maschinengarage'));
    assert.ok(deHub.text.includes('Meine Maschinen'));
    assert.ok(deHub.text.includes('href="/de/meine-maschinen/"'));
    assert.equal(deHub.text.includes('stopheling.nl'), false);
    assert.ok(!deHub.text.includes('type="email"'));

    // Inline module must parse as valid browser JS (imports stripped)
    for (const [label, html] of [['NL', nlHub.text], ['DE', deHub.text]]) {
      const moduleMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
      assert.ok(moduleMatch, `${label} hub missing module script`);
      const stripped = moduleMatch[1].replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?/gm, '');
      new vm.Script(stripped);
    }

    // Browser ESM allowlist entries
    for (const assetPath of ['/src/passport/MachineGarage.js', '/src/parts/MaintenancePartPriority.js']) {
      const asset = await httpRequest(baseUrl, assetPath);
      assert.equal(asset.status, 200, `${assetPath} must be served`);
      assert.ok(asset.headers['content-type'].includes('javascript'));
    }

    // Navigation / model / decoder entrances
    const nlModel = await httpRequest(baseUrl, '/kettingzagen/ms-261/');
    assert.equal(nlModel.status, 200);
    assert.ok(nlModel.text.includes('Mijn Machinegarage'));
    assert.ok(nlModel.text.includes('/stihl-paspoort/#add=ms-261'));

    const nlParts = await httpRequest(baseUrl, '/kettingzagen/ms-261/onderdelen/');
    assert.equal(nlParts.status, 200);
    assert.ok(nlParts.text.includes('Voeg toe aan Mijn Machinegarage'));

    const deModel = await httpRequest(baseUrl, '/de/kettingzagen/ms-261/');
    assert.equal(deModel.status, 200);
    assert.ok(deModel.text.includes('href="/de/meine-maschinen/'));

    const anchorsDoc = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'official_serial_anchors.json'), 'utf8'));
    const anchorMap = anchorsDoc.anchors || anchorsDoc.records || anchorsDoc;
    const anchorRows = Array.isArray(anchorMap) ? anchorMap : Object.values(anchorMap || {});
    const anchor = anchorRows.find((r) => r && r.serial_number && r.model_name && (r.verification_date || r.verified_at));
    assert.ok(anchor, 'sample anchor required');
    const deDecoder = await httpRequest(baseUrl, `/de/seriennummer/?nr=${encodeURIComponent(anchor.serial_number)}`);
    assert.equal(deDecoder.status, 200);
    assert.ok(deDecoder.text.includes('href="/de/meine-maschinen/'), 'DE decoder result must link to Meine Maschinengarage');

    // Consent-gated telemetry accepts the four new events and rejects unknown types
    const noConsent = await httpRequest(baseUrl, '/api/telemetry/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ event_type: 'machinegarage_opened' })
    });
    assert.equal(noConsent.status, 202);
    assert.equal(JSON.parse(noConsent.text).recorded, false);

    for (const evType of ['machinegarage_opened', 'machinegarage_calendar_export', 'machinegarage_parts_click', 'machinegarage_affiliate_click']) {
      const resp = await httpRequest(baseUrl, '/api/telemetry/event', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: 'stihl_cookie_consent=granted'
        },
        body: JSON.stringify({
          event_type: evType,
          model_slug: 'ms-261',
          part_number: '11400074100',
          provider: 'amazon',
          marketplace: 'amazon.nl',
          serial_number: '184592301_SHOULD_BE_STRIPPED',
          notes: 'SECRET_PII_NOTE'
        })
      });
      assert.equal(resp.status, 202, `${evType} must be accepted`);
      assert.equal(JSON.parse(resp.text).recorded, true);
    }

    const unknown = await httpRequest(baseUrl, '/api/telemetry/event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: 'stihl_cookie_consent=granted'
      },
      body: JSON.stringify({ event_type: 'machinegarage_unknown_event' })
    });
    assert.equal(unknown.status, 400);

    console.log('✅ Phase 136 Machinegarage contract tests passed');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Phase 136 Machinegarage test suite failed:', err);
    process.exit(1);
  });
