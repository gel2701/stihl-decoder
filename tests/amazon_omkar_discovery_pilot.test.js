import test from 'node:test';
import assert from 'node:assert/strict';
import { candidatesFromOmkar } from '../scripts/amazon_omkar_discovery_pilot.mjs';

test('discovery never promotes, and exact 11-digit title only means a lead', () => {
  const rows = { results: [
    { asin: 'B001OK9XF8', title: 'STIHL onderdeel 1118 190 0600', brand: 'Stihl' },
    { asin: 'B0ABC12345', title: 'STIHL onderdeel 11181900600 / 99999999999' },
    { asin: 'B0ABC12346', title: 'Maaier zonder nummer' },
    { asin: 'B0ABC12347', title: 'advertentie 11181900600', is_sponsored: true }
  ] };
  const out = candidatesFromOmkar(rows, '11181900600', 'amazon.de');
  assert.equal(out.length, 3);
  assert.deepEqual(out.map(x => x.discovery_match),
    ['EXACT_TITLE_NUMBER', 'CONFLICTING_TITLE_NUMBER', 'SEARCH_RESULT_ONLY']);
  assert.ok(out.every(x => x.status === 'NEEDS_EVIDENCE' && x.discovery_source === 'omkar_scraper_unverified'));
  assert.ok(out.every(x => !('price' in x) && !('affiliate_url' in x)));
});
test('rejects unsupported marketplace or bad part number', () => {
  assert.throws(() => candidatesFromOmkar({}, '123', 'amazon.nl'));
  assert.throws(() => candidatesFromOmkar({}, '11181900600', 'amazon.com'));
});
