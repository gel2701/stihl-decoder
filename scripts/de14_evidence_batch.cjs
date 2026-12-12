/**
 * scripts/de14_evidence_batch.cjs
 *
 * Phase DE-14 — measures the German delivery proof of the queue in the
 * authorized cloud browser.
 *
 * This is a thin wrapper around `scripts/de13_evidence_batch.cjs`: the same
 * measurement code, the same Berlin delivery location, the same fail-closed
 * verdict. Only the input (the persisted queue) and the ledger differ, so no
 * second engine exists next to the one DE-13 already proved.
 *
 * Usage from `preview_playwright`:
 *   const { run } = require('<root>/scripts/de14_evidence_batch.cjs');
 *   return run(page, context, { limit: 40, budgetMs: 100000 });
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const QUEUE = path.join(ROOT, 'data/affiliate/de14_evidence_queue.json');
const LEDGER = 'data/affiliate/de14_evidence_raw.json';

/**
 * @param {import('playwright').Page} page
 * @param {import('playwright').BrowserContext} context
 * @param {{limit?: number, budgetMs?: number}} [options]
 */
async function run(page, context, options = {}) {
  const { run: runEngine } = require(path.join(ROOT, 'scripts/de13_evidence_batch.cjs'));
  let queue;
  try {
    queue = JSON.parse(fs.readFileSync(QUEUE, 'utf8'));
  } catch (err) {
    return { ok: false, reason: 'QUEUE_MISSING', detail: String(err.message || err) };
  }

  const entries = Array.isArray(queue.batch && queue.batch.entries) ? queue.batch.entries : [];
  if (entries.length === 0) return { ok: false, reason: 'QUEUE_EMPTY' };

  // DE-16 writes the same queue file with the work of one scheduled day and its
  // own phase label; the measurement engine stays exactly the same.
  const result = await runEngine(page, context, {
    ...options,
    entries,
    output: LEDGER,
    phase: queue.phase || 'DE-14'
  });
  return { ...result, queue: { id: queue.generated_at, size: entries.length, ledger: LEDGER } };
}

module.exports = { run, QUEUE, LEDGER };
