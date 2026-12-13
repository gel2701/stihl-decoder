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
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">

  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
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

  <main class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-8">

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

    ${stats?.telemetrySummary ? `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3" data-database-coverage="outbound-telemetry">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Uitgaande affiliate-kliks &amp; telemetrie (geaggregeerd)</h2>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Echte uitgaande kliks (is_test=0)</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(stats.telemetrySummary.totals?.real_affiliate_clicks)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Test-/bot-events (is_test=1)</span>
          <span class="text-lg font-black text-gray-300 font-mono">${formatCount(stats.telemetrySummary.totals?.test_or_bot_events)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Echte decoder-acties</span>
          <span class="text-lg font-black text-white font-mono">${formatCount(stats.telemetrySummary.totals?.real_decoder_uses)}</span>
        </div>
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3">
          <span class="text-2xs text-gray-400 block">Status opbrengstmeting</span>
          <span class="text-xs font-mono font-bold text-amber-300">OUTBOUND_CLICK_UNCONFIRMED</span>
        </div>
      </div>
      <p class="text-2xs text-gray-400 leading-relaxed">
        Uitgaande affiliate-kliks meten uitsluitend toestemmingsgebaseerd klikgedrag (<code class="font-mono text-gray-300">is_test = 0</code>) en geen bevestigde commissie of omzet.
      </p>
    </section>` : ''}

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
