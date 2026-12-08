/**
 * scripts/phase104b_geo_production_measure.mjs
 *
 * Meet de GEO-signalen op de productiesite met een expliciete, herhaalbare rubric.
 * Elke check is een echte HTTP-opvraag; wat niet meetbaar is, wordt NOT_MEASURED
 * en niet als geslaagd geteld.
 *
 * Gebruik:
 *   node scripts/phase104b_geo_production_measure.mjs
 *   node scripts/phase104b_geo_production_measure.mjs --base=https://www.stihldecoder.nl
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outArg = process.argv.find((arg) => arg.startsWith('--out='));
const reportPath = path.join(rootDir, 'reports', outArg ? outArg.slice('--out='.length) : 'phase104b_geo_production.json');

const baseArg = process.argv.find((arg) => arg.startsWith('--base='));
const baseUrl = baseArg ? baseArg.slice('--base='.length).replace(/\/$/, '') : 'https://www.stihldecoder.nl';
const isProduction = baseUrl.includes('stihldecoder.nl');

const REQUIRED_HEADERS = [
  'content-security-policy-report-only',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
  'strict-transport-security'
];

async function fetchText(pathname, options = {}) {
  const url = `${baseUrl}${pathname}`;
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': 'STIHLDecoder-GEOcheck/1.0 (+https://www.stihldecoder.nl/methodologie/)' },
      signal: AbortSignal.timeout(20000)
    });
    const text = await response.text();
    return { url, status: response.status, headers: response.headers, text };
  } catch (error) {
    return { url, status: null, headers: null, text: '', error: error.message };
  }
}

function check(id, label, weight) {
  return { id, label, weight, passed: false, evidence: null };
}

function main() {
  const checks = [
    check('llms_txt', 'llms.txt bereikbaar en noemt modellen, onderdelen en database', 10),
    check('organization_schema', 'Homepage bevat Organization- en WebSite-schema', 10),
    check('knowledge_block', 'Modelpagina bevat answer-first kennisblok', 10),
    check('search_intent_block', 'Modelpagina bevat gemeten zoekvraagblok', 10),
    check('model_faq', 'Modelpagina bevat zichtbare FAQ', 10),
    check('category_answer', 'Categoriepagina bevat antwoordblok', 10),
    check('dataset_schema', 'Database Monitor bevat Dataset-schema', 10),
    check('sitemap', 'Sitemap bevat de monitor-URL en 1.000+ URL\u0027s', 10),
    check('security_headers', 'Zes beveiligingsheaders aanwezig', 10),
    check('authority_pages', 'Vier autoriteitspagina\u0027s bereikbaar met 200', 10)
  ];
  const byId = new Map(checks.map((entry) => [entry.id, entry]));

  return (async () => {
    const [home, model, category, monitor, sitemap, llms, methodologie, bronnen, auteur, onafhankelijkheid] = await Promise.all([
      fetchText('/'),
      fetchText('/kettingzagen/ms-210/'),
      fetchText('/kettingzagen/'),
      fetchText('/database-monitor/'),
      // /sitemap.xml is a sitemap index since DE-6; the page URLs are in the Dutch sitemap.
      fetchText('/sitemap-nl.xml'),
      fetchText('/llms.txt'),
      fetchText('/methodologie/'),
      fetchText('/bronnen/'),
      fetchText('/auteur/'),
      fetchText('/onafhankelijkheid/')
    ]);

    byId.get('llms_txt').passed = llms.status === 200 && /\/kettingzagen\//.test(llms.text) && /onderdeelnummer/.test(llms.text) && /database-monitor/.test(llms.text);
    byId.get('llms_txt').evidence = { status: llms.status, bytes: llms.text.length };

    byId.get('organization_schema').passed = home.status === 200
      && /"@type":\s*"Organization"/.test(home.text)
      && /"@type":\s*"WebSite"/.test(home.text);
    byId.get('organization_schema').evidence = { status: home.status, bytes: home.text.length };

    byId.get('knowledge_block').passed = model.status === 200 && /data-knowledge-answer/.test(model.text);
    byId.get('knowledge_block').evidence = { status: model.status, bytes: model.text.length };

    byId.get('search_intent_block').passed = model.status === 200 && /data-search-intent-block="phase104b"/.test(model.text);
    byId.get('search_intent_block').evidence = { status: model.status, has_period: /2 t\/m 29 november 2026/.test(model.text) };

    byId.get('model_faq').passed = model.status === 200 && /data-model-faq=/.test(model.text);
    byId.get('model_faq').evidence = { faq_items: (model.text.match(/data-model-faq=/g) || []).length };

    byId.get('category_answer').passed = category.status === 200 && /categorie-antwoord|data-category-answer/.test(category.text);
    byId.get('category_answer').evidence = { status: category.status, bytes: category.text.length };

    byId.get('dataset_schema').passed = monitor.status === 200 && /"@type":\s*"Dataset"/.test(monitor.text);
    byId.get('dataset_schema').evidence = { status: monitor.status, bytes: monitor.text.length };

    const sitemapUrls = (sitemap.text.match(/<loc>/g) || []).length;
    byId.get('sitemap').passed = sitemap.status === 200 && /\/database-monitor\//.test(sitemap.text) && sitemapUrls >= 1000;
    byId.get('sitemap').evidence = { status: sitemap.status, urls: sitemapUrls };

    const presentHeaders = home.headers
      ? REQUIRED_HEADERS.filter((header) => home.headers.get(header))
      : [];
    byId.get('security_headers').passed = presentHeaders.length === REQUIRED_HEADERS.length;
    byId.get('security_headers').evidence = { present: presentHeaders, required: REQUIRED_HEADERS };

    const authorityStatuses = {
      methodologie: methodologie.status,
      bronnen: bronnen.status,
      auteur: auteur.status,
      onafhankelijkheid: onafhankelijkheid.status
    };
    byId.get('authority_pages').passed = Object.values(authorityStatuses).every((status) => status === 200);
    byId.get('authority_pages').evidence = authorityStatuses;

    const maxScore = checks.reduce((total, entry) => total + entry.weight, 0);
    const score = checks.reduce((total, entry) => total + (entry.passed ? entry.weight : 0), 0);

    const report = {
      schema_version: '1.0.0',
      phase: '104b',
      measured_at: new Date().toISOString(),
      base_url: baseUrl,
      environment: isProduction ? 'PRODUCTION' : 'LOCAL',
      rubric: 'Tien checks van elk 10 punten; alleen een geslaagde HTTP-controle telt mee.',
      score,
      max_score: maxScore,
      percentage: Math.round((score / maxScore) * 100),
      checks,
      previous_measurements: {
        '2026-11-12_geo_audit': { score: 37, scale: 100, source: 'GEO-AUDIT-REPORT.md' },
        note: 'De nulmeting van 37/100 is een documentaudit; deze meting is een productiemeting met een andere rubric en is daarmee niet één-op-één vergelijkbaar.'
      }
    };

    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

    console.log('Phase 104B — GEO-productiemeting');
    console.log('==================================');
    console.log(`Basis-URL : ${baseUrl}`);
    for (const entry of checks) {
      console.log(`${entry.passed ? 'PASS' : 'FAIL'} ${String(entry.weight).padStart(2)}  ${entry.label}`);
    }
    console.log(`Score     : ${score}/${maxScore} (${report.percentage}%)`);
    console.log(`Rapport   : ${path.relative(rootDir, reportPath)}`);
  })();
}

main();
