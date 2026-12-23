/**
 * src/affiliate/CommercialWorkqueueBuilder.js
 *
 * Wave 7 — Production-Aware Central Deduplicated Commercial Workqueue
 *
 * Combines:
 *   - Live production buyable snapshot (GET /api/database-monitor/buyable-parts.json or fallback)
 *   - Local verified Amazon registry (data/affiliate/verified_amazon_registry.json + Two-Gate runtime)
 *   - Local eBay offer store (data/affiliate/ebay_offers.json + persistent path)
 *   - Canonical parts catalog (18,480 parts)
 *   - Official STIHL Service Kits registry (49 kits)
 *   - Wave 6A confirmed demotions (77 records / 18 zero-link parts)
 *   - Unvetted brand candidates requiring independent corroboration (241+ candidates)
 *   - GSC priority queries / SEO targets + candidate evidence status breakdown
 *
 * Every catalog part is classified strictly into one of the 8 commercial states,
 * with UNCHECKED_OR_DEAD honestly split into sub-statuses and zero-link batches
 * strictly prioritized 1 -> 8 without ever re-queuing LIVE_BUYABLE parts as zero-link.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { resolveRuntimeActiveAmazonOffers } from '../databaseMonitor.js';
import { normalizeDemandScoreMap, userDemandScoreBoost } from './UserDemandSignal.js';

const require = createRequire(import.meta.url);

export const WORKQUEUE_STATES = Object.freeze([
  'LIVE_BUYABLE',
  'ACTIVE_EBAY_ONLY',
  'ACTIVE_AMAZON_ONLY',
  'ZERO_LINK_HIGH_DEMAND',
  'DEMOTED_OR_BROKEN_LINK',
  'PENDING_EVIDENCE_INCOMPLETE',
  'UNCHECKED_OR_DEAD_SPLIT',
  'REJECTED_OR_INCORRECT_MATCH'
]);

export const UNCHECKED_SUBSTATUSES = Object.freeze([
  'NOT_YET_CHECKED',
  'EVIDENCE_EXPIRED',
  'TEMPORARILY_UNREACHABLE',
  'MARKETPLACE_BLOCKED',
  'CONFIRMED_UNAVAILABLE'
]);

export const PRIORITY_TIERS = Object.freeze({
  BROKEN_OR_DEMOTED_HIGH_VALUE: 1,
  SERVICE_KIT_ZERO_LINK: 2,
  HIGH_YIELD_MAINTENANCE_REPAIR: 3,
  GSC_AND_SEO_DEMAND_ZERO_LINK: 4,
  UNVETTED_BRAND_CORROBORATION: 5,
  UNCHECKED_OR_DEAD_RECHECK: 6,
  SINGLE_PROVIDER_UPGRADE: 7,
  REMAINING_UNLINKED_CATALOG: 8
});

const HIGH_YIELD_WEAR_REGEX = /\b(?:carburateur|carburett?or|membraan|diaphragm|reparatieset|repair\s*kit|luchtfilter|air\s*filter|brandstoffilter|fuel\s*filter|bougie|spark\s*plug|zuiger|piston|cilinder|cylinder|zuigerveer|piston\s*ring|keerring|oil\s*seal|krukas|crankshaft|lagers?|bearing|koppeling|clutch|koppelingstrommel|kettingwiel|sprocket|ontstekings|ignition|repeteerstarter|recoil|startkoord|starter|oliepomp|oil\s*pump|demper|buffer|brandstofslang|fuel\s*(?:hose|line)|slang|hose|maaimes|blade|maaikop|mowing\s*head|service\s*kit|onderhouds?set)\b/i;

function safeReadJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadSqliteFitmentCounts(rootDir) {
  const counts = {};
  try {
    const Database = require('better-sqlite3');
    const dbPath = path.join(rootDir, 'data', 'stihl_database.db');
    if (!fs.existsSync(dbPath)) return counts;
    const db = new Database(dbPath, { readonly: true });
    const rows = db.prepare('SELECT part_number, COUNT(*) AS cnt FROM model_part_fitments GROUP BY part_number').all();
    db.close();
    for (const r of rows) {
      const pn = PartNormalizer.normalizePartNumber(r.part_number);
      if (pn) counts[pn] = Number(r.cnt || 0);
    }
  } catch {
    // Clean fallback if SQLite unavailable in browser/synthetic environment
  }
  return counts;
}

function loadAmazonCheckAndSearchIndex(rootDir) {
  const outRoot = path.join(rootDir, 'output');
  const checksByAsin = new Map();
  const searchesByPn = new Map();
  if (!fs.existsSync(outRoot)) return { checksByAsin, searchesByPn };

  const phaseDirs = fs.readdirSync(outRoot)
    .filter(d => d.startsWith('phase'))
    .sort()
    .map(d => path.join(outRoot, d));

  for (const dir of phaseDirs) {
    for (const tag of ['nl', 'de']) {
      const cf = safeReadJson(path.join(dir, `product_checks_amazon_${tag}.json`), null);
      if (cf && typeof cf === 'object') {
        for (const [asin, val] of Object.entries(cf)) {
          if (val && typeof val === 'object') checksByAsin.set(`${tag}:${asin}`, val);
        }
      }
      const sf = safeReadJson(path.join(dir, `search_hits_amazon_${tag}.json`), null);
      if (sf && typeof sf === 'object') {
        for (const [rawPn, rec] of Object.entries(sf)) {
          const pn = PartNormalizer.normalizePartNumber(rawPn);
          if (!pn || !rec) continue;
          if (!searchesByPn.has(pn)) searchesByPn.set(pn, []);
          for (const h of (rec.hits || [])) {
            if (h?.asin) searchesByPn.get(pn).push({ tag, asin: h.asin, title: h.title || '' });
          }
        }
      }
    }
  }
  return { checksByAsin, searchesByPn };
}

function classifyUncheckedSubstatus(amazonRecords = [], evidenceRecords = [], searchHits = [], checksByAsin = new Map()) {
  const all = [...amazonRecords, ...evidenceRecords];
  const checkObjs = [];
  for (const h of searchHits) {
    const chk = checksByAsin.get(`${h.tag}:${h.asin}`);
    if (chk) checkObjs.push(chk);
  }
  if (all.length === 0 && checkObjs.length === 0) return 'NOT_YET_CHECKED';

  const statusText = [
    ...all.map(r => `${r.status || ''} ${r.suspension_reason || ''} ${r.quarantine_reason || ''} ${r.status_reason || ''} ${r.error || ''}`),
    ...checkObjs.map(c => `${c.blocked ? 'MARKETPLACE_BLOCKED' : ''} ${c.error || ''} ${c.isDead ? 'CONFIRMED_UNAVAILABLE' : ''} ${c.httpStatus || ''}`)
  ].join(' ').toUpperCase();

  if (/MARKETPLACE_BLOCKED|CAPTCHA|BOT_BLOCK|403|CLOUDFLARE|ROBOT_CHECK/.test(statusText)) {
    return 'MARKETPLACE_BLOCKED';
  }
  if (/TIMEOUT|ECONNRESET|ETIMEDOUT|NETWORK|HTTP_5\d\d|TEMPORARILY_UNREACHABLE|429/.test(statusText)) {
    return 'TEMPORARILY_UNREACHABLE';
  }
  if (/UNAVAILABLE|NOT_FOUND|404|CONFIRMED_UNAVAILABLE|OUT_OF_STOCK_PERMANENT/.test(statusText)) {
    return 'CONFIRMED_UNAVAILABLE';
  }

  // Check staleness > 60 days on verified_at / checked_at
  const cutoffMs = Date.now() - 60 * 86400 * 1000;
  for (const r of [...all, ...checkObjs]) {
    const ts = r.shipping_checked_at || r.verified_at || r.checked_at;
    if (ts && Number.isFinite(Date.parse(ts)) && Date.parse(ts) < cutoffMs) {
      return 'EVIDENCE_EXPIRED';
    }
  }
  return 'NOT_YET_CHECKED';
}

export function buildCommercialWorkqueue({
  rootDir = process.cwd(),
  liveBuyableSnapshot = null,
  includeFullQueues = false,
  userDemand = null
} = {}) {
  // Phase 137: measured user demand is added as a bounded extra score inside
  // the existing tier order. It never creates a second queue or changes tiers.
  const userDemandMap = normalizeDemandScoreMap(userDemand);
  const catalogDoc = safeReadJson(path.join(rootDir, 'data', 'parts_catalog.json'), { parts: [] });
  const parts = Array.isArray(catalogDoc.parts) ? catalogDoc.parts : [];
  const fitmentsDoc = safeReadJson(path.join(rootDir, 'data', 'model_part_fitments.json'), { part_counts: {} });
  const sqliteFitmentCounts = loadSqliteFitmentCounts(rootDir);
  const partFitmentCounts = Object.keys(sqliteFitmentCounts).length > 0 ? sqliteFitmentCounts : (fitmentsDoc.part_counts || {});
  const { checksByAsin, searchesByPn } = loadAmazonCheckAndSearchIndex(rootDir);
  const wave6UnvettedBrandsSet = new Set();
  const phase112Report = safeReadJson(path.join(rootDir, 'output', 'phase112_wave6', 'ACTIVATION_CAMPAIGN_REPORT.json'), null);
  for (const [brandName] of (phase112Report?.unvetted_brands_held_top20 || [])) {
    if (brandName) wave6UnvettedBrandsSet.add(String(brandName).toLowerCase());
  }
  const amazonDoc = safeReadJson(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
  const amazonOffers = Array.isArray(amazonDoc.offers) ? amazonDoc.offers : [];
  const activeAmazonOffers = resolveRuntimeActiveAmazonOffers(amazonOffers);
  const ebayDoc = safeReadJson(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'), { offers: [] });
  const ebayOffers = Array.isArray(ebayDoc.offers) ? ebayDoc.offers : [];
  const serviceKitsDoc = safeReadJson(path.join(rootDir, 'data', 'service_kits_registry.json'), { kits: [] });
  const wave6AuditDoc = safeReadJson(path.join(rootDir, 'output', 'wave6', 'wave6_batch1_audit.json'), {});
  const seoIndexableParts = new Set();
  for (const fname of [
    'part_indexation_pilot.json',
    'part_indexation_expansion_56a.json',
    'part_indexation_wave2_56d.json',
    'part_indexation_wave3_56g.json',
    'part_indexation_wave4_56i.json',
    'part_indexation_wave7.json'
  ]) {
    const doc = safeReadJson(path.join(rootDir, 'data', 'seo', fname), null);
    for (const entry of (doc?.parts || [])) {
      const pn = PartNormalizer.normalizePartNumber(entry.part_number);
      if (pn) seoIndexableParts.add(pn);
    }
  }

  // Gather GSC demand part numbers if baseline exists
  const gscDemandParts = new Set();
  const kwBaseline = safeReadJson(path.join(rootDir, 'data', 'seo', 'keyword_baseline.json'), null);
  for (const row of (kwBaseline?.top_queries || kwBaseline?.queries || [])) {
    const m = String(row.query || '').replace(/[\s\-]/g, '').match(/\b\d{11}\b/);
    if (m) gscDemandParts.add(m[0]);
  }

  // Service Kit parts
  const serviceKitByPn = new Map();
  for (const k of (serviceKitsDoc.kits || [])) {
    const pn = PartNormalizer.normalizePartNumber(k.part_number);
    if (pn) serviceKitByPn.set(pn, k);
  }

  // Wave 6 demoted records
  const wave6DemotedParts = new Set();
  for (const rec of (wave6AuditDoc.demoted_details || wave6AuditDoc.demoted_offers || [])) {
    const pn = PartNormalizer.normalizePartNumber(rec.part_number || rec);
    if (pn) wave6DemotedParts.add(pn);
  }

  // Unvetted brands or candidate evidence across wave candidate files
  const candidateDir = path.join(rootDir, 'data', 'candidate_evidence');
  const candidateByPn = new Map();
  if (fs.existsSync(candidateDir)) {
    for (const fname of fs.readdirSync(candidateDir).filter(f => f.endsWith('.json'))) {
      const doc = safeReadJson(path.join(candidateDir, fname), null);
      const list = Array.isArray(doc) ? doc : (doc?.candidates || doc?.offers || []);
      for (const rec of list) {
        const pn = PartNormalizer.normalizePartNumber(rec?.part_number);
        if (!pn) continue;
        if (!candidateByPn.has(pn)) candidateByPn.set(pn, []);
        candidateByPn.get(pn).push({ ...rec, _source_file: fname });
      }
    }
  }

  // Build active offer indices
  const repoAmazonActiveByPn = new Map();
  for (const o of activeAmazonOffers) {
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    if (!pn) continue;
    if (!repoAmazonActiveByPn.has(pn)) repoAmazonActiveByPn.set(pn, []);
    repoAmazonActiveByPn.get(pn).push(o);
  }

  const allAmazonByPn = new Map();
  for (const o of amazonOffers) {
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    if (!pn) continue;
    if (!allAmazonByPn.has(pn)) allAmazonByPn.set(pn, []);
    allAmazonByPn.get(pn).push(o);
  }

  const repoEbayActiveByPn = new Map();
  for (const o of ebayOffers) {
    if (o.status !== 'ACTIVE') continue;
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    if (!pn) continue;
    if (!repoEbayActiveByPn.has(pn)) repoEbayActiveByPn.set(pn, []);
    repoEbayActiveByPn.get(pn).push(o);
  }

  // Live snapshot parts (if live endpoint or injected snapshot supplied)
  const liveBuyableMap = new Map();
  if (liveBuyableSnapshot && Array.isArray(liveBuyableSnapshot.buyable_part_numbers)) {
    const mpByPart = liveBuyableSnapshot.marketplace_by_part || {};
    for (const rawPn of liveBuyableSnapshot.buyable_part_numbers) {
      const pn = PartNormalizer.normalizePartNumber(rawPn);
      if (pn) liveBuyableMap.set(pn, Array.isArray(mpByPart[pn]) ? mpByPart[pn] : ['live']);
    }
  }

  const stateCounts = Object.fromEntries(WORKQUEUE_STATES.map(s => [s, 0]));
  const substatusCounts = Object.fromEntries(UNCHECKED_SUBSTATUSES.map(s => [s, 0]));
  const items = [];
  const queueBuckets = Object.fromEntries(Object.values(PRIORITY_TIERS).map(t => [t, []]));

  for (const part of parts) {
    const pn = PartNormalizer.normalizePartNumber(part.part_number);
    if (!pn) continue;

    const amzActive = repoAmazonActiveByPn.get(pn) || [];
    const ebayActive = repoEbayActiveByPn.get(pn) || [];
    const liveMps = liveBuyableMap.get(pn) || [];
    const hasLiveAmazon = amzActive.length > 0 || liveMps.some(m => m.startsWith('amazon'));
    const hasLiveEbay = ebayActive.length > 0 || liveMps.some(m => m.startsWith('ebay'));
    const hasAnyBuyLink = hasLiveAmazon || hasLiveEbay || liveMps.length > 0;

    const amzHistory = allAmazonByPn.get(pn) || [];
    const candHistory = candidateByPn.get(pn) || [];
    const partSearches = searchesByPn.get(pn) || [];
    const fitmentCount = Number(partFitmentCounts[pn] || part.fitment_count || 0);
    const displayName = part.part_name_normalized || part.part_name || '';
    const isServiceKit = serviceKitByPn.has(pn) || /\b(?:service\s*kit|onderhouds?set)\b/i.test(displayName);
    const isHighWear = HIGH_YIELD_WEAR_REGEX.test(displayName) || HIGH_YIELD_WEAR_REGEX.test(part.part_name || '');
    const isSeoTarget = seoIndexableParts.has(pn);
    const isGscDemand = gscDemandParts.has(pn);
    const isDemoted = wave6DemotedParts.has(pn)
      || amzHistory.some(o => o.status === 'SUSPENDED')
      || amzHistory.some(o => o.status === 'INCORRECT_MATCH_CONFIRMED');

    const hasUnvettedBrand = amzHistory.some(o => /UNVETTED|BRAND|RESEARCH_REQUIRED/i.test(String(o.suspension_reason || o.status_reason || o.brand_provenance_status || '')))
      || candHistory.some(c => /UNVETTED|BRAND/i.test(String(c.status || c.reason || '')))
      || partSearches.some(h => {
        const chk = checksByAsin.get(`${h.tag}:${h.asin}`);
        const brand = String(chk?.brand || chk?.manufacturer || '').trim().toLowerCase();
        return Boolean(brand && wave6UnvettedBrandsSet.has(brand));
      });

    const hasConfirmedIncorrect = amzHistory.some(o => /INCORRECT_MATCH_CONFIRMED|REJECTED|MULTIPACK_AS_SINGLE|DEFECTIVE_ASIN/i.test(String(o.status || o.quarantine_reason || o.suspension_reason || '')));
    const hasIncompleteEvidence = amzHistory.some(o => ['NEEDS_EVIDENCE', 'RESEARCH_REQUIRED', 'VERIFIED'].includes(String(o.status || '')))
      || candHistory.some(c => ['NEEDS_EVIDENCE', 'PARTIAL_EVIDENCE'].includes(String(c.status || '')));

    let state = null;
    let uncheckedSubstatus = null;

    if (hasLiveAmazon && hasLiveEbay) {
      state = 'LIVE_BUYABLE';
    } else if (hasLiveEbay && !hasLiveAmazon) {
      state = liveBuyableSnapshot ? 'ACTIVE_EBAY_ONLY' : (repoEbayActiveByPn.has(pn) ? 'ACTIVE_EBAY_ONLY' : 'LIVE_BUYABLE');
    } else if (hasLiveAmazon && !hasLiveEbay) {
      state = 'ACTIVE_AMAZON_ONLY';
    } else if (hasAnyBuyLink) {
      state = 'LIVE_BUYABLE';
    } else if (isDemoted) {
      state = 'DEMOTED_OR_BROKEN_LINK';
    } else if (hasConfirmedIncorrect && !hasIncompleteEvidence) {
      state = 'REJECTED_OR_INCORRECT_MATCH';
    } else if (hasIncompleteEvidence) {
      state = 'PENDING_EVIDENCE_INCOMPLETE';
    } else if (isServiceKit || isGscDemand || isSeoTarget || (fitmentCount >= 3 && isHighWear)) {
      state = 'ZERO_LINK_HIGH_DEMAND';
    } else {
      state = 'UNCHECKED_OR_DEAD_SPLIT';
      uncheckedSubstatus = classifyUncheckedSubstatus(amzHistory, candHistory, partSearches, checksByAsin);
      substatusCounts[uncheckedSubstatus] = (substatusCounts[uncheckedSubstatus] || 0) + 1;
    }

    stateCounts[state] = (stateCounts[state] || 0) + 1;

    // Assign strict zero-link priority tier (1..8) for workqueue ordering
    let priorityTier = PRIORITY_TIERS.REMAINING_UNLINKED_CATALOG;
    let priorityReason = 'Catalog_Unlinked';
    if (!hasAnyBuyLink) {
      if (state === 'DEMOTED_OR_BROKEN_LINK') {
        priorityTier = PRIORITY_TIERS.BROKEN_OR_DEMOTED_HIGH_VALUE;
        priorityReason = 'Wave6_Demoted_Or_Broken';
      } else if (isServiceKit) {
        priorityTier = PRIORITY_TIERS.SERVICE_KIT_ZERO_LINK;
        priorityReason = 'Zero_Link_Official_Service_Kit';
      } else if (fitmentCount >= 2 && isHighWear) {
        priorityTier = PRIORITY_TIERS.HIGH_YIELD_MAINTENANCE_REPAIR;
        priorityReason = 'Popular_Model_Repair_Wear';
      } else if (isGscDemand || isSeoTarget) {
        priorityTier = PRIORITY_TIERS.GSC_AND_SEO_DEMAND_ZERO_LINK;
        priorityReason = 'Zero_Link_GSC_Or_SEO';
      } else if (hasUnvettedBrand) {
        priorityTier = PRIORITY_TIERS.UNVETTED_BRAND_CORROBORATION;
        priorityReason = 'Unvetted_Brand_Corroboration';
      } else if (state === 'UNCHECKED_OR_DEAD_SPLIT') {
        priorityTier = PRIORITY_TIERS.UNCHECKED_OR_DEAD_RECHECK;
        priorityReason = `Recheck_${uncheckedSubstatus}`;
      }
    } else if (!hasLiveAmazon || !hasLiveEbay) {
      priorityTier = PRIORITY_TIERS.SINGLE_PROVIDER_UPGRADE;
      priorityReason = hasLiveAmazon ? 'Amazon_Only_Upgrade_Ebay' : 'Ebay_Only_Upgrade_Amazon';
    }

    const demandScore = Math.max(0, Number(userDemandMap.get(pn)) || 0);
    const demandBoost = demandScore > 0 ? userDemandScoreBoost(userDemandMap, pn) : 0;
    const row = {
      part_number: pn,
      part_name_nl: displayName,
      part_name_raw: part.part_name || '',
      state,
      ...(uncheckedSubstatus ? { unchecked_substatus: uncheckedSubstatus } : {}),
      has_any_buy_link: hasAnyBuyLink,
      has_live_amazon: hasLiveAmazon,
      has_live_ebay: hasLiveEbay,
      fitment_count: fitmentCount,
      is_service_kit: isServiceKit,
      is_high_wear: isHighWear,
      is_seo_target: isSeoTarget,
      priority_tier: priorityTier,
      priority_reason: priorityReason,
      user_demand_score: demandScore,
      has_user_demand: demandScore > 0,
      user_demand_boost: demandBoost,
      score: (isServiceKit ? 500 : 0) + (state === 'DEMOTED_OR_BROKEN_LINK' ? 400 : 0) + (isHighWear ? 150 : 0) + Math.min(fitmentCount * 15, 250) + (isGscDemand ? 120 : 0) + demandBoost
    };
    items.push(row);

    // Only enqueue actionable non-full-coverage parts cleanly by strict priority (1..8)
    if (!(hasLiveAmazon && hasLiveEbay)) {
      queueBuckets[priorityTier].push(row);
    }
  }

  for (const tier of Object.keys(queueBuckets)) {
    queueBuckets[tier].sort((a, b) => b.score - a.score || b.fitment_count - a.fitment_count || a.part_number.localeCompare(b.part_number));
  }

  const prioritizedZeroLinkQueue = [
    ...queueBuckets[PRIORITY_TIERS.BROKEN_OR_DEMOTED_HIGH_VALUE],
    ...queueBuckets[PRIORITY_TIERS.SERVICE_KIT_ZERO_LINK],
    ...queueBuckets[PRIORITY_TIERS.HIGH_YIELD_MAINTENANCE_REPAIR],
    ...queueBuckets[PRIORITY_TIERS.GSC_AND_SEO_DEMAND_ZERO_LINK],
    ...queueBuckets[PRIORITY_TIERS.UNVETTED_BRAND_CORROBORATION],
    ...queueBuckets[PRIORITY_TIERS.UNCHECKED_OR_DEAD_RECHECK],
    ...queueBuckets[PRIORITY_TIERS.REMAINING_UNLINKED_CATALOG]
  ];

  // Guarantee strict deduplication per part number
  const seen = new Set();
  const deduplicatedQueue = [];
  for (const q of prioritizedZeroLinkQueue) {
    if (q.has_any_buy_link || seen.has(q.part_number)) continue;
    seen.add(q.part_number);
    deduplicatedQueue.push(q);
  }

  const unlinkedServiceKitsAll = [];
  for (const k of (serviceKitsDoc.kits || [])) {
    const pn = PartNormalizer.normalizePartNumber(k.part_number);
    if (!pn) continue;
    const isLive = liveBuyableMap.has(pn) || repoAmazonActiveByPn.has(pn) || repoEbayActiveByPn.has(pn);
    if (!isLive) {
      unlinkedServiceKitsAll.push({
        kit_number: k.kit_number,
        part_number: pn,
        in_parts_catalog: Boolean(k.in_parts_catalog),
        title: k.title,
        models: (k.models || []).map(m => m.model_name)
      });
    }
  }

  return {
    schema_version: 'wave7-commercial-workqueue-v1',
    generated_at: new Date().toISOString(),
    live_snapshot_used: Boolean(liveBuyableSnapshot),
    live_unique_buyable_parts: liveBuyableSnapshot ? liveBuyableSnapshot.unique_parts_count : null,
    total_catalog_parts: items.length,
    user_demand_signal: {
      status: userDemandMap.size > 0 ? 'MEASURED_USED_AS_EXTRA_SIGNAL' : 'NO_PRODUCTION_DEMAND',
      demand_parts: userDemandMap.size,
      queue_rows_with_demand: items.filter((row) => row.has_user_demand).length,
      note: 'Gebruikersvraag is een begrensde extra score binnen de bestaande prioriteitstiers; geen tweede wachtrij of beslismodel.'
    },
    state_counts: stateCounts,
    unchecked_or_dead_substatuses: substatusCounts,
    tier_counts: Object.fromEntries(
      Object.entries(PRIORITY_TIERS).map(([name, t]) => [name, queueBuckets[t].length])
    ),
    zero_link_queue_total: deduplicatedQueue.length,
    unlinked_service_kits_total: unlinkedServiceKitsAll.length,
    unlinked_service_kits: unlinkedServiceKitsAll,
    zero_link_queue_top500: deduplicatedQueue.slice(0, 500),
    single_provider_upgrade_top250: queueBuckets[PRIORITY_TIERS.SINGLE_PROVIDER_UPGRADE].slice(0, 250),
    ...(includeFullQueues ? {
      zero_link_queue_full: deduplicatedQueue,
      single_provider_upgrade_full: queueBuckets[PRIORITY_TIERS.SINGLE_PROVIDER_UPGRADE]
    } : {})
  };
}
