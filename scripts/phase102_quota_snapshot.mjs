#!/usr/bin/env node
/**
 * scripts/phase102_quota_snapshot.mjs
 *
 * Records eBay's own rate-limit telemetry for the Browse API (Developer
 * Analytics /rate_limit, client-credentials token). Read-only: no Browse call
 * is made, so no quota is spent. Used to prove why a run stopped and when the
 * window reopens, instead of guessing a reset time.
 *
 * Output: output/phase102/PHASE102_EBAY_QUOTA.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase102');
fs.mkdirSync(OUT, { recursive: true });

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
  console.error(JSON.stringify({ error: 'token_failed', status: tokenResponse.status }));
  process.exit(1);
}

const response = await fetch('https://api.ebay.com/developer/analytics/v1_beta/rate_limit/', {
  headers: { Authorization: `Bearer ${token.access_token}` }
});
const doc = await response.json();
if (!response.ok) {
  console.error(JSON.stringify({ error: 'rate_limit_failed', status: response.status }));
  process.exit(1);
}

const browse = [];
for (const api of doc.rateLimits || []) {
  if (!/browse/i.test(api.apiName || '')) continue;
  for (const resource of api.resources || []) {
    for (const rate of resource.rates || []) {
      browse.push({
        api: api.apiName,
        resource: resource.name,
        count: rate.count,
        limit: rate.limit,
        remaining: rate.remaining,
        reset: rate.reset,
        time_window_seconds: rate.timeWindow
      });
    }
  }
}

const search = browse.find(entry => entry.resource === 'buy.browse') || null;
const snapshot = {
  phase: '102',
  measured_at: new Date().toISOString(),
  source: 'eBay Developer Analytics API /developer/analytics/v1_beta/rate_limit',
  browse,
  search_quota: search,
  blocked: search ? Number(search.remaining) === 0 : null,
  resume_after: search?.reset || null,
  note: 'count/limit/remaining zijn eBay\'s eigen teller; het venster is 24 uur en reset volgens eBay op de genoemde tijd (middernacht Pacific).'
};
fs.writeFileSync(path.join(OUT, 'PHASE102_EBAY_QUOTA.json'), JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ browse, blocked: snapshot.blocked, resume_after: snapshot.resume_after }, null, 2));
