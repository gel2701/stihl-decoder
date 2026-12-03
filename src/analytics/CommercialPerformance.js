/**
 * src/analytics/CommercialPerformance.js
 * Phase 105 — commerciële prestaties en verkeersintegriteit
 *
 * Combineert drie soorten metingen zonder ze te vermengen:
 * 1. officiële marketplace-cijfers (Amazon Associates-rapportage);
 * 2. eigen, eerste-partij uitgaande klikken (alleen consent + mens);
 * 3. Google Search Console (uitsluitend Google-organisch).
 *
 * Belangrijk: een Amazon-klik in de Associates-rapportage is een geregistreerde
 * klik aan marketplace-zijde. Dat is géén verkoop en niet hetzelfde als een
 * eigen gemeten uitgaande klik. Waar een grootheid niet gemeten is, staat
 * `null` met een expliciete status; er wordt niets geschat of geïnterpoleerd.
 */

const NOT_OBSERVABLE = 'NOT_OBSERVABLE';

/**
 * @param {object} input
 * @param {object|null} input.associates   uitkomst van summarizeAssociatesReport()
 * @param {object|null} input.outbound     uitkomst van summarizeOutboundClicks()
 * @param {object|null} input.organic      GSC-propertytotalen { period, clicks, impressions }
 * @param {object|null} input.coverage     commerciële dekking (priority_totals + active_set)
 * @param {object|null} input.baseline     vastgelegde nulmeting (Phase 105)
 * @param {string} [input.environment]     'production' | 'local' | 'unknown'
 */
export function buildCommercialPerformance({
  associates = null,
  outbound = null,
  organic = null,
  coverage = null,
  baseline = null,
  environment = 'unknown'
} = {}) {
  const amazonClicks = associates?.totals?.clicks ?? null;
  const googleClicks = organic?.clicks ?? null;

  let reconciliation;
  if (!Number.isFinite(amazonClicks) || !Number.isFinite(googleClicks) || amazonClicks <= 0) {
    reconciliation = {
      data_status: 'NOT_COMPUTABLE',
      reason: Number.isFinite(amazonClicks) && Number.isFinite(googleClicks)
        ? 'ZERO_REGISTERED_MARKETPLACE_CLICKS'
        : 'MISSING_MARKETPLACE_OR_GSC_TOTALS',
      amazon_registered_clicks: amazonClicks,
      google_organic_clicks: googleClicks,
      google_organic_share_percent: null,
      other_sources_share_percent: null
    };
  } else {
    reconciliation = {
      data_status: 'CROSS_SYSTEM_NOT_ATTRIBUTABLE',
      period_basis: 'Amazon-klikken en GSC-klikken uit verschillende meetsystemen en perioden; een verschil is geen fout in één systeem.',
      attribution_note:
        'De twee tellingen staan naast elkaar; er wordt geen aandeel van het ene systeem aan het andere toegekend.',
      amazon_registered_clicks: amazonClicks,
      google_organic_clicks: googleClicks,
      google_organic_share_percent: null,
      other_sources_share_percent: null,
      other_sources_status: NOT_OBSERVABLE,
      other_sources_explanation:
        'Amazon telt elke aankomst met de affiliatietag, uit alle bronnen. GSC telt alleen Google-organisch. Het resterende deel is niet te splitsen zonder een analytics-export of marketplace-logboeken.',
      unattributable_categories: [
        { category: 'ANDERE_VERWIJZERS_EN_DIRECT_VERKEER', status: NOT_OBSERVABLE },
        { category: 'BOTS_EN_CRAWLERS', status: NOT_OBSERVABLE },
        { category: 'PREFETCH_EN_PRERENDER', status: NOT_OBSERVABLE },
        { category: 'MEERDERE_KLIKKEN_PER_BEZOEKER', status: NOT_OBSERVABLE }
      ],
      own_automated_checks: outbound
        ? {
            data_status: outbound.data_status,
            excluded_test_or_automated_events: outbound.excluded?.test_or_automated ?? 0,
            note: 'Uitsluitend wat de eigen eerste-partijmeting kan onderscheiden; marketplace-tellingen zijn niet in te zien.'
          }
        : { data_status: 'NOT_MEASURED' }
    };
  }

  return {
    phase: '105',
    generated_at: new Date().toISOString(),
    environment,
    baseline: baseline
      ? {
          source: baseline.source,
          marketplace: baseline.marketplace,
          period: baseline.period,
          clicks: baseline.totals?.clicks ?? null,
          ordered: baseline.totals?.ordered ?? null,
          shipped: baseline.totals?.shipped ?? null,
          commission: baseline.totals?.commission ?? null,
          commission_currency: baseline.totals?.commission_currency ?? null
        }
      : null,
    monetization: associates
      ? {
          data_status: associates.data_status,
          period: associates.period,
          registered_clicks: associates.totals?.clicks ?? null,
          ordered_items: associates.totals?.ordered ?? null,
          shipped_items: associates.totals?.shipped ?? null,
          commission: associates.totals?.commission ?? null,
          commission_currency: 'EUR',
          conversion: associates.conversion || null,
          by_marketplace: associates.by_marketplace || [],
          unmapped_tracking_ids: associates.unmapped_tracking_ids || [],
          note: 'Geregistreerde marketplace-klik is geen verkoop en niet hetzelfde als een eigen gemeten uitgaande klik.'
        }
      : {
          data_status: 'NOT_MEASURED',
          reason: 'NO_OFFICIAL_MARKETPLACE_EXPORT',
          note: 'Zonder officiële Associates-export zijn verkochte eenheden en commissie niet meetbaar; ze worden niet geschat.'
        },
    first_party_outbound_clicks: outbound || { data_status: 'NOT_MEASURED' },
    traffic_reconciliation: reconciliation,
    coverage: coverage
      ? {
          data_status: 'MEASURED_FROM_ACTIVE_SET',
          canonical_parts: coverage.active_set?.canonical_parts ?? null,
          amazon_active: coverage.active_set?.amazon_active ?? null,
          ebay_active: coverage.active_set?.ebay_active ?? null,
          unique_parts_with_any_buy_option: coverage.active_set?.unique_parts_with_any_buy_option ?? null,
          priority_totals: coverage.priority_totals || null
        }
      : { data_status: 'NOT_MEASURED' },
    notes: [
      'Technische wijzigingen zijn geen bewijs van omzetgroei.',
      'Verkochte eenheden en commissie komen uitsluitend uit de officiële marketplace-rapportage.',
      'De eigen uitgaande klikmeting is geen marketplace-verkoop en vervangt die rapportage niet.'
    ]
  };
}
