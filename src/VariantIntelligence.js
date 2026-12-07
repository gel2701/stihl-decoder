/**
 * Variant Intelligence Engine (Wave 4)
 * Evidence-gated, model- and generation-aware decoder for STIHL variant suffixes
 * across parts_model_variants.json (C, B, E, M, Q, W, VW, D, T, R, RX, K, L, X, i, AV/AVE).
 *
 * Strictly distinguishes comfort/equipment indicators from weight- or spec-affecting variants,
 * never blindly copying conflicting weights without dedicated model/revision evidence.
 */

function normalizeText(v) {
  return String(v || '').trim();
}

function getCategoryRole(modelObj = {}) {
  const cat = String(modelObj.category || '').toLowerCase();
  const name = String(modelObj.model_name || modelObj.base_model_name || '').toUpperCase();
  if (cat.includes('kettingzaag') || /^(?:MS|MSA|MSE|0\d{2})\b/.test(name)) return 'CHAINSAW';
  if (cat.includes('heggenschaar') || /^(?:HS|HSA|HSE|HL|HLA|HLE)\b/.test(name)) return 'HEDGETRIMMER';
  if (cat.includes('bosmaaier') || cat.includes('trimmer') || /^(?:FS|FSA|FSE|FR|KM|KA)\b/.test(name)) return 'BRUSHCUTTER';
  if (cat.includes('bladblazer') || cat.includes('nevel') || /^(?:BR|BG|BGA|BGE|SR|SH|SHE)\b/.test(name)) return 'BLOWER';
  if (cat.includes('reiniger') || /^(?:RE|SE)\b/.test(name)) return 'CLEANER';
  return 'GENERAL';
}

function isClassicZeroSeries(modelObj = {}) {
  const name = String(modelObj.model_name || modelObj.base_model_name || '').toUpperCase();
  return /^0\d{2}\b/.test(name) || /^(?:TS\s*350|TS\s*360|08\s*S)\b/.test(name);
}

const TOKEN_DEFINITIONS = {
  I_INJECTION: {
    code: 'i',
    label: 'Elektronisch geregelde brandstofinjectie (STIHL Injection)',
    explanation: 'Directe elektronische inspuiting zonder klassieke carburateurafstelling.',
    altersSpecsOrWeight: true
  },
  M_TRONIC: {
    code: 'M / C-M',
    label: 'STIHL M-Tronic (elektronisch motormanagement)',
    explanation: 'Regelt ontstekingstijdstip en brandstofdosering automatisch elektronisch (geen handmatige H/L-stelschroeven).',
    altersSpecsOrWeight: true
  },
  ERGOSTART: {
    code: 'E (ErgoStart)',
    label: 'STIHL ErgoStart',
    explanation: 'Extra veermechanisme in het startkoord voor gelijkmatig en krachtbesparend starten.',
    altersSpecsOrWeight: true
  },
  ELECTRONIC_IGNITION: {
    code: 'E (Electronic)',
    label: 'Elektronische ontsteking (contactloos)',
    explanation: 'Bij klassieke STIHL-modellen (zoals 009 E / AVE-generatie) staat E voor contactloze elektronische magneetontsteking.',
    altersSpecsOrWeight: false
  },
  QUICK_CHAIN_TENSIONING: {
    code: 'B',
    label: 'Kettingsnelspanner (B)',
    explanation: 'Gereedschapsloze snelspanning van de zaagketting via stelwiel op het kettingwieldeksel.',
    altersSpecsOrWeight: true
  },
  BARRIER_BAR: {
    code: 'B (Barrier bar)',
    label: 'Afstandsbeugel / schouderbeugel',
    explanation: 'Op oudere bosmaaiers (zoals FS 80 RB / FS 85 B) aanduiding voor veiligheidsbeugel.',
    altersSpecsOrWeight: false
  },
  QUICKSTOP_SUPER: {
    code: 'Q / QS',
    label: 'QuickStop Super kettingrem (nalooprem)',
    explanation: 'Extra veiligheidskettingrem die de ketting ook direct stopt bij het loslaten van de achterhandgreep.',
    altersSpecsOrWeight: true
  },
  QUIET_009: {
    code: 'Q (Quiet)',
    label: 'Quiet / QuickStop-uitvoering',
    explanation: 'Specifieke geluidsgedempte / QuickStop-uitvoering uit de klassieke 009-serie.',
    altersSpecsOrWeight: true
  },
  HANDLE_HEATING: {
    code: 'W',
    label: 'Elektrische handgreepverwarming',
    explanation: 'Schakelbare handgreepverwarming via ingebouwde vliegwielgenerator voor werk in vorst.',
    altersSpecsOrWeight: true
  },
  CARB_AND_HANDLE_HEATING: {
    code: 'VW',
    label: 'Carburateur- en handgreepverwarming',
    explanation: 'Elektrische verwarming van zowel handgreep als carburateur tegen bevriezing bij lage temperaturen.',
    altersSpecsOrWeight: true
  },
  CATALYST: {
    code: 'D',
    label: 'Uitlaatgaskatalysator',
    explanation: 'Voorzien van katalysator in de demper; beïnvloedt gewicht en in sommige series het toegestane toerental.',
    altersSpecsOrWeight: true
  },
  TOP_HANDLE: {
    code: 'T (Top-handle)',
    label: 'Boomverzorgingszaag met bovenhandgreep',
    explanation: 'Compacte eenhands-/bovenhandgreepconfiguratie, uitsluitend bedoeld voor opgeleide boomverzorgers.',
    altersSpecsOrWeight: true
  },
  SEPARABLE_SHAFT: {
    code: 'T (Deelbare steel)',
    label: 'Deelbare aandrijfsteel',
    explanation: 'Steel kan worden losgekoppeld voor compact transport of combinatie met KombiTool-hulpstukken.',
    altersSpecsOrWeight: true
  },
  TRIM_BLADE: {
    code: 'T (Trim)',
    label: 'Trim-uitvoering (hoge messnelheid)',
    explanation: 'Heggenschaar met kleinere tandafstand en hogere knipsnelheid voor fijn snoei- en vormwerk.',
    altersSpecsOrWeight: true
  },
  PRUNE_BLADE: {
    code: 'R (Snoei / Rückschnitt)',
    label: 'Snoei-uitvoering (groot koppel)',
    explanation: 'Heggenschaar met grotere tandafstand en lagere overbrenging voor dikkere takken en terugsnoeiwerk.',
    altersSpecsOrWeight: true
  },
  LOOP_HANDLE: {
    code: 'R (Beugelhandgreep)',
    label: 'Beugelhandgreep (Rundgriff)',
    explanation: 'Ronde eenhandsbeugel voor werken in smalle ruimtes, langs randen en op taluds.',
    altersSpecsOrWeight: true
  },
  WRAP_HANDLE_RESCUE: {
    code: 'R (Rondom-beugel / Rescue)',
    label: 'Rondom-handgreep / reddingsuitvoering',
    explanation: 'Extra rondlopende handgreep of verstevigde reddingskettingzaag-uitvoering.',
    altersSpecsOrWeight: true
  },
  RX_TRIMMER: {
    code: 'RX',
    label: 'Lichtgewicht trimmer met beugelhandgreep',
    explanation: 'Gewichtsbesparende uitvoering voor gras- en randafwerking met slankere haakse overbrenging of zonder zware beschermkap.',
    altersSpecsOrWeight: true
  },
  SHORT_SHAFT: {
    code: 'K',
    label: 'Korte steel (Kurz)',
    explanation: 'Ingeschorte werklengte voor betere wendbaarheid en balans dichtbij de haag of in krappe bosvakken.',
    altersSpecsOrWeight: true
  },
  LONG_OR_LOW_NOISE: {
    code: 'L',
    label: 'Geluidsgedempt / Verlengde steel (modelafhankelijk)',
    explanation: 'Bij bladblazers/009 L geluidsarmere configuratie; bij telescoopmodellen langere steeluitvoering.',
    altersSpecsOrWeight: true
  },
  COMFORT: {
    code: 'C',
    label: 'Comfort-uitvoering',
    explanation: 'Groepsaanduiding voor STIHL-comfortfuncties (zoals B, E, Q of M); het exacte voordeel volgt uit de opvolgende letters.',
    altersSpecsOrWeight: false
  },
  ANTIVIBRATION: {
    code: 'AV / AVE',
    label: 'STIHL Anti-Vibratiesysteem',
    explanation: 'Trillingsdempende rubber- of veerelementen tussen motorblok en handgrepen (eventueel aangevuld met E = elektronisch, Q = rem).',
    altersSpecsOrWeight: false
  },
  X_LIGHT_EDITION: {
    code: 'X',
    label: 'Specifieke X-uitrusting',
    explanation: 'Uitvoering zonder extra accessoires of speciale lichte basisconfiguratie (controleer exacte machine-uitrusting).',
    altersSpecsOrWeight: true
  }
};

/**
 * Decodes verified STIHL variant suffix semantics in context of model category & era.
 * @param {string} rawVariantName
 * @param {object} modelObj
 * @returns {object}
 */
export function decodeStihlVariant(rawVariantName, modelObj = {}) {
  const name = normalizeText(rawVariantName || modelObj.model_name);
  const baseName = normalizeText(modelObj.base_model_name || modelObj.model_name);
  const role = getCategoryRole({ ...modelObj, model_name: name || baseName });
  const classic = isClassicZeroSeries({ ...modelObj, model_name: name || baseName });

  // Strip base numeric prefix and isolate suffix part safely
  let suffixRaw = '';
  if (baseName && name.toUpperCase().startsWith(baseName.toUpperCase()) && name.length > baseName.length) {
    suffixRaw = name.slice(baseName.length).trim();
  } else {
    const m = name.match(/\b(?:\d{2,4}[i]?)\s*([-A-Za-z0-9 ]+)$/);
    if (m) suffixRaw = m[1].trim();
  }

  const normalizedSuffix = suffixRaw.replace(/^[-/\s]+/, '').trim();
  const compactSuffix = normalizedSuffix.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const features = [];
  const pushFeature = (def) => {
    if (def && !features.some((f) => f.code === def.code)) features.push(def);
  };

  if (/\d+i\b/i.test(name) || normalizedSuffix === 'i') {
    pushFeature(TOKEN_DEFINITIONS.I_INJECTION);
  }
  if (compactSuffix) {
    if (compactSuffix.startsWith('AV')) {
      pushFeature(TOKEN_DEFINITIONS.ANTIVIBRATION);
      if (compactSuffix.includes('E')) pushFeature(TOKEN_DEFINITIONS.ELECTRONIC_IGNITION);
      if (compactSuffix.includes('Q')) pushFeature(TOKEN_DEFINITIONS.QUICKSTOP_SUPER);
    } else if (/^E?L?Q$/.test(compactSuffix) && classic) {
      if (compactSuffix.includes('E')) pushFeature(TOKEN_DEFINITIONS.ELECTRONIC_IGNITION);
      if (compactSuffix.includes('L')) pushFeature(TOKEN_DEFINITIONS.LONG_OR_LOW_NOISE);
      if (compactSuffix.includes('Q')) pushFeature(TOKEN_DEFINITIONS.QUIET_009);
    } else {
      if (compactSuffix.includes('RX')) {
        pushFeature(TOKEN_DEFINITIONS.RX_TRIMMER);
      } else if (/(?:^|-)R\b|RB\b|^R/.test(normalizedSuffix.toUpperCase())) {
        if (role === 'HEDGETRIMMER') pushFeature(TOKEN_DEFINITIONS.PRUNE_BLADE);
        else if (role === 'CHAINSAW') pushFeature(TOKEN_DEFINITIONS.WRAP_HANDLE_RESCUE);
        else pushFeature(TOKEN_DEFINITIONS.LOOP_HANDLE);
      }
      if (/\bC\b|C-|C[BEMQ]/.test(normalizedSuffix.toUpperCase())) {
        pushFeature(TOKEN_DEFINITIONS.COMFORT);
      }
      if (compactSuffix.includes('M') && !compactSuffix.includes('KM') && !compactSuffix.includes('MM')) {
        pushFeature(TOKEN_DEFINITIONS.M_TRONIC);
      }
      if (compactSuffix.includes('B')) {
        if (role === 'CHAINSAW' || role === 'HEDGETRIMMER') pushFeature(TOKEN_DEFINITIONS.QUICK_CHAIN_TENSIONING);
        else pushFeature(TOKEN_DEFINITIONS.BARRIER_BAR);
      }
      if (compactSuffix.includes('E') && !/^AVE/.test(compactSuffix)) {
        if (classic) pushFeature(TOKEN_DEFINITIONS.ELECTRONIC_IGNITION);
        else pushFeature(TOKEN_DEFINITIONS.ERGOSTART);
      }
      if (compactSuffix.includes('Q')) {
        pushFeature(TOKEN_DEFINITIONS.QUICKSTOP_SUPER);
      }
      if (compactSuffix.includes('VW')) {
        pushFeature(TOKEN_DEFINITIONS.CARB_AND_HANDLE_HEATING);
      } else if (compactSuffix.includes('W')) {
        pushFeature(TOKEN_DEFINITIONS.HANDLE_HEATING);
      }
      if (compactSuffix.includes('D')) {
        pushFeature(TOKEN_DEFINITIONS.CATALYST);
      }
      if (compactSuffix.includes('T') && !compactSuffix.includes('RT')) {
        if (role === 'CHAINSAW') pushFeature(TOKEN_DEFINITIONS.TOP_HANDLE);
        else if (role === 'HEDGETRIMMER') pushFeature(TOKEN_DEFINITIONS.TRIM_BLADE);
        else pushFeature(TOKEN_DEFINITIONS.SEPARABLE_SHAFT);
      } else if (compactSuffix.includes('RT')) {
        pushFeature(TOKEN_DEFINITIONS.LOOP_HANDLE);
        pushFeature(TOKEN_DEFINITIONS.SEPARABLE_SHAFT);
      }
      if (compactSuffix.includes('K')) {
        pushFeature(TOKEN_DEFINITIONS.SHORT_SHAFT);
      }
      if (compactSuffix.includes('L')) {
        pushFeature(TOKEN_DEFINITIONS.LONG_OR_LOW_NOISE);
      }
      if (compactSuffix === 'X') {
        pushFeature(TOKEN_DEFINITIONS.X_LIGHT_EDITION);
      }
    }
  }

  const altersSpecsOrWeight = features.some((f) => f.altersSpecsOrWeight);
  return {
    variant_name: name,
    suffix: normalizedSuffix || null,
    category_role: role,
    features,
    alters_specs_or_weight: altersSpecsOrWeight,
    inheritance_note: altersSpecsOrWeight
      ? 'Deze uitvoering bevat uitrustingskenmerken die gewicht, afmetingen of onderdelenskeuze kunnen beïnvloeden; waarden worden niet blind van het basismodel gekopieerd zonder afzonderlijk bewijs.'
      : null
  };
}

/**
 * Builds deduplicated Variant Intelligence entries for a model from parts_model_variants.json.
 * @param {object} modelObj
 * @param {Array} allVariants
 * @returns {object}
 */
export function buildModelVariantIntelligence(modelObj, allVariants = []) {
  if (!modelObj) return { variants: [], base_decoded: null, documented_count: 0 };
  const cid = String(modelObj.canonical_model_id || modelObj.slug || '').replace(/-/g, '_').toLowerCase();
  const baseNameLower = String(modelObj.model_name || '').toLowerCase();
  const matching = allVariants.filter((v) => {
    const vCid = String(v.canonical_model_id || '').toLowerCase();
    const vBase = String(v.base_model_name || '').toLowerCase();
    return vCid === cid || (baseNameLower && vBase === baseNameLower);
  });

  const baseDecoded = decodeStihlVariant(modelObj.model_name, modelObj);
  const seen = new Set();
  const variants = [];
  for (const row of matching) {
    const key = String(row.variant_name || '').trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    const decoded = decodeStihlVariant(key, { ...modelObj, base_model_name: row.base_model_name });
    variants.push({
      variant_name: key,
      variant_key: row.variant_key || null,
      source_model_name: row.source_model_name || null,
      ...decoded
    });
  }

  return {
    base_decoded: baseDecoded,
    variants,
    documented_count: variants.length
  };
}
