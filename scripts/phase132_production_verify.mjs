#!/usr/bin/env node
/**
 * scripts/phase132_production_verify.mjs
 *
 * Phase 132 — read-only production verification after deployment.
 * Opens only own-site pages/APIs/sitemaps; never follows or opens an affiliate
 * destination. Checks the 14 recovered add-only offers, baseline preservation,
 * tracking/badge/delivery correctness and the unchanged SEO baseline.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameCommercialEbayOffer } from '../src/affiliate/EbayOfferStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://www.stihldecoder.nl';
const OUT_DIR = path.join(ROOT, 'output', 'phase132');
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
  const res = await fetch(url, { signal: AbortSignal.timeout(90000), headers: { 'User-Agent': 'STIHLDecoder-Phase132-Verify/1.0 (read-only)' } });
  const bodyText = await res.text();
  let data = null;
  try { data = JSON.parse(bodyText); } catch { /* keep null */ }
  return { status: res.status, ms: Date.now() - started, bytes: Buffer.byteLength(bodyText), data };
}
async function fetchTextTimed(url) {
  const started = Date.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'STIHLDecoder-Phase132-Verify/1.0 (read-only; no affiliate links opened)' } });
  const text = await res.text();
  return { status: res.status, ms: Date.now() - started, bytes: Buffer.byteLength(text), text };
}

async function main() {
  const receipt = readJson('output/phase132/offline_recovery_import_receipt.json', {});
  const baseline = readJson('output/phase132/buyable_before.json', {});
  const baselineCoverage = readJson('output/phase132/coverage_before.json', {});
  const archiveDoc = readJson('data/affiliate/ebay_offers.json', { offers: [] });
  const archiveOffers = (archiveDoc.offers || []).filter((offer) => offer.status === 'ACTIVE');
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
  const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const partFromUrl = (url, marker) => url.includes(marker) ? (url.match(/(\d{11})/) || [])[1] || null : null;
  const nlParts = new Set(locs(nlSitemap.text).map((u) => partFromUrl(u, '/onderdeelnummer/')).filter(Boolean));
  const deParts = new Set(locs(deSitemap.text).map((u) => partFromUrl(u, '/ersatzteil/')).filter(Boolean));

  const archiveByKey = new Map();
  for (const offer of archiveOffers) {
    archiveByKey.set(`${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`, offer);
  }
  const importedRows = receipt.imported || [];
  const taskMap = new Map();
  const noDelivery = [];
  for (const row of importedRows) {
    const part = norm(row.part_number);
    const marketplace = String(row.marketplace || '').toUpperCase();
    const item = numericItem(row.item_id);
    const archiveOffer = archiveByKey.get(`${part}|${marketplace}|${row.item_id}`);
    const countries = ['NL', 'DE'].filter((country) => confirmedDelivery(archiveOffer, country));
    if (countries.length === 0) {
      noDelivery.push({ part_number: part, marketplace, item_id: row.item_id });
      continue;
    }
    for (const country of countries) {
      const url = country === 'NL' ? `${BASE}/onderdeelnummer/${part}/` : `${BASE}/de/ersatzteil/${part}/`;
      if (!taskMap.has(url)) {
        taskMap.set(url, { url, part, deliveryCountry: country, expected: [], source: 'OFFLINE_RECOVERED_14' });
      }
      taskMap.get(url).expected.push({
        part_number: part, marketplace, item_id: row.item_id, item_numeric: item,
        seller_name: archiveOffer?.seller_name || row.seller_name || null,
        archive_item_id: archiveOffer?.item_id || row.item_id
      });
    }
  }
  const pageChecks = [];
  for (const task of [...taskMap.values()]) {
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
    const expectedVisible = task.expected.map((exp) => {
      const visible = numericSet.has(exp.item_numeric);
      const expectedOffers = archiveByPartItem.get(`${task.part}|${exp.item_numeric}`) || [];
      const sameSellerOnPage = !visible && Boolean(String(exp.seller_name || '').trim()) && renderedSellers.has(String(exp.seller_name || '').trim().toLowerCase()) && displayed.length > 0;
      let suppressedCommercialDuplicate = false;
      if (!visible) {
        for (const displayedId of numericSet) {
          const displayedOffers = archiveByPartItem.get(`${task.part}|${displayedId}`) || [];
          if (expectedOffers.some((a) => displayedOffers.some((b) => sameCommercialEbayOffer(a, b)))) { suppressedCommercialDuplicate = true; break; }
        }
      }
      return { ...exp, visible, suppressed_as_same_seller_equivalent: sameSellerOnPage, suppressed_as_commercial_duplicate: suppressedCommercialDuplicate, is_primary: displayed[0]?.item_numeric === exp.item_numeric };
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
    if (expectedVisible.some((e) => !e.visible && !e.suppressed_as_same_seller_equivalent && !e.suppressed_as_commercial_duplicate)) failureReasons.push('EXPECTED_ITEM_NOT_VISIBLE');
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
      expected_items: expectedVisible,
      all_expected_items_visible: expectedVisible.every((e) => e.visible),
      all_expected_items_covered: expectedVisible.every((e) => e.visible || e.suppressed_as_same_seller_equivalent || e.suppressed_as_commercial_duplicate),
      commercial_duplicate_pairs_displayed: commercialDuplicatePairs,
      robots: robotsMatch ? robotsMatch[1] : null,
      in_nl_sitemap: nlParts.has(task.part), in_de_sitemap: deParts.has(task.part),
      passed: failureReasons.length === 0, failure_reasons: failureReasons
    });
  }

  const buyableData = buyable.data || {};
  const coverageData = coverage.data || {};
  const beforeParts = new Set((baseline.buyable_part_numbers || []).map(norm));
  const afterParts = new Set((buyableData.buyable_part_numbers || []).map(norm));
  const missingBaselineParts = [...beforeParts].filter((part) => !afterParts.has(part));
  const gsc = readJson('output/phase119/gsc_priority.json', { candidates: [] });
  const gscMissingBefore = (gsc.candidates || []).filter((row) => !beforeParts.has(norm(row.part_number))).length;
  const gscMissingAfter = (gsc.candidates || []).filter((row) => !afterParts.has(norm(row.part_number))).length;
  const failures = pageChecks.filter((r) => !r.passed);
  const summary = {
    total_pages: pageChecks.length,
    passed_pages: pageChecks.length - failures.length,
    failed_pages: failures.length,
    expected_items_total: pageChecks.reduce((n, r) => n + r.expected_items.length, 0),
    expected_items_visible: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.visible).length, 0),
    expected_items_covered: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.visible || e.suppressed_as_same_seller_equivalent || e.suppressed_as_commercial_duplicate).length, 0),
    expected_items_visible_as_primary: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => e.visible && e.is_primary).length, 0),
    expected_items_suppressed: pageChecks.reduce((n, r) => n + r.expected_items.filter((e) => !e.visible).length, 0),
    pages_with_multiple_distinct_ebay_items: pageChecks.filter((r) => r.unique_displayed_item_ids.length > 1).length,
    total_ebay_anchors: pageChecks.reduce((n, r) => n + r.item_link_count, 0),
    wrong_host_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => !l.host_correct).length, 0),
    invalid_tracking_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => !l.tracking_correct).length, 0),
    missing_badge_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => !l.badge_present).length, 0),
    non_deliverable_links: pageChecks.reduce((n, r) => n + r.displayed_links.filter((l) => l.archive_known && l.deliverable_for_page === false).length, 0),
    commercial_duplicate_pairs_displayed: pageChecks.reduce((n, r) => n + r.commercial_duplicate_pairs_displayed, 0)
  };
  const output = {
    schema_version: 'phase132-production-verification-v1',
    phase: '132',
    verified_at: new Date().toISOString(),
    affiliate_links_opened: false,
    database_writes: 0,
    overall_passed: failures.length === 0 && missingBaselineParts.length === 0,
    productie: {
      version_status: version.status, commit: version.data?.commit || null, environment: version.data?.environment || null,
      deployed_at: version.data?.deployed_at || null, database_connected: version.data?.database?.connected ?? null, persistent: version.data?.database?.persistent ?? null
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
    sitemap_read_only: {
      nl: { status: nlSitemap.status, unique_parts: nlParts.size }, de: { status: deSitemap.status, unique_parts: deParts.size }
    },
    baseline_preservation: { baseline_buyable_parts: beforeParts.size, preserved: beforeParts.size - missingBaselineParts.length, missing: missingBaselineParts.length },
    recovered_offers: { imported: importedRows.length, no_confirmed_delivery_market: noDelivery.length, archive_active_before: receipt.archive?.active_before ?? null, archive_active_after: receipt.archive?.active_after ?? null },
    page_check_summary: summary,
    page_checks: pageChecks
  };
  writeJson('production_verification.json', output);
  console.log(JSON.stringify({
    out: 'output/phase132/production_verification.json',
    overall_passed: output.overall_passed,
    commit: output.productie.commit,
    delta: output.before_after_delta,
    sitemap_read_only: output.sitemap_read_only,
    baseline_preservation: output.baseline_preservation,
    recovered_offers: output.recovered_offers,
    page_check_summary: summary,
    failed: failures.map((f) => ({ part: f.part_number, url: f.url, reasons: f.failure_reasons, expected: f.expected_items, displayed: f.displayed_links.map((l) => l.item_numeric) }))
  }, null, 2));
}
main().catch((error) => { console.error(error); process.exit(1); });
