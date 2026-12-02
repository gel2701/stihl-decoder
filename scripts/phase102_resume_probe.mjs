#!/usr/bin/env node
/**
 * scripts/phase102_resume_probe.mjs
 *
 * Fase 102 — hercontrole van het eBay-quotum op het productiepad.
 *
 * Doet twee dingen, in deze volgorde:
 *   1. leest eBay's eigen teller (Developer Analytics /rate_limit, read-only);
 *   2. doet één echte Browse-zoekopdracht via de bestaande client
 *      (EbayBrowseApiClient) voor het eerste openstaande onderdeel.
 *
 * Een 429 kost geen quotum, dus deze probe is veilig zolang het venster dicht
 * is; geeft eBay wél antwoord, dan stopt de probe en meldt dat er budget is —
 * de batches zelf worden alleen door de bestaande runner gestart.
 *
 * Output: output/phase102/PHASE102_RESUME_PROBE.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.EBAY_ENABLED = 'true';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase102');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const queue = readJson('output/phase102/PHASE102_QUEUE.json');
const progress59 = readJson('output/phase101/batches/queue_59_progress.json');

const browseQuota = async () => {
  const tokenResponse = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope'
  });
  const token = await tokenResponse.json();
  if (!tokenResponse.ok || !token.access_token) {
    return { error: 'token_failed', status: tokenResponse.status };
  }
  const response = await fetch('https://api.ebay.com/developer/analytics/v1_beta/rate_limit/', {
    headers: { Authorization: `Bearer ${token.access_token}` }
  });
  const doc = await response.json();
  if (!response.ok) return { error: 'rate_limit_failed', status: response.status };
  for (const api of doc.rateLimits || []) {
    if (!/browse/i.test(api.apiName || '')) continue;
    for (const resource of api.resources || []) {
      if (resource.name !== 'buy.browse') continue;
      for (const rate of resource.rates || []) {
        return {
          resource: resource.name,
          count: rate.count,
          limit: rate.limit,
          remaining: rate.remaining,
          reset: rate.reset,
          time_window_seconds: rate.timeWindow
        };
      }
    }
  }
  return { error: 'buy.browse_not_found' };
};

const quota = await browseQuota();
const { EbayBrowseApiClient } = await import('../src/affiliate/EbayBrowseApiClient.js');
const client = new EbayBrowseApiClient();
const target = queue.groups.queue_59_resume.pending_parts[0];
const openQueries = progress59.unfinished_parts?.[0]?.open_query_list || {};
const probeQuery = (openQueries.EBAY_NL || [])[0] || target;
const searchedAt = new Date().toISOString();
const response = await client.searchItems({
  partNumber: target,
  seller: 'ALL',
  marketplace: 'EBAY_NL',
  limit: 1,
  queryPlan: [probeQuery]
});

// A successful search carries no error text, so the status has to come from the
// result itself: reporting `null` there would hide a real, quota-consuming call.
const httpStatus = response.success === true
  ? 200
  : (() => {
    const message = String(response.errors?.[0] || '');
    const match = message.match(/HTTP (\d{3})/);
    return match ? Number(match[1]) : null;
  })();
const liveOk = response.success === true;
const remaining = quota && Number.isFinite(Number(quota.remaining)) ? Number(quota.remaining) : null;

// Only a live answer proves budget. A 429 or an exhausted counter blocks; any
// other failure (auth, missing config, telemetry error) is unknown, and unknown
// never starts a batch.
let state;
let note;
if (liveOk) {
  state = 'AVAILABLE';
  note = 'De live zoekopdracht kreeg antwoord: er is budget. Start de batches met de bestaande runner.';
} else if (httpStatus === 429 || remaining === 0) {
  state = 'BLOCKED_QUOTA';
  note = 'Nog geen budget: geen batch gestart, niets geactiveerd, geen onderdeel als NO_LISTING_FOUND geregistreerd.';
} else {
  state = 'UNKNOWN';
  note = `Quotum of zoekopdracht niet vast te stellen (${response.errors?.[0] || 'geen foutmelding'}): zonder bevestigd budget is er geen batch gestart.`;
}
const blocked = state !== 'AVAILABLE';

const doc = {
  phase: '102',
  probed_at: searchedAt,
  purpose: 'Controleer of buy.browse weer budget heeft voordat een batch start; leg bij een nieuwe 429 het exacte hervatpunt vast.',
  quota_source: 'eBay Developer Analytics API /developer/analytics/v1_beta/rate_limit',
  quota,
  state,
  blocked,
  quota_remaining: remaining,
  resume_after: quota?.reset || null,
  live_probe: {
    path: 'scripts/phase100_ebay_activation.mjs -> EbayPlannedSearch -> EbayBrowseApiClient.searchItems',
    part_number: target,
    marketplace: 'EBAY_NL',
    query: probeQuery,
    success: liveOk,
    http_status: httpStatus,
    error: response.errors?.[0] || null,
    rate_limit_headers: response.rate_limit || null,
    items: (response.items || []).length,
    quota_spent: liveOk ? 1 : 0
  },
  resume_point: {
    queue_59: {
      batch: 'output/phase101/batches/queue_59.json',
      ledger: 'output/phase101/batches/queue_59_progress.json',
      pending_parts: queue.groups.queue_59_resume.pending_parts,
      open_queries_for_unfinished_part: progress59.unfinished_parts?.[0]?.open_query_list || null,
      open_query_count: queue.groups.queue_59_resume.open_queries,
      last_rate_limited_at: progress59.rate_limited_at || null
    },
    targeted_00: {
      batch: 'output/phase102/batches/targeted_00.json',
      parts: queue.groups.targeted_reattempts.parts,
      started: false
    },
    listing_mpn_00: {
      batch: 'output/phase102/batches/listing_mpn_00.json',
      parts: queue.groups.listing_mpn.parts,
      started: false
    }
  },
  note
};

fs.writeFileSync(path.join(OUT, 'PHASE102_RESUME_PROBE.json'), JSON.stringify(doc, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ probed_at: doc.probed_at, state: doc.state, blocked: doc.blocked, quota, live_probe: doc.live_probe, resume_after: doc.resume_after }, null, 2));
