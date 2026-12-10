/**
 * src/affiliate/Phase109GDiscovery.js
 *
 * Phase 109G — discovery inputs that are derived from the real production
 * store instead of a hand-written seller list.
 *
 * Why this exists: 109B/109D/109E/109F named their sellers in code. That works
 * once, but the next phase must not guess again. Every 109G seller route comes
 * from an offer that is already ACTIVE in `ebay_offers.json` for that exact
 * marketplace, and is therefore a *proven* STIHL source. A pair that an earlier
 * phase already routed is excluded, so no finished route is swept again.
 *
 * The OEM prefixes come from the canonical catalogue: the 4-digit part-number
 * families with the most parts that have no buy link yet, minus every family a
 * previous phase already searched.
 *
 * Nothing here activates an offer or changes a gate. It only decides where the
 * next Browse call goes.
 */

/** Higher-level goal of the growth programme (unique directly buyable parts). */
export const PHASE109G_TARGET_UNIQUE_BUYABLE = 7500;

/** Prefixes whose catalogue is apparel rather than a machine part. */
const APPAREL_NAME = /(jacket|shirt|t-?shirt|trouser|pant\b|glove|boot|helmet|cap\b|sweater|hoodie|sock|apron|vest\b|rainwear|bag\b|backpack)/i;

/** @param {*} value @returns {string} */
export function normalizePartKey(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** @param {string} marketplace @param {string} seller */
export function sellerPairKey(marketplace, seller) {
  return `${String(marketplace || '').toUpperCase()}|${String(seller || '').trim().toLowerCase()}`;
}

/** @param {Object} offer */
function isActiveOffer(offer) {
  return offer && offer.status === 'ACTIVE' && offer.part_number;
}

/**
 * Derive seller routes from proven production offers.
 *
 * A seller qualifies for one marketplace when it already produced ACTIVE links
 * there. For EBAY_DE the seller must also prove Dutch delivery on enough of
 * those offers, because a German link without NL delivery evidence cannot be
 * bought by the visitor.
 *
 * @param {Array<Object>} offers
 * @param {Object} [options]
 * @param {Array<string>} [options.priorRoutedPairs] `MARKETPLACE|seller` pairs
 * @param {number} [options.minProvenParts]
 * @param {number} [options.maxRoutesPerMarketplace]
 * @param {number} [options.maxOffset]
 * @returns {{ routes: { EBAY_NL: Array<Object>, EBAY_DE: Array<Object> }, stats: Object }}
 */
export function deriveSellerRoutesFromStore(offers, options = {}) {
  const prior = new Set((options.priorRoutedPairs || []).map(pair => String(pair).toLowerCase()));
  const minProvenParts = Math.max(1, Number(options.minProvenParts) || 6);
  const maxRoutesPerMarketplace = Math.max(1, Number(options.maxRoutesPerMarketplace) || 30);
  const baseMaxOffset = Math.max(200, Number(options.maxOffset) || 600);

  const perPair = new Map();
  for (const offer of (Array.isArray(offers) ? offers : [])) {
    if (!isActiveOffer(offer)) continue;
    const marketplace = String(offer.marketplace || offer.marketplace_id || '').toUpperCase();
    if (marketplace !== 'EBAY_NL' && marketplace !== 'EBAY_DE') continue;
    const seller = String(offer.seller_name || '').trim();
    if (!seller) continue;
    const pair = sellerPairKey(marketplace, seller);
    if (prior.has(pair.toLowerCase())) continue;
    const part = normalizePartKey(offer.part_number);
    if (!part) continue;
    if (!perPair.has(pair)) {
      perPair.set(pair, { marketplace, seller, parts: new Set(), nl_proven_parts: 0, nl_proven: new Set(), offers: 0 });
    }
    const entry = perPair.get(pair);
    entry.parts.add(part);
    entry.offers += 1;
    const shipsNl = offer.ships_to_nl === true
      || String(offer.shipping_status || '').toUpperCase() === 'SHIPS_TO_NL_CONFIRMED';
    if (shipsNl && !entry.nl_proven.has(part)) {
      entry.nl_proven.add(part);
      entry.nl_proven_parts += 1;
    }
  }

  const routes = { EBAY_NL: [], EBAY_DE: [] };
  for (const entry of perPair.values()) {
    const provenParts = entry.parts.size;
    if (entry.marketplace === 'EBAY_DE') {
      // A German seller only counts with real Dutch-delivery evidence.
      if (entry.nl_proven_parts < minProvenParts) continue;
    } else if (provenParts < minProvenParts) {
      continue;
    }
    const rankingParts = entry.marketplace === 'EBAY_DE' ? entry.nl_proven_parts : provenParts;
    const pages = Math.max(1, Math.ceil(rankingParts / 25));
    routes[entry.marketplace].push({
      seller: entry.seller,
      proven_unique_parts: provenParts,
      proven_nl_delivery_parts: entry.nl_proven_parts,
      expected_yield_prior: Math.max(3, Math.min(15, Math.round(rankingParts / pages / 3))),
      maxOffset: provenParts > 50 ? baseMaxOffset + 200 : baseMaxOffset,
      _ranking: rankingParts
    });
  }

  const stats = { candidates: perPair.size, candidates_by_marketplace: {}, selected: {}, excluded: {} };
  for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
    const marketplaceCandidates = [...perPair.values()].filter(entry => entry.marketplace === marketplace).length;
    routes[marketplace].sort((a, b) => (b._ranking - a._ranking) || a.seller.localeCompare(b.seller));
    routes[marketplace] = routes[marketplace].slice(0, maxRoutesPerMarketplace).map((route, index) => {
      const { _ranking, ...rest } = route;
      return { ...rest, priority: Math.max(60, 340 - index * 2) };
    });
    stats.candidates_by_marketplace[marketplace] = marketplaceCandidates;
    stats.selected[marketplace] = routes[marketplace].length;
    stats.excluded[marketplace] = Math.max(0, marketplaceCandidates - routes[marketplace].length);
  }
  return { routes, stats };
}

/**
 * Pick OEM part-number families that no earlier phase searched and that still
 * have the most parts without a buy link.
 *
 * @param {Array<Object>} catalogParts
 * @param {Iterable<string>} linkedPartNumbers parts that already have a link
 * @param {Object} [options]
 * @param {Array<string>} [options.usedPrefixes] 4-digit prefixes already swept
 * @param {number} [options.limit]
 * @param {number} [options.minOpenParts]
 * @param {number} [options.maxBlocks]
 * @returns {{ terms: Array<Object>, stats: Object }}
 */
export function deriveUnusedOemPrefixes(catalogParts, linkedPartNumbers, options = {}) {
  const used = new Set((options.usedPrefixes || []).map(p => String(p).trim()));
  const limit = Math.max(1, Number(options.limit) || 20);
  const minOpenParts = Math.max(1, Number(options.minOpenParts) || 40);
  const maxBlocks = Math.max(1, Number(options.maxBlocks) || 2);
  const linked = new Set(Array.from(linkedPartNumbers || [], normalizePartKey).filter(Boolean));

  const families = new Map();
  for (const part of (Array.isArray(catalogParts) ? catalogParts : [])) {
    const partNumber = normalizePartKey(part?.part_number || part?.canonical_part_number || part?.partNumber);
    if (partNumber.length < 4) continue;
    if (linked.has(partNumber)) continue;
    const prefix = partNumber.slice(0, 4);
    if (used.has(prefix)) continue;
    if (!families.has(prefix)) families.set(prefix, { prefix, open_parts: 0, apparel: 0, samples: [] });
    const family = families.get(prefix);
    family.open_parts += 1;
    const name = String(part.part_name || part.part_name_normalized || '');
    if (APPAREL_NAME.test(name)) family.apparel += 1;
    if (family.samples.length < 3) family.samples.push(name);
  }

  const eligible = [...families.values()]
    .filter(family => family.open_parts >= minOpenParts)
    // Apparel families are real catalogue parts but not machine parts a STIHL
    // owner searches by number; they are reported, never planned.
    .filter(family => family.apparel * 2 < family.open_parts)
    .sort((a, b) => (b.open_parts - a.open_parts) || a.prefix.localeCompare(b.prefix))
    .slice(0, limit);

  const terms = eligible.map((family, index) => ({
    query: `STIHL ${family.prefix}`,
    family: `OEM_${family.prefix}`,
    blocks: family.open_parts > 400 ? Math.min(maxBlocks, 2) : 1,
    priority: Math.max(40, 330 - index * 2),
    open_parts: family.open_parts,
    expected_yield_prior: family.open_parts > 200 ? 8 : 5,
    samples: family.samples
  }));

  return {
    terms,
    stats: {
      families_considered: families.size,
      eligible_families: eligible.length,
      skipped_apparel_families: [...families.values()].filter(f => f.open_parts >= minOpenParts && f.apparel * 2 >= f.open_parts).length,
      used_prefixes: [...used].length,
      open_parts_in_selected: terms.reduce((sum, term) => sum + term.open_parts, 0)
    }
  };
}

/**
 * Full route input for one 109G plan or live run.
 *
 * @param {Object} input
 * @param {Array<Object>} input.offers
 * @param {Array<Object>} input.catalogParts
 * @param {Array<string>} input.linkedPartNumbers
 * @param {Array<string>} input.priorRoutedPairs
 * @param {Array<string>} input.usedPrefixes
 * @param {Object} [input.options]
 * @returns {Object}
 */
export function buildPhase109GRouteInputs(input = {}) {
  const seller = deriveSellerRoutesFromStore(input.offers || [], {
    priorRoutedPairs: input.priorRoutedPairs || [],
    ...(input.options || {})
  });
  const oem = deriveUnusedOemPrefixes(input.catalogParts || [], input.linkedPartNumbers || [], {
    usedPrefixes: input.usedPrefixes || [],
    ...(input.options || {})
  });
  return {
    sellerRoutes: seller.routes,
    oemTerms: oem.terms,
    stats: { seller: seller.stats, oem: oem.stats }
  };
}

/**
 * Decide what a batch runner must do with a structurally empty run.
 *
 * "Structurally zero" means several completed batches in a row produced not one
 * new first-buy link. Continuing the same routes then only burns quota, so the
 * runner must stop and rebuild the plan with the finished routes excluded.
 *
 * @param {Object} input
 * @param {number} [input.zero_yield_streak]
 * @param {number} [input.reprioritizations]
 * @param {number} [input.streak_limit]
 * @returns {{ action: 'CONTINUE'|'REPRIORITIZE'|'STOP', reason: string|null }}
 */
export function evaluateStructuralYield(input = {}) {
  const streak = Math.max(0, Number(input.zero_yield_streak) || 0);
  const reprioritizations = Math.max(0, Number(input.reprioritizations) || 0);
  const limit = Math.max(1, Number(input.streak_limit) || 3);
  if (streak < limit) return { action: 'CONTINUE', reason: null };
  if (reprioritizations >= 2) {
    return { action: 'STOP', reason: 'STRUCTURAL_ZERO_YIELD_AFTER_REPRIORITIZATION' };
  }
  return { action: 'REPRIORITIZE', reason: 'STRUCTURAL_ZERO_YIELD' };
}
