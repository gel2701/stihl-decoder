import fs from 'fs';

// Fetches ONLY genuine STIHL PDF pages (<div id="pf...">) from official STIHL instruction manuals.
// Determines the exact English "Specifications" printed page from cover/TOC (p=1..4) and extracts ONLY genuine #pf text.
const existingPath = 'data/candidate_evidence/official_manuals_web_specs.json';
const existingData = fs.existsSync(existingPath) ? JSON.parse(fs.readFileSync(existingPath, 'utf8')) : { models: {} };
const backlog = fs.existsSync('data/verified_specs_backlog.json') ? JSON.parse(fs.readFileSync('data/verified_specs_backlog.json', 'utf8')) : { unresolved_models: [] };

const hasUsableSpecText = (rec) => {
  const txt = (rec?.pages || []).map(p => p.text).join(' ');
  const hasLabel = /(?:Displacement|Hubraum|Cylinder\s*bore|Bohrung|Piston\s*stroke|Engine\s*power|Motor\s*power|Rated\s*voltage|Nominal\s*voltage|Power\s*supply|Power\s*consumption|Nennspannung|Motorleistung|Approved\s*batter(?:y|ies)|Container\s*capacity|Dry\s*weight|Operating\s*pressure)\s*:?/i.test(txt);
  const hasVal = /(?:\d+(?:[.,]\d+)?\s*(?:cm\s*³|cm\s*3|cc\b|kW|\d{3,4}\s*W\b|V\b|kg\b)|STIHL\s+(?:AK|AP|AS|AR)\b)/i.test(txt);
  return hasLabel && hasVal && txt.length >= 2500 && /\b(?:Specifications|Technische\s+Daten)\b/i.test(txt);
};

const manualOverrides = {
  'msa-120': ['msa-120-c-bq', 'msa-120-c-b', 'msa-120'],
  'msa-140': ['msa-140-c-bq', 'msa-140-c-b', 'msa-140'],
  'hsa-94': ['hsa-94-r', 'hsa-94-t', 'hsa-94'],
  'mse-140': ['mse-140-c', 'mse-140'],
  'mse-160': ['mse-160-c', 'mse-160'],
  'mse-180': ['mse-180-c', 'mse-180'],
  'mse-200': ['mse-200-c', 'mse-200'],
  'mse-210': ['mse-210-c-bq', 'mse-210-c', 'mse-210'],
  'mse-230': ['mse-230-c-bq', 'mse-230-c', 'mse-230'],
  'mse-170': ['mse-170-c-bq', 'mse-170-c', 'mse-170'],
  'mse-190': ['mse-190-c-bq', 'mse-190-c', 'mse-190'],
  'km-90': ['km-90-r', 'km-90'],
  'km-91': ['km-91-r', 'km-91'],
  'km-100': ['km-100-r', 'km-100'],
  'km-110': ['km-110-r', 'km-110'],
  'km-135': ['km-135-r', 'km-135'],
  'hl-90': ['hl-90-k', 'hl-90'],
  'hl-95': ['hl-95', 'hl-95-k'],
  'fr-85': ['fr-85', 'fr-85-t'],
  'fr-130': ['fr-130-t', 'fr-130'],
  'fs-50': ['fs-50-c-e', 'fs-50'],
  'fs-87': ['fs-87', 'fs-87-r'],
  'ms-192': ['ms-192-c-e', 'ms-192-t', 'ms-192'],
  'ms-193': ['ms-193-t', 'ms-193-c-e', 'ms-193'],
  'ms-251-c': ['ms-251-c-be', 'ms-251-c'],
  'ms-261-c-m': ['ms-261-c-m', 'ms-261'],
  'fc-96': ['fc-96', 'fc-111'],
  'fc-111': ['fc-111', 'fc-96'],
  'fs-410-c-m': ['fs-410-c-em', 'fs-410-c', 'fs-410'],
  'fs-311': ['fs-311'],
  'hse-41': ['hse-41', 'hse-42'],
  'hse-51': ['hse-51', 'hse-52'],
  'fse-65': ['fse-65'],
  'ts-360': ['ts-360'],
  'ms-362-c-m': ['ms-362-c-m', 'ms-362']
};

const SKIP_SLUGS = new Set(['hs-202']);
const reg = fs.existsSync('data/verified_technical_specifications_registry.json') ? JSON.parse(fs.readFileSync('data/verified_technical_specifications_registry.json', 'utf8')) : { models: {} };
const acresOnlySlugs = Object.entries(reg.models || {})
  .filter(([, entry]) => Object.values(entry.fields || {}).some(f => /acres|official_archival_specification/i.test(f.source_type || '') || /acres/i.test(f.locator || '')))
  .map(([slug, entry]) => ({ slug, model_name: entry.model_name }));

// Discover full directory of STIHL manuals on manuals.co.uk (?page=1..12)
const directorySlugs = [];
for (let dp = 1; dp <= 12; dp++) {
  try {
    const r = await fetch('https://www.manuals.co.uk/stihl' + (dp > 1 ? `?page=${dp}` : ''), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) break;
    const h = await r.text();
    const links = [...h.matchAll(/href="(?:https:\/\/www\.manuals\.co\.uk)?\/stihl\/([a-z0-9-]+)\/manual"/gi)].map(m => m[1]);
    if (links.length === 0) break;
    const before = directorySlugs.length;
    for (const l of links) if (!directorySlugs.includes(l)) directorySlugs.push(l);
    if (dp > 1 && directorySlugs.length === before) break;
  } catch { break; }
}
console.log('Discovered STIHL directory entries on manuals.co.uk:', directorySlugs.length);

const findDirSlugs = (slug) => {
  const base = slug.replace(/-c-m$|-c-e$|-c-b$|-c$/, '');
  const exact = directorySlugs.filter(d => d === slug || d.startsWith(`${slug}-`));
  const baseHits = directorySlugs.filter(d => d === base || d.startsWith(`${base}-`));
  return [...new Set([...(manualOverrides[slug] || []), ...exact, ...baseHits, slug, `${slug}-c`, `${slug}-r`, `${slug}-t`])];
};

const targets = [];
for (const u of backlog.unresolved_models || []) {
  if (SKIP_SLUGS.has(u.slug)) continue;
  if (existingData.models?.[u.slug] && hasUsableSpecText(existingData.models[u.slug])) continue;
  targets.push([u.slug, u.model_name, findDirSlugs(u.slug)]);
}
// Upgrade Acres-only historic models with official third-party-hosted STIHL manuals where available
for (const a of acresOnlySlugs) {
  if (existingData.models?.[a.slug] && hasUsableSpecText(existingData.models[a.slug])) continue;
  const dirMatches = directorySlugs.filter(d => d === a.slug || d.startsWith(`${a.slug}-`));
  if (dirMatches.length > 0 && !targets.some(t => t[0] === a.slug)) {
    targets.push([a.slug, a.model_name, dirMatches]);
  }
}
for (const [k, rec] of Object.entries(existingData.models || {})) {
  if (!hasUsableSpecText(rec) && !targets.some(t => t[0] === k) && !SKIP_SLUGS.has(k)) {
    targets.push([k, rec.model_name, findDirSlugs(k)]);
  }
}
console.log('Targeting manuals.co.uk specs for', targets.length, 'unresolved/incomplete/upgrade models...');

function decodePlus29IfNeeded(str) {
  if (!/6SHFLILFDWLRQV|7HFKQLFDO|67,+/i.test(str) && (str.match(/[\x03-\x1F]/g) || []).length < 2) return str;
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    out += (c >= 3 && c <= 97) ? String.fromCharCode(c + 29) : str[i];
  }
  return out;
}

function extractStrictPdfPfText(html) {
  const pfIdx = html.indexOf('id="pf');
  if (pfIdx < 0) return '';
  const tail = html.slice(pfIdx, pfIdx + 450000);
  const stopIdx = tail.search(/id="sidebar|id="page-container"\s*<\/div>|Need help\?|Do you have a particular question|<footer/i);
  const slice = stopIdx > 0 ? tail.slice(0, stopIdx) : tail;
  const afterTag = slice.slice(slice.indexOf('>') + 1);
  const raw = afterTag
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&amp;|&quot;|&apos;/g, (m) => ({ '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&apos;': "'" }[m] || ' '))
    .replace(/\s+/g, ' ')
    .trim();
  if (/Need help\?|Frequently Asked Questions/i.test(raw)) return '';
  return decodePlus29IfNeeded(raw);
}

const results = { ...(existingData.models || {}) };
let idx = 0;
const CONCURRENCY = 6;

async function worker() {
  while (idx < targets.length) {
    const [slug, modelName, urlSlugs] = targets[idx++];
    for (const us of urlSlugs) {
      const baseUrl = `https://www.manuals.co.uk/stihl/${us}/manual`;
      try {
        const r1 = await fetch(baseUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
        if (!r1.ok) continue;
        const h1Html = await r1.text();
        const titleH1 = h1Html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g,' ').trim() || '';
        const coreTokens = modelName.toUpperCase().split(/\s+/);
        const coreMatchRx = coreTokens.length >= 2
          ? new RegExp(`\\b${coreTokens[0]}\\s*${coreTokens[1]}(?:[^0-9]|$)`, 'i')
          : new RegExp(`\\b${coreTokens[0]}(?:[^0-9]|$)`, 'i');
        if (!coreMatchRx.test(titleH1)) continue;

        const pageCountM = h1Html.match(/English\s*-\s*(\d+)\s*pages/i);
        const totalPages = pageCountM ? Number(pageCountM[1]) : 40;

        // Read p=1..4 strictly inside genuine #pf to find English range & TOC Specifications page
        let specPrintedPage = null;
        let engStart = 1;
        let engEnd = totalPages;
        for (const tocP of [1, 2, 3, 4]) {
          if (tocP > totalPages) break;
          const rt = await fetch(`${baseUrl}?p=${tocP}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
          if (!rt.ok) continue;
          const pdfTxt = extractStrictPdfPfText(await rt.text());
          const rangeM = pdfTxt.match(/Instruction Manual\s+(\d+)\s*-\s*(\d+)/i);
          if (rangeM) {
            engStart = Number(rangeM[1]);
            engEnd = Number(rangeM[2]);
          }
          const m = pdfTxt.match(/\b(?:Specifications|Technical\s+data|Technische\s+Daten)\b(?:\s*\.+|\s+)\s*(\d{1,3})\b/i);
          if (m && Number(m[1]) >= 8) {
            specPrintedPage = Number(m[1]);
          }
        }

        const candidatePages = new Set();
        if (specPrintedPage) {
          for (let d = -2; d <= 8; d++) {
            const p = specPrintedPage + d;
            if (p >= 4 && p <= totalPages + 6) candidatePages.add(p);
          }
        }
        // Fallback: probe broader tail range AND end of manual
        for (let p = Math.max(4, engEnd - 18); p <= Math.min(totalPages + 6, engEnd + 6); p++) {
          candidatePages.add(p);
        }
        for (let p = Math.max(4, totalPages - 14); p <= totalPages; p++) {
          candidatePages.add(p);
        }

        const docPages = [];
        for (const pn of candidatePages) {
          const rp = await fetch(`${baseUrl}?p=${pn}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
          if (!rp.ok) continue;
          const pdfTxt = extractStrictPdfPfText(await rp.text());
          if (!pdfTxt) continue;
          if (/(?:Specifications|Displacement|Cylinder\s*bore|Piston\s*stroke|Engine\s*power|Motor\s*power|Nominal\s*voltage|Rated\s*voltage|Power\s*supply|Battery\s*(?:type|system)|Weight|Spark\s*plug|Fuel\s*tank|Oil\s*tank|Chain\s*pitch|Stroke\s*rate|Air\s*flow)/i.test(pdfTxt) &&
              /(?:\d+(?:[.,]\d+)?\s*(?:cm\s*³|cm\s*3|cc\b|kW|W\b|V\b|kg|ml|l\b|rpm|r\.p\.m|m\/s|dB)|STIHL\s+(?:AK|AP|AR|AS|AI)\b)/i.test(pdfTxt) &&
              !/^\d*\s*(?:Contents|Maintenance\s+and\s+Care)\b/i.test(pdfTxt.slice(0, 80))) {
            docPages.push({ page: pn, text: pdfTxt });
          }
        }
        // Also inspect surrounding page(s) before first hit in case Specifications title started on previous page
        if (docPages.length > 0) {
          const minFound = Math.min(...docPages.map(d => d.page));
          for (const extraP of [minFound - 1, minFound + 1]) {
            if (extraP >= 4 && extraP <= totalPages && !docPages.some(d => d.page === extraP)) {
              const rp = await fetch(`${baseUrl}?p=${extraP}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
              if (rp.ok) {
                const txt = extractStrictPdfPfText(await rp.text());
                if (txt && /(?:Specifications|Displacement|Cylinder|Engine|Voltage|Battery|Weight|Chain\s*oil|Motor)/i.test(txt)) {
                  docPages.push({ page: extraP, text: txt });
                }
              }
            }
          }
          docPages.sort((a, b) => a.page - b.page);
        }

        if (docPages.length > 0) {
          const allTxt = docPages.map(d => d.text).join(' ');
          const docNumMatch = allTxt.match(/\b(045[0-9]-[0-9]{3}-[0-9]{4}(?:-[A-Z])?)\b/);
          results[slug] = {
            model_name: modelName,
            slug,
            manual_title: titleH1,
            document_number: docNumMatch ? docNumMatch[1] : null,
            url: `${baseUrl}?p=${docPages[0].page}`,
            pages: docPages
          };
          console.log('EXTRACTED REAL PDF SPEC:', slug, '-> pages:', docPages.map(d => d.page).join(','), '|', docPages[0].text.slice(0, 150));
          break;
        }
      } catch {}
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
fs.writeFileSync('data/candidate_evidence/official_manuals_web_specs.json', JSON.stringify({ generated_at: new Date().toISOString(), count: Object.keys(results).length, models: results }, null, 2));
console.log('Total real STIHL PDF spec manuals extracted:', Object.keys(results).length);
