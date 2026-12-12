#!/usr/bin/env node
/**
 * scripts/wave8h_summarize.mjs
 *
 * Aggregates every Wave 8H run file into one report document. It reads only
 * files this wave wrote; no network, no store writes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8h');

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

const runs = fs.readdirSync(OUT)
  .filter(name => /^run_wave8h_.*\.json$/.test(name))
  .map(name => ({ name, doc: readJson(path.join(OUT, name), null) }))
  .filter(entry => entry.doc)
  .sort((a, b) => String(a.doc.generated_at).localeCompare(String(b.doc.generated_at)));

const sum = (rows, pick) => rows.reduce((total, row) => total + (Number(pick(row)) || 0), 0);

const store = readJson(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), { offers: [] });
const offers = Array.isArray(store) ? store : (store.offers || []);
const active = offers.filter(offer => offer.status === 'ACTIVE');
const ledger = readJson(path.join(ROOT, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {}, stats: {} });
const openRows = Object.values(ledger.items || {}).filter(record => !['RECOVERED', 'REJECTED'].includes(record?.recovery?.status));

const first = runs[0]?.doc || {};
const last = runs[runs.length - 1]?.doc || {};
const discoveryRuns = runs.filter(run => run.doc.discovery);
const liveRuns = runs.filter(run => run.doc.live_probe?.attempted > 0);

const strategies = {};
for (const run of discoveryRuns) {
  for (const [id, metrics] of Object.entries(run.doc.discovery.strategies || {})) {
    if (!strategies[id]) strategies[id] = { calls: 0, enrich_calls: 0, items: 0, candidates: 0, accept: 0, first_links: 0, reject: 0, review: 0 };
    for (const key of Object.keys(strategies[id])) strategies[id][key] += Number(metrics[key]) || 0;
  }
}

const report = {
  schema_version: 'wave8h-report-v1',
  generated_at: new Date().toISOString(),
  runs: runs.map(run => run.name),
  sources: {
    available: last.sources?.available || {},
    missing: last.sources?.missing || []
  },
  index: last.index || {},
  candidates: {
    open_before_wave: first.candidates?.open_before ?? null,
    classified: sum(runs, run => run.doc.candidates?.classified),
    identity_missing: last.candidates?.identity_missing ?? null,
    shipping_missing: last.candidates?.shipping_missing ?? null,
    both_missing: last.candidates?.both_missing ?? null,
    identity_only: last.candidates?.identity_only ?? null,
    open_now: openRows.length,
    parts_open_now: new Set(openRows.map(record => record.part_number)).size,
    recovered_total: ledger.stats?.recovered ?? null,
    rejected_total: ledger.stats?.rejected ?? null
  },
  safety_review: last.safety_review ? {
    reviewed: last.safety_review.reviewed,
    verified: last.safety_review.verified,
    unproven_fitment: last.safety_review.unproven_fitment,
    conflicting_aspects: last.safety_review.conflicting_aspects,
    variant_unproven: last.safety_review.variant_unproven,
    seller_overreach: last.safety_review.seller_overreach,
    demoted: last.safety_review.demoted
  } : null,
  activations: {
    total: sum(runs, run => run.doc.activations?.total),
    EBAY_NL: sum(runs, run => run.doc.activations?.EBAY_NL),
    EBAY_DE: sum(runs, run => run.doc.activations?.EBAY_DE),
    by_strategy: runs.reduce((acc, run) => {
      for (const [key, value] of Object.entries(run.doc.activations?.by_strategy || {})) acc[key] = (acc[key] || 0) + value;
      return acc;
    }, {})
  },
  discovery: {
    runs: discoveryRuns.length,
    calls: sum(discoveryRuns, run => run.doc.discovery?.calls),
    enrichments: sum(discoveryRuns, run => run.doc.discovery?.enrichments),
    stored_candidates: sum(discoveryRuns, run => run.doc.discovery?.stored_candidates),
    strategies
  },
  live_probe: {
    attempted: sum(liveRuns, run => run.doc.live_probe?.attempted),
    nl_confirmed: sum(liveRuns, run => run.doc.live_probe?.nl_confirmed),
    no_destination: sum(liveRuns, run => run.doc.live_probe?.no_destination),
    excluded: sum(liveRuns, run => run.doc.live_probe?.excluded),
    errors: sum(liveRuns, run => run.doc.live_probe?.errors)
  },
  http: {
    requests: sum(runs, run => run.doc.http?.requests?.total),
    search: sum(runs, run => run.doc.http?.requests?.search),
    get_item: sum(runs, run => run.doc.http?.requests?.get_item),
    oauth: sum(runs, run => run.doc.http?.requests?.oauth),
    cache_hits: sum(runs, run => run.doc.http?.cache_hits?.search) + sum(runs, run => run.doc.http?.cache_hits?.get_item)
  },
  quota: {
    before: first.quota_before || null,
    after: last.quota_after || null
  },
  amazon: last.amazon || null,
  store: {
    before: first.store_before || null,
    after: {
      active: active.length,
      nl: active.filter(offer => offer.marketplace === 'EBAY_NL').length,
      de: active.filter(offer => offer.marketplace === 'EBAY_DE').length,
      parts: new Set(active.map(offer => offer.part_number)).size
    }
  },
  calls_avoided: {
    offline_candidate_adjudications: sum(runs, run => run.doc.calls_avoided?.offline_candidate_adjudications)
  }
};

report.delta = {
  active_offers: report.store.after.active - (report.store.before?.active || 0),
  parts: report.store.after.parts - (report.store.before?.parts || 0),
  nl: report.store.after.nl - (report.store.before?.nl || 0),
  de: report.store.after.de - (report.store.before?.de || 0)
};
report.efficiency = {
  calls_per_new_offer: report.activations.total ? Number((report.http.requests / report.activations.total).toFixed(2)) : null,
  calls_per_first_link: report.delta.parts ? Number((report.http.requests / report.delta.parts).toFixed(2)) : null
};

fs.writeFileSync(path.join(OUT, 'WAVE8H_REPORT.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
