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
import { SERVICE_KITS_REGISTRY } from './data/serviceKitsRegistry.js';

const SPARK_PLUG_KNOWN_SKUS = Object.freeze([
  { token: /WSR\s*6\s*F/i, partNumber: '11104007005', label: 'Bosch WSR 6 F bougie' },
  { token: /BPMR\s*7\s*A/i, partNumber: '00004007000', label: 'NGK BPMR 7 A bougie' },
  { token: /CMR\s*6\s*H/i, partNumber: '00004007011', label: 'NGK CMR 6 H bougie' },
  { token: /USR\s*7\s*AC/i, partNumber: '00004007008', label: 'Bosch USR 7 AC bougie' },
  { token: /USR\s*4\s*AC/i, partNumber: '00004007009', label: 'Bosch USR 4 AC bougie' },
  { token: /BMR\s*6\s*A/i, partNumber: '41124007001', label: 'NGK BMR 6 A bougie' }
]);

function flattenModelParts(modelSections = [], locale = 'nl-NL') {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  const partPrefix = isGerman ? '/de/ersatzteil/' : '/onderdeelnummer/';
  const seen = new Map();
  for (const sec of (Array.isArray(modelSections) ? modelSections : [])) {
    for (const part of (Array.isArray(sec.parts) ? sec.parts : [])) {
      const pn = PartNormalizer.normalizePartNumber(part.part_number || part.partNumber);
      if (!pn || seen.has(pn)) continue;
      const rawName = String(
        (isGerman ? (part.part_name_de || part.part_name_raw || part.part_name || part.partName) : null)
        || part.part_name_normalized
        || part.part_name
        || part.partName
        || ''
      ).trim();
      seen.set(pn, {
        part_number: pn,
        part_number_display: PartNormalizer.formatPartNumber(pn),
        part_name: rawName,
        section_name: sec.section_name || null,
        reference_number: part.reference_number || null,
        href: `${partPrefix}${pn}/`
      });
    }
  }
  return seen;
}

function classifyOfferOrigin(offer, locale = 'nl-NL') {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  if (!offer || typeof offer !== 'object') {
    return { is_genuine_oem: false, oem_label: 'Aftermarket', brand: null };
  }
  const brand = offer.brand || offer.seller_brand || null;
  const title = String(offer.title || '');
  const oemClass = String(offer.oem_brand_classification || '').toUpperCase();
  const isGenuine =
    oemClass === 'GENUINE_STIHL' ||
    /^stihl$/i.test(String(brand || '').trim()) ||
    /\b(?:original\s+stihl|origineel\s+stihl|genuine\s+stihl)\b/i.test(title);
  return {
    is_genuine_oem: isGenuine,
    oem_label: isGenuine
      ? (isGerman ? 'Original STIHL' : 'Origineel STIHL')
      : (brand ? `Aftermarket (${brand})` : 'Aftermarket'),
    brand: brand || (isGenuine ? 'STIHL' : null)
  };
}

function resolveOfferMeta(partNumber, partName, offerLookup, locale = 'nl-NL') {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  const fallbackHref = `${isGerman ? '/de/ersatzteil/' : '/onderdeelnummer/'}${partNumber}/`;
  const defaultMarketplace = isGerman ? 'ebay.de' : 'ebay.nl';
  const defaultAmazonMarketplace = isGerman ? 'amazon.de' : 'amazon.nl';
  if (typeof offerLookup !== 'function') {
    return { has_direct_offer: false, marketplace: null, offer_count: 0, url: fallbackHref, available_offers: [] };
  }
  try {
    const res = offerLookup(partNumber, partName) || [];
    const direct = (Array.isArray(res) ? res : [res]).filter(
      o => o && (o.is_direct === true || o.match_type === 'MANUAL_ASIN' || o.match_type === 'EBAY_ACTIVE')
    );
    const seenMp = new Set();
    const availableOffers = [];
    for (const o of direct) {
      const provider = o.provider || (o.match_type === 'EBAY_ACTIVE' ? 'ebay' : 'amazon');
      const marketplace = o.marketplace || (provider === 'ebay' ? defaultMarketplace : defaultAmazonMarketplace);
      const dedupeKey = `${provider}::${marketplace}::${o.asin || o.item_id || o.url}`;
      if (seenMp.has(dedupeKey) || !o.url) continue;
      seenMp.add(dedupeKey);
      const origin = classifyOfferOrigin(o, locale);
      availableOffers.push({
        provider,
        marketplace,
        is_direct: true,
        offer_type: o.offer_type || o.match_type,
        match_type: o.match_type || o.offer_type,
        package_class: o.package_class || null,
        cta_label: o.cta_label || null,
        shipping_status_de: o.shipping_status_de || null,
        last_shipping_verified_de: o.last_shipping_verified_de || null,
        asin: o.asin || null,
        item_id: o.item_id || null,
        title: o.title || null,
        url: o.url,
        price_eur: o.price_eur ?? null,
        is_genuine_oem: origin.is_genuine_oem,
        oem_brand_classification: o.oem_brand_classification || (origin.is_genuine_oem ? 'GENUINE_STIHL' : 'AFTERMARKET'),
        oem_label: origin.oem_label,
        brand: origin.brand,
        offer_position: availableOffers.length + 1
      });
    }
    const ebay = availableOffers.find(o => o.provider === 'ebay');
    const amz = availableOffers.find(o => o.provider === 'amazon');
    const best = amz || ebay || null;
    return {
      has_direct_offer: Boolean(best),
      marketplace: best ? best.marketplace : null,
      offer_count: availableOffers.length,
      url: best?.url || fallbackHref,
      available_offers: availableOffers
    };
  } catch {
    return { has_direct_offer: false, marketplace: null, offer_count: 0, url: fallbackHref, available_offers: [] };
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
 * @param {string} [params.locale] `'nl-NL'` (default) or `'de-DE'`
 * @returns {Object}
 */
export function buildRepairToPartsLinks({
  slug,
  technicalSpecs = {},
  database = {},
  modelSections = [],
  offerLookup = null,
  locale = 'nl-NL'
} = {}) {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  const partHrefPrefix = isGerman ? '/de/ersatzteil/' : '/onderdeelnummer/';
  const regEntry = VERIFIED_TECH_SPECS_REGISTRY[slug] || null;
  const repairIntel = regEntry?.repair_intelligence || {};
  const publicMap = buildPublicEvidenceFieldMap(slug, database);
  const specs = { ...(regEntry?.fields || {}), ...(technicalSpecs || {}) };
  const provenPartsMap = flattenModelParts(modelSections, locale);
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

    const offerMeta = resolveOfferMeta(partObj.part_number, partObj.part_name || specLabel, offerLookup, locale);
    links.push({
      group,
      spec_label: specLabel,
      spec_value: String(specValue),
      part_number: partObj.part_number,
      part_number_display: PartNormalizer.formatPartNumber(partObj.part_number),
      part_name: partObj.part_name || specLabel,
      section_name: partObj.section_name || null,
      part_href: `${partHrefPrefix}${partObj.part_number}/`,
      evidence_note: evidenceNote,
      corroborated_by_fitment: provenPartsMap.has(partObj.part_number),
      has_direct_offer: offerMeta.has_direct_offer,
      marketplace: offerMeta.marketplace,
      offer_count: offerMeta.offer_count,
      direct_offer_url: offerMeta.has_direct_offer ? offerMeta.url : null,
      available_offers: offerMeta.available_offers || []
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
          pushLink(
            'ONDERHOUD_BOUGIE',
            isGerman ? 'Zündkerze & Elektrodenabstand' : 'Bougie & elektrodenafstand',
            plugDisplay,
            provenMatch,
            isGerman ? 'Belegtes Modell-Fitment stimmt mit der dokumentierten Zündkerze überein.' : 'Bewezen modelfitment komt overeen met gedocumenteerde bougie.',
            true
          );
        }
      }
    }
    // Also pick up any bare spark plug item directly in proven fitments matching sparkPlugSpec tokens (exclude multi-part service kits)
    for (const p of provenList) {
      if (!/\b(?:service\s*kit|onderhouds?set|wartungsset)\b/i.test(p.part_name) && /\b(?:spark\s*plug|bougie|z[uü]ndkerze|bpmr7a|wsr6f|cmr6h|usr7ac|bmr6a)\b/i.test(p.part_name)) {
        pushLink(
          'ONDERHOUD_BOUGIE',
          isGerman ? 'Zündkerze & Elektrodenabstand' : 'Bougie & elektrodenafstand',
          plugDisplay,
          p,
          isGerman ? 'Registriertes Zündkerzen-Fitment für dieses Modell.' : 'Geregistreerde bougie-fitment voor dit model.',
          true
        );
      }
    }
  }

  // 2. Carburetor type -> proven carburetor / diaphragm / repair kits
  const carbSpec = readSpec('carburetor_type');
  if (carbSpec) {
    for (const p of provenList) {
      if (/\b(?:carburett?or|carburateur|vergaser|diaphragm|membraan|regelmembraan|pompmembraan|membran|repair\s*kit|reparatieset|revisieset|reparatursatz|gasket|pakking|dichtung|parts\s*kit|onderdelenset|teilesatz)\b/i.test(p.part_name)) {
        const sec = String(p.section_name || '');
        if (!sec || /carburett?or|carburateur|vergaser|brandstof|kraftstoff|fuel|inlaat/i.test(sec) || /carburett?or|carburateur|vergaser|membr|revisieset|reparatursatz|parts\s*kit|teilesatz/i.test(p.part_name)) {
          pushLink(
            'CARBURATEUR_REVISIE',
            isGerman ? 'Vergaser & Reparatursätze' : 'Carburateur & revisiedelen',
            carbSpec,
            p,
            isGerman ? 'Verknüpft mit belegtem Modell-Fitment in der Baugruppe Kraftstoff/Vergaser.' : 'Gekoppeld aan bewezen modelfitment binnen brandstof-/carburatiesectie.',
            true
          );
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
      if (/\b(?:cylinder|cilinder|zylinder|piston|zuiger|kolben|zuigerveer|kolbenring|piston\s*ring|ring|veer)\b/i.test(p.part_name)) {
        const hasDimMatch = boreRx.test(p.part_name);
        if (hasDimMatch || links.filter(l => l.group === 'CILINDER_ZUIGER').length < 2) {
          pushLink(
            'CILINDER_ZUIGER',
            isGerman ? 'Zylinder & Kolben (unterstützend)' : 'Cilinder & zuiger (ondersteunend)',
            isGerman ? `Bohrung ${boreMm} mm` : `Boring ${boreMm} mm`,
            p,
            hasDimMatch
              ? (isGerman ? `Unterstützender Nachweis: Maßangabe (${boreMm} mm) bestätigt das bestehende Modell-Fitment.` : `Ondersteunend bewijs: maatvoering (${boreMm} mm) bevestigt bestaande modelfitment.`)
              : (isGerman ? 'Belegtes Zylinder-/Kolben-Fitment; Seriennummer und Bohrung stets am Gerät prüfen.' : 'Bewezen cilinder-/zuigerfitment; controleer serienummer/boring op uw machine.'),
            true
          );
          if (links.filter(l => l.group === 'CILINDER_ZUIGER').length >= 4) break;
        }
      }
    }
  }

  // 3b. Crankshaft Bearings & Oil Seals (krukaslagers & keerringen)
  const bearingsSpec = repairIntel.bearings_and_seals;
  const bearingLabel = [
    ...(bearingsSpec?.crankshaft_bearings || []),
    ...(bearingsSpec?.oil_seals || [])
  ].slice(0, 2).join(' · ') || (isGerman ? 'Kurbelwelle & Abdichtung' : 'Krukas & afdichting');
  for (const p of provenList) {
    if (/\b(?:crankshaft\s*bearing|grooved\s*ball\s*bearing|needle\s*(?:cage|bearing)|kogellager|naaldlager|rillenkuge|nadelkranz|nadellager|oil\s*seal|keerring|wellendichtring|simmerring)\b/i.test(p.part_name)) {
      pushLink(
        'KRUKASLAGERS_KEERRINGEN',
        isGerman ? 'Kurbelwellenlager & Wellendichtringe' : 'Krukaslagers & keerringen',
        bearingLabel,
        p,
        isGerman ? 'Belegtes Lager-/Dichtungs-Fitment im Bereich Motor/Kurbelgehäuse.' : 'Bewezen lager-/afdichtingsfitment binnen motor-/carterconstructie.',
        true
      );
      if (links.filter(l => l.group === 'KRUKASLAGERS_KEERRINGEN').length >= 4) break;
    }
  }

  // 3c. Air Filter & Fuel Filter (lucht- en brandstoffilters)
  for (const p of provenList) {
    if (!/\b(?:service\s*kit|onderhouds?set|wartungsset)\b/i.test(p.part_name) && /\b(?:air\s*filter|luchtfilter|luftfilter|vlies-luchtfilter|hd2|fuel\s*filter|brandstoffilter|kraftstofffilter|pickup\s*body|aanzuigkop|saugkopf)\b/i.test(p.part_name)) {
      pushLink(
        'FILTERS_ONDERHOUD',
        isGerman ? 'Luft- & Kraftstofffilter' : 'Lucht- & brandstoffilter',
        isGerman ? 'Regelmäßige Wartung' : 'Periodiek onderhoud',
        p,
        isGerman ? 'Belegtes Filter-Fitment aus dem kanonischen STIHL-Ersatzteilkatalog.' : 'Bewezen filterfitment uit de canonieke STIHL onderdelencatalogus.',
        true
      );
      if (links.filter(l => l.group === 'FILTERS_ONDERHOUD').length >= 4) break;
    }
  }

  // 3d. Ignition Coil / Module (ontsteking)
  for (const p of provenList) {
    if (/\b(?:ignition\s*(?:coil|module)|ontstekingsspoel|ontstekingsmodule|z[uü]ndspule|z[uü]ndmodul)\b/i.test(p.part_name)) {
      pushLink(
        'ONTSTEKING',
        isGerman ? 'Zündspule & Zündmodul' : 'Ontstekingsspoel & -module',
        readSpec('ignition_air_gap_mm') || (isGerman ? 'Zündsystem' : 'Ontstekingssysteem'),
        p,
        isGerman ? 'Belegte Zündkomponente; Seriennummer und Baujahr am Gerät prüfen.' : 'Bewezen ontstekingscomponent; controleer serienummer/bouwjaar.',
        true
      );
      if (links.filter(l => l.group === 'ONTSTEKING').length >= 2) break;
    }
  }

  // 4. Starter rope & rewind starter -> proven starter fitments
  const ropeSpec = readSpec('starter_rope_spec');
  for (const p of provenList) {
    if (/\b(?:starter\s*rope|starter\s*cord|startkoord|anwerfseil|elastostart|rewind\s*spring|startveer|r[uü]ckzugfeder|recoil\s*starter|rewind\s*starter|repeteerstarter|anwerfer|startpal|starter\s*pawl|sperrklinke)\b/i.test(p.part_name)) {
      pushLink(
        'STARTER_KOORD',
        isGerman ? 'Anwerfseil & Anwerfvorrichtung' : 'Startkoord & startinrichting',
        ropeSpec || (isGerman ? 'Anwerfvorrichtung' : 'Startinrichting'),
        p,
        isGerman ? 'Belegtes Startvorrichtungs-Fitment für dieses Modell.' : 'Bewezen startinrichting-fitment voor dit model.',
        true
      );
      if (links.filter(l => l.group === 'STARTER_KOORD').length >= 3) break;
    }
  }

  // 4b. Clutch, Clutch Drum, Chain Brake & Oil Pump Drive (koppeling, kettingrem & oliepomp)
  for (const p of provenList) {
    if (/\b(?:clutch(?!\s*drum\s*kit)|koppeling(?!strommel)|kupplung(?!strommel)|clutch\s*drum|koppelingstrommel|kupplungstrommel|chain\s*brake|kettingrem|kettenbremse|brake\s*band|remband|bremsband|oil\s*pump|oliepomp|ölpumpe|worm\s*gear|wormwiel|schnecke)\b/i.test(p.part_name)) {
      pushLink(
        'KETTINGREM_AANDRIJVING',
        isGerman ? 'Kupplung, Kettenbremse & Ölpumpe' : 'Koppeling, kettingrem & oliepomp',
        isGerman ? 'Antriebs- & Sicherheitssystem' : 'Aandrijf- & veiligheidssysteem',
        p,
        isGerman ? 'Belegte Antriebs- oder Sicherheitskomponente aus dem kanonischen STIHL-Teilekatalog.' : 'Bewezen aandrijf- of veiligheidscomponent uit de canonieke STIHL onderdelencatalogus.',
        true
      );
      if (links.filter(l => l.group === 'KETTINGREM_AANDRIJVING').length >= 4) break;
    }
  }

  // 5. Chain pitch & gauge -> proven chain / guide bar / sprocket parts (never sole proof of compatibility!)
  const chainPitch = readSpec('chain_pitch');
  const chainGauge = readSpec('chain_gauge_mm');
  if (chainPitch && chainGauge) {
    const cutLabel = `${chainPitch} / ${chainGauge} mm`;
    for (const p of provenList) {
      if (/\b(?:saw\s*chain|zaagketting|s[aä]gekette|guide\s*bar|zaagblad|f[uü]hrungsschiene|sprocket|kettingwiel|kettenrad|clutch\s*drum|koppelingstrommel|kupplungstrommel)\b/i.test(p.part_name)) {
        pushLink(
          'ZAAGGARNITUUR',
          isGerman ? 'Sägekette, Schiene & Kettenrad' : 'Zaagketting, blad & kettingwiel',
          cutLabel,
          p,
          isGerman
            ? `Unterstützend für ${cutLabel} — Schnittlänge und Treibgliedanzahl stets am Gerät prüfen.`
            : `Ondersteunend bij ${cutLabel} — controleer altijd zwaardlengte en aantal aandrijfschakels.`,
          true
        );
        if (links.filter(l => l.group === 'ZAAGGARNITUUR').length >= 4) break;
      }
    }
  }

  // 6. Documented Service Kits (official STIHL Service Kits registry + registry repair_intelligence)
  const fullKitsByPn = new Map((SERVICE_KITS_REGISTRY?.kits || []).map(k => [k.part_number, k]));
  const slugKits = SERVICE_KITS_REGISTRY?.by_model_slug?.[slug] || [];
  const mergedKitsRaw = [...(repairIntel.service_kits || [])];
  for (const sk of slugKits) {
    if (!mergedKitsRaw.some(existing => existing.part_number === sk.part_number && existing.kit_number === sk.kit_number)) {
      mergedKitsRaw.push(sk);
    }
  }

  const serviceKitIntelligence = [];
  const seenKitKey = new Set();
  for (const kit of mergedKitsRaw) {
    const full = kit.part_number ? (fullKitsByPn.get(kit.part_number) || null) : null;
    const merged = { ...(full || {}), ...kit };
    const kKey = `${merged.part_number || ''}::${merged.kit_number || merged.title || ''}`;
    if (seenKitKey.has(kKey)) continue;
    seenKitKey.add(kKey);

    const kitOffers = merged.part_number ? resolveOfferMeta(merged.part_number, merged.title || `Service Kit ${merged.kit_number || ''}`, offerLookup, locale) : { available_offers: [] };
    const looseParts = (merged.loose_parts || []).map(lp => {
      const lpOffers = lp.part_number ? resolveOfferMeta(lp.part_number, lp.part_name, offerLookup, locale) : { available_offers: [] };
      return {
        ...lp,
        available_offers: lpOffers.available_offers || [],
        has_direct_offer: Boolean(lpOffers.has_direct_offer),
        is_complete_service_kit: false
      };
    });

    serviceKitIntelligence.push({
      kit_number: merged.kit_number || null,
      part_number: merged.part_number || null,
      part_number_display: merged.part_number ? PartNormalizer.formatPartNumber(merged.part_number) : null,
      in_parts_catalog: Boolean(merged.in_parts_catalog),
      title: merged.title || (merged.kit_number ? `STIHL Service Kit ${merged.kit_number}` : 'STIHL Service Kit'),
      contents: Array.isArray(merged.contents) ? merged.contents : [],
      variants: Array.isArray(merged.variants) ? merged.variants : [],
      revision_restrictions: Array.isArray(merged.revision_restrictions) ? merged.revision_restrictions : [],
      official_source_url: merged.official_source_url || null,
      official_source_title: merged.official_source_title || null,
      evidence_checked_at: merged.evidence_checked_at || null,
      part_href: merged.part_number ? `${partHrefPrefix}${merged.part_number}/` : null,
      loose_parts: looseParts,
      available_offers: kitOffers.available_offers || [],
      has_direct_offer: Boolean(kitOffers.has_direct_offer),
      is_complete_service_kit: true
    });

    if (merged.part_number) {
      pushLink(
        'SERVICE_KIT',
        merged.kit_number ? `STIHL Service Kit ${merged.kit_number}` : 'STIHL Service Kit',
        Array.isArray(merged.contents) && merged.contents.length
          ? merged.contents.join(', ')
          : (merged.title || (isGerman ? `Ersatzteil ${merged.part_number}` : `Onderdeel ${merged.part_number}`)),
        { part_number: merged.part_number, part_name: merged.title || `Service Kit ${merged.kit_number || ''}`, section_name: isGerman ? 'Wartungsset' : 'Onderhoudsset' },
        merged.revision_restrictions?.length
          ? (isGerman ? `Offizielles komplettes STIHL-Wartungsset (${merged.revision_restrictions[0]}).` : `Officiële complete STIHL-onderhoudsset (${merged.revision_restrictions[0]}).`)
          : (isGerman ? 'Offizielles komplettes STIHL-Wartungsset; genaue Ausführung vor dem Kauf prüfen.' : 'Officiële complete STIHL-onderhoudsset; controleer exacte uitvoering voor aankoop.'),
        false
      );
    }
  }

  // 7. Special Servicing Tools from STIHL Workshop Manuals
  for (const tool of (repairIntel.special_tools || []).slice(0, 4)) {
    if (!tool.part_number) continue;
    pushLink(
      'SPECIAAL_GEREEDSCHAP',
      isGerman ? 'Spezialwerkzeug (Werkstatt)' : 'Speciaal werkplaatsgereedschap',
      tool.label || tool.part_number,
      {
        part_number: tool.part_number,
        part_name: tool.label || (isGerman ? `STIHL Spezialwerkzeug ${tool.part_number}` : `STIHL Speciaal Gereedschap ${tool.part_number}`),
        section_name: isGerman ? 'Werkstattwerkzeug' : 'Werkplaatsgereedschap'
      },
      isGerman ? `Genannt in der Werkstattanleitung (${tool.source_doc || 'RA'}).` : `Genoemd in werkplaatshandboek (${tool.source_doc || 'RA'}).`,
      false
    );
  }

  return {
    slug,
    total_links: links.length,
    direct_buy_links: links.filter(l => l.has_direct_offer).length,
    proven_fitment_links: links.filter(l => l.corroborated_by_fitment).length,
    service_kit_intelligence: serviceKitIntelligence,
    links
  };
}
