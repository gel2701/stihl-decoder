/**
 * tests/wave8e_needs_evidence_ledger.test.js
 *
 * Wave 8E — persistent NEEDS_EVIDENCE candidate ledger.
 *
 * Pins the Activation-First rules the ledger must never break:
 *  1. a REVIEW candidate is stored with every field a later pass needs,
 *  2. a candidate is stored once per (marketplace, listing, part),
 *  3. an ACCEPT marks it RECOVERED and a later review never downgrades that,
 *  4. REJECTED happens only on a proven wrong match,
 *  5. delivery is classified per audience (NL / DE / unknown), never guessed,
 *  6. stale evidence is kept but not re-examined by default.
 *
 * Run: node tests/wave8e_needs_evidence_ledger.test.js
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  buildCandidateRecord,
  classifyDelivery,
  loadNeedsEvidenceLedger,
  markRecovered,
  markReviewed,
  openCandidates,
  saveNeedsEvidenceLedger,
  summarizeLedger,
  upsertCandidate
} from '../src/affiliate/NeedsEvidenceLedger.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wave8e-ledger-'));

const summaryItem = (over = {}) => ({
  item_id: 'v1|266427040413|0',
  title: 'STIHL Zylinder MS 261 1141 020 1200',
  mpn: '1141 020 1200',
  brand: 'STIHL',
  price: { value: 99.95, currency: 'EUR' },
  shipping_options: [{
    shippingServiceCode: 'DE_DHL',
    shipToLocations: ['DE'],
    shippingCost: { value: '12.90', currency: 'EUR' }
  }],
  affiliate_url: 'https://www.ebay.de/itm/266427040413?campid=5339245312',
  ...over
});

const reviewVerdict = (over = {}) => ({
  decision: 'REVIEW',
  reason_codes: ['SHIPPING_NOT_CONFIRMED'],
  first_blocking_step: 'SHIPPING_NOT_CONFIRMED',
  match_type: 'EXACT_MPN',
  evidence_gaps: ['SHIPPING_TO_NL'],
  offer: {
    item_id: 'v1|266427040413|0',
    title: 'STIHL Zylinder MS 261 1141 020 1200',
    mpn: '1141 020 1200',
    brand: 'STIHL',
    affiliate_url: 'https://www.ebay.de/itm/266427040413?campid=5339245312',
    shipping_status: 'SHIPPING_UNKNOWN',
    item_price: 99.95,
    currency: 'EUR',
    checked_at: '2026-12-10T10:00:00.000Z'
  },
  ...over
});

function record(over = {}, verdictOver = {}, itemOver = {}) {
  return buildCandidateRecord({
    part_number: '11410201200',
    marketplace: 'EBAY_DE',
    item: summaryItem(itemOver),
    verdict: reviewVerdict(verdictOver),
    model_compatibility: ['MS 261', 'MS 260'],
    search_source: 'STIHL MS 261@200|MODEL_DEEP|wave8e_01',
    batch_id: 'wave8e_01',
    ...over
  });
}

// 1. Every required field is stored.
{
  const row = record();
  assert.equal(row.part_number, '11410201200');
  assert.equal(row.marketplace, 'EBAY_DE');
  assert.equal(row.listing_id, 'v1|266427040413|0');
  assert.equal(row.asin, null);
  assert.match(row.title, /MS 261/);
  assert.deepEqual(row.model_compatibility, ['MS 261', 'MS 260']);
  assert.ok(row.evidence_present.includes('CANONICAL_PART_NUMBER'));
  assert.ok(row.evidence_present.includes('LISTING_MPN'));
  assert.ok(row.evidence_present.includes('AFFILIATE_URL'));
  assert.deepEqual(row.evidence_missing, ['SHIPPING_TO_NL', 'SHIPPING_NOT_CONFIRMED']);
  assert.equal(row.blocking_reason, 'SHIPPING_NOT_CONFIRMED');
  assert.equal(row.original_evidence_at, '2026-12-10T10:00:00.000Z');
  assert.ok(row.last_reviewed_at);
  assert.equal(row.search_source, 'STIHL MS 261@200|MODEL_DEEP|wave8e_01');
  assert.equal(row.recovery.status, 'OPEN');
  assert.equal(row.raw_item.mpn, '1141 020 1200');
  assert.equal(row.raw_item.shipping_options[0].shipToLocations[0], 'DE');
}

// 2. Delivery is classified from evidence only.
{
  assert.deepEqual(classifyDelivery(summaryItem(), 'EBAY_DE'), {
    destinations: ['DE'],
    nl: 'DOES_NOT_SHIP',
    de: 'CONFIRMED',
    audiences: ['DE'],
    marketplace_audience: 'DE'
  });
  const both = summaryItem({ shipping_options: [{ shipToLocations: ['NL', 'DE'] }] });
  assert.deepEqual(classifyDelivery(both, 'EBAY_NL').audiences, ['NL', 'DE']);
  assert.equal(classifyDelivery({ shipping_options: [] }, 'EBAY_NL').nl, 'UNKNOWN');
  assert.deepEqual(classifyDelivery({ shipping_options: [] }, 'EBAY_NL').audiences, []);
}

// 3. One record per marketplace + listing + part; later evidence refreshes it.
{
  const doc = loadNeedsEvidenceLedger(path.join(TMP, 'missing.json'));
  upsertCandidate(doc, record());
  upsertCandidate(doc, record({}, {}, { mpn: '1141 020 1200', shipping_options: [{ shipToLocations: ['NL'] }] }));
  assert.equal(Object.keys(doc.items).length, 1);
  const stored = Object.values(doc.items)[0];
  assert.equal(stored.review_count, 2);
  assert.equal(stored.delivery.nl, 'CONFIRMED');
}

// 4. ACCEPT marks RECOVERED and a later review does not downgrade it.
{
  const doc = loadNeedsEvidenceLedger(path.join(TMP, 'missing2.json'));
  const row = record();
  upsertCandidate(doc, row);
  assert.equal(markRecovered(doc, { part_number: '11410201200', marketplace: 'EBAY_DE' }, { store_key: 'k' }), 1);
  assert.equal(doc.items[row.key].recovery.status, 'RECOVERED');
  upsertCandidate(doc, record());
  assert.equal(doc.items[row.key].recovery.status, 'RECOVERED');
}

// 5. Only a proven wrong match becomes REJECTED.
{
  const doc = loadNeedsEvidenceLedger(path.join(TMP, 'missing3.json'));
  const row = record();
  upsertCandidate(doc, row);
  markReviewed(doc, row.key, { decision: 'REVIEW', reason_codes: ['SHIPPING_NOT_CONFIRMED'] });
  assert.equal(doc.items[row.key].recovery.status, 'OPEN');
  markReviewed(doc, row.key, { decision: 'REJECT', reason_codes: ['CONFLICTING_MPN'] });
  assert.equal(doc.items[row.key].recovery.status, 'REJECTED');
  assert.equal(doc.items[row.key].recovery.attempts, 2);
}

// 6. Persistence round-trip and stale handling.
{
  const file = path.join(TMP, 'ledger.json');
  const doc = loadNeedsEvidenceLedger(file);
  const fresh = record({}, {}, { item_id: 'v1|1|0' });
  const stale = record({}, {}, { item_id: 'v1|2|0' });
  stale.original_evidence_at = '2026-01-01T00:00:00.000Z';
  stale.last_reviewed_at = '2026-01-01T00:00:00.000Z';
  upsertCandidate(doc, fresh);
  upsertCandidate(doc, stale);
  saveNeedsEvidenceLedger(doc, file);
  const reloaded = loadNeedsEvidenceLedger(file);
  assert.equal(reloaded.item_count, 2);
  assert.equal(reloaded.policy, 'CANDIDATES_ARE_KEPT_AS_NEEDS_EVIDENCE_AND_NEVER_PUBLISHED_AS_ACTIVE');
  assert.equal(summarizeLedger(reloaded).open, 2);
  const freshOnly = openCandidates(reloaded, { now: Date.parse('2026-12-11T00:00:00.000Z') });
  assert.equal(freshOnly.length, 1);
  assert.equal(freshOnly[0].listing_id, 'v1|1|0');
  const all = openCandidates(reloaded, { now: Date.parse('2026-12-11T00:00:00.000Z'), includeStale: true });
  assert.equal(all.length, 2);
  assert.equal(fs.existsSync(file), true);
  assert.equal(fs.readdirSync(TMP).some(name => name.endsWith('.tmp')), false);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('wave8e_needs_evidence_ledger: all assertions passed');
