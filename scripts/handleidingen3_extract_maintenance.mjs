#!/usr/bin/env node
/**
 * HANDLEIDINGEN-3 — extract official STIHL maintenance, interval and approved
 * attachment evidence from the registered official manuals.
 *
 * Rules:
 *  - Only evidence that is actually present in an official STIHL PDF page is
 *    recorded, with document id, revision, language, model page and PDF page.
 *  - No general assumptions fill part numbers. Part-number linking happens in
 *    scripts/handleidingen3_build_maintenance_commerce.mjs against the existing
 *    canonical fitments, fitment evidence and supersessions.
 *  - Output: data/official_maintenance_extraction.json
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  readPdfPages,
  extractOfficialManualData,
  detectPageLanguage
} from './lib/officialManualPdfExtractor.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const registryPath = path.join(rootDir, 'data', 'official_manuals_registry.json');
const outputPath = path.join(rootDir, 'data', 'official_maintenance_extraction.json');
const cacheDir = path.join(rootDir, 'output', 'handleidingen-3', 'pdfs');
const pagesCacheDir = path.join(rootDir, 'output', 'handleidingen-3', 'pages-cache');

const cliArgs = process.argv.slice(2);
function cliValue(name) {
  const prefix = `--${name}=`;
  const hit = cliArgs.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}
const cliModels = cliValue('models') ? cliValue('models').split(',').map((s) => s.trim()).filter(Boolean) : null;
const runOutputPath = cliValue('out') ? path.resolve(rootDir, cliValue('out')) : outputPath;
const maintenanceTargets = (() => {
  const registryDoc = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  // All model pages that have at least one modern official STIHL document,
  // plus the legacy-only model pages that HANDLEIDINGEN-3 evaluated. Legacy
  // PDFs are scanned without a text layer; these stay explicitly skipped with
  // NO_TEXT_MAINTENANCE_SECTION so NEEDS_EVIDENCE remains recorded per model.
  const legacyReferenceTargets = new Set(['044', '017', '021', '023', '025']);
  return Object.entries(registryDoc.model_pages || {})
    .filter(([slug, page]) => legacyReferenceTargets.has(slug) || (page.links || []).some((l) => l && l.link_status === 'OK' && l.url
      && !/legacy/i.test(l.document_id || '') && !/legacy/i.test(l.url)))
    .map(([slug]) => slug);
})();
const TARGET_MODELS = cliModels || maintenanceTargets;

const LANG_LABEL = {
  nl: 'Nederlands', de: 'Deutsch', en: 'English', fr: 'Français', it: 'Italiano', es: 'Español'
};

const HEADING_PATTERNS = {
  nl: /Onderhouds-?\s*en\s+reinigingsvoorschriften|Onderhoudsvoorschriften|Onderhouds-?\s*en\s+reinigingsschema|Onderhoudsintervallen|(?:^|\n)\s*(?:\d{1,2}\s+)?Onderhoud\s*(?:\n|$)/i,
  de: /Wartungs-?\s*und\s+Pflegehinweise|Wartungshinweise|Wartungs-?\s*und\s+Reinigungshinweise|Wartungsintervalle|(?:^|\n)\s*(?:\d{1,2}\s+)?Warten\s*(?:\n|$)/i,
  en: /Maintenance\s+and\s+Care|Maintenance\s+and\s+care|Maintenance\s+intervals?|(?:^|\n)\s*(?:\d{1,2}\s+)?Maintenance\s*(?:\n|$)/i,
  fr: /Entretien\s+et\s+nettoyage|Instructions\s+d['’]entretien/i,
  it: /Manutenzione\s+e\s+pulizia/i,
  es: /Cuidado\s+y\s+mantenimiento/i
};

const APPROVED_HEADING = /Vrijgegeven\s+combinaties|Vrijgegeven\s+aanbouwgereedschappen|Combinaties\s+van\s+snijgarnituren|Zul(?:ä|a)ssige\s+Kombinationen|Zul(?:ä|a)ssige\s+Anbauwerkzeuge|Kombinationen\s+von\s+Schneidwerkzeug|Approved\s+combinations|Combinations?\s+of\s+Cutting\s+Attachment|Approved\s+Power\s+Tool\s+Attachments|Combinaisons\s+autoris(?:é|e)es|Kombinationen\s+zul(?:ä|a)ssig/i;
const ATTACHMENT_PAGE_FALLBACK = /(?:SuperCut|AutoCut|PolyCut|TrimCut|DuroCut|FixCut)\s+(?:C\s+)?\d{1,2}\s*[-–]\s*\d/i;

const ITEM_TOPICS = [
  { key: 'spark_plug', re: /Z(?:ü|u)ndkerze(?:n)?(?!\s*(?:stecker|kabel|schl(?:ü|u)ssel))|Bougies?(?!\s*(?:kap|stekker|sleutel))|Spark\s*plugs?(?!\s*(?:boot|cable))/i },
  { key: 'air_filter', re: /Luftfilter|Luchtfilter|Air\s*filter/i },
  { key: 'fuel_filter', re: /Kraftstofffilter|Brandstoffilter|Benzinefilter|Saugkopf|Zuigkop|Aanzuigmond|Ansaugkopf|Fuel\s*filter|pick-?up\s*(?:body|filter)/i },
  { key: 'drive_head_lubrication', re: /Getriebekopf|Getriebe(?:fett|öl)?|Aandrijfkop|Aandrijfmechanisme|Tandwielvet|Gear\s*(?:head|box|oil)|Drive\s*(?:head|mechanism)|Schmier(?:ung|en)|Smering|smeren/i },
  { key: 'valve_clearance', re: /Ventilspiel|Klepspeling|Valve\s*clearance/i },
  { key: 'combustion_chamber', re: /Verbrennungsraum|Verbrandingsruimte|Combustion\s*chamber/i },
  { key: 'exhaust_port', re: /Uitlaatpoort|Auslasskanal|Auslassschlitz|Exhaust\s*port/i },
  { key: 'exhaust', re: /Auspuff|Uitlaatdemper|Muffler|Spark\s*arresting\s*screen|Funkenschutzgitter/i },
  { key: 'cooling_fins', re: /K(?:ü|u)hlrippen|Koelribben|Cylinder\s*fins|Cooling\s*fins|K(?:ü|u)hl(?:luft)?öffnungen|Koellucht/i },
  { key: 'chain', re: /S(?:ä|a)gekette|Zaagketting|Saw\s*chain/i },
  { key: 'guide_bar', re: /F(?:ü|u)hrungsschiene|Zaagblad|Guide\s*bar/i },
  { key: 'cutting_attachment', re: /Schneidgarnitur|Snijgarnituur|M(?:ä|a)hkopf|Maaikop|Mowing\s*head|Schneidmesser|Snijmes|Slagmes|Messer|Blade/i },
  { key: 'hedge_blades', re: /Schneidmesser|Messer(?:satz|set)?|Hedge\s*trimmer\s*blade|Snijmessen|Messenset/i }
];

const ACTION_WORDS = /ersetzen|vervangen|austauschen|reinigen|pr(?:ü|u)fen|controleren|controleer|schmieren|smeren|sch(?:ä|a)rfen|slijpen|aanscherpen|afstellen|einstellen|natrekken|festziehen|replace|clean|check|inspect|lubricate|sharpen|adjust|tighten|nachstellen|bei Bedarf|indien nodig|if required|if necessary/i;

const UNIT_PATTERN = '(?:Betriebsstunden|bedrijfsuren|hours?\\s+of\\s+operation|operating\\s+hours?|Stunden|uur|hours?|heures|ore|horas)';
const RANGE_RE = new RegExp(
  `(?:nach|na|after|elke|alle|every|jede[n]?|iedere|tous\\s+les|apr(?:è|e)s|dopo|ogni)\\s*(?:ca\\.\\s*|ongeveer\\s*|about\\s*|approx\\.?\\s*)?(?:den\\s+ersten\\s+|de\\s+eerste\\s+|the\\s+first\\s+)?(\\d{1,4})\\s*(?:bzw\\.?|oder|or|of|tot|bis)\\s*(?:ca\\.?\\s*)?(\\d{1,4})\\s*${UNIT_PATTERN}`,
  'gi'
);
const SINGLE_RE = new RegExp(
  `(?:nach|na|after|elke|alle|every|jede[n]?|iedere|tous\\s+les|apr(?:è|e)s|dopo|ogni|cada|despu(?:é|e)s\\s+de)\\s*(?:ca\\.\\s*|ongeveer\\s*|about\\s*|approx\\.?\\s*)?(?:den\\s+ersten\\s+|de\\s+eerste\\s+|the\\s+first\\s+)?(\\d{1,4})\\s*${UNIT_PATTERN}`,
  'gi'
);

const MOWING_HEAD_RE = /\b(SuperCut|AutoCut|PolyCut|TrimCut|DuroCut|FixCut)\s+(C\s+)?(\d{1,2})\s*[-–‑]\s*(\d)(?:\s*[A-Za-z])?\b/gi;
const BLADE_NAME_RE = /\b(Grasmaaiblad|Grasmaaimes|Grasnijblad|Grasschneideblatt|Grasschneidmesser|Gras\s+cutting\s+blade|Mowing\s+blade|Slagmes|Dickichtmesser|Brush\s+knife|Cirkelzaagblad|Kreiss(?:ä|a)geblatt|(?:Chisel|Scratcher)\s+tooth\s+circular\s+saw\s+blade|Circular\s+saw\s+blade)\s*(\d{2,3}\s*[-–‑]\s*\d+(?:\s*(?:Spezial|Special|Mei|HP|[A-Za-z]+))?)?/gi;

function normalizeSpaces(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function safeDocFileName(documentId) {
  return `${String(documentId || 'doc').replace(/[^A-Za-z0-9._-]+/g, '_')}.pdf`;
}

function pickMaintenanceDocument(page) {
  const ok = (page.links || []).filter((l) => l && l.link_status === 'OK' && l.url);
  if (ok.length === 0) return null;
  const modern = ok.filter((l) => !/legacy/i.test(l.document_id || '') && !/legacy/i.test(l.url));
  const pool = modern.length > 0 ? modern : ok;
  const langRank = { nl: 0, de: 1, en: 2, fr: 3, it: 4, es: 5 };
  pool.sort((a, b) => {
    const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dateCmp !== 0) return dateCmp;
    return (langRank[a.language] ?? 9) - (langRank[b.language] ?? 9);
  });
  return pool[0];
}

function dateFromRevision(documentId, title) {
  const id = String(documentId || '');
  const rev = id.match(/0458-\d{3}-\d{4}(?:-[A-Z0-9]+)?/i);
  if (rev) return rev[0].toUpperCase();
  return title || null;
}

async function downloadDocument(doc) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const target = path.join(cacheDir, safeDocFileName(doc.document_id));
  if (fs.existsSync(target) && fs.statSync(target).size > 1000) return target;
  try {
    const res = await fetch(doc.url, {
      signal: AbortSignal.timeout(180000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; STIHLDecoder-official-manual-evidence/1.0)' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) throw new Error('empty download');
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
    return target;
  } catch (err) {
    console.error(`[download] failed ${doc.document_id}: ${err.message}`);
    return null;
  }
}

async function getPages(pdfPath, docId) {
  fs.mkdirSync(pagesCacheDir, { recursive: true });
  const cachePath = path.join(pagesCacheDir, `${safeDocFileName(docId).replace(/\.pdf$/, '')}.pages.json`);
  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (Array.isArray(cached) && cached.length > 0 && cached[0].text !== undefined) return cached;
    } catch { /* re-read PDF */ }
  }
  const pages = await readPdfPages(pdfPath);
  fs.writeFileSync(cachePath, JSON.stringify(pages));
  return pages;
}

function isTocLike(text) {
  const s = String(text || '');
  if ((s.match(/\.{5,}/g) || []).length >= 2) return true;
  if (s.length < 2500 && (s.match(/\.{3,}/g) || []).length >= 3) return true;
  if (/(?:^|\s)(?:Contents|Inhaltsverzeichnis|Inhoudsopgave|Table\s+des\s+mati(?:è|e)res|Índice|Indice)(?:\s|$)/i.test(s)) return true;
  return false;
}

function countMaintenanceTopics(text) {
  const s = String(text || '');
  let count = 0;
  for (const topic of ITEM_TOPICS) {
    topic.re.lastIndex = 0;
    if (topic.re.test(s)) count += 1;
  }
  return count;
}

function pageMatchesLanguage(text, language) {
  const detected = detectPageLanguage(text);
  return !detected || detected === language;
}

function findMaintenanceSection(pages, docLang) {
  const order = [docLang, ...Object.keys(HEADING_PATTERNS).filter((l) => l !== docLang)];
  for (const language of order) {
    const re = HEADING_PATTERNS[language];
    if (!re) continue;
    const headingPages = pages.filter((p) => {
      if (!re.test(p.text)) return false;
      if (isTocLike(p.text)) return false;
      if (!pageMatchesLanguage(p.text, language)) return false;
      return countMaintenanceTopics(p.text) >= 3 && ACTION_WORDS.test(p.text);
    });
    if (headingPages.length === 0) continue;
    const startIdx = pages.findIndex((p) => p.pdfPage === headingPages[0].pdfPage);
    const block = [pages[startIdx]];
    for (let i = 1; i <= 3 && startIdx + i < pages.length; i += 1) {
      const next = pages[startIdx + i];
      if (/^\s*(?:Technische\s+gegevens|Technische\s+Daten|Technical\s+data|Caract(?:é|e)ristiques\s+techniques|Dati\s+tecnici)\b/i.test(next.text)) break;
      if (isTocLike(next.text)) break;
      if (!pageMatchesLanguage(next.text, language)) break;
      const prevWords = /X\s+[X\s]|vervangen|ersetzen|replace|reinigen|clean|pr(?:ü|u)fen|controleren|check|slijpen|sch(?:ä|a)rfen|schmieren|smeren/i.test(next.text);
      if (!prevWords || countMaintenanceTopics(next.text) < 1) break;
      block.push(next);
    }
    return { language, pages: block };
  }
  return { language: docLang, pages: [] };
}

function sentenceWindow(text, index, length) {
  const start = Math.max(0, index - 170);
  const end = Math.min(text.length, index + length + 170);
  let snippet = text.slice(start, end).trim();
  const dot = snippet.lastIndexOf('. ', index - start);
  if (dot >= 0 && dot < index - start - 20) snippet = snippet.slice(dot + 2);
  const nextDot = snippet.indexOf('. ', Math.min(snippet.length - 1, index - start + length + 20));
  if (nextDot >= 0) snippet = snippet.slice(0, nextDot + 1);
  return normalizeSpaces(snippet).slice(0, 300);
}

function findTopic(text, index) {
  let best = null;
  for (const topic of ITEM_TOPICS) {
    const re = new RegExp(topic.re.source, topic.re.flags.includes('g') ? topic.re.flags : `${topic.re.flags}g`);
    let m;
    while ((m = re.exec(text))) {
      if (m[0].length === 0) { re.lastIndex += 1; continue; }
      if (m.index > index + 120) break;
      const distance = m.index < index ? index - (m.index + m[0].length) : m.index - index;
      if (distance < 0 || distance > 120) continue;
      if (!best || distance < best.distance) {
        best = { key: topic.key, distance, match_index: m.index };
      }
    }
  }
  return best ? best.key : null;
}

function extractIntervals(pages, maintenancePages, docLang) {
  const result = [];
  const seen = new Set();
  const maintPageNumbers = new Set(maintenancePages.map((p) => p.pdfPage));
  for (const page of pages) {
    const text = normalizeSpaces(page.text);
    if (!text || text.length < 40) continue;
    const pageLang = detectPageLanguage(text) || docLang;
    if (!pageMatchesLanguage(text, docLang)) continue;
    for (const [regex, mode] of [[RANGE_RE, 'range'], [SINGLE_RE, 'single']]) {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(text))) {
        const a = Number(match[1]);
        const b = mode === 'range' ? Number(match[2]) : null;
        if (!Number.isFinite(a) || a <= 0 || a > 2000) continue;
        if (b != null && (!Number.isFinite(b) || b <= 0 || b > 2000)) continue;
        const window = text.slice(Math.max(0, match.index - 170), Math.min(text.length, match.index + match[0].length + 170));
        const topic = findTopic(text, match.index);
        if (!topic) continue;
        const hasAction = ACTION_WORDS.test(window);
        if (!hasAction && !maintPageNumbers.has(page.pdfPage)) continue;
        const snippet = sentenceWindow(text, match.index, match[0].length);
        const key = `${topic}|${a}|${b ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({
          task_key: topic,
          interval_hours: b == null ? a : null,
          interval_range_hours: b == null ? null : [a, b],
          interval_text: normalizeSpaces(match[0]),
          page: page.pdfPage,
          language: pageLang,
          in_maintenance_section: maintPageNumbers.has(page.pdfPage),
          raw_text: snippet
        });
      }
    }
  }
  return result.map((item, idx) => ({ ...item, id: `I${idx + 1}` }));
}

function extractPageTasks(pages, maintenancePages, docLang) {
  const tasks = [];
  const seen = new Set();
  for (const page of maintenancePages) {
    const text = normalizeSpaces(page.text);
    if (!text) continue;
    for (const topic of ITEM_TOPICS) {
      topic.re.lastIndex = 0;
      const match = topic.re.exec(text);
      if (!match) continue;
      if (seen.has(topic.key)) continue;
      seen.add(topic.key);
      tasks.push({
        task_key: topic.key,
        page: page.pdfPage,
        language: detectPageLanguage(text) || docLang,
        raw_text: sentenceWindow(text, match.index, match[0].length)
      });
    }
  }
  return tasks;
}

function extractChainTypes(pages, docLang) {
  const found = [];
  const seen = new Set();
  for (const page of pages) {
    if (!pageMatchesLanguage(page.text, docLang)) continue;
    const text = normalizeSpaces(page.text);
    if (!/(?:Steek|Teilung|Pitch|Treibgliedstärke|Dikte aandrijfschakels|Drive link gauge|Groefbreedte|Groove width)/i.test(text)) continue;
    if (!/(?:Picco|Rapid|Sägekette|Zaagketting|Saw chain)/i.test(text)) continue;
    const re = /\b(\d{2})\s*(PMM3|RMM3|PM3|RM3|PM|RM)\b/g;
    let m;
    while ((m = re.exec(text))) {
      const code = `${m[1]}${m[2].toUpperCase()}`;
      if (seen.has(code)) continue;
      seen.add(code);
      found.push({
        code,
        display: `${m[1]} ${m[2].toUpperCase()}`,
        page: page.pdfPage,
        raw_text: sentenceWindow(text, m.index, m[0].length)
      });
    }
  }
  return found;
}

function extractApprovedAttachments(pages, docLang) {
  const isAttachmentHeading = (p) => APPROVED_HEADING.test(p.text) && !isTocLike(p.text) && pageMatchesLanguage(p.text, docLang);
  const selected = [];
  const seenPages = new Set();
  for (let i = 0; i < pages.length; i += 1) {
    const p = pages[i];
    if (!isAttachmentHeading(p) || seenPages.has(p.pdfPage)) continue;
    seenPages.add(p.pdfPage);
    selected.push(p);
    const next = pages[i + 1];
    if (!next || !pageMatchesLanguage(next.text, docLang) || isTocLike(next.text)) continue;
    if (/^\s*(?:[0-9]{1,2}\s+(?:Mounting|Montage|Fitting|Wartung|Maintenance|Onderhoud|Storage|Transport)\b)/i.test(next.text)) continue;
    if (/(?:Grass cutting|Grassmaaiblad|Grasschneide|Slagmes|Brush knife|Dickichtmesser|Cirkelzaagblad|Kreiss(?:ä|a)geblatt|circular saw blade|mowing head|M(?:ä|a)hkopf|Maaikop)/i.test(next.text) && !isAttachmentHeading(next)) {
      selected.push(next);
      seenPages.add(next.pdfPage);
    }
  }
  const mowingHeads = [];
  const cuttingBlades = [];
  const seenHeads = new Set();
  const seenBlades = new Set();
  for (const page of selected) {
    const text = normalizeSpaces(page.text);
    const pageLang = detectPageLanguage(text) || docLang;
    MOWING_HEAD_RE.lastIndex = 0;
    let m;
    while ((m = MOWING_HEAD_RE.exec(text))) {
      const family = m[1];
      const cPrefix = m[2] ? 'C ' : '';
      const name = `${family} ${cPrefix}${m[3]}-${m[4]}`;
      const norm = name.toUpperCase().replace(/[^A-Z0-9]+/g, '');
      if (seenHeads.has(norm)) continue;
      seenHeads.add(norm);
      mowingHeads.push({
        name,
        family,
        normalized_key: norm,
        page: page.pdfPage,
        language: pageLang,
        raw_text: sentenceWindow(text, m.index, m[0].length)
      });
    }
    BLADE_NAME_RE.lastIndex = 0;
    while ((m = BLADE_NAME_RE.exec(text))) {
      const name = normalizeSpaces(`${m[1]}${m[2] ? ` ${m[2].replace(/\s+/g, ' ')}` : ''}`);
      const norm = name.toUpperCase().replace(/[^A-Z0-9]+/g, '');
      if (seenBlades.has(norm)) continue;
      seenBlades.add(norm);
      cuttingBlades.push({
        name,
        normalized_key: norm,
        family: m[1],
        page: page.pdfPage,
        language: pageLang,
        raw_text: sentenceWindow(text, m.index, m[0].length)
      });
    }
  }
  return { pages: selected.map((p) => p.pdfPage), mowing_heads: mowingHeads, cutting_blades: cuttingBlades };
}

async function main() {
  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
  const knownModels = [...new Set((database.models || []).map((m) => m.model_name).filter(Boolean))];

  const modelDocs = new Map();
  for (const slug of TARGET_MODELS) {
    const page = registry.model_pages?.[slug];
    if (!page) continue;
    const link = pickMaintenanceDocument(page);
    if (!link) continue;
    modelDocs.set(slug, {
      page,
      link: {
        document_id: link.document_id,
        url: link.url,
        language: link.language,
        date: link.date || null,
        title: link.title || page.canonical_model_name,
        revision: link.revision || dateFromRevision(link.document_id, link.title),
        revision_status: link.revision_status || (dateFromRevision(link.document_id) ? 'STATED_IN_PDF' : 'NOT_STATED_IN_PDF')
      }
    });
  }

  // Unique documents
  const docsById = new Map();
  for (const { link, page } of modelDocs.values()) {
    if (!docsById.has(link.document_id)) {
      docsById.set(link.document_id, { ...link, models: [] });
    }
    docsById.get(link.document_id).models.push(page.canonical_model_slug);
  }

  console.log(`[extract] ${modelDocs.size} model pages, ${docsById.size} unique documents`);

  // Download unique documents with limited concurrency
  const docList = [...docsById.values()];
  const paths = new Map();
  let cursor = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (cursor < docList.length) {
      const doc = docList[cursor++];
      const p = await downloadDocument(doc);
      if (p) paths.set(doc.document_id, p);
    }
  }));

  const documents = {};
  const models = {};
  let processedDocs = 0;

  for (const doc of docList) {
    const pdfPath = paths.get(doc.document_id);
    if (!pdfPath) {
      console.error(`[extract] skip document without PDF: ${doc.document_id}`);
      continue;
    }
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(pdfPath)).digest('hex');
    const pages = await getPages(pdfPath, doc.document_id);
    documents[doc.document_id] = {
      document_id: doc.document_id,
      title: doc.title,
      language: doc.language,
      language_label: LANG_LABEL[doc.language] || doc.language,
      date: doc.date,
      revision: doc.revision,
      revision_status: doc.revision_status,
      url: doc.url,
      pdf_pages: pages.length,
      sha256
    };

    // Extract for each model page that uses this document
    for (const slug of doc.models) {
      const entry = modelDocs.get(slug);
      const page = entry.page;
      const docMeta = documents[doc.document_id];

      const maintenanceSection = findMaintenanceSection(pages, doc.language);
      const intervals = extractIntervals(pages, maintenanceSection.pages, doc.language);
      const maintenanceTasks = extractPageTasks(pages, maintenanceSection.pages, doc.language);
      const attachments = extractApprovedAttachments(pages, doc.language);
      const chainTypes = extractChainTypes(pages, doc.language);

      const technical = await extractOfficialManualData({
        pdfPath,
        modelName: page.canonical_model_name,
        categorySlug: page.category_slug || '',
        language: doc.language,
        pages,
        knownModels,
        strictLanguage: true
      });

      const pickField = (key) => {
        const f = technical.fields?.[key];
        if (!f || f.value == null) return null;
        return {
          value: f.value,
          unit: f.unit || null,
          page: f.pdf_page || f.pdf_pages?.[0] || null,
          raw_text: normalizeSpaces(f.raw_value || f.rawValue || '').slice(0, 220) || null,
          extraction_method: 'OFFICIAL_MANUAL_PDF_TEXT'
        };
      };

      models[slug] = {
        model_slug: slug,
        model_name: page.canonical_model_name,
        canonical_model_id: page.canonical_model_id,
        category_slug: page.category_slug,
        document_id: doc.document_id,
        language: doc.language,
        technical_fields: {
          spark_plug: pickField('spark_plug'),
          electrode_gap_mm: pickField('electrode_gap_mm'),
          chain_pitch: pickField('chain_pitch'),
          chain_gauge_mm: pickField('chain_gauge_mm'),
          guide_bar_lengths_cm: pickField('guide_bar_lengths_cm')
        },
        technical_section_pages: technical.section_pages || [],
        technical_status: technical.extraction_status || 'NEEDS_EVIDENCE',
        maintenance_section: {
          language: maintenanceSection.language,
          pages: maintenanceSection.pages.map((p) => p.pdfPage)
        },
        maintenance_tasks: maintenanceTasks,
        intervals,
        approved_attachments: { ...attachments, chain_types: chainTypes }
      };
    }
    processedDocs += 1;
    console.log(`[extract] ${processedDocs}/${docList.length} ${doc.document_id} (${pages.length}p, ${doc.models.length} models)`);
  }

  const output = {
    schema: 'official-maintenance-extraction-v1',
    generated_at: new Date().toISOString(),
    source_policy: "Alleen expliciete tekst uit officiele STIHL handleidingen (ssc.stihl.com) met document-id, revisie, taal, pagina en model",
    counts: {
      target_models: TARGET_MODELS.length,
      extracted_models: Object.keys(models).length,
      documents: Object.keys(documents).length,
      intervals: Object.values(models).reduce((n, m) => n + m.intervals.length, 0),
      maintenance_tasks: Object.values(models).reduce((n, m) => n + m.maintenance_tasks.length, 0),
      mowing_heads: Object.values(models).reduce((n, m) => n + m.approved_attachments.mowing_heads.length, 0),
      cutting_blades: Object.values(models).reduce((n, m) => n + m.approved_attachments.cutting_blades.length, 0),
      chain_types: Object.values(models).reduce((n, m) => n + (m.approved_attachments.chain_types || []).length, 0)
    },
    documents,
    models
  };
  fs.mkdirSync(path.dirname(runOutputPath), { recursive: true });
  fs.writeFileSync(runOutputPath, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`[extract] wrote ${runOutputPath}`, JSON.stringify(output.counts));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
