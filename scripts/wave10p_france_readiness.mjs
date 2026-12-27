#!/usr/bin/env node
/**
 * Wave 10P — France market readiness measurement and proposal.
 *
 * Read-only. Uses only available first-party analytics and the local GSC
 * export. No French pages are built, no Amazon.fr tracking ID is invented and
 * no French ACTIVE offer is created. A redirect is never treated as
 * compatibility or delivery proof.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave10p');
const OUT_PATH = path.join(OUT_DIR, 'france_readiness.json');
const ANALYTICS_URL = 'https://www.stihldecoder.nl/api/database-monitor/analytics-summary.json';
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const VERSION_URL = 'https://www.stihldecoder.nl/api/version';
const GSC_PATH = path.join(ROOT, 'data', 'gsc', 'gsc_export_2026-11-02_2026-11-29.json');
const GSC_BASELINE_PATH = path.join(ROOT, 'data', 'gsc', 'phase104_keyword_baseline.json');

const FRENCH_TERMS = [
  'tronconneuse', 'tronçonneuse', 'tronconneuses', 'tronçonneuses',
  'numero de serie', 'numéro de série', 'numéro de serie', 'numéro',
  'vue éclatée', 'vue eclatee', 'éclaté', 'eclate',
  'pièce', 'pièces', 'piece', 'pieces', 'rechange', 'bougie', 'filtre',
  'chaine', 'chaîne', 'guide', 'entretien', 'combien', 'quelle', 'quel',
  'pour stihl', 'stihl france', 'modele', 'modèle', 'tondeuse',
  'taille-haie', 'souffleur', 'debroussailleuse', 'débroussailleuse',
  'tronçonneuses stihl', 'stihl fr'
];

const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};

function detectFrench(row) {
  const q = String(row?.query || '').toLowerCase();
  const hits = FRENCH_TERMS.filter((term) => q.includes(term));
  return { isFrenchLike: hits.length > 0, hits };
}

async function main() {
  const [analyticsRes, buyableRes, versionRes] = await Promise.all([
    fetch(ANALYTICS_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) }),
    fetch(BUYABLE_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) }),
    fetch(VERSION_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) })
  ]);
  if (!analyticsRes.ok) throw new Error(`analytics summary HTTP ${analyticsRes.status}`);
  if (!buyableRes.ok) throw new Error(`buyable snapshot HTTP ${buyableRes.status}`);
  if (!versionRes.ok) throw new Error(`version HTTP ${versionRes.status}`);
  const analytics = await analyticsRes.json();
  const buyable = await buyableRes.json();
  const version = await versionRes.json();
  const gsc = readJson(GSC_PATH, {});
  const baseline = readJson(GSC_BASELINE_PATH, {});
  const rows = Array.isArray(gsc.rows) ? gsc.rows : [];
  const queryRows = Array.isArray(baseline.queries) ? baseline.queries : rows.map((r) => ({
    query: Array.isArray(r) ? r[0] : r.query,
    clicks: Array.isArray(r) ? r[1] : r.clicks,
    impressions: Array.isArray(r) ? r[2] : r.impressions,
    average_position: Array.isArray(r) ? r[3] : r.average_position
  }));

  const viewsByCountry = analytics?.by_visitor_country?.views || {};
  const clicksByCountry = analytics?.by_visitor_country?.clicks || {};
  const totalViews = Object.values(viewsByCountry).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const knownCountryViews = Object.entries(viewsByCountry)
    .filter(([code]) => code !== 'UNKNOWN')
    .reduce((sum, [, value]) => sum + (Number(value) || 0), 0);
  const frViews = Number(viewsByCountry.FR) || 0;
  const candidateCountries = ['FR', 'GB', 'PL', 'ES', 'IT', 'SE'];
  const othersFive = ['GB', 'PL', 'ES', 'IT', 'SE'].reduce((sum, code) => sum + (Number(viewsByCountry[code]) || 0), 0);
  const windows = analytics?.by_time_window || {};
  const windowFor = (name) => {
    const row = windows[name] || null;
    if (!row) return null;
    return {
      real_events: row.real_events ?? null,
      by_visitor_country: row.by_visitor_country || null,
      note: Object.keys(row.by_visitor_country || {}).length === 0
        ? 'Geen landenverdeling in dit tijdvenster beschikbaar; alleen de all-time landenverdeling is gevuld.'
        : null
    };
  };

  const dimensions = Array.isArray(gsc.dimensions) ? gsc.dimensions : [];
  const countryDimension = dimensions.includes('country') || dimensions.includes('countries');
  const frenchLikeQueries = queryRows
    .map((row) => ({ ...row, ...detectFrench(row) }))
    .filter((row) => row.isFrenchLike)
    .sort((a, b) => (Number(b.impressions) || 0) - (Number(a.impressions) || 0));
  const highConfidenceFrench = frenchLikeQueries.filter((row) => row.hits.some((term) =>
    ['tronconneuse', 'tronçonneuse', 'numéro de série', 'numero de serie', 'vue éclatée', 'vue eclatee', 'pièces', 'piece', 'éclaté', 'eclate', 'taille-haie', 'débroussailleuse', 'debroussailleuse', 'tondeuse', 'stihl fr'].includes(term)
  ));
  const serialRows = queryRows.filter((row) => /serie|serienummer|seriennummer|serial/.test(String(row.query || '').toLowerCase()));
  const serialFrench = serialRows.filter((row) => detectFrench(row).isFrenchLike);

  const languageSignals = queryRows.reduce((acc, row) => {
    const key = row.language_signal || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const intents = queryRows.reduce((acc, row) => {
    const key = row.search_intent || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  const topModels = Array.isArray(analytics?.by_model_ctr)
    ? [...analytics.by_model_ctr]
      .filter((row) => Number(row.views) > 0)
      .sort((a, b) => Number(b.views) - Number(a.views))
      .slice(0, 15)
      .map((row) => ({ model: row.model, views: row.views, clicks: row.clicks, scope: 'ALL_COUNTRIES_NOT_FR_ONLY' }))
    : [];

  const deliveryMarketsByPart = buyable?.delivery_markets_by_part || {};
  const frDeliveryParts = Object.entries(deliveryMarketsByPart)
    .filter(([, list]) => Array.isArray(list) && list.map((v) => String(v).toLowerCase()).includes('fr'));
  const frProof = {
    production_markets_supported: [...new Set(Object.values(deliveryMarketsByPart).flat().map((v) => String(v).toLowerCase()))].sort(),
    parts_with_fr_delivery_proof: frDeliveryParts.length,
    status: frDeliveryParts.length > 0 ? 'MEASURED' : 'NOT_PROVEN_NO_FR_DELIVERY_EVIDENCE',
    note: 'De productie-buyablesnapshot kent leveringsmarkten NL en DE. Levering naar Frankrijk is niet gemeten en een Amazon.fr-doorverwijzing is geen leverings- of compatibiliteitsbewijs.'
  };

  const output = {
    schema_version: 'wave10p-france-readiness-v1',
    generated_at: new Date().toISOString(),
    production: {
      commit: version.commit || null,
      deployed_at: version.deployed_at || null,
      environment: version.environment || null
    },
    sources: {
      analytics_url: ANALYTICS_URL,
      analytics_generated_at: analytics?.generatedAt || null,
      analytics_source: analytics?.source || null,
      telemetry_read: analytics?.telemetry_read || null,
      gsc_file: 'data/gsc/gsc_export_2026-11-02_2026-11-29.json',
      gsc_property: gsc.property || null,
      gsc_period: { start: gsc.start_date || null, end: gsc.end_date || null },
      gsc_data_state: gsc.data_state || null,
      gsc_dimensions: dimensions,
      gsc_row_count: queryRows.length,
      buyable_url: BUYABLE_URL
    },
    first_party: {
      fr_views_all_time: frViews,
      total_views_all_countries_unweighted: totalViews,
      known_country_views: knownCountryViews,
      fr_share_of_known_country_views_pct: knownCountryViews > 0 ? Number(((frViews / knownCountryViews) * 100).toFixed(3)) : null,
      candidate_country_views: Object.fromEntries(candidateCountries.map((code) => [code, Number(viewsByCountry[code]) || 0])),
      fr_vs_other_five_candidates: { fr: frViews, other_five_sum: othersFive, ratio: othersFive > 0 ? Number((frViews / othersFive).toFixed(2)) : null },
      fr_recorded_clicks: Number.isFinite(Number(clicksByCountry.FR)) ? Number(clicksByCountry.FR) : null,
      clicks_unknown_all: Number(clicksByCountry.UNKNOWN) || 0,
      organic_visitors_status: analytics?.organic_visitors?.data_status || 'NOT_MEASURED',
      organic_visitors: analytics?.organic_visitors?.organic_visitors ?? null,
      measurement_note: 'De all-time landenverdeling komt uit geanonimiseerde first-party analytics (grove 2-letter proxyheader, geen IP-opslag). Het exacte meetvenster van de all-time aggregatie is de volledige analytics-database (telemetry_read.db_row_count); de per-landenverdeling is niet per 24u/7d/28d/30d/90d uitgesplitst.',
      windows: {
        daily_24h: windowFor('daily_24h'),
        weekly_7d: windowFor('weekly_7d'),
        window_28d: windowFor('window_28d'),
        monthly_30d: windowFor('monthly_30d'),
        window_90d: windowFor('window_90d')
      },
      reliability: {
        status: 'LOW_TO_MODERATE',
        reasons: [
          'First-party proxylanden zijn grof (2 letters) en niet geverifieerd tegen GA4 of GSC-land.',
          'De FR-telling is een paginaweergavesignaal, geen unieke organische bezoekerssessie.',
          'Er is geen landenpagina-crosstab beschikbaar; populaire FR-pagina\'s kunnen niet uit de summary worden afgeleid.',
          'De lokale GSC-export heeft alleen de query-dimensie en dekt 2–29 november 2026; een decembermeting ontbreekt.'
        ]
      }
    },
    gsc: {
      country_dimension_available: countryDimension,
      available_dimensions: dimensions,
      period: { start: gsc.start_date || null, end: gsc.end_date || null },
      property_totals: gsc.property_totals || baseline?.measurement || null,
      language_signals: languageSignals,
      search_intents: intents,
      french_like_queries_count: frenchLikeQueries.length,
      high_confidence_french_queries_count: highConfidenceFrench.length,
      high_confidence_french_queries: highConfidenceFrench.slice(0, 25).map((row) => ({
        query: row.query,
        impressions: row.impressions,
        clicks: row.clicks,
        average_position: row.average_position,
        language_signal: row.language_signal,
        matched_terms: row.hits
      })),
      serial_number_queries_total: serialRows.length,
      serial_number_queries: serialRows.map((row) => ({
        query: row.query,
        impressions: row.impressions,
        clicks: row.clicks,
        language_signal: row.language_signal,
        search_intent: row.search_intent
      })),
      french_serial_number_demand: serialFrench.length > 0 ? 'OBSERVED_LIMITED' : 'NOT_OBSERVED_IN_LOCAL_GSC_EXPORT',
      country_note: countryDimension
        ? 'GSC-landdimensie aanwezig.'
        : 'De GSC-export bevat alleen query; er zijn geen Franse vertoningen/kliks per land. Franse zoekvraag is alleen indirect meetbaar via Franstalige zoektermen en moet met een GSC-landenexport of GA4-landenrapport worden bevestigd.'
    },
    popular_pages: {
      fr_specific_pages_status: 'NOT_AVAILABLE_NO_COUNTRY_PAGE_CROSSTAB',
      fr_specific_pages: [],
      top_models_all_countries_not_fr: topModels,
      note: 'De analytics-summary levert paginaweergaven per paginatype en model-CTR over alle landen, maar geen pagina- of modellijst per bezoekersland. Franse top-pagina\'s zijn daarom niet te meten met de huidige export.'
    },
    amazon_fr: {
      commission_country_confirmed: true,
      source: 'Wave 10O Global Earning + eigenaarbevestiging PartnerNet 2026-12-27 (parallelle Wave 10P-update PR #544): Global Earning 10/10 landen actief, NL primaire markt.',
      global_earning_status: 'CONFIRMED_10_OF_10_COUNTRIES_ACTIVE',
      global_earning_verified_on: '2026-12-27',
      primary_market: 'NL',
      website_language_enabled: false,
      tracking_id_configured: false,
      covered_by_primary_nl_global_earning: true,
      enrollment_status: 'CONFIRMED_VIA_PRIMARY_NL_GLOBAL_EARNING',
      exact_match_status: 'PER_LINK_SETTING_IN_SITESTRIPE_GETLINK_NOT_AUDITED_FOR_ALL_LINKS',
      local_product_availability: 'NOT_PROVEN',
      local_delivery: 'NOT_PROVEN',
      proven_product_availability: false,
      proven_delivery_to_fr: false,
      proven_redirects_or_commissions: 0,
      observed_fr_commissions: 'NOT_MEASURED_NO_FR_COMMISSION_REPORT',
      status: 'POTENTIAL_ONLY',
      note: 'Global Earning is op 27-12-2026 door de eigenaar in PartnerNet bevestigd voor 10/10 landen; bestaande NL-links worden internationaal ondersteund en Frankrijk heeft geen aparte tracking-ID. Dat bewijst geen lokale Franse productbeschikbaarheid, levering of waargenomen Franse commissies. Een internationale doorverwijzing is geen compatibiliteits- of leveringsbewijs en mag nooit als Franse ACTIVE-aanbieding worden opgeslagen.'
    },
    delivery_to_france: frProof,
    proposal: {
      status: 'PROPOSAL_ONLY_NOT_BUILT',
      route_prefix: '/fr/',
      language: 'fr-FR',
      hreflang: ['fr-FR', 'nl-NL', 'de-DE', 'x-default'],
      canonical_rule: 'Eén canonieke Franse URL per model/onderdeel; geen taalparameter of duplicaat van de centrale database.',
      reuse: [
        { component: 'Centrale machinedatabase', source: 'data/stihl_database.json + bestaande machine-resolvers', reuse: 'Ongewijzigd; alleen presentatie en terminologie via een Franse localizer.' },
        { component: 'Serienummerdatabase en decoders', source: 'bestaande serienummer-/paspoortmodules inclusief officiële reeksen en ankers', reuse: 'Zelfde resolvers en bewijsstatus; geen Franse kopie van data.' },
        { component: 'Onderdeeldatabase en fitments', source: 'data/parts_catalog.json, canonieke fitments, productidentiteitsindex', reuse: 'Zelfde 18.480 onderdelen en fitments; Franse namen alleen als presentatielaag.' },
        { component: 'Compatibiliteitsgegevens', source: 'bestaande compatibiliteits- en bewijsregels (Compatibility First)', reuse: 'Geen versoepeling; \"Compatibilité confirmée\" alleen waar de bestaande engine dit toestaat.' },
        { component: 'Onderhoudshandleidingen', source: 'data/maintenance_commerce.json, officiële manuals registry', reuse: 'Zelfde officiële documenten en onderdeelkoppelingen; Franse labels via vertaling.' },
        { component: 'Machinepaspoort en Machinegarage', source: 'StihlPassportGenerator, MachineGarage, PassportMaintenanceIntelligence', reuse: 'Zelfde local-first opslag en logica; Franse localizer zoals de bestaande Duitse localizer, zonder nieuwe backend.' },
        { component: 'VideoCommerceRegistry', source: 'src/video/VideoCommerceRegistry.js', reuse: 'Zelfde centrale video-registry en toewijzing; alleen Franse UI-teksten/consentmelding.' },
        { component: 'Affiliate-infrastructuur', source: 'MarketContext, affiliate providers, ProductionAdmission, Two-Gate', reuse: 'Bestaande engine; FR is pas een markt na bewezen FR-levering en een apart geconfigureerde tracking-ID.' }
      ],
      required_before_publication: [
        'Bevestig FR-verkeer met GSC-landenexport (FR) en GA4-landenrapport over een bekend venster; leg periode en betrouwbaarheid vast.',
        'Bevestig Franse zoekvraag en top machine-/onderdeelpagina\'s met landspecifieke data.',
        'Global Earning 10/10 is op 27-12-2026 bevestigd (NL primaire markt, bestaande links internationaal ondersteund); controleer per link de Exact match-schakelaar en bevestig lokale Franse productbeschikbaarheid en levering. Er is geen aparte Amazon.fr-tracking-ID; France wordt via de primaire NL Global Earning gedekt.',
        'Lever bewezen levering naar Frankrijk per aanbieding (bestaande engine/DualMarketShipping) en keur FR-marktregels goed voordat er FR ACTIVE-aanbiedingen komen.',
        'Leg Franse vertaling, juridische teksten, cookie-/consenttekst en hreflang/canonical vast; voer parity-tests uit zoals NL/DE.',
        'Bouw pas daarna een gefaseerde /fr/-variant; geen Franse ACTIVE-aanbiedingen op basis van uitsluitend internationale Amazon-doorverwijzing.'
      ],
      phases: [
        { phase: 0, name: 'Validatie', scope: 'GSC-landenexport, GA4, FR-zoekvraag en FR-leveringsproef; geen publieke FR-pagina\'s.' },
        { phase: 1, name: 'Localizer en fundament', scope: 'Franse vertaallaag, taal/router, hreflang/canonical en read-only machine-/serienummer-/onderdeelpagina\'s zonder affiliate-ACTIVATIE.' },
        { phase: 2, name: 'Commerciële ontdekking', scope: 'Alleen bewezen FR-levering en lokale beschikbaarheid; bestaande affiliate-engine, Global Earning via de primaire NL-markt en Two-Gate ongewijzigd; geen aparte FR ACTIVE-aanbiedingen op basis van alleen een internationale doorverwijzing.' },
        { phase: 3, name: 'Uitrol en meting', scope: 'Indexatiegates, sitemap, parity-tests en conversiemeting; uitbreiding alleen na gemeten FR-resultaten.' }
      ],
      estimated_reuse_not_estimated_effort: 'Geen nieuwe database of tweede affiliate-engine; hergebruik van bestaande NL/DE-modules staat voorop.',
      not_built_in_wave10p: true
    },
    decision: {
      country: 'FR',
      recommendation: 'FR is de eerste kandidaat voor een derde markt op basis van 916 first-party paginaweergaven. Bouw nog geen /fr/-site en maak geen Franse ACTIVE-aanbiedingen zonder aparte eigenaarstoestemming en bewezen FR-verkeer, FR-levering en FR-tracking-ID.',
      first_priority: 'Valideer de 916 FR-paginaweergaven en Franse zoekvraag met GSC-landen- en GA4-data; bevestig daarna FR-levering en lokale productbeschikbaarheid (Global Earning 10/10 is al bevestigd).'
    }
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({
    output: path.relative(ROOT, OUT_PATH),
    fr_views: frViews,
    candidate_views: output.first_party.candidate_country_views,
    gsc_rows: queryRows.length,
    high_confidence_french_queries: highConfidenceFrench.length,
    fr_delivery_parts: frDeliveryParts.length
  }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
