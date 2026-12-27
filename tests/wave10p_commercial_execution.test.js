import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAmazonGlobalEarningsStatus, loadAmazonGlobalEarningsAudit } from '../src/affiliate/AmazonGlobalEarnings.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

test('Wave 10P: exact commission amounts are removed from public API and Database Monitor HTML', () => {
  const audit = loadAmazonGlobalEarningsAudit(path.join(root, 'data', 'affiliate', 'amazon_global_earnings_audit.json'));
  const status = buildAmazonGlobalEarningsStatus({ env: {}, audit, now: new Date('2026-12-27T01:40:00Z') });
  const html = renderDatabaseMonitorHtml({ amazonGlobalEarnings: status, canonicalPartCount: 18480 });

  const combined = JSON.stringify(status) + '\n' + html;
  assert.equal(/3[.,]54|1[.,]21|4[.,]75/.test(combined), false, 'Exact commission figures must not appear in public API or monitor HTML');

  assert.equal(status.program.status, 'CONFIRMED_10_OF_10_COUNTRIES_ACTIVE');
  assert.equal(status.program.primary_market, 'NL');
  assert.equal(status.program.consolidated_reporting.linked, true);
  assert.match(html, /10\/10 landen actief/);
  assert.match(html, /NL \+ DE gekoppeld/);
  assert.match(html, /Lokale matches tonen/);
});

test('Wave 10P: commercial handoff and FR/BE preparation preserve safety invariants', () => {
  const handoff = JSON.parse(fs.readFileSync(path.join(root, 'output', 'wave10p', 'wave10p_commercial_handoff.json'), 'utf8'));
  assert.equal(handoff.ebay_daily_run.duplicate_batch_launched, false);
  assert.equal(handoff.amazon_agent1_handoff.creators_api_used, false);
  assert.equal(handoff.amazon_agent1_handoff.missing_independent_asin_rejected, 0);
  assert.equal(handoff.amazon_agent1_handoff.priority_parts_enriched, 14);
  assert.equal(handoff.amazon_agent1_handoff.listing_ready_except_fresh_shipping, 41);
  assert.equal(handoff.amazon_agent1_handoff.registry_pending_records, 22);

  const prep = JSON.parse(fs.readFileSync(path.join(root, 'output', 'wave10p', 'wave10p_fr_be_preparation.json'), 'utf8'));
  assert.equal(prep.france_third_website_variant.country_code, 'FR');
  assert.equal(prep.france_third_website_variant.live_pages_enabled, false);
  assert.equal(prep.belgium_onelink_market.country_code, 'BE');
  assert.equal(prep.belgium_onelink_market.new_accounts_created, false);
});
