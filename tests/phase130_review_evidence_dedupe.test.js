import test from 'node:test';
import assert from 'node:assert/strict';

import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { ReviewEvidenceBatch } from '../src/affiliate/ReviewEvidenceBatch.js';

process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = '5339245312';

test('130.1 a fresh registry detail without MPN is reused and never bought a second time in one run', async () => {
  const itemId = 'v1|130130130|0';
  const registry = new EbayEvidenceRegistry();
  registry.record(itemId, {
    item_id: itemId,
    marketplace: 'EBAY_DE',
    title: 'STIHL Ersatzteil 0000 400 7000',
    mpn: '',
    mpns: [],
    brand: 'STIHL',
    aspects: [{ name: 'Marke', value: 'STIHL' }],
    shipping_options: [{ shippingCost: { value: '4.95', currency: 'EUR' }, shipToLocations: ['NL'] }],
    affiliate_url: 'https://www.ebay.de/itm/130130130?campid=5339245312',
    fetched_at: new Date().toISOString()
  });
  let networkCalls = 0;
  const engine = {
    apiClient: {
      getItem: async () => {
        networkCalls += 1;
        throw new Error('a fresh registry detail must not be re-fetched');
      }
    },
    classifyPart: () => ({ type: 'generic_part', confidence: 0.8, models: [] }),
    evaluateOffer: (item) => ({
      decision: 'REVIEW',
      first_blocking_step: 'PRODUCT_IDENTITY_EVIDENCE_MISSING',
      reason_codes: ['PRODUCT_IDENTITY_EVIDENCE_MISSING'],
      offer: {
        ...item,
        status: 'NEEDS_EVIDENCE',
        match_type: 'TITLE_ONLY_NEEDS_EVIDENCE'
      },
      match_type: 'TITLE_ONLY_NEEDS_EVIDENCE',
      status: 'NEEDS_EVIDENCE',
      evidence_gaps: ['LISTING_MPN']
    })
  };
  const batch = new ReviewEvidenceBatch({ engine, evidenceRegistry: registry, batchDelayMs: 0 });
  const result = await batch.run([{
    part_number: '00004007000',
    description: 'Zündkerze',
    category: '',
    models: [],
    existing: [{
      part_number: '00004007000',
      item_id: itemId,
      marketplace: 'EBAY_DE',
      title: 'STIHL Ersatzteil 0000 400 7000',
      mpn: '',
      shipping_options: [{ shipToLocations: ['NL'] }],
      affiliate_url: 'https://www.ebay.de/itm/130130130?campid=5339245312',
      status: 'NEEDS_EVIDENCE'
    }]
  }], { live: true, maxGetItems: 10 });

  assert.equal(networkCalls, 0, 'getItem must not be called again for a fresh registry detail');
  assert.equal(result.get_item_reused, 1);
  assert.equal(result.get_item_network_calls, 0);
  assert.equal(result.processed_candidates, 1);
});

test('130.2 a listing without any stored detail is enriched exactly once, even without MPN in the response', async () => {
  const itemId = 'v1|130130131|0';
  const registry = new EbayEvidenceRegistry();
  let networkCalls = 0;
  const engine = {
    apiClient: {
      getItem: async () => {
        networkCalls += 1;
        return {
          success: true,
          item: {
            item_id: itemId,
            marketplace: 'EBAY_DE',
            title: 'STIHL Ersatzteil 0000 400 7000',
            mpn: '',
            mpns: [],
            aspects: [],
            shipping_options: [],
            affiliate_url: 'https://www.ebay.de/itm/130130131?campid=5339245312'
          }
        };
      }
    },
    classifyPart: () => ({ type: 'generic_part', confidence: 0.8, models: [] }),
    evaluateOffer: (item) => ({
      decision: 'REVIEW',
      first_blocking_step: 'PRODUCT_IDENTITY_EVIDENCE_MISSING',
      reason_codes: ['PRODUCT_IDENTITY_EVIDENCE_MISSING'],
      offer: { ...item, status: 'NEEDS_EVIDENCE' },
      match_type: 'TITLE_ONLY_NEEDS_EVIDENCE',
      status: 'NEEDS_EVIDENCE',
      evidence_gaps: ['LISTING_MPN']
    })
  };
  const batch = new ReviewEvidenceBatch({ engine, evidenceRegistry: registry, batchDelayMs: 0 });
  const result = await batch.run([{
    part_number: '00004007000',
    description: 'Zündkerze',
    category: '',
    models: [],
    existing: [{
      part_number: '00004007000',
      item_id: itemId,
      marketplace: 'EBAY_DE',
      title: 'STIHL Ersatzteil 0000 400 7000',
      mpn: '',
      affiliate_url: 'https://www.ebay.de/itm/130130131?campid=5339245312',
      status: 'NEEDS_EVIDENCE'
    }]
  }], { live: true, maxGetItems: 10 });

  assert.equal(networkCalls, 1, 'exactly one getItem call');
  assert.equal(result.get_item_network_calls, 1);
  assert.equal(result.get_item_requests, 1);
});
