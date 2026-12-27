/**
 * Phase 104 — Public Database Monitor for STIHLDecoder.nl
 *
 * Publiceert uitsluitend dekking in aantallen: hoeveel modellen, onderdelen en
 * gecontroleerde aanbiedingen de database bevat, en wanneer de gegevens voor het
 * laatst zijn bijgewerkt. Geen individuele serienummers, geen klantgegevens en
 * geen verzonnen groeicijfers.
 */

import { renderSeoMeta } from './SeoMeta.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { DATABASE_MONITOR_PATH, PRIMARY_ORIGIN, SITE_AUTHOR } from '../config.js';

function formatCount(value) {
  if (!Number.isFinite(value)) return 'Niet gemeten';
  return value.toLocaleString('nl-NL');
}

function formatDate(isoValue) {
  if (!isoValue) return 'Niet gemeten';
  return isoValue.slice(0, 10);
}

function renderOfficialSerialCoverageSection(coverage) {
  if (!coverage) return '';
  const parity = coverage.json_sqlite_parity;
  const parityLabel = parity ? (parity.parity ? 'Ja' : 'Nee') : 'Niet gemeten';
  const rows = [
    ['individually-verified', 'Individueel officieel geverifieerde serienummers', coverage.individually_verified_serials, 'Totaal aantal officiële ankers met een positieve productlookup (bestaand + nieuw).'],
    ['new-individual-anchors', 'Nieuwe individuele officiële ankers', coverage.new_individual_official_anchors, 'Nieuwe positieve API-waarnemingen, additief toegevoegd zonder bestaande ankers te overschrijven.'],
    ['existing-individual-anchors', 'Bestaande individuele officiële ankers', coverage.existing_individual_official_anchors, 'Ongewijzigde ankers uit de productiebaseline.'],
    ['supported-ranges', 'Onderbouwde serienummerreeksen', coverage.supported_serial_ranges, 'Niveau-B reeksen, afzonderlijk bewaard van individuele officiële ankers.'],
    ['unique-range-serials', 'Unieke serienummers binnen reeksen', coverage.unique_serials_in_supported_ranges, 'Serienummers die door een onderbouwde reeks worden gedekt.'],
    ['covered-models', 'Gedekte modellen', coverage.covered_models, `${formatCount(coverage.covered_canonical_models)} gekoppeld aan een canoniek model, ${formatCount(coverage.covered_variants)} varianten, ${formatCount(coverage.range_only_models)} reeks-only modellen.`],
    ['resolved-conflicts', 'Opgeloste conflicten', coverage.resolved_conflicts, 'Expliciet verwerkte model- en variantconflicten.'],
    ['remaining-conflicts', 'Resterende conflicten', coverage.remaining_conflicts, 'Conflicten die nog niet zijn opgelost.'],
    ['new-recognition', 'Nieuwe herkenningsmogelijkheden t.o.v. productiebaseline', coverage.new_recognition_capability_vs_production_baseline, 'Netto nieuwe model-specifieke serienummers buiten de productiebaseline.'],
    ['overlap-not-double-counted', 'Ankers binnen reeksen (niet dubbel geteld)', coverage.anchors_and_ranges_overlap_not_double_counted, 'Individuele ankers die binnen een reeks vallen, worden niet als extra uniek serienummer geteld.'],
    ['identifiable-union', 'Unieke herkenbare serienummers via ankers of reeksen', coverage.unique_serials_identifiable_via_anchors_or_ranges, 'Unie van onderbouwde reeksen en individuele ankers daarbuiten.'],
    ['json-sqlite-parity', 'JSON/SQLite-pariteit', parityLabel, parity ? `Ankers ${formatCount(parity.sqlite_anchors)}, reeksen ${formatCount(parity.sqlite_ranges)}, reeksnummers ${formatCount(parity.sqlite_range_serials)}.` : 'SQLite-tellingen niet beschikbaar.']
  ];
  return `<section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4" data-database-coverage="official-serial-evidence">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Serienummerbewijs: officiële ankers en onderbouwde reeksen</h2>
      <p class="text-2xs text-gray-400 leading-relaxed">Individuele officiële verificatie (niveau A) staat los van onderbouwde serienummerreeksen (niveau B). Een reeksmatch is een modelsuggestie en geen individuele STIHL-verificatie.</p>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        ${rows.map(([key, label, value, note]) => `<div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3 space-y-1" data-official-serial-metric="${key}">
          <span class="text-2xs font-bold uppercase tracking-wide text-gray-400 block">${label}</span>
          <span class="text-xl font-black text-white font-mono block">${typeof value === 'number' ? formatCount(value) : value}</span>
          <span class="text-2xs text-gray-400 block leading-relaxed">${note}</span>
        </div>`).join('')}
      </div>
    </section>`;
}

function buildMetricCards(stats) {
  return [
    {
      key: 'models',
      label: 'Modellen in de database',
      value: stats.modelCount,
      note: 'Canonieke modelrecords, inclusief modellen zonder gepubliceerde onderdelenkaart.'
    },
    {
      key: 'canonical-parts',
      label: 'Canonieke onderdeelnummers',
      value: stats.canonicalPartCount,
      note: 'Unieke 11-cijferige STIHL-onderdeelnummers in de onderdelen catalogus.'
    },
    {
      key: 'model-part-links',
      label: 'Model-onderdeelkoppelingen',
      value: stats.modelPartFitmentCount,
      note: 'Gekoppelde combinaties van model, tekeningpositie en onderdeelnummer.'
    },
    {
      key: 'seo-parts',
      label: 'Geïndexeerde onderdeelpagina\'s',
      value: stats.indexableSeoPartCount,
      note: 'Onderdeelnummers die volgens de bestaande indexatieregels indexeerbaar zijn.'
    },
    {
      key: 'sitemap',
      label: 'Sitemap-URL\'s',
      value: stats.sitemapUrlCount,
      note: 'Alle canonieke URL\'s die de sitemap op dit moment publiceert.'
    },
    {
      key: 'amazon-verified',
      label: 'Geverifieerde Amazon-records',
      value: stats.verifiedAmazonOfferCount,
      note: 'Records die de bestaande Two-Gate- en bewijscontroles hebben doorlopen. Niet elk record is een actieve aanbieding.'
    },
    {
      key: 'amazon-active',
      label: 'Actief getoonde Amazon-aanbiedingen',
      value: stats.activeAmazonOfferCount,
      note: 'Records die op dit moment volgens de bestaande runtime-regels getoond mogen worden, na de marketplace- en verzendcontroles.'
    },
    {
      key: 'amazon-local-default',
      label: 'Amazon-aanbiedingen op de lokale-marktplaatsregel',
      value: stats.amazonLocalMarketplaceDefaultOfferCount,
      note: 'Aanbiedingen op de lokale Amazon-marktplaats (Amazon.nl voor NL, Amazon.de voor DE) die leverbaar zijn op de eigenaarregel LOCAL_MARKETPLACE_DEFAULT. Hiervoor is geen aparte verzendcontrole of leveringswaarneming vastgelegd.'
    },
    {
      key: 'ebay-active',
      label: 'Actieve eBay-aanbiedingen',
      value: stats.ebayActiveOffers,
      note: 'Aanbiedingen met een bewezen matchtype en bevestigde verzending naar Nederland.'
    },
    {
      key: 'buyable-parts',
      label: 'Onderdelen met directe koopmogelijkheid',
      value: stats.uniquePartsWithBuyOption,
      note: 'Unieke canonieke onderdeelnummers met minimaal één actieve Amazon- of eBay-aanbieding. Dubbeltellingen tussen marketplaces zijn eruit gefilterd.'
    },
    {
      key: 'official-fitments',
      label: 'Model-onderdeelkoppelingen met officiële STIHL-bron',
      value: stats.officiallySourcedFitmentCount,
      note: 'Deel van de model-onderdeelkoppelingen met een officiële STIHL-bron als bewijs; de overige koppelingen rusten op één gestructureerde onderdelenbron.'
    },
    {
      key: 'categories',
      label: 'Gepubliceerde categorieën',
      value: stats.categoryCount,
      note: 'Machinecategorieën met een publieke categoriepagina.'
    }
  ];
}

export function renderDatabaseMonitorHtml(stats, baseUrl = PRIMARY_ORIGIN) {
  const canonicalUrl = `${baseUrl}${DATABASE_MONITOR_PATH}`;
  const metrics = Array.isArray(stats?.metrics) ? stats.metrics : buildMetricCards(stats || {});

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: 'Database Monitor', url: DATABASE_MONITOR_PATH }
  ];

  const datasetJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'STIHLDecoder database dekking',
    description: 'Publieke dekking van de STIHLDecoder database in aantallen: modellen, canonieke onderdeelnummers, model-onderdeelkoppelingen en gecontroleerde aanbiedingen.',
    url: canonicalUrl,
    isAccessibleForFree: true,
    creator: {
      '@type': 'Organization',
      name: 'STIHLDecoder.nl',
      url: baseUrl
    },
    author: {
      '@type': 'Person',
      name: SITE_AUTHOR.name,
      url: `${baseUrl}${SITE_AUTHOR.path}`
    },
    variableMeasured: metrics
      .filter((metric) => Number.isFinite(metric.value))
      .map((metric) => ({
        '@type': 'PropertyValue',
        name: metric.label,
        value: metric.value
      }))
  };
  if (stats?.lastDataUpdateIso) {
    datasetJsonLd.dateModified = stats.lastDataUpdateIso;
  }

  const seoMetaHtml = renderSeoMeta({
    title: 'STIHLDecoder Database Monitor: dekking, onderdelen & aanbiedingen',
    description: 'Actuele dekking van de STIHLDecoder database in aantallen: modellen, canonieke onderdeelnummers, model-onderdeelkoppelingen, gecontroleerde aanbiedingen en de datum van de laatste gegevensupdate.',
    canonicalUrl,
    ogType: 'website',
    jsonLdData: datasetJsonLd
  });

  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);

  const metricCardsHtml = metrics.map((metric) => `
      <div class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-1" data-database-metric="${metric.key}">
        <span class="text-2xs font-bold uppercase tracking-wide text-gray-400 block">${metric.label}</span>
        <span class="text-2xl font-black text-white font-mono block">${formatCount(metric.value)}</span>
        <span class="text-2xs text-gray-400 block leading-relaxed">${metric.note}</span>
      </div>`).join('');

  const sourceRowsHtml = (Array.isArray(stats?.sources) ? stats.sources : []).map((source) => `
        <tr class="border-t border-gray-800">
          <td class="py-2 pr-3 text-gray-200 font-semibold">${source.label}</td>
          <td class="py-2 pr-3 font-mono text-2xs text-gray-400">${source.file}</td>
          <td class="py-2 pr-3 text-2xs text-gray-400">${formatDate(source.updatedAt)}</td>
          <td class="py-2 text-2xs text-gray-400">${source.description}</td>
        </tr>`).join('');

  const unavailable = Array.isArray(stats?.unavailable) ? stats.unavailable : [];
  const unavailableHtml = unavailable.length > 0
    ? `
      <p class="text-2xs text-amber-300 leading-relaxed">
        Niet gemeten op dit moment: ${unavailable.join(', ')}. Deze onderdelen worden expliciet als
        "niet gemeten" benoemd en niet als nul gepresenteerd.
      </p>`
    : `
      <p class="text-2xs text-emerald-300 leading-relaxed">
        Alle cijfers op deze pagina zijn berekend uit de bestaande databestanden; er is niets als nul
        aangenomen.
      </p>`;

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>

  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div>
          <span class="text-xl font-bold tracking-tight text-white flex items-center gap-2">
            STIHL Decoder
            <span class="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">Database Monitor</span>
          </span>
          <p class="text-xs text-gray-400">Publieke dekking van de database</p>
        </div>
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Zoeken</a>
    </div>
  </header>

  <main id="main-content" class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-8">

    ${breadcrumbsHtml}

    <header class="space-y-3">
      <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
        Database Monitor · aantallen, geen persoonsgegevens
      </span>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        STIHLDecoder Database Monitor
      </h1>
      <p class="text-sm text-gray-200 leading-relaxed max-w-3xl" data-database-monitor-answer="phase104b">
        Deze monitor toont hoeveel gegevens de STIHLDecoder database werkelijk bevat: ${formatCount(stats?.modelCount)} modellen,
        ${formatCount(stats?.canonicalPartCount)} canonieke onderdeelnummers, ${formatCount(stats?.modelPartFitmentCount)} model-onderdeelkoppelingen,
        ${formatCount(stats?.verifiedAmazonOfferCount)} geverifieerde Amazon-records waarvan ${formatCount(stats?.activeAmazonOfferCount)} actief getoond,
        ${formatCount(stats?.ebayActiveOffers)} actieve eBay-aanbiedingen en ${formatCount(stats?.uniquePartsWithBuyOption)} onderdelen met een directe koopmogelijkheid.
        De cijfers worden bij elk bezoek uit de bestaande databestanden berekend en zijn voor het laatst bijgewerkt op
        ${stats?.lastDataUpdate || 'een niet gemeten datum'}. Ontbrekende gegevens worden als "niet gemeten" benoemd en niet als nul gepresenteerd.
      </p>
    </header>

    <section class="space-y-4">
      <h2 class="text-2xl font-black border-b border-gray-800 pb-2 text-white flex items-center justify-between">
        <span>Dekking in aantallen</span>
        <span class="text-xs text-gray-400 font-normal">Laatste gegevensupdate: ${stats?.lastDataUpdate || 'Niet gemeten'}</span>
      </h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        ${metricCardsHtml}
      </div>
      ${unavailableHtml}
    </section>

    ${renderOfficialSerialCoverageSection(stats?.officialSerialCoverage)}

    ${stats?.dualMarket ? `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4" data-database-coverage="dual-market">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Dual Market Dekking (NL + DE)</h2>
      <div class="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3" data-dual-metric="nl-unique">
          <span class="text-2xs text-gray-400 block">Koopbaar NL</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(stats.dualMarket.nl?.unique_parts)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3" data-dual-metric="de-unique">
          <span class="text-2xs text-gray-400 block">Koopbaar DE</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(stats.dualMarket.de?.unique_parts)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3" data-dual-metric="both-countries">
          <span class="text-2xs text-gray-400 block">In beide landen</span>
          <span class="text-lg font-black text-emerald-300 font-mono">${formatCount(stats.dualMarket.overlap?.both_countries_unique_parts)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3" data-dual-metric="nl-only">
          <span class="text-2xs text-gray-400 block">Uitsluitend NL</span>
          <span class="text-lg font-black text-gray-200 font-mono">${formatCount(stats.dualMarket.overlap?.nl_only_unique_parts)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3" data-dual-metric="de-only">
          <span class="text-2xs text-gray-400 block">Uitsluitend DE</span>
          <span class="text-lg font-black text-gray-200 font-mono">${formatCount(stats.dualMarket.overlap?.de_only_unique_parts)}</span>
        </div>
      </div>
      <table class="w-full text-xs text-left">
        <thead>
          <tr class="text-2xs uppercase tracking-wide text-gray-400">
            <th class="pb-2 pr-3">Markt</th>
            <th class="pb-2 pr-3">Amazon-onderdelen (aanbiedingen)</th>
            <th class="pb-2 pr-3">eBay-onderdelen (aanbiedingen)</th>
            <th class="pb-2">Totaal unieke onderdelen</th>
          </tr>
        </thead>
        <tbody>
          <tr class="border-t border-gray-800">
            <td class="py-2 pr-3 text-gray-200 font-semibold">Nederland (NL · 1017AB)</td>
            <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(stats.dualMarket.nl?.amazon_unique_parts)} (${formatCount(stats.dualMarket.nl?.amazon_offers)})</td>
            <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(stats.dualMarket.nl?.ebay_unique_parts)} (${formatCount(stats.dualMarket.nl?.ebay_offers)})</td>
            <td class="py-2 font-mono text-white font-bold">${formatCount(stats.dualMarket.nl?.unique_parts)}</td>
          </tr>
          <tr class="border-t border-gray-800">
            <td class="py-2 pr-3 text-gray-200 font-semibold">Duitsland (DE · 10115)</td>
            <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(stats.dualMarket.de?.amazon_unique_parts)} (${formatCount(stats.dualMarket.de?.amazon_offers)})</td>
            <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(stats.dualMarket.de?.ebay_unique_parts)} (${formatCount(stats.dualMarket.de?.ebay_offers)})</td>
            <td class="py-2 font-mono text-white font-bold">${formatCount(stats.dualMarket.de?.unique_parts)}</td>
          </tr>
        </tbody>
      </table>
      <p class="text-2xs text-gray-400 leading-relaxed" data-dual-cross-border>
        Bevestigde internationale leveringen: eBay beide landen ${formatCount(stats.dualMarket.cross_border?.ebay_dual_market_offers)},
        eBay DE→NL ${formatCount(stats.dualMarket.cross_border?.ebay_de_confirmed_to_nl)},
        eBay NL→DE ${formatCount(stats.dualMarket.cross_border?.ebay_nl_confirmed_to_de)},
        geprojecteerde kruis-marktplaatsen ${formatCount(stats.dualMarket.cross_border?.ebay_cross_market_projected_offers)},
        Amazon DE→NL ${formatCount(stats.dualMarket.cross_border?.amazon_de_confirmed_to_nl)},
        Amazon gedeelde ASIN's beide landen ${formatCount(stats.dualMarket.cross_border?.amazon_dual_market_offers)}.
      </p>
      <p class="text-2xs text-gray-400 leading-relaxed" data-dual-delivery-policy="LOCAL_MARKETPLACE_DEFAULT">
        Amazon.nl geldt als lokale marktplaats voor Nederland en Amazon.de voor Duitsland (LOCAL_MARKETPLACE_DEFAULT).
        Voor die lokale marktplaats is geen apart verzendbewijs nodig; alleen een vastgelegde leveringsweigering blokkeert.
        Grensoverschrijdende levering vereist afzonderlijk bewijs.
        ${stats.amazonDeliveryBasis ? `Lokale-marktplaatsregel: NL ${formatCount(stats.amazonDeliveryBasis.nl?.local_marketplace_default)} (NL totaal ${formatCount(stats.amazonDeliveryBasis.nl?.total)}), DE ${formatCount(stats.amazonDeliveryBasis.de?.local_marketplace_default)} (DE totaal ${formatCount(stats.amazonDeliveryBasis.de?.total)}); vastgelegd DE-bewijs ${formatCount(stats.amazonDeliveryBasis.de?.actual_delivery_evidence)}; vastgelegde weigeringen NL ${formatCount(stats.amazonDeliveryBasis.nl?.explicit_delivery_refusal)}, DE ${formatCount(stats.amazonDeliveryBasis.de?.explicit_delivery_refusal)}.` : ''}
      </p>
    </section>` : ''}

    ${Array.isArray(stats?.marketplaceCoverage) && stats.marketplaceCoverage.length > 0 ? `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3" data-database-coverage="marketplaces">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Dekking per marketplace</h2>
      <table class="w-full text-xs text-left">
        <thead>
          <tr class="text-2xs uppercase tracking-wide text-gray-400">
            <th class="pb-2 pr-3">Marketplace</th>
            <th class="pb-2 pr-3">Actieve aanbiedingen</th>
            <th class="pb-2 pr-3">Unieke onderdelen</th>
            <th class="pb-2">Dekking van de catalogus</th>
          </tr>
        </thead>
        <tbody>
          ${stats.marketplaceCoverage.map((row) => `
          <tr class="border-t border-gray-800">
            <td class="py-2 pr-3 text-gray-200 font-semibold">${row.marketplace}</td>
            <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(row.active_offers)}</td>
            <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(row.unique_parts)}</td>
            <td class="py-2 font-mono text-gray-300">${Number.isFinite(row.coverage_of_catalog) ? `${(row.coverage_of_catalog * 100).toFixed(1).replace('.', ',')}%` : 'Niet gemeten'}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <p class="text-2xs text-gray-400 leading-relaxed">
        Dekking is het aantal unieke canonieke onderdeelnummers met minimaal één actieve aanbieding op die marketplace,
        gedeeld door alle ${formatCount(stats?.canonicalPartCount)} canonieke onderdeelnummers. Een aanbieding is geen voorraad- of prijsgarantie.
      </p>
    </section>` : ''}

    ${stats?.telemetrySummary ? (() => {
      const ts = stats.telemetrySummary;
      const cc = ts.confirmed_commissions || {};
      const windows = [
        { key: '24h', label: '24 uur', analytics: ts.by_time_window?.daily_24h, comm: cc.windows?.['24h'] },
        { key: '7d', label: '7 dagen', analytics: ts.by_time_window?.weekly_7d, comm: cc.windows?.['7d'] },
        { key: '28d', label: '28 dagen', analytics: ts.by_time_window?.window_28d || ts.by_time_window?.monthly_30d, comm: cc.windows?.['28d'] },
        { key: '90d', label: '90 dagen', analytics: ts.by_time_window?.window_90d || ts.by_time_window?.all_time, comm: cc.windows?.['90d'] }
      ];
      const pageTypes = Object.entries(ts.by_page_type || {});
      const topModelsCtr = (ts.by_model_ctr || []).slice(0, 10);
      const visitorCountries = Object.entries(ts.by_visitor_country?.views || ts.by_visitor_country?.clicks || {}).slice(0, 8);
      const commissionStatusLabel = cc.available ? 'MEASURED_CONFIRMED_REPORT' : 'OUTBOUND_CLICK_UNCONFIRMED';
      const displayCommission = cc.available ? (cc.display_commission || 'Onbekend') : 'Onbekend (geen commissierapportage geïmporteerd)';
      const displaySales = cc.available ? (cc.display_sales || 'Onbekend') : 'Onbekend';
      const displayRpm = cc.available ? (cc.display_rpm || 'Onbekend') : 'Onbekend';

      return `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-5" data-database-coverage="outbound-telemetry" id="revenue-conversion-dashboard">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-lg font-bold text-white">Revenue &amp; Conversion Dashboard (uitgaande kliks &amp; commissies)</h2>
        <span class="text-2xs font-mono px-2.5 py-0.5 rounded ${cc.available ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35' : 'bg-amber-500/15 text-amber-300 border border-amber-500/35'}">${commissionStatusLabel}</span>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Organische bezoekers (GSC/Analytics)</span>
          <span class="text-sm font-bold text-amber-300">${ts.organic_visitors?.display_value || 'Onbekend'}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Echte affiliatekliks (is_test=0)</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(ts.totals?.real_affiliate_clicks)}</span>
          <span class="text-3xs text-gray-400 block">Direct: ${formatCount(ts.totals?.direct_product_clicks ?? ts.by_time_window?.all_time?.direct_product_clicks)} · Zoeklink: ${formatCount(ts.totals?.search_link_clicks ?? ts.by_time_window?.all_time?.search_fallback_clicks)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Bevestigde verkopen &amp; commissie</span>
          <span class="text-sm font-black ${cc.available ? 'text-emerald-300' : 'text-amber-300'} font-mono">${displayCommission}</span>
          <span class="text-3xs text-gray-400 block">Bevestigde verkopen: ${displaySales} · Omzet/1.000 weerg.: ${displayRpm}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Decoder &amp; Machinepaspoort</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(ts.totals?.real_decoder_uses)}</span>
          <span class="text-3xs text-gray-400 block">Paspoortweergaven: ${formatCount(ts.passport_usage?.views)} · Aangemaakt: ${formatCount(ts.passport_usage?.created)} · Exports: ${formatCount(ts.passport_usage?.exported)}</span>
          <span class="text-3xs text-gray-400 block">Onderhoudsplannen: ${formatCount(ts.passport_usage?.maintenance_plans_created)} · Afgerond: ${formatCount(ts.passport_usage?.maintenance_completed)} · Reparaties: ${formatCount(ts.passport_usage?.repair_histories_saved)} · Terugkerend: ${formatCount(ts.passport_usage?.returning_visitors)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Mijn Machinegarage</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(ts.machinegarage_usage?.opened)}</span>
          <span class="text-3xs text-gray-400 block">Geopend: ${formatCount(ts.machinegarage_usage?.opened)} · Machines toegevoegd: ${formatCount(ts.machinegarage_usage?.machines_added)} · Passen geëxporteerd: ${formatCount(ts.machinegarage_usage?.passports_exported)}</span>
          <span class="text-3xs text-gray-400 block">Onderhoud geregistreerd: ${formatCount(ts.machinegarage_usage?.maintenance_registered)} · Herinneringen: ${formatCount(ts.machinegarage_usage?.reminders_created)} · Kalenderexports: ${formatCount(ts.machinegarage_usage?.calendar_exports)}</span>
          <span class="text-3xs text-gray-400 block">Onderdeelkliks: ${formatCount(ts.machinegarage_usage?.parts_clicks)} · Affiliatekliks: ${formatCount(ts.machinegarage_usage?.affiliate_clicks)}</span>
        </div>
      </div>

      <div class="space-y-2">
        <h3 class="text-xs font-bold uppercase tracking-wider text-gray-300">Tijdvakken (24 uur, 7 dagen, 28 dagen, 90 dagen)</h3>
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left">
            <thead>
              <tr class="text-2xs uppercase tracking-wide text-gray-400 border-b border-gray-800">
                <th class="pb-2 pr-3">Tijdvak</th>
                <th class="pb-2 pr-3">Modelweergaven</th>
                <th class="pb-2 pr-3">Model-onderdelen</th>
                <th class="pb-2 pr-3">Onderdeelweergaven</th>
                <th class="pb-2 pr-3">Directe kliks</th>
                <th class="pb-2 pr-3">Zoeklink-kliks</th>
                <th class="pb-2 pr-3">Amazon vs eBay</th>
                <th class="pb-2 pr-3">Klikratio (CTR)</th>
                <th class="pb-2">Commissie / Verkopen</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-800/70">
              ${windows.map((w) => {
                const a = w.analytics || {};
                const cm = w.comm || {};
                const ctrStr = Number.isFinite(a.ctr_pct) ? `${a.ctr_pct}%` : 'Niet gemeten';
                const commStr = cm.data_status === 'MEASURED_CONFIRMED_REPORT'
                  ? `${cm.display_commission} (${cm.display_sales} st.)`
                  : 'Onbekend';
                return `
                  <tr>
                    <td class="py-2 pr-3 font-semibold text-white">${w.label}</td>
                    <td class="py-2 pr-3 font-mono text-gray-200">${formatCount(a.real_model_page_views)}</td>
                    <td class="py-2 pr-3 font-mono text-gray-200">${formatCount(a.real_model_parts_page_views)}</td>
                    <td class="py-2 pr-3 font-mono text-gray-200">${formatCount(a.real_part_page_views)}</td>
                    <td class="py-2 pr-3 font-mono text-emerald-300">${formatCount(a.direct_product_clicks)}</td>
                    <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(a.search_link_clicks ?? a.search_fallback_clicks)}</td>
                    <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(a.by_provider?.amazon)} / ${formatCount(a.by_provider?.ebay)}</td>
                    <td class="py-2 pr-3 font-mono text-gray-200">${ctrStr}</td>
                    <td class="py-2 font-mono ${cm.data_status === 'MEASURED_CONFIRMED_REPORT' ? 'text-emerald-300' : 'text-amber-300'}">${commStr}</td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3.5 space-y-2">
          <h3 class="font-bold text-white">Nederlandse (NL) vs Duitse (DE) taalversie &amp; bezoekersland</h3>
          <div class="space-y-1 text-2xs text-gray-300">
            <div class="flex justify-between">
              <span>NL (<code class="font-mono">nl-NL</code>) weergaven / kliks:</span>
              <span class="font-mono text-white">${formatCount(ts.by_site_language?.nl?.views)} / ${formatCount(ts.by_site_language?.nl?.clicks)} (${Number.isFinite(ts.by_market?.nl?.ctr_pct) ? `${ts.by_market.nl.ctr_pct}%` : 'n.b.'})</span>
            </div>
            <div class="flex justify-between">
              <span>DE (<code class="font-mono">de-DE</code>) weergaven / kliks:</span>
              <span class="font-mono text-white">${formatCount(ts.by_site_language?.de?.views)} / ${formatCount(ts.by_site_language?.de?.clicks)} (${Number.isFinite(ts.by_market?.de?.ctr_pct) ? `${ts.by_market.de.ctr_pct}%` : 'n.b.'})</span>
            </div>
            ${visitorCountries.length > 0 ? `<div class="pt-1 border-t border-gray-800 text-gray-400">Gemeten bezoekersland (proxyheader): ${visitorCountries.map(([c, n]) => `${c}: ${n}`).join(' · ')}</div>` : ''}
          </div>
        </div>

        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3.5 space-y-2">
          <h3 class="font-bold text-white">Klikratio per paginatype</h3>
          <div class="space-y-1 text-2xs text-gray-300">
            ${pageTypes.map(([, pt]) => `
              <div class="flex justify-between">
                <span>${pt.label}:</span>
                <span class="font-mono text-white">${formatCount(pt.views)} weerg. · ${formatCount(pt.clicks)} kliks (${Number.isFinite(pt.ctr_pct) ? `${pt.ctr_pct}%` : 'n.b.'})</span>
              </div>`).join('')}
          </div>
        </div>
      </div>

      ${topModelsCtr.length > 0 ? `
      <div class="space-y-2">
        <h3 class="text-xs font-bold uppercase tracking-wider text-gray-300">Klikratio per model (top gemeten modellen)</h3>
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left">
            <thead>
              <tr class="text-2xs uppercase tracking-wide text-gray-400 border-b border-gray-800">
                <th class="pb-1.5 pr-3">Model</th>
                <th class="pb-1.5 pr-3">Weergaven</th>
                <th class="pb-1.5 pr-3">Affiliatekliks</th>
                <th class="pb-1.5">CTR</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-800/70">
              ${topModelsCtr.map((m) => `
                <tr>
                  <td class="py-1.5 pr-3 font-semibold text-white">STIHL ${m.model}</td>
                  <td class="py-1.5 pr-3 font-mono text-gray-300">${formatCount(m.views)}</td>
                  <td class="py-1.5 pr-3 font-mono text-orange-300">${formatCount(m.clicks)}</td>
                  <td class="py-1.5 font-mono text-gray-200">${Number.isFinite(m.ctr_pct) ? `${m.ctr_pct}%` : 'Niet gemeten'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : ''}

      <p class="text-2xs text-gray-400 leading-relaxed">
        Uitgaande affiliate-kliks meten uitsluitend toestemmingsgebaseerd klikgedrag (<code class="font-mono text-gray-300">is_test = 0</code>) en zijn nadrukkelijk geen bevestigde verkoop.
        Officiële Amazon Associates- en eBay EPN-CSV's kunnen gededupliceerd worden geïmporteerd via <code class="font-mono text-gray-300">scripts/import_commission_report.mjs</code>; zonder rapportage blijft omzet op <strong class="text-amber-300">Onbekend</strong> staan (nooit €0).
      </p>
    </section>`;
    })() : ''}

    ${stats?.telemetrySummary ? (() => {
      const ts = stats.telemetrySummary;
      const mg = ts.machinegarage_usage || {};
      const pp = ts.passport_usage || {};
      const ud = ts.user_demand_intelligence || null;
      const cc = ts.confirmed_commissions || {};
      const signals = Array.isArray(ud?.signals) ? ud.signals.slice(0, 12) : [];
      const demandStatus = ud?.status || 'NOT_MEASURED';
      const demandActivations = ud?.demand_related_activations || { status: 'NOT_MEASURED', count: null };
      const notMeasured = '<span class="text-amber-300 font-mono text-2xs">NOT_MEASURED</span>';
      const metric = (value) => (value === null || value === undefined)
        ? notMeasured
        : `<span class="font-mono text-white">${formatCount(value)}</span>`;
      const conversionValue = cc.available
        ? `<span class="font-mono text-emerald-300">${cc.display_commission || 'Onbekend'} · ${cc.display_sales || 'Onbekend'} verkopen</span>`
        : '<span class="text-amber-300 font-mono text-2xs">NOT_OBSERVABLE (geen geautoriseerde rapportage geïmporteerd)</span>';
      const demandOfferLabel = (value) => value === true ? 'Ja' : (value === false ? 'Nee' : 'Onbekend');
      return `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4" data-database-coverage="machinegarage-user-demand" id="machinegarage-user-demand-monitor">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-lg font-bold text-white">Machinegarage &amp; User Demand (geaggregeerd, zero-PII)</h2>
        <span class="text-2xs font-mono px-2.5 py-0.5 rounded ${demandStatus === 'MEASURED_CONSENTED_ACTIONS' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35' : 'bg-amber-500/15 text-amber-300 border border-amber-500/35'}">${demandStatus}</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3 space-y-1">
          <h3 class="font-bold text-white">Machinegarage-gebruik</h3>
          <p class="text-2xs text-gray-300">Geopend: ${metric(mg.opened)} · Machines toegevoegd: ${metric(mg.machines_added)}</p>
          <p class="text-2xs text-gray-300">Passen geëxporteerd: ${metric(mg.passports_exported)} · Onderhoud geregistreerd: ${metric(mg.maintenance_registered)}</p>
          <p class="text-2xs text-gray-300">Herinneringen: ${metric(mg.reminders_created)} · Afgeronde taken: ${metric(pp.maintenance_completed)}</p>
          <p class="text-2xs text-gray-300">Kalenderexports: ${metric(mg.calendar_exports)} · Terugkerende bezoeken: ${metric(mg.returning_visitors)}</p>
          <p class="text-2xs text-gray-300">Onderdeelkliks: ${metric(mg.parts_clicks)} · Affiliatekliks vanuit garage: ${metric(mg.affiliate_clicks)}</p>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3 space-y-1">
          <h3 class="font-bold text-white">Onderdelenlijst &amp; Parts Watch</h3>
          <p class="text-2xs text-gray-300">Opgeslagen onderdelen (acties): ${metric(mg.parts_saved)}</p>
          <p class="text-2xs text-gray-300">Gevolgde niet-koopbare onderdelen (acties): ${metric(mg.parts_watched)}</p>
          <p class="text-2xs text-gray-300">Eerste koopmogelijkheden door watch: ${metric(mg.watch_first_availability)}</p>
          <p class="text-2xs text-gray-300">Overige watch-meldingen (nieuwe leverancier / extra aanbieding / verlopen): ${metric(mg.watch_offers)}</p>
          <p class="text-3xs text-gray-400">Lokale lijsten staan alleen op het apparaat; alleen geaggregeerde consent-gebaseerde acties komen hier.</p>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3 space-y-1">
          <h3 class="font-bold text-white">User Demand Intelligence</h3>
          <p class="text-2xs text-gray-300">Status: <span class="font-mono ${demandStatus === 'MEASURED_CONSENTED_ACTIONS' ? 'text-emerald-300' : 'text-amber-300'}">${demandStatus}</span></p>
          <p class="text-2xs text-gray-300">Gededupliceerde signalen: ${metric(ud?.totals?.deduped_signals)} · Unieke onderdelen: ${metric(ud?.totals?.unique_parts)} · Modellen: ${metric(ud?.totals?.unique_models)}</p>
          <p class="text-2xs text-gray-300">Bewaaracties: ${metric(ud?.totals?.save_actions)} · Volgacties: ${metric(ud?.totals?.watch_actions)} · Klikacties: ${metric(ud?.totals?.part_click_actions)}</p>
          <p class="text-2xs text-gray-300">Signalen zonder koopmogelijkheid: ${metric(ud?.totals?.signals_without_offer)} · met koopmogelijkheid: ${metric(ud?.totals?.signals_with_offer)}</p>
          <p class="text-3xs text-gray-400">Test/bot/automatisering geweerd: ${metric(ud?.totals?.skipped_test_or_automation)} · Alleen canoniek onderdeelnummer, model-ID, markt en actieaantallen; geen serienummers, notities, dossiers of e-mail.</p>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3 space-y-1">
          <h3 class="font-bold text-white">Vraag → activatie &amp; conversie</h3>
          <p class="text-2xs text-gray-300">Vraaggerelateerde activaties: ${demandActivations.status === 'NOT_MEASURED' ? notMeasured : `<span class="font-mono text-white">${demandActivations.count}</span>`}</p>
          <p class="text-2xs text-gray-300">Geautoriseerde affiliateconversies/commissie: ${conversionValue}</p>
          <p class="text-2xs text-gray-300">Commissie per Machinegarage-klik: ${notMeasured} · Conversieratio per watch-melding: ${notMeasured}</p>
          <p class="text-3xs text-gray-400">Uitgaande kliks zijn nooit een bevestigde verkoop. Ontbrekende metingen worden expliciet als NOT_MEASURED of NOT_OBSERVABLE gemarkeerd.</p>
        </div>
      </div>

      <div class="space-y-2">
        <h3 class="text-xs font-bold uppercase tracking-wider text-gray-300">Top gededupliceerde gebruikersvraag (geaggregeerd)</h3>
        ${signals.length > 0 ? `
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left">
            <thead>
              <tr class="text-2xs uppercase tracking-wide text-gray-400 border-b border-gray-800">
                <th class="pb-1.5 pr-3">Onderdeel</th>
                <th class="pb-1.5 pr-3">Model</th>
                <th class="pb-1.5 pr-3">Markt</th>
                <th class="pb-1.5 pr-3">Acties</th>
                <th class="pb-1.5 pr-3">Bewaar</th>
                <th class="pb-1.5 pr-3">Volg</th>
                <th class="pb-1.5 pr-3">Score</th>
                <th class="pb-1.5">Bestaande koopoptie</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-800/70">
              ${signals.map((s) => `
                <tr>
                  <td class="py-1.5 pr-3 font-mono text-orange-300">${s.part_number}</td>
                  <td class="py-1.5 pr-3 text-gray-200">${s.model_slug || '—'}</td>
                  <td class="py-1.5 pr-3 font-mono text-gray-300">${s.market}</td>
                  <td class="py-1.5 pr-3 font-mono text-gray-200">${formatCount(s.actions)}</td>
                  <td class="py-1.5 pr-3 font-mono text-gray-300">${formatCount(s.save_actions)}</td>
                  <td class="py-1.5 pr-3 font-mono text-gray-300">${formatCount(s.watch_actions)}</td>
                  <td class="py-1.5 pr-3 font-mono text-white">${formatCount(s.demand_score)}</td>
                  <td class="py-1.5 font-mono text-gray-300">${demandOfferLabel(s.has_existing_offer)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>` : `<p class="text-2xs text-gray-400">${demandStatus === 'NO_PRODUCTION_DEMAND_YET' ? 'Nog geen productiegebruikersvraag gemeten (NO_PRODUCTION_DEMAND_YET). Er wordt geen vraag verzonnen.' : 'Geen vraaggegevens beschikbaar (NOT_MEASURED).'}</p>`}
      </div>
    </section>`;
    })() : ''}

    ${stats?.commercialEngines ? (() => {
      const ce = stats.commercialEngines;
      const eb = ce.ebay || {};
      const am = ce.amazon || {};
      const tg = ce.targets || {};
      const disp = ce.dispatcher || null;
      const lastBatch = disp?.last_successful_commercial_batch || null;
      const alerts = Array.isArray(ce.alerts) ? ce.alerts : [];
      const topBlocked = Array.isArray(am.top_blocked_reasons) ? am.top_blocked_reasons.slice(0, 6) : [];
      return `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4" data-database-coverage="commercial-engines">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-lg font-bold text-white">Commerciële groei &amp; autonome affiliate-engines</h2>
        <span class="text-2xs font-mono text-gray-400">Dagelijkse status · geen persoonsgegevens</span>
      </div>

      ${alerts.length > 0 ? `
      <div class="space-y-2" data-engine-alerts>
        ${alerts.map((al) => `
        <div class="rounded-xl px-3.5 py-2 text-xs border ${al.severity === 'warning' ? 'bg-amber-500/10 border-amber-500/35 text-amber-200' : 'bg-gray-950/60 border-gray-800 text-gray-300'}">
          <span class="font-mono font-bold mr-2">[${al.code}]</span>${al.message}
        </div>`).join('')}
      </div>` : ''}

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">NL koopbare onderdelen</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(tg.nl_buyable_parts?.current)}</span>
          <span class="text-3xs text-gray-400 block">Doel: ${formatCount(tg.nl_buyable_parts?.target_1)} → ${formatCount(tg.nl_buyable_parts?.target_2)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">DE koopbare onderdelen</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(tg.de_buyable_parts?.current)}</span>
          <span class="text-3xs text-gray-400 block">Doel: ${formatCount(tg.de_buyable_parts?.target_1)} → ${formatCount(tg.de_buyable_parts?.target_2)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">eBay ACTIVE totaal</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(tg.ebay_active_offers?.current)}</span>
          <span class="text-3xs text-gray-400 block">Nieuw vandaag / 7d: ${formatCount(eb.new_active_today)} / ${formatCount(eb.new_active_7d)} · Doel: ${formatCount(tg.ebay_active_offers?.target_1)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Amazon ACTIVE totaal</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(tg.amazon_active_offers?.current)}</span>
          <span class="text-3xs text-gray-400 block">Overlay: ${formatCount(am.runtime_overlay_offers)} · Nieuw vandaag / 7d: ${formatCount(am.new_active_today)} / ${formatCount(am.new_active_7d)}</span>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3.5 space-y-1.5">
          <h3 class="font-bold text-white">eBay dagelijkse Dual Market workflow</h3>
          <div class="text-2xs text-gray-300 space-y-1">
            <div>Laatste gemeten run: <span class="font-mono text-white">${eb.last_run_at || 'Niet gemeten'}</span></div>
            <div>Quotumvenster: <span class="font-mono text-white">${eb.quota_window_start_utc || 'Niet gemeten'}</span> · uitkomst: <span class="font-mono text-white">${eb.window_outcome || 'Niet vastgelegd'}</span></div>
            <div>Commerciële batch afgerond: <span class="font-mono text-white">${eb.commercial_run_completed ? 'JA' : (eb.publication_pending ? 'PUBLICATIE OPEN' : 'NEE')}</span> · nieuwe ACTIVE laatste run: <span class="font-mono text-white">${formatCount(eb.new_active_offers_last_run)}</span></div>
            <div>Mislukte dagruns in ledger: <span class="font-mono text-white">${formatCount(eb.failed_runs_total)}</span> · laatste: <span class="font-mono text-white">${eb.last_failed_run ? `${eb.last_failed_run.window_start_utc || 'onbekend'} (run ${eb.last_failed_run.run_id || 'onbekend'}, API-verbruik ${eb.last_failed_run.live_api_calls == null ? 'onbekend (null)' : formatCount(eb.last_failed_run.live_api_calls)})` : 'geen'}</span></div>
            ${Array.isArray(eb.recent_failed_runs) && eb.recent_failed_runs.length > 0 ? `<div class="text-3xs text-amber-200/90" data-failed-runs>${eb.recent_failed_runs.map(r => `<span class="inline-block font-mono bg-gray-950 border border-amber-800/50 rounded px-2 py-0.5 mr-1.5 mb-1">${r.window_start_utc ? String(r.window_start_utc).slice(0, 10) : '?'} · run ${r.run_id || '?'} · ${r.reason || 'FAILED'} · calls ${r.live_api_calls == null ? 'onbekend' : formatCount(r.live_api_calls)}</span>`).join('')}</div>` : ''}
            <div>Budget / API-quotum resterend: <span class="font-mono text-white">${eb.budget_status || 'Niet gemeten'} · ${formatCount(eb.quota_remaining)} / ${formatCount(eb.quota_limit)}</span></div>
            <div>Eerste kooplinks laatste run: <span class="font-mono text-white">NL +${formatCount(eb.first_nl_buyable_parts_added_last_run)} · DE +${formatCount(eb.first_de_buyable_parts_added_last_run)}</span></div>
            ${disp ? `
            <div class="border-t border-gray-800 pt-1.5 mt-1.5 space-y-1" data-ebay-dispatcher>
              <div>Render-dispatcher: <span class="font-mono text-white">${disp.enabled ? 'ENABLED' : 'DISABLED'}</span>${disp.disabled_reason ? ` <span class="text-3xs text-gray-400">(${disp.disabled_reason})</span>` : ''}${disp.enabled && disp.token_status ? ` · token: <span class="font-mono text-white">${disp.token_status}</span>` : ''}</div>
              <div>Laatste dispatchpoging: <span class="font-mono text-white">${disp.last_attempt_at || 'geen'}</span>${disp.last_attempt_kind ? ` · ${disp.last_attempt_kind} · ${disp.last_attempt_status || 'onbekend'}` : ''}</div>
              <div>Laatste succesvolle commerciële batch: <span class="font-mono text-white">${lastBatch?.recorded_at || 'niet vastgelegd'}${lastBatch?.outcome ? ` · ${lastBatch.outcome}` : ''}</span></div>
              <div>Volgende geplande controle: <span class="font-mono text-white">${disp.enabled ? (disp.next_check_at || 'nog niet gepland') : 'niet actief'}</span> · quotumvenster: <span class="font-mono text-white">${disp.quota_window_start_utc || 'onbekend'}</span></div>
              <div>Herstelstatus: <span class="font-mono text-white">${disp.recovery_status || 'NOT_REQUIRED'}</span> · dispatchpogingen dit venster: <span class="font-mono text-white">${formatCount(disp.commercial_dispatches_this_window)} commercieel / ${formatCount(disp.recovery_dispatches_this_window)} herstel</span></div>
              <div>Laatste commerciële batch: nieuwe ACTIVE-aanbiedingen <span class="font-mono text-white">${formatCount(lastBatch?.new_active_offers)}</span> · nieuwe unieke koopbare onderdelen NL <span class="font-mono text-white">+${formatCount(lastBatch?.first_nl_buyable_parts_added)}</span> · DE <span class="font-mono text-white">+${formatCount(lastBatch?.first_de_buyable_parts_added)}</span></div>
              <div class="text-3xs text-gray-400">De dispatcher leest het dagrun-ledger als leidende bron. Een audit-, overgeslagen of herstelrun blokkeert geen commerciële batch; een voltooide batch, een lopende run of een run zonder betrouwbare API-gegevens wel.</div>
            </div>` : ''}
            <div class="text-3xs text-gray-400">Nieuw vandaag telt ook herbevestigingen; alleen de dagrun-uitkomst hierboven telt netto nieuwe aanbiedingen.</div>
          </div>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3.5 space-y-1.5">
          <h3 class="font-bold text-white">Amazon Continuous Worker</h3>
          <div class="text-2xs text-gray-300 space-y-1">
            <div>Scheduler / Activatie: <span class="font-mono text-white">${am.scheduler_enabled ? 'ENABLED' : 'DISABLED'} / ${am.activation_enabled ? 'ACTIVE' : 'GATED'}</span></div>
            <div>Laatste cyclus: <span class="font-mono text-white">${am.last_cycle_at || 'Niet gemeten'} (cycli: ${formatCount(am.cycles_total)})</span></div>
            <div>Vandaag verwerkt / limiet: <span class="font-mono text-white">${formatCount(am.processed_today)} / ${formatCount(am.daily_limit)}</span> · Batch: <span class="font-mono text-white">${formatCount(am.last_batch_size)}</span></div>
            <div>Voorraad READY / NEEDS_EVIDENCE: <span class="font-mono text-white">${formatCount(am.ready_for_activation)} / ${formatCount(am.needs_additional_evidence)}</span> (wachtend zonder nieuw bewijs: ${formatCount(am.awaiting_new_evidence)})</div>
            <div>REJECTED / SOURCE_UNAVAILABLE: <span class="font-mono text-white">${formatCount(am.rejected)} / ${formatCount(am.source_unavailable_candidates)}</span> · bronnen: <span class="font-mono text-white">${(am.active_sources || []).join(', ') || 'geen actieve bron'}</span></div>
            <div>Overlay zonder NL-bestemmingsbewijs / zonder waargenomen MPN: <span class="font-mono text-white">${formatCount(am.overlay_offers_without_nl_destination_evidence)} / ${formatCount(am.overlay_offers_without_observed_mpn)}</span></div>
          </div>
        </div>
      </div>

      ${topBlocked.length > 0 ? `
      <div class="text-2xs text-gray-300">
        <span class="font-bold text-gray-200 mr-2">Belangrijkste blokkaderedenen in werkvoorraad:</span>
        ${topBlocked.map(b => `<span class="inline-block font-mono bg-gray-950 border border-gray-800 rounded px-2 py-0.5 mr-1.5 mb-1">${b.reason}: ${formatCount(b.count)}</span>`).join('')}
      </div>` : ''}
    </section>`;
    })() : ''}

    ${stats?.amazonGlobalEarnings ? (() => {
      const age = stats.amazonGlobalEarnings;
      const la = age.link_audit || {};
      const markets = Array.isArray(age.markets) ? age.markets : [];
      const tracking = age.tracking_ids || {};
      const futureMarkets = Array.isArray(age.future_onelink_markets) ? age.future_onelink_markets : [];
      return `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3" data-database-coverage="amazon-global-earnings">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-lg font-bold text-white">Amazon Global Earnings — internationale landen</h2>
        <span class="text-2xs font-mono text-emerald-300">10/10 landen actief (PartnerNet bevestigd 2026-12-27) · geen beschikbaarheidsclaim</span>
      </div>
      <p class="text-xs text-gray-300 leading-relaxed">
        Amazon PartnerNet bevestigt op 27 december 2026 dat Global Earning actief is voor alle ${formatCount(age.supported_commission_countries?.length)} commissielanden,
        met <strong>Nederland (${age.program?.primary_market || 'NL'})</strong> als primaire markt en gekoppelde rapportage tussen
        <span class="font-mono text-white">${tracking.NL?.tracking_id || 'srihldecoder2-21'}</span> (NL) en
        <span class="font-mono text-white">${tracking.DE?.tracking_id || 'srihldecode00-21'}</span> (DE).
        Website-talen actief: ${formatCount(age.enabled_website_languages?.length)} (${(age.enabled_website_languages || []).join(', ')}).
        Accountregistratie is géén bewezen productbeschikbaarheid, levering of internationale commissietoekenning.
      </p>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Global Earning-landen</span>
          <span class="text-lg font-black text-emerald-300 font-mono">${formatCount(age.program?.global_earning_countries_active ?? age.supported_commission_countries?.length)} / ${formatCount(age.supported_commission_countries?.length)}</span>
          <span class="text-3xs text-gray-400 block">Primaire markt: ${age.program?.primary_market || 'NL'}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Actieve website-talen</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(age.enabled_website_languages?.length)}</span>
          <span class="text-3xs text-gray-400 block">${(age.enabled_website_languages || []).join(' · ')}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Tracking-ID's gekoppeld</span>
          <span class="text-lg font-black text-white font-mono">${formatCount([tracking.NL, tracking.DE].filter((item) => item?.configured).length)} / 2</span>
          <span class="text-3xs text-gray-400 block">NL ${tracking.NL?.tracking_id || 'ontbreekt'} · DE ${tracking.DE?.tracking_id || 'ontbreekt'}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Rapportagekoppeling</span>
          <span class="text-lg font-black text-white font-mono">NL + DE gekoppeld</span>
          <span class="text-3xs text-gray-400 block">Exacte omzetbedragen alleen privaat</span>
        </div>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-xs text-left">
          <thead>
            <tr class="text-2xs uppercase tracking-wide text-gray-400">
              <th class="pb-2 pr-3">Land</th>
              <th class="pb-2 pr-3">Marketplace</th>
              <th class="pb-2 pr-3">Global Earning</th>
              <th class="pb-2 pr-3">Website-taal</th>
              <th class="pb-2 pr-3">Tracking-ID</th>
              <th class="pb-2 pr-3">Lokale beschikbaarheid / levering</th>
              <th class="pb-2">Commerciële status</th>
            </tr>
          </thead>
          <tbody>
            ${markets.map((market) => `
            <tr class="border-t border-gray-800">
              <td class="py-2 pr-3 text-gray-200 font-semibold">${market.country_name} (${market.country_code})${market.is_primary_market ? ' · Primair' : ''}</td>
              <td class="py-2 pr-3 font-mono text-gray-300">${market.marketplace}</td>
              <td class="py-2 pr-3 text-emerald-300">${market.global_earning_active ? 'Actief (account)' : 'Nee'}</td>
              <td class="py-2 pr-3 text-gray-300">${market.website_language_enabled ? market.website_language : 'Niet ingericht'}</td>
              <td class="py-2 pr-3 font-mono text-2xs text-gray-300">${market.tracking_id_configured ? `${market.tracking_id} (gekoppeld)` : 'Via NL primaire ID'}</td>
              <td class="py-2 pr-3 text-2xs text-gray-300">Niet bewezen</td>
              <td class="py-2 text-2xs font-mono text-gray-300">${market.commercial_coverage === 'EXISTING_VERIFIED_MARKET_COVERAGE' ? 'Bestaande marktdekking' : 'Alleen potentieel'}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3 text-2xs text-gray-300 space-y-1" data-amazon-global-earnings-audit>
        <div class="font-bold text-white">Bestaande linkaudit (statisch) &amp; Exact Match</div>
        <div>Status: <span class="font-mono text-white">${la.status || 'Niet gemeten'}</span> · steekproef: <span class="font-mono text-white">${formatCount(la.sample_size)}</span> · statisch geldig: <span class="font-mono text-white">${formatCount(la.static_valid_links)}</span> · afwijkingen: <span class="font-mono text-white">${formatCount(la.static_deviations)}</span></div>
        <div>Waargenomen internationale doorverwijzingen: <span class="font-mono text-white">0</span> · bevestigde internationale commissies (buiten NL/DE): <span class="font-mono text-white">0</span>. Alleen statische URL-, tracking-ID- en ASIN-controles; geen testaankopen of kunstmatige affiliatelinks.</div>
        <div>Exact Match per link: schakelaar <span class="font-mono text-white">${age.exact_match?.per_link_toggle_label_nl || 'Lokale matches tonen'}</span> in <span class="font-mono text-white">${(age.exact_match?.per_link_tools || ['SiteStripe', 'GetLink']).join(' / ')}</span> (zonder verzonnen URL-parameters). Een lokaal alternatief is voor STIHL-onderdelen geen compatibiliteitsbewijs.</div>
        <div>Actieve commissielanden zonder sitetaal: <span class="font-mono text-white">${(age.commercial_opportunities?.potential_new_countries || []).join(', ') || 'geen'}</span> · toekomstige OneLink-markt: <span class="font-mono text-white">${futureMarkets.map((m) => `${m.country_name} (${m.marketplace}, nog geen account)`).join(', ') || 'geen'}</span> · bewezen nieuwe marketplaces: <span class="font-mono text-white">0</span>.</div>
      </div>
    </section>`;
    })() : ''}

    ${stats?.gscPriorityCoverage ? `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3" data-database-coverage="gsc-priority-models">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Dekking van de GSC-prioriteitsmodellen</h2>
      <p class="text-xs text-gray-300 leading-relaxed">
        Van de ${formatCount(stats.gscPriorityCoverage.total)} modelfamilies met de meeste gemeten zoekvraag hebben
        ${formatCount(stats.gscPriorityCoverage.with_page)} een modelpagina, ${formatCount(stats.gscPriorityCoverage.with_parts)} een onderdelenkoppeling
        en ${formatCount(stats.gscPriorityCoverage.with_buy_option)} minimaal één onderdeel met een directe koopmogelijkheid.
      </p>
      <table class="w-full text-xs text-left">
        <thead>
          <tr class="text-2xs uppercase tracking-wide text-gray-400">
            <th class="pb-2 pr-3">Prioriteit</th>
            <th class="pb-2 pr-3">Modelfamilie</th>
            <th class="pb-2 pr-3">Modelpagina</th>
            <th class="pb-2 pr-3">Onderdelen</th>
            <th class="pb-2">Met koopmogelijkheid</th>
          </tr>
        </thead>
        <tbody>
          ${stats.gscPriorityCoverage.models.map((row) => `
          <tr class="border-t border-gray-800">
            <td class="py-2 pr-3 font-mono text-2xs text-gray-400">${row.tier}</td>
            <td class="py-2 pr-3 text-gray-200 font-semibold">STIHL ${row.model}</td>
            <td class="py-2 pr-3 text-gray-300">${row.page ? 'Ja' : 'Nee'}</td>
            <td class="py-2 pr-3 font-mono text-gray-300">${formatCount(row.parts)}</td>
            <td class="py-2 font-mono text-gray-300">${formatCount(row.buyable_parts)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </section>` : ''}

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Gebruikte databestanden</h2>
      <table class="w-full text-xs text-left">
        <thead>
          <tr class="text-2xs uppercase tracking-wide text-gray-400">
            <th class="pb-2 pr-3">Bron</th>
            <th class="pb-2 pr-3">Bestand</th>
            <th class="pb-2 pr-3">Bijgewerkt</th>
            <th class="pb-2">Betekenis</th>
          </tr>
        </thead>
        <tbody>
          ${sourceRowsHtml}
        </tbody>
      </table>
      <p class="text-2xs text-gray-400 leading-relaxed">
        De datum van de laatste gegevensupdate is de meest recente wijzigingsdatum van deze bestanden, niet
        de datum waarop deze pagina is opgebouwd (${formatDate(stats?.generatedAt)}).
      </p>
    </section>

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Wat deze cijfers niet zeggen</h2>
      <ul class="text-xs text-gray-300 space-y-2 list-disc pl-5 leading-relaxed">
        <li>Een aantal onderdeelnummers is geen garantie dat elk onderdeel op voorraad of leverbaar is.</li>
        <li>Een model-onderdeelkoppeling is geen gegarandeerde pasvorm; de bestaande Two-Gate-status per aanbieding blijft leidend.</li>
        <li>Een geverifieerd Amazon-record is geen prijs-, voorraad- of reviewclaim; die gegevens komen uitsluitend van de aanbieder zelf.</li>
        <li>Deze pagina publiceert geen individuele serienummers, klantgegevens of andere vertrouwelijke informatie.</li>
        <li>Er worden geen groeicijfers, conversies of omzet geclaimd: alleen wat de bestaande bestanden aantoonbaar bevatten.</li>
      </ul>
    </section>

    <section class="border-t border-gray-800 pt-4 space-y-2">
      <h2 class="text-xs font-bold text-white">Verder lezen</h2>
      <ul class="text-2xs space-y-1.5">
        <li>
          <a href="/methodologie/" class="text-orange-400 font-bold hover:underline">Onderzoeksmethodologie</a>
          <span class="text-gray-400"> — hoe bronnen worden gewogen en wat "bevestigde compatibiliteit" betekent.</span>
        </li>
        <li>
          <a href="/bronnen/" class="text-orange-400 font-bold hover:underline">Bronnenoverzicht</a>
          <span class="text-gray-400"> — gebruikte broncategorieën en de betekenis van de statuslabels.</span>
        </li>
        <li>
          <a href="/onderdeelnummer/" class="text-orange-400 font-bold hover:underline">Onderdeelnummers</a>
          <span class="text-gray-400"> — 11-cijferige onderdeelnummers en serieprefixen.</span>
        </li>
        <li>
          <a href="/auteur/" class="text-orange-400 font-bold hover:underline">Auteursprofiel</a>
          <span class="text-gray-400"> — wie de technische inhoud en de bronverificatie beheert.</span>
        </li>
      </ul>
    </section>

  </main>

  <footer class="border-t border-gray-800 bg-gray-900/60 py-6 text-center text-2xs text-gray-400">
    <p>STIHLDecoder.nl is een onafhankelijke technische website en is niet verbonden aan, goedgekeurd door of gesponsord door STIHL.</p>
    <p class="mt-1">Laatste gegevensupdate: ${stats?.lastDataUpdate || 'Niet gemeten'} · Geen individuele serienummers gepubliceerd.</p>
  </footer>

</body>
</html>`;
}
