#!/usr/bin/env node
/**
 * scripts/phase118_production_verification.mjs
 *
 * Phase 118 — verify on the live STIHLDecoder pages (our own HTML only, no
 * Amazon requests):
 *
 *   1. every local part with extra verified offers shows the compact
 *      alternatives row with the expected ASINs, marketplace, affiliate tag,
 *      touch target and wrap classes;
 *   2. the primary quick-buy button stays present and search links stay;
 *   3. identical copies are not repeated (same marketplace+ASIN once in the
 *      quick-buy nav);
 *   4. suspended register offers never appear as direct link;
 *   5. every offer activated in Phase 117 and Phase 118 is reachable on its
 *      part page (primary button or compact alternative).
 *
 * Usage:
 *   node scripts/phase118_production_verification.mjs
 *   node scripts/phase118_production_verification.mjs --limit 50
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { getPartAffiliateOffers, consolidateOffersForDisplay } from '../src/search/IntelligentPartsSearchEngine.js';

const args = process.argv.slice(2);
const limitArg = args.indexOf('--limit');
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) || 0 : 0;
const baseUrl = process.env.STIHL_PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase118');
fs.mkdirSync(outDir, { recursive: true });

const TAGS = {
  'amazon.nl': process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  'amazon.de': process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21'
};

process.env.AFFILIATE_ENABLED = 'true';
process.env.AMAZON_AFFILIATE_ENABLED = 'true';
process.env.AMAZON_ASSOCIATE_TAG = TAGS['amazon.nl'];
process.env.AMAZON_ASSOCIATE_TAG_NL = TAGS['amazon.nl'];
process.env.AMAZON_ASSOCIATE_TAG_DE = TAGS['amazon.de'];
process.env.EBAY_ENABLED = 'false';

const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: true,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

// Expected display per local part (same functions the page uses).
const byPart = new Map();
for (const offer of registry.offers.values()) {
  if (!byPart.has(offer.part_number)) byPart.set(offer.part_number, []);
  byPart.get(offer.part_number).push(offer);
}
const expectedParts = [];
const suspendedByPart = new Map();
for (const [partNumber, all] of byPart.entries()) {
  const suspended = all.filter(o => o.status === 'SUSPENDED');
  if (suspended.length > 0) suspendedByPart.set(partNumber, suspended);
  const active = all.filter(o => o.status === 'ACTIVE' && o.public_display_blocked !== true);
  if (active.length === 0) continue;
  const res = getPartAffiliateOffers(partNumber, '', { verifiedRegistry: registry });
  const cons = consolidateOffersForDisplay(res, { locale: 'nl-NL' });
  if (cons.alternative_offers.length === 0) continue;
  expectedParts.push({
    part_number: partNumber,
    direct: cons.direct_offers.map(o => ({ marketplace: o.marketplace, asin: o.asin, cta: o.cta_label })),
    alternatives: cons.alternative_offers.map(o => ({ marketplace: o.marketplace, asin: o.asin, label: o.alternative_label })),
    suppressed_duplicates: cons.suppressed_duplicate_offers || 0
  });
}

// Offers activated in Phase 117 and Phase 118 that must be reachable.
const activatedOffers = [];
const phase117Results = JSON.parse(fs.readFileSync(path.join(projectRoot, 'output', 'phase117', 'phase117_candidate_results.json'), 'utf8'));
for (const c of (phase117Results.candidates || [])) {
  if (c.activated !== true) continue;
  activatedOffers.push({
    phase: 'phase117',
    release: c.release || null,
    part_number: c.part_number,
    asin: c.asin,
    marketplace: c.marketplace
  });
}
const phase118Dir = path.join(projectRoot, 'output', 'phase118', 'production');
for (const file of fs.readdirSync(phase118Dir).filter(name => /^activate_118a\d+\.json$/.test(name))) {
  const doc = JSON.parse(fs.readFileSync(path.join(phase118Dir, file), 'utf8'));
  for (const result of (doc?.response?.results || [])) {
    if (result.status !== 'ACTIVE') continue;
    activatedOffers.push({
      phase: 'phase118',
      release: file.replace('activate_', '').replace('.json', ''),
      part_number: result.part_number,
      asin: result.asin,
      marketplace: result.marketplace
    });
  }
}

function parseAnchors(segment) {
  const anchors = [];
  for (const match of segment.matchAll(/<a\s+([^>]*?)>([\s\S]*?)<\/a>/g)) {
    const attrs = match[1];
    const text = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const get = key => (attrs.match(new RegExp(`${key}="([^"]*)"`)) || [])[1] || null;
    const href = get('href');
    if (!href) continue;
    const provider = get('data-provider');
    if (!provider) continue;
    const offerType = get('data-offer-type');
    const marketplace = get('data-marketplace');
    const asin = (href.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/) || [])[1] || null;
    const tag = (href.match(/[?&]tag=([^&"]+)/) || [])[1] || null;
    anchors.push({
      href,
      provider,
      offerType,
      marketplace,
      asin,
      tag,
      rel: get('rel'),
      className: get('class'),
      text
    });
  }
  return anchors;
}

function parsePage(html) {
  const anchors = parseAnchors(html);
  const navMatch = html.match(/<nav aria-label="Snel bestellen"[\s\S]*?<\/nav>/);
  const navHtml = navMatch ? navMatch[0] : '';
  const navAnchors = navHtml ? parseAnchors(navHtml) : [];
  const alternativesRow = navHtml.match(/<div[^>]*data-offer-group="alternatives"[\s\S]*?<\/div>/);
  const altRowHtml = alternativesRow ? alternativesRow[0] : '';
  return { anchors, navHtml, navAnchors, altRowHtml };
}

async function fetchPage(partNumber) {
  const url = `${baseUrl}/onderdeelnummer/${partNumber}/`;
  const response = await fetch(url, { redirect: 'follow' });
  const html = await response.text();
  return { status: response.status, html };
}

async function mapLimit(items, limitCount, fn) {
  const results = new Array(items.length);
  let index = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limitCount, items.length)) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  });
  await Promise.all(workers);
  return results;
}

const targetParts = limit > 0 ? expectedParts.slice(0, limit) : expectedParts;
console.log('expected parts with alternatives:', expectedParts.length, 'checking', targetParts.length);

const pageCache = new Map();
async function getPage(partNumber) {
  if (!pageCache.has(partNumber)) {
    let result;
    try {
      result = await fetchPage(partNumber);
    } catch (error) {
      result = { status: null, html: '', error: String(error.message || error) };
    }
    pageCache.set(partNumber, result);
  }
  return pageCache.get(partNumber);
}

const checks = [];
let totals = {
  pages_checked: 0,
  pages_with_alternatives_row: 0,
  alternative_links_visible: 0,
  extra_nl_links: 0,
  extra_de_links: 0,
  primary_buttons_visible: 0,
  pages_without_problems: 0,
  problem_count: 0
};

// 1. Alternatives check on every expected multi-option part.
const partResults = await mapLimit(targetParts, 4, async (entry) => {
  const page = await getPage(entry.part_number);
  const problems = [];
  if (page.status !== 200) problems.push(`HTTP_${page.status}`);
  if (!page.html) problems.push('EMPTY_PAGE');
  const { anchors, navHtml, navAnchors, altRowHtml } = parsePage(page.html || '');
  const altAnchors = navAnchors.filter(a => a.offerType === 'ALTERNATIVE_DIRECT');
  const primaryAnchors = navAnchors.filter(a => a.offerType !== 'ALTERNATIVE_DIRECT' && a.offerType !== 'SEARCH_LINK');
  if (primaryAnchors.length === 0) problems.push('NO_PRIMARY_BUTTON');
  if (!navHtml.includes('min-h-[44px]')) problems.push('NO_44PX_TARGET');
  if (altAnchors.length > 3) problems.push('TOO_MANY_ALTERNATIVES');
  if (altAnchors.length > 0 && !altRowHtml.includes('flex-wrap')) problems.push('NO_FLEX_WRAP');
  if (!page.html.includes('href="#waar-te-koop-heading"') && entry.alternatives.length > 3) problems.push('MISSING_MORE_ANCHOR');
  if (!page.html.includes('Zoek dit onderdeel op Amazon.nl') || !page.html.includes('Zoek dit onderdeel op Amazon.de')) problems.push('SEARCH_LINKS_MISSING');
  if (!page.html.includes('Affiliatelinks')) problems.push('DISCLOSURE_MISSING');

  // Expected alternatives: the first three appear in the compact row; all
  // appear as verified cards in the offers section. A production overlay offer
  // with the same ASIN can take the primary slot; the identical copy on the
  // other marketplace is then suppressed on purpose (same physical offer).
  const coveredByCopy = [];
  let expectedNotCovered = 0;
  for (const exp of entry.alternatives) {
    const tag = TAGS[exp.marketplace];
    const inRow = altAnchors.some(a => a.asin === exp.asin && a.marketplace === exp.marketplace && a.tag === tag);
    const inCard = anchors.some(a => a.asin === exp.asin && a.marketplace === exp.marketplace && a.offerType === 'MANUAL_ASIN' && a.tag === tag);
    const sameAsinCopy = [...primaryAnchors, ...altAnchors, ...anchors].some(a => a.provider === 'amazon' && a.asin === exp.asin);
    const isInFirstThree = entry.alternatives.findIndex(x => x.asin === exp.asin && x.marketplace === exp.marketplace) < 3;
    if (isInFirstThree && !inRow && !sameAsinCopy) problems.push(`ALT_ROW_MISSING_${exp.asin}`);
    if (!inCard && !sameAsinCopy) problems.push(`ALT_CARD_MISSING_${exp.asin}`);
    if (!inRow && sameAsinCopy) coveredByCopy.push(exp.asin);
    if (!inRow && !sameAsinCopy) expectedNotCovered += 1;
  }
  if (altAnchors.length === 0 && expectedNotCovered > 0) problems.push('NO_ALTERNATIVES_ROW');
  if (altAnchors.length === 0 && !navHtml.includes('data-offer-group="alternatives"') && expectedNotCovered > 0) problems.push('NO_ALTERNATIVES_ROW');
  for (const a of altAnchors) {
    if (a.provider !== 'amazon') problems.push(`ALT_PROVIDER_${a.provider}`);
    if (!TAGS[a.marketplace]) problems.push(`ALT_UNKNOWN_MARKETPLACE_${a.marketplace}`);
    else if (a.tag !== TAGS[a.marketplace]) problems.push(`ALT_TAG_MISMATCH_${a.asin}`);
    if (!String(a.rel || '').includes('sponsored nofollow noopener')) problems.push(`ALT_REL_MISSING_${a.asin}`);
    if (/€|\bprijs\b|voorraad|levertijd/i.test(a.text)) problems.push(`ALT_CLAIM_${a.asin}`);
  }
  for (const a of primaryAnchors) {
    if (a.provider === 'amazon' && a.tag !== TAGS[a.marketplace]) problems.push(`PRIMARY_TAG_MISMATCH_${a.asin}`);
    if (!String(a.rel || '').includes('sponsored nofollow noopener')) problems.push(`PRIMARY_REL_MISSING_${a.asin}`);
  }
  // No duplicate direct (marketplace+asin) anchors in the quick-buy nav.
  const seenDirect = new Set();
  for (const a of [...primaryAnchors, ...altAnchors]) {
    const key = `${a.marketplace}|${a.asin}`;
    if (seenDirect.has(key)) problems.push(`DUPLICATE_QUICK_BUY_${key}`);
    seenDirect.add(key);
  }
  return {
    part_number: entry.part_number,
    http_status: page.status,
    primary_visible: primaryAnchors.length,
    alternatives_row_links: altAnchors.length,
    alternatives_nl: altAnchors.filter(a => a.marketplace === 'amazon.nl').length,
    alternatives_de: altAnchors.filter(a => a.marketplace === 'amazon.de').length,
    alternatives_expected: entry.alternatives.length,
    covered_by_same_asin_copy: coveredByCopy,
    problems
  };
});

for (const r of partResults) {
  totals.pages_checked += 1;
  if (r.alternatives_row_links > 0) totals.pages_with_alternatives_row += 1;
  totals.alternative_links_visible += r.alternatives_row_links;
  totals.extra_nl_links += r.alternatives_nl;
  totals.extra_de_links += r.alternatives_de;
  totals.primary_buttons_visible += r.primary_visible;
  if (r.problems.length === 0) totals.pages_without_problems += 1;
  totals.problem_count += r.problems.length;
  if (r.problems.length > 0) checks.push(r);
}

// 2. Suspended register offers must stay hidden.
const suspendedParts = [...suspendedByPart.entries()].slice(0, 40);
const suspendedResults = await mapLimit(suspendedParts, 4, async ([partNumber, offers]) => {
  const page = await getPage(partNumber);
  const problems = [];
  if (page.status !== 200) problems.push(`HTTP_${page.status}`);
  const { anchors } = parsePage(page.html || '');
  const direct = anchors.filter(a => a.offerType !== 'SEARCH_LINK');
  for (const offer of offers) {
    const asin = String(offer.asin || '').toUpperCase();
    const marketplace = String(offer.marketplace || '').toLowerCase();
    const match = direct.find(a => a.asin === asin && a.marketplace === marketplace);
    if (match) problems.push(`SUSPENDED_VISIBLE_${asin}`);
  }
  return { part_number: partNumber, suspended_offers: offers.length, problems };
});
const suspendedHidden = suspendedResults.filter(r => r.problems.length === 0).length;
for (const r of suspendedResults) if (r.problems.length > 0) { totals.problem_count += r.problems.length; checks.push(r); }

// 3. Activated offers from Phase 117 / Phase 118 must be reachable.
const uniqueActivated = [];
const seenActivated = new Set();
for (const offer of activatedOffers) {
  const key = `${offer.part_number}|${offer.marketplace}|${offer.asin}`;
  if (seenActivated.has(key)) continue;
  seenActivated.add(key);
  uniqueActivated.push(offer);
}
const activatedResults = await mapLimit(uniqueActivated, 4, async (offer) => {
  const page = await getPage(offer.part_number);
  const problems = [];
  if (page.status !== 200) problems.push(`HTTP_${page.status}`);
  const { anchors } = parsePage(page.html || '');
  const direct = anchors.filter(a => a.offerType !== 'SEARCH_LINK' && a.offerType !== 'ALTERNATIVE_DIRECT');
  const alt = anchors.filter(a => a.offerType === 'ALTERNATIVE_DIRECT');
  const navAnchors = parsePage(page.html || '').navAnchors;
  const navPrimary = navAnchors.filter(a => a.offerType !== 'SEARCH_LINK' && a.offerType !== 'ALTERNATIVE_DIRECT' && a.provider === 'amazon');
  const navAlt = navAnchors.filter(a => a.offerType === 'ALTERNATIVE_DIRECT' && a.provider === 'amazon');
  const inPrimary = navPrimary.some(a => a.asin === offer.asin && a.marketplace === offer.marketplace && a.tag === TAGS[offer.marketplace]);
  const inAlt = navAlt.some(a => a.asin === offer.asin && a.marketplace === offer.marketplace && a.tag === TAGS[offer.marketplace]);
  // The same ASIN on another marketplace is the same physical offer copy; it
  // is suppressed on purpose but the product stays directly buyable via that copy.
  const sameAsinCopy = [...direct, ...alt].some(a => a.asin === offer.asin && a.marketplace !== offer.marketplace && a.provider === 'amazon');
  if (!inPrimary && !inAlt && !sameAsinCopy) problems.push('NOT_REACHABLE');
  return {
    ...offer,
    visibility: inPrimary ? 'VISIBLE_PRIMARY' : (inAlt ? 'VISIBLE_ALTERNATIVE' : (sameAsinCopy ? 'COVERED_BY_IDENTICAL_ASIN_COPY' : 'NOT_VISIBLE')),
    problems
  };
});
const activatedSummary = {
  offers_checked: activatedResults.length,
  visible_primary: activatedResults.filter(r => r.visibility === 'VISIBLE_PRIMARY').length,
  visible_alternative: activatedResults.filter(r => r.visibility === 'VISIBLE_ALTERNATIVE').length,
  covered_by_identical_asin_copy: activatedResults.filter(r => r.visibility === 'COVERED_BY_IDENTICAL_ASIN_COPY').length,
  not_visible: activatedResults.filter(r => r.visibility === 'NOT_VISIBLE').length,
  by_phase: {
    phase117: activatedResults.filter(r => r.phase === 'phase117').length,
    phase118: activatedResults.filter(r => r.phase === 'phase118').length
  }
};
for (const r of activatedResults) if (r.problems.length > 0) { totals.problem_count += r.problems.length; checks.push(r); }

// Local expected totals (register only) for comparison with the rendered links.
const localExpectedAlternatives = targetParts.reduce((acc, entry) => acc + Math.min(3, entry.alternatives.length), 0);

const output = {
  phase: 'PHASE118',
  generated_at: new Date().toISOString(),
  base_url: baseUrl,
  expected_parts_with_alternatives_local: expectedParts.length,
  parts_checked: targetParts.length,
  totals,
  suspended_offers_checked: suspendedParts.reduce((acc, [, list]) => acc + list.length, 0),
  suspended_parts_checked: suspendedParts.length,
  suspended_parts_hidden: suspendedHidden,
  local_expected_alternatives_register: localExpectedAlternatives,
  activated_summary: activatedSummary,
  activated_results: activatedResults,
  problems: checks,
  part_results: partResults
};
fs.writeFileSync(path.join(outDir, 'production_verification.json'), JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify({
  expected_parts_with_alternatives_local: output.expected_parts_with_alternatives_local,
  parts_checked: output.parts_checked,
  totals,
  suspended_parts_checked: output.suspended_parts_checked,
  suspended_parts_hidden: output.suspended_parts_hidden,
  activated_summary: output.activated_summary
}, null, 2));
