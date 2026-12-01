#!/usr/bin/env node
/**
 * scripts/verify_phase102_production.mjs
 *
 * Read-only check of the live site after the Phase 102 deploy:
 *  - the deployed commit reported by /api/version;
 *  - that the store shipped by that commit is byte-identical to the store this
 *    phase measured (the "live store" the pages are built from);
 *  - a sample of the parts this phase activated plus a few parts that already
 *    had offers before it, checking the eBay item id, the marketplace host and
 *    the EPN campaign id on the page.
 *
 * Usage: node scripts/verify_phase102_production.mjs [--sample 12]
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const SAMPLE = Number(readArg('--sample', 12));
const BASE = 'https://www.stihldecoder.nl';
const CAMPAIGN = '5339245312';
const STORE_PATH = 'data/affiliate/ebay_offers.json';

const data = readJson('output/phase102/PHASE102_EBAY_ACTIVATION.json');

const byPart = new Map();
for (const offer of data.accepted_offers) {
  const part = offer.part_number;
  if (!byPart.has(part)) byPart.set(part, []);
  byPart.get(part).push(offer);
}
// The parts that got their first buy link anywhere come first, then the rest.
const firstBuy = new Set(data.result.first_buy_link_parts || []);
const newParts = [...byPart.keys()].sort((a, b) =>
  Number(firstBuy.has(b)) - Number(firstBuy.has(a)) || a.localeCompare(b)
);
const step = Math.max(1, Math.floor(newParts.length / SAMPLE));
const sample = newParts.filter((_, index) => index % step === 0).slice(0, SAMPLE);

// Parts that were already covered before this phase, for the regression side.
const newSet = new Set(newParts);
const store = readJson(STORE_PATH);
const existing = [...new Set((store.offers || [])
  .filter(offer => offer.status === 'ACTIVE' && !newSet.has(offer.part_number))
  .sort((a, b) => String(a.first_seen_at || '').localeCompare(String(b.first_seen_at || '')))
  .map(offer => offer.part_number))]
  .slice(0, 3);

const partUrl = part => `${BASE}/onderdeelnummer/stihl-${part.slice(0, 4)}-${part.slice(4, 7)}-${part.slice(7)}/`;

const fetchText = async url => {
  const response = await fetch(url, { headers: { 'user-agent': 'stihl-decoder-phase102-verify' } });
  return { status: response.status, text: await response.text() };
};

const version = await fetchText(`${BASE}/api/version`).catch(error => ({ status: 0, text: error.message }));
let versionDoc = null;
try {
  versionDoc = JSON.parse(version.text);
} catch {
  // keep the raw text
}

let storeCheck = { deployed_commit: versionDoc?.commit || null, matches_measured_store: false };
try {
  if (versionDoc?.commit) {
    execSync(`git fetch --quiet origin ${versionDoc.commit}`, { cwd: ROOT, stdio: 'ignore' });
    const deployed = execSync(`git show ${versionDoc.commit}:${STORE_PATH}`, { cwd: ROOT, maxBuffer: 200 * 1024 * 1024 });
    const local = fs.readFileSync(path.join(ROOT, STORE_PATH));
    const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
    storeCheck = {
      ...storeCheck,
      deployed_store_sha256: sha(deployed),
      measured_store_sha256: sha(local),
      matches_measured_store: sha(deployed) === sha(local),
      deployed_offers: JSON.parse(deployed.toString()).offers.length,
      measured_offers: data.coverage.after.ebay_active_offers
    };
  }
} catch (error) {
  storeCheck = { ...storeCheck, error: error.message };
}

const rows = [];
let passed = 0;
for (const [kind, list] of [['NEW', sample], ['EXISTING', existing]]) {
  for (const part of list) {
    const expected = kind === 'NEW' ? byPart.get(part) : null;
    const url = partUrl(part);
    let result = { kind, part_number: part, url };
    try {
      const page = await fetchText(url);
      const html = page.text;
      const itemIds = [...new Set([...html.matchAll(/ebay\.[a-z]{2,3}\/itm\/(\d+)/g)].map(match => match[1]))];
      const campid = new RegExp(`campid=${CAMPAIGN}`).test(html);
      const expectedIds = expected
        ? expected.map(offer => String(offer.item_id).replace(/^v1\|/, '').replace(/\|.*$/, ''))
        : [];
      const hasExpected = kind === 'NEW'
        ? expectedIds.some(id => html.includes(id))
        : itemIds.length > 0;
      const marketplaces = [...new Set((html.match(/ebay\.(?:nl|de)/g) || []).map(match => match.toLowerCase()))];
      result = {
        ...result,
        status: page.status,
        ebay_links: itemIds.length,
        campid,
        marketplaces,
        expected_ids: expectedIds,
        has_expected_item: hasExpected,
        ok: page.status === 200 && hasExpected && campid
      };
    } catch (error) {
      result = { ...result, error: error.message, ok: false };
    }
    if (result.ok) passed += 1;
    rows.push(result);
    console.log(JSON.stringify(result));
  }
}

const summary = {
  deployed_version: versionDoc,
  live_store: storeCheck,
  new_parts_checked: sample.length,
  existing_parts_checked: existing.length,
  passed,
  total: rows.length,
  failures: rows.filter(row => !row.ok),
  ok: passed === rows.length && storeCheck.matches_measured_store === true
};
fs.writeFileSync(
  path.join(ROOT, 'output', 'phase102', 'PHASE102_PRODUCTION_VERIFICATION.json'),
  JSON.stringify({ generated_at: new Date().toISOString(), summary, rows }, null, 2) + '\n',
  'utf8'
);
console.log(JSON.stringify({
  ok: summary.ok,
  passed,
  total: rows.length,
  deployed: versionDoc?.commit || null,
  live_store_matches: storeCheck.matches_measured_store === true,
  failures: rows.filter(row => !row.ok).map(row => row.part_number)
}, null, 2));
