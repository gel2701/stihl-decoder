/**
 * scripts/phase105_buyer_experience_audit.mjs
 *
 * Meet de koopervaring op de bestaande productiepagina's zonder affiliateklikken
 * te veroorzaken: uitsluitend lezen van HTML van stihldecoder.nl. Er wordt geen
 * Amazon- of eBay-URL aangeroepen, dus er ontstaat geen marketplaceklik.
 *
 * Gemeten per pagina:
 * - aantal zichtbare directe koopgroepen en koopknoppen;
 * - aantal zoekfallback-groepen (gescheiden van directe aanbiedingen);
 * - marketplace-aanduidingen en affiliate-tags per marketplace;
 * - bewijsformulering ("Bevestigde compatibiliteit", geen garantietaal);
 * - origineel/aftermarket-aanduiding;
 * - quick-buy op de onderdeelpagina;
 * - viewport en responsieve klassen (statisch, geen visuele viewporttest).
 *
 * Gebruik: node scripts/phase105_buyer_experience_audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportPath = path.join(rootDir, 'reports', 'phase105_buyer_experience.json');

const BASE = (process.argv.find((arg) => arg.startsWith('--base=')) || '').slice('--base='.length) || 'https://www.stihldecoder.nl';

const PAGES = [
  { id: 'model_parts_ms210', path: '/kettingzagen/ms-210/onderdelen/' },
  { id: 'part_00004007000', path: '/onderdeelnummer/00004007000/' },
  { id: 'parts_search', path: '/onderdelen/?q=bougie' }
];

function count(source, pattern) {
  const matches = String(source).match(pattern);
  return matches ? matches.length : 0;
}

function measure(html) {
  return {
    bytes: Buffer.byteLength(html, 'utf8'),
    direct_offer_groups: count(html, /data-offer-group="direct"/g),
    search_offer_groups: count(html, /data-offer-group="search"/g),
    offer_buttons: count(html, /data-provider="/g),
    collapsed_search_blocks: count(html, /Meer zoekopties/g),
    amazon_buttons: count(html, /data-provider="amazon"/g),
    ebay_buttons: count(html, /data-provider="ebay"/g),
    marketplace_labels: {
      'Amazon.nl': count(html, /Amazon\.nl/g),
      'Amazon.de': count(html, /Amazon\.de/g),
      'eBay.nl': count(html, /eBay\.nl/g),
      'eBay.de': count(html, /eBay\.de/g)
    },
    sponsored_links: count(html, /rel="sponsored nofollow noopener"/g),
    affiliate_tags: {
      'amazon.nl': count(html, /tag=srihldecoder2-21/g),
      'amazon.de': count(html, /tag=srihldecode00-21/g)
    },
    tag_mismatches: count(html, /amazon\.nl\/[^"']*tag=srihldecode00-21|amazon\.de\/[^"']*tag=srihldecoder2-21/g),
    confirmed_compatibility_phrases: count(html, /Bevestigde compatibiliteit/g),
    guarantee_language: count(html, /Gegarandeerd passend/g),
    original_label: count(html, /Origineel STIHL/g),
    aftermarket_label: count(html, /Aftermarket \(/g),
    quick_buy_handlers: count(html, /part_detail_quick_buy/g),
    direct_amazon_product_links: count(html, /amazon\.(?:nl|de)\/dp\//g),
    ebay_item_links: count(html, /ebay\.(?:nl|de)\/itm\//g),
    model_table_rows: count(html, /class="hover:bg-gray-800\/40 transition"/g),
    viewport_meta: /<meta name="viewport" content="[^"]*width=device-width/.test(html),
    responsive_classes: count(html, /\b(?:sm|md|lg):[a-z-]+/g)
  };
}

async function main() {
  const results = [];
  for (const page of PAGES) {
    const url = `${BASE}${page.path}`;
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'STIHLDecoder-Phase105-BuyerAudit/1.0' }, redirect: 'follow' });
      const html = await response.text();
      results.push({ ...page, url, status: response.status, ...measure(html) });
    } catch (error) {
      results.push({ ...page, url, status: null, error: String(error?.message || error).slice(0, 200) });
    }
  }

  const report = {
    phase: '105',
    generated_at: new Date().toISOString(),
    base: BASE,
    method: 'Alleen HTML lezen van de publieke site; geen marketplace-URL aangeroepen, dus geen affiliateklik veroorzaakt.',
    pages: results,
    summary: {
      pages_ok: results.filter((entry) => entry.status === 200).length,
      pages_failed: results.filter((entry) => entry.status !== 200).length,
      tag_mismatches: results.reduce((sum, entry) => sum + (entry.tag_mismatches || 0), 0),
      guarantee_language: results.reduce((sum, entry) => sum + (entry.guarantee_language || 0), 0),
      quick_buy_present: results.some((entry) => (entry.quick_buy_handlers || 0) > 0),
      original_and_aftermarket_labels_present: results.some((entry) => (entry.original_label || 0) > 0 && (entry.aftermarket_label || 0) > 0)
    },
    notes: [
      'Een visuele desktop-/mobiele viewporttest is in deze omgeving niet uitgevoerd; viewport en responsieve klassen zijn statisch gecontroleerd.',
      'Directe koopknoppen en zoekfallbacks blijven gescheiden; zoekfallbacks worden nooit als bevestigd aanbod gepresenteerd.'
    ]
  };

  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('▶ Phase 105 — koperservaring (productie-HTML, alleen lezen)');
  for (const entry of results) {
    console.log(`  ${entry.id}: status ${entry.status}, ${entry.offer_buttons ?? 0} koopknoppen, ${entry.direct_offer_groups ?? 0} directe groepen, ${entry.search_offer_groups ?? 0} zoekgroepen, tags NL ${entry.affiliate_tags?.['amazon.nl'] ?? 0} / DE ${entry.affiliate_tags?.['amazon.de'] ?? 0}`);
  }
  console.log(`  tagverwisselingen: ${report.summary.tag_mismatches}, garantietaal: ${report.summary.guarantee_language}`);
  console.log('  rapport: reports/phase105_buyer_experience.json');
}

main();
