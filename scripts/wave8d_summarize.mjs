#!/usr/bin/env node
/**
 * scripts/wave8d_summarize.mjs
 *
 * Aggregates the measured Wave 8D runs plus the live production snapshot and the
 * persistent eBay store into output/wave8d/WAVE8D_REPORT.json and .md.
 * Every number is read from a run file, the store or production; nothing is estimated.
 *
 * Usage: node scripts/wave8d_summarize.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8d');
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

async function main() {
  // Smoke runs only prove the script path; they are not campaign results.
  const files = fs.readdirSync(OUT).filter(name => /^run_wave8d_\d+_/.test(name) && name.endsWith('.json'));
  const runs = [];
  const models = new Map();
  const variants = new Map();
  const links = new Set();
  let calls = 0;
  let enrichCalls = 0;
  let itemsSeen = 0;
  let candidates = 0;
  let review = 0;
  let reject = 0;
  let needsEvidence = 0;

  for (const file of files) {
    const doc = readJson(path.join(OUT, file), null);
    if (!doc || !doc.totals || !doc.strategy) continue;
    calls += doc.totals.calls;
    enrichCalls += doc.totals.enrich_calls || 0;
    itemsSeen += doc.strategy.items_seen || 0;
    candidates += doc.strategy.candidates || 0;
    review += doc.strategy.review || 0;
    reject += doc.strategy.reject || 0;
    needsEvidence += doc.needs_evidence_seen || 0;
    for (const pn of doc.new_first_link_parts || []) links.add(pn);
    runs.push({
      batch_id: doc.batch_id,
      calls: doc.totals.calls,
      new_first_links: doc.totals.new_first_links,
      calls_per_first_link: doc.totals.calls_per_first_link,
      enrich_calls: doc.totals.enrich_calls,
      stopped: doc.stopped,
      quota_before: doc.quota?.before?.remaining ?? null,
      quota_after: doc.quota?.after?.remaining ?? null,
      de_only: /de_check/.test(doc.batch_id)
    });
    for (const row of doc.models || []) {
      const target = models.get(row.model) || { model: row.model, calls: 0, items_seen: 0, candidates: 0, accept: 0, first_links: 0 };
      for (const key of ['calls', 'items_seen', 'candidates', 'accept', 'first_links']) target[key] += Number(row[key] || 0);
      models.set(row.model, target);
    }
    for (const row of doc.search_variants || []) {
      const target = variants.get(row.variant) || { variant: row.variant, calls: 0, items_seen: 0, candidates: 0, first_links: 0 };
      for (const key of ['calls', 'items_seen', 'candidates', 'first_links']) target[key] += Number(row[key] || 0);
      variants.set(row.variant, target);
    }
  }

  const modelRows = [...models.values()]
    .filter(row => row.first_links > 0)
    .sort((a, b) => b.first_links - a.first_links || a.calls - b.calls)
    .map(row => ({ ...row, calls_per_first_link: Number((row.calls / row.first_links).toFixed(2)) }));
  const variantRows = [...variants.values()].map(row => ({
    ...row,
    calls_per_first_link: row.first_links ? Number((row.calls / row.first_links).toFixed(2)) : null
  }));

  const store = loadEbayStoreSummary(getEbayOfferStorePath());
  const production = await fetch(BUYABLE_URL, { headers: { accept: 'application/json' } })
    .then(res => res.json()).catch(() => null);

  const payload = {
    schema_version: 'wave8d-report-v1',
    generated_at: new Date().toISOString(),
    runs,
    totals: {
      calls,
      new_first_links: links.size,
      calls_per_first_link: links.size ? Number((calls / links.size).toFixed(2)) : null,
      enrich_calls: enrichCalls,
      items_seen: itemsSeen,
      candidates,
      review,
      reject,
      needs_evidence_observed: needsEvidence
    },
    models: modelRows,
    search_variants: variantRows,
    new_first_link_parts: [...links],
    store: { active: store.active, nl: store.nl, de: store.de },
    production_after: production ? {
      generated_at: production.generatedAt,
      unique_buyable_parts: production.unique_parts_count,
      ebay_active_parts: production.ebay_active_parts_count,
      ebay_active_offers: production.ebay_active_offers_count,
      amazon_active_parts: production.amazon_active_parts_count,
      amazon_active_offers: production.amazon_active_offers_count
    } : null
  };
  fs.writeFileSync(path.join(OUT, 'WAVE8D_REPORT.json'), `${JSON.stringify(payload, null, 2)}\n`);

  const lines = [
    '# Wave 8D — modelgerichte commerciële opschaling',
    '',
    `Gemeten: ${payload.generated_at}`,
    '',
    '## Totalen',
    '',
    `- Browse-calls (sweeps + bewijsaanvulling): **${calls}**`,
    `- Nieuwe eerste kooplinks: **${links.size}**`,
    `- Calls per eerste kooplink: **${payload.totals.calls_per_first_link}**`,
    `- Items gezien: ${itemsSeen}; kandidaten met één canoniek onderdeelnummer: ${candidates}`,
    `- Beoordeeld: ${review} NEEDS_EVIDENCE, ${reject} REJECT`,
    `- Aanvullende bewijscalls (getItem): ${enrichCalls}`,
    '',
    '## Per run',
    '',
    '| Run | Calls | Eerste kooplinks | Calls per link | Bewijscalls | Gestopt |',
    '|---|---:|---:|---:|---:|---|',
    ...runs.map(run => `| ${run.batch_id} | ${run.calls} | ${run.new_first_links} | ${run.calls_per_first_link ?? '-'} | ${run.enrich_calls} | ${run.stopped} |`),
    '',
    '## Opbrengst per model (modellen met een nieuwe eerste kooplink)',
    '',
    '| Model | Calls | Kandidaten | Eerste kooplinks | Calls per link |',
    '|---|---:|---:|---:|---:|',
    ...modelRows.map(row => `| ${row.model} | ${row.calls} | ${row.candidates} | ${row.first_links} | ${row.calls_per_first_link} |`),
    '',
    '## Zoekvarianten',
    '',
    '| Variant | Calls | Kandidaten | Eerste kooplinks | Calls per link |',
    '|---|---:|---:|---:|---:|',
    ...variantRows.map(row => `| ${row.variant} | ${row.calls} | ${row.candidates} | ${row.first_links} | ${row.calls_per_first_link ?? '-'} |`),
    '',
    '## Store',
    '',
    `- ACTIVE-aanbiedingen: ${store.active} (NL ${store.nl} / DE ${store.de})`,
    ''
  ];
  if (production) {
    lines.push(
      '## Productie na deze wave',
      '',
      `- Snapshot: ${production.generatedAt}`,
      `- Koopbare onderdelen: ${production.unique_parts_count}`,
      `- eBay koopbare onderdelen: ${production.ebay_active_parts_count}`,
      `- eBay ACTIVE-aanbiedingen: ${production.ebay_active_offers_count}`,
      `- Amazon koopbare onderdelen: ${production.amazon_active_parts_count}`,
      ''
    );
  }
  fs.writeFileSync(path.join(OUT, 'WAVE8D_REPORT.md'), `${lines.join('\n')}\n`);
  console.log(JSON.stringify({ totals: payload.totals, store: payload.store, production: payload.production_after, top_models: modelRows.slice(0, 10) }, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message);
  process.exit(1);
});
