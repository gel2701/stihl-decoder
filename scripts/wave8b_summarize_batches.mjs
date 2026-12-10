#!/usr/bin/env node
/**
 * scripts/wave8b_summarize_batches.mjs
 *
 * Wave 8B — aggregate the real activation results of every batch. Only values
 * from the batch result files and the persistent store are used.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8b');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

const batchDir = path.join(OUT, 'batches');
const files = fs.existsSync(batchDir)
  ? fs.readdirSync(batchDir).filter(f => /_result\.json$/.test(f)).sort()
  : [];

const batches = [];
const totals = {
  new_active_offers: 0,
  new_active_ebay_nl: 0,
  new_active_ebay_de: 0,
  new_first_buy_links: 0,
  new_offers_on_already_buyable: 0,
  total_browse_calls: 0,
  direct_searches: 0,
  get_item: 0
};

for (const file of files) {
  const doc = readJson(path.join(batchDir, file), null);
  if (!doc) continue;
  const m = doc.metrics || {};
  const row = {
    batch_id: doc.batch_id,
    stopped: doc.stopped,
    new_active_offers: m.new_active_offers || 0,
    new_active_ebay_nl: m.new_active_ebay_nl || 0,
    new_active_ebay_de: m.new_active_ebay_de || 0,
    new_first_buy_links: m.new_first_buy_links || 0,
    new_offers_on_already_buyable: m.new_offers_on_already_buyable || 0,
    total_browse_calls: m.total_browse_calls || 0
  };
  batches.push(row);
  for (const key of ['new_active_offers', 'new_active_ebay_nl', 'new_active_ebay_de', 'new_first_buy_links', 'new_offers_on_already_buyable', 'total_browse_calls']) {
    totals[key] += row[key];
  }
  totals.direct_searches += m.api_calls?.direct_searches || 0;
  totals.get_item += m.api_calls?.get_item || 0;
}

const store = readJson(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), { offers: [] });
const offers = Array.isArray(store.offers) ? store.offers : [];
const active = offers.filter(o => o.status === 'ACTIVE');
const activeByMarket = active.reduce((acc, o) => {
  const key = o.marketplace || 'UNKNOWN';
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const activeParts = new Set(active.map(o => String(o.part_number || '').replace(/\D/g, '')).filter(Boolean));

const payload = {
  schema_version: 'wave8b-activation-report-v1',
  generated_at: new Date().toISOString(),
  batches,
  totals,
  calls_per_first_link: totals.new_first_buy_links ? Number((totals.total_browse_calls / totals.new_first_buy_links).toFixed(2)) : null,
  store: {
    active_offers: active.length,
    active_unique_parts: activeParts.size,
    by_marketplace: activeByMarket
  }
};

fs.writeFileSync(path.join(OUT, 'WAVE8B_REPORT.json'), JSON.stringify(payload, null, 2));

const lines = [
  '# Wave 8B — activatieresultaten',
  '',
  `Gegenereerd: ${payload.generated_at}`,
  '',
  '| Batch | Gestopt | Nieuw ACTIVE | eBay.nl | eBay.de | Eerste kooplinks | Calls |',
  '|---|---|---|---|---|---|---|',
  ...batches.map(b => `| ${b.batch_id} | ${b.stopped} | ${b.new_active_offers} | ${b.new_active_ebay_nl} | ${b.new_active_ebay_de} | ${b.new_first_buy_links} | ${b.total_browse_calls} |`),
  '',
  `- Nieuwe ACTIVE-aanbiedingen: **${totals.new_active_offers}** (NL ${totals.new_active_ebay_nl} / DE ${totals.new_active_ebay_de})`,
  `- Nieuwe eerste kooplinks: **${totals.new_first_buy_links}**`,
  `- Dubbel geactiveerd (al koopbaar): **${totals.new_offers_on_already_buyable}**`,
  `- Browse-calls: **${totals.total_browse_calls}**, waarvan ${totals.direct_searches} zoekcalls en ${totals.get_item} itemcontroles`,
  `- Calls per nieuwe eerste kooplink: **${payload.calls_per_first_link}**`,
  `- Store nu: ${active.length} ACTIVE, ${activeParts.size} unieke onderdelen`
];
fs.writeFileSync(path.join(OUT, 'WAVE8B_REPORT.md'), `${lines.join('\n')}\n`);

console.log(JSON.stringify(payload.totals, null, 2));
