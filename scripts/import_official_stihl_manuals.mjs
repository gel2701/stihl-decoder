/**
 * Fase HANDLEIDINGEN-1: import STIHL_HANDLEIDINGEN.csv into the official manual
 * registry. Keeps the CSV model name/uitvoering, URL, title, language and date
 * verbatim, links only exact canonical model matches and keeps all unmatched
 * machines in the documentation register.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CSV_PATH = path.join(ROOT, 'data/import_batches/official_manuals_2026-12-24/source/STIHL_HANDLEIDINGEN.csv');
const DB_PATH = path.join(ROOT, 'data/stihl_database.json');
const LINK_CHECKS_PATH = path.join(ROOT, 'data/official_manual_link_checks.json');
const OUT_REGISTRY_JSON = path.join(ROOT, 'data/official_manuals_registry.json');
const OUT_REGISTRY_JS = path.join(ROOT, 'src/data/officialManualsRegistry.js');
const OUT_REPORT_JSON = path.join(ROOT, 'data/official_manuals_import_report.json');

const LANG_COLUMNS = [
  { lang: 'nl', url: 'Handleiding NL', title: 'Titel NL', date: 'Datum NL', label: 'Nederlands' },
  { lang: 'de', url: 'Handleiding DE', title: 'Titel DE', date: 'Datum DE', label: 'Deutsch' },
  { lang: 'en', url: 'Handleiding EN', title: 'Titel EN', date: 'Datum EN', label: 'English' }
];

export function normalizeModelKey(value) {
  return String(value || '').trim().replace(/^STIHL\s+/i, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { current += '"'; i += 1; } else { quoted = false; }
      } else current += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ';') { cells.push(current); current = ''; }
    else current += ch;
  }
  cells.push(current);
  return cells;
}

export function parseManualsCsv(csvPath = CSV_PATH) {
  const raw = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const header = parseCsvLine(lines.shift());
  const rows = lines.map((line, index) => {
    const cells = parseCsvLine(line);
    const row = Object.fromEntries(header.map((key, i) => [key, (cells[i] || '').trim()]));
    return { ...row, __row: index + 2 };
  });
  return { header, rows };
}

export function documentIdFromUrl(url) {
  const basename = decodeURIComponent(String(url).split('/').pop() || 'document').replace(/\.pdf$/i, '');
  const safe = basename.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `STIHL-${safe || crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 10)}`;
}

export function buildRegistry({ csvPath = CSV_PATH, dbPath = DB_PATH, linkChecksPath = LINK_CHECKS_PATH } = {}) {
  const { header, rows } = parseManualsCsv(csvPath);
  const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  const models = Array.isArray(db.models) ? db.models : [];
  const dbByKey = new Map();
  for (const model of models) {
    const key = normalizeModelKey(model.model_name);
    if (key && !dbByKey.has(key)) dbByKey.set(key, model);
  }
  const linkChecks = fs.existsSync(linkChecksPath)
    ? JSON.parse(fs.readFileSync(linkChecksPath, 'utf8'))
    : {};
  const urlChecks = linkChecks.checks && typeof linkChecks.checks === 'object' ? linkChecks.checks : linkChecks;
  if (!header.includes('Machine') || !header.includes('Categorie')) {
    throw new Error('CSV mist verplichte kolommen Machine/Categorie');
  }

  const documents = new Map();
  const machines = [];
  const modelPages = new Map();
  const seenMachineKeys = new Set();
  const languageCounts = { nl: 0, de: 0, en: 0 };
  const totalLinkRefs = { value: 0 };
  const now = new Date().toISOString();

  for (const row of rows) {
    const modelName = row['Machine'];
    const csvCategory = row['Categorie'];
    if (!modelName || !csvCategory) throw new Error(`CSV-rij ${row.__row} mist Machine of Categorie`);
    const key = normalizeModelKey(modelName);
    if (!key) throw new Error(`CSV-rij ${row.__row} heeft geen bruikbare modelnaam`);
    if (seenMachineKeys.has(key)) throw new Error(`Dubbele machinesleutel in CSV: ${modelName}`);
    seenMachineKeys.add(key);

    const links = [];
    for (const col of LANG_COLUMNS) {
      const url = row[col.url];
      if (!url) continue;
      if (!/^https:\/\/ssc\.stihl\.com\//.test(url)) throw new Error(`Niet-officiële URL in rij ${row.__row}: ${url}`);
      let parsedUrl;
      try { parsedUrl = new URL(url); } catch { throw new Error(`Ongeldige URL in rij ${row.__row}: ${url}`); }
      const date = row[col.date] || null;
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Ongeldige datum in rij ${row.__row}: ${date}`);
      const documentId = documentIdFromUrl(url);
      const title = row[col.title] || modelName;
      const check = urlChecks[url] || null;
      const link = {
        language: col.lang,
        language_label: col.label,
        title,
        date,
        url,
        document_id: documentId,
        source_host: parsedUrl.hostname,
        source_type: 'OFFICIAL_STIHL_PDF',
        preferred_for_language: true,
        link_status: check?.status || 'PENDING',
        http_status: check?.http_status || null,
        checked_at: check?.checked_at || null
      };
      links.push(link);
      languageCounts[col.lang] += 1;
      totalLinkRefs.value += 1;
      if (!documents.has(documentId)) {
        documents.set(documentId, {
          document_id: documentId,
          url,
          source_host: parsedUrl.hostname,
          source_type: 'OFFICIAL_STIHL_PDF',
          language: col.lang,
          language_label: col.label,
          title,
          date,
          date_note: 'Publicatiedatum van de handleiding volgens de CSV; geen productiejaar van de machine.',
          link_check: check ? {
            status: check.status,
            http_status: check.http_status || null,
            content_type: check.content_type || null,
            final_url: check.final_url || url,
            method: check.method || null,
            checked_at: check.checked_at || null,
            error: check.error || null
          } : { status: 'PENDING' }
        });
      } else {
        const existing = documents.get(documentId);
        if (existing.url !== url) throw new Error(`Document-ID botsing: ${documentId}`);
        if (!existing.alternate_languages) existing.alternate_languages = [];
        if (existing.language !== col.lang) {
          existing.alternate_languages.push({ language: col.lang, language_label: col.label, title, date });
        }
      }
    }

    const canonical = dbByKey.get(key) || null;
    const slug = canonical?.slug || null;
    const pageUrl = canonical && canonical.category_slug && slug ? `/${canonical.category_slug}/${slug}/` : null;
    const machine = {
      machine_id: `M${String(row.__row - 1).padStart(3, '0')}`,
      csv_row: row.__row,
      csv_category: csvCategory,
      model_name: modelName,
      normalized_key: key,
      canonical_model_id: canonical?.id || null,
      canonical_model_slug: slug,
      canonical_model_name: canonical?.model_name || null,
      page_exists: Boolean(pageUrl),
      page_url: pageUrl,
      registry_only: !canonical,
      links: links.map((link) => ({ ...link, preferred_for_language: true }))
    };
    machines.push(machine);

    if (canonical) {
      if (!modelPages.has(slug)) {
        modelPages.set(slug, {
          canonical_model_id: canonical.id || null,
          canonical_model_slug: slug,
          canonical_model_name: canonical.model_name,
          category_slug: canonical.category_slug || null,
          page_url: pageUrl,
          source_machine_names: [],
          links: []
        });
      }
      const page = modelPages.get(slug);
      if (!page.source_machine_names.includes(modelName)) page.source_machine_names.push(modelName);
      const seenUrls = new Set(page.links.map((l) => `${l.url}|${l.language}`));
      for (const link of links) {
        const dedupeKey = `${link.url}|${link.language}`;
        if (seenUrls.has(dedupeKey)) continue;
        seenUrls.add(dedupeKey);
        page.links.push({ ...link, source_model_name: modelName });
      }
    }
  }

  // Add document IDs to page links and sort preferred language order later in UI.
  const modelPagesObj = {};
  for (const [slug, page] of [...modelPages.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    modelPagesObj[slug] = {
      ...page,
      document_ids: [...new Set(page.links.map((l) => l.document_id))]
    };
  }
  const documentsObj = {};
  for (const [id, doc] of [...documents.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    documentsObj[id] = doc;
  }

  const csvCategories = [...new Set(rows.map((r) => r['Categorie']))];
  const matchedMachines = machines.filter((m) => !m.registry_only);
  const registryOnlyMachines = machines.filter((m) => m.registry_only);
  const linkStatusCounts = {};
  for (const doc of Object.values(documentsObj)) {
    const status = doc.link_check?.status || 'PENDING';
    linkStatusCounts[status] = (linkStatusCounts[status] || 0) + 1;
  }
  const counts = {
    csv_rows: rows.length,
    unique_machines: machines.length,
    categories: csvCategories.length,
    language_links: languageCounts,
    total_language_links: totalLinkRefs.value,
    unique_documents: documents.size,
    canonical_models_matched: matchedMachines.length,
    unique_canonical_model_pages: Object.keys(modelPagesObj).length,
    registry_only_machines: registryOnlyMachines.length,
    documents_with_verified_link: Object.values(documentsObj).filter((d) => d.link_check?.status === 'OK').length,
    link_status_counts: linkStatusCounts
  };
  const expected = { csv_rows: 762, categories: 18, nl: 631, de: 561, en: 302, unique_documents: 879 };
  const validation = {
    expected,
    actual: {
      csv_rows: counts.csv_rows,
      categories: counts.categories,
      nl: counts.language_links.nl,
      de: counts.language_links.de,
      en: counts.language_links.en,
      unique_documents: counts.unique_documents
    },
    ok: counts.csv_rows === expected.csv_rows
      && counts.categories === expected.categories
      && counts.language_links.nl === expected.nl
      && counts.language_links.de === expected.de
      && counts.language_links.en === expected.en
      && counts.unique_documents === expected.unique_documents
  };

  const registry = {
    schema: 'official-stihl-manuals-v1',
    generated_at: now,
    source_csv: 'data/import_batches/official_manuals_2026-12-24/source/STIHL_HANDLEIDINGEN.csv',
    source_policy: 'Officiële STIHL-documenten op ssc.stihl.com; links openen de oorspronkelijke PDF rechtstreeks. PDF\'s worden niet herpubliceerd.',
    csv_validation: validation,
    counts,
    documents: documentsObj,
    machines,
    model_pages: modelPagesObj,
    registry_only_machines: registryOnlyMachines
  };
  const report = {
    schema: 'official-stihl-manuals-import-report-v1',
    generated_at: now,
    validation,
    counts,
    matched_models: matchedMachines.map((m) => ({
      model_name: m.model_name,
      canonical_model_name: m.canonical_model_name,
      canonical_model_slug: m.canonical_model_slug,
      page_url: m.page_url,
      languages: [...new Set(m.links.map((l) => l.language))]
    })),
    registry_only_categories: Object.fromEntries(
      [...new Set(registryOnlyMachines.map((m) => m.csv_category))].map((cat) => [cat, registryOnlyMachines.filter((m) => m.csv_category === cat).length])
    )
  };
  return { registry, report };
}

export function writeRegistryArtifacts(registry, report) {
  fs.mkdirSync(path.dirname(OUT_REGISTRY_JSON), { recursive: true });
  fs.writeFileSync(OUT_REGISTRY_JSON, `${JSON.stringify(registry, null, 2)}\n`);
  fs.writeFileSync(OUT_REPORT_JSON, `${JSON.stringify(report, null, 2)}\n`);
  const js = `/**\n * Auto-generated official STIHL manuals registry (browser-safe pure data).\n * Source: STIHL_HANDLEIDINGEN.csv (Fase HANDLEIDINGEN-1).\n * Generated by scripts/import_official_stihl_manuals.mjs\n */\nexport const OFFICIAL_MANUALS_REGISTRY = ${JSON.stringify(registry)};\n\nexport default OFFICIAL_MANUALS_REGISTRY;\n`;
  fs.writeFileSync(OUT_REGISTRY_JS, js);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { registry, report } = buildRegistry();
  writeRegistryArtifacts(registry, report);
  console.log(JSON.stringify({ validation: report.validation, counts: report.counts }, null, 2));
  if (!report.validation.ok) {
    console.error('CSV-validatie afwijkend van verwachte aantallen.');
    process.exitCode = 1;
  }
}
