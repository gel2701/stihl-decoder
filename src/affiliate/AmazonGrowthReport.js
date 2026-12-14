/**
 * src/affiliate/AmazonGrowthReport.js
 *
 * Phase 114 — the daily growth view inside the protected operator area.
 *
 * Every number is measured from the persistent queue, the merged ACTIVE offer
 * set (committed registry + runtime overlay) and the same marketplace gate the
 * public pages use. Nothing here is estimated, and an older activation is never
 * presented as today's growth.
 */

import { AMAZON_QUEUE_STATUSES, loadAmazonQueue, utcDay } from './AmazonContinuousQueue.js';
import { activeOfferKey, collectAmazonActiveOfferSet, countActiveAmazonOffers } from './AmazonActiveOfferSet.js';
import { getAmazonContinuousQueuePath } from './AffiliateStoragePaths.js';
import { resolveRuntimeActiveAmazonOffers } from '../databaseMonitor.js';

const DISCOVERY_SOURCES = new Set(['SITESTRIPE', 'SUPPLIER_FEED', 'EXISTING_LINKS', 'CREATORS_API']);

const clean = input => (typeof input === 'string' ? input.trim() : '');

function dayOf(value) {
  const text = clean(value);
  return text ? text.slice(0, 10) : null;
}

/**
 * @param {Object} [options]
 * @param {string} [options.queuePath]
 * @param {string} [options.registryPath]
 * @param {string} [options.overlayPath]
 * @param {Object} [options.env]
 * @param {number} [options.now]
 * @returns {Object}
 */
export function buildAmazonGrowthReport(options = {}) {
  const env = options.env || process.env;
  const nowMs = Number(options.now) || Date.now();
  const today = utcDay(nowMs);
  const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
  const queue = loadAmazonQueue(options.queuePath || getAmazonContinuousQueuePath(env));
  const items = Object.values(queue.items || {});

  const activeSet = collectAmazonActiveOfferSet({
    env,
    registryPath: options.registryPath,
    overlayPath: options.overlayPath
  });
  const merged = activeSet.available ? activeSet.merged_offers : [];
  // The overlay is already merged and validated, so the runtime gate must not
  // import it a second time. Union the two market passes exactly like the public
  // coverage endpoints do, otherwise DE offers count twice.
  const keepOverlayOut = { includeOverlay: false };
  const runtimeNl = resolveRuntimeActiveAmazonOffers(merged, 'NL', keepOverlayOut);
  const runtimeDe = resolveRuntimeActiveAmazonOffers(merged, 'DE', keepOverlayOut);
  const runtimeUnion = new Map();
  for (const offer of [...runtimeNl, ...runtimeDe]) {
    const key = activeOfferKey(offer);
    if (key && !runtimeUnion.has(key)) runtimeUnion.set(key, offer);
  }
  const allActiveOffers = [...runtimeUnion.values()];
  const runtimeTotal = countActiveAmazonOffers(allActiveOffers, 'ALL');
  const uniquePartsWithDirectLink = new Set(
    allActiveOffers
      .map(offer => clean(offer.part_number))
      .filter(Boolean)
  ).size;

  const baselineActive = activeSet.baseline_offers.filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE');
  const baselineActiveCounts = countActiveAmazonOffers(baselineActive, 'ALL');
  const baselineActiveKeys = new Set(baselineActive.map(activeOfferKey).filter(Boolean));
  const overlayOffers = merged.filter(offer => {
    const key = activeOfferKey(offer);
    return key ? !baselineActiveKeys.has(key) : false;
  });

  const activations = Array.isArray(queue.activations) ? queue.activations : [];
  const activeToday = activations.filter(entry => dayOf(entry.at) === today);
  const activeWeek = activations.filter(entry => Date.parse(entry.at || '') >= weekAgo);

  const newCandidatesToday = items.filter(item => dayOf(item.first_seen_at) === today);
  const discoveryItems = items.filter(item => (item.sources || []).some(source => DISCOVERY_SOURCES.has(String(source).toUpperCase())));
  const newDiscoveryToday = newCandidatesToday.filter(item => (item.sources || []).some(source => DISCOVERY_SOURCES.has(String(source).toUpperCase())));
  const technicalMatchStatuses = new Set([
    AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION,
    AMAZON_QUEUE_STATUSES.ACTIVE,
    AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE
  ]);
  const newTechnicalMatchesToday = newCandidatesToday.filter(item => technicalMatchStatuses.has(item.status));

  const statusCounts = Object.fromEntries(Object.values(AMAZON_QUEUE_STATUSES).map(status => [status, 0]));
  for (const item of items) {
    if (statusCounts[item.status] === undefined) statusCounts[item.status] = 0;
    statusCounts[item.status] += 1;
  }

  const sources = Object.entries(queue.source_status || {}).map(([source, value]) => ({
    source,
    status: value?.status || 'UNKNOWN',
    reason: value?.reason || null,
    checked_at: value?.checked_at || null,
    last_success_at: value?.last_success_at || null
  }));
  const sitestripe = sources.find(entry => entry.source === 'SITESTRIPE') || null;

  return {
    generated_at: new Date(nowMs).toISOString(),
    active: {
      amazon_nl: runtimeTotal.marketplaces['amazon.nl'] || 0,
      amazon_de: runtimeTotal.marketplaces['amazon.de'] || 0,
      total: allActiveOffers.length,
      unique_parts_with_direct_link: uniquePartsWithDirectLink,
      unique_parts: runtimeTotal.unique_parts,
      marketplaces: runtimeTotal.marketplaces
    },
    growth: {
      new_active_today: activeToday.length,
      new_active_today_nl: activeToday.filter(entry => entry.marketplace === 'amazon.nl').length,
      new_active_today_de: activeToday.filter(entry => entry.marketplace === 'amazon.de').length,
      new_active_7d: activeWeek.length,
      new_asins_discovered_today: newDiscoveryToday.length,
      new_asins_discovered_total: discoveryItems.length,
      new_technical_matches_today: newTechnicalMatchesToday.length,
      new_candidates_today: newCandidatesToday.length,
      needs_evidence: statusCounts.NEEDS_EVIDENCE || 0,
      ready_for_activation: statusCounts.READY_FOR_ACTIVATION || 0
    },
    statuses: statusCounts,
    sources,
    last_successful_discovery: sitestripe?.last_success_at || null,
    last_automatic_cycle_at: queue.last_cycle_at || null,
    automatic_cycles: Number(queue.totals?.cycles) || 0,
    deviations: {
      registry_active: baselineActiveCounts.active,
      overlay_records_on_disk: activeSet.overlay_records,
      overlay_accepted: activeSet.overlay_accepted,
      overlay_rejected: activeSet.overlay_rejected,
      overlay_rejected_reasons: activeSet.overlay_rejected_reasons,
      overlay_duplicate_keys: activeSet.duplicate_keys,
      overlay_offers_in_runtime: overlayOffers.filter(offer => runtimeUnion.has(activeOfferKey(offer))).length,
      file_active_total: baselineActiveCounts.active + activeSet.overlay_accepted,
      runtime_active_total: allActiveOffers.length,
      suppressed_by_runtime_gate: Math.max(0, (baselineActiveCounts.active + activeSet.overlay_accepted) - allActiveOffers.length),
      public_endpoints_use_same_function: true
    }
  };
}
