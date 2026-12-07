/**
 * scripts/de4c_refresh_de_evidence.mjs
 *
 * Phase DE-4C — safe refresh of the German delivery evidence.
 *
 * The German buy links stay available only while their `deliveryCountry:DE`
 * proof is fresh. This runner re-proves exactly the part numbers whose proof is
 * about to expire (or already expired) and writes a new confirmation only when
 * the eBay Browse API actually returned that listing with HTTP 200 under the
 * German delivery filter.
 *
 * Guarantees:
 *   - dry run by default; nothing is written without --apply,
 *   - only due part numbers are queried (fresh proof is reused, no API call),
 *   - the budget respects the measured Browse quota and stops on HTTP 429,
 *   - product match, price, title and affiliate URL are copied unchanged,
 *   - no record is added or deleted; Dutch facts are never touched,
 *   - without API access the existing evidence is kept and expired proof is
 *     never presented as current.
 *
 * Usage:
 *   node scripts/de4c_refresh_de_evidence.mjs                        # dry run
 *   node scripts/de4c_refresh_de_evidence.mjs --apply                # write + backup
 *   node scripts/de4c_refresh_de_evidence.mjs --window-days=10 --budget=200
 *   node scripts/de4c_refresh_de_evidence.mjs --part=00006421239 --json
 *
 * Exit codes: 0 no problem (including "nothing due" and "no API access"),
 *             2 the store could not be read or written.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { buildDeQueryLadder } from '../src/affiliate/DeMarketActivation.js';
import {
  DEFAULT_MAX_API_CALLS,
  DEFAULT_REFRESH_WINDOW_DAYS,
  applyGermanEvidenceRefreshResult,
  planGermanEvidenceRefresh,
  resolveRefreshBudget,
  summarizeGermanEvidence,
  toPartKey
} from '../src/affiliate/DeEvidenceRefresh.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

export const DEFAULT_STORE_PATH = path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json');
export const REFRESH_REPORT_PATH = path.join(rootDir, 'data', 'affiliate', 'de4c_refresh_report.json');

function positiveInt(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

/**
 * @param {string[]} argv
 */
export function parseArgs(argv = []) {
  const args = {
    apply: false,
    json: false,
    storePath: process.env.EBAY_OFFER_STORE_PATH || DEFAULT_STORE_PATH,
    reportPath: REFRESH_REPORT_PATH,
    windowDays: DEFAULT_REFRESH_WINDOW_DAYS,
    budget: positiveInt(process.env.DE_REFRESH_MAX_API_CALLS, DEFAULT_MAX_API_CALLS),
    maxParts: null,
    queriesPerPart: 2,
    partNumbers: []
  };
  for (const raw of argv) {
    if (raw === '--apply') args.apply = true;
    else if (raw === '--dry-run') args.apply = false;
    else if (raw === '--json') args.json = true;
    else if (raw.startsWith('--store=')) args.storePath = path.resolve(raw.slice('--store='.length));
    else if (raw.startsWith('--report=')) args.reportPath = path.resolve(raw.slice('--report='.length));
    else if (raw.startsWith('--window-days=')) args.windowDays = positiveInt(raw.slice('--window-days='.length), args.windowDays) ?? args.windowDays;
    else if (raw.startsWith('--budget=')) args.budget = positiveInt(raw.slice('--budget='.length), args.budget) ?? args.budget;
    else if (raw.startsWith('--parts=')) args.maxParts = positiveInt(raw.slice('--parts='.length), null);
    else if (raw.startsWith('--queries-per-part=')) args.queriesPerPart = positiveInt(raw.slice('--queries-per-part='.length), args.queriesPerPart) ?? args.queriesPerPart;
    else if (raw.startsWith('--part=')) {
      const part = toPartKey(raw.slice('--part='.length));
      if (part) args.partNumbers.push(part);
    }
  }
  return args;
}

function readStore(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Writes the store atomically and keeps a timestamped backup first.
 *
 * @param {string} filePath
 * @param {Object} doc
 * @returns {{ backupPath: string|null }}
 */
export function writeStoreAtomically(filePath, doc) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let backupPath = null;
  if (fs.existsSync(filePath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupPath = `${filePath}.bak-${stamp}`;
    fs.copyFileSync(filePath, backupPath);
  }
  const tempPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tempPath, filePath);
  return { backupPath };
}

/**
 * The query that originally proved the listing is preferred; when the group has
 * several listings the part-number query is the cheapest first attempt.
 *
 * @param {Array<Object>} offers
 * @param {number} maxQueries
 * @returns {string[]}
 */
function queriesForGroup(offers, maxQueries) {
  const first = offers[0] || {};
  const part = toPartKey(first.part_number);
  const ladder = buildDeQueryLadder({
    partNumber: part,
    title: first.title,
    gtin: first.gtin,
    gtinValid: false,
    maxQueries: Math.max(1, Math.min(4, maxQueries))
  });
  const queries = ladder.map(step => step.query).filter(Boolean);
  if (queries.length === 0 && part.length === 11) {
    queries.push(`${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`);
  }
  return queries;
}

/**
 * @param {Object} options
 * @param {string} options.storePath
 * @param {boolean} [options.apply]
 * @param {number} [options.windowDays]
 * @param {number} [options.budget]
 * @param {number|null} [options.maxParts]
 * @param {number} [options.queriesPerPart]
 * @param {string[]} [options.partNumbers]
 * @param {Object} [options.client]
 * @param {number} [options.now]
 * @param {string|null} [options.reportPath] null disables the report file
 * @returns {Promise<Object>}
 */
export async function runGermanEvidenceRefresh(options = {}) {
  const storePath = options.storePath || DEFAULT_STORE_PATH;
  const apply = options.apply === true;
  const windowDays = options.windowDays ?? DEFAULT_REFRESH_WINDOW_DAYS;
  const now = options.now ?? Date.now();
  const reportPath = options.reportPath === undefined ? REFRESH_REPORT_PATH : options.reportPath;
  const budgetRequested = positiveInt(options.budget, DEFAULT_MAX_API_CALLS) ?? DEFAULT_MAX_API_CALLS;

  const doc = readStore(storePath);
  if (!doc || !Array.isArray(doc.offers)) {
    throw new Error(`geen geldige offerstore: ${storePath}`);
  }

  const summaryBefore = summarizeGermanEvidence(doc.offers, { now, windowDays });
  const plan = planGermanEvidenceRefresh(doc.offers, {
    now,
    windowDays,
    maxParts: options.maxParts ?? null,
    partNumbers: options.partNumbers || []
  });

  const report = {
    phase: 'DE-4C',
    generated_at: new Date(now).toISOString(),
    mode: apply ? 'APPLY' : 'DRY_RUN',
    status: 'NO_WORK',
    store_path: storePath,
    store_written: false,
    backup_path: null,
    window_days: windowDays,
    credentials: { present: false, missing: [] },
    budget: { requested: budgetRequested, limit: 0, used: 0, source: 'NOT_RESOLVED', quota_remaining: null },
    evidence_before: summaryBefore,
    evidence_after: summaryBefore,
    plan: {
      parts_total: plan.parts_total,
      parts_due: plan.parts_due,
      parts_reused: plan.parts_fresh,
      offers_due: plan.offers_due,
      parts_checked: 0
    },
    results: {
      api_calls: 0,
      parts_refreshed: 0,
      items_refreshed: 0,
      items_not_returned: 0,
      api_errors: 0,
      rate_limited: false
    },
    parts: [],
    notes: []
  };

  const finish = (status) => {
    report.status = status;
    if (status === 'NO_WORK') report.notes.push('Geen enkel Duits bewijs is aan verversing toe; niets aangepast.');
    if (status === 'BLOCKED_NO_CREDENTIALS') {
      report.notes.push('Geen eBay-API-toegang: bestaand bewijs blijft ongewijzigd en verlopen bewijs wordt niet als actueel gepresenteerd.');
    }
    if (reportPath) {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    }
    return report;
  };

  if (plan.verify.length === 0) return finish('NO_WORK');

  const client = options.client || new EbayBrowseApiClient({
    marketplaceId: 'EBAY_DE',
    deliveryCountry: 'DE',
    epnCampaignId: process.env.EBAY_EPN_CAMPAIGN_ID
  });
  const preflight = typeof client.preflight === 'function' ? client.preflight() : { ready: false, missing: ['client'] };
  report.credentials = {
    present: preflight.ready === true,
    missing: Array.isArray(preflight.missing) ? preflight.missing.filter(name => name !== 'EBAY_ENABLED') : []
  };
  if (preflight.ready !== true) {
    report.budget.limit = 0;
    return finish('BLOCKED_NO_CREDENTIALS');
  }

  // A quota read costs no Browse call. When it is unavailable the requested
  // budget is used unchanged and the report says so.
  let quota = null;
  if (typeof client.getRateLimitQuota === 'function') {
    try {
      quota = await client.getRateLimitQuota();
    } catch {
      quota = null;
    }
  }
  const budget = resolveRefreshBudget({ budget: budgetRequested, quota });
  report.budget = {
    requested: budgetRequested,
    limit: budget.limit,
    used: 0,
    source: budget.source,
    quota_remaining: budget.quota_remaining
  };
  if (budget.limit <= 0) {
    report.notes.push('Het beschikbare Browse-quotum staat geen verversing toe.');
    return finish('NO_BUDGET');
  }

  let offers = doc.offers;
  let budgetUsed = 0;
  let stoppedByRateLimit = false;

  for (const entry of plan.verify) {
    if (budgetUsed >= budget.limit) break;
    const queries = queriesForGroup(entry.offers, options.queriesPerPart ?? 2);
    const partResult = {
      part_number: entry.part_number,
      reason: entry.reason,
      queries: [],
      outcome: 'NOT_CHECKED',
      items_refreshed: 0,
      items_not_returned: entry.offers.length,
      http_status: null,
      error: null
    };

    for (const query of queries) {
      if (budgetUsed >= budget.limit) break;
      budgetUsed += 1;
      report.results.api_calls += 1;
      partResult.queries.push(query);
      const answer = await client.searchPartSummariesForDelivery({
        partNumber: entry.part_number,
        country: 'DE',
        marketplace: 'EBAY_DE',
        query,
        limit: 100
      });

      if (answer && answer.rate_limited === true) {
        stoppedByRateLimit = true;
        partResult.outcome = 'RATE_LIMITED';
        partResult.http_status = answer.http_status ?? 429;
        partResult.error = (answer.errors && answer.errors[0]) || 'HTTP 429';
        break;
      }

      if (!answer || answer.success !== true || Number(answer.http_status) !== 200) {
        report.results.api_errors += 1;
        partResult.outcome = 'API_ERROR';
        partResult.http_status = answer ? answer.http_status ?? null : null;
        partResult.error = (answer && Array.isArray(answer.errors) && answer.errors[0]) || 'geen bevestigd antwoord';
        continue;
      }

      const applied = applyGermanEvidenceRefreshResult(offers, entry, answer, { now });
      offers = applied.offers;
      if (applied.refreshed > 0) {
        partResult.outcome = 'REFRESHED';
        partResult.items_refreshed = applied.refreshed;
        partResult.items_not_returned = applied.not_returned;
        partResult.http_status = 200;
        report.results.items_refreshed += applied.refreshed;
        report.results.items_not_returned += applied.not_returned;
        report.results.parts_refreshed += 1;
        break;
      }
      partResult.outcome = 'NOT_RETURNED';
      partResult.http_status = 200;
      partResult.items_not_returned = applied.not_returned;
    }

    report.plan.parts_checked += 1;
    report.parts.push(partResult);
    if (stoppedByRateLimit) break;
  }

  report.results.rate_limited = stoppedByRateLimit;
  report.budget.used = budgetUsed;
  report.evidence_after = summarizeGermanEvidence(offers, { now, windowDays });

  if (report.results.items_refreshed > 0 && apply) {
    const nextDoc = {
      ...doc,
      updated_at: new Date(now).toISOString(),
      offers
    };
    const { backupPath } = writeStoreAtomically(storePath, nextDoc);
    report.store_written = true;
    report.backup_path = backupPath;
  } else if (report.results.items_refreshed > 0) {
    report.notes.push('Dry run: nieuw bewijs is gevonden maar niet weggeschreven. Voeg --apply toe.');
  }

  if (report.results.items_refreshed > 0) {
    return finish(stoppedByRateLimit ? 'PARTIAL_RATE_LIMITED' : 'REFRESHED');
  }
  if (stoppedByRateLimit) {
    report.notes.push('De API-limiet is bereikt; de resterende onderdelen blijven ongewijzigd.');
    return finish('RATE_LIMITED');
  }
  report.notes.push('De API gaf geen nieuwe bevestiging voor de gecontroleerde onderdelen; bestaand bewijs is behouden.');
  return finish('NO_NEW_PROOF');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (process.env.EBAY_ENABLED !== 'false') process.env.EBAY_ENABLED = 'true';

  let report;
  try {
    report = await runGermanEvidenceRefresh({
      storePath: args.storePath,
      apply: args.apply,
      windowDays: args.windowDays,
      budget: args.budget,
      maxParts: args.maxParts,
      queriesPerPart: args.queriesPerPart,
      partNumbers: args.partNumbers,
      reportPath: args.reportPath
    });
  } catch (error) {
    console.error(`DE-4C evidence refresh: ${error.message}`);
    process.exit(2);
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }

  const before = report.evidence_before;
  const after = report.evidence_after;
  console.log('===============================================================');
  console.log(`DE-4C DUITSE BEWIJSVERVERSING — ${report.mode}`);
  console.log('===============================================================');
  console.log(`Status:        ${report.status}`);
  console.log(`Store:         ${report.store_path}`);
  console.log(`Bewijs vooraf: ${before.usable}/${before.total} bruikbaar · verloopt ${before.next_expiry || 'n.v.t.'} · ${before.expired} verlopen · ${before.invalid} onvolledig`);
  console.log(`Te verversen:  ${report.plan.parts_due} onderdelen (${report.plan.offers_due} aanbiedingen), ${report.plan.parts_reused} onderdelen nog ruim geldig`);
  console.log(`API:           ${report.results.api_calls} calls van budget ${report.budget.limit} (${report.budget.source}${report.budget.quota_remaining === null ? '' : `, resterend quotum ${report.budget.quota_remaining}`})`);
  console.log(`Resultaat:     ${report.results.items_refreshed} aanbiedingen opnieuw bevestigd, ${report.results.items_not_returned} niet teruggezien`);
  if (report.store_written) console.log(`Geschreven:    ${report.store_path}${report.backup_path ? ` (backup: ${path.basename(report.backup_path)})` : ''}`);
  console.log(`Bewijs na:     ${after.usable}/${after.total} bruikbaar · verloopt ${after.next_expiry || 'n.v.t.'}`);
  for (const note of report.notes) console.log(`Let op:        ${note}`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  await main();
}
