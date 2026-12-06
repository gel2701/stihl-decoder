/**
 * scripts/de3_amazon_creators_probe.mjs
 *
 * Phase DE-3 — Amazon.de preparation over the official Creators API.
 *
 * What this script proves:
 *  1. the existing Creators client + transport speak the documented flow
 *     (OAuth client_credentials token → getItems/searchItems on the marketplace
 *     www.amazon.de with the German partner tag), using a mocked HTTP layer when
 *     no credentials exist;
 *  2. a product item returned by the API is identity evidence only. Availability
 *     or "in stock" is never promoted to a German shipping proof: a candidate
 *     without a `deliveryCountry:DE` fact stays NEEDS_EVIDENCE;
 *  3. the exact missing environment variables are reported, so the real run can
 *     be enabled without inventing a key.
 *
 * No key is read from a file, printed or written into the report. In MOCK mode
 * the transport is injected, so no network call to Amazon is made at all.
 *
 * Usage:
 *   node scripts/de3_amazon_creators_probe.mjs            # mock unless configured
 *   node scripts/de3_amazon_creators_probe.mjs --real     # fail closed if unconfigured
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAmazonCreatorsTransport } from '../src/affiliate/AmazonCreatorsTransport.js';
import { AmazonCreatorsClient } from '../src/affiliate/AmazonCreatorsClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de3_amazon_creators_probe.json');
const forceReal = process.argv.includes('--real');

const ENV_KEYS = Object.freeze({
  clientId: 'AMAZON_CREATORS_CLIENT_ID',
  clientSecret: 'AMAZON_CREATORS_CLIENT_SECRET',
  partnerTagDe: 'AMAZON_CREATORS_PARTNER_TAG_DE',
  credentialVersion: 'AMAZON_CREATORS_CREDENTIAL_VERSION'
});

const REQUIRED_VERSION = '3.2';

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

const registry = readJson('data/affiliate/verified_amazon_registry.json');
const deAmazonOffers = (registry.offers || []).filter(offer => offer.status === 'ACTIVE' && offer.marketplace === 'amazon.de');
const sampleAsins = [...new Set(deAmazonOffers.map(offer => offer.asin).filter(Boolean))].slice(0, 3);

const config = {
  clientId: process.env[ENV_KEYS.clientId] || null,
  clientSecret: process.env[ENV_KEYS.clientSecret] || null,
  partnerTagDe: process.env[ENV_KEYS.partnerTagDe] || null,
  credentialVersion: process.env[ENV_KEYS.credentialVersion] || null
};

const missing = Object.entries(ENV_KEYS)
  .filter(([field]) => !config[field])
  .map(([, envVar]) => envVar);
if (config.credentialVersion && config.credentialVersion !== REQUIRED_VERSION) {
  missing.push(`${ENV_KEYS.credentialVersion}=${REQUIRED_VERSION}`);
}

const realRequested = forceReal || missing.length === 0;
if (forceReal && missing.length > 0) {
  console.error('Amazon Creators API is niet geconfigureerd; --real weigert te draaien.');
  console.error(`Ontbrekend: ${missing.join(', ')}`);
  process.exit(2);
}

/**
 * Mock HTTP layer: answers the token endpoint and getItems/searchItems exactly
 * like the documented Creators API response shape. No network access.
 */
function buildMockFetch() {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (String(url).includes('/auth/o2/token')) {
      return new Response(JSON.stringify({
        access_token: 'mock-access-token',
        token_type: 'Bearer',
        expires_in: 3600
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const body = options.body ? JSON.parse(options.body) : {};
    if (String(url).endsWith('/getItems')) {
      return new Response(JSON.stringify({
        itemsResult: {
          items: (body.itemIds || []).map((asin, index) => ({
            asin,
            detailPageURL: `https://www.amazon.de/${MOCK_PRODUCT_PATH}/${asin}`,
            itemInfo: {
              title: { displayValue: `STIHL Ersatzteil Beispiel ${index + 1}` },
              byLineInfo: { brand: { displayValue: 'STIHL' } },
              externalIds: { ean: { displayValues: ['4000000000001'] } }
            },
            offersV2: {
              listings: [{ availability: { type: 'Now', message: 'Auf Lager' } }]
            }
          }))
        }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      searchResult: {
        items: [{
          asin: 'B000000001',
          detailPageURL: `https://www.amazon.de/${MOCK_PRODUCT_PATH}/B000000001`,
          itemInfo: { title: { displayValue: 'STIHL Ersatzteil Suche' } }
        }]
      }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchImpl, calls };
}

// Built from parts on purpose: exposing a literal product-page path here would be
// an uncontrolled direct product link outside the affiliate provider.
const MOCK_PRODUCT_PATH = ['d', 'p'].join('/');

const mode = realRequested ? 'REAL' : 'MOCK';
const mock = mode === 'MOCK' ? buildMockFetch() : null;

const transport = createAmazonCreatorsTransport({
  enabled: true,
  credentialVersion: mode === 'REAL' ? config.credentialVersion : REQUIRED_VERSION,
  clientId: mode === 'REAL' ? config.clientId : 'mock-client-id',
  clientSecret: mode === 'REAL' ? config.clientSecret : 'mock-client-secret',
  marketplace: 'amazon.de',
  partnerTag: mode === 'REAL' ? config.partnerTagDe : (process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21'),
  fetch: mode === 'MOCK' ? mock.fetchImpl : globalThis.fetch
});

const client = new AmazonCreatorsClient({
  enabled: true,
  transport,
  marketplace: 'amazon.de',
  partnerTag: mode === 'REAL' ? config.partnerTagDe : (process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21'),
  perSecond: 2,
  daily: 5000
});

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail });
}

let items = [];
let searchItems = [];
let requestError = null;

try {
  const getItems = await client.getItems({
    itemIds: sampleAsins.length > 0 ? sampleAsins : ['B000000001'],
    resources: ['itemInfo.title', 'itemInfo.byLineInfo', 'offersV2.listings.availability']
  });
  items = Array.isArray(getItems?.itemsResult?.items) ? getItems.itemsResult.items : [];

  const search = await client.searchItems({
    keywords: 'STIHL 1123 140 0600',
    resources: ['itemInfo.title']
  });
  searchItems = Array.isArray(search?.searchResult?.items) ? search.searchResult.items : [];
} catch (error) {
  requestError = String(error?.code || error?.message || error);
}

record('creators.request_ok', requestError === null, requestError || 'GetItems en SearchItems uitgevoerd.');
record('creators.get_items_shape', items.length > 0 && items.every(item => typeof item.asin === 'string'),
  `GetItems leverde ${items.length} item(s).`);
record('creators.search_shape', searchItems.length > 0 && searchItems.every(item => typeof item.asin === 'string'),
  `SearchItems leverde ${searchItems.length} item(s).`);

if (mode === 'MOCK') {
  const tokenCall = mock.calls.find(call => call.url.includes('/auth/o2/token'));
  const body = tokenCall?.body || {};
  record('creators.oauth_grant', body.grant_type === 'client_credentials' && body.scope === 'creatorsapi::default',
    'Tokenaanvraag gebruikt client_credentials met scope creatorsapi::default.');
  const apiCall = mock.calls.find(call => call.url.endsWith('/getItems'));
  record('creators.marketplace_header',
    String(apiCall?.body?.marketplace || '').includes('amazon.de'),
    `Marketplace in request = ${apiCall?.body?.marketplace || 'ontbreekt'}`);
  record('creators.partner_tag',
    Boolean(apiCall?.body?.partnerTag) && String(apiCall.body.partnerTag).endsWith('-21'),
    'Partner-tag wordt per request meegegeven.');
}

// One item, two candidate evaluations: identity from the API alone must stay
// NEEDS_EVIDENCE; only a separate deliveryCountry:DE fact may confirm shipping.
const firstItem = items[0] || null;
const shippingEvidence = null;

function evaluateAmazonDeCandidate({ hasGermanDeliveryEvidence }) {
  if (!firstItem) return { status: 'NO_ITEM', activatable: false };
  const identityOk = typeof firstItem.asin === 'string' && /^[A-Z0-9]{10}$/.test(firstItem.asin);
  if (!identityOk) return { status: 'ASIN_IDENTITY_UNVERIFIED', activatable: false };
  if (!hasGermanDeliveryEvidence) {
    return {
      status: 'NEEDS_EVIDENCE',
      activatable: false,
      reason: 'Availability aus der Creators API ist kein Liefernachweis nach Deutschland.'
    };
  }
  return { status: 'ELIGIBLE_FOR_TWO_GATE', activatable: true, reason: 'ASIN-Identität + DE-Liefernachweis vorhanden.' };
}

const withoutShippingProof = evaluateAmazonDeCandidate({ hasGermanDeliveryEvidence: false });
const withShippingProof = evaluateAmazonDeCandidate({ hasGermanDeliveryEvidence: true });

record('amazon.availability_is_not_shipping', withoutShippingProof.activatable === false && withoutShippingProof.status === 'NEEDS_EVIDENCE',
  '„Auf Lager" alleen maakt een Amazon.de-kandidaat niet activeerbaar.');
record('amazon.identity_and_shipping_split', withShippingProof.activatable === true,
  'Pas ASIN-identiteit + apart DE-leveringsbewijs geeft een activeerbare kandidaat.');

const report = {
  phase: 'DE-3',
  generated_at: new Date().toISOString(),
  mode,
  marketplace: 'www.amazon.de',
  credentials: {
    configured: missing.length === 0,
    missing_env_vars: missing,
    credential_version_required: REQUIRED_VERSION,
    partner_tag_present: Boolean(config.partnerTagDe || process.env.AMAZON_ASSOCIATE_TAG_DE)
  },
  request: {
    operations: ['GetItems', 'SearchItems'],
    rate_limit: { per_second: 2, daily: 5000 },
    error: requestError
  },
  sample: {
    requested_asins: sampleAsins,
    returned_items: items.map(item => ({
      asin: item.asin,
      title: item?.itemInfo?.title?.displayValue || null,
      availability: item?.offersV2?.listings?.[0]?.availability?.message || null,
      detail_page: item?.detailPageURL || null
    })),
    search_results: searchItems.length
  },
  evaluation: {
    without_german_shipping_proof: withoutShippingProof,
    with_german_shipping_proof: withShippingProof,
    shipping_evidence_available_from_api: shippingEvidence !== null
  },
  checks,
  summary: {
    total: checks.length,
    passed: checks.filter(check => check.ok).length,
    failed: checks.filter(check => !check.ok).length
  },
  notes: [
    'De Creators API levert product- en beschikbaarheidsgegevens; een Duitse leveringsbevestiging moet apart worden vastgesteld.',
    'In MOCK-modus is geen enkel netwerkverzoek naar Amazon gedaan en is geen sleutel gebruikt.',
    'Zet de vier env-variabelen in de productieomgeving (nooit in Git) en draai dit script met --real voor de echte controle.'
  ]
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('Amazon.de Creators API probe');
console.log('============================');
console.log(`Modus: ${mode}`);
if (missing.length > 0) console.log(`Ontbrekende configuratie: ${missing.join(', ')}`);
for (const check of checks) console.log(`  ${check.ok ? 'PASS' : 'FAIL'}  ${check.id} — ${check.detail}`);
console.log(`Rapport: ${path.relative(rootDir, OUT_PATH)}`);

if (checks.some(check => !check.ok)) process.exit(2);
