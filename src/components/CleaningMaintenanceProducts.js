/**
 * Editorial maintenance-product information. It is not a second affiliate registry:
 * the canonical spare-parts catalog stays unchanged and only the existing
 * market-aware offer resolver may supply direct marketplace links.
 */
import { isChainsawVideoModel } from './InstructionVideo.js';
import { getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';
import { renderAffiliateDisclosureHtml } from '../affiliate/AffiliateDisclosure.js';
import { escapeHtml } from '../i18n/index.js';

export const CLEANING_MAINTENANCE_PRODUCTS = Object.freeze([
  Object.freeze({
    partNumber: '07825168607',
    name: 'STIHL Care & Clean Kit MS Plus',
    canonicalPart: false,
    nl: 'Reinigingsset met VarioClean Eco, een borstel en een waszakje voor de reiniging van het HD2-luchtfilter.',
    de: 'Reinigungsset mit VarioClean Eco, Bürste und Waschbeutel zur Reinigung des HD2-Luftfilters.',
    sourceNl: 'https://www.stihl.nl/nl/ap/care-clean-kit-ms-plus-164164',
    sourceDe: 'https://www.stihl.de/de/ap/care-clean-kit-ms-plus-164164'
  }),
  Object.freeze({
    partNumber: '07825168004',
    name: 'STIHL VarioClean Eco 500 ml',
    canonicalPart: false,
    nl: 'Losse speciale reiniger voor olie, vet, hars en organisch vuil.',
    de: 'Separater Spezialreiniger für Öl, Fett, Harz und organische Verschmutzungen.',
    sourceNl: 'https://www.stihl.nl/nl/ap/varioclean-eco-speciaal-reinigingsmiddel-164070',
    sourceDe: 'https://www.stihl.de/de/ap/varioclean-eco-164070?aID=07825168004'
  }),
  Object.freeze({
    partNumber: '00008819400',
    name: 'STIHL VarioClean 500 ml',
    canonicalPart: true,
    nl: 'Reguliere speciale reiniger voor hars- en olieresten. Dit is niet de Eco-variant.',
    de: 'Herkömmlicher Spezialreiniger für Harz- und Ölrückstände. Nicht die Eco-Variante.'
  })
]);

export function renderCleaningMaintenanceProductsHtml(model, { locale = 'nl-NL', modelSlug = '', resolveOffers = getPartAffiliateOffers } = {}) {
  if (!isChainsawVideoModel(model)) return '';
  const de = locale === 'de-DE';
  const market = de ? 'DE' : 'NL';
  let hasDirect = false;

  const cards = CLEANING_MAINTENANCE_PRODUCTS.map(product => {
    // A verified manufacturer article is not automatically a canonical spare part.
    // Never ask the offer resolver for an unadmitted article.
    const resolved = product.canonicalPart
      ? resolveOffers(product.partNumber, product.name, { market })
      : null;
    const direct = (resolved?.direct_offers || []).filter(offer => offer.is_direct === true && offer.is_verified === true);
    let links = '';
    if (direct.length) {
      hasDirect = true;
      links = renderMultiMarketplaceButtonsHtml({ direct_offers: direct, search_offers: [] }, {
        locale, partNumber: product.partNumber, compact: true, modelSlug,
        modelContext: model.model_name || modelSlug, pageType: 'model', sectionContext: 'cleaning_maintenance'
      });
    }
    const href = product.canonicalPart
      ? (de ? '/de/ersatzteil/' : '/onderdeelnummer/') + product.partNumber + '/'
      : (de ? product.sourceDe : product.sourceNl);
    const label = product.canonicalPart
      ? (de ? 'Zum Artikel' : 'Bekijk artikel')
      : (de ? 'Produktinfo bei STIHL' : 'Productinfo bij STIHL');
    const pn = product.partNumber.replace(/^(\d{4})(\d{3})(\d{4})$/, '$1 $2 $3');
    return `<article data-cleaning-product="${product.partNumber}" class="rounded-xl border border-gray-800 bg-gray-950 p-3 space-y-2 min-w-0">
      <h3 class="font-bold text-white text-sm">${escapeHtml(product.name)}</h3>
      <p class="font-mono text-xs text-gray-400">${escapeHtml(pn)}</p>
      <p class="text-xs text-gray-300 leading-relaxed">${escapeHtml(de ? product.de : product.nl)}</p>
      ${links}
      <a href="${escapeHtml(href)}" class="inline-flex items-center min-h-[44px] text-orange-300 font-semibold text-xs hover:underline">${label} →</a>
    </article>`;
  }).join('');

  return `<section id="cleaning-maintenance-products" aria-labelledby="cleaning-maintenance-heading" class="rounded-2xl border border-gray-800 bg-gray-900/60 p-4 sm:p-5 space-y-3">
    <h2 id="cleaning-maintenance-heading" class="text-lg font-bold text-white">${de ? 'Reinigung & Pflege der Motorsäge' : 'Kettingzaag reinigen & onderhouden'}</h2>
    <p class="text-xs text-gray-300">${de ? 'Allgemeine Pflegeprodukte, keine modellbezogenen Ersatzteile. Den Reiniger nur entsprechend der Anleitung verwenden; HD2-Filter nur bei Geräten mit diesem Filter.' : 'Algemene onderhoudsproducten, geen modelspecifieke vervangingsonderdelen. Volg de gebruiksinstructies; reiniging van een HD2-filter is alleen relevant als de machine zo’n filter heeft.'}</p>
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">${cards}</div>
    ${hasDirect ? renderAffiliateDisclosureHtml({ locale }) : ''}
  </section>`;
}
