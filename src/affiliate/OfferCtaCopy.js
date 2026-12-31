/**
 * Shared buy-button and product-label copy for NL/DE affiliate offers.
 *
 * Direct verified offers use neutral button text. The OEM/aftermarket or
 * service-kit classification stays visible as a separate product label.
 * Only presentation text lives here; offer eligibility, ordering, URLs and
 * tracking are decided elsewhere.
 */

function normalizeLocale(locale) {
  return String(locale || '').toLowerCase().startsWith('de') ? 'de-DE' : 'nl-NL';
}

function isGermanLocale(locale) {
  return normalizeLocale(locale) === 'de-DE';
}

export function offerProviderCopyName(offer = {}) {
  const provider = String(offer.provider || 'amazon').toLowerCase();
  if (provider === 'ebay') return 'eBay';
  if (provider === 'bol') return 'Bol';
  return 'Amazon';
}

export function isServiceKitOffer(offer = {}) {
  const pkg = String(offer.package_class || offer.package_type || '').trim().toUpperCase();
  return pkg === 'SERVICE_KIT';
}

export function isGenuineOemOffer(offer = {}) {
  const classification = String(offer.oem_brand_classification || '').trim().toUpperCase();
  return offer.is_genuine_oem === true ||
    classification === 'GENUINE_STIHL' ||
    classification === 'GENUINE_STIHL_OEM' ||
    /^stihl$/i.test(String(offer.brand || '').trim());
}

export function productLabelMetaForOffer(offer = {}, locale = 'nl-NL') {
  const isGerman = isGermanLocale(locale);
  if (isServiceKitOffer(offer)) {
    return {
      code: 'SERVICE_KIT',
      label: isGerman ? 'Wartungsset' : 'Onderhoudsset',
      cssClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35'
    };
  }
  if (isGenuineOemOffer(offer)) {
    return {
      code: 'OEM_STIHL',
      label: isGerman ? 'Original STIHL' : 'Origineel STIHL',
      cssClass: 'bg-orange-500/15 text-orange-300 border-orange-500/35'
    };
  }
  return {
    code: 'AFTERMARKET',
    label: 'Aftermarket',
    cssClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35'
  };
}

export function productLabelForOffer(offer = {}, locale = 'nl-NL') {
  return productLabelMetaForOffer(offer, locale).label;
}

export function directOfferCtaLabel(offer = {}, locale = 'nl-NL') {
  const isGerman = isGermanLocale(locale);
  const provider = offerProviderCopyName(offer);
  const providerKey = String(offer.provider || 'amazon').toLowerCase();
  // Amazon Global Earnings can send an international visitor to a local
  // Amazon store. A direct Amazon button therefore uses one neutral CTA that
  // does not promise a specific part, marketplace or delivery destination.
  // The product label (Origineel STIHL / Aftermarket / Onderhoudsset) stays
  // visible separately.
  if (providerKey === 'amazon') {
    return isGerman ? 'Bei Amazon ansehen' : 'Bekijk op Amazon';
  }
  if (providerKey === 'bol') {
    return isGerman ? 'Bei Bol ansehen' : 'Koop bij Bol';
  }
  if (isServiceKitOffer(offer)) {
    return isGerman ? `Wartungsset bei ${provider} ansehen` : `Bekijk onderhoudsset op ${provider}`;
  }
  return isGerman ? `Teil bei ${provider} ansehen` : `Bekijk onderdeel op ${provider}`;
}

export function searchOfferCtaLabel(offer = {}, locale = 'nl-NL') {
  const isGerman = isGermanLocale(locale);
  const provider = offerProviderCopyName(offer);
  return isGerman ? `Teil bei ${provider} suchen` : `Zoek onderdeel op ${provider}`;
}
