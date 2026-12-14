import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  importPartnerCommissionCsv,
  summarizeCommissionLedger
} from '../src/analytics/PartnerRevenueLedger.js';
import { summarizeAnalyticsRows, EVENT_TYPES } from '../src/components/AnalyticsTracker.js';
import { buildRepairSymptomDiagnostics, renderRepairSymptomSectionHtml } from '../src/RepairSymptomIntelligence.js';
import { buildRepairToPartsLinks } from '../src/RepairToPartsIntelligence.js';
import { buildModelSeoProfile } from '../src/seo/ModelSeoProfile.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import { renderGermanModelPage } from '../src/components/de/GermanPages.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';
import { getQueryOpportunities } from '../src/seo/KeywordIntelligence.js';
import { defaultVerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';

defaultVerifiedOfferRegistry.productionActivationAllowed = true;
defaultVerifiedOfferRegistry.activeWhitelist = null;

const db = JSON.parse(fs.readFileSync(new URL('../data/stihl_database.json', import.meta.url), 'utf8'));

console.log('▶ Wave 9A — Groei, Conversie, Repair Intelligence & Revenue Ledger');

// 1. Revenue Ledger: missing report must stay Unknown (never €0) and duplicate CSVs must deduplicate
{
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stihl-w9a-'));
  const ledgerPath = path.join(tmpDir, 'commission_ledger.json');

  const emptySummary = summarizeCommissionLedger({ ledgerPath });
  assert.equal(emptySummary.reports_imported, 0);
  assert.equal(emptySummary.data_status, 'UNKNOWN_NO_REPORT');
  assert.equal(emptySummary.overall.confirmed_commission_eur, null);
  assert.equal(emptySummary.overall.confirmed_sales, null);
  assert.equal(emptySummary.overall.revenue_per_1000_visitors_eur, null);
  assert.equal(emptySummary.overall.display_commission, 'Onbekend');

  const todayIso = new Date().toISOString().slice(0, 10);
  const amazonCsv = [
    `Gecombineerde rapportage van ${todayIso} tot ${todayIso}`,
    'Categorie,Naam,ASIN,Datum,Tracking-ID,Klikken,Besteld,Verzonden,Retouren,Omzet,Commissie',
    `Onderdelen,"STIHL Bougie WSR6F",B001SAMPLE,${todayIso},srihldecoder2-21,12,2,2,0,"39,90","3,19"`
  ].join('\n');

  const ebayCsv = [
    'Transaction ID,Transaction Date,Campaign Name,Program,Item ID,Status,Quantity,Clicks,Sales,Earnings',
    `TX-9901,${todayIso},1346-53482-19255-0,eBay NL,1234567890,CONFIRMED,1,8,25.00,1.50`
  ].join('\n');

  const firstAmz = importPartnerCommissionCsv({ provider: 'amazon', csvText: amazonCsv, filename: 'amz.csv', ledgerPath });
  assert.equal(firstAmz.status, 'IMPORTED');
  assert.equal(firstAmz.rows_added, 1);

  const dupAmz = importPartnerCommissionCsv({ provider: 'amazon', csvText: amazonCsv, filename: 'amz_copy.csv', ledgerPath });
  assert.equal(dupAmz.rows_added, 0);
  assert.equal(dupAmz.rows_skipped_duplicate, 1);

  const firstEbay = importPartnerCommissionCsv({ provider: 'ebay', csvText: ebayCsv, filename: 'epn.csv', ledgerPath });
  assert.equal(firstEbay.rows_added, 1);

  const dupEbay = importPartnerCommissionCsv({ provider: 'ebay', csvText: ebayCsv, filename: 'epn.csv', ledgerPath });
  assert.equal(dupEbay.rows_added, 0);

  const populated = summarizeCommissionLedger({
    ledgerPath,
    visitorsByWindow: { '24h': 100, '7d': 500, '28d': 1000, '90d': 2000 }
  });
  assert.equal(populated.reports_imported, 2);
  assert.equal(populated.total_deduped_entries, 2);
  assert.equal(populated.overall.confirmed_sales, 3);
  assert.equal(populated.overall.confirmed_commission_eur, 4.69);
  assert.equal(populated.windows['28d'].amazon_commission_eur, 3.19);
  assert.equal(populated.windows['28d'].ebay_commission_eur, 1.5);
  assert.equal(populated.windows['28d'].revenue_per_1000_visitors_eur, 4.69);

  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// 2. AnalyticsTracker: 24h/7d/28d/90d windows, model/model_parts/passport views, CTR, Unknown revenue when empty
{
  const nowMs = Date.now();
  const isoAgo = (days) => new Date(nowMs - days * 86400 * 1000).toISOString();
  const sampleRows = [
    { event_type: EVENT_TYPES.MODEL_PAGE_VIEW, model_slug: 'ms-261', page_path: '/kettingzagen/ms-261/', metadata_json: JSON.stringify({ model: 'MS 261', site_language: 'nl-NL', visitor_country: 'NL' }), is_test: 0, created_at: isoAgo(1) },
    { event_type: EVENT_TYPES.MODEL_PARTS_PAGE_VIEW, model_slug: 'ms-261', page_path: '/kettingzagen/ms-261/onderdelen/', metadata_json: JSON.stringify({ model: 'MS 261', site_language: 'nl-NL', visitor_country: 'NL' }), is_test: 0, created_at: isoAgo(5) },
    { event_type: EVENT_TYPES.PASSPORT_VIEW, model_slug: null, page_path: '/stihl-paspoort/', metadata_json: JSON.stringify({ site_language: 'nl-NL', visitor_country: 'NL' }), is_test: 0, created_at: isoAgo(12) },
    { event_type: EVENT_TYPES.DECODER_USED, model_slug: 'ms-261', page_path: '/', metadata_json: JSON.stringify({ model: 'MS 261', site_language: 'nl-NL', visitor_country: 'NL' }), is_test: 0, created_at: isoAgo(40) },
    { event_type: EVENT_TYPES.AFFILIATE_CLICK, model_slug: 'ms-261', page_path: '/kettingzagen/ms-261/onderdelen/', metadata_json: JSON.stringify({ model: 'MS 261', provider: 'amazon', marketplace: 'amazon.nl', link_type: 'DIRECT_OFFER', site_language: 'nl-NL', visitor_country: 'NL' }), is_test: 0, created_at: isoAgo(1) },
    { event_type: EVENT_TYPES.AFFILIATE_CLICK, model_slug: 'br-600', page_path: '/de/bladblazers/br-600/', metadata_json: JSON.stringify({ model: 'BR 600', provider: 'ebay', marketplace: 'ebay.de', link_type: 'SEARCH_FALLBACK', site_language: 'de-DE', visitor_country: 'DE' }), is_test: 0, created_at: isoAgo(60) },
    { event_type: EVENT_TYPES.AFFILIATE_CLICK, model_slug: 'ms-261', page_path: '/kettingzagen/ms-261/', metadata_json: JSON.stringify({ model: 'MS 261', provider: 'amazon', link_type: 'DIRECT_OFFER' }), is_test: 1, created_at: isoAgo(0) }
  ];

  const nonExistLedger = path.join(os.tmpdir(), 'stihl-missing-ledger-w9a.json');
  const summary = summarizeAnalyticsRows(sampleRows, { nowMs, commissionLedgerPath: nonExistLedger });
  assert.equal(summary.totals.real_affiliate_clicks, 2);
  assert.equal(summary.totals.test_affiliate_clicks, 1);
  assert.equal(summary.totals.real_model_parts_page_views, 1);
  assert.equal(summary.totals.real_passport_views, 1);
  assert.equal(summary.totals.search_link_clicks, 1);
  assert.equal(summary.totals.direct_product_clicks, 1);
  assert.equal(summary.by_time_window.window_28d.real_affiliate_clicks, 1);
  assert.equal(summary.by_time_window.window_90d.real_affiliate_clicks, 2);
  assert.equal(summary.by_page_type.model_parts.views, 1);
  assert.equal(summary.by_page_type.model_parts.clicks, 1);
  assert.equal(summary.by_page_type.model_parts.ctr_pct, 100);
  assert.equal(summary.organic_visitors.organic_visitors, null);
  assert.equal(summary.confirmed_commissions.confirmed_commission_eur, null);
  assert.equal(summary.confirmed_commissions.display_commission, 'Onbekend');

  const monitorHtml = renderDatabaseMonitorHtml({
    modelCount: 507,
    canonicalPartCount: 18480,
    modelPartFitmentCount: 181394,
    indexableSeoPartCount: 3300,
    telemetrySummary: summary,
    dataSources: []
  });
  assert.ok(monitorHtml.includes('id="revenue-conversion-dashboard"'));
  assert.ok(monitorHtml.includes('24 uur'));
  assert.ok(monitorHtml.includes('7 dagen'));
  assert.ok(monitorHtml.includes('28 dagen'));
  assert.ok(monitorHtml.includes('90 dagen'));
  assert.ok(monitorHtml.includes('Onbekend (geen commissierapportage geïmporteerd)'));
}

// 3. RepairSymptomIntelligence safety & NL/DE parity
{
  const ms261 = db.models.find(m => m.slug === 'ms-261');
  const msa120 = db.models.find(m => m.slug === 'msa-120');
  const bg86 = db.models.find(m => m.slug === 'bg-86');
  assert.ok(ms261 && msa120 && bg86);

  const ms261Links = buildRepairToPartsLinks({ slug: 'ms-261', database: db });
  const nlDiag = buildRepairSymptomDiagnostics({ model: ms261, repairToParts: ms261Links, locale: 'nl-NL' });
  const deDiag = buildRepairSymptomDiagnostics({ model: ms261, repairToParts: buildRepairToPartsLinks({ slug: 'ms-261', database: db, locale: 'de-DE' }), locale: 'de-DE' });
  assert.ok(nlDiag.symptoms.length >= 4);
  assert.equal(nlDiag.symptoms.length, deDiag.symptoms.length);
  assert.ok(nlDiag.disclaimer.includes('mogelijke oorzaken'));
  assert.ok(deDiag.disclaimer.includes('Werkstattdiagnose'));

  const nlHtml = renderRepairSymptomSectionHtml({ diagnostics: nlDiag, locale: 'nl-NL', modelName: 'MS 261' });
  const deHtml = renderRepairSymptomSectionHtml({ diagnostics: deDiag, locale: 'de-DE', modelName: 'MS 261' });
  assert.ok(nlHtml.includes('Mogelijke oorzaken (geen definitieve diagnose)'));
  assert.ok(deHtml.includes('Mögliche Ursachen (kein Einzelbefund)'));
  assert.ok(!/Mogelijke oorzaken|onderhoudsset/i.test(deHtml), 'No Dutch leaks allowed on German repair symptom cards');

  const batteryDiag = buildRepairSymptomDiagnostics({ model: msa120, repairToParts: buildRepairToPartsLinks({ slug: 'msa-120', database: db }), locale: 'nl-NL' });
  const batteryIds = batteryDiag.symptoms.map(s => s.id);
  assert.ok(!batteryIds.includes('carburetor') && !batteryIds.includes('ignition') && !batteryIds.includes('starter-rope'));

  const blowerDiag = buildRepairSymptomDiagnostics({ model: bg86, repairToParts: buildRepairToPartsLinks({ slug: 'bg-86', database: db }), locale: 'nl-NL' });
  assert.ok(!blowerDiag.symptoms.some(s => s.id === 'chain-lubrication'));
}

// 4. Priority SEO, Buyable conversion strip, Repair Symptom HTML, Part detail FAQ & German parity
{
  const ms261 = db.models.find(m => m.slug === 'ms-261');
  const ms201tcm = db.models.find(m => m.slug === 'ms-201-tc-m');

  const seo261 = buildModelSeoProfile(ms261, db, { hasParts: true, sectionCount: 15, partCount: 180 });
  assert.ok(seo261.metaTitle.length <= 70);
  assert.ok(seo261.metaDescription.length >= 120 && seo261.metaDescription.length <= 165);
  assert.ok(seo261.faqs.some(f => f.key === 'repair'));

  if (ms201tcm) {
    const seoNoParts = buildModelSeoProfile(ms201tcm, db, { hasParts: false, sectionCount: 0, partCount: 0 });
    assert.ok(!/Onderdelen/i.test(seoNoParts.metaTitle));
    assert.ok(!/Onderdelen/i.test(seoNoParts.h1));
  }

  const nlModelHtml = renderModelPageHtml(ms261, db);
  assert.ok(nlModelHtml.includes('data-nl-model-buyable'));
  assert.ok(nlModelHtml.includes('Verzending NL bevestigd'));
  assert.ok(nlModelHtml.includes('data-repair-symptoms="wave9a"'));
  assert.ok(nlModelHtml.includes('Welke gegevens helpen bij onderhoud of storingen aan de STIHL MS 261?'));

  const deModelHtml = renderGermanModelPage(ms261, db);
  assert.ok(deModelHtml.includes('data-de-model-buyable'));
  assert.ok(deModelHtml.includes('data-repair-symptoms="wave9a"'));
  assert.ok(deModelHtml.includes('Störungshilfe &amp; Ursachen'));

  const partHtml = renderPartDetailPageHtml('00004007000', db);
  assert.ok(partHtml.includes('id="onderdeel-faq"'));
  assert.ok(partHtml.includes('"@type": "FAQPage"') || partHtml.includes('"@type":"FAQPage"'));
}

// 5. GSC Query Opportunities positions 4-20 bucket
{
  const opp = getQueryOpportunities();
  assert.ok(Array.isArray(opp.positions_4_20));
  assert.ok(opp.positions_4_20.length > 0);
}

console.log('✅ Wave 9A: Alle unit- en conversiecontroles geslaagd');
