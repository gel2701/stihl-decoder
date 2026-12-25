/**
 * tests/wave8n_autonomous_growth.test.js
 *
 * Wave 8N contract tests:
 *  - §2-§3 WorkflowCoordinator quota allocation, lossless offer store merge & API telemetry
 *  - §4 dePartIndexation persistent-store authoritative precedence + resolver parity
 *  - §5 Controlled NL/DE parity promotion of 18 OFFICIAL_MANUFACTURER_DIRECT linked models (keeping 3 THIRD_PARTY_HOSTED excluded)
 *  - §6 AnalyticsTracker time windows, direct vs search clicks, and site language vs visitor country separation
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const database = require('../data/stihl_database.json');
const specRegistry = require('../data/verified_technical_specifications_registry.json');

import {
  getConfirmedDeDirectPartNumbers,
  resetDePartIndexationCache
} from '../src/components/de/dePartIndexation.js';
import {
  APPROVED_LINKED_INDEXABLE_SLUGS,
  getDeIndexableModels,
  isDeIndexableModel
} from '../src/i18n/dePublication.js';
import {
  generateSitemapXml,
  NL_SITEMAP_EXTRA_MODEL_SLUGS
} from '../src/components/SitemapGenerator.js';
import {
  summarizeAnalyticsRows,
  EVENT_TYPES,
  WHITELISTED_METADATA_KEYS
} from '../src/components/AnalyticsTracker.js';
import {
  allocateDailyWorkflowBudget,
  reconcileEbayOfferArrays,
  DEFAULT_SAFETY_QUOTA_RESERVE
} from '../src/affiliate/WorkflowCoordinator.js';
import {
  evaluateStrictRequiredChecks,
  verifyPreMergeSafetyGate
} from '../scripts/wave8n_automerge_helper.mjs';
import {
  normalizeGitHubAppPrivateKey,
  buildGitHubAppJwt
} from '../scripts/github_app_token.mjs';
import crypto from 'node:crypto';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { COMMITTED_EBAY_CAMPAIGN_ID } from '../src/affiliate/MarketContext.js';
import { selectPublishableMarketEbayRows } from '../src/databaseMonitor.js';

function test(name, fn) {
  Promise.resolve()
    .then(fn)
    .then(() => console.log(`PASS: ${name}`))
    .catch((err) => {
      console.error(`FAIL: ${name}`);
      console.error(err);
      process.exitCode = 1;
    });
}

test('Wave 8N §4: persistent store overrides stale repo fallback and matches resolver rules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave8n-deidx-'));
  try {
    const repoEbay = path.join(dir, 'repo_ebay.json');
    const persistentEbay = path.join(dir, 'persistent_ebay.json');
    const repoAmz = path.join(dir, 'repo_amz.json');
    const persistentAmz = path.join(dir, 'persistent_amz.json');
    const freshDeAt = new Date().toISOString();

    const deUrl = (id) => `https://www.ebay.de/itm/${id}?mkevt=1&mkcid=1&mkrid=707-53477-19255-0&campid=${COMMITTED_EBAY_CAMPAIGN_ID}&toolid=10001`;
    const validOffer = {
      item_id: 'v1|111111111111|0',
      part_number: '11231201612',
      marketplace: 'EBAY_DE',
      title: 'STIHL Luftfilter 1123 120 1612 Original',
      decision: 'ACCEPT',
      status: 'ACTIVE',
      match_type: 'EXACT_MPN',
      ships_to_de: true,
      shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
      shipping_evidence_de: { confirmed: true, source: 'EBAY_BROWSE', checked_at: freshDeAt, delivery_country: 'DE' },
      last_shipping_verified_de: freshDeAt,
      itemAffiliateWebUrl: deUrl('111111111111'),
      affiliate_url: deUrl('111111111111'),
      affiliate_url_de: deUrl('111111111111')
    };

    const retractedOffer = {
      ...validOffer,
      item_id: 'v1|222222222222|0',
      part_number: '11231400606',
      status: 'RETRACTED',
      ships_to_de: false,
      shipping_status_de: 'DOES_NOT_SHIP_TO_DE'
    };

    const staleRepoOffer = {
      ...retractedOffer,
      status: 'ACTIVE',
      ships_to_de: true,
      shipping_status_de: 'SHIPS_TO_DE_CONFIRMED'
    };

    // Unapproved decision ('REVIEW') or non-DE URL must not qualify (matches resolver gate)
    const reviewOffer = {
      ...validOffer,
      item_id: 'v1|333333333333|0',
      part_number: '00004007000',
      decision: 'REVIEW',
      match_type: 'TITLE_ONLY'
    };

    fs.writeFileSync(repoEbay, JSON.stringify({ offers: [staleRepoOffer] }));
    fs.writeFileSync(persistentEbay, JSON.stringify({ offers: [validOffer, retractedOffer, reviewOffer] }));
    fs.writeFileSync(repoAmz, JSON.stringify({ offers: [] }));
    fs.writeFileSync(persistentAmz, JSON.stringify({ offers: [] }));

    resetDePartIndexationCache();
    const deParts = getConfirmedDeDirectPartNumbers({
      ebayStorePath: persistentEbay,
      repoEbayPath: repoEbay,
      amazonStorePath: persistentAmz,
      repoAmazonPath: repoAmz
    });

    assert.equal(deParts.has('11231201612'), true, 'valid DE offer must be included');
    assert.equal(deParts.has('11231400606'), false, 'retracted persistent offer must NOT be resurrected by stale repo file');
    assert.equal(deParts.has('00004007000'), false, 'unapproved REVIEW offer must not qualify');

    // Verify parity with databaseMonitor row selector
    const monRows = selectPublishableMarketEbayRows([validOffer, retractedOffer, reviewOffer], 'DE');
    assert.deepEqual(monRows.map((r) => r.part_number), ['11231201612']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    resetDePartIndexationCache();
  }
});

test('Wave 8N §5: 18 direct-verified linked models promoted symmetrically in NL and DE; 3 third-party-only remain excluded', () => {
  assert.deepEqual([...NL_SITEMAP_EXTRA_MODEL_SLUGS], [...APPROVED_LINKED_INDEXABLE_SLUGS]);
  assert.equal(APPROVED_LINKED_INDEXABLE_SLUGS.length, 22);

  for (const slug of APPROVED_LINKED_INDEXABLE_SLUGS) {
    const model = database.models.find((m) => m.slug === slug);
    assert.ok(model, `${slug}: expected canonical model record`);
    assert.equal(isDeIndexableModel(model), true, `${slug}: must be indexable on DE`);
    const reg = specRegistry.models?.[slug];
    const hasDirect = Object.values(reg?.fields || {}).some(
      (f) => f && f.source_classification === 'OFFICIAL_MANUFACTURER_DIRECT'
    );
    assert.equal(hasDirect, true, `${slug}: promoted model must carry OFFICIAL_MANUFACTURER_DIRECT provenance`);
  }

  for (const excludedSlug of ['fs-410-c-m', 'fs-490-c-m', 'ms-261-c-m']) {
    const model = database.models.find((m) => m.slug === excludedSlug);
    assert.ok(model, `${excludedSlug}: expected model`);
    assert.equal(isDeIndexableModel(model), false, `${excludedSlug}: third-party-only linked model must remain non-indexable`);
  }

  const deIndexable = getDeIndexableModels(database);
  assert.equal(deIndexable.length, 512, '515 total - 3 non-direct linked models = 512 indexable models');

  const prevDe = process.env.DE_INDEX_APPROVED;
  process.env.DE_INDEX_APPROVED = 'true';
  try {
    const nlXml = generateSitemapXml('https://www.stihldecoder.nl', database, 'nl');
    const deXml = generateSitemapXml('https://www.stihldecoder.nl', database, 'de');
    assert.equal(nlXml.includes('/kettingzagen/009/'), true);
    assert.equal(deXml.includes('/de/kettingzagen/009/'), true);
    assert.equal(nlXml.includes('/kettingzagen/ms-261-c-m/'), false);
    assert.equal(deXml.includes('/de/kettingzagen/ms-261-c-m/'), false);
  } finally {
    if (prevDe === undefined) delete process.env.DE_INDEX_APPROVED;
    else process.env.DE_INDEX_APPROVED = prevDe;
  }
});

test('Wave 8N §6: AnalyticsTracker computes daily/weekly/monthly windows and separates site language vs visitor country', () => {
  assert.equal(WHITELISTED_METADATA_KEYS.includes('visitor_country'), true);
  assert.equal(WHITELISTED_METADATA_KEYS.includes('site_language'), true);

  const nowMs = Date.parse('2026-12-13T12:00:00Z');
  const isoAgo = (days) => new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

  const rows = [
    // Real NL click from Belgian visitor today (direct eBay)
    {
      event_type: EVENT_TYPES.AFFILIATE_CLICK,
      page_path: '/onderdeelnummer/11231201612/',
      is_test: 0,
      created_at: isoAgo(0.2),
      metadata_json: JSON.stringify({
        provider: 'ebay',
        marketplace: 'ebay.nl',
        link_type: 'DIRECT_OFFER',
        product_verified: true,
        site_language: 'nl-NL',
        visitor_country: 'BE'
      })
    },
    // Real DE page click from NL visitor 4 days ago (search fallback Amazon)
    {
      event_type: EVENT_TYPES.AFFILIATE_CLICK,
      page_path: '/de/ersatzteil/11231201612/',
      is_test: 0,
      created_at: isoAgo(4),
      metadata_json: JSON.stringify({
        provider: 'amazon',
        marketplace: 'amazon.de',
        link_type: 'SEARCH_FALLBACK',
        product_verified: false,
        site_language: 'de-DE',
        visitor_country: 'NL'
      })
    },
    // Real DE direct click from DE visitor 18 days ago
    {
      event_type: EVENT_TYPES.AFFILIATE_CLICK,
      page_path: '/de/kettingzagen/ms-170/',
      is_test: 0,
      created_at: isoAgo(18),
      metadata_json: JSON.stringify({
        provider: 'amazon',
        marketplace: 'amazon.de',
        link_type: 'DIRECT_ASIN',
        product_verified: true,
        site_language: 'de-DE',
        visitor_country: 'DE'
      })
    },
    // Test event must be excluded from commercial totals
    {
      event_type: EVENT_TYPES.AFFILIATE_CLICK,
      page_path: '/de/kettingzagen/ms-170/',
      is_test: 1,
      created_at: isoAgo(0.1),
      metadata_json: JSON.stringify({ provider: 'ebay', marketplace: 'ebay.de', link_type: 'DIRECT_OFFER', visitor_country: 'DE' })
    }
  ];

  const summary = summarizeAnalyticsRows(rows, { nowMs });
  assert.equal(summary.totals.real_affiliate_clicks, 3);
  assert.equal(summary.totals.test_affiliate_clicks, 1);
  assert.equal(summary.confirmed_commissions.available, false);
  assert.equal(summary.confirmed_commissions.revenue_status, 'OUTBOUND_CLICK_UNCONFIRMED');

  assert.equal(summary.by_time_window.daily_24h.real_affiliate_clicks, 1);
  assert.equal(summary.by_time_window.weekly_7d.real_affiliate_clicks, 2);
  assert.equal(summary.by_time_window.monthly_30d.real_affiliate_clicks, 3);
  assert.equal(summary.by_time_window.all_time.direct_product_clicks, 2);
  assert.equal(summary.by_time_window.all_time.search_fallback_clicks, 1);
  assert.equal(summary.by_time_window.all_time.by_provider.amazon, 2);
  assert.equal(summary.by_time_window.all_time.by_provider.ebay, 1);

  assert.equal(summary.by_site_language.nl.clicks, 1);
  assert.equal(summary.by_site_language.de.clicks, 2);
  assert.deepEqual(summary.by_visitor_country.clicks, { BE: 1, NL: 1, DE: 1 });
});

test('Wave 8N §2-§3: WorkflowCoordinator allocates reserve-protected budgets, merges stores losslessly & client counts HTTP breakdown', () => {
  const blocked = allocateDailyWorkflowBudget({ remainingQuota: 350, safetyReserve: DEFAULT_SAFETY_QUOTA_RESERVE });
  assert.equal(blocked.status, 'RESERVE_PROTECTED');
  assert.equal(blocked.total_budget, 0);

  const allocated = allocateDailyWorkflowBudget({ remainingQuota: 1800, safetyReserve: 400, requestedCap: 1200, recentSiblingCallsUsed: 200 });
  assert.equal(allocated.status, 'ALLOCATED');
  assert.equal(allocated.total_budget, 1200);
  const allocSum = allocated.allocations.proven_seller_sweep + allocated.allocations.dual_market_shipping_sync + allocated.allocations.evidence_recovery;
  assert.equal(allocSum, 1200);

  const nlUrl = (id) => `https://www.ebay.nl/itm/${id}?mkevt=1&mkcid=1&mkrid=1346-53482-19255-0&campid=${COMMITTED_EBAY_CAMPAIGN_ID}&toolid=10001`;
  const deUrl = (id) => `https://www.ebay.de/itm/${id}?mkevt=1&mkcid=1&mkrid=707-53477-19255-0&campid=${COMMITTED_EBAY_CAMPAIGN_ID}&toolid=10001`;
  const nowIso = new Date().toISOString();
  const offerA = {
    item_id: 'v1|999|0',
    part_number: '11231201612',
    marketplace: 'EBAY_NL',
    title: 'STIHL 1123 120 1612',
    decision: 'ACCEPT',
    status: 'ACTIVE',
    match_type: 'EXACT_MPN',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_evidence: { confirmed: true, checked_at: nowIso },
    affiliate_url: nlUrl('999'),
    affiliate_url_nl: nlUrl('999')
  };
  const offerB = {
    ...offerA,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { confirmed: true, checked_at: nowIso, delivery_country: 'DE' },
    last_shipping_verified_de: nowIso,
    affiliate_url_de: deUrl('999')
  };
  const offerC = {
    ...offerA,
    item_id: 'v1|888|0',
    part_number: '00004007000',
    affiliate_url: nlUrl('888'),
    affiliate_url_nl: nlUrl('888')
  };

  const merged = reconcileEbayOfferArrays([offerA], [offerB, offerC]);
  assert.equal(merged.metrics.total, 2);
  assert.equal(merged.metrics.active, 2);
  const reconciled999 = merged.offers.find((o) => o.item_id === 'v1|999|0');
  assert.equal(reconciled999.ships_to_nl, true);
  assert.equal(reconciled999.ships_to_de, true);

  const client = new EbayBrowseApiClient({ epnCampaignId: COMMITTED_EBAY_CAMPAIGN_ID });
  const snap = client.getTelemetrySnapshot();
  assert.deepEqual(Object.keys(snap).sort(), [
    'cache_hits_get_item',
    'cache_hits_search',
    'get_item_calls',
    'get_items_calls',
    'oauth_calls',
    'rate_limit_calls',
    'search_calls',
    'total_cache_hits',
    'total_http_requests'
  ]);
});

test('Wave 8O §2-§3: strict CI gate rejects neutral/skipped, verifies head SHA & reconciles NL cross-border eBay offers', () => {
  const mkChecks = (overrideName, overrideConclusion) => [
    { id: 1, name: 'quality-gate', status: 'completed', conclusion: 'success' },
    { id: 2, name: 'node-contract-tests', status: 'completed', conclusion: 'success' },
    { id: 3, name: 'browser-e2e', status: 'completed', conclusion: 'success' },
    { id: 4, name: 'trust-audit', status: 'completed', conclusion: 'success' }
  ].map((c) => (c.name === overrideName ? { ...c, conclusion: overrideConclusion } : c));

  assert.equal(evaluateStrictRequiredChecks(mkChecks(null, null)).ready, true);
  assert.equal(evaluateStrictRequiredChecks(mkChecks('browser-e2e', 'neutral')).ready, false);
  assert.equal(evaluateStrictRequiredChecks(mkChecks('trust-audit', 'skipped')).ready, false);

  assert.equal(
    verifyPreMergeSafetyGate({ state: 'OPEN', headRefOid: 'abc123', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }, 'abc123').ok,
    true
  );
  assert.equal(
    verifyPreMergeSafetyGate({ state: 'OPEN', headRefOid: 'changed', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }, 'abc123').ok,
    false
  );

  const nlCrossBorderFromDe = {
    item_id: 'v1|777|0',
    part_number: '11231201612',
    marketplace: 'EBAY_DE',
    title: 'STIHL 1123 120 1612',
    decision: 'ACCEPT',
    status: 'ACTIVE',
    match_type: 'EXACT_MPN',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_evidence: { confirmed: true, checked_at: new Date().toISOString() },
    ships_to_de: false,
    affiliate_url: `https://www.ebay.de/itm/777?mkevt=1&mkcid=1&mkrid=707-53477-19255-0&campid=${COMMITTED_EBAY_CAMPAIGN_ID}&toolid=10001`
  };
  const deOnlyNoNl = {
    ...nlCrossBorderFromDe,
    item_id: 'v1|666|0',
    part_number: '00004007000',
    ships_to_nl: false,
    shipping_status: 'DOES_NOT_SHIP_TO_NL',
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { confirmed: true, checked_at: new Date().toISOString(), delivery_country: 'DE' },
    last_shipping_verified_de: new Date().toISOString(),
    affiliate_url_de: `https://www.ebay.de/itm/666?mkevt=1&mkcid=1&mkrid=707-53477-19255-0&campid=${COMMITTED_EBAY_CAMPAIGN_ID}&toolid=10001`,
    affiliate_url: `https://www.ebay.de/itm/666?mkevt=1&mkcid=1&mkrid=707-53477-19255-0&campid=${COMMITTED_EBAY_CAMPAIGN_ID}&toolid=10001`
  };

  assert.deepEqual(selectPublishableMarketEbayRows([nlCrossBorderFromDe, deOnlyNoNl], 'NL').map((r) => r.part_number), ['11231201612']);
  assert.deepEqual(selectPublishableMarketEbayRows([nlCrossBorderFromDe, deOnlyNoNl], 'DE').map((r) => r.part_number), ['00004007000']);

  // GitHub App PEM normalization (handles PKCS#1, escaped \n and single-line pasting)
  const { privateKey: pkcs1Sample } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  const escapedSingleLine = pkcs1Sample.replace(/\r?\n/g, '\\n');
  const normRes = normalizeGitHubAppPrivateKey(escapedSingleLine);
  assert.equal(normRes.detectedFormat, 'RSA PRIVATE KEY');
  assert.ok(normRes.pkcs8Pem.includes('-----BEGIN PRIVATE KEY-----'));
  const jwt = buildGitHubAppJwt('6199390', normRes.pkcs8Pem, 1700000000);
  assert.equal(jwt.split('.').length, 3);

  // Artifact lossless reconciliation preserves unverified DE NEEDS_EVIDENCE (null/undefined)
  const unverifiedDeOffer = {
    ...nlCrossBorderFromDe,
    item_id: 'v1|888|0',
    part_number: '11231201613',
    ships_to_de: undefined
  };
  delete unverifiedDeOffer.shipping_status_de;
  const reconciledUnverified = reconcileEbayOfferArrays([unverifiedDeOffer], [unverifiedDeOffer]);
  const keptOffer = reconciledUnverified.offers.find((o) => o.item_id === 'v1|888|0');
  assert.ok(keptOffer);
  assert.notEqual(keptOffer.ships_to_de, false);
  assert.equal(keptOffer.shipping_status_de || null, null);
});
