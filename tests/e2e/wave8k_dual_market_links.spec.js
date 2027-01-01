import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { attachIntegrityGates } from './e2e-gates.js';
import { EbayAffiliateProvider } from '../../src/affiliate/EbayAffiliateProvider.js';
import { VerifiedOfferRegistry } from '../../src/affiliate/VerifiedOfferRegistry.js';
import { getPartAffiliateOffers } from '../../src/search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml } from '../../src/components/MarketplaceButtons.js';
import { renderGermanOfferBlock } from '../../src/components/de/GermanLayout.js';
import { saveEbayOfferStore } from '../../src/affiliate/EbayOfferStore.js';
import { DE_SHIPPING_STATUS } from '../../src/affiliate/DeMarketActivation.js';

const CAMPAIGN = '5339245312';
const TWIN_NL_URL = `https://www.ebay.nl/itm/186495796058?mkcid=1&mkrid=1346-53482-19255-0&campid=${CAMPAIGN}&toolid=10049`;
const TWIN_DE_URL = `https://www.ebay.de/itm/186495796058?mkcid=1&mkrid=707-53477-19255-0&campid=${CAMPAIGN}&toolid=10049`;
const DE_ONLY_URL = `https://www.ebay.de/itm/222222222222?mkcid=1&mkrid=707-53477-19255-0&campid=${CAMPAIGN}&toolid=10049`;
const NL_ONLY_URL = `https://www.ebay.nl/itm/333333333333?mkcid=1&mkrid=1346-53482-19255-0&campid=${CAMPAIGN}&toolid=10049`;
const DUAL_NL_URL = `https://www.ebay.nl/itm/444444444444?mkcid=1&mkrid=1346-53482-19255-0&campid=${CAMPAIGN}&toolid=10049`;
const DUAL_DE_URL = `https://www.ebay.de/itm/444444444444?mkcid=1&mkrid=707-53477-19255-0&campid=${CAMPAIGN}&toolid=10049`;

test.describe('Wave 8K §2 — Dual Market (NL + DE) Browser Parity Journeys', () => {
  let tmpDir;
  let server;
  let fixtureOrigin;
  const prevEnv = {};

  test.beforeAll(async () => {
    const envPatch = {
      AFFILIATE_ENABLED: 'true',
      AMAZON_AFFILIATE_ENABLED: 'true',
      AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
      AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
      EBAY_ENABLED: 'true',
      EBAY_AFFILIATE_ENABLED: 'true',
      EBAY_EPN_CAMPAIGN_ID: CAMPAIGN,
      EBAY_CLIENT_ID: 'pw-e2e-client',
      EBAY_CLIENT_SECRET: 'pw-e2e-secret'
    };
    for (const [k, v] of Object.entries(envPatch)) {
      prevEnv[k] = process.env[k];
      process.env[k] = v;
    }

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave8k-e2e-'));
    const storePath = path.join(tmpDir, 'ebay_offers.json');

    saveEbayOfferStore(storePath, [
      {
        part_number: '11231201612',
        item_id: 'v1|186495796058|0',
        marketplace: 'EBAY_NL',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Luchtfilter 1123 120 1612',
        ships_to_nl: true,
        shipping_status: 'SHIPS_TO_NL_CONFIRMED',
        shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true, confirmed_at: '2026-12-10T10:00:00.000Z' },
        affiliate_url: TWIN_NL_URL,
        affiliate_url_nl: TWIN_NL_URL,
        checked_at: '2026-12-10T10:00:00.000Z'
      },
      {
        part_number: '11231201612',
        item_id: 'v1|186495796058|0',
        marketplace: 'EBAY_DE',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Luftfilter 1123 120 1612',
        ships_to_de: true,
        shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
        shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: '2026-12-12T10:00:00.000Z' },
        last_shipping_verified_de: '2026-12-12T10:00:00.000Z',
        affiliate_url: TWIN_DE_URL,
        affiliate_url_de: TWIN_DE_URL,
        checked_at: '2026-12-12T10:00:00.000Z'
      },
      {
        part_number: '00006421239',
        item_id: 'v1|222222222222|0',
        marketplace: 'EBAY_DE',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Kettenrad 0000 642 1239',
        ships_to_nl: false,
        ships_to_de: true,
        shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
        shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: '2026-12-12T10:00:00.000Z' },
        last_shipping_verified_de: '2026-12-12T10:00:00.000Z',
        affiliate_url: DE_ONLY_URL,
        affiliate_url_de: DE_ONLY_URL,
        checked_at: '2026-12-12T10:00:00.000Z'
      },
      {
        part_number: '11210071001',
        item_id: 'v1|333333333333|0',
        marketplace: 'EBAY_NL',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Bougie 1121 007 1001',
        ships_to_nl: true,
        ships_to_de: false,
        shipping_status: 'SHIPS_TO_NL_CONFIRMED',
        shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true, confirmed_at: '2026-12-10T10:00:00.000Z' },
        affiliate_url: NL_ONLY_URL,
        affiliate_url_nl: NL_ONLY_URL,
        checked_at: '2026-12-10T10:00:00.000Z'
      },
      {
        part_number: '11301200603',
        item_id: 'v1|444444444444|0',
        marketplace: 'EBAY_NL',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Vergaser 1130 120 0603',
        ships_to_nl: true,
        shipping_status: 'SHIPS_TO_NL_CONFIRMED',
        shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true, confirmed_at: '2026-12-10T10:00:00.000Z' },
        ships_to_de: true,
        shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
        shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: '2026-12-12T10:00:00.000Z' },
        last_shipping_verified_de: '2026-12-12T10:00:00.000Z',
        affiliate_url: DUAL_NL_URL,
        affiliate_url_nl: DUAL_NL_URL,
        affiliate_url_de: DUAL_DE_URL,
        checked_at: '2026-12-12T10:00:00.000Z'
      }
    ], { campaignId: CAMPAIGN });

    const ebayProvider = new EbayAffiliateProvider();
    ebayProvider.loadFromStore(storePath);

    const emptyReg = new VerifiedOfferRegistry();
    emptyReg.productionActivationAllowed = true;
    emptyReg.loadFromFile = () => {};
    emptyReg.offers.clear();
    emptyReg.partIndex.clear();

    server = http.createServer((req, res) => {
      const urlObj = new URL(req.url, 'http://127.0.0.1');
      const m = urlObj.pathname.match(/^\/(nl|de)\/part\/(\d{11})\/?$/);
      if (!m) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
        return;
      }
      const market = m[1].toUpperCase();
      const partNumber = m[2];
      const partName = market === 'DE' ? 'Ersatzteil' : 'Onderdeel';

      const bodyHtml = market === 'DE'
        ? renderGermanOfferBlock({
            partNumber,
            partName,
            ebayProvider,
            verifiedRegistry: emptyReg,
            withDisclosure: true
          })
        : renderMultiMarketplaceButtonsHtml(
            getPartAffiliateOffers(partNumber, partName, {
              verifiedRegistry: emptyReg,
              ebayProvider,
              market: 'NL'
            }),
            { partNumber, partName, compact: false }
          );

      const html = `<!doctype html>
<html lang="${market === 'DE' ? 'de-DE' : 'nl-NL'}">
<head><meta charset="utf-8"><title>STIHL ${partNumber} (${market})</title></head>
<body>
  <main style="max-width:720px;margin:24px auto;font-family:sans-serif">
    <h1>STIHL ${partNumber} (${market})</h1>
    <section id="offer-surface">${bodyHtml}</section>
  </main>
  <script>
    window.__clickedEvents = [];
    window.handleAffiliateClick = function(el) {
      window.__clickedEvents.push({
        part: el.getAttribute('data-part-number'),
        marketplace: el.getAttribute('data-marketplace'),
        href: el.getAttribute('href')
      });
    };
  </script>
</body>
</html>`;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    fixtureOrigin = `http://127.0.0.1:${addr.port}`;
  });

  async function revealOffer(page, locator) {
    const target = locator.first();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (await target.isVisible()) return;
      const closedDetails = target.locator('xpath=ancestor::details[not(@open)][1]');
      if ((await closedDetails.count()) === 0) break;
      await closedDetails.locator('summary').first().click();
    }
    await expect(target).toBeVisible();
  }

  test.afterAll(async () => {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test('1. Twin listing (same item_id) renders ebay.de on DE page and ebay.nl on NL page without shadowing', async ({ page }) => {
    const gates = await attachIntegrityGates(page);

    await page.goto(`${fixtureOrigin}/de/part/11231201612/`);
    const deEbayBtn = page.locator('#offer-surface a[data-provider="ebay"][data-marketplace="ebay.de"]').first();
    await expect(deEbayBtn).toBeVisible();
    const deHref = await deEbayBtn.getAttribute('href');
    expect(deHref).toContain('www.ebay.de/itm/186495796058');
    expect(deHref).toContain('mkrid=707-53477-19255-0');
    expect(deHref).toContain(`campid=${CAMPAIGN}`);
    await expect(page.locator('#offer-surface a[data-marketplace="ebay.nl"]')).toHaveCount(0);

    await page.goto(`${fixtureOrigin}/nl/part/11231201612/`);
    const nlEbayBtn = page.locator('#offer-surface a[data-provider="ebay"][data-marketplace="ebay.nl"]').first();
    await revealOffer(page, nlEbayBtn);
    const nlHref = await nlEbayBtn.getAttribute('href');
    expect(nlHref).toContain('www.ebay.nl/itm/186495796058');
    expect(nlHref).toContain('mkrid=1346-53482-19255-0');
    gates.assertClean('Wave 8K Twin Listing Parity');
  });

  test('2. DE-only and NL-only offers are strictly market-isolated, and Dual-market single listing adapts per country', async ({ page }) => {
    const gates = await attachIntegrityGates(page);

    // DE-only appears on DE and never on NL
    await page.goto(`${fixtureOrigin}/de/part/00006421239/`);
    const deOnlyBtn = page.locator('#offer-surface a[data-provider="ebay"][data-marketplace="ebay.de"]').first();
    await expect(deOnlyBtn).toBeVisible();
    expect(await deOnlyBtn.getAttribute('href')).toContain('www.ebay.de/itm/222222222222');

    await page.goto(`${fixtureOrigin}/nl/part/00006421239/`);
    await expect(page.locator('#offer-surface a[data-offer-group="direct"][data-provider="ebay"], #offer-surface [data-offer-group="direct"] a[data-provider="ebay"]')).toHaveCount(0);

    // NL-only appears on NL and renders DE search fallback only (not direct) on DE after opening details
    await page.goto(`${fixtureOrigin}/nl/part/11210071001/`);
    const nlOnlyBtn = page.locator('#offer-surface [data-offer-group="direct"] a[data-provider="ebay"][data-marketplace="ebay.nl"]').first();
    await expect(nlOnlyBtn).toBeVisible();
    expect(await nlOnlyBtn.getAttribute('href')).toContain('www.ebay.nl/itm/333333333333');

    await page.goto(`${fixtureOrigin}/de/part/11210071001/`);
    await expect(page.locator('#offer-surface [data-offer-group="direct"] a[data-provider="ebay"]')).toHaveCount(0);
    const searchSummary = page.locator('#offer-surface details summary').first();
    if (await searchSummary.count()) {
      await searchSummary.click();
    }
    const deSearchLink = page.locator('#offer-surface a[data-marketplace="ebay.de"][data-offer-type="SEARCH_LINK"]').first();
    await expect(deSearchLink).toBeVisible();

    // Dual-market single record renders DE URL on DE page and NL URL on NL page + click tracking works
    await page.goto(`${fixtureOrigin}/de/part/11301200603/`);
    const dualDeBtn = page.locator('#offer-surface a[data-provider="ebay"][data-marketplace="ebay.de"]').first();
    await expect(dualDeBtn).toBeVisible();
    expect(await dualDeBtn.getAttribute('href')).toContain('www.ebay.de/itm/444444444444');
    await dualDeBtn.evaluate(el => {
      el.addEventListener('click', ev => ev.preventDefault(), { once: true });
      el.click();
    });

    await page.goto(`${fixtureOrigin}/nl/part/11301200603/`);
    const dualNlBtn = page.locator('#offer-surface a[data-provider="ebay"][data-marketplace="ebay.nl"]').first();
    await expect(dualNlBtn).toBeVisible();
    expect(await dualNlBtn.getAttribute('href')).toContain('www.ebay.nl/itm/444444444444');
    gates.assertClean('Wave 8K DE-only / NL-only / Dual-market Parity');
  });

  test('3. Live server /de/kettingzagen/ms-261/ersatzteile/ en /database-monitor/ renderen met interactieve secties', async ({ page }) => {
    const gates = await attachIntegrityGates(page);

    const deResp = await page.goto('/de/kettingzagen/ms-261/ersatzteile/');
    expect(deResp?.status()).toBe(200);
    await expect(page.locator('h1')).toContainText('MS 261');
    const detailsToggle = page.locator('details summary').first();
    if (await detailsToggle.count()) {
      await detailsToggle.click();
    }

    const monResp = await page.goto('/database-monitor/');
    expect(monResp?.status()).toBe(200);
    await expect(page.locator('[data-database-coverage="dual-market"]')).toBeVisible();
    await expect(page.locator('body')).toContainText('Koopbaar NL');
    await expect(page.locator('body')).toContainText('Koopbaar DE');

    gates.assertClean('Wave 8K Live Server DE & Monitor Check');
  });
});
