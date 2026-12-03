/**
 * src/affiliate/AffiliateCoverage.js
 *
 * Pure berekeningen voor commerciële dekking per model. Geen IO en geen
 * activatie: de invoer is de al vastgestelde actieve set, zodat de uitkomst
 * exact hetzelfde beeld geeft als de site en de Database Monitor.
 */

function normalizeKey(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

/**
 * @param {object} input
 * @param {string} input.model
 * @param {string[]} input.parts              onderdelen die bij dit model passen
 * @param {Iterable<string>} input.amazonParts onderdelen met een actieve Amazon-link
 * @param {Iterable<string>} input.ebayParts   onderdelen met een actieve eBay-link
 */
export function describeModelCoverage({ model, parts = [], amazonParts = [], ebayParts = [] }) {
  const amazon = new Set([...amazonParts].map(normalizeKey).filter(Boolean));
  const ebay = new Set([...ebayParts].map(normalizeKey).filter(Boolean));
  const uniqueParts = [...new Set(parts.map(normalizeKey).filter(Boolean))];

  let withAmazon = 0;
  let withEbay = 0;
  let withBoth = 0;
  let without = 0;
  const workQueue = [];

  for (const part of uniqueParts) {
    const hasAmazon = amazon.has(part);
    const hasEbay = ebay.has(part);
    if (hasAmazon) withAmazon += 1;
    if (hasEbay) withEbay += 1;
    if (hasAmazon && hasEbay) withBoth += 1;
    if (!hasAmazon && !hasEbay) {
      without += 1;
      if (workQueue.length < 50) workQueue.push(part);
    }
  }

  const total = uniqueParts.length;
  const withAny = total - without;
  return {
    model,
    parts_total: total,
    parts_with_amazon: withAmazon,
    parts_with_ebay: withEbay,
    parts_with_both: withBoth,
    parts_without_buy_option: without,
    parts_with_any_buy_option: withAny,
    coverage_percent: total > 0 ? Number(((withAny / total) * 100).toFixed(1)) : null,
    coverage_ratio: total > 0 ? withAny / total : null,
    // Eén koopbaar onderdeel betekent geen volledige dekking; dat blijft zichtbaar.
    fully_covered: total > 0 ? without === 0 : null,
    work_queue_sample: workQueue
  };
}

export function summarizeCoverage(entries = []) {
  const models = entries.filter((entry) => Number.isFinite(entry.parts_total) && entry.parts_total > 0);
  const totals = models.reduce((acc, entry) => ({
    models: acc.models + 1,
    parts_total: acc.parts_total + entry.parts_total,
    parts_with_any_buy_option: acc.parts_with_any_buy_option + entry.parts_with_any_buy_option,
    parts_without_buy_option: acc.parts_without_buy_option + entry.parts_without_buy_option,
    parts_with_amazon: acc.parts_with_amazon + entry.parts_with_amazon,
    parts_with_ebay: acc.parts_with_ebay + entry.parts_with_ebay,
    parts_with_both: acc.parts_with_both + entry.parts_with_both,
    fully_covered_models: acc.fully_covered_models + (entry.fully_covered ? 1 : 0)
  }), {
    models: 0,
    parts_total: 0,
    parts_with_any_buy_option: 0,
    parts_without_buy_option: 0,
    parts_with_amazon: 0,
    parts_with_ebay: 0,
    parts_with_both: 0,
    fully_covered_models: 0
  });
  return {
    ...totals,
    coverage_percent: totals.parts_total > 0
      ? Number(((totals.parts_with_any_buy_option / totals.parts_total) * 100).toFixed(1))
      : null
  };
}
