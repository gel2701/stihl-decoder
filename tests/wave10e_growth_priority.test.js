import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildQueueRankMap,
  evaluateGrowthOpportunity,
  firstBuyEfficiency,
  rankFirstBuyQueue,
  rankGrowthOpportunities,
  sortByFirstBuyRank,
  splitCoverageMarkets
} from '../src/affiliate/GrowthPriority.js';

test('Wave 10E §3: the coverage split keeps Amazon and eBay apart per country', () => {
  const coverage = splitCoverageMarkets(['amazon.de', 'ebay.nl', 'ebay.de']);
  assert.equal(coverage.amazon_de, true);
  assert.equal(coverage.amazon_nl, false);
  assert.equal(coverage.ebay_nl, true);
  assert.equal(coverage.ebay_de, true);
  assert.deepEqual(coverage.countries, ['de', 'nl']);
});

test('Wave 10E §3: a part without any buy option ranks first', () => {
  const none = evaluateGrowthOpportunity({ partNumber: '11230302016', marketplaces: [] });
  const ebayOnly = evaluateGrowthOpportunity({ partNumber: '11230302017', marketplaces: ['ebay.nl'] });
  assert.equal(none.primary_label, 'NO_DIRECT_BUY_LINK');
  assert.equal(none.has_any_buy_option, false);
  assert.equal(ebayOnly.primary_label, 'EBAY_WITHOUT_AMAZON');
  assert.equal(ebayOnly.has_any_buy_option, true);
});

test('Wave 10E §3: a Dutch-only part is a German gap, not a finished part', () => {
  const row = evaluateGrowthOpportunity({ partNumber: '11356401703', marketplaces: ['ebay.nl', 'amazon.nl'] });
  assert.equal(row.has_de_buy_option, false);
  assert.equal(row.primary_label, 'NL_WITHOUT_DE');
  assert.equal(row.has_amazon, true);
  assert.equal(row.has_ebay, true);
});

test('Wave 10E §3: ranking puts first buy options before extra offers', () => {
  const rows = [
    evaluateGrowthOpportunity({ partNumber: '11356401703', marketplaces: ['ebay.nl', 'amazon.nl'] }),
    evaluateGrowthOpportunity({ partNumber: '11230302016', marketplaces: [] }),
    evaluateGrowthOpportunity({ partNumber: '11230302018', marketplaces: ['ebay.nl'] })
  ];
  const ranked = rankGrowthOpportunities(rows, { limit: 2 });
  assert.equal(ranked.rows[0].part_number, '11230302016');
  assert.equal(ranked.summary.evaluated, 3);
  assert.equal(ranked.summary.rows_capped, 1);
  assert.equal(ranked.summary.no_buy_option_any_market, 1);
  assert.equal(ranked.summary.no_de_buy_option, 3);
});

test('Wave 10E §3: the query list puts a part that sells nowhere before a part with a Dutch offer', () => {
  const queue = rankFirstBuyQueue([
    { part_number: '11356401703', markets: ['ebay.nl'], sections: ['Chain'] },
    { part_number: '11230302016', markets: [], sections: ['Air filter'] },
    { part_number: '11230302019', markets: ['ebay.nl', 'ebay.de'] },
    { part_number: '11230302020', markets: [], sections: ['Service kit'] }
  ]);
  assert.equal(queue.summary.parts_queued, 3);
  assert.equal(queue.summary.no_direct_buy_link, 2);
  assert.equal(queue.summary.nl_without_de, 1);
  assert.equal(queue.queue[0].part_number, '11230302016');
  assert.equal(queue.queue[1].part_number, '11230302020');
  assert.equal(queue.queue[2].reason, 'NL_WITHOUT_DE');
  assert.equal(queue.queue[1].section_classes.includes('SERVICE_KIT'), true);
  assert.equal(queue.queue[0].section_classes.includes('MAINTENANCE_PART'), true);
});

test('Wave 10E §3: the measured queue only reorders the work list', () => {
  const rankMap = buildQueueRankMap([{ part_number: '11230302020' }, { part_number: '11230302016' }]);
  const ordered = sortByFirstBuyRank(['11356401703', '11230302016', '11230302020'], {
    rankMap,
    priorityParts: new Set(['11356401703']),
    modelCounts: new Map()
  });
  assert.deepEqual(ordered, ['11230302020', '11230302016', '11356401703']);
  assert.equal(ordered.length, 3);
});

test('Wave 10E §3: yield is measured per first buy link, not per offer', () => {
  const efficiency = firstBuyEfficiency({ apiCalls: 654, firstDeBuyableParts: 84, firstNlBuyableParts: 3 });
  assert.equal(efficiency.first_buy_links, 87);
  assert.equal(efficiency.calls_per_first_buy_link, 7.52);
  assert.equal(efficiency.first_buy_links_per_1000_calls, 133);
  assert.equal(firstBuyEfficiency({ apiCalls: 0 }).calls_per_first_buy_link, null);
});
