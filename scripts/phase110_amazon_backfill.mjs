#!/usr/bin/env node
/**
 * scripts/phase110_amazon_backfill.mjs
 *
 * Amazon Phase 110 — reuse of already-verified evidence.
 *
 * The merged check caches (phase87 → phase110) contain thousands of live Amazon.nl /
 * Amazon.de listings that were fetched and parsed in earlier phases. A large set of those
 * listings assert exactly one STIHL part number in their own title, while that part
 * currently has no offer for that marketplace — usually because the listing was checked
 * under another part number or the phase ended before adjudication.
 *
 * This step does not verify or activate anything. It only surfaces those listings as
 * associative evidence for the parts they name, in the cache shape the engine reads:
 *
 *   queue.json            -> listing_title_mpn_matches[]  (scope + provenance)
 *   search_hits_amazon_*  -> one extra hit per (part, asin) with an explicit strategy label
 *
 * The existing engine then re-applies Gate 1 / Gate 2 to every candidate exactly as for
 * any other lead. Nothing is trusted merely because it appears here.
 *
 * Accepted only when the cached check proves: listed, buy box present, no NL shipping
 * refusal, STIHL mentioned in the title, and the title carries exactly one 11-digit
 * STIHL number that is a canonical catalog part.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PHASE_OUT_DIR = process.env.AMAZON_PHASE_OUT_DIR || 'output/phase110_amazon';
const OUT = path.join(ROOT, PHASE_OUT_DIR);

const CACHE_PHASES = [
  'phase87', 'phase87_1', 'phase87_2', 'phase87_3', 'phase88', 'phase89', 'phase90',
  'phase92', 'phase93', 'phase94', 'phase95', 'phase100_amazon', 'phase101_amazon',
  'phase102_amazon', 'phase103_amazon', 'phase104_amazon', 'phase110_amazon',
  // Phase 110A — bulk and recovery caches that were never folded into 110.
  'phase105_bulk', 'phase106_bulk', 'phase108'
];

const readJson = (rel, fb) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return fb; }
};
const writeJsonAtomic = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};
const norm = p => PartNormalizer.normalizePartNumber(p);
const digits = s => String(s || '').replace(/[^0-9]/g, '');
const formatPart = p => {
  const m = String(p).match(/^(\d{4})(\d{3})(\d{4})$/);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : String(p);
};
const STRATEGY = 'LISTING_TITLE_SINGLE_MPN';

function main() {
  const catalogDoc = readJson('data/parts_catalog.json', []);
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogSet = new Set(catalog.map(p => norm(p.part_number)).filter(Boolean));
  const catalogNames = new Map(catalog.map(p => [norm(p.part_number), p.part_name || '']));

  const reg = readJson('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const activeSlots = new Set(reg.offers
    .filter(o => o.status === 'ACTIVE')
    .map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));

  const queuePath = path.join(OUT, 'queue.json');
  const queue = readJson(`${PHASE_OUT_DIR}/queue.json`, {});
  const scoped = new Set([
    ...(queue.priority_a_gsc_new || []),
    ...(queue.priority_a_reserve || []),
    ...(queue.priority_b_recovery || [])
  ].map(x => norm(x.part_number)));

  const matches = [];
  const byPart = new Map();
  const rejected = { multipack_hint: 0, no_buybox: 0, nl_shipping_refused: 0, not_stihl: 0, multi_mpn_title: 0, unknown_part: 0, already_active: 0 };

  for (const mkt of ['amazon.nl', 'amazon.de']) {
    const tag = mkt === 'amazon.nl' ? 'nl' : 'de';
    const merged = {};
    for (const ph of CACHE_PHASES) {
      Object.assign(merged, readJson(`output/${ph}/product_checks_amazon_${tag}.json`, {}));
    }
    for (const [asin, check] of Object.entries(merged)) {
      if (!check || !check.listed) continue;
      if (!check.hasAddCart) { rejected.no_buybox++; continue; }
      if (check.cannotShipNl) { rejected.nl_shipping_refused++; continue; }
      const title = String(check.title || '');
      if (!/\bstihl\b/i.test(title)) { rejected.not_stihl++; continue; }
      if (/\b(?:2|3|4|5|6|10)\s*(?:x|er|pack|st|x\b)\b|\bset\b/i.test(title) && !/kit/i.test(title)) { rejected.multipack_hint++; continue; }
      const nums = [...new Set((title.match(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g) || []).map(digits))];
      if (nums.length !== 1) { rejected.multi_mpn_title++; continue; }
      const pn = nums[0];
      if (!catalogSet.has(pn)) { rejected.unknown_part++; continue; }
      if (activeSlots.has(`${pn}|${mkt}`)) { rejected.already_active++; continue; }

      const rec = {
        part_number: pn,
        part_number_formatted: formatPart(pn),
        part_name: catalogNames.get(pn) || '',
        asin,
        marketplace: mkt,
        title: title.slice(0, 200),
        checked_at: check.checked_at || null,
        from_phase_cache: true
      };
      matches.push(rec);
      if (!byPart.has(pn)) byPart.set(pn, { part_number: pn, part_number_formatted: formatPart(pn), part_name: catalogNames.get(pn) || '', group: 'LISTING_TITLE_MPN_MATCH', component_type: 'UNKNOWN', in_gsc_queue: scoped.has(pn), leads: [] });
      const entry = byPart.get(pn);
      if (!entry.leads.some(l => l.asin === asin && l.marketplace === mkt)) entry.leads.push({ asin, marketplace: mkt });
    }
  }

  // Write each accepted listing as an explicit lead for the part it names.
  for (const mkt of ['amazon.nl', 'amazon.de']) {
    const tag = mkt === 'amazon.nl' ? 'nl' : 'de';
    const searchPath = `${PHASE_OUT_DIR}/search_hits_amazon_${tag}.json`;
    const searches = readJson(searchPath, {});
    for (const m of matches.filter(x => x.marketplace === mkt)) {
      const rec = searches[m.part_number] || {
        part: m.part_number,
        marketplace: mkt,
        query: 'dp-title-mpn',
        queries_tried: [],
        checked_at: new Date().toISOString(),
        hits: []
      };
      if (!(rec.hits || []).some(h => h.asin === m.asin)) {
        rec.hits = [...(rec.hits || []), {
          asin: m.asin,
          title: m.title,
          sponsored: false,
          has_price: true,
          delivery: '',
          matched_query: 'dp-title-mpn',
          matched_strategy: STRATEGY
        }];
      }
      if (!rec.queries_tried?.includes('dp-title-mpn')) {
        rec.queries_tried = [...(rec.queries_tried || []), 'dp-title-mpn'];
      }
      rec.checked_at = new Date().toISOString();
      searches[m.part_number] = rec;
    }
    writeJsonAtomic(path.join(ROOT, searchPath), searches);
  }

  queue.listing_title_mpn_matches = [...byPart.values()]
    .sort((a, b) => b.leads.length - a.leads.length || a.part_number.localeCompare(b.part_number));
  queue.listing_title_mpn_matches_summary = {
    generated_at: new Date().toISOString(),
    strategy: STRATEGY,
    parts: queue.listing_title_mpn_matches.length,
    leads: matches.length,
    nl_leads: matches.filter(m => m.marketplace === 'amazon.nl').length,
    de_leads: matches.filter(m => m.marketplace === 'amazon.de').length,
    parts_already_in_gsc_queue: queue.listing_title_mpn_matches.filter(x => x.in_gsc_queue).length,
    rejected
  };
  writeJsonAtomic(queuePath, queue);
  writeJsonAtomic(path.join(OUT, 'listing_title_mpn_matches.json'), {
    summary: queue.listing_title_mpn_matches_summary,
    matches
  });

  console.log(JSON.stringify(queue.listing_title_mpn_matches_summary, null, 2));
}

main();
