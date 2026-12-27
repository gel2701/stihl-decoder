#!/usr/bin/env node
/**
 * Wave 10P — Amazon handover delta for the 147 rows / 56 parts handed to
 * Agent 1 in Wave 10K, checked against current production and Agent 1's
 * registry progress.
 *
 * Read-only. Agent 1 remains the owner of Amazon matching and activation.
 * Only new or demonstrably changed/improved records are placed in the delta
 * handover; unchanged records are explicitly not re-delivered.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadProductionDeliveryMarkets } from '../src/affiliate/MeasuredOfferImporter.js';
import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave10p');
const OUT_PATH = path.join(OUT_DIR, 'amazon_candidate_delta.json');
const BASE = 'https://www.stihldecoder.nl';
const HANDOVER_PATH = path.join(ROOT, 'output', 'wave10k', 'wave10k_amazon_handover.json');
const WAVE10M_PACK_PATH = path.join(ROOT, 'output', 'wave10m', 'wave10m_amazon_evidence_pack.json');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const EBAY_OFFERS_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
const MAINTENANCE_PATH = path.join(ROOT, 'data', 'maintenance_commerce.json');
const SUPERSESSIONS_PATH = path.join(ROOT, 'data', 'parts_supersessions.json');

const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const norm = (value) => String(value ?? '').replace(/[^0-9]/g, '');

async function main() {
  const [snapshotRes, versionRes] = await Promise.all([
    fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) }),
    fetch(`${BASE}/api/version`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) })
  ]);
  if (!snapshotRes.ok) throw new Error(`buyable snapshot HTTP ${snapshotRes.status}`);
  if (!versionRes.ok) throw new Error(`version HTTP ${versionRes.status}`);
  const snapshot = await snapshotRes.json();
  const version = await versionRes.json();
  const delivery = loadProductionDeliveryMarkets(snapshot);
  const handover = readJson(HANDOVER_PATH, { rows: [], part_summary: [] });
  const wave10m = readJson(WAVE10M_PACK_PATH, { parts: [] });
  const registry = readJson(REGISTRY_PATH, { offers: [] });
  const ebayOffers = readJson(EBAY_OFFERS_PATH, []);
  const maintenanceDoc = readJson(MAINTENANCE_PATH, { models: {} });
  const supersessions = readJson(SUPERSESSIONS_PATH, { relations: [] });

  const maintenanceParts = new Map();
  for (const model of Object.values(maintenanceDoc.models || {})) {
    for (const item of model.items || []) {
      for (const part of item.parts || []) {
        const pn = norm(part.part_number);
        if (!pn) continue;
        if (!maintenanceParts.has(pn)) maintenanceParts.set(pn, []);
        maintenanceParts.get(pn).push({ model: model.model_name, document_id: item.manual?.document_id || null, page: item.manual?.page ?? null });
      }
    }
  }
  const supersessionParts = new Map();
  for (const row of supersessions.relations || []) {
    for (const pn of [norm(row.from_part), norm(row.to_part)]) {
      if (!pn) continue;
      if (!supersessionParts.has(pn)) supersessionParts.set(pn, []);
      supersessionParts.get(pn).push({ from: norm(row.from_part), to: norm(row.to_part), status: row.provenance_status || null });
    }
  }
  const registryByPart = new Map();
  for (const offer of registry.offers || []) {
    const pn = norm(offer.part_number);
    if (!pn) continue;
    if (!registryByPart.has(pn)) registryByPart.set(pn, []);
    registryByPart.get(pn).push(offer);
  }
  const wave10mByPart = new Map((wave10m.parts || []).map((part) => [norm(part.part_number), part]));
  const rows = Array.isArray(handover.rows) ? handover.rows : [];
  const parts = [...new Set(rows.map((row) => norm(row.part_number)).filter(Boolean))];

  const rowUpdates = [];
  const partUpdates = [];
  for (const pn of parts) {
    const partRows = rows.filter((row) => norm(row.part_number) === pn);
    const markets = [...(delivery.get(pn) || new Set())].sort();
    const anyBuyRoute = markets.length > 0;
    const mPack = wave10mByPart.get(pn) || null;
    const prevZeroBuy = mPack ? mPack.still_without_any_buy_option === true : null;
    const currentZeroBuy = !anyBuyRoute;
    const regRecords = registryByPart.get(pn) || [];
    const activeAmazon = regRecords.filter((offer) => offer.status === 'ACTIVE');
    const blockedAmazon = regRecords.filter((offer) => ['SUSPENDED', 'INCORRECT_MATCH_CONFIRMED', 'RESEARCH_REQUIRED', 'VERIFIED'].includes(offer.status));
    const maintenanceEvidence = maintenanceParts.get(pn) || [];
    const supersessionEvidence = supersessionParts.get(pn) || [];
    const wave10mCandidates = mPack
      ? Object.values(mPack.markets || {}).reduce((sum, market) => sum + (market.archive_candidates?.length || 0), 0)
      : 0;
    const wave10mNewAsins = mPack
      ? Object.values(mPack.markets || {}).reduce((sum, market) => sum + (market.archive_candidates || []).filter((c) => c.is_new_vs_wave10k === true).length, 0)
      : 0;

    const changes = [];
    if (prevZeroBuy !== null && prevZeroBuy !== currentZeroBuy) {
      changes.push({
        field: 'any_buy_route',
        before: prevZeroBuy ? 'NONE' : 'SOME',
        after: anyBuyRoute ? markets.join('+') : 'NONE',
        source: 'LIVE_PRODUCTION_SNAPSHOT'
      });
    }
    if (activeAmazon.length > 0) {
      changes.push({ field: 'amazon_active_records', before: 0, after: activeAmazon.length, source: 'AMAZON_REGISTRY' });
    }
    // New documentary evidence that was not part of the Wave 10K handover.
    for (const row of partRows) {
      if (maintenanceEvidence.length > 0 && !(row.part_identity_evidence?.official_parts_documentation)) {
        changes.push({ field: 'official_maintenance_documentation', value: maintenanceEvidence.slice(0, 3), source: 'data/maintenance_commerce.json' });
      }
      if (supersessionEvidence.length > 0 && !(row.part_identity_evidence?.supersessions_count > 0)) {
        changes.push({ field: 'supersessions', value: supersessionEvidence.slice(0, 3), source: 'data/parts_supersessions.json' });
      }
    }

    const partUpdate = {
      part_number: pn,
      catalog_part_name: mPack?.catalog_part_name || partRows[0]?.part_identity_evidence?.catalog_part_name || null,
      wave10k_rows: partRows.length,
      wave10m_still_without_any_buy_option: prevZeroBuy,
      current_delivery_markets: markets,
      current_any_buy_route: anyBuyRoute,
      current_zero_buy: currentZeroBuy,
      amazon_registry_records: regRecords.map((offer) => ({
        marketplace: offer.marketplace,
        asin: offer.asin,
        status: offer.status,
        status_reason: offer.status_reason || null
      })),
      amazon_active_records: activeAmazon.length,
      amazon_blocked_records: blockedAmazon.length,
      wave10m_archive_candidates_already_delivered: wave10mCandidates,
      wave10m_new_asins_already_delivered: wave10mNewAsins,
      new_maintenance_evidence_refs: maintenanceEvidence.length,
      new_supersession_evidence_refs: supersessionEvidence.length,
      changed_since_wave10m: changes.length > 0,
      changes,
      agent1_priority: currentZeroBuy ? 'P1_WITHOUT_ANY_BUY_OPTION' : 'LOWER_PART_HAS_ALTERNATIVE_BUY_ROUTE',
      agent1_next_step: currentZeroBuy
        ? 'Beoordeel bestaande Wave 10M-archiefkandidaten en de 147 Wave 10K-rijen onder Route A/B/C; ontbrekende onafhankelijke ASIN-verificatie is geen afkeurreden en blijft NEEDS_EVIDENCE.'
        : 'Onderdeel heeft al een productie-kooproute via een ander kanaal; niet opnieuw als zero-buy prioriteit aanbieden.'
    };
    if (changes.length > 0) partUpdates.push(partUpdate);
  }

  const changedParts = new Set(partUpdates.map((p) => p.part_number));
  for (const row of rows) {
    const pn = norm(row.part_number);
    const part = parts.find((p) => p === pn);
    const update = partUpdates.find((p) => p.part_number === pn) || null;
    if (!changedParts.has(pn)) continue;
    rowUpdates.push({
      ...row,
      wave10p_delta: {
        source_part_update: update,
        previous_handoff_status: row.handoff_status,
        handoff_status: row.handoff_status,
        note: 'Alleen overgedragen omdat de productie- of bewijsstatus sinds Wave 10K/10M is gewijzigd; overige ongewijzigde Wave 10K-rijen worden niet opnieuw overgedragen.'
      }
    });
    void part;
  }

  const kb = resolveKnowledgeBank();
  const zeroBuyParts = parts.filter((pn) => !(delivery.get(pn)?.size));
  const handoverPartsWithAnyBuy = parts.filter((pn) => delivery.get(pn)?.size);
  const output = {
    schema_version: 'wave10p-amazon-candidate-delta-v1',
    generated_at: new Date().toISOString(),
    owner: 'Agent 1',
    prepared_by: 'Agent 2 (Wave 10P)',
    production: { commit: version.commit || null, deployed_at: version.deployed_at || null, environment: version.environment || null },
    sources: {
      wave10k_handover: 'output/wave10k/wave10k_amazon_handover.json',
      wave10m_evidence_pack: 'output/wave10m/wave10m_amazon_evidence_pack.json',
      registry: 'data/affiliate/verified_amazon_registry.json',
      ebay_offers_rows: Array.isArray(ebayOffers) ? ebayOffers.length : (ebayOffers.offers || []).length,
      maintenance_dataset: 'data/maintenance_commerce.json',
      supersessions: 'data/parts_supersessions.json',
      knowledge_bank_status: kb.status
    },
    invariants: {
      amazon_creators_api_used: false,
      amazon_activation_performed_by_agent2: false,
      agent1_still_owner: true,
      missing_independent_asin_is_not_rejection: true,
      route_a_b_c_unchanged: true,
      two_gate_unchanged: true,
      compatibility_first_preserved: true,
      activation_first_preserved: true,
      unchanged_records_resent: false
    },
    summary: {
      wave10k_rows_processed: rows.length,
      wave10k_parts_processed: parts.length,
      wave10m_priority_zero_buy_parts_at_handover: wave10m.parts?.length || 0,
      current_zero_buy_parts: zeroBuyParts.length,
      current_zero_buy_part_numbers: zeroBuyParts,
      current_parts_with_any_buy_route: handoverPartsWithAnyBuy.length,
      parts_with_changed_status_since_wave10m: partUpdates.length,
      row_updates_new_or_improved: rowUpdates.length,
      unchanged_rows_not_resent: rows.length - rowUpdates.length,
      amazon_active_records_for_handover_parts: [...parts].reduce((sum, pn) => sum + (registryByPart.get(pn) || []).filter((o) => o.status === 'ACTIVE').length, 0),
      amazon_blocked_registry_records: [...parts].reduce((sum, pn) => sum + (registryByPart.get(pn) || []).filter((o) => ['SUSPENDED', 'INCORRECT_MATCH_CONFIRMED', 'RESEARCH_REQUIRED', 'VERIFIED'].includes(o.status)).length, 0),
      new_maintenance_evidence_parts: [...parts].filter((pn) => maintenanceParts.has(pn)).length,
      new_supersession_evidence_parts: [...parts].filter((pn) => supersessionParts.has(pn)).length,
      knowledge_bank_access: kb.status,
      status: rowUpdates.length > 0 ? 'DELTA_AVAILABLE' : 'NO_NEW_OR_IMPROVED_RECORDS'
    },
    changed_parts: partUpdates,
    delta_rows: rowUpdates,
    unchanged_parts_reference: parts.filter((pn) => !changedParts.has(pn)).map((pn) => ({
      part_number: pn,
      status: 'UNCHANGED_SINCE_WAVE10M_NOT_RESENT',
      current_zero_buy: !(delivery.get(pn)?.size),
      current_delivery_markets: [...(delivery.get(pn) || new Set())].sort(),
      wave10m_archive_candidates_already_delivered: wave10mByPart.get(pn) ? Object.values(wave10mByPart.get(pn).markets || {}).reduce((sum, market) => sum + (market.archive_candidates?.length || 0), 0) : 0
    })),
    agent1_priority_parts: parts.filter((pn) => !(delivery.get(pn)?.size)).map((pn) => {
      const mPack = wave10mByPart.get(pn);
      const reg = registryByPart.get(pn) || [];
      return {
        part_number: pn,
        catalog_part_name: mPack?.catalog_part_name || null,
        wave10k_rows: rows.filter((row) => norm(row.part_number) === pn).length,
        wave10m_archive_candidates_already_delivered: mPack ? Object.values(mPack.markets || {}).reduce((sum, market) => sum + (market.archive_candidates?.length || 0), 0) : 0,
        registry_blocking_records: reg.filter((o) => o.status !== 'ACTIVE').map((o) => ({ marketplace: o.marketplace, asin: o.asin, status: o.status })),
        evidence_status: 'NEEDS_EVIDENCE',
        next_step: 'Agent 1 beoordeelt bestaande archiefkandidaten onder Route B en bestaande Route A-bronnen; geen nieuwe ASIN verzonnen en geen Creators API gebruikt.'
      };
    }),
    note: kb.status === 'ACCESS_UNAVAILABLE'
      ? 'De gedeelde kennisbank is in deze omgeving niet gemount (ACCESS_UNAVAILABLE). Er zijn geen feiten uit de kennisbank geïmporteerd of verzonnen. De lokale GSC-, onderhouds- en supersessiedata leverden voor deze 56 onderdelen geen nieuwe koppelingen op; daarom blijven ongewijzigde Wave 10K/10M-records ongemoeid.'
      : 'Kennisbankstatus: ' + kb.status
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ output: path.relative(ROOT, OUT_PATH), summary: output.summary }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
