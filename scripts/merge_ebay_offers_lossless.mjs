#!/usr/bin/env node
/**
 * scripts/merge_ebay_offers_lossless.mjs
 *
 * Wave 8N §2 — Lossless conflict resolver for `data/affiliate/ebay_offers.json`
 * when parallel affiliate PRs touch the offer store on GitHub.
 *
 * Usage:
 *   node scripts/merge_ebay_offers_lossless.mjs --base=ours.json --incoming=theirs.json --out=merged.json
 */

import fs from 'node:fs';
import { reconcileEbayOfferArrays } from '../src/affiliate/WorkflowCoordinator.js';

function readArg(prefix) {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`${prefix}=`));
  return hit ? hit.slice(prefix.length + 1) : null;
}

const basePath = readArg('--base');
const incomingPath = readArg('--incoming');
const outPath = readArg('--out');

if (!basePath || !incomingPath || !outPath) {
  console.error('Usage: node scripts/merge_ebay_offers_lossless.mjs --base=<file> --incoming=<file> --out=<file>');
  process.exit(2);
}

const baseDoc = JSON.parse(fs.readFileSync(basePath, 'utf8'));
const incomingDoc = JSON.parse(fs.readFileSync(incomingPath, 'utf8'));
const reconciled = reconcileEbayOfferArrays(baseDoc?.offers || [], incomingDoc?.offers || []);

const outputDoc = {
  schema_version: reconciled.schema_version,
  updated_at: reconciled.updated_at,
  campaign_id: baseDoc?.campaign_id || reconciled.campaign_id,
  policy: baseDoc?.policy || reconciled.policy,
  metrics: reconciled.metrics,
  offers: reconciled.offers
};

fs.writeFileSync(outPath, `${JSON.stringify(outputDoc, null, 2)}\n`);
console.log(JSON.stringify({ status: 'MERGED_LOSSLESS', ...reconciled.stats, metrics: reconciled.metrics }, null, 2));
