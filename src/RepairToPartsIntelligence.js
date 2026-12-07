/**
 * src/RepairToPartsIntelligence.js
 *
 * Wave 5 — Repair-to-Parts Intelligence (Browser-Safe & Evidence-Grounded)
 *
 * Links verified workshop repair specifications (carburetor designation, spark plug,
 * bore diameter, starter rope, chain pitch/gauge, official service kits, special tools)
 * to 11-digit STIHL OEM part numbers ONLY within documented fitments or explicit OEM
 * documentation (never generating ungrounded compatibility purely from a bare dimension).
 */

import { PartNormalizer } from './parts/PartNormalizer.js';
import { buildPublicEvidenceFieldMap, getSingleValuePublicFact, getPreferredPublicFact } from './publicEvidence.js';
import { VERIFIED_TECH_SPECS_REGISTRY } from './data/verifiedTechSpecsRegistry.js';

const SPARK_PLUG_KNOWN_SKUS = Object.freeze([
  { token: /WSR\s*6\s*F/i, partNumber: '11104007005', label: 'Bosch WSR 6 F bougie' },
  { token: /BPMR\s*7\s*A/i, partNumber: '00004007000', label: 'NGK BPMR 7 A bougie' },
  { token: /CMR\s*6\s*H/i, partNumber: '00004007011', label: 'NGK CMR 6 H bougie' },
  { token: /USR\s*7\s*AC/i, partNumber: '00004007008', label: 'Bosch USR 7 AC bougie' },
  { token: /USR\s*4\s*AC/i, partNumber: '00004007009', label: 'Bosch USR 4 AC bougie' },
  { token: /BMR\s*6\s*A/i, partNumber: '41124007001', label: 'NGK BMR 6 A bougie' }
]);

function flattenModelParts(modelSections = []) {
  const seen = new Map();
  for (const sec of (Array.isArray(modelSections) ? modelSections : [])) {
    for (const part of (Array.isArray(sec.parts) ? sec.parts : [])) {
      const pn = PartNormalizer.normalizePartNumber(part.part_number || part.partNumber);
      if (!pn || seen.has(pn)) continue;
      seen.set(pn, {
        part_number: pn,
        part_number_display: PartNormalizer.formatPartNumber(pn),
        part_name: String(part.part_name || part.partName || '').trim(),
        section_name: sec.section_name || null,
        reference_number: part.reference_number || null,
        href: `/onderdeelnummer/${pn}/`
      });
    }
  }
  return seen;
}

function resolveOfferMeta(partNumber, partName, offerLookup) {
  if (typeof offerLookup !== 'function') return { has_direct_offer: false, marketplace: null, url: `/onderdeelnummer/${partNumber}/` };
  try {
    const res = offerLookup(partNumber, partName) || [];
    const direct = (Array.isArray(res) ? res : [res]).filter(o => o && o.match_type === 'MANUAL_ASIN' || o?.match_type === 'EBAY_ACTIVE');
    const ebay = direct.find(o => o.provider === 'ebay' || o.match_type === 'EBAY_ACTIVE');
    const amz = direct.find(o => o.match_type === 'MANUAL_ASIN');
    const best = amz || ebay || null;
    return {
      has_direct_offer: Boolean(best),
      marketplace: best ? (best.marketplace || (best.provider === 'ebay' ? 'eBay' : 'Amazon')) : null,
      offer_count: direct.length,
      url: best?.url || `/onderdeelnummer/${partNumber}/`
    };
  } catch {
    return { has_direct_offer: false, marketplace: null, url: `/onderdeelnummer/${partNumber}/` };
  }
}

/**
 * Builds structured, strictly grounded Repair-to-Parts links for a model.
 *
 * @param {Object} params
 * @param {string} params.slug
 * @param {Object} [params.technicalSpecs]
 * @param {Object} [params.database]
 * @param {Array<Object>} [params.modelSections] proven model parts sections
 * @param {Function} [params.offerLookup] optional callback `(partNumber, partName) => Offer[]`
 * @returns {Object}
 */
export function buildRepairToPartsLinks({
  slug,
  technicalSpecs = {},
  database = {},
  modelSections = [],
  offerLookup = null
} = {}) {
  const regEntry = VERIFIED_TECH_SPECS_REGISTRY[slug] || null;
  const repairIntel = regEntry?.repair_intelligence || {};
  const publicMap = buildPublicEvidenceFieldMap(slug, database);
  const specs = { ...(regEntry?.fields || {}), ...(technicalSpecs || {}) };
  const provenPartsMap = flattenModelParts(modelSections);
  const provenList = [...provenPartsMap.values()];

  const readSpec = (key) => {
    if (specs[key] != null && specs[key] !== '') return specs[key];
    const f = getSingleValuePublicFact(publicMap[key] || []) || getPreferredPublicFact(publicMap[key] || []);
    return f?.normalized_value ?? f?.value ?? null;
  };

  const links = [];
  const usedKeys = new Set();
  const pushLink = (group, specLabel, specValue, partObj, evidenceNote, requiresProvenFitment = true) => {
    if (!partObj?.part_number) return;
    if (requiresProvenFitment && provenList.length > 0 && !provenPartsMap.has(partObj.part_number)) {
      return;
    }
    const dedupeKey = `${group}::${partObj.part_number}`;
    if (usedKeys.has(dedupeKey)) return;
    usedKeys.add(dedupeKey);

    const offerMeta = resolveOfferMeta(partObj.part_number, partObj.part_name || specLabel, offerLookup);
    links.push({
      group,
      spec_label: specLabel,
      spec_value: String(specValue),
      part_number: partObj.part_number,
      part_number_display: PartNormalizer.formatPartNumber(partObj.part_number),
      part_name: partObj.part_name || specLabel,
      section_name: partObj.section_name || null,
      part_href: `/onderdeelnummer/${partObj.part_number}/`,
      evidence_note: evidenceNote,
      corroborated_by_fitment: provenPartsMap.has(partObj.part_number),
      has_direct_offer: offerMeta.has_direct_offer,
      marketplace: offerMeta.marketplace,
      direct_offer_url: offerMeta.has_direct_offer ? offerMeta.url : null
    });
  };

  // 1. Spark plug -> proven OEM spark plug parts
  const sparkPlugSpec = readSpec('spark_plug');
  const electrodeGap = readSpec('electrode_gap_mm');
  if (sparkPlugSpec) {
    const plugDisplay = electrodeGap ? `${sparkPlugSpec} (${electrodeGap} mm)` : sparkPlugSpec;
    // Match known SKUs first (only if proven fitment when catalog sections loaded, or explicitly matches OEM catalog)
    for (const candidate of SPARK_PLUG_KNOWN_SKUS) {
      if (candidate.token.test(String(sparkPlugSpec))) {
        const provenMatch = provenPartsMap.get(candidate.partNumber);
        if (provenMatch) {
          pushLink('ONDERHOUD_BOUGIE', 'Bougie & elektrodenafstand', plugDisplay, provenMatch, 'Bewezen modelfitment komt overeen met gedocumenteerde bougie.', true);
        }
      }
    }
    // Also pick up any bare spark plug item directly in proven fitments matching sparkPlugSpec tokens (exclude multi-part service kits)
    for (const p of provenList) {
      if (!/\bservice\s*kit\b/i.test(p.part_name) && /\b(?:spark\s*plug|bougie|z[uü]ndkerze|bpmr7a|wsr6f|cmr6h|usr7ac|bmr6a)\b/i.test(p.part_name)) {
        pushLink('ONDERHOUD_BOUGIE', 'Bougie & elektrodenafstand', plugDisplay, p, 'Geregistreerde bougie-fitment voor dit model.', true);
      }
    }
  }

  // 2. Carburetor type -> proven carburetor / diaphragm / repair kits
  const carbSpec = readSpec('carburetor_type');
  if (carbSpec) {
    for (const p of provenList) {
      if (/\b(?:carburett?or|carburateur|vergaser|diaphragm|membraan|repair\s*kit|gasket|pakking|parts\s*kit)\b/i.test(p.part_name)) {
        const sec = String(p.section_name || '');
        if (!sec || /carburett?or|carburateur|vergaser|brandstof|fuel|inlaat/i.test(sec) || /carburett?or|membr|parts\s*kit/i.test(p.part_name)) {
          pushLink('CARBURATEUR_REVISIE', 'Carburateur & revisiedelen', carbSpec, p, 'Gekoppeld aan bewezen modelfitment binnen brandstof-/carburatiesectie.', true);
          if (links.filter(l => l.group === 'CARBURATEUR_REVISIE').length >= 4) break;
        }
      }
    }
  }

  // 3. Bore / Piston / Cylinder -> supporting evidence ONLY within proven fitments!
  const boreMm = readSpec('bore_mm');
  if (boreMm != null) {
    const boreRx = new RegExp(`(?:\\b${String(boreMm).replace('.', '[.,]')}\\s*mm\\b|Ø\\s*${String(boreMm).replace('.', '[.,]')})`, 'i');
    for (const p of provenList) {
      if (/\b(?:cylinder|cilinder|zylinder|piston|zuiger|kolben|ring|veer)\b/i.test(p.part_name)) {
        const hasDimMatch = boreRx.test(p.part_name);
        if (hasDimMatch || links.filter(l => l.group === 'CILINDER_ZUIGER').length < 2) {
          pushLink(
            'CILINDER_ZUIGER',
            'Cilinder & zuiger (ondersteunend)',
            `Boring ${boreMm} mm`,
            p,
            hasDimMatch
              ? `Ondersteunend bewijs: maatvoering (${boreMm} mm) bevestigt bestaande modelfitment.`
              : 'Bewezen cilinder-/zuigerfitment; controleer serienummer/boring op uw machine.',
            true
          );
          if (links.filter(l => l.group === 'CILINDER_ZUIGER').length >= 4) break;
        }
      }
    }
  }

  // 4. Starter rope -> proven starter rope / grip fitments
  const ropeSpec = readSpec('starter_rope_spec');
  if (ropeSpec) {
    for (const p of provenList) {
      if (/\b(?:starter\s*rope|starter\s*cord|startkoord|elastostart|rewind\s*spring)\b/i.test(p.part_name)) {
        pushLink('STARTER_KOORD', 'Startkoord & startinrichting', ropeSpec, p, 'Bewezen startinrichting-fitment bij het gedocumenteerde startkoordformaat.', true);
        if (links.filter(l => l.group === 'STARTER_KOORD').length >= 3) break;
      }
    }
  }

  // 5. Chain pitch & gauge -> proven chain / guide bar / sprocket parts (never sole proof of compatibility!)
  const chainPitch = readSpec('chain_pitch');
  const chainGauge = readSpec('chain_gauge_mm');
  if (chainPitch && chainGauge) {
    const cutLabel = `${chainPitch} / ${chainGauge} mm`;
    for (const p of provenList) {
      if (/\b(?:saw\s*chain|zaagketting|guide\s*bar|zaagblad|sprocket|kettingwiel)\b/i.test(p.part_name)) {
        pushLink(
          'ZAAGGARNITUUR',
          'Zaagketting, blad & kettingwiel',
          cutLabel,
          p,
          `Ondersteunend bij ${cutLabel} — controleer altijd zwaardlengte en aantal aandrijfschakels.`,
          true
        );
        if (links.filter(l => l.group === 'ZAAGGARNITUUR').length >= 4) break;
      }
    }
  }

  // 6. Documented Service Kits (official STIHL Service Kits linked to model)
  for (const kit of (repairIntel.service_kits || [])) {
    if (!kit.part_number) continue;
    pushLink(
      'SERVICE_KIT',
      kit.kit_number ? `STIHL Service Kit ${kit.kit_number}` : 'STIHL Service Kit',
      kit.title || `Onderdeel ${kit.part_number}`,
      { part_number: kit.part_number, part_name: kit.title || `Service Kit ${kit.kit_number || ''}`, section_name: 'Onderhoudsset' },
      'Officiële STIHL-onderhoudsset voor dit model; controleer carburateur-/filteruitvoering voor aankoop.',
      false
    );
  }

  // 7. Special Servicing Tools from STIHL Workshop Manuals
  for (const tool of (repairIntel.special_tools || []).slice(0, 4)) {
    if (!tool.part_number) continue;
    pushLink(
      'SPECIAAL_GEREEDSCHAP',
      'Speciaal werkplaatsgereedschap',
      tool.label || tool.part_number,
      { part_number: tool.part_number, part_name: tool.label || `STIHL Speciaal Gereedschap ${tool.part_number}`, section_name: 'Werkplaatsgereedschap' },
      `Genoemd in werkplaatshandboek (${tool.source_doc || 'RA'}).`,
      false
    );
  }

  return {
    slug,
    total_links: links.length,
    direct_buy_links: links.filter(l => l.has_direct_offer).length,
    proven_fitment_links: links.filter(l => l.corroborated_by_fitment).length,
    links
  };
}
