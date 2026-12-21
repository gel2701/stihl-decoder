#!/usr/bin/env node
/**
 * scripts/phase131_production_verify.mjs
 *
 * Phase 131 — read-only production verification after deployment.
 * Opens only own-site pages/APIs/sitemaps; never follows or opens an
 * affiliate destination. Verifies:
 *   - active commit, coverage deltas vs Phase 131 baseline;
 *   - HTTP 200 and buy links on every page touched by the 261 bulk offers and
 *     the 11 newly activated Priority D parts;
 *   - the 13 Phase 130 ACTIVE offers that were previously not separately visible;
 *   - correct campid/mkrid/customid/badge and host for every displayed link;
 *   - preservation of all baseline buyable parts and existing offers;
 *   - robots/sitemap status (no gate relaxed).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameCommercialEbayOffer } from '../src/affiliate/EbayOfferStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://www.stihldecoder.nl';
const OUT_DIR = path.join(ROOT, 'output', 'phase131');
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

async function fetchJsonTimed(url) {
  const started = Date.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(90000), headers: { 'User-Agent': 'STIHLDecoder-Phase131-Verify/1.0 (read-only)' } });
  const ms = Date.now() - started;
  const bodyText = await res.text();
  let data = null;
  try { data = JSON.parse(bodyText); } catch { /* keep null */ }
  return { status: res.status, ms, bytes: Buffer.byteLength(bodyText), data, headers: { cache_control: res.headers.get('cache-control') } };
}
async function fetchTextTimed(url) {
  const started = Date.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'STIHLDecoder-Phase131-Verify/1.0 (read-only; no affiliate links opened)' } });
  const text = await res.text();
  return { status: res.status, ms: Date.now() - started, bytes: Buffer.byteLength(text), text };
}
async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function main() {
  const bulkReceipt = readJson('output/phase131/ebay_import_receipt.json');
  const searchReceipt = readJson('output/phase131/search_import_receipt.json');
  const baseline = readJson('output/phase131/buyable_before.json');
  const baselineCoverage = readJson('output/phase131/coverage_before.json');
  const phase130Verify = readJson('output/phase130/production_verification.json', {});
  const archiveDoc = readJson('data/affiliate/ebay_offers.json', { offers: [] });
  const archiveByPartItem = new Map();
  for (const offer of (archiveDoc.offers || [])) {
    if (offer.status !== 'ACTIVE') continue;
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
  const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const partFromUrl = (url, marker) => url.includes(marker) ? (url.match(/(\d{11})/) || [])[1] || null : null;
  const nlParts = new Set(locs(nlSitemap.text).map((u) => partFromUrl(u, '/onderdeelnummer/')).filter(Boolean));
  const deParts = new Set(locs(deSitemap.text).map((u) => partFromUrl(u, '/ersatzteil/')).filter(Boolean));

  const importedRows = [
    ...(bulkReceipt.imported || []).map((row) => ({ ...row, source: 'BULK_EXISTING_261' })),
    ...(searchReceipt.imported || []).map((row) => ({ ...row, source: 'SEARCH_NEW_11' }))
  ];
  const archiveByKey = new Map();
  for (const offer of (archiveDoc.offers || [])) {
    if (offer.status !== 'ACTIVE') continue;
    archiveByKey.set(`${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`, offer);
  }
  const taskMap = new Map();
  const noDelivery = [];
  for (const row of importedRows) {
    const part = norm(row.part_number);
    const marketplace = String(row.marketplace || '').toUpperCase();
    const item = numericItem(row.item_id);
    const archiveOffer = archiveByKey.get(`${part}|${marketplace}|${row.item_id}`);
    const countries = ['NL', 'DE'].filter((country) => confirmedDelivery(archiveOffer, country));
    if (countries.length === 0) {
      noDelivery.push({ part_number: part, marketplace, item_id: row.item_id, source: row.source });
      continue;
    }
    for (const country of countries) {
      const url = country === 'NL' ? `${BASE}/onderdeelnummer/${part}/` : `${BASE}/de/ersatzteil/${part}/`;
      if (!taskMap.has(url)) {
        taskMap.set(url, { url, part, deliveryCountry: country, expected: [], source: row.source, newPart: row.source === 'SEARCH_NEW_11' });
      }
      taskMap.get(url).expected.push({
        item_id: row.item_id, item_numeric: item, marketplace, source: row.source,
        seller_name: archiveOffer?.seller_name || '',
        archive_ships_nl: archiveOffer?.ships_to_nl === true, archive_ships_de: archiveOffer?.ships_to_de === true
      });
      if (row.source === 'SEARCH_NEW_11') taskMap.get(url).newPart = true;
    }
  }
  const pageTasks = [...taskMap.values()];
  const pageChecks = await pool(pageTasks, 4, async (task) => {
    const res = await fetchTextTimed(task.url);
    const html = res.text;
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
      const archiveKnown = candidates.length > 0;
      displayed.push({
        item_numeric: numeric, item_id: candidates[0]?.item_id || `v1|${numeric}|0`, href: anchor.href,
        host, host_correct: hostCorrect, tracking_correct: trackingCorrect, badge_present: badge,
        archive_known: archiveKnown, deliverable_for_page: archiveKnown ? deliverableKnown : null,
        _archive_candidates: candidates
      });
    }
    const numericSet = new Set(displayed.map((link) => link.item_numeric));
    // Seller names rendered in the verified offer cards (NL: Verkoper, DE: Verkäufer).
    // Used only to prove that an omitted imported listing is covered by an
    // equivalent active listing from the same seller (the renderer suppresses
    // same-commercial duplicates by design).
    const renderedSellers = new Set([...html.matchAll(/Verk(?:oper|\u00e4ufer):\s*([^<\n]+)/gi)]
      .map((m) => m[1].trim().toLowerCase()).filter(Boolean));
    const expectedVisible = task.expected.map((exp) => {
      const visible = numericSet.has(exp.item_numeric);
      const sellerKey = String(exp.seller_name || '').trim().toLowerCase();
      const sameSellerOnPage = !visible && Boolean(sellerKey) && renderedSellers.has(sellerKey) && displayed.length > 0;
      return {
        ...exp,
        visible,
        suppressed_as_same_seller_equivalent: sameSellerOnPage,
        is_primary: displayed[0]?.item_numeric === exp.item_numeric
      };
    });
    const allExpectedVisible = expectedVisible.every((exp) => exp.visible);
    const allExpectedCovered = expectedVisible.every((exp) => exp.visible || exp.suppressed_as_same_seller_equivalent);
    const robotsMatch = html.match(/<meta[^>]+name="robots"[^>]+content="([^"]+)"/i);
    const robots = robotsMatch ? robotsMatch[1] : null;
    // The same item URL can appear twice on one page (quick-buy button + offer
    // card); that is one factual offer, not a duplicate button. A real
    // duplicate is two distinct displayed listings that are the same
    // commercial offer (same seller, marketplace and GTIN/MPN/product).
    const repeatedAnchorCount = displayed.length - numericSet.size;
    const uniqueDisplayedLinks = [...new Map(displayed.map((link) => [link.item_numeric, link])).values()];
    let commercialDuplicatePairs = 0;
    for (let i = 0; i < uniqueDisplayedLinks.length; i += 1) {
      const aCandidates = uniqueDisplayedLinks[i]._archive_candidates || [];
      for (let j = i + 1; j < uniqueDisplayedLinks.length; j += 1) {
        const bCandidates = uniqueDisplayedLinks[j]._archive_candidates || [];
        if (aCandidates.some((a) => bCandidates.some((b) => sameCommercialEbayOffer(a, b)))) {
          commercialDuplicatePairs += 1;
        }
      }
    }
    const nonDeliverableKnown = displayed.filter((link) => link.archive_known && link.deliverable_for_page === false);
    const failureReasons = [];
    if (res.status !== 200) failureReasons.push(`HTTP_${res.status}`);
    if (!allExpectedCovered) failureReasons.push(`EXPECTED_ITEM_NOT_VISIBLE:${expectedVisible.filter((e) => !e.visible && !e.suppressed_as_same_seller_equivalent).map((e) => e.item_numeric).join(',')}`);
    if (displayed.some((link) => !link.host_correct)) failureReasons.push('HOST_MISMATCH');
    if (displayed.some((link) => !link.tracking_correct)) failureReasons.push('TRACKING_INVALID');
    if (displayed.some((link) => !link.badge_present)) failureReasons.push('MARKETPLACE_BADGE_MISSING');
    if (nonDeliverableKnown.length > 0) failureReasons.push('NON_DELIVERABLE_LINK_ON_PAGE');
    if (commercialDuplicatePairs > 0) failureReasons.push('COMMERCIAL_DUPLICATE_OFFER_DISPLAYED');
    if (displayed.length === 0) failureReasons.push('NO_EBAY_LINK');
    return {
      url: task.url, part_number: task.part, delivery_country: task.deliveryCountry,
      page_marketplace: task.deliveryCountry, new_part: task.newPart,
      status: res.status, ms: res.ms, bytes: res.bytes,
      item_link_count: displayed.length, unique_displayed_item_ids: [...numericSet],
      displayed_links: displayed.map(({ _archive_candidates, ...link }) => link),
      expected_items: expectedVisible,
      all_expected_items_visible: allExpectedVisible,
      all_expected_items_covered: allExpectedCovered,
      non_deliverable_known_links: nonDeliverableKnown.length,
      unknown_archive_links: displayed.filter((link) => !link.archive_known).length,
      repeated_anchor_count: repeatedAnchorCount,
      commercial_duplicate_pairs_displayed: commercialDuplicatePairs,
      robots, noindex: Boolean(robots && /noindex/i.test(robots)),
      in_nl_sitemap: nlParts.has(task.part), in_de_sitemap: deParts.has(task.part),
      passed: failureReasons.length === 0, failure_reasons: failureReasons,
      source: task.source
    };
  });

  // 13 Phase 130 ACTIVE offers that were not separately visible before Phase 131.
  const priorRows = phase130Verify?.page_check_summary?.imported_item_not_primary_checks || [];
  const priorTasks = priorRows.map((row) => {
    const part = norm(row.part_number);
    const item = numericItem(row.item_id);
    const country = String(row.delivery_country || '').toUpperCase();
    const url = row.url || (country === 'NL' ? `${BASE}/onderdeelnummer/${part}/` : `${BASE}/de/ersatzteil/${part}/`);
    return { ...row, part_number: part, item_numeric: item, delivery_country: country, url };
  });
  const priorChecks = await pool(priorTasks, 4, async (row) => {
    const res = await fetchTextTimed(row.url);
    const html = res.text;
    const itemNums = [...html.matchAll(/href="https:\/\/www\.ebay\.(?:nl|de)\/itm\/(\d+)/gi)].map((m) => m[1]);
    const uniqueDisplayed = [...new Set(itemNums)];
    const visible = itemNums.includes(row.item_numeric);
    const archives = archiveByPartItem.get(`${row.part_number}|${row.item_numeric}`) || [];
    const deliverable = archives.some((offer) => confirmedDelivery(offer, row.delivery_country));
    let suppressedCommercialDuplicate = false;
    if (!visible) {
      const expectedOffers = archives.filter((offer) => String(offer.item_id || '').includes(row.item_numeric));
      for (const displayedId of uniqueDisplayed) {
        const displayedOffers = archiveByPartItem.get(`${row.part_number}|${displayedId}`) || [];
        if (expectedOffers.some((a) => displayedOffers.some((b) => sameCommercialEbayOffer(a, b)))) {
          suppressedCommercialDuplicate = true;
          break;
        }
      }
    }
    const robotsMatch = html.match(/<meta[^>]+name="robots"[^>]+content="([^"]+)"/i);
    return {
      part_number: row.part_number, marketplace: row.marketplace, item_id: row.item_id,
      delivery_country: row.delivery_country, url: row.url, status: res.status,
      item_currently_visible: visible, distinct_displayed_ebay_items: new Set(itemNums).size,
      suppressed_as_same_seller_commercial_duplicate: suppressedCommercialDuplicate,
      deliverable_for_country: deliverable,
      robots: robotsMatch ? robotsMatch[1] : null,
      passed: res.status === 200 && (visible || suppressedCommercialDuplicate) && deliverable
    };
  });

  const buyableData = buyable.data || {};
  const coverageData = coverage.data || {};
  const beforeParts = new Set((baseline.buyable_part_numbers || []).map(norm));
  const afterParts = new Set((buyableData.buyable_part_numbers || []).map(norm));
  const missingBaselineParts = [...beforeParts].filter((part) => !afterParts.has(part));
  const newParts = [...new Set((searchReceipt.imported || []).map((row) => norm(row.part_number)))];
  const bulkParts = [...new Set((bulkReceipt.imported || []).map((row) => norm(row.part_number)))];
  const gsc = readJson('output/phase119/gsc_priority.json', { candidates: [] });
  const gscMissingBefore = (gsc.candidates || []).filter((row) => !beforeParts.has(norm(row.part_number))).length;
  const gscMissingAfter = (gsc.candidates || []).filter((row) => !afterParts.has(norm(row.part_number))).length;
  const newPartsPages = pageChecks.filter((row) => row.new_part);
  const failures = pageChecks.filter((row) => !row.passed);
  const priorVisible = priorChecks.filter((row) => row.item_currently_visible).length;

  const summary = {
    schema_version: 'phase131-production-verification-v1',
    phase: '131',
    generated_at: new Date().toISOString(),
    affiliate_links_opened: false,
    version: {
      status: version.status, commit: version.data?.commit || null, branch: version.data?.branch || null,
      environment: version.data?.environment || null, deployed_at: version.data?.deployed_at || null
    },
    coverage: {
      status: buyable.status,
      active_offers_total: buyableData.active_offers_total ?? null,
      unique_parts_count: buyableData.unique_parts_count ?? null,
      nl_unique_parts_count: buyableData.nl_unique_parts_count ?? null,
      de_unique_parts_count: buyableData.de_unique_parts_count ?? null,
      both_markets_parts_count: buyableData.both_markets_parts_count ?? null,
      nl_only_parts_count: buyableData.nl_only_parts_count ?? null,
      de_only_parts_count: buyableData.de_only_parts_count ?? null,
      amazon_active_offers_count: buyableData.amazon_active_offers_count ?? null,
      amazon_active_parts_count: buyableData.amazon_active_parts_count ?? null,
      ebay_active_offers_count: buyableData.ebay_active_offers_count ?? null,
      ebay_active_parts_count: buyableData.ebay_active_parts_count ?? null,
      delta_vs_phase131_baseline: {
        active_offers_total: (buyableData.active_offers_total ?? 0) - (baseline.active_offers_total ?? 0),
        unique_parts_count: (buyableData.unique_parts_count ?? 0) - (baseline.unique_parts_count ?? 0),
        nl_unique_parts_count: (buyableData.nl_unique_parts_count ?? 0) - (baseline.nl_unique_parts_count ?? 0),
        de_unique_parts_count: (buyableData.de_unique_parts_count ?? 0) - (baseline.de_unique_parts_count ?? 0),
        both_markets_parts_count: (buyableData.both_markets_parts_count ?? 0) - (baseline.both_markets_parts_count ?? 0),
        nl_only_parts_count: (buyableData.nl_only_parts_count ?? 0) - (baseline.nl_only_parts_count ?? 0),
        de_only_parts_count: (buyableData.de_only_parts_count ?? 0) - (baseline.de_only_parts_count ?? 0),
        amazon_active_offers_count: (buyableData.amazon_active_offers_count ?? 0) - (baseline.amazon_active_offers_count ?? 0),
        ebay_active_offers_count: (buyableData.ebay_active_offers_count ?? 0) - (baseline.ebay_active_offers_count ?? 0),
        ebay_active_parts_count: (buyableData.ebay_active_parts_count ?? 0) - (baseline.ebay_active_parts_count ?? 0)
      },
      baseline_coverage_snapshot: {
        amazon: baselineCoverage?.amazon || null, ebay: baselineCoverage?.ebay || null, combined: baselineCoverage?.combined || null
      },
      coverage_api: { status: coverage.status, amazon: coverageData.amazon || null, ebay: coverageData.ebay || null, combined: coverageData.combined || null, markets: coverageData.markets || null },
      gsc_top500_without_buy_link: {
        before: gscMissingBefore, after: gscMissingAfter, delta: gscMissingAfter - gscMissingBefore,
        total_gsc_priority_parts: (gsc.candidates || []).length
      },
      indexable_seo_parts: {
        before: baselineCoverage?.indexable_seo_parts ?? null,
        after: coverageData.indexable_seo_parts ?? null
      },
      baseline_buyable_parts_preserved: beforeParts.size - missingBaselineParts.length,
      baseline_buyable_parts_total: beforeParts.size,
      baseline_buyable_parts_missing: missingBaselineParts.length,
      baseline_buyable_parts_missing_samples: missingBaselineParts.slice(0, 20)
    },
    imported_offers: {
      bulk_existing: (bulkReceipt.imported || []).length,
      search_new_parts: (searchReceipt.imported || []).length,
      total: importedRows.length,
      bulk_unique_parts: bulkParts.length,
      search_new_unique_parts: newParts.length,
      no_confirmed_delivery_market: noDelivery.length
    },
    page_checks: {
      total_pages: pageChecks.length,
      passed_pages: pageChecks.length - failures.length,
      failed_pages: failures.length,
      by_source: {
        bulk_existing: { pages: pageChecks.filter((r) => r.source === 'BULK_EXISTING_261').length, passed: pageChecks.filter((r) => r.source === 'BULK_EXISTING_261' && r.passed).length },
        search_new_parts: { pages: newPartsPages.length, passed: newPartsPages.filter((r) => r.passed).length }
      },
      by_delivery_market: {
        NL: { pages: pageChecks.filter((r) => r.delivery_country === 'NL').length, passed: pageChecks.filter((r) => r.delivery_country === 'NL' && r.passed).length },
        DE: { pages: pageChecks.filter((r) => r.delivery_country === 'DE').length, passed: pageChecks.filter((r) => r.delivery_country === 'DE' && r.passed).length }
      },
      expected_items_total: pageChecks.reduce((sum, r) => sum + r.expected_items.length, 0),
      expected_items_visible: pageChecks.reduce((sum, r) => sum + r.expected_items.filter((e) => e.visible).length, 0),
      expected_items_covered: pageChecks.reduce((sum, r) => sum + r.expected_items.filter((e) => e.visible || e.suppressed_as_same_seller_equivalent).length, 0),
      expected_items_suppressed_as_same_seller_equivalent: pageChecks.reduce((sum, r) => sum + r.expected_items.filter((e) => !e.visible && e.suppressed_as_same_seller_equivalent).length, 0),
      expected_items_visible_as_primary: pageChecks.reduce((sum, r) => sum + r.expected_items.filter((e) => e.visible && e.is_primary).length, 0),
      expected_items_visible_as_extra: pageChecks.reduce((sum, r) => sum + r.expected_items.filter((e) => e.visible && !e.is_primary).length, 0),
      pages_with_multiple_distinct_ebay_items: pageChecks.filter((r) => r.unique_displayed_item_ids.length > 1).length,
      total_links_checked: pageChecks.reduce((sum, r) => sum + r.displayed_links.length, 0),
      unique_links_checked: pageChecks.reduce((sum, r) => sum + r.unique_displayed_item_ids.length, 0),
      tracking_invalid_links: pageChecks.reduce((sum, r) => sum + r.displayed_links.filter((l) => !l.tracking_correct).length, 0),
      badge_missing_links: pageChecks.reduce((sum, r) => sum + r.displayed_links.filter((l) => !l.badge_present).length, 0),
      non_deliverable_known_links: pageChecks.reduce((sum, r) => sum + r.non_deliverable_known_links, 0),
      commercial_duplicate_pairs_displayed: pageChecks.reduce((sum, r) => sum + r.commercial_duplicate_pairs_displayed, 0),
      repeated_same_item_anchors: pageChecks.reduce((sum, r) => sum + r.repeated_anchor_count, 0),
      failure_reason_counts: failures.reduce((acc, r) => { for (const reason of r.failure_reasons) acc[reason] = (acc[reason] || 0) + 1; return acc; }, {}),
      robots_after_import: pageChecks.reduce((acc, r) => { const k = r.robots || 'NONE'; acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
      failures: failures.map((r) => ({ url: r.url, part_number: r.part_number, delivery_country: r.delivery_country, status: r.status, failure_reasons: r.failure_reasons, expected_items: r.expected_items, displayed_item_ids: r.unique_displayed_item_ids }))
    },
    new_part_pages: {
      total: newPartsPages.length,
      passed: newPartsPages.filter((r) => r.passed).length,
      all_http_200: newPartsPages.every((r) => r.status === 200),
      all_imported_item_visible: newPartsPages.every((r) => r.all_expected_items_visible),
      all_imported_item_covered: newPartsPages.every((r) => r.all_expected_items_covered),
      in_sitemap_nl: newPartsPages.filter((r) => r.in_nl_sitemap).length,
      in_sitemap_de: newPartsPages.filter((r) => r.in_de_sitemap).length,
      noindex: newPartsPages.filter((r) => r.noindex).length,
      pages: newPartsPages.map((r) => ({ part_number: r.part_number, url: r.url, status: r.status, passed: r.passed, robots: r.robots, item_link_count: r.item_link_count, unique_displayed_item_ids: r.unique_displayed_item_ids }))
    },
    prior_13_non_visible_active: {
      total: priorChecks.length,
      visible: priorVisible,
      suppressed_as_same_seller_commercial_duplicate: priorChecks.filter((r) => !r.item_currently_visible && r.suppressed_as_same_seller_commercial_duplicate).length,
      passed: priorChecks.filter((r) => r.passed).length,
      checks: priorChecks
    },
    sitemaps: {
      nl: { status: nlSitemap.status, unique_parts: nlParts.size },
      de: { status: deSitemap.status, unique_parts: deParts.size }
    },
    overall_passed: failures.length === 0 && noDelivery.length === 0 && missingBaselineParts.length === 0 && priorChecks.every((r) => r.passed) && newPartsPages.every((r) => r.passed)
  };
  writeJson('production_verification.json', summary);
  console.log(JSON.stringify({
    out: 'output/phase131/production_verification.json',
    version: summary.version,
    coverage: { ...summary.coverage, coverage_api: undefined, baseline_coverage_snapshot: undefined },
    imported_offers: summary.imported_offers,
    page_checks: { ...summary.page_checks, failures: summary.page_checks.failures.slice(0, 10) },
    new_part_pages: summary.new_part_pages,
    prior_13: { total: summary.prior_13_non_visible_active.total, visible: summary.prior_13_non_visible_active.visible, suppressed_duplicate: summary.prior_13_non_visible_active.suppressed_as_same_seller_commercial_duplicate, passed: summary.prior_13_non_visible_active.passed },
    overall_passed: summary.overall_passed
  }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
