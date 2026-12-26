#!/usr/bin/env node
/**
 * Wave 10O — international market priority from available first-party and GSC data.
 * Read-only: fetches the public analytics summary and reads the local GSC export.
 * No new language site is built.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave10o');
const OUT_PATH = path.join(OUT_DIR, 'wave10o_international_opportunities.json');
const ANALYTICS_URL = 'https://www.stihldecoder.nl/api/database-monitor/analytics-summary.json';
const GSC_BASELINE_PATH = path.join(ROOT, 'data', 'gsc', 'phase104_keyword_baseline.json');

const TARGETS = [
  { code: 'FR', country_name: 'Frankrijk', marketplace: 'amazon.fr', language: 'fr-FR', currency: 'EUR' },
  { code: 'GB', country_name: 'Verenigd Koninkrijk', marketplace: 'amazon.co.uk', language: 'en-GB', currency: 'GBP' },
  { code: 'IT', country_name: 'Italië', marketplace: 'amazon.it', language: 'it-IT', currency: 'EUR' },
  { code: 'ES', country_name: 'Spanje', marketplace: 'amazon.es', language: 'es-ES', currency: 'EUR' },
  { code: 'PL', country_name: 'Polen', marketplace: 'amazon.pl', language: 'pl-PL', currency: 'PLN' },
  { code: 'SE', country_name: 'Zweden', marketplace: 'amazon.se', language: 'sv-SE', currency: 'SEK' }
];

async function main() {
  const response = await fetch(ANALYTICS_URL, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Analytics summary HTTP ${response.status}`);
  const analytics = await response.json();
  const gsc = JSON.parse(fs.readFileSync(GSC_BASELINE_PATH, 'utf8'));
  const views = analytics?.by_visitor_country?.views || {};
  const clicks = analytics?.by_visitor_country?.clicks || {};
  const clicksUnknown = Number(clicks.UNKNOWN) || 0;
  const gscDimensions = Array.isArray(gsc?.queries?.[0] ? Object.keys(gsc.queries[0]) : []) ? Object.keys(gsc.queries?.[0] || {}) : [];
  const countryDimensionAvailable = gscDimensions.includes('country') || gscDimensions.includes('countries');

  const markets = TARGETS.map((target) => ({
    ...target,
    website_language_enabled: false,
    tracking_id_configured: false,
    marketplace_coverage_proven: false,
    first_party_views: Number(views[target.code]) || 0,
    first_party_clicks_recorded: Number.isFinite(Number(clicks[target.code])) ? Number(clicks[target.code]) : null,
    gsc_country_impressions: null,
    gsc_country_clicks: null,
    gsc_country_data_status: countryDimensionAvailable ? 'AVAILABLE' : 'NOT_AVAILABLE_NO_COUNTRY_DIMENSION',
    commercial_status: 'POTENTIAL_ONLY',
    next_step: 'Valideer lokale vraag en taalbehoefte met landendata; bouw nog geen taalversie zonder aparte toestemming.'
  })).sort((a, b) => b.first_party_views - a.first_party_views || a.code.localeCompare(b.code));

  markets.forEach((market, index) => { market.rank_by_first_party_views = index + 1; });

  const output = {
    schema_version: 'wave10o-international-opportunities-v1',
    generated_at: new Date().toISOString(),
    source_analytics: ANALYTICS_URL,
    source_analytics_generated_at: analytics?.generatedAt || null,
    gsc: {
      source_file: 'data/gsc/phase104_keyword_baseline.json',
      measurement: gsc?.measurement || null,
      country_dimension_available: countryDimensionAvailable,
      available_dimensions: gscDimensions,
      note: countryDimensionAvailable
        ? 'GSC-landendimensie aanwezig.'
        : 'De lokale GSC-export heeft alleen de dimensie query; er zijn geen vertoningen of klikken per land beschikbaar. Een GSC-landenexport of GA4-landenrapport ontbreekt.'
    },
    first_party_country_note: 'Aantallen bezoeken per land komen uit de bestaande geanonimiseerde first-party analytics (proxyheader, zonder IP-opslag). Kliks zijn grotendeels UNKNOWN en niet per land toe te wijzen.',
    first_party_clicks_unknown: clicksUnknown,
    ranking_basis: 'Alleen gemeten first-party bezoeken per land; GSC-landendata ontbreekt. Geen samengestelde score verzonnen.',
    markets,
    recommended_order: markets.map((market) => market.code),
    primary_recommendation: markets[0]?.code || null,
    constraints: [
      'Geen volledige nieuwe taalwebsite in Wave 10O.',
      'Een land is een commissieland, geen bewezen productmarkt of leveringsland.',
      'Lokale productbeschikbaarheid, levering en tracking moeten apart worden bewezen voordat een land als commerciële dekking telt.'
    ]
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ output: path.relative(ROOT, OUT_PATH), recommended_order: output.recommended_order, markets: markets.map((m) => ({ code: m.code, views: m.first_party_views })) }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
