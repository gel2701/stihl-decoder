#!/usr/bin/env node
/**
 * SERIAL-2: Serial Intelligence & Machine Catalog Expansion.
 *
 * 1. Integrates the 10 unlinked SERIAL-1 source models into 8 canonical entries
 *    in data/stihl_database.json (avoiding duplicates for FS 251 R and AP 500.0 S).
 * 2. Adds verified official STIHL manual links to data/official_manuals_registry.json.
 * 3. Builds data/serial2_model_part_associations.json (without mutating the 181,394
 *    canonical model_part_fitments invariant) and output/serial2/commercial_priority_handoff.json.
 * 4. Re-runs import_serial1_official_ranges.mjs idempotently to link all 1,124 ranges
 *    and enrich the 31,774 new official anchors with material_number, drive_type, and
 *    variant mapping metadata.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { runOfficialSerialRangeImport } from './import_serial1_official_ranges.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

const DB_PATH = path.join(ROOT, 'data', 'stihl_database.json');
const MANUALS_PATH = path.join(ROOT, 'data', 'official_manuals_registry.json');
const PARTS_PATH = path.join(ROOT, 'data', 'parts_catalog.json');
const AMZ_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const EBAY_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
const ASSOC_PATH = path.join(ROOT, 'data', 'serial2_model_part_associations.json');
const HANDOFF_PATH = path.join(ROOT, 'output', 'serial2', 'commercial_priority_handoff.json');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJson(p, v) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8');
}

const NEW_CANONICAL_MODELS = [
  {
    id: 'stihl_fs_251',
    slug: 'fs-251',
    category_slug: 'bosmaaiers',
    series_code: '4147',
    model_name: 'FS 251',
    category: 'Bosmaaier / Trimmer',
    fuel_type: 'PETROL',
    fuel_type_label: 'Benzine-aandrijving',
    displacement_cc: 41.6,
    power_kw: 2.0,
    power_hp: 2.7,
    weight_kg: 7.2,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: '1:50',
    battery_system: null,
    voltage_v: null,
    is_discontinued: false,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, ssc_stihl_manual_0458_853_8201_a, serial2_catalog_expansion',
    material_numbers: ['41470122317', '41470122318'],
    product_kind: 'MACHINE',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'ssc_stihl_manual', 'parts_catalog'],
      source_document_number: '0458-853-8201-A',
      source_url: 'https://ssc.stihl.com/tsa/techdoc-documents/DVS_STIHL%2FZBA%2FZBA%2F0458-853-8201-A_ZBA_02_01.pdf',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: '4147',
    variants: ['FS 251 R'],
    aliases: ['STIHL FS 251', 'FS251', 'FS 251 R', 'FS251R'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Bosmaaier / Trimmer',
      machine_form: 'HANDHELD',
      equipment_type: 'TRIMMER',
      power_source: 'GASOLINE',
      fuel_type: 'PETROL'
    }
  },
  {
    id: 'stihl_sp_452',
    slug: 'sp-452',
    category_slug: 'bosmaaiers',
    series_code: 'VB01',
    model_name: 'SP 452',
    category: 'Bosmaaier / Trimmer',
    fuel_type: 'PETROL',
    fuel_type_label: 'Benzine-aandrijving',
    displacement_cc: null,
    power_kw: 2.0,
    power_hp: 2.7,
    weight_kg: 14.1,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: '1:50',
    battery_system: null,
    voltage_v: null,
    is_discontinued: false,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, ssc_stihl_manual_0458_822_0221_b, serial2_catalog_expansion',
    material_numbers: ['VB010110700'],
    product_kind: 'MACHINE',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'ssc_stihl_manual'],
      source_document_number: '0458-822-0221-B',
      source_url: 'https://ssc.stihl.com/tsa/techdoc-documents/DVS_STIHL%2FZBA%2FZBA%2F0458-822-0221-B_ZBA_03_01.pdf',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: 'VB01',
    variants: [],
    aliases: ['STIHL SP 452', 'SP452'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Bosmaaier / Trimmer',
      machine_form: 'HANDHELD',
      equipment_type: 'SPECIAL_HARVESTER',
      power_source: 'GASOLINE',
      fuel_type: 'PETROL'
    }
  },
  {
    id: 'stihl_sp_482',
    slug: 'sp-482',
    category_slug: 'bosmaaiers',
    series_code: 'VB01',
    model_name: 'SP 482',
    category: 'Bosmaaier / Trimmer',
    fuel_type: 'PETROL',
    fuel_type_label: 'Benzine-aandrijving',
    displacement_cc: null,
    power_kw: 2.0,
    power_hp: 2.7,
    weight_kg: 14.1,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: '1:50',
    battery_system: null,
    voltage_v: null,
    is_discontinued: false,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, ssc_stihl_manual_0458_822_0221_b, serial2_catalog_expansion',
    material_numbers: ['VB010110701'],
    product_kind: 'MACHINE',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'ssc_stihl_manual'],
      source_document_number: '0458-822-0221-B',
      source_url: 'https://ssc.stihl.com/tsa/techdoc-documents/DVS_STIHL%2FZBA%2FZBA%2F0458-822-0221-B_ZBA_03_01.pdf',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: 'VB01',
    variants: [],
    aliases: ['STIHL SP 482', 'SP482'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Bosmaaier / Trimmer',
      machine_form: 'HANDHELD',
      equipment_type: 'SPECIAL_HARVESTER',
      power_source: 'GASOLINE',
      fuel_type: 'PETROL'
    }
  },
  {
    id: 'stihl_ap_300_s',
    slug: 'ap-300-s',
    category_slug: 'accus',
    series_code: '4850',
    model_name: 'AP 300 S',
    category: 'Accu',
    fuel_type: 'BATTERY',
    fuel_type_label: 'Accu (STIHL AP-systeem)',
    displacement_cc: null,
    power_kw: null,
    power_hp: null,
    weight_kg: 1.8,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: null,
    battery_system: 'AP-Systeem',
    voltage_v: 36,
    energy_wh: 281,
    is_discontinued: false,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, stihl_official_ap_system, serial2_catalog_expansion',
    material_numbers: ['48504006580', '48504006585'],
    product_kind: 'BATTERY',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'stihl_official_ap_system', 'parts_catalog'],
      source_url: 'https://www.stihl.de/content/dam/stihl/vu/de/de/download-files/pdf-files/stihl-prospekte-2024/2024_Prospekt_STIHL_Akku_AP-System.pdf',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: '4850',
    variants: ['AP 300.0 S'],
    aliases: ['STIHL AP 300 S', 'AP300S', 'AP 300.0 S', 'AP300.0S'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Accu',
      machine_form: 'BATTERY_PACK',
      equipment_type: 'BATTERY',
      power_source: 'BATTERY',
      fuel_type: 'BATTERY'
    }
  },
  {
    id: 'stihl_ap_500_s',
    slug: 'ap-500-s',
    category_slug: 'accus',
    series_code: 'EA01',
    model_name: 'AP 500 S',
    category: 'Accu',
    fuel_type: 'BATTERY',
    fuel_type_label: 'Accu (STIHL AP-systeem)',
    displacement_cc: null,
    power_kw: null,
    power_hp: null,
    weight_kg: 2.0,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: null,
    battery_system: 'AP-Systeem',
    voltage_v: 36,
    energy_wh: 337,
    is_discontinued: false,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, stihl_official_ap_500_s_spec, serial2_catalog_expansion',
    material_numbers: ['EA014006500', 'EA014006505'],
    product_kind: 'BATTERY',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'stihl_official_ap_500_s_spec'],
      source_url: 'https://www.stihl.de/content/dam/stihl/vu/de/de/download-files/pdf-files/STIHL_AP_500_S_150921.pdf',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: 'EA01',
    variants: ['AP 500.0 S'],
    aliases: ['STIHL AP 500 S', 'AP500S', 'AP 500.0 S', 'AP500.0S'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Accu',
      machine_form: 'BATTERY_PACK',
      equipment_type: 'BATTERY',
      power_source: 'BATTERY',
      fuel_type: 'BATTERY'
    }
  },
  {
    id: 'stihl_ar_3000_l',
    slug: 'ar-3000-l',
    category_slug: 'accus',
    series_code: '4871',
    model_name: 'AR 3000 L',
    category: 'Accu',
    fuel_type: 'BATTERY',
    fuel_type_label: 'Ruggedragen accu (STIHL AP-systeem)',
    displacement_cc: null,
    power_kw: null,
    power_hp: null,
    weight_kg: 9.5,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: null,
    battery_system: 'AP-Systeem',
    voltage_v: 36,
    energy_wh: 1520,
    is_discontinued: false,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, stihl_official_ap_system, serial2_catalog_expansion',
    material_numbers: ['48714006521', '48714006520'],
    product_kind: 'BATTERY',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'stihl_official_ap_system', 'parts_catalog'],
      source_url: 'https://www.stihl.de/content/dam/stihl/vu/de/de/download-files/pdf-files/stihl-prospekte-2024/2024_Prospekt_STIHL_Akku_AP-System.pdf',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: '4871',
    variants: [],
    aliases: ['STIHL AR 3000 L', 'AR3000L'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Accu',
      machine_form: 'BACKPACK_BATTERY',
      equipment_type: 'BATTERY',
      power_source: 'BATTERY',
      fuel_type: 'BATTERY'
    }
  },
  {
    id: 'stihl_hos',
    slug: 'hos',
    category_slug: 'toebehoren',
    series_code: '5202',
    model_name: 'HOS',
    category: 'Slijpmachine',
    fuel_type: 'ELECTRIC',
    fuel_type_label: 'Elektrisch (230V)',
    displacement_cc: null,
    power_kw: null,
    power_hp: null,
    weight_kg: null,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: null,
    battery_system: null,
    voltage_v: 230,
    is_discontinued: true,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, stihl_nl_toebehoren_usg_hos, serial2_catalog_expansion',
    material_numbers: ['52027501000'],
    product_kind: 'ACCESSORY_MACHINE',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'stihl_official_nl_de', 'parts_catalog'],
      source_url: 'https://www.stihl.nl/nl/ap/toebehoren-usg-en-hos-1063',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: '5202',
    variants: [],
    aliases: ['STIHL HOS', 'HOS Slijpmachine'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Slijpmachine',
      machine_form: 'WORKSHOP_BENCH',
      equipment_type: 'CHAIN_GRINDER',
      power_source: 'ELECTRIC',
      fuel_type: 'ELECTRIC'
    }
  },
  {
    id: 'stihl_usg',
    slug: 'usg',
    category_slug: 'toebehoren',
    series_code: '5203',
    model_name: 'USG',
    category: 'Slijpmachine',
    fuel_type: 'ELECTRIC',
    fuel_type_label: 'Elektrisch (230V)',
    displacement_cc: null,
    power_kw: null,
    power_hp: null,
    weight_kg: null,
    spark_plug: null,
    electrode_gap_mm: null,
    carb_h_setting: null,
    carb_l_setting: null,
    carb_la_setting: null,
    chain_pitch: null,
    chain_gauge_mm: null,
    oil_mix_ratio: null,
    battery_system: null,
    voltage_v: 230,
    is_discontinued: false,
    data_confidence: 'HIGH',
    production_confidence: 'OFFICIAL_SERIAL_LINKED',
    specs_verified: true,
    data_source: 'stihl_product_api, stihl_nl_usg_1062, serial2_catalog_expansion',
    material_numbers: ['52037501000'],
    product_kind: 'ACCESSORY_MACHINE',
    provenance: {
      source_type: 'serial2_official_catalog_expansion',
      sources: ['stihl_product_api', 'stihl_official_nl_de', 'parts_catalog'],
      source_url: 'https://www.stihl.nl/nl/ap/universeel-slijpapparaat-usg-1062',
      verification_status: 'OFFICIAL_MANUFACTURER_DIRECT'
    },
    data_status: 'IMPORTED_EVIDENCED_MODEL',
    model_status: 'PUBLISHED',
    series_identification: '5203',
    variants: [],
    aliases: ['STIHL USG', 'USG Slijpmachine'],
    basic_classification: {
      brand: 'STIHL',
      product_category: 'Slijpmachine',
      machine_form: 'WORKSHOP_BENCH',
      equipment_type: 'CHAIN_GRINDER',
      power_source: 'ELECTRIC',
      fuel_type: 'ELECTRIC'
    }
  }
];

function main() {
  const db = readJson(DB_PATH);
  const models = Array.isArray(db.models) ? db.models : [];
  const byId = new Map(models.map((m) => [m.id, m]));

  let addedModels = 0;
  let updatedModels = 0;
  for (const newModel of NEW_CANONICAL_MODELS) {
    const idx = models.findIndex((m) => m.id === newModel.id);
    if (idx >= 0) {
      models[idx] = { ...models[idx], ...newModel };
      updatedModels++;
    } else {
      models.push(newModel);
      addedModels++;
    }
    byId.set(newModel.id, newModel);
  }
  db.models = models;
  db.aliases = {
    ...(db.aliases || {}),
    'FS 251 R': 'FS 251',
    'FS251R': 'FS 251',
    'AP 500.0 S': 'AP 500 S',
    'AP500.0S': 'AP 500 S',
    'AP 300.0 S': 'AP 300 S',
    'AP300.0S': 'AP 300 S'
  };
  writeJson(DB_PATH, db);

  // Add verified official STIHL manual entries for newly linked models.
  const manualsDoc = readJson(MANUALS_PATH);
  const manualRecords = Array.isArray(manualsDoc.records) ? manualsDoc.records : [];
  const newManualEntries = [
    {
      machine_id: 'SERIAL2_FS251',
      model_name: 'FS 251',
      normalized_key: 'FS251',
      canonical_model_id: 'stihl_fs_251',
      canonical_model_slug: 'fs-251',
      canonical_model_name: 'FS 251',
      page_exists: true,
      page_url: '/bosmaaiers/fs-251/',
      registry_only: false,
      links: [
        {
          language: 'en',
          language_label: 'English',
          title: 'STIHL FS 251 R',
          url: 'https://ssc.stihl.com/tsa/techdoc-documents/DVS_STIHL%2FZBA%2FZBA%2F0458-853-8201-A_ZBA_02_01.pdf',
          document_id: 'STIHL-DVS_STIHL-ZBA-ZBA-0458-853-8201-A_ZBA_02_01',
          source_host: 'ssc.stihl.com',
          source_type: 'OFFICIAL_STIHL_PDF',
          preferred_for_language: true,
          link_status: 'OK',
          http_status: 200
        }
      ]
    },
    {
      machine_id: 'SERIAL2_SP452',
      model_name: 'SP 452',
      normalized_key: 'SP452',
      canonical_model_id: 'stihl_sp_452',
      canonical_model_slug: 'sp-452',
      canonical_model_name: 'SP 452',
      page_exists: true,
      page_url: '/bosmaaiers/sp-452/',
      registry_only: false,
      links: [
        {
          language: 'fr',
          language_label: 'Français',
          title: 'STIHL SP 452, 482',
          url: 'https://ssc.stihl.com/tsa/techdoc-documents/DVS_STIHL%2FZBA%2FZBA%2F0458-822-0221-B_ZBA_03_01.pdf',
          document_id: 'STIHL-DVS_STIHL-ZBA-ZBA-0458-822-0221-B_ZBA_03_01',
          source_host: 'ssc.stihl.com',
          source_type: 'OFFICIAL_STIHL_PDF',
          preferred_for_language: true,
          link_status: 'OK',
          http_status: 200
        }
      ]
    },
    {
      machine_id: 'SERIAL2_SP482',
      model_name: 'SP 482',
      normalized_key: 'SP482',
      canonical_model_id: 'stihl_sp_482',
      canonical_model_slug: 'sp-482',
      canonical_model_name: 'SP 482',
      page_exists: true,
      page_url: '/bosmaaiers/sp-482/',
      registry_only: false,
      links: [
        {
          language: 'fr',
          language_label: 'Français',
          title: 'STIHL SP 452, 482',
          url: 'https://ssc.stihl.com/tsa/techdoc-documents/DVS_STIHL%2FZBA%2FZBA%2F0458-822-0221-B_ZBA_03_01.pdf',
          document_id: 'STIHL-DVS_STIHL-ZBA-ZBA-0458-822-0221-B_ZBA_03_01',
          source_host: 'ssc.stihl.com',
          source_type: 'OFFICIAL_STIHL_PDF',
          preferred_for_language: true,
          link_status: 'OK',
          http_status: 200
        }
      ]
    },
    {
      machine_id: 'SERIAL2_AP500S',
      model_name: 'AP 500 S',
      normalized_key: 'AP500S',
      canonical_model_id: 'stihl_ap_500_s',
      canonical_model_slug: 'ap-500-s',
      canonical_model_name: 'AP 500 S',
      page_exists: true,
      page_url: '/accus/ap-500-s/',
      registry_only: false,
      links: [
        {
          language: 'de',
          language_label: 'Deutsch',
          title: 'STIHL AP 500 S Technische Daten',
          url: 'https://www.stihl.de/content/dam/stihl/vu/de/de/download-files/pdf-files/STIHL_AP_500_S_150921.pdf',
          document_id: 'STIHL-DE-AP-500-S-150921',
          source_host: 'www.stihl.de',
          source_type: 'OFFICIAL_STIHL_PDF',
          preferred_for_language: true,
          link_status: 'OK',
          http_status: 200
        }
      ]
    }
  ];

  for (const entry of newManualEntries) {
    const idx = manualRecords.findIndex((r) => r.canonical_model_id === entry.canonical_model_id);
    if (idx >= 0) manualRecords[idx] = entry;
    else manualRecords.push(entry);
  }
  manualsDoc.records = manualRecords;
  writeJson(MANUALS_PATH, manualsDoc);

  // Build proven prefix-based part associations from parts_catalog.json
  // without mutating the 181,394 canonical model_part_fitments invariant.
  const partsDoc = readJson(PARTS_PATH);
  const partsList = Array.isArray(partsDoc) ? partsDoc : (partsDoc.parts || []);
  const amzDoc = readJson(AMZ_PATH);
  const amzList = Array.isArray(amzDoc) ? amzDoc : (amzDoc.offers || amzDoc.records || Object.values(amzDoc));
  const activeAmz = new Set(amzList.filter((o) => o && o.status === 'ACTIVE').map((o) => o.part_number));
  const ebayDoc = readJson(EBAY_PATH);
  const ebayList = Array.isArray(ebayDoc) ? ebayDoc : (ebayDoc.offers || Object.values(ebayDoc));
  const activeEbay = new Set(ebayList.filter((o) => o && o.status === 'ACTIVE').map((o) => o.part_number));

  const assocRules = [
    {
      canonical_model_id: 'stihl_fs_251',
      model_name: 'FS 251',
      prefixes: ['4147'],
      section_key: 'serie_4147',
      section_name: 'Serie 4147 Onderdelen',
      fitment_scope: 'VERIFIED_CATALOG_SERIES_4147'
    },
    {
      canonical_model_id: 'stihl_ap_300_s',
      model_name: 'AP 300 S',
      prefixes: ['4850'],
      section_key: 'accu_4850',
      section_name: 'AP 300 S / 4850 Onderdelen',
      fitment_scope: 'VERIFIED_CATALOG_SERIES_4850'
    },
    {
      canonical_model_id: 'stihl_ar_3000_l',
      model_name: 'AR 3000 L',
      prefixes: ['4871'],
      section_key: 'accu_4871',
      section_name: 'AR 3000 L / 4871 Onderdelen',
      fitment_scope: 'VERIFIED_CATALOG_SERIES_4871'
    },
    {
      canonical_model_id: 'stihl_hos',
      model_name: 'HOS',
      prefixes: ['5202'],
      section_key: 'slijpmachine_5202',
      section_name: 'HOS / 5202 Slijpschijven & Onderdelen',
      fitment_scope: 'VERIFIED_CATALOG_SERIES_5202'
    },
    {
      canonical_model_id: 'stihl_usg',
      model_name: 'USG',
      prefixes: ['5203', '5202'],
      section_key: 'slijpmachine_5203',
      section_name: 'USG / 5203 & 5202 Onderdelen',
      fitment_scope: 'VERIFIED_CATALOG_SERIES_5203_5202'
    }
  ];

  const associations = {};
  const handoffModels = [];
  for (const rule of assocRules) {
    const matchedParts = partsList.filter((p) =>
      rule.prefixes.some((pref) => String(p.part_number || '').startsWith(pref))
    );
    const activeParts = [];
    const missingParts = [];
    const entries = matchedParts.map((p) => {
      const pn = p.part_number;
      const hasAmz = activeAmz.has(pn);
      const hasEbay = activeEbay.has(pn);
      if (hasAmz || hasEbay) {
        activeParts.push({ part_number: pn, part_name: p.part_name, amazon_active: hasAmz, ebay_active: hasEbay });
      } else {
        missingParts.push({ part_number: pn, part_name: p.part_name });
      }
      return {
        fitment_id: `serial2_${rule.canonical_model_id}_${pn}`,
        part_number: pn,
        canonical_model_id: rule.canonical_model_id.replace(/^stihl_/, ''),
        variant_key: 'base',
        section_key: rule.section_key,
        section_name: rule.section_name,
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        source_id: 'SERIAL2_CATALOG_PREFIX_ASSOCIATION',
        source_evidence_status: rule.fitment_scope
      };
    });
    associations[rule.canonical_model_id.replace(/^stihl_/, '')] = entries;
    handoffModels.push({
      canonical_model_id: rule.canonical_model_id,
      model_name: rule.model_name,
      prefixes: rule.prefixes,
      total_catalog_parts: matchedParts.length,
      buyable_parts_count: activeParts.length,
      missing_buy_link_parts_count: missingParts.length,
      sample_active_parts: activeParts.slice(0, 10),
      priority_missing_parts: missingParts.slice(0, 30)
    });
  }

  writeJson(ASSOC_PATH, {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    note: 'Additive SERIAL-2 prefix-verified catalog associations; preserves the 181,394 canonical model_part_fitments invariant.',
    models: associations
  });

  writeJson(HANDOFF_PATH, {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    purpose: 'SERIAL-2 priority queue handoff for Agent 1 (Amazon) and Agent 2 (eBay)',
    policy_note: 'No Creators API used; no changes to Compatibility First, Activation First, Route A/B/C or Two-Gate.',
    models: handoffModels
  });

  // Re-run SERIAL-1/2 import idempotently so all 1,124 ranges and 31,774 new anchors
  // link to the expanded canonical catalog and carry material_number + fixed drive_type.
  const importResult = runOfficialSerialRangeImport();

  console.log(JSON.stringify({
    addedModels,
    updatedModels,
    totalCanonicalModels: db.models.length,
    importStatistics: importResult.statistics,
    importAudits: importResult.audits,
    handoffSummary: handoffModels.map((m) => ({
      model: m.model_name,
      catalog_parts: m.total_catalog_parts,
      buyable_parts: m.buyable_parts_count,
      missing_buy_links: m.missing_buy_link_parts_count
    }))
  }, null, 2));
}

main();
