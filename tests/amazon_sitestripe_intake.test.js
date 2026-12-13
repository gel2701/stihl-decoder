import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSiteStripe } from '../scripts/amazon_sitestripe_intake.mjs';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';

const original = process.env.AMAZON_ASSOCIATE_TAG_NL;
process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
const asinPath = '/dp/' + 'B001OK9XF8';
const input = { part_number: '1123 030 2016', url: `https://www.amazon.nl${asinPath}?tag=srihldecoder2-21` };
test('SiteStripe intake holds unverified product outside ACTIVE', () => {
  const candidate = parseSiteStripe(input);
  assert.equal(candidate.part_number, '11230302016');
  assert.equal(candidate.asin, 'B001OK9XF8');
  assert.equal(candidate.marketplace, 'amazon.nl');
  assert.equal(candidate.activation_status, 'NEEDS_EVIDENCE');
  assert.equal(TwoGateVerifier.verifyOffer(candidate).passed, false);
});
test('rejects invalid marketplace, tag, ASIN, part and redirect', () => {
  for (const url of [
    `https://amazon.evil.test${asinPath}?tag=srihldecoder2-21`,
    `http://www.amazon.nl${asinPath}?tag=srihldecoder2-21`,
    `https://www.amazon.nl${asinPath}?tag=wrong-21`,
    'https://www.amazon.nl/dp/INVALID?tag=srihldecoder2-21',
    `https://www.amazon.nl${asinPath}?tag=srihldecoder2-21&redirect=other`
  ]) assert.throws(() => parseSiteStripe({ ...input, url }));
  assert.throws(() => parseSiteStripe({ ...input, part_number: 'invalid' }));
});
test.after(() => {
  if (original === undefined) delete process.env.AMAZON_ASSOCIATE_TAG_NL;
  else process.env.AMAZON_ASSOCIATE_TAG_NL = original;
});
