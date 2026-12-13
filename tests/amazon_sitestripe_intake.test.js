import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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
test('batch creates storage directory, resumes and deduplicates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amazon-intake-'));
  const storage = path.join(dir, 'new-storage');
  const batch = path.join(dir, 'batch.json');
  fs.writeFileSync(batch, JSON.stringify([input]));
  try {
    const run = () => spawnSync(process.execPath, ['scripts/amazon_sitestripe_intake.mjs', '--file', batch], {
      cwd: path.resolve('.'), encoding: 'utf8', env: { ...process.env, AFFILIATE_DATA_DIR: storage }
    });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    assert.equal(JSON.parse(first.stdout).added, 1);
    const next = run();
    assert.equal(next.status, 0, next.stderr);
    assert.equal(JSON.parse(next.stdout).added, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(storage, 'amazon_sitestripe_candidates.json'), 'utf8')).candidates.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test.after(() => {
  if (original === undefined) delete process.env.AMAZON_ASSOCIATE_TAG_NL;
  else process.env.AMAZON_ASSOCIATE_TAG_NL = original;
});
