import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createSupplierAdapter,
  getSupplierProgram,
  SUPPLIER_PROGRAM_STATUS
} from '../src/affiliate/SupplierFeedAdapter.js';

test('Wave 10W — new owner affiliate applications stay closed without program access', () => {
  for (const id of ['stihl_official_affiliate_pending', 'manomano_de_pending']) {
    const program = getSupplierProgram(id);
    assert.ok(program, `missing supplier program ${id}`);
    assert.equal(program.status, SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION);
    assert.equal(program.application_status, 'PENDING_OWNER_PROGRAM_DATA');
    assert.equal(program.authorized, false);
    assert.equal(program.active, false);
    assert.equal(program.feed_url, null);
    assert.equal(program.deeplink_allowed, null);
    assert.ok(program.missing_authorization.includes('AUTHORIZED_PRODUCT_FEED_URL'));

    const adapter = createSupplierAdapter(id, {
      ownerAuthorizationConfirmed: true,
      authorizedFeedUrl: 'https://feeds.example.test/feed.csv',
      deeplinkTemplate: 'https://track.example.test/click?url={url}'
    });
    assert.ok(adapter);
    assert.equal(adapter.enabled, false);
    assert.equal(adapter.getStatus().activation_allowed, false);
    assert.equal(adapter.buildTrackedLink('https://www.example.test/item.html').valid, false);
  }
});
