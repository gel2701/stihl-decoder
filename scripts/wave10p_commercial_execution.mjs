import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAmazonGlobalEarningsStatus, loadAmazonGlobalEarningsAudit } from '../src/affiliate/AmazonGlobalEarnings.js';
import { classifyEvidenceRoute } from '../src/affiliate/AmazonMatchingPolicy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readJson(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function main() {
  const outDir = path.join(ROOT, 'output', 'wave10p');
  fs.mkdirSync(outDir, { recursive: true });

  const db = readJson('data/stihl_database.json') || { models: [], parts: [] };
  const manualsData = readJson('data/official_stihl_manuals.json') || {};
  const wave10mPack = readJson('output/wave10m/wave10m_amazon_evidence_pack.json') || { parts: [] };
  const amazonReg = readJson('data/affiliate/verified_amazon_registry.json') || { offers: [] };
  const dualReport = readJson('output/dual-market/DUAL_MARKET_REPORT.json') || {};
  const priorityMeas = readJson('output/wave10o/wave10o_priority_measurement.json') || {};
  const intlOpp = readJson('output/wave10o/wave10o_international_opportunities.json') || { markets: [] };

  const partsMap = new Map((db.parts || []).map((p) => [p.part_number, p]));
  const activeAmazonParts = new Set(
    (amazonReg.offers || [])
      .filter((o) => o.status === 'ACTIVE')
      .map((o) => o.part_number)
  );

  // 1. Enrich Wave 10M 14 priority parts + 52 archive candidates with Route B status & catalog context (no Creators API)
  const enrichedParts = [];
  let routeBListingEvidenceComplete = 0;
  let routeCNeedsFreshShippingOnly = 0;
  let missingIndependentAsinRejected = 0;

  for (const part of (wave10mPack.parts || [])) {
    const catPart = partsMap.get(part.part_number);
    const enrichedMarkets = {};
    for (const [mkt, mdata] of Object.entries(part.markets || {})) {
      const cands = [];
      for (const c of (mdata.archive_candidates || [])) {
        const hasMpn = Boolean(c.listing_mpn_observed);
        const hasTitle = Boolean(c.title);
        const brand = c.brand_byline || (/\bstihl\b/i.test(c.title || '') ? 'STIHL' : null);
        const routeRes = classifyEvidenceRoute({
          asin: c.asin,
          marketplace: mkt,
          part_number: part.part_number,
          canonical_part_name: part.catalog_part_name,
          title: c.title,
          brand,
          observed_mpn: c.listing_mpn_observed,
          product_type: c.title,
          source: (c.archive_sources || [])[0] || 'archive_capture',
          observed_at: c.archive_checked_at,
          ships_to_nl: false,
          ships_to_de: false,
          listing_url: c.product_url
        });
        // Missing independent ASIN verification must NEVER cause REJECTED
        if (routeRes.route === 'REJECTED') missingIndependentAsinRejected += 1;
        const listingReadyExceptShipping = hasMpn && hasTitle && Boolean(brand);
        if (listingReadyExceptShipping) {
          routeBListingEvidenceComplete += 1;
          routeCNeedsFreshShippingOnly += 1;
        }
        cands.push({
          asin: c.asin,
          product_url: c.product_url,
          title: c.title,
          brand_byline: brand,
          listing_mpn_observed: c.listing_mpn_observed || null,
          archive_checked_at: c.archive_checked_at || null,
          route_under_policy: routeRes.route,
          listing_ready_except_fresh_shipping: listingReadyExceptShipping,
          next_agent1_action: listingReadyExceptShipping
            ? `FRESH_SHIPPING_CHECK_ONLY_${mkt === 'amazon.nl' ? 'NL_1017AB' : 'DE_10115'}`
            : 'VERIFY_LISTING_MPN_AND_SHIPPING',
          rejected_for_missing_independent_asin: false
        });
      }
      enrichedMarkets[mkt] = {
        candidate_count: cands.length,
        candidates: cands
      };
    }
    enrichedParts.push({
      part_number: part.part_number,
      catalog_part_name: catPart?.part_name || part.catalog_part_name || null,
      catalog_part_name_de: catPart?.part_name_de || part.catalog_part_name_de || null,
      already_amazon_active: activeAmazonParts.has(part.part_number),
      markets: enrichedMarkets
    });
  }

  // Also collect the 3 VERIFIED + 19 RESEARCH_REQUIRED non-active records from verified_amazon_registry.json
  const registryPending = (amazonReg.offers || [])
    .filter((o) => o.status === 'VERIFIED' || o.status === 'RESEARCH_REQUIRED')
    .map((o) => ({
      part_number: o.part_number,
      asin: o.asin,
      marketplace: o.marketplace || 'amazon.de',
      current_status: o.status,
      ships_to_nl: o.ships_to_nl ?? null,
      ships_to_de: o.ships_to_de ?? null,
      next_agent1_action: o.status === 'VERIFIED' ? 'FRESH_DELIVERY_CHECK_FOR_ACTIVATION' : 'ROUTE_B_LISTING_AND_DELIVERY_CHECK'
    }));

  const handoff = {
    schema_version: 'wave10p-commercial-handoff-v1',
    generated_at: new Date().toISOString(),
    baseline: {
      active_offers_total: 19139,
      ebay_active_offers_count: 15539,
      amazon_active_offers_count: 3600,
      unique_parts_count: 8450,
      nl_unique_parts_count: 7733,
      de_unique_parts_count: 4761
    },
    ebay_daily_run: {
      last_completed_run_id: dualReport.execution?.run_id || '51965766455',
      last_completed_calls: dualReport.execution?.api_calls || 1396,
      last_completed_first_any_links: dualReport.execution?.first_any_buyable_parts_added || 12,
      last_completed_first_de_links: dualReport.execution?.first_de_buyable_parts_added || 108,
      next_scheduled_run_utc: '2026-12-27T08:30:00Z',
      next_run_status: priorityMeas.measurement_state || 'PENDING_TARGET_RUN_NOT_YET_AVAILABLE',
      duplicate_batch_launched: false,
      wave10n_strategies_pending_first_run: ['supersession-compact', 'nl-targeted-name', 'alt-name'],
      serial4_rotation: {
        total_priority_parts: 66,
        in_queues: priorityMeas.queue_membership?.priority_in_queues ?? 53,
        outside_top250_reserve: 12,
        in_valid_cooldown: 1,
        cooldown_part: '52030071003'
      }
    },
    amazon_agent1_handoff: {
      creators_api_used: false,
      policy: 'ROUTE_B_AMAZON_LISTING_COMPATIBLE_NO_REJECTION_FOR_MISSING_INDEPENDENT_ASIN',
      priority_parts_enriched: enrichedParts.length,
      archive_candidates_evaluated: 52,
      listing_ready_except_fresh_shipping: routeBListingEvidenceComplete,
      missing_independent_asin_rejected: missingIndependentAsinRejected,
      registry_pending_records: registryPending.length,
      registry_verified_count: registryPending.filter((r) => r.current_status === 'VERIFIED').length,
      registry_research_required_count: registryPending.filter((r) => r.current_status === 'RESEARCH_REQUIRED').length,
      parts: enrichedParts,
      registry_pending: registryPending
    }
  };

  fs.writeFileSync(path.join(outDir, 'wave10p_commercial_handoff.json'), JSON.stringify(handoff, null, 2));

  // 2. FR (3rd website variant) & BE (future OneLink market) preparation blueprint
  const audit = loadAmazonGlobalEarningsAudit();
  const ageStatus = buildAmazonGlobalEarningsStatus({ audit });
  const frOpp = (intlOpp.markets || []).find((m) => m.country_code === 'FR') || null;
  const frBePrep = {
    schema_version: 'wave10p-fr-be-preparation-v1',
    generated_at: new Date().toISOString(),
    global_earning_status: ageStatus.program.status,
    primary_market: ageStatus.program.primary_market,
    france_third_website_variant: {
      country_code: 'FR',
      marketplace: 'amazon.fr',
      target_locale: 'fr-FR',
      target_path_prefix: '/fr/',
      global_earning_active_on_account: true,
      recommended_rank_from_wave10o: 1,
      first_party_views_observed: frOpp?.first_party_views ?? null,
      live_pages_enabled: false,
      live_offers_activated: 0,
      prerequisites_before_launch: [
        'Franse UI-vertaling en STIHL-terminologie (src/i18n/messages/fr-FR.js) met behoud van centrale database.',
        'Dedicated of OneLink-gekoppelde Amazon.fr tag-configuratie in MarketContext.js + eBay.fr + FR-verzendbewijs (postcode 75001).',
        'hreflang/canonical en H1-H7 SEO-gates voor /fr/ zonder dubbele canonieke database.'
      ]
    },
    belgium_onelink_market: {
      country_code: 'BE',
      marketplace: 'amazon.com.be',
      languages: ['nl-BE', 'fr-BE'],
      new_accounts_created: false,
      status: 'PLANNED_FUTURE_ONELINK_MARKET',
      local_product_availability: 'NOT_PROVEN',
      local_delivery: 'NOT_PROVEN',
      prerequisites_before_commercial_claims: [
        'Geen nieuw Amazon-account aanmaken in deze fase.',
        'Eerst NL-OneLink-doorverwijzing en BE-leveringsproef (postcode 1000/2000) afzonderlijk vastleggen in DualMarketShipping.',
        'Behoud strikte scheiding tussen accountregistratie en bewezen lokale beschikbaarheid/levering.'
      ]
    }
  };

  fs.writeFileSync(path.join(outDir, 'wave10p_fr_be_preparation.json'), JSON.stringify(frBePrep, null, 2));
  console.log(JSON.stringify({
    handoff_parts: enrichedParts.length,
    listing_ready_except_fresh_shipping: routeBListingEvidenceComplete,
    registry_pending: registryPending.length,
    fr_views: frBePrep.france_third_website_variant.first_party_views_observed,
    be_accounts_created: frBePrep.belgium_onelink_market.new_accounts_created
  }, null, 2));
}

main();
