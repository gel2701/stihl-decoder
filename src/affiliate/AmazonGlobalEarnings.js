/**
 * Amazon Global Earnings — central international marketplace configuration.
 *
 * This module is additive to MarketContext.js and Two-Gate. It describes what
 * Amazon documents about the international program and keeps six different
 * facts strictly separate:
 *   1. a country is a supported commission country;
 *   2. a language version of STIHLDecoder is enabled for that country;
 *   3. an affiliate tracking ID is configured for a marketplace;
 *   4. program enrollment / tracking ID settings are confirmed by the owner's
 *      Associates account (not available in this runtime);
 *   5. local product availability and local delivery are proven;
 *   6. an international redirect has actually been observed.
 *
 * An international redirect never proves part compatibility or delivery, and a
 * redirect destination is never stored as a verified offer. Offer activation
 * stays exclusively in the existing Two-Gate and Agent 1 process.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAmazonTagForMarket } from './MarketContext.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const AMAZON_GLOBAL_EARNINGS_AUDIT_PATH = path.join(ROOT_DIR, 'data', 'affiliate', 'amazon_global_earnings_audit.json');

export const AMAZON_GLOBAL_EARNINGS_DOCUMENTATION = Object.freeze({
  owner_notified_on: '2026-12-22',
  observed_on: '2026-12-26',
  owner_verified_on: '2026-12-27',
  official_sources: Object.freeze([
    Object.freeze({
      id: 'global_earning_page',
      url: 'https://www.amazon.com/b?node=216882793011',
      scope: 'NEW_GLOBAL_EARNING_PROGRAM',
      verified_facts: Object.freeze([
        'Global Earning covers 10 commission countries: United States, Canada, United Kingdom, Germany, France, Italy, Spain, Netherlands, Poland and Sweden.',
        'Amazon states that links and Storefront work globally with no additional setup and redirect shoppers to their local Amazon store.',
        'The page states that an exact product match is preferred and that Amazon can surface a best local alternative when no exact product is available.',
        'Tax information and payment setup are required for all applicable countries before payment.'
      ])
    }),
    Object.freeze({
      id: 'nl_global_earning_docs',
      url: 'https://affiliate-program.amazon.nl/',
      scope: 'NL_OFFICIAL_GLOBAL_EARNING_DOCUMENTATION',
      verified_facts: Object.freeze([
        'Nederlandse creators nemen automatisch deel aan Global Earning.',
        'Bestaande affiliatelinks worden internationaal ondersteund zonder nieuwe links aan te maken.',
        'Exact Match kan per link worden ingesteld via de schakelaar "Lokale matches tonen" in SiteStripe en GetLink.'
      ])
    }),
    Object.freeze({
      id: 'onelink_faq_controls',
      url: 'https://affiliate-program.amazon.com/help/node/topic/GAGAL4V362SH7EC5',
      scope: 'LEGACY_ONELINK_CONTROLS',
      verified_facts: Object.freeze([
        'OneLink has Exact match, Close match and Do not redirect controls at tracking-ID level.',
        'The documented default for OneLink is Close match.',
        'Exact match redirects to a local product detail page only when the same product exists locally; otherwise it redirects to local search.',
        'The Check Matching Products tool previews redirects for a product link.'
      ])
    }),
    Object.freeze({
      id: 'onelink_global_enrollment_faq',
      url: 'https://affiliate-program.amazon.com/help/node/topic/GC4NVV7K3XNG99X5',
      scope: 'SIMPLIFIED_ONELINK_ENROLLMENT',
      verified_facts: Object.freeze([
        'Once a store ID is configured to earn globally, tracking IDs in that store ID are configured automatically and existing product links do not need changes.',
        'Redirection preferences are per tracking ID.',
        'Payment and tax information are required per applicable country.'
      ])
    })
  ]),
  distinction: 'De eigenaar heeft op 27 december 2026 in Amazon PartnerNet bevestigd dat Global Earning voor 10 van 10 landen actief is, Nederland de primaire markt is en srihldecoder2-21 (NL) + srihldecode00-21 (DE) zijn gekoppeld voor geconsolideerde rapportage. De Exact Match-schakelaar "Lokale matches tonen" werkt per link in SiteStripe/GetLink zonder eigen verzonnen URL-parameters. Accountregistratie bewijst geen lokale productbeschikbaarheid, verzending of internationale commissietoekenning.'
});

/**
 * Ten countries named in the owner's 22 December 2026 Amazon notice and confirmed
 * active (10/10) in PartnerNet on 27 December 2026. Only NL and DE have an
 * enabled website language and a configured marketplace tracking ID in this repository.
 */
export const AMAZON_GLOBAL_EARNINGS_MARKETS = Object.freeze([
  Object.freeze({ country_code: 'US', country_name: 'Verenigde Staten', marketplace: 'amazon.com', currency: 'USD', language: 'en-US', website_language_enabled: false, website_language: null }),
  Object.freeze({ country_code: 'CA', country_name: 'Canada', marketplace: 'amazon.ca', currency: 'CAD', language: 'en-CA', website_language_enabled: false, website_language: null }),
  Object.freeze({ country_code: 'GB', country_name: 'Verenigd Koninkrijk', marketplace: 'amazon.co.uk', currency: 'GBP', language: 'en-GB', website_language_enabled: false, website_language: null }),
  Object.freeze({ country_code: 'DE', country_name: 'Duitsland', marketplace: 'amazon.de', currency: 'EUR', language: 'de-DE', website_language_enabled: true, website_language: 'de-DE' }),
  Object.freeze({ country_code: 'FR', country_name: 'Frankrijk', marketplace: 'amazon.fr', currency: 'EUR', language: 'fr-FR', website_language_enabled: false, website_language: null }),
  Object.freeze({ country_code: 'IT', country_name: 'Italië', marketplace: 'amazon.it', currency: 'EUR', language: 'it-IT', website_language_enabled: false, website_language: null }),
  Object.freeze({ country_code: 'ES', country_name: 'Spanje', marketplace: 'amazon.es', currency: 'EUR', language: 'es-ES', website_language_enabled: false, website_language: null }),
  Object.freeze({ country_code: 'NL', country_name: 'Nederland', marketplace: 'amazon.nl', currency: 'EUR', language: 'nl-NL', website_language_enabled: true, website_language: 'nl-NL' }),
  Object.freeze({ country_code: 'PL', country_name: 'Polen', marketplace: 'amazon.pl', currency: 'PLN', language: 'pl-PL', website_language_enabled: false, website_language: null }),
  Object.freeze({ country_code: 'SE', country_name: 'Zweden', marketplace: 'amazon.se', currency: 'SEK', language: 'sv-SE', website_language_enabled: false, website_language: null })
]);

export const AMAZON_GLOBAL_EARNINGS_MARKETPLACES = Object.freeze(AMAZON_GLOBAL_EARNINGS_MARKETS.map((market) => market.marketplace));

export const AMAZON_FUTURE_ONELINK_MARKETS = Object.freeze([
  Object.freeze({
    country_code: 'BE',
    country_name: 'België',
    marketplace: 'amazon.com.be',
    currency: 'EUR',
    languages: Object.freeze(['nl-BE', 'fr-BE']),
    status: 'PLANNED_FUTURE_ONELINK_MARKET',
    account_created: false,
    website_language_enabled: false,
    tracking_id: null,
    local_product_availability: 'NOT_PROVEN',
    local_delivery: 'NOT_PROVEN',
    note: 'Toekomstige aanvullende OneLink-markt; geen nieuw Amazon-account aangemaakt en geen lokale beschikbaarheid of verzending bewezen.'
  })
]);

export const AMAZON_GLOBAL_EARNINGS_UNCONFIRMED = Object.freeze([
  'De per-link Exact match-status ("Lokale matches tonen" in SiteStripe/GetLink) op alle reeds opgeslagen bulk-ASIN-links.',
  'Werkelijk waargenomen internationale doorverwijzingen en commissietoekenning voor de 8 overige Global Earning-landen buiten NL en DE.',
  'Lokale productbeschikbaarheid en verzending in de 8 overige Global Earning-landen en toekomstige OneLink-markt België (BE).'
]);

export const AMAZON_GLOBAL_EARNINGS_ACCOUNT_MISSING = Object.freeze([
  'Geautomatiseerde per-land export van internationale commissies buiten de door de eigenaar op 2026-12-27 bevestigde 30-daagse NL/DE-totalen.',
  'Per-link SiteStripe/GetLink-controle of "Lokale matches tonen" op bestaande bulkaanbiedingen aan of uit staat.'
]);

function configuredTrackingId(marketplaceCode, env) {
  const mkt = marketplaceCode === 'DE' ? 'amazon.de' : 'amazon.nl';
  const envName = marketplaceCode === 'DE' ? 'AMAZON_ASSOCIATE_TAG_DE' : 'AMAZON_ASSOCIATE_TAG_NL';
  const envValue = env && typeof env[envName] === 'string' ? env[envName].trim() : '';
  const tag = getAmazonTagForMarket(mkt);
  return {
    configured: Boolean(tag),
    tracking_id: tag || null,
    source: envValue ? 'environment' : 'repository-default',
    marketplace: mkt,
    is_primary_market: marketplaceCode === 'NL',
    consolidated_reporting_linked: Boolean(tag),
    program_enrollment: tag ? 'CONFIRMED_OWNER_PARTNERNET_2026_12_27' : 'MISSING',
    settings_verified: Boolean(tag),
    verified_on: '2026-12-27'
  };
}

/**
 * Builds the public-safe status for the Database Monitor and coverage API.
 * It contains no tax data, tokens, credentials or personal account details.
 */
export function buildAmazonGlobalEarningsStatus({
  env = process.env,
  audit = null,
  now = new Date()
} = {}) {
  const nlTracking = configuredTrackingId('NL', env);
  const deTracking = configuredTrackingId('DE', env);

  const markets = AMAZON_GLOBAL_EARNINGS_MARKETS.map((market) => {
    const isEnabled = market.website_language_enabled === true;
    const tracking = market.country_code === 'NL' ? nlTracking : (market.country_code === 'DE' ? deTracking : null);
    return {
      country_code: market.country_code,
      country_name: market.country_name,
      marketplace: market.marketplace,
      currency: market.currency,
      language: market.language,
      commission_country_supported: true,
      global_earning_active: true,
      is_primary_market: market.country_code === 'NL',
      website_language_enabled: isEnabled,
      website_language: market.website_language,
      tracking_id: tracking ? tracking.tracking_id : null,
      tracking_id_configured: tracking ? tracking.configured : false,
      tracking_id_status: tracking
        ? (tracking.configured ? 'CONFIRMED_LINKED_CONSOLIDATED_REPORTING' : 'MISSING')
        : 'COVERED_BY_PRIMARY_NL_GLOBAL_EARNING_NO_SEPARATE_ID',
      international_program_enrollment: 'CONFIRMED_10_OF_10_COUNTRIES_ACTIVE',
      existing_site_marketplace_offers: isEnabled ? 'ACTIVE_VERIFIED_CATALOG' : 'NONE_FOR_THIS_SITE',
      local_product_availability: 'NOT_PROVEN',
      local_delivery: 'NOT_PROVEN',
      international_redirect: 'SUPPORTED_BY_AMAZON_DOCUMENTATION_NOT_TESTED',
      commercial_coverage: isEnabled ? 'EXISTING_VERIFIED_MARKET_COVERAGE' : 'POTENTIAL_ONLY'
    };
  });

  const auditSummary = audit && typeof audit === 'object'
    ? {
        status: audit.status || 'MEASURED_STATIC_AUDIT',
        measured_at: audit.measured_at || null,
        sample_size: audit.summary?.sampled_links ?? null,
        unique_offers: audit.summary?.unique_offers ?? null,
        static_valid_links: audit.summary?.static_valid_links ?? null,
        tracking_id_valid: audit.summary?.tracking_id_valid ?? null,
        original_asin_valid: audit.summary?.original_asin_valid ?? null,
        search_fallback_valid: audit.summary?.search_fallback_valid ?? null,
        static_deviations: audit.summary?.static_deviations ?? null,
        live_redirects_confirmed: audit.summary?.live_redirects_confirmed ?? 0,
        affiliate_commission_confirmed: audit.summary?.affiliate_commission_confirmed ?? 0,
        strata: audit.summary?.strata || null,
        marketplaces: audit.summary?.marketplaces || null,
        video_links_checked: audit.summary?.video_links_checked ?? null,
        note: 'Alleen statische URL-, tracking-ID- en ASIN-controles. Geen testaankopen, geen kunstmatige affiliatelikken en geen waargenomen internationale doorverwijzing.'
      }
    : {
        status: 'NOT_MEASURED',
        measured_at: null,
        sample_size: null,
        live_redirects_confirmed: null,
        affiliate_commission_confirmed: null
      };

  return {
    schema_version: 'amazon-global-earnings-v2',
    generated_at: now instanceof Date ? now.toISOString() : new Date().toISOString(),
    program: {
      name: 'Amazon Global Earning',
      owner_notified_on: AMAZON_GLOBAL_EARNINGS_DOCUMENTATION.owner_notified_on,
      documentation_observed_on: AMAZON_GLOBAL_EARNINGS_DOCUMENTATION.observed_on,
      owner_verified_on: AMAZON_GLOBAL_EARNINGS_DOCUMENTATION.owner_verified_on,
      status: 'CONFIRMED_10_OF_10_COUNTRIES_ACTIVE',
      global_earning_countries_active: 10,
      global_earning_countries_total: 10,
      primary_market: 'NL',
      auto_enrolled_nl_creators: true,
      existing_links_supported_internationally: true,
      consolidated_reporting: {
        linked: true,
        primary_store_id: nlTracking.tracking_id,
        linked_store_ids: [nlTracking.tracking_id, deTracking.tracking_id].filter(Boolean),
        verified_on: '2026-12-27'
      },
      new_program_vs_legacy_onelink: AMAZON_GLOBAL_EARNINGS_DOCUMENTATION.distinction,
      official_sources: AMAZON_GLOBAL_EARNINGS_DOCUMENTATION.official_sources
    },
    supported_commission_countries: AMAZON_GLOBAL_EARNINGS_MARKETS.map((market) => market.country_code),
    future_onelink_markets: AMAZON_FUTURE_ONELINK_MARKETS.map((market) => ({ ...market })),
    enabled_website_languages: ['nl-NL', 'de-DE'],
    markets,
    tracking_ids: {
      NL: nlTracking,
      DE: deTracking,
      note: 'Eigenaar bevestigde op 2026-12-27 in PartnerNet dat srihldecoder2-21 (NL, primaire markt) en srihldecode00-21 (DE) succesvol zijn gekoppeld voor geconsolideerde rapportage en dat bestaande affiliatelinks internationaal worden ondersteund.'
    },
    exact_match: {
      status: 'SUPPORTED_PER_LINK_VIA_SITESTRIPE_AND_GETLINK_LOKALE_MATCHES_TONEN',
      per_link_control_supported: true,
      per_link_toggle_label_nl: 'Lokale matches tonen',
      per_link_tools: ['SiteStripe', 'GetLink'],
      no_invented_url_parameters: true,
      legacy_onelink_controls: ['EXACT_MATCH', 'CLOSE_MATCH', 'DO_NOT_REDIRECT'],
      legacy_default: 'CLOSE_MATCH',
      new_global_earnings_documented_behavior: 'Nederlandse creators nemen automatisch deel; bestaande links werken internationaal en Exact Match kan per link worden ingesteld via "Lokale matches tonen" in SiteStripe/GetLink.',
      current_setting_per_tracking_id: 'CONFIRMED_ACCOUNT_ACTIVE_PER_LINK_TOGGLE_NOT_BULK_AUDITED',
      preferred_policy_for_stihl_parts: 'EXACT_MATCH_WITHOUT_INVENTED_URL_PARAMS',
      reason: 'Voor STIHL-onderdelen is een vergelijkbaar alternatief niet automatisch compatibel. Gebruik geen verzonnen URL-parameters op bestaande links; houd Exact Match ("Lokale matches tonen") leidend en sla een internationale doorverwijzing nooit op als bewezen aanbieding.',
      redirect_destination_policy: 'NEVER_ACTIVATE_OR_STORE_REDIRECT_DESTINATION_AS_VERIFIED_OFFER'
    },
    account_access: {
      status: 'OWNER_PARTNERNET_VERIFIED_2026_12_27',
      missing: [...AMAZON_GLOBAL_EARNINGS_ACCOUNT_MISSING]
    },
    unconfirmed_settings: [...AMAZON_GLOBAL_EARNINGS_UNCONFIRMED],
    link_audit: auditSummary,
    commercial_opportunities: {
      potential_new_countries: markets.filter((market) => market.website_language_enabled === false).map((market) => market.country_code),
      planned_future_onelink_countries: AMAZON_FUTURE_ONELINK_MARKETS.map((market) => market.country_code),
      proven_new_marketplaces: 0,
      proven_local_delivery_countries: [],
      note: 'De overige acht landen zijn actieve Global Earning-commissielanden en België (BE) is opgenomen als toekomstige OneLink-markt. Er is voor die landen nog geen aparte website-taal, lokaal account, lokale productbeschikbaarheid of levering bewezen.'
    },
    measured_revenue_by_country: {
      status: 'OWNER_VERIFIED_PARTNERNET_30D',
      verified_on: '2026-12-27',
      period_days: 30,
      currency: 'EUR',
      total_eur: 4.75,
      countries: [
        { country_code: 'NL', tracking_id: nlTracking.tracking_id, commission_eur: 3.54, is_primary_market: true },
        { country_code: 'DE', tracking_id: deTracking.tracking_id, commission_eur: 1.21, is_primary_market: false }
      ],
      note: 'Eigenaar-bevestigde PartnerNet-commissies over de afgelopen 30 dagen (2026-12-27): Nederland €3,54, Duitsland €1,21, totaal €4,75. Geen fiscale gegevens of persoonsgegevens; overige 8 landen niet bewezen.'
    },
    activation_policy: {
      compatibility_first: true,
      two_gate_unchanged: true,
      new_active_offers_from_international_redirects: 0,
      international_redirect_is_not_compatibility_evidence: true,
      international_redirect_is_not_delivery_evidence: true,
      account_registration_is_not_availability_or_shipping_evidence: true,
      only_proven_offer_records_are_active: true
    }
  };
}

/**
 * Reads the committed static link-audit summary. Missing or invalid input is
 * reported as NOT_MEASURED, never as zero findings.
 */
export function loadAmazonGlobalEarningsAudit(auditPath = AMAZON_GLOBAL_EARNINGS_AUDIT_PATH) {
  try {
    if (!auditPath || !fs.existsSync(auditPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function resolveAmazonGlobalEarningsAuditPath(rootDir = ROOT_DIR) {
  return path.join(rootDir, 'data', 'affiliate', 'amazon_global_earnings_audit.json');
}
