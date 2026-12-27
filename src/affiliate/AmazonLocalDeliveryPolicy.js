/**
 * src/affiliate/AmazonLocalDeliveryPolicy.js
 *
 * Wave 10T — owner decision: Amazon Local Delivery First (2026-12-27).
 *
 * One central policy for every Amazon offer, used by the activation engine,
 * the registry, the market gate, the monitor and the buy-button layer:
 *
 *   - An Amazon marketplace is the local marketplace of its own country:
 *     amazon.nl -> NL, amazon.de -> DE, and likewise for other Amazon
 *     marketplaces in their own country.
 *   - A local marketplace is deliverable in that country by default
 *     (`LOCAL_MARKETPLACE_DEFAULT`). A separate local shipping proof is no
 *     longer a condition for activation or display.
 *   - Only an explicit, recorded delivery refusal blocks that delivery market.
 *   - Cross-border delivery still requires separate recorded delivery evidence.
 *   - Recorded proof and refusals stay untouched. The local default never
 *     creates a fictional postcode check, proof object or observation date.
 *
 * Non-Amazon offers (eBay) are not handled here; their own delivery rules stay
 * unchanged.
 */

export const LOCAL_MARKETPLACE_DEFAULT = 'LOCAL_MARKETPLACE_DEFAULT';
export const ACTUAL_DELIVERY_EVIDENCE = 'ACTUAL_DELIVERY_EVIDENCE';
export const CROSS_BORDER_UNPROVEN = 'CROSS_BORDER_UNPROVEN';
export const EXPLICIT_DELIVERY_REFUSAL = 'EXPLICIT_DELIVERY_REFUSAL';
export const LOCAL_DELIVERY_POLICY_VERSION = 'WAVE10T-LOCAL-MARKETPLACE-FIRST-2026-12-27';
export const MAX_DELIVERY_EVIDENCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Amazon marketplace domain -> the country where it is the local shop. */
export const AMAZON_MARKETPLACE_COUNTRY = Object.freeze({
  'amazon.nl': 'NL',
  'amazon.de': 'DE',
  'amazon.com.be': 'BE',
  'amazon.fr': 'FR',
  'amazon.it': 'IT',
  'amazon.es': 'ES',
  'amazon.at': 'AT',
  'amazon.pl': 'PL',
  'amazon.se': 'SE',
  'amazon.co.uk': 'GB',
  'amazon.com': 'US'
});

export function isAmazonMarketplace(marketplace) {
  return /^amazon\.[a-z.]+$/i.test(String(marketplace || '').trim());
}

export function marketplaceCountry(marketplace) {
  const mkt = String(marketplace || '').trim().toLowerCase();
  if (AMAZON_MARKETPLACE_COUNTRY[mkt]) return AMAZON_MARKETPLACE_COUNTRY[mkt];
  return mkt || null;
}

export function isLocalMarketplaceFor(marketplace, marketCode) {
  const market = String(marketCode || '').trim().toUpperCase();
  if (!market) return false;
  return marketplaceCountry(marketplace) === market;
}

/**
 * Parse a recorded evidence date. Accepts ISO strings, `dd-mm-yyyy`,
 * `dd.mm.yyyy`, `dd/mm/yyyy`, Unix seconds and Unix milliseconds. Returns the
 * epoch milliseconds or null; a missing or unreadable date never becomes today.
 *
 * @param {*} value
 * @returns {number|null}
 */
export function parseDeliveryDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? value : value > 1e9 ? value * 1000 : null;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{10,13}$/.test(raw)) {
    const num = Number(raw);
    return num > 1e12 ? num : num * 1000;
  }
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw);
  if (dmy) {
    const [, day, month, year, hh = '0', mm = '0', ss = '0'] = dmy;
    const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hh), Number(mm), Number(ss));
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

// A refusal is scoped to the market whose language/address it names. A Dutch
// refusal sentence never blocks the separate German market and vice versa.
const NL_REFUSAL_RE = /(?:niet|geen)\s+(?:mogelijk\s+)?(?:bezorgd?|geleverd?|verzonden?)[^.]{0,40}(?:in|naar)\s+nederland|(?:does\s+not|cannot|can\s?not|will\s+not)\s+(?:ship|be\s+shipped|deliver)[^.]{0,30}(?:to\s+)?(?:the\s+)?netherlands|nicht\s+(?:nach|in)\s+(?:die\s+|den\s+)?niederlande|keine\s+lieferung\s+(?:nach|in)\s+(?:die\s+|den\s+)?niederlande|(?:kan\s+niet\s+worden\s+verzonden|niet\s+leverbare?\s+aan|cannot\s+be\s+(?:shipped|dispatched)|can['’]t\s+be\s+shipped)[^.]{0,80}(?:bezorglocatie|leveringsadres|selected\s+delivery|delivery\s+location)/i;
const DE_REFUSAL_RE = /(?:nicht|keine)\s+(?:lieferung|versand|zustellung)[^.]{0,40}deutschland|does\s+not\s+ship\s+to\s+germany|niet\s+(?:naar|in)\s+duitsland|keine\s+lieferung\s+nach\s+deutschland|nicht\s+(?:nach|in)\s+(?:die\s+|den\s+)?deutschland|kann\s+nicht\s+an|nicht\s+an\s+den\s+ausgew[äa]hlten\s+lieferort|nicht\s+an\s+ihre\s+ausgew[äa]hlte\s+lieferadresse|leider\s+nicht\s+an|nicht\s+lieferbar|cannot\s+be\s+dispatched|cannot\s+be\s+shipped|can['’]t\s+be\s+shipped/i;

export function deliveryTextsFor(offer) {
  if (!offer || typeof offer !== 'object') return '';
  // A description explicitly scoped to the Dutch postcode area is a
  // cross-border NL note, never a German local delivery text.
  const description = String(offer.shipping_evidence_description || '');
  const nlScopedDescription = /nederlands|nederland|netherlands/i.test(description) ? '' : description;
  return [
    offer.delivery_evidence,
    nlScopedDescription,
    offer.delivery_text,
    offer.availability_text,
    offer.shipping_evidence_nl?.delivery_text,
    offer.shipping_evidence_de?.delivery_text,
    offer.shipping_evidence_de?.availability_text
  ].filter(Boolean).map(value => String(value)).join(' ');
}

/**
 * An explicit refusal is the only delivery fact that blocks a local
 * marketplace. It never gets overridden by the local default.
 *
 * @param {Object} offer
 * @param {'NL'|'DE'|string} marketCode
 * @returns {{ refused: boolean, reason: string|null }}
 */
export function explicitDeliveryRefusalFor(offer, marketCode) {
  const market = String(marketCode || '').trim().toUpperCase() === 'DE' ? 'DE' : 'NL';
  if (!offer || typeof offer !== 'object') return { refused: true, reason: 'OFFER_MISSING' };
  const text = deliveryTextsFor(offer);
  if (market === 'NL') {
    if (offer.cannotShipNl === true) return { refused: true, reason: 'NL_DELIVERY_REFUSED_FLAG' };
    if (offer.ships_to_nl === false) return { refused: true, reason: 'NL_DELIVERY_REFUSED_FLAG' };
    const status = String(offer.shipping_to_nl_status || offer.shipping_status || offer.delivery_status || '').toUpperCase();
    if (status === 'DOES_NOT_SHIP_TO_NL' || status === 'SHIPPING_REJECTED' || status === 'NL_DELIVERY_REFUSED') {
      return { refused: true, reason: `NL_DELIVERY_REFUSED_STATUS_${status}` };
    }
    if (NL_REFUSAL_RE.test(text)) {
      return { refused: true, reason: 'NL_DELIVERY_REFUSAL_TEXT' };
    }
    return { refused: false, reason: null };
  }
  if (offer.ships_to_de === false || offer.shipsToDe === false || offer.cannotShipDe === true) {
    return { refused: true, reason: 'DE_DELIVERY_REFUSED_FLAG' };
  }
  const status = String(offer.shipping_status_de || offer.shipping_to_de_status || offer.delivery_status_de || '').toUpperCase();
  if (status === 'DOES_NOT_SHIP_TO_DE' || status === 'SHIPPING_REJECTED_DE' || status === 'DE_DELIVERY_REFUSED') {
    return { refused: true, reason: `DE_DELIVERY_REFUSED_STATUS_${status}` };
  }
  if (DE_REFUSAL_RE.test(text)) {
    return { refused: true, reason: 'DE_DELIVERY_REFUSAL_TEXT' };
  }
  return { refused: false, reason: null };
}

/**
 * Recorded, fresh German delivery proof (actual observation, at most 30 days
 * old). Independent from the local marketplace default.
 *
 * @param {Object} offer
 * @param {number} [now]
 * @returns {string|null} ISO timestamp of the recorded proof, or null
 */
export function recordedGermanEvidenceAt(offer, now = Date.now()) {
  if (!offer || typeof offer !== 'object') return null;
  const flag = offer.ships_to_de === true
    || String(offer.shipping_status_de || offer.shipping_to_de_status || '').toUpperCase() === 'SHIPS_TO_DE_CONFIRMED';
  if (!flag) return null;
  const evidence = offer.shipping_evidence_de && typeof offer.shipping_evidence_de === 'object' ? offer.shipping_evidence_de : null;
  const raw = offer.last_shipping_verified_de
    || offer.shipping_checked_at_de
    || evidence?.confirmed_at
    || evidence?.checked_at
    || evidence?.verified_at
    || evidence?.delivery_checked_at
    || null;
  const at = parseDeliveryDate(raw);
  if (at === null) return null;
  if ((Number(now) - at) > MAX_DELIVERY_EVIDENCE_AGE_MS) return null;
  return new Date(at).toISOString();
}

/**
 * Recorded cross-border NL delivery proof for an Amazon.de offer. This is a
 * separate market fact and is never inferred from the German local default.
 *
 * @param {Object} offer
 * @returns {string|null}
 */
export function recordedCrossBorderNlEvidenceAt(offer) {
  if (!offer || typeof offer !== 'object') return null;
  if (explicitDeliveryRefusalFor(offer, 'NL').refused) return null;
  const status = String(offer.shipping_to_nl_status || offer.shipping_status || '').toUpperCase();
  const deliveryText = [
    offer.delivery_evidence,
    offer.shipping_evidence_description,
    offer.shipping_evidence_nl?.delivery_text,
    offer.shipping_evidence_nl?.availability_text
  ].filter(Boolean).map(value => String(value)).join(' ');
  const nlDeliveryText = /bezorgen\s+in\s+nederland|bezorgen\s+aan\s+nl|lieferung\s+nach\s+(?:den\s+)?niederlande|delivery\s+to\s+the\s+netherlands/i.test(deliveryText);
  // A bare ships_to_nl flag or URL without a delivery statement is not proof;
  // either the recorded NL delivery status or an observed NL delivery text is
  // required, next to a recorded evidence field and date.
  const shipped = status === 'SHIPS_TO_NL_CONFIRMED' || nlDeliveryText;
  if (!shipped) return null;
  // Cross-border delivery needs recorded evidence, not a bare status flag: a
  // recorded evidence field plus a parseable observation date. Legacy offers
  // keep their old recorded date (no freshness window) to preserve existing
  // NL coverage; a missing date is never replaced.
  const hasEvidence = Boolean(
    offer.shipping_evidence_url
    || offer.shipping_evidence_description
    || offer.delivery_evidence
    || offer.shipping_checked_at
    || offer.last_shipping_verified_nl
    || offer.shipping_evidence_nl
    || offer.shipping_evidence
  );
  if (!hasEvidence) return null;
  const rawDate = offer.shipping_checked_at
    || offer.last_shipping_verified_nl
    || offer.shipping_evidence_nl?.checked_at
    || offer.shipping_evidence_nl?.confirmed_at
    || offer.delivery_evidence_date
    || offer.checked_at
    || null;
  const at = parseDeliveryDate(rawDate);
  if (at === null) return null;
  return new Date(at).toISOString();
}

function recordedLocalNlEvidenceAt(offer, now = Date.now()) {
  const status = String(offer.shipping_to_nl_status || offer.shipping_status || '').toUpperCase();
  const nlDestination = String(offer.delivery_destination_context || '').toUpperCase() === 'NL_CONFIRMED';
  const shipped = offer.ships_to_nl === true
    || status === 'SHIPS_TO_NL_CONFIRMED'
    || (nlDestination && Boolean(offer.delivery_evidence || offer.shipping_evidence_description));
  const hasEvidence = Boolean(
    offer.shipping_evidence_description
    || offer.shipping_evidence_url
    || offer.shipping_checked_at
    || offer.last_shipping_verified_nl
    || offer.shipping_evidence_nl
    || offer.delivery_evidence
  );
  if (!shipped || !hasEvidence) return null;
  const rawDate = offer.shipping_checked_at
    || offer.last_shipping_verified_nl
    || offer.shipping_evidence_nl?.checked_at
    || offer.shipping_evidence_nl?.confirmed_at
    || offer.delivery_evidence_date
    || offer.checked_at
    || null;
  const at = parseDeliveryDate(rawDate);
  // A local NL proof needs a recorded date; an undated or older-than-30-days
  // note is not current actual evidence. The local default still keeps the
  // offer deliverable in NL without claiming a recorded check.
  if (at === null) return null;
  if ((Number(now) - at) > MAX_DELIVERY_EVIDENCE_AGE_MS) return null;
  return new Date(at).toISOString();
}

/**
 * The central evaluation of one Amazon offer for one delivery market.
 *
 * @param {Object} offer
 * @param {'NL'|'DE'|string} marketCode
 * @param {number} [now]
 * @returns {Object|null} null for a non-Amazon offer
 */
export function evaluateAmazonLocalDelivery(offer, marketCode, now = Date.now()) {
  const marketplace = String(offer?.marketplace || '').trim().toLowerCase();
  if (!isAmazonMarketplace(marketplace)) return null;
  const rawMarket = String(marketCode || '').trim().toUpperCase();
  const market = rawMarket || 'NL';
  const country = marketplaceCountry(marketplace);
  const local = country === market;
  const base = {
    market,
    marketplace,
    marketplace_country: country,
    local_marketplace: local,
    policy_version: LOCAL_DELIVERY_POLICY_VERSION
  };
  const refusal = explicitDeliveryRefusalFor(offer, market);
  if (refusal.refused) {
    return {
      ...base,
      status: 'DOES_NOT_SHIP',
      confirmed: false,
      refused: true,
      basis: EXPLICIT_DELIVERY_REFUSAL,
      local_marketplace_default: false,
      reason: refusal.reason,
      evidence_at: null
    };
  }
  if (local) {
    const actualAt = market === 'DE'
      ? recordedGermanEvidenceAt(offer, now)
      : (market === 'NL' ? recordedLocalNlEvidenceAt(offer, now) : null);
    return {
      ...base,
      status: 'CONFIRMED',
      confirmed: true,
      refused: false,
      basis: actualAt ? ACTUAL_DELIVERY_EVIDENCE : LOCAL_MARKETPLACE_DEFAULT,
      local_marketplace_default: !actualAt,
      reason: actualAt ? 'LOCAL_MARKETPLACE_WITH_RECORDED_EVIDENCE' : 'LOCAL_MARKETPLACE_DEFAULT',
      evidence_at: actualAt || null
    };
  }
  // Cross-border: separate recorded evidence is still required.
  const actualAt = market === 'DE' ? recordedGermanEvidenceAt(offer, now) : recordedCrossBorderNlEvidenceAt(offer);
  if (actualAt) {
    return {
      ...base,
      status: 'CONFIRMED',
      confirmed: true,
      refused: false,
      basis: ACTUAL_DELIVERY_EVIDENCE,
      local_marketplace_default: false,
      reason: 'CROSS_BORDER_DELIVERY_EVIDENCE',
      evidence_at: actualAt
    };
  }
  return {
    ...base,
    status: 'NEEDS_EVIDENCE',
    confirmed: false,
    refused: false,
    basis: CROSS_BORDER_UNPROVEN,
    local_marketplace_default: false,
    reason: `CROSS_BORDER_${market}_DELIVERY_NOT_EVIDENCED`,
    evidence_at: null
  };
}

/**
 * Display helper: true when the delivery for this market rests only on the
 * owner rule and on no recorded proof. UI text must then avoid claims such as
 * "Levering bevestigd" / "Lieferung bestätigt".
 *
 * @param {Object} offer
 * @param {'NL'|'DE'|string} marketCode
 * @returns {boolean}
 */
export function isLocalMarketplaceDefaultOnly(offer, marketCode) {
  const evaluation = evaluateAmazonLocalDelivery(offer, marketCode);
  return Boolean(evaluation && evaluation.confirmed && evaluation.local_marketplace_default === true);
}
