#!/usr/bin/env node
/**
 * scripts/phase109i_measure.mjs
 *
 * Phase 109I — turn the batch result files of a measured live run into one
 * measurable artefact: every accepted offer with its evidence reference.
 *
 * A live batch writes its accepted offers into the store copy on the machine
 * that runs it. When that copy is not the persistent store (a CI runner, a
 * sandbox, a laptop), those offers never reach production by themselves. This
 * script freezes them into a committed artefact, so a later reconciliation can
 * classify and import them without repeating any eBay API call.
 *
 * Usage:
 *   node scripts/phase109i_measure.mjs \
 *     --batches work/phase109i/out/batches \
 *     --out output/phase109i/PHASE109I_MEASURED_RUN.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function argVal(name, fallback = null) {
  const idx = process.argv.indexOf(name);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

const key = (offer) => `${offer.part_number}:${String(offer.marketplace).toUpperCase()}:${offer.item_id}`;
const norm = (part) => String(part || '').replace(/\D/g, '');

const batchesDir = path.resolve(ROOT, argVal('--batches', 'work/phase109i/out/batches'));
const outPath = path.resolve(ROOT, argVal('--out', 'output/phase109i/PHASE109I_MEASURED_RUN.json'));
const phase = String(argVal('--phase', '109I')).toUpperCase();

if (!fs.existsSync(batchesDir)) {
  console.error(JSON.stringify({ status: 'NO_BATCH_DIR', path: batchesDir }, null, 2));
  process.exit(2);
}

const files = fs.readdirSync(batchesDir).filter((f) => f.endsWith('_result.json')).sort();
const batches = [];
const accepted = new Map();

for (const file of files) {
  const doc = JSON.parse(fs.readFileSync(path.join(batchesDir, file), 'utf8'));
  const offers = Array.isArray(doc.accepted_offers) ? doc.accepted_offers : [];
  for (const offer of offers) {
    if (!offer || !norm(offer.part_number) || !offer.item_id) continue;
    const k = key(offer);
    if (accepted.has(k)) continue;
    accepted.set(k, {
      part_number: norm(offer.part_number),
      marketplace: String(offer.marketplace || '').toUpperCase(),
      item_id: offer.item_id,
      seller_name: offer.seller_name || null,
      title: offer.title || null,
      affiliate_url: offer.affiliate_url || null,
      route: offer.route || null,
      batch_id: doc.batch_id || file.replace('_result.json', '')
    });
  }
  batches.push({
    batch_id: doc.batch_id || file.replace('_result.json', ''),
    complete: doc.complete === true,
    stopped: doc.stopped || null,
    api_calls_total: doc.cumulative_metrics?.api_calls_total
      ?? doc.metrics?.api_calls_total
      ?? null,
    accepted_offers: offers.length,
    store_active_after: doc.store?.active_after ?? null,
    quota_after: doc.quota_after?.search_quota ?? null
  });
}

const acceptedOffers = [...accepted.values()].sort((a, b) => a.part_number.localeCompare(b.part_number)
  || a.marketplace.localeCompare(b.marketplace)
  || String(a.item_id).localeCompare(String(b.item_id)));

const doc = {
  phase,
  measured_at: new Date().toISOString(),
  environment: {
    store: 'MEASURED_ENGINE_ON_ARCHIVE_COPY',
    batches_dir: path.relative(ROOT, batchesDir),
    note: 'De batches draaiden met de echte eBay-API op een kopie van de archiefstore. De productie-activatatie loopt via het gecommitte archief en de bestaande boot-reconciliatie.'
  },
  totals: {
    batches: batches.length,
    accepted_offers: acceptedOffers.length,
    ebay_nl: acceptedOffers.filter((o) => o.marketplace === 'EBAY_NL').length,
    ebay_de: acceptedOffers.filter((o) => o.marketplace === 'EBAY_DE').length,
    unique_parts: new Set(acceptedOffers.map((o) => o.part_number)).size
  },
  batches,
  accepted_offers: acceptedOffers
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`);
console.log(JSON.stringify({ status: 'MEASURED_RUN_WRITTEN', out: path.relative(ROOT, outPath), totals: doc.totals }, null, 2));
