#!/usr/bin/env node
/**
 * scripts/phase130_production_verify.mjs
 *
 * Read-only production verification after the Phase 130 deployment.
 * Opens only own-site pages/APIs; never follows or opens affiliate links.
 * Writes evidence JSON files under output/phase130/.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://www.stihldecoder.nl';
const OUT_DIR = path.join(ROOT, 'output', 'phase130');

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const writeJson = (name, value) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

async function fetchJsonTimed(url) {
  const started = Date.now();
  const res = await fetch(url, {
    signal: AbortSignal.timeout(90000),
    headers: { 'User-Agent': 'STIHLDecoder-Phase130-Verify/1.0 (read-only)' }
  });
  const ms = Date.now() - started;
  const bodyText = await res.text();
  let data = null;
  try { data = JSON.parse(bodyText); } catch { /* keep null */ }
  return { status: res.status, ms, bytes: Buffer.byteLength(bodyText), data, headers: { cache_control: res.headers.get('cache-control') } };
}

async function main() {
  const receipt = readJson('output/phase130/ebay_import_receipt.json');
  const baseline = readJson('output/phase130/buyable_before.json');
  const beforeSummary = readJson('output/phase130/analytics_summary_before.json');

  const version = await fetchJsonTimed(`${BASE}/api/version`);
  const buyable = await fetchJsonTimed(`${BASE}/api/database-monitor/buyable-parts.json`);
  const coverage = await fetchJsonTimed(`${BASE}/api/database-monitor/coverage.json`);
  const analyticsCold = await fetchJsonTimed(`${BASE}/api/database-monitor/analytics-summary.json`);
  const analyticsWarm = await fetchJsonTimed(`${BASE}/api/database-monitor/analytics-summary.json`);

  writeJson('buyable_after.json', buyable.data);
  writeJson('coverage_after.json', coverage.data);
  writeJson('analytics_summary_after.json', analyticsCold.data);

  const imported = Array.isArray(receipt.imported) ? receipt.imported : [];
  const archiveDoc = readJson('data/affiliate/ebay_offers.json');
  const archiveOffers = Array.isArray(archiveDoc.offers) ? archiveDoc.offers : [];
  const archiveByKey = new Map();
  const archiveByPartItem = new Map();
  for (const offer of archiveOffers) {
    if (offer.status !== 'ACTIVE') continue;
    const part = norm(offer.part_number);
    const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
    const itemId = String(offer.item_id || '').split('|')[1] || '';
    if (!part || !itemId) continue;
    archiveByKey.set(`${part}|${marketplace}|${offer.item_id}`, offer);
    const partItemKey = `${part}|${itemId}`;
    if (!archiveByPartItem.has(partItemKey)) archiveByPartItem.set(partItemKey, []);
    archiveByPartItem.get(partItemKey).push(offer);
  }
  // The canonical archive fields are authoritative: a delivery market is only
  // confirmed when ships_to_nl / ships_to_de is true. A stale cross-market
  // shorthand (for example a DE shipping_status on an NL-only offer whose
  // evidence destinations are ["NL"]) must not create a page check for a
  // market that the page correctly hides.
  const confirmedDelivery = (offer, country) => {
    if (!offer) return false;
    return country === 'NL' ? offer.ships_to_nl === true : offer.ships_to_de === true;
  };
  const expectedForOffer = (offer) => {
    const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
    return marketplace === 'EBAY_NL'
      ? { host: 'ebay.nl', mkrid: '1346-53482-19255-0', badge: 'ebay.nl', marketplace }
      : { host: 'ebay.de', mkrid: '707-53477-19255-0', badge: 'ebay.de', marketplace };
  };
  const pageChecks = [];
  for (const row of imported) {
    const part = norm(row.part_number);
    const marketplace = String(row.marketplace || '').toUpperCase();
    const itemId = String(row.item_id || '').split('|')[1] || '';
    const importedArchiveOffer = archiveByKey.get(`${part}|${marketplace}|${row.item_id}`);
    // A valid offer is only expected on the page(s) for its CONFIRMED delivery
    // market(s). A cross-border eBay.de offer that ships to NL but not DE is
    // deliberately hidden from the DE page (no shipping proof) and shown on the
    // NL page; checking the DE page would be a false failure.
    const deliveryCountries = ['NL', 'DE'].filter((country) => confirmedDelivery(importedArchiveOffer, country));
    if (deliveryCountries.length === 0) {
      pageChecks.push({
        part_number: part, marketplace, item_id: row.item_id, delivery_country: null, url: null,
        status: 0, passed: false, failure_reason: 'NO_CONFIRMED_DELIVERY_MARKET'
      });
      continue;
    }
    for (const deliveryCountry of deliveryCountries) {
      const pathname = deliveryCountry === 'NL' ? `/onderdeelnummer/${part}/` : `/de/ersatzteil/${part}/`;
      const url = `${BASE}${pathname}`;
      const started = Date.now();
      const res = await fetch(url, {
        signal: AbortSignal.timeout(30000),
        headers: { 'User-Agent': 'STIHLDecoder-Phase130-Verify/1.0 (read-only; no affiliate links opened)' }
      });
      const html = await res.text();
      const anchorTags = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/gi)].map((m) => ({ href: m[1].replace(/&amp;/g, '&'), tag: m[0] }));
      const ebayHrefs = anchorTags.map((anchor) => anchor.href).filter((href) => /https:\/\/www\.ebay\.(?:nl|de)\/itm\//i.test(href));
      const displayed = [];
      for (const href of ebayHrefs) {
        const itemMatch = href.match(/\/itm\/(\d+)/);
        if (!itemMatch) continue;
        const candidates = archiveByPartItem.get(`${part}|${itemMatch[1]}`) || [];
        if (candidates.length === 0) continue;
        const hostPatternFor = (candidate) => new RegExp(`^https://(?:www\\.)?${expectedForOffer(candidate).host.replace('.', '\\.')}/`, 'i');
        // The same item can exist as both an ebay.nl and an ebay.de archive
        // offer. Match the displayed link to the archive record whose host and
        // confirmed delivery market fit the rendered page.
        const offer = candidates.find((candidate) => confirmedDelivery(candidate, deliveryCountry) && hostPatternFor(candidate).test(href))
          || candidates.find((candidate) => confirmedDelivery(candidate, deliveryCountry))
          || candidates[0];
        const expected = expectedForOffer(offer);
        const hostPattern = hostPatternFor(offer);
        const hostCorrect = hostPattern.test(href);
        const trackingCorrect = hostCorrect
          && href.includes('campid=5339245312')
          && href.includes(`mkrid=${expected.mkrid}`)
          && /[?&]customid=sd_eb_/.test(href);
        displayed.push({
          href,
          tag: anchorTags.find((anchor) => anchor.href === href)?.tag || '',
          item_id: offer.item_id,
          marketplace: expected.marketplace,
          badge: expected.badge,
          mkrid: expected.mkrid,
          deliverable: confirmedDelivery(offer, deliveryCountry),
          host_correct: hostCorrect,
          tracking_correct: trackingCorrect
        });
      }
      const deliverableLinks = displayed.filter((link) => link.deliverable);
      const nonDeliverableLinks = displayed.filter((link) => !link.deliverable);
      const badgePresent = (link) => html.includes(`data-cta-marketplace="${link.badge}"`)
        || (link.tag.includes('data-marketplace=') && link.tag.includes(`"${link.badge}"`));
      const importedVisible = deliverableLinks.some((link) => String(link.item_id).split('|')[1] === itemId);
      const robotsMatch = html.match(/<meta[^>]+name="robots"[^>]+content="([^"]+)"/i);
      const robots = robotsMatch ? robotsMatch[1] : null;
      const passed = res.status === 200
        && deliverableLinks.length > 0
        && nonDeliverableLinks.length === 0
        && deliverableLinks.every((link) => link.tracking_correct)
        && deliverableLinks.every((link) => badgePresent(link));
      pageChecks.push({
        part_number: part,
        marketplace,
        item_id: row.item_id,
        delivery_country: deliveryCountry,
        page_marketplace: deliveryCountry === 'NL' ? 'NL' : 'DE',
        url,
        status: res.status,
        ms: Date.now() - started,
        bytes: Buffer.byteLength(html),
        item_link_present: deliverableLinks.length > 0,
        imported_item_visible: importedVisible,
        item_link_count: deliverableLinks.length,
        displayed_offer_item_ids: [...new Set(deliverableLinks.map((link) => link.item_id))],
        non_deliverable_link_count: nonDeliverableLinks.length,
        item_link_host_correct: deliverableLinks.length > 0 && deliverableLinks.every((link) => link.host_correct),
        campid_present: deliverableLinks.length > 0 && deliverableLinks.every((link) => link.href.includes('campid=5339245312')),
        mkrid_correct: deliverableLinks.length > 0 && deliverableLinks.every((link) => link.href.includes(`mkrid=${link.mkrid}`)),
        customid_present: deliverableLinks.length > 0 && deliverableLinks.every((link) => /[?&]customid=sd_eb_/.test(link.href)),
        marketplace_badge_present: deliverableLinks.length > 0 && deliverableLinks.every((link) => badgePresent(link)),
        robots,
        noindex: Boolean(robots && /noindex/i.test(robots)),
        passed
      });
    }
  }

  const buyableData = buyable.data || {};
  const coverageData = coverage.data || {};
  const analytics = analyticsCold.data || {};
  const beforeAnalytics = beforeSummary || {};
  const newParts = imported.map((row) => norm(row.part_number));
  const buyableSet = new Set((buyableData.buyable_part_numbers || []).map(norm));
  const newPartsBuyable = newParts.filter((part) => buyableSet.has(part));

  const summary = {
    schema_version: 'phase130-production-verification-v1',
    phase: '130',
    generated_at: new Date().toISOString(),
    affiliate_links_opened: false,
    version: {
      status: version.status,
      commit: version.data?.commit || null,
      branch: version.data?.branch || null,
      environment: version.data?.environment || null,
      deployed_at: version.data?.deployed_at || null,
      database: version.data?.database || null
    },
    coverage: {
      status: buyable.status,
      buyable_ms: buyable.ms,
      buyable_bytes: buyable.bytes,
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
      delta_vs_before: {
        active_offers_total: (buyableData.active_offers_total ?? 0) - (baseline.active_offers_total ?? 0),
        unique_parts_count: (buyableData.unique_parts_count ?? 0) - (baseline.unique_parts_count ?? 0),
        nl_unique_parts_count: (buyableData.nl_unique_parts_count ?? 0) - (baseline.nl_unique_parts_count ?? 0),
        de_unique_parts_count: (buyableData.de_unique_parts_count ?? 0) - (baseline.de_unique_parts_count ?? 0),
        both_markets_parts_count: (buyableData.both_markets_parts_count ?? 0) - (baseline.both_markets_parts_count ?? 0),
        nl_only_parts_count: (buyableData.nl_only_parts_count ?? 0) - (baseline.nl_only_parts_count ?? 0),
        de_only_parts_count: (buyableData.de_only_parts_count ?? 0) - (baseline.de_only_parts_count ?? 0),
        ebay_active_offers_count: (buyableData.ebay_active_offers_count ?? 0) - (baseline.ebay_active_offers_count ?? 0),
        amazon_active_offers_count: (buyableData.amazon_active_offers_count ?? 0) - (baseline.amazon_active_offers_count ?? 0)
      },
      newly_imported_parts_buyable: newPartsBuyable.length,
      newly_imported_parts_total: newParts.length,
      newly_imported_parts_missing: newParts.filter((part) => !buyableSet.has(part)),
      coverage_api: {
        status: coverage.status,
        ms: coverage.ms,
        amazon: coverageData.amazon || null,
        ebay: coverageData.ebay || null,
        combined: coverageData.combined || null,
        markets: coverageData.markets || null
      }
    },
    new_part_pages: pageChecks,
    new_part_pages_passed: pageChecks.filter((row) => row.passed).length,
    new_part_pages_total: pageChecks.length,
    page_check_summary: {
      by_delivery_market: {
        NL: pageChecks.filter((row) => row.delivery_country === 'NL').length,
        DE: pageChecks.filter((row) => row.delivery_country === 'DE').length
      },
      passed_by_delivery_market: {
        NL: pageChecks.filter((row) => row.passed && row.delivery_country === 'NL').length,
        DE: pageChecks.filter((row) => row.passed && row.delivery_country === 'DE').length
      },
      imported_item_visible_checks: pageChecks.filter((row) => row.passed && row.imported_item_visible).length,
      imported_item_not_primary_checks: pageChecks.filter((row) => row.passed && !row.imported_item_visible).map((row) => ({
        part_number: row.part_number, marketplace: row.marketplace, item_id: row.item_id,
        delivery_country: row.delivery_country, url: row.url, displayed_offer_item_ids: row.displayed_offer_item_ids
      })),
      unique_urls_checked: new Set(pageChecks.map((row) => row.url).filter(Boolean)).size,
      unique_urls_passed: new Set(pageChecks.filter((row) => row.passed).map((row) => row.url).filter(Boolean)).size,
      failure_reasons: pageChecks.filter((row) => !row.passed).reduce((acc, row) => {
        const reason = row.failure_reason || 'PAGE_LINK_OR_TRACKING_INVALID';
        acc[reason] = (acc[reason] || 0) + 1;
        return acc;
      }, {})
    },
    analytics: {
      cold: {
        status: analyticsCold.status,
        ms: analyticsCold.ms,
        bytes: analyticsCold.bytes,
        cache_control: analyticsCold.headers.cache_control,
        generated_at: analytics.generatedAt || null,
        telemetry_read: analytics.telemetry_read || null,
        totals: analytics.totals || null,
        model_rows: Array.isArray(analytics.by_model_ctr) ? analytics.by_model_ctr.length : null
      },
      warm: {
        status: analyticsWarm.status,
        ms: analyticsWarm.ms,
        bytes: analyticsWarm.bytes,
        telemetry_read: analyticsWarm.data?.telemetry_read || null,
        identical_data_except_generated_at: JSON.stringify({ ...(analytics || {}), generatedAt: null, telemetry_read: null })
          === JSON.stringify({ ...(analyticsWarm.data || {}), generatedAt: null, telemetry_read: null })
      },
      before_snapshot: {
        generated_at: beforeAnalytics.generatedAt || null,
        telemetry_read: beforeAnalytics.telemetry_read || null,
        totals: beforeAnalytics.totals || null,
        model_rows: Array.isArray(beforeAnalytics.by_model_ctr) ? beforeAnalytics.by_model_ctr.length : null
      },
      after_vs_before_totals: {
        total_events_delta: (analytics.totals?.total_events ?? 0) - (beforeAnalytics.totals?.total_events ?? 0),
        real_affiliate_clicks_delta: (analytics.totals?.real_affiliate_clicks ?? 0) - (beforeAnalytics.totals?.real_affiliate_clicks ?? 0),
        test_events_after: analytics.totals?.test_or_bot_events ?? null
      }
    }
  };
  writeJson('production_verification.json', summary);
  console.log(JSON.stringify({
    version: summary.version,
    coverage: summary.coverage,
    new_part_pages_passed: summary.new_part_pages_passed,
    new_part_pages_total: summary.new_part_pages_total,
    page_failures: pageChecks.filter((row) => !row.passed),
    analytics: summary.analytics
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
