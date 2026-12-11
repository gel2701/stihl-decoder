#!/usr/bin/env node
/**
 * scripts/wave8c_baseline.mjs
 *
 * Wave 8C — production-first baseline for the commercial activation wave.
 *
 * Reads the live production snapshot (never a repository copy) for the buyable
 * parts, the persistent eBay store and the eBay Browse quota, and writes
 * output/wave8c/BASELINE.json + BASELINE.md.
 *
 * Usage: node scripts/wave8c_baseline.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8c');
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const COVERAGE_URL = 'https://www.stihldecoder.nl/api/database-monitor/coverage.json';

async function fetchJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const [buyable, coverage] = await Promise.all([fetchJson(BUYABLE_URL), fetchJson(COVERAGE_URL)]);

  const storePath = getEbayOfferStorePath();
  const summary = loadEbayStoreSummary(storePath);
  const client = new EbayBrowseApiClient();
  const quota = await client.getRateLimitQuota();

  const payload = {
    schema_version: 'wave8c-baseline-v1',
    generated_at: new Date().toISOString(),
    production: {
      source: BUYABLE_URL,
      generated_at: buyable.generatedAt,
      unique_buyable_parts: buyable.unique_parts_count,
      amazon_active_parts: buyable.amazon_active_parts_count,
      ebay_active_parts: buyable.ebay_active_parts_count,
      amazon_active_offers: buyable.amazon_active_offers_count,
      ebay_active_offers: buyable.ebay_active_offers_count,
      buyable_part_numbers: Array.isArray(buyable.buyable_part_numbers) ? buyable.buyable_part_numbers.length : 0
    },
    coverage: {
      catalog_parts: coverage.catalog_parts,
      combined_parts_with_buy_option: coverage.combined?.published_unique_parts_with_buy_option,
      ebay_published_direct_offers: coverage.ebay?.published_direct_offers
    },
    store: {
      path: path.relative(ROOT, storePath),
      active_offers: summary.active,
      active_unique_parts: summary.activeParts.size,
      by_marketplace: { EBAY_NL: summary.nl, EBAY_DE: summary.de }
    },
    ebay_quota: quota
  };

  fs.writeFileSync(path.join(OUT, 'BASELINE.json'), `${JSON.stringify(payload, null, 2)}\n`);

  const lines = [
    '# Wave 8C — baseline',
    '',
    `Gemeten: ${payload.generated_at}`,
    `Productiesnapshot: ${buyable.generatedAt}`,
    '',
    '| Meting | Waarde |',
    '|---|---:|',
    `| Koopbare onderdelen op productie | ${buyable.unique_parts_count} |`,
    `| eBay koopbare onderdelen | ${buyable.ebay_active_parts_count} |`,
    `| Amazon koopbare onderdelen | ${buyable.amazon_active_parts_count} |`,
    `| eBay ACTIVE-aanbiedingen (productie) | ${buyable.ebay_active_offers_count} |`,
    `| Amazon ACTIVE-aanbiedingen (productie) | ${buyable.amazon_active_offers_count} |`,
    `| eBay ACTIVE-aanbiedingen (store) | ${payload.store.active_offers} |`,
    `| eBay unieke onderdelen (store) | ${payload.store.active_unique_parts} |`,
    `| eBay Browse resterend | ${quota.search_quota?.remaining ?? '-'} / ${quota.search_quota?.limit ?? '-'} |`,
    ''
  ];
  fs.writeFileSync(path.join(OUT, 'BASELINE.md'), `${lines.join('\n')}\n`);
  console.log(JSON.stringify(payload.production, null, 2));
  console.log(JSON.stringify({ store: payload.store, quota: quota.search_quota }, null, 2));
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
