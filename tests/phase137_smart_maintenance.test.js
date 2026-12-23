import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import {
  addSavedPart,
  addToWatchlist,
  evaluateWatchAvailability,
  exportPersonalPartsBackup,
  importPersonalPartsBackup,
  loadSavedParts,
  loadWatchlist,
  removeSavedPart,
  removeFromWatchlist,
  updateSavedPart,
  markWatchNotificationSeen,
  summarizeSavedParts,
  shouldRecordDemandAction,
  PART_COMPATIBILITY,
  PART_STATUS,
  WATCH_STATUS,
  WATCH_TRANSITION
} from '../src/parts/PersonalPartsList.js';
import {
  aggregateUserDemandRows,
  normalizeDemandScoreMap,
  userDemandScoreBoost,
  USER_DEMAND_EVENT_TYPES
} from '../src/affiliate/UserDemandSignal.js';
import { rankFirstBuyQueue, rankGrowthOpportunities } from '../src/affiliate/GrowthPriority.js';
import { SUPPLIER_PROGRAMS, SUPPLIER_ADAPTER_CAPABILITIES, SUPPLIER_PROGRAM_STATUS } from '../src/affiliate/SupplierFeedAdapter.js';
import {
  buildMachineGarage,
  buildPersonalTasksIcs,
  describeEmailReminderArchitecture,
  describeEmailReminderPolicy
} from '../src/passport/MachineGarage.js';
import { summarizeAnalyticsRows, EVENT_TYPES } from '../src/components/AnalyticsTracker.js';
import { renderModelPartsPageHtml } from '../src/components/ModelPartsPageTemplate.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { renderGermanModelPartsPage, renderGermanPartPage } from '../src/components/de/GermanPages.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { collectPartsWatchSnapshot } from '../src/databaseMonitor.js';

process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.DE_INDEX_APPROVED = 'true';

const PRIMARY_ORIGIN = 'https://www.stihldecoder.nl';
const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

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

async function main() {
  /* 1. Personal parts list — fields, dedupe, explicit compatibility, local only */
  const storage = createMemoryStorage();
  const add1 = addSavedPart({
    part_number: '1140 007 4100',
    part_name: 'Ketting 3/8" 1,6 mm',
    model_slug: 'ms-261',
    model_name: 'MS 261',
    variant: 'CM',
    fitment_proven: true,
    quantity: 2,
    note: 'Persoonlijke notitie 123',
    source_page: '/kettingzagen/ms-261/onderdelen/'
  }, storage, { now: '2026-12-23T08:00:00.000Z' });
  assert.equal(add1.success, true);
  assert.equal(add1.duplicate, false);
  assert.equal(add1.item.part_number, '11400074100');
  assert.equal(add1.item.part_name, 'Ketting 3/8" 1,6 mm');
  assert.equal(add1.item.model_slug, 'ms-261');
  assert.equal(add1.item.variant, 'CM');
  assert.equal(add1.item.compatibility_status, PART_COMPATIBILITY.CONFIRMED_BY_FITMENT);
  assert.equal(add1.item.quantity, 2);
  assert.equal(add1.item.note, 'Persoonlijke notitie 123');
  assert.equal(add1.item.added_at, '2026-12-23T08:00:00.000Z');
  assert.equal(add1.item.status, PART_STATUS.SAVED);

  // Same canonical part + same model + variant -> merged, never duplicated.
  const add2 = addSavedPart({
    part_number: '11400074100',
    part_name: 'Ketting',
    model_slug: 'ms-261',
    variant: 'cm',
    quantity: 3
  }, storage);
  assert.equal(add2.success, true);
  assert.equal(add2.duplicate, true);
  assert.equal(loadSavedParts(storage).length, 1);
  assert.equal(loadSavedParts(storage)[0].quantity, 3);
  assert.equal(loadSavedParts(storage)[0].note, 'Persoonlijke notitie 123', 'existing local note stays unless changed');

  // Unproven machine is explicitly NOT_PROVEN_FOR_MODEL; never auto compatible.
  const unproven = addSavedPart({ part_number: '99999999991', part_name: 'Unbekannt', model_slug: 'ms-261', fitment_proven: false }, storage);
  assert.equal(unproven.success, true);
  assert.equal(unproven.item.compatibility_status, PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL);
  // No machine selected is also explicit.
  const noMachine = addSavedPart({ part_number: '99999999992', part_name: 'Ohne Maschine' }, storage);
  assert.equal(noMachine.item.compatibility_status, PART_COMPATIBILITY.NO_MACHINE_SELECTED);
  // A stored CONFIRMED flag without matching proof is downgraded on read.
  const tamperStorage = createMemoryStorage({
    stihl_machinegarage_parts_v1: JSON.stringify([{
      id: 'pp_99999999993_ms-261',
      part_number: '99999999993',
      model_slug: 'ms-261',
      model_name: 'MS 261',
      compatibility_status: 'CONFIRMED_BY_FITMENT',
      proven_model_slugs: ['other-model'],
      quantity: 1,
      status: 'SAVED'
    }])
  });
  assert.equal(loadSavedParts(tamperStorage)[0].compatibility_status, PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL);

  // Status flow saved -> purchased -> received -> installed.
  const bought = updateSavedPart(add1.item.id, { status: PART_STATUS.PURCHASED }, storage);
  assert.equal(bought.item.status, PART_STATUS.PURCHASED);
  const received = updateSavedPart(add1.item.id, { status: PART_STATUS.RECEIVED }, storage);
  assert.equal(received.item.status, PART_STATUS.RECEIVED);
  const installed = updateSavedPart(add1.item.id, { status: PART_STATUS.INSTALLED }, storage);
  assert.equal(installed.item.status, PART_STATUS.INSTALLED);
  const noteUpdated = updateSavedPart(add1.item.id, { note: 'Vervangen in december' }, storage);
  assert.equal(noteUpdated.item.note, 'Vervangen in december');
  const badStatus = updateSavedPart(add1.item.id, { status: 'HACKED' }, storage);
  assert.equal(badStatus.success, false);

  const summary = summarizeSavedParts(loadSavedParts(storage), {
    market: 'NL',
    availabilityByPart: { '99999999991': { available: false, markets: [] }, '99999999992': { available: true, markets: ['nl'] } }
  });
  assert.equal(summary.counts.total, 3);
  assert.equal(summary.counts.installed, 1);
  assert.equal(summary.counts.compatibility_confirmed, 1);
  assert.equal(summary.counts.compatibility_unproven, 1);
  assert.equal(summary.counts.no_machine_selected, 1);
  assert.equal(summary.items.find((i) => i.part_number === '99999999992').availability, WATCH_STATUS.AVAILABLE);
  assert.equal(summary.items.find((i) => i.part_number === '99999999991').availability, WATCH_STATUS.NO_VERIFIED_OFFER);

  // Local backup/import + removal.
  const backup = exportPersonalPartsBackup(storage);
  assert.equal(backup.format, 'stihldecoder-machinegarage-parts-backup');
  assert.equal(backup.saved_parts.length, 3);
  const targetStorage = createMemoryStorage();
  const imported = importPersonalPartsBackup(JSON.stringify(backup), targetStorage);
  assert.equal(imported.success, true);
  assert.equal(loadSavedParts(targetStorage).length, 3);
  assert.equal(importPersonalPartsBackup('{"format":"wrong"}', targetStorage).success, false);
  assert.equal(removeSavedPart(add1.item.id, storage).success, true);
  assert.equal(removeSavedPart('pp_missing', storage).success, false);

  // Everything stays under local storage keys; no server-side list exists.
  assert.ok(storage.getItem('stihl_machinegarage_parts_v1'));
  const serverSource = fs.readFileSync(path.join(process.cwd(), 'server.js'), 'utf8');
  assert.equal(/api\/.*(personal-parts|saved-parts|parts-list)/i.test(serverSource), false);
  assert.equal(/localStorage\.setItem\([^)]*note/i.test(serverSource), false);

  // Local demand dedupe per day (same action twice -> once).
  const dedupeStorage = createMemoryStorage();
  assert.equal(shouldRecordDemandAction({ part_number: '11400074100', model_slug: 'ms-261', market: 'NL', action: 'SAVE_PART', customStorage: dedupeStorage, now: '2026-12-23T09:00:00Z' }), true);
  assert.equal(shouldRecordDemandAction({ part_number: '11400074100', model_slug: 'ms-261', market: 'NL', action: 'SAVE_PART', customStorage: dedupeStorage, now: '2026-12-23T10:00:00Z' }), false);
  assert.equal(shouldRecordDemandAction({ part_number: '11400074100', model_slug: 'ms-261', market: 'DE', action: 'SAVE_PART', customStorage: dedupeStorage, now: '2026-12-23T10:00:00Z' }), true);
  assert.equal(shouldRecordDemandAction({ part_number: '11400074100', model_slug: 'ms-261', market: 'NL', action: 'SAVE_PART', customStorage: dedupeStorage, now: '2026-12-24T09:00:00Z' }), true);

  /* 2. Parts Watch — statuses, transitions, notifications */
  const watchStorage = createMemoryStorage();
  const w1 = addToWatchlist({ part_number: '99999999981', part_name: 'Fehlendes Teil', model_slug: 'ms-261', market: 'NL' }, watchStorage, { availabilityByPart: {} });
  assert.equal(w1.success, true);
  assert.equal(w1.item.status, WATCH_STATUS.NO_VERIFIED_OFFER);
  const wDup = addToWatchlist({ part_number: '99999999981', market: 'NL' }, watchStorage, { availabilityByPart: {} });
  assert.equal(wDup.duplicate, true);
  assert.equal(loadWatchlist(watchStorage).length, 1);
  // DE is a separate market entry for the same part.
  const wDe = addToWatchlist({ part_number: '99999999981', market: 'DE' }, watchStorage, { availabilityByPart: {} });
  assert.equal(wDe.added, true);
  assert.equal(loadWatchlist(watchStorage).length, 2);
  // A part with an open NEEDS_EVIDENCE candidate starts as NEEDS_EVIDENCE.
  const needsStorage = createMemoryStorage();
  const wNeeds = addToWatchlist({ part_number: '99999999982', market: 'NL' }, needsStorage, {
    availabilityByPart: { '99999999982': { available: false, offer_count: 0, offers: [], needs_evidence: true } }
  });
  assert.equal(wNeeds.item.status, WATCH_STATUS.NEEDS_EVIDENCE);

  // First availability -> notification, counts as new unique buy opportunity.
  let ev = evaluateWatchAvailability({
    customStorage: watchStorage,
    now: '2026-12-23T08:00:00Z',
    currentByPart: {
      '99999999981': { market: 'NL', available: true, offer_count: 1, offers: [{ provider: 'amazon', marketplace: 'amazon.nl' }], needs_evidence: false }
    }
  });
  assert.equal(ev.counts.first_availability, 1);
  assert.equal(ev.counts.new_unique_buyable, 1);
  assert.equal(ev.transitions.length, 1);
  assert.equal(ev.transitions[0].type, WATCH_TRANSITION.FIRST_AVAILABILITY);
  assert.equal(ev.transitions[0].market, 'NL');
  assert.equal(ev.transitions[0].counts_as_new_unique_buyable, true);
  let itemNl = loadWatchlist(watchStorage).find((i) => i.market === 'NL');
  let itemDe = loadWatchlist(watchStorage).find((i) => i.market === 'DE');
  assert.equal(itemNl.status, WATCH_STATUS.AVAILABLE);
  assert.equal(itemNl.notification.seen, false);
  assert.equal(itemNl.notification.type, WATCH_TRANSITION.FIRST_AVAILABILITY);
  assert.equal(itemDe.status, WATCH_STATUS.NO_VERIFIED_OFFER, 'DE availability is evaluated separately');
  assert.equal(itemDe.notification, null);

  // A new offer on an already buyable part is never a new unique buy opportunity.
  ev = evaluateWatchAvailability({
    customStorage: watchStorage,
    now: '2026-12-23T09:00:00Z',
    currentByPart: {
      '99999999981': { market: 'NL', available: true, offer_count: 2, offers: [{ provider: 'amazon', marketplace: 'amazon.nl' }, { provider: 'ebay', marketplace: 'ebay.nl' }], needs_evidence: false }
    }
  });
  assert.equal(ev.counts.new_unique_buyable, 0);
  assert.equal(ev.counts.first_availability, 0);
  assert.equal(ev.counts.new_supplier, 1);
  assert.equal(ev.transitions[0].type, WATCH_TRANSITION.NEW_SUPPLIER);
  assert.equal(ev.transitions[0].counts_as_new_unique_buyable, false);
  itemNl = loadWatchlist(watchStorage).find((i) => i.market === 'NL');
  assert.equal(itemNl.notification.counts_as_new_unique_buyable, false);
  assert.equal(itemNl.has_ever_been_available, true);

  // Additional offer from the same supplier -> ADDITIONAL_OFFER, still not unique.
  ev = evaluateWatchAvailability({
    customStorage: watchStorage,
    now: '2026-12-23T10:00:00Z',
    currentByPart: {
      '99999999981': { market: 'NL', available: true, offer_count: 3, offers: [{ provider: 'amazon', marketplace: 'amazon.nl' }, { provider: 'amazon', marketplace: 'amazon.nl' }, { provider: 'ebay', marketplace: 'ebay.nl' }], needs_evidence: false }
    }
  });
  assert.equal(ev.counts.additional_offer, 1);
  assert.equal(ev.counts.new_unique_buyable, 0);

  // Offer withdrawal (same suppliers, fewer offers).
  ev = evaluateWatchAvailability({
    customStorage: watchStorage,
    now: '2026-12-23T11:00:00Z',
    currentByPart: {
      '99999999981': { market: 'NL', available: true, offer_count: 1, offers: [{ provider: 'amazon', marketplace: 'amazon.nl' }], needs_evidence: false }
    }
  });
  assert.equal(ev.transitions[0].type, WATCH_TRANSITION.OFFER_WITHDRAWN);

  // Expired / withdrawn availability -> NO_LONGER_AVAILABLE.
  ev = evaluateWatchAvailability({
    customStorage: watchStorage,
    now: '2026-12-23T12:00:00Z',
    currentByPart: { '99999999981': { market: 'NL', available: false, offer_count: 0, offers: [], needs_evidence: false } }
  });
  assert.equal(ev.transitions[0].type, WATCH_TRANSITION.OFFER_EXPIRED);
  assert.equal(ev.counts.new_unique_buyable, 0);
  itemNl = loadWatchlist(watchStorage).find((i) => i.market === 'NL');
  assert.equal(itemNl.status, WATCH_STATUS.NO_LONGER_AVAILABLE);
  assert.equal(itemNl.notification.type, WATCH_TRANSITION.OFFER_EXPIRED);

  // Returning offer after it disappeared is never "first" again.
  ev = evaluateWatchAvailability({
    customStorage: watchStorage,
    now: '2026-12-23T13:00:00Z',
    currentByPart: { '99999999981': { market: 'NL', available: true, offer_count: 1, offers: [{ provider: 'amazon', marketplace: 'amazon.nl' }], needs_evidence: false } }
  });
  assert.notEqual(ev.transitions[0].type, WATCH_TRANSITION.FIRST_AVAILABILITY);
  assert.equal(ev.counts.new_unique_buyable, 0);

  // Notification seen + removal.
  itemNl = loadWatchlist(watchStorage).find((i) => i.market === 'NL');
  assert.equal(markWatchNotificationSeen(itemNl.id, watchStorage).success, true);
  assert.equal(loadWatchlist(watchStorage).find((i) => i.market === 'NL').notification.seen, true);
  assert.equal(removeFromWatchlist(itemNl.id, watchStorage).success, true);
  assert.equal(loadWatchlist(watchStorage).length, 1);

  // Parts-watch snapshot contract: no prices, stock, delivery promises or URLs.
  const emptySnapshot = collectPartsWatchSnapshot({ partNumbers: [], market: 'NL' });
  assert.equal(emptySnapshot.schema_version, 'phase137-parts-watch-v1');
  assert.deepEqual(emptySnapshot.parts, {});
  const snap = collectPartsWatchSnapshot({ partNumbers: ['11400074100', '11400074100', 'bad', '99999999999'], market: 'NL' });
  assert.equal(snap.limits.requested, 2, 'duplicates and invalid part numbers are dropped');
  assert.equal(snap.market, 'NL');
  assert.ok(snap.parts['11400074100']);
  assert.equal(typeof snap.parts['11400074100'].available, 'boolean');
  assert.equal(Array.isArray(snap.parts['11400074100'].offers), true);
  const snapText = JSON.stringify(snap);
  for (const forbidden of ['price', 'stock', 'delivery_time', 'http://', 'https://', 'affiliate_url', 'serial']) {
    assert.equal(snapText.toLowerCase().includes(forbidden.toLowerCase()), false, `watch snapshot must not contain ${forbidden}`);
  }

  /* 3. User Demand Intelligence */
  const nowIso = new Date().toISOString();
  const demandRows = [
    { event_type: 'machinegarage_part_saved', is_test: 0, created_at: nowIso, page_path: '/kettingzagen/ms-261/onderdelen/', metadata_json: JSON.stringify({ part_number: '11400074100', model_slug: 'ms-261', action_context: 'save_part' }) },
    { event_type: 'machinegarage_part_saved', is_test: 0, created_at: nowIso, page_path: '/kettingzagen/ms-261/onderdelen/', metadata_json: JSON.stringify({ part_number: '11400074100', model_slug: 'ms-261', action_context: 'save_part' }) },
    { event_type: 'machinegarage_part_watch', is_test: 0, created_at: nowIso, page_path: '/kettingzagen/ms-261/onderdelen/', metadata_json: JSON.stringify({ part_number: '99999999971', model_slug: 'ms-261', action_context: 'watch_part', serial_number: 'SECRET_SERIAL', note: 'SECRET_NOTE', email: 'secret@example.test' }) },
    { event_type: 'machinegarage_part_saved', is_test: 1, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999972', model_slug: 'ms-261' }) },
    { event_type: 'machinegarage_part_saved', is_test: 0, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999973', model_slug: 'ms-261', automation_reason: 'headless_browser' }) },
    { event_type: 'machinegarage_part_saved', is_test: 0, created_at: nowIso, metadata_json: JSON.stringify({ part_number: 'not-a-part', model_slug: 'ms-261' }) },
    { event_type: 'maintenance_part_click', is_test: 0, created_at: nowIso, page_path: '/de/ketten/', metadata_json: JSON.stringify({ part_number: '11400074100', model_slug: 'ms-261', site_language: 'de-DE', market: 'DE' }) }
  ];
  const demand = aggregateUserDemandRows(demandRows, {
    buyableByMarket: { NL: new Set(['11400074100']), DE: new Set(), available: true }
  });
  assert.equal(demand.status, 'MEASURED_CONSENTED_ACTIONS');
  assert.equal(demand.totals.events_considered, 7, 'only user demand event types are considered (invalid part row is skipped)');
  assert.equal(demand.totals.skipped_unknown_or_invalid, 1);
  assert.equal(demand.totals.deduped_signals, 3);
  assert.equal(demand.totals.unique_parts, 2);
  assert.equal(demand.totals.save_actions, 1, 'same-day duplicate save is counted once');
  assert.equal(demand.totals.watch_actions, 1);
  assert.equal(demand.totals.part_click_actions, 1);
  assert.equal(demand.totals.skipped_test_or_automation, 2);
  assert.equal(demand.totals.markets.NL, 2);
  assert.equal(demand.totals.markets.DE, 1);
  assert.equal(demand.totals.signals_without_offer, 2);
  assert.equal(demand.totals.signals_with_offer, 1);
  assert.equal(demand.signals.some((s) => s.part_number === '99999999972'), false, 'test row excluded');
  assert.equal(demand.signals.some((s) => s.part_number === '99999999973'), false, 'automation row excluded');
  const demandText = JSON.stringify(demand);
  for (const secret of ['SECRET_SERIAL', 'SECRET_NOTE', 'secret@example.test']) {
    assert.equal(demandText.includes(secret), false, `demand output must not contain ${secret}`);
  }
  assert.equal(demand.privacy.consent_gated, true);
  assert.equal(demand.privacy.test_and_bot_events_excluded, true);
  assert.equal(demand.demand_related_activations.status, 'NOT_MEASURED');

  // No rows -> no invented demand.
  const noDemand = aggregateUserDemandRows([], { buyableByMarket: { NL: new Set(), DE: new Set(), available: true } });
  assert.equal(noDemand.status, 'NO_PRODUCTION_DEMAND_YET');
  assert.equal(noDemand.signals.length, 0);
  assert.deepEqual([...normalizeDemandScoreMap(noDemand).keys()], []);
  assert.equal(userDemandScoreBoost(noDemand, '11400074100'), 0);

  // Integration in the existing priority engine: bounded extra signal, no second queue.
  const queueRows = [
    { part_number: '10000000001', part_name: 'A', markets: ['nl'], gsc_models: [], sections: [] },
    { part_number: '10000000002', part_name: 'B', markets: ['nl'], gsc_models: ['MS 261'], sections: [] },
    { part_number: '10000000003', part_name: 'C', markets: ['nl'], gsc_models: [], sections: [] }
  ];
  const baselineQueue = rankFirstBuyQueue(queueRows, { limit: 10 });
  assert.equal(baselineQueue.summary.user_demand_status, 'NO_PRODUCTION_DEMAND');
  assert.equal(baselineQueue.queue[0].part_number, '10000000002', 'GSC tie-breaker unchanged without demand');
  const demandMap = new Map([['10000000001', 40]]);
  const demandQueue = rankFirstBuyQueue(queueRows, { limit: 10, userDemand: demandMap });
  assert.equal(demandQueue.summary.with_user_demand, 1);
  assert.equal(demandQueue.queue[0].part_number, '10000000001', 'measured demand breaks ties but stays inside existing queue');
  assert.equal(demandQueue.queue.length, baselineQueue.queue.length);
  assert.equal(demandQueue.summary.parts_queued, baselineQueue.summary.parts_queued);
  const growth = rankGrowthOpportunities([
    { part_number: '10000000001', marketplaces: ['amazon.nl'], gsc_models: [], sections: [] },
    { part_number: '10000000002', marketplaces: ['amazon.nl'], gsc_models: [], sections: [] }
  ], { limit: 10, userDemand: demandMap });
  assert.equal(growth.summary.user_demand_status, 'MEASURED_USED_AS_EXTRA_SIGNAL');
  assert.equal(growth.rows[0].part_number, '10000000001');

  /* 4. Smart Maintenance + ICS + e-mail architecture */
  addSavedPart({ part_number: '11400074100', part_name: 'Ketting', model_slug: 'ms-261', model_name: 'MS 261', variant: 'CM', fitment_proven: true }, storage);
  const garage = buildMachineGarage({
    dossiers: [{
      id: 'dos_p137_1',
      identity: { model_slug: 'ms-261', model_name: 'MS 261' },
      machine: { model_slug: 'ms-261', model_name: 'MS 261', serial_number: '184592301' },
      maintenance: {
        last_service_date: '2026-09-01',
        events: [{ id: 'ev1', date: '2026-09-01', type: 'SPARK_PLUG', label: 'Bougie', note: 'PRIVATE_NOTE_137', cost_eur: 12.5 }],
        reminders: [{ id: 'rem1', due_date: '2027-02-01', type: 'GENERAL_SERVICE', label: 'Eigen inspectie', completed: false }]
      },
      repairs: []
    }],
    savedParts: loadSavedParts(storage),
    watchlist: [{ id: 'pw_99999999981_nl', part_number: '99999999981', model_slug: 'ms-261', market: 'NL', status: 'NO_VERIFIED_OFFER' }],
    personalTasks: [
      { id: 'pt_1', label: 'Ketting scherpen', due_date: '2027-01-15', model_slug: 'ms-261', status: 'PLANNED', cost_eur: null },
      { id: 'pt_2', label: 'Bougie vervangen', due_date: '2026-12-01', model_slug: 'ms-261', status: 'COMPLETED', cost_eur: 12.5 }
    ],
    locale: 'nl-NL',
    todayStr: '2026-12-23'
  });
  const machine = garage.machines[0];
  assert.equal(machine.saved_parts_count, 2, 'installed part remains in list for current machine');
  assert.equal(machine.open_saved_parts, 2);
  assert.equal(machine.watched_parts_count, 1);
  assert.equal(machine.personal_tasks.planned_count, 1);
  assert.equal(machine.personal_tasks.completed_count, 1);
  assert.equal(machine.personal_tasks.total_cost_eur, 12.5);
  assert.equal(machine.personal_tasks.official_intervals_separate, true);
  assert.equal(machine.personal_tasks.completed[0].source, 'USER_PLANNED');
  assert.equal(machine.personal_tasks.completed[0].official_interval, false);
  assert.equal(garage.summary.saved_parts_total, 2);
  assert.equal(garage.summary.unsupported_saved_parts, 1, 'part without machine stays unattached, never silently assigned');
  assert.equal(garage.summary.personal_tasks_planned, 1);
  assert.equal(garage.summary.personal_tasks_completed, 1);
  assert.equal(garage.summary.personal_tasks_total_cost_eur, 12.5);
  assert.equal(garage.email_delivery_enabled, false);
  assert.equal(garage.commercial_mail_enabled, false);

  const taskIcs = buildPersonalTasksIcs(
    [{ id: 'pt_1', label: 'Ketting scherpen', due_date: '2027-01-15', status: 'PLANNED', note: 'PRIVATE_NOTE_137' }],
    { locale: 'nl-NL', now: '2026-12-23T08:00:00Z' }
  );
  assert.ok(taskIcs && taskIcs.includes('BEGIN:VCALENDAR'));
  assert.ok(taskIcs.includes('DTSTART;VALUE=DATE:20270115'));
  assert.ok(taskIcs.includes('eigen herinnering'));
  assert.ok(taskIcs.includes('Geen officieel STIHL-onderhoudsinterval'));
  for (const forbidden of ['PRIVATE_NOTE_137', '184592301', 'http://', 'https://', 'amazon.', 'ebay.']) {
    assert.equal(taskIcs.includes(forbidden), false, `personal task ICS must not contain ${forbidden}`);
  }
  const deTaskIcs = buildPersonalTasksIcs([{ id: 'pt_1', label: 'Kette schärfen', due_date: '2027-01-15', status: 'PLANNED' }], { locale: 'de-DE' });
  assert.ok(deTaskIcs.includes('PRODID:-//STIHLDecoder//Machinegarage Personal Tasks//DE'));
  assert.ok(deTaskIcs.includes('Kein offizielles STIHL-Wartungsintervall'));

  const emailPolicy = describeEmailReminderPolicy('nl-NL');
  assert.equal(emailPolicy.delivery_enabled, false);
  assert.equal(emailPolicy.commercial_mail_enabled, false);
  assert.equal(emailPolicy.provider_configured, false);
  assert.equal(emailPolicy.default_enabled, false);
  assert.equal(emailPolicy.double_opt_in_required_before_delivery, true);
  assert.equal(emailPolicy.separate_consent_per_class, true);
  assert.ok(emailPolicy.retention.unconfirmed_opt_in_days > 0);
  const arch = describeEmailReminderArchitecture('de-DE');
  assert.equal(arch.delivery_enabled, false);
  assert.equal(arch.provider_configured, false);
  assert.equal(arch.active_delivery, false);
  assert.equal(arch.owner_consent_required_for_provider, true);
  assert.equal(arch.default_state, 'OFF');
  assert.equal(arch.message_classes.SERVICE.requires_separate_opt_in, true);
  assert.equal(arch.message_classes.COMMERCIAL.requires_separate_opt_in, true);
  assert.equal(arch.message_classes.COMMERCIAL.default_enabled, false);
  assert.equal(arch.consent.separate_per_message_class, true);
  assert.equal(arch.unsubscribe.one_click, true);
  assert.equal(arch.unsubscribe.login_required, false);
  assert.ok(arch.retention.consent_and_preferences_after_withdrawal_days > 0);
  assert.ok(arch.minimal_storage.includes('message_class'));
  assert.equal(arch.minimal_storage.includes('serial_number'), false);
  assert.equal(arch.local_fallback.account_required, false);

  /* 5. SupplierFeedAdapter — Bol.com entry + capabilities, no fabricated access */
  const bol = SUPPLIER_PROGRAMS.bol_com_site_1573864;
  assert.ok(bol);
  assert.equal(bol.site_id, 1573864);
  assert.equal(bol.account_status, 'NIEUW');
  assert.equal(bol.status, SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION);
  assert.equal(bol.authorized, false);
  assert.equal(bol.active, false);
  assert.equal(bol.api_access_confirmed, false);
  assert.equal(bol.feed_access_confirmed, false);
  assert.equal(bol.feed_url, null);
  assert.equal(bol.owner_authorization_required, true);
  assert.equal(SUPPLIER_ADAPTER_CAPABILITIES.bol.site_id, 1573864);
  assert.equal(SUPPLIER_ADAPTER_CAPABILITIES.bol.authorized, false);
  assert.ok(SUPPLIER_ADAPTER_CAPABILITIES.simon_profi_technik_awin);
  assert.ok(SUPPLIER_ADAPTER_CAPABILITIES.amazon && SUPPLIER_ADAPTER_CAPABILITIES.ebay);
  assert.ok(SUPPLIER_ADAPTER_CAPABILITIES.future_authorized_supplier);
  const adapterText = JSON.stringify({ bol, caps: SUPPLIER_ADAPTER_CAPABILITIES });
  assert.equal(/https?:\/\//.test(adapterText), false, 'no fabricated supplier URLs/links');
  assert.equal(/client_secret|api_key|token=/i.test(adapterText), false, 'no fabricated credentials');

  /* 6. SSR NL/DE parity and no personal data in SSR/monitor */
  const db = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'stihl_database.json'), 'utf8'));
  const model = (db.models || []).find((m) => m.model_name === 'MS 261') || db.models[0];
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, db);
  const realPart = sections[0]?.parts?.[0];
  assert.ok(realPart && /^\d{11}$/.test(realPart.part_number), 'test needs a real catalog part');
  const nlParts = renderModelPartsPageHtml(model, db);
  const deParts = renderGermanModelPartsPage(model, db);
  const nlPart = renderPartDetailPageHtml(realPart.part_number, db);
  const dePart = renderGermanPartPage(realPart.part_number, db);
  for (const [label, html] of [['nl model parts', nlParts], ['de model parts', deParts], ['nl part', nlPart], ['de part', dePart]]) {
    assert.ok(html.includes('data-psl-save'), `${label} has save control`);
    assert.ok(html.includes('/src/parts/PartsListPageControls.js'), `${label} loads shared controls`);
    assert.ok(html.includes('Bewaard betekent nooit automatisch compatibel') || html.includes('nie automatisch kompatibel'), `${label} shows compatibility caveat`);
  }
  assert.ok(nlParts.includes('data-psl-watch'), 'model parts rows without offer show watch control');
  assert.ok(deParts.includes('data-psl-watch'));
  assert.ok(nlPart.includes('data-psl-watch'));
  assert.ok(nlPart.includes('data-psl-model-select'), 'part page offers compatible model selection');
  assert.ok(dePart.includes('data-psl-model-select'));
  // Existing buy controls stay present and appear before the new save controls in each row.
  assert.ok(nlParts.indexOf('data-offer-button') !== -1 || nlParts.includes('Bekijk onderdeel'));
  assert.equal(nlPart.indexOf('Direct bestellen') < nlPart.indexOf('data-parts-list-actions'), true, 'buy buttons keep their place above personal controls');

  // Analytics summary with and without consent-gated demand rows.
  const baseRows = [
    { event_type: EVENT_TYPES.MACHINEGARAGE_PART_SAVED, is_test: 0, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999961', model_slug: 'ms-261', action_context: 'save_part' }) },
    { event_type: EVENT_TYPES.MACHINEGARAGE_PART_SAVED, is_test: 0, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999961', model_slug: 'ms-261', action_context: 'save_part' }) },
    { event_type: EVENT_TYPES.MACHINEGARAGE_PART_WATCH, is_test: 0, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999962', model_slug: 'ms-261', action_context: 'watch_part' }) },
    { event_type: EVENT_TYPES.MACHINEGARAGE_WATCH_AVAILABILITY, is_test: 0, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999962', model_slug: 'ms-261', action_context: 'WATCH_AVAILABILITY_FIRST' }) },
    { event_type: EVENT_TYPES.MACHINEGARAGE_PART_SAVED, is_test: 1, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999963', model_slug: 'ms-261' }) },
    { event_type: EVENT_TYPES.AFFILIATE_CLICK, is_test: 0, created_at: nowIso, metadata_json: JSON.stringify({ part_number: '99999999961', provider: 'amazon', marketplace: 'amazon.nl', link_type: 'DIRECT_OFFER', is_genuine_oem: true }) }
  ];
  const analytics = summarizeAnalyticsRows(baseRows, {
    buyableByMarket: { NL: new Set(['99999999961']), DE: new Set(), available: true },
    nowMs: Date.parse(nowIso)
  });
  assert.ok(analytics.machinegarage_usage);
  assert.equal(analytics.machinegarage_usage.parts_saved, 2, 'test row excluded from counter');
  assert.equal(analytics.machinegarage_usage.parts_watched, 1);
  assert.equal(analytics.machinegarage_usage.watch_first_availability, 1);
  assert.equal(analytics.machinegarage_usage.affiliate_clicks, 0);
  assert.equal(analytics.user_demand_intelligence.status, 'MEASURED_CONSENTED_ACTIONS');
  assert.equal(analytics.user_demand_intelligence.totals.deduped_signals, 2);
  assert.equal(analytics.user_demand_intelligence.totals.save_actions, 1);
  assert.equal(analytics.user_demand_intelligence.totals.watch_actions, 1);
  assert.equal(analytics.user_demand_intelligence.signals.find((s) => s.part_number === '99999999961').has_existing_offer, true);
  assert.equal(analytics.user_demand_intelligence.signals.find((s) => s.part_number === '99999999962').has_existing_offer, false);
  assert.equal(analytics.real_clicks_breakdown.by_provider.amazon, 1);
  for (const signal of analytics.user_demand_intelligence.signals) {
    assert.deepEqual(Object.keys(signal).sort(), ['action_breakdown', 'actions', 'demand_score', 'has_existing_offer', 'market', 'model_slug', 'part_click_actions', 'part_number', 'save_actions', 'unique_days', 'watch_actions']);
  }
  // No demand events (e.g. no consent) -> no invented demand.
  const emptyAnalytics = summarizeAnalyticsRows(baseRows.filter((r) => r.event_type === EVENT_TYPES.MACHINEGARAGE_AFFILIATE_CLICK), { nowMs: Date.parse(nowIso) });
  assert.equal(emptyAnalytics.user_demand_intelligence.status, 'NO_PRODUCTION_DEMAND_YET');
  assert.equal(emptyAnalytics.user_demand_intelligence.totals.deduped_signals, 0);
  assert.equal(USER_DEMAND_EVENT_TYPES.includes(EVENT_TYPES.MACHINEGARAGE_PART_SAVED), true);

  /* 7. HTTP ��� hub, static controls, watch endpoint, consent gating + dedupe, monitor */
  const { server } = await import('../server.js');
  const address = await new Promise((resolve) => {
    if (server.listening) resolve(server.address());
    else server.once('listening', () => resolve(server.address()));
  });
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const originalTestMode = process.env.NODE_ENV;

  try {
    const nlHub = await httpRequest(baseUrl, '/stihl-paspoort/');
    assert.equal(nlHub.status, 200);
    assert.ok(nlHub.text.includes('id="machinegarage-journey"'), 'Phase 136 hub contract stays intact');
    assert.ok(nlHub.text.includes('id="machinegarage-overview-body"'));
    assert.ok(nlHub.text.includes('data-psl-hub="true"'));
    assert.ok(nlHub.text.includes('/src/parts/PartsListPageControls.js'));
    assert.ok(nlHub.text.includes('data-reminder-email-status="not-active"'));
    assert.equal(nlHub.text.includes('type="email"'), false, 'hub still collects no e-mail addresses');
    assert.equal(/name="email"/i.test(nlHub.text), false);

    const deHub = await httpRequest(baseUrl, '/de/meine-maschinen/');
    assert.equal(deHub.status, 200);
    assert.ok(deHub.text.includes('data-psl-hub="true"'));
    assert.ok(deHub.text.includes('Meine Teileliste'));
    assert.ok(deHub.text.includes('/src/parts/PartsListPageControls.js'));

    for (const asset of [
      '/src/parts/PersonalPartsList.js',
      '/src/parts/PartsListPageControls.js',
      '/src/passport/MachineGarage.js',
      '/src/components/MachineDossierManager.js'
    ]) {
      const res = await httpRequest(baseUrl, asset);
      assert.equal(res.status, 200, `${asset} must be served`);
      assert.ok(String(res.headers['content-type'] || '').includes('javascript'));
    }

    const legacyAsset = await httpRequest(baseUrl, '/src/affiliate/UserDemandSignal.js');
    assert.equal(legacyAsset.status, 404, 'server-side only modules are not public static assets');

    const partsWatchRes = await httpRequest(baseUrl, '/api/database-monitor/parts-watch.json?market=NL&parts=11400074100,11400074100,bad');
    assert.equal(partsWatchRes.status, 200);
    assert.equal(partsWatchRes.headers['x-robots-tag'], 'noindex, nofollow');
    const partsWatch = JSON.parse(partsWatchRes.text);
    assert.equal(partsWatch.market, 'NL');
    assert.equal(partsWatch.limits.requested, 1);
    assert.ok(partsWatch.parts['11400074100']);
    assert.equal(partsWatch.parts.bad, undefined);
    assert.equal(/https?:\/\//.test(partsWatchRes.text), false);

    // Telemetry without consent must not be recorded.
    const beforeSummaryRes = await httpRequest(baseUrl, '/api/database-monitor/analytics-summary.json');
    assert.equal(beforeSummaryRes.status, 200);
    const beforeSummary = JSON.parse(beforeSummaryRes.text);
    assert.ok(beforeSummary.machinegarage_usage);
    assert.ok(beforeSummary.user_demand_intelligence);
    const beforeSignals = beforeSummary.user_demand_intelligence.totals.deduped_signals;
    const beforeSaves = beforeSummary.machinegarage_usage.parts_saved;

    const demandPart = '999' + String(Date.now()).slice(-8);
    const demandBody = JSON.stringify({
      event_type: 'machinegarage_part_saved',
      part_number: demandPart,
      model_slug: 'ms-261',
      page_path: '/kettingzagen/ms-261/onderdelen/',
      source_page: '/kettingzagen/ms-261/onderdelen/',
      action_context: 'save_part',
      note: 'MAG_NOT_BE_STORED',
      serial_number: 'MAG_NOT_BE_STORED',
      email: 'x@example.test'
    });
    const noConsent = await httpRequest(baseUrl, '/api/telemetry/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': BROWSER_UA, Origin: baseUrl, 'x-forwarded-for': '198.51.100.137' },
      body: demandBody
    });
    assert.equal(noConsent.status, 202);
    assert.equal(JSON.parse(noConsent.text).recorded, false);

    const consentHeaders = {
      'Content-Type': 'application/json',
      'User-Agent': BROWSER_UA,
      Origin: baseUrl,
      Cookie: 'stihl_cookie_consent=granted',
      'x-forwarded-for': '198.51.100.137'
    };
    const withConsent1 = await httpRequest(baseUrl, '/api/telemetry/event', { method: 'POST', headers: consentHeaders, body: demandBody });
    assert.equal(withConsent1.status, 202);
    assert.equal(JSON.parse(withConsent1.text).recorded, true);
    const withConsent2 = await httpRequest(baseUrl, '/api/telemetry/event', { method: 'POST', headers: consentHeaders, body: demandBody });
    assert.equal(withConsent2.status, 202);
    // Unknown event types keep being rejected.
    const unknown = await httpRequest(baseUrl, '/api/telemetry/event', {
      method: 'POST', headers: consentHeaders, body: JSON.stringify({ event_type: 'evil_event', part_number: demandPart })
    });
    assert.equal(unknown.status, 400);

    const afterSummaryRes = await httpRequest(baseUrl, '/api/database-monitor/analytics-summary.json');
    const afterSummary = JSON.parse(afterSummaryRes.text);
    assert.equal(afterSummary.machinegarage_usage.parts_saved, beforeSaves + 1, 'duplicate same-day save collapses via deterministic event_id');
    assert.equal(afterSummary.user_demand_intelligence.totals.deduped_signals, beforeSignals + 1, 'no duplicate demand signal for repeated action');
    const signal = afterSummary.user_demand_intelligence.signals.find((s) => s.part_number === demandPart && s.market === 'NL');
    assert.ok(signal && signal.save_actions === 1);
    assert.equal(signal.has_existing_offer, false);
    const afterText = afterSummaryRes.text;
    for (const secret of ['MAG_NOT_BE_STORED', 'x@example.test']) {
      assert.equal(afterText.includes(secret), false, `analytics summary must not leak ${secret}`);
    }

    const monitor = await httpRequest(baseUrl, '/database-monitor/');
    assert.equal(monitor.status, 200);
    assert.ok(monitor.text.includes('machinegarage-user-demand-monitor'));
    assert.ok(monitor.text.includes('Machinegarage &amp; User Demand'));
    assert.ok(monitor.text.includes('NOT_MEASURED'));
    assert.ok(monitor.text.includes('Top gededupliceerde gebruikersvraag'));
    assert.equal(monitor.text.includes(demandPart) || monitor.text.includes('Top gededupliceerde'), true);
  } finally {
    if (originalTestMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalTestMode;
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('PHASE137_CONTRACT_TESTS_OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
