import { PRIMARY_ORIGIN } from '../config.js';
import { escapeHtml } from '../i18n/index.js';
import { ACCESSORIES_NL_PATH, ACCESSORIES_DE_PATH, searchMaintenanceAccessories } from '../maintenance/AccessoryCatalog.js';
import { renderMaintenanceAccessoryCards } from './CleaningMaintenanceProducts.js';
import { renderAffiliateDisclosureHtml } from '../affiliate/AffiliateDisclosure.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderGermanDocument, renderGermanBreadcrumbs } from './de/GermanLayout.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';

/** Initially noindex: separate commercial catalog, no change to the SEO parts cohort. */
export function renderMaintenanceAccessoriesPage({ locale = 'nl-NL', query = '', resolveOffers } = {}) {
  const de = locale === 'de-DE';
  const path = de ? ACCESSORIES_DE_PATH : ACCESSORIES_NL_PATH;
  const rawQuery = String(query || '').trim().slice(0, 100);
  const title = de ? 'STIHL Pflege & Zubehör' : 'STIHL Onderhoud & accessoires';
  const description = de
    ? 'Originale STIHL Pflegeprodukte und Zubehör nach Artikelnummer. Nur geprüfte Kaufangebote werden angezeigt.'
    : 'Originele STIHL onderhoudsproducten en accessoires op artikelnummer. Alleen gecontroleerde koopaanbiedingen worden getoond.';
  const products = searchMaintenanceAccessories(rawQuery);
  const { cards, hasDirect } = renderMaintenanceAccessoryCards(products, { locale, pageType: 'search', resolveOffers });
  const body = `
    ${de ? renderGermanBreadcrumbs([{ name: 'Startseite', path: '/de/' }, { name: title, path }]) : renderBreadcrumbsHtml([{ name: 'Home', url: '/' }, { name: title, url: path }])}
    <header class="space-y-3">
      <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">${escapeHtml(title)}</h1>
      <p class="text-gray-300 text-sm max-w-3xl">${escapeHtml(description)}</p>
      <p class="text-gray-400 text-xs">${de ? 'Allgemeine Pflegeprodukte, keine modellbezogenen Ersatzteile. HD2-Filter nur bei Geräten mit diesem Filter reinigen.' : 'Algemene onderhoudsproducten, geen modelspecifieke vervangingsonderdelen. Reinig een HD2-filter alleen bij een machine die dit filter heeft.'}</p>
    </header>
    <form action="${path}" method="get" class="space-y-2 max-w-xl">
      <label for="accessory-query" class="block text-sm font-semibold text-gray-200">${de ? 'Produkt oder Artikelnummer suchen' : 'Zoek op product of artikelnummer'}</label>
      <div class="flex flex-col sm:flex-row gap-2">
        <input id="accessory-query" name="q" value="${escapeHtml(rawQuery)}" maxlength="100" type="search" class="min-w-0 flex-1 min-h-[44px] bg-gray-900 rounded-xl border border-gray-700 px-4 py-2 text-white" placeholder="VarioClean">
        <button type="submit" class="min-h-[44px] bg-orange-600 hover:bg-orange-500 rounded-xl px-5 py-2 font-bold text-white">${de ? 'Suchen' : 'Zoeken'}</button>
      </div>
    </form>
    <section aria-labelledby="accessories-heading" class="space-y-3" id="maintenance-accessories">
      <h2 id="accessories-heading" class="text-xl font-bold text-white">${de ? 'Pflegeprodukte' : 'Onderhoudsproducten'} (${products.length})</h2>
      ${products.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">${cards}</div>` : `<p class="text-gray-300">${de ? 'Keine Produkte gefunden.' : 'Geen producten gevonden.'} <a class="text-orange-400 underline" href="${path}">${de ? 'Alle Produkte' : 'Alle producten'}</a></p>`}
      ${hasDirect ? renderAffiliateDisclosureHtml({ locale }) : ''}
    </section>
    <a class="inline-flex min-h-[44px] items-center text-orange-300 font-semibold hover:underline" href="${de ? '/de/modelle/' : '/onderdelen/'}">${de ? 'Ersatzteile nach Modell finden' : 'Zoek reserveonderdelen in de onderdelencatalogus'} →</a>`;
  if (de) {
    return renderGermanDocument({ title: `${title} | STIHLDecoder`, description, path, neutralPath: ACCESSORIES_NL_PATH, bodyHtml: body, robotsContent: 'noindex, follow', existsInBothLanguages: false });
  }
  return `<!DOCTYPE html><html lang="nl" class="dark"><head>
    ${renderSeoMeta({ title: `${title} | STIHLDecoder`, description, canonicalUrl: PRIMARY_ORIGIN + path, robotsContent: 'noindex, follow' })}
    <link rel="stylesheet" href="/css/tailwind.css"><link rel="stylesheet" href="/css/styles.css">
    </head><body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
    <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
    <header class="border-b border-gray-800 bg-gray-900/80">
      <nav class="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3" aria-label="Hoofdnavigatie">
        <a href="/" class="inline-flex min-h-[44px] items-center gap-3 font-bold text-white"><span class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl">S</span> STIHL Decoder</a>
        <div class="flex flex-wrap gap-3"><a class="inline-flex min-h-[44px] items-center text-orange-300" href="/onderdelen/">Onderdelen</a><a class="inline-flex min-h-[44px] items-center text-gray-300" href="${ACCESSORIES_DE_PATH}" lang="de">Deutsch</a></div>
      </nav>
    </header>
    <main id="main-content" class="max-w-6xl mx-auto px-4 py-8 flex-1 w-full space-y-8">${body}</main>
    <footer class="border-t border-gray-800 py-6 px-4 text-center text-gray-400 text-xs"><a class="text-orange-400 hover:underline" href="/">STIHLDecoder.nl</a> · Onafhankelijke technische naslag</footer>
    </body></html>`;
}
