/**
 * src/analytics/AffiliateClickIntegrity.js
 * Phase 105 — affiliate click integrity
 *
 * Doel: onderscheid maken tussen een echte uitgaande klik van een bezoeker en
 * automatisch verkeer (geautomatiseerde controles, crawlers, prefetch/
 * prerender en dubbele registraties), zodat commerciële cijfers alleen op
 * werkelijke bezoekersklikken rusten.
 *
 * Regels:
 * - Dit is een pure module: geen IO, geen netwerk, geen opslag.
 * - Er wordt niets versoepeld: de bestaande consent-, origin-, rate-limit- en
 *   botcontroles blijven ongewijzigd. Deze module voegt alleen onderscheid toe.
 * - Een classificatie is geen bewijs van een marketplace-verkoop; dat kan
 *   uitsluitend uit de officiële marketplace-rapportage komen.
 */

export const CLICK_INTEGRITY = Object.freeze({
  HUMAN_OUTBOUND_CLICK: 'HUMAN_OUTBOUND_CLICK',
  NO_CONSENT: 'NO_CONSENT',
  DUPLICATE_CLICK: 'DUPLICATE_CLICK',
  AUTOMATED_BROWSER: 'AUTOMATED_BROWSER',
  AUTOMATION_USER_AGENT: 'AUTOMATION_USER_AGENT',
  CRAWLER: 'CRAWLER',
  PREFETCH_OR_PRERENDER: 'PREFETCH_OR_PRERENDER'
});

/**
 * User agents van geautomatiseerde controles en crawlers. Bewust expliciet:
 * een onbekende user agent wordt niet automatisch als mens beschouwd, maar
 * wordt ook niet verzonnen tot robot.
 */
export const AUTOMATION_USER_AGENT_PATTERN = /playwright|puppeteer|headlesschrome|headless firefox|headlessfirefox|lighthouse|internal-test|selenium|webdriverio|phantomjs|googlebot|bingbot|yandexbot|ahrefsbot|semrushbot|baiduspider|applebot/i;

export function isAutomationUserAgent(userAgent = '') {
  return AUTOMATION_USER_AGENT_PATTERN.test(String(userAgent || ''));
}

/**
 * Detecteert een geautomatiseerde browser of verborgen pagina.
 * `webdriver === true` is de WebDriver-vlag; een verborgen pagina betekent
 * dat de browser de pagina niet aan een bezoeker toont (prefetch/prerender of
 * achtergrondtab), dus een klik daarop is geen commerciële klik.
 */
export function detectAutomatedClient({ userAgent = '', webdriver = false, visibilityState = 'visible' } = {}) {
  const reasons = [];
  if (webdriver === true) reasons.push('WEBDRIVER_FLAG');
  if (isAutomationUserAgent(userAgent)) reasons.push('AUTOMATION_USER_AGENT');
  if (String(visibilityState || 'visible').toLowerCase() === 'hidden') reasons.push('HIDDEN_PAGE');
  return { automated: reasons.length > 0, reasons };
}

/**
 * Classificeert één kliksignaal. De volgorde is bewust: zonder toestemming is
 * er geen meting, daarna een dubbele klik, daarna automatisch verkeer, en pas
 * als laatste een werkelijke bezoekersklik.
 *
 * @param {object} signal
 * @param {string|null} signal.consent        'granted' | 'denied' | null
 * @param {string} [signal.userAgent]
 * @param {boolean} [signal.webdriver]
 * @param {string} [signal.visibilityState]
 * @param {boolean} [signal.duplicate]
 */
export function classifyAffiliateClick({ consent = null, userAgent = '', webdriver = false, visibilityState = 'visible', duplicate = false } = {}) {
  if (consent !== 'granted') {
    return { classification: CLICK_INTEGRITY.NO_CONSENT, trackable: false, commercial: false, reasons: ['CONSENT_NOT_GRANTED'] };
  }
  if (duplicate) {
    return { classification: CLICK_INTEGRITY.DUPLICATE_CLICK, trackable: false, commercial: false, reasons: ['ALREADY_CLICKED_RECENTLY'] };
  }
  if (webdriver === true) {
    return { classification: CLICK_INTEGRITY.AUTOMATED_BROWSER, trackable: false, commercial: false, reasons: ['WEBDRIVER_FLAG'] };
  }
  if (isAutomationUserAgent(userAgent)) {
    const crawler = /googlebot|bingbot|yandexbot|ahrefsbot|semrushbot|baiduspider|applebot/i.test(String(userAgent || ''));
    return {
      classification: crawler ? CLICK_INTEGRITY.CRAWLER : CLICK_INTEGRITY.AUTOMATION_USER_AGENT,
      trackable: false,
      commercial: false,
      reasons: ['AUTOMATION_USER_AGENT']
    };
  }
  if (String(visibilityState || 'visible').toLowerCase() === 'hidden') {
    return { classification: CLICK_INTEGRITY.PREFETCH_OR_PRERENDER, trackable: false, commercial: false, reasons: ['HIDDEN_PAGE'] };
  }
  return { classification: CLICK_INTEGRITY.HUMAN_OUTBOUND_CLICK, trackable: true, commercial: true, reasons: [] };
}

const OUTBOUND_EVENT_TYPES = new Set([
  'affiliate_click',
  'amazon_verified_product_click',
  'amazon_search_fallback_click',
  'ebay_verified_product_click',
  'ebay_search_fallback_click'
]);

function parseMetadata(row) {
  if (row && typeof row.metadata === 'object' && row.metadata) return row.metadata;
  try {
    return JSON.parse(row?.metadata_json || '{}') || {};
  } catch {
    return {};
  }
}

function bump(map, key) {
  if (!key) return;
  map.set(key, (map.get(key) || 0) + 1);
}

function toTopList(map) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([key, count]) => ({ key, count }));
}

/**
 * Telt de opgeslagen uitgaande klikken en scheidt test-/automatiseringsverkeer
 * van werkelijke bezoekersklikken. Een opgeslagen rij zonder `is_test = 0` telt
 * nooit als commerciële klik.
 *
 * @param {Array<object>} events rijen zoals analytics_events
 * @returns {object} gemeten samenvatting met expliciete datastatus
 */
export function summarizeOutboundClicks(events = []) {
  const rows = (Array.isArray(events) ? events : []).filter(
    (row) => row && OUTBOUND_EVENT_TYPES.has(String(row.event_type || ''))
  );

  const byMarketplace = new Map();
  const byProvider = new Map();
  const byPlacement = new Map();
  const byDeviceType = new Map();
  const byPart = new Map();
  const excluded = { test_or_automated: 0 };

  for (const row of rows) {
    const metadata = parseMetadata(row);
    const isTest = row.is_test === true || row.is_test === 1;
    const automated = Boolean(metadata.automation_reason) || Boolean(metadata.automated_client);
    if (isTest || automated) {
      excluded.test_or_automated += 1;
      continue;
    }
    bump(byMarketplace, metadata.marketplace || null);
    bump(byProvider, metadata.provider || null);
    bump(byPlacement, metadata.placement || null);
    bump(byDeviceType, metadata.device_type || null);
    bump(byPart, metadata.part_number || null);
  }

  return {
    data_status: rows.length > 0 ? 'MEASURED_FROM_STORED_EVENTS' : 'NO_EVENTS_AVAILABLE',
    outbound_clicks: rows.length - excluded.test_or_automated,
    events_considered: rows.length,
    excluded,
    by_marketplace: toTopList(byMarketplace),
    by_provider: toTopList(byProvider),
    by_placement: toTopList(byPlacement),
    by_device_type: toTopList(byDeviceType),
    unique_parts_clicked: byPart.size,
    top_clicked_parts: toTopList(byPart).slice(0, 20),
    note: 'Alleen klikken met consent en zonder test-/automatiseringsmarkering tellen als commerciële uitgaande klik; een marketplace-verkoop is hier niet uit af te leiden.'
  };
}
