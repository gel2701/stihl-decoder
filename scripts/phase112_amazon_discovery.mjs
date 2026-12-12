import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { AmazonDiscoveryAdapter } from '../src/affiliate/AmazonDiscoveryAdapter.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const dir = path.join(root, 'output/phase112_amazon_discovery');
const catalog = read('data/parts_catalog.json').parts;
const amazon = read('data/affiliate/verified_amazon_registry.json').offers;
const ebay = read('data/affiliate/ebay_offers.json').offers;
const amazonParts = new Set(amazon.filter(o => o.status === 'ACTIVE').map(o => o.part_number));
const ebayParts = new Set(ebay.filter(o => o.status === 'ACTIVE').map(o => o.part_number));
const searched = { 'amazon.nl': new Set(), 'amazon.de': new Set() };
const oldAsins = new Set(amazon.map(o => `${o.marketplace}|${o.asin}`));
const oldTriples = new Set(amazon.map(o => `${o.part_number}|${o.marketplace}|${o.asin}`));
for (const phase of fs.readdirSync(path.join(root, 'output')).filter(name => /^phase/i.test(name))) {
  for (const [market, tag] of [['amazon.nl', 'nl'], ['amazon.de', 'de']]) {
    for (const type of ['search_hits', 'product_checks']) {
      const file = path.join(root, 'output', phase, `${type}_amazon_${tag}.json`);
      if (!fs.existsSync(file)) continue;
      for (const [key, record] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) {
        if (type === 'search_hits') {
          const part = PartNormalizer.normalizePartNumber(key);
          if (part) searched[market].add(part);
          for (const hit of record?.hits || []) if (hit?.asin) {
            oldAsins.add(`${market}|${hit.asin}`);
            if (part) oldTriples.add(`${part}|${market}|${hit.asin}`);
          }
        } else oldAsins.add(`${market}|${key}`);
      }
    }
  }
}
const historical = read('output/phase112_wave6/GSC_COMMERCIAL_WORKQUEUE.json').priority_zero_link_top500;
const scores = new Map(historical.map(item => [item.part_number, item.score]));
const priority = ['ms_201', 'ms_261', 'ms_880', 'fs_90', 'ms_200'];
const models = new Map();
const fitments = read('data/model_part_fitments.json');
for (const shard of fitments.shard_files) {
  const lines = zlib.gunzipSync(fs.readFileSync(path.join(root, 'data', shard))).toString('utf8').split('\n');
  for (const line of lines) {
    if (!line) continue;
    const item = JSON.parse(line);
    if (priority.includes(item.canonical_model_id)) {
      if (!models.has(item.part_number)) models.set(item.part_number, new Set());
      models.get(item.part_number).add(item.canonical_model_id);
    }
  }
}
const available = catalog.filter(p => !amazonParts.has(p.part_number) && !ebayParts.has(p.part_number) &&
  !searched['amazon.nl'].has(p.part_number) && !searched['amazon.de'].has(p.part_number));
available.sort((a, b) => {
  const rank = item => Math.min(priority.length, ...[...(models.get(item.part_number) || [])].map(model => priority.indexOf(model)));
  return rank(a) - rank(b) || (scores.get(b.part_number) || 0) - (scores.get(a.part_number) || 0) || a.part_number.localeCompare(b.part_number);
});
const selected = available.slice(0, 500).map(p => ({
  part_number: p.part_number, part_name: p.part_name, models: [...(models.get(p.part_number) || [])],
  prior_queue_score: scores.get(p.part_number) || 0,
  queries: [
    { strategy: 'OEM_EXACT', query: `STIHL ${p.part_number}` },
    { strategy: 'OEM_SPACED', query: `STIHL ${p.part_number.slice(0, 4)} ${p.part_number.slice(4, 7)} ${p.part_number.slice(7)}` },
    { strategy: 'OEM_HYPHEN', query: `STIHL ${p.part_number.slice(0, 4)}-${p.part_number.slice(4, 7)}-${p.part_number.slice(7)}` },
    { strategy: 'NAME_AND_OEM', query: `${p.part_name} ${p.part_number}` }
  ]
}));
if (selected.length !== 500) throw new Error('INSUFFICIENT_UNSEARCHED_PARTS');
if (process.argv.includes('--live')) throw new Error('LIVE_DISCOVERY_REQUIRES_DOCUMENTED_DATA_RIGHTS_AND_APPROVED_BUDGET');
const adapter = new AmazonDiscoveryAdapter();
const sources = Object.fromEntries(['amazon.nl', 'amazon.de'].map(market => [market, adapter.availability(market)]));
const results = [];
const discovered = [];
for (const item of selected) for (const market of ['amazon.nl', 'amazon.de']) {
  const info = sources[market];
  if (!info.available) {
    results.push({ part_number: item.part_number, marketplace: market, status: 'SOURCE_UNAVAILABLE', attempted_queries: 0 });
    continue;
  }
  results.push({ part_number: item.part_number, marketplace: market, status: 'NOT_EXECUTED_AUTHORIZATION_UNCONFIRMED', attempted_queries: 0 });
}
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'selected_500.json'), JSON.stringify({ catalog_total: catalog.length, repo_zero_link_parts: catalog.length - new Set([...amazonParts, ...ebayParts]).size, searched_nl: searched['amazon.nl'].size, searched_de: searched['amazon.de'].size, selected }, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'batch.json'), JSON.stringify({ sources, results, metrics: { selected: selected.length, actually_searched: 0, live_queries: 0, historical_asins: oldAsins.size, historical_triples: oldTriples.size, new_asins: discovered.length, new_active: 0 } }, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'new_candidates.json'), JSON.stringify({ candidates: discovered }, null, 2) + '\n');
console.log(JSON.stringify({ selected: selected.length, zero_link_snapshot: catalog.length - new Set([...amazonParts, ...ebayParts]).size, sources, new_asins: discovered.length }));
