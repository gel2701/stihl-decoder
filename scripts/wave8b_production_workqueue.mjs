#!/usr/bin/env node
/**
 * scripts/wave8b_production_workqueue.mjs
 *
 * Wave 8B — Production-First workqueue.
 *
 * The list of parts that already have a buy option comes from the live
 * production snapshot (/api/database-monitor/buyable-parts.json), never from
 * the repository copy. The repository copy stays the source for catalog data,
 * fitments, evidence and the local eBay store.
 *
 * Usage:
 *   node scripts/wave8b_production_workqueue.mjs
 *   node scripts/wave8b_production_workqueue.mjs --batch-size 300 --batches 4
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCommercialWorkqueue, PRIORITY_TIERS } from '../src/affiliate/CommercialWorkqueueBuilder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave8b');

const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const COVERAGE_URL = 'https://www.stihldecoder.nl/api/database-monitor/coverage.json';

function argVal(flag, def) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

async function main() {
  const batchSize = Number(argVal('--batch-size', '300'));
  const batchCount = Number(argVal('--batches', '4'));

  const buyable = await fetchJson(BUYABLE_URL);
  const coverage = await fetchJson(COVERAGE_URL);
  const buyableSet = new Set((buyable.buyable_part_numbers || []).map(String));
  if (!buyableSet.size) throw new Error('Production snapshot has no buyable parts.');

  const queue = buildCommercialWorkqueue({
    rootDir: ROOT,
    liveBuyableSnapshot: buyable,
    includeFullQueues: true
  });

  const full = queue.zero_link_queue_full || [];
  const upgrades = queue.single_provider_upgrade_full || [];
  const kits = queue.unlinked_service_kits || [];

  // A part that production already publishes is never a candidate again.
  const candidates = full.filter(row => !buyableSet.has(String(row.part_number)));
  const duplicatesAvoided = full.length - candidates.length;

  const batches = [];
  for (let i = 0; i < batchCount; i += 1) {
    const slice = candidates.slice(i * batchSize, (i + 1) * batchSize);
    if (!slice.length) break;
    const parts = slice.map(row => ({
      part_number: row.part_number,
      priority_tier: row.priority_tier,
      priority_reason: row.priority_reason,
      is_service_kit: Boolean(row.is_service_kit)
    }));
    const file = path.join(OUT_DIR, `ebay_batch_${String(i + 1).padStart(2, '0')}_parts.json`);
    writeJson(file, { batch_id: `wave8b_batch_${i + 1}`, parts });
    batches.push({ file: path.relative(ROOT, file), parts: parts.length, first_part: parts[0]?.part_number || null });
  }

  const top = candidates.slice(0, 250).map(row => ({
    part_number: row.part_number,
    part_name: row.part_name,
    priority_tier: row.priority_tier,
    priority_reason: row.priority_reason,
    fitment_count: row.fitment_count,
    has_amazon: Boolean(row.has_live_amazon),
    has_ebay_repo: Boolean(row.has_live_ebay),
    in_production: buyableSet.has(String(row.part_number))
  }));

  const payload = {
    schema_version: 'wave8b-production-workqueue-v1',
    generated_at: new Date().toISOString(),
    production_snapshot: {
      source: BUYABLE_URL,
      generated_at: buyable.generatedAt,
      unique_buyable_parts: buyable.unique_parts_count,
      amazon_active_parts: buyable.amazon_active_parts_count,
      ebay_active_parts: buyable.ebay_active_parts_count,
      amazon_active_offers: buyable.amazon_active_offers_count,
      ebay_active_offers: buyable.ebay_active_offers_count
    },
    production_coverage: {
      source: COVERAGE_URL,
      catalog_parts: coverage.catalog_parts,
      combined_parts_with_buy_option: coverage.combined?.published_unique_parts_with_buy_option,
      ebay_published_active_offers: coverage.ebay?.published_direct_offers
    },
    repository_queue_total: full.length,
    candidates_after_production_filter: candidates.length,
    duplicates_avoided_by_production_first: duplicatesAvoided,
    single_provider_upgrades: upgrades.length,
    unlinked_service_kits_total: queue.unlinked_service_kits_total,
    tier_counts: queue.tier_counts,
    batches,
    top_250: top,
    unlinked_service_kits: kits
  };

  writeJson(path.join(OUT_DIR, 'PRODUCTION_WORKQUEUE.json'), payload);

  const lines = [
    '# Wave 8B — Production-First workqueue',
    '',
    `Production snapshot: ${buyable.generatedAt} (${buyable.unique_parts_count} koopbare onderdelen).`,
    '',
    `- Repo-queue: ${full.length}`,
    `- Al koopbaar op productie (uitgesloten): ${duplicatesAvoided}`,
    `- Echte kandidaten: ${candidates.length}`,
    `- Service kits zonder kooplink: ${queue.unlinked_service_kits_total}`,
    `- Batches: ${batches.map(b => `${b.parts}`).join(' / ') || 'geen'}`,
    '',
    '## Eerste 25 kandidaten',
    '',
    '| Onderdeel | Naam | Tier | Fitments | Amazon | eBay (repo) |',
    '|---|---|---|---|---|---|'
  ];
  for (const row of top.slice(0, 25)) {
    lines.push(`| ${row.part_number} | ${row.part_name || ''} | ${row.priority_tier} | ${row.fitment_count} | ${row.has_amazon ? 'ja' : 'nee'} | ${row.has_ebay_repo ? 'ja' : 'nee'} |`);
  }
  fs.writeFileSync(path.join(OUT_DIR, 'PRODUCTION_WORKQUEUE.md'), `${lines.join('\n')}\n`);

  console.log(JSON.stringify({
    production_parts: buyable.unique_parts_count,
    queue_total: full.length,
    duplicates_avoided: duplicatesAvoided,
    candidates: candidates.length,
    batches: batches.map(b => b.parts)
  }, null, 2));
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
