/**
 * src/analytics/AmazonAssociatesReport.js
 * Phase 105 — officiële marketplace-cijfers (Amazon Associates)
 *
 * Bron van waarheid voor verkochte eenheden en commissie is uitsluitend de
 * officiële Amazon Associates-rapportage. Deze module leest zo'n export
 * (CSV) en rekent de commerciële verhoudingen uit. Er wordt niets geschat:
 * ontbreekt een kolom of een noemer, dan is het antwoord een expliciete
 * status en geen 0 of een verzonnen percentage.
 *
 * Regels:
 * - Geen netwerk, geen opslag, geen credentials.
 * - Kolomnamen worden expliciet herkend; een onbekende kolom wordt gemeld
 *   in plaats van stilzwijgend genegeerd.
 * - De marketplace wordt uit de tracking-ID afgeleid; een onbekende tag
 *   belandt in een aparte `unmapped`-groep en wordt niet aan een marketplace
 *   toegeschreven.
 */

export const DEFAULT_MARKETPLACE_TAGS = Object.freeze({
  'amazon.nl': 'srihldecoder2-21',
  'amazon.de': 'srihldecode00-21'
});

export const ASSOCIATES_COLUMN_ALIASES = Object.freeze({
  date: ['date', 'datum'],
  tracking_id: ['tracking id', 'tracking-id', 'tracking_id', 'tag', 'tracking id (tag)'],
  clicks: ['clicks', 'klikken'],
  ordered: ['ordered items', 'ordered', 'besteld', 'bestelde artikelen', 'bestelde producten'],
  shipped: ['shipped items', 'shipped', 'verzonden', 'verzonden artikelen', 'verzonden producten'],
  commission: ['commission', 'commissie', 'total earnings', 'total commission', 'earnings', 'opbrengst']
});

const REQUIRED_COLUMNS = ['clicks', 'ordered', 'shipped', 'commission'];

export function normalizeAssociatesHeader(header) {
  return String(header || '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectDelimiter(line) {
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (const char of String(line || '')) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char === ',') commas += 1;
    else if (!inQuotes && char === ';') semicolons += 1;
  }
  return semicolons > commas ? ';' : ',';
}

function splitCsvLine(line, delimiter) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (inQuotes) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}

/**
 * Getallen uit een marketplace-export. Zowel "3,54" (komma-decimaal) als
 * "3.54" en "1.913" (punt-duizendtallen) komen voor. Bij één scheidingsteken
 * beslist het aantal decimalen: twee decimalen is een decimaal getal, drie is
 * een duizendtal-groep. Bij beide tekens is het laatste scheidingsteken de
 * decimaal.
 */
export function parseMarketplaceNumber(raw) {
  const text = String(raw ?? '')
    .replace(/[€$\s]/g, '')
    .replace(/[^\d.,-]/g, '');
  if (!text || !/\d/.test(text)) return null;
  const negative = text.startsWith('-');
  const body = text.replace(/^-/, '');
  const lastComma = body.lastIndexOf(',');
  const lastDot = body.lastIndexOf('.');
  let normalized;
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) normalized = body.replace(/\./g, '').replace(',', '.');
    else normalized = body.replace(/,/g, '');
  } else if (lastComma !== -1 || lastDot !== -1) {
    const index = lastComma !== -1 ? lastComma : lastDot;
    const decimals = body.length - index - 1;
    const separator = lastComma !== -1 ? ',' : '.';
    normalized = decimals === 3 ? body.split(separator).join('') : body.replace(separator, '.');
  } else {
    normalized = body;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/**
 * Leest een Amazon Associates-export. De kopregel bepaalt de mapping; een
 * ontbrekende verplichte kolom is een expliciete fout, geen lege meting.
 */
export function parseAssociatesCsv(text) {
  const source = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!source) return { status: 'EMPTY', columns: {}, missing: REQUIRED_COLUMNS, rows: [], ignored_headers: [] };

  const lines = source.split('\n').filter((line) => line.trim());
  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter);
  const normalized = headers.map(normalizeAssociatesHeader);
  const columns = {};
  const recognized = new Set();

  for (const [key, aliases] of Object.entries(ASSOCIATES_COLUMN_ALIASES)) {
    const index = normalized.findIndex((header) => aliases.includes(header));
    if (index !== -1) {
      columns[key] = headers[index];
      columns[`${key}_index`] = index;
      recognized.add(headers[index]);
    }
  }

  const missing = REQUIRED_COLUMNS.filter((key) => !columns[key]);
  const ignoredHeaders = headers.filter((header) => header && !recognized.has(header));
  if (missing.length > 0) {
    return { status: 'MISSING_COLUMNS', columns, missing, rows: [], ignored_headers: ignoredHeaders, delimiter };
  }

  const extraColIndex = (patterns) => normalized.findIndex((header) => patterns.some((rx) => rx.test(header)));
  const colAsin = extraColIndex([/^asin$/]);
  const colTitle = extraColIndex([/^naam$/, /^artikelnaam$/, /^title$/, /^product\s*name$/, /^item\s*name$/]);
  const colReturned = extraColIndex([/^retouren$/, /^returned/, /^zurueckgesendet$/, /^ruecksendungen$/]);
  const colRevenue = extraColIndex([/^omzet$/, /^revenue$/, /^einnahmen$/, /^verzonden\s*omzet$/, /^shipped\s*revenue$/]);
  const colCurrency = extraColIndex([/^valuta$/, /^currency$/, /^waehrung$/]);
  const colPeriodStart = extraColIndex([/^start\s*date$/, /^begin\s*datum$/, /^periode\s*start$/, /^from\s*date$/]);
  const colPeriodEnd = extraColIndex([/^end\s*date$/, /^eind\s*datum$/, /^periode\s*eind$/, /^to\s*date$/]);

  const rows = [];
  const skipped = [];
  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const fields = splitCsvLine(lines[lineIndex], delimiter);
    if (fields.every((field) => !field)) continue;
    const clicks = parseMarketplaceNumber(fields[columns.clicks_index]);
    const ordered = parseMarketplaceNumber(fields[columns.ordered_index]);
    const shipped = parseMarketplaceNumber(fields[columns.shipped_index]);
    const commission = parseMarketplaceNumber(fields[columns.commission_index]);
    if ([clicks, ordered, shipped, commission].some((value) => value === null)) {
      skipped.push({ line: lineIndex + 1, reason: 'UNPARSEABLE_NUMBER' });
      continue;
    }
    const returned = colReturned >= 0 ? (parseMarketplaceNumber(fields[colReturned]) ?? 0) : 0;
    const revenue = colRevenue >= 0 ? (parseMarketplaceNumber(fields[colRevenue]) ?? 0) : 0;
    const rawCurrency = colCurrency >= 0 ? String(fields[colCurrency] || '').trim().toUpperCase() : '';
    rows.push({
      date: columns.date_index != null ? fields[columns.date_index] || null : null,
      period_start: colPeriodStart >= 0 ? fields[colPeriodStart] || null : null,
      period_end: colPeriodEnd >= 0 ? fields[colPeriodEnd] || null : null,
      tracking_id: columns.tracking_id_index != null ? fields[columns.tracking_id_index] || null : null,
      asin: colAsin >= 0 ? String(fields[colAsin] || '').trim() || null : null,
      title: colTitle >= 0 ? String(fields[colTitle] || '').trim() || null : null,
      clicks,
      ordered,
      shipped,
      returned,
      revenue,
      commission,
      currency: /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : null
    });
  }

  return {
    status: rows.length > 0 ? 'PARSED' : 'NO_DATA_ROWS',
    columns,
    missing: [],
    rows,
    skipped,
    ignored_headers: ignoredHeaders,
    delimiter
  };
}

export function marketplaceForTrackingId(trackingId, tags = DEFAULT_MARKETPLACE_TAGS) {
  const value = String(trackingId || '').trim();
  if (!value) return null;
  for (const [marketplace, tag] of Object.entries(tags)) {
    if (value === tag) return marketplace;
  }
  return null;
}

function round(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Berekent de commerciële verhoudingen uit uitsluitend gemeten tellers.
 * Zonder noemer is er geen ratio: `value: null` met een expliciete status.
 */
export function computeConversionMetrics({ clicks = null, ordered = null, shipped = null, commission = null } = {}) {
  const measured = [clicks, ordered, shipped, commission].every((value) => Number.isFinite(value));
  if (!measured) {
    return {
      status: 'NOT_COMPUTABLE',
      reason: 'MISSING_MEASURED_TOTALS',
      ordered_conversion_percent: null,
      shipped_conversion_percent: null,
      commission_per_click: null,
      commission_per_ordered_item: null,
      commission_per_shipped_item: null
    };
  }
  const safeRatio = (numerator, denominator, decimals) =>
    denominator > 0 ? round(numerator / denominator, decimals) : null;

  return {
    status: clicks > 0 ? 'MEASURED' : 'NOT_COMPUTABLE',
    reason: clicks > 0 ? null : 'ZERO_REGISTERED_CLICKS',
    ordered_conversion_percent: clicks > 0 ? round((ordered / clicks) * 100, 4) : null,
    shipped_conversion_percent: clicks > 0 ? round((shipped / clicks) * 100, 4) : null,
    commission_per_click: safeRatio(commission, clicks, 6),
    commission_per_ordered_item: safeRatio(commission, ordered, 2),
    commission_per_shipped_item: safeRatio(commission, shipped, 2)
  };
}

/**
 * Vat geparseerde rijen samen per tracking-ID en per marketplace.
 * Onbekende tags worden apart gehouden (`unmapped_tracking_ids`) en nergens
 * aan een marketplace toegeschreven.
 */
export function summarizeAssociatesReport(rows = [], { marketplaceTags = DEFAULT_MARKETPLACE_TAGS } = {}) {
  const valid = (Array.isArray(rows) ? rows : []).filter((row) =>
    row && ['clicks', 'ordered', 'shipped', 'commission'].every((key) => Number.isFinite(row[key]))
  );
  if (valid.length === 0) {
    return {
      data_status: 'NO_DATA_ROWS',
      period: null,
      totals: { clicks: null, ordered: null, shipped: null, commission: null },
      conversion: computeConversionMetrics({}),
      by_marketplace: [],
      unmapped_tracking_ids: []
    };
  }

  const totals = { clicks: 0, ordered: 0, shipped: 0, commission: 0 };
  const byTag = new Map();
  const dates = [];

  for (const row of valid) {
    totals.clicks += row.clicks;
    totals.ordered += row.ordered;
    totals.shipped += row.shipped;
    totals.commission += row.commission;
    if (row.date && /^\d{4}-\d{2}-\d{2}$/.test(row.date)) dates.push(row.date);
    const tag = row.tracking_id || 'UNKNOWN';
    if (!byTag.has(tag)) byTag.set(tag, { tracking_id: tag, clicks: 0, ordered: 0, shipped: 0, commission: 0 });
    const entry = byTag.get(tag);
    entry.clicks += row.clicks;
    entry.ordered += row.ordered;
    entry.shipped += row.shipped;
    entry.commission += row.commission;
  }

  const byMarketplace = new Map();
  const unmapped = [];
  for (const entry of byTag.values()) {
    const marketplace = marketplaceForTrackingId(entry.tracking_id, marketplaceTags);
    if (!marketplace) {
      unmapped.push(entry.tracking_id);
      continue;
    }
    const current = byMarketplace.get(marketplace) || { marketplace, clicks: 0, ordered: 0, shipped: 0, commission: 0 };
    current.clicks += entry.clicks;
    current.ordered += entry.ordered;
    current.shipped += entry.shipped;
    current.commission += entry.commission;
    byMarketplace.set(marketplace, current);
  }

  const sortedDates = dates.sort();
  return {
    data_status: 'MEASURED_OFFICIAL_MARKETPLACE_REPORT',
    period: sortedDates.length > 0 ? { start: sortedDates[0], end: sortedDates[sortedDates.length - 1] } : null,
    totals: {
      clicks: totals.clicks,
      ordered: totals.ordered,
      shipped: totals.shipped,
      commission: round(totals.commission, 2)
    },
    conversion: computeConversionMetrics(totals),
    by_marketplace: Array.from(byMarketplace.values())
      .map((entry) => ({
        ...entry,
        commission: round(entry.commission, 2),
        conversion: computeConversionMetrics(entry)
      }))
      .sort((a, b) => String(a.marketplace).localeCompare(String(b.marketplace))),
    unmapped_tracking_ids: unmapped.sort()
  };
}
