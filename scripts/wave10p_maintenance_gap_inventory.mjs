#!/usr/bin/env node
/**
 * Wave 10P — proven maintenance/consumable gap inventory.
 *
 * Read-only. Combines the official STIHL maintenance dataset
 * (data/maintenance_commerce.json), the live production buyable snapshot and
 * the wave10P queue preview. It never changes offers, compatibility or gates.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadProductionDeliveryMarkets } from '../src/affiliate/MeasuredOfferImporter.js';
import {
  buildMaintenancePriorityIndex,
  MAINTENANCE_GAP_CATEGORY_KEYS
} from '../src/affiliate/MaintenanceCommercialPriority.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave10p');
const OUT_PATH = path.join(OUT_DIR, 'maintenance_gap_inventory.json');
const PREVIEW_PATH = process.env.WAVE10P_QUEUE_PREVIEW_PATH || path.join(ROOT, 'output', 'dual-market', 'COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json');
const PRODUCTION_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const BASE = 'https://www.stihldecoder.nl';

const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const norm = (value) => String(value ?? '').replace(/[^0-9]/g, '');

async function main() {
  const doc = readJson(path.join(ROOT, 'data', 'maintenance_commerce.json'), { models: {} });
  const index = buildMaintenancePriorityIndex(doc);
  const response = await fetch(PRODUCTION_URL, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`buyable snapshot HTTP ${response.status}`);
  const snapshot = await response.json();
  const delivery = loadProductionDeliveryMarkets(snapshot);
  const version = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json();
  const preview = readJson(PREVIEW_PATH, null);
  const coverage = readJson(path.join(ROOT, 'output', 'dual-market', 'coverage.json'), {});
  const accessories = readJson(path.join(ROOT, 'data', 'maintenance_accessories.json'), { products: [] });

  const queuePosition = (pn) => {
    if (!preview?.queues) return null;
    for (const [queue, list] of Object.entries(preview.queues)) {
      const pos = (list || []).findIndex((entry) => entry.part_number === pn);
      if (pos >= 0) return { queue, position: pos + 1, rotation_step: preview.serial4_rotation?.rotation_step ?? null };
    }
    return null;
  };
  const cooldown = (pn) => {
    for (const queue of ['NO_BUY_LINK', 'NO_DE_LINK', 'NO_NL_LINK', 'EXTRA_OFFER']) {
      const history = coverage?.search_history?.[queue]?.[pn];
      if (history) {
        const next = history.next_eligible_at || null;
        return { queue, next_eligible_at: next, active: Boolean(next && Date.parse(next) > Date.now()) };
      }
    }
    return null;
  };

  const categories = Object.fromEntries(MAINTENANCE_GAP_CATEGORY_KEYS.map((key) => [key, {
    proven_parts: 0,
    parts_with_buy_route_nl: 0,
    parts_with_buy_route_de: 0,
    parts_without_full_two_market_route: 0,
    gap_part_numbers: []
  }]));
  const parts = [];
  const gaps = [];
  for (const [pn, entry] of index.entries()) {
    const markets = [...(delivery.get(pn) || new Set())].sort();
    const hasNl = markets.includes('nl');
    const hasDe = markets.includes('de');
    const gapType = !hasNl && !hasDe ? 'NO_BUY_ROUTE' : (hasNl && !hasDe ? 'NL_ONLY_MISSING_DE' : (!hasNl && hasDe ? 'DE_ONLY_MISSING_NL' : null));
    const pos = queuePosition(pn);
    const cool = cooldown(pn);
    parts.push({
      part_number: pn,
      names: entry.names,
      item_keys: entry.item_keys,
      model_count: entry.models.length,
      models: entry.models.slice(0, 25),
      official_manual_refs_count: entry.manual_refs.length,
      official_manual_refs: entry.manual_refs.slice(0, 3),
      production_delivery_markets: markets,
      gap_type: gapType,
      queue_preview: pos,
      cooldown: cool
    });
    for (const key of entry.item_keys) {
      if (!categories[key]) continue;
      categories[key].proven_parts += 1;
      if (hasNl) categories[key].parts_with_buy_route_nl += 1;
      if (hasDe) categories[key].parts_with_buy_route_de += 1;
      if (gapType) {
        categories[key].parts_without_full_two_market_route += 1;
        categories[key].gap_part_numbers.push(pn);
      }
    }
    if (gapType) {
      gaps.push({
        part_number: pn,
        names: entry.names,
        item_keys: entry.item_keys,
        model_count: entry.models.length,
        models: entry.models.slice(0, 15),
        production_delivery_markets: markets,
        gap_type: gapType,
        queue_preview: pos,
        cooldown: cool,
        official_manual_refs: entry.manual_refs.slice(0, 3),
        priority_added_to_queue_ranking: true,
        note: gapType === 'NO_BUY_ROUTE' && cool?.active
          ? 'Bestaande geldige cooldown blijft gerespecteerd; onderdeel komt na afloop weer in aanmerking.'
          : 'Aantoonbaar onderhoudsonderdeel met officiële handleidingsreferentie; krijgt voorrang in de bestaande wachtrijrangorde zonder quota- of gatewijziging.'
      });
    }
  }
  categories.trimmer_line = {
    proven_parts: 0,
    parts_with_buy_route_nl: 0,
    parts_with_buy_route_de: 0,
    parts_without_full_two_market_route: 0,
    gap_part_numbers: [],
    data_status: 'NOT_IN_PROVEN_MAINTENANCE_DATASET',
    note: 'Maaidraden (trimmer line) hebben geen aparte itemkey of bewezen onderdeelnummers in data/maintenance_commerce.json; geen fictieve koppeling toegevoegd.'
  };
  for (const key of ['lubrication', 'service_kit', 'cleaning_maintenance']) {
    if (categories[key].proven_parts === 0) {
      if (key === 'lubrication') {
        categories[key].data_status = 'OFFICIAL_LUBRICATION_ITEMS_WITHOUT_PART_NUMBERS';
        categories[key].note = 'De officiële onderhoudsdataset bevat 22 lubrication-items uit de handleidingen, maar 0 daarvan met een expliciet canoniek onderdeelnummer; daarom geen bewezen smeermiddelenonderdeel aan de wachtrij toegevoegd en geen fictieve kit of product verzonnen.';
      } else {
        categories[key].data_status = 'NOT_IN_PROVEN_MAINTENANCE_DATASET';
        categories[key].note = key === 'service_kit'
          ? 'Servicekits zijn geen onderdeel van de 80 bewezen onderhoudsonderdelen in data/maintenance_commerce.json; bestaande servicekit-aanbiedingen blijven via de bestaande affiliate-engine lopen.'
          : 'De officiële onderhoudsdataset bevat geen bewezen reinigings-/onderhoudsproducten; data/maintenance_accessories.json bevat 3 producten (affiliateAdmission NEEDS_EVIDENCE/CENTRAL_REGISTRY) en 0 nieuwe ACTIVE.';
      }
    }
  }

  const summary = {
    proven_maintenance_parts: index.size,
    production_commit: version.commit || null,
    measured_at: new Date().toISOString(),
    production_active_offers: snapshot.active_offers_total ?? null,
    amazon_active_offers: snapshot.amazon_active_offers_count ?? null,
    ebay_active_offers: snapshot.ebay_active_offers_count ?? null,
    parts_with_both_markets: parts.filter((p) => !p.gap_type).length,
    parts_with_one_market: parts.filter((p) => p.gap_type === 'NL_ONLY_MISSING_DE' || p.gap_type === 'DE_ONLY_MISSING_NL').length,
    parts_without_any_buy_route: parts.filter((p) => p.gap_type === 'NO_BUY_ROUTE').length,
    gap_parts_total: gaps.length,
    gap_by_type: {
      NO_BUY_ROUTE: gaps.filter((g) => g.gap_type === 'NO_BUY_ROUTE').map((g) => g.part_number),
      NL_ONLY_MISSING_DE: gaps.filter((g) => g.gap_type === 'NL_ONLY_MISSING_DE').map((g) => g.part_number),
      DE_ONLY_MISSING_NL: gaps.filter((g) => g.gap_type === 'DE_ONLY_MISSING_NL').map((g) => g.part_number)
    },
    gap_parts_in_top250_preview: gaps.filter((g) => g.queue_preview).map((g) => ({ part_number: g.part_number, ...g.queue_preview })),
    gap_parts_respecting_cooldown: gaps.filter((g) => g.cooldown?.active).map((g) => ({ part_number: g.part_number, ...g.cooldown })),
    maintenance_accessories_catalog: {
      products: (accessories.products || []).length,
      categories: [...new Set((accessories.products || []).map((p) => p.category))],
      affiliate_admissions: [...new Set((accessories.products || []).map((p) => p.affiliateAdmission))],
      new_active_offers: 0
    }
  };

  const output = {
    schema_version: 'wave10p-maintenance-gap-inventory-v1',
    generated_at: new Date().toISOString(),
    source: {
      maintenance_dataset: 'data/maintenance_commerce.json',
      production_snapshot_url: PRODUCTION_URL,
      queue_preview: 'output/dual-market/COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json',
      queue_preview_generated_at: preview?.generated_at || null,
      queue_preview_rotation: preview?.serial4_rotation || null
    },
    definitions: {
      proven_maintenance_part: 'Uniek canoniek onderdeelnummer met expliciete model-partrelatie uit een officiële STIHL-handleiding (document, revisie, pagina) in data/maintenance_commerce.json.',
      direct_buy_route: 'Productielevering NL of DE volgens de live buyable-parts snapshot; een internationale Amazon-doorverwijzing telt hier niet als kooproute.',
      queue_priority: 'Bewezen onderhoudsonderdelen krijgen maintenance_proven_priority=true en rangschikken binnen de bestaande maintenance-tier vóór generieke onderhoudsnamen; totale queuegrootte, 12%-SERIAL-4-reserve, quota 5.000/reserve 400/batch 1.400 en de 40%-vloer blijven ongewijzigd.'
    },
    summary,
    categories,
    gaps,
    parts
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ output: path.relative(ROOT, OUT_PATH), summary }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
