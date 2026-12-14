import assert from 'assert';
import fs from 'fs';
import http from 'http';
import path from 'path';
import vm from 'vm';

import {
  DOSSIER_STORAGE_KEY_V2,
  createDossierObject,
  saveDossier,
  loadDossiers,
  updateDossierFields,
  addMaintenanceEvent,
  addReminder,
  completeReminder,
  addRepairRecord,
  updateRepairRecord,
  deleteRepairRecord,
  addDossierDocument,
  deleteDossierDocument,
  applyPurchaseProofToDossier,
  calculateDossierTotalCostEur,
  exportDossierBackup,
  importDossierBackup
} from '../src/components/MachineDossierManager.js';
import {
  buildPersonalMaintenancePlan,
  generatePassportMaintenancePlanIcs
} from '../src/passport/PassportMaintenanceIntelligence.js';
import {
  parsePurchaseProofText,
  maskSensitiveReceiptText
} from '../src/passport/PurchaseProofParser.js';
process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.DE_INDEX_APPROVED = 'true';

import { EVENT_TYPES, summarizeAnalyticsRows } from '../src/components/AnalyticsTracker.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    }
  };
}

async function httpRequest(baseUrl, pathname, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(pathname, baseUrl);
    const req = http.request(
      u,
      {
        method,
        headers: {
          Host: u.host,
          ...headers
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

async function run() {
  console.log('🧪 Running Wave 9D/9E Smart Machine Passport & Retention Tests...');

  // 1. Backwards compatibility + Dossier V2 Retention Fields
  const legacyV2 = [{
    schema_version: 2,
    dossier_id: 'dos_legacy_1',
    id: 'dos_legacy_1',
    created_at: '2025-01-10T10:00:00.000Z',
    updated_at: '2025-01-10T10:00:00.000Z',
    identity: {
      model_slug: 'ms-260',
      model_name: 'MS 260',
      category: 'Kettingzagen',
      identity_status: 'USER_CONFIRMED_MODEL',
      identity_source: 'MODEL_PAGE_SELECTION'
    },
    machine: {
      serial_number: '161441572',
      serial_status: 'SERIAL_UNVERIFIED',
      owner_declared_year: 2005,
      purchase_year: 2012,
      nickname: 'Oude betrouwbare zaag',
      photos: []
    },
    maintenance: {
      last_service_date: '2025-09-01',
      events: [{ id: 'ev_old_1', date: '2025-09-01', type: 'SPARK_PLUG', label: 'Bougie nieuw', note: null, source: 'USER_PROVIDED' }],
      reminders: [{ id: 'rem_old_1', due_date: '2026-12-30', type: 'GENERAL_SERVICE', label: 'Jaarbeurt', completed: false, completed_at: null }],
      notes: [{ id: 'note_old_1', date: '2025-09-01', text: 'Loopt netjes' }]
    }
  }];
  const memStorage = createMemoryStorage({ [DOSSIER_STORAGE_KEY_V2]: JSON.stringify(legacyV2) });
  const loadedLegacy = loadDossiers(memStorage);
  assert.strictEqual(loadedLegacy.length, 1, 'Legacy dossier must load intact');
  assert.strictEqual(loadedLegacy[0].machine.owner_declared_year, 2005);
  assert.strictEqual(loadedLegacy[0].machine.purchase_year, 2012);
  assert.strictEqual(loadedLegacy[0].maintenance.events.length, 1);

  // Update with Wave 9D fields without touching build/purchase year coupling
  const updRes = updateDossierFields('dos_legacy_1', {
    purchase_date: '2012-05-14',
    usage_intensity: 'PRO',
    operating_hours: 142.5
  }, memStorage);
  assert.strictEqual(updRes.success, true);
  assert.strictEqual(updRes.dossier.machine.purchase_date, '2012-05-14');
  assert.strictEqual(updRes.dossier.machine.usage_intensity, 'PRO');
  assert.strictEqual(updRes.dossier.machine.operating_hours, 142.5);
  assert.strictEqual(updRes.dossier.machine.owner_declared_year, 2005);

  // Add cost & parts to maintenance event + complete reminder with cost
  const evRes = addMaintenanceEvent('dos_legacy_1', {
    date: '2026-06-15',
    type: 'AIR_FILTER',
    label: 'Luchtfilter + ketting vervangen',
    cost_eur: 42.5,
    parts_replaced: [{ part_number: '11211201618', part_name: 'Luchtfilter' }]
  }, memStorage);
  assert.strictEqual(evRes.success, true);

  const remRes = addReminder('dos_legacy_1', {
    dueDate: '2026-12-20',
    type: 'SPARK_PLUG',
    label: 'Bougie check'
  }, memStorage);
  assert.strictEqual(remRes.success, true);
  const newRemId = remRes.dossier.maintenance.reminders.find((r) => r.label === 'Bougie check').id;
  const compRes = completeReminder('dos_legacy_1', newRemId, {
    createEvent: true,
    eventDate: '2026-12-10',
    cost_eur: 9.75,
    parts_replaced: [{ part_number: '00004007000', part_name: 'NGK BPMR7A' }]
  }, memStorage);
  assert.strictEqual(compRes.success, true);

  // 2. Repair history lifecycle: start OPEN -> resume IN_PROGRESS -> confirm & RESOLVED
  const repAdd = addRepairRecord('dos_legacy_1', {
    date: '2026-11-02',
    status: 'OPEN',
    symptom_id: 'wont-start',
    symptom_title: 'Machine start niet',
    possible_causes: ['Verstopte brandstofleiding', 'Bougie vervuild'],
    checks_performed: ['Bougie gecontroleerd op vonk']
  }, memStorage);
  assert.strictEqual(repAdd.success, true);
  assert.strictEqual(repAdd.repair.status, 'OPEN');
  assert.strictEqual(repAdd.repair.confirmed_cause, null);

  const repUpd = updateRepairRecord('dos_legacy_1', repAdd.repair.id, {
    status: 'RESOLVED',
    confirmed_cause: 'Opzuigslang gescheurd',
    parts_replaced: [{ part_number: '11273587702', part_name: 'Brandstofslang' }],
    cost_eur: 19.25,
    outcome: 'Start weer direct binnen 2 slagen'
  }, memStorage);
  assert.strictEqual(repUpd.success, true);
  assert.strictEqual(repUpd.repair.status, 'RESOLVED');
  assert.strictEqual(repUpd.repair.confirmed_cause, 'Opzuigslang gescheurd');

  // Verify cost sum = 42.50 + 9.75 + 19.25 = 71.50
  const afterRep = loadDossiers(memStorage).find((d) => d.dossier_id === 'dos_legacy_1');
  assert.strictEqual(calculateDossierTotalCostEur(afterRep), 71.5);

  // Documents CRUD
  const docAdd = addDossierDocument('dos_legacy_1', {
    title: 'Dealer factuur winterbeurt',
    doc_type: 'INVOICE',
    date: '2026-06-15',
    url_or_note: 'Dealer Arnhem'
  }, memStorage);
  assert.strictEqual(docAdd.success, true);
  assert.strictEqual(docAdd.dossier.documents.length, 1);

  // 3. Purchase Proof Pilot PII masking + zero official verification upgrade
  const noisyReceipt = `
    Tuinmachines Bakker B.V.
    Klant: Jan de Vries
    E-mail: jan.vries@example.nl | Tel: +31 6 12345678
    IBAN: NL91 ABNA 0417 1643 00
    Postcode: 6811 AB Arnhem
    Artikel: STIHL MS 261 C-M Motorkettingzaag
    Serienr.: 184592301
    Aankoopdatum: 14-03-2024
  `;
  const parsed = parsePurchaseProofText({
    rawText: noisyReceipt,
    modelOptions: [
      { slug: 'ms-261', name: 'MS 261' },
      { slug: 'ms-260', name: 'MS 260' },
      { slug: 'fs-55', name: 'FS 55' }
    ],
    locale: 'nl-NL'
  });
  assert.strictEqual(parsed.official_serial_verified, false, 'Purchase proof must never self-verify officially');
  assert.strictEqual(parsed.serial_status, 'SERIAL_UNVERIFIED');
  assert.strictEqual(parsed.extracted_model_slug, 'ms-261');
  assert.strictEqual(parsed.extracted_serial_number, '184592301');
  assert.strictEqual(parsed.extracted_purchase_date, '2024-03-14');
  assert.ok(!parsed.redacted_preview.includes('jan.vries@example.nl'), 'Email must be masked');
  assert.ok(!parsed.redacted_preview.includes('1643'), 'IBAN digits must be masked');
  assert.ok(!parsed.redacted_preview.includes('12345678'), 'Phone digits must be masked');
  assert.ok(!parsed.redacted_preview.includes('6811 AB'), 'Dutch postcode must be masked');

  const noSerialDossier = createDossierObject({
    modelSlug: 'ms-261',
    modelName: 'MS 261',
    category: 'Kettingzagen',
    identityStatus: 'USER_CONFIRMED_MODEL',
    identitySource: 'MODEL_PAGE_SELECTION'
  });
  assert.strictEqual(saveDossier(noSerialDossier, memStorage).success, true);

  const applyProofRes = applyPurchaseProofToDossier(noSerialDossier.dossier_id, {
    extracted_model: 'MS 261',
    extracted_serial_masked: parsed.extracted_serial_masked,
    extracted_purchase_date: '2024-03-14',
    confirmed_serial_number: '184592301',
    central_db_permission: false,
    official_serial_verified: true // Attempted escalation MUST be ignored
  }, memStorage);
  assert.strictEqual(applyProofRes.success, true);
  assert.strictEqual(applyProofRes.dossier.machine.serial_status, 'SERIAL_UNVERIFIED');
  assert.strictEqual(applyProofRes.dossier.purchase_proof.official_serial_verified, false);
  assert.strictEqual(applyProofRes.dossier.machine.purchase_date, '2024-03-14');

  // Backup roundtrip preserves all Wave 9D fields cleanly
  const backupObj = exportDossierBackup(memStorage);
  const freshStorage = createMemoryStorage();
  const impRes = importDossierBackup(JSON.stringify(backupObj), freshStorage);
  assert.strictEqual(impRes.success, true);
  const reimported = loadDossiers(freshStorage);
  assert.strictEqual(reimported.length, 2);
  const reimp260 = reimported.find((d) => d.dossier_id === 'dos_legacy_1');
  assert.strictEqual(reimp260.machine.usage_intensity, 'PRO');
  assert.strictEqual(reimp260.machine.operating_hours, 142.5);
  assert.strictEqual(reimp260.repairs.length, 1);
  assert.strictEqual(reimp260.documents.length, 1);
  assert.strictEqual(calculateDossierTotalCostEur(reimp260), 71.5);

  // 4. Start live HTTP test server to verify all 7 acceptance models (NL + DE), APIs, telemetry, and HTML
  const { server } = await import('../server.js');
  const addr = await new Promise((resolve) => {
    if (server.listening) resolve(server.address());
    else server.once('listening', () => resolve(server.address()));
  });
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const MANDATORY_SLUGS = ['ms-260', 'ms-261', 'fs-55', 'br-600', 'hs-45', 'hsa-45', 'she-71'];

    for (const slug of MANDATORY_SLUGS) {
      for (const market of ['NL', 'DE']) {
        const resp = await httpRequest(baseUrl, `/api/passport/model-intelligence?slug=${encodeURIComponent(slug)}&market=${market}`);
        assert.strictEqual(resp.status, 200, `${slug} (${market}) model-intelligence must return 200`);
        assert.strictEqual(resp.headers['x-robots-tag'], 'noindex, nofollow');
        const payload = JSON.parse(resp.text);
        assert.strictEqual(payload.success, true);
        assert.strictEqual(payload.model_slug, slug);
        assert.strictEqual(payload.market, market);

        // Ensure market-isolated offer URLs (no amazon.nl/ebay.nl on DE and vice versa)
        const allOffers = [];
        for (const l of (payload.repairLinks || [])) {
          for (const o of (l.available_offers || [])) allOffers.push(o);
        }
        for (const k of (payload.serviceKits || [])) {
          for (const o of (k.available_offers || [])) allOffers.push(o);
        }
        for (const o of allOffers) {
          if (market === 'DE') {
            assert.ok(!/amazon\.nl|ebay\.nl/i.test(o.url || ''), `DE response must not leak NL affiliate link: ${o.url}`);
          } else {
            assert.ok(!/amazon\.de|ebay\.de/i.test(o.url || ''), `NL response must not leak DE affiliate link: ${o.url}`);
          }
        }

        // Verify Personal Maintenance Plan distinction on real intelligence
        const planPro = buildPersonalMaintenancePlan({
          modelSlug: payload.model_slug,
          modelName: payload.model_name,
          category: payload.category,
          driveClassification: payload.driveClassification,
          technicalSpecs: payload.technicalSpecs,
          repairIntelligence: payload.repairIntelligence,
          dossier: { machine: { usage_intensity: 'PRO', operating_hours: 80 }, maintenance: { last_service_date: '2026-09-01' } },
          serviceKits: payload.serviceKits,
          repairLinks: payload.repairLinks,
          locale: market === 'DE' ? 'de-DE' : 'nl-NL',
          todayStr: '2026-12-14'
        });

        const planHobby = buildPersonalMaintenancePlan({
          modelSlug: payload.model_slug,
          modelName: payload.model_name,
          category: payload.category,
          driveClassification: payload.driveClassification,
          technicalSpecs: payload.technicalSpecs,
          repairIntelligence: payload.repairIntelligence,
          dossier: { machine: { usage_intensity: 'HOBBY' }, maintenance: { last_service_date: '2026-09-01' } },
          serviceKits: payload.serviceKits,
          repairLinks: payload.repairLinks,
          locale: market === 'DE' ? 'de-DE' : 'nl-NL',
          todayStr: '2026-12-14'
        });

        assert.strictEqual(planPro.suggested_planning_check.is_official_interval, false);
        assert.strictEqual(planPro.suggested_planning_check.interval_days, 90);
        assert.strictEqual(planHobby.suggested_planning_check.interval_days, 365);

        if (slug === 'hsa-45' || slug === 'she-71') {
          assert.strictEqual(planPro.has_official_intervals, false, `${slug} has no official intervals and must not fabricate them`);
          assert.strictEqual(planPro.official_intervals.length, 0);
          assert.ok(planPro.no_official_intervals_notice && planPro.no_official_intervals_notice.length > 15);
        } else {
          assert.strictEqual(planPro.has_official_intervals, true, `${slug} has official STIHL intervals`);
          assert.ok(planPro.official_intervals.length >= 4);
          assert.ok(planPro.official_intervals.every((i) => i.evidence_type === 'OFFICIAL_STIHL_DOCUMENTED'));
        }
        assert.ok(planPro.general_guidance.every((g) => g.evidence_type === 'GENERAL_GUIDANCE'));

        // Verify ICS export works account-free in NL and DE
        const ics = generatePassportMaintenancePlanIcs({
          modelName: payload.model_name,
          dueDate: planPro.suggested_planning_check.suggested_date,
          taskTitle: planPro.suggested_planning_check.label,
          locale: market === 'DE' ? 'de-DE' : 'nl-NL'
        });
        assert.ok(ics.includes('BEGIN:VCALENDAR') && ics.includes('END:VCALENDAR'));
        assert.ok(ics.includes(payload.model_name));
      }
    }

    // 5. Retention Telemetry Consent Gate + Zero PII Enforcement
    const noConsentResp = await httpRequest(baseUrl, '/api/telemetry/event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl
      },
      body: JSON.stringify({ event_type: 'machine_added', model_slug: 'ms-261' })
    });
    assert.strictEqual(noConsentResp.status, 202);
    assert.strictEqual(JSON.parse(noConsentResp.text).recorded, false, 'Telemetry without consent must fail closed');

    const badEventResp = await httpRequest(baseUrl, '/api/telemetry/event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: 'stihl_cookie_consent=granted'
      },
      body: JSON.stringify({ event_type: 'arbitrary_untrusted_event' })
    });
    assert.strictEqual(badEventResp.status, 400);

    const retentionEvents = [
      'machine_added',
      'passport_created',
      'passport_exported',
      'maintenance_plan_created',
      'maintenance_completed',
      'repair_history_saved',
      'maintenance_part_click',
      'returning_visitor'
    ];
    for (const evType of retentionEvents) {
      const okResp = await httpRequest(baseUrl, '/api/telemetry/event', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: 'stihl_cookie_consent=granted'
        },
        body: JSON.stringify({
          event_type: evType,
          model_slug: 'ms-261',
          serial_number: '184592301_SHOULD_BE_STRIPPED',
          notes: 'SECRET_PII_NOTE',
          purchase_proof: 'IBAN_SECRET'
        })
      });
      assert.strictEqual(okResp.status, 202);
      assert.strictEqual(JSON.parse(okResp.text).recorded, true);
    }

    // Verify summarizeAnalyticsRows aggregates retention counters safely without PII
    const fakeRows = retentionEvents.map((ev, idx) => ({
      id: idx + 1,
      event_type: ev,
      metadata: JSON.stringify({ model_slug: 'ms-261', market: 'NL' }),
      timestamp: new Date().toISOString(),
      is_test: 0
    }));
    const analyticsSummary = summarizeAnalyticsRows(fakeRows);
    assert.strictEqual(analyticsSummary.passport_usage.machines_added, 1);
    assert.strictEqual(analyticsSummary.passport_usage.created, 1);
    assert.strictEqual(analyticsSummary.passport_usage.exported, 1);
    assert.strictEqual(analyticsSummary.passport_usage.maintenance_plans_created, 1);
    assert.strictEqual(analyticsSummary.passport_usage.maintenance_completed, 1);
    assert.strictEqual(analyticsSummary.passport_usage.repair_histories_saved, 1);
    assert.strictEqual(analyticsSummary.passport_usage.maintenance_part_clicks, 1);
    assert.strictEqual(analyticsSummary.passport_usage.returning_visitors, 1);

    // 6. NL & DE Passport Hub SSR + ESM JS syntax verification
    for (const [route, isDe] of [['/stihl-paspoort/', false], ['/de/maschinenpass/', true], ['/de/meine-maschinen/', true]]) {
      const pageResp = await httpRequest(baseUrl, route);
      assert.strictEqual(pageResp.status, 200, `${route} should return 200`);
      assert.ok(pageResp.text.includes('detail-maintenance-plan-container'), `${route} missing maintenance plan container`);
      assert.ok(pageResp.text.includes('form-add-repair'), `${route} missing repair history form`);
      assert.ok(pageResp.text.includes('modal-purchase-proof'), `${route} missing purchase proof pilot modal`);

      // Extract inline <script type="module"> body and verify JS syntax cleanly (replacing static ES imports)
      const moduleMatch = pageResp.text.match(/<script type="module">([\s\S]*?)<\/script>/);
      assert.ok(moduleMatch, `${route} missing module script`);
      const stripped = moduleMatch[1].replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?/gm, '');
      new vm.Script(stripped);

      if (isDe) {
        assert.ok(pageResp.text.includes('Offene Reparaturen'), 'DE page missing German open repairs label');
        assert.ok(pageResp.text.includes('Wartungskosten'), 'DE page missing German maintenance cost label');
        assert.ok(pageResp.text.includes('Kaufbeleg'), 'DE page missing German purchase proof label');
      } else {
        assert.ok(pageResp.text.includes('Open reparaties'), 'NL page missing Dutch open repairs label');
        assert.ok(pageResp.text.includes('Totale kosten'), 'NL page missing Dutch total cost label');
      }
    }

    // 7. Serve-allowlist verification for new ESM passport modules
    for (const assetPath of ['/src/passport/PassportMaintenanceIntelligence.js', '/src/passport/PurchaseProofParser.js']) {
      const assetResp = await httpRequest(baseUrl, assetPath);
      assert.strictEqual(assetResp.status, 200, `${assetPath} must be served to browser ESM`);
      assert.ok(assetResp.headers['content-type'].includes('javascript'));
    }

    console.log('✅ All Wave 9D/9E Smart Machine Passport & Retention tests passed!');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Wave 9D/9E test suite failed:', err);
    process.exit(1);
  });
