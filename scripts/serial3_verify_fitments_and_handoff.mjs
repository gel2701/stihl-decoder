#!/usr/bin/env node
/**
 * SERIAL-3 / SERIAL-4: Documentary Fitment Recovery & Commercial Coverage Correction
 *
 * 1. Audits all 399 SERIAL-2 candidate relations + additive SERIAL-3/4 documentary recoveries
 *    against SQLite model_part_fitments, parts_catalog.json, and documented IPL/dealer sources.
 * 2. Preserves ALL 399 original candidates and preserves previously VERIFIED/REJECTED evidence
 *    on re-import (never overwrites documentary proof with a fixed prefix classifier).
 * 3. Uses src/affiliate/ProductionAdmission.js (buildProductionSnapshot + assessProductionSnapshot)
 *    with lowercase 'nl'/'de' delivery markets. Missing/unreliable snapshot -> UNKNOWN (fail-closed).
 * 4. Separates no-buy-link-anywhere vs single-market-only (nl_only / de_only) and delivers
 *    only actual missing buy opportunities to Agent 1 & Agent 2 (zero eBay API calls).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import { buildProductionSnapshot, assessProductionSnapshot } from '../src/affiliate/ProductionAdmission.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ASSOC_PATH = path.join(ROOT, 'data', 'serial2_model_part_associations.json');
const DB_SQLITE_PATH = path.join(ROOT, 'data', 'stihl_database.db');
const CATALOG_PATH = path.join(ROOT, 'data', 'parts_catalog.json');
const LIVE_SNAPSHOT_PATH = '/tmp/live_buyable_snapshot.json';
const SERIAL2_HANDOFF_PATH = path.join(ROOT, 'output', 'serial2', 'commercial_priority_handoff.json');
const SERIAL3_HANDOFF_PATH = path.join(ROOT, 'output', 'serial3', 'commercial_priority_handoff.json');
const SERIAL4_HANDOFF_PATH = path.join(ROOT, 'output', 'serial4', 'commercial_priority_handoff.json');

const MODEL_NAMES = {
  fs_251: 'FS 251',
  sp_452: 'SP 452',
  sp_482: 'SP 482',
  ap_300_s: 'AP 300 S',
  ap_500_s: 'AP 500 S',
  ar_3000_l: 'AR 3000 L',
  hos: 'HOS',
  usg: 'USG'
};

/**
 * Documentary evidence recovered in SERIAL-4 from official STIHL IPLs (4147 012 2317 / 2318),
 * dealer parts diagrams, and STIHL AP/AR/HOS/USG technical documentation.
 */
const DOCUMENTARY_EVIDENCE = {
  // FS 251 (Catalog 4147 012 2317 / 4147 012 2318)
  'fs_251::41471410300': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_4147_012_2317:garlandsaw_fs251r_e_air_filter',
      'https://www.garlandsaw.com/parts-service/stihl-parts/models/fs-251/versions/fs-251-r/diagrams/e-spacer-flange-air-filter/',
      'https://lawnbarn.com/air-filter-4147-141-0300/'
    ],
    evidence_reason: 'Confirmed by STIHL FS 251 / FS 251 R factory IPL diagram E (Spacer flange, Air filter) and dealer OEM cross-reference.'
  },
  'fs_251::41471904003': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_4147_012_2317:rewind_starter_4147_190_4003',
      'https://www.alldadelawnmowers.com/stihl-rewind-starter-4147-190-4003.html'
    ],
    evidence_reason: 'Confirmed OEM Rewind Starter Assembly 4147 190 4003 for STIHL FS 251 and FS 251 R.'
  },
  'fs_251::41474001310': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_4147_012_2317:garlandsaw_fs251_h_ignition_system',
      'https://www.garlandsaw.com/parts-service/stihl-parts/models/fs-251-0/versions/fs-251-0/diagrams/h-ignition-system/'
    ],
    evidence_reason: 'Confirmed by STIHL FS 251 factory IPL diagram H (Ignition system) for Ignition Module 4147 400 1310.'
  },
  'fs_251::41471200624': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_4147_012_2317:carburetor_4147_24',
      'https://www.alldadelawnmowers.com/stihl-carburetor-4147-120-0624-fits-fs-251.html'
    ],
    evidence_reason: 'Confirmed OEM Carburetor 4147 120 0624 (4147/24) for FS 251, FS 251 R, FS 251.0, and FS 251.0 R.'
  },
  'fs_251::00004007011': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_CMR6H_SPARK_PLUG_4147_SERIES',
      'https://www.alldadelawnmowers.com/ngk-spark-plug-cmr6h-fits-many-models.html'
    ],
    evidence_reason: 'Confirmed NGK CMR6H (0000 400 7011) spark plug for STIHL 4147-series engines including FS 251.'
  },

  // SP 452 & SP 482 (STIHL Service Kit 4147 007 4101 & OEM cross-references)
  'sp_452::41471410300': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_SERVICE_KIT_4147_007_4101',
      'https://www.verdefacile.eu/gb/accessories-and-spare-parts-for-olive-harvesters-and-shakers/2474-stihl-service-kit-for-stihl-sp-452-and-sp-482-shakers-8003522528627.html',
      'https://www.dlastore.com/air-filter-for-stihl-fr410-fr460-fs240-fs260-fs360-fs410-fs460-sp452-sp482.html'
    ],
    evidence_reason: 'Confirmed OEM Air Filter 4147 141 0300 (included in STIHL Service Kit 4147 007 4101) for SP 452.'
  },
  'sp_452::41471602000': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:gardenhirespares_4147_160_2000',
      'https://www.gardenhirespares.co.uk/st4147-160-2000-genuine-stihl-clutch-4147-160-2000.html',
      'https://dittagiannuzzoangelo.it/en/products/filtro-aria-codice-4180-141-0300-copia-2',
      'https://www.hermanosdiaz.es/tienda/Jgo-zapatas-y-muelles-de-embrague-desbrozadora-stihl-Stihl-41471602000_8857273_gp'
    ],
    evidence_reason: 'Confirmed OEM Clutch 4147 160 2000 compatibility for STIHL SP 452 by multiple independent STIHL parts dealers (GardenHireSpares, Ditta Giannuzzo Angelo, Hermanos Diaz).'
  },
  'sp_452::00004007011': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_SERVICE_KIT_4147_007_4101',
      'https://www.verdefacile.eu/gb/accessories-and-spare-parts-for-olive-harvesters-and-shakers/2474-stihl-service-kit-for-stihl-sp-452-and-sp-482-shakers-8003522528627.html'
    ],
    evidence_reason: 'Confirmed NGK CMR6H Spark Plug 0000 400 7011 (included in STIHL Service Kit 4147 007 4101) for SP 452.'
  },
  'sp_482::41471410300': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_SERVICE_KIT_4147_007_4101',
      'https://www.verdefacile.eu/gb/accessories-and-spare-parts-for-olive-harvesters-and-shakers/2474-stihl-service-kit-for-stihl-sp-452-and-sp-482-shakers-8003522528627.html',
      'https://www.dlastore.com/air-filter-for-stihl-fr410-fr460-fs240-fs260-fs360-fs410-fs460-sp452-sp482.html'
    ],
    evidence_reason: 'Confirmed OEM Air Filter 4147 141 0300 (included in STIHL Service Kit 4147 007 4101) for SP 482.'
  },
  'sp_482::41471602000': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:gardenhirespares_4147_160_2000',
      'https://www.gardenhirespares.co.uk/st4147-160-2000-genuine-stihl-clutch-4147-160-2000.html',
      'https://www.hermanosdiaz.es/tienda/Jgo-zapatas-y-muelles-de-embrague-desbrozadora-stihl-Stihl-41471602000_8857273_gp'
    ],
    evidence_reason: 'Confirmed OEM Clutch 4147 160 2000 compatibility for STIHL SP 482 by multiple independent STIHL parts dealers (GardenHireSpares, Hermanos Diaz).'
  },
  'sp_482::00004007011': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_SERVICE_KIT_4147_007_4101',
      'https://www.verdefacile.eu/gb/accessories-and-spare-parts-for-olive-harvesters-and-shakers/2474-stihl-service-kit-for-stihl-sp-452-and-sp-482-shakers-8003522528627.html'
    ],
    evidence_reason: 'Confirmed NGK CMR6H Spark Plug 0000 400 7011 (included in STIHL Service Kit 4147 007 4101) for SP 482.'
  },

  // AP 300 S & AP 500 S AP-system carrying/holster/bag accessories
  'ap_300_s::48504900400': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_CARRYING_SYSTEM_4850_490_0400',
      'https://www.radmoretucker.co.uk/shop/garden-machinery/cordless-accessories/stihl-ap-battery-carrying-system/'
    ],
    evidence_reason: 'Confirmed STIHL AP Carrying System 4850 490 0400 holds two STIHL AP batteries (including AP 300 S).'
  },
  'ap_300_s::48504405101': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_HOLSTER_4850_440_5101',
      'https://www.stihlshop.co.nz/stihl-ap-bag-with-cable.html'
    ],
    evidence_reason: 'Confirmed STIHL AP Holster with connecting cable 4850 440 5101 for AP-system batteries including AP 300 S.'
  },
  'ap_300_s::48504910101': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_BATTERY_BAG_4850_491_0101',
      'https://www.lsengineers.co.uk/bag-for-stihl-batterybelts-4850-491-0101.html'
    ],
    evidence_reason: 'Confirmed STIHL AP Battery Belt Bag 4850 491 0101 carries AP-system batteries including AP 300 S.'
  },
  'ap_300_s::48504900500': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_BELT_HARNESS_4850_490_0500',
      'https://www.lsengineers.co.uk/ap-battery-belt-with-harness-oem-no-4850-490-0500.html'
    ],
    evidence_reason: 'Confirmed STIHL AP Battery Belt with Harness 4850 490 0500 for AP-system battery operation.'
  },
  'ap_500_s::48504900400': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_CARRYING_SYSTEM_4850_490_0400',
      'https://www.radmoretucker.co.uk/shop/garden-machinery/cordless-accessories/stihl-ap-battery-carrying-system/'
    ],
    evidence_reason: 'Confirmed STIHL AP Carrying System 4850 490 0400 holds two STIHL AP batteries (including AP 500 S).'
  },
  'ap_500_s::48504405101': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_HOLSTER_4850_440_5101',
      'https://www.stihlshop.co.nz/stihl-ap-bag-with-cable.html'
    ],
    evidence_reason: 'Confirmed STIHL AP Holster with connecting cable 4850 440 5101 explicitly compatible with AP 500 S.'
  },
  'ap_500_s::48504910101': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_BATTERY_BAG_4850_491_0101',
      'https://www.lsengineers.co.uk/bag-for-stihl-batterybelts-4850-491-0101.html'
    ],
    evidence_reason: 'Confirmed STIHL AP Battery Belt Bag 4850 491 0101 carries AP-system batteries including AP 500 S.'
  },
  'ap_500_s::48504900500': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'STIHL_AP_BELT_HARNESS_4850_490_0500',
      'https://www.lsengineers.co.uk/ap-battery-belt-with-harness-oem-no-4850-490-0500.html'
    ],
    evidence_reason: 'Confirmed STIHL AP Battery Belt with Harness 4850 490 0500 for AP-system battery operation.'
  },

  // AR 3000 L (AR-3000-L-Onderdelen-tekening.pdf + L&S Engineers)
  'ar_3000_l::48714901200': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_AR_3000_L_NL:buitengereedschap_pdf',
      'https://buitengereedschap.nl/wp-content/uploads/AR-3000-L-Onderdelen-tekening.pdf'
    ],
    evidence_reason: 'Confirmed in AR 3000 L official parts drawing (Schouderriem links 4871 490 1200).'
  },
  'ar_3000_l::48714901300': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_AR_3000_L_NL:buitengereedschap_pdf',
      'https://buitengereedschap.nl/wp-content/uploads/AR-3000-L-Onderdelen-tekening.pdf'
    ],
    evidence_reason: 'Confirmed in AR 3000 L official parts drawing (Schouderriem rechts 4871 490 1300).'
  },
  'ar_3000_l::48714900300': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_AR_3000_L_NL:buitengereedschap_pdf_pos22',
      'https://buitengereedschap.nl/wp-content/uploads/AR-3000-L-Onderdelen-tekening.pdf',
      'https://newgardenstore.eu/en/various-accessories/127274-ORIGINAL-STIHL-belt-4871-490-0300.html'
    ],
    evidence_reason: 'Confirmed in AR 3000 L parts drawing pos. 22 (Heupgordel / Lap belt 4871 490 0300).'
  },
  'ar_3000_l::48710071001': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_AR_3000_L_SET_NL:buitengereedschap_pdf_pos16',
      'https://buitengereedschap.nl/wp-content/uploads/AR-3000-L-Set-Onderdelen-tekening.pdf'
    ],
    evidence_reason: 'Confirmed in AR 3000 L parts drawing pos. 16 (Set veren / Springs kit 4871 007 1001).'
  },
  'ar_3000_l::48718200800': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:lsengineers_ar3000l_joint',
      'https://www.lsengineers.co.uk/joint-genuine-stihl-part-oem-no-4871-820-0800.html'
    ],
    evidence_reason: 'Confirmed OEM Joint 4871 820 0800 for STIHL AR 3000 L and AR 2000 L.'
  },

  // HOS (5202* grinding wheels & dressing stone documented for HOS + USG)
  'hos::52027507000': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:lsengineers_hos_usg_52027507000',
      'https://www.lsengineers.co.uk/shaped-grinding-wheel-for-stihl-hos-usg-part-no-5202-750-7000.html'
    ],
    evidence_reason: 'Confirmed OEM Shaped Grinding Wheel 5202 750 7000 for STIHL HOS and USG.'
  },
  'hos::52027507002': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:lsengineers_hos_usg_52027507002',
      'https://www.lsengineers.co.uk/shaped-grinding-wheel-for-stihl-hos-usg-part-no-5202-750-7002.html'
    ],
    evidence_reason: 'Confirmed OEM Grinding Wheel 5202 750 7002 for STIHL HOS and USG.'
  },
  'hos::52027507010': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:lsengineers_hos_usg_52027507010',
      'https://www.lsengineers.co.uk/shaped-grinding-wheel-for-stihl-usg-hos-part-no-5202-750-7010.html'
    ],
    evidence_reason: 'Confirmed OEM Shaped Grinding Wheel 5202 750 7010 for STIHL HOS and USG.'
  },
  'hos::52027507020': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:lsengineers_hos_usg_52027507020',
      'https://www.lsengineers.co.uk/shaped-grinding-wheel-for-stihl-hos-usg-part-no-5202-750-7020.html'
    ],
    evidence_reason: 'Confirmed OEM Shaped Grinding Wheel 5202 750 7020 for STIHL HOS and USG.'
  },
  'hos::52028936000': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:lsengineers_hos_usg_52028936000',
      'https://www.lsengineers.co.uk/dressing-stone-for-stihl-hos-usg-part-no-5202-893-6000.html'
    ],
    evidence_reason: 'Confirmed OEM Dressing Stone 5202 893 6000 for STIHL HOS and USG.'
  },

  // USG (5203* electrical parts + REJECTED HOS-only motor arm)
  'usg::52034350805': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'OEM_DEALER_IPL:lsengineers_usg_52034350805',
      'https://www.lsengineers.co.uk/on-off-switch-for-stihl-usg-usg-part-no-5203-435-0805.html'
    ],
    evidence_reason: 'Confirmed OEM On-Off Switch 5203 435 0805 for STIHL USG and HOS.'
  },
  'usg::52034401800': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_USG_STUECKLISTE:ersatzteil_shop24_usg_pdf',
      'https://www.gardenhirespares.co.uk/menu-parts-diagrams/stihl-parts-breakdowns/stihl-chainsaw-parts-diagrams/stihl-chainsaw-accessories/stihl-chain-sharpener-parts/usg-sharpeners.html'
    ],
    evidence_reason: 'Confirmed in STIHL USG parts list (Fassung / Socket 5203 440 1800).'
  },
  'usg::52034482003': {
    compatibility_status: 'VERIFIED',
    evidence_sources: [
      'IPL_USG_STUECKLISTE:ersatzteil_shop24_usg_pdf',
      'https://www.motoruf.de/n/ersatzteillisten.html?id=701350'
    ],
    evidence_reason: 'Confirmed in STIHL USG parts list (Kabelverschraubung / Cable gland 5203 448 2003).'
  },
  'usg::52027501701': {
    compatibility_status: 'REJECTED',
    evidence_sources: [
      'OEM_MISMATCH_HOS_VS_USG:mowpart',
      'https://mowpart.com/motor-arm-usg-5203-750-1701-5203-750-1701/'
    ],
    evidence_reason: 'Part 5202 750 1701 is the Motor Arm for HOS only; STIHL USG requires Motor Arm 5203 750 1701.'
  }
};

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJson(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function hasNonPrefixEvidence(entry) {
  const sources = Array.isArray(entry?.evidence_sources) ? entry.evidence_sources : [];
  return sources.some((s) => !String(s).startsWith('PREFIX_SERIES_ONLY:'));
}

function classifyCandidate(modelId, pn, part, fitmentRows, existingEntry) {
  const docKey = `${modelId}::${pn}`;
  const docRule = DOCUMENTARY_EVIDENCE[docKey];

  // Preserve previously confirmed VERIFIED/REJECTED documentary evidence on re-import
  if (
    existingEntry &&
    (existingEntry.compatibility_status === 'VERIFIED' || existingEntry.compatibility_status === 'REJECTED') &&
    hasNonPrefixEvidence(existingEntry)
  ) {
    const baseSources = (existingEntry.evidence_sources || []).filter((s) => !(docRule && String(s).includes('ebay.com')));
    const mergedSources = docRule
      ? Array.from(new Set([...baseSources, ...docRule.evidence_sources]))
      : existingEntry.evidence_sources;
    return {
      compatibility_status: existingEntry.compatibility_status,
      fitment_scope: existingEntry.compatibility_status === 'VERIFIED' ? 'BASE_MODEL_CONFIRMED' : 'REJECTED',
      evidence_sources: mergedSources,
      evidence_reason: docRule ? docRule.evidence_reason : existingEntry.evidence_reason,
      verified_at: existingEntry.verified_at || null
    };
  }

  // Apply explicit SERIAL-4 documentary recovery if present
  if (docRule) {
    return {
      compatibility_status: docRule.compatibility_status,
      fitment_scope: docRule.compatibility_status === 'VERIFIED' ? 'BASE_MODEL_CONFIRMED' : 'REJECTED',
      evidence_sources: docRule.evidence_sources,
      evidence_reason: docRule.evidence_reason
    };
  }

  const partName = String(part?.part_name || '');
  const upperName = partName.toUpperCase();
  const fitModels = new Set(fitmentRows.map((r) => r.canonical_model_id));

  if (modelId === 'hos') {
    if (fitModels.has('hos_sharpeners')) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: ['SQLITE_MODEL_PART_FITMENTS:hos_sharpeners'],
        evidence_reason: 'Confirmed by canonical model_part_fitments on hos_sharpeners.'
      };
    }
    return {
      compatibility_status: 'NEEDS_EVIDENCE',
      fitment_scope: 'NEEDS_EVIDENCE',
      evidence_sources: ['PREFIX_SERIES_ONLY:5202', ...Array.from(fitModels).map((m) => `OTHER_MODEL_FITMENT:${m}`)],
      evidence_reason: '5202 prefix part requires HOS documentary confirmation.'
    };
  }

  if (modelId === 'usg') {
    if (fitModels.has('usg_sharpeners')) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: ['SQLITE_MODEL_PART_FITMENTS:usg_sharpeners'],
        evidence_reason: 'Confirmed by canonical model_part_fitments on usg_sharpeners.'
      };
    }
    if (/\bUSG\b/i.test(partName)) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: [`CATALOG_PART_NAME_EXPLICIT:${partName}`],
        evidence_reason: 'Explicitly named for STIHL USG in canonical parts catalog.'
      };
    }
    return {
      compatibility_status: 'NEEDS_EVIDENCE',
      fitment_scope: 'NEEDS_EVIDENCE',
      evidence_sources: ['PREFIX_SERIES_ONLY:5202_5203'],
      evidence_reason: 'Shared 5202/5203 prefix without explicit usg_sharpeners fitment or model-specific naming.'
    };
  }

  if (modelId === 'ap_300_s') {
    if (upperName.includes('AP 300 S')) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: [`CATALOG_PART_NAME_EXPLICIT:${partName}`, ...Array.from(fitModels).map((m) => `SQLITE_MODEL_PART_FITMENTS:${m}`)],
        evidence_reason: 'Part is explicitly the STIHL AP 300 S battery in the canonical catalog.'
      };
    }
    if (pn === '48506020900' && fitModels.has('ap_300')) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: ['SQLITE_MODEL_PART_FITMENTS:ap_300', 'SQLITE_MODEL_PART_FITMENTS:ap_500'],
        evidence_reason: 'Universal STIHL AP battery slot cover confirmed across AP 100/200/300/500 family.'
      };
    }
    return {
      compatibility_status: 'NEEDS_EVIDENCE',
      fitment_scope: 'NEEDS_EVIDENCE',
      evidence_sources: ['PREFIX_SERIES_ONLY:4850'],
      evidence_reason: '4850 AP-system component without direct AP 300 S unit fitment proof.'
    };
  }

  if (modelId === 'ap_500_s') {
    const ap500sRow = fitmentRows.find((r) => r.canonical_model_id === 'ap_500' && r.variant_key === 's');
    if (ap500sRow) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: ['SQLITE_MODEL_PART_FITMENTS:ap_500:s', ap500sRow.source_url || 'sparepartsworld'],
        evidence_reason: 'Confirmed by canonical EXACT_CONFIGURATION fitment on ap_500 variant s (AP 500 S).'
      };
    }
  }

  if (modelId === 'ar_3000_l') {
    if (pn === '48714006510' || upperName.includes('AR 2000 L')) {
      return {
        compatibility_status: 'REJECTED',
        fitment_scope: 'REJECTED',
        evidence_sources: [`CATALOG_PART_NAME_MISMATCH:${partName}`, 'SQLITE_MODEL_PART_FITMENTS:ar_2000'],
        evidence_reason: 'Part 48714006510 is specifically the AR 2000 L battery (fits ar_2000 only), not AR 3000 L.'
      };
    }
    if (upperName.includes('AR 3000 L')) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: [`CATALOG_PART_NAME_EXPLICIT:${partName}`, 'SQLITE_MODEL_PART_FITMENTS:ar_3000'],
        evidence_reason: 'Part is explicitly the STIHL AR 3000 L battery.'
      };
    }
    if (/\bAR L\b/i.test(partName) && fitModels.has('ar_3000')) {
      return {
        compatibility_status: 'VERIFIED',
        fitment_scope: 'BASE_MODEL_CONFIRMED',
        evidence_sources: [`CATALOG_PART_NAME_EXPLICIT:${partName}`, 'SQLITE_MODEL_PART_FITMENTS:ar_3000'],
        evidence_reason: 'Explicit AR L series component confirmed on canonical ar_3000 fitments.'
      };
    }
    return {
      compatibility_status: 'NEEDS_EVIDENCE',
      fitment_scope: 'NEEDS_EVIDENCE',
      evidence_sources: ['PREFIX_SERIES_ONLY:4871'],
      evidence_reason: '4871 prefix part without explicit AR 3000 L / AR L designation proof.'
    };
  }

  return {
    compatibility_status: 'NEEDS_EVIDENCE',
    fitment_scope: 'NEEDS_EVIDENCE',
    evidence_sources: ['PREFIX_SERIES_ONLY:4147'],
    evidence_reason: 'Shared 4147 series prefix (also used by FS 240/260/360/410/460); model-specific FS 251 proof is required before confirming compatibility.'
  };
}

function ensureEntry(modelsInput, modelId, partNumber, sectionKey, sectionName) {
  if (!Array.isArray(modelsInput[modelId])) {
    modelsInput[modelId] = [];
  }
  if (!modelsInput[modelId].some((e) => e.part_number === partNumber)) {
    modelsInput[modelId].push({
      fitment_id: `serial4_stihl_${modelId}_${partNumber}`,
      part_number: partNumber,
      canonical_model_id: modelId,
      variant_key: 'base',
      section_key: sectionKey,
      section_name: sectionName,
      fitment_scope: 'BASE_MODEL_CONFIRMED',
      source_id: 'SERIAL4_DOCUMENTARY_FITMENT_RECOVERY',
      source_evidence_status: 'DOCUMENTARY_VERIFIED'
    });
  }
}

export function measureProductionCoverage(snapshotPayload, updatedModels, catalogMap) {
  const snapshot = buildProductionSnapshot(snapshotPayload);
  const assessment = assessProductionSnapshot(snapshot, { maxAgeHours: 24 });
  const isReliable = Boolean(snapshot.available && assessment.reliable);

  const dedupMap = new Map();
  for (const [modelId, entries] of Object.entries(updatedModels)) {
    for (const entry of entries) {
      if (entry.compatibility_status === 'REJECTED') continue;
      const pn = entry.part_number;
      if (!dedupMap.has(pn)) {
        const part = catalogMap.get(pn);
        let nlBuyable = null;
        let deBuyable = null;
        let deliveryMarkets = [];
        let activeMarketplaces = [];

        if (isReliable) {
          const deliverySet = snapshot.delivery_parts instanceof Map ? (snapshot.delivery_parts.get(pn) || new Set()) : null;
          const mpsSet = snapshot.parts.get(pn) || new Set();
          activeMarketplaces = Array.from(mpsSet).sort();
          if (deliverySet) {
            nlBuyable = deliverySet.has('nl');
            deBuyable = deliverySet.has('de');
            deliveryMarkets = Array.from(deliverySet).sort();
          } else {
            nlBuyable = activeMarketplaces.some((m) => m.endsWith('.nl'));
            deBuyable = activeMarketplaces.some((m) => m.endsWith('.de'));
            deliveryMarkets = [
              ...(nlBuyable ? ['nl'] : []),
              ...(deBuyable ? ['de'] : [])
            ];
          }
        }

        let marketState = 'UNKNOWN';
        if (isReliable) {
          if (nlBuyable && deBuyable) marketState = 'BOTH_MARKETS_BUYABLE';
          else if (nlBuyable) marketState = 'NL_ONLY_MISSING_DE';
          else if (deBuyable) marketState = 'DE_ONLY_MISSING_NL';
          else marketState = 'NO_BUY_LINK_ANYWHERE';
        }

        dedupMap.set(pn, {
          part_number: pn,
          part_name: part?.part_name || pn,
          production_measurement_status: isReliable ? 'MEASURED' : 'UNKNOWN',
          market_coverage_state: marketState,
          buyable_any: isReliable ? Boolean(nlBuyable || deBuyable) : null,
          nl_buyable: nlBuyable,
          de_buyable: deBuyable,
          delivery_markets: deliveryMarkets,
          active_marketplaces: activeMarketplaces,
          has_verified_model_relation: false,
          model_relations: []
        });
      }
      const item = dedupMap.get(pn);
      if (entry.compatibility_status === 'VERIFIED') {
        item.has_verified_model_relation = true;
      }
      item.model_relations.push({
        canonical_model_id: modelId,
        model_name: MODEL_NAMES[modelId] || modelId.toUpperCase(),
        variant_key: entry.variant_key || 'base',
        compatibility_status: entry.compatibility_status,
        fitment_scope: entry.fitment_scope
      });
    }
  }

  const allDedupParts = Array.from(dedupMap.values()).sort((a, b) => {
    if (a.has_verified_model_relation !== b.has_verified_model_relation) {
      return a.has_verified_model_relation ? -1 : 1;
    }
    return a.part_number.localeCompare(b.part_number);
  });

  if (!isReliable) {
    return {
      isReliable: false,
      snapshot,
      assessment,
      allDedupParts,
      bothMarketsParts: [],
      nlOnlyParts: [],
      deOnlyParts: [],
      neitherMarketParts: [],
      missingNlQueue: [],
      missingDeQueue: [],
      missingAnyQueue: []
    };
  }

  const bothMarketsParts = allDedupParts.filter((p) => p.nl_buyable && p.de_buyable);
  const nlOnlyParts = allDedupParts.filter((p) => p.nl_buyable && !p.de_buyable);
  const deOnlyParts = allDedupParts.filter((p) => !p.nl_buyable && p.de_buyable);
  const neitherMarketParts = allDedupParts.filter((p) => !p.nl_buyable && !p.de_buyable);
  const missingNlQueue = allDedupParts.filter((p) => !p.nl_buyable);
  const missingDeQueue = allDedupParts.filter((p) => !p.de_buyable);
  const missingAnyQueue = allDedupParts.filter((p) => !p.nl_buyable || !p.de_buyable);

  return {
    isReliable: true,
    snapshot,
    assessment,
    allDedupParts,
    bothMarketsParts,
    nlOnlyParts,
    deOnlyParts,
    neitherMarketParts,
    missingNlQueue,
    missingDeQueue,
    missingAnyQueue
  };
}

function main() {
  const nowIso = new Date().toISOString();
  const assocDoc = readJson(ASSOC_PATH);
  const catRaw = readJson(CATALOG_PATH);
  const catalog = Array.isArray(catRaw) ? catRaw : (catRaw.parts || Object.values(catRaw));
  const catalogMap = new Map(catalog.filter((p) => p && p.part_number).map((p) => [p.part_number, p]));

  const db = new Database(DB_SQLITE_PATH, { readonly: true });
  const fitmentStmt = db.prepare(
    'SELECT canonical_model_id, variant_key, fitment_scope, source_id, source_url FROM model_part_fitments WHERE part_number = ?'
  );

  const modelsInput = assocDoc.models || {};
  // Additive verified fitments recovered in SERIAL-3 / SERIAL-4
  ensureEntry(modelsInput, 'ap_500_s', '48506020900', 'serie_ea01', 'AP 500 S Onderdelen');
  ensureEntry(modelsInput, 'ap_500_s', '48504900400', 'serie_ea01', 'AP 500 S Onderdelen');
  ensureEntry(modelsInput, 'ap_500_s', '48504405101', 'serie_ea01', 'AP 500 S Onderdelen');
  ensureEntry(modelsInput, 'ap_500_s', '48504910101', 'serie_ea01', 'AP 500 S Onderdelen');
  ensureEntry(modelsInput, 'ap_500_s', '48504900500', 'serie_ea01', 'AP 500 S Onderdelen');

  ensureEntry(modelsInput, 'fs_251', '00004007011', 'serie_4147', 'Serie 4147 Onderdelen');

  ensureEntry(modelsInput, 'sp_452', '41471410300', 'serie_vb01', 'SP 452 Onderdelen');
  ensureEntry(modelsInput, 'sp_452', '41471602000', 'serie_vb01', 'SP 452 Onderdelen');
  ensureEntry(modelsInput, 'sp_452', '00004007011', 'serie_vb01', 'SP 452 Onderdelen');

  ensureEntry(modelsInput, 'sp_482', '41471410300', 'serie_vb01', 'SP 482 Onderdelen');
  ensureEntry(modelsInput, 'sp_482', '41471602000', 'serie_vb01', 'SP 482 Onderdelen');
  ensureEntry(modelsInput, 'sp_482', '00004007011', 'serie_vb01', 'SP 482 Onderdelen');

  const updatedModels = {};
  const summaryByModel = {};
  const totals = { total: 0, VERIFIED: 0, NEEDS_EVIDENCE: 0, REJECTED: 0 };

  for (const [modelId, entries] of Object.entries(modelsInput)) {
    const modelSummary = { total: 0, VERIFIED: 0, NEEDS_EVIDENCE: 0, REJECTED: 0 };
    updatedModels[modelId] = (entries || []).map((entry) => {
      const pn = entry.part_number;
      const part = catalogMap.get(pn);
      const fitmentRows = fitmentStmt.all(pn);
      const result = classifyCandidate(modelId, pn, part, fitmentRows, entry);

      totals.total += 1;
      totals[result.compatibility_status] += 1;
      modelSummary.total += 1;
      modelSummary[result.compatibility_status] += 1;

      return {
        ...entry,
        compatibility_status: result.compatibility_status,
        fitment_scope: result.fitment_scope,
        evidence_sources: result.evidence_sources,
        evidence_reason: result.evidence_reason,
        verified_at: result.verified_at || nowIso
      };
    });
    summaryByModel[modelId] = modelSummary;
  }

  writeJson(ASSOC_PATH, {
    schema_version: '2.1',
    generated_at: nowIso,
    note: 'SERIAL-4 documentary fitment recovery & verified associations; preserves all 399 SERIAL-2 candidates plus additive verified recoveries while keeping 181,394 canonical model_part_fitments intact.',
    summary: {
      totals,
      by_model: summaryByModel
    },
    models: updatedModels
  });

  let liveSnapshotPayload = null;
  if (fs.existsSync(LIVE_SNAPSHOT_PATH)) {
    liveSnapshotPayload = readJson(LIVE_SNAPSHOT_PATH);
  }
  const coverage = measureProductionCoverage(liveSnapshotPayload, updatedModels, catalogMap);
  const dedupLookup = new Map(coverage.allDedupParts.map((p) => [p.part_number, p]));

  const perModelCoverage = Object.entries(updatedModels).map(([modelId, entries]) => {
    const activeEntries = entries.filter((e) => e.compatibility_status !== 'REJECTED');
    const uniquePns = Array.from(new Set(activeEntries.map((e) => e.part_number)));
    const verifiedPns = Array.from(
      new Set(entries.filter((e) => e.compatibility_status === 'VERIFIED').map((e) => e.part_number))
    );
    const nlCount = coverage.isReliable ? uniquePns.filter((pn) => dedupLookup.get(pn)?.nl_buyable).length : null;
    const deCount = coverage.isReliable ? uniquePns.filter((pn) => dedupLookup.get(pn)?.de_buyable).length : null;
    const verifiedNlCount = coverage.isReliable ? verifiedPns.filter((pn) => dedupLookup.get(pn)?.nl_buyable).length : null;
    const verifiedDeCount = coverage.isReliable ? verifiedPns.filter((pn) => dedupLookup.get(pn)?.de_buyable).length : null;
    return {
      canonical_model_id: `stihl_${modelId}`,
      model_name: MODEL_NAMES[modelId] || modelId.toUpperCase(),
      total_candidate_parts: uniquePns.length,
      verified_parts_count: verifiedPns.length,
      needs_evidence_parts_count: entries.filter((e) => e.compatibility_status === 'NEEDS_EVIDENCE').length,
      rejected_parts_count: entries.filter((e) => e.compatibility_status === 'REJECTED').length,
      production_measurement_status: coverage.isReliable ? 'MEASURED' : 'UNKNOWN',
      nl_buyable_parts_count: nlCount,
      de_buyable_parts_count: deCount,
      verified_nl_buyable_count: verifiedNlCount,
      verified_de_buyable_count: verifiedDeCount,
      missing_nl_count: coverage.isReliable ? uniquePns.length - nlCount : null,
      missing_de_count: coverage.isReliable ? uniquePns.length - deCount : null
    };
  });

  const handoffPayload = {
    schema_version: '2.1',
    generated_at: nowIso,
    purpose: 'SERIAL-4 corrected commercial priority queue for Agent 1 (Amazon) and Agent 2 (eBay) using ProductionAdmission.js',
    policy_note: 'No Creators API or eBay API calls used; Compatibility First, Activation First, Route A/B/C and Two-Gate preserved intact.',
    production_snapshot_assessment: {
      available: coverage.snapshot.available,
      reliable: coverage.isReliable,
      reasons: coverage.assessment.reasons,
      generated_at: coverage.assessment.generated_at,
      age_hours: coverage.assessment.age_hours,
      measurement_status: coverage.isReliable ? 'MEASURED' : 'UNKNOWN'
    },
    summary: {
      total_candidate_relations: totals.total,
      verified_relations: totals.VERIFIED,
      needs_evidence_relations: totals.NEEDS_EVIDENCE,
      rejected_relations: totals.REJECTED,
      deduplicated_unique_parts: coverage.allDedupParts.length,
      production_measurement_status: coverage.isReliable ? 'MEASURED' : 'UNKNOWN',
      both_markets_buyable_parts: coverage.isReliable ? coverage.bothMarketsParts.length : null,
      nl_buyable_unique_parts: coverage.isReliable ? (coverage.bothMarketsParts.length + coverage.nlOnlyParts.length) : null,
      de_buyable_unique_parts: coverage.isReliable ? (coverage.bothMarketsParts.length + coverage.deOnlyParts.length) : null,
      nl_only_missing_de_parts: coverage.isReliable ? coverage.nlOnlyParts.length : null,
      de_only_missing_nl_parts: coverage.isReliable ? coverage.deOnlyParts.length : null,
      no_buy_link_anywhere_parts: coverage.isReliable ? coverage.neitherMarketParts.length : null,
      missing_nl_unique_parts: coverage.isReliable ? coverage.missingNlQueue.length : null,
      missing_de_unique_parts: coverage.isReliable ? coverage.missingDeQueue.length : null,
      missing_any_market_unique_parts: coverage.isReliable ? coverage.missingAnyQueue.length : null,
      truncation_applied: false
    },
    per_model_coverage: perModelCoverage,
    agent1_amazon_and_agent2_ebay_full_queue: coverage.missingAnyQueue,
    no_buy_link_anywhere_queue: coverage.neitherMarketParts,
    nl_only_missing_de_queue: coverage.nlOnlyParts,
    de_only_missing_nl_queue: coverage.deOnlyParts,
    missing_nl_queue: coverage.missingNlQueue,
    missing_de_queue: coverage.missingDeQueue,
    both_markets_buyable_parts: coverage.bothMarketsParts,
    unknown_market_parts: coverage.isReliable ? [] : coverage.allDedupParts
  };

  writeJson(SERIAL4_HANDOFF_PATH, handoffPayload);
  writeJson(SERIAL3_HANDOFF_PATH, handoffPayload);
  writeJson(SERIAL2_HANDOFF_PATH, handoffPayload);

  console.log(JSON.stringify({
    totals,
    summaryByModel,
    handoffSummary: handoffPayload.summary,
    perModelCoverage
  }, null, 2));
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isCli) {
  main();
}
