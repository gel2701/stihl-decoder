import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSiteStripe } from '../src/affiliate/AmazonSiteStripeCandidate.js';
import { importSiteStripeBatch } from '../src/affiliate/AmazonSiteStripeIntake.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

test('Wave 10Q §7: SiteStripe pilot accepts canonical Exact Match links (Lokale matches tonen disabled) and rejects invented URL params', () => {
  const env = {
    AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21'
  };
  const nlParsed = parseSiteStripe({
    part_number: '11330201200',
    url: 'https://www.amazon.nl/dp/B0CLLT1FGD?tag=srihldecoder2-21'
  }, env);
  assert.equal(nlParsed.marketplace, 'amazon.nl');
  assert.equal(nlParsed.asin, 'B0CLLT1FGD');
  assert.equal(nlParsed.status, 'ASIN_IDENTITY_UNVERIFIED');
  assert.equal(nlParsed.activation_status, 'NEEDS_EVIDENCE');

  assert.throws(() => parseSiteStripe({
    part_number: '11330201200',
    url: 'https://www.amazon.nl/dp/B0CLLT1FGD?tag=srihldecoder2-21&exactMatch=1'
  }, env), /INVALID_ASIN_URL/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10q-sitestripe-'));
  const storePath = path.join(tmp, 'amazon_sitestripe_candidates.json');
  const queuePath = path.join(tmp, 'amazon_continuous_queue.json');
  const res = importSiteStripeBatch([
    { part_number: '11330201200', url: 'https://www.amazon.nl/dp/B0CLLT1FGD?tag=srihldecoder2-21' },
    { part_number: '41401200619', url: 'https://www.amazon.de/dp/B09EXMPL01?tag=srihldecode00-21' }
  ], { env, storePath, queuePath, activeKeys: new Set(), now: 1798339200000 });
  assert.equal(res.applied, true);
  assert.equal(res.added, 2);
  assert.equal(res.rejected, 0);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Wave 10Q: P0/P1/P2 evaluation and clean deduplicated owner verification batch preserve Two-Gate invariants', () => {
  const batchPath = path.join(root, 'output', 'wave10q', 'owner_verification_batch.json');
  assert.ok(fs.existsSync(batchPath), 'owner_verification_batch.json must exist');
  const data = JSON.parse(fs.readFileSync(batchPath, 'utf8'));

  assert.equal(data.priority_0_verified.length, 3);
  assert.equal(data.priority_1_route_b.total_parts, 14);
  assert.equal(data.priority_1_route_b.zero_buy_parts, 13);
  assert.equal(data.priority_2_research_required.total, 19);
  assert.equal(data.ebay_autonomous_growth.duplicate_batch_launched, false);
  assert.equal(data.ebay_autonomous_growth.quota_limit, 5000);
  assert.equal(data.ebay_autonomous_growth.quota_reserve, 400);
  assert.equal(data.ebay_autonomous_growth.batch_max, 1400);

  const seen = new Set();
  for (const row of data.owner_verification_batch) {
    assert.ok(!row.clean_product_url.includes('tag='), 'Owner check URL must have no affiliate tracking');
    assert.ok(!row.clean_product_url.includes('ascsubtag='), 'Owner check URL must have no ascsubtag');
    const key = `${row.asin}:${row.target_delivery_country}`;
    assert.equal(seen.has(key), false, `Duplicate ASIN-country pair ${key}`);
    seen.add(key);
  }
});
