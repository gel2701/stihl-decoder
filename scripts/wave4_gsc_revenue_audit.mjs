#!/usr/bin/env node
/**
 * scripts/wave4_gsc_revenue_audit.mjs
 *
 * Wave 4 Section 6 & 7: Cross-references GSC query impressions/clicks against
 * technical spec completeness, parts catalog volume, and Amazon/eBay buy links.
 * Strictly read-only audit producing output/wave4_gsc_opportunity_report.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const readJson = (rel, fb = {}) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return fb; }
};

function main() {
  const gsc = readJson('data/gsc/gsc_export_2026-11-02_2026-11-29.json', { rows: [] });
  const db = readJson('data/stihl_database.json', { models: [] });
  const reg = readJson('data/verified_technical_specifications_registry.json', { models: {} });
  const backlog = readJson('data/verified_specs_backlog.json', { completeness_summary: {} });
  const partsRaw = readJson('data/parts_catalog.json', { parts: [] });
  const amzReg = readJson('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const ebayStore = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));

  const norm = (p) => PartNormalizer.normalizePartNumber(p);
  const amzActive = (amzReg.offers || []).filter((o) => o.status === 'ACTIVE');
  const ebayActive = (ebayStore.offers || []).filter((o) => o.status === 'ACTIVE');
  const amzParts = new Set(amzActive.map((o) => norm(o.part_number)).filter(Boolean));
  const ebayParts = new Set(ebayActive.map((o) => norm(o.part_number)).filter(Boolean));
  const combinedParts = new Set([...amzParts, ...ebayParts]);

  const gscRows = Array.isArray(gsc.rows) ? gsc.rows : [];
  const gscPartOpportunities = [];
  const gscModelOpportunities = [];

  for (const row of gscRows) {
    const [query, clicks = 0, impressions = 0, position = 0] = row;
    const digits = String(query || '').replace(/[^0-9]/g, '');
    if (digits.length === 11) {
      const pn = norm(digits);
      const hasAmz = amzParts.has(pn);
      const hasEbay = ebayParts.has(pn);
      const catEntry = (partsRaw.parts || []).find((p) => norm(p.part_number) === pn);
      gscPartOpportunities.push({
        query,
        part_number: pn,
        part_name: catEntry?.part_name || null,
        clicks,
        impressions,
        position: Number(position.toFixed(1)),
        in_catalog: Boolean(catEntry),
        has_amazon_active: hasAmz,
        has_ebay_active: hasEbay,
        has_any_buy_link: hasAmz || hasEbay
      });
    } else if (/ms|fs|bg|br|hs|ht|bt|fr|fc|0\d{2}/i.test(query)) {
      const mMatch = query.match(/\b((?:ms|msa|mse|fs|fsa|fse|bg|bga|bge|br|hs|hsa|hse|hl|ht|bt|fr|fc|ts|km|sp|sg|sr)\s*\d{2,3}[a-z]*|0\d{2})\b/i);
      if (mMatch) {
        const key = mMatch[1].toLowerCase().replace(/\s+/g, '-');
        const dbM = (db.models || []).find((m) => m.slug === key || m.model_name.toLowerCase().replace(/\s+/g, '-') === key);
        const regM = dbM ? reg.models?.[dbM.slug] : null;
        const naM = dbM ? (backlog.not_applicable_models || []).find((n) => n.slug === dbM.slug) : null;
        gscModelOpportunities.push({
          query,
          matched_slug: dbM?.slug || null,
          model_name: dbM?.model_name || mMatch[1].toUpperCase(),
          clicks,
          impressions,
          position: Number(position.toFixed(1)),
          completeness_status: naM ? 'NOT_APPLICABLE' : (regM?.completeness_status || (dbM ? 'NEEDS_EVIDENCE' : 'UNMATCHED')),
          completeness_pct: naM ? 100 : (regM?.completeness_pct ?? 0)
        });
      }
    }
  }

  const report = {
    schema_version: 'wave4-gsc-revenue-v1',
    generated_at: new Date().toISOString(),
    gsc_period: `${gsc.start_date}..${gsc.end_date}`,
    affiliate_totals: {
      amazon_active_offers: amzActive.length,
      amazon_nl_active: amzActive.filter((o) => (o.marketplace || 'amazon.nl') === 'amazon.nl').length,
      amazon_de_active: amzActive.filter((o) => o.marketplace === 'amazon.de').length,
      amazon_unique_parts: amzParts.size,
      ebay_active_offers: ebayActive.length,
      ebay_nl_active: ebayActive.filter((o) => (o.site_domain || o.marketplace) === 'ebay.nl').length,
      ebay_de_active: ebayActive.filter((o) => (o.site_domain || o.marketplace) === 'ebay.de').length,
      ebay_unique_parts: ebayParts.size,
      combined_unique_buyable_parts: combinedParts.size
    },
    technical_completeness_summary: backlog.completeness_summary || reg.completeness_summary,
    gsc_parts_summary: {
      total_part_queries: gscPartOpportunities.length,
      with_any_buy_link: gscPartOpportunities.filter((x) => x.has_any_buy_link).length,
      without_any_buy_link: gscPartOpportunities.filter((x) => !x.has_any_buy_link).length
    },
    gsc_models_summary: {
      total_model_queries: gscModelOpportunities.length,
      complete_specs_models: gscModelOpportunities.filter((x) => x.completeness_status === 'COMPLETE_CORE_SPECS').length,
      partial_or_unresolved_models: gscModelOpportunities.filter((x) => !['COMPLETE_CORE_SPECS', 'NOT_APPLICABLE', 'UNMATCHED'].includes(x.completeness_status)).length
    },
    top_missing_buy_link_gsc_parts: gscPartOpportunities
      .filter((x) => !x.has_any_buy_link)
      .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
      .slice(0, 30),
    top_partial_or_unresolved_gsc_models: gscModelOpportunities
      .filter((x) => !['COMPLETE_CORE_SPECS', 'NOT_APPLICABLE', 'UNMATCHED'].includes(x.completeness_status))
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 30)
  };

  fs.mkdirSync(path.join(ROOT, 'output'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'output', 'wave4_gsc_opportunity_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    affiliate_totals: report.affiliate_totals,
    gsc_parts_summary: report.gsc_parts_summary,
    gsc_models_summary: report.gsc_models_summary,
    top_missing_gsc_parts: report.top_missing_buy_link_gsc_parts.slice(0, 5),
    top_missing_gsc_models: report.top_partial_or_unresolved_gsc_models.slice(0, 5)
  }, null, 2));
}

main();
