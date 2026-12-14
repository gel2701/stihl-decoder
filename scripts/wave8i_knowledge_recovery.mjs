#!/usr/bin/env node
/**
 * scripts/wave8i_knowledge_recovery.mjs
 *
 * Wave 8I — shared knowledge recovery and production-first admission.
 *
 * This runner does not match offers and does not loosen any gate. It answers
 * the questions a commercial batch must answer before it claims anything:
 *
 *  1. Is the shared knowledge bank reachable? (READY / NOT_BUILT /
 *     ACCESS_UNAVAILABLE — never "the archives are missing")
 *  2. Which documented facts does it hold, and how many are usable proof?
 *  3. What does production publish right now, per marketplace?
 *  4. Which repository offers are not yet a buy link on production, and which
 *     of them would be a first direct / eBay / Amazon / NL / DE link?
 *  5. What is left in the NEEDS_EVIDENCE queue and what blocks it?
 *
 * Publication stays with `scripts/wave8h_evidence_recovery.mjs`, which uses the
 * same offer store, the same ledger and the same Two-Gate evaluator.
 *
 * Usage:
 *   node scripts/wave8i_knowledge_recovery.mjs --write
 *   node scripts/wave8i_knowledge_recovery.mjs --no-fetch --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  KNOWLEDGE_BANK_ENV,
  WINDOWS_AGENT_ROOT,
  WINDOWS_BANK_ROOT,
  describeKnowledgeBankStatus,
  resolveKnowledgeBank
} from '../src/knowledge/KnowledgeBankPath.js';
import {
  buildKnowledgeEvidenceIndex,
  loadDerivedEvidence,
  loadKnowledgeBankManifest
} from '../src/knowledge/SharedKnowledgeBank.js';
import {
  buildProductionSnapshot,
  classifyProductionClaim,
  summarizeProductionClaims
} from '../src/affiliate/ProductionAdmission.js';
import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath, getNeedsEvidenceLedgerPath } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadNeedsEvidenceLedger, openCandidates, summarizeLedger } from '../src/affiliate/NeedsEvidenceLedger.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8i');
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';

const has = name => process.argv.includes(`--${name}`);
const compact = value => String(value ?? '').replace(/\D/g, '');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchJson(url, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function knowledgeBankBlock(access) {
  if (access.status !== 'READY') {
    return {
      status: access.status,
      reason: access.reason || null,
      path: access.path,
      required_location: access.required_location || WINDOWS_BANK_ROOT,
      message: access.message || null,
      remediation: access.remediation || [],
      env_var: KNOWLEDGE_BANK_ENV,
      claim: 'ACCESS_PROBLEM_NOT_MISSING_FILES'
    };
  }
  const manifest = loadKnowledgeBankManifest(access.path);
  if (!manifest.ok) {
    return {
      status: manifest.status,
      path: access.path,
      required_location: access.required_location || WINDOWS_BANK_ROOT,
      message: 'The bank directory is readable but has no usable manifest.',
      remediation: [`node scripts/stihl_knowledge_bank.mjs build --source "${WINDOWS_AGENT_ROOT}"`],
      env_var: KNOWLEDGE_BANK_ENV
    };
  }
  const evidence = loadDerivedEvidence(access.path);
  const index = evidence.ok ? buildKnowledgeEvidenceIndex(evidence.records) : buildKnowledgeEvidenceIndex([]);
  return {
    status: evidence.ok ? 'READY' : evidence.status,
    path: access.path,
    manifest: {
      files: manifest.files.length,
      integrity: manifest.verify,
      duplicates: manifest.manifest.duplicates || [],
      archives_inventory_only: manifest.files.filter(file => file.extraction === 'ARCHIVE_INVENTORY_ONLY').length
    },
    evidence: {
      records: evidence.records.length,
      invalid: evidence.invalid.length,
      ...index.stats
    },
    index
  };
}

function candidateBlock(ledger, production) {
  const candidates = openCandidates(ledger, { includeStale: true });
  const byPart = new Map();
  for (const record of candidates) {
    const pn = compact(record.part_number);
    if (!byPart.has(pn)) byPart.set(pn, []);
    byPart.get(pn).push(record);
  }
  const parts = [...byPart.keys()];
  const claims = summarizeProductionClaims(
    candidates.map(record => ({ part_number: record.part_number, marketplace: record.marketplace })),
    production
  );
  const blockingReasons = {};
  for (const record of candidates) {
    const reasons = Array.isArray(record.blocking_reasons) && record.blocking_reasons.length > 0
      ? record.blocking_reasons
      : [record.blocking_reason || 'UNKNOWN'];
    for (const reason of reasons) blockingReasons[reason] = (blockingReasons[reason] || 0) + 1;
  }
  // A first link is only possible for a part that has no buy link at all.
  const firstLinkPotential = parts.filter(pn => !(production?.parts?.get(pn)?.size > 0));
  const potentialByMarketplace = {};
  for (const record of candidates) {
    const claim = classifyProductionClaim({
      partNumber: record.part_number,
      marketplace: record.marketplace,
      production
    });
    if (!claim.admissible || claim.claim_type === 'ADDITIONAL_OFFER') continue;
    potentialByMarketplace[record.marketplace] = (potentialByMarketplace[record.marketplace] || 0) + 1;
  }
  return {
    candidates: candidates.length,
    unique_parts: parts.length,
    first_link_potential_parts: firstLinkPotential.length,
    first_link_potential_by_marketplace: potentialByMarketplace,
    blocking_reasons: blockingReasons,
    production_claims: {
      production_available: claims.production_available,
      first_direct_link: claims.first_direct_link,
      first_ebay_link: claims.first_ebay_link,
      first_amazon_link: claims.first_amazon_link,
      first_nl_opportunity: claims.first_nl_opportunity,
      first_de_opportunity: claims.first_de_opportunity,
      additional_offer: claims.additional_offer,
      inadmissible: claims.inadmissible,
      blocked: claims.blocked
    }
  };
}

function repositoryBlock(store, production) {
  const active = (store.rows || []).filter(row => row?.status === 'ACTIVE');
  const unpublished = [];
  const published = [];
  for (const row of active) {
    const pn = compact(row.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    const market = String(row.marketplace || '').toLowerCase().replace('_', '.');
    const onProduction = production?.available === true && (production.parts.get(pn)?.has(market) === true);
    if (onProduction) published.push(row);
    else unpublished.push({ part_number: pn, marketplace: row.marketplace, item_id: row.item_id || row.listing_id || null });
  }
  const claims = summarizeProductionClaims(unpublished, production);
  const unpublishedParts = new Set(unpublished.map(row => row.part_number));
  return {
    repository_active_offers: active.length,
    repository_active_parts: new Set(active.map(row => compact(row.part_number)).filter(pn => /^\d{11}$/.test(pn))).size,
    matched_on_production: published.length,
    not_yet_on_production: unpublished.length,
    not_yet_on_production_parts: unpublishedParts.size,
    claims: {
      production_available: claims.production_available,
      admissible: claims.admissible,
      first_direct_link: claims.first_direct_link,
      first_ebay_link: claims.first_ebay_link,
      first_amazon_link: claims.first_amazon_link,
      first_nl_opportunity: claims.first_nl_opportunity,
      first_de_opportunity: claims.first_de_opportunity,
      additional_offer: claims.additional_offer,
      inadmissible: claims.inadmissible,
      blocked: claims.blocked
    },
    samples: claims.claims
      .filter(claim => claim.admissible && claim.claim_type !== 'ADDITIONAL_OFFER')
      .slice(0, 25)
      .map(claim => ({
        part_number: claim.part_number,
        marketplace: claim.marketplace,
        claim_type: claim.claim_type,
        firsts: claim.firsts,
        production_marketplaces: claim.production_marketplaces
      }))
  };
}

function renderReport(result) {
  const lines = [];
  lines.push('# Wave 8I — Shared Knowledge Bank & Production-First Admission');
  lines.push('');
  lines.push(`Generated: ${result.generated_at}`);
  lines.push('');
  lines.push('## 1. Knowledge bank');
  lines.push('');
  lines.push(`- Status: **${result.knowledge_bank.status}**`);
  lines.push(`- Environment variable: \`${KNOWLEDGE_BANK_ENV}\``);
  lines.push(`- Required location: \`${result.knowledge_bank.required_location}\``);
  if (result.knowledge_bank.reason) lines.push(`- Reason: \`${result.knowledge_bank.reason}\``);
  if (result.knowledge_bank.message) lines.push(`- Note: ${result.knowledge_bank.message}`);
  lines.push('');
  if (result.knowledge_bank.status !== 'READY') {
    lines.push('The archives are **not reported as missing**. This runtime cannot reach the workstation location.');
    lines.push('');
    for (const step of (result.knowledge_bank.remediation || [])) lines.push(`1. ${step}`);
    lines.push('');
  } else {
    lines.push(`- Files in manifest: ${result.knowledge_bank.manifest.files}`);
    lines.push(`- Evidence records: ${result.knowledge_bank.evidence.records}`);
    lines.push(`- Usable as proof: ${result.knowledge_bank.evidence.usable}`);
    lines.push(`- Unverified source facts: ${result.knowledge_bank.evidence.unverified}`);
    lines.push('');
  }
  lines.push('## 2. Production');
  lines.push('');
  lines.push(`- Snapshot: ${result.production.available ? 'available' : 'UNAVAILABLE (no first-purchase claims admitted)'}`);
  lines.push(`- Generated at: ${result.production.generated_at || 'unknown'}`);
  lines.push(`- Unique buyable parts: ${result.production.unique_parts}`);
  lines.push(`- eBay ACTIVE offers: ${result.production.ebay_active_offers}`);
  lines.push(`- Amazon ACTIVE offers: ${result.production.amazon_active_offers}`);
  lines.push('');
  lines.push('## 3. Repository versus production');
  lines.push('');
  lines.push(`- Repository ACTIVE offers: ${result.repository.repository_active_offers}`);
  lines.push(`- Repository ACTIVE parts: ${result.repository.repository_active_parts}`);
  lines.push(`- Matched on production: ${result.repository.matched_on_production}`);
  lines.push(`- Not yet on production: ${result.repository.not_yet_on_production} (${result.repository.not_yet_on_production_parts} parts)`);
  lines.push(`- Admissible first links among those: ${result.repository.claims.first_direct_link} direct, ${result.repository.claims.first_ebay_link} eBay, ${result.repository.claims.first_amazon_link} Amazon`);
  lines.push(`- Inadmissible (no production data): ${result.repository.claims.inadmissible}`);
  lines.push('');
  lines.push('## 4. Open NEEDS_EVIDENCE queue');
  lines.push('');
  lines.push(`- Candidates: ${result.candidates.candidates}`);
  lines.push(`- Unique parts: ${result.candidates.unique_parts}`);
  lines.push(`- Parts without any production buy link: ${result.candidates.first_link_potential_parts}`);
  lines.push('');
  lines.push('| Blocking reason | Candidates |');
  lines.push('| --- | --- |');
  for (const [reason, count] of Object.entries(result.candidates.blocking_reasons).sort((a, b) => b[1] - a[1])) {
    lines.push(`| ${reason} | ${count} |`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const access = resolveKnowledgeBank();
  const knowledgeBank = knowledgeBankBlock(access);
  let productionPayload = null;
  let productionError = null;
  if (!has('no-fetch')) {
    try {
      productionPayload = await fetchJson(BUYABLE_URL);
    } catch (error) {
      productionError = String(error.message || error);
    }
  }
  const production = productionPayload
    ? buildProductionSnapshot(productionPayload)
    : { available: false, source: 'PRODUCTION_SNAPSHOT', generated_at: null, parts: new Map(), counts: {}, error: productionError || 'NOT_FETCHED' };

  const store = loadEbayStoreSummary(getEbayOfferStorePath(), { includeRows: true });
  const ledgerPath = process.env.NEEDS_EVIDENCE_LEDGER_PATH || getNeedsEvidenceLedgerPath();
  const ledger = loadNeedsEvidenceLedger(ledgerPath);

  const result = {
    schema_version: 'wave8i-knowledge-recovery-v1',
    generated_at: new Date().toISOString(),
    knowledge_bank: {
      ...knowledgeBank,
      index: undefined
    },
    production: {
      available: production.available,
      error: production.error || null,
      generated_at: production.generated_at,
      source: production.source,
      unique_parts: productionPayload?.unique_parts_count ?? production.counts?.parts ?? 0,
      ebay_active_offers: productionPayload?.ebay_active_offers_count ?? 0,
      amazon_active_offers: productionPayload?.amazon_active_offers_count ?? 0,
      ebay_unique_parts: productionPayload?.ebay_active_parts_count ?? 0,
      amazon_unique_parts: productionPayload?.amazon_active_parts_count ?? 0,
      store_path_type: productionPayload?.ebay_store_path_type || null,
      marketplaces: {
        EBAY_NL: productionPayload?.marketplace_by_part
          ? Object.values(productionPayload.marketplace_by_part).filter(list => (list || []).includes('ebay.nl')).length
          : 0,
        EBAY_DE: productionPayload?.marketplace_by_part
          ? Object.values(productionPayload.marketplace_by_part).filter(list => (list || []).includes('ebay.de')).length
          : 0,
        AMAZON_NL: productionPayload?.marketplace_by_part
          ? Object.values(productionPayload.marketplace_by_part).filter(list => (list || []).includes('amazon.nl')).length
          : 0,
        AMAZON_DE: productionPayload?.marketplace_by_part
          ? Object.values(productionPayload.marketplace_by_part).filter(list => (list || []).includes('amazon.de')).length
          : 0
      }
    },
    repository: repositoryBlock(store, production),
    candidates: candidateBlock(ledger, production),
    ledger: summarizeLedger(ledger),
    knowledge_import: knowledgeBank.status === 'READY'
      ? {
          applied: true,
          // Wave 10C §9 — the manifest publishes OEM numbers under
          // `oem_numbers`, not `parts`. Reading the wrong field reported 0
          // imported part numbers while the bank held 151.
          part_numbers: knowledgeBank.evidence?.oem_numbers || 0,
          gtins: knowledgeBank.evidence?.gtins || 0,
          models: knowledgeBank.evidence?.models || 0
        }
      : { applied: false, reason: `KNOWLEDGE_BANK_${knowledgeBank.status}`, note: 'No knowledge-bank fact was imported. No fact was invented to fill the gap.' }
  };
  delete result.knowledge_bank.index;

  if (has('write')) {
    const stem = path.join(OUT, 'wave8i_knowledge_recovery');
    fs.writeFileSync(`${stem}.json`, `${JSON.stringify(result, null, 2)}\n`);
    fs.writeFileSync(`${stem}.md`, renderReport(result));
    console.log(`written: ${path.relative(ROOT, stem)}.json / .md`);
  }
  console.log(JSON.stringify({
    knowledge_bank: describeKnowledgeBankStatus(access),
    production: result.production,
    repository: {
      active_offers: result.repository.repository_active_offers,
      not_yet_on_production: result.repository.not_yet_on_production,
      firsts: result.repository.claims
    },
    candidates: {
      candidates: result.candidates.candidates,
      unique_parts: result.candidates.unique_parts,
      first_link_potential_parts: result.candidates.first_link_potential_parts,
      blocking_reasons: result.candidates.blocking_reasons
    },
    knowledge_import: result.knowledge_import
  }, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch(error => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
