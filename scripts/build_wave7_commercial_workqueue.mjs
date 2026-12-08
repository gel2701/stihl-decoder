#!/usr/bin/env node
/**
 * scripts/build_wave7_commercial_workqueue.mjs
 *
 * Wave 7 — Builds the production-aware central deduplicated commercial workqueue.
 * Attempts to read live production buyable parts from /api/database-monitor/buyable-parts.json
 * (or falls back cleanly when pre-deploy) and classifies every catalog part cleanly into
 * the 8 commercial states + split UNCHECKED_OR_DEAD sub-statuses + prioritized queues 1..8.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCommercialWorkqueue } from '../src/affiliate/CommercialWorkqueueBuilder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function fetchLiveSnapshot(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json();
    if (json && Array.isArray(json.buyable_part_numbers)) return json;
    return null;
  } catch {
    return null;
  }
}

const liveUrl = process.argv.includes('--live-url')
  ? process.argv[process.argv.indexOf('--live-url') + 1]
  : 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';

const noLive = process.argv.includes('--no-live');
const liveBuyableSnapshot = noLive ? null : await fetchLiveSnapshot(liveUrl);

const workqueue = buildCommercialWorkqueue({ rootDir: ROOT, liveBuyableSnapshot });

const outDir = path.join(ROOT, 'output', 'wave7');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'wave7_commercial_workqueue.json');
fs.writeFileSync(outPath, JSON.stringify(workqueue, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');

console.log('✅ Wave 7 Commercial Workqueue built:', {
  live_snapshot_used: workqueue.live_snapshot_used,
  live_unique_buyable_parts: workqueue.live_unique_buyable_parts,
  total_catalog_parts: workqueue.total_catalog_parts,
  state_counts: workqueue.state_counts,
  unchecked_or_dead_substatuses: workqueue.unchecked_or_dead_substatuses,
  tier_counts: workqueue.tier_counts,
  zero_link_queue_total: workqueue.zero_link_queue_total,
  unlinked_service_kits_total: workqueue.unlinked_service_kits_total
});
