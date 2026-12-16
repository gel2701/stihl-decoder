/**
 * src/analytics/AffiliateOverviewReader.js
 *
 * Server-side reader for the protected Phase 119 affiliate overview. Reads
 * only first-party affiliate_click events from the existing analytics SQLite
 * table, the existing commission ledger and the committed GSC priority JSON.
 * No new analytics store is introduced.
 */

import fs from 'node:fs';
import path from 'node:path';

import { getDatabaseConnection, getDatabaseHealthSnapshot } from '../databaseConfig.js';
import { summarizeCommissionLedger } from './PartnerRevenueLedger.js';
import { getCommissionLedgerPath, projectRoot } from '../affiliate/AffiliateStoragePaths.js';
import { buildAffiliateOverview } from './AffiliateOverview.js';

function readJson(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function loadGscPriorityDocument() {
  return readJson(path.join(projectRoot, 'output', 'phase119', 'gsc_priority.json'));
}

export async function readAffiliateClickEvents(limit = 100000) {
  const db = getDatabaseConnection();
  const dbHealth = getDatabaseHealthSnapshot();
  if (!db || (!dbHealth.analyticsSchemaReady && !dbHealth.connected) || typeof db.all !== 'function') {
    return [];
  }
  try {
    const rows = await new Promise(resolve => {
      db.all(
        `SELECT event_type, model_slug, page_path, metadata_json, is_test, created_at FROM analytics_events WHERE event_type = 'affiliate_click' ORDER BY id DESC LIMIT ${Math.max(1, Math.min(100000, Number(limit) || 100000))}`,
        [],
        (err, result) => resolve(err || !Array.isArray(result) ? null : result)
      );
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function readOnSiteSearchEvents(limit = 100000) {
  const db = getDatabaseConnection();
  const dbHealth = getDatabaseHealthSnapshot();
  if (!db || (!dbHealth.analyticsSchemaReady && !dbHealth.connected) || typeof db.all !== 'function') {
    return [];
  }
  try {
    const rows = await new Promise(resolve => {
      db.all(
        `SELECT event_type, model_slug, page_path, metadata_json, is_test, created_at FROM analytics_events WHERE event_type IN ('parts_search_results', 'parts_search_no_results', 'part_search') ORDER BY id DESC LIMIT ${Math.max(1, Math.min(100000, Number(limit) || 100000))}`,
        [],
        (err, result) => resolve(err || !Array.isArray(result) ? null : result)
      );
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function getAffiliateOverview(options = {}) {
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const rows = Array.isArray(options.rows) ? options.rows : await readAffiliateClickEvents();
  const searchRows = Array.isArray(options.searchRows) ? options.searchRows : await readOnSiteSearchEvents();
  const commissionSummary = options.commissionSummary || summarizeCommissionLedger({
    ledgerPath: options.commissionLedgerPath || getCommissionLedgerPath(),
    visitorsByWindow: {},
    now: new Date(nowMs)
  });
  const gscPriority = Object.prototype.hasOwnProperty.call(options, 'gscPriority')
    ? options.gscPriority
    : loadGscPriorityDocument();
  return buildAffiliateOverview(rows, {
    ...options,
    nowMs,
    commissionSummary,
    gscPriority,
    searchRows
  });
}
