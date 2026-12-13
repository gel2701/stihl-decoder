/**
 * src/analytics/PartnerRevenueLedger.js
 *
 * Wave 9A — Veilige commissie- & omzetregistratie (Amazon Associates & eBay EPN)
 *
 * Belangrijke waarborgen:
 * 1. Een uitgaande affiliateklik is GEEN verkoop en levert €0 noch fictieve omzet op.
 * 2. Ontbrekende rapportages leveren `null` met status `UNKNOWN_NO_REPORT` (UI toont "Onbekend"), nooit `€0`.
 * 3. Elke geïmporteerde CSV-regel krijgt een deterministische SHA-256 `dedupe_key` zodat
 *    overlappende rapportage-exports nooit dubbele omzet of aantallen tellen.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { parseAssociatesCsv } from './AmazonAssociatesReport.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_COMMISSION_LEDGER_PATH = path.resolve(__dirname, '../../data/analytics/commission_ledger.json');

export const WINDOW_DAYS = Object.freeze({
  '24h': 1,
  '7d': 7,
  '28d': 28,
  '90d': 90
});

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function splitCsvLine(line, delimiter = ',') {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function detectDelimiter(headerLine) {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    const count = (headerLine.match(new RegExp(delim === '\t' ? '\\t' : `\\${delim}`, 'g')) || []).length;
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

function parseLocaleNumber(raw) {
  if (raw === null || raw === undefined) return null;
  let cleaned = String(raw).replace(/[€$£\s]/g, '').trim();
  if (!cleaned || cleaned === '--' || cleaned === '-' || /^n\/?a$/i.test(cleaned)) return null;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',') && !cleaned.includes('.')) {
    cleaned = cleaned.replace(',', '.');
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function normalizeIsoDate(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const slashMatch = str.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    // Heuristic: DD/MM/YYYY vs MM/DD/YYYY
    const month = b > 12 ? a : b;
    const day = b > 12 ? b : a;
    return `${slashMatch[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Parses an official eBay Partner Network (EPN) transaction / performance CSV export.
 * Supports Transaction Detail reports as well as Campaign/Date rollups.
 */
export function parseEbayEpnReport(csvText) {
  if (!csvText || typeof csvText !== 'string') {
    throw new Error('EPN-rapporttekst ontbreekt of is ongeldig.');
  }
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { provider: 'ebay_epn', rows: [], metadata: { row_count: 0 } };
  }

  let headerIdx = lines.findIndex(line => /earnings|commission|transaction|event\s*date|campaign|item\s*id/i.test(line));
  if (headerIdx < 0) headerIdx = 0;

  const delimiter = detectDelimiter(lines[headerIdx]);
  const headers = splitCsvLine(lines[headerIdx], delimiter).map(h => h.toLowerCase().trim());

  const findCol = (patterns) => {
    for (const rx of patterns) {
      const idx = headers.findIndex(h => rx.test(h));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const colTxId = findCol([/transaction\s*id/, /^tx\s*id$/, /event\s*id/, /unique\s*id/]);
  const colDate = findCol([/transaction\s*date/, /event\s*date/, /posting\s*date/, /^date$/, /datum/]);
  const colCampaign = findCol([/campaign\s*id/, /campaign\s*name/, /campaign/, /rotat/]);
  const colMarketplace = findCol([/program|site|marketplace|country/]);
  const colItemId = findCol([/item\s*id/, /listing\s*id/, /product/]);
  const colStatus = findCol([/status|transaction\s*type|event\s*type/]);
  const colQty = findCol([/quantity|items|orders|conversions|aantal/]);
  const colClicks = findCol([/^clicks?$|klikken/]);
  const colSales = findCol([/sales|revenue|gmv|amount/]);
  const colEarnings = findCol([/earnings|commission|payout|pub\s*commission|commissie/]);

  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i], delimiter);
    if (cells.length < 2) continue;
    const rawLine = cells.join('|');
    if (/^totaal|^total\b/i.test(cells[0] || '')) continue;

    const dateIso = colDate >= 0 ? normalizeIsoDate(cells[colDate]) : null;
    const earnings = colEarnings >= 0 ? (parseLocaleNumber(cells[colEarnings]) ?? 0) : 0;
    const sales = colSales >= 0 ? (parseLocaleNumber(cells[colSales]) ?? 0) : 0;
    const qty = colQty >= 0 ? (parseLocaleNumber(cells[colQty]) ?? (earnings > 0 || sales > 0 ? 1 : 0)) : (earnings > 0 ? 1 : 0);
    const clicks = colClicks >= 0 ? (parseLocaleNumber(cells[colClicks]) ?? 0) : 0;
    const txId = colTxId >= 0 ? String(cells[colTxId] || '').trim() : '';
    const itemId = colItemId >= 0 ? String(cells[colItemId] || '').trim() : '';
    const campaign = colCampaign >= 0 ? String(cells[colCampaign] || '').trim() : '';
    const mpRaw = colMarketplace >= 0 ? String(cells[colMarketplace] || '').trim().toLowerCase() : '';
    const statusRaw = colStatus >= 0 ? String(cells[colStatus] || '').trim().toUpperCase() : 'CONFIRMED';

    const marketplace = mpRaw.includes('de') || campaign.includes('707')
      ? 'ebay.de'
      : (mpRaw.includes('nl') || campaign.includes('1346') ? 'ebay.nl' : (mpRaw || 'ebay'));

    rows.push({
      provider: 'ebay',
      marketplace,
      date: dateIso,
      transaction_id: txId || null,
      item_id: itemId || null,
      campaign: campaign || null,
      status: statusRaw || 'CONFIRMED',
      clicks,
      ordered_items: qty,
      confirmed_items: /reversed|cancel|void|reject/i.test(statusRaw) ? 0 : qty,
      revenue_eur: sales,
      commission_eur: earnings,
      dedupe_key: sha256(`ebay|${marketplace}|${txId}|${dateIso}|${itemId}|${campaign}|${qty}|${earnings}|${statusRaw}|${rawLine}`)
    });
  }

  return {
    provider: 'ebay_epn',
    rows,
    metadata: { row_count: rows.length }
  };
}

/**
 * Normalizes parsed Amazon Associates rows into canonical ledger entries.
 */
export function normalizeAmazonReportRows(parsedReport, { marketplace = 'amazon.nl' } = {}) {
  const rows = [];
  const reportRows = Array.isArray(parsedReport?.rows) ? parsedReport.rows : [];
  const periodEnd = parsedReport?.metadata?.period_end ? normalizeIsoDate(parsedReport.metadata.period_end) : null;
  const periodStart = parsedReport?.metadata?.period_start ? normalizeIsoDate(parsedReport.metadata.period_start) : null;
  const defaultDate = periodEnd || periodStart || null;

  for (const r of reportRows) {
    const rowDate = normalizeIsoDate(r.date) || defaultDate;
    const asin = r.asin || '';
    const title = r.title || '';
    const trackingId = r.tracking_id || '';
    const clicks = Number.isFinite(r.clicks) ? r.clicks : 0;
    const ordered = Number.isFinite(r.ordered) ? r.ordered : 0;
    const shipped = Number.isFinite(r.shipped) ? r.shipped : 0;
    const returned = Number.isFinite(r.returned) ? r.returned : 0;
    const commission = Number.isFinite(r.commission) ? r.commission : 0;
    const revenue = Number.isFinite(r.revenue) ? r.revenue : 0;
    const netConfirmed = Math.max(0, (shipped || ordered) - returned);

    const mp = trackingId.includes('srihldecode00')
      ? 'amazon.de'
      : (trackingId.includes('srihldecoder2') ? 'amazon.nl' : marketplace);

    rows.push({
      provider: 'amazon',
      marketplace: mp,
      date: rowDate,
      period_start: periodStart,
      period_end: periodEnd,
      asin: asin || null,
      title: title || null,
      tracking_id: trackingId || null,
      clicks,
      ordered_items: ordered,
      confirmed_items: netConfirmed,
      returned_items: returned,
      revenue_eur: revenue,
      commission_eur: commission,
      dedupe_key: sha256(`amazon|${mp}|${rowDate || ''}|${periodStart || ''}|${periodEnd || ''}|${asin}|${trackingId}|${clicks}|${ordered}|${shipped}|${returned}|${commission}|${revenue}`)
    });
  }
  return rows;
}

export function createEmptyLedger() {
  return {
    schema_version: 'wave9a.1',
    updated_at: null,
    imports: [],
    entries: []
  };
}

export function loadCommissionLedger(ledgerPath = DEFAULT_COMMISSION_LEDGER_PATH) {
  try {
    if (!fs.existsSync(ledgerPath)) return createEmptyLedger();
    const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    return {
      schema_version: parsed.schema_version || 'wave9a.1',
      updated_at: parsed.updated_at || null,
      imports: Array.isArray(parsed.imports) ? parsed.imports : [],
      entries: Array.isArray(parsed.entries) ? parsed.entries : []
    };
  } catch {
    return createEmptyLedger();
  }
}

export function saveCommissionLedger(ledger, ledgerPath = DEFAULT_COMMISSION_LEDGER_PATH) {
  const dir = path.dirname(ledgerPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${ledgerPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(ledger, null, 2), 'utf8');
  fs.renameSync(tmpPath, ledgerPath);
  return ledgerPath;
}

/**
 * Safely imports an Amazon Associates or eBay EPN report CSV into the ledger,
 * rejecting duplicate file imports and deduplicating overlapping rows.
 */
export function importPartnerCommissionCsv({
  provider,
  csvText,
  marketplace = null,
  filename = null,
  ledgerPath = DEFAULT_COMMISSION_LEDGER_PATH,
  persist = true
} = {}) {
  const normalizedProvider = String(provider || '').toLowerCase().trim();
  if (!['amazon', 'amazon_associates', 'ebay', 'ebay_epn'].includes(normalizedProvider)) {
    throw new Error(`Niet-ondersteunde commissieprovider: ${provider}`);
  }

  const ledger = loadCommissionLedger(ledgerPath);
  const fileHash = sha256(csvText);
  const seenKeys = new Set(ledger.entries.map(e => e.dedupe_key));
  const alreadyImportedFile = ledger.imports.some(imp => imp.file_sha256 === fileHash);

  let candidateRows = [];
  let sourceKind = '';
  if (normalizedProvider.startsWith('amazon')) {
    sourceKind = 'amazon_associates';
    const rawLines = String(csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
    const headerIdx = Math.max(0, rawLines.findIndex(l => /klikken|clicks/i.test(l) && /commissie|commission|vergoeding|referral/i.test(l)));
    const preamble = rawLines.slice(0, headerIdx).join(' ');
    const periodMatch = preamble.match(/(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/);
    const cleanCsv = rawLines.slice(headerIdx).join('\n');
    const parsed = parseAssociatesCsv(cleanCsv);
    if (parsed.status === 'MISSING_COLUMNS') {
      throw new Error(`Amazon Associates CSV mist verplichte kolommen: ${(parsed.missing || []).join(', ')}`);
    }
    if (periodMatch && !parsed.metadata) {
      parsed.metadata = { period_start: periodMatch[1], period_end: periodMatch[2] };
    }
    candidateRows = normalizeAmazonReportRows(parsed, { marketplace: marketplace || 'amazon.nl' });
  } else {
    sourceKind = 'ebay_epn';
    const parsed = parseEbayEpnReport(csvText);
    candidateRows = parsed.rows;
  }

  let rowsAdded = 0;
  let rowsSkippedDuplicate = 0;
  for (const row of candidateRows) {
    if (seenKeys.has(row.dedupe_key)) {
      rowsSkippedDuplicate += 1;
      continue;
    }
    seenKeys.add(row.dedupe_key);
    ledger.entries.push(row);
    rowsAdded += 1;
  }

  const nowIso = new Date().toISOString();
  if (!alreadyImportedFile) {
    ledger.imports.push({
      import_id: `imp_${fileHash.slice(0, 12)}`,
      provider: sourceKind,
      marketplace: marketplace || null,
      filename: filename ? path.basename(filename) : null,
      file_sha256: fileHash,
      imported_at: nowIso,
      rows_total: candidateRows.length,
      rows_added: rowsAdded,
      rows_skipped_duplicate: rowsSkippedDuplicate
    });
  }
  ledger.updated_at = nowIso;

  if (persist) {
    saveCommissionLedger(ledger, ledgerPath);
  }

  return {
    status: alreadyImportedFile && rowsAdded === 0 ? 'DUPLICATE_FILE_SKIPPED' : 'IMPORTED',
    provider: sourceKind,
    rows_total: candidateRows.length,
    rows_added: rowsAdded,
    rows_skipped_duplicate: rowsSkippedDuplicate,
    ledger_total_entries: ledger.entries.length
  };
}

/**
 * Summarizes confirmed partner sales, commissions and RPM by time window without
 * ever turning missing reports into €0 or outbound clicks into sales.
 */
export function summarizeCommissionLedger({
  ledgerPath = DEFAULT_COMMISSION_LEDGER_PATH,
  ledger: providedLedger = null,
  visitorsByWindow = {},
  now = new Date()
} = {}) {
  const ledger = providedLedger || loadCommissionLedger(ledgerPath);
  const entries = Array.isArray(ledger.entries) ? ledger.entries : [];
  const imports = Array.isArray(ledger.imports) ? ledger.imports : [];
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);

  const summarizeSubset = (subset, visitorCount = null) => {
    if (!imports.length || subset.length === 0) {
      return {
        data_status: imports.length === 0 ? 'UNKNOWN_NO_REPORT' : 'UNKNOWN_NO_ROWS_IN_WINDOW',
        confirmed_sales: null,
        ordered_items: null,
        confirmed_commission_eur: null,
        revenue_per_1000_visitors_eur: null,
        amazon_commission_eur: null,
        ebay_commission_eur: null,
        display_commission: 'Onbekend',
        display_sales: 'Onbekend',
        display_rpm: 'Onbekend'
      };
    }

    let orderedItems = 0;
    let confirmedSales = 0;
    let totalCommission = 0;
    let amazonCommission = 0;
    let ebayCommission = 0;
    let hasAmazon = false;
    let hasEbay = false;

    for (const row of subset) {
      orderedItems += Number(row.ordered_items || 0);
      confirmedSales += Number(row.confirmed_items || 0);
      const comm = Number(row.commission_eur || 0);
      totalCommission += comm;
      if (row.provider === 'amazon') {
        hasAmazon = true;
        amazonCommission += comm;
      } else if (row.provider === 'ebay') {
        hasEbay = true;
        ebayCommission += comm;
      }
    }

    const roundedTotal = Number(totalCommission.toFixed(2));
    const rpm = Number.isFinite(visitorCount) && visitorCount > 0
      ? Number(((roundedTotal / visitorCount) * 1000).toFixed(2))
      : null;

    return {
      data_status: 'MEASURED_CONFIRMED_REPORT',
      confirmed_sales: confirmedSales,
      ordered_items: orderedItems,
      confirmed_commission_eur: roundedTotal,
      revenue_per_1000_visitors_eur: rpm,
      amazon_commission_eur: hasAmazon ? Number(amazonCommission.toFixed(2)) : null,
      ebay_commission_eur: hasEbay ? Number(ebayCommission.toFixed(2)) : null,
      display_commission: `€${roundedTotal.toFixed(2).replace('.', ',')}`,
      display_sales: String(confirmedSales),
      display_rpm: rpm !== null ? `€${rpm.toFixed(2).replace('.', ',')}` : 'Onbekend'
    };
  };

  const windows = {};
  for (const [key, days] of Object.entries(WINDOW_DAYS)) {
    const cutoffMs = nowMs - days * 86400 * 1000;
    const subset = entries.filter((row) => {
      const refDate = row.date || row.period_end || row.period_start;
      if (!refDate) return false;
      const ms = Date.parse(`${refDate}T12:00:00Z`);
      return Number.isFinite(ms) && ms >= cutoffMs && ms <= nowMs + 86400 * 1000;
    });
    windows[key] = summarizeSubset(subset, visitorsByWindow[key] ?? null);
  }

  return {
    data_status: imports.length > 0 ? 'MEASURED_CONFIRMED_REPORT' : 'UNKNOWN_NO_REPORT',
    reports_imported: imports.length,
    total_deduped_entries: entries.length,
    last_import_at: ledger.updated_at || null,
    imports: imports.slice(-10),
    windows,
    overall: summarizeSubset(entries, visitorsByWindow['90d'] ?? null)
  };
}
