import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';

import {
  COMMISSION_LIFECYCLES,
  previewPartnerCommissionCsv,
  importPartnerCommissionCsv,
  summarizeCommissionLedger
} from '../src/analytics/PartnerRevenueLedger.js';
import { getCommissionLedgerPath } from '../src/affiliate/AffiliateStoragePaths.js';
import { summarizeAnalyticsRows } from '../src/components/AnalyticsTracker.js';
import { renderRepairFinderHtml } from '../src/components/RepairFinderTemplate.js';
import { buildModelSeoProfile } from '../src/seo/ModelSeoProfile.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import { renderGermanHomePage, renderGermanModelPage, renderGermanModelSearchPage, renderGermanDecoderPage, renderGermanPassportPage } from '../src/components/de/GermanPages.js';
import { renderIntentPageHtml } from '../src/components/IntentPageTemplate.js';
import { generateNlSitemapXml, generateDeSitemapXml } from '../src/components/SitemapGenerator.js';
import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';

const rootDir = process.cwd();
const db = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
db.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));

test('1. PartnerRevenueLedger financial correctness: lifecycle, unshipped orders, returns, clawbacks, overlaps, FX & preview', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stihl-w9b-ledger-'));
  const ledgerPath = path.join(tmpDir, 'commission_ledger.json');
  const today = new Date().toISOString().slice(0, 10);

  // Persistent disk path resolution check
  const renderLedgerPath = getCommissionLedgerPath({ RENDER_DISK_PATH: '/var/data' }, () => false);
  assert.equal(renderLedgerPath, '/var/data/analytics/commission_ledger.json');

  // 1a. Ordered but UNSHIPPED Amazon row MUST NOT count as confirmed sale
  const amazonUnshippedCsv = [
    'Datum,ASIN,Naam,Tracking-ID,Klikken,Besteld,Verzonden,Retouren,Omzet,Commissie',
    `${today},B00UNSHIP,STIHL Luchtfilter,srihldecoder2-21,15,3,0,0,"59,85","0,00"`,
    `${today},B00SHIP01,STIHL Bougie,srihldecoder2-21,20,4,4,1,"40,00","2,40"`
  ].join('\n');

  // Dry-run preview must NOT mutate disk
  const preview = previewPartnerCommissionCsv({ provider: 'amazon', csvText: amazonUnshippedCsv, ledgerPath });
  assert.equal(preview.status, 'PREVIEW_READY');
  assert.equal(preview.rows_total, 2);
  assert.equal(preview.rows_new, 2);
  assert.equal(preview.lifecycle_breakdown.ORDERED_UNSHIPPED, 1);
  assert.equal(preview.lifecycle_breakdown.PARTIALLY_RETURNED, 1);
  assert.equal(preview.projected_overall.confirmed_sales, 3); // 4 shipped - 1 returned; 3 unshipped excluded!
  assert.equal(preview.projected_overall.ordered_unshipped_items, 3);
  assert.equal(fs.existsSync(ledgerPath), false, 'Preview must not persist ledger to disk');

  // Commit Amazon export
  const amzCommit = importPartnerCommissionCsv({ provider: 'amazon', csvText: amazonUnshippedCsv, filename: 'amz_nov.csv', ledgerPath });
  assert.equal(amzCommit.status, 'IMPORTED');
  assert.equal(amzCommit.rows_added, 2);

  // 1b. eBay EPN PENDING -> CONFIRMED -> REVERSED/clawback updates in-place by transaction_id
  const epnPendingCsv = [
    'Transaction ID,Transaction Date,Campaign Name,Program,Status,Quantity,Clicks,Sales,Earnings',
    `TX-1001,${today},1346-53482-19255-0,eBay NL,PENDING,1,10,50.00,3.00`,
    `TX-1002,${today},707-53477-19255-0,eBay DE,CONFIRMED,1,6,40.00,2.40`
  ].join('\n');
  importPartnerCommissionCsv({ provider: 'ebay', csvText: epnPendingCsv, ledgerPath });

  let sum = summarizeCommissionLedger({ ledgerPath });
  assert.equal(sum.overall.pending_items, 1);
  assert.equal(sum.overall.pending_commission_eur, 3.0);
  assert.equal(sum.overall.confirmed_sales, 4); // 3 Amazon + 1 eBay DE (PENDING excluded)
  assert.equal(sum.overall.confirmed_commission_eur, 4.8); // 2.40 + 2.40

  // Update TX-1001 to CONFIRMED + add negative clawback row TX-1003
  const epnUpdatedCsv = [
    'Transaction ID,Transaction Date,Campaign Name,Program,Status,Quantity,Clicks,Sales,Earnings',
    `TX-1001,${today},1346-53482-19255-0,eBay NL,PAID,1,10,50.00,3.00`,
    `TX-1003,${today},707-53477-19255-0,eBay DE,REVERSED,1,0,-20.00,-1.20`
  ].join('\n');
  const updRes = importPartnerCommissionCsv({ provider: 'ebay', csvText: epnUpdatedCsv, ledgerPath });
  assert.equal(updRes.rows_updated, 1);
  assert.equal(updRes.rows_added, 1);

  sum = summarizeCommissionLedger({ ledgerPath });
  assert.equal(sum.overall.confirmed_sales, 5); // 3 AMZ + TX-1001 + TX-1002
  assert.equal(sum.overall.paid_commission_eur, 3.0);
  assert.equal(sum.overall.negative_adjustments_eur, -1.2);
  assert.equal(sum.overall.confirmed_commission_eur, 6.6); // 2.40 + 3.00 + 2.40 - 1.20
  assert.equal(sum.overall.cancelled_or_returned_items, 2); // 1 AMZ partial return + 1 EPN reversed
  assert.ok(sum.coverage_by_provider_marketplace['ebay:ebay.de']);

  // 1c. Non-EUR USD without FX rate must refuse to report EUR sum, and convert cleanly WITH explicit FX rate
  const usdLedgerPath = path.join(tmpDir, 'usd_ledger.json');
  const usdCsv = [
    'Transaction ID,Transaction Date,Campaign Name,Program,Status,Quantity,Clicks,Sales,Earnings,Currency',
    `TX-USD-1,${today},1346-53482-19255-0,eBay NL,CONFIRMED,1,4,100.00,10.00,USD`
  ].join('\n');
  importPartnerCommissionCsv({ provider: 'ebay', csvText: usdCsv, ledgerPath: usdLedgerPath });
  const usdNoFx = summarizeCommissionLedger({ ledgerPath: usdLedgerPath });
  assert.equal(usdNoFx.overall.currency_status, 'NON_EUR_FX_RATE_REQUIRED');
  assert.equal(usdNoFx.overall.confirmed_commission_eur, null);
  assert.match(usdNoFx.overall.display_commission, /FX vereist/);

  const usdFxLedgerPath = path.join(tmpDir, 'usd_fx_ledger.json');
  importPartnerCommissionCsv({ provider: 'ebay', csvText: usdCsv, fxRatesToEur: { USD: 0.9 }, ledgerPath: usdFxLedgerPath });
  const usdWithFx = summarizeCommissionLedger({ ledgerPath: usdFxLedgerPath });
  assert.equal(usdWithFx.overall.confirmed_commission_eur, 9.0);

  // 1d. Partial overlapping period aggregates MUST be blocked (preserving Nov 1-24!), while full containment replaces cleanly
  const aggLedger = path.join(tmpDir, 'agg_ledger.json');
  const novCsv = [
    'Gecombineerde rapportage van 2026-11-01 tot 2026-11-30',
    'Tracking-ID,Klikken,Besteld,Verzonden,Commissie',
    'srihldecoder2-21,50,2,2,"5,00"'
  ].join('\n');
  const partialOverlapCsv = [
    'Gecombineerde rapportage van 2026-11-25 tot 2026-12-10',
    'Tracking-ID,Klikken,Besteld,Verzonden,Commissie',
    'srihldecoder2-21,80,3,3,"7,50"'
  ].join('\n');
  const fullContainCsv = [
    'Gecombineerde rapportage van 2026-11-01 tot 2026-12-10',
    'Tracking-ID,Klikken,Besteld,Verzonden,Commissie',
    'srihldecoder2-21,120,5,5,"12,50"'
  ].join('\n');
  importPartnerCommissionCsv({ provider: 'amazon', csvText: novCsv, ledgerPath: aggLedger });
  const partialPrev = previewPartnerCommissionCsv({ provider: 'amazon', csvText: partialOverlapCsv, ledgerPath: aggLedger });
  assert.equal(partialPrev.blocked, true, 'Partial period overlap preview must block commit');
  assert.equal(partialPrev.status, 'PREVIEW_BLOCKED_PARTIAL_OVERLAP');
  assert.throws(() => importPartnerCommissionCsv({ provider: 'amazon', csvText: partialOverlapCsv, ledgerPath: aggLedger }), /overlap/i);
  const novPreserved = summarizeCommissionLedger({ ledgerPath: aggLedger, now: new Date('2026-12-14T12:00:00Z') });
  assert.equal(novPreserved.overall.confirmed_commission_eur, 5.0, 'Original Nov 1-30 data must stay intact when partial overlap is blocked');

  // Spanning 40-day aggregate must NOT be misallocated into 24h/7d/28d short windows!
  const fullContainRes = importPartnerCommissionCsv({ provider: 'amazon', csvText: fullContainCsv, ledgerPath: aggLedger });
  assert.equal(fullContainRes.rows_superseded_overlap, 1);
  const aggSum = summarizeCommissionLedger({ ledgerPath: aggLedger, now: new Date('2026-12-14T12:00:00Z') });
  assert.equal(aggSum.total_deduped_entries, 1);
  assert.equal(aggSum.overall.confirmed_commission_eur, 12.5);
  assert.equal(aggSum.windows['24h'].confirmed_commission_eur, null);
  assert.equal(aggSum.windows['24h'].period_coverage_status, 'NO_ROWS_IN_WINDOW');
  assert.equal(aggSum.windows['7d'].confirmed_commission_eur, null);
  assert.equal(aggSum.windows['7d'].period_coverage_status, 'UNKNOWN_SPANNING_AGGREGATE');
  assert.equal(aggSum.windows['28d'].confirmed_commission_eur, null);
  assert.equal(aggSum.windows['28d'].period_coverage_status, 'UNKNOWN_SPANNING_AGGREGATE');
  assert.equal(aggSum.windows['90d'].confirmed_commission_eur, 12.5);

  // 1e. Public AnalyticsTracker redacts private CSV filenames
  const publicAnalytics = summarizeAnalyticsRows([], { commissionLedgerPath: ledgerPath });
  assert.equal('imports' in publicAnalytics.confirmed_commissions, false, 'Public telemetry must never leak CSV filenames');
  assert.ok(publicAnalytics.confirmed_commissions.coverage_by_provider_marketplace);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('2. Central NL (/storingen/) and DE (/de/stoerungen/) Repair Symptom Finder parity & grounding', () => {
  const nlDefault = renderRepairFinderHtml(db, { locale: 'nl-NL' });
  assert.ok(nlDefault.includes('Centrale STIHL Storingszoeker'));
  assert.ok(nlDefault.includes('hreflang="nl-NL"'));
  assert.ok(nlDefault.includes('hreflang="de-DE"'));
  assert.ok(!nlDefault.includes('noindex'));

  const nlMs261 = renderRepairFinderHtml(db, { locale: 'nl-NL', modelQuery: 'ms-261', symptomQuery: 'wont-start' });
  assert.ok(nlMs261.includes('MS 261'));
  assert.ok(nlMs261.includes('NGK BPMR 7 A'));
  assert.ok(nlMs261.includes('noindex, follow'), 'Filtered symptom queries should stay noindex, follow');

  const deMs261 = renderRepairFinderHtml(db, { locale: 'de-DE', modelQuery: 'ms-261', symptomQuery: 'wont-start' });
  assert.ok(deMs261.includes('Störungssuche STIHL MS 261'));
  assert.ok(deMs261.includes('Mögliche Ursachen'));
  assert.ok(!/Verzending NL|Mogelijke oorzaken|Gegarandeerd/i.test(deMs261), 'German repair finder must contain pure German terminology');

  // Battery model never triggers carb/sparkplug advice on finder
  const nlBattery = renderRepairFinderHtml(db, { locale: 'nl-NL', modelQuery: 'hsa-45', symptomQuery: 'wont-start' });
  assert.ok(!nlBattery.includes('NGK') && !nlBattery.includes('Carburateur H-stelschroef'));

  // Sitemaps include /storingen/ and /de/stoerungen/ (with DE indexation gate open)
  assert.ok(generateNlSitemapXml('https://www.stihldecoder.nl', db).includes('https://www.stihldecoder.nl/storingen/'));
  const prevDeApproved = process.env.DE_INDEX_APPROVED;
  process.env.DE_INDEX_APPROVED = 'true';
  try {
    assert.ok(generateDeSitemapXml('https://www.stihldecoder.nl', db).includes('https://www.stihldecoder.nl/de/stoerungen/'));
  } finally {
    if (prevDeApproved === undefined) delete process.env.DE_INDEX_APPROVED;
    else process.env.DE_INDEX_APPROVED = prevDeApproved;
  }

  // Discoverability from homepage, model pages, search, passport
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('href="/storingen/"'));
  assert.ok(renderGermanHomePage(db).includes('href="/de/stoerungen/"'));
  assert.ok(renderGermanModelSearchPage(db, {}).includes('href="/de/stoerungen/"'));
  const ms261Model = db.models.find((m) => m.slug === 'ms-261');
  assert.ok(renderModelPageHtml(ms261Model, db).includes('/storingen/?model=ms-261'));
  assert.ok(renderGermanModelPage(ms261Model, db).includes('/de/stoerungen/?modell=ms-261'));
  assert.ok(renderIntentPageHtml({ slug: 'stihl-paspoort', title: 'Paspoort' }, db).includes('/storingen/'));
  assert.ok(renderGermanPassportPage(db).includes('/de/stoerungen/'));
});

test('3. Priority GSC SEO enrichment & anti-cannibalization across NL and DE', () => {
  // Priority DE & NL models show confirmed specs in meta descriptions
  const m044 = db.models.find((m) => m.slug === '044');
  const de044 = renderGermanModelPage(m044, db);
  assert.ok(de044.includes('70,7 cm³'), '044 German page & meta must surface 70,7 cm³');

  const m024 = db.models.find((m) => m.slug === '024');
  const seo024 = buildModelSeoProfile(m024, db, { hasParts: true, sectionCount: 4, partCount: 239 });
  assert.ok(seo024.metaDescription.includes('42 cc'), 'NL 024 meta description must surface confirmed 42 cc');

  const mFs310 = db.models.find((m) => m.slug === 'fs-310');
  const seoFs310 = buildModelSeoProfile(mFs310, db, { hasParts: true, sectionCount: 5, partCount: 234 });
  assert.ok(seoFs310.metaDescription.includes('36.3 cc'), 'NL FS 310 meta description must surface confirmed 36.3 cc');

  // Cannibalization 1: German homepage vs German serial decoder
  const deHome = renderGermanHomePage(db);
  const deDec = renderGermanDecoderPage(db);
  const homeH1 = deHome.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] || '';
  const decH1 = deDec.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] || '';
  assert.notEqual(homeH1, decH1);
  assert.ok(!/Seriennummer entschlüsseln/i.test(homeH1), 'German homepage H1 must target catalog/parts, not decoder query');
  assert.ok(/Seriennummer prüfen/i.test(decH1), 'German decoder H1 must target Seriennummer prüfen');

  // Cannibalization 2: MS 200 vs MS 200 T, MS 341, SHE 71 explicit role distinction
  const mMs200 = db.models.find((m) => m.slug === 'ms-200');
  const mMs200T = db.models.find((m) => m.slug === 'ms-200-t');
  const mMs341 = db.models.find((m) => m.slug === 'ms-341');
  const mShe71 = db.models.find((m) => m.slug === 'she-71');

  assert.ok(renderModelPageHtml(mMs200, db).includes('/kettingzagen/ms-200-t/'));
  assert.ok(renderModelPageHtml(mMs200T, db).includes('Top-Handle'));
  assert.ok(renderGermanModelPage(mMs200, db).includes('Heckgriff'));
  assert.ok(renderGermanModelPage(mMs200T, db).includes('Top-Handle'));
  assert.ok(renderGermanModelPage(mMs341, db).includes('/de/kettingzagen/ms-361/'));
  assert.ok(renderGermanModelPage(mShe71, db).includes('Saughäcksler'));
});

test('4. KnowledgeBankPath supports cloud Linux mounts and preserves fail-closed ACCESS_UNAVAILABLE', () => {
  const readyCloud = resolveKnowledgeBank({
    env: { RUNNER_TEMP: '/tmp/gha-runner' },
    platform: 'linux',
    hasWindowsFilesystem: false,
    fsImpl: {
      statSync: (p) => {
        if (p === '/tmp/gha-runner/stihl-knowledge-bank') return { isDirectory: () => true };
        const e = new Error('missing'); e.code = 'ENOENT'; throw e;
      },
      readdirSync: () => ['manifest.json']
    }
  });
  assert.equal(readyCloud.status, 'READY');
  assert.equal(readyCloud.source, 'LINUX_CLOUD_OR_CACHE');

  const unavail = resolveKnowledgeBank({
    env: {},
    platform: 'linux',
    hasWindowsFilesystem: false,
    fsImpl: {
      statSync: () => { const e = new Error('missing'); e.code = 'ENOENT'; throw e; },
      readdirSync: () => []
    }
  });
  assert.equal(unavail.status, 'ACCESS_UNAVAILABLE');
  assert.equal(unavail.cloud_repository, 'gel2701/stihl-knowledge-bank-derived');
});

test('5. HTTP integration: protected /admin/revenue-import/ auth gate + dry-run preview -> commit', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stihl-w9b-srv-'));
  const ledgerFile = path.join(tmpDir, 'commission_ledger.json');
  const script = `
    import http from 'node:http';
    import { server } from './server.js';
    server.on('listening', () => {
      console.log('LISTEN_PORT=' + server.address().port);
    });
  `;
  // Instead of mutating global env in this process, start a quick child test server script?
  // Wait: importing server.js in a separate ephemeral child node process cleanly tests full HTTP server!
  const helperCode = `
    process.env.NODE_ENV = 'test';
    process.env.PORT = '0';
    process.env.COMMISSION_LEDGER_PATH = ${JSON.stringify(ledgerFile)};
    const { server } = await import('./server.js');
    const addr = await new Promise((res) => {
      if (server.listening) res(server.address());
      else server.once('listening', () => res(server.address()));
    });
    const base = 'http://127.0.0.1:' + addr.port;
    const assert = (await import('node:assert/strict')).default;

    // 5a. Fail closed 503 when ADMIN_AUDIT_KEY is unset
    delete process.env.ADMIN_AUDIT_KEY;
    delete process.env.INTERNAL_DASHBOARD_KEY;
    delete process.env.ADMIN_KEY;
    const r503 = await fetch(base + '/admin/revenue-import/');
    assert.equal(r503.status, 503);

    // 5b. 401 when secret set but header missing or wrong
    process.env.ADMIN_AUDIT_KEY = 'secret-w9b-99';
    const r401a = await fetch(base + '/admin/revenue-import/');
    assert.equal(r401a.status, 401);
    const r401b = await fetch(base + '/api/admin/revenue-import/preview', { method: 'POST', headers: { 'x-admin-key': 'wrong', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r401b.status, 401);

    // 5c. 200 authorized UI + preview -> commit
    const r200Ui = await fetch(base + '/admin/revenue-import/', { headers: { 'x-admin-key': 'secret-w9b-99' } });
    assert.equal(r200Ui.status, 200);
    const uiBody = await r200Ui.text();
    assert.ok(uiBody.includes('Commissie- &amp; Omzetimport'));

    const csv = 'Transaction ID,Transaction Date,Campaign Name,Program,Status,Quantity,Clicks,Sales,Earnings\\nTX-WEB-1,2026-12-12,1346-53482-19255-0,eBay NL,CONFIRMED,1,5,30.00,2.10';
    const rPrev = await fetch(base + '/api/admin/revenue-import/preview', {
      method: 'POST',
      headers: { 'x-admin-key': 'secret-w9b-99', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'ebay', csvText: csv, filename: 'test_epn.csv' })
    });
    assert.equal(rPrev.status, 200);
    const prevJson = await rPrev.json();
    assert.equal(prevJson.rows_new, 1);
    assert.equal(prevJson.projected_overall.confirmed_commission_eur, 2.1);

    const rCommit = await fetch(base + '/api/admin/revenue-import/commit', {
      method: 'POST',
      headers: { 'x-admin-key': 'secret-w9b-99', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'ebay', csvText: csv, filename: 'test_epn.csv' })
    });
    assert.equal(rCommit.status, 200);
    const commJson = await rCommit.json();
    assert.equal(commJson.status, 'IMPORTED');
    assert.equal(commJson.summary.overall.confirmed_commission_eur, 2.1);

    // Check NL & DE repair finder HTTP routes
    const rFindNl = await fetch(base + '/storingen/?model=ms-261');
    assert.equal(rFindNl.status, 200);
    const rFindDe = await fetch(base + '/de/stoerungen/?modell=044');
    assert.equal(rFindDe.status, 200);

    server.close();
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', helperCode], {
    cwd: rootDir,
    encoding: 'utf8',
    timeout: 15000
  });
  fs.rmSync(tmpDir, { recursive: true, force: true });
  assert.equal(run.status, 0, `HTTP test failed: ${run.stderr || run.stdout}`);
});
