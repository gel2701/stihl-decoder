/**
 * src/affiliate/GrowthPriority.js
 *
 * Wave 10E §3/§4 — combined Amazon + eBay coverage per canonical part, used to
 * rank the work that creates a *first* buy option.
 *
 * The rule from the owner is explicit: a part without any buy option counts
 * more than a part with a second offer on a part that already sells, and a part
 * without a German buy option counts more than another Dutch offer. This module
 * therefore joins the live production coverage (`marketplace_by_part`) with the
 * existing commercial priority classification. It changes no matching rule and
 * activates nothing: it orders the work and measures the yield.
 */

import {
  classifyCommercialPriority,
  isMaintenanceSection,
  isRepairSection,
  isServiceKitSection
} from './AmazonEvidenceExpansion.js';
import { normalizeDemandScoreMap } from './UserDemandSignal.js';

/**
 * Split a marketplace list into Amazon and eBay coverage per country.
 *
 * @param {Iterable<string>} [marketplaces] e.g. ['amazon.de','ebay.nl']
 * @returns {{ amazon_nl: boolean, amazon_de: boolean, ebay_nl: boolean, ebay_de: boolean, amazon_markets: string[], ebay_markets: string[], countries: string[], markets: string[] }}
 */
export function splitCoverageMarkets(marketplaces = []) {
  const amazon = new Set();
  const ebay = new Set();
  const countries = new Set();
  const markets = new Set();
  for (const raw of (marketplaces || [])) {
    const value = String(raw || '').trim().toLowerCase();
    if (!value) continue;
    const country = value.endsWith('.de') || value === 'de' ? 'de' : 'nl';
    if (value.includes('amazon')) amazon.add(country);
    else if (value.includes('ebay')) ebay.add(country);
    countries.add(country);
    markets.add(value);
  }
  return {
    amazon_nl: amazon.has('nl'),
    amazon_de: amazon.has('de'),
    ebay_nl: ebay.has('nl'),
    ebay_de: ebay.has('de'),
    amazon_markets: [...amazon].sort(),
    ebay_markets: [...ebay].sort(),
    countries: [...countries].sort(),
    markets: [...markets].sort()
  };
}

/**
 * One growth opportunity: the existing commercial priority plus the measured
 * coverage that decides whether it is a first buy option.
 *
 * @param {Object} input
 * @param {string} input.partNumber
 * @param {Iterable<string>} [input.marketplaces]
 * @param {Iterable<string>} [input.gscModels]
 * @param {Iterable<string>} [input.sections]
 * @param {boolean} [input.productionAvailable]
 * @param {number} [input.userDemandScore] Phase 137 bounded extra demand signal
 * @returns {Object}
 */
export function evaluateGrowthOpportunity({
  partNumber,
  marketplaces = [],
  gscModels = [],
  sections = [],
  productionAvailable = true,
  userDemandScore = 0
} = {}) {
  const coverage = splitCoverageMarkets(marketplaces);
  const models = [...(gscModels || [])].filter(Boolean).sort();
  const classification = classifyCommercialPriority({
    partNumber,
    productionMarkets: coverage.countries,
    ebayMarkets: coverage.ebay_markets,
    amazonMarkets: coverage.amazon_markets,
    gscPriorityModels: models,
    sections: [...(sections || [])].filter(Boolean),
    productionAvailable
  });
  return {
    part_number: classification.part_number,
    primary_priority: classification.primary_priority,
    primary_label: classification.primary_label,
    priorities: classification.priorities,
    coverage,
    gsc_models: models,
    has_any_buy_option: coverage.countries.length > 0,
    has_de_buy_option: coverage.countries.includes('de'),
    has_nl_buy_option: coverage.countries.includes('nl'),
    has_amazon: coverage.amazon_markets.length > 0,
    has_ebay: coverage.ebay_markets.length > 0,
    user_demand_score: Math.max(0, Number(userDemandScore) || 0)
  };
}

/**
 * Rank opportunities in the owner order and cap the delivery.
 *
 * Order: the existing commercial priority (1 = no buy option, 2 = eBay without
 * Amazon, 3 = NL without DE, then GSC / maintenance / repair / service kit),
 * then parts without any buy option, then the canonical part number so the
 * output is stable between runs.
 *
 * @param {Array<Object>} rows rows from `evaluateGrowthOpportunity`
 * Phase 137: a measured, consent-gated user demand score is added as a bounded
 * extra priority signal. It never overrides the primary coverage priority and
 * changes nothing when no demand exists.
 *
 * @param {{ limit?: number, userDemand?: Map|Array|Object }} [options]
 * @returns {{ rows: Array<Object>, summary: Object }}
 */
export function rankGrowthOpportunities(rows = [], { limit = 400, userDemand = null } = {}) {
  const demandMap = normalizeDemandScoreMap(userDemand);
  // One row per part and marketplace: two marketplaces of the same part are two
  // separate evidence rows and must not collapse into one delivery row.
  const byRow = new Map();
  for (const row of rows) {
    if (!row || !/^\d{11}$/.test(String(row.part_number || ''))) continue;
    const demandScore = Math.max(Number(row.user_demand_score) || 0, demandMap.get(String(row.part_number)) || 0);
    const enrichedRow = { ...row, user_demand_score: demandScore, has_user_demand: demandScore > 0 };
    const key = `${enrichedRow.part_number}|${String(enrichedRow.marketplace || '')}`;
    const previous = byRow.get(key);
    const better = !previous
      || (enrichedRow.primary_priority ?? 99) < (previous.primary_priority ?? 99)
      || ((enrichedRow.primary_priority ?? 99) === (previous.primary_priority ?? 99)
        && Number(enrichedRow.has_any_buy_option) < Number(previous.has_any_buy_option));
    if (better) byRow.set(key, enrichedRow);
  }

  const ranked = [...byRow.values()].sort((a, b) => {
    const priority = (a.primary_priority ?? 99) - (b.primary_priority ?? 99);
    if (priority !== 0) return priority;
    const noBuy = Number(a.has_any_buy_option) - Number(b.has_any_buy_option);
    if (noBuy !== 0) return noBuy;
    const deGap = Number(a.has_de_buy_option) - Number(b.has_de_buy_option);
    if (deGap !== 0) return deGap;
    const demandDiff = (Number(b.user_demand_score) || 0) - (Number(a.user_demand_score) || 0);
    if (demandDiff !== 0) return demandDiff;
    return a.part_number.localeCompare(b.part_number)
      || String(a.marketplace || '').localeCompare(String(b.marketplace || ''));
  });

  const max = Number.isSafeInteger(limit) && limit > 0 ? limit : 400;
  const byPriority = {};
  for (const row of ranked) {
    const key = row.primary_priority ?? 'NONE';
    byPriority[key] = (byPriority[key] || 0) + 1;
  }
  const uniqueParts = new Set(ranked.map(row => row.part_number));

  return {
    rows: ranked.slice(0, max),
    summary: {
      evaluated: ranked.length,
      unique_parts: uniqueParts.size,
      delivered: Math.min(ranked.length, max),
      rows_available: ranked.length,
      rows_capped: Math.max(0, ranked.length - max),
      no_buy_option_any_market: ranked.filter(row => !row.has_any_buy_option).length,
      no_de_buy_option: ranked.filter(row => !row.has_de_buy_option).length,
      ebay_without_amazon: ranked.filter(row => row.has_ebay && !row.has_amazon).length,
      rows_with_user_demand: ranked.filter(row => Number(row.user_demand_score) > 0).length,
      user_demand_status: demandMap.size > 0 ? 'MEASURED_USED_AS_EXTRA_SIGNAL' : 'NO_PRODUCTION_DEMAND',
      by_priority: byPriority
    }
  };
}

/**
 * Build the query order for the next eBay run: parts where a single API call
 * can create a *first* buy option, in the owner order.
 *
 * Only parts without any buy option and parts without a German buy option are
 * queued. A part that already sells in both markets is never placed before a
 * part that sells nowhere.
 *
 * Phase 137: measured user demand is inserted as a bounded priority signal
 * after the coverage priorities (no buy option / no DE option) and before the
 * GSC/model tie-breakers. With no real demand the order is unchanged.
 *
 * @param {Array<{part_number:string, part_name?:string, markets?:string[], gsc_models?:string[], sections?:string[]}>} rows
 * @param {{ limit?: number, userDemand?: Map|Array|Object }} [options]
 */
export function rankFirstBuyQueue(rows = [], { limit = 1500, userDemand = null } = {}) {
  const demandMap = normalizeDemandScoreMap(userDemand);
  const candidates = [];
  for (const row of rows) {
    const part = String(row?.part_number || '');
    if (!/^\d{11}$/.test(part)) continue;
    const coverage = splitCoverageMarkets(row.markets || []);
    const noBuyOption = coverage.countries.length === 0;
    const noDeBuyOption = !coverage.amazon_de && !coverage.ebay_de && coverage.countries.length > 0;
    if (!noBuyOption && !noDeBuyOption) continue;
    const sections = [...(row.sections || [])].filter(Boolean);
    const serviceKit = sections.some(isServiceKitSection);
    const maintenance = !serviceKit && sections.some(isMaintenanceSection);
    const repair = sections.some(isRepairSection);
    const gscModels = [...(row.gsc_models || [])].filter(Boolean).sort();
    const demandScore = Math.max(0, Number(demandMap.get(part)) || 0);
    candidates.push({
      part_number: part,
      part_name: row.part_name || null,
      reason: noBuyOption ? 'NO_DIRECT_BUY_LINK' : 'NL_WITHOUT_DE',
      gsc_models: gscModels,
      marketplaces: coverage.markets,
      user_demand_score: demandScore,
      has_user_demand: demandScore > 0,
      section_classes: [
        serviceKit ? 'SERVICE_KIT' : null,
        maintenance ? 'MAINTENANCE_PART' : null,
        repair ? 'REPAIR_PART' : null
      ].filter(Boolean),
      sort_key: [
        noBuyOption ? 0 : 1,
        noDeBuyOption ? 0 : 1,
        demandScore > 0 ? 0 : 1,
        gscModels.length > 0 ? 0 : 1,
        maintenance || repair ? 0 : 1,
        serviceKit ? 0 : 1
      ]
    });
  }

  candidates.sort((a, b) => {
    for (let index = 0; index < a.sort_key.length; index += 1) {
      const diff = a.sort_key[index] - b.sort_key[index];
      if (diff !== 0) return diff;
    }
    const demandDiff = b.user_demand_score - a.user_demand_score;
    if (demandDiff !== 0) return demandDiff;
    return a.part_number.localeCompare(b.part_number);
  });

  const max = Number.isSafeInteger(limit) && limit > 0 ? limit : 1500;
  return {
    queue: candidates.slice(0, max).map(({ sort_key: _sortKey, ...rest }) => rest),
    summary: {
      parts_queued: candidates.length,
      parts_delivered: Math.min(candidates.length, max),
      no_direct_buy_link: candidates.filter(row => row.reason === 'NO_DIRECT_BUY_LINK').length,
      nl_without_de: candidates.filter(row => row.reason === 'NL_WITHOUT_DE').length,
      with_gsc_model: candidates.filter(row => row.gsc_models.length > 0).length,
      with_user_demand: candidates.filter(row => row.has_user_demand).length,
      user_demand_status: demandMap.size > 0 ? 'MEASURED_USED_AS_EXTRA_SIGNAL' : 'NO_PRODUCTION_DEMAND',
      service_kits: candidates.filter(row => row.section_classes.includes('SERVICE_KIT')).length,
      maintenance_parts: candidates.filter(row => row.section_classes.includes('MAINTENANCE_PART')).length,
      repair_parts: candidates.filter(row => row.section_classes.includes('REPAIR_PART')).length
    }
  };
}

/**
 * Order the daily gap query by the measured first-buy queue, then by the
 * existing priority list and the model fan-out. A part that appears in the
 * queue is asked first; nothing is added or removed from the work list.
 *
 * @param {Iterable<string>} parts
 * @param {Object} [options]
 * @param {Map<string, number>} [options.rankMap] part -> position in the queue
 * @param {Set<string>} [options.priorityParts] existing priority marks
 * @param {Map<string, Set<string>>} [options.modelCounts] part -> models
 * @returns {string[]}
 */
export function sortByFirstBuyRank(parts = [], { rankMap = new Map(), priorityParts = new Set(), modelCounts = new Map() } = {}) {
  const rankOf = part => (rankMap.has(part) ? rankMap.get(part) : Number.MAX_SAFE_INTEGER);
  return [...parts]
    .filter(part => typeof part === 'string' && part.length > 0)
    .sort((a, b) => {
      const rankDiff = rankOf(a) - rankOf(b);
      if (rankDiff !== 0) return rankDiff;
      const priorityDiff = Number(!priorityParts.has(a)) - Number(!priorityParts.has(b));
      if (priorityDiff !== 0) return priorityDiff;
      const modelsB = modelCounts.get(b)?.size || 0;
      const modelsA = modelCounts.get(a)?.size || 0;
      if (modelsB !== modelsA) return modelsB - modelsA;
      return a.localeCompare(b);
    });
}

/**
 * Build `part -> position` from a first-buy queue file.
 *
 * @param {Array<{part_number:string}>} queue
 * @returns {Map<string, number>}
 */
export function buildQueueRankMap(queue = []) {
  const rankMap = new Map();
  let index = 0;
  for (const row of (Array.isArray(queue) ? queue : [])) {
    const part = String(row?.part_number || '');
    if (!/^\d{11}$/.test(part) || rankMap.has(part)) continue;
    rankMap.set(part, index);
    index += 1;
  }
  return rankMap;
}

/**
 * New first buy links per eBay Browse API call. The daily report already records
 * the calls; this keeps the definition in one place so the report and the
 * measurement cannot disagree.
 *
 * @param {{ apiCalls?: number, firstDeBuyableParts?: number, firstNlBuyableParts?: number }} input
 */
export function firstBuyEfficiency({ apiCalls = 0, firstDeBuyableParts = 0, firstNlBuyableParts = 0 } = {}) {
  const calls = Number(apiCalls) || 0;
  const firstLinks = (Number(firstDeBuyableParts) || 0) + (Number(firstNlBuyableParts) || 0);
  return {
    first_buy_links: firstLinks,
    first_de_buy_links: Number(firstDeBuyableParts) || 0,
    first_nl_buy_links: Number(firstNlBuyableParts) || 0,
    api_calls: calls,
    calls_per_first_buy_link: firstLinks > 0 ? Number((calls / firstLinks).toFixed(2)) : null,
    first_buy_links_per_1000_calls: calls > 0 ? Number(((firstLinks / calls) * 1000).toFixed(1)) : null
  };
}
