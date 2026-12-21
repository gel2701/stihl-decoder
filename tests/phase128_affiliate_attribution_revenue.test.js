import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildAffiliateSubId,
  localizeMarketplaceLabel,
  withAffiliateAttribution
} from '../src/affiliate/Attribution.js';
import { fetchAllAnalyticsRows } from '../src/components/AnalyticsTracker.js';
import { renderMultiMarketplaceButtonsHtml } from '../src/components/MarketplaceButtons.js';

test('Phase 128 — 1. Amazon ascsubtag and eBay customid are added without changing tag or campaign', () => {
  const amazon = withAffiliateAttribution(
    'https://www.amazon.nl/dp/B00TEST123?tag=srihldecoder2-21',
    { marketplace: 'amazon.nl', pageType: 'part_detail', partNumber: '11231200605', placement: 'primary', linkType: 'DIRECT_OFFER' }
  );
  const amazonUrl = new URL(amazon);
  assert.equal(amazonUrl.hostname, 'www.amazon.nl');
  assert.equal(amazonUrl.pathname, '/dp/B00TEST123');
  assert.equal(amazonUrl.searchParams.get('tag'), 'srihldecoder2-21');
  assert.equal(amazonUrl.searchParams.getAll('tag').length, 1);
  assert.equal(amazonUrl.searchParams.getAll('ascsubtag').length, 1);
  assert.match(amazonUrl.searchParams.get('ascsubtag'), /^sd_az_nl_part-detail_p11231200605_primary_d$/);

  const ebay = withAffiliateAttribution(
    'https://www.ebay.nl/itm/123?mkevt=1&mkcid=1&mkrid=1346-53482-19255-0&campid=5339245312&customid=&toolid=10049',
    { marketplace: 'ebay.nl', pageType: 'search', partNumber: '11231200605', placement: 'listing', linkType: 'DIRECT_OFFER' }
  );
  const ebayUrl = new URL(ebay);
  assert.equal(ebayUrl.hostname, 'www.ebay.nl');
  assert.equal(ebayUrl.pathname, '/itm/123');
  assert.equal(ebayUrl.searchParams.get('campid'), '5339245312');
  assert.equal(ebayUrl.searchParams.get('mkrid'), '1346-53482-19255-0');
  assert.equal(ebayUrl.searchParams.getAll('customid').length, 1);
  assert.match(ebayUrl.searchParams.get('customid'), /^sd_eb_nl_search_p11231200605_listing_d$/);
});

test('Phase 128 — 2. Existing non-empty sub-ID, tag, fragment and unsupported URLs are preserved', () => {
  const existing = 'https://www.amazon.de/dp/B00TEST123?tag=srihldecode00-21&ascsubtag=existing-id#details';
  assert.equal(withAffiliateAttribution(existing, { marketplace: 'amazon.de', partNumber: '11231200605' }), existing);

  const existingEbay = 'https://www.ebay.de/itm/456?campid=5339245312&customid=campaign_existing';
  assert.equal(withAffiliateAttribution(existingEbay, { marketplace: 'ebay.de', partNumber: '11231200605' }), existingEbay);

  const http = 'http://www.amazon.nl/dp/B00TEST123?tag=srihldecoder2-21';
  assert.equal(withAffiliateAttribution(http, { marketplace: 'amazon.nl' }), http);
  const other = 'https://example.com/product?tag=abc-21';
  assert.equal(withAffiliateAttribution(other, { marketplace: 'amazon.nl' }), other);
  assert.equal(withAffiliateAttribution('not a url', { marketplace: 'amazon.nl' }), 'not a url');
});

test('Phase 128 — 3. Sub-ID is deterministic, non-personal and capped at 100 characters', () => {
  const id = buildAffiliateSubId({
    provider: 'amazon',
    marketplace: 'amazon.de',
    pageType: 'model_parts',
    partNumber: '1123 120 0605',
    model: 'MS 261 / 261 C',
    placement: 'listing',
    linkType: 'SEARCH_FALLBACK'
  });
  assert.equal(id, buildAffiliateSubId({
    provider: 'amazon',
    marketplace: 'amazon.de',
    pageType: 'model_parts',
    partNumber: '1123 120 0605',
    model: 'MS 261 / 261 C',
    placement: 'listing',
    linkType: 'SEARCH_FALLBACK'
  }));
  assert.ok(id.length <= 100);
  assert.match(id, /^sd_az_de_model-parts_p11231200605_listing_s$/);
  assert.ok(!id.includes('@'));
});

test('Phase 128 — 4. Marketplace labels can name the domain and marketplace buttons stay explicit', () => {
  assert.equal(localizeMarketplaceLabel('Bekijk onderdeel op Amazon', 'amazon.nl'), 'Bekijk onderdeel op Amazon.nl');
  assert.equal(localizeMarketplaceLabel('Teil bei Amazon ansehen', 'amazon.de'), 'Teil bei Amazon.de ansehen');
  assert.equal(localizeMarketplaceLabel('Bekijk onderdeel op Amazon.nl', 'amazon.nl'), 'Bekijk onderdeel op Amazon.nl');

  const html = renderMultiMarketplaceButtonsHtml({
    direct_offers: [{
      provider: 'amazon',
      marketplace: 'amazon.nl',
      url: 'https://www.amazon.nl/dp/B00TEST123?tag=srihldecoder2-21',
      is_direct: true,
      is_verified: true,
      asin: 'B00TEST123',
      is_genuine_oem: true,
      offer_type: 'MANUAL_ASIN',
      match_type: 'MANUAL_ASIN'
    }],
    search_offers: []
  }, { partNumber: '11231200605', pageType: 'part_detail', locale: 'nl-NL' });

  assert.ok(html.includes('Bekijk onderdeel op Amazon'), 'Neutral direct CTA is rendered');
  assert.ok(html.includes('data-product-label="Origineel STIHL"'), 'OEM classification stays visible as a separate product label');
  assert.ok(html.includes('data-cta-marketplace="amazon.nl"'), 'Marketplace domain is visible in the button');
  const href = html.match(/href="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  assert.ok(href, 'Button has an href');
  const parsed = new URL(href);
  assert.equal(parsed.searchParams.get('tag'), 'srihldecoder2-21');
  assert.equal(parsed.searchParams.get('ascsubtag'), 'sd_az_nl_part-detail_p11231200605_primary_d');
});

test('Phase 128 — 5. Telemetry reads every row with keyset pagination and no 100.000 cap', async () => {
  const total = 100005;
  const db = {
    all(sql, params, callback) {
      const limit = Number(params[params.length - 1]);
      const before = params.length === 2 ? Number(params[0]) : total + 1;
      const end = Math.min(before - 1, total);
      const start = Math.max(1, end - limit + 1);
      const rows = [];
      for (let id = end; id >= start; id -= 1) {
        rows.push({
          id,
          event_type: id % 1000 === 0 ? 'affiliate_click' : 'page_view',
          model_slug: null,
          page_path: '/',
          metadata_json: '{}',
          is_test: 0,
          created_at: '2026-12-20T00:00:00.000Z'
        });
      }
      callback(null, rows);
    }
  };

  const rows = await fetchAllAnalyticsRows(db, 20000);
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, total);
  assert.equal(rows[0].id, total);
  assert.equal(rows[rows.length - 1].id, 1);
  assert.equal(new Set(rows.map(row => row.id)).size, total);
});
