#!/usr/bin/env node
/**
 * scripts/phase117_link_verification.mjs
 *
 * Phase 117 — verify every Amazon offer that Phase 116 activated, on the live
 * STIHLDecoder part page. It reads only our own pages: no Amazon page is
 * fetched and nothing is scraped.
 *
 * Per offer it checks:
 *   1. the part page answers HTTP 200,
 *   2. at least one direct Amazon product link is on the page,
 *   3. every direct link uses its own marketplace domain and that market's tag,
 *   4. the offer's ASIN is one of those direct links (VISIBLE_PRIMARY) or the
 *      page shows a different active Amazon offer of the same part
 *      (COVERED_BY_OTHER_OFFER, by design one Amazon button per page),
 *   5. a search link is still present,
 *   6. the page carries no error marker,
 *   7. no direct link is duplicated and none is missing its tag.
 *
 * Usage:
 *   node scripts/phase117_link_verification.mjs
 *   node scripts/phase117_link_verification.mjs --releases phase116
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const outputArg = args.indexOf('--out');
const outName = outputArg >= 0 ? String(args[outputArg + 1] || 'link_verification') : 'link_verification';
const baseUrl = process.env.STIHL_PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase117');
fs.mkdirSync(outDir, { recursive: true });

const TAGS = {
  'amazon.nl': process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  'amazon.de': process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21'
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// The offers to verify: every ACTIVE offer of the Phase 116 activation runs.
const offers = [];
const productionDir = path.join(projectRoot, 'output', 'phase116', 'production');
for (const file of fs.readdirSync(productionDir).filter(name => /^activate_116a\d+\.json$/.test(name))) {
  const doc = readJson(path.join(productionDir, file));
  for (const result of (doc?.response?.results || [])) {
    if (result.status !== 'ACTIVE') continue;
    offers.push({
      part_number: result.part_number,
      asin: result.asin,
      marketplace: result.marketplace,
      activation_at: result.activation?.at || null,
      kill_switch_id: result.activation?.kill_switch_id || null,
      release: file.replace('activate_', '').replace('.json', '')
    });
  }
}
// A repeated run must not check the same offer twice.
const unique = [];
const seen = new Set();
for (const offer of offers) {
  const key = `${offer.part_number}|${offer.marketplace}|${offer.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  unique.push(offer);
}

function parseLinks(html) {
  const direct = [];
  for (const match of html.matchAll(/href="(https:\/\/(?:www\.)?(amazon\.nl|amazon\.de)\/(?:dp|gp\/product)\/([A-Z0-9]{10})[^"]*)"/g)) {
    const url = match[1];
    const tag = (url.match(/[?&]tag=([^&"]+)/) || [])[1] || null;
    direct.push({ url, marketplace: `amazon.${match[2].split('.')[1]}`, asin: match[3], tag });
  }
  const search = [];
  for (const match of html.matchAll(/href="(https:\/\/(?:www\.)?amazon\.(?:nl|de)\/s\?[^"]*)"/g)) {
    search.push(match[1]);
  }
  // The same offer appears twice on a page (visible button + structured data).
  // That is one link, so identical URLs are collapsed before the checks.
  const uniqueDirect = [...new Map(direct.map(link => [link.url, link])).values()];
  return { direct: uniqueDirect, search: [...new Set(search)] };
}

const results = [];
for (const offer of unique) {
  const url = `${baseUrl}/onderdeelnummer/${offer.part_number}/`;
  let status = null;
  let html = '';
  let fetchError = null;
  try {
    const response = await fetch(url, { redirect: 'follow' });
    status = response.status;
    html = await response.text();
  } catch (error) {
    fetchError = String(error.message || error);
  }
  const { direct, search } = parseLinks(html);
  const expectedTag = TAGS[offer.marketplace] || null;
  const matching = direct.filter(link => link.asin === offer.asin && link.marketplace === offer.marketplace);
  const withTag = matching.filter(link => link.tag === expectedTag);
  const wrongTag = direct.filter(link => link.tag !== TAGS[link.marketplace]);
  const duplicateAsins = direct.map(link => `${link.marketplace}|${link.asin}`).filter((value, index2, list) => list.indexOf(value) !== index2);
  const errorMarker = /<title>\s*(?:404|500|Fout|Error)/i.test(html) || /Interne fout|Internal Server Error/i.test(html);
  const problems = [];
  if (status !== 200) problems.push(`HTTP_${status || 'FETCH_ERROR'}`);
  if (fetchError) problems.push('PAGE_FETCH_FAILED');
  if (errorMarker) problems.push('PAGE_ERROR_MARKER');
  if (direct.length === 0) problems.push('NO_DIRECT_AMAZON_LINK');
  if (wrongTag.length > 0) problems.push('AFFILIATE_TAG_MISMATCH');
  if (search.length === 0) problems.push('SEARCH_LINK_MISSING');
  if (direct.some(link => !link.tag)) problems.push('ASIN_LINK_WITHOUT_TAG');
  if (duplicateAsins.length > 0) problems.push('DUPLICATE_DIRECT_LINK');
  const visibility = matching.length > 0 ? 'VISIBLE_PRIMARY' : (direct.length > 0 ? 'COVERED_BY_OTHER_OFFER' : 'NOT_VISIBLE');
  results.push({
    visibility,
    part_number: offer.part_number,
    asin: offer.asin,
    marketplace: offer.marketplace,
    release: offer.release,
    activation_at: offer.activation_at,
    page: url,
    http_status: status,
    direct_link: withTag[0]?.url || matching[0]?.url || (direct[0]?.url ?? null),
    direct_link_tag: withTag[0]?.tag || matching[0]?.tag || null,
    expected_tag: expectedTag,
    search_link_present: search.length > 0,
    duplicate_direct_links: matching.length > 1,
    status: problems.length === 0 ? 'OK' : 'PROBLEM',
    problems
  });
  process.stdout.write(`.`);
}
process.stdout.write('\n');

const summary = {
  phase: 'PHASE117',
  generated_at: new Date().toISOString(),
  base_url: baseUrl,
  offers_checked: results.length,
  ok: results.filter(row => row.status === 'OK').length,
  problems: results.filter(row => row.status !== 'OK').length,
  visible_primary: results.filter(row => row.visibility === 'VISIBLE_PRIMARY').length,
  covered_by_other_offer: results.filter(row => row.visibility === 'COVERED_BY_OTHER_OFFER').length,
  not_visible: results.filter(row => row.visibility === 'NOT_VISIBLE').length,
  by_marketplace: {
    'amazon.nl': results.filter(row => row.marketplace === 'amazon.nl').length,
    'amazon.de': results.filter(row => row.marketplace === 'amazon.de').length
  },
  problem_codes: results.flatMap(row => row.problems).reduce((acc, code) => {
    acc[code] = (acc[code] || 0) + 1;
    return acc;
  }, {}),
  results
};

fs.writeFileSync(path.join(outDir, `${outName}.json`), JSON.stringify(summary, null, 2) + '\n', 'utf8');
fs.writeFileSync(
  path.join(outDir, `${outName}.md`),
  [
    '# Phase 117 — live buy-link verification',
    '',
    `Checked: ${summary.generated_at} · ${summary.offers_checked} offers (${summary.by_marketplace['amazon.nl']} NL, ${summary.by_marketplace['amazon.de']} DE)`,
    `Correct: **${summary.ok}** · problems: **${summary.problems}**`,
    `Visible as the page's own direct link: **${summary.visible_primary}** · same part shows another Amazon offer: **${summary.covered_by_other_offer}** · no direct link at all: **${summary.not_visible}**`,
    '',
    '| Part | ASIN | Market | HTTP | Direct link | Tag | Status |',
    '| --- | --- | --- | ---: | --- | --- | --- |',
    ...results.map(row => `| ${row.part_number} | ${row.asin} | ${row.marketplace} | ${row.http_status ?? ''} | ${row.direct_link ? 'yes' : 'no'} | ${row.direct_link_tag || ''} | ${row.status}${row.problems.length ? ` (${row.problems.join(', ')})` : ''} |`),
    ''
  ].join('\n') + '\n',
  'utf8'
);

console.log(JSON.stringify({
  offers_checked: summary.offers_checked,
  ok: summary.ok,
  problems: summary.problems,
  visible_primary: summary.visible_primary,
  covered_by_other_offer: summary.covered_by_other_offer,
  not_visible: summary.not_visible,
  by_marketplace: summary.by_marketplace,
  problem_codes: summary.problem_codes
}, null, 2));
