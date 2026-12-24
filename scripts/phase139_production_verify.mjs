#!/usr/bin/env node
/**
 * scripts/phase139_production_verify.mjs
 *
 * Phase 139 — read-only production verification after deployment.
 * Opens only own-site pages/APIs/sitemaps; never follows or opens an affiliate
 * destination. Checks the imported Phase 139 eBay offers, GSC-priority
 * coverage, the existing proven-replacement presentation, baseline retention,
 * tracking/badge/delivery correctness, KPI consistency and Amazon engine state.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameCommercialEbayOffer } from '../src/affiliate/EbayOfferStore.js';
import { selectPublishableEbayOffer } from '../src/affiliate/EbayAffiliateProvider.js';
import { consolidateOffersForDisplay } from '../src/search/IntelligentPartsSearchEngine.js';

process.env.EBAY_EPN_CAMPAIGN_ID ||= '5339245312';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://www.stihldecoder.nl';
const OUT_DIR = path.join(ROOT, 'output', 'phase139');
const readJson = (rel, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return fallback; }
};
const writeJson = (name, value) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const numericItem = (value) => {
  const s = String(value || '');
  const pipe = s.split('|');
  return pipe.length >= 2 ? pipe[1] : (s.match(/\d+/)?.[0] || '');
};
async function fetchJsonTimed(url, headers = {}) {
  const started = Date.now();
  const res = await fetch(url, {
    signal: AbortSignal.timeout(90000),
    headers: { 'User-Agent': 'STIHLDecoder-Phase138-Verify/1.0 (read-only; no affiliate links opened)', ...headers }
  });
  const bodyText = await res.text();
  let data = null;
  try { data = JSON.parse(bodyText); } catch { /* keep null */ }
  return { status: res.status, ms: Date.now() - started, bytes: Buffer.byteLength(bodyText), data };
}
async function fetchTextTimed(url) {
  const started = Date.now();
  const res = await fetch(url, {
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'STIHLDecoder-Phase138-Verify/1.0 (read-only; no affiliate links opened)' }
  });
  const text = await res.text();
  return { status: res.status, ms: Date.now() - started, bytes: Buffer.byteLength(text), text };
}

async function main() {
  const receiptFileNames = fs.existsSync(OUT_DIR)
    ? fs.readdirSync(OUT_DIR).filter((name) => /^ebay_import_receipt.*\.json$/.test(name)).sort()
    : [];
  const receipts = receiptFileNames.map((name) => readJson(`output/phase139/${name}`, {}));
  const receipt = receipts[0] || {};
  const archiveBeforeSummary = readJson('output/phase139/archive_before_summary.json', {});
  const baseline = readJson('output/phase139/buyable_before.json', {});
  const baselineCoverage = readJson('output/phase139/coverage_before.json', {});
  const baselineVersion = readJson('output/phase139/version_before.json', {});
  const archiveDoc = readJson('data/affiliate/ebay_offers.json', { offers: [] });
  const archiveOffers = (archiveDoc.offers || []).filter((offer) => String(offer.status || '').toUpperCase() === 'ACTIVE');
  const archiveByPartItem = new Map();
  for (const offer of archiveOffers) {
    const part = norm(offer.part_number);
    const item = numericItem(offer.item_id);
    if (!part || !item) continue;
    const key = `${part}|${item}`;
    if (!archiveByPartItem.has(key)) archiveByPartItem.set(key, []);
    archiveByPartItem.get(key).push(offer);
  }
  const confirmedDelivery = (offer, country) => country === 'NL' ? offer?.ships_to_nl === true : offer?.ships_to_de === true;
  const expectedHost = (marketplace) => String(marketplace || '').toUpperCase() === 'EBAY_NL'
    ? { host: 'ebay.nl', mkrid: '1346-53482-19255-0', badge: 'ebay.nl', marketplace: 'EBAY_NL' }
    : { host: 'ebay.de', mkrid: '707-53477-19255-0', badge: 'ebay.de', marketplace: 'EBAY_DE' };

  const version = await fetchJsonTimed(`${BASE}/api/version`);
  const buyable = await fetchJsonTimed(`${BASE}/api/database-monitor/buyable-parts.json`);
  const coverage = await fetchJsonTimed(`${BASE}/api/database-monitor/coverage.json`);
  const nlSitemap = await fetchTextTimed(`${BASE}/sitemap-nl.xml`);
  const deSitemap = await fetchTextTimed(`${BASE}/de/sitemap.xml`);
  writeJson('buyable_after.json', buyable.data);
  writeJson('coverage_after.json', coverage.data);
  writeJson('version_after.json', version.data);

  const failures = [];
  if (version.status !== 200 || !version.data) failures.push(`VERSION_HTTP_${version.status}`);
  if (buyable.status !== 200 || !buyable.data) failures.push(`BUYABLE_HTTP_${buyable.status}`);
  if (coverage.status !== 200 || !coverage.data) failures.push(`COVERAGE_HTTP_${coverage.status}`);
  const versionDoc = version.data || {};
  if (versionDoc.environment !== 'production') failures.push('VERSION_NOT_PRODUCTION');
  if (versionDoc.database?.connected !== true || versionDoc.database?.persistent !== true) failures.push('DATABASE_NOT_CONNECTED_PERSISTENT');

  const buyableData = buyable.data || {};
  const coverageData = coverage.data || {};
  const beforeParts = new Set((baseline.buyable_part_numbers || []).map(norm));
  const afterParts = new Set((buyableData.buyable_part_numbers || []).map(norm));
  const missingBaselineParts = [...beforeParts].filter((part) => !afterParts.has(part));
  if (missingBaselineParts.length > 0) failures.push(`BASELINE_PARTS_MISSING_${missingBaselineParts.length}`);
  for (const key of ['active_offers_total', 'amazon_active_offers_count', 'ebay_active_offers_count', 'unique_parts_count', 'nl_unique_parts_count', 'de_unique_parts_count']) {
    if (Number.isFinite(baseline[key]) && Number.isFinite(buyableData[key]) && buyableData[key] < baseline[key]) {
      failures.push(`KPI_DECREASED_${key.toUpperCase()}_${baseline[key]}_TO_${buyableData[key]}`);
    }
  }
  if (buyableData.unique_parts_count !== afterParts.size) failures.push('UNIQUE_PARTS_COUNT_MISMATCH_ARRAY');
  if ((coverageData.amazon?.active_offers ?? null) !== (buyableData.amazon_active_offers_count ?? null)) failures.push('COVERAGE_AMAZON_MISMATCH');
  if ((coverageData.ebay?.store_active_offers ?? null) !== (buyableData.ebay_active_offers_count ?? null)) failures.push('COVERAGE_EBAY_MISMATCH');
  if ((coverageData.combined?.store_unique_parts_with_buy_option ?? null) !== (buyableData.unique_parts_count ?? null)) failures.push('COVERAGE_UNIQUE_MISMATCH');

  const gsc = readJson('output/phase119/gsc_priority.json', { candidates: [] });
  const gscMissingBefore = (gsc.candidates || []).filter((row) => !beforeParts.has(norm(row.part_number))).length;
  const gscMissingAfter = (gsc.candidates || []).filter((row) => !afterParts.has(norm(row.part_number))).length;

  const locs = (xml) => [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const partFromUrl = (url, marker) => url.includes(marker) ? (url.match(/(\d{11})/) || [])[1] || null : null;
  const nlParts = new Set(locs(nlSitemap.text).map((u) => partFromUrl(u, '/onderdeelnummer/')).filter(Boolean));
  const deParts = new Set(locs(deSitemap.text).map((u) => partFromUrl(u, '/ersatzteil/')).filter(Boolean));
  if (nlSitemap.status !== 200 || deSitemap.status !== 200) failures.push('SITEMAP_HTTP_ERROR');
  if (nlParts.size !== (coverageData.indexable_seo_parts ?? null)) failures.push('NL_PART_SITEMAP_COUNT_DIFFERS_FROM_COVERAGE');
  if (deParts.size <= 0) failures.push('DE_PART_SITEMAP_EMPTY');

  const archiveByKey = new Map();
  for (const offer of archiveOffers) {
    archiveByKey.set(`${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`, offer);
  }
  const importedSeen = new Set();
  const importedRows = receipts.flatMap((doc) => (doc.imported || [])).filter((row) => {
    const key = `${String(row.part_number || '').replace(/[^0-9]/g, '')}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`;
    if (importedSeen.has(key)) return false;
    importedSeen.add(key);
    return true;
  });
  const trackingChecks = [];
  const taskMap = new Map();
  const noDelivery = [];
  for (const row of importedRows) {
    const part = norm(row.part_number);
    const marketplace = String(row.marketplace || '').toUpperCase();
    const item = numericItem(row.item_id);
    const archiveOffer = archiveByKey.get(`${part}|${marketplace}|${row.item_id}`);
    if (!archiveOffer) {
      trackingChecks.push({ part_number: part, marketplace, item_id: row.item_id, archive_present: false, passed: false });
      failures.push(`IMPORTED_OFFER_NOT_ARCHIVED_${part}_${item}`);
      continue;
    }
    const url = String(archiveOffer.affiliate_url || '');
    const expected = expectedHost(marketplace);
    const hostOk = new RegExp(`^https://(?:www\\.)?${expected.host.replace('.', '\\.')}/`, 'i').test(url);
    // The stored archive URL carries the base EPN parameters (campid, mkrid);
    // the runtime adds customid=sd_eb_... per rendered anchor, verified below
    // on every displayed page link (invalid_tracking_links).
    const trackingOk = hostOk && url.includes('campid=5339245312') && url.includes(`mkrid=${expected.mkrid}`);
    const campaignOk = String(archiveOffer.campaign_id || '') === '5339245312';
    const statusOk = String(archiveOffer.status || '').toUpperCase() === 'ACTIVE';
    const passed = hostOk && trackingOk && campaignOk && statusOk;
    trackingChecks.push({ part_number: part, marketplace, item_id: row.item_id, archive_present: true, status_active: statusOk, host_correct: hostOk, tracking_correct: trackingOk, campaign_correct: campaignOk, passed });
    if (!passed) failures.push(`IMPORTED_OFFER_TRACKING_INVALID_${part}_${item}`);
    const countries = ['NL', 'DE'].filter((country) => confirmedDelivery(archiveOffer, country));
    if (countries.length === 0) {
      noDelivery.push({ part_number: part, marketplace, item_id: row.item_id });
      continue;
    }
    for (const country of countries) {
      const pageUrl = country === 'NL' ? `${BASE}/onderdeelnummer/${part}/` : `${BASE}/de/ersatzteil/${part}/`;
      if (!taskMap.has(pageUrl)) {
        taskMap.set(pageUrl, { url: pageUrl, part, deliveryCountry: country, expected: [], source: 'PHASE139_LIVE_IMPORT' });
      }
      taskMap.get(pageUrl).expected.push({
        part_number: part, marketplace, item_id: row.item_id, item_numeric: item,
        seller_name: archiveOffer.seller_name || row.seller_name || null,
        archive_item_id: archiveOffer.item_id || row.item_id
      });
    }
  }
  const tasks = [...taskMap.values()];
  const pageChecks = [];
  const concurrency = 4;
  let cursor = 0;
  async function checkTask(task) {
    const res = await fetchTextTimed(task.url);
    const html = res.text;
    const marketCode = task.deliveryCountry;
    const marketLocale = marketCode === 'DE' ? 'de-DE' : 'nl-NL';
    // Project the stored archive through the same production publication and
    // display-consolidation functions the page uses. This explains a hidden
    // expected item by existing rules only (never relaxes a gate).
    const projectedByNumeric = new Map();
    for (const raw of archiveOffers) {
      if (norm(raw.part_number) !== task.part || !confirmedDelivery(raw, marketCode)) continue;
      const published = selectPublishableEbayOffer(raw, task.part, { market: marketCode });
      if (published) projectedByNumeric.set(numericItem(raw.item_id), published);
    }
    const publishableForMarket = [...projectedByNumeric.values()];
    const consolidatedProjection = consolidateOffersForDisplay(publishableForMarket, { locale: marketLocale });
    const projectedAlternativeCount = (consolidatedProjection.alternative_offers || []).length;
    const anchors = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/gi)].map((m) => ({ href: m[1].replace(/&amp;/g, '&'), tag: m[0] }));
    const ebayAnchors = anchors.filter((a) => /https:\/\/www\.ebay\.(?:nl|de)\/itm\//i.test(a.href));
    const displayed = [];
    for (const anchor of ebayAnchors) {
      const itemMatch = anchor.href.match(/\/itm\/(\d+)/);
      if (!itemMatch) continue;
      const numeric = itemMatch[1];
      const host = /https:\/\/www\.ebay\.nl\//i.test(anchor.href) ? 'ebay.nl' : 'ebay.de';
      const expected = expectedHost(host === 'ebay.nl' ? 'EBAY_NL' : 'EBAY_DE');
      const hostCorrect = new RegExp(`^https://(?:www\\.)?${expected.host.replace('.', '\\.')}/`, 'i').test(anchor.href);
      const trackingCorrect = hostCorrect && anchor.href.includes('campid=5339245312') && anchor.href.includes(`mkrid=${expected.mkrid}`) && /[?&]customid=sd_eb_/.test(anchor.href);
      const badge = anchor.tag.includes(`data-cta-marketplace="${expected.badge}"`) || (anchor.tag.includes('data-marketplace=') && anchor.tag.includes(`"${expected.badge}"`)) || html.includes(`data-cta-marketplace="${expected.badge}"`);
      const candidates = archiveByPartItem.get(`${task.part}|${numeric}`) || [];
      const deliverableKnown = candidates.some((candidate) => confirmedDelivery(candidate, task.deliveryCountry));
      displayed.push({
        item_numeric: numeric, host, host_correct: hostCorrect, tracking_correct: trackingCorrect,
        badge_present: badge, archive_known: candidates.length > 0,
        deliverable_for_page: candidates.length > 0 ? deliverableKnown : null,
        _archive_candidates: candidates
      });
    }
    const numericSet = new Set(displayed.map((link) => link.item_numeric));
    const uniqueDisplayedLinks = [...new Map(displayed.map((link) => [link.item_numeric, link])).values()];
    const renderedSellers = new Set([...html.matchAll(/Verk(?:oper|\u00e4ufer):\s*([^<\n]+)/gi)].map((m) => m[1].trim().toLowerCase()).filter(Boolean));
    // Existing display rule: one primary button plus at most three compact
    // alternatives on the page. A visible page with four eBay links is full.
    const atAlternativeDisplayCap = displayed.length >= 4 || projectedAlternativeCount > 3;
    const expectedVisible = task.expected.map((exp) => {
      const visible = numericSet.has(exp.item_numeric);
      const projected = projectedByNumeric.get(exp.item_numeric) || null;
      let suppressedCommercialDuplicate = false;
      if (!visible && projected) {
        for (const displayedId of numericSet) {
          const displayedProjected = projectedByNumeric.get(displayedId);
          if (displayedProjected && sameCommercialEbayOffer(projected, displayedProjected)) { suppressedCommercialDuplicate = true; break; }
        }
      }
      const publishable = Boolean(projected);
      const suppressedAlternativeDisplayCap = !visible && !suppressedCommercialDuplicate && publishable && atAlternativeDisplayCap;
      const notPublishable = !visible && !suppressedCommercialDuplicate && !suppressedAlternativeDisplayCap && !publishable;
      return {
        ...exp, visible,
        suppressed_as_commercial_duplicate: suppressedCommercialDuplicate,
        suppressed_as_alternative_display_cap: suppressedAlternativeDisplayCap,
        _not_publishable: notPublishable,
        is_primary: displayed[0]?.item_numeric === exp.item_numeric
      };
    });
    let commercialDuplicatePairs = 0;
    for (let i = 0; i < uniqueDisplayedLinks.length; i += 1) {
      for (let j = i + 1; j < uniqueDisplayedLinks.length; j += 1) {
        const aCandidates = uniqueDisplayedLinks[i]._archive_candidates || [];
        const bCandidates = uniqueDisplayedLinks[j]._archive_candidates || [];
        if (aCandidates.some((a) => bCandidates.some((b) => sameCommercialEbayOffer(a, b)))) commercialDuplicatePairs += 1;
      }
    }
    const robotsMatch = html.match(/<meta[^>]+name="robots"[^>]+content="([^"]+)"/i);
    const failureReasons = [];
    if (res.status !== 200) failureReasons.push(`HTTP_${res.status}`);
    if (expectedVisible.some((e) => e._not_publishable)) failureReasons.push('EXPECTED_ITEM_NOT_PUBLISHABLE');
    if (expectedVisible.some((e) => !e.visible && !e.suppressed_as_commercial_duplicate && !e.suppressed_as_alternative_display_cap && !e._not_publishable)) failureReasons.push('EXPECTED_ITEM_NOT_VISIBLE');
    if (displayed.some((l) => !l.host_correct)) failureReasons.push('HOST_MISMATCH');
    if (displayed.some((l) => !l.tracking_correct)) failureReasons.push('TRACKING_INVALID');
    if (displayed.some((l) => !l.badge_present)) failureReasons.push('MARKETPLACE_BADGE_MISSING');
    if (displayed.some((l) => l.archive_known && l.deliverable_for_page === false)) failureReasons.push('NON_DELIVERABLE_LINK_ON_PAGE');
    if (commercialDuplicatePairs > 0) failureReasons.push('COMMERCIAL_DUPLICATE_OFFER_DISPLAYED');
    if (displayed.length === 0) failureReasons.push('NO_EBAY_LINK');
    pageChecks.push({
      url: task.url, part_number: task.part, delivery_country: task.deliveryCountry,
      status: res.status, ms: res.ms, bytes: res.bytes,
      item_link_count: displayed.length, unique_displayed_item_ids: [...numericSet],
      displayed_links: displayed.map(({ _archive_candidates, ...l }) => l),
      expected_items: expectedVisible.map(({ _not_publishable, ...e }) => e),
      all_expected_items_visible: expectedVisible.every((e) => e.visible),
      all_expected_items_covered: expectedVisible.every((e) => e.visible || e.suppressed_as_commercial_duplicate || e.suppressed_as_alternative_display_cap),
      commercial_duplicate_pairs_displayed: commercialDuplicatePairs,
      robots: robotsMatch ? robotsMatch[1] : null,
      in_nl_sitemap: nlParts.has(task.part), in_de_sitemap: deParts.has(task.part),
      passed: failureReasons.length === 0, failure_reasons: failureReasons
    });
  }
  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor++];
      await checkTask(task);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  pageChecks.sort((a, b) => a.url.localeCompare(b.url));
  const pageFailures = pageChecks.filter((r) => !r.passed);
  if (pageFailures.length > 0) failures.push(`PAGE_CHECKS_FAILED_${pageFailures.length}`);

  // Existing proven STIHL supersession relation (GSC rank 197): the replacement
  // part 1128 162 1001 is already presented through the unchanged resolver.
  const replacementPart = '11281621000';
  const replacementRes = await fetchTextTimed(`${BASE}/onderdeelnummer/${replacementPart}/`);
  const gscReplacementCheck = {
    part_number: replacementPart,
    replacement_part_number: '11281621001',
    status: replacementRes.status,
    verified_replacement_offers: (replacementRes.text.match(/data-offer-type="VERIFIED_REPLACEMENT"/g) || []).length,
    replacement_part_mentioned: replacementRes.text.includes('1128 162 1001')
  };
  gscReplacementCheck.passed = gscReplacementCheck.status === 200
    && gscReplacementCheck.verified_replacement_offers > 0
    && gscReplacementCheck.replacement_part_mentioned;
  if (!gscReplacementCheck.passed) failures.push('GSC_REPLACEMENT_OFFER_NOT_VISIBLE');
  const gscNewlyBuyable = (gsc.candidates || [])
    .filter((row) => !beforeParts.has(norm(row.part_number)) && afterParts.has(norm(row.part_number)))
    .map((row) => ({ rank: row.rank ?? null, part_number: norm(row.part_number) }))
    .sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0));

  const adminKey = process.env.ADMIN_AUDIT_KEY || process.env.INTERNAL_DASHBOARD_KEY || process.env.ADMIN_KEY || '';
  let amazonStatus = { skipped: true, reason: 'ADMIN_KEY_NOT_IN_ENV' };
  if (adminKey) {
    const status = await fetchJsonTimed(`${BASE}/intern/amazon-continuous`, { 'x-admin-key': adminKey });
    if (status.status !== 200 || !status.data) {
      failures.push(`AMAZON_STATUS_HTTP_${status.status}`);
      amazonStatus = { skipped: false, http_status: status.status, captured: false };
    } else {
      const j = status.data;
      amazonStatus = {
        skipped: false, http_status: status.status, generated_at: j.generated_at || null,
        production_activation_allowed: j.production_activation_allowed === true,
        paused: j.paused === true, killed: j.killed === true,
        daily_limit: j.daily_limit ?? null, daily_processed: j.daily_processed ?? null,
        last_cycle_at: j.last_cycle_at || null, last_cycle_reason: j.last_cycle_reason || null,
        queue_total: j.queue_total ?? null, statuses: j.statuses || null,
        scheduler_enabled: coverageData.commercial_engines?.amazon?.scheduler_enabled === true
      };
      if (amazonStatus.paused || amazonStatus.killed) failures.push('AMAZON_ENGINE_PAUSED_OR_KILLED');
      if (amazonStatus.production_activation_allowed) failures.push('AMAZON_ACTIVATION_AUTHORIZATION_UNEXPECTEDLY_CHANGED');
    }
  }

  const summary = {
    total_pages: pageChecks.length,
    passed_pages: pageChecks.length - pageFailures.length,
    failed_pages: pageFailures.length,
    expected_items_total: pageChecks.reduce((n, r) => n + r.expected_items.length, 0),
    expected_items_visible: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.visible).length, 0),
    expected_items_covered: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.visible || e.suppressed_as_commercial_duplicate || e.suppressed_as_alternative_display_cap).length, 0),
    expected_items_suppressed_commercial_duplicate: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.suppressed_as_commercial_duplicate).length, 0),
    expected_items_suppressed_alternative_display_cap: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.suppressed_as_alternative_display_cap).length, 0),
    expected_items_not_publishable: pageChecks.reduce((n, r) => n + r.expected_items.length, 0)
      - pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.visible || e.suppressed_as_commercial_duplicate || e.suppressed_as_alternative_display_cap).length, 0),
    total_ebay_anchors: pageChecks.reduce((n, r) => n + r.item_link_count, 0),
    wrong_host_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => !l.host_correct).length, 0),
    invalid_tracking_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => !l.tracking_correct).length, 0),
    missing_badge_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => !l.badge_present).length, 0),
    non_deliverable_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => l.archive_known && l.deliverable_for_page === false).length, 0),
    commercial_duplicate_pairs_displayed: pageChecks.reduce((n, r) => n + r.commercial_duplicate_pairs_displayed, 0)
  };
  const output = {
    schema_version: 'phase139-production-verification-v1',
    phase: '139',
    verified_at: new Date().toISOString(),
    affiliate_links_opened: false,
    database_writes: 0,
    overall_passed: failures.length === 0,
    failures,
    productie: {
      version_status: version.status, commit: versionDoc.commit || null, environment: versionDoc.environment || null,
      deployed_at: versionDoc.deployed_at || null, database_connected: versionDoc.database?.connected ?? null, persistent: versionDoc.database?.persistent ?? null,
      baseline_commit: baselineVersion.commit || null
    },
    kpi_after: {
      active_offers_total: buyableData.active_offers_total ?? null,
      amazon_active_offers_count: buyableData.amazon_active_offers_count ?? null,
      ebay_active_offers_count: buyableData.ebay_active_offers_count ?? null,
      unique_parts_count: buyableData.unique_parts_count ?? null,
      nl_unique_parts_count: buyableData.nl_unique_parts_count ?? null,
      de_unique_parts_count: buyableData.de_unique_parts_count ?? null
    },
    before_after_delta: {
      active_offers_total: { before: baseline.active_offers_total ?? null, after: buyableData.active_offers_total ?? null, delta: (buyableData.active_offers_total ?? 0) - (baseline.active_offers_total ?? 0) },
      amazon_active_offers: { before: baseline.amazon_active_offers_count ?? null, after: buyableData.amazon_active_offers_count ?? null, delta: (buyableData.amazon_active_offers_count ?? 0) - (baseline.amazon_active_offers_count ?? 0) },
      ebay_active_offers: { before: baseline.ebay_active_offers_count ?? null, after: buyableData.ebay_active_offers_count ?? null, delta: (buyableData.ebay_active_offers_count ?? 0) - (baseline.ebay_active_offers_count ?? 0) },
      unique_buyable_parts: { before: beforeParts.size, after: afterParts.size, delta: afterParts.size - beforeParts.size },
      nl_unique_parts: { before: baseline.nl_unique_parts_count ?? null, after: buyableData.nl_unique_parts_count ?? null, delta: (buyableData.nl_unique_parts_count ?? 0) - (baseline.nl_unique_parts_count ?? 0) },
      de_unique_parts: { before: baseline.de_unique_parts_count ?? null, after: buyableData.de_unique_parts_count ?? null, delta: (buyableData.de_unique_parts_count ?? 0) - (baseline.de_unique_parts_count ?? 0) },
      both_markets_parts: { before: baseline.both_markets_parts_count ?? null, after: buyableData.both_markets_parts_count ?? null },
      nl_only_parts: { before: baseline.nl_only_parts_count ?? null, after: buyableData.nl_only_parts_count ?? null },
      de_only_parts: { before: baseline.de_only_parts_count ?? null, after: buyableData.de_only_parts_count ?? null },
      gsc_top500_without_buy_link: { before: gscMissingBefore, after: gscMissingAfter, delta: gscMissingAfter - gscMissingBefore },
      indexable_seo_parts: { before: baselineCoverage.indexable_seo_parts ?? null, after: coverageData.indexable_seo_parts ?? null }
    },
    reference_gsc: { before_snapshot: gscMissingBefore, after_snapshot: gscMissingAfter },
    sitemap_read_only: {
      nl: { status: nlSitemap.status, unique_parts: nlParts.size }, de: { status: deSitemap.status, unique_parts: deParts.size }
    },
    baseline_preservation: { baseline_buyable_parts: beforeParts.size, preserved: beforeParts.size - missingBaselineParts.length, missing: missingBaselineParts.length },
    imported_offers: {
      imported_rows: importedRows.length,
      archive_active_before: archiveBeforeSummary.active_offers ?? receipt.archive?.active_before ?? receipt.archive_before_import?.active ?? null,
      receipts_read: receiptFileNames,
      archive_active_after: archiveOffers.length,
      tracking_checks_passed: trackingChecks.filter((r) => r.passed).length,
      tracking_checks_failed: trackingChecks.filter((r) => !r.passed).length,
      no_confirmed_delivery_market: noDelivery.length
    },
    tracking_checks: trackingChecks,
    page_check_summary: summary,
    page_checks: pageChecks,
    gsc_proven_replacement_check: gscReplacementCheck,
    gsc_parts_newly_buyable: gscNewlyBuyable,
    amazon_continuous: amazonStatus
  };
  writeJson('production_verification.json', output);
  console.log(JSON.stringify({
    out: 'output/phase139/production_verification.json',
    overall_passed: output.overall_passed,
    failures: failures.slice(0, 30),
    commit: output.productie.commit,
    delta: output.before_after_delta,
    sitemap_read_only: output.sitemap_read_only,
    baseline_preservation: output.baseline_preservation,
    imported_offers: output.imported_offers,
    page_check_summary: summary,
    gsc_proven_replacement_check: gscReplacementCheck,
    gsc_parts_newly_buyable: gscNewlyBuyable,
    amazon_continuous: amazonStatus
  }, null, 2));
  if (!output.overall_passed) process.exit(1);
}
main().catch((error) => { console.error(error); process.exit(1); });
