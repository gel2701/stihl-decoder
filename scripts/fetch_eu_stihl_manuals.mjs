import fs from 'fs';

// Fetches genuine STIHL 0458-... EU/UK #pf specification pages from handleidi.ng / bedienungsanleitu.ng / manuals.co.uk
// with clean tail slicing starting at pfIdx (never truncating right-column values or leaking site FAQs).
const MANUAL_URLS = [
  ['ts-360', 'TS 360', 'https://www.handleidi.ng/stihl/ts-360/handleiding'],
  ['fs-410-c-m', 'FS 410 C-M', 'https://www.bedienungsanleitu.ng/stihl/fs-410-c-em/anleitung'],
  ['fs-311', 'FS 311', 'https://www.handleidi.ng/stihl/fs-311/handleiding'],
  ['mse-190', 'MSE 190', 'https://www.handleidi.ng/stihl/mse-190-c/handleiding'],
  ['hsa-94', 'HSA 94', 'https://www.handleidi.ng/stihl/hsa-94-r/handleiding'],
  ['hla-85', 'HLA 85', 'https://www.handleidi.ng/stihl/hla-85/handleiding'],
  ['ht-132', 'HT 132', 'https://www.handleidi.ng/stihl/ht-132/handleiding'],
  ['ht-102', 'HT 102', 'https://www.bedienungsanleitu.ng/stihl/ht-102/anleitung'],
  ['km-91', 'KM 91', 'https://www.handleidi.ng/stihl/km-91-r/handleiding'],
  ['km-100', 'KM 100', 'https://www.handleidi.ng/stihl/km-100-r/handleiding'],
  ['km-135', 'KM 135', 'https://www.handleidi.ng/stihl/km-135-r/handleiding'],
  ['fc-96', 'FC 96', 'https://www.manuals.co.uk/stihl/fc-96/manual'],
  ['fc-111', 'FC 111', 'https://www.manuals.co.uk/stihl/fc-96/manual'],
  ['br-500', 'BR 500', 'https://www.manuals.co.uk/stihl/br-500/manual'],
  ['hle-71', 'HLE 71', 'https://www.manuals.co.uk/stihl/hle-71/manual'],
  ['hse-41', 'HSE 41', 'https://www.handleidi.ng/stihl/hse-41/handleiding'],
  ['hse-51', 'HSE 51', 'https://www.handleidi.ng/stihl/hse-51/handleiding'],
  ['mse-140', 'MSE 140', 'https://www.manuals.co.uk/stihl/mse-140/manual'],
  ['mse-180', 'MSE 180', 'https://www.manuals.co.uk/stihl/mse-140/manual'],
  ['mse-210', 'MSE 210', 'https://www.handleidi.ng/stihl/mse-210-c-bq/handleiding'],
  ['mse-230', 'MSE 230', 'https://www.handleidi.ng/stihl/mse-230-c-bq/handleiding'],
  ['e-220', 'E 220', 'https://www.manuals.co.uk/stihl/e-20/manual'],
  ['bg-46', 'BG 46', 'https://www.bedienungsanleitu.ng/stihl/bg-46/anleitung'],
  ['sg-51', 'SG 51', 'https://www.manuals.co.uk/stihl/sg-51/manual'],
  ['sg-71', 'SG 71', 'https://www.manuals.co.uk/stihl/sg-51/manual'],
  ['fr-108', 'FR 108', 'https://www.handleidi.ng/stihl/fr-108/handleiding'],
  ['fse-65', 'FSE 65', 'https://www.handleidi.ng/stihl/fse-65/handleiding'],
  ['fs-87', 'FS 87', 'https://www.bedienungsanleitu.ng/stihl/fs-87/anleitung'],
  ['fs-96', 'FS 96', 'https://www.bedienungsanleitu.ng/stihl/fs-96/anleitung'],
  ['sr-440', 'SR 440', 'https://www.handleidi.ng/stihl/sr-440/handleiding'],
  ['hl-56', 'HL 56', 'https://www.bedienungsanleitu.ng/stihl/hl-56-k/anleitung'],
  ['hl-95', 'HL 95', 'https://www.handleidi.ng/stihl/hl-95/handleiding'],
  ['fr-130', 'FR 130', 'https://www.handleidi.ng/stihl/fr-130-t/handleiding'],
  ['fr-480', 'FR 480', 'https://www.bedienungsanleitu.ng/stihl/fr-480/anleitung']
];

function extractCleanPf(html) {
  const pfIdx = html.indexOf('id="pf');
  if (pfIdx < 0) return '';
  const tail = html.slice(pfIdx, pfIdx + 450000);
  const sb = tail.indexOf('id="sidebar');
  const nh = tail.indexOf('Need help?');
  const cm = tail.indexOf('class="manual__');
  const end = Math.min(sb > 0 ? sb : Infinity, nh > 0 ? nh : Infinity, cm > 0 ? cm : Infinity, tail.length);
  const slice = tail.slice(0, end);
  return slice.slice(slice.indexOf('>') + 1)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&amp;|&quot;|&apos;/g, (m) => ({ '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&apos;': "'" }[m] || ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const outPath = 'data/candidate_evidence/eu_manuals_web_specs.json';
const results = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')).models || {} : {};
let idx = 0;

async function worker() {
  while (idx < MANUAL_URLS.length) {
    const [slug, modelName, baseUrl] = MANUAL_URLS[idx++];
    if (results[slug]?.pages?.length) continue;
    try {
      const r1 = await fetch(baseUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      if (!r1.ok) continue;
      const h1Html = await r1.text();
      if (!h1Html.includes('id="pf')) continue;
      const titleH1 = h1Html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, ' ').trim() || '';
      const langEndM = h1Html.match(/(\d+)\s*-\s*(\d+)/) || [];
      const pagesM = h1Html.match(/(?:Nederlands|Deutsch|English)\s*[-–]\s*(\d+)\s*(?:pagina|Seite|page)/i);
      const langPages = pagesM ? Number(pagesM[1]) : 45;

      // Read p=1..4 to locate exact Specifications / Technische Daten / Technische gegevens page
      let specP = null;
      for (const tp of [1, 2, 3]) {
        const rt = await fetch(`${baseUrl}?p=${tp}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(7000) });
        if (!rt.ok) continue;
        const t = extractCleanPf(await rt.text());
        const m = t.match(/\b(?:Technische\s+gegevens|Technische\s+Daten|Specifications)\b(?:\s*\.+|\s+)\s*(\d{1,3})\b/i);
        if (m && Number(m[1]) >= 8) specP = Number(m[1]);
      }

      const probes = new Set();
      if (specP) {
        for (let d = -1; d <= 5; d++) if (specP + d >= 4) probes.add(specP + d);
      }
      for (let p = Math.max(4, langPages - 8); p <= langPages + 4; p++) probes.add(p);

      const captured = [];
      for (const pn of probes) {
        const rp = await fetch(`${baseUrl}?p=${pn}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(7000) });
        if (!rp.ok) continue;
        const txt = extractCleanPf(await rp.text());
        if (!txt || txt.length < 150) continue;
        if (/(?:Cilinderinhoud|Hubraum|Displacement|Vermogen|Leistung|Engine\s*power|Nominale\s*spanning|Nennspannung|Rated\s*voltage|Accusysteem|Akkusystem|Battery|Gewicht|Dry\s*weight|Weight|Rating\s+\d)/i.test(txt) &&
            /(?:\d+(?:[.,]\d+)?\s*(?:cm|cc|mm|kW|\d{3,4}\s*W\b|V\b|kg)|STIHL\s+(?:AK|AP|AS|AR))/i.test(txt)) {
          captured.push({ page: pn, text: txt });
        }
      }
      if (captured.length > 0) {
        captured.sort((a, b) => a.page - b.page);
        const allT = captured.map(x => x.text).join(' ');
        const docM = allT.match(/\b(045[0-9]-[0-9]{3}-[0-9]{4}(?:-[A-Z])?)\b/);
        results[slug] = {
          model_name: modelName,
          slug,
          manual_title: titleH1,
          document_number: docM ? docM[1] : null,
          url: `${baseUrl}?p=${captured[0].page}`,
          pages: captured
        };
        console.log('EU/UK MANUAL EXTRACTED:', slug, '| pages:', captured.map(x => x.page).join(','), '| doc:', results[slug].document_number, '|', captured[0].text.slice(0, 140));
      }
    } catch {}
  }
}

await Promise.all(Array.from({ length: 6 }, () => worker()));
fs.writeFileSync(outPath, JSON.stringify({ generated_at: new Date().toISOString(), count: Object.keys(results).length, models: results }, null, 2));
console.log('Total EU/UK spec manuals cached:', Object.keys(results).length);
