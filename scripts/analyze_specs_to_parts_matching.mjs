#!/usr/bin/env node
/**
 * Wave 3 — Section 5: Specs -> Parts Matching & Affiliate Corroboration Analysis
 *
 * Uses verified model technical specs (bore_mm, spark_plug, chain_pitch, chain_gauge_mm,
 * battery_system, series_code) as supporting corroboration signals across the 18,480-part
 * catalog, sharded model fitments, Amazon NEEDS_EVIDENCE caches, and eBay NEEDS_EVIDENCE queue.
 *
 * Strictly preserves all active Amazon (3,464) and eBay (7,894) offers and NEVER relaxes
 * Two-Gate verification: listings lacking direct MPN or STIHL-corroborated GTIN stay NEEDS_EVIDENCE.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const readJson = (rel, fb = null) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  } catch {
    return fb;
  }
};

function main() {
  const reg = readJson('data/verified_technical_specifications_registry.json', { models: {} });
  const pc = readJson('data/parts_catalog.json', { parts: [] });
  const fit = readJson('data/model_part_fitments.json', { shard_files: [] });
  const amz = readJson('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const eb = readJson('data/affiliate/ebay_offers.json', { offers: [] });
  const ebNe = readJson('output/phase108/batches/ebay_ne_146_render.json', { parts: [] });
  const act110 = readJson('output/phase110_amazon/PHASE110_ACTIVATION.json', {});

  const slugToSpecs = new Map();
  for (const [slug, m] of Object.entries(reg.models || {})) {
    const f = { series_code: m.series_code || null };
    for (const [k, v] of Object.entries(m.fields || {})) f[k] = v.value;
    if (Array.isArray(m.revisions)) {
      for (const r of m.revisions) {
        for (const [k, v] of Object.entries(r.fields || {})) {
          if (f[k] == null) f[k] = v;
        }
      }
    }
    slugToSpecs.set(slug, f);
  }

  const partToSlugs = new Map();
  for (const shardRel of (fit.shard_files || [])) {
    const p = path.join(ROOT, 'data', shardRel);
    if (!fs.existsSync(p)) continue;
    const txt = zlib.gunzipSync(fs.readFileSync(p)).toString('utf8');
    for (const line of txt.split('\n')) {
      if (!line.trim()) continue;
      const obj = JSON.parse(line);
      const pn = obj.part_number;
      const ms = (obj.canonical_model_id || '').replace(/_/g, '-');
      if (!pn || !ms) continue;
      if (!partToSlugs.has(pn)) partToSlugs.set(pn, new Set());
      partToSlugs.get(pn).add(ms);
    }
  }

  const amzActiveList = (amz.offers || []).filter(o => o.status === 'ACTIVE');
  const ebActiveList = (eb.offers || []).filter(o => o.status === 'ACTIVE');
  const amzActive = new Set(amzActiveList.map(o => o.part_number));
  const ebActive = new Set(ebActiveList.map(o => o.part_number));
  const combinedActive = new Set([...amzActive, ...ebActive]);
  const parts = Array.isArray(pc) ? pc : (pc.parts || Object.values(pc));

  let fitMappedParts = 0;
  let zeroLinkTotal = 0;
  let zeroLinkWithSpecs = 0;
  let cylZeroWithBore = 0;
  let plugZeroWithSpark = 0;
  let chainZeroWithCut = 0;
  let batZeroWithBat = 0;
  let seriesZero = 0;

  const sampleCorroborated = [];
  for (const p of parts) {
    const pn = p.part_number;
    const hasBuy = combinedActive.has(pn);
    if (!hasBuy) zeroLinkTotal++;
    const slugs = partToSlugs.get(pn);
    if (!slugs || !slugs.size) continue;
    fitMappedParts++;
    if (hasBuy) continue;

    let hasAny = false;
    let boreMm = null;
    let sparkPlug = null;
    let chainPitch = null;
    let chainGauge = null;
    let batterySys = null;
    let seriesCode = null;
    for (const s of slugs) {
      const sp = slugToSpecs.get(s);
      if (!sp) continue;
      hasAny = true;
      if (sp.bore_mm != null && boreMm == null) boreMm = sp.bore_mm;
      if (sp.spark_plug && !sparkPlug) sparkPlug = sp.spark_plug;
      if (sp.chain_pitch && !chainPitch) chainPitch = sp.chain_pitch;
      if (sp.chain_gauge_mm != null && chainGauge == null) chainGauge = sp.chain_gauge_mm;
      if (sp.battery_system && !batterySys) batterySys = sp.battery_system;
      if (sp.series_code && !seriesCode) seriesCode = sp.series_code;
    }
    if (!hasAny) continue;
    zeroLinkWithSpecs++;
    if (seriesCode) seriesZero++;

    const name = (p.part_name || '').toLowerCase();
    let matchedSignal = null;
    if (boreMm != null && /\b(?:cylinder|cilinder|piston|zuiger|ring|zuigerveer|gasket)\b/.test(name)) {
      cylZeroWithBore++;
      matchedSignal = `bore_mm=${boreMm}`;
    } else if (sparkPlug && /\b(?:spark\s*plug|bougie|z[uü]ndkerze)\b/.test(name)) {
      plugZeroWithSpark++;
      matchedSignal = `spark_plug=${sparkPlug}`;
    } else if ((chainPitch || chainGauge != null) && /\b(?:chain|ketting|guide\s*bar|zaagblad|sprocket|kettingwiel)\b/.test(name)) {
      chainZeroWithCut++;
      matchedSignal = `cutting=${chainPitch || ''}/${chainGauge || ''}mm`;
    } else if (batterySys && /\b(?:battery|accu|charger|lader)\b/.test(name)) {
      batZeroWithBat++;
      matchedSignal = `battery_system=${batterySys}`;
    }
    if (matchedSignal && sampleCorroborated.length < 20) {
      sampleCorroborated.push({
        part_number: pn,
        part_name: p.part_name,
        series_code: seriesCode,
        models: [...slugs].slice(0, 4),
        supporting_spec: matchedSignal
      });
    }
  }

  // Check offline Amazon product_checks_amazon_*.json for any listing text matching verified model specs
  const checksNl = readJson('output/phase110_amazon/product_checks_amazon_nl.json', {});
  const checksDe = readJson('output/phase110_amazon/product_checks_amazon_de.json', {});
  let amazonListedSpecSignals = 0;
  for (const ch of [...Object.values(checksNl), ...Object.values(checksDe)]) {
    if (!ch || !ch.listed) continue;
    const txt = `${ch.title || ''} ${(ch.bullets || []).join(' ')} ${ch.techSpecs || ''}`;
    if (/\b(?:BPMR7A|CMR6H|WSR6F|3\/8"?\s*P|1[.,]3\s*mm|1[.,]6\s*mm|0[.,]325|\d{2}(?:[.,]\d)?\s*mm)\b/i.test(txt)) {
      amazonListedSpecSignals++;
    }
  }

  let ebNeWithSpecs = 0;
  for (const item of (ebNe.parts || [])) {
    const slugs = (item.models || []).map(m => m.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    if (slugs.some(s => slugToSpecs.has(s))) ebNeWithSpecs++;
  }

  const report = {
    generated_at: new Date().toISOString(),
    baseline_preserved: {
      amazon_offers_total: (amz.offers || []).length,
      amazon_active_total: amzActiveList.length,
      amazon_active_nl: amzActiveList.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length,
      amazon_active_de: amzActiveList.filter(o => o.marketplace === 'amazon.de').length,
      ebay_active_total: ebActiveList.length,
      ebay_active_nl: ebActiveList.filter(o => o.marketplace === 'EBAY_NL').length,
      ebay_active_de: ebActiveList.filter(o => o.marketplace === 'EBAY_DE').length,
      combined_unique_buyable_parts: combinedActive.size,
      ebay_credentials_available_locally: Boolean(process.env.EBAY_CLIENT_ID),
      new_first_buy_links_claimed: 0
    },
    specs_corroboration: {
      registry_models_total: Object.keys(reg.models || {}).length,
      catalog_parts_total: parts.length,
      fit_mapped_parts: fitMappedParts,
      zero_link_parts_total: zeroLinkTotal,
      zero_link_corroborated_by_model_specs: zeroLinkWithSpecs,
      series_code_zero_link_corroborated: seriesZero,
      cylinder_piston_zero_link_with_bore_mm: cylZeroWithBore,
      spark_plug_zero_link_with_plug_spec: plugZeroWithSpark,
      chain_bar_sprocket_zero_link_with_cut_spec: chainZeroWithCut,
      battery_charger_zero_link_with_battery_system: batZeroWithBat,
      amazon_cached_checks_with_spec_tokens: amazonListedSpecSignals,
      amazon_remaining_needs_evidence_slots: act110.remaining_needs_evidence_slots ?? 382,
      ebay_ne_146_total: (ebNe.parts || []).length,
      ebay_ne_146_matching_spec_models: ebNeWithSpecs,
      strict_two_gate_policy: 'UNVERIFIED_MISSING_MPN_OR_GTIN_REMAINS_NEEDS_EVIDENCE'
    },
    sample_corroborated_zero_link_parts: sampleCorroborated
  };

  fs.writeFileSync(path.join(ROOT, 'output', 'wave3_specs_parts_matching_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ baseline_preserved: report.baseline_preserved, specs_corroboration: report.specs_corroboration }, null, 2));
}

main();
