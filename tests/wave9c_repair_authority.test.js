import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.DE_INDEX_APPROVED = 'true';

const {
  REPAIR_AUTHORITY_ALLOWLIST,
  getAllRepairAuthorityEntries,
  findRepairAuthorityEntryByNlPath,
  findRepairAuthorityEntryByDePath,
  getRepairAuthorityEntriesForModel
} = await import('../src/repair/RepairAuthorityCatalog.js');
const { renderRepairAuthorityPageHtml } = await import('../src/components/RepairAuthorityPageTemplate.js');
const { renderRepairFinderHtml } = await import('../src/components/RepairFinderTemplate.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderGermanModelPage } = await import('../src/components/de/GermanPages.js');
const { generateNlSitemapXml, generateDeSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { defaultVerifiedOfferRegistry } = await import('../src/affiliate/VerifiedOfferRegistry.js');
const {
  previewPartnerCommissionCsv,
  importPartnerCommissionCsv,
  summarizeCommissionLedger
} = await import('../src/analytics/PartnerRevenueLedger.js');

const rootDir = process.cwd();
const db = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
db.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));

test('1. Curated 15 Repair Authority Pages (NL + DE): allowlist, grounding, hreflang, specs & dual-market offers', () => {
  const entries = getAllRepairAuthorityEntries();
  assert.equal(entries.length, 15, 'Allowlist must stay strictly bounded at 15 repair pages per language');

  const prevAllowed = defaultVerifiedOfferRegistry.productionActivationAllowed;
  const prevWhitelist = defaultVerifiedOfferRegistry.activeWhitelist;
  defaultVerifiedOfferRegistry.productionActivationAllowed = true;
  defaultVerifiedOfferRegistry.activeWhitelist = null;

  try {
    const nlPaths = new Set();
    const dePaths = new Set();

    for (const entry of entries) {
      assert.equal(findRepairAuthorityEntryByNlPath(entry.nlPath)?.id, entry.id);
      assert.equal(findRepairAuthorityEntryByDePath(entry.dePath)?.id, entry.id);
      assert.ok(!nlPaths.has(entry.nlPath), `Duplicate NL path: ${entry.nlPath}`);
      assert.ok(!dePaths.has(entry.dePath), `Duplicate DE path: ${entry.dePath}`);
      nlPaths.add(entry.nlPath);
      dePaths.add(entry.dePath);

      const nlHtml = renderRepairAuthorityPageHtml({ entry, database: db, locale: 'nl-NL' });
      const deHtml = renderRepairAuthorityPageHtml({ entry, database: db, locale: 'de-DE' });

      assert.match(nlHtml, /<meta name="robots" content="index, follow">/);
      assert.match(nlHtml, new RegExp(`<link rel="canonical" href="https://www\\.stihldecoder\\.nl${entry.nlPath}">`));
      assert.match(nlHtml, new RegExp(`hreflang="de-DE" href="https://www\\.stihldecoder\\.nl${entry.dePath}"`));
      assert.match(nlHtml, /"@type":\s*"FAQPage"/);
      assert.equal((nlHtml.match(/<h1\b/gi) || []).length, 1, `${entry.nlPath} must have single H1`);
      assert.ok(/bewezen onderdelen|mogelijke oorzaken/i.test(nlHtml), `${entry.nlPath} missing grounded framing`);
      assert.ok(/amazon\.nl|ebay\.nl/i.test(nlHtml), `${entry.nlPath} must surface proven NL direct offers`);
      assert.ok(!/amazon\.de|ebay\.de/i.test(nlHtml), `${entry.nlPath} must not leak DE affiliate links`);

      assert.match(deHtml, /<meta name="robots" content="index, follow">/);
      assert.match(deHtml, new RegExp(`<link rel="canonical" href="https://www\\.stihldecoder\\.nl${entry.dePath}">`));
      assert.match(deHtml, new RegExp(`hreflang="nl-NL" href="https://www\\.stihldecoder\\.nl${entry.nlPath}"`));
      assert.match(deHtml, /"@type":\s*"FAQPage"/);
      assert.equal((deHtml.match(/<h1\b/gi) || []).length, 1, `${entry.dePath} must have single H1`);
      assert.ok(/amazon\.de|ebay\.de/i.test(deHtml), `${entry.dePath} must surface proven DE direct offers`);
      assert.ok(!/amazon\.nl|ebay\.nl/i.test(deHtml), `${entry.dePath} must not leak NL affiliate links`);
      assert.ok(!deHtml.includes('Algemene STIHL-onderhoudsgids'), `${entry.dePath} leaked Dutch copy onto German page`);
    }
  } finally {
    defaultVerifiedOfferRegistry.productionActivationAllowed = prevAllowed;
    defaultVerifiedOfferRegistry.activeWhitelist = prevWhitelist;
  }

  // Model page & sitemap cross-links
  const ms261 = db.models.find((m) => m.slug === 'ms-261');
  const m044 = db.models.find((m) => m.slug === '044');
  assert.ok(ms261 && m044);

  const ms261Nl = renderModelPageHtml(ms261, db);
  assert.ok(ms261Nl.includes('/reparatie/ms-261-start-niet/'));
  assert.ok(ms261Nl.includes('/reparatie/ms-261-geen-kettingolie/'));

  const m044De = renderGermanModelPage(m044, db);
  assert.ok(m044De.includes('/de/reparatur/044-springt-nicht-an/'));

  const nlSitemap = generateNlSitemapXml('https://www.stihldecoder.nl', db);
  const deSitemap = generateDeSitemapXml('https://www.stihldecoder.nl', db);
  for (const entry of entries) {
    assert.ok(nlSitemap.includes(`https://www.stihldecoder.nl${entry.nlPath}`), `NL sitemap missing ${entry.nlPath}`);
    assert.ok(deSitemap.includes(`https://www.stihldecoder.nl${entry.dePath}`), `DE sitemap missing ${entry.dePath}`);
  }
});

test('2. Guided Interactive Diagnosis Panel adapts to Petrol vs Battery models and stays noindex on filtered finder URLs', () => {
  const nlPetrolFinder = renderRepairFinderHtml(db, { locale: 'nl-NL', modelQuery: 'ms-261' });
  assert.match(nlPetrolFinder, /<meta name="robots" content="noindex, follow">/);
  assert.ok(nlPetrolFinder.includes('data-guided-triage="wave9c"'));
  assert.ok(nlPetrolFinder.includes('data-machine-drive="petrol"'));
  assert.ok(nlPetrolFinder.includes('name="sparkPlug"'));
  assert.ok(nlPetrolFinder.includes('Voorlopig — geen definitieve diagnose'));
  assert.ok(nlPetrolFinder.includes('/reparatie/ms-261-start-niet/'));

  const deBatteryFinder = renderRepairFinderHtml(db, { locale: 'de-DE', modelQuery: 'hsa-45' });
  assert.match(deBatteryFinder, /<meta name="robots" content="noindex, follow">/);
  assert.ok(deBatteryFinder.includes('data-guided-triage="wave9c"'));
  assert.ok(deBatteryFinder.includes('data-machine-drive="battery"'));
  assert.ok(deBatteryFinder.includes('name="batteryCharge"'));
  assert.ok(!deBatteryFinder.includes('name="sparkPlug"'), 'Battery model must not show petrol spark-plug selector');
  assert.ok(!deBatteryFinder.includes('Bougie'), 'German finder must not show Dutch copy');

  // Overview hub links cleanly to all 15 guides
  const overviewNl = renderRepairFinderHtml(db, { locale: 'nl-NL' });
  assert.ok(overviewNl.includes('data-repair-authority-hub="wave9c"'));
  assert.ok(overviewNl.includes('/reparatie/ts-410-start-niet/'));
});

test('3. PartnerRevenueLedger financial correctness: partial period overlap blocking, aggregate-vs-detail isolation & window allocation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stihl-w9c-ledger-'));
  const ledgerPath = path.join(tmpDir, 'commission_ledger.json');

  // 3a. Existing full November aggregate (Nov 1-30, EUR 100.00)
  const novCsv = [
    'Start Date,End Date,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings',
    '2026-11-01,2026-11-30,srihldecoder2-21,200,10,10,0,1500.00,100.00'
  ].join('\n');
  const firstCommit = importPartnerCommissionCsv({ provider: 'amazon', csvText: novCsv, filename: 'nov.csv', ledgerPath });
  assert.equal(firstCommit.rows_added, 1);

  // 3b. Partially overlapping aggregate (Nov 25 - Dec 10) MUST BE BLOCKED (must not wipe Nov 1-24!)
  const partialOverlapCsv = [
    'Start Date,End Date,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings',
    '2026-11-25,2026-12-10,srihldecoder2-21,120,6,6,0,900.00,60.00'
  ].join('\n');
  const blockedPreview = previewPartnerCommissionCsv({ provider: 'amazon', csvText: partialOverlapCsv, ledgerPath });
  assert.equal(blockedPreview.blocked, true);
  assert.equal(blockedPreview.status, 'PREVIEW_BLOCKED_PARTIAL_OVERLAP');
  assert.equal(blockedPreview.overlap_conflicts[0].code, 'PARTIAL_PERIOD_OVERLAP_BLOCKED');

  assert.throws(
    () => importPartnerCommissionCsv({ provider: 'amazon', csvText: partialOverlapCsv, filename: 'partial.csv', ledgerPath }),
    (err) => err && err.code === 'PARTIAL_PERIOD_OVERLAP_BLOCKED'
  );

  // Verify historical Nov 1-30 EUR 100.00 is 100% intact
  let sum = summarizeCommissionLedger({ ledgerPath, nowMs: Date.parse('2026-12-14T12:00:00Z') });
  assert.equal(sum.overall.confirmed_commission_eur, 100.00);
  assert.equal(sum.overall.confirmed_sales, 10);

  // 3c. Partial detail rows (only Nov 25-26) overlapping Nov 1-30 aggregate MUST ALSO BE BLOCKED (not covering all 30 days!)
  const partialDetailCsv = [
    'Date,ASIN,Title,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings',
    '2026-11-25,B00TEST01,Part A,srihldecoder2-21,10,1,1,0,50.00,5.00'
  ].join('\n');
  const detailConflictPreview = previewPartnerCommissionCsv({ provider: 'amazon', csvText: partialDetailCsv, ledgerPath });
  assert.equal(detailConflictPreview.blocked, true);
  assert.equal(detailConflictPreview.overlap_conflicts[0].code, 'DETAIL_VS_AGGREGATE_OVERLAP_BLOCKED');

  // 3d. Full superset aggregate (Nov 1 - Dec 10, EUR 160.00) DOES cleanly supersede Nov 1-30
  const fullSupersetCsv = [
    'Start Date,End Date,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings',
    '2026-11-01,2026-12-10,srihldecoder2-21,320,16,16,0,2400.00,160.00'
  ].join('\n');
  const supersetPreview = previewPartnerCommissionCsv({ provider: 'amazon', csvText: fullSupersetCsv, ledgerPath });
  assert.equal(supersetPreview.blocked, false);
  assert.equal(supersetPreview.rows_superseded_overlap, 1);
  importPartnerCommissionCsv({ provider: 'amazon', csvText: fullSupersetCsv, filename: 'nov_dec10.csv', ledgerPath });

  // 3d-bis. Spanning aggregate alone (Nov 1 - Dec 10) evaluated on Dec 14 MUST yield UNKNOWN_SPANNING_AGGREGATE (null, never €0) for 7d/28d
  sum = summarizeCommissionLedger({ ledgerPath, nowMs: Date.parse('2026-12-14T12:00:00Z') });
  assert.equal(sum.windows['24h'].period_coverage_status, 'NO_ROWS_IN_WINDOW');
  assert.equal(sum.windows['7d'].period_coverage_status, 'UNKNOWN_SPANNING_AGGREGATE');
  assert.equal(sum.windows['7d'].confirmed_commission_eur, null, '7d must not invent pro-rata or zero commission from spanning aggregate');
  assert.equal(sum.windows['28d'].period_coverage_status, 'UNKNOWN_SPANNING_AGGREGATE');
  assert.equal(sum.windows['28d'].confirmed_commission_eur, null);
  assert.equal(sum.windows['90d'].period_coverage_status, 'COMPLETE_WINDOW');
  assert.equal(sum.windows['90d'].confirmed_commission_eur, 160.00);
  assert.deepEqual(sum.incomplete_windows.map((w) => w.window), ['7d', '28d']);

  // 3e. Incoming aggregate spanning existing detail rows is blocked too
  const detailDec12Csv = [
    'Date,ASIN,Title,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings',
    '2026-12-12,B00TEST02,Part B,srihldecoder2-21,5,1,1,0,40.00,2.40'
  ].join('\n');
  importPartnerCommissionCsv({ provider: 'amazon', csvText: detailDec12Csv, ledgerPath });

  const aggOverDetailCsv = [
    'Start Date,End Date,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings',
    '2026-12-11,2026-12-13,srihldecoder2-21,25,2,2,0,90.00,5.00'
  ].join('\n');
  assert.throws(
    () => importPartnerCommissionCsv({ provider: 'amazon', csvText: aggOverDetailCsv, ledgerPath }),
    (err) => err && err.code === 'AGGREGATE_VS_DETAIL_OVERLAP_BLOCKED'
  );

  // 3f. With exact Dec 12 row + Nov 1 - Dec 10 spanning aggregate, 7d/28d report INCOMPLETE_WITH_SPANNING_AGGREGATE (only exact 2.40) and 90d reports 162.40
  sum = summarizeCommissionLedger({ ledgerPath, nowMs: Date.parse('2026-12-14T12:00:00Z') });
  assert.equal(sum.windows['24h'].period_coverage_status, 'NO_ROWS_IN_WINDOW');
  assert.equal(sum.windows['7d'].period_coverage_status, 'INCOMPLETE_WITH_SPANNING_AGGREGATE');
  assert.equal(sum.windows['7d'].confirmed_commission_eur, 2.40);
  assert.equal(sum.windows['28d'].period_coverage_status, 'INCOMPLETE_WITH_SPANNING_AGGREGATE');
  assert.equal(sum.windows['90d'].period_coverage_status, 'COMPLETE_WINDOW');
  assert.equal(sum.windows['90d'].confirmed_commission_eur, 162.40);
  assert.deepEqual(sum.incomplete_windows.map((w) => w.window), ['7d', '28d']);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('4. HTTP integration: Repair Authority routes, 404 boundaries, Admin Render guide & blocked overlap API', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stihl-w9c-http-'));
  const ledgerFile = path.join(tmpDir, 'commission_ledger.json');
  const helperCode = `
    process.env.NODE_ENV = 'test';
    process.env.PORT = '0';
    process.env.DE_INDEX_APPROVED = 'true';
    process.env.ADMIN_AUDIT_KEY = 'secret-w9c-key';
    process.env.COMMISSION_LEDGER_PATH = ${JSON.stringify(ledgerFile)};
    const { server } = await import('./server.js');
    const addr = await new Promise((res) => {
      if (server.listening) res(server.address());
      else server.once('listening', () => res(server.address()));
    });
    const base = 'http://127.0.0.1:' + addr.port;
    const assert = (await import('node:assert/strict')).default;

    // 4a. Curated NL & DE repair pages answer 200; unknown /reparatie/ fails closed 404; trailing slash redirects 301
    const rNl = await fetch(base + '/reparatie/ms-261-start-niet/');
    assert.equal(rNl.status, 200);
    const nlText = await rNl.text();
    assert.ok(nlText.includes('STIHL MS 261 start niet'));

    const rNlNoSlash = await fetch(base + '/reparatie/ms-261-start-niet', { redirect: 'manual' });
    assert.equal(rNlNoSlash.status, 301);

    const rNl404 = await fetch(base + '/reparatie/niet-bestaande-gids/');
    assert.equal(rNl404.status, 404);

    const rDe = await fetch(base + '/de/reparatur/044-springt-nicht-an/');
    assert.equal(rDe.status, 200);
    const deText = await rDe.text();
    assert.ok(deText.includes('STIHL 044 springt nicht an'));

    const rDe404 = await fetch(base + '/de/reparatur/unbekannt/');
    assert.equal(rDe404.status, 404);

    // 4b. Admin UI exposes Render ADMIN_AUDIT_KEY guide & blocks partial overlap over API
    const rAdmin = await fetch(base + '/admin/revenue-import/', { headers: { 'x-admin-key': 'secret-w9c-key' } });
    assert.equal(rAdmin.status, 200);
    const adminHtml = await rAdmin.text();
    assert.ok(adminHtml.includes('data-revenue-setup-guide="wave9c"'));
    assert.ok(adminHtml.includes('ADMIN_AUDIT_KEY'));

    const csv1 = 'Start Date,End Date,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings\\n2026-11-01,2026-11-30,srihldecoder2-21,100,5,5,0,500.00,40.00';
    const c1 = await fetch(base + '/api/admin/revenue-import/commit', {
      method: 'POST',
      headers: { 'x-admin-key': 'secret-w9c-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'amazon', csvText: csv1 })
    });
    assert.equal(c1.status, 200);

    const csvPartial = 'Start Date,End Date,Tracking ID,Clicks,Ordered Items,Shipped Items,Returned Items,Revenue,Earnings\\n2026-11-25,2026-12-10,srihldecoder2-21,50,2,2,0,200.00,15.00';
    const pPartial = await fetch(base + '/api/admin/revenue-import/preview', {
      method: 'POST',
      headers: { 'x-admin-key': 'secret-w9c-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'amazon', csvText: csvPartial })
    });
    assert.equal(pPartial.status, 200);
    const pJson = await pPartial.json();
    assert.equal(pJson.blocked, true);

    const cBlocked = await fetch(base + '/api/admin/revenue-import/commit', {
      method: 'POST',
      headers: { 'x-admin-key': 'secret-w9c-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'amazon', csvText: csvPartial })
    });
    assert.equal(cBlocked.status, 400);

    server.close();
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', helperCode], {
    cwd: rootDir,
    encoding: 'utf8',
    timeout: 15000
  });
  fs.rmSync(tmpDir, { recursive: true, force: true });
  assert.equal(run.status, 0, `Wave 9C HTTP test failed: ${run.stderr || run.stdout}`);
});
