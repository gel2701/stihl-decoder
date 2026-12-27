#!/usr/bin/env node
/**
 * Wave 10U — First Buy Coverage Acceleration.
 *
 * Reads the newest production buyable snapshot, the full product-check
 * evidence archive and the dated search-result capture archive, re-evaluates
 * every candidate through the existing central `evaluateAmazonCandidate()`
 * (no matching-policy change), explains the Wave 10T FIRST_DE_BUY label
 * mismatch, and writes bounded max-15 owner releases for a manually reviewed
 * set of zero-buy, first-DE and priority offers. Also writes an eBay
 * workstock handover without changing the autonomous daily run or quotas.
 *
 * Read-only by default. Pass --write-releases to write the owner release
 * documents and output/wave10u/** files.
 *
 * Usage:
 *   node scripts/wave10u_first_buy_coverage.mjs
 *   node scripts/wave10u_first_buy_coverage.mjs --write-releases
 *   node scripts/wave10u_first_buy_coverage.mjs --snapshot=output/wave10u/prod/buyable_before.json --write-releases
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { titleMentionsPart, physicalProductTypeNamed } from '../src/affiliate/AmazonMatchingPolicy.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';

export const PHASE = 'WAVE10U';
export const MAX_PER_RELEASE = 15;
export const RELEASE_PREFIX = 'wave10u';
export const APPROVAL_PREFIX = 'WAVE10U-OWNER-RELEASE-2026-12-27';
export const LOCAL_DELIVERY_POLICY_VERSION = 'WAVE10T-LOCAL-MARKETPLACE-FIRST-2026-12-27';

export const COMMERCIAL_CATEGORIES = {
  FIRST_BUY_LINK: { priority: 1, label: 'FIRST_DIRECT_BUY_LINK_FOR_PART' },
  FIRST_DE_BUY: { priority: 2, label: 'FIRST_GERMAN_BUY_OPPORTUNITY' },
  FIRST_NL_BUY: { priority: 3, label: 'FIRST_DUTCH_BUY_OPPORTUNITY' },
  FIRST_AMAZON_LINK: { priority: 4, label: 'FIRST_AMAZON_BUY_LINK' },
  PRIORITY_PART: { priority: 5, label: 'MAINTENANCE_OR_GSC_PRIORITY_PART' },
  EXTRA_OFFER: { priority: 6, label: 'EXTRA_CORRECT_OFFER' }
};

// Proven product conflicts stay blocked (same set as Wave 10R/10S/10T).
export const CONFLICT_PARTS = new Map([
  ['49505100301', 'Listing names Nilfisk RE-series machines instead of STIHL; proven conflict (Wave 10R)']
]);

export const CONFLICT_ASINS = new Map([
  ['41440300400|B075GHJH5J', 'Listing is a Bohrcraft DIN 371 M4 tap drill bit with coincident number; catalog part 41440300400 is a crankshaft'],
  ['00006421206|B0GJTSM5CF', 'Listing states .404 8T rim sprocket; catalog part 00006421206 is .404 7T'],
  ['11216402001|B0BLGVNQPQ', 'Listing states 7T clutch drum; catalog part 11216402001 is .325 8T'],
  ['12066421301|B0HRJ8B959', 'Listing states 3/8 6T sprocket; catalog part 12066421301 is 3/8 Picco 7T']
]);

/**
 * Manually reviewed, high-confidence candidates from the dated search-result
 * capture archive. Every row is re-evaluated through the central engine at
 * run time and at server apply time; rows that are not READY are skipped.
 * Ambiguous kits, multipacks, cross-type matches and wrong-dimension seals
 * from the wider capture inventory are intentionally NOT in this list.
 */
export const REVIEWED_SELECTION = Object.freeze([
  // 1. Zero-buy part: handlebar 1144 790 1702 explicitly replaces 1144 790 1700.
  { part_number: '11447901700', marketplace: 'amazon.de', asin: 'B0DHZGQR9H', category: 'FIRST_BUY_LINK', note: 'Handlebar listing states 1144 790 1702 replaces 1144 790 1700; exact title capture' },
  { part_number: '11447901700', marketplace: 'amazon.de', asin: 'B0DSVPNSC4', category: 'FIRST_BUY_LINK', note: 'AUTOKAY handlebar listing names 1144 790 1700 as replaced part; exact title capture' },

  // 2. First German buyable opportunity for NL-only parts.
  { part_number: '11447901702', marketplace: 'amazon.de', asin: 'B0DHZGQR9H', category: 'FIRST_DE_BUY', note: 'Handlebar 1144 790 1702 listing; exact part number in title' },
  { part_number: '11447901702', marketplace: 'amazon.de', asin: 'B0DSVPNSC4', category: 'FIRST_DE_BUY', note: 'Handlebar 1144 790 1702 listing; exact part number in title' },
  { part_number: '11447922901', marketplace: 'amazon.de', asin: 'B0HK8TMWDY', category: 'FIRST_DE_BUY', note: 'Vibration isolator / AV mount for MS661; single unit' },
  { part_number: '11447922901', marketplace: 'amazon.de', asin: 'B0HSCS7VWF', category: 'FIRST_DE_BUY', note: 'Spring buffer mount / AV mount for MS661; single unit' },
  { part_number: '11441412300', marketplace: 'amazon.de', asin: 'B0H2DJSD55', category: 'FIRST_DE_BUY', note: 'Filter cover twist-lock knob 1144 141 2300; single piece' },
  { part_number: '11293500806', marketplace: 'amazon.de', asin: 'B0G3HW3GHW', category: 'FIRST_DE_BUY', note: 'Fuel tank housing for MS200T; replaces 1129 350 0853 and 1129 350 0806' },
  { part_number: '11293500806', marketplace: 'amazon.de', asin: 'B0GXC3CF9B', category: 'FIRST_DE_BUY', note: 'Fuel tank housing for MS200T; replaces 1129 350 0853 and 1129 350 0806' },
  { part_number: '41441950402', marketplace: 'amazon.de', asin: 'B0HLW22P56', category: 'FIRST_DE_BUY', note: 'Starter rope rotor, explicitly 1 pc, exact part number' },
  { part_number: '42240071012', marketplace: 'amazon.de', asin: 'B0H2YXC69D', category: 'FIRST_DE_BUY', note: 'Official set of gaskets 4224 007 1012; product type is a catalogue set' },
  { part_number: '11071911201', marketplace: 'amazon.de', asin: 'B0BKQ66FMJ', category: 'FIRST_DE_BUY', note: 'GSC priority part; piston-stop crankshaft locking tool 1107 191 1201, 14 mm thread' },
  { part_number: '11181200601', marketplace: 'amazon.de', asin: 'B0G1RQ1ZZB', category: 'FIRST_DE_BUY', note: 'Carburettor WT-16 for 028 series; exact part number only' },
  { part_number: '11231602001', marketplace: 'amazon.de', asin: 'B0GGGY4X99', category: 'FIRST_DE_BUY', note: 'Clutch for MS211-MS251; title names 1123 160 2001 only' },
  { part_number: '41197109012', marketplace: 'amazon.de', asin: 'B0DBKKTR3T', category: 'FIRST_DE_BUY', note: 'Padded trimmer/brushcutter harness; catalogue harness part' },
  { part_number: '41801200617', marketplace: 'amazon.de', asin: 'B0HJ99PL88', category: 'FIRST_DE_BUY', note: 'Carburettor 4180 120 0617 for FS131; title names target part only' },
  { part_number: '11231200602', marketplace: 'amazon.de', asin: 'B0FC41FQ88', category: 'FIRST_DE_BUY', note: 'Carburettor for MS230C-BE/MS250C-BE; explicit OEM/ ZAMA cross-reference in title' },
  { part_number: '40027133003', marketplace: 'amazon.de', asin: 'B0C9R4XXDV', category: 'FIRST_DE_BUY', note: 'Spool insert with nylon line for AutoCut C25-2; exact part number in title' },

  // 3. First Amazon link or priority maintenance part.
  { part_number: '11457901024', marketplace: 'amazon.de', asin: 'B0GS3M4S2V', category: 'FIRST_AMAZON_LINK', note: 'Handle housing for 1145 790 1024; exact part number only' },
  { part_number: '59108904500', marketplace: 'amazon.de', asin: 'B0HT7JXJ2H', category: 'FIRST_AMAZON_LINK', note: 'Flywheel puller 5910 890 4500 for MS201T; tool product' },
  { part_number: '11447908100', marketplace: 'amazon.de', asin: 'B0HSFKGZMX', category: 'FIRST_AMAZON_LINK', note: 'Spring retainer for MS661C, OEM 1144 790 8100; exact part number only' },
  { part_number: '11283500850', marketplace: 'amazon.de', asin: 'B0GH69VWL5', category: 'FIRST_AMAZON_LINK', note: 'Fuel tank / rear handle housing for MS440; replaces 1128 350 0850 and 1128 350 0833' },
  { part_number: '42411404404', marketplace: 'amazon.de', asin: 'B0HLBCD3W6', category: 'PRIORITY_PART', note: 'Maintenance air filter HD2 for BG86/SH86; replaces 4241 140 4404 only' },
  { part_number: '42031410301', marketplace: 'amazon.nl', asin: 'B001OK8S86', category: 'PRIORITY_PART', note: 'Maintenance air filter; Stens 102-414 replaces 4203 141 0301 only' },
  { part_number: '41801410300', marketplace: 'amazon.de', asin: 'B0FMT93XKL', category: 'PRIORITY_PART', note: 'Maintenance air filter; replaces 4180 141 0300 only' },
  { part_number: '11421404402', marketplace: 'amazon.de', asin: 'B0FBTX9W5R', category: 'PRIORITY_PART', note: 'Maintenance air filter for MS462; exact part number 1142 140 4402' },
  { part_number: '11351201600', marketplace: 'amazon.de', asin: 'B09ZTZXBCG', category: 'PRIORITY_PART', note: 'Maintenance fleece air filter; replaces 1135 120 1600 and 1135 120 1601' },
  { part_number: '11351201601', marketplace: 'amazon.de', asin: 'B0CBKP9WS4', category: 'PRIORITY_PART', note: 'Maintenance air filter; replaces 1135 120 1600 and 1135 120 1601' },
  { part_number: '41161201602', marketplace: 'amazon.de', asin: 'B0B9ZPBG4R', category: 'PRIORITY_PART', note: 'Maintenance air filter for FS360-FS550; replaces 4116 120 1602 only' },
  { part_number: '11271201620', marketplace: 'amazon.de', asin: 'B0B9T2MZDP', category: 'PRIORITY_PART', note: 'Maintenance air filter for MS290/310/390; replaces 1127 120 1620 only' },
  { part_number: '42231410300', marketplace: 'amazon.de', asin: 'B002TW7XN4', category: 'PRIORITY_PART', note: 'Maintenance air filter for TS400; exact part number 4223 141 0300' },
  { part_number: '40027102169', marketplace: 'amazon.de', asin: 'B0H93NW12J', category: 'PRIORITY_PART', note: 'Maintenance AutoCut C26-2 trimmer head 4002 710 2169; exact part number' },
  { part_number: '40028202302', marketplace: 'amazon.de', asin: 'B0FM3PGZMM', category: 'PRIORITY_PART', note: 'Maintenance AutoCut 27-2 trimmer head 4002 820 2302; exact part number' }
]);

// Safety gate used only for the Wave 10U review selection (not a policy change).
export const MULTIPACK_RE = /\b(?:\d+\s*(?:er[- ]?pack|pack|pk|st[uü]ck|stks|stuks|pcs|pieces|tlg|teilig)|(?:2|3|4|5|6|7|8|9|10)\s*x\s+(?:\d|[a-zäöü])|(?:2|3|4|5|6|7|8|9|10)\s*x\b|paar|pair|set\s+of|pack\s+of|2\s*set\b|2-teilig|zweiteilig|zweiteiliges)\b/i;
export const KIT_WORD_RE = /\b(?:kit|set|satz|pakket|bundle|dichtungssatz|öldichtungssatz|oeldichtungssatz|reparatursatz|dichtsatz|kolbenringsatz|kolbenring|zuigerveer|montageblöcke|drosselklappen|stangen-set|schrauben\s*kit|schrauben\s*set|schraubenset|tuningkit|filterset)\b/i;
const CATALOG_KIT_RE = /\b(?:kit|set|satz|gaskets|dichtsatz|multipack)\b/i;

export function normalizePart(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

export function candidateKey(candidate = {}) {
  const part = normalizePart(candidate.part_number || candidate.part);
  const marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  const asin = String(candidate.asin || '').trim().toUpperCase();
  return `${part}|${marketplace}|${asin}`;
}

export function categoryPriority(category) {
  return COMMERCIAL_CATEGORIES[category]?.priority ?? 99;
}

export function categoryLabel(category) {
  return COMMERCIAL_CATEGORIES[category]?.label ?? 'EXTRA_CORRECT_OFFER';
}

export function exclusionForCandidate(candidate = {}, priorReleaseKeys = new Set()) {
  const part = normalizePart(candidate.part_number || candidate.part);
  if (CONFLICT_PARTS.has(part)) return { blocked: true, reason: `PROVEN_CONFLICT:${CONFLICT_PARTS.get(part)}` };
  const asin = String(candidate.asin || '').trim().toUpperCase();
  if (CONFLICT_ASINS.has(`${part}|${asin}`)) {
    return { blocked: true, reason: `PROVEN_CONFLICT:${CONFLICT_ASINS.get(`${part}|${asin}`)}` };
  }
  if (priorReleaseKeys.has(candidateKey(candidate))) {
    return { blocked: true, reason: 'ALREADY_IN_PRIOR_OWNER_RELEASE' };
  }
  return { blocked: false, reason: null };
}

export function safetyFlagsForRow(row = {}, catalogName = '') {
  const title = String(row.product_title || row.title || '');
  const flags = [];
  if (MULTIPACK_RE.test(title)) flags.push('MULTIPACK_OR_QUANTITY');
  if (KIT_WORD_RE.test(title) && !CATALOG_KIT_RE.test(String(catalogName || ''))) flags.push('KIT_OR_SET_WORD');
  if (/\[NO LONGER AVAILABLE\]/i.test(String(catalogName || ''))) flags.push('CATALOG_DISCONTINUED_TAG');
  return flags;
}

export function partStateFromSnapshot(snapshot = {}, partNumber = '') {
  const part = normalizePart(partNumber);
  const buyable = new Set((snapshot.buyable_part_numbers || []).map(normalizePart));
  const marketplaces = (snapshot.marketplace_by_part || {})[part] || [];
  const deliveryMarkets = ((snapshot.delivery_markets_by_part || {})[part] || []).map(value => String(value).toLowerCase());
  return {
    buyable: buyable.has(part),
    marketplaces: Array.isArray(marketplaces) ? marketplaces.map(String) : [],
    deliveryMarkets
  };
}

/**
 * Category based on the fresh snapshot + actual candidate marketplace, so a
 * label never claims a first German link for an amazon.nl offer (Wave 10U §4).
 */
export function categorizeCandidate(candidate = {}, partState = {}, flags = {}) {
  const marketplace = String(candidate.marketplace || '').toLowerCase();
  const delivery = (partState.deliveryMarkets || []).map(value => String(value).toLowerCase());
  const markets = (partState.marketplaces || []).map(String);
  if (!partState.buyable) return 'FIRST_BUY_LINK';
  if (marketplace === 'amazon.de' && !delivery.includes('de')) return 'FIRST_DE_BUY';
  if (marketplace === 'amazon.nl' && !delivery.includes('nl')) return 'FIRST_NL_BUY';
  if (!markets.some(m => m.startsWith('amazon.'))) return 'FIRST_AMAZON_LINK';
  if (flags.priorityPart === true) return 'PRIORITY_PART';
  return 'EXTRA_OFFER';
}

export function classifyArchiveNeed(candidate = {}, partState = {}) {
  const marketplace = String(candidate.marketplace || '').toLowerCase();
  const delivery = (partState.deliveryMarkets || []).map(value => String(value).toLowerCase());
  if (!partState.buyable) return 'ZERO_BUY';
  if (marketplace === 'amazon.de' && !delivery.includes('de')) {
    return delivery.includes('nl') ? 'NL_ONLY_NEEDS_DE' : (delivery.length ? 'NEEDS_DE' : 'ZERO_BUY');
  }
  if (marketplace === 'amazon.nl' && !delivery.includes('nl')) {
    return delivery.includes('de') ? 'DE_ONLY_NEEDS_NL' : (delivery.length ? 'NEEDS_NL' : 'ZERO_BUY');
  }
  return marketplace === 'amazon.nl' ? 'NL_ALREADY_HAS_NL' : 'DE_ALREADY_HAS_DE';
}

export function readPriorReleaseKeys(rootDir = projectRoot) {
  const keys = new Set();
  const perRelease = [];
  let files = 0;
  const dir = path.join(rootDir, 'data', 'affiliate');
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/^amazon_owner_release_.*\.json$/.test(name)) continue;
    // Wave 10U's own generated releases are output, not prior stock.
    if (/^amazon_owner_release_wave10u\d+\.json$/.test(name)) continue;
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      const candidates = Array.isArray(doc.candidates) ? doc.candidates : [];
      for (const item of candidates) {
        const key = candidateKey(item);
        if (key.split('|')[0].length === 11) keys.add(key);
      }
      perRelease.push({ file: `data/affiliate/${name}`, candidates: candidates.length });
      files += 1;
    } catch { /* ignore unreadable release document */ }
  }
  return { keys, files, perRelease };
}

export function readPrioritySets(rootDir = projectRoot) {
  const maintenance = new Set();
  const gsc = new Set();
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/maintenance_commerce.json'), 'utf8'));
    for (const model of Object.values(doc.models || {})) {
      for (const item of model.items || []) for (const part of item.parts || []) {
        const normalized = normalizePart(part?.part_number);
        if (normalized.length === 11) maintenance.add(normalized);
      }
    }
  } catch { /* optional */ }
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(rootDir, 'output/phase112_wave6/GSC_COMMERCIAL_WORKQUEUE.json'), 'utf8'));
    for (const row of (doc.priority_zero_link_top500 || [])) {
      const normalized = normalizePart(row?.part_number || row?.part);
      if (normalized.length === 11) gsc.add(normalized);
    }
  } catch { /* optional */ }
  return { maintenance, gsc };
}

/**
 * Scan the dated Amazon search-result captures in output/phase* directories.
 * Only rows with a real date, an ASIN, the exact target part number in the
 * title and a named physical product type are kept. For the same
 * part|marketplace|asin the newest capture wins.
 */
export function scanSearchHitArchive(rootDir = projectRoot, options = {}) {
  const outDir = path.join(rootDir, 'output');
  const phases = fs.readdirSync(outDir).filter(name => /^phase/.test(name)).sort();
  const hits = new Map();
  let files = 0;
  let rawGroups = 0;
  for (const phase of phases) {
    for (const suffix of ['nl', 'de']) {
      const file = path.join(outDir, phase, `search_hits_amazon_${suffix}.json`);
      if (!fs.existsSync(file)) continue;
      let doc;
      try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      files += 1;
      const marketplace = suffix === 'nl' ? 'amazon.nl' : 'amazon.de';
      const groups = Array.isArray(doc) ? doc : Object.values(doc || {});
      for (const group of groups) {
        if (!group || typeof group !== 'object') continue;
        const part = normalizePart(group.part || group.part_number);
        const checkedAt = group.checked_at || group.observed_at || null;
        if (part.length !== 11 || !Number.isFinite(Date.parse(checkedAt || '')) || !Array.isArray(group.hits)) continue;
        rawGroups += 1;
        for (const hit of group.hits) {
          const asin = String(hit?.asin || '').trim().toUpperCase();
          const title = String(hit?.title || '');
          if (!/^[A-Z0-9]{10}$/.test(asin) || !title) continue;
          if (!titleMentionsPart(title, part)) continue;
          if (!physicalProductTypeNamed(title)) continue;
          const key = `${part}|${marketplace}|${asin}`;
          const existing = hits.get(key);
          if (existing && Date.parse(existing.checked_at) >= Date.parse(checkedAt)) continue;
          hits.set(key, {
            part,
            marketplace,
            asin,
            title,
            checked_at: checkedAt,
            sponsored: hit.sponsored === true,
            matched_query: hit.matched_query || group.query || null,
            phase,
            archive_path: `output/${phase}/search_hits_amazon_${suffix}.json`
          });
        }
      }
    }
  }
  return { files, rawGroups, hits: [...hits.values()] };
}

export function buildEngineEnv(source = process.env) {
  return {
    AMAZON_ASSOCIATE_TAG_NL: source.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: source.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
    AMAZON_DIRECT_ASIN_ENABLED: source.AMAZON_DIRECT_ASIN_ENABLED || 'true'
  };
}

export function loadLocalRegistry(rootDir = projectRoot) {
  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: true,
    registryPath: path.join(rootDir, 'data/affiliate/verified_amazon_registry.json')
  });
  try { registry.loadFromFile(); } catch { /* fail closed: dedupe still uses prior release keys */ }
  return registry;
}

export function candidateFromSearchHit(row = {}) {
  return {
    part_number: row.part,
    asin: row.asin,
    marketplace: row.marketplace,
    product_title: row.title,
    brand: '',
    checked_at: row.checked_at,
    listing_observed_at: row.checked_at,
    source: 'ARCHIVE_SEARCH_HIT_CAPTURE',
    archive_path: row.archive_path,
    listing_part_number_source: 'TITLE'
  };
}

export function buildReleaseCandidate(row = {}, reviewed = {}) {
  const candidate = { ...(row.candidate || candidateFromSearchHit(row)) };
  candidate.part_number = normalizePart(candidate.part_number || row.part);
  candidate.asin = String(candidate.asin || row.asin || '').trim().toUpperCase();
  candidate.marketplace = String(candidate.marketplace || row.marketplace || '').trim().toLowerCase();
  candidate.canonical_part_number = candidate.canonical_part_number || candidate.part_number;
  candidate.searched_part_number = candidate.searched_part_number || candidate.part_number;
  candidate.listing_observed_at = candidate.listing_observed_at || candidate.checked_at || null;
  candidate.evidence_route_expected = candidate.evidence_route_expected || 'AMAZON_LISTING_COMPATIBLE';
  const category = reviewed.category || row.category || 'EXTRA_OFFER';
  candidate.priority = categoryPriority(category);
  candidate.priority_label = categoryLabel(category);
  candidate.wave10u_category = category;
  candidate.wave10u_review_note = reviewed.note || row.review_note || null;
  candidate.release_note = `${category}${row.part_name ? ` — ${row.part_name}` : ''}${candidate.listing_part_number_source ? ` (part number in ${candidate.listing_part_number_source.toLowerCase()})` : ''}`;
  return candidate;
}

export function buildReleases(selectedRows = [], options = {}) {
  const maxPerRelease = Math.min(Number(options.maxPerRelease) || MAX_PER_RELEASE, MAX_PER_RELEASE);
  const prefix = options.releasePrefix || RELEASE_PREFIX;
  const approvalPrefix = options.approvalPrefix || APPROVAL_PREFIX;
  const releasedAt = options.releasedAt || new Date().toISOString();
  const sorted = [...selectedRows].sort((a, b) => {
    const byCategory = categoryPriority(a.category) - categoryPriority(b.category);
    if (byCategory !== 0) return byCategory;
    return String(a.part_number).localeCompare(String(b.part_number)) || String(a.asin).localeCompare(String(b.asin));
  });
  const releases = [];
  for (let offset = 0; offset < sorted.length; offset += maxPerRelease) {
    const index = releases.length + 1;
    const batch = sorted.slice(offset, offset + maxPerRelease);
    const candidates = batch.map(row => buildReleaseCandidate(row, row.reviewed || row));
    releases.push({
      schema_version: '1.0.0',
      phase: PHASE,
      approval_id: `${approvalPrefix}-R${index}`,
      release_name: `${prefix}${index}`,
      released_by: 'Wave 10U — First Buy Coverage Acceleration',
      released_at: releasedAt,
      instruction: 'Bounded owner release of max 15 manually reviewed candidates from dated archived Amazon listing captures. Every candidate is re-evaluated by the central evaluateAmazonCandidate() and runReleasedActivation() at apply time; no matching-policy change, no conflict activation, no existing ACTIVE offer removal.',
      policy: 'AMAZON_LOCAL_DELIVERY_FIRST_LOCAL_MARKETPLACE_DEFAULT',
      delivery_policy_version: LOCAL_DELIVERY_POLICY_VERSION,
      evidence_rules_version: 'PHASE116-2026-12-14',
      matching_policy_version: 'WAVE10R-PRACTICAL-MATCHING-V2',
      max_candidates: maxPerRelease,
      selection_summary: {
        candidates: candidates.length,
        categories: candidates.reduce((acc, candidate) => {
          const key = candidate.wave10u_category || 'UNKNOWN';
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {})
      },
      candidates
    });
  }
  return releases;
}

export function explainWave10T(rootDir = projectRoot) {
  const dir = path.join(rootDir, 'data/affiliate');
  const firstDeParts = new Map();
  let releaseFiles = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/^amazon_owner_release_wave10t\d+\.json$/.test(name)) continue;
    releaseFiles += 1;
    const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    for (const c of doc.candidates || []) {
      if (c.wave10t_category !== 'FIRST_DE_BUY') continue;
      const part = normalizePart(c.part_number);
      if (!firstDeParts.has(part)) firstDeParts.set(part, { rows: [], marketplaces: new Set() });
      firstDeParts.get(part).rows.push(c);
      firstDeParts.get(part).marketplaces.add(String(c.marketplace || ''));
    }
  }
  const read = file => JSON.parse(fs.readFileSync(path.join(rootDir, file), 'utf8'));
  const stale = read('output/wave10t/prod/buyable_now.json');
  const before = read('output/wave10t/prod/buyable_before_apply.json');
  const after = read('output/wave10t/prod/buyable_after.json');
  const delStale = stale.delivery_markets_by_part || {};
  const delBefore = before.delivery_markets_by_part || {};
  const delAfter = after.delivery_markets_by_part || {};
  let staleWithoutDe = 0;
  let staleWithDe = 0;
  let preWithDe = 0;
  let preNlOnly = 0;
  const nlOnlyParts = [];
  for (const [part, info] of firstDeParts.entries()) {
    const ds = (delStale[part] || []).map(v => String(v).toLowerCase());
    const db = (delBefore[part] || []).map(v => String(v).toLowerCase());
    if (ds.includes('de')) staleWithDe += 1; else staleWithoutDe += 1;
    if (db.includes('de')) preWithDe += 1;
    else {
      preNlOnly += 1;
      nlOnlyParts.push({ part, marketplaces: [...info.marketplaces], rows: info.rows.length });
    }
  }
  const nlOnlyWithAmazonDeRow = nlOnlyParts.filter(p => p.marketplaces.includes('amazon.de'));
  const nlOnlyWithOnlyAmazonNl = nlOnlyParts.filter(p => p.marketplaces.length === 1 && p.marketplaces[0] === 'amazon.nl');
  const gainedDe = nlOnlyParts.filter(p => (delAfter[p.part] || []).map(v => String(v).toLowerCase()).includes('de'));
  return {
    release_files: releaseFiles,
    labeled_first_de_parts: firstDeParts.size,
    labeled_first_de_rows: [...firstDeParts.values()].reduce((sum, v) => sum + v.rows.length, 0),
    stale_snapshot: {
      generated_at: stale.generatedAt || null,
      label_parts_without_de: staleWithoutDe,
      label_parts_with_de: staleWithDe,
      unique_parts: stale.unique_parts_count,
      nl_parts: stale.nl_unique_parts_count,
      de_parts: stale.de_unique_parts_count
    },
    real_pre_apply_snapshot: {
      generated_at: before.generatedAt || null,
      unique_parts: before.unique_parts_count,
      nl_parts: before.nl_unique_parts_count,
      de_parts: before.de_unique_parts_count,
      label_parts_already_de: preWithDe,
      label_parts_still_nl_only: preNlOnly
    },
    still_nl_only_breakdown: {
      only_amazon_nl_rows: nlOnlyWithOnlyAmazonNl.length,
      with_amazon_de_row: nlOnlyWithAmazonDeRow.length,
      amazon_de_row_parts: nlOnlyWithAmazonDeRow.map(p => p.part).sort()
    },
    gained_de_parts: gainedDe.map(p => p.part).sort(),
    gained_de_count: gainedDe.length,
    after_apply: {
      generated_at: after.generatedAt || null,
      unique_parts: after.unique_parts_count,
      nl_parts: after.nl_unique_parts_count,
      de_parts: after.de_unique_parts_count
    },
    explanation: 'Wave 10T labelled FIRST_DE_BUY from the 12:25Z snapshot. In the real 13:11Z pre-apply snapshot, 82 of the 123 parts already had German delivery. Of the 41 truly NL-only parts, 36 had only amazon.nl rows (which do not add German delivery), and the 5 parts with an amazon.de row gained DE after apply. Category flags must use the fresh snapshot and the candidate marketplace effect.'
  };
}

export function buildEbayCoordination(rootDir, snapshot, catalogParts, reviewedRows) {
  const buyable = new Set((snapshot.buyable_part_numbers || []).map(normalizePart));
  const zeroBuy = catalogParts.map(p => normalizePart(p.part_number)).filter(p => p.length === 11 && !buyable.has(p)).sort();
  const read = (rel, fallback = null) => {
    try { return JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8')); } catch { return fallback; }
  };
  const queues = read('output/dual-market/COMMERCIAL_SEARCH_QUEUES.json', {});
  const exposed = (queues.queues?.NO_BUY_LINK || []).map(row => normalizePart(row?.part_number || row?.part)).filter(Boolean);
  const exposedStale = [...new Set(exposed.filter(p => buyable.has(p)))].sort();
  const needs = read('data/affiliate/needs_evidence_candidates.json', {});
  const needsItems = Object.values(needs.items || {});
  const openNowBuyable = [...new Set(needsItems
    .filter(item => item?.recovery?.status === 'OPEN')
    .map(item => normalizePart(item.part_number))
    .filter(p => p.length === 11 && buyable.has(p)))].sort();
  const reviewedNewlyBuyable = [...new Set(reviewedRows
    .filter(r => !buyable.has(normalizePart(r.part_number)))
    .map(r => normalizePart(r.part_number)))].sort();
  const reviewedNewDe = [...new Set(reviewedRows
    .filter(r => r.marketplace === 'amazon.de' && !((snapshot.delivery_markets_by_part || {})[normalizePart(r.part_number)] || []).map(String).map(s => s.toLowerCase()).includes('de'))
    .map(r => normalizePart(r.part_number)))].sort();
  const reviewedNewNl = [...new Set(reviewedRows
    .filter(r => r.marketplace === 'amazon.nl' && !((snapshot.delivery_markets_by_part || {})[normalizePart(r.part_number)] || []).map(String).map(s => s.toLowerCase()).includes('nl'))
    .map(r => normalizePart(r.part_number)))].sort();
  const reviewedNewAmazon = [...new Set(reviewedRows
    .filter(r => !((snapshot.marketplace_by_part || {})[normalizePart(r.part_number)] || []).some(m => String(m).startsWith('amazon.')))
    .map(r => normalizePart(r.part_number)))].sort();
  return {
    schema_version: 'wave10u-ebay-workstock-coordination-v1',
    generated_at: new Date().toISOString(),
    snapshot_generated_at: snapshot.generatedAt || null,
    autonomous_daily_run_changed: false,
    quota_terms_unchanged: {
      daily_limit: 5000,
      safety_reserve: 400,
      dispatch_budget: 1400,
      batch_size: 1400,
      source: ['src/affiliate/WorkflowCoordinator.js', 'src/affiliate/EbayDispatchWatchdog.js']
    },
    buyable_parts: buyable.size,
    zero_buy_parts: zeroBuy.length,
    stale_dual_market_queue: {
      generated_at: queues.generated_at || null,
      reported_no_buy_link_total: queues.queue_totals?.NO_BUY_LINK ?? null,
      reported_skipped_recently_covered: queues.skipped_recently_covered?.NO_BUY_LINK ?? null,
      exposed_no_buy_rows: exposed.length,
      exposed_rows_now_buyable: exposedStale.length,
      exposed_now_buyable_parts: exposedStale
    },
    ebay_needs_evidence_ledger: {
      item_count: needsItems.length,
      open_items: needsItems.filter(i => i?.recovery?.status === 'OPEN').length,
      recovered_items: needsItems.filter(i => i?.recovery?.status === 'RECOVERED').length,
      rejected_items: needsItems.filter(i => i?.recovery?.status === 'REJECTED').length,
      open_items_on_now_buyable_parts: openNowBuyable.length,
      open_now_buyable_parts: openNowBuyable,
      action: 'Do not search these open ledger parts again; remove or close them at the eBay agent side.'
    },
    wave10u_changes: {
      newly_buyable_parts: reviewedNewlyBuyable,
      newly_de_buyable_parts: reviewedNewDe,
      newly_nl_buyable_parts: reviewedNewNl,
      newly_amazon_link_parts: reviewedNewAmazon,
      excluded_offer_keys: reviewedRows.map(candidateKey).sort()
    },
    fresh_zero_buy_workstock_file: 'output/wave10u/ebay_zero_buy_workstock.json',
    note: 'Wave 10U writes a refreshed zero-buy handover only. The eBay agent keeps its own workstock builder, autonomous daily run and quota terms.'
  };
}

async function main() {
  const args = process.argv.slice(2);
  const argValue = (name, fallback) => {
    const idx = args.indexOf(`--${name}`);
    if (idx >= 0 && args[idx + 1]) return args[idx + 1];
    const eq = args.find(a => a.startsWith(`--${name}=`));
    return eq ? eq.slice(name.length + 3) : fallback;
  };
  const writeReleasesFlag = args.includes('--write-releases');
  const snapshotPath = path.resolve(projectRoot, argValue('snapshot', 'output/wave10u/prod/buyable_before.json'));
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data/parts_catalog.json'), 'utf8'));
  const catalogParts = Array.isArray(catalog) ? catalog : (catalog.parts || []);
  const catalogByPart = new Map(catalogParts.map(p => [normalizePart(p.part_number), p]));
  const catalogNameFor = part => String(catalogByPart.get(normalizePart(part))?.part_name || '');
  const env = buildEngineEnv(process.env);
  const registry = loadLocalRegistry(projectRoot);
  const prior = readPriorReleaseKeys(projectRoot);
  const prioritySets = readPrioritySets(projectRoot);
  const nowMs = Date.now();

  const partFlags = part => ({
    priorityPart: prioritySets.maintenance.has(part) || prioritySets.gsc.has(part),
    maintenancePart: prioritySets.maintenance.has(part),
    gscPriorityPart: prioritySets.gsc.has(part)
  });

  // 1. Full product-check evidence archive re-evaluation (no regex change).
  const archive = readEvidenceArchiveSource({ maxCandidates: 20000 });
  const observationIndex = buildObservationIndex({ root: projectRoot });
  const archiveStatuses = {};
  const archiveReadyByPart = new Map();
  const archiveNeedsByNeed = {};
  const archiveNeedsByReason = {};
  const archiveNeedsRowsByNeed = {};
  const archiveReadyFresh = [];
  for (const raw of archive.candidates) {
    const c = enrichCandidate(raw, observationIndex, { now: nowMs }).candidate;
    const part = normalizePart(c.part_number);
    if (!part) continue;
    const evaluation = evaluateAmazonCandidate({ candidate: { ...c }, registry, env, now: nowMs });
    archiveStatuses[evaluation.status] = (archiveStatuses[evaluation.status] || 0) + 1;
    if (evaluation.status === 'READY_FOR_ACTIVATION') {
      const state = partStateFromSnapshot(snapshot, part);
      const ex = exclusionForCandidate(c, prior.keys);
      if (ex.blocked && String(ex.reason).startsWith('PROVEN_CONFLICT')) {
        archiveReadyByPart.set(`conflict:${part}`, (archiveReadyByPart.get(`conflict:${part}`) || 0) + 1);
      } else if (ex.blocked) {
        archiveReadyByPart.set('prior_release', (archiveReadyByPart.get('prior_release') || 0) + 1);
      } else {
        const row = { candidate: c, part_number: part, asin: c.asin, marketplace: c.marketplace, part_name: catalogNameFor(part), flags: partFlags(part) };
        row.category = categorizeCandidate(c, state, row.flags);
        archiveReadyFresh.push(row);
      }
    } else if (evaluation.status === 'NEEDS_EVIDENCE') {
      const state = partStateFromSnapshot(snapshot, part);
      const need = classifyArchiveNeed(c, state);
      archiveNeedsRowsByNeed[need] = (archiveNeedsRowsByNeed[need] || 0) + 1;
      if (!archiveNeedsByNeed[need]) archiveNeedsByNeed[need] = new Set();
      archiveNeedsByNeed[need].add(part);
      for (const raw of evaluation.reasons || []) {
        const reason = String(raw).split(':')[0];
        archiveNeedsByReason[reason] = (archiveNeedsByReason[reason] || 0) + 1;
      }
    }
  }
  const archiveNeedsByNeedParts = Object.fromEntries(Object.entries(archiveNeedsByNeed).map(([k, v]) => [k, v.size]));

  // 2. Search-hit capture archive inventory.
  const hits = scanSearchHitArchive(projectRoot);
  const archiveKeys = new Set(archive.candidates.map(candidateKey));
  const searchHitStatuses = {};
  const searchHitNewStatuses = {};
  const readyHits = [];
  const readyParts = new Set();
  const readyNewParts = new Set();
  const readyCategoryRows = {};
  const readyCategoryParts = {};
  const readyNewCategoryRows = {};
  for (const hit of hits.hits) {
    const candidate = candidateFromSearchHit(hit);
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now: nowMs });
    searchHitStatuses[evaluation.status] = (searchHitStatuses[evaluation.status] || 0) + 1;
    const key = candidateKey(hit);
    const inProductCheckArchive = archiveKeys.has(key);
    if (!inProductCheckArchive) searchHitNewStatuses[evaluation.status] = (searchHitNewStatuses[evaluation.status] || 0) + 1;
    if (evaluation.status !== 'READY_FOR_ACTIVATION') continue;
    const part = hit.part;
    const state = partStateFromSnapshot(snapshot, part);
    const flags = partFlags(part);
    const catalogName = catalogNameFor(part);
    const reviewFlags = safetyFlagsForRow({ product_title: hit.title }, catalogName);
    const category = categorizeCandidate(candidate, state, flags);
    readyHits.push({
      ...hit,
      candidate,
      part_number: part,
      part_name: catalogName || null,
      category,
      flags,
      in_product_check_archive: inProductCheckArchive,
      review_flags: reviewFlags,
      priority_source: flags.maintenancePart ? 'MAINTENANCE' : (flags.gscPriorityPart ? 'GSC' : null)
    });
    readyParts.add(part);
    readyCategoryRows[category] = (readyCategoryRows[category] || 0) + 1;
    if (!readyCategoryParts[category]) readyCategoryParts[category] = new Set();
    readyCategoryParts[category].add(part);
    if (!inProductCheckArchive) {
      readyNewParts.add(part);
      readyNewCategoryRows[category] = (readyNewCategoryRows[category] || 0) + 1;
    }
  }
  const readyByKey = new Map(readyHits.map(row => [candidateKey(row), row]));

  // 3. Reviewed selection: re-validate each row against fresh snapshot + engine.
  const selected = [];
  const skippedReviewed = [];
  for (const review of REVIEWED_SELECTION) {
    const key = candidateKey(review);
    const row = readyByKey.get(key);
    if (!row) {
      skippedReviewed.push({ ...review, reason: 'NOT_READY_OR_NOT_IN_SEARCH_HIT_CAPTURE_INVENTORY' });
      continue;
    }
    const part = normalizePart(review.part_number);
    const state = partStateFromSnapshot(snapshot, part);
    const flags = partFlags(part);
    const category = categorizeCandidate(row.candidate, state, flags);
    const ex = exclusionForCandidate(row.candidate, prior.keys);
    const reviewFlags = safetyFlagsForRow({ product_title: row.title }, catalogNameFor(part));
    if (ex.blocked) {
      skippedReviewed.push({ ...review, reason: ex.reason });
      continue;
    }
    if (reviewFlags.length > 0) {
      skippedReviewed.push({ ...review, reason: `REVIEW_SAFETY_FLAGS:${reviewFlags.join(',')}` });
      continue;
    }
    selected.push({
      ...row,
      part_number: part,
      category,
      // Always emit the category recalculated from the fresh snapshot, not the static review label.
      reviewed: { ...review, category },
      review_flags: reviewFlags
    });
  }

  // 4. Releases.
  const releases = buildReleases(selected, { releasedAt: new Date().toISOString() });
  if (writeReleasesFlag) {
    for (const doc of releases) {
      const file = path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${doc.release_name}.json`);
      fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    }
  }

  // 5. Wave 10T label explanation + coverage gap.
  const wave10t = explainWave10T(projectRoot);
  const catalogTotal = catalogParts.length;
  const buyableCount = new Set((snapshot.buyable_part_numbers || []).map(normalizePart)).size;
  const gapTo50 = Math.max(0, Math.ceil(catalogTotal * 0.5) - buyableCount);
  const coveragePct = catalogTotal ? (buyableCount / catalogTotal) * 100 : null;
  const zeroBuyCount = Math.max(0, catalogTotal - buyableCount);

  // 6. eBay workstock coordination.
  const ebayCoordination = buildEbayCoordination(projectRoot, snapshot, catalogParts, selected);
  const zeroBuyList = catalogParts
    .map(p => normalizePart(p.part_number))
    .filter(p => p.length === 11 && !new Set((snapshot.buyable_part_numbers || []).map(normalizePart)).has(p))
    .sort();

  const analysis = {
    phase: PHASE,
    generated_at: new Date().toISOString(),
    evaluation_time: new Date(nowMs).toISOString(),
    snapshot: {
      path: path.relative(projectRoot, snapshotPath),
      generated_at: snapshot.generatedAt || null
    },
    policy: {
      amazon_local_delivery_first: true,
      local_marketplace_default: true,
      cross_border_needs_evidence: true,
      matching_policy_changed: false,
      regex_reverted_to_head: true,
      engine_delta: 'none; scripts/_wave10u_probe*.mjs are removed before commit'
    },
    baseline: {
      catalog_parts: catalogTotal,
      buyable_parts: buyableCount,
      zero_buy_parts: zeroBuyCount,
      coverage_percent: Number(coveragePct.toFixed(2)),
      target_50_percent_parts: Math.ceil(catalogTotal * 0.5),
      gap_to_50_percent_parts: gapTo50,
      nl_buyable_parts: snapshot.nl_unique_parts_count ?? null,
      de_buyable_parts: snapshot.de_unique_parts_count ?? null,
      both_markets_parts: snapshot.both_markets_parts_count ?? null,
      active_offers_total: snapshot.active_offers_total ?? null,
      amazon_active_offers: snapshot.amazon_active_offers_count ?? null,
      amazon_overlay_offers: snapshot.amazon_overlay_offers_count ?? null,
      amazon_registry_offers: snapshot.amazon_registry_offers_count ?? null,
      ebay_active_offers: snapshot.ebay_active_offers_count ?? null,
      unique_parts_count: snapshot.unique_parts_count ?? null
    },
    archive_evaluation: {
      rows: archive.candidates.length,
      prior_owner_release_files: prior.files,
      prior_owner_release_keys: prior.keys.size,
      statuses: archiveStatuses,
      ready_rows_proven_conflict: [...archiveReadyByPart.entries()]
        .filter(([k]) => k.startsWith('conflict:'))
        .reduce((sum, [, count]) => sum + count, 0),
      ready_proven_conflict_parts: [...archiveReadyByPart.entries()]
        .filter(([k]) => k.startsWith('conflict:'))
        .map(([k]) => k.replace('conflict:', '')),
      ready_rows_already_in_prior_release: archiveReadyByPart.get('prior_release') || 0,
      fresh_ready_rows: archiveReadyFresh.length,
      fresh_ready_parts: new Set(archiveReadyFresh.map(r => r.part_number)).size,
      fresh_ready_by_category: archiveReadyFresh.reduce((acc, r) => { acc[r.category] = (acc[r.category] || 0) + 1; return acc; }, {}),
      fresh_ready_parts_by_category: (() => {
        const map = {};
        for (const r of archiveReadyFresh) {
          if (!map[r.category]) map[r.category] = new Set();
          map[r.category].add(r.part_number);
        }
        return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.size]));
      })(),
      needs_rows_by_need: archiveNeedsRowsByNeed,
      needs_parts_by_need: archiveNeedsByNeedParts,
      needs_top_reasons: Object.entries(archiveNeedsByReason).sort((a, b) => b[1] - a[1]).slice(0, 12),
      conflict_parts: [...CONFLICT_PARTS.keys()],
      conflict_asins: [...CONFLICT_ASINS.keys()]
    },
    search_hit_archive: {
      files: hits.files,
      raw_groups: hits.rawGroups,
      part_asin_marketplace_pairs: hits.hits.length,
      statuses: searchHitStatuses,
      new_outside_product_check_archive: {
        pairs: hits.hits.length - [...hits.hits].filter(h => archiveKeys.has(candidateKey(h))).length,
        statuses: searchHitNewStatuses,
        ready_rows_by_category: readyNewCategoryRows,
        ready_parts: readyNewParts.size
      },
      ready_rows: readyHits.length,
      ready_parts: readyParts.size,
      ready_rows_by_category: readyCategoryRows,
      ready_parts_by_category: Object.fromEntries(Object.entries(readyCategoryParts).map(([k, v]) => [k, v.size])),
      ready_rows_in_product_check_archive: readyHits.filter(r => r.in_product_check_archive).length,
      ready_rows_new_outside_product_check_archive: readyHits.filter(r => !r.in_product_check_archive).length,
      ready_rows_without_review_flags: readyHits.filter(r => r.review_flags.length === 0).length,
      ready_rows_with_review_flags: readyHits.filter(r => r.review_flags.length > 0).length,
      reviewed_selected_rows: selected.length,
      reviewed_selected_parts: new Set(selected.map(r => normalizePart(r.part_number))).size,
      reviewed_new_unique_parts: selected.filter(r => !partStateFromSnapshot(snapshot, r.part_number).buyable).map(r => r.part_number).filter((v, i, a) => a.indexOf(v) === i),
      reviewed_new_de_parts: selected.filter(r => r.marketplace === 'amazon.de' && !partStateFromSnapshot(snapshot, r.part_number).deliveryMarkets.includes('de')).map(r => r.part_number).filter((v, i, a) => a.indexOf(v) === i),
      reviewed_new_amazon_link_parts: selected.filter(r => !partStateFromSnapshot(snapshot, r.part_number).marketplaces.some(m => String(m).startsWith('amazon.'))).map(r => r.part_number).filter((v, i, a) => a.indexOf(v) === i),
      reviewed_new_nl_parts: selected.filter(r => r.marketplace === 'amazon.nl' && !partStateFromSnapshot(snapshot, r.part_number).deliveryMarkets.includes('nl')).map(r => r.part_number).filter((v, i, a) => a.indexOf(v) === i),
      reviewed_skipped: skippedReviewed,
      reviewed_categories: selected.reduce((acc, r) => { acc[r.category] = (acc[r.category] || 0) + 1; return acc; }, {}),
      reviewed_rows: selected.map(r => ({
        part_number: r.part_number,
        part_name: r.part_name,
        marketplace: r.marketplace,
        asin: r.asin,
        category: r.category,
        checked_at: r.checked_at,
        archive_path: r.archive_path,
        title: r.title,
        review_note: r.reviewed.note,
        priority_source: r.priority_source
      }))
    },
    releases: {
      max_per_release: MAX_PER_RELEASE,
      count: releases.length,
      names: releases.map(d => d.release_name),
      release_files: releases.map(d => `data/affiliate/amazon_owner_release_${d.release_name}.json`),
      candidates: releases.reduce((sum, d) => sum + d.candidates.length, 0),
      categories: releases.reduce((acc, d) => {
        for (const [k, v] of Object.entries(d.selection_summary?.categories || {})) acc[k] = (acc[k] || 0) + v;
        return acc;
      }, {}),
      written: writeReleasesFlag
    },
    wave10t_label_explanation: wave10t,
    ebay_workstock_coordination: {
      zero_buy_parts: zeroBuyCount,
      stale_exposed_rows_now_buyable: ebayCoordination.stale_dual_market_queue.exposed_rows_now_buyable,
      open_evidence_items_on_buyable_parts: ebayCoordination.ebay_needs_evidence_ledger.open_items_on_now_buyable_parts,
      autonomous_daily_run_changed: false,
      quota_terms_unchanged: ebayCoordination.quota_terms_unchanged
    }
  };

  if (writeReleasesFlag) {
    fs.mkdirSync(path.join(projectRoot, 'output/wave10u'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, 'output/wave10u/analysis.json'), JSON.stringify(analysis, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(projectRoot, 'output/wave10u/EBAY_WORKSTOCK_COORDINATION.json'), JSON.stringify(ebayCoordination, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(projectRoot, 'output/wave10u/ebay_zero_buy_workstock.json'), JSON.stringify({
      schema_version: 'wave10u-ebay-zero-buy-workstock-v1',
      generated_at: new Date().toISOString(),
      snapshot_generated_at: snapshot.generatedAt || null,
      buyable_parts_excluded: buyableCount,
      zero_buy_parts_count: zeroBuyList.length,
      zero_buy_parts: zeroBuyList
    }, null, 2) + '\n', 'utf8');
  }

  console.log(JSON.stringify({
    snapshot: analysis.snapshot,
    baseline: analysis.baseline,
    archive_evaluation: analysis.archive_evaluation,
    search_hit_archive: {
      files: analysis.search_hit_archive.files,
      pairs: analysis.search_hit_archive.part_asin_marketplace_pairs,
      statuses: analysis.search_hit_archive.statuses,
      ready_rows: analysis.search_hit_archive.ready_rows,
      ready_parts: analysis.search_hit_archive.ready_parts,
      ready_rows_by_category: analysis.search_hit_archive.ready_rows_by_category,
      ready_parts_by_category: analysis.search_hit_archive.ready_parts_by_category,
      reviewed_selected_rows: analysis.search_hit_archive.reviewed_selected_rows,
      reviewed_selected_parts: analysis.search_hit_archive.reviewed_selected_parts,
      reviewed_new_unique_parts: analysis.search_hit_archive.reviewed_new_unique_parts,
      reviewed_new_de_parts: analysis.search_hit_archive.reviewed_new_de_parts,
      reviewed_new_amazon_link_parts: analysis.search_hit_archive.reviewed_new_amazon_link_parts,
      reviewed_new_nl_parts: analysis.search_hit_archive.reviewed_new_nl_parts,
      reviewed_skipped: analysis.search_hit_archive.reviewed_skipped,
      reviewed_categories: analysis.search_hit_archive.reviewed_categories
    },
    releases: analysis.releases,
    wave10t: analysis.wave10t_label_explanation,
    ebay: analysis.ebay_workstock_coordination
  }, null, 2));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
