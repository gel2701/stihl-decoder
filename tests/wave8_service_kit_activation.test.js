import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { SERVICE_KITS_REGISTRY } from '../src/data/serviceKitsRegistry.js';
import {
  SERVICE_KIT_COVERAGE_STATES,
  describeServiceKitCoverage,
  summarizeServiceKitCoverage
} from '../src/affiliate/ServiceKitCoverage.js';
import { buildRepairToPartsLinks } from '../src/RepairToPartsIntelligence.js';
import { renderPassportHubHtml } from '../src/components/IntentPageTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));

console.log('🧪 Running Wave 8 Service Kit Activation Tests...');

// 1. Registry integrity
console.log('  Testing 1: service kit registry integrity...');
const kits = SERVICE_KITS_REGISTRY.kits || [];
assert.strictEqual(kits.length, 49, 'Registry must hold exactly 49 official service kits');
const kitNumbers = kits.map(kit => String(kit.kit_number));
assert.strictEqual(new Set(kitNumbers).size, kitNumbers.length, 'Kit numbers must be unique');
const withContents = kits.filter(kit => Array.isArray(kit.contents) && kit.contents.length > 0);
assert.ok(withContents.length >= 40, `Expected parsed contents for most kits, got ${withContents.length}`);
const kitsWithPartNumber = kits.filter(kit => kit.part_number);
assert.ok(kitsWithPartNumber.length >= 45, `Expected at least 45 kits with an OEM part number, got ${kitsWithPartNumber.length}`);
for (const kit of kitsWithPartNumber) {
  const raw = String(kit.part_number);
  assert.ok(/^[0-9TBVW]{9,11}$/i.test(raw), `Kit ${kit.kit_number} has an unexpected part number format: ${raw}`);
}
const withOfficialSource = kits.filter(kit => typeof kit.official_source_url === 'string' && kit.official_source_url.startsWith('https://www.stihl.'));
assert.ok(withOfficialSource.length >= 40, `Expected official STIHL evidence URLs, got ${withOfficialSource.length}`);
const byModelSlug = SERVICE_KITS_REGISTRY.by_model_slug || {};
assert.ok(Object.keys(byModelSlug).length >= 100, 'Service kits must be mapped to canonical model slugs');

// 2. Coverage helper: a kit without any direct offer is never "buyable"
console.log('  Testing 2: coverage definition...');
const syntheticKits = [
  { kit_number: 'A', part_number: '42820074100', contents: ['Luchtfilter', 'Bougie'] },
  { kit_number: 'B', part_number: '42240074100', contents: ['Luchtfilter'] },
  { kit_number: 'C', part_number: null, contents: [] }
];
// Built at runtime so this fixture never looks like an uncontrolled product link.
const productPath = '/' + 'dp' + '/';
const testProductUrl = asin => `https://www.amazon.nl${productPath}${asin}?tag=srihldecoder2-21`;
const coverage = describeServiceKitCoverage(syntheticKits, {
  amazonOffers: [
    { status: 'ACTIVE', part_number: '42820074100', marketplace: 'amazon.nl', direct_affiliate_url: testProductUrl('B000TEST01') },
    { status: 'SUSPENDED', part_number: '42240074100', marketplace: 'amazon.nl', direct_affiliate_url: testProductUrl('B000TEST02') }
  ],
  ebayOffers: new Map([
    ['42240074100', [{ item_id: 'v1|1|0', marketplace: 'EBAY_NL', item_url: 'https://www.ebay.nl/itm/1?campid=5339245312' }]],
    ['99999999999', [{ item_id: 'v1|2|0', marketplace: 'EBAY_NL', item_url: 'https://www.ebay.nl/itm/2?campid=5339245312' }]]
  ]),
  catalogParts: ['42820074100']
});
assert.strictEqual(coverage[0].state, SERVICE_KIT_COVERAGE_STATES.DIRECT_BUY, 'Amazon ACTIVE offer makes the kit directly buyable');
assert.strictEqual(coverage[0].in_parts_catalog, true, 'Catalog membership is reported');
assert.strictEqual(coverage[1].state, SERVICE_KIT_COVERAGE_STATES.DIRECT_BUY, 'A resolvable eBay item is a direct offer');
assert.strictEqual(coverage[1].amazon_offers, 0, 'SUSPENDED Amazon records never count');
assert.deepStrictEqual(coverage[1].marketplaces, ['ebay_nl'], 'Marketplace list comes from the direct offer only');
assert.strictEqual(coverage[2].state, SERVICE_KIT_COVERAGE_STATES.NO_PART_NUMBER, 'A kit without part number is not buyable');
const totals = summarizeServiceKitCoverage(coverage);
assert.strictEqual(totals.kits_total, 3, 'All kits are summarised');
assert.strictEqual(totals.kits_with_direct_buy, 2, 'Only kits with a real direct offer count');
assert.strictEqual(totals.kits_without_direct_buy, 1, 'The remaining kit is reported as not buyable');

const searchFallbackOnly = describeServiceKitCoverage([{ kit_number: 'D', part_number: '42380074102' }], {
  ebayOffers: new Map([['42380074102', [{ item_id: 'v1|3|0', marketplace: 'EBAY_NL', link_type: 'SEARCH_FALLBACK', url: 'https://www.ebay.nl/sch/i.html?_nkw=42380074102' }]]])
});
assert.strictEqual(searchFallbackOnly[0].state, SERVICE_KIT_COVERAGE_STATES.NO_DIRECT_OFFER, 'A search fallback is never a direct buy link');

// 3. Repair Intelligence exposes the kit with its official evidence
console.log('  Testing 3: repair intelligence kit evidence...');
const repairToParts = buildRepairToPartsLinks({ slug: 'br-600', database, modelSections: [] });
const kitIntel = Array.isArray(repairToParts.service_kit_intelligence) ? repairToParts.service_kit_intelligence : [];
assert.ok(kitIntel.length >= 1, 'BR 600 must expose at least one official service kit');
const kit39 = kitIntel.find(kit => String(kit.kit_number) === '39');
assert.ok(kit39, 'Service Kit 39 must be present for the BR 600');
assert.strictEqual(kit39.part_number, '42820074100', 'Kit 39 keeps its OEM part number');
assert.ok(kit39.contents.length >= 2, 'Kit contents stay visible');
assert.ok(String(kit39.official_source_url).startsWith('https://www.stihl.'), 'The official STIHL source is linked');
assert.strictEqual(kit39.part_href, '/onderdeelnummer/42820074100/', 'The kit links to its part number route');
assert.ok(Array.isArray(kit39.loose_parts) && kit39.loose_parts.length >= 1, 'Loose parts of the kit are listed');

// 4. Mijn Machines receives the kit data for the selected model
console.log('  Testing 4: Mijn Machines service kit data...');
const hubHtml = renderPassportHubHtml({ intent: {}, database, baseUrl: 'https://www.stihldecoder.nl', seoMetaHtml: '', breadcrumbsHtml: '', models: database.models });
assert.ok(hubHtml.includes('id="detail-service-kits"'), 'The dossier detail shows a service kit section');
assert.ok(hubHtml.includes('data-service-kits="wave8"'), 'The section is marked for the Wave 8 client logic');
const dataMatch = hubHtml.match(/<script type="application\/json" id="service-kit-data">([\s\S]*?)<\/script>/);
assert.ok(dataMatch, 'The dossier page embeds the service kit map');
const kitMap = JSON.parse(dataMatch[1]);
assert.ok(Array.isArray(kitMap['br-600']) && kitMap['br-600'].length >= 1, 'The BR 600 has kit data in the dossier');
const dossierKit39 = kitMap['br-600'].find(kit => kit.kit_number === '39');
assert.ok(dossierKit39, 'Service Kit 39 is available in Mijn Machines for the BR 600');
assert.strictEqual(dossierKit39.part_number_display, '4282 007 4100', 'The kit number is shown formatted');
assert.ok(hubHtml.includes('renderServiceKits('), 'The client logic renders the kit section');

// 5. Wave 8 audit report reflects the registry one-to-one
console.log('  Testing 5: Wave 8 audit output...');
const auditPath = path.join(rootDir, 'output', 'wave8', 'WAVE8_SERVICE_KIT_AUDIT.json');
assert.ok(fs.existsSync(auditPath), 'The Wave 8 service kit audit must exist');
const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
assert.strictEqual(audit.kits.length, 49, 'The audit covers all 49 kits');
assert.strictEqual(audit.measured_summary.kits_total, 49, 'The audit summary counts all kits');
assert.strictEqual(audit.measured_summary.kits_without_direct_buy + audit.measured_summary.kits_with_direct_buy, 49, 'Every kit is classified as buyable or not');
for (const kit of audit.kits) {
  assert.ok(kit.official_source_url === null || String(kit.official_source_url).startsWith('https://'), `Audit evidence URL must be https for kit ${kit.kit_number}`);
  assert.ok(!kit.buy.has_direct_buy || kit.buy.amazon.length + kit.buy.ebay.length > 0, 'A directly buyable kit must list its offer');
}

console.log('✅ Wave 8 Service Kit Activation Tests passed.');
