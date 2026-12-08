#!/usr/bin/env node
/**
 * scripts/build_wave7_evidence_split_report.mjs
 *
 * Wave 7 — Evidence Status & UNCHECKED_OR_DEAD Honest Sub-Status Audit
 *
 * Inspects all historical Amazon search hits & product checks alongside
 * CommercialWorkqueueBuilder to cleanly separate:
 *   - NOT_YET_CHECKED
 *   - EVIDENCE_EXPIRED
 *   - TEMPORARILY_UNREACHABLE
 *   - MARKETPLACE_BLOCKED
 *   - CONFIRMED_UNAVAILABLE
 * as well as Service Kits (49), Wave 6A demoted recovery, and unvetted brand holdings.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCommercialWorkqueue } from '../src/affiliate/CommercialWorkqueueBuilder.js';
import { SERVICE_KITS_REGISTRY } from '../src/data/serviceKitsRegistry.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readJson(p, fb = null) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fb;
  }
}

const phaseDirs = fs.readdirSync(path.join(ROOT, 'output'))
  .filter(d => d.startsWith('phase'))
  .sort()
  .map(d => path.join(ROOT, 'output', d));

const checkSplit = {
  NOT_YET_CHECKED: 0,
  EVIDENCE_EXPIRED: 0,
  TEMPORARILY_UNREACHABLE: 0,
  MARKETPLACE_BLOCKED: 0,
  CONFIRMED_UNAVAILABLE: 0,
  LIVE_LISTED: 0
};

const cutoffMs = Date.now() - 60 * 86400 * 1000;
const checks = { nl: {}, de: {} };
const searchAsins = { nl: new Set(), de: new Set() };

for (const dir of phaseDirs) {
  for (const tag of ['nl', 'de']) {
    const cd = readJson(path.join(dir, `product_checks_amazon_${tag}.json`), null);
    if (cd && typeof cd === 'object') {
      for (const [asin, val] of Object.entries(cd)) {
        if (!checks[tag][asin] || (val?.listed && !checks[tag][asin]?.listed)) {
          checks[tag][asin] = val;
        }
      }
    }
    const sd = readJson(path.join(dir, `search_hits_amazon_${tag}.json`), null);
    if (sd && typeof sd === 'object') {
      for (const rec of Object.values(sd)) {
        for (const h of (rec?.hits || [])) {
          if (h?.asin) searchAsins[tag].add(h.asin);
        }
      }
    }
  }
}

for (const tag of ['nl', 'de']) {
  for (const asin of searchAsins[tag]) {
    const c = checks[tag][asin];
    if (!c) {
      checkSplit.NOT_YET_CHECKED++;
    } else if (c.blocked || c.http_status === 403 || c.http_status === 503 || c.http_status === 429) {
      checkSplit.MARKETPLACE_BLOCKED++;
    } else if (/ETIMEDOUT|ECONNRESET|timeout|network/i.test(String(c.error || ''))) {
      checkSplit.TEMPORARILY_UNREACHABLE++;
    } else if (c.isDead || c.http_status === 404 || (!c.listed && !c.title)) {
      checkSplit.CONFIRMED_UNAVAILABLE++;
    } else if (c.checked_at && Number.isFinite(Date.parse(c.checked_at)) && Date.parse(c.checked_at) < cutoffMs) {
      checkSplit.EVIDENCE_EXPIRED++;
    } else {
      checkSplit.LIVE_LISTED++;
    }
  }
}

const wq = buildCommercialWorkqueue({ rootDir: ROOT, liveBuyableSnapshot: null });
const amz = readJson(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
const activeAmzSet = new Set(amz.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)));
const ebayDoc = readJson(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), { offers: [] });
const activeEbaySet = new Set(ebayDoc.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)));

const serviceKitsStatus = (SERVICE_KITS_REGISTRY?.kits || []).map(k => {
  const pn = PartNormalizer.normalizePartNumber(k.part_number);
  return {
    kit_number: k.kit_number,
    part_number: pn,
    in_parts_catalog: Boolean(k.in_parts_catalog),
    has_amazon_offer: Boolean(pn && activeAmzSet.has(pn)),
    has_ebay_offer: Boolean(pn && activeEbaySet.has(pn)),
    has_direct_offer: Boolean(pn && (activeAmzSet.has(pn) || activeEbaySet.has(pn)))
  };
});

const out = {
  schema_version: 'wave7-evidence-split-v1',
  generated_at: new Date().toISOString(),
  catalog_workqueue_states: wq.state_counts,
  catalog_unchecked_substatuses: wq.unchecked_or_dead_substatuses,
  asin_candidate_pool_split: checkSplit,
  service_kits_summary: {
    total_kits: serviceKitsStatus.length,
    in_catalog: serviceKitsStatus.filter(k => k.in_parts_catalog).length,
    in_catalog_with_offer: serviceKitsStatus.filter(k => k.in_parts_catalog && k.has_direct_offer).length,
    total_with_direct_offer: serviceKitsStatus.filter(k => k.has_direct_offer).length
  }
};

const outPath = path.join(ROOT, 'output', 'wave7', 'WAVE7_EVIDENCE_SPLIT_REPORT.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
console.log(JSON.stringify(out, null, 2));
