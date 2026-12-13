import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { resolveStorageRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = key => args.includes(key) ? args[args.indexOf(key) + 1] : null;
const file = option('--file');
const store = resolveStorageRoot();
const destination = path.join(store.root, 'amazon_sitestripe_candidates.json');
const registry = JSON.parse(fs.readFileSync(path.join(root, 'data/affiliate/verified_amazon_registry.json'), 'utf8'));

export function parseSiteStripe(item) {
  const part = PartNormalizer.normalizePartNumber(item?.part_number);
  if (!part || !PartCatalogResolver.resolvePartNumber(part)) throw new Error('INVALID_CANONICAL_PART');
  let url;
  try { url = new URL(item.url); } catch { throw new Error('INVALID_URL'); }
  if (url.protocol !== 'https:' || !['www.amazon.nl', 'www.amazon.de'].includes(url.hostname) || url.username || url.password || url.port || url.hash) throw new Error('INVALID_MARKETPLACE_URL');
  const market = url.hostname.slice(4);
  const tag = process.env[market === 'amazon.nl' ? 'AMAZON_ASSOCIATE_TAG_NL' : 'AMAZON_ASSOCIATE_TAG_DE'];
  if (!tag || url.searchParams.get('tag') !== tag) throw new Error('AFFILIATE_TAG_MISMATCH');
  const asin = url.pathname.match(/^\/(?:dp|gp\/product)\/([A-Z0-9]{10})\/?$/)?.[1];
  if (!asin || [...url.searchParams.keys()].some(key => key !== 'tag')) throw new Error('INVALID_ASIN_URL');
  const mismatch = checkHistoricalMismatch(part, asin, '', '');
  if (mismatch.isMismatch) throw new Error(`HISTORICAL_MISMATCH:${mismatch.record.id}`);
  return { part_number: part, marketplace: market, asin, source: 'MANUAL_SITESTRIPE_URL', status: 'ASIN_IDENTITY_UNVERIFIED',
    activation_status: 'NEEDS_EVIDENCE', missing_evidence: ['INDEPENDENT_ASIN_IDENTITY', 'PRODUCT_TYPE_AND_BRAND', 'TWO_GATE', 'SHIPPING_AND_AUTHORIZATION'] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (!file || !fs.existsSync(file)) throw new Error('INPUT_FILE_REQUIRED');
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(input) || input.length > 500) throw new Error('INVALID_BATCH');
  const prior = fs.existsSync(destination) ? JSON.parse(fs.readFileSync(destination, 'utf8')) : { candidates: [] };
  const existing = new Set(registry.offers.map(o => `${o.part_number}|${o.marketplace}|${o.asin}`));
  const candidates = new Map(prior.candidates.map(c => [`${c.part_number}|${c.marketplace}|${c.asin}`, c]));
  let added = 0;
  for (const raw of input) {
    const candidate = parseSiteStripe(raw);
    const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
    if (existing.has(key) || candidates.has(key)) continue;
    const gate = TwoGateVerifier.verifyOffer(candidate);
    if (gate.passed) throw new Error('UNEXPECTED_UNVERIFIED_ACTIVATION');
    candidates.set(key, candidate);
    added++;
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temp = `${destination}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ candidates: [...candidates.values()] }, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temp, destination);
  console.log(JSON.stringify({ added, pending: candidates.size, active: 0, persistent: store.persistent }));
}
