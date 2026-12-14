/**
 * src/analytics/PartnerRevenueLedger.js
 *
 * Wave 9A/9B — Veilige & financieel correcte commissie- & omzetregistratie
 * (Amazon Associates & eBay EPN)
 *
 * Belangrijke waarborgen (Wave 9B):
 * 1. Een uitgaande affiliateklik is GEEN verkoop en levert €0 noch fictieve omzet op.
 * 2. Ontbrekende rapportages leveren `null` met status `UNKNOWN_NO_REPORT` (UI toont "Onbekend"), nooit `€0`.
 * 3. Stabiele financiële identiteit (`entity_key`) i.p.v. uitsluitend volledige CSV-regelhash:
 *    - Gewijzigde transacties met hetzelfde transaction_id / rapportagesleutel worden netjes bijgewerkt (PENDING -> CONFIRMED -> PAID / CANCELLED).
 *    - Identieke herimporten worden genegeerd (`rows_skipped_duplicate`).
 *    - Overlappende periode-aggregaten voor dezelfde provider/marketplace/sleutel worden gecontroleerd vervangen i.p.v. dubbel opgeteld.
 * 4. Retouren, annuleringen en negatieve commissiecorrecties (clawbacks) blijven volledig behouden en worden verrekend in de netto commissie.
 * 5. Bestelde maar nog niet verzonden Amazon-artikelen (`shipped === 0`, `ordered > 0`) krijgen status `ORDERED_UNSHIPPED` en tellen NOOIT als bevestigde verkoop.
 * 6. Valutabewust: converteert uitsluitend niet-EUR bedragen met expliciete wisselkoers (`fxRatesToEur`), anders expliciete status `NON_EUR_FX_RATE_REQUIRED` / `MIXED_CURRENCIES` zonder fictieve EUR-som.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { parseAssociatesCsv } from './AmazonAssociatesReport.js';
import { getCommissionLedgerPath } from '../affiliate/AffiliateStoragePaths.js';

export const DEFAULT_COMMISSION_LEDGER_PATH = getCommissionLedgerPath();

export const WINDOW_DAYS = Object.freeze({
  '24h': 1,
  '7d': 7,
  '28d': 28,
  '90d': 90
});

export const COMMISSION_LIFECYCLES = Object.freeze({
  ORDERED_UNSHIPPED: 'ORDERED_UNSHIPPED',
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  PAID: 'PAID',
  PARTIALLY_RETURNED: 'PARTIALLY_RETURNED',
  RETURNED: 'RETURNED',
  CANCELLED: 'CANCELLED'
});

function resolveLedgerPath(ledgerPath) {
  return ledgerPath || getCommissionLedgerPath();
}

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

function detectCurrencyCode(raw, marketplace = '', explicitCurrency = null) {
  const candidate = String(raw || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(candidate)) return candidate;
  if (explicitCurrency && /^[A-Z]{3}$/.test(String(explicitCurrency).trim().toUpperCase())) {
    return String(explicitCurrency).trim().toUpperCase();
  }
  const rawStr = String(raw || '');
  if (rawStr.includes('$') && !rawStr.includes('A$') && !rawStr.includes('C$')) return 'USD';
  if (rawStr.includes('£')) return 'GBP';
  const mp = String(marketplace || '').toLowerCase();
  if (mp.includes('.co.uk') || mp.endsWith('uk')) return 'GBP';
  if (mp.endsWith('.com') && !mp.includes('ebay.')) return 'USD';
  return 'EUR';
}

function convertAmountToEur(amount, currency, fxRatesToEur = null) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) {
    return { amount_eur: null, fx_rate_used: null };
  }
  const numeric = Number(amount);
  const curr = String(currency || 'EUR').toUpperCase();
  if (curr === 'EUR') {
    return { amount_eur: Number(numeric.toFixed(2)), fx_rate_used: 1 };
  }
  const explicitRate = fxRatesToEur && fxRatesToEur[curr] != null ? Number(fxRatesToEur[curr]) : null;
  if (Number.isFinite(explicitRate) && explicitRate > 0) {
    return { amount_eur: Number((numeric * explicitRate).toFixed(2)), fx_rate_used: explicitRate };
  }
  return { amount_eur: null, fx_rate_used: null };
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
    const month = b > 12 ? a : b;
    const day = b > 12 ? b : a;
    return `${slashMatch[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function normalizeEbayStatus(rawStatus, earnings, qty) {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (/REVERS|CANCEL|CANCELED|VOID|REJECT|CLAWBACK|CHARGEBACK/.test(s)) {
    return COMMISSION_LIFECYCLES.CANCELLED;
  }
  if (/RETURN/.test(s)) {
    return COMMISSION_LIFECYCLES.RETURNED;
  }
  if (/PENDING|OPEN|IN_PROGRESS|UNCONFIRMED|AWAITING/.test(s)) {
    return COMMISSION_LIFECYCLES.PENDING;
  }
  if (/PAID|SETTLED|DISBURSED|UITBETAALD|AUSGEZAHLT/.test(s)) {
    return COMMISSION_LIFECYCLES.PAID;
  }
  if (earnings < 0) {
    return COMMISSION_LIFECYCLES.CANCELLED;
  }
  if (qty <= 0 && earnings === 0) {
    return COMMISSION_LIFECYCLES.CANCELLED;
  }
  return COMMISSION_LIFECYCLES.CONFIRMED;
}

function buildEntryContentHash(entry) {
  return sha256([
    entry.provider,
    entry.marketplace,
    entry.entity_key,
    entry.date || '',
    entry.period_start || '',
    entry.period_end || '',
    entry.status,
    entry.currency,
    entry.original_commission,
    entry.original_revenue,
    entry.commission_eur,
    entry.revenue_eur,
    entry.ordered_items,
    entry.shipped_items ?? '',
    entry.confirmed_items,
    entry.returned_items ?? 0,
    entry.clicks ?? 0
  ].join('|'));
}

function buildAmazonEntityKey(row) {
  const scope = row.period_start && row.period_end
    ? `${row.period_start}..${row.period_end}`
    : (row.date || 'undated');
  const itemIdentity = row.asin || row.title || '_all_items';
  return `amazon|${row.marketplace}|${row.granularity}|${row.date || scope}|${row.tracking_id || '_default'}|${itemIdentity}`;
}

function buildEbayEntityKey(row) {
  if (row.transaction_id) {
    return `ebay|tx|${row.marketplace}|${row.transaction_id}`;
  }
  const scope = row.period_start && row.period_end
    ? `${row.period_start}..${row.period_end}`
    : (row.date || 'undated');
  return `ebay|rollup|${row.marketplace}|${scope}|${row.campaign || '_default'}|${row.item_id || '_all'}`;
}

function computeAggregateScopeKey(row) {
  if (row.provider === 'ebay') {
    return `ebay|${row.marketplace}|${row.campaign || '_default'}|${row.item_id || '_all'}`;
  }
  return `amazon|${row.marketplace}|${row.tracking_id || '_default'}|${row.asin || row.title || '_all_items'}`;
}

function datesOverlap(startA, endA, startB, endB) {
  if (!startA || !endA || !startB || !endB) return false;
  return startA <= endB && startB <= endA;
}

/**
 * Parses an official eBay Partner Network (EPN) transaction / performance CSV export.
 * Supports Transaction Detail reports as well as Campaign/Date rollups.
 */
export function parseEbayEpnReport(csvText, { currency: explicitCurrency = null, fxRatesToEur = null } = {}) {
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

  const preamble = lines.slice(0, headerIdx).join(' ');
  const periodMatch = preamble.match(/(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/);
  const periodStart = periodMatch ? periodMatch[1] : null;
  const periodEnd = periodMatch ? periodMatch[2] : null;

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
  const colPeriodStart = findCol([/^start\s*date$/, /^begin\s*datum$/, /^from\s*date$/]);
  const colPeriodEnd = findCol([/^end\s*date$/, /^eind\s*datum$/, /^to\s*date$/]);
  const colCampaign = findCol([/campaign\s*id/, /campaign\s*name/, /campaign/, /rotat/]);
  const colMarketplace = findCol([/program|site|marketplace|country/]);
  const colItemId = findCol([/item\s*id/, /listing\s*id/, /product/]);
  const colStatus = findCol([/status|transaction\s*type|event\s*type/]);
  const colQty = findCol([/quantity|items|orders|conversions|aantal/]);
  const colClicks = findCol([/^clicks?$|klikken/]);
  const colSales = findCol([/sales|revenue|gmv|amount/]);
  const colEarnings = findCol([/earnings|commission|payout|pub\s*commission|commissie/]);
  const colCurrency = findCol([/currency|valuta|wahrung|währung/]);

  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i], delimiter);
    if (cells.length < 2) continue;
    const rawLine = cells.join('|');
    if (/^totaal|^total\b/i.test(cells[0] || '')) continue;

    const rowPeriodStart = colPeriodStart >= 0 ? normalizeIsoDate(cells[colPeriodStart]) : periodStart;
    const rowPeriodEnd = colPeriodEnd >= 0 ? normalizeIsoDate(cells[colPeriodEnd]) : periodEnd;
    const dateIso = colDate >= 0 ? normalizeIsoDate(cells[colDate]) : (rowPeriodEnd || rowPeriodStart || null);
    const earningsRaw = colEarnings >= 0 ? cells[colEarnings] : null;
    const earnings = colEarnings >= 0 ? (parseLocaleNumber(earningsRaw) ?? 0) : 0;
    const sales = colSales >= 0 ? (parseLocaleNumber(cells[colSales]) ?? 0) : 0;
    const qty = colQty >= 0 ? (parseLocaleNumber(cells[colQty]) ?? (earnings > 0 || sales > 0 ? 1 : 0)) : (earnings > 0 ? 1 : 0);
    const clicks = colClicks >= 0 ? (parseLocaleNumber(cells[colClicks]) ?? 0) : 0;
    const txId = colTxId >= 0 ? String(cells[colTxId] || '').trim() : '';
    const itemId = colItemId >= 0 ? String(cells[colItemId] || '').trim() : '';
    const campaign = colCampaign >= 0 ? String(cells[colCampaign] || '').trim() : '';
    const mpRaw = colMarketplace >= 0 ? String(cells[colMarketplace] || '').trim().toLowerCase() : '';
    const statusRaw = colStatus >= 0 ? String(cells[colStatus] || '').trim().toUpperCase() : '';

    const marketplace = mpRaw.includes('de') || campaign.includes('707')
      ? 'ebay.de'
      : (mpRaw.includes('nl') || campaign.includes('1346') ? 'ebay.nl' : (mpRaw || 'ebay'));

    const currency = detectCurrencyCode(
      colCurrency >= 0 ? cells[colCurrency] : earningsRaw,
      marketplace,
      explicitCurrency
    );
    const convertedComm = convertAmountToEur(earnings, currency, fxRatesToEur);
    const convertedRev = convertAmountToEur(sales, currency, fxRatesToEur);

    const status = normalizeEbayStatus(statusRaw, earnings, qty);
    const isNonCounted = status === COMMISSION_LIFECYCLES.PENDING
      || status === COMMISSION_LIFECYCLES.CANCELLED
      || status === COMMISSION_LIFECYCLES.RETURNED;
    const confirmedItems = isNonCounted ? 0 : Math.max(0, Math.round(qty));
    const cancelledOrReturned = (status === COMMISSION_LIFECYCLES.CANCELLED || status === COMMISSION_LIFECYCLES.RETURNED)
      ? Math.max(1, Math.abs(Math.round(qty || 1)))
      : 0;
    const granularity = txId ? 'transaction' : (colDate >= 0 && dateIso ? 'daily_rollup' : 'period_aggregate');

    const entry = {
      provider: 'ebay',
      marketplace,
      date: dateIso,
      period_start: rowPeriodStart || dateIso,
      period_end: rowPeriodEnd || dateIso,
      granularity,
      transaction_id: txId || null,
      item_id: itemId || null,
      campaign: campaign || null,
      raw_status: statusRaw || null,
      status,
      currency,
      fx_rate_used: convertedComm.fx_rate_used,
      original_revenue: Number(sales.toFixed(2)),
      original_commission: Number(earnings.toFixed(2)),
      clicks,
      ordered_items: Math.max(0, Math.round(qty)),
      shipped_items: isNonCounted ? 0 : Math.max(0, Math.round(qty)),
      confirmed_items: confirmedItems,
      returned_items: cancelledOrReturned,
      revenue_eur: convertedRev.amount_eur,
      commission_eur: convertedComm.amount_eur
    };
    entry.entity_key = buildEbayEntityKey(entry);
    entry.content_hash = buildEntryContentHash(entry);
    entry.dedupe_key = entry.content_hash;
    entry.legacy_raw_hash = sha256(`ebay|${marketplace}|${txId}|${dateIso}|${rawLine}`);
    rows.push(entry);
  }

  return {
    provider: 'ebay_epn',
    rows,
    metadata: { row_count: rows.length, period_start: periodStart, period_end: periodEnd }
  };
}

/**
 * Normalizes parsed Amazon Associates rows into canonical ledger entries.
 * Never counts ordered-but-unshipped items (`shipped === 0`, `ordered > 0`) as confirmed sales.
 */
export function normalizeAmazonReportRows(
  parsedReport,
  { marketplace = 'amazon.nl', currency: explicitCurrency = null, fxRatesToEur = null } = {}
) {
  const rows = [];
  const reportRows = Array.isArray(parsedReport?.rows) ? parsedReport.rows : [];
  const periodEnd = parsedReport?.metadata?.period_end ? normalizeIsoDate(parsedReport.metadata.period_end) : null;
  const periodStart = parsedReport?.metadata?.period_start ? normalizeIsoDate(parsedReport.metadata.period_start) : null;
  const defaultDate = periodEnd || periodStart || null;

  for (const r of reportRows) {
    const rowStart = r.period_start ? normalizeIsoDate(r.period_start) : periodStart;
    const rowEnd = r.period_end ? normalizeIsoDate(r.period_end) : periodEnd;
    const hasRowDate = Boolean(r.date && normalizeIsoDate(r.date));
    const rowDate = normalizeIsoDate(r.date) || rowEnd || rowStart || defaultDate;
    const asin = r.asin || '';
    const title = r.title || '';
    const trackingId = r.tracking_id || '';
    const clicks = Number.isFinite(r.clicks) ? r.clicks : 0;
    const ordered = Number.isFinite(r.ordered) ? Math.max(0, r.ordered) : 0;
    const shipped = Number.isFinite(r.shipped) ? Math.max(0, r.shipped) : 0;
    const returned = Number.isFinite(r.returned) ? Math.max(0, Math.abs(r.returned)) : 0;
    const commission = Number.isFinite(r.commission) ? r.commission : 0;
    const revenue = Number.isFinite(r.revenue) ? r.revenue : 0;

    // Crucial financial correctness: never fall back to `ordered` when `shipped === 0`!
    const netConfirmed = Math.max(0, shipped - returned);

    const mp = trackingId.includes('srihldecode00') || trackingId.includes('-de')
      ? 'amazon.de'
      : (trackingId.includes('srihldecoder2') || trackingId.includes('-nl') ? 'amazon.nl' : marketplace);

    const currency = detectCurrencyCode(r.currency, mp, explicitCurrency);
    const convertedComm = convertAmountToEur(commission, currency, fxRatesToEur);
    const convertedRev = convertAmountToEur(revenue, currency, fxRatesToEur);

    let status = COMMISSION_LIFECYCLES.CONFIRMED;
    if (commission < 0) {
      status = COMMISSION_LIFECYCLES.RETURNED;
    } else if (ordered > 0 && shipped === 0) {
      status = COMMISSION_LIFECYCLES.ORDERED_UNSHIPPED;
    } else if (returned > 0 && netConfirmed === 0 && shipped > 0) {
      status = COMMISSION_LIFECYCLES.RETURNED;
    } else if (returned > 0 && netConfirmed > 0) {
      status = COMMISSION_LIFECYCLES.PARTIALLY_RETURNED;
    } else if (shipped === 0 && ordered === 0 && commission === 0) {
      status = COMMISSION_LIFECYCLES.CONFIRMED;
    }

    const isSpanningRow = Boolean(rowStart && rowEnd && rowStart !== rowEnd);
    const granularity = !isSpanningRow && hasRowDate
      ? (asin ? 'daily_item' : 'daily_rollup')
      : 'period_aggregate';

    const entry = {
      provider: 'amazon',
      marketplace: mp,
      date: rowDate,
      period_start: rowStart || rowDate,
      period_end: rowEnd || rowDate,
      granularity,
      asin: asin || null,
      title: title || null,
      tracking_id: trackingId || null,
      status,
      currency,
      fx_rate_used: convertedComm.fx_rate_used,
      original_revenue: Number(revenue.toFixed(2)),
      original_commission: Number(commission.toFixed(2)),
      clicks,
      ordered_items: ordered,
      shipped_items: shipped,
      confirmed_items: status === COMMISSION_LIFECYCLES.ORDERED_UNSHIPPED || status === COMMISSION_LIFECYCLES.RETURNED
        ? 0
        : netConfirmed,
      returned_items: returned,
      revenue_eur: convertedRev.amount_eur,
      commission_eur: convertedComm.amount_eur
    };
    entry.entity_key = buildAmazonEntityKey(entry);
    entry.content_hash = buildEntryContentHash(entry);
    entry.dedupe_key = entry.content_hash;
    rows.push(entry);
  }
  return rows;
}

export function createEmptyLedger() {
  return {
    schema_version: 'wave9b.1',
    updated_at: null,
    imports: [],
    entries: []
  };
}

function hydrateLegacyEntry(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  if (raw.entity_key && raw.content_hash) return raw;
  const provider = raw.provider || 'amazon';
  const currency = raw.currency || 'EUR';
  const hydrated = {
    ...raw,
    provider,
    currency,
    granularity: raw.granularity || (raw.transaction_id ? 'transaction' : 'daily_rollup'),
    period_start: raw.period_start || raw.date || null,
    period_end: raw.period_end || raw.date || null,
    original_commission: raw.original_commission ?? raw.commission_eur ?? 0,
    original_revenue: raw.original_revenue ?? raw.revenue_eur ?? 0,
    shipped_items: raw.shipped_items ?? raw.confirmed_items ?? 0,
    returned_items: raw.returned_items ?? 0,
    status: raw.status || COMMISSION_LIFECYCLES.CONFIRMED
  };
  hydrated.entity_key = provider === 'ebay' ? buildEbayEntityKey(hydrated) : buildAmazonEntityKey(hydrated);
  hydrated.content_hash = buildEntryContentHash(hydrated);
  hydrated.dedupe_key = hydrated.content_hash;
  return hydrated;
}

export function loadCommissionLedger(ledgerPath = null) {
  const target = resolveLedgerPath(ledgerPath);
  try {
    if (!fs.existsSync(target)) return createEmptyLedger();
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
    return {
      schema_version: parsed.schema_version || 'wave9b.1',
      updated_at: parsed.updated_at || null,
      imports: Array.isArray(parsed.imports) ? parsed.imports : [],
      entries: Array.isArray(parsed.entries) ? parsed.entries.map(hydrateLegacyEntry) : []
    };
  } catch {
    return createEmptyLedger();
  }
}

export function saveCommissionLedger(ledger, ledgerPath = null) {
  const target = resolveLedgerPath(ledgerPath);
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${target}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(ledger, null, 2), 'utf8');
  fs.renameSync(tmpPath, target);
  return target;
}

function parseCandidateRowsForImport({ provider, csvText, marketplace = null, currency = null, fxRatesToEur = null }) {
  const normalizedProvider = String(provider || '').toLowerCase().trim();
  if (!['amazon', 'amazon_associates', 'ebay', 'ebay_epn'].includes(normalizedProvider)) {
    throw new Error(`Niet-ondersteunde commissieprovider: ${provider}`);
  }

  let candidateRows = [];
  let sourceKind = '';
  let periodMeta = { period_start: null, period_end: null };

  if (normalizedProvider.startsWith('amazon')) {
    sourceKind = 'amazon_associates';
    const rawLines = String(csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
    const headerIdx = Math.max(0, rawLines.findIndex(l => /klikken|clicks/i.test(l) && /commissie|commission|vergoeding|referral/i.test(l)));
    const preamble = rawLines.slice(0, headerIdx).join(' ');
    const periodMatch = preamble.match(/(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/);
    const cleanCsv = rawLines.slice(headerIdx).join('\n');
    const parsed = parseAssociatesCsv(cleanCsv);
    if (parsed.status === 'EMPTY' || parsed.status === 'MISSING_COLUMNS') {
      throw new Error(`Amazon Associates CSV mist verplichte kolommen: ${(parsed.missing || []).join(', ')}`);
    }
    if (periodMatch && !parsed.metadata) {
      parsed.metadata = { period_start: periodMatch[1], period_end: periodMatch[2] };
    }
    periodMeta = parsed.metadata || periodMeta;
    candidateRows = normalizeAmazonReportRows(parsed, {
      marketplace: marketplace || 'amazon.nl',
      currency,
      fxRatesToEur
    });
  } else {
    sourceKind = 'ebay_epn';
    const parsed = parseEbayEpnReport(csvText, { currency, fxRatesToEur });
    candidateRows = parsed.rows;
    periodMeta = {
      period_start: parsed.metadata?.period_start || null,
      period_end: parsed.metadata?.period_end || null
    };
  }

  return { sourceKind, candidateRows, periodMeta };
}

function enumerateIsoDatesBetween(startIso, endIso, maxDays = 400) {
  if (!startIso || !endIso || startIso > endIso) return [];
  const startMs = Date.parse(`${startIso}T12:00:00Z`);
  const endMs = Date.parse(`${endIso}T12:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return [];
  const totalDays = Math.floor((endMs - startMs) / 86400000) + 1;
  if (totalDays > maxDays) return null;
  const out = [];
  for (let i = 0; i < totalDays; i += 1) {
    out.push(new Date(startMs + i * 86400000).toISOString().slice(0, 10));
  }
  return out;
}

function applyCandidateRowsToLedger(ledger, candidateRows, {
  replaceOverlappingPeriods = true,
  allowConflictPreview = false,
  nowIso = new Date().toISOString()
} = {}) {
  const byEntityKey = new Map();
  ledger.entries.forEach((entry, idx) => {
    byEntityKey.set(entry.entity_key, idx);
  });

  let rowsAdded = 0;
  let rowsUpdated = 0;
  let rowsSkippedDuplicate = 0;
  let rowsSupersededOverlap = 0;
  const overlapWarnings = [];
  const overlapConflicts = [];
  const lifecycleCounts = {};
  const currenciesSeen = new Set();
  const unconvertedCurrencies = new Set();

  const incomingAggregatesByScope = new Map();
  const incomingDetailDatesByMarket = new Map();
  const incomingDetailsByMarket = new Map();

  for (const row of candidateRows) {
    if (row.granularity === 'period_aggregate' && row.period_start && row.period_end) {
      const scope = computeAggregateScopeKey(row);
      const list = incomingAggregatesByScope.get(scope) || [];
      list.push({ start: row.period_start, end: row.period_end, entity_key: row.entity_key, marketKey: `${row.provider}|${row.marketplace}` });
      incomingAggregatesByScope.set(scope, list);
    } else if (row.date) {
      const mKey = `${row.provider}|${row.marketplace}`;
      const dates = incomingDetailDatesByMarket.get(mKey) || new Set();
      dates.add(row.date);
      incomingDetailDatesByMarket.set(mKey, dates);
      const list = incomingDetailsByMarket.get(mKey) || [];
      list.push(row);
      incomingDetailsByMarket.set(mKey, list);
    }
  }

  // 1. Incoming aggregates vs existing details in same provider/marketplace
  for (const aggList of incomingAggregatesByScope.values()) {
    for (const agg of aggList) {
      for (const existing of ledger.entries) {
        if (existing.granularity === 'period_aggregate') continue;
        if (`${existing.provider}|${existing.marketplace}` !== agg.marketKey) continue;
        const d = existing.date || existing.period_end || existing.period_start;
        if (d && d >= agg.start && d <= agg.end) {
          overlapConflicts.push({
            type: 'AGGREGATE_VS_DETAIL_OVERLAP_BLOCKED',
            code: 'AGGREGATE_VS_DETAIL_OVERLAP_BLOCKED',
            severity: 'ERROR',
            scope: agg.marketKey,
            existing_detail_date: d,
            incoming_period: `${agg.start}..${agg.end}`,
            message: `Periodeaggregaat (${agg.start} t/m ${agg.end}) overlapt met al aanwezige dag-/transactiedetails (${d}); geblokkeerd om dubbeltelling te voorkomen.`
          });
        }
      }
    }
  }

  const supersededKeys = new Set();

  // 2. Incoming aggregates vs existing aggregates (only full containment or exact entity_key may replace!)
  if (incomingAggregatesByScope.size > 0) {
    for (const existing of ledger.entries) {
      if (existing.granularity !== 'period_aggregate' || !existing.period_start || !existing.period_end) continue;
      const scope = computeAggregateScopeKey(existing);
      const candidates = incomingAggregatesByScope.get(scope) || [];
      const conflictingOrCovering = candidates.find(
        c => c.entity_key !== existing.entity_key && datesOverlap(existing.period_start, existing.period_end, c.start, c.end)
      );
      if (!conflictingOrCovering) continue;

      const isFullContainment = conflictingOrCovering.start <= existing.period_start && conflictingOrCovering.end >= existing.period_end;
      if (isFullContainment && replaceOverlappingPeriods) {
        supersededKeys.add(existing.entity_key);
        overlapWarnings.push({
          type: 'FULL_PERIOD_AGGREGATE_SUPERSEDED',
          severity: 'INFO',
          scope,
          existing_period: `${existing.period_start}..${existing.period_end}`,
          incoming_period: `${conflictingOrCovering.start}..${conflictingOrCovering.end}`,
          action: 'SUPERSEDED_FULL_CONTAINMENT',
          message: `Bestaand aggregaat (${existing.period_start}..${existing.period_end}) wordt volledig gedekt door nieuw rapport (${conflictingOrCovering.start}..${conflictingOrCovering.end}) en netjes vervangen.`
        });
      } else {
        overlapConflicts.push({
          type: 'PARTIAL_PERIOD_OVERLAP_BLOCKED',
          code: 'PARTIAL_PERIOD_OVERLAP_BLOCKED',
          severity: 'ERROR',
          scope,
          existing_period: `${existing.period_start}..${existing.period_end}`,
          incoming_period: `${conflictingOrCovering.start}..${conflictingOrCovering.end}`,
          action: 'BLOCKED_PRESERVED_EXISTING',
          message: `Gedeeltelijke periode-overlap gedetecteerd (bestaand ${existing.period_start}..${existing.period_end} vs nieuw ${conflictingOrCovering.start}..${conflictingOrCovering.end}). Geblokkeerd om historisch dataverlies of dubbeltelling te voorkomen.`
        });
      }
    }
  }

  // 3. Incoming daily/transaction rows vs existing aggregates
  if (incomingDetailDatesByMarket.size > 0) {
    for (const existing of ledger.entries) {
      if (existing.granularity !== 'period_aggregate' || !existing.period_start || !existing.period_end) continue;
      if (supersededKeys.has(existing.entity_key)) continue;
      const mKey = `${existing.provider}|${existing.marketplace}`;
      const detailDates = incomingDetailDatesByMarket.get(mKey);
      if (!detailDates) continue;
      const intersectingDates = [...detailDates].filter(d => d >= existing.period_start && d <= existing.period_end);
      if (intersectingDates.length === 0) continue;

      const fullPeriodDays = enumerateIsoDatesBetween(existing.period_start, existing.period_end);
      const hasFullDailyCoverage = Array.isArray(fullPeriodDays)
        && fullPeriodDays.length > 0
        && fullPeriodDays.every(d => detailDates.has(d))
        && (incomingDetailsByMarket.get(mKey) || []).some(r => r.granularity === 'daily_item' || r.granularity === 'daily_rollup');

      if (hasFullDailyCoverage && replaceOverlappingPeriods) {
        supersededKeys.add(existing.entity_key);
        overlapWarnings.push({
          type: 'AGGREGATE_RECONCILED_BY_DAILY_DETAIL',
          severity: 'INFO',
          scope: mKey,
          existing_period: `${existing.period_start}..${existing.period_end}`,
          action: 'SUPERSEDED_BY_FULL_DAILY_DETAIL',
          message: `Periodeaggregaat (${existing.period_start}..${existing.period_end}) wordt vervangen door volledige dagdetails zonder dataverlies.`
        });
      } else {
        overlapConflicts.push({
          type: 'DETAIL_VS_AGGREGATE_OVERLAP_BLOCKED',
          code: 'DETAIL_VS_AGGREGATE_OVERLAP_BLOCKED',
          severity: 'ERROR',
          scope: mKey,
          existing_period: `${existing.period_start}..${existing.period_end}`,
          incoming_overlap_dates: intersectingDates.slice(0, 5),
          action: 'BLOCKED_PRESERVED_EXISTING',
          message: `Losse transactie- of deelrapportage (${intersectingDates[0]}) overlapt met bestaand periodeaggregaat (${existing.period_start}..${existing.period_end}). Exporteer volledige dagdetails of voorkom dubbeltelling.`
        });
      }
    }
  }

  if (overlapConflicts.length > 0 && !allowConflictPreview) {
    return {
      blocked: true,
      overlapConflicts,
      overlapWarnings: [...overlapConflicts, ...overlapWarnings],
      rowsAdded: 0,
      rowsUpdated: 0,
      rowsSkippedDuplicate: 0,
      rowsSupersededOverlap: 0,
      lifecycleCounts,
      currencies: [...currenciesSeen],
      unconvertedCurrencies: [...unconvertedCurrencies]
    };
  }

  if (supersededKeys.size > 0) {
    const surviving = ledger.entries.filter(e => !supersededKeys.has(e.entity_key));
    rowsSupersededOverlap = ledger.entries.length - surviving.length;
    ledger.entries = surviving;
    byEntityKey.clear();
    ledger.entries.forEach((entry, idx) => byEntityKey.set(entry.entity_key, idx));
  }

  // Upsert candidate rows by stable financial entity_key
  for (const row of candidateRows) {
    currenciesSeen.add(row.currency);
    if (row.commission_eur === null && row.currency !== 'EUR') {
      unconvertedCurrencies.add(row.currency);
    }
    lifecycleCounts[row.status] = (lifecycleCounts[row.status] || 0) + 1;

    if (overlapConflicts.length > 0) continue;

    const existingIdx = byEntityKey.get(row.entity_key);
    if (existingIdx !== undefined) {
      const existing = ledger.entries[existingIdx];
      if (existing.content_hash === row.content_hash) {
        rowsSkippedDuplicate += 1;
        continue;
      }
      ledger.entries[existingIdx] = {
        ...row,
        revision_count: (existing.revision_count || 1) + 1,
        previous_status: existing.status,
        previous_commission_eur: existing.commission_eur,
        updated_at: nowIso
      };
      rowsUpdated += 1;
      continue;
    }

    ledger.entries.push({
      ...row,
      revision_count: 1,
      imported_at: nowIso
    });
    byEntityKey.set(row.entity_key, ledger.entries.length - 1);
    rowsAdded += 1;
  }

  return {
    blocked: overlapConflicts.length > 0,
    overlapConflicts,
    overlapWarnings: [...overlapConflicts, ...overlapWarnings],
    rowsAdded,
    rowsUpdated,
    rowsSkippedDuplicate,
    rowsSupersededOverlap,
    lifecycleCounts,
    currencies: [...currenciesSeen],
    unconvertedCurrencies: [...unconvertedCurrencies]
  };
}

/**
 * Non-mutating dry-run preview before committing an Amazon Associates or eBay EPN CSV.
 */
export function previewPartnerCommissionCsv({
  provider,
  csvText,
  marketplace = null,
  currency = null,
  fxRatesToEur = null,
  replaceOverlappingPeriods = true,
  filename = null,
  ledgerPath = null,
  ledger: providedLedger = null
} = {}) {
  const baseLedger = providedLedger
    ? JSON.parse(JSON.stringify(providedLedger))
    : loadCommissionLedger(ledgerPath);

  const fileHash = sha256(csvText);
  const alreadyImportedFile = baseLedger.imports.some(imp => imp.file_sha256 === fileHash);
  const { sourceKind, candidateRows, periodMeta } = parseCandidateRowsForImport({
    provider,
    csvText,
    marketplace,
    currency,
    fxRatesToEur
  });

  const stats = applyCandidateRowsToLedger(baseLedger, candidateRows, {
    replaceOverlappingPeriods,
    nowIso: new Date().toISOString()
  });

  if (!stats.blocked && candidateRows.length > 0 && baseLedger.imports.length === 0) {
    baseLedger.imports.push({
      import_id: 'preview_simulation',
      provider: sourceKind,
      preview_only: true
    });
  }

  const simulatedSummary = summarizeCommissionLedger({ ledger: baseLedger });
  const warnings = [...stats.overlapWarnings];
  if (stats.unconvertedCurrencies.length > 0) {
    warnings.push({
      type: 'FX_RATE_REQUIRED',
      currencies: stats.unconvertedCurrencies,
      message: `Niet-EUR valuta gedetecteerd (${stats.unconvertedCurrencies.join(', ')}) zonder wisselkoers naar EUR.`
    });
  }
  if (stats.lifecycleCounts.ORDERED_UNSHIPPED > 0) {
    warnings.push({
      type: 'ORDERED_UNSHIPPED_EXCLUDED',
      count: stats.lifecycleCounts.ORDERED_UNSHIPPED,
      message: `${stats.lifecycleCounts.ORDERED_UNSHIPPED} bestelde maar nog niet verzonden regel(s) tellen niet als bevestigde verkoop.`
    });
  }

  return {
    status: stats.blocked ? 'PREVIEW_BLOCKED_PARTIAL_OVERLAP' : 'PREVIEW_READY',
    blocked: stats.blocked,
    provider: sourceKind,
    filename: filename ? path.basename(filename) : null,
    file_sha256: fileHash,
    already_imported_exact_file: alreadyImportedFile,
    period: periodMeta,
    rows_total: candidateRows.length,
    rows_new: stats.rowsAdded,
    rows_updated: stats.rowsUpdated,
    rows_skipped_duplicate: stats.rowsSkippedDuplicate,
    rows_superseded_overlap: stats.rowsSupersededOverlap,
    currencies: stats.currencies,
    unconverted_currencies: stats.unconvertedCurrencies,
    lifecycle_breakdown: stats.lifecycleCounts,
    overlap_conflicts: stats.overlapConflicts,
    warnings,
    sample_rows: candidateRows.slice(0, 10).map((r) => ({
      marketplace: r.marketplace,
      date: r.date,
      transaction_id: r.transaction_id || r.asin || null,
      status: r.status,
      ordered_items: r.ordered_items,
      shipped_items: r.shipped_items,
      confirmed_items: r.confirmed_items,
      returned_items: r.returned_items,
      currency: r.currency,
      original_commission: r.original_commission,
      commission_eur: r.commission_eur
    })),
    projected_overall: simulatedSummary.overall
  };
}

/**
 * Safely imports an Amazon Associates or eBay EPN report CSV into the ledger,
 * updating changed transactions by stable entity key, tracking returns/clawbacks,
 * refusing partial overlaps that would lose historical days or double-count details.
 */
export function importPartnerCommissionCsv({
  provider,
  csvText,
  marketplace = null,
  currency = null,
  fxRatesToEur = null,
  replaceOverlappingPeriods = true,
  filename = null,
  ledgerPath = null,
  persist = true
} = {}) {
  const targetPath = resolveLedgerPath(ledgerPath);
  const ledger = loadCommissionLedger(targetPath);
  const fileHash = sha256(csvText);
  const alreadyImportedFile = ledger.imports.some(imp => imp.file_sha256 === fileHash);

  const { sourceKind, candidateRows, periodMeta } = parseCandidateRowsForImport({
    provider,
    csvText,
    marketplace,
    currency,
    fxRatesToEur
  });

  const nowIso = new Date().toISOString();
  const stats = applyCandidateRowsToLedger(ledger, candidateRows, {
    replaceOverlappingPeriods,
    nowIso
  });

  if (stats.blocked) {
    const firstMsg = stats.overlapConflicts[0]?.message || 'Gedeeltelijke of tegenstrijdige periode-overlap geblokkeerd.';
    const err = new Error(firstMsg);
    err.code = stats.overlapConflicts[0]?.type || 'PARTIAL_PERIOD_OVERLAP_BLOCKED';
    err.conflicts = stats.overlapConflicts;
    throw err;
  }

  if (!alreadyImportedFile) {
    ledger.imports.push({
      import_id: `imp_${fileHash.slice(0, 12)}`,
      provider: sourceKind,
      marketplace: marketplace || null,
      filename: filename ? path.basename(filename) : null,
      file_sha256: fileHash,
      imported_at: nowIso,
      period_start: periodMeta.period_start || null,
      period_end: periodMeta.period_end || null,
      currencies: stats.currencies,
      rows_total: candidateRows.length,
      rows_added: stats.rowsAdded,
      rows_updated: stats.rowsUpdated,
      rows_skipped_duplicate: stats.rowsSkippedDuplicate,
      rows_superseded_overlap: stats.rowsSupersededOverlap
    });
  }
  ledger.schema_version = 'wave9c.1';
  ledger.updated_at = nowIso;

  if (persist) {
    saveCommissionLedger(ledger, targetPath);
  }

  const unchanged = stats.rowsAdded === 0 && stats.rowsUpdated === 0 && stats.rowsSupersededOverlap === 0;
  return {
    status: alreadyImportedFile && unchanged ? 'DUPLICATE_FILE_SKIPPED' : 'IMPORTED',
    provider: sourceKind,
    ledger_path: targetPath,
    rows_total: candidateRows.length,
    rows_added: stats.rowsAdded,
    rows_updated: stats.rowsUpdated,
    rows_skipped_duplicate: stats.rowsSkippedDuplicate,
    rows_superseded_overlap: stats.rowsSupersededOverlap,
    currencies: stats.currencies,
    unconverted_currencies: stats.unconvertedCurrencies,
    lifecycle_breakdown: stats.lifecycleCounts,
    overlap_warnings: stats.overlapWarnings,
    ledger_total_entries: ledger.entries.length
  };
}

function formatEurDisplay(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'Onbekend';
  const n = Number(value);
  const absFormatted = Math.abs(n).toFixed(2).replace('.', ',');
  return n < 0 ? `-€${absFormatted}` : `€${absFormatted}`;
}

/**
 * Summarizes confirmed partner sales, commissions and RPM by time window without
 * ever turning missing reports into €0, outbound clicks into sales, or unshipped orders into confirmed sales.
 */
export function summarizeCommissionLedger({
  ledgerPath = null,
  ledger: providedLedger = null,
  visitorsByWindow = {},
  now = new Date()
} = {}) {
  const ledger = providedLedger
    ? {
        ...providedLedger,
        imports: Array.isArray(providedLedger.imports) ? providedLedger.imports : [],
        entries: Array.isArray(providedLedger.entries) ? providedLedger.entries.map(hydrateLegacyEntry) : []
      }
    : loadCommissionLedger(resolveLedgerPath(ledgerPath));
  const entries = ledger.entries;
  const imports = ledger.imports;
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);

  const summarizeSubset = (subset, visitorCount = null) => {
    if (!imports.length || subset.length === 0) {
      return {
        data_status: imports.length === 0 ? 'UNKNOWN_NO_REPORT' : 'UNKNOWN_NO_ROWS_IN_WINDOW',
        currency_status: 'UNKNOWN',
        confirmed_sales: null,
        ordered_items: null,
        ordered_unshipped_items: null,
        pending_items: null,
        cancelled_or_returned_items: null,
        confirmed_commission_eur: null,
        pending_commission_eur: null,
        paid_commission_eur: null,
        negative_adjustments_eur: null,
        revenue_per_1000_visitors_eur: null,
        amazon_commission_eur: null,
        ebay_commission_eur: null,
        totals_by_currency: {},
        display_commission: 'Onbekend',
        display_sales: 'Onbekend',
        display_rpm: 'Onbekend'
      };
    }

    let orderedItems = 0;
    let orderedUnshippedItems = 0;
    let pendingItems = 0;
    let cancelledOrReturnedItems = 0;
    let confirmedSales = 0;
    let totalCommission = 0;
    let pendingCommission = 0;
    let paidCommission = 0;
    let negativeAdjustments = 0;
    let amazonCommission = 0;
    let ebayCommission = 0;
    let hasAmazon = false;
    let hasEbay = false;
    let hasUnconvertedNonEur = false;
    const totalsByCurrency = {};

    for (const row of subset) {
      const curr = String(row.currency || 'EUR').toUpperCase();
      const origComm = Number(row.original_commission ?? row.commission_eur ?? 0);
      const eurComm = row.commission_eur === null ? null : Number(row.commission_eur ?? 0);
      if (eurComm === null) hasUnconvertedNonEur = true;

      orderedItems += Number(row.ordered_items || 0);
      if (row.status === COMMISSION_LIFECYCLES.ORDERED_UNSHIPPED) {
        orderedUnshippedItems += Number(row.ordered_items || 0);
        continue;
      }
      if (row.status === COMMISSION_LIFECYCLES.PENDING) {
        pendingItems += Number(row.ordered_items || 0);
        if (eurComm !== null) pendingCommission += eurComm;
        totalsByCurrency[curr] = totalsByCurrency[curr] || { confirmed_commission: 0, pending_commission: 0 };
        totalsByCurrency[curr].pending_commission = Number((totalsByCurrency[curr].pending_commission + origComm).toFixed(2));
        continue;
      }

      if (row.status === COMMISSION_LIFECYCLES.CANCELLED || row.status === COMMISSION_LIFECYCLES.RETURNED) {
        cancelledOrReturnedItems += Number(row.returned_items || row.ordered_items || 0);
      } else {
        cancelledOrReturnedItems += Number(row.returned_items || 0);
      }

      confirmedSales += Number(row.confirmed_items || 0);

      totalsByCurrency[curr] = totalsByCurrency[curr] || { confirmed_commission: 0, pending_commission: 0 };
      totalsByCurrency[curr].confirmed_commission = Number((totalsByCurrency[curr].confirmed_commission + origComm).toFixed(2));

      if (eurComm === null) continue;
      if (eurComm < 0) negativeAdjustments += eurComm;
      totalCommission += eurComm;
      if (row.status === COMMISSION_LIFECYCLES.PAID) paidCommission += eurComm;
      if (row.provider === 'amazon') {
        hasAmazon = true;
        amazonCommission += eurComm;
      } else if (row.provider === 'ebay') {
        hasEbay = true;
        ebayCommission += eurComm;
      }
    }

    const currencyKeys = Object.keys(totalsByCurrency);
    const currencyStatus = hasUnconvertedNonEur
      ? (currencyKeys.length > 1 ? 'MIXED_CURRENCIES_FX_REQUIRED' : 'NON_EUR_FX_RATE_REQUIRED')
      : (currencyKeys.length > 1 ? 'CONVERTED_TO_EUR' : (currencyKeys[0] || 'EUR'));

    const roundedTotal = hasUnconvertedNonEur ? null : Number(totalCommission.toFixed(2));
    const rpm = roundedTotal !== null && Number.isFinite(visitorCount) && visitorCount > 0
      ? Number(((roundedTotal / visitorCount) * 1000).toFixed(2))
      : null;

    return {
      data_status: 'MEASURED_CONFIRMED_REPORT',
      currency_status: currencyStatus,
      confirmed_sales: confirmedSales,
      ordered_items: orderedItems,
      ordered_unshipped_items: orderedUnshippedItems,
      pending_items: pendingItems,
      cancelled_or_returned_items: cancelledOrReturnedItems,
      confirmed_commission_eur: roundedTotal,
      pending_commission_eur: hasUnconvertedNonEur ? null : Number(pendingCommission.toFixed(2)),
      paid_commission_eur: hasUnconvertedNonEur ? null : Number(paidCommission.toFixed(2)),
      negative_adjustments_eur: hasUnconvertedNonEur ? null : Number(negativeAdjustments.toFixed(2)),
      revenue_per_1000_visitors_eur: rpm,
      amazon_commission_eur: hasUnconvertedNonEur ? null : (hasAmazon ? Number(amazonCommission.toFixed(2)) : null),
      ebay_commission_eur: hasUnconvertedNonEur ? null : (hasEbay ? Number(ebayCommission.toFixed(2)) : null),
      totals_by_currency: totalsByCurrency,
      display_commission: hasUnconvertedNonEur
        ? `Gemengde valuta (${currencyKeys.join('/')}; FX vereist)`
        : formatEurDisplay(roundedTotal),
      display_sales: String(confirmedSales),
      display_rpm: rpm !== null ? formatEurDisplay(rpm) : 'Onbekend'
    };
  };

  const coverageMap = {};
  for (const row of entries) {
    const covKey = `${row.provider || 'unknown'}:${row.marketplace || 'unknown'}`;
    if (!coverageMap[covKey]) {
      coverageMap[covKey] = {
        provider: row.provider || 'unknown',
        marketplace: row.marketplace || 'unknown',
        earliest_date: null,
        latest_date: null,
        entry_count: 0,
        currencies: new Set(),
        lifecycle_counts: {}
      };
    }
    const cov = coverageMap[covKey];
    cov.entry_count += 1;
    cov.currencies.add(row.currency || 'EUR');
    cov.lifecycle_counts[row.status || 'CONFIRMED'] = (cov.lifecycle_counts[row.status || 'CONFIRMED'] || 0) + 1;
    const dStart = row.period_start || row.date;
    const dEnd = row.period_end || row.date;
    if (dStart && (!cov.earliest_date || dStart < cov.earliest_date)) cov.earliest_date = dStart;
    if (dEnd && (!cov.latest_date || dEnd > cov.latest_date)) cov.latest_date = dEnd;
  }
  const coverageByProviderMarketplace = {};
  for (const [k, v] of Object.entries(coverageMap)) {
    coverageByProviderMarketplace[k] = {
      ...v,
      currencies: [...v.currencies]
    };
  }

  const windows = {};
  const incompleteWindows = [];
  for (const [key, days] of Object.entries(WINDOW_DAYS)) {
    const cutoffMs = nowMs - days * 86400 * 1000;
    const upperMs = nowMs + 86400 * 1000;
    const subset = [];
    const spanningAggregates = [];

    for (const row of entries) {
      const isMultiDayAgg = row.granularity === 'period_aggregate'
        && row.period_start
        && row.period_end
        && row.period_start < row.period_end;

      if (isMultiDayAgg) {
        const startMs = Date.parse(`${row.period_start}T12:00:00Z`);
        const endMs = Date.parse(`${row.period_end}T12:00:00Z`);
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
        if (startMs >= cutoffMs && endMs <= upperMs) {
          subset.push(row);
        } else if (startMs < cutoffMs && endMs >= cutoffMs) {
          spanningAggregates.push(`${row.period_start}..${row.period_end}`);
        }
      } else {
        const refDate = row.date || row.period_end || row.period_start;
        if (!refDate) continue;
        const ms = Date.parse(`${refDate}T12:00:00Z`);
        if (Number.isFinite(ms) && ms >= cutoffMs && ms <= upperMs) {
          subset.push(row);
        }
      }
    }

    const baseSummary = summarizeSubset(subset, visitorsByWindow[key] ?? null);
    const uniqueSpanning = [...new Set(spanningAggregates)];
    if (uniqueSpanning.length > 0) {
      const hasExact = subset.length > 0;
      const windowStatus = hasExact ? 'INCOMPLETE_WITH_SPANNING_AGGREGATE' : 'UNKNOWN_SPANNING_AGGREGATE';
      incompleteWindows.push({
        window: key,
        reason: 'SPANNING_PERIOD_AGGREGATE',
        spanning_aggregate_periods: uniqueSpanning
      });
      windows[key] = {
        ...baseSummary,
        data_status: hasExact ? baseSummary.data_status : 'UNKNOWN_SPANNING_AGGREGATE',
        period_coverage_status: windowStatus,
        confirmed_sales: hasExact ? baseSummary.confirmed_sales : null,
        confirmed_commission_eur: hasExact ? baseSummary.confirmed_commission_eur : null,
        revenue_per_1000_visitors_eur: hasExact ? baseSummary.revenue_per_1000_visitors_eur : null,
        spanning_aggregate_periods: uniqueSpanning,
        display_sales: hasExact ? baseSummary.display_sales : 'Onbekend',
        display_commission: hasExact
          ? `${baseSummary.display_commission} (excl. overschrijdend periodeaggregaat)`
          : 'Onbekend (periodeaggregaat overschrijdt tijdvak)'
      };
    } else {
      windows[key] = {
        ...baseSummary,
        period_coverage_status: imports.length === 0 ? 'NO_REPORT' : (subset.length > 0 ? 'COMPLETE_WINDOW' : 'NO_ROWS_IN_WINDOW'),
        spanning_aggregate_periods: []
      };
    }
  }

  return {
    data_status: imports.length > 0 ? 'MEASURED_CONFIRMED_REPORT' : 'UNKNOWN_NO_REPORT',
    reports_imported: imports.length,
    total_deduped_entries: entries.length,
    last_import_at: ledger.updated_at || null,
    coverage_by_provider_marketplace: coverageByProviderMarketplace,
    incomplete_windows: incompleteWindows,
    imports: imports.slice(-10),
    windows,
    overall: summarizeSubset(entries, visitorsByWindow['90d'] ?? null)
  };
}
