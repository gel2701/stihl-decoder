import fs from 'fs';

// Fetches original STIHL factory instruction manual text sections (<id>_djvu.txt) from Archive.org
// ONLY matching genuine STIHL documentation (skipping court docs, unrelated books) for remaining backlog or Acres-only models.
const db = JSON.parse(fs.readFileSync('data/stihl_database.json', 'utf8'));
const bl = fs.existsSync('data/verified_specs_backlog.json') ? JSON.parse(fs.readFileSync('data/verified_specs_backlog.json', 'utf8')) : { unresolved_models: [] };
const reg = fs.existsSync('data/verified_technical_specifications_registry.json') ? JSON.parse(fs.readFileSync('data/verified_technical_specifications_registry.json', 'utf8')) : { models: {} };
const outPath = 'data/candidate_evidence/archive_org_stihl_specs.json';
const existing = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')).manuals || {} : {};

const q = encodeURIComponent('mediatype:texts AND (title:STIHL OR creator:STIHL)');
const r = await fetch(`https://archive.org/advancedsearch.php?q=${q}&fl[]=identifier,title&rows=900&output=json`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
const d = await r.json();
const docs = (d.response?.docs || []).filter(x =>
  !/gov\.uscourts|cbfc|saand|Australian|DVD|Concert|Care\s*&\s*Maintenance|Safety\s*Manual/i.test(`${x.identifier} ${x.title}`)
);

// Parse all models named in an Archive.org manual title (with STIHL prefix carry-over: "STIHL FS 160, 220, 280, 290")
function extractTitleSlugs(title) {
  const clean = String(title || '').replace(/&reg;|Owners?\s*Instruction\s*Manual|Product\s*Instruction\s*Manual|Instruction\s*Manual|Cutquik|Brushcutter.*$|Arborist.*$|Hedge\s*Trimmer.*$|Blower.*$/gi, '').trim();
  const matched = new Set();
  const segs = clean.replace(/^STIHL\s+/i, '').split(/[,/&]+|\band\b/i);
  let carryPrefix = null;
  for (const s of segs) {
    const p = s.trim();
    const mp = p.match(/\b(MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|KW|TS|GS|E|RE|RM|RMA|SG|SHE|SP|MM|SE)\s*(\d{2,3}(?:\s*[A-Z-]+)?)/i);
    if (mp) {
      carryPrefix = mp[1].toUpperCase();
      const cand = `${carryPrefix} ${mp[2].trim()}`.replace(/\s+[A-Z-]+$/i, '');
      for (const m of db.models) {
        if (m.model_name.toUpperCase() === `${carryPrefix} ${mp[2].trim()}`.toUpperCase() || m.model_name.toUpperCase() === cand.toUpperCase()) matched.add(m.slug);
      }
    } else if (/^\d{2,3}(?:\s*[A-Z-]+)?$/i.test(p) && carryPrefix) {
      const baseNum = p.replace(/\s+[A-Z-]+$/i, '').trim();
      for (const m of db.models) {
        if (m.model_name.toUpperCase() === `${carryPrefix} ${p}`.toUpperCase() || m.model_name.toUpperCase() === `${carryPrefix} ${baseNum}`.toUpperCase()) matched.add(m.slug);
      }
    } else if (/^0\d{2}/.test(p)) {
      const n = p.match(/^(0\d{2})/)?.[1];
      for (const m of db.models) if (m.model_name.toUpperCase() === n) matched.add(m.slug);
    }
  }
  return [...matched];
}

const neededSet = new Set([
  ...(bl.unresolved_models || []).map(u => u.slug),
  ...Object.entries(reg.models || {}).filter(([, e]) => Object.values(e.fields || {}).some(f => /acres|official_archival/i.test(f.source_type || '') || /acres/i.test(f.locator || ''))).map(([s]) => s)
]);

const hasRichSpecExcerpt = (rec) => {
  const joined = (rec?.excerpts || []).join(' ');
  return /(?:Displacement|Cilindrada|Hubraum|Engine\s*power|Pot[êe]ncia|Power\s*rating|Power\s*consumption|Nominal\s*voltage|Rated\s*voltage|Nennspannung|Bore|Di[âa]metro|Stroke)\s*[:0-9]/i.test(joined) ||
    /(?:Displacement|Power\s*supply)[^.]{0,120}(?:cm³|cm3|cc|V\b|kW|W\b)/i.test(joined);
};

const queue = [];
for (const doc of docs) {
  if (existing[doc.identifier] && hasRichSpecExcerpt(existing[doc.identifier])) continue;
  const slugs = extractTitleSlugs(doc.title).filter(s => neededSet.has(s));
  if (slugs.length > 0) queue.push({ ...doc, matched_slugs: slugs });
}
for (const rec of Object.values(existing)) {
  if (!hasRichSpecExcerpt(rec) && !queue.some(qItem => qItem.identifier === rec.identifier)) {
    queue.push({ identifier: rec.identifier, title: rec.title, matched_slugs: rec.matched_slugs || extractTitleSlugs(rec.title) });
  }
}
console.log('Archive.org queue for backlog/upgrade models:', queue.length);

const results = { ...existing };
let idx = 0;
async function worker() {
  while (idx < queue.length) {
    const item = queue[idx++];
    try {
      const metaR = await fetch(`https://archive.org/metadata/${item.identifier}`, { signal: AbortSignal.timeout(10000) });
      if (!metaR.ok) continue;
      const meta = await metaR.json();
      const txtFile = (meta.files || []).find(f => /_djvu\.txt$/i.test(f.name));
      if (!txtFile) continue;
      const tr = await fetch(`https://archive.org/download/${item.identifier}/${encodeURIComponent(txtFile.name)}`, { signal: AbortSignal.timeout(15000) });
      if (!tr.ok) continue;
      const fullTxt = await tr.text();
      if (!fullTxt || fullTxt.length < 500) continue;

      const docNum = (fullTxt.match(/\b(045[0-9]-[0-9]{3}-[0-9]{4}(?:-[A-Z])?)\b/) || [])[1] || null;
      // Find ALL occurrences of Specifications / Technical Data / Dados técnicos / Technische Daten in latter half of manual (outside front TOC), scored by actual numeric spec density
      const scoredExcerpts = [];
      const rx = /\b(?:Specifications|Technical\s+Data|Technische\s+Daten|Dados\s+t[ée]cnicos|Especificaciones\s+t[ée]cnicas|Caracter[íi]sticas\s+t[ée]cnicas|Car[ae]ct[ée]ristiques\s+techniques)\b/gi;
      let m;
      while ((m = rx.exec(fullTxt)) !== null) {
        if (m.index < Math.min(6000, fullTxt.length * 0.2)) continue; // skip front table of contents!
        const chunk = fullTxt.slice(Math.max(0, m.index - 150), m.index + 5500).replace(/\s+/g, ' ').trim();
        let score = 0;
        if (/(?:Displacement|Cilindrada|Hubraum|Cylindr)/i.test(chunk)) score += 3;
        if (/(?:\bBore\b|Di[âa]metro|Zylinderbohrung|\bStroke\b|Colben|Kolbenhub|Curso)/i.test(chunk)) score += 3;
        if (/(?:Engine\s*power|Pot[êe]ncia|Leistung|Puissance|Rating|Power\s*consumption)/i.test(chunk)) score += 3;
        if (/(?:Voltage|Tens[aã]o|Nennspannung|Battery\s*Type)/i.test(chunk)) score += 2;
        if (/(?:\d+(?:[.,]\d+)?\s*(?:cm|cc|mm|kW|\d{3,4}\s*W\b|kg|V\b))/i.test(chunk)) score += 2;
        if (/see\s+["“]?Specifications/i.test(chunk.slice(0, 140))) score -= 2;
        if (score >= 4) scoredExcerpts.push({ score, idx: m.index, chunk });
      }
      scoredExcerpts.sort((a, b) => b.score - a.score || b.idx - a.idx);
      const excerpts = scoredExcerpts.map(x => x.chunk);
      if (excerpts.length > 0) {
        results[item.identifier] = {
          identifier: item.identifier,
          title: item.title,
          url: `https://archive.org/details/${item.identifier}`,
          document_number: docNum,
          matched_slugs: item.matched_slugs,
          excerpts: excerpts.slice(0, 6),
          fetched_at: new Date().toISOString()
        };
        console.log('ARCHIVE.ORG EXTRACTED:', item.identifier, '| doc:', docNum, '| slugs:', item.matched_slugs.join(','), '| excerpts:', excerpts.length);
      }
    } catch {}
  }
}

await Promise.all(Array.from({ length: 6 }, () => worker()));
fs.writeFileSync(outPath, JSON.stringify({ generated_at: new Date().toISOString(), count: Object.keys(results).length, manuals: results }, null, 2));
console.log('Total Archive.org STIHL spec manuals cached:', Object.keys(results).length);
