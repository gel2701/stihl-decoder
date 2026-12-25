/**
 * Official STIHL manual PDF extractor (Fase HANDLEIDINGEN-1).
 *
 * Reads a downloaded official STIHL PDF with pdfjs-dist, selects the technical
 * data pages of the requested language section (multilingual legacy PDFs are
 * supported) and extracts only explicitly stated, model-scoped values with
 * PDF page references. Ambiguous or multi-model table cells are skipped so
 * they can be recorded as NEEDS_EVIDENCE instead of being guessed.
 */

import fs from 'fs';

const TECH_HEADINGS = {
  nl: /(?:Technische\s+gegevens|Technische\s+specificaties)/i,
  de: /(?:Technische\s+Daten|Technische\s+Angaben)/i,
  en: /(?:Technical\s+data|Specifications?)/i,
  fr: /(?:Caractéristiques\s+techniques|Spécifications?)/i,
  it: /(?:Dati\s+tecnici|Specifiche)/i,
  es: /(?:Datos\s+técnicos|Especificaciones)/i
};

const LANGUAGE_PRIORITY = ['nl', 'de', 'en', 'fr', 'it', 'es'];

const LABELS = {
  displacement_cc: /(?:Hubraum|Cilinderinhoud|Cylindrée|Displacement|Cilindrada|Cilindrata|Cylinderinhoud)\s*:?/gi,
  power_kw: /(?:Leistung\b(?!\s*s?aufnahme)(?:\s+(?:gemäß|nach)[^:]{0,30})?|Vermogen(?:\s+(?:volgens|naar)[^:]{0,40})?|Puissance(?:\s+selon[^:]{0,40})?|Power rating|Rated power|Engine power|Power output|Power input|Rating(?=\s*(?::|\d))|Power(?=\s*(?::|\d))|Potencia|Potenza)\s*:?/gi,
  weight_kg: /(?:Gewicht|Poids|Weight|Peso)\s*:?/gi,
  idle_speed_rpm: /(?:Leerlaufdrehzahl(?:\s+(?:gemäß|nach|laut)\b[^:]{0,45})?|Stationair(?:\s+toerental)?(?:\s+(?:volgens|naar|conform)\b[^:]{0,55})?|Ralenti(?:\s+(?:selon|conforme)\b[^:]{0,40})?|Idle speed(?:\s+(?:according|per)\b[^:]{0,40})?|Ralentí(?:\s+(?:según|conforme)\b[^:]{0,40})?|Minimo(?:\s+secondo\b[^:]{0,40})?)\s*:?/gi,
  fuel_tank_ml: /(?:Maximum\s+fuel\s+capacity|Fuel\s+capacity|Maximaler\s+Inhalt\s+des\s+Kraftstofftanks?|Maximaler\s+Inhalt\s+des\s+Kraftstoffbehälters?|Kraftstofftankinhalt|Kraftstoffbehälterinhalt|Kraftstofftankvolumen|Maximale[rn]?\s+(?:Inhoud|inhoud)\s+(?:van\s+de\s+|van\s+het\s+)?(?:brandstoftank|benzinetank)|Inhoud\s+(?:van\s+de\s+)?(?:brandstoftank|benzinetank)|Brandstoftankinhoud|Benzinetankinhoud|Capacité\s+maximale\s+du\s+réservoir\s+de\s+carburant|Capacité\s+du\s+réservoir\s+(?:de|à)\s+carburant|Maximum\s+fuel\s+tank\s+capacity|Fuel\s+tank\s+capacity|Capacidad\s+máxima\s+del\s+depósito\s+de\s+combustible|Capacidad\s+del\s+depósito\s+de\s+combustible|Capacità\s+massima\s+del\s+serbatoio\s+del\s+carburante|Capacità\s+del\s+serbatoio\s+del\s+carburante)\s*:?/gi,
  oil_tank_ml: /(?:Maximaler\s+Inhalt\s+des\s+Öltanks?|Öltankinhalt|Kettenöltankinhalt|Öltankvolumen|Maximale[rn]?\s+(?:Inhoud|inhoud)\s+(?:van\s+de\s+|van\s+het\s+)?(?:olietank|kettingolietank)|Inhoud\s+(?:van\s+de\s+)?(?:olietank|kettingolietank)|Olietankinhoud|Kettingolietankinhoud|Capacité\s+maximale\s+du\s+réservoir\s+(?:d['’]|de\s+l['’])huile|Capacité\s+du\s+réservoir\s+(?:à|d['’])huile|Maximum\s+oil\s+tank\s+capacity|Oil\s+tank\s+capacity|Capacidad\s+máxima\s+del\s+depósito\s+de\s+aceite|Capacidad\s+del\s+depósito\s+de\s+aceite|Capacità\s+massima\s+del\s+serbatoio\s+dell['’]olio|Capacità\s+del\s+serbatoio\s+dell['’]olio)\s*:?/gi,
  spark_plug: /(?:Zugelassene\s+Zündkerzen|Zulässige\s+Zündkerzen|Zündkerzen?(?!\s*(?:stecker|kabel|schlüssel))|Vrijgegeven\s+bougies?|Toegelaten\s+bougies?|Bougies?\s+(?:d['’]allumage\s+)?(?:autorisées?|recommandées?)?|Bougies?|Approved\s+spark\s+plugs?|Spark\s+plugs?|Bujías?\s+(?:autorizadas?|recomendadas?)?|Bujías?|Candele?\s+(?:di\s+accensione\s+)?(?:ammesse?|consigliate?)?|Candelas?|Candele?)(?:\s*\([^)]*\))?\s*:?/gi,
  electrode_gap_mm: /(?:Elektrodenabstand(?:\s+der Zündkerze)?|Elektrodeafstand(?:\s+van de bougie)?|Écartement des électrodes(?:\s+de la bougie)?|Electrode gap(?:\s+of the spark plug)?|Distancia entre electrodos|Distanza tra gli elettrodi)\s*:?/gi,
  chain_pitch: /(?:Teilung|Kettingsteek|Pas de chaîne|Chain pitch|Paso de cadena|Passo catena)\s*:?/gi,
  chain_gauge_mm: /(?:Nutbreite|Groefbreedte|Jauge(?:\s*\([^)]*\))?|Gauge|Ancho de ranura|Larghezza della scanalatura)\s*:?/gi,
  guide_bar_lengths_cm: /(?:Führungsschienenlängen?|Längen?\s+der\s+Führungsschienen?|Zulässige\s+Längen?\s+der\s+Führungsschienen?|Schnittlängen|Zaagbladlengtes|Zaagbladlengte|Lengtes?\s+(?:van\s+de\s+)?zaagbladen|Toegestane\s+zaagbladlengtes|Longueurs?\s+(?:de\s+coupe|du\s+guide|de\s+guide)|Cutting\s+lengths?|Guide\s+bar\s+lengths?|Longitudes?\s+de\s+corte|Lunghezze?\s+di\s+taglio)\s*:?/gi,
  blade_length_mm: /(?:Messerbalkenlänge|Mesbalklengte|Schwertlänge|Snijlengte|Blade length|Cutting length|Longueur de coupe|Longitud de (?:la cuchilla|corte)|Lunghezza (?:barra di taglio|di taglio))\s*:?/gi,
  blowing_force_n: /(?:Blaskraft|Blaaskracht|Blowing force|Force de soufflage|Fuerza de soplado|Forza di soffiaggio)\s*:?/gi,
  air_velocity_m_s: /(?:Maximale Luftgeschwindigkeit|Maximale luchtsnelheid|Durchschnittliche Luftgeschwindigkeit|Gemiddelde luchtsnelheid|Average air velocity|Max\.? air velocity|Air velocity|Air speed|Vitesse de l'air|Velocidad del aire|Velocità dell'aria)\s*:?/gi,
  air_flow_m3_h: /(?:Luftdurchsatz|Luchtdoorzet|Luchtverplaatsing|Air throughput|Débit d'air|Caudal de aire|Portata d'aria)\s*:?/gi
};

const LANGUAGE_STOPWORDS = {
  nl: /\b(?:de|het|een|van|voor|met|niet|worden|wordt|bij|aan|uit|is|op|te|dat|deze|kan|moet|en|of|vanaf)\b/gi,
  de: /\b(?:der|die|das|und|mit|nicht|wird|werden|bei|für|ist|auf|dem|den|ein|eine|einen|muss|kann|oder|von)\b/gi,
  en: /\b(?:the|and|with|not|is|are|for|of|to|in|on|this|that|must|can|be|or|from)\b/gi,
  fr: /\b(?:le|la|les|des|du|et|avec|ne|pas|est|pour|dans|sur|une|un|doit|peut|ou|aux)\b/gi,
  it: /\b(?:il|lo|la|i|gli|le|di|del|della|e|con|non|per|nel|nella|una|un|deve|può)\b/gi,
  es: /\b(?:el|la|los|las|de|del|y|con|no|para|en|una|un|debe|puede|o)\b/gi
};

const DIRECT_LANG_MARKERS = {
  nl: /\bNederlands\b/g,
  de: /\bdeutsch\b/g,
  en: /\bEnglish\b/g,
  fr: /\bfrançais\b/g,
  it: /\bitaliano\b/g,
  es: /\bespañol\b/g
};

const MECHANISM_PATTERNS = {
  CLUTCH: {
    nl: /(?:centrifugaalkoppeling|koppeling\s+tussen\s+(?:motor|motoras)|koppeling\s+(?:voor|naar|van\s+de\s+aandrijving)|koppeling|fl?iehkraftkupplung)/i,
    de: /(?:Fliehkraftkupplung|Kupplung\s+(?:der|für|trommel)|Kupplungstrommel|Kupplungsbelag|Kupplung)/i,
    en: /(?:centrifugal clutch|clutch\s*(?:drum|assembly|shoe)?|clutch)/i,
    fr: /(?:embrayage centrifuge|embrayage)/i,
    it: /(?:frizione centrifuga|frizione)/i,
    es: /(?:embrague centrífugo|embrague)/i
  },
  DRIVE_SHAFT: {
    nl: /(?:starre\s+)?aandrijfas/i,
    de: /(?:starre\s+)?Antriebswelle/i,
    en: /(?:rigid\s+)?drive shaft/i,
    fr: /(?:arbre de transmission|arbre d['’]entraînement)(?:\s+rigide)?/i,
    it: /albero di trasmissione/i,
    es: /eje de transmisión/i
  },
  ANGLE_GEARBOX: {
    nl: /(?:haakse\s+overbrenging|winkelhaakoverbrenging|haakse\s+tandwielkast)/i,
    de: /Winkelgetriebe/i,
    en: /(?:angle gearbox|bevel gear(?:box)?)/i,
    fr: /renvoi d['’]angle/i,
    it: /trasmissione angolare/i,
    es: /transmisión angular/i
  },
  BELT_DRIVE: {
    nl: /(?:aandrijfriem|riemaandrijving|V-riem)/i,
    de: /(?:Antriebsriemen|Keilriemen|Riemenantrieb)/i,
    en: /(?:drive belt|V-belt)/i,
    fr: /courroie d['’]entraînement/i,
    it: /cinghia di trasmissione/i,
    es: /correa de transmisión/i
  },
  TRANSMISSION: {
    nl: /(?:mechanische\s+overbrenging|overbrengingskast|tandwielkast|reductiekast)/i,
    de: /(?:Getriebe|Schneckengetriebe|Stirnradgetriebe)/i,
    en: /(?:gearbox|gear\s+reduction|mechanical\s+transmission|transmission\s+gears?)/i,
    fr: /(?:boîte\s+de\s+vitesses|transmission\s+mécanique|réducteur\s+(?:de\s+vitesse|mécanique|à\s+engrenages)|engrenages?)/i,
    it: /(?:riduttore\s+(?:di\s+velocità|meccanico|a\s+ingranaggi)|trasmissione\s+meccanica|ingranaggi?)/i,
    es: /(?:caja\s+de\s+cambios|transmisión\s+mecánica|reductor\s+(?:de\s+velocidad|mecánico)|engranajes?)/i
  },
  DIRECT_DRIVE: {
    nl: /directe\s+aandrijving/i,
    de: /Direktantrieb/i,
    en: /direct drive/i,
    fr: /entraînement direct/i,
    it: /azionamento diretto/i,
    es: /accionamiento directo/i
  }
};

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeModelKey(value) {
  return String(value || '').toUpperCase().replace(/^STIHL\s+/, '').replace(/[^A-Z0-9]+/g, '');
}

export function detectPageLanguage(text) {
  const haystack = String(text || '');
  const scores = {};
  for (const [lang, marker] of Object.entries(DIRECT_LANG_MARKERS)) {
    const matches = haystack.match(marker);
    if (matches) scores[lang] = (scores[lang] || 0) + matches.length * 6;
  }
  for (const [lang, marker] of Object.entries(LANGUAGE_STOPWORDS)) {
    const matches = haystack.match(marker);
    if (matches) scores[lang] = (scores[lang] || 0) + matches.length;
  }
  let best = null;
  let bestScore = 0;
  for (const lang of LANGUAGE_PRIORITY) {
    if ((scores[lang] || 0) > bestScore) {
      best = lang;
      bestScore = scores[lang];
    }
  }
  return bestScore >= 3 ? best : null;
}

function isTocPage(text) {
  return (String(text || '').match(/\.{5,}/g) || []).length >= 2;
}

function countTechnicalLabels(text) {
  let count = 0;
  for (const regex of Object.values(LABELS)) {
    regex.lastIndex = 0;
    if (regex.test(text)) count += 1;
  }
  return count;
}

/**
 * Finds the technical data pages for a language section. Technical tables can
 * span multiple pages; consecutive pages with technical labels are included.
 */
function technicalPageScore(text) {
  if (isTocPage(text)) return 0;
  let score = 0;
  for (const [field, regex] of Object.entries(LABELS)) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text))) {
      const tail = text.slice(match.index + match[0].length, match.index + match[0].length + 90);
      if (/\d/.test(tail) || (field === 'spark_plug' && /(?:BOSCH|NGK|CHAMPION|STIHL|ZK|WSR|CMR|USR)/i.test(tail))) {
        score += 1;
        break;
      }
    }
  }
  return score;
}

export function findTechnicalSection(pages, preferredLanguage = 'nl', options = {}) {
  const order = options.strictLanguage
    ? [preferredLanguage]
    : [preferredLanguage, ...LANGUAGE_PRIORITY.filter((lang) => lang !== preferredLanguage)];
  for (const language of order) {
    const heading = TECH_HEADINGS[language];
    if (!heading) continue;
    const candidates = pages
      .map((page) => ({ page, score: heading.test(page.text) ? technicalPageScore(page.text) : 0 }))
      .filter((entry) => entry.score >= 1);
    if (candidates.length === 0) continue;
    candidates.sort((a, b) => (b.score - a.score) || (b.page.pdfPage - a.page.pdfPage));
    const startPage = candidates[0].page;
    const startIndex = pages.findIndex((page) => page.pdfPage === startPage.pdfPage);
    const sectionPages = [startPage];
    // Some technical tables start on the previous page (running header repeats
    // the section title on the continuation page). Walk backwards only into
    // pages that clearly belong to the same language section.
    for (let i = startIndex - 1; i >= Math.max(0, startIndex - 2); i -= 1) {
      const prev = pages[i];
      const prevLang = detectPageLanguage(prev.text);
      const foreignHeading = Object.entries(TECH_HEADINGS).some(([lang, regex]) => lang !== language && regex.test(prev.text));
      if (foreignHeading || isTocPage(prev.text) || technicalPageScore(prev.text) < 1) break;
      if (prevLang && prevLang !== language && heading.test(prev.text) === false) break;
      sectionPages.unshift(prev);
    }
    for (let i = startIndex + 1; i < Math.min(pages.length, startIndex + 5); i += 1) {
      const next = pages[i];
      const nextLang = detectPageLanguage(next.text);
      if (nextLang && nextLang !== language) break;
      if (isTocPage(next.text)) break;
      // A new top-level numbered section (e.g. EU declaration, environment)
      // ends the technical data block, even if it repeats a technical value.
      if (/^\s*(?:[1-9]|[1-9][0-9])\s+[A-ZÀ-Ý]/.test(next.text.slice(0, 80))) break;
      const continuesTechnicalTable = /(?:Zaagketting|Sägekette|Zaagblad|Führungsschiene|Schnittlängen|Messerbalken|Schneidmesser|Rollomatic|Duromatic|Kettingtandwielen|Kettenrad|Kettenzahnrad|Blaskraft|Luftdurchsatz|Luchtverplaatsing)/i.test(next.text);
      if (technicalPageScore(next.text) < 1 && !continuesTechnicalTable) break;
      const foreignHeading = Object.entries(TECH_HEADINGS).some(([lang, regex]) => lang !== language && regex.test(next.text));
      if (foreignHeading) break;
      sectionPages.push(next);
    }
    return { language, pages: sectionPages };
  }
  return null;
}

function getLabelCandidates(pages) {
  const candidates = [];
  for (const page of pages) {
    const { text, pdfPage } = page;
    const matches = [];
    for (const [field, regex] of Object.entries(LABELS)) {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(text))) {
        matches.push({ field, start: match.index, end: match.index + match[0].length, label: match[0] });
      }
    }
    matches.sort((a, b) => a.start - b.start);
    for (const match of matches) {
      const next = matches.find((candidate) => candidate.start >= match.end);
      const end = Math.min(text.length, match.end + 240, next ? next.start : text.length);
      const raw = text.slice(match.end, end).replace(/^[\s:;,–—-]+/, '').trim();
      if (!raw) continue;
      candidates.push({ ...match, raw, pdfPage, pageText: text });
    }
  }
  return candidates;
}

function findModelMentionBefore(text, index, knownModels) {
  const before = text.slice(Math.max(0, index - 140), index).toUpperCase();
  let best = null;
  let bestPos = -1;
  for (const name of knownModels) {
    const key = name.toUpperCase();
    const pos = before.lastIndexOf(key);
    if (pos > bestPos) {
      best = name;
      bestPos = pos;
    }
  }
  return best;
}

/**
 * If the candidate block lists model-specific pairs ("MS 261 C-M: 4,9 kg"),
 * keep only the current model's pair. Returns null when other model pairs are
 * present but the current model is not listed.
 */
function selectModelPair(raw, modelName) {
  const pairRegex = /\b([A-Z]{1,4}\s*\d{2,4}[A-Za-z0-9\s\-\./]{0,45}?)\s*:\s*/g;
  const pairs = [];
  let match;
  while ((match = pairRegex.exec(raw))) {
    pairs.push({ name: match[1].trim(), start: match.index, end: match.index + match[0].length });
  }
  if (pairs.length === 0) return raw;
  const wanted = normalizeModelKey(modelName);
  const ownIndex = pairs.findIndex((pair) => normalizeModelKey(pair.name) === wanted);
  if (ownIndex === -1) return null;
  const own = pairs[ownIndex];
  const next = pairs[ownIndex + 1];
  const valueEnd = next ? next.start : Math.min(raw.length, own.end + 90);
  return raw.slice(own.end, valueEnd).trim();
}

function parseNumeric(raw) {
  const match = String(raw || '').replace(/\u00a0/g, ' ').match(/(\d{1,3}(?:[.\s]\d{3})*(?:[.,]\d+)?|\d+(?:[.,]\d+)?)/);
  if (!match) return null;
  let value = match[1].replace(/\s/g, '');
  if (value.includes(',') && value.includes('.')) value = value.replace(/\./g, '').replace(',', '.');
  else if (value.includes(',')) value = value.replace(',', '.');
  else if (/^\d{1,3}(?:\.\d{3})+$/.test(value)) value = value.replace(/\./g, '');
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizePitch(raw) {
  const s = String(raw || '');
  if (/1\s*\/\s*4/.test(s)) return '1/4"';
  if (/\.?\s*325/.test(s)) return '.325"';
  if (/3\s*\/\s*8\s*[“”"']?\s*P\b/i.test(s)) return '3/8" P';
  if (/3\s*\/\s*8/.test(s)) return '3/8"';
  if (/\.?\s*404/.test(s)) return '.404"';
  return null;
}

function parseFieldValue(field, rawValue, modelName) {
  let raw = String(rawValue || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const selected = selectModelPair(raw, modelName);
  if (selected === null) return null;
  raw = selected;

  if (field === 'displacement_cc') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:cm\s*[³3]|cc)\b/i);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    return value >= 9 && value <= 200 ? { value, unit: 'cm³' } : null;
  }
  if (field === 'power_kw') {
    if (/^(?:s?aufnahme|Leistungsaufnahme|Power consumption|Opgenomen vermogen|Consumo de potencia|Puissance absorbée|Potenza assorbita)/i.test(raw)) return null;
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*(kW|W)\b/i);
    if (!m) return null;
    const unit = m[2].toLowerCase() === 'w' ? 'W' : 'kW';
    const value = Number(m[1].replace(',', '.')) / (unit === 'W' ? 1000 : 1);
    if (!(value >= 0.1 && value <= 15)) return null;
    const hpMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:PS|pk|HP|ch)\b/i);
    return {
      value: Math.round(value * 10000) / 10000,
      unit: 'kW',
      secondary: hpMatch ? { field: 'power_hp', value: Number(hpMatch[1].replace(',', '.')), unit: 'PS' } : null
    };
  }
  if (field === 'weight_kg') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*kg\b/i);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    return value >= 0.3 && value <= 60 ? { value, unit: 'kg' } : null;
  }
  if (field === 'idle_speed_rpm') {
    const matches = [...raw.matchAll(/(?<![\d.,])(\d{1,2}[,.]\d{3}|\d{3,5})\s*(?:1\s*\/\s*min|U\/min|min\s*[-−]\s*1|rpm)\b/gi)];
    for (const m of matches) {
      const value = Number(m[1].replace(/[.,\s]/g, ''));
      if (value >= 500 && value <= 4500) return { value, unit: '1/min' };
    }
    return null;
  }
  if (field === 'fuel_tank_ml' || field === 'oil_tank_ml') {
    const cm3 = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:cm\s*[³3]|cc)\b/i);
    const ml = raw.match(/(\d+(?:[.,]\d+)?)\s*ml\b/i);
    const litre = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:l|litres?)\b/i);
    let value = null;
    if (cm3) value = Number(cm3[1].replace(',', '.'));
    else if (ml) value = Number(ml[1].replace(',', '.'));
    else if (litre) value = Math.round(Number(litre[1].replace(',', '.')) * 1000);
    return value != null && value >= 20 && value <= 5000 ? { value, unit: 'ml' } : null;
  }
  if (field === 'electrode_gap_mm') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*mm\b/i);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    return value >= 0.2 && value <= 1.5 ? { value, unit: 'mm' } : null;
  }
  if (field === 'chain_pitch') {
    const pitch = normalizePitch(raw);
    return pitch ? { value: pitch, unit: 'inch' } : null;
  }
  if (field === 'chain_gauge_mm') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*mm\b/i);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    return [1.1, 1.3, 1.5, 1.6].includes(value) ? { value, unit: 'mm' } : null;
  }
  if (field === 'spark_plug') {
    const value = raw
      .split(/(?:Zündkerze|Bougie|Spark plug|Bujía|Candela|Elektrodenabstand|Elektrodeafstand|Écartement|Electrode gap)\b/i)[0]
      .replace(/^[\s:;,–—-]*(?:\([^)]*\)\s*:?\s*)*/, '')
      .replace(/[;,.\s–—-]+$/, '')
      .trim();
    if (value.length < 4 || value.length > 120) return null;
    if (!/(?:BOSCH|NGK|CHAMPION|STIHL|ZK|WSR|BPMR|CMR|USR|L7T|RCJ|CJ|DENSO|NIPPON)/i.test(value)) return null;
    return { value, unit: null };
  }
  if (field === 'guide_bar_lengths_cm' || field === 'blade_length_mm') {
    const unit = field === 'blade_length_mm' ? 'mm' : 'cm';
    const regex = unit === 'mm' ? /(\d{2,4}(?:[.,]\d+)?(?:\s*(?:,|und|en|and|et|y|e|\/|-)\s*\d{2,4}(?:[.,]\d+)?)*)\s*mm\b/i : /(\d{2,3}(?:[.,]\d+)?(?:\s*(?:,|und|en|and|et|y|e|\/|-)\s*\d{2,3}(?:[.,]\d+)?)*)\s*cm\b/i;
    const m = raw.match(regex);
    if (!m) return null;
    const values = [...new Set((m[1].match(/\d{2,4}(?:[.,]\d+)?/g) || []).map((v) => Number(v.replace(',', '.'))))];
    if (values.length === 0) return null;
    const valid = unit === 'mm' ? values.every((v) => v >= 100 && v <= 1200) : values.every((v) => v >= 10 && v <= 150);
    return valid ? { value: values.sort((a, b) => a - b), unit } : null;
  }
  if (field === 'blowing_force_n') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*N\b/);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    return value >= 1 && value <= 100 ? { value, unit: 'N' } : null;
  }
  if (field === 'air_velocity_m_s') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*m\/s\b/i);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    return value >= 1 && value <= 120 ? { value, unit: 'm/s' } : null;
  }
  if (field === 'air_flow_m3_h') {
    const m = raw.match(/(\d[\d.\s]{1,5})\s*m\s*[³3]\s*\/\s*h/i);
    if (!m) return null;
    const value = Number(m[1].replace(/[.\s]/g, ''));
    return value >= 50 && value <= 5000 ? { value, unit: 'm³/h' } : null;
  }
  return null;
}

function extractModelWeightFallback(pages, modelName) {
  const modelPattern = new RegExp(
    `\\b${escapeRegex(modelName)}\\b(?![A-Za-z0-9])(?!\\s*\\d\\))(?:\\s*\\([^)]*\\))?\\s*:?\\s*(?:\\d+(?:[.,]\\d+)?\\s*(?:lbs?\\.?|lb|kg)\\s*)?\\(?\\s*(\\d+(?:[.,]\\d+)?)\\s*kg\\b`,
    'g'
  );
  const found = [];
  for (const page of pages) {
    modelPattern.lastIndex = 0;
    let match;
    while ((match = modelPattern.exec(page.text))) {
      const value = Number(match[1].replace(',', '.'));
      if (value >= 0.3 && value <= 60) {
        found.push({ value, unit: 'kg', pdfPage: page.pdfPage, raw: match[0] });
      }
    }
  }
  const unique = [...new Map(found.map((item) => [String(item.value), item])).values()];
  return unique.length === 1 ? unique[0] : null;
}

function extractChainPitchFallback(pages) {
  const found = [];
  for (const page of pages) {
    const explicitRegex = /(?:steek|Teilung|Pas de chaîne|Chain pitch|Paso de cadena|Passo catena)[^.]{0,25}?(1\s*\/\s*4|3\s*\/\s*8|\.?\s*325|\.?\s*404)\s*(?:"|”|“|''|P)?/gi;
    let match;
    while ((match = explicitRegex.exec(page.text))) {
      const pitch = normalizePitch(match[1]);
      if (pitch) found.push({ value: pitch, unit: 'inch', pdfPage: page.pdfPage, raw: match[0] });
    }
  }
  if (found.length > 0) {
    const unique = [...new Map(found.map((item) => [item.value, item])).values()];
    return unique.length === 1 ? unique[0] : null;
  }
  // Fallback for chainsaw chain-combination tables (e.g. MS 500i): a single
  // pitch token in the technical pages is explicit. Multiple pitches (e.g.
  // MS 170 with 3/8" Picco and 1/4" Carving) stay ambiguous and are skipped.
  const tableTokens = [];
  for (const page of pages) {
    const tokenRegex = /(\.?\s*325|3\s*\/\s*8|1\s*\/\s*4|\.?\s*404)\s*(?:"|”|“|'')/g;
    let match;
    while ((match = tokenRegex.exec(page.text))) {
      const pitch = normalizePitch(match[1]);
      if (pitch) tableTokens.push({ value: pitch, unit: 'inch', pdfPage: page.pdfPage, raw: match[0] });
    }
  }
  const unique = [...new Map(tableTokens.map((item) => [item.value, item])).values()];
  return unique.length === 1 ? unique[0] : null;
}

function extractExplicitChainPitch(pages) {
  const found = [];
  const labelRegex = /(?:Sägekette(?:n)?|Saw chains?|Chaînes?|Zaagkettingen?|Kettingen?|Catene?|Cadenas?)\s*(?:bzw\.?|und|en|and|et|of|oder|\/|,|-)?\s*:?\s*(1\s*\/\s*4(?:\s*P)?|3\s*\/\s*8(?:\s*P)?|\.?\s*325|\.?\s*404)\s*["”]/gi;
  for (const page of pages) {
    let match;
    while ((match = labelRegex.exec(page.text))) {
      const pitch = normalizePitch(match[1]);
      if (pitch) found.push({ value: pitch, unit: 'inch', pdfPage: page.pdfPage, raw: match[0] });
    }
  }
  const unique = [...new Map(found.map((item) => [item.value, item])).values()];
  return unique.length === 1 ? unique[0] : null;
}

function extractGuideBarLengthsFallback(pages) {
  const found = [];
  for (const page of pages) {
    const explicitRegex = /(?:Zaagblad|Führungsschiene|Führungsschienen|Guide[ -]?bar|Lengte|Längen|Longueurs?|Longitud|Lunghezza)[^.]{0,140}?(\d{2,3}(?:\s*(?:,|und|en|and|et|\/|-)\s*\d{2,3})*)\s*cm\b/gi;
    let match;
    while ((match = explicitRegex.exec(page.text))) {
      const values = [...new Set((match[1].match(/\d{2,3}/g) || []).map(Number))].filter((value) => value >= 20 && value <= 120).sort((a, b) => a - b);
      if (values.length > 0) found.push({ value: values, unit: 'cm', pdfPage: page.pdfPage, raw: match[0].slice(0, 180) });
    }
    // Chain-combination tables (e.g. MS 500i) list the bar length as a
    // standalone "40 cm" cell after the pitch and gauge columns.
    const tableRegex = /(?<![\d.,])(\d{2,3})\s*cm\b(?!\s*[³3])/g;
    while ((match = tableRegex.exec(page.text))) {
      const value = Number(match[1]);
      if (value >= 20 && value <= 120) {
        const prefix = page.text.slice(Math.max(0, match.index - 80), match.index);
        if (/(?:Zaagblad|Führungsschiene|Rollomatic|Duromatic|Steek|Teilung|Chain|Sägekette|Zaagketting)/i.test(prefix)) {
          found.push({ value: [value], unit: 'cm', pdfPage: page.pdfPage, raw: match[0] });
        }
      }
    }
  }
  if (found.length === 0) return null;
  const union = [...new Set(found.flatMap((item) => item.value))].sort((a, b) => a - b);
  const pdfPages = [...new Set(found.map((item) => item.pdfPage))].sort((a, b) => a - b);
  return { ...found[0], value: union, pdfPages, rawValue: found.map((item) => item.raw).join(' | ').slice(0, 320) };
}

export function listOtherModels(pages, modelName, knownModels = []) {
  const wanted = normalizeModelKey(modelName);
  const knownKeys = new Set((knownModels || []).map(normalizeModelKey).filter(Boolean));
  knownKeys.add(wanted);
  const seen = new Set();
  // Tokenise model designations with their variant suffixes (e.g. MS 180 C-BE,
  // MS 170 2-MIX, HS 82 RC, MS 500i). A bare base model inside a longer
  // variant is one token, not a second model.
  const regex = /\b((?:MSA|MSE|TSA|BGA|BGE|FSA|HSE|HSA|RMA|RME|KMA|KGA|HLA|HTA|SHA|MS|FS|BG|BR|HS|HL|HT|FC|FR|BT|TS|SP|SE|RE|EL|E)\s?\d{2,4}(?:[a-z](?![A-Za-z]))?(?:[ -](?:[A-Z]{1,2}(?:-[A-Za-z0-9]{1,4})?|\d+(?:-[A-Za-z]{2,4})?)){0,3})\b/g;
  for (const page of pages) {
    let match;
    regex.lastIndex = 0;
    while ((match = regex.exec(page.text))) {
      const key = normalizeModelKey(match[1]);
      if (!key || key === wanted) continue;
      const prefix = match[1].trim().split(/\s+/)[0].toUpperCase();
      if (prefix.length === 1) {
        // "Rollomatic E 11" contains "E 11", but that is not an electric model.
        const accepted = knownKeys.has(key) || key.startsWith(wanted) || wanted.startsWith(key);
        if (!accepted) continue;
      }
      seen.add(key);
    }
  }
  return [...seen];
}

export function textMentionsOtherModels(pages, modelName, knownModels = []) {
  return listOtherModels(pages, modelName, knownModels).length > 0;
}

const MODEL_TABLE_FIELDS = new Set([
  'displacement_cc', 'power_kw', 'weight_kg', 'idle_speed_rpm', 'fuel_tank_ml',
  'oil_tank_ml', 'chain_gauge_mm', 'guide_bar_lengths_cm', 'blade_length_mm',
  'air_velocity_m_s', 'air_flow_m3_h', 'blowing_force_n'
]);

function hasAmbiguousMultiModelValue(field, rawValue) {
  const raw = String(rawValue || '');
  if (field === 'weight_kg') {
    return new Set((raw.match(/\d+(?:[.,]\d+)?\s*kg\b/gi) || []).map((x) => x.replace(/\s+/g, ' '))).size > 1
      || (raw.match(/\d+(?:[.,]\d+)?\s*kg\b/gi) || []).length > 1;
  }
  if (field === 'power_kw') {
    return (raw.match(/\d+(?:[.,]\d+)?\s*kW\b/gi) || []).length > 1;
  }
  if (field === 'displacement_cc') {
    return (raw.match(/\d+(?:[.,]\d+)?\s*cm\s*[³3]/gi) || []).length > 1;
  }
  if (field === 'idle_speed_rpm') {
    return (raw.match(/\d[\d.\s]{1,6}\s*(?:1\s*\/\s*min|U\/min|min\s*[-−]\s*1|rpm)/gi) || []).length > 1;
  }
  if (field === 'fuel_tank_ml' || field === 'oil_tank_ml') {
    const values = [];
    for (const m of raw.matchAll(/(\d+(?:[.,]\d+)?)\s*(cm\s*[³3]|ml\b|l\b)/gi)) {
      const n = Number(m[1].replace(',', '.'));
      values.push(/^l$/i.test(m[2]) ? Math.round(n * 1000) : n);
    }
    return new Set(values.map((v) => Math.round(v))).size > 1;
  }
  if (field === 'chain_gauge_mm') {
    return new Set((raw.match(/\d+(?:[.,]\d+)?\s*mm\b/gi) || []).map((x) => x.replace(/\s+/g, ' '))).size > 1;
  }
  if (field === 'guide_bar_lengths_cm' || field === 'blade_length_mm') return true;
  return false;
}

const BLOCK_HEADER_FOLLOW = /^(?:Hubraum|Hub|Leistung|Drehmoment|Leerlaufdrehzahl|Zündkerzen?|Zulässige\s+Zündkerzen|Elektrodenabstand|Gewicht|Maximaler\s+Inhalt|Maximale|Kraftstofftank|Öltank|Bohrung|Schlag|Motor|Kühlung|Zündung|Schalldruck|Schallleistung|Vibrations|Vibration|Cilinderinhoud|Vermogen|Stationair|Bougies?|Elektrodeafstand|Inhoud|Boring|Slag|Geluid|Trilling|Tension|Puissance|Poids|Écartement|Capacité|Longueur|Cylindrée|Schnittlängen|Führungsschienen)/i;

function stripTrailingModelSuffix(name) {
  return String(name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
}

function computeBlockHeaders(pageText, allKnownModels) {
  const models = [...new Set((allKnownModels || []).map((name) => String(name || '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  if (models.length === 0) return [];
  const regex = new RegExp(`(?:${models.map(escapeRegex).join('|')})(?:\\s*\\([^)]*\\))?\\s*[–—-]\\s*`, 'gi');
  const headers = [];
  let match;
  while ((match = regex.exec(pageText))) {
    const end = match.index + match[0].length;
    const following = pageText.slice(end, end + 45);
    if (!BLOCK_HEADER_FOLLOW.test(following) && !/^[\p{L}][\p{L}\-°]{2,24}(?:\s+[\p{L}\-°]{2,20})?\s*:/u.test(following)) continue;
    const modelText = match[0].replace(/\s*[–—-]\s*$/, '');
    headers.push({ model: stripTrailingModelSuffix(modelText), start: match.index, end });
  }
  const headingRegex = new RegExp(`(?:Technische\\s+Daten|Technische\\s+gegevens|Technical\\s+data|Specifications?|Caractéristiques\\s+techniques|Dati\\s+tecnici|Datos\\s+técnicos)\\s*:?\\s+(${models.map(escapeRegex).join('|')})(?![A-Za-z0-9])`, 'gi');
  while ((match = headingRegex.exec(pageText))) {
    headers.push({ model: stripTrailingModelSuffix(match[1]), start: match.index, end: match.index + match[0].length });
  }
  headers.sort((a, b) => a.start - b.start);
  return headers;
}

function rawMentionsOtherModel(raw, modelName, allKnownModels) {
  const wanted = normalizeModelKey(modelName);
  const upper = String(raw || '').toUpperCase();
  for (const name of allKnownModels || []) {
    if (normalizeModelKey(name) === wanted) continue;
    const escaped = String(name).toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[^A-Z0-9])${escaped}(?![A-Z0-9])`).test(upper)) return true;
  }
  return false;
}

function mergeFieldResults(candidates, field, modelName, allKnownModels, otherModelsOnPages = false) {
  const usable = [];
  const wanted = normalizeModelKey(modelName);
  for (const candidate of candidates.filter((item) => item.field === field)) {
    const selected = selectModelPair(candidate.raw, modelName);
    if (selected === null) continue;
    const modelSpecificPair = selected !== candidate.raw;
    const blockModel = candidate.activeBlockModel ? normalizeModelKey(candidate.activeBlockModel) : null;
    if (!modelSpecificPair && blockModel && blockModel !== wanted) continue;
    if (field === 'chain_pitch') {
      const rawPitch = String(candidate.raw || '');
      const context = String(candidate.pageText || '');
      if (/^(?:der\s+Führungsschiene\s+ab|Nur\s+für\s+Carving|Only\s+for\s+Carving|Uniquement\s+pour\s+le\s+carving)/i.test(rawPitch)) continue;
      if (/Mindestnuttiefe/i.test(context.slice(Math.max(0, context.indexOf(rawPitch.slice(0, 12))) - 80, context.indexOf(rawPitch.slice(0, 12)) + 40))) continue;
    }
    if (!modelSpecificPair && otherModelsOnPages) {
      if (MODEL_TABLE_FIELDS.has(field) && (hasAmbiguousMultiModelValue(field, candidate.raw) || rawMentionsOtherModel(candidate.raw, modelName, allKnownModels))) continue;
      if (field === 'spark_plug' && rawMentionsOtherModel(candidate.raw, modelName, allKnownModels)) continue;
    }
    const parsed = parseFieldValue(field, candidate.raw, modelName);
    if (!parsed) continue;
    usable.push({
      ...parsed,
      pdfPage: candidate.pdfPage,
      rawValue: candidate.raw.slice(0, 240),
      label: candidate.label,
      modelSpecificPair
    });
  }
  if (field === 'weight_kg') {
    const fallback = extractModelWeightFallback(candidates.map((c) => ({ pdfPage: c.pdfPage, text: c.pageText })), modelName);
    if (fallback && !usable.some((item) => item.value === fallback.value && item.modelSpecificPair)) usable.push({ ...fallback, rawValue: fallback.raw, label: 'Gewicht', modelSpecificPair: true });
  }
  if (usable.length === 0) return null;
  if (field === 'guide_bar_lengths_cm' || field === 'blade_length_mm') {
    const union = [...new Set(usable.flatMap((item) => (Array.isArray(item.value) ? item.value : [item.value])))].sort((a, b) => a - b);
    if (union.length === 0) return null;
    const first = usable[0];
    return {
      ...first,
      value: union,
      rawValue: usable.map((item) => item.rawValue).join(' | ').slice(0, 480)
    };
  }
  if (field === 'air_velocity_m_s') {
    // Manuals distinguish maximum and average velocity; report the highest explicit value.
    return usable.sort((a, b) => b.value - a.value)[0];
  }
  const unique = [...new Map(usable.map((item) => [JSON.stringify(item.value), item])).values()];
  return unique.length === 1 ? unique[0] : null;
}

function findEngineDescription(pages) {
  const patterns = [
    { type: 'FOUR_STROKE_4_MIX', regex: /(?:STIHL\s+)?(?:Viertakt(?:motor|motoren|-\s?Motor|-\s?Motoren)\b|4[-–\s]?MIX(?!\s*[™®])(?:[-–\s]?Motor)?|vier[-–\s]?takt[-–\s]?motor|four[-–\s]?stroke[-–\s]?engine|moteur\s+quatre[-–\s]?temps|motore\s+quattro[-–\s]?tempi|motor\s+de\s+cuatro[-–\s]?tiempos|4[-–\s]?cycle\s+(?:engine|air-cooled)|four[-–\s]?cycle\s+(?:engine)?)/i },
    { type: 'TWO_STROKE', regex: /(?:STIHL\s+)?(?:(?:Eéncilinder|Eencilinder|Einzylinder|Moteur\s+monocylindrique|Single[-\s]?cylinder|Monocilindrico|Monocilíndrico|Un\s+cilindro)[-–\s]*(?:tweetakt|zweitakt|deux[-–\s]?temps|two[-–\s]?stroke|due\s+temi|de\s+dos\s+tiempos)[a-z]*\s*(?:motor|engine|moteur)?|(?:Zweitakt(?:motor|motoren|-\s?Motor|-\s?Motoren)|2[-–\s]?Takt[-–\s]?Motor|tweetakt(?:motor|motoren|-\s?motor)|moteur\s+deux[-–\s]?temps|two[-–\s]?stroke\s+engine|2[-–\s]?cycle\s+(?:air-cooled\s+)?engine|two[-–\s]?cycle\s+(?:air-cooled\s+)?engine))/i },
    { type: 'BRUSHLESS_ELECTRIC', regex: /(?:(?:Bürstenloser|Borstelloze|Brushless|Sans\s+balais|Sin\s+escobillas|Senza\s+spazzole)\s*(?:Elektro)?[Mm]otor|EC[\s-]?Motor|EC\s+motor|moteur\s+EC)/i },
    { type: 'ELECTRIC', regex: /(?:Elektromotor|Moteur\s+électrique|Electric\s+motor|Motor\s+eléctrico|Motore\s+elettrico|Netzanschluss|netstroom|Nennspannung|(?:Voltage|Spannung|Tension\s+nominale|Tensión\s+nominal|Tensione\s+nominale)\s*:?\s*(?:1\d{2}|2[0-3]\d)\s*V)/i }
  ];
  for (const page of pages) {
    if (/Trademarks?|Registered\s+Trademarks|Markenzeichen|Marques?\s+déposées?/i.test(page.text) && !/Technische\s+Daten|Technical\s+data|Specifications?|Technische\s+gegevens/i.test(page.text)) continue;
    for (const pattern of patterns) {
      const match = page.text.match(pattern.regex);
      if (match) return { type: pattern.type, raw: match[0].trim(), pdfPage: page.pdfPage };
    }
  }
  return null;
}

/**
 * Two-stroke fuel instructions (two-stroke oil mixed with petrol, 1:50) are an
 * explicit, page-referenced statement that the engine is a two-stroke engine.
 * They are only used when no direct engine-name match exists.
 */
function findTwoStrokeFuelEvidence(pages, language) {
  for (const page of pages) {
    const pageLanguage = detectPageLanguage(page.text);
    if (pageLanguage && pageLanguage !== language) continue;
    if (isTocPage(page.text)) continue;
    const match = page.text.match(/(?:Zweitakt[-–\s]?Motoröl|tweetakt(?:olie|motorolie)|two[-–\s]?stroke\s+(?:engine\s+)?oil|huile\s+(?:moteur\s+)?deux[-–\s]?temps|olio\s+per\s+motori\s+a\s+due\s+temi)[^.\n]{0,120}?1\s*:\s*50/i);
    if (match) return { type: 'TWO_STROKE', raw: match[0].trim(), pdfPage: page.pdfPage };
  }
  for (const page of pages) {
    const pageLanguage = detectPageLanguage(page.text);
    if (pageLanguage && pageLanguage !== language) continue;
    if (isTocPage(page.text)) continue;
    const match = page.text.match(/(?:Zweitakt[-–\s]?Motoröl|tweetakt(?:olie|motorolie)|two[-–\s]?stroke\s+(?:engine\s+)?oil|huile\s+(?:moteur\s+)?deux[-–\s]?temps|olio\s+per\s+motori\s+a\s+due\s+temi)/i);
    if (match) return { type: 'TWO_STROKE', raw: match[0].trim(), pdfPage: page.pdfPage };
  }
  return null;
}

function pageSnippet(text, index, length = 140) {
  const start = Math.max(0, index - 55);
  return text.slice(start, Math.min(text.length, index + length)).replace(/\s+/g, ' ').trim();
}

function findMechanism(pages, language, category) {
  const priorityByCategory = {
    chainsaw: ['CLUTCH', 'DRIVE_SHAFT', 'ANGLE_GEARBOX', 'BELT_DRIVE', 'TRANSMISSION', 'DIRECT_DRIVE'],
    trimmer: ['DRIVE_SHAFT', 'ANGLE_GEARBOX', 'CLUTCH', 'TRANSMISSION', 'DIRECT_DRIVE'],
    hedge: ['TRANSMISSION', 'CLUTCH', 'DRIVE_SHAFT', 'ANGLE_GEARBOX', 'DIRECT_DRIVE'],
    cutoff: ['BELT_DRIVE', 'DRIVE_SHAFT', 'TRANSMISSION', 'CLUTCH', 'DIRECT_DRIVE'],
    auger: ['TRANSMISSION', 'ANGLE_GEARBOX', 'CLUTCH', 'DRIVE_SHAFT', 'DIRECT_DRIVE'],
    blower: ['DIRECT_DRIVE', 'CLUTCH', 'TRANSMISSION']
  };
  const priority = priorityByCategory[category] || ['CLUTCH', 'DRIVE_SHAFT', 'ANGLE_GEARBOX', 'BELT_DRIVE', 'TRANSMISSION', 'DIRECT_DRIVE'];
  for (const mechanism of priority) {
    const pattern = MECHANISM_PATTERNS[mechanism]?.[language];
    if (!pattern) continue;
    for (const page of pages) {
      const pageLanguage = detectPageLanguage(page.text);
      if (pageLanguage && pageLanguage !== language) continue;
      if (isTocPage(page.text)) continue;
      const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
      let match;
      while ((match = regex.exec(page.text))) {
        const context = page.text.slice(Math.max(0, match.index - 95), match.index + match[0].length + 95);
        if (mechanism === 'CLUTCH' && /(?:Stecker|spina|giunto\s+di\s+rete|Anschluss|Anschluß|Verlängerungs?leitung|Verlängerung|Kabel|cavo|câble|Leitung|Netzstecker|netstekker|stekker|prise|koppelstuk|aansluit|verbind|electrical|elektrisch)/i.test(context)) continue;
        if (mechanism === 'TRANSMISSION' && /(?:réducteur|riduttore|reductor)\s+(?:de\s+|di\s+)?(?:bruit|rumore|ruido)/i.test(context)) continue;
        return {
          value: mechanism,
          rawValue: match[0],
          snippet: pageSnippet(page.text, match.index),
          pdfPage: page.pdfPage
        };
      }
    }
  }
  return null;
}

function findFuelSpecification(pages, language) {
  const result = {};
  for (const page of pages) {
    const pageLanguage = detectPageLanguage(page.text);
    if (pageLanguage && pageLanguage !== language) continue;
    if (isTocPage(page.text)) continue;
    const text = page.text;
    if (!result.oil_mix_ratio) {
      const mixRegex = /(?:1\s*:\s*(?:50|25|100)|50\s*:\s*1)/g;
      let match;
      while ((match = mixRegex.exec(text))) {
        const context = text.slice(Math.max(0, match.index - 130), match.index + match[0].length + 90);
        if (/(?:Benzin|benzine|Kraftstoff|Brandstof|Gemisch|mengsel|mélange|fuel|mixture|Motoröl|tweetakt|Zweitakt|two[-\s]?stroke|mengverhouding|Mischverh|lubricant)/i.test(context)) {
          const normalized = match[0].replace(/\s+/g, '').replace('50:1', '1:50');
          if (!/^1:(?:50|25|100)$/.test(normalized)) break;
          result.oil_mix_ratio = {
            value: normalized,
            unit: 'ratio',
            rawValue: match[0],
            snippet: pageSnippet(text, match.index),
            pdfPage: page.pdfPage
          };
          break;
        }
      }
    }
    if (!result.fuel_min_octane_ron) {
      const octaneRegex = /(?:mindestens|min\.|minimaal|minimum|au moins|at least|co al menos|almeno)\s*(\d{2,3})\s*(?:ROZ|RON|Oktan|octane|octaan|octanos|ottani)/i;
      const match = text.match(octaneRegex);
      if (match) {
        const value = Number(match[1]);
        if (value >= 85 && value <= 102) {
          result.fuel_min_octane_ron = {
            value,
            unit: 'RON',
            rawValue: match[0],
            snippet: pageSnippet(text, match.index),
            pdfPage: page.pdfPage
          };
        }
      }
    }
    if (result.fuel_max_ethanol_percent == null) {
      const ethanolRegex = /(?:maximal|max\.|maximaal|maximum|au maximum|up to|hasta|fino a)\s*(\d{1,2})\s*%\s*(?:Ethanol|ethanol|éthanol|etanol)/i;
      let match = text.match(ethanolRegex);
      if (!match) {
        const clauseRegex = /(?:Alkohol(?:anteil|gehalt)|Ethanol(?:anteil|gehalt)|alcohol(?:gehalte|percentage)|teneur en (?:alcool|éthanol)|alcohol content|contenido de alcohol)\b[^.]{0,90}?(?:nicht höher als|maximal|höchstens|max\.?|niet hoger dan|niet meer dan|maximaal|au maximum|no more than|not more than|hasta|como máximo)\s*(\d{1,2})\s*%/i;
        match = text.match(clauseRegex);
      }
      if (match) {
        const value = Number(match[1]);
        if (value >= 0 && value <= 27) {
          result.fuel_max_ethanol_percent = {
            value,
            unit: '%',
            rawValue: match[0],
            snippet: pageSnippet(text, match.index),
            pdfPage: page.pdfPage
          };
        }
      }
    }
  }
  return result;
}

export async function readPdfPages(pdfPath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str).join(' ').replace(/\s+/g, ' ').trim();
    pages.push({ pdfPage: pageNumber, text });
    page.cleanup();
  }
  if (typeof doc.destroy === 'function') await doc.destroy();
  else if (typeof doc.cleanup === 'function') await doc.cleanup();
  return pages;
}

const BATTERY_LABEL_REGEX = /(?:Vrijgegeven\s+accu|Goedgekeurde\s+accu|Toegelaten\s+accu|Zulässige\s+Akkus?|Vorgeschriebene\s+Akkus?|Empfohlene\s+Akkus?|Accus?\s+autorisés?|Batteries?\s+autorisées?|Approved\s+batteries?|Recommended\s+batteries?|Batterie\s+autorizzate|Baterías\s+autorizadas|Akkuspannung|Akkukapazität|Akku-?Typ|Akku-?Technologie|Akkusystem|Akku\s+(?:AP|AK|AS)\b|STIHL\s+(?:AP|AK|AS)\b|Battery\s+voltage|Battery\s+type|Battery\s+technology|Battery\s+system|Tension\s+de\s+la\s+batterie|Tensión\s+de\s+la\s+batería|Tecnologia\s+della\s+batteria)/i;

function normalizeComparableValue(value) {
  if (Array.isArray(value)) return JSON.stringify(value.map((v) => Number(v)).sort((a, b) => a - b));
  if (typeof value === 'number') return String(Math.round(value * 10000) / 10000);
  if (typeof value === 'string') return value.trim().toUpperCase().replace(/\s+/g, ' ');
  return JSON.stringify(value);
}

function sparkPlugSignature(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/\b(?:VAN|VON|DE|DI|OF|ODER|OU|UND|AND|ET|OR|E|O|LA|EL|DES|DU)\b/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

function comparableForField(field, value) {
  if (field === 'spark_plug') return sparkPlugSignature(value);
  return normalizeComparableValue(value);
}

/**
 * Splits chain-combination / bar-length table text into model-scoped chunks.
 * A chunk only counts when it starts directly after this exact model name, so
 * rows of other model variants are never unioned into this model.
 */
function findModelTableChunks(pages, modelName, allKnownModels, language) {
  const wanted = normalizeModelKey(modelName);
  const models = [...new Set((allKnownModels || []).map((name) => String(name || '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  if (models.length === 0) return [];
  const regex = new RegExp(`(?:${models.map(escapeRegex).join('|')})(?![A-Za-z0-9])(?!\\s+[A-Z]{1,2}(?:-[A-Z0-9]{1,4})?\\s*[:–-])`, 'gi');
  const chunks = [];
  const comboRegex = /(?:Kombinationen\s+der\s+Führungsschienen|Führungsschienen\s+und\s+Sägeketten|Kettingcombinaties|Zaagbladen\s+en\s+zaagkettingen|Combinaisons\s+(?:de\s+)?(?:guides?|barres?|chaînes?|guide\s+et\s+chaîne)|Chain\s+combinations?|Combinaciones\s+de\s+(?:espadas?|barras?)|Combinazioni\s+(?:di\s+)?(?:barre|guide))/i;
  for (const page of pages) {
    if (isTocPage(page.text)) continue;
    const pageLanguage = detectPageLanguage(page.text);
    if (pageLanguage && pageLanguage !== language) continue;
    if (!comboRegex.test(page.text)) continue;
    regex.lastIndex = 0;
    const matches = [];
    let match;
    while ((match = regex.exec(page.text))) {
      matches.push({ name: match[0], start: match.index, end: match.index + match[0].length });
    }
    for (let i = 0; i < matches.length; i += 1) {
      if (normalizeModelKey(matches[i].name) !== wanted) continue;
      const start = matches[i].end;
      const end = i + 1 < matches.length ? matches[i + 1].start : Math.min(page.text.length, start + 7000);
      const chunk = page.text.slice(start, end);
      if (/\b\d{2,3}\s*cm\b/i.test(chunk)) {
        chunks.push({ text: chunk, pdfPage: page.pdfPage, start });
      }
    }
  }
  return chunks;
}

function extractPitchFromTable(pages, modelName, allKnownModels, language) {
  const found = [];
  for (const chunk of findModelTableChunks(pages, modelName, allKnownModels, language)) {
    const tokenRegex = /(3\s*\/\s*8\s*[“”"']?\s*P?|1\s*\/\s*4\s*[“”"']?|\.?\s*325\s*[“”"']|\.?\s*404\s*[“”"'])/gi;
    let match;
    while ((match = tokenRegex.exec(chunk.text))) {
      const pitch = normalizePitch(match[0]);
      if (pitch) found.push({ value: pitch, unit: 'inch', pdfPage: chunk.pdfPage, rawValue: match[0].trim(), label: 'Teilung (Kombinationstabelle)' });
    }
  }
  if (found.length === 0) return null;
  const unique = [...new Map(found.map((item) => [item.value, item])).values()];
  return unique.length === 1 ? { ...unique[0], pdfPages: [...new Set(found.map((item) => item.pdfPage))].sort((a, b) => a - b) } : null;
}

function extractGuideBarLengthsFromTable(pages, modelName, allKnownModels, language) {
  const found = [];
  for (const chunk of findModelTableChunks(pages, modelName, allKnownModels, language)) {
    const cmRegex = /(?<![\d.,])(\d{2,3})\s*cm\b(?!\s*[³3])/gi;
    let match;
    while ((match = cmRegex.exec(chunk.text))) {
      const value = Number(match[1]);
      if (value >= 25 && value <= 120) {
        found.push({ value, pdfPage: chunk.pdfPage, rawValue: match[0], label: 'Führungsschienenlänge (Kombinationstabelle)' });
      }
    }
  }
  if (found.length === 0) return null;
  const values = [...new Set(found.map((item) => item.value))].sort((a, b) => a - b);
  return {
    value: values,
    unit: 'cm',
    pdfPage: found[0].pdfPage,
    pdfPages: [...new Set(found.map((item) => item.pdfPage))].sort((a, b) => a - b),
    rawValue: values.map((v) => `${v} cm`).join(', '),
    label: 'Führungsschienenlänge (Kombinationstabelle)'
  };
}

function expectedFields(fields, isChainsawCategory) {
  const expected = ['drive_source', 'drive_mechanism'];
  if (fields.drive_source?.value === 'PETROL') expected.push('engine_type', 'displacement_cc', 'power_kw', 'weight_kg', 'fuel_tank_ml', 'oil_mix_ratio');
  if (isChainsawCategory) expected.push('chain_pitch', 'guide_bar_lengths_cm');
  if (fields.drive_source?.value === 'BATTERY' || fields.drive_source?.value === 'MAINS_ELECTRIC') expected.push('weight_kg');
  return expected;
}

function extractForSection({ pages, section, modelName, categorySlug, knownModels }) {
  const allKnownModels = [...new Set([modelName, ...(knownModels || [])])];
  const otherModelsOnPages = textMentionsOtherModels(section.pages, modelName, knownModels);
  const isChainsawCategory = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen';
  const candidates = getLabelCandidates(section.pages);
  // Attach the active model block (e.g. "MS 172 – Hubraum: ...") to each label
  // candidate, carrying the block across page breaks inside the same section.
  {
    let activeBlockModel = null;
    const headerCache = new Map();
    for (const page of section.pages) {
      let headers = headerCache.get(page.pdfPage);
      if (!headers) {
        headers = computeBlockHeaders(page.text, allKnownModels);
        headerCache.set(page.pdfPage, headers);
      }
      const pageCandidates = candidates.filter((c) => c.pdfPage === page.pdfPage).sort((a, b) => a.start - b.start);
      let headerIndex = -1;
      for (const candidate of pageCandidates) {
        while (headerIndex + 1 < headers.length && headers[headerIndex + 1].end <= candidate.start) {
          headerIndex += 1;
          activeBlockModel = headers[headerIndex].model;
        }
        candidate.activeBlockModel = activeBlockModel;
      }
      while (headerIndex + 1 < headers.length) {
        headerIndex += 1;
        activeBlockModel = headers[headerIndex].model;
      }
    }
  }
  const fields = {};
  const addField = (field, parsed, source = {}) => {
    if (!parsed) return;
    fields[field] = {
      value: parsed.value,
      unit: parsed.unit || null,
      raw_value: parsed.rawValue || parsed.raw || source.rawValue || source.raw || '',
      pdf_page: parsed.pdfPage || source.pdfPage || section.pages[0].pdfPage,
      pdf_pages: parsed.pdfPages || source.pdfPages || [parsed.pdfPage || source.pdfPage || section.pages[0].pdfPage],
      section_heading: 'Technische gegevens',
      label: parsed.label || source.label || null,
      snippet: parsed.snippet || null
    };
  };

  for (const field of [
    'displacement_cc', 'power_kw', 'weight_kg', 'idle_speed_rpm', 'fuel_tank_ml',
    'oil_tank_ml', 'spark_plug', 'electrode_gap_mm', 'chain_pitch', 'chain_gauge_mm',
    'guide_bar_lengths_cm', 'blade_length_mm', 'blowing_force_n', 'air_velocity_m_s', 'air_flow_m3_h'
  ]) {
    const parsed = mergeFieldResults(candidates, field, modelName, allKnownModels, otherModelsOnPages);
    addField(field, parsed);
    if (field === 'power_kw' && parsed?.secondary) {
      addField(parsed.secondary.field, {
        value: parsed.secondary.value,
        unit: parsed.secondary.unit,
        rawValue: parsed.rawValue,
        pdfPage: parsed.pdfPage,
        label: parsed.label
      });
    }
  }

  const isHedgeCategory = categorySlug.includes('heggensnoeier') || categorySlug.includes('heggenschaar');
  if (!fields.chain_pitch && isChainsawCategory) {
    // Explicit "Sägeketten 3/8\""-style technical row is model-scoped even on
    // pages that also mention a rescue variant; only a unique pitch is used.
    addField('chain_pitch', extractExplicitChainPitch(section.pages));
  }
  if (!fields.chain_pitch && isChainsawCategory && !otherModelsOnPages) {
    addField('chain_pitch', extractChainPitchFallback(section.pages));
  }
  if (!fields.guide_bar_lengths_cm && isChainsawCategory && !otherModelsOnPages) {
    addField('guide_bar_lengths_cm', extractGuideBarLengthsFallback(section.pages));
  }

  // Category bounds: guide bars only on chainsaws, blades only on hedge trimmers.
  // On shared multi-model technical pages, bar/blade lengths are only accepted
  // when the value was explicitly paired with this model, never by unioning.
  if (!isChainsawCategory) delete fields.guide_bar_lengths_cm;
  if (!isHedgeCategory) delete fields.blade_length_mm;
  if (otherModelsOnPages) {
    delete fields.guide_bar_lengths_cm;
    delete fields.blade_length_mm;
  }

  // Model-scoped chain-combination tables (mostly outside the technical-data
  // page block) supply bar lengths and pitch only for the explicit model section.
  if (isChainsawCategory) {
    if (!fields.chain_pitch) {
      const tablePitch = extractPitchFromTable(pages, modelName, allKnownModels, section.language);
      if (tablePitch) addField('chain_pitch', tablePitch);
    }
    if (!fields.guide_bar_lengths_cm) {
      const tableBars = extractGuideBarLengthsFromTable(pages, modelName, allKnownModels, section.language);
      if (tableBars) addField('guide_bar_lengths_cm', tableBars);
    }
  }

  // Engine type / configuration from the technical data pages; fall back to
  // the target-language description pages when the technical table omits it.
  let engine = findEngineDescription(section.pages);
  let engineFromFuelEvidence = false;
  if (!engine) {
    const targetPages = pages.filter((page) => {
      const pageLanguage = detectPageLanguage(page.text);
      return (!pageLanguage || pageLanguage === section.language) && !isTocPage(page.text);
    });
    engine = findEngineDescription(targetPages);
    if (!engine) {
      engine = findTwoStrokeFuelEvidence(pages, section.language);
      engineFromFuelEvidence = Boolean(engine);
    }
  }
  if (engine) {
    const config = /(?:Eéncilinder|Eencilinder|Einzylinder|monocylindrique|single[-\s]?cylinder|monocilindrico|monocilíndrico|un\s+cilindro)/i.test(engine.raw)
      ? 'SINGLE_CYLINDER'
      : null;
    const enginePage = pages.find((p) => p.pdfPage === engine.pdfPage);
    fields.engine_type = {
      value: engine.type,
      unit: null,
      raw_value: engine.raw,
      pdf_page: engine.pdfPage,
      section_heading: engineFromFuelEvidence ? 'Brandstof / Kraftstoff' : 'Technische gegevens',
      label: engineFromFuelEvidence ? 'Tweetakt-brandstofinstructie' : 'Motor / Triebwerk',
      snippet: pageSnippet(enginePage?.text || '', Math.max(0, (enginePage?.text || '').indexOf(engine.raw)), 220)
    };
    if (config) {
      fields.engine_configuration = {
        value: config,
        unit: null,
        raw_value: engine.raw,
        pdf_page: engine.pdfPage,
        section_heading: 'Technische gegevens',
        label: 'Motor / Triebwerk',
        snippet: fields.engine_type.snippet
      };
    }
  }

  // Drive source: only when the manual explicitly names the engine/accumulator class.
  let driveSource = null;
  if (engine?.type === 'TWO_STROKE' || engine?.type === 'FOUR_STROKE_4_MIX') driveSource = 'PETROL';
  else if (engine?.type === 'BRUSHLESS_ELECTRIC' || engine?.type === 'ELECTRIC') driveSource = 'MAINS_ELECTRIC';
  const techPages = section.pages;
  let batteryMention = techPages.find((page) => BATTERY_LABEL_REGEX.test(page.text));
  if (!batteryMention) {
    batteryMention = pages.find((page) => {
      const pageLanguage = detectPageLanguage(page.text);
      return (!pageLanguage || pageLanguage === section.language) && !isTocPage(page.text) && BATTERY_LABEL_REGEX.test(page.text);
    });
  }
  if (batteryMention) driveSource = 'BATTERY';
  if (driveSource) {
    const drivePage = batteryMention || pages.find((p) => p.pdfPage === engine?.pdfPage) || techPages[0];
    const driveMatch = drivePage.text.match(new RegExp(BATTERY_LABEL_REGEX.source, 'i'))
      || drivePage.text.match(/(?:Elektromotor|Netzanschluss|netstroom|Nennspannung|Einzylinder-Zweitaktmotor|Eéncilinder-tweetaktmotor|Eencilinder-tweetaktmotor|Zweitakt[-–\s]?Motoröl|2[-–\s]?Takt[-–\s]?Motor)/i);
    fields.drive_source = {
      value: driveSource,
      unit: null,
      raw_value: driveMatch ? driveMatch[0] : (engine?.raw || driveSource),
      pdf_page: drivePage.pdfPage,
      section_heading: driveSource === 'PETROL' && engineFromFuelEvidence ? 'Brandstof / Kraftstoff' : 'Technische gegevens',
      label: 'Motor / Antrieb',
      snippet: pageSnippet(drivePage.text, driveMatch ? driveMatch.index : 0, 160)
    };
  }

  // Drive mechanism: explicit description in the target-language part of the manual.
  const mechanismCategory = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen'
    ? 'chainsaw'
    : (categorySlug.includes('bosmaaier') || categorySlug.includes('kantentrimmer') ? 'trimmer'
      : (categorySlug.includes('heggensnoeier') || categorySlug.includes('heggenschaar') ? 'hedge'
        : (categorySlug.includes('doorslijper') || categorySlug.includes('betonzaag') ? 'cutoff'
          : (categorySlug.includes('grondboor') ? 'auger' : (categorySlug.includes('bladblazer') ? 'blower' : '')))));
  const mechanism = findMechanism(pages, section.language, mechanismCategory);
  if (mechanism) {
    fields.drive_mechanism = {
      value: mechanism.value,
      unit: null,
      raw_value: mechanism.rawValue,
      pdf_page: mechanism.pdfPage,
      section_heading: 'Aandrijving / functiebeschrijving',
      label: null,
      snippet: mechanism.snippet
    };
  }

  // Fuel specification (mix ratio, minimum octane, max ethanol) from the manual's fuel instructions.
  const fuelSpec = findFuelSpecification(pages, section.language);
  for (const [field, parsed] of Object.entries(fuelSpec)) {
    if (field === 'oil_mix_ratio' && fields.drive_source?.value && fields.drive_source.value !== 'PETROL') continue;
    addField(field, {
      ...parsed,
      rawValue: parsed.rawValue,
      pdfPage: parsed.pdfPage,
      snippet: parsed.snippet,
      label: field
    });
  }
  if (fields.oil_mix_ratio) {
    fields.oil_mix_ratio.section_heading = 'Brandstof / Kraftstoff';
    fields.oil_mix_ratio.label = 'Mengverhouding';
  }
  for (const field of ['fuel_min_octane_ron', 'fuel_max_ethanol_percent']) {
    if (fields[field]) {
      fields[field].section_heading = 'Brandstof / Kraftstoff';
      fields[field].label = field === 'fuel_min_octane_ron' ? 'Minimaal octaangetal' : 'Maximaal ethanolgehalte';
    }
  }
  if (fields.drive_source?.value && fields.drive_source.value !== 'PETROL') {
    delete fields.oil_mix_ratio;
    delete fields.fuel_min_octane_ron;
    delete fields.fuel_max_ethanol_percent;
  }

  const needsEvidence = expectedFields(fields, isChainsawCategory).filter((field) => !fields[field]);
  return {
    extraction_status: needsEvidence.length === 0 ? 'COMPLETE' : 'PARTIAL',
    language: section.language,
    section_pages: section.pages.map((page) => page.pdfPage),
    page_count: pages.length,
    fields,
    needs_evidence: needsEvidence
  };
}

/**
 * Extracts technical data for one model from one official STIHL PDF.
 * Returns only values with explicit page evidence; missing or ambiguous values
 * are reported in `needsEvidence`. With `allLanguages: true` every language
 * section present in the PDF is read and merged; conflicting field values
 * across languages are withheld as ambiguous.
 */
export async function extractOfficialManualData({
  pdfPath,
  modelName,
  categorySlug = '',
  language = 'nl',
  pages: preloadedPages = null,
  knownModels = [],
  strictLanguage = false,
  allLanguages = false
}) {
  const pages = preloadedPages || await readPdfPages(pdfPath);
  if (allLanguages) {
    const languageOrder = [language, ...LANGUAGE_PRIORITY.filter((lang) => lang !== language)];
    const runs = [];
    for (const lang of languageOrder) {
      const section = findTechnicalSection(pages, lang, { strictLanguage: true });
      if (!section) continue;
      const result = extractForSection({ pages, section, modelName, categorySlug, knownModels });
      runs.push(result);
    }
    if (runs.length === 0) {
      return {
        extraction_status: 'NEEDS_EVIDENCE',
        extraction_note: 'NO_TECHNICAL_SECTION_FOUND',
        language,
        section_pages: [],
        fields: {},
        needs_evidence: ['technical_data_section']
      };
    }
    const primary = runs.find((run) => run.language === language) || runs[0];
    const mergedFields = { ...primary.fields };
    for (const [field, evidence] of Object.entries(mergedFields)) {
      mergedFields[field] = { ...evidence, section_language: primary.language };
    }
    const crossLanguageConflicts = [];
    for (const run of runs) {
      if (run === primary) continue;
      for (const [field, evidence] of Object.entries(run.fields)) {
        if (!mergedFields[field]) {
          mergedFields[field] = { ...evidence, section_language: run.language, extraction_method: 'PDF_TEXT_MULTILANGUAGE_SECTION' };
          continue;
        }
        if (comparableForField(field, mergedFields[field].value) !== comparableForField(field, evidence.value)) {
          crossLanguageConflicts.push({
            field,
            values: [
              { language: mergedFields[field].section_language || primary.language, value: mergedFields[field].value, pdf_page: mergedFields[field].pdf_page },
              { language: run.language, value: evidence.value, pdf_page: evidence.pdf_page }
            ]
          });
        }
      }
    }
    for (const conflict of crossLanguageConflicts) delete mergedFields[conflict.field];
    const isChainsawCategory = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen';
    const needsEvidence = expectedFields(mergedFields, isChainsawCategory).filter((field) => !mergedFields[field]);
    for (const conflict of crossLanguageConflicts) {
      if (!needsEvidence.includes(conflict.field)) needsEvidence.push(conflict.field);
    }
    const sectionPages = [...new Set(runs.flatMap((run) => run.section_pages))].sort((a, b) => a - b);
    const hasFields = Object.keys(mergedFields).length > 0;
    return {
      extraction_status: hasFields ? (needsEvidence.length === 0 ? 'COMPLETE' : 'PARTIAL') : 'NEEDS_EVIDENCE',
      extraction_note: hasFields ? null : 'NO_EXTRACTABLE_TECHNICAL_FIELDS',
      language: primary.language,
      languages_extracted: runs.map((run) => run.language),
      section_pages: sectionPages,
      page_count: pages.length,
      fields: mergedFields,
      cross_language_conflicts: crossLanguageConflicts,
      needs_evidence: needsEvidence
    };
  }
  const section = findTechnicalSection(pages, language, { strictLanguage });
  if (!section) {
    return {
      extraction_status: 'NEEDS_EVIDENCE',
      extraction_note: 'NO_TECHNICAL_SECTION_FOUND',
      language,
      section_pages: [],
      fields: {},
      needs_evidence: ['technical_data_section']
    };
  }
  const result = extractForSection({ pages, section, modelName, categorySlug, knownModels });
  for (const evidence of Object.values(result.fields)) evidence.section_language = section.language;
  return result;
}

export { TECH_HEADINGS, LABELS, MECHANISM_PATTERNS, normalizeModelKey, parseFieldValue, selectModelPair, isTocPage, findModelTableChunks, extractPitchFromTable };
