#!/usr/bin/env node
/**
 * scripts/wave8c_summarize.mjs
 *
 * Wave 8C — aggregates the measured activation runs. Every number comes from a
 * run file in output/wave8c, the live production snapshot or the persistent
 * store; nothing is estimated.
 *
 * Usage: node scripts/wave8c_summarize.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8c');
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

async function main() {
  const files = fs.readdirSync(OUT)
    .filter(name => /^run_(?!smoke|test)/.test(name) && name.endsWith('.json'))
    .sort();
  const runs = [];
  const strategies = {};
  const links = new Set();
  for (const file of files) {
    const doc = readJson(path.join(OUT, file), null);
    if (!doc || !doc.totals) continue;
    runs.push({
      batch_id: doc.batch_id,
      calls: doc.totals.calls,
      new_first_links: doc.totals.new_first_links,
      calls_per_first_link: doc.totals.calls_per_first_link,
      stopped: doc.stopped
    });
    for (const pn of (doc.new_first_link_parts || [])) links.add(pn);
    for (const [name, metric] of Object.entries(doc.strategies || {})) {
      const target = (strategies[name] ||= { calls: 0, items_seen: 0, part_numbers_found: 0, unique_parts: 0, evaluated: 0, accept: 0, review: 0, reject: 0, enrich_calls: 0, first_links: 0 });
      for (const key of ['calls', 'items_seen', 'part_numbers_found', 'unique_parts', 'evaluated', 'accept', 'review', 'reject', 'enrich_calls', 'first_links']) {
        target[key] += Number(metric[key] || 0);
      }
    }
  }
  for (const metric of Object.values(strategies)) {
    metric.calls_per_first_link = metric.first_links ? Number((metric.calls / metric.first_links).toFixed(2)) : null;
  }

  const baseline = readJson(path.join(OUT, 'BASELINE.json'), null);
  const store = loadEbayStoreSummary(getEbayOfferStorePath());
  const production = await fetch(BUYABLE_URL, { headers: { accept: 'application/json' } }).then(res => res.json()).catch(() => null);

  const totalCalls = runs.reduce((sum, run) => sum + run.calls, 0);
  const storeBefore = baseline?.store?.active_offers ?? null;
  const payload = {
    schema_version: 'wave8c-report-v1',
    generated_at: new Date().toISOString(),
    baseline: baseline ? {
      production_buyable_parts: baseline.production.unique_buyable_parts,
      production_ebay_parts: baseline.production.ebay_active_parts,
      production_ebay_offers: baseline.production.ebay_active_offers,
      store_active_offers: storeBefore
    } : null,
    runs,
    totals: {
      calls: totalCalls,
      new_first_links: links.size,
      new_active_offers: store.active - (storeBefore || store.active),
      calls_per_first_link: links.size ? Number((totalCalls / links.size).toFixed(2)) : null,
      baseline_wave8b_calls_per_first_link: 48
    },
    strategies,
    store: { active: store.active, nl: store.nl, de: store.de },
    production_after: production ? {
      generated_at: production.generatedAt,
      unique_buyable_parts: production.unique_parts_count,
      ebay_active_parts: production.ebay_active_parts_count,
      ebay_active_offers: production.ebay_active_offers_count,
      amazon_active_offers: production.amazon_active_offers_count
    } : null,
    new_first_link_parts: [...links]
  };

  fs.writeFileSync(path.join(OUT, 'WAVE8C_REPORT.json'), `${JSON.stringify(payload, null, 2)}\n`);

  const lines = [
    '# Wave 8C — high-yield activatie',
    '',
    `Gemeten: ${payload.generated_at}`,
    '',
    '## Strategieën',
    '',
    '| Strategie | Calls | Kandidaten gezien | Unieke onderdelen | Eerste kooplinks | Calls per link |',
    '|---|---:|---:|---:|---:|---:|',
    ...Object.entries(strategies).map(([name, m]) => `| ${name} | ${m.calls} | ${m.part_numbers_found} | ${m.unique_parts} | ${m.first_links} | ${m.calls_per_first_link ?? '-'} |`),
    '',
    '## Totalen',
    '',
    `- Browse-calls: **${totalCalls}**`,
    `- Nieuwe eerste kooplinks: **${links.size}**`,
    `- Nieuwe ACTIVE-aanbiedingen in de store: **${payload.totals.new_active_offers}**`,
    `- Calls per eerste kooplink: **${payload.totals.calls_per_first_link}** (Wave 8B: 48)`,
    `- Store nu: ${store.active} ACTIVE (NL ${store.nl} / DE ${store.de})`,
    '',
    '## Runs',
    '',
    '| Run | Calls | Eerste kooplinks | Calls per link | Gestopt |',
    '|---|---:|---:|---:|---|',
    ...runs.map(run => `| ${run.batch_id} | ${run.calls} | ${run.new_first_links} | ${run.calls_per_first_link ?? '-'} | ${run.stopped} |`),
    ''
  ];
  if (payload.production_after && payload.baseline) {
    lines.push('## Productie', '');
    lines.push(`- Koopbare onderdelen: ${payload.baseline.production_buyable_parts} -> ${payload.production_after.unique_buyable_parts}`);
    lines.push(`- eBay koopbare onderdelen: ${payload.baseline.production_ebay_parts} -> ${payload.production_after.ebay_active_parts}`);
    lines.push(`- eBay ACTIVE-aanbiedingen: ${payload.baseline.production_ebay_offers} -> ${payload.production_after.ebay_active_offers}`, '');
  }
  fs.writeFileSync(path.join(OUT, 'WAVE8C_REPORT.md'), `${lines.join('\n')}\n`);
  console.log(JSON.stringify({ totals: payload.totals, strategies, store: payload.store }, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message);
  process.exit(1);
});
