/**
 * Variant Intelligence Engine (Wave 5)
 * Evidence-gated, model-, category-, drive-, and generation-aware decoder for STIHL variants
 * across parts_model_variants.json.
 *
 * Strictly distinguishes:
 * - 2-MIX vs 4-MIX vs M-Tronic vs STIHL Injection
 * - ErgoStart vs Classic Electronic Ignition vs Electric Starter (F / mower E)
 * - Combustion handhelds vs Battery/Corded Electric vs Mowers/Cleaners vs Manual Sprayers
 * Generic unconfirmed tokens (e.g. P, N, Z, X, mower M) are NEVER promoted as confirmed tech features.
 */

function normalizeText(v) {
  return String(v || '').trim();
}

const FOUR_MIX_SLUGS = new Set([
  'br-500', 'br-550', 'br-600',
  'bt-121', 'bt-130', 'bt-131',
  'fc-90', 'fc-91', 'fc-95', 'fc-96', 'fc-100', 'fc-110', 'fc-111',
  'fr-130', 'fr-131',
  'fs-87', 'fs-90', 'fs-91', 'fs-100', 'fs-110', 'fs-111', 'fs-130', 'fs-131', 'fs-310', 'fs-311',
  'hl-90', 'hl-91', 'hl-92', 'hl-94', 'hl-95', 'hl-100',
  'ht-100', 'ht-101', 'ht-103', 'ht-105', 'ht-130', 'ht-131', 'ht-133', 'ht-135',
  'km-90', 'km-91', 'km-100', 'km-110', 'km-111', 'km-130', 'km-131'
]);

const BATTERY_PREFIX_RE = /^(?:MSA|FSA|HSA|BGA|HLA|KMA|RMA|SHA|SEA|REA|AP|AR|AL|GTA)\s*\d/i;
const ELECTRIC_PREFIX_RE = /^(?:MSE|FSE|HSE|BGE|HLE|SHE|RME|ME|SE|RE|E)\s*\d/i;
const MOWER_PREFIX_RE = /^(?:MB|ME|MI|MR|MT|RM|RMA|RME|RMX|GE|GB|HB|VH|MVC|MVP)\s*\d/i;
const MANUAL_SPRAYER_RE = /^SG\s*(?:10|11|20|21|31|51|71)\b/i;

function getCategoryRole(modelObj = {}) {
  const cat = String(modelObj.category || '').toLowerCase();
  const name = String(modelObj.model_name || modelObj.base_model_name || '').toUpperCase();
  if (MOWER_PREFIX_RE.test(name) || cat.includes('grasmaaier') || cat.includes('maaier')) return 'MOWER';
  if (cat.includes('kettingzaag') || /^(?:MS|MSA|MSE)\s*\d|^0\d{2}(?:\b|S|AV)/i.test(name)) return 'CHAINSAW';
  if (cat.includes('heggenschaar') || /^(?:HS|HSA|HSE|HL|HLA|HLE|HEL)\s*\d/i.test(name)) return 'HEDGETRIMMER';
  if (cat.includes('bosmaaier') || cat.includes('trimmer') || /^(?:FS|FSA|FSE|FR|KM|KA|FC|MM)\s*\d/i.test(name)) return 'BRUSHCUTTER';
  if (cat.includes('bladblazer') || cat.includes('nevel') || /^(?:BR|BG|BGA|BGE|SR|SH|SHE)\s*\d/i.test(name)) return 'BLOWER';
  if (cat.includes('reiniger') || /^(?:RE|SE|SEA|REA)\s*\d/i.test(name)) return 'CLEANER';
  if (cat.includes('doorslijper') || /^TS\s*\d/i.test(name)) return 'CUTOFF_SAW';
  if (MANUAL_SPRAYER_RE.test(name)) return 'MANUAL_SPRAYER';
  return 'GENERAL';
}

function getDriveContext(name, modelObj = {}) {
  const driveType = String(modelObj.drive_classification?.drive_type || modelObj.fuel_type || '').toUpperCase();
  const isBattery = driveType.includes('BATTERY') || driveType.includes('ACCU') || BATTERY_PREFIX_RE.test(name) || /^(?:AP|AR|AL)\s*\d/i.test(name);
  const isElectric = driveType.includes('CORDED') || driveType.includes('ELECTRIC') || ELECTRIC_PREFIX_RE.test(name);
  const isManual = driveType.includes('MANUAL') || MANUAL_SPRAYER_RE.test(name);
  const isMower = MOWER_PREFIX_RE.test(name);
  return {
    isBattery,
    isElectric,
    isManual,
    isMower,
    isCombustion: !isBattery && !isElectric && !isManual
  };
}

function isClassicZeroSeries(modelObj = {}, fullName = '') {
  const name = String(fullName || modelObj.model_name || modelObj.base_model_name || '').toUpperCase();
  return /^0\d{2}(?:\b|S|AV|L|E|Q)/i.test(name) || /^(?:08\s*S|TS\s*08\s*S|TS\s*350|TS\s*360|FS\s*80\s*E)\b/i.test(name);
}

const TOKEN_DEFINITIONS = {
  TWO_MIX: {
    code: '2-MIX',
    category: 'engine_technology',
    label: 'STIHL 2-MIX-motortechnologie',
    explanation: 'Spoelingsarme tweetaktmotor met vierkanaalstechniek voor lager brandstofverbruik en minder uitstoot; werkt met klassieke carburateur (géén M-Tronic tenzij afzonderlijk als C-M/C-EM aangeduid).',
    altersSpecsOrWeight: true
  },
  FOUR_MIX: {
    code: '4-MIX',
    category: 'engine_technology',
    label: 'STIHL 4-MIX-motortechnologie',
    explanation: 'Klepgestuurde viertaktmotor gesmeerd door tweetaktmengsmering (vereist periodieke klepspelingcontrole).',
    altersSpecsOrWeight: true
  },
  I_INJECTION: {
    code: 'i (STIHL Injection)',
    category: 'engine_technology',
    label: 'STIHL Injection (elektronische brandstofinjectie)',
    explanation: 'Directe elektronische inspuiting zonder klassieke carburateurafstelling.',
    altersSpecsOrWeight: true
  },
  M_TRONIC: {
    code: 'M-Tronic',
    category: 'engine_technology',
    label: 'STIHL M-Tronic (elektronisch motormanagement)',
    explanation: 'Volledig elektronische regeling van ontstekingstijdstip en brandstofdosering (C-M / C-EM / TC-EM, zonder handmatige H/L-stelschroeven).',
    altersSpecsOrWeight: true
  },
  ERGOSTART: {
    code: 'E (ErgoStart)',
    category: 'starting_system',
    label: 'STIHL ErgoStart',
    explanation: 'Extra veermechanisme in het startkoord voor gelijkmatig en krachtbesparend starten (moderne C-E / C-BE / RC-E / C-EM uitvoeringen).',
    altersSpecsOrWeight: true
  },
  ELECTRONIC_IGNITION: {
    code: 'E (Elektronische ontsteking)',
    category: 'ignition_system',
    label: 'Elektronische ontsteking (contactloos)',
    explanation: 'Bij klassieke STIHL-modellen (zoals 009 E, 011 AVE, 032 AVE, FS 80 E) staat E voor contactloze elektronische magneetontsteking — geen ErgoStart.',
    altersSpecsOrWeight: false
  },
  ELECTRIC_STARTER: {
    code: 'F / Elektrostart',
    category: 'starting_system',
    label: 'Elektrische starter (Elektrostart)',
    explanation: 'Geïntegreerde elektrische startmotor vanaf het bedieningshandvat (F in bijv. FR 460 TC-EFM of Elektrostart E op benzinemaaiers).',
    altersSpecsOrWeight: true
  },
  QUICK_CHAIN_TENSIONING: {
    code: 'B',
    category: 'comfort_equipment',
    label: 'Kettingsnelspanner (B)',
    explanation: 'Gereedschapsloze snelspanning van de zaagketting via stelwiel op het kettingwieldeksel.',
    altersSpecsOrWeight: true
  },
  BARRIER_BAR: {
    code: 'B (Afstandsbeugel)',
    category: 'comfort_equipment',
    label: 'Afstandsbeugel / schouderbeugel',
    explanation: 'Veiligheids- of afstandsbeugel op specifieke bosmaaiers.',
    altersSpecsOrWeight: false
  },
  QUICKSTOP_SUPER: {
    code: 'Q / QS',
    category: 'safety_system',
    label: 'QuickStop Super kettingrem (nalooprem)',
    explanation: 'Extra veiligheidskettingrem die de ketting ook direct stopt bij het loslaten van de achterhandgreep.',
    altersSpecsOrWeight: true
  },
  QUIET_009: {
    code: 'Q (Quiet / QuickStop)',
    category: 'safety_system',
    label: 'Quiet / QuickStop-uitvoering',
    explanation: 'Specifieke geluidsgedempte / QuickStop-uitvoering uit de klassieke 009–051 serie.',
    altersSpecsOrWeight: true
  },
  HANDLE_HEATING: {
    code: 'W',
    category: 'comfort_equipment',
    label: 'Elektrische handgreepverwarming',
    explanation: 'Schakelbare handgreepverwarming via vliegwielgenerator voor werk bij vorst.',
    altersSpecsOrWeight: true
  },
  CARB_AND_HANDLE_HEATING: {
    code: 'VW / WVH',
    category: 'comfort_equipment',
    label: 'Carburateur- en handgreepverwarming',
    explanation: 'Elektrische verwarming van zowel handgreep als carburateur tegen ijsvorming.',
    altersSpecsOrWeight: true
  },
  CATALYST: {
    code: 'D',
    category: 'exhaust_system',
    label: 'Uitlaatgaskatalysator',
    explanation: 'Voorzien van katalysator in de uitlaatdemper.',
    altersSpecsOrWeight: true
  },
  TOP_HANDLE: {
    code: 'T (Top-handle)',
    category: 'ergonomics_chassis',
    label: 'Boomverzorgingszaag met bovenhandgreep',
    explanation: 'Compacte bovenhandgreepconfiguratie, uitsluitend bedoeld voor opgeleide boomverzorgers.',
    altersSpecsOrWeight: true
  },
  SEPARABLE_SHAFT: {
    code: 'T (Deelbare steel)',
    category: 'ergonomics_chassis',
    label: 'Deelbare aandrijfsteel',
    explanation: 'Steel kan worden losgekoppeld voor compact transport of modulaire combinatie.',
    altersSpecsOrWeight: true
  },
  TRIM_BLADE: {
    code: 'T (Trim)',
    category: 'cutting_gear',
    label: 'Trim-uitvoering (hoge messnelheid)',
    explanation: 'Heggenschaar met kleinere tandafstand en hogere knipsnelheid voor fijn vormwerk.',
    altersSpecsOrWeight: true
  },
  PRUNE_BLADE: {
    code: 'R (Snoei / Rückschnitt)',
    category: 'cutting_gear',
    label: 'Snoei-uitvoering (groot koppel)',
    explanation: 'Heggenschaar met grotere tandafstand en hogere snijkracht voor dikkere takken.',
    altersSpecsOrWeight: true
  },
  LOOP_HANDLE: {
    code: 'R (Beugelhandgreep)',
    category: 'ergonomics_chassis',
    label: 'Beugelhandgreep (Rundgriff)',
    explanation: 'Ronde beugelgreep voor werken in krappe ruimtes en op taluds.',
    altersSpecsOrWeight: true
  },
  WRAP_HANDLE_RESCUE: {
    code: 'R (Rondom-beugel / Rescue)',
    category: 'ergonomics_chassis',
    label: 'Rondom-handgreep / reddingsuitvoering',
    explanation: 'Extra rondlopende handgreep of verstevigde reddingskettingzaag-uitvoering.',
    altersSpecsOrWeight: true
  },
  RX_TRIMMER: {
    code: 'RX',
    category: 'ergonomics_chassis',
    label: 'Lichtgewicht trimmer met beugelhandgreep',
    explanation: 'Gewichtsbesparende trimuitvoering met slankere haakse overbrenging.',
    altersSpecsOrWeight: true
  },
  SHORT_SHAFT: {
    code: 'K',
    category: 'ergonomics_chassis',
    label: 'Korte steel (Kurz)',
    explanation: 'Ingeschorte werklengte voor betere balans in krappe werkomgevingen.',
    altersSpecsOrWeight: true
  },
  LONG_OR_LOW_NOISE: {
    code: 'L',
    category: 'ergonomics_chassis',
    label: 'Geluidsgedempt / Verlengde steel (modelafhankelijk)',
    explanation: 'Bij klassieke zagen/bladblazers geluidsarmere uitvoering; bij telescoopmodellen langere steel.',
    altersSpecsOrWeight: true
  },
  COMFORT: {
    code: 'C',
    category: 'comfort_equipment',
    label: 'Comfort-uitvoering (C)',
    explanation: 'Groepsaanduiding voor STIHL-comfortfuncties; de concrete voorzieningen staan in de opvolgende letters (zoals B, E, Q, M).',
    altersSpecsOrWeight: false
  },
  ANTIVIBRATION: {
    code: 'AV / AVE',
    category: 'ergonomics_chassis',
    label: 'STIHL Anti-Vibratiesysteem',
    explanation: 'Trillingsdempende rubber- of veerelementen tussen motorblok en handgrepen.',
    altersSpecsOrWeight: false
  },
  SUPER_EDITION: {
    code: 'S (Super)',
    category: 'engine_edition',
    label: 'Super-uitvoering (klassieke vermogensvariant)',
    explanation: 'Klassieke vermogens-/cilindervariant binnen de oudere 0-serie (zoals 024 S, 034 S, 038 S, 056 S, 076 S).',
    altersSpecsOrWeight: true
  },
  MAGNUM_EDITION: {
    code: 'MAGNUM',
    category: 'engine_edition',
    label: 'STIHL Magnum-uitvoering',
    explanation: 'Noord-Amerikaanse/export-benaming voor groot-cilinderinhoud zagen met verhoogd vermogen (géén M-Tronic).',
    altersSpecsOrWeight: false
  },
  VARIO_DRIVE: {
    code: 'V (Vario)',
    category: 'drive_system',
    label: 'Traploze Vario-wielaandrijving',
    explanation: 'Grasmaaier-uitvoering met traploos instelbare rijsnelheid.',
    altersSpecsOrWeight: true
  },
  PRO_EDITION: {
    code: 'PRO',
    category: 'equipment_edition',
    label: 'PRO-uitvoering',
    explanation: 'Professionele maaieruitvoering met versterkte aandrijving/behuizing.',
    altersSpecsOrWeight: true
  },
  PLUS_EDITION: {
    code: 'PLUS',
    category: 'equipment_edition',
    label: 'PLUS-uitvoering',
    explanation: 'Uitgebreidere accessoire-/slanghaspelconfiguratie binnen de hogedrukreinigerserie.',
    altersSpecsOrWeight: false
  }
};

function isolateVariantSuffix(name, baseName) {
  const upperName = name.toUpperCase();
  if (!name || /\b\d{5,}\b/.test(name) || /\bCM\b\s+HAND\s+TOOL/i.test(name)) {
    return { suffixRaw: '', hasInjectionI: false };
  }
  const hasInjectionI = /\b(?:MS|TS)\s*\d{3}\s*i\b/i.test(name);
  const cleanName = name.replace(/\s+2-MIX\b/i, ' 2-MIX').replace(/\s+4-MIX\b/i, ' 4-MIX').trim();

  // Prefer baseName prefix ONLY when baseName does not already include the tech suffix (e.g., baseName='FS 38 2-MIX')
  if (
    baseName &&
    !/\b(?:2-MIX|4-MIX|MAGNUM|PLUS|PRO|C-?E|C-?M|C-?B)\b/i.test(baseName) &&
    upperName.startsWith(baseName.toUpperCase()) &&
    name.length > baseName.length
  ) {
    return { suffixRaw: name.slice(baseName.length).trim(), hasInjectionI };
  }

  const m = cleanName.match(/^(?:(?:STIHL|VIKING)\s+)?(?:[A-Z]{1,4}\s*)?\d{2,4}(?:\.\d+)?(?:\s*[iI])?\s*(.*)$/);
  if (m && m[1]) {
    const tail = m[1].trim();
    if (/^\d+$/.test(tail)) return { suffixRaw: '', hasInjectionI };
    return { suffixRaw: tail, hasInjectionI };
  }
  return { suffixRaw: '', hasInjectionI };
}

const TOKEN_DEFINITIONS_DE = {
  TWO_MIX: {
    code: '2-MIX',
    label: 'STIHL 2-MIX-Motortechnologie',
    explanation: 'Spülvorlagen-Zweitaktmotor mit Vierkanaltechnik für geringeren Kraftstoffverbrauch und weniger Abgas; arbeitet mit klassischem Vergaser (kein M-Tronic, sofern nicht zusätzlich als C-M/C-EM bezeichnet).'
  },
  FOUR_MIX: {
    code: '4-MIX',
    label: 'STIHL 4-MIX-Motortechnologie',
    explanation: 'Ventilgesteuerter Viertaktmotor mit Zweitakt-Gemischschmierung (erfordert regelmäßige Kontrolle des Ventilspiels).'
  },
  I_INJECTION: {
    code: 'i (STIHL Injection)',
    label: 'STIHL Injection (elektronische Kraftstoffeinspritzung)',
    explanation: 'Direkte elektronische Einspritzung ohne klassische Vergasereinstellung.'
  },
  M_TRONIC: {
    code: 'M-Tronic',
    label: 'STIHL M-Tronic (elektronisches Motormanagement)',
    explanation: 'Vollelektronische Steuerung von Zündzeitpunkt und Kraftstoffdosierung (C-M / C-EM / TC-EM, ohne manuelle H/L-Stellschrauben).'
  },
  ERGOSTART: {
    code: 'E (ErgoStart)',
    label: 'STIHL ErgoStart',
    explanation: 'Zusätzlicher Federmechanismus im Anwerfseil für gleichmäßiges, kraftsparendes Starten (moderne Ausführungen C-E / C-BE / RC-E / C-EM).'
  },
  ELECTRONIC_IGNITION: {
    code: 'E (Elektronische Zündung)',
    label: 'Elektronische Zündung (kontaktlos)',
    explanation: 'Bei klassischen STIHL-Modellen (z. B. 009 E, 011 AVE, 032 AVE, FS 80 E) steht E für kontaktlose elektronische Magnetzündung — nicht für ErgoStart.'
  },
  ELECTRIC_STARTER: {
    code: 'F / Elektrostart',
    label: 'Elektrostarter (Elektrostart)',
    explanation: 'Integrierter elektrischer Anlasser vom Bediengriff aus (F z. B. bei FR 460 TC-EFM oder Elektrostart E bei Benzin-Rasenmähern).'
  },
  QUICK_CHAIN_TENSIONING: {
    code: 'B',
    label: 'Kettenschnellspannung (B)',
    explanation: 'Werkzeuglose Schnellspannung der Sägekette über Stellrad am Kettenraddeckel.'
  },
  BARRIER_BAR: {
    code: 'B (Bügel / Abstandshalter)',
    label: 'Schutz-/Abstandsbügel',
    explanation: 'Sicherheits- oder Abstandsbügel an bestimmten Motorsensen.'
  },
  QUICKSTOP_SUPER: {
    code: 'Q / QS',
    label: 'QuickStop Super Kettenbremse (Nachlaufbremse)',
    explanation: 'Zusätzliche Sicherheits-Kettenbremse, die die Kette auch beim Loslassen des hinteren Handgriffs sofort stoppt.'
  },
  QUIET_009: {
    code: 'Q (Quiet / QuickStop)',
    label: 'Quiet-/QuickStop-Ausführung',
    explanation: 'Geräuschgedämpfte bzw. QuickStop-Ausführung innerhalb der klassischen 009–051 Serie.'
  },
  HANDLE_HEATING: {
    code: 'W',
    label: 'Elektrische Griffheizung',
    explanation: 'Schaltbare Handgriffheizung über Polradgenerator für Arbeiten bei Frost.'
  },
  CARB_AND_HANDLE_HEATING: {
    code: 'VW / WVH',
    label: 'Vergaser- und Griffheizung',
    explanation: 'Elektrische Beheizung von Handgriff und Vergaser gegen Vereisung.'
  },
  CATALYST: {
    code: 'D',
    label: 'Abgaskatalysator',
    explanation: 'Ausführung mit Katalysator im Schalldämpfer.'
  },
  TOP_HANDLE: {
    code: 'T (Top-Handle)',
    label: 'Baumpflegesäge mit oberem Handgriff',
    explanation: 'Kompakte Top-Handle-Bauform, ausschließlich für geschulte Baumpfleger vorgesehen.'
  },
  SEPARABLE_SHAFT: {
    code: 'T (Teilbarer Schaft)',
    label: 'Teilbarer Antriebsschaft',
    explanation: 'Der Schaft lässt sich für kompakten Transport oder modularen Einsatz trennen.'
  },
  TRIM_BLADE: {
    code: 'T (Trimmschnitt)',
    label: 'T-Ausführung (hohe Messergeschwindigkeit)',
    explanation: 'Heckenschere mit engerem Zahnabstand und höherer Hubzahl für feinen Formschnitt.'
  },
  PRUNE_BLADE: {
    code: 'R (Rückschnitt)',
    label: 'R-Ausführung (Rückschnitt / hohes Drehmoment)',
    explanation: 'Heckenschere mit größerem Zahnabstand und höherer Schneidkraft für stärkere Äste.'
  },
  LOOP_HANDLE: {
    code: 'R (Rundgriff)',
    label: 'Rundgriff',
    explanation: 'Runder Bügelgriff für Arbeiten bei beengten Platzverhältnissen und am Hang.'
  },
  WRAP_HANDLE_RESCUE: {
    code: 'R (Rundumgriff / Rettungssäge)',
    label: 'Rundumgriff / Rettungsausführung',
    explanation: 'Zusätzlicher Rundum-Handgriff bzw. verstärkte Rettungssägen-Konfiguration.'
  },
  RX_TRIMMER: {
    code: 'RX',
    label: 'Leichter Trimmer mit Rundgriff',
    explanation: 'Gewichtsoptimierte Trimmerausführung mit schlankerem Winkelgetriebe.'
  },
  SHORT_SHAFT: {
    code: 'K',
    label: 'Kurzer Schaft (Kurz)',
    explanation: 'Verkürzte Schaftlänge für bessere Balance in beengter Arbeitsumgebung.'
  },
  LONG_OR_LOW_NOISE: {
    code: 'L',
    label: 'Geräuschgedämpft / Verlängerter Schaft (modellabhängig)',
    explanation: 'Bei klassischen Motorsägen/Blasgeräten leise Ausführung; bei Teleskopmodellen längerer Schaft.'
  },
  COMFORT: {
    code: 'C',
    label: 'Komfort-Ausführung (C)',
    explanation: 'Gruppenbezeichnung für STIHL-Komfortmerkmale; die konkreten Ausstattungsdetails folgen in den nachfolgenden Buchstaben (z. B. B, E, Q, M).'
  },
  ANTIVIBRATION: {
    code: 'AV / AVE',
    label: 'STIHL Antivibrationssystem',
    explanation: 'Schwingungsdämpfende Gummi- oder Federelemente zwischen Motorblock und Handgriffen.'
  },
  SUPER_EDITION: {
    code: 'S (Super)',
    label: 'Super-Ausführung (klassische Leistungsvariante)',
    explanation: 'Klassische Leistungs-/Hubraumvariante innerhalb der älteren 0-Serie (z. B. 024 S, 034 S, 038 S, 056 S, 076 S).'
  },
  MAGNUM_EDITION: {
    code: 'MAGNUM',
    label: 'STIHL Magnum-Ausführung',
    explanation: 'Nordamerikanische/Export-Bezeichnung für großvolumige Sägen mit gesteigerter Leistung (kein M-Tronic).'
  },
  VARIO_DRIVE: {
    code: 'V (Vario)',
    label: 'Stufenloser Vario-Radantrieb',
    explanation: 'Rasenmäher-Ausführung mit stufenlos regulierbarer Fahrgeschwindigkeit.'
  },
  PRO_EDITION: {
    code: 'PRO',
    label: 'PRO-Ausführung',
    explanation: 'Professionelle Mäherausführung mit verstärktem Antrieb bzw. Gehäuse.'
  },
  PLUS_EDITION: {
    code: 'PLUS',
    label: 'PLUS-Ausführung',
    explanation: 'Erweiterte Zubehör-/Schlauchtrommel-Konfiguration in der Hochdruckreiniger-Serie.'
  }
};

function localizeFeature(key, def, locale = 'nl-NL') {
  if (!def) return null;
  if (String(locale || '').toLowerCase().startsWith('de')) {
    const deDef = TOKEN_DEFINITIONS_DE[key];
    if (deDef) {
      return { ...def, ...deDef };
    }
  }
  return def;
}

/**
 * Decodes verified STIHL variant suffix semantics in context of model category, drive & era.
 * @param {string} rawVariantName
 * @param {object} modelObj
 * @param {{locale?: string}} [options]
 * @returns {object}
 */
export function decodeStihlVariant(rawVariantName, modelObj = {}, options = {}) {
  const locale = options?.locale || 'nl-NL';
  const isGerman = String(locale).toLowerCase().startsWith('de');
  const name = normalizeText(rawVariantName || modelObj.model_name);
  const baseName = normalizeText(modelObj.base_model_name || modelObj.model_name);
  const role = getCategoryRole({ ...modelObj, model_name: name || baseName });
  const drive = getDriveContext(name || baseName, modelObj);
  const classic = isClassicZeroSeries(modelObj, name || baseName);

  const { suffixRaw, hasInjectionI } = isolateVariantSuffix(name, baseName);
  const normalizedSuffix = suffixRaw.replace(/^[-/\s]+/, '').trim();
  const upperSuffix = normalizedSuffix.toUpperCase();

  const slugGuess = String(modelObj.slug || modelObj.canonical_model_id || baseName || name)
    .toLowerCase()
    .replace(/^stihl[-_]/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const features = [];
  const unconfirmedTokens = [];
  const pushFeature = (defKey) => {
    const rawDef = typeof defKey === 'string' ? TOKEN_DEFINITIONS[defKey] : defKey;
    const def = typeof defKey === 'string' ? localizeFeature(defKey, rawDef, locale) : rawDef;
    if (def && !features.some((f) => f.code === def.code)) features.push(def);
  };

  // 1. Explicit Engine Technologies (strictly separated; never bleed across 2-MIX / 4-MIX / M-Tronic / Injection)
  const isTwoMix = /\b2-?MIX\b/i.test(name) || /\b2-?MIX\b/i.test(upperSuffix);
  const isFourMix = drive.isCombustion && (
    /\b4-?MIX\b/i.test(name) ||
    /\b4-?MIX\b/i.test(upperSuffix) ||
    FOUR_MIX_SLUGS.has(slugGuess)
  );
  if (isTwoMix && drive.isCombustion) pushFeature('TWO_MIX');
  if (isFourMix && drive.isCombustion) pushFeature('FOUR_MIX');
  if (hasInjectionI && drive.isCombustion) pushFeature('I_INJECTION');

  // Strip multi-char keywords before inspecting single-letter equipment tokens
  let working = upperSuffix
    .replace(/\b2-?MIX\b/g, ' ')
    .replace(/\b4-?MIX\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/\bMAGNUM\b/.test(working)) {
    if (drive.isCombustion) pushFeature('MAGNUM_EDITION');
    working = working.replace(/\bMAGNUM\b/g, ' ').trim();
  }
  if (/\bPLUS\b/.test(working)) {
    if (role === 'CLEANER') pushFeature('PLUS_EDITION');
    else unconfirmedTokens.push('PLUS');
    working = working.replace(/\bPLUS\b/g, ' ').trim();
  }
  if (/\bPRO\b/.test(working)) {
    if (role === 'MOWER') pushFeature('PRO_EDITION');
    else unconfirmedTokens.push('PRO');
    working = working.replace(/\bPRO\b/g, ' ').trim();
  }

  const compact = working.replace(/[^A-Z0-9]/g, '');

  if (compact) {
    if (drive.isMower) {
      // Lawn mowers / iMow have mower-specific suffixes, NEVER handheld M-Tronic / ErgoStart / loop handle
      if (compact.includes('E') && drive.isCombustion) pushFeature('ELECTRIC_STARTER');
      if (compact.includes('V')) pushFeature('VARIO_DRIVE');
      if (compact.includes('C')) pushFeature('COMFORT');
      for (const tk of ['M', 'X', 'R']) {
        if (compact.includes(tk)) unconfirmedTokens.push(tk);
      }
    } else if (compact.startsWith('AV')) {
      pushFeature('ANTIVIBRATION');
      if (compact.includes('S')) pushFeature('SUPER_EDITION');
      if (compact.includes('T')) pushFeature('TOP_HANDLE');
      if (compact.includes('E')) pushFeature('ELECTRONIC_IGNITION');
      if (compact.includes('Q')) pushFeature('QUICKSTOP_SUPER');
    } else if (/^E?L?Q$/.test(compact) && classic) {
      if (compact.includes('E')) pushFeature('ELECTRONIC_IGNITION');
      if (compact.includes('L')) pushFeature('LONG_OR_LOW_NOISE');
      if (compact.includes('Q')) pushFeature('QUIET_009');
    } else {
      // Exact M-Tronic tokens only (C-M, C-EM, C-BM, TC-M, TC-EM, TC-EFM) on 2-stroke handheld combustion machines
      const hasMTronicToken = drive.isCombustion && !isFourMix && /(?:^|\b)(?:TC-?EFM|TC-?EM|TC-?M|C-?BM|C-?EM|C-?M)(?:\b|\s|$)/.test(working);
      if (hasMTronicToken) pushFeature('M_TRONIC');

      if (/\bRX\b/.test(working)) {
        pushFeature('RX_TRIMMER');
      } else if (/(?:^|\b|-)R(?:C|C-E)?\b|^R\b/.test(working) || compact === 'R') {
        if (role === 'HEDGETRIMMER') pushFeature('PRUNE_BLADE');
        else if (role === 'CHAINSAW') pushFeature('WRAP_HANDLE_RESCUE');
        else pushFeature('LOOP_HANDLE');
      }

      if (/(?:^|\b|[RT])C(?:-|\b|$)/.test(working)) {
        pushFeature('COMFORT');
      }

      if (compact.includes('B')) {
        if (role === 'CHAINSAW' || role === 'HEDGETRIMMER') pushFeature('QUICK_CHAIN_TENSIONING');
        else pushFeature('BARRIER_BAR');
      }

      if (compact.includes('E') && drive.isCombustion) {
        if (classic) pushFeature('ELECTRONIC_IGNITION');
        else pushFeature('ERGOSTART');
      }

      if (compact.includes('F') && drive.isCombustion && /EFM/.test(compact)) {
        pushFeature('ELECTRIC_STARTER');
      }

      if (compact.includes('Q')) {
        pushFeature('QUICKSTOP_SUPER');
      }

      if (compact.includes('VW') || compact.includes('WVH')) {
        pushFeature('CARB_AND_HANDLE_HEATING');
      } else if (compact.includes('W')) {
        pushFeature('HANDLE_HEATING');
      }

      if (compact.includes('D')) {
        pushFeature('CATALYST');
      }

      if (/\bTC?\b|TC-/.test(working)) {
        if (role === 'CHAINSAW') pushFeature('TOP_HANDLE');
        else if (role === 'HEDGETRIMMER') pushFeature('TRIM_BLADE');
        else pushFeature('SEPARABLE_SHAFT');
      }

      if (/\bK\b/.test(working)) {
        pushFeature('SHORT_SHAFT');
      }
      if (/\bL\b/.test(working)) {
        pushFeature('LONG_OR_LOW_NOISE');
      }
      if (compact === 'S' && classic) {
        pushFeature('SUPER_EDITION');
      } else if (compact === 'S' && !classic) {
        unconfirmedTokens.push('S');
      }
      for (const tk of ['P', 'N', 'Z', 'X']) {
        if (compact === tk || new RegExp(`\\b${tk}\\b`).test(working)) {
          unconfirmedTokens.push(tk);
        }
      }
    }
  }

  const altersSpecsOrWeight = features.some((f) => f.altersSpecsOrWeight);
  const evidenceStatus = features.length > 0
    ? 'CONTEXT_VERIFIED'
    : (unconfirmedTokens.length > 0 ? 'UNCONFIRMED_GENERIC_TOKEN' : 'BASE_MODEL');

  return {
    variant_name: name,
    suffix: normalizedSuffix || null,
    category_role: role,
    drive_context: drive.isBattery ? 'BATTERY' : (drive.isElectric ? 'CORDED_ELECTRIC' : (drive.isManual ? 'MANUAL_SPRAYER' : 'COMBUSTION')),
    evidence_status: evidenceStatus,
    features,
    unconfirmed_tokens: [...new Set(unconfirmedTokens)],
    alters_specs_or_weight: altersSpecsOrWeight,
    inheritance_note: altersSpecsOrWeight
      ? (isGerman
        ? 'Diese Ausführung enthält Ausstattungsmerkmale, die Gewicht, Abmessungen oder Teilewahl beeinflussen können; Werte werden ohne gesonderten Beleg nicht blind vom Grundmodell übernommen.'
        : 'Deze uitvoering bevat uitrustingskenmerken die gewicht, afmetingen of onderdelenskeuze kunnen beïnvloeden; waarden worden niet blind van het basismodel gekopieerd zonder afzonderlijk bewijs.')
      : (unconfirmedTokens.length > 0
        ? (isGerman
          ? `Die Kennung "${unconfirmedTokens.join(', ')}" belegt ohne ergänzende Modelldokumentation kein allgemeines Technologiemerkmal.`
          : `Aanduiding "${unconfirmedTokens.join(', ')}" heeft geen generiek bevestigd technologiekenmerk zonder aanvullende modeldocumentatie.`)
        : null)
  };
}

/**
 * Builds deduplicated Variant Intelligence entries for a model from parts_model_variants.json.
 * @param {object} modelObj
 * @param {Array} allVariants
 * @param {{locale?: string}} [options]
 * @returns {object}
 */
export function buildModelVariantIntelligence(modelObj, allVariants = [], options = {}) {
  if (!modelObj) return { variants: [], base_decoded: null, documented_count: 0 };
  const locale = options?.locale || 'nl-NL';
  const cid = String(modelObj.canonical_model_id || modelObj.slug || '').replace(/-/g, '_').toLowerCase();
  const baseNameLower = String(modelObj.model_name || '').toLowerCase();
  const matching = allVariants.filter((v) => {
    const vCid = String(v.canonical_model_id || '').toLowerCase();
    const vBase = String(v.base_model_name || '').toLowerCase();
    return vCid === cid || (baseNameLower && vBase === baseNameLower);
  });

  const baseDecoded = decodeStihlVariant(modelObj.model_name, modelObj, { locale });
  const seen = new Set();
  const variants = [];
  for (const row of matching) {
    const key = String(row.variant_name || '').trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    const decoded = decodeStihlVariant(key, { ...modelObj, base_model_name: row.base_model_name }, { locale });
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
