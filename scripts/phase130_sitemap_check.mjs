#!/usr/bin/env node
/**
 * scripts/phase130_sitemap_check.mjs
 *
 * Read-only Phase 130 sitemap / indexation measurement. Opens only own-site
 * sitemap XML and robots meta; never opens an affiliate link and never calls
 * eBay. Writes output/phase130/sitemap_indexation_check.json.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const BASE = 'https://www.stihldecoder.nl';
const OUT_PATH = path.join(projectRoot, 'output', 'phase130', 'sitemap_indexation_check.json');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(projectRoot, rel), 'utf8'));
const fetchText = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'STIHLDecoder-Phase130-Sitemap/1.0 (read-only)' } });
  return { status: res.status, text: await res.text() };
};
const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
const partFromUrl = (url, marker) => {
  if (!url.includes(marker)) return null;
  const match = url.match(/(\d{11})/);
  return match ? match[1] : null;
};

const wave7 = readJson('data/seo/part_indexation_wave7.json');
const wave7Added = Array.isArray(wave7.incremental?.new_parts)
  ? wave7.incremental.new_parts.map(String)
  : [];
const receipt = readJson('output/phase130/ebay_import_receipt.json');
const before = readJson('output/phase130/buyable_before.json');
const beforeBuyable = new Set((before.buyable_part_numbers || []).map(String));
const phase130NewParts = [...new Set((receipt.imported || [])
  .map((row) => String(row.part_number || '').replace(/[^0-9]/g, ''))
  .filter((part) => part && !beforeBuyable.has(part)))];
const phase130NewSet = new Set(phase130NewParts);
const phase130Wave7Added = wave7Added.filter((part) => phase130NewSet.has(part));

const index = await fetchText(`${BASE}/sitemap.xml`);
const nlSitemap = await fetchText(`${BASE}/sitemap-nl.xml`);
const deSitemap = await fetchText(`${BASE}/de/sitemap.xml`);
const nlLocs = locs(nlSitemap.text);
const deLocs = locs(deSitemap.text);
const nlParts = new Set(nlLocs.map((url) => partFromUrl(url, '/onderdeelnummer/')).filter(Boolean));
const deParts = new Set(deLocs.map((url) => partFromUrl(url, '/ersatzteil/')).filter(Boolean));

const summary = {
  schema_version: 'phase130-sitemap-indexation-check-v1',
  phase: '130',
  generated_at: new Date().toISOString(),
  affiliate_links_opened: false,
  sitemap_index: { status: index.status, children: locs(index.text) },
  sitemaps: {
    nl: { status: nlSitemap.status, urls: nlLocs.length, part_urls: nlLocs.filter((url) => url.includes('/onderdeelnummer/')).length, unique_parts: nlParts.size },
    de: { status: deSitemap.status, urls: deLocs.length, part_urls: deLocs.filter((url) => url.includes('/ersatzteil/')).length, unique_parts: deParts.size }
  },
  wave7: {
    existing_preserved: wave7.incremental?.existing_preserved ?? null,
    new_added: wave7Added.length,
    enabled_total: (wave7.parts || []).filter((part) => part.enabled === true).length,
    projected_total_indexable: wave7.projected_total_indexable ?? null,
    in_nl_sitemap: wave7Added.filter((part) => nlParts.has(part)).length,
    in_de_sitemap: wave7Added.filter((part) => deParts.has(part)).length,
    phase130_new_parts_added: phase130Wave7Added.length,
    phase130_new_parts_added_in_nl_sitemap: phase130Wave7Added.filter((part) => nlParts.has(part)).length,
    phase130_new_parts_added_in_de_sitemap: phase130Wave7Added.filter((part) => deParts.has(part)).length
  },
  phase130_new_buyable_parts: {
    total: phase130NewParts.length,
    in_nl_sitemap: phase130NewParts.filter((part) => nlParts.has(part)).length,
    in_de_sitemap: phase130NewParts.filter((part) => deParts.has(part)).length,
    in_neither_sitemap: phase130NewParts.filter((part) => !nlParts.has(part) && !deParts.has(part)).length
  }
};
fs.writeFileSync(OUT_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
