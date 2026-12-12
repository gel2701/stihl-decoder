#!/usr/bin/env node
/**
 * scripts/de14_production_verification.mjs
 *
 * Phase DE-14 — does the renewal reach the live website, and did it cost a
 * button?
 *
 * Measures the seven required German model pages and their parts pages:
 * Amazon.de links and their ASINs, the affiliate tag, the evidence dates shown on
 * the page, the eBay.de links, the Dutch market links and the Dutch affiliate
 * tag. With `--capture` it writes the baseline; without it compares against that
 * baseline and writes the verification report.
 *
 * Usage:
 *   node scripts/de14_production_verification.mjs --capture
 *   node scripts/de14_production_verification.mjs
 *   node scripts/de14_production_verification.mjs --base=http://127.0.0.1:3001
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const baseIndex = args.indexOf('--base');
const BASE = (baseIndex >= 0 ? args[baseIndex + 1] : 'https://www.stihldecoder.nl').replace(/\/+$/, '');
const CAPTURE = args.includes('--capture');

const AMAZON_DE_TAG = 'tag=srihldecode00-21';
const AMAZON_NL_TAG = 'tag=srihldecoder2-21';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** The models this phase must verify. */
export const MODEL_NAMES = ['MS 170', 'MS 260', 'MS 261', 'MS 880', 'HT 131', 'FS 300', 'TS 420'];
const KNOWN_SLUGS = {
  'MS 170': 'ms-170',
  'MS 260': 'ms-260',
  'MS 261': 'ms-261',
  'MS 880': 'ms-880',
  'HT 131': 'ht-131',
  'FS 300': 'fs-300',
  'TS 420': 'ts-420'
};

/**
 * The category comes from the same database the German page router uses. Guessing
 * it goes wrong: HT 131 is filed under `kettingzagen` in the catalog, so a
 * hardcoded `heggenscharen` returned 404 and measured zero buttons.
 *
 * @returns {Array<{slug: string, model: string, category: string}>}
 */
export function resolveModels() {
  const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
  const models = [];
  for (const name of MODEL_NAMES) {
    const slug = KNOWN_SLUGS[name];
    const row = (database.models || []).find(model => String(model.slug || '') === slug
      || String(model.model_name || '').toUpperCase() === name.toUpperCase());
    if (!row) continue;
    models.push({ slug: row.slug || slug, model: name, category: row.category_slug || row.category || 'kettingzagen' });
  }
  return models;
}

const BASELINE = path.join(rootDir, 'data', 'affiliate', 'de14_production_baseline.json');
const REPORT = path.join(rootDir, 'data', 'affiliate', 'de14_production_verification.json');

async function fetchPage(pathname) {
  const response = await fetch(`${BASE}${pathname}`, {
    redirect: 'manual',
    headers: {
      'User-Agent': 'STIHLDecoder-DE14-ProductionCheck/1.0 (+https://www.stihldecoder.nl)',
      'Accept-Language': 'de-DE,de;q=0.9',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  return { status: response.status, html: await response.text() };
}

/**
 * @param {Object} model
 * @returns {Promise<Object>}
 */
export async function measureModelPage(model, fetchImpl = fetchPage) {
  const pagePath = `/de/${model.category}/${model.slug}/ersatzteile/`;
  const response = await fetchImpl(pagePath);
  const html = response.html || '';
  const amazonLinks = [...html.matchAll(/https:\/\/[a-z.]*amazon\.de\/dp\/([A-Z0-9]{10})\?tag=([a-z0-9-]+)/g)]
    .map(match => ({ asin: match[1], tag: match[2] }));
  const proofDates = [...html.matchAll(/Liefernachweis vom (\d{2})\.(\d{2})\.(\d{4})/g)]
    .map(match => `${match[3]}-${match[2]}-${match[1]}`);
  const ebayDe = (html.match(/https:\/\/[a-z.]*ebay\.de\/[^"'\s]+/g) || []).length;

  return {
    model: model.model,
    slug: model.slug,
    path: pagePath,
    status: response.status,
    documented_parts: (html.match(/data-de-part="/g) || []).length,
    amazon_de_buttons: amazonLinks.length,
    amazon_de_asins: [...new Set(amazonLinks.map(link => link.asin))].sort(),
    amazon_de_tags: [...new Set(amazonLinks.map(link => link.tag))],
    proof_dates: [...new Set(proofDates)].sort(),
    oldest_proof_date: proofDates.length > 0 ? [...proofDates].sort()[0] : null,
    newest_proof_date: proofDates.length > 0 ? [...proofDates].sort().slice(-1)[0] : null,
    ebay_de_buttons: ebayDe,
    has_dutch_tag: html.includes(AMAZON_NL_TAG),
    has_amazon_nl: html.includes('amazon.nl/dp/'),
    has_ebay_nl: /ebay\.nl\//.test(html)
  };
}

function validDates(page, now) {
  return page.proof_dates.filter(date => now - Date.parse(`${date}T00:00:00Z`) <= MAX_AGE_MS).length;
}

async function main() {
  const now = Date.now();
  const pages = [];
  for (const model of resolveModels()) pages.push(await measureModelPage(model));

  const totals = {
    amazon_de_buttons: pages.reduce((sum, page) => sum + page.amazon_de_buttons, 0),
    ebay_de_buttons: pages.reduce((sum, page) => sum + page.ebay_de_buttons, 0),
    documented_parts: pages.reduce((sum, page) => sum + page.documented_parts, 0),
    distinct_amazon_asins: new Set(pages.flatMap(page => page.amazon_de_asins)).size,
    pages_with_amazon_button: pages.filter(page => page.amazon_de_buttons > 0).length
  };

  const doc = {
    phase: 'DE-14',
    base_url: BASE,
    generated_at: new Date(now).toISOString(),
    mode: CAPTURE ? 'BASELINE' : 'VERIFY',
    totals,
    pages
  };

  if (CAPTURE) {
    fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
    fs.writeFileSync(BASELINE, `${JSON.stringify(doc, null, 2)}\n`);
    console.log(`Baseline written: ${path.relative(rootDir, BASELINE)}`);
    console.log(`${pages.length} model pages · ${totals.amazon_de_buttons} Amazon.de buttons · ${totals.ebay_de_buttons} eBay.de buttons`);
    for (const page of pages) console.log(`  ${page.model}: ${page.amazon_de_buttons} Amazon.de, ${page.ebay_de_buttons} eBay.de, proofs ${page.oldest_proof_date} → ${page.newest_proof_date}`);
    return;
  }

  const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : null;
  const bySlug = new Map((baseline ? baseline.pages : []).map(page => [page.slug, page]));

  const comparisons = pages.map((page) => {
    const before = bySlug.get(page.slug) || null;
    const lostAsins = before ? before.amazon_de_asins.filter(asin => !page.amazon_de_asins.includes(asin)) : [];
    const newAsins = before ? page.amazon_de_asins.filter(asin => !before.amazon_de_asins.includes(asin)) : [];
    return {
      model: page.model,
      slug: page.slug,
      amazon_de_buttons_before: before ? before.amazon_de_buttons : null,
      amazon_de_buttons_after: page.amazon_de_buttons,
      ebay_de_buttons_before: before ? before.ebay_de_buttons : null,
      ebay_de_buttons_after: page.ebay_de_buttons,
      undocumented_new_proof_dates: page.proof_dates.filter(date => !(before && before.proof_dates.includes(date))),
      lost_amazon_asins: lostAsins,
      new_amazon_asins: newAsins,
      valid_proof_dates_after: validDates(page, now),
      status: page.status,
      has_dutch_tag: page.has_dutch_tag,
      has_amazon_nl: page.has_amazon_nl,
      has_ebay_nl: page.has_ebay_nl
    };
  });

  const checks = [];
  const check = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  check('pages.all_200', pages.every(page => page.status === 200), pages.filter(page => page.status !== 200).map(page => [page.path, page.status]));
  check('pages.amazon_button_kept', comparisons.every(row => row.amazon_de_buttons_after >= 1), comparisons.filter(row => row.amazon_de_buttons_after < 1).map(row => row.model));
  check('pages.no_amazon_button_lost', comparisons.every(row => row.amazon_de_buttons_before === null || row.amazon_de_buttons_after >= row.amazon_de_buttons_before), comparisons.filter(row => row.amazon_de_buttons_before !== null && row.amazon_de_buttons_after < row.amazon_de_buttons_before).map(row => [row.model, row.amazon_de_buttons_before, row.amazon_de_buttons_after]));
  check('pages.no_amazon_asin_lost', comparisons.every(row => row.lost_amazon_asins.length === 0), comparisons.filter(row => row.lost_amazon_asins.length > 0).map(row => [row.model, row.lost_amazon_asins]));
  check('pages.ebay_kept', comparisons.every(row => row.ebay_de_buttons_before === null || row.ebay_de_buttons_after >= row.ebay_de_buttons_before), comparisons.filter(row => row.ebay_de_buttons_before !== null && row.ebay_de_buttons_after < row.ebay_de_buttons_before).map(row => row.model));
  check('pages.german_tag_only', pages.every(page => page.amazon_de_tags.every(tag => tag === 'srihldecode00-21')), pages.filter(page => page.amazon_de_tags.some(tag => tag !== 'srihldecode00-21')).map(page => [page.path, page.amazon_de_tags]));
  check('pages.no_dutch_market', pages.every(page => page.has_dutch_tag === false && page.has_amazon_nl === false), pages.filter(page => page.has_dutch_tag || page.has_amazon_nl).map(page => page.path));
  check('pages.proof_dates_present', pages.every(page => page.proof_dates.length > 0), pages.filter(page => page.proof_dates.length === 0).map(page => page.path));
  check('pages.proof_dates_inside_30_days', pages.every(page => validDates(page, now) === page.proof_dates.length), pages.filter(page => validDates(page, now) !== page.proof_dates.length).map(page => [page.path, page.proof_dates]));

  const failed = checks.filter(entry => !entry.ok);
  const report = {
    ...doc,
    baseline_generated_at: baseline ? baseline.generated_at : null,
    totals_before: baseline ? baseline.totals : null,
    comparisons,
    checks,
    summary: {
      models_checked: pages.length,
      checks: checks.length,
      checks_failed: failed.length,
      amazon_de_buttons_before: baseline ? baseline.totals.amazon_de_buttons : null,
      amazon_de_buttons_after: totals.amazon_de_buttons,
      ebay_de_buttons_before: baseline ? baseline.totals.ebay_de_buttons : null,
      ebay_de_buttons_after: totals.ebay_de_buttons
    }
  };

  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);

  for (const entry of checks) console.log(`${entry.ok ? '✅' : '❌'} ${entry.id}${entry.ok ? '' : ` ${JSON.stringify(entry.detail)}`}`);
  console.log('');
  for (const row of comparisons) {
    console.log(`  ${row.model}: Amazon.de ${row.amazon_de_buttons_before} → ${row.amazon_de_buttons_after} · eBay.de ${row.ebay_de_buttons_before} → ${row.ebay_de_buttons_after} · new proof dates ${row.undocumented_new_proof_dates.length}`);
  }
  console.log(`DE-14 production: ${checks.length - failed.length}/${checks.length} checks passed on ${BASE}`);
  console.log(`Amazon.de buttons ${report.summary.amazon_de_buttons_before} → ${report.summary.amazon_de_buttons_after}, eBay.de ${report.summary.ebay_de_buttons_before} → ${report.summary.ebay_de_buttons_after}`);
  if (failed.length > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  await main();
}
