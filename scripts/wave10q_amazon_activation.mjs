import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildObservationIndex, recoverCandidateEvidence } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { isGermanDeliveryFactFresh } from '../src/affiliate/VerifiedOfferRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readJson(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

async function main() {
  const outDir = path.join(ROOT, 'output', 'wave10q');
  fs.mkdirSync(outDir, { recursive: true });

  const db = readJson('data/stihl_database.json') || { parts: [] };
  const partsMap = new Map((db.parts || []).map((p) => [p.part_number, p]));
  const reg = readJson('data/affiliate/verified_amazon_registry.json') || { offers: [] };
  const wave10mPack = readJson('output/wave10m/wave10m_amazon_evidence_pack.json') || { parts: [] };
  const queues = readJson('output/dual-market/COMMERCIAL_SEARCH_QUEUES.json') || { queues: {} };

  let liveBuyable = null;
  try {
    const res = await fetch('https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json');
    if (res.ok) liveBuyable = await res.json();
  } catch {}
  const mktMap = liveBuyable?.marketplace_by_part || {};

  const index = buildObservationIndex();

  // Priority 0: 3 VERIFIED records
  const verifiedRecords = (reg.offers || []).filter((o) => o.status === 'VERIFIED').map((v) => {
    const activeSame = (reg.offers || []).filter((o) => o.part_number === v.part_number && o.status === 'ACTIVE').map((a) => `${a.asin}@${a.marketplace}`);
    const gate = TwoGateVerifier.verifyOffer(v);
    const freshDe = isGermanDeliveryFactFresh(v);
    return {
      part_number: v.part_number,
      asin: v.asin,
      marketplace: v.marketplace,
      status_reason: v.status_reason,
      identity_valid: v.part_number !== '00003503500',
      kit_mismatch: v.part_number === '00003503500',
      delivery_valid: freshDe,
      shipping_checked_at: v.shipping_checked_at || null,
      already_in_production: activeSame.length > 0,
      active_production_asins: activeSame,
      two_gate_passed: Boolean(gate.passed),
      next_step: v.part_number === '00003503500'
        ? 'KEEP_INACTIVE_COMBINED_HOSE_FILTER_SET_NOT_1_TO_1_PART'
        : 'FRESH_BUYBOX_AND_NL_DE_DELIVERY_PROOF_REQUIRED_OVER_30D_OLD'
    };
  });

  // Priority 1: 41 Route-B / 52 Wave 10M archive candidates -> central functions + compact owner batch
  const ownerBatch = [];
  const seenOwnerKeys = new Set();
  let p1Total = 0;
  let p1TwoGateReady = 0;
  let p1ZeroBuyParts = 0;

  for (const part of (wave10mPack.parts || [])) {
    const hasAnyBuyLink = (mktMap[part.part_number] || []).length > 0;
    if (!hasAnyBuyLink) p1ZeroBuyParts += 1;
    const catPart = partsMap.get(part.part_number);
    const nlName = catPart?.part_name || part.catalog_part_name || part.part_number;

    for (const [mkt, mdata] of Object.entries(part.markets || {})) {
      const targetCountry = mkt === 'amazon.nl' ? 'NL' : 'DE';
      for (const c of (mdata.archive_candidates || [])) {
        p1Total += 1;
        const cand = {
          part_number: part.part_number,
          asin: c.asin,
          marketplace: mkt,
          product_url: c.product_url,
          product_title: c.title,
          brand: c.brand_byline || null,
          observed_at: c.archive_checked_at
        };
        const rec = recoverCandidateEvidence(cand, index);
        const merged = rec.candidate || cand;
        const shipsNl = mkt === 'amazon.nl' && merged.ships_to_nl === true && (c.archive_age_days ?? 999) <= 30;
        const shipsDe = mkt === 'amazon.de' && merged.ships_to_de === true && (c.archive_age_days ?? 999) <= 30;
        const evalCand = {
          part_number: part.part_number,
          asin: c.asin,
          marketplace: mkt,
          product_url: c.product_url,
          product_title: merged.product_title || c.title,
          description: merged.description || c.description || null,
          bullets: merged.bullets || c.bullets || null,
          technical_specs: merged.technical_specs || c.technical_specs || null,
          oem_references: merged.oem_references || c.oem_references || null,
          brand: merged.brand || c.brand_byline || null,
          manufacturer: merged.manufacturer || null,
          manufacturer_part_number: merged.manufacturer_part_number || null,
          ean_gtin: merged.ean_gtin || null,
          listing_observed_at: merged.listing_observed_at || merged.shipping_checked_at || c.archive_checked_at || null,
          checked_at: merged.shipping_checked_at || c.archive_checked_at || null,
          delivery_status: (shipsNl || shipsDe) ? 'SHIPS' : (merged.delivery_status || 'UNKNOWN'),
          ships_to_nl: shipsNl,
          ships_to_de: shipsDe,
          shipping_status_de: shipsDe ? 'SHIPS_TO_DE_CONFIRMED' : (merged.shipping_status_de || null),
          last_shipping_verified_de: shipsDe ? (merged.last_shipping_verified_de || merged.shipping_checked_at || c.archive_checked_at) : null,
          delivery_evidence_date: merged.delivery_evidence_date || merged.shipping_checked_at || c.archive_checked_at || null,
          delivery_destination_context: shipsNl ? 'NL_CONFIRMED' : (shipsDe ? 'DE_CONFIRMED' : null)
        };
        const evalEnv = {
          ...process.env,
          AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
          AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21'
        };
        const evalRes = evaluateAmazonCandidate({
          candidate: evalCand,
          registry: { getOffer: () => null },
          env: evalEnv
        });

        if (evalRes.status === AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION) p1TwoGateReady += 1;

        const pairKey = `${c.asin}:${targetCountry}`;
        if (!hasAnyBuyLink && !seenOwnerKeys.has(pairKey)) {
          seenOwnerKeys.add(pairKey);
          ownerBatch.push({
            part_number: part.part_number,
            nl_part_name: nlName,
            asin: c.asin,
            marketplace: mkt,
            clean_product_url: `https://www.${mkt}/dp/${c.asin}`,
            target_delivery_country: targetCountry,
            evaluation_status: evalRes.status,
            exact_missing_evidence_step: evalRes.status === AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION
              ? 'READY_FOR_ACTIVATION'
              : (evalRes.reasons || []).join(' + ') || 'NEEDS_EVIDENCE'
          });
        }
      }
    }
  }

  // Priority 2: 19 RESEARCH_REQUIRED records
  const researchRecords = (reg.offers || []).filter((o) => o.status === 'RESEARCH_REQUIRED').map((r) => {
    const activeSame = (reg.offers || []).filter((o) => o.part_number === r.part_number && o.status === 'ACTIVE').length;
    const isPhase73a = /Phase 73A/i.test(r.status_reason || '');
    const isZama = /Zama/i.test(r.status_reason || '');
    const isNgk = /NGK/i.test(r.status_reason || '');
    return {
      part_number: r.part_number,
      asin: r.asin,
      marketplace: r.marketplace,
      brand: r.brand || null,
      active_amazon_on_part: activeSame,
      quarantine_type: isPhase73a ? 'PHASE_73A_IDENTITY_AND_DELIVERY' : (isZama ? 'ZAMA_KIT_RELATION' : (isNgk ? 'NGK_HEAT_RANGE_VARIANCE' : 'OTHER')),
      reason: r.status_reason
    };
  });

  const summary = {
    schema_version: 'wave10q-amazon-activation-v1',
    generated_at: new Date().toISOString(),
    live_baseline: liveBuyable ? {
      active_offers_total: liveBuyable.active_offers_total,
      ebay_active_offers_count: liveBuyable.ebay_active_offers_count,
      amazon_active_offers_count: liveBuyable.amazon_active_offers_count,
      unique_parts_count: liveBuyable.unique_parts_count,
      nl_unique_parts_count: liveBuyable.nl_unique_parts_count,
      de_unique_parts_count: liveBuyable.de_unique_parts_count
    } : null,
    priority_0_verified: verifiedRecords,
    priority_1_route_b: {
      total_parts: (wave10mPack.parts || []).length,
      zero_buy_parts: p1ZeroBuyParts,
      total_candidates_evaluated: p1Total,
      two_gate_ready_without_fresh_delivery: p1TwoGateReady,
      unique_owner_verification_pairs: ownerBatch.length
    },
    priority_2_research_required: {
      total: researchRecords.length,
      zero_active_amazon_parts: researchRecords.filter((r) => r.active_amazon_on_part === 0).length,
      records: researchRecords
    },
    ebay_autonomous_growth: {
      daily_run_27_dec_0830_utc: 'PENDING_BEFORE_SCHEDULED_WINDOW',
      duplicate_batch_launched: false,
      quota_limit: 5000,
      quota_reserve: 400,
      batch_max: 1400,
      no_buy_link_queue_len: (queues.queues?.NO_BUY_LINK || []).length,
      no_de_link_queue_len: (queues.queues?.NO_DE_LINK || []).length
    },
    owner_verification_batch: ownerBatch
  };

  fs.writeFileSync(path.join(outDir, 'owner_verification_batch.json'), JSON.stringify(summary, null, 2));

  const mdLines = [
    '# Wave 10Q — Compacte Eigenaarverificatiebatch (Alleen Zero-Buy Onderdelen)',
    '',
    `Unieke product-landcombinaties: **${ownerBatch.length}** (geprioriteerd op ${p1ZeroBuyParts} onderdelen zonder enige kooplink).`,
    '',
    '| Onderdeelnummer | NL Benaming | ASIN | Marketplace | Land | Productpagina (geen tracking) | Ontbrekende bewijsstap |',
    '|---|---|---|---|---|---|---|',
    ...ownerBatch.map((b) => `| \`${b.part_number}\` | ${b.nl_part_name} | \`${b.asin}\` | ${b.marketplace} | ${b.target_delivery_country} | ${b.clean_product_url} | ${b.exact_missing_evidence_step} |`)
  ];
  fs.writeFileSync(path.join(outDir, 'owner_verification_batch.md'), mdLines.join('\n') + '\n');

  console.log(JSON.stringify({
    p0_verified: verifiedRecords.length,
    p1_zero_buy: p1ZeroBuyParts,
    p1_two_gate_ready: p1TwoGateReady,
    owner_batch_unique: ownerBatch.length,
    p2_research: researchRecords.length
  }, null, 2));
}

main();
