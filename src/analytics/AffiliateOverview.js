/**
 * src/analytics/AffiliateOverview.js
 *
 * Phase 119 — compact, truthful affiliate overview for the protected
 * dashboard. All counts come from stored first-party `affiliate_click` events
 * (is_test = 0, no automation) or from imported marketplace reports.
 *
 * A click is never a sale. Missing organic-session data, sales or commission
 * stay null / Onbekend with an explicit status. Legacy rows are normalised with
 * the same rules as new events so historical clicks remain countable.
 */

import { normalizeAffiliateClickFields } from './AffiliateClickFields.js';
import {
  buildHistoricalClickAnalysis,
  buildOnSiteSearchSummary,
  classifyAffiliateClickDestination
} from './AffiliateDestinationAnalysis.js';

export const AFFILIATE_OVERVIEW_SCHEMA = 'phase119-affiliate-overview-v1';

const clean = value => (typeof value === 'string' ? value.trim() : '');
const finite = value => typeof value === 'number' && Number.isFinite(value);

export function parseEventTimestamp(value) {
  if (typeof value !== 'string') return NaN;
  const text = value.trim();
  if (!text) return NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) return Date.parse(`${text.replace(' ', 'T')}Z`);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function parseMeta(row) {
  const raw = row?.metadata_json ?? row?.metadata ?? {};
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function sortedCountObject(map) {
  return Object.fromEntries([...map.entries()].sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0]))));
}

function bump(map, key) {
  if (!key) return;
  map.set(key, (map.get(key) || 0) + 1);
}

function topList(map, limit = 10) {
  return [...map.entries()]
    .sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0])))
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

function normalizeStoredClick(row, nowUtcDay) {
  const meta = parseMeta(row);
  const pagePath = clean(meta.page_path || row?.page_path);
  const fields = normalizeAffiliateClickFields({
    ...meta,
    page_path: pagePath,
    page_type: meta.page_type,
    placement: meta.placement,
    provider: meta.provider,
    marketplace: meta.marketplace,
    destination_url: meta.destination_url,
    offer_id: meta.offer_id,
    asin_if_known: meta.asin_if_known,
    offer_reference: meta.offer_reference,
    link_type: meta.link_type,
    offer_position: meta.offer_position,
    product_verified: meta.product_verified,
    package_class: meta.package_class,
    is_genuine_oem: meta.is_genuine_oem,
    oem_brand_classification: meta.oem_brand_classification,
    brand: meta.brand,
    condition: meta.condition,
    part_number: meta.part_number,
    model: meta.model || meta.model_slug || row?.model_slug || null
  });
  const timestamp = parseEventTimestamp(row?.created_at);
  const hasNewPlacement = ['primary', 'alternative', 'listing'].includes(clean(meta.placement).toLowerCase());
  const hasNewProductClass = ['oem', 'aftermarket', 'kit'].includes(clean(meta.product_class).toLowerCase());
  const hasNewPageType = ['part_detail', 'repair', 'search'].includes(clean(meta.page_type).toLowerCase());
  const hasNewOfferId = Boolean(clean(meta.offer_id));
  const fieldsDerivedFromLegacy = !(hasNewPlacement && hasNewProductClass && hasNewPageType && hasNewOfferId);
  return {
    timestamp,
    utcDay: Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null,
    fields,
    meta,
    fieldsDerivedFromLegacy,
    isTest: row?.is_test === true || Number(row?.is_test) === 1,
    automated: Boolean(meta.automation_reason) || Boolean(meta.automated_client),
    nowUtcDay
  };
}

function buildRevenue(commissionSummary) {
  const reports = Number(commissionSummary?.reports_imported) || 0;
  const available = reports > 0;
  const overall = commissionSummary?.overall || {};
  return {
    available,
    status: available ? 'CONFIRMED_REPORT_IMPORTED' : 'NOT_AVAILABLE_NO_COMMISSION_REPORT_IMPORTED',
    reports_imported: reports,
    confirmed_sales: available ? (overall.confirmed_sales ?? null) : null,
    confirmed_commission_eur: available ? (overall.confirmed_commission_eur ?? null) : null,
    display_sales: available ? (overall.display_sales ?? 'Onbekend') : 'Onbekend',
    display_commission: available ? (overall.display_commission ?? 'Onbekend') : 'Onbekend',
    display_rpm: available ? (overall.display_rpm ?? 'Onbekend') : 'Onbekend',
    last_import_at: commissionSummary?.last_import_at || null,
    note: 'Werkelijke verkopen en commissies komen uitsluitend uit geïmporteerde officiële Amazon Associates- of eBay EPN-rapportages. Een affiliateklik is geen verkoop en wordt nooit als omzet geteld.'
  };
}

function buildOrganicOpportunities(gscPriority, limit) {
  if (!gscPriority || typeof gscPriority !== 'object') {
    return {
      data_status: 'NOT_AVAILABLE_NO_GSC_PRIORITY_FILE',
      source_file: null,
      period: null,
      note: 'Geen GSC-prioriteitsbestand beschikbaar; er worden geen organische onderdelen verzonnen.',
      top_unlinked_parts: []
    };
  }
  const candidates = Array.isArray(gscPriority.candidates) ? gscPriority.candidates : [];
  const gsc = gscPriority.gsc || {};
  return {
    data_status: gsc.data_available ? 'MEASURED_GSC_QUERY_DEMAND_MAPPED_VIA_FITMENTS' : 'NOT_AVAILABLE_NO_MEASURED_GSC',
    source: 'first_party_gsc_priority',
    source_file: gsc.source_file || null,
    period: {
      start: gsc.measurement_start || null,
      end: gsc.measurement_end || null,
      days: gsc.measurement_days ?? null
    },
    note: 'GSC-vraag per zoekopdracht/model-familie is via canonieke fitments aan onderdelen zonder directe kooplink gekoppeld. Dit zijn GSC-vertoningen/klikken, geen organische bezoeksessies per pagina.',
    prioritized_total: gscPriority.summary?.prioritized_count ?? candidates.length,
    top_unlinked_parts: candidates.slice(0, limit).map(item => ({
      rank: item.rank,
      part_number: item.part_number,
      part_name: item.part_name_normalized || item.part_name || null,
      model_families: Array.isArray(item.model_families) ? item.model_families.slice(0, 6) : [],
      impressions: item.impressions,
      clicks: item.clicks,
      average_position: item.average_position ?? null,
      score: item.score
    }))
  };
}

function buildOrganicClickRatio(clicks, options) {
  const comparable = options?.comparable_organic_visits;
  if (
    comparable &&
    comparable.comparable === true &&
    finite(comparable.visits_30d) &&
    comparable.visits_30d > 0 &&
    clean(comparable.source)
  ) {
    return {
      measurable: true,
      value_per_100_organic_visits: Math.round((clicks.last_30d / comparable.visits_30d) * 10000) / 100,
      status: 'MEASURED_COMPARABLE_ORGANIC_VISITS',
      basis: 'affiliate_clicks_last_30d / organic_visits_last_30d * 100',
      source: comparable.source
    };
  }
  return {
    measurable: false,
    value_per_100_organic_visits: null,
    status: 'NOT_MEASURABLE_NO_COMPARABLE_ORGANIC_VISITS',
    basis: null,
    reason: 'Er zijn geen vergelijkbare Google-organische bezoekcijfers per pagina beschikbaar (geen GA4/GSC-landingspagina-sessies). Eigen paginaweergaven zijn geen organische bezoekerssessies en worden daarom niet gebruikt.'
  };
}

/**
 * @param {Array<object>} rows analytics_events rows (at least event_type, created_at, metadata_json, is_test)
 * @param {object} [options]
 * @param {number} [options.nowMs]
 * @param {object|null} [options.gscPriority]
 * @param {object|null} [options.commissionSummary]
 * @param {number} [options.topLimit]
 */
export function buildAffiliateOverview(rows = [], options = {}) {
  const nowMs = finite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const nowUtcDay = new Date(nowMs).toISOString().slice(0, 10);
  const topLimit = Number.isInteger(options.topLimit) && options.topLimit > 0 ? options.topLimit : 10;
  const allRows = Array.isArray(rows) ? rows : [];
  const clickRows = allRows.filter(row => row && row.event_type === 'affiliate_click');

  let excludedTestOrAutomated = 0;
  let fieldsDerivedFromLegacy = 0;
  const clicks = [];
  for (const row of clickRows) {
    const normalized = normalizeStoredClick(row, nowUtcDay);
    if (normalized.isTest || normalized.automated) {
      excludedTestOrAutomated += 1;
      continue;
    }
    if (normalized.fieldsDerivedFromLegacy) fieldsDerivedFromLegacy += 1;
    clicks.push(normalized);
  }

  const today = [];
  const last7d = [];
  const last30d = [];
  const providerCounts = new Map();
  const marketplaceCounts = new Map();
  const placementCounts = new Map();
  const productClassCounts = new Map();
  const pageTypeCounts = new Map();
  const partCounts = new Map();
  const modelCounts = new Map();
  const partSignalMap = new Map();

  const sevenDaysAgo = nowMs - (7 * 86400000);
  const thirtyDaysAgo = nowMs - (30 * 86400000);
  for (const click of clicks) {
    if (Number.isFinite(click.timestamp)) {
      if (click.utcDay === nowUtcDay) today.push(click);
      if (click.timestamp >= sevenDaysAgo && click.timestamp <= nowMs) last7d.push(click);
      if (click.timestamp >= thirtyDaysAgo && click.timestamp <= nowMs) last30d.push(click);
    }
    bump(providerCounts, click.fields.provider);
    bump(marketplaceCounts, click.fields.marketplace);
    bump(placementCounts, click.fields.placement);
    bump(productClassCounts, click.fields.product_class || 'unknown');
    bump(pageTypeCounts, click.fields.page_type);
    if (click.fields.part_number) bump(partCounts, click.fields.part_number);
    if (click.fields.model) bump(modelCounts, click.fields.model);
    if (click.fields.part_number) {
      const classified = classifyAffiliateClickDestination(click);
      const destinationClass = classified.destination_class;
      if (!partSignalMap.has(click.fields.part_number)) {
        partSignalMap.set(click.fields.part_number, {
          part_number: click.fields.part_number,
          clicks: 0,
          direct_product_clicks: 0,
          amazon_direct_product_clicks: 0,
          ebay_direct_product_clicks: 0,
          search_link_clicks: 0,
          amazon_search_link_clicks: 0,
          ebay_search_link_clicks: 0,
          ebay_clicks: 0,
          other_clicks: 0,
          last_click_at: null
        });
      }
      const signal = partSignalMap.get(click.fields.part_number);
      signal.clicks += 1;
      if (destinationClass === 'amazon_direct_product') {
        signal.direct_product_clicks += 1;
        signal.amazon_direct_product_clicks += 1;
      } else if (destinationClass === 'ebay_direct_product') {
        signal.direct_product_clicks += 1;
        signal.ebay_direct_product_clicks += 1;
      } else if (destinationClass === 'amazon_search_link') {
        signal.search_link_clicks += 1;
        signal.amazon_search_link_clicks += 1;
      } else if (destinationClass === 'ebay_search_link') {
        signal.search_link_clicks += 1;
        signal.ebay_search_link_clicks += 1;
      } else {
        signal.other_clicks += 1;
      }
      if (destinationClass === 'amazon_direct_product' || destinationClass === 'amazon_search_link' || destinationClass === 'ebay_direct_product' || destinationClass === 'ebay_search_link') {
        signal.ebay_clicks = signal.ebay_direct_product_clicks + signal.ebay_search_link_clicks;
      }
      if (Number.isFinite(click.timestamp)) {
        const iso = new Date(click.timestamp).toISOString();
        if (!signal.last_click_at || iso > signal.last_click_at) signal.last_click_at = iso;
      }
    }
  }

  const timestamps = clicks.map(click => click.timestamp).filter(Number.isFinite).sort((a, b) => a - b);
  const clickCounts = {
    today: today.length,
    last_7d: last7d.length,
    last_30d: last30d.length,
    all_time: clicks.length
  };
  const revenue = buildRevenue(options.commissionSummary);

  const providerObj = sortedCountObject(providerCounts);
  const marketplaceObj = sortedCountObject(marketplaceCounts);
  const byMarketplaceGroup = {
    amazon_nl: marketplaceObj['amazon.nl'] || 0,
    amazon_de: marketplaceObj['amazon.de'] || 0,
    ebay: (marketplaceObj['ebay.nl'] || 0) + (marketplaceObj['ebay.de'] || 0) + (marketplaceObj['ebay.com'] || 0) + (marketplaceObj.ebay || 0),
    other: 0
  };
  const knownMarketplaceKeys = new Set(['amazon.nl', 'amazon.de', 'ebay.nl', 'ebay.de', 'ebay.com', 'ebay']);
  for (const [key, count] of Object.entries(marketplaceObj)) {
    if (!knownMarketplaceKeys.has(key)) byMarketplaceGroup.other += count;
  }

  const placementObj = {
    primary: placementCounts.get('primary') || 0,
    alternative: placementCounts.get('alternative') || 0,
    listing: placementCounts.get('listing') || 0
  };
  const productClassObj = {
    OEM: productClassCounts.get('OEM') || 0,
    aftermarket: productClassCounts.get('aftermarket') || 0,
    kit: productClassCounts.get('kit') || 0,
    unknown: productClassCounts.get('unknown') || 0
  };
  const pageTypeObj = {
    part_detail: pageTypeCounts.get('part_detail') || 0,
    repair: pageTypeCounts.get('repair') || 0,
    search: pageTypeCounts.get('search') || 0
  };
  const hasEvents = clicks.length > 0;

  return {
    schema_version: AFFILIATE_OVERVIEW_SCHEMA,
    phase: '119',
    generated_at: new Date(nowMs).toISOString(),
    data_status: hasEvents ? 'MEASURED_FIRST_PARTY_EVENTS' : 'NO_EVENTS_AVAILABLE',
    source: 'sqlite_analytics_events:affiliate_click',
    event_filter: {
      event_type: 'affiliate_click',
      is_test_excluded: true,
      automation_excluded: true
    },
    clicks: clickCounts,
    by_provider: {
      amazon: providerObj.amazon || 0,
      ebay: providerObj.ebay || 0,
      other: Object.entries(providerObj).reduce((sum, [key, count]) => (key === 'amazon' || key === 'ebay' ? sum : sum + count), 0)
    },
    by_marketplace: marketplaceObj,
    by_marketplace_group: byMarketplaceGroup,
    by_placement: placementObj,
    by_product_class: productClassObj,
    by_page_type: pageTypeObj,
    top_parts: topList(partCounts, topLimit).map(item => ({ part_number: item.key, clicks: item.count })),
    top_models: topList(modelCounts, topLimit).map(item => ({ model: item.key, clicks: item.count })),
    measurement: {
      first_click_at: timestamps.length > 0 ? new Date(timestamps[0]).toISOString() : null,
      last_click_at: timestamps.length > 0 ? new Date(timestamps[timestamps.length - 1]).toISOString() : null,
      total_click_events: clickRows.length,
      real_click_events: clicks.length,
      excluded_test_or_automated: excludedTestOrAutomated,
      fields_derived_from_legacy: fieldsDerivedFromLegacy,
      windows: {
        today_utc: nowUtcDay,
        last_7d: 'rolling_168h_until_now',
        last_30d: 'rolling_720h_until_now'
      },
      note: 'Nieuwe affiliate_click-events bevatten de acht Phase 119-velden; oudere klikken worden met dezelfde regels uit bestaande metadata genormaliseerd.'
    },
    traffic_vs_clicks_vs_sales: {
      organic_visits: {
        measurable: false,
        value: null,
        status: 'NOT_MEASURED_NO_GA4_GSC_SESSIONS',
        note: 'Geen gekoppelde GA4/GSC-sessietelling voor organische bezoekers; eerste-partij paginaweergaven zijn niet als organisch te scheiden.'
      },
      affiliate_clicks: clickCounts.all_time,
      confirmed_sales: revenue.available ? revenue.confirmed_sales : null,
      confirmed_commission_eur: revenue.available ? revenue.confirmed_commission_eur : null
    },
    click_rate_per_100_organic_visits: buildOrganicClickRatio(clickCounts, options),
    revenue,
    organic_opportunities: buildOrganicOpportunities(options.gscPriority, Math.min(topLimit, 10)),
    destination_analysis: buildHistoricalClickAnalysis(clicks),
    on_site_search: buildOnSiteSearchSummary(options.searchRows || []),
    part_signals: [...partSignalMap.values()]
      .sort((a, b) => (b.clicks - a.clicks) || a.part_number.localeCompare(b.part_number))
      .map(signal => ({ ...signal, source: 'FIRST_PARTY_AFFILIATE_CLICK' })),
    disclaimer: 'Een affiliateklik is een uitgaande klik, geen verkoop. Verkopen en commissies worden alleen getoond uit geïmporteerde officiële rapportages.'
  };
}
