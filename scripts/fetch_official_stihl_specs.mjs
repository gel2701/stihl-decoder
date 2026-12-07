import fs from 'fs';

const db = JSON.parse(fs.readFileSync('data/stihl_database.json', 'utf8'));
const reg = JSON.parse(fs.readFileSync('data/verified_technical_specifications_registry.json', 'utf8'));
const existingPath = 'data/candidate_evidence/official_stihl_web_specs.json';
const existing = fs.existsSync(existingPath) ? (JSON.parse(fs.readFileSync(existingPath, 'utf8')).models || {}) : {};

const bl = fs.existsSync('data/verified_specs_backlog.json') ? JSON.parse(fs.readFileSync('data/verified_specs_backlog.json', 'utf8')) : { unresolved_models: [] };
const backlogSet = new Set((bl.unresolved_models || []).map(u => u.slug));
// Targets: all backlog models + any model missing web specs (prioritizing backlog & partial models first!)
const targets = [
  ...db.models.filter(m => backlogSet.has(m.slug) && !existing[m.slug]),
  ...db.models.filter(m => !backlogSet.has(m.slug) && !existing[m.slug])
];

const sites = [
  ['nl', 'https://www.stihl.nl/sitemap.xml'],
  ['be', 'https://www.stihl.be/nl/sitemap.xml'],
  ['be_fr', 'https://www.stihl.be/fr/sitemap.xml'],
  ['ch', 'https://www.stihl.ch/de/sitemap.xml'],
  ['de', 'https://www.stihl.de/sitemap.xml'],
  ['uk', 'https://www.stihl.co.uk/sitemap.xml'],
  ['ie', 'https://www.stihl.ie/sitemap.xml'],
  ['fr', 'https://www.stihl.fr/sitemap.xml'],
  ['at', 'https://www.stihl.at/sitemap.xml'],
  ['au', 'https://www.stihl.com.au/sitemap.xml'],
  ['nz', 'https://www.stihl.co.nz/sitemap.xml'],
  ['es', 'https://www.stihl.es/sitemap.xml'],
  ['it', 'https://www.stihl.it/sitemap.xml'],
  ['pl', 'https://www.stihl.pl/sitemap.xml'],
  ['se', 'https://www.stihl.se/sitemap.xml'],
  ['ca_en', 'https://www.stihl.ca/en/sitemap.xml'],
  ['dk', 'https://www.stihl.dk/sitemap.xml'],
  ['pt', 'https://www.stihl.pt/sitemap.xml'],
  ['ro', 'https://www.stihl.ro/sitemap.xml'],
  ['no', 'https://www.stihl.no/sitemap.xml'],
  ['fi', 'https://www.stihl.fi/sitemap.xml'],
  ['hu', 'https://www.stihl.hu/sitemap.xml'],
  ['za', 'https://www.stihl.co.za/sitemap.xml'],
  ['cz', 'https://www.stihl.cz/sitemap.xml'],
  ['sk', 'https://www.stihl.sk/sitemap.xml'],
  ['hr', 'https://www.stihl.hr/sitemap.xml'],
  ['si', 'https://www.stihl.si/sitemap.xml'],
  ['gr', 'https://www.stihl.gr/sitemap.xml'],
  ['bg', 'https://www.stihl.bg/sitemap.xml'],
  ['in', 'https://www.stihl.in/sitemap.xml'],
  ['my', 'https://www.stihl.com.my/sitemap.xml'],
  ['co', 'https://www.stihl.com.co/sitemap.xml'],
  ['pe', 'https://www.stihl.com.pe/sitemap.xml'],
  ['ec', 'https://www.stihl.com.ec/sitemap.xml'],
  ['jp', 'https://www.stihl.co.jp/sitemap.xml'],
  ['tr', 'https://www.stihl.com.tr/sitemap.xml'],
  ['cl', 'https://www.stihl.cl/sitemap.xml'],
  ['mx', 'https://www.stihl.com.mx/sitemap.xml'],
  ['br', 'https://www.stihl.com.br/sitemap.xml'],
  ['ar', 'https://www.stihl.com.ar/sitemap.xml']
];

const sitemaps = {};
await Promise.all(sites.map(async ([k, u]) => {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) return;
    const xml = await r.text();
    sitemaps[k] = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).filter(x => /\/p\/|\/products\//.test(x));
  } catch {}
}));
console.log('Loaded regional STIHL sitemaps:', Object.keys(sitemaps).length);

function verifyH1MatchesModel(h1, modelName) {
  const hNorm = String(h1 || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const mTokens = modelName.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(/\s+/);
  // Prevent MSA 120 matching MSA 140, or GTA 26 matching GTA 40, or FS 400 matching MS 400!
  if (mTokens.length >= 2) {
    const core = mTokens.slice(0, 2).join('\\s*');
    return new RegExp(`\\b${core}(?:\\b|\\s|[A-Z])`, 'i').test(hNorm) &&
           new RegExp(`\\b${mTokens[0]}\\s*${mTokens[1]}(?:[^0-9]|$)`, 'i').test(hNorm);
  }
  return new RegExp(`\\b${mTokens[0]}(?:[^0-9]|$)`, 'i').test(hNorm);
}

const candidatesBySlug = new Map();
for (const m of targets) {
  const tokens = m.model_name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/);
  const hyphen = tokens.join('-');
  const joined = tokens.join('');
  const urls = [];
  for (const [lang, list] of Object.entries(sitemaps)) {
    const matches = list.filter(u => new RegExp(`(?:-|\\/)(?:${hyphen}|${joined})(?:-|\\/|$)`).test(u.toLowerCase()));
    matches.sort((a, b) => (a.includes('set-') || a.includes('accu-') || a.includes('kit-') ? 1 : 0) - (b.includes('set-') || b.includes('accu-') || b.includes('kit-') ? 1 : 0) || a.length - b.length);
    for (const u of matches.slice(0, 4)) urls.push({ lang, url: u });
  }
  if (urls.length > 0) candidatesBySlug.set(m.slug, { model: m, urls });
}
console.log('Additional target models to fetch:', candidatesBySlug.size);

const results = { ...existing };
const entries = [...candidatesBySlug.entries()];
const CONCURRENCY = 10;
let idx = 0;

async function worker() {
  while (idx < entries.length) {
    const [slug, item] = entries[idx++];
    for (const { lang, url } of item.urls) {
      try {
        const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (!r.ok) continue;
        const html = await r.text();
        const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
          || html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i)?.[1]?.trim()
          || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
          || '';
        if (!verifyH1MatchesModel(h1, item.model.model_name)) continue;
        const tbl = html.match(/<table[^>]*data-test-id="pdp-spec-tech-table"[^>]*>([\s\S]*?)<\/table>/i)?.[1] || '';
        if (!tbl) continue;
        const rows = [...tbl.matchAll(/<tr[^>]*>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi)].map(r => [
          r[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
          r[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        ]);
        if (rows.length > 0) {
          results[slug] = { model_name: item.model.model_name, slug, lang, url, h1, rows, fetched_at: new Date().toISOString() };
          break;
        }
      } catch {}
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
fs.writeFileSync(existingPath, JSON.stringify({ generated_at: new Date().toISOString(), count: Object.keys(results).length, models: results }, null, 2));
console.log('Total official STIHL web spec models now cached:', Object.keys(results).length);
