import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { resolveStorageRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { parseSiteStripe } from '../src/affiliate/AmazonSiteStripeCandidate.js';

export { parseSiteStripe };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = key => args.includes(key) ? args[args.indexOf(key) + 1] : null;
const file = option('--file');
const store = resolveStorageRoot();
const destination = path.join(store.root, 'amazon_sitestripe_candidates.json');
const registry = JSON.parse(fs.readFileSync(path.join(root, 'data/affiliate/verified_amazon_registry.json'), 'utf8'));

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
