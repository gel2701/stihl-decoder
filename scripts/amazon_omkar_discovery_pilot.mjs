#!/usr/bin/env node
/**
 * Isolated Omkar Amazon scraper discovery pilot. Never modifies registries.
 * Input: Omkar /search JSON; HTTP mode requires explicit authorization.
 * Any found item remains NEEDS_EVIDENCE: scraped listings cannot satisfy
 * independent ASIN identity, product compatibility, shipping or affiliate terms.
 */
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const allowed = new Set(['amazon.nl', 'amazon.de']);
const host = { NL: 'amazon.nl', DE: 'amazon.de' };
const asinRe = /^[A-Z0-9]{10}$/;
const clean = value => String(value ?? '').replace(/[^0-9]/g, '');
const titleNumbers = title => [...String(title || '').matchAll(/(?<!\d)\d(?:[\s-]*\d){10}(?!\d)/g)].map(m => clean(m[0]));
export function candidatesFromOmkar(data, partNumber, marketplace) {
  const part = clean(partNumber);
  if (!/^\d{11}$/.test(part)) throw new Error('Part number must contain exactly 11 digits');
  if (!allowed.has(marketplace)) throw new Error('Unsupported marketplace');
  const results = Array.isArray(data?.results) ? data.results : [];
  const seen = new Set();
  return results.flatMap(row => {
    const asin = String(row?.asin || '').toUpperCase();
    if (!asinRe.test(asin) || seen.has(asin) || row?.is_sponsored) return [];
    seen.add(asin);
    const title = String(row?.title || '').trim();
    const numbers = titleNumbers(title);
    const exact = numbers.includes(part);
    const conflicting = numbers.some(n => n !== part);
    return [{
      part_number: part, marketplace, asin, product_title: title,
      brand: typeof row?.brand === 'string' ? row.brand : null,
      listing_url: `https://www.${marketplace}/dp/${asin}`,
      discovery_source: 'omkar_scraper_unverified',
      discovery_match: exact && !conflicting ? 'EXACT_TITLE_NUMBER' :
        conflicting ? 'CONFLICTING_TITLE_NUMBER' : 'SEARCH_RESULT_ONLY',
      status: 'NEEDS_EVIDENCE',
      required_follow_up: [
        'independent_exact_ASIN_identity',
        'manufacturer_MPN_and_product_type',
        'Two_Gate_and_historical_mismatches',
        'marketplace_authorization_and_delivery'
      ]
    }];
  });
}

function arg(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; }
async function main() {
  const part = arg('--part'), market = arg('--marketplace'), input = arg('--input');
  if (!part || !allowed.has(market) || (input && process.argv.includes('--live'))) {
    throw new Error('Usage: --part <11digits> --marketplace amazon.nl|amazon.de [--input file.json | --live --authorized]');
  }
  let data;
  if (input) {
    data = JSON.parse(await fs.readFile(input, 'utf8'));
  } else if (process.argv.includes('--live') && process.argv.includes('--authorized') &&
             process.env.AMAZON_SCRAPER_AUTHORIZED === '1') {
    // Loopback only: a separately operated, authorized Omkar API is required.
    const country = market === 'amazon.nl' ? 'NL' : 'DE';
    const url = new URL('http://127.0.0.1:8000/search');
    url.searchParams.set('query', part);
    url.searchParams.set('country', country);
    url.searchParams.set('page', '1');
    const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`Omkar API HTTP ${response.status}`);
    data = await response.json();
  } else {
    throw new Error('Default is offline: supply --input. Live mode requires --live --authorized and AMAZON_SCRAPER_AUTHORIZED=1');
  }
  const candidates = candidatesFromOmkar(data, part, market);
  console.log(JSON.stringify({ schema: 'omkar_discovery_pilot_v1', readonly: true,
    marketplace: market, part_number: clean(part), result_count: candidates.length,
    exact_title: candidates.filter(c => c.discovery_match === 'EXACT_TITLE_NUMBER').length,
    candidates }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
