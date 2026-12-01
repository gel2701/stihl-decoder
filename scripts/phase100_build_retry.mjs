#!/usr/bin/env node
/**
 * scripts/phase100_build_retry.mjs
 *
 * Phase 100 — second look with alternative search terms.
 *
 * Only parts from this queue whose exact pass finished, that still have no
 * ACTIVE eBay offer and that *did* return listings (raw_results > 0) are
 * selected: there is something to prove identity against. In this pass only the
 * alternative terms (each still carrying the exact part number) are searched, so
 * quota already spent on the exact ladder is not spent twice.
 *
 * Output: output/phase100/batches/retry_00.json ...
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase100');
const BATCH_SIZE = 40;

const args = process.argv.slice(2);
const readArg = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const MIN_RAW_RESULTS = Number(readArg('--min-raw-results', 1));
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const normalize = part => PartNormalizer.normalizePartNumber(part);

const queue = readJson('output/phase100/queue.json').queue;
const queueByPart = new Map(queue.map(entry => [normalize(entry.part_number), entry]));

const dir = path.join(OUT, 'batches');
const progressFiles = fs.existsSync(dir)
  ? fs.readdirSync(dir).filter(file => file.endsWith('_progress.json') && !file.startsWith('retry')).sort()
  : [];

const finished = new Map();
for (const file of progressFiles) {
  const doc = readJson(`output/phase100/batches/${file}`);
  for (const entry of doc.per_part || []) {
    if (entry.skipped || entry.error || entry.unfinished) continue;
    const part = normalize(entry.part_number);
    if (!part || !queueByPart.has(part)) continue;
    finished.set(part, { ...entry, batch: doc.batch_id });
  }
}

const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
const activeParts = new Set(
  store.offers.filter(offer => offer.status === 'ACTIVE').map(offer => normalize(offer.part_number)).filter(Boolean)
);

const selected = [];
for (const [part, entry] of finished) {
  if (activeParts.has(part)) continue;
  if ((entry.raw_results || 0) < MIN_RAW_RESULTS) continue;
  const queueEntry = queueByPart.get(part) || {};
  const hints = (queueEntry.alternative_search_hints || []).filter(hint => typeof hint === 'string' && hint.trim());
  if (hints.length === 0) continue;
  selected.push({
    ...queueEntry,
    part_number: part,
    exact_decision: entry.decision,
    exact_raw_results: entry.raw_results,
    exact_first_blocking_step: entry.first_blocking_step || null,
    exact_batch: entry.batch,
    alternative_search_hints: hints
  });
}
selected.sort((a, b) =>
  Number(b.has_no_direct_link_anywhere) - Number(a.has_no_direct_link_anywhere)
  || (b.gsc_model_score || 0) - (a.gsc_model_score || 0)
  || a.part_number.localeCompare(b.part_number)
);

const batches = [];
for (let i = 0; i < selected.length; i += BATCH_SIZE) batches.push(selected.slice(i, i + BATCH_SIZE));
batches.forEach((entries, index) => {
  const id = `retry_${String(index).padStart(2, '0')}`;
  fs.writeFileSync(
    path.join(OUT, 'batches', `${id}.json`),
    JSON.stringify({ batch_id: id, parts: entries }, null, 2) + '\n',
    'utf8'
  );
});

const summary = {
  phase: '100',
  generated_at: new Date().toISOString(),
  exact_parts_finished: finished.size,
  parts_with_listings_and_no_accept: selected.length,
  batches: batches.length,
  batch_ids: batches.map((_, index) => `retry_${String(index).padStart(2, '0')}`),
  min_raw_results: MIN_RAW_RESULTS,
  per_exact_decision: selected.reduce((acc, entry) => {
    acc[entry.exact_decision] = (acc[entry.exact_decision] || 0) + 1;
    return acc;
  }, {})
};
fs.writeFileSync(path.join(OUT, 'retry_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
