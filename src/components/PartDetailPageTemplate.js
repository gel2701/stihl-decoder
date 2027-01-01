/**
 * Part Detail Page SSR Template Renderer for STIHLDecoder.nl
 * Phase 52C — Canonical Part Detail View with SEO Thin-Page Protection
 */

import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderAffiliateLink } from './AffiliateLink.js';
import { getDePartPath, isDeIndexApproved } from '../i18n/dePublication.js';
import { PRIMARY_ORIGIN } from '../config.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { PartNameNormalizer } from '../parts/PartNameNormalizer.js';
import { getSafeModelPath } from '../publicationRules.js';
import { AffiliateOfferResolver } from '../affiliate/AffiliateOfferResolver.js';
import { buildCanonicalPartSearchUrl } from '../affiliate/AmazonAffiliateProvider.js';
import { resolveVerifiedReplacementForPart } from '../affiliate/SupersessionOfferResolver.js';
import { renderAffiliateDisclosureHtml } from '../affiliate/AffiliateDisclosure.js';
import { getMarketplaceDisplayName, withAffiliateAttribution } from '../affiliate/Attribution.js';

function marketplaceCtaBadge(label, marketplace) {
  const display = getMarketplaceDisplayName(marketplace);
  if (!display || String(label || '').toLowerCase().includes(display.toLowerCase())) return '';
  return `<span class="opacity-75 text-3xs font-mono">${display}</span> `;
}
import { isPartIndexable, getIndexablePartEntry } from '../seo/PartIndexationRegistry.js';
import { isPartIndexationPilotEnabled, getPartIndexationPilotEntry } from '../seo/PartIndexationPilot.js';
import { renderDiagramAvailabilityNoticeHtml } from './DiagramAvailabilityNotice.js';
import { getVerifiedIndexedPart } from '../parts/VerifiedPartNumberIndex.js';
import { consolidateOffersForDisplay, getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';
import { getPartOriginBadge } from '../RepairSymptomIntelligence.js';
import { directOfferCtaLabel, productLabelForOffer, productLabelMetaForOffer, searchOfferCtaLabel } from '../affiliate/OfferCtaCopy.js';
import { renderPartsListButtonsHtml, PARTS_CONTROLS_SCRIPT_HTML } from '../parts/PartsListButtons.js';

function trackedProductClass(offer = {}) {
  const packageClass = String(offer.package_class || '').toUpperCase();
  if (packageClass === 'SERVICE_KIT' || packageClass.includes('KIT')) return 'kit';
  if (
    offer.is_genuine_oem === true ||
    offer.oem_brand_classification === 'GENUINE_STIHL' ||
    /^stihl$/i.test(String(offer.brand || '').trim())
  ) {
    return 'OEM';
  }
  if (offer.oem_brand_classification || offer.is_genuine_oem === false) return 'aftermarket';
  return null;
}

function trackedOfferId(offer = {}) {
  return String(offer.asin || offer.item_id || offer.bol_product_id || offer.listing_id || offer.offer_id || '').trim();
}

function quoteJsValue(value) {
  if (value === null || value === undefined || value === '') return 'null';
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateAtWord(text, maxLength) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= maxLength) return value;
  const sliced = value.slice(0, maxLength - 1);
  const cut = sliced.includes(' ') ? sliced.replace(/\s+\S*$/, '') : sliced;
  return `${cut.replace(/[.,;:\-—]+$/, '').trimEnd()}…`;
}

function buildPartSeoTitle(formattedPartNo, displayPartName, isIndexable) {
  const suffix = ' | STIHLDecoder';
  if (isIndexable) {
    const prefix = `STIHL ${formattedPartNo} `;
    const tail = ' — Geschikte Modellen';
    // Phase 133: reserve room for the actual part name. The old 65-char budget
    // left only 9 characters for the name, so almost every indexed part page
    // showed an ellipsis ("Ringkett…") instead of the official part name. The
    // total title budget stays at 80 characters (existing SEO contract), so the
    // part number and name come first and only very long names are shortened.
    const nameBudget = Math.max(1, 80 - suffix.length - tail.length - prefix.length);
    return `${prefix}${truncateAtWord(displayPartName, nameBudget)}${tail}${suffix}`;
  }
  const lead = `STIHL ${formattedPartNo} — ${displayPartName}`;
  if (lead.length + suffix.length <= 65) return `${lead}${suffix}`;
  return `${truncateAtWord(lead, 65 - suffix.length)}${suffix}`;
}

export function renderPartDetailPageHtml(rawPartNumberOrResolved, database = null, baseUrl = PRIMARY_ORIGIN) {
  let resolved = null;
  if (rawPartNumberOrResolved && typeof rawPartNumberOrResolved === 'object') {
    if (rawPartNumberOrResolved.part_number) {
      resolved = rawPartNumberOrResolved;
    } else if (rawPartNumberOrResolved.resolved && rawPartNumberOrResolved.resolved.part_number) {
      resolved = rawPartNumberOrResolved.resolved;
    }
  }
  if (!resolved) {
    resolved = PartCatalogResolver.resolvePartNumber(rawPartNumberOrResolved, database);
  }
  const rawPartNumber = typeof rawPartNumberOrResolved === 'string'
    ? rawPartNumberOrResolved
    : (resolved?.part_number || rawPartNumberOrResolved?.partNumber || '');
  const formattedPartNo = resolved?.part_number_display || PartNormalizer.formatPartNumber(rawPartNumber);
  const canonicalUrl = `${baseUrl}/onderdeelnummer/${resolved?.part_number || rawPartNumber}/`;

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: 'Onderdeelnummers', url: '/onderdeelnummer/' },
    { name: `STIHL ${formattedPartNo}`, url: `/onderdeelnummer/${resolved?.part_number || rawPartNumber}/` }
  ];

  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);

  if (!resolved || (!resolved.part_name && resolved.fitment_count === 0)) {
    const fallbackPartNumber = PartNormalizer.normalizePartNumber(rawPartNumber) || String(rawPartNumber || '').replace(/[^0-9]/g, '');
    let activeFallbackOffers = [];
    if (fallbackPartNumber.length === 11) {
      try {
        const fallbackMulti = getPartAffiliateOffers(fallbackPartNumber, '', { market: 'NL' });
        activeFallbackOffers = (fallbackMulti?.direct_offers || []).filter((offer) => offer && offer.url);
      } catch {
        activeFallbackOffers = [];
      }
    }
    const activeFallbackOffersHtml = activeFallbackOffers.length > 0 ? `
    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-4 text-left max-w-xl mx-auto" data-noncanonical-active-offers="true" data-offer-count="${activeFallbackOffers.length}">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-bold text-white">Beschikbare aanbieding voor dit onderdeelnummer</h2>
        <span class="inline-flex items-center px-2 py-0.5 rounded border text-3xs font-bold bg-sky-500/15 text-sky-300 border-sky-500/35">Actieve aanbieding</span>
      </div>
      <p class="text-2xs text-gray-400 leading-relaxed">
        Dit nummer staat niet in de canonieke catalogus, maar er is een gecontroleerde aanbieding die aan het exacte onderdeelnummer is gekoppeld. Controleer het onderdeelnummer op de verpakking en het typeplaatje van uw machine.
      </p>
      ${activeFallbackOffers.map((offer) => {
        const offerTitle = offer.raw_product_title || offer.title || offer.display_title_nl || '';
        const providerName = offer.provider === 'bol' ? 'Bol.com' : (offer.provider === 'ebay' ? 'eBay' : 'Amazon');
        const buttonsHtml = renderMultiMarketplaceButtonsHtml(
          { direct_offers: [offer], search_offers: [] },
          {
            locale: 'nl-NL',
            partNumber: fallbackPartNumber,
            pageType: 'part_detail',
            trackingMode: 'handleAffiliateClick',
            compact: false,
            align: 'start'
          }
        );
        return `<div class="bg-gray-950/75 border border-gray-800 rounded-xl p-3 space-y-2" data-noncanonical-offer="${escapeHtml(offer.bol_product_id || offer.asin || offer.item_id || providerName)}">
          <div class="flex flex-wrap items-center gap-1.5 text-2xs text-gray-400 font-mono">
            <span>${escapeHtml(providerName)}</span>${offer.brand ? `<span>• ${escapeHtml(offer.brand)}</span>` : ''}
          </div>
          ${offerTitle ? `<p class="text-xs text-gray-200 font-semibold leading-snug">${escapeHtml(offerTitle)}</p>` : ''}
          ${buttonsHtml}
        </div>`;
      }).join('')}
      <p class="text-2xs text-gray-500">Actieve aanbieding uit de bestaande affiliate-registers; prijs, voorraad en levering staan op de webwinkelpagina.</p>
    </section>` : '';
    const missingPartJsonLd = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Onderdeelnummers', item: `${baseUrl}/onderdeelnummer/` },
        { '@type': 'ListItem', position: 3, name: `STIHL ${formattedPartNo}`, item: canonicalUrl }
      ]
    };
    const missingPartSeo = renderSeoMeta({
      title: `STIHL ${formattedPartNo} Onderdeel | STIHLDecoder`,
      description: `Onderdeelnummer ${formattedPartNo} is niet gevonden in de canonieke STIHL-onderdelencatalogus. Controleer het nummer of zoek via de decoder.`,
      canonicalUrl,
      robotsContent: 'noindex, follow',
      jsonLdData: missingPartJsonLd
    });
    return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${missingPartSeo}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto px-4 py-2 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="text-xl font-bold text-white flex items-center gap-2">
        <span class="w-8 h-8 shrink-0 rounded bg-orange-600 flex items-center justify-center font-black">S</span>
        STIHL Decoder
      </a>
      <a href="/onderdeelnummer/" class="inline-flex min-h-[44px] items-center text-xs text-orange-400 font-bold hover:underline">← Alle Onderdeelnummers</a>
    </div>
  </header>
  <main id="main-content" class="max-w-4xl mx-auto px-4 py-12 flex-1 w-full space-y-6 text-center">
    <div class="bg-gray-900 border border-gray-800 rounded-2xl p-8 space-y-4 max-w-xl mx-auto">
      <div class="p-3 bg-amber-500/10 text-amber-400 border border-amber-500/20 rounded-full w-12 h-12 flex items-center justify-center mx-auto text-xl font-bold">!</div>
      <h1 class="text-2xl font-extrabold text-white">Onderdeelnummer ${formattedPartNo}</h1>
      <p class="text-xs text-gray-400 leading-relaxed">
        Dit specifieke onderdeelnummer is momenteel niet opgenomen in de canonieke onderdelendatabase of vereist controle van de serieprefix.
      </p>
      <div class="pt-4 flex flex-wrap justify-center gap-2">
        <a href="/#decoder" class="px-5 py-2.5 bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs rounded-xl transition inline-block">
          Zoek via Decoder →
        </a>
        ${fallbackPartNumber.length === 11 ? `<a href="/onderdelen/?q=${encodeURIComponent(fallbackPartNumber)}" data-noncanonical-search-link="true" class="px-5 py-2.5 bg-gray-950 border border-gray-800 hover:border-orange-500/50 text-gray-200 font-bold text-xs rounded-xl transition inline-block">
          Zoek in onderdelenzoeker →
        </a>` : ''}
      </div>
    </div>
    ${activeFallbackOffersHtml}
    </main>
  ${PARTS_CONTROLS_SCRIPT_HTML}
</body>
</html>`;
}

  const isIndexable = Boolean(resolved?.part_number && isPartIndexable(resolved.part_number));
  const indexEntry = isIndexable ? getIndexablePartEntry(resolved.part_number) : null;
  const rawDisplayPartName = indexEntry?.clean_name || resolved.technical_profile?.display_name || resolved.part_name || 'STIHL Vervangingsonderdeel';
  const displayPartName = PartNameNormalizer.normalizeDisplayName(rawDisplayPartName, resolved?.part_number) || rawDisplayPartName;
  const robotsContent = isIndexable ? 'index, follow' : 'noindex, follow';
  const compatibleModels = (rawPartNumberOrResolved && typeof rawPartNumberOrResolved === 'object' && Array.isArray(rawPartNumberOrResolved.compatibleModels))
    ? rawPartNumberOrResolved.compatibleModels
    : (resolved.compatible_models || []);
  // A part page only proves one model when exactly one compatible model is documented.
  // With multiple possible machines the visitor's model is not known and stays null.
  const trackedModelContext = compatibleModels.length === 1 ? (compatibleModels[0]?.model_name || null) : null;
  const trackedModelJs = quoteJsValue(trackedModelContext);
  const fitments = resolved.fitments || [];
  const primarySectionContext = (resolved.technical_profile?.canonical_sections && resolved.technical_profile.canonical_sections.length > 0)
    ? resolved.technical_profile.canonical_sections[0]
    : null;
  const waveIdentifier = indexEntry?.wave_identifier || (isIndexable ? 'indexed' : 'noindex');
  const pageTitle = buildPartSeoTitle(formattedPartNo, displayPartName, isIndexable);
  let metaDescription = truncateAtWord(isIndexable
    ? `Bekijk op welke STIHL machines onderdeel ${formattedPartNo} (${displayPartName.toLowerCase()}) voorkomt (${compatibleModels.length} modellen${primarySectionContext ? `, sectie ${primarySectionContext}` : ''}), met bekende uitvoeringen, montageposities en compatibiliteitsinformatie.`
    : `STIHL onderdeelnummer ${formattedPartNo} (${displayPartName}). Bekijk geschikte modellen, montagelocatie en diagramposities.`, 155);

  const suppliedOffers = (rawPartNumberOrResolved && typeof rawPartNumberOrResolved === 'object' && Array.isArray(rawPartNumberOrResolved.offers))
    ? rawPartNumberOrResolved.offers
    : null;
  const rawOffers = (suppliedOffers || AffiliateOfferResolver.resolveOffers({
    partNumber: resolved.part_number,
    partName: displayPartName,
    model: compatibleModels[0]?.model_id || null,
    market: 'NL'
  })).filter(offer => {
    // Guard direct offers prepared by callers: an eBay offer whose explicit NL
    // shipping fact is false may not render as a direct buy option on the NL page.
    const provider = String(offer?.provider || '').toLowerCase();
    const isEbay = provider === 'ebay' || /^ebay\./i.test(String(offer?.marketplace || ''));
    if (!isEbay) return true;
    if (offer.offer_type === 'SEARCH_LINK' || offer.match_type === 'SEARCH_LINK') return true;
    return offer.ships_to_nl !== false;
  });
  const consolidatedOffersResult = consolidateOffersForDisplay(rawOffers, { locale: 'nl-NL' });
  const offers = consolidatedOffersResult.all_offers.length > 0 ? consolidatedOffersResult.all_offers : rawOffers;
  // Phase 118: primary direct buttons keep their place; every other verified
  // direct offer becomes a compact extra option in the quick-buy row and a
  // full card in the offers section. Search links stay untouched.
  const alternativeOffers = consolidatedOffersResult.alternative_offers || [];
  const primaryOffers = consolidatedOffersResult.all_offers.length > 0
    ? [...consolidatedOffersResult.direct_offers, ...consolidatedOffersResult.search_offers]
    : rawOffers;
  const hasVerifiedDirectOffer = offers.some((o) => o && o.offer_type !== 'SEARCH_LINK' && o.match_type !== 'SEARCH_LINK' && (o.is_verified || o.match_type === 'MANUAL_ASIN' || o.is_direct === true));
  const alternativeBuyOptionsHtml = alternativeOffers.length > 0 ? (() => {
    const shown = alternativeOffers.slice(0, 3);
    const rest = alternativeOffers.length - shown.length;
    const basePosition = primaryOffers.filter(o => o && o.offer_type !== 'SEARCH_LINK' && (o.is_verified || o.match_type === 'MANUAL_ASIN' || o.is_direct === true)).length;
    return `<div class="mt-2 flex flex-wrap items-center gap-1.5" data-offer-group="alternatives" aria-label="Extra geverifieerde koopopties">
      ${shown.map((o, i) => {
        const prov = String(o.provider || 'amazon').toLowerCase();
        const mkt = o.marketplace || (prov === 'ebay' ? 'ebay.nl' : 'amazon.nl');
        const pos = basePosition + i + 1;
        const altProductLabel = productLabelMetaForOffer(o, 'nl-NL');
        const altCta = directOfferCtaLabel(o, 'nl-NL');
        return `<span class="inline-flex flex-col items-start gap-0.5" data-offer-wrap="true"><span class="inline-flex items-center px-1.5 py-0.5 rounded border text-3xs font-bold whitespace-nowrap ${altProductLabel.cssClass}" data-product-label="${altProductLabel.label}" data-product-label-code="${altProductLabel.code}">${altProductLabel.label}</span><a href="${withAffiliateAttribution(o.url, { provider: prov, marketplace: mkt, pageType: 'part_detail', partNumber: resolved.part_number, model: trackedModelContext || undefined, placement: 'alternative', linkType: 'DIRECT_OFFER' })}" target="_blank" rel="sponsored nofollow noopener" data-part-number="${resolved.part_number}" data-provider="${prov}" data-marketplace="${mkt}" data-offer-type="ALTERNATIVE_DIRECT" data-offer-position="${pos}" data-offer-id="${trackedOfferId(o)}" data-placement="alternative" data-product-class="${trackedProductClass(o) || ''}" data-page-type="part_detail" class="inline-flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-lg bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-700 text-2xs font-semibold" onclick="window.handleAffiliateClick?.(this,event,{provider:'${prov}',marketplace:'${mkt}',part_number:'${resolved.part_number}',offer_type:'ALTERNATIVE_DIRECT',link_type:'DIRECT_OFFER',offer_position:${pos},is_genuine_oem:${Boolean(o.is_genuine_oem)},package_class:'${o.package_class || 'SINGLE_UNIT'}',asin_if_known:'${o.asin || ''}',offer_id:${quoteJsValue(trackedOfferId(o))},product_class:${quoteJsValue(trackedProductClass(o))},page_type:'part_detail',model:${trackedModelJs},product_verified:true,placement:'part_detail_alternative',section_context:'quick_buy',page_path:window.location.pathname});">${marketplaceCtaBadge(altCta, mkt)}${altCta} ↗</a></span>`;
      }).join('')}
      ${rest > 0 ? `<a href="#waar-te-koop-heading" class="inline-flex items-center min-h-[44px] px-2 text-2xs text-orange-300 underline font-semibold">+${rest} meer koopoptie${rest === 1 ? '' : 's'}</a>` : ''}
    </div>`;
  })() : '';
  const isDirectOfferRow = (o) => Boolean(o)
    && o.offer_type !== 'SEARCH_LINK'
    && o.match_type !== 'SEARCH_LINK'
    && (o.is_verified === true || o.match_type === 'MANUAL_ASIN' || o.is_direct === true);
  const directOffersForNav = [
    ...(consolidatedOffersResult.direct_offers || []),
    ...(consolidatedOffersResult.alternative_offers || []),
    ...offers
  ].filter(isDirectOfferRow);
  const directAmazonMarkets = new Set(
    directOffersForNav
      .filter(o => String(o.provider || 'amazon').toLowerCase() === 'amazon' && isDirectOfferRow(o))
      .map(o => String(o.marketplace || 'amazon.nl').toLowerCase())
  );
  const hasAnyDirectOffer = directOffersForNav.some(isDirectOfferRow);
  // A marketplace that already has a verified direct offer must not also show
  // a competing search fallback for the same marketplace. Search links for a
  // marketplace without a direct offer stay available as collapsed secondary
  // options whenever a direct purchase route exists.
  const amazonSearchLinks = (process.env.AMAZON_AFFILIATE_ENABLED === 'true' || process.env.AMAZON_AFFILIATE_ENABLED === '1') && process.env.AFFILIATE_ENABLED !== 'false' && process.env.AFFILIATE_ENABLED !== '0' ? ['amazon.nl', 'amazon.de'].map(marketplace => ({
    marketplace,
    url: buildCanonicalPartSearchUrl(resolved.part_number, marketplace)
  })).filter(link => link.url && !directAmazonMarkets.has(String(link.marketplace).toLowerCase())) : [];
  // Phase 133: indexed pages that already have a verified direct offer tell
  // visitors and search engines about the purchase option in the snippet,
  // without making price, stock or sales claims.
  if (isIndexable && directOffersForNav.some(isDirectOfferRow)) {
    metaDescription = truncateAtWord(`Bekijk op welke STIHL machines onderdeel ${formattedPartNo} (${displayPartName.toLowerCase()}) voorkomt (${compatibleModels.length} modellen${primarySectionContext ? `, sectie ${primarySectionContext}` : ''}). Directe koopmogelijkheden en compatibiliteit.`, 155);
  }
  const partOriginBadge = getPartOriginBadge({ part_name: displayPartName, available_offers: offers }, 'nl-NL');
  const hasNlShippingQuick = offers.some(o => o
    && (o.is_verified || o.match_type === 'MANUAL_ASIN' || o.is_direct !== false)
    && o.offer_type !== 'SEARCH_LINK'
    && o.match_type !== 'SEARCH_LINK'
    && (
      o.ships_to_nl === true
      || o.shipping_verified_nl === true
      || o.country_shipping_status?.NL?.status === 'CONFIRMED_NL'
      || (((String(o.provider || '').toLowerCase() === 'amazon') || (String(o.provider || '').toLowerCase() === 'ebay'))
        && (o.marketplace === 'amazon.nl' || o.marketplace === 'ebay.nl')
        && o.ships_to_nl !== false)
    ));
  const partFaqs = isIndexable ? [
    {
      question: `Op welke STIHL machines past onderdeel ${formattedPartNo}?`,
      answer: compatibleModels.length > 0
        ? `In de canonieke onderdelencatalogus is STIHL ${formattedPartNo} (${displayPartName}) gekoppeld aan ${compatibleModels.length} machine(s), waaronder ${compatibleModels.slice(0, 4).map(m => m.model_name).join(', ')}. Controleer altijd typeplaatje en tekeningpositie van uw specifieke uitvoering.`
        : `Controleer via het typeplaatje en de onderdelentekening of STIHL ${formattedPartNo} (${displayPartName}) aansluit op uw machine-uitvoering.`
    },
    {
      question: `Is STIHL ${formattedPartNo} verkrijgbaar als origineel STIHL of passend alternatief?`,
      answer: offers.some(o => o && o.offer_type !== 'SEARCH_LINK' && (o.is_verified || o.match_type === 'MANUAL_ASIN' || o.is_direct !== false))
        ? `Elke geverifieerde aanbieding op deze pagina toont expliciet of het om Origineel STIHL, Aftermarket of een Onderhoudsset gaat, inclusief controle op verzending naar Nederland.`
        : `Op deze pagina wordt onderscheid gemaakt tussen Origineel STIHL en Aftermarket zodra een gecontroleerde aanbieding beschikbaar is.`
    }
  ] : [];

  // Group fitments by section (meaningful, resolved diagram sections only, including verified multi-section contexts)
  const sectionMap = new Map();
  const seenInDetailSection = new Map();
  for (const f of fitments) {
    const resolvedSecs = Array.isArray(f.resolved_sections) && f.resolved_sections.length > 0
      ? f.resolved_sections.map(rs => rs.section_name)
      : [f.section_name];

    for (const sName of resolvedSecs) {
      if (!sName || sName === 'Unresolved Diagram Section' || sName === 'Algemene sectie' || sName === 'general_unresolved') {
        continue;
      }
      if (!sectionMap.has(sName)) {
        sectionMap.set(sName, []);
        seenInDetailSection.set(sName, new Set());
      }
      const dedupKey = `${f.canonical_model_id}::${f.diagram_position || ''}`;
      if (!seenInDetailSection.get(sName).has(dedupKey)) {
        seenInDetailSection.get(sName).add(dedupKey);
        sectionMap.get(sName).push({
          ...f,
          section_name: sName
        });
      }
    }
  }

  const supersession = resolved.technical_profile?.supersession;
  let supersessionHtml = '';
  if (supersession && supersession.replaced_by && supersession.public_active && supersession.applicability !== 'EVIDENCE_ONLY_SCOPE_UNRESOLVED') {
    const formattedReplacedBy = PartNormalizer.formatPartNumber(supersession.replaced_by) || supersession.replaced_by;
    const targetLinkHtml = supersession.target_in_catalog
      ? `<a href="/onderdeelnummer/${supersession.replaced_by}/" class="text-amber-400 hover:text-amber-300 font-mono font-bold underline ml-1">STIHL ${formattedReplacedBy} →</a>`
      : `<span class="font-mono font-bold text-amber-300 ml-1">STIHL ${formattedReplacedBy}</span>`;

    let noticeText = '';
    const serialCond = supersession.scope?.serial_condition;
    if (serialCond && serialCond.serial) {
      noticeText = `STIHL technische documentatie (${supersession.source_document || 'TI'}) vermeldt voor deze toepassing een wijziging vanaf serienummer <strong>${serialCond.serial}</strong> naar onderdeel: ${targetLinkHtml}.`;
    } else if (supersession.scope?.model_ids && supersession.scope.model_ids.length > 0) {
      const modelsDisplay = supersession.scope.model_ids.map(m => m.toUpperCase().replace(/_/g, ' ')).join(', ');
      noticeText = `Volgens officiële STIHL technische documentatie (${supersession.source_document || 'TI'}) geldt voor <strong>${modelsDisplay}</strong> een vervanging naar onderdeel: ${targetLinkHtml}.`;
    } else if (supersession.applicability === 'GLOBAL_EXPLICIT') {
      noticeText = `Volgens officiële STIHL technische documentatie (${supersession.source_document || 'TI'}) is dit onderdeelnummer <strong>vervangen door</strong>: ${targetLinkHtml}.`;
    }

    const replacementRes = resolveVerifiedReplacementForPart(resolved.part_number);
    const replacementOffersHtml = (replacementRes.has_supersession && replacementRes.replacement_offers.length > 0)
      ? `<div id="officiele-vervanger" class="mt-3 pt-3 border-t border-amber-500/20 space-y-2">
          <div class="text-2xs font-bold text-amber-200 uppercase tracking-wide">Bewezen officiële vervanger (${replacementRes.to_part_formatted} — vervangt ${formattedPartNo})</div>
          <p class="text-2xs text-gray-300 leading-relaxed">${replacementRes.difference_summary_nl}</p>
          <div class="flex flex-wrap gap-2">
            ${replacementRes.replacement_offers.slice(0, 4).map((ro, idx) => `
              <a href="${withAffiliateAttribution(ro.url, { provider: ro.provider, marketplace: ro.marketplace, pageType: 'part_detail', partNumber: resolved.part_number, placement: 'replacement', linkType: 'DIRECT_OFFER' })}" target="_blank" rel="sponsored nofollow noopener"
                data-part-number="${resolved.part_number}" data-replacement-part="${ro.replacement_part_number}" data-provider="${ro.provider}" data-marketplace="${ro.marketplace}" data-offer-type="VERIFIED_REPLACEMENT" data-offer-position="${idx + 1}"
                class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600/90 hover:bg-amber-500 text-white font-bold text-xs transition">
                <span>${marketplaceCtaBadge(ro.label, ro.marketplace)}${ro.label}</span>
                <span aria-hidden="true">↗</span>
              </a>`).join('')}
          </div>
        </div>`
      : '';

    if (noticeText) {
      supersessionHtml = `
    <!-- Superseded Part Notice Banner -->
    <div class="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-left">
      <div class="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-400 font-bold flex items-center justify-center shrink-0">ℹ</div>
      <div class="space-y-1 flex-1">
        <div class="text-sm font-bold text-amber-300">Vervangen onderdeelnummer</div>
        <p class="text-xs text-gray-300 leading-relaxed">
          ${noticeText}
        </p>
        ${replacementOffersHtml}
      </div>
    </div>`;
    }
  }

  const partJsonLdData = [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Onderdeelnummers', item: `${baseUrl}/onderdeelnummer/` },
        { '@type': 'ListItem', position: 3, name: `STIHL ${formattedPartNo}`, item: canonicalUrl }
      ]
    }
  ];
  if (isIndexable) {
    partJsonLdData.push({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: `STIHL ${formattedPartNo} ${displayPartName}`,
      mpn: formattedPartNo,
      sku: resolved?.part_number || rawPartNumber,
      brand: { '@type': 'Brand', name: 'STIHL' },
      description: metaDescription,
      category: 'Tuin- en bosbouwmachine onderdelen'
    });
    if (partFaqs.length > 0) {
      partJsonLdData.push({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: partFaqs.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: { '@type': 'Answer', text: item.answer }
        }))
      });
    }
  }
  const partAlternates = isDeIndexApproved()
    ? { 'nl-NL': `/onderdeelnummer/${resolved.part_number}/`, 'de-DE': getDePartPath(resolved.part_number) }
    : null;
  const partSeoMeta = renderSeoMeta({
    title: pageTitle,
    description: metaDescription,
    canonicalUrl,
    robotsContent,
    alternates: partAlternates,
    jsonLdData: partJsonLdData
  });

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${partSeoMeta}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 shrink-0 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div>
          <span class="text-lg sm:text-xl font-bold tracking-tight text-white flex items-center gap-2">
            STIHL Decoder
          </span>
          <span class="text-2xs text-gray-400 block -mt-1 font-mono">Onderdeel Details</span>
        </div>
      </a>
      <nav aria-label="Hoofdnavigatie" class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:w-auto sm:justify-end">
        <a href="/onderdelen/" class="hidden sm:inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition">
          Onderdelen Zoeker
        </a>
        <a href="/onderdeelnummer/" class="inline-flex min-h-[44px] items-center text-orange-400 font-bold hover:underline">
          ← Alle Onderdeelnummers
        </a>
      </nav>
    </div>
  </header>

  <main id="main-content" class="max-w-5xl mx-auto px-4 py-8 flex-1 w-full space-y-8">
    ${breadcrumbsHtml}

    <header class="space-y-3 border-b border-gray-800 pb-6">
      <div class="flex flex-wrap items-center gap-2">
        <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
          Canonieke Onderdelencatalogus
        </span>
        <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 inline-block">
          ✓ Gedocumenteerd
        </span>
      </div>
      <button type="button" id="back-to-search-results" data-back-to-search="true" class="hidden min-h-[44px] items-center gap-1.5 px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 text-xs font-semibold hover:border-orange-500/60">← Terug naar zoekresultaten</button>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        STIHL ${formattedPartNo}${isIndexable ? ` — ${displayPartName}` : ''}
      </h1>
      <p class="text-lg text-orange-400 font-semibold">
        ${isIndexable ? `${displayPartName} & Compatibiliteit` : displayPartName}
      </p>
      <p class="text-xs text-gray-400 leading-relaxed max-w-3xl">
        Canonieke referentie voor STIHL onderdeelnummer <strong>${formattedPartNo}</strong>. Controleer altijd het typeplaatje en de specifieke machine-uitvoering vóór montage.
      </p>
      ${getVerifiedIndexedPart(resolved.part_number) ? `<p class="text-xs">
        <a href="/onderdeelnummer/stihl-${resolved.part_number.slice(0, 4)}/" class="text-orange-400 font-semibold hover:underline">Alle geverifieerde onderdelen in serie ${resolved.part_number.slice(0, 4)} →</a>
      </p>` : ''}
    </header>
    <!-- Compact purchase actions: visible immediately on mobile before technical details. -->
    ${offers.length > 0 ? `
    <nav aria-label="Snel bestellen" data-quick-buy-nav="true" data-quick-buy-mode="${hasAnyDirectOffer ? 'direct' : 'search'}" class="rounded-xl border border-orange-500/30 bg-orange-950/20 p-3 sm:p-4">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-sm font-bold text-white">${hasAnyDirectOffer ? 'Direct bestellen' : 'Zoek dit onderdeel online'}</span>
          <span class="text-xs text-gray-300">${hasAnyDirectOffer ? 'Prijs en beschikbaarheid bij de webshop' : 'Nog geen bevestigd direct aanbod; bekijk de zoekopties bij de webshop'}</span>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="inline-flex items-center px-2 py-0.5 rounded border text-3xs font-bold ${partOriginBadge.cssClass}">${partOriginBadge.label}</span>
          ${hasNlShippingQuick ? '<span class="inline-flex items-center px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-3xs font-bold">Verzending NL bevestigd</span>' : ''}
        </div>
      </div>
      <div class="flex flex-col sm:flex-row flex-wrap gap-2">
        ${primaryOffers.map((offer, offerIdx) => {
          // The quick-buy nav renders every provider, so label, marketplace and
          // click tracking must come from the offer itself. Using Amazon defaults
          // here labelled eBay links as "Bekijk op Amazon.nl" and attributed the
          // click to Amazon.
          const offerPosition = offerIdx + 1;
          const providerId = String(offer.provider || 'amazon').toLowerCase();
          const isEbay = providerId === 'ebay';
          const isBol = providerId === 'bol';
          const market = offer.marketplace || (isEbay ? 'ebay.nl' : (isBol ? 'bol.com' : 'amazon.nl'));
          const isDirect = isEbay ? (offer.is_direct !== false && offer.offer_type !== 'SEARCH_LINK') : (isBol ? (offer.is_direct !== false && offer.offer_type !== 'SEARCH_LINK') : Boolean(offer.is_verified || offer.match_type === 'MANUAL_ASIN'));
          const kind = isEbay ? (offer.match_type || 'DIRECT_EBAY_ITEM') : (isBol ? (offer.offer_type || 'DIRECT_BOL_ITEM') : (isDirect ? 'MANUAL_ASIN' : 'SEARCH_LINK'));
          const label = isDirect
            ? directOfferCtaLabel(offer, 'nl-NL')
            : searchOfferCtaLabel(offer, 'nl-NL');
          const quickProductLabel = isDirect
            ? productLabelMetaForOffer({
                ...offer,
                package_class: offer.package_class || (/onderhoudsset|wartungsset/i.test(String(label)) ? 'SERVICE_KIT' : undefined)
              }, 'nl-NL')
            : null;
          const directPeerCount = isDirect ? primaryOffers.filter((other) => {
            if (!other || other === offer) return false;
            const otherProv = String(other.provider || 'amazon').toLowerCase();
            const otherMkt = other.marketplace || (otherProv === 'ebay' ? 'ebay.nl' : (otherProv === 'bol' ? 'bol.com' : 'amazon.nl'));
            const otherDirect = otherProv === 'ebay' ? (other.is_direct !== false && other.offer_type !== 'SEARCH_LINK') : (otherProv === 'bol' ? (other.is_direct !== false && other.offer_type !== 'SEARCH_LINK') : Boolean(other.is_verified || other.match_type === 'MANUAL_ASIN'));
            return otherDirect && otherProv === providerId && otherMkt === market;
          }).length : 0;
          const quickVariant = isDirect && directPeerCount > 0
            ? (offer.brand || offer.seller_name || offer.manufacturer || `Aanbieding ${offerPosition}`)
            : '';
          const attributedUrl = withAffiliateAttribution(offer.url, { provider: providerId, marketplace: market, pageType: 'part_detail', partNumber: resolved.part_number, model: trackedModelContext || undefined, placement: 'quick_buy', linkType: isDirect ? 'DIRECT_OFFER' : 'SEARCH_FALLBACK' });
          const quickAnchor = `<a href="${attributedUrl}" target="_blank" rel="sponsored nofollow noopener"
            data-part-number="${resolved.part_number}" data-provider="${providerId}" data-marketplace="${market}" data-offer-type="${kind}" data-offer-position="${offerPosition}" data-offer-id="${trackedOfferId(offer)}" data-placement="primary" data-product-class="${trackedProductClass(offer) || ''}" data-page-type="part_detail"
            class="flex items-center justify-center gap-1.5 min-h-[44px] w-full sm:w-auto px-4 py-2.5 rounded-lg text-sm font-bold ${isDirect ? 'bg-orange-600 hover:bg-orange-500 text-white' : 'bg-gray-800 hover:bg-gray-700 text-white'}"
            onclick="window.handleAffiliateClick?.(this,event,{provider:'${providerId}',marketplace:'${market}',part_number:'${resolved.part_number}',offer_type:'${kind}',link_type:'${isDirect ? 'DIRECT_OFFER' : 'SEARCH_FALLBACK'}',offer_position:${offerPosition},is_genuine_oem:${Boolean(offer.is_genuine_oem)},package_class:'${offer.package_class || 'SINGLE_UNIT'}',asin_if_known:'${offer.asin || ''}',offer_id:${quoteJsValue(trackedOfferId(offer))},product_class:${quoteJsValue(trackedProductClass(offer))},page_type:'part_detail',model:${trackedModelJs},product_verified:${isDirect},placement:'part_detail_quick_buy',section_context:'quick_buy',page_path:window.location.pathname});">
            ${marketplaceCtaBadge(label, market)}${label}${quickVariant ? ` <span class="text-3xs font-normal opacity-80" data-offer-variant="true">· ${escapeHtml(quickVariant)}</span>` : ''} ↗</a>`;
          return quickProductLabel
            ? `<span class="inline-flex flex-col items-stretch sm:items-start gap-0.5 w-full sm:w-auto" data-offer-wrap="true"><span class="inline-flex items-center px-1.5 py-0.5 rounded border text-3xs font-bold whitespace-nowrap ${quickProductLabel.cssClass}" data-product-label="${quickProductLabel.label}" data-product-label-code="${quickProductLabel.code}">${quickProductLabel.label}</span>${quickAnchor}</span>`
            : quickAnchor;
        }).join('')}
      </div>
      ${alternativeBuyOptionsHtml}
      <p class="text-2xs text-gray-400 mt-2">Affiliatelinks. Controleer de uitvoering en compatibiliteit vóór bestellen.</p>
    </nav>` : ''}
    <section class="rounded-xl border border-gray-800 bg-gray-900/60 p-3 space-y-1" data-parts-list-actions="true">
      <p class="text-2xs text-gray-300">Bewaar of volg dit onderdeel lokaal in Mijn Machinegarage. Bewaard betekent nooit automatisch compatibel.</p>
      ${renderPartsListButtonsHtml({
        partNumber: resolved.part_number,
        partName: displayPartName,
        locale: 'nl-NL',
        allowModelSelect: true,
        compatibleModels,
        hasVerifiedOffer: hasVerifiedDirectOffer
      })}
    </section>
    ${amazonSearchLinks.length ? (() => {
      const searchFallbackBody = `<p class="text-xs text-gray-300 mb-2">Zoekresultaten zijn geen geverifieerde productaanbiedingen. Controleer het onderdeel vóór bestellen.</p>
      <div class="flex flex-col sm:flex-row gap-2">${amazonSearchLinks.map(link => `<a href="${withAffiliateAttribution(link.url, { provider: 'amazon', marketplace: link.marketplace, pageType: 'part_detail', partNumber: resolved.part_number, model: trackedModelContext || undefined, placement: 'search', linkType: 'SEARCH_FALLBACK' })}" target="_blank" rel="sponsored nofollow noopener" data-part-number="${resolved.part_number}" data-marketplace="${link.marketplace}" data-offer-type="SEARCH_LINK" data-placement="primary" data-page-type="part_detail" class="flex items-center justify-center min-h-[44px] px-4 py-2.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-sm font-bold text-white" onclick="window.handleAffiliateClick?.(this,event,{provider:'amazon',marketplace:'${link.marketplace}',part_number:'${resolved.part_number}',offer_type:'SEARCH_LINK',link_type:'SEARCH_FALLBACK',offer_position:0,is_genuine_oem:false,package_class:'SINGLE_UNIT',asin_if_known:'',offer_id:null,product_class:null,page_type:'part_detail',model:${trackedModelJs},product_verified:false,placement:'part_detail_search',section_context:'search',page_path:window.location.pathname});">Zoek dit onderdeel op Amazon.${link.marketplace.slice(-2)} ↗</a>`).join('')}</div>
      <p class="text-2xs text-gray-400 mt-2">Affiliatelinks: wij kunnen commissie ontvangen bij een aankoop.</p>`;
      if (hasAnyDirectOffer) {
        return `<details class="rounded-xl border border-gray-800 bg-gray-900 p-3 sm:p-4" data-search-options="collapsed"><summary class="cursor-pointer select-none list-none inline-flex items-center min-h-[44px] text-xs font-semibold text-gray-300 hover:text-white">🔍 Meer zoekopties (+${amazonSearchLinks.length})</summary><div class="pt-2">${searchFallbackBody}</div></details>`;
      }
      return `<nav aria-label="Zoek dit onderdeel op Amazon" class="rounded-xl border border-gray-800 bg-gray-900 p-3 sm:p-4">${searchFallbackBody}</nav>`;
    })() : ''}
${supersessionHtml}

    ${offers.length > 0 ? (() => {
      const hasVerifiedOffer = hasAnyDirectOffer || offers.some(o => isDirectOfferRow(o));
      const sectionTitle = hasVerifiedOffer ? 'Waar te koop — Beschikbare Aanbiedingen' : 'Zoek dit onderdeel online';
      const sectionPill = hasVerifiedOffer ? 'Geverifieerde Producten & Zoekopties' : 'Online zoeken';
      const sectionIntro = hasVerifiedOffer
        ? 'Voor dit onderdeel is een gecontroleerde productaanbieding beschikbaar via aangesloten webwinkels, inclusief technische compatibiliteitsinformatie.'
        : 'Er is nog geen vooraf bevestigde directe productaanbieding. Gebruik de zoekopdrachten bij de aangesloten webwinkels. Beschikbaarheid en exacte productmatch zijn niet vooraf bevestigd.';
      const sectionId = hasVerifiedOffer ? 'waar-te-koop-heading' : 'zoek-online-heading';

      return `
    <!-- Commercial Offers Section ("${sectionTitle}") -->
    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-5 sm:p-6 space-y-4 text-xs" aria-labelledby="${sectionId}">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-800/80 pb-3">
        <div class="flex flex-wrap items-center gap-2">
          <h2 id="${sectionId}" class="text-base font-bold text-white">${sectionTitle}</h2>
          <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2.5 py-0.5 rounded border border-orange-500/20">${sectionPill}</span>
        </div>
        <span class="text-3xs text-gray-500">Transparante affiliate-verwijzingen</span>
      </div>
      <p class="text-xs text-gray-400 leading-relaxed">
        ${sectionIntro}
      </p>
      <div class="space-y-4">
        ${offers.map((offer, offerIdx) => {
          const offerPosition = offerIdx + 1;
          const providerId = String(offer.provider || 'amazon').toLowerCase();
          const isEbay = providerId === 'ebay';
          const isBol = providerId === 'bol';
          const isVerified = Boolean(offer.is_verified || offer.match_type === 'MANUAL_ASIN' || ((isEbay || isBol) && offer.offer_type !== 'SEARCH_LINK'));
          const marketplace = offer.marketplace || (isEbay ? 'ebay.nl' : (isBol ? 'bol.com' : 'amazon.nl'));
          const isGerman = marketplace === 'amazon.de' || marketplace === 'ebay.de';
          const marketplaceDisplay = isBol
            ? 'Bol.com'
            : (isEbay
              ? (marketplace === 'ebay.de' ? 'eBay.de' : 'eBay.nl')
              : (marketplace === 'amazon.de' ? 'Amazon.de' : 'Amazon.nl'));
          const isGenuineOem = Boolean(offer.is_genuine_oem || offer.oem_brand_classification === 'GENUINE_STIHL' || offer.oem_brand_classification === 'GENUINE_STIHL_OEM');
          const pkgClass = offer.package_class || 'SINGLE_UNIT';
          const pkgLabelNl = pkgClass === 'SERVICE_KIT'
            ? 'Onderhoudsset'
            : (pkgClass === 'REPAIR_KIT'
              ? 'Reparatieset'
              : (Number(offer.package_quantity) > 1 ? `Multipack (${offer.package_quantity} stuks)` : 'Enkelstuks'));
          const isSagenspezi = !isEbay && !isBol && isGerman && (offer.seller_name === 'Sägenspezi' || /\bsägenspezi\b/i.test(`${offer.brand || ''} ${offer.raw_product_title || offer.title || ''}`));
          const buttonText = isVerified
            ? directOfferCtaLabel({ ...offer, package_class: pkgClass }, 'nl-NL')
            : searchOfferCtaLabel(offer, 'nl-NL');
          const productTitle = offer.display_title_nl || (isVerified
            ? (isGenuineOem ? `Origineel STIHL ${displayPartName.toLowerCase()} – ${formattedPartNo}` : `${offer.brand ? `${offer.brand} ` : ''}passend ${displayPartName.toLowerCase()} – ${formattedPartNo}`)
            : `STIHL ${formattedPartNo} ${displayPartName}`);
          const productLabel = productLabelForOffer({ ...offer, package_class: pkgClass }, 'nl-NL');
          const descriptionText = isVerified
            ? (isBol
                ? `Directe productvermelding via Bol.com${offer.brand ? ` (${offer.brand})` : ''}. Verpakking: ${pkgLabelNl}. Controleer uitvoering en compatibiliteit vóór bestelling.`
                : (isEbay
                  ? `Directe aanbieding via ${marketplaceDisplay}${offer.seller_name ? ` (verkoper: ${offer.seller_name})` : ''}. Verpakking: ${pkgLabelNl}. Verzending naar Nederland is bevestigd.`
                  : `Gecontroleerde directe productvermelding via ${marketplaceDisplay}${isSagenspezi ? ' (Sägenspezi)' : (offer.brand ? ` (${offer.brand})` : '')}. Verpakking: ${pkgLabelNl}. Controleer uitvoering en bouwjaar vóór bestelling.`))
            : `U opent een zoekopdracht op ${isEbay ? 'eBay' : 'Amazon'} voor STIHL onderdeel ${formattedPartNo}. Beschikbaarheid en exacte overeenkomst zijn niet vooraf bevestigd.`;
          const ariaLabel = offer.cta_aria_label || `${buttonText} voor STIHL onderdeel ${formattedPartNo}`;
          const offerType = offer.match_type || (isVerified ? (isEbay ? 'DIRECT_EBAY_ITEM' : (isBol ? 'DIRECT_BOL_ITEM' : 'MANUAL_ASIN')) : 'SEARCH_LINK');
          const placement = isVerified ? (isEbay ? 'verified_product_card_ebay' : (isBol ? 'verified_product_card_bol' : (isGerman ? 'verified_product_card_de' : 'verified_product_card'))) : 'search_fallback';

          const redirectParams = new URLSearchParams({
            url: offer.url,
            part_number: resolved.part_number,
            model: compatibleModels[0]?.model_id || '',
            provider: providerId,
            marketplace: marketplace,
            offer_type: offerType,
            match_type: offerType,
            asin_if_known: offer.asin || '',
            product_verified: isVerified ? 'true' : 'false',
            placement: placement,
            query_variant: offer.query_variant || '',
            section_context: primarySectionContext || '',
            wave_identifier: waveIdentifier,
            seo_tier: indexEntry?.seo_tier || (isIndexable ? 'SEO_TIER_A' : 'SEO_TIER_C'),
            commercial_tier: indexEntry?.commercial_tier || 'COMMERCIAL_UNKNOWN'
          });
          const safePrimarySec = (primarySectionContext || '').replace(/'/g, "\\'");

          if (isVerified) {
            // Enhanced Verified Product Card (Phase 68A / Phase 70 Multi-Marketplace / Phase 81.1 eBay)
            const hasNlShipping = offer.shipping_to_nl_status === 'SHIPS_TO_NL_CONFIRMED' || offer.ships_to_nl === true;
            return `
            <div class="p-4 sm:p-5 rounded-xl bg-gradient-to-br from-gray-950 via-gray-900 to-gray-950 border ${isGerman ? 'border-amber-500/30 hover:border-amber-500/50' : 'border-emerald-500/30 hover:border-emerald-500/50'} shadow-sm transition space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="text-3xs font-mono font-bold px-2 py-0.5 rounded-full ${isGerman ? 'bg-amber-500/10 text-amber-300 border border-amber-500/30' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'}">
                    ✓ ${(isEbay || isBol) ? `Directe Link (${marketplaceDisplay})` : (isGerman ? 'Directe Link (Amazon.de)' : 'Geverifieerd Product (Directe Link)')}
                  </span>
                  <span class="text-3xs font-mono px-2 py-0.5 rounded bg-gray-800 text-gray-200 border border-gray-700" data-product-label="${productLabel}">
                    ${productLabel}
                  </span>
                  ${(isEbay || isGerman) && offer.seller_name ? `
                  <span class="text-3xs font-mono px-2 py-0.5 rounded bg-amber-950/40 text-amber-200 border border-amber-700/40 font-semibold">
                    Verkoper: ${offer.seller_name}
                  </span>
                  ` : ''}
                  ${hasNlShipping ? `
                  <span class="text-3xs font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/30">
                    🇳🇱 Verzending naar NL bevestigd
                  </span>
                  ` : ''}
                </div>
                <span class="text-3xs text-gray-400 font-mono">${isBol ? `Bol.com-ID: ${offer.bol_product_id || '—'} · Bol.com` : (isEbay ? `eBay Item: ${offer.item_id || '—'} · ${marketplaceDisplay}` : `ASIN: ${offer.asin || '—'} · ${marketplaceDisplay}`)}</span>
              </div>

              <div>
                <h3 class="text-sm sm:text-base font-bold text-white leading-snug">${productTitle}</h3>
                <p class="text-2xs text-gray-400 mt-1 leading-relaxed">${descriptionText}</p>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-2xs border-t border-gray-800/60">
                <div>
                  <span class="text-gray-400 block font-medium">${(isEbay || isBol) ? 'Aanbieder / Merk:' : 'Fabrikant/Merk:'}</span>
                  <span class="text-gray-200 font-bold">${offer.manufacturer || offer.brand || offer.seller_name || ((isEbay || isBol) ? marketplaceDisplay : 'Fabrikant')}</span>
                </div>
                <div>
                  <span class="text-gray-400 block font-medium">Fabrikantcode (MPN):</span>
                  <span class="text-gray-200 font-mono font-semibold">${offer.mpn || formattedPartNo}</span>
                </div>
                <div>
                  <span class="text-gray-400 block font-medium">STIHL Onderdeel:</span>
                  <span class="text-orange-400 font-mono font-bold">${formattedPartNo}</span>
                </div>
                <div>
                  <span class="text-gray-400 block font-medium">Geschikt voor:</span>
                  <span class="text-gray-300 truncate block" title="${compatibleModels.map(m => m.model_name).join(', ')}">
                    ${compatibleModels.slice(0, 3).map(m => m.model_name).join(', ')}${compatibleModels.length > 3 ? ` +${compatibleModels.length - 3}` : ''}
                  </span>
                </div>
              </div>

              <div class="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-gray-800/40">
                <span class="text-3xs text-gray-400 leading-tight">
                  ${isBol
                    ? `Directe productpagina op bol.com (${offer.brand || 'Fabrikant'} verpakking). Geen onbevestigde prijs- of voorraadclaims. Actuele prijs en beschikbaarheid op bol.com.`
                    : (isEbay
                      ? `Directe aanbieding op ${marketplaceDisplay}${offer.seller_name ? ` (verkoper: ${offer.seller_name})` : ''}. Verzending naar Nederland bevestigd. Actuele prijs en beschikbaarheid op eBay.`
                      : (isGerman
                          ? `Directe productpagina op Amazon.de (verkoper: ${offer.seller_name || 'Amazon marketplace'}). Verzending naar Nederland gecontroleerd. Actuele prijs en beschikbaarheid op Amazon.`
                          : `Directe productpagina op Amazon.nl (${offer.brand || 'Fabrikant'} verpakking). Geen onbevestigde prijs of voorraadclaims. Actuele prijs en beschikbaarheid op Amazon.`))}
                </span>
                <a
                  href="${withAffiliateAttribution(offer.url, { provider: providerId, marketplace, pageType: 'part_detail', partNumber: resolved.part_number, model: trackedModelContext || undefined, placement, linkType: 'DIRECT_OFFER' })}"
                  target="_blank"
                  rel="sponsored nofollow noopener"
                  class="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs shadow-sm hover:shadow transition flex-shrink-0 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 focus:ring-offset-gray-950"
                  aria-label="${ariaLabel}"
                  data-affiliate-endpoint="/api/affiliate/out?${redirectParams.toString()}"
                  data-tracking-url="/api/affiliate/track"
                  data-part-number="${resolved.part_number}"
                  data-provider="${providerId}"
                  data-marketplace="${marketplace}"
                  data-offer-type="${offerType}"
                  data-offer-position="${offerPosition}"
                  data-placement="${placement}"
                  data-offer-id="${trackedOfferId(offer)}"
                  data-product-class="${trackedProductClass(offer) || ''}"
                  data-page-type="part_detail"
                  onclick="if(window.handleAffiliateClick){window.handleAffiliateClick(this, event, {provider: '${providerId}', marketplace: '${marketplace}', part_number: '${resolved.part_number}', offer_type: '${offerType}', link_type: 'DIRECT_OFFER', offer_position: ${offerPosition}, is_genuine_oem: ${Boolean(offer.is_genuine_oem)}, package_class: '${offer.package_class || 'SINGLE_UNIT'}', query_variant: '${offer.query_variant || ''}', asin_if_known: '${offer.asin || ''}', offer_id: '${trackedOfferId(offer)}', product_class: ${quoteJsValue(trackedProductClass(offer))}, page_type: 'part_detail', model: ${trackedModelJs}, product_verified: true, condition: '${isGenuineOem ? 'ORIGINAL' : 'AFTERMARKET'}', placement: '${placement}', page_path: window.location.pathname, section_context: '${safePrimarySec}', wave_identifier: '${waveIdentifier}', seo_tier: '${indexEntry?.seo_tier || (isIndexable ? 'SEO_TIER_A' : 'SEO_TIER_C')}', commercial_tier: '${indexEntry?.commercial_tier || 'COMMERCIAL_UNKNOWN'}'});}"
                >
                  <span>${marketplaceCtaBadge(buttonText, marketplace)}${buttonText}</span>
                  <span aria-hidden="true">↗</span>
                </a>
              </div>
            </div>
            `;
          }

          // Distinctive Search Fallback Card (Phase 68B)
          return `
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-gray-950/70 border border-gray-800 hover:border-gray-700 transition">
            <div class="space-y-1">
              <div class="flex items-center gap-2">
                <span class="font-bold text-white text-sm capitalize">${marketplace}</span>
                <span class="text-3xs font-mono px-2 py-0.5 rounded bg-gray-900 text-amber-300/90 border border-amber-600/30">Amazon-zoekopdracht (Niet vooraf gecontroleerd)</span>
              </div>
              <div class="text-2xs text-gray-400">
                ${descriptionText}
                <span class="block text-gray-400 mt-0.5">Dit betreft slechts een dynamische zoekopdracht, geen geverifieerd direct aanbod. Controleer altijd zelf de pasvorm en productspecificaties vóór aankoop.</span>
              </div>
            </div>
            <a
              href="${withAffiliateAttribution(offer.url, { provider: providerId, marketplace, pageType: 'part_detail', partNumber: resolved.part_number, model: trackedModelContext || undefined, placement: 'search_fallback', linkType: 'SEARCH_FALLBACK' })}"
              target="_blank"
              rel="sponsored nofollow noopener"
              class="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 hover:text-white border border-gray-700 font-bold text-xs shadow-sm hover:shadow transition flex-shrink-0 focus:outline-none focus:ring-2 focus:ring-gray-600 focus:ring-offset-2 focus:ring-offset-gray-950"
              aria-label="${ariaLabel}"
              data-affiliate-endpoint="/api/affiliate/out?${redirectParams.toString()}"
              data-tracking-url="/api/affiliate/track"
              data-part-number="${resolved.part_number}"
              data-provider="${providerId}"
              data-marketplace="${marketplace}"
              data-offer-type="SEARCH_LINK"
              data-offer-position="${offerPosition}"
              data-placement="search_fallback"
              data-page-type="part_detail"
              onclick="if(window.handleAffiliateClick){window.handleAffiliateClick(this, event, {provider: '${providerId}', marketplace: '${marketplace}', part_number: '${resolved.part_number}', offer_type: 'SEARCH_LINK', link_type: 'SEARCH_FALLBACK', offer_position: ${offerPosition}, is_genuine_oem: false, package_class: 'SINGLE_UNIT', query_variant: '${offer.query_variant || ''}', asin_if_known: '', offer_id: null, product_class: null, page_type: 'part_detail', model: ${trackedModelJs}, product_verified: false, condition: 'UNKNOWN', placement: 'search_fallback', page_path: window.location.pathname, section_context: '${safePrimarySec}', wave_identifier: '${waveIdentifier}', seo_tier: '${indexEntry?.seo_tier || (isIndexable ? 'SEO_TIER_A' : 'SEO_TIER_C')}', commercial_tier: '${indexEntry?.commercial_tier || 'COMMERCIAL_UNKNOWN'}'});}"
            >
              <span>${marketplaceCtaBadge(buttonText, marketplace)}${buttonText} ↗</span>
            </a>
          </div>
          `;
        }).join('')}
      </div>
      ${renderAffiliateDisclosureHtml({ className: 'mt-3' })}
    </section>
    `;})() : ''}

    <!-- Wave 7: Compact correction / wrong-offer reporting action (logged to /api/v1/feedback, never auto-deactivates) -->
    <section class="bg-gray-900/40 border border-gray-800 rounded-2xl p-4 text-xs" data-part-feedback-section="wave7">
      <details>
        <summary class="cursor-pointer font-semibold text-gray-300 hover:text-orange-400 flex items-center justify-between gap-2 list-none">
          <span>Verkeerd onderdeel of verkeerde aanbieding melden</span>
          <span class="text-2xs text-gray-400 font-normal">Wordt beoordeeld vóór eventuele aanpassing</span>
        </summary>
        <form id="part-mismatch-report-form" class="mt-4 space-y-3 border-t border-gray-800 pt-3" onsubmit="return window.submitPartMismatchReport ? window.submitPartMismatchReport(event) : false;">
          <input type="hidden" name="part_number" value="${resolved.part_number}">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="report-issue-category" class="block text-2xs text-gray-400 mb-1">Type melding</label>
              <select id="report-issue-category" name="issue_category" class="w-full rounded-lg bg-gray-950 border border-gray-700 px-3 py-2 text-xs text-gray-100">
                <option value="wrong_offer">Aanbieding toont ander onderdeel / andere maat</option>
                <option value="wrong_part">Onderdeelnaam of modelkoppeling klopt niet</option>
                <option value="no_nl_shipping">Aanbieder levert niet naar Nederland</option>
                <option value="broken_link">Link werkt niet of product niet meer beschikbaar</option>
                <option value="other">Overige correctie</option>
              </select>
            </div>
            <div>
              <label for="report-marketplace" class="block text-2xs text-gray-400 mb-1">Betrokken aanbieder (optioneel)</label>
              <input id="report-marketplace" name="marketplace" type="text" maxlength="60" placeholder="Bijv. amazon.nl, amazon.de, ebay.nl of ASIN/item-ID" class="w-full rounded-lg bg-gray-950 border border-gray-700 px-3 py-2 text-xs text-gray-100">
            </div>
          </div>
          <div>
            <label for="report-message" class="block text-2xs text-gray-400 mb-1">Korte toelichting (minimaal 10 tekens)</label>
            <textarea id="report-message" name="message" required minlength="10" maxlength="2000" rows="2" placeholder="Beschrijf kort wat er niet klopt bij onderdeelnummer ${formattedPartNo}..." class="w-full rounded-lg bg-gray-950 border border-gray-700 px-3 py-2 text-xs text-gray-100"></textarea>
          </div>
          <label class="flex items-start gap-2 text-2xs text-gray-300 cursor-pointer">
            <input id="report-consent" name="consent" type="checkbox" required class="mt-0.5 rounded border-gray-600 bg-gray-950 text-orange-500">
            <span>Ik geef toestemming om deze correctiemelding zonder persoonsgegevens op te slaan ter controle (zie <a href="/privacy" class="text-orange-400 underline">privacybeleid</a>).</span>
          </label>
          <div class="flex flex-wrap items-center gap-3">
            <button type="submit" class="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs transition">Melding versturen</button>
            <span id="part-mismatch-report-status" class="text-2xs text-gray-400" role="status" aria-live="polite"></span>
          </div>
        </form>
      </details>
    </section>

    <!-- Compatibility warning directly below the purchase options -->
    <section class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 text-xs text-amber-200 space-y-2">
      <h2 class="font-bold text-amber-400 text-sm">Controleer compatibiliteit vóór aankoop</h2>
      <p class="leading-relaxed">
        ${compatibleModels.length > 0
          ? `Dit onderdeel is gedocumenteerd voor ${compatibleModels.length} STIHL model${compatibleModels.length === 1 ? '' : 'len'}. Controleer altijd het typeplaatje, de exacte machine-uitvoering en het serienummer.`
          : `Voor dit onderdeelnummer is nog geen bewezen modelkoppeling geregistreerd. Het nummer staat wel in de canonieke STIHL-onderdelencatalogus en heeft een gecontroleerde actieve aanbieding. Controleer altijd het onderdeelnummer en het typeplaatje van uw machine.`}
      </p>
      ${/service\s*kit|onderhouds?set/i.test(displayPartName || '') ? `
      <p class="text-amber-100/90 leading-relaxed">
        <strong>Servicekit:</strong> deze set bevat meerdere onderdelen en is niet automatisch universeel passend. Controleer de variant en de exacte inhoud van de kit voor jouw machine-uitvoering vóór aankoop.
      </p>` : ''}
      ${compatibleModels.length > 0
        ? `<a href="#geschikte-modellen" class="inline-block text-amber-300 underline font-semibold hover:text-amber-200">Bekijk de volledige lijst geschikte modellen →</a>`
        : `<a href="/onderdeelnummer/stihl-${resolved.part_number.slice(0, 4)}/" class="inline-block text-amber-300 underline font-semibold hover:text-amber-200">Bekijk onderdeelnummers in serie ${resolved.part_number.slice(0, 4)} →</a>`}
    </section>

    <!-- Compact technical reference -->
    <section class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs">
      <h2 class="text-base font-bold text-white">Technische specificaties</h2>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <span class="text-gray-400 block">Onderdeelnummer</span>
          <span class="font-mono font-bold text-white">${formattedPartNo}</span>
        </div>
        <div>
          <span class="text-gray-400 block">Onderdeel</span>
          <span class="text-gray-200 font-semibold">${displayPartName}</span>
        </div>
        <div>
          <span class="text-gray-400 block">Sectie</span>
          <span class="text-gray-200">${primarySectionContext || 'Niet gespecificeerd'}</span>
        </div>
        <div>
          <span class="text-gray-400 block">Gedocumenteerde modellen</span>
          <span class="text-gray-200">${compatibleModels.length}</span>
        </div>
        <div>
          <span class="text-gray-400 block">Montageposities</span>
          <span class="text-gray-200">${fitments.length}</span>
        </div>
      </div>
    </section>

    ${(() => {
      const variantsSet = new Set();
      const configSet = new Set();
      for (const m of compatibleModels) {
        for (const v of (m.variants || [])) variantsSet.add(v);
        for (const c of (m.configurations || [])) configSet.add(c);
      }
      const sectionNames = Array.from(sectionMap.keys());
      const seriesPrefix = resolved.part_number.slice(0, 4);
      const isMaintenanceRole = /\b(?:luchtfilter|air\s*filter|brandstoffilter|fuel\s*filter|bougie|spark\s*plug|service\s*kit|onderhouds?set|startkoord|starter|membraan|diaphragm|carburateur|carburett?or|kettingwiel|sprocket|koppelingstrommel|clutch|keerring|oil\s*seal|zuigerveer|piston\s*ring)\b/i.test(displayPartName || '');
      if (compatibleModels.length === 0 && sectionNames.length === 0 && !isMaintenanceRole) return '';
      return `
    <!-- Wave 7: Verified Technical Application & Revision Context -->
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-part-guidance="wave7">
      <h2 class="text-base font-bold text-white">Toepassing, variantcontrole &amp; onderhoudscontext</h2>
      <div class="space-y-2 text-gray-300 leading-relaxed">
        ${sectionNames.length > 0 ? `<p>Dit onderdeel maakt binnen de onderzochte STIHL-onderdelenlijsten deel uit van de bouwgroepen <strong>${sectionNames.slice(0, 4).join(', ')}</strong>${sectionNames.length > 4 ? ` (+${sectionNames.length - 4} overige)` : ''}.</p>` : ''}
        ${(variantsSet.size > 0 || configSet.size > 0) ? `<p>Bij gekoppelde machines zijn specifieke uitvoeringen gedocumenteerd (${variantsSet.size > 0 ? `varianten: ${Array.from(variantsSet).slice(0, 5).join(', ')}` : ''}${variantsSet.size > 0 && configSet.size > 0 ? '; ' : ''}${configSet.size > 0 ? `configuraties: ${Array.from(configSet).slice(0, 5).join(', ')}` : ''}). Controleer altijd het typeplaatje en het serienummer voordat je bestelt.</p>` : ''}
        ${isMaintenanceRole ? `<p>Bij dit slijtage- of onderhoudsonderdeel adviseren werkplaatshandboeken om omliggende pakkingen, slangen, filters of vergelijkbare slijtdelen uit dezelfde onderhoudsbeurt gelijktijdig te controleren.</p>` : ''}
        <p class="text-2xs text-gray-400">
          Gerelateerde onderdelen binnen dezelfde onderdelenserie bekijken: <a href="/onderdeelnummer/stihl-${seriesPrefix}/" class="text-orange-400 font-semibold hover:underline">STIHL serie ${seriesPrefix} →</a>
        </p>
      </div>
    </section>`;
    })()}


    ${(resolved.technical_profile?.supersession?.public_active && resolved.technical_profile.supersession.applicability !== 'EVIDENCE_ONLY_SCOPE_UNRESOLVED') ? `
    <!-- Technical Supersession Notice -->
    <section class="bg-blue-950/40 border border-blue-800/60 rounded-2xl p-5 space-y-2 text-xs">
      <div class="flex items-center gap-2">
        <span class="w-2 h-2 rounded-full bg-blue-400"></span>
        <h3 class="font-bold text-white text-sm">Opvolgend Onderdeelnummer</h3>
        <span class="text-3xs font-mono px-2 py-0.5 rounded bg-blue-900/60 text-blue-300 border border-blue-700/60">Officieel STIHL Bulletin</span>
      </div>
      <p class="text-gray-300 leading-relaxed">
        ${resolved.technical_profile.supersession.scope?.serial_condition?.serial
          ? `STIHL technische documentatie (${resolved.technical_profile.supersession.source_document || 'Service Bulletin'}) vermeldt voor deze toepassing een wijziging vanaf serienummer <strong>${resolved.technical_profile.supersession.scope.serial_condition.serial}</strong> naar onderdeel: ${resolved.technical_profile.supersession.target_in_catalog ? `<a href="/onderdeelnummer/${resolved.technical_profile.supersession.replaced_by}/" class="font-mono font-bold text-orange-400 hover:underline">${PartNormalizer.formatPartNumber(resolved.technical_profile.supersession.replaced_by) || resolved.technical_profile.supersession.replaced_by} →</a>` : `<span class="font-mono font-bold text-orange-300">${PartNormalizer.formatPartNumber(resolved.technical_profile.supersession.replaced_by) || resolved.technical_profile.supersession.replaced_by}</span>`}.`
          : `Volgens officiële STIHL documentatie (${resolved.technical_profile.supersession.source_document || 'Service Bulletin'}) is onderdeel <strong>${formattedPartNo}</strong> vervangen door: ${resolved.technical_profile.supersession.target_in_catalog ? `<a href="/onderdeelnummer/${resolved.technical_profile.supersession.replaced_by}/" class="font-mono font-bold text-orange-400 hover:underline">${PartNormalizer.formatPartNumber(resolved.technical_profile.supersession.replaced_by) || resolved.technical_profile.supersession.replaced_by} →</a>` : `<span class="font-mono font-bold text-orange-300">${PartNormalizer.formatPartNumber(resolved.technical_profile.supersession.replaced_by) || resolved.technical_profile.supersession.replaced_by}</span>`}.`}
      </p>
      <p class="text-2xs text-gray-400">
        Controleer altijd machinenummer en specifieke configuratie voorafgaand aan montage.
      </p>
    </section>
    ` : ''}

    ${sectionMap.size > 0 ? `
    <!-- Diagram Sections & Positions -->
    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4 text-xs">
      <h3 class="text-base font-bold text-white">Montagelocatie &amp; tekeningposities</h3>
      ${renderDiagramAvailabilityNoticeHtml({ className: 'mb-3' })}
      <div class="space-y-4">
        ${Array.from(sectionMap.entries()).map(([secName, fList]) => `
          <div class="border-b border-gray-800/80 pb-3 last:border-b-0 space-y-1.5">
            <div class="font-semibold text-orange-300 text-xs">${secName}</div>
            <div class="flex flex-wrap gap-2 text-2xs text-gray-400">
              ${fList.map(f => `
                <span class="bg-gray-950 px-2 py-1 rounded border border-gray-800 font-mono">
                  ${f.canonical_model_id.replace(/_/g, ' ').toUpperCase()}${f.diagram_position ? ` (Pos. ${f.diagram_position})` : ''}
                </span>
              `).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    </section>
    ` : ''}


    <!-- Compatible Models Section -->
    <section id="geschikte-modellen" class="space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="text-xl font-bold text-white flex items-center gap-2">
          <span>Geschikte STIHL Modellen</span>
          <span class="text-xs font-mono text-gray-400 bg-gray-900 border border-gray-800 px-2.5 py-0.5 rounded-full">${compatibleModels.length} modellen</span>
        </h2>
      </div>

      <p class="text-xs text-gray-400 leading-relaxed">
        Volledige lijst van machines waarin dit onderdeel volgens de catalogus voorkomt. Controleer altijd je eigen uitvoering en serienummer.
      </p>
      ${(() => {
        const modelCards = compatibleModels.map(m => {
          const modelObj = (database?.models || []).find(mod => {
            const mSlug = (mod.slug || mod.id).toLowerCase().replace(/[^a-z0-9]+/g, '_');
            return mSlug === m.model_id;
          });
          const isPublishedPartsModel = Boolean(
            modelObj &&
            modelObj.data_status !== 'EVIDENCE_STORE_LINKED' &&
            PartCatalogResolver.hasPartsForModel(modelObj, database)
          );
          const safePath = isPublishedPartsModel ? getSafeModelPath(modelObj) : null;
          const normalizeKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
          let fitmentQuery = '';
          if (safePath) {
            const summaryConfigs = Array.isArray(m.configurations) ? m.configurations : [];
            const summaryVariants = Array.isArray(m.variants) ? m.variants : [];
            if (summaryConfigs.length > 0) {
              const modelConfigs = PartCatalogResolver.getConfigurationsForModel(modelObj, database) || [];
              const matchedConfig = modelConfigs.find((config) => summaryConfigs.some((name) =>
                normalizeKey(name) === normalizeKey(config.display_label) || normalizeKey(name) === normalizeKey(config.configuration_key)
              )) || (modelConfigs.length === 1 ? modelConfigs[0] : null);
              if (matchedConfig?.configuration_key) fitmentQuery = `?config=${encodeURIComponent(matchedConfig.configuration_key)}`;
            }
            if (!fitmentQuery && summaryVariants.length > 0) {
              const modelVariants = PartCatalogResolver.getVerifiedVariantsForModel(modelObj, database) || [];
              const matchedVariant = modelVariants.find((variant) => summaryVariants.some((name) =>
                normalizeKey(name) === normalizeKey(variant.variant_key) || normalizeKey(name) === normalizeKey(variant.variant_name)
              )) || (modelVariants.length === 1 ? modelVariants[0] : null);
              if (matchedVariant?.variant_key) fitmentQuery = `?variant=${encodeURIComponent(matchedVariant.variant_key)}`;
            }
          }
          const safeModelId = (m.model_id || '').replace(/'/g, "\\'");
          const safeSectionCtx = (m.sections?.[0] || primarySectionContext || '').replace(/'/g, "\\'");
          const backlinkClick = `if(window.trackStihlEvent){window.trackStihlEvent('part_to_model_click', {part_number: '${resolved.part_number}', model: '${safeModelId}', section_context: '${safeSectionCtx}', seo_tier: '${indexEntry?.seo_tier || (isIndexable ? 'SEO_TIER_A' : 'SEO_TIER_C')}', commercial_tier: '${indexEntry?.commercial_tier || 'COMMERCIAL_UNKNOWN'}', wave_identifier: '${waveIdentifier}', page_path: window.location.pathname});}`;
          const summaryModelKey = String(m.model_id || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
          const hasDiagramPosition = fitments.some((f) => {
            if (!f || !f.diagram_position) return false;
            const fitmentModelKey = String(f.canonical_model_id || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
            return fitmentModelKey === summaryModelKey;
          });
          const modelPartsUrl = safePath ? `${safePath}onderdelen/${fitmentQuery}` : null;
          return `
            <div class="bg-gray-900/70 border border-gray-800 rounded-xl p-4 space-y-2 hover:border-gray-700 transition">
              <div class="flex justify-between items-start">
                ${modelPartsUrl ? `<a href="${modelPartsUrl}" class="font-bold text-white text-sm hover:text-orange-300 hover:underline" onclick="${backlinkClick}">${m.model_name}</a>` : `<span class="font-bold text-white text-sm">${m.model_name}</span>`}
                <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded">${m.fitment_count} posities</span>
              </div>
              ${(m.variants && m.variants.length > 0) ? `
                <div class="text-2xs text-gray-400">
                  <span class="text-gray-500 block">Variant:</span>
                  <span>${m.variants.join(', ')}</span>
                </div>
              ` : ''}
              ${(m.configurations && m.configurations.length > 0) ? `
                <div class="text-2xs text-gray-400">
                  <span class="text-gray-500 block">Uitvoering:</span>
                  <span>${m.configurations.join(', ')}</span>
                </div>
              ` : ''}
              ${modelPartsUrl ? `
                <div class="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <a href="${modelPartsUrl}" class="text-xs font-semibold text-orange-400 hover:underline" onclick="${backlinkClick}">
                    Bekijk alle onderdelen voor ${m.model_name} →
                  </a>
                  ${hasDiagramPosition ? `<a href="${modelPartsUrl}#diagram-viewer" class="text-xs font-semibold text-orange-300 hover:underline" data-model-diagram-link="true" onclick="${backlinkClick}">Bekijk positiediagram →</a>` : ''}
                </div>
              ` : ''}
            </div>
          `;
        });
        const visibleCards = modelCards.slice(0, 12).join('');
        const remainingCards = modelCards.slice(12).join('');
        return `
      <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
        ${visibleCards}
      </div>
      ${remainingCards ? `
      <details class="bg-gray-900/40 border border-gray-800 rounded-2xl px-4">
        <summary class="cursor-pointer py-3 min-h-[44px] text-xs font-semibold text-orange-300 hover:text-orange-200">
          Toon alle ${modelCards.length} geschikte modellen <span class="font-mono text-2xs text-gray-400">(+${modelCards.length - 12} meer)</span>
        </summary>
        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pb-4">
          ${remainingCards}
        </div>
      </details>
      ` : ''}`;
      })()}
    </section>

    ${partFaqs.length > 0 ? `
    <!-- Visible FAQ Section matching FAQPage Schema -->
    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3 text-xs" id="onderdeel-faq">
      <h2 class="text-lg font-bold text-white">Veelgestelde vragen over STIHL ${formattedPartNo}</h2>
      <div class="space-y-3">
        ${partFaqs.map((item) => `
          <div class="bg-gray-950/75 border border-gray-800/80 rounded-xl p-4 space-y-1">
            <h3 class="font-bold text-white text-xs">${item.question}</h3>
            <p class="text-gray-300 leading-relaxed">${item.answer}</p>
          </div>`).join('')}
      </div>
    </section>
    ` : ''}

    <!-- Verification Disclaimer -->
    <section class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 text-xs text-amber-200 space-y-2">
      <h4 class="font-bold text-amber-400 text-sm flex items-center gap-2">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
        Belangrijk voor aankoop & montage:
      </h4>
      <p>
        Controleer altijd het serienummer op het typeplaatje van uw STIHL machine voordat u onderdelen bestelt. Bij sommige revisies kunnen specifieke uitvoeringen afwijken.
      </p>
    </section>

  </main>

  ${(offers.length > 0 || compatibleModels.length > 0) ? `
  <div data-sticky-mobile-cta="true" data-sticky-mobile-buy="true" class="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-gray-950/95 border-t border-orange-500/40 px-3 py-2 flex items-center gap-2 shadow-[0_-8px_24px_rgba(0,0,0,.35)]">
    <a href="#${offers.length > 0 ? (hasAnyDirectOffer ? 'waar-te-koop-heading' : 'zoek-online-heading') : 'geschikte-modellen'}" class="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold" data-sticky-mobile-buy-link="true">
      ${offers.length > 0 ? `🛒 Bekijk koopopties (${offers.length})` : '⚙️ Bekijk geschikte modellen'}
    </a>
    ${offers.length > 0 && compatibleModels.length > 0 ? `<a href="#geschikte-modellen" class="inline-flex min-h-[44px] items-center justify-center px-3 rounded-xl border border-gray-700 bg-gray-900 text-gray-200 text-xs font-bold" data-sticky-mobile-models-link="true">Modellen</a>` : ''}
  </div>
  <style>@media (max-width:639px){ body:has([data-sticky-mobile-cta]) main{padding-bottom:5.5rem} body:has(#cookie-consent-banner) [data-sticky-mobile-cta]{display:none} }</style>` : ''}

  <footer class="border-t border-gray-800 bg-gray-950 py-8 text-center text-xs text-gray-500 mt-12">
    <div class="max-w-6xl mx-auto px-4 space-y-3">
      <p class="font-medium text-gray-400">STIHL Machine & Serienummer Decoder Tool</p>
      <p class="text-2xs text-gray-400 max-w-2xl mx-auto">
        As an Amazon Associate I earn from qualifying purchases. / Als Amazon-partner verdien ik aan kwalificerende aankopen.
      </p>
      <div class="flex items-center justify-center gap-4 text-2xs text-gray-400">
        <a href="/privacy" class="text-orange-400 hover:text-orange-300 underline font-medium">Privacy- & Cookiebeleid</a>
        <span>·</span>
        <a href="/#kennisbank" class="text-gray-400 hover:text-gray-300 underline">Kennisbank</a>
      </div>
      <p class="max-w-3xl mx-auto text-gray-500 text-2xs leading-relaxed">
        <strong>Disclaimer:</strong> STIHLDecoder.nl is een onafhankelijk informatief hulpmiddel. Niet gelieerd aan ANDREAS STIHL AG & Co. KG.
      </p>
    </div>
  </footer>

  <script>
    (function() {
      window.handleAffiliateClick = function(el, ev, data) {
        try {
          var consent = null;
          try {
            consent = typeof localStorage !== 'undefined' ? localStorage.getItem('stihl_cookie_consent') : null;
          } catch (e) {
            consent = null;
          }
          if (consent !== 'granted') {
            return; // Explicit consent required: no tracking on null, denied, invalid or inaccessible storage
          }
          if (el && el.dataset && el.dataset.clickedRecently === '1') {
            return; // debounce rapid double clicks
          }
          if (el && el.dataset) {
            el.dataset.clickedRecently = '1';
            setTimeout(function() { el.dataset.clickedRecently = '0'; }, 1200);
          }
          // Phase 105: geautomatiseerde browsers, crawlers en verborgen pagina's
          // worden nooit als commerciële klik geregistreerd. De klik gaat gewoon
          // door naar de marketplace; alleen de meting wordt als test gemarkeerd.
          var automated = false;
          var visibilityState = 'visible';
          var automationReason = null;
          try {
            visibilityState = (typeof document !== 'undefined' && document && document.visibilityState) ? document.visibilityState : 'visible';
            if (typeof navigator !== 'undefined' && navigator && navigator.webdriver === true) {
              automationReason = 'WEBDRIVER_FLAG';
            } else if (typeof navigator !== 'undefined' && navigator && /playwright|puppeteer|headlesschrome|headless firefox|lighthouse|internal-test|selenium|webdriverio/i.test(navigator.userAgent || '')) {
              automationReason = 'AUTOMATION_USER_AGENT';
            } else if (visibilityState === 'hidden' || (typeof document !== 'undefined' && document && document.hidden === true)) {
              visibilityState = 'hidden';
              automationReason = 'HIDDEN_PAGE';
            }
            automated = automationReason !== null;
          } catch (e) {
            automated = false;
          }
          var offerReference = null;
          try {
            var referenceMatch = el && typeof el.href === 'string' ? /\\/itm\\/(\\d{6,})/.exec(el.href) : null;
            if (referenceMatch) offerReference = referenceMatch[1];
          } catch (e) {
            offerReference = null;
          }
          var isTest = automated || window.location.search.indexOf('test=1') !== -1 || Boolean(data && data.is_test);
          var isMobile = /mobile|android|iphone|ipad|ipod|blackberry|opera mini|iemobile/i.test(navigator.userAgent || '');
          var deviceType = isMobile ? 'mobile' : 'desktop';
          var placement = data.placement || (Boolean(data.product_verified) ? 'verified_product_card' : 'search_fallback');
          var eventId = 'aff_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
          var offerPosition = (data && data.offer_position != null) ? Number(data.offer_position) : null;
          var linkType = (data && data.link_type) || ((data && data.offer_type === 'SEARCH_LINK') ? 'SEARCH_FALLBACK' : 'DIRECT_OFFER');
          var isGenuineOem = (data && typeof data.is_genuine_oem === 'boolean') ? data.is_genuine_oem : (data && data.condition === 'ORIGINAL' ? true : null);
          var packageClass = (data && data.package_class) || null;
          var offerId = (data && (data.offer_id || data.asin_if_known)) || offerReference || null;
          var productClass = (data && data.product_class) || null;
          var pageType = (data && data.page_type) || 'part_detail';
          var payload = JSON.stringify({
            event_id: eventId,
            provider: data.provider || 'amazon',
            marketplace: data.marketplace || 'amazon.nl',
            part_number: data.part_number,
            offer_type: data.offer_type || 'SEARCH_LINK',
            match_type: data.offer_type || 'SEARCH_LINK',
            link_type: linkType,
            offer_position: offerPosition,
            asin_if_known: data.asin_if_known || null,
            product_verified: Boolean(data.product_verified),
            is_genuine_oem: isGenuineOem,
            package_class: packageClass,
            revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
            condition: data.condition || null,
            destination_url: el ? el.href : null,
            query_variant: data.query_variant || null,
            section_context: data.section_context || null,
            wave_identifier: data.wave_identifier || null,
            seo_tier: data.seo_tier || null,
            commercial_tier: data.commercial_tier || null,
            model: data.model || null,
            page_path: window.location.pathname,
            offer_id: offerId,
            placement: placement,
            product_class: productClass,
            page_type: pageType,
            device_type: deviceType,
            is_mobile: isMobile,
            offer_reference: offerReference,
            visibility_state: visibilityState,
            automation_reason: automationReason,
            is_test: isTest ? 1 : 0
          });
          if (!isTest && window.__stihlTestMode !== true && typeof window.gtag === 'function') {
            window.gtag('event', 'affiliate_click', {
              ...(window.stihlAffiliateEventParams ? window.stihlAffiliateEventParams(data, el) : {}),
              event_category: 'commercial_outbound',
              model: (data && data.model) || '',
              part_number: (data && data.part_number) || '',
              marketplace: (data && data.marketplace) || 'amazon.nl',
              offer_id: offerId || '',
              placement: ((data && data.placement === 'primary') || (data && data.placement === 'alternative') || (data && data.placement === 'listing')) ? data.placement : (String((data && data.placement) || '').indexOf('alternative') !== -1 ? 'alternative' : (String((data && data.placement) || '').indexOf('listing') !== -1 || (data && data.placement) === 'model_parts_table' ? 'listing' : 'primary')),
              product_class: productClass || '',
              page_type: pageType,
              offer_position: offerPosition,
              section_context: (data && data.section_context) || placement,
              link_type: linkType,
              is_genuine_oem: isGenuineOem,
              package_class: packageClass || '',
              revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
              transport_type: 'beacon'
            });
          }
          if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/affiliate/track', new Blob([payload], { type: 'application/json' }));
          } else if (window.fetch) {
            window.fetch('/api/affiliate/track', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: payload,
              keepalive: true
            }).catch(function() {});
          }
        } catch (err) {
          // Fail-open: tracking failure must never prevent navigation
        }
      };

      window.submitPartMismatchReport = async function(ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        var form = document.getElementById('part-mismatch-report-form');
        var statusEl = document.getElementById('part-mismatch-report-status');
        if (!form || !statusEl) return false;
        var category = (form.querySelector('[name="issue_category"]') || {}).value || 'wrong_offer';
        var marketplace = (form.querySelector('[name="marketplace"]') || {}).value || '';
        var messageEl = form.querySelector('[name="message"]');
        var rawMsg = messageEl ? messageEl.value.trim() : '';
        var consentChecked = Boolean((form.querySelector('[name="consent"]') || {}).checked);
        var partNo = (form.querySelector('[name="part_number"]') || {}).value || '';
        if (!consentChecked) {
          statusEl.textContent = 'Vink eerst het toestemmingsvakje aan.';
          statusEl.className = 'text-2xs text-amber-300';
          return false;
        }
        if (rawMsg.length < 10) {
          statusEl.textContent = 'Vul een toelichting van minimaal 10 tekens in.';
          statusEl.className = 'text-2xs text-amber-300';
          return false;
        }
        statusEl.textContent = 'Melding versturen...';
        statusEl.className = 'text-2xs text-gray-300';
        try {
          var res = await fetch('/api/v1/feedback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'correctie',
              part_number: partNo,
              marketplace: marketplace || null,
              issue_category: category,
              message: '[' + category + (marketplace ? ' @ ' + marketplace : '') + '] ' + rawMsg,
              consent: true,
              page_url: window.location.pathname
            })
          });
          var body = await res.json().catch(function() { return {}; });
          if (res.ok && body.success) {
            statusEl.textContent = 'Bedankt — je melding is geregistreerd voor beoordeling.';
            statusEl.className = 'text-2xs text-emerald-300';
            form.reset();
          } else {
            statusEl.textContent = (body && body.error) ? body.error : 'Opslaan mislukt. Probeer het later opnieuw.';
            statusEl.className = 'text-2xs text-red-300';
          }
        } catch (err) {
          statusEl.textContent = 'Netwerkfout bij versturen van melding.';
          statusEl.className = 'text-2xs text-red-300';
        }
        return false;
      };
    })();
  </script>
  <script data-part-detail-telemetry="true">
    (function() {
      var partNumber = ${JSON.stringify(String(resolved.part_number || ''))};
      var modelSlug = ${JSON.stringify(String(trackedModelContext || ''))};
      var hasOffers = ${offers.length > 0 ? 'true' : 'false'};
      function track(name, extra) {
        try { window.trackStihlEvent?.(name, Object.assign({ page_type: 'part_detail', part_number: partNumber, model_slug: modelSlug, placement: 'part_detail' }, extra || {})); } catch (e) {}
      }
      function onReady(fn) {
        if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(fn, 120);
        else document.addEventListener('DOMContentLoaded', function() { setTimeout(fn, 120); }, { once: true });
      }
      onReady(function() {
        track('part_detail_view', { result_status: hasOffers ? 'HAS_BUY_OPTIONS' : 'NO_BUY_OPTIONS' });
        var back = document.getElementById('back-to-search-results');
        if (back) {
          var ref = '';
          try { ref = document.referrer || ''; } catch (e) {}
          var lastSearch = '';
          try { lastSearch = sessionStorage.getItem('stihl_last_parts_search') || ''; } catch (e) {}
          var cameFromSearch = /\\/onderdelen\\/|\\/de\\/ersatzteile\\//.test(ref);
          var hasStoredSearch = /^\\/(onderdelen|de\\/ersatzteile)\\//.test(lastSearch);
          if (cameFromSearch || hasStoredSearch) {
            back.classList.remove('hidden');
            back.classList.add('inline-flex');
            back.addEventListener('click', function() {
              if (cameFromSearch) { try { history.back(); return; } catch (e) {} }
              window.location.href = hasStoredSearch ? lastSearch : '/onderdelen/';
            });
          }
        }
        if (!hasOffers) return;
        var section = document.getElementById('waar-te-koop-heading') || document.getElementById('zoek-online-heading');
        section = section ? section.closest('section') : null;
        if (!section) return;
        var sent = false;
        function send() { if (sent) return; sent = true; track('buy_options_view', { result_status: 'BUY_OPTIONS_VISIBLE' }); }
        if (typeof IntersectionObserver === 'function') {
          var observer = new IntersectionObserver(function(entries) {
            entries.forEach(function(entry) { if (entry.isIntersecting) { send(); observer.disconnect(); } });
          }, { threshold: 0.2 });
          observer.observe(section);
        } else {
          send();
        }
      });
    })();
  </script>
  ${PARTS_CONTROLS_SCRIPT_HTML}
</body>
</html>`;
}
