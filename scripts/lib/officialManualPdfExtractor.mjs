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
  nl: /Technische gegevens/i,
  de: /Technische Daten/i,
  en: /Technical data/i,
  fr: /Caractéristiques techniques/i,
  it: /Dati tecnici/i,
  es: /Datos técnicos/i
};

const LANGUAGE_PRIORITY = ['nl', 'de', 'en', 'fr', 'it', 'es'];

const LABELS = {
  displacement_cc: /(?:Hubraum|Cilinderinhoud|Cylindrée|Displacement|Cilindrada|Cilindrata|Cylinderinhoud)\s*:?/g,
  power_kw: /(?:Leistung(?:\s+gemäß[^:]{0,30})?|Vermogen(?:\s+volgens[^:]{0,40})?|Puissance(?:\s+selon[^:]{0,40})?|Power output|Power(?=\s*(?::|\d))|Potencia|Potenza)\s*:?/g,
  weight_kg: /(?:Gewicht|Poids|Weight|Peso)\s*:?/g,
  idle_speed_rpm: /(?:Leerlaufdrehzahl(?:\s+gemäß[^:]{0,30})?|Stationair toerental(?:\s+volgens[^:]{0,50})?|Ralenti(?:\s+selon[^:]{0,30})?|Idle speed(?:\s+according[^:]{0,30})?|Ralentí|Minimo)\s*:?/g,
  fuel_tank_ml: /(?:Kraftstofftankinhalt|Kraftstoffbehälterinhalt|Kraftstofftankvolumen|Inhoud benzinetank|Inhoud brandstoftank|Brandstoftankinhoud|Maximale inhoud brandstoftank|Maximale brandstoftankinhoud|Capacité du réservoir (?:de|à) carburant|Fuel tank capacity|Capacidad del depósito de combustible|Capacità del serbatoio del carburante)\s*:?/g,
  oil_tank_ml: /(?:Öltankinhalt|Kettenöltankinhalt|Öltankvolumen|Inhoud olietank|Inhoud kettingolietank|Olietankinhoud|Kettingolietankinhoud|Maximale olietankinhoud|Maximale inhoud olietank|Capacité du réservoir (?:à|d['’])huile|Oil tank capacity|Capacidad del depósito de aceite|Capacità del serbatoio dell['’]olio)\s*:?/g,
  spark_plug: /(?:Zündkerze(?:\s*\([^)]*\))?|Zugelassene Zündkerzen|Bougie(?:\s*\([^)]*\))?|Vrijgegeven bougies|Toegelaten bougies|Spark plug(?:\s*\([^)]*\))?|Approved spark plugs|Bujía(?:\s*\([^)]*\))?|Candela(?:\s*\([^)]*\))?)\s*:?/g,
  electrode_gap_mm: /(?:Elektrodenabstand(?:\s+der Zündkerze)?|Elektrodeafstand(?:\s+van de bougie)?|Écartement des électrodes(?:\s+de la bougie)?|Electrode gap(?:\s+of the spark plug)?|Distancia entre electrodos|Distanza tra gli elettrodi)\s*:?/g,
  chain_pitch: /(?:Teilung|Kettingsteek|Pas de chaîne|Chain pitch|Paso de cadena|Passo catena)\s*:?/g,
  chain_gauge_mm: /(?:Nutbreite|Groefbreedte|Jauge(?:\s*\([^)]*\))?|Gauge|Ancho de ranura|Larghezza della scanalatura)\s*:?/g,
  guide_bar_lengths_cm: /(?:Schnittlängen|Zaagbladlengtes|Zaagbladlengte|Longueurs de coupe|Longueur de coupe|Cutting lengths|Longitudes de corte|Lunghezze di taglio)\s*:?/g,
  blade_length_mm: /(?:Messerbalkenlänge|Mesbalklengte|Schwertlänge|Blade length|Longitud de la cuchilla|Lunghezza barra di taglio)\s*:?/g,
  blowing_force_n: /(?:Blaskraft|Blaaskracht|Blowing force|Force de soufflage|Fuerza de soplado|Forza di soffiaggio)\s*:?/g,
  air_velocity_m_s: /(?:Maximale Luftgeschwindigkeit|Maximale luchtsnelheid|Durchschnittliche Luftgeschwindigkeit|Gemiddelde luchtsnelheid|Average air velocity|Maximale Luftgeschwindigkeit|Vitesse de l'air|Velocidad del aire|Velocità dell'aria)\s*:?/g,
  air_flow_m3_h: /(?:Luftdurchsatz|Luchtdoorzet|Luchtverplaatsing|Air throughput|Débit d'air|Caudal de aire|Portata d'aria)\s*:?/g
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
    nl: /(?:centrifugaalkoppeling|koppeling\s+tussen\s+(?:motor|motoras)|fl?iehkraftkupplung)/i,
    de: /Fliehkraftkupplung/i,
    en: /centrifugal clutch/i,
    fr: /embrayage centrifuge/i,
    it: /frizione centrifuga/i,
    es: /embrague centrífugo/i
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
    nl: /aandrijfriem/i,
    de: /(?:Antriebsriemen|Keilriemen)/i,
    en: /drive belt/i,
    fr: /courroie d['’]entraînement/i,
    it: /cinghia di trasmissione/i,
    es: /correa de transmisión/i
  },
  TRANSMISSION: {
    nl: /(?:overbrenging|transmissie|tandwielkast)/i,
    de: /(?:Getriebe|Übersetzung)/i,
    en: /(?:transmission|gearbox)/i,
    fr: /(?:transmission|réducteur)/i,
    it: /(?:trasmissione|riduttore)/i,
    es: /(?:transmisión|reductor)/i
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

export function findTechnicalSection(pages, preferredLanguage = 'nl') {
  const order = [preferredLanguage, ...LANGUAGE_PRIORITY.filter((lang) => lang !== preferredLanguage)];
  for (const language of order) {
    const heading = TECH_HEADINGS[language];
    if (!heading) continue;
    const candidates = pages
      .map((page) => ({ page, score: heading.test(page.text) ? technicalPageScore(page.text) : 0 }))
      .filter((entry) => entry.score >= 2);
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
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*cm\s*[³3]/i);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    return value >= 9 && value <= 200 ? { value, unit: 'cm³' } : null;
  }
  if (field === 'power_kw') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*kW\b/i);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.'));
    if (!(value >= 0.1 && value <= 15)) return null;
    const hpMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:PS|pk|HP|ch)\b/i);
    return {
      value,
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
    const m = raw.match(/(\d[\d.\s]{2,6})\s*(?:1\s*\/\s*min|U\/min|min\s*[-−]\s*1|rpm)\b/i);
    if (!m) return null;
    const value = Number(m[1].replace(/[.\s]/g, ''));
    return value >= 500 && value <= 20000 ? { value, unit: '1/min' } : null;
  }
  if (field === 'fuel_tank_ml' || field === 'oil_tank_ml') {
    const cm3 = raw.match(/(\d+(?:[.,]\d+)?)\s*cm\s*[³3]/i);
    const ml = raw.match(/(\d+(?:[.,]\d+)?)\s*ml\b/i);
    const litre = raw.match(/(\d+(?:[.,]\d+)?)\s*l\b/i);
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
      .split(/\s+[–—-]\s+/)[0]
      .replace(/^[\s:;,]+/, '')
      .replace(/[;,.\s–—-]+$/, '')
      .trim();
    if (value.length < 4 || value.length > 70) return null;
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
    `\\b${escapeRegex(modelName)}\\b(?![A-Za-z])(?:\\s*\\([^)]*\\))?(?:\\s*\\d\\))?\\s*:?\\s*(\\d+(?:[.,]\\d+)?)\\s*kg\\b`,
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

function mergeFieldResults(candidates, field, modelName, allKnownModels, otherModelsOnPages = false) {
  const usable = [];
  for (const candidate of candidates.filter((item) => item.field === field)) {
    const nearest = findModelMentionBefore(candidate.pageText, candidate.start, allKnownModels);
    if (nearest && normalizeModelKey(nearest) !== normalizeModelKey(modelName)) continue;
    const selected = selectModelPair(candidate.raw, modelName);
    if (selected === null) continue;
    const modelSpecificPair = selected !== candidate.raw;
    if (otherModelsOnPages && MODEL_TABLE_FIELDS.has(field) && !modelSpecificPair && hasAmbiguousMultiModelValue(field, candidate.raw)) {
      continue;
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
    if (fallback) usable.push({ ...fallback, rawValue: fallback.raw, label: 'Gewicht' });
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
    { type: 'FOUR_STROKE_4_MIX', regex: /(?:STIHL\s+)?(?:Viertaktmot(?:or|oren)|4[-\s]?MIX(?:[-\s]?Motor)?|vier[-\s]?takt[-\s]?motor|four[-\s]?stroke[-\s]?engine|moteur\s+quatre[-\s]?temps|motore\s+quattro[-\s]?tempi|motor\s+de\s+cuatro\s+tiempos)/i },
    { type: 'TWO_STROKE', regex: /(?:STIHL\s+)?(?:(?:Eéncilinder|Eencilinder|Einzylinder|Moteur\s+monocylindrique|Single[-\s]?cylinder|Monocilindrico|Monocilíndrico|Un\s+cilindro)[-\s]*(?:tweetakt|zweitakt|deux[-\s]?temps|two[-\s]?stroke|due\s+temi|de\s+dos\s+tiempos)[a-z]*\s*(?:motor|engine|moteur)?|(?:Zweitaktmotor|tweetaktmotor|moteur\s+deux[-\s]?temps|two[-\s]?stroke\s+engine))/i },
    { type: 'BRUSHLESS_ELECTRIC', regex: /(?:(?:Bürstenloser|Borstelloze|Brushless|Sans\s+balais|Sin\s+escobillas|Senza\s+spazzole)\s*(?:Elektro)?[Mm]otor|EC[\s-]?Motor|EC\s+motor|moteur\s+EC)/i },
    { type: 'ELECTRIC', regex: /(?:Elektromotor|Moteur\s+électrique|Electric\s+motor|Motor\s+eléctrico|Motore\s+elettrico)/ }
  ];
  for (const page of pages) {
    for (const pattern of patterns) {
      const match = page.text.match(pattern.regex);
      if (match) return { type: pattern.type, raw: match[0].trim(), pdfPage: page.pdfPage };
    }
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
      if (detectPageLanguage(page.text) !== language) continue;
      if (isTocPage(page.text)) continue;
      const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
      const match = regex.exec(page.text);
      if (match) {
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
    if (detectPageLanguage(page.text) !== language) continue;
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
      const match = text.match(ethanolRegex);
      if (match) {
        const value = Number(match[1]);
        if (value >= 0 && value <= 20) {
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

/**
 * Extracts technical data for one model from one official STIHL PDF.
 * Returns only values with explicit page evidence; missing or ambiguous values
 * are reported in `needsEvidence`.
 */
export async function extractOfficialManualData({ pdfPath, modelName, categorySlug = '', language = 'nl', pages: preloadedPages = null, knownModels = [] }) {
  const pages = preloadedPages || await readPdfPages(pdfPath);
  const section = findTechnicalSection(pages, language);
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

  const allKnownModels = [modelName];
  const otherModelsOnPages = textMentionsOtherModels(section.pages, modelName, knownModels);
  const isChainsawCategory = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen';
  const candidates = getLabelCandidates(section.pages);
  const fields = {};
  const addField = (field, parsed, source = {}) => {
    if (!parsed) return;
    fields[field] = {
      value: parsed.value,
      unit: parsed.unit || null,
      raw_value: parsed.rawValue || (source.rawValue || ''),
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

  // Engine type / configuration from the technical data pages; fall back to
  // the target-language description pages when the technical table omits it.
  let engine = findEngineDescription(section.pages);
  if (!engine) {
    const targetPages = pages.filter((page) => (
      detectPageLanguage(page.text) === section.language
      && !isTocPage(page.text)
      && !section.pages.some((sp) => sp.pdfPage === page.pdfPage)
    ));
    engine = findEngineDescription(targetPages);
  }
  if (engine) {
    const config = /(?:Eéncilinder|Eencilinder|Einzylinder|monocylindrique|single[-\s]?cylinder|monocilindrico|monocilíndrico|un\s+cilindro)/i.test(engine.raw)
      ? 'SINGLE_CYLINDER'
      : null;
    fields.engine_type = {
      value: engine.type,
      unit: null,
      raw_value: engine.raw,
      pdf_page: engine.pdfPage,
      section_heading: 'Technische gegevens',
      label: 'Motor / Triebwerk',
      snippet: pageSnippet(section.pages.find((p) => p.pdfPage === engine.pdfPage)?.text || '', 0, 220)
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
  const batteryMention = techPages.find((page) => /(?:Vrijgegeven accu|Zulässige Akkus|Accus autorisés|Approved batteries|Batterie autorizzate|Baterías autorizadas)/i.test(page.text));
  if (batteryMention) driveSource = 'BATTERY';
  if (driveSource) {
    const drivePage = batteryMention || techPages[0];
    const driveMatch = drivePage.text.match(/(?:Vrijgegeven accu|Zulässige Akkus|Accus autorisés|Approved batteries|Batterie autorizzate|Baterías autorizadas|Elektromotor|Einzylinder-Zweitaktmotor|Eéncilinder-tweetaktmotor|Eencilinder-tweetaktmotor)/i);
    fields.drive_source = {
      value: driveSource,
      unit: null,
      raw_value: driveMatch ? driveMatch[0] : (engine?.raw || driveSource),
      pdf_page: drivePage.pdfPage,
      section_heading: 'Technische gegevens',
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
    if (field === 'oil_mix_ratio' && !['PETROL', 'BATTERY', 'MAINS_ELECTRIC'].includes(fields.drive_source?.value || 'PETROL')) continue;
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

  // An engine-configuration field is only meaningful for combustion/electric drive.
  if (fields.drive_source?.value === 'PETROL' && !fields.engine_type) {
    // Keep NEEDS_EVIDENCE; do not infer engine type from the fuel alone.
  }

  const expected = ['drive_source', 'drive_mechanism'];
  if (fields.drive_source?.value === 'PETROL') expected.push('engine_type', 'displacement_cc', 'power_kw', 'weight_kg', 'fuel_tank_ml', 'oil_mix_ratio');
  if (isChainsawCategory) expected.push('chain_pitch', 'guide_bar_lengths_cm');
  if (fields.drive_source?.value === 'BATTERY' || fields.drive_source?.value === 'MAINS_ELECTRIC') expected.push('weight_kg');
  const needsEvidence = expected.filter((field) => !fields[field]);

  return {
    extraction_status: needsEvidence.length === 0 ? 'COMPLETE' : 'PARTIAL',
    language: section.language,
    section_pages: section.pages.map((page) => page.pdfPage),
    page_count: pages.length,
    fields,
    needs_evidence: needsEvidence
  };
}

export { TECH_HEADINGS, LABELS, MECHANISM_PATTERNS, normalizeModelKey, parseFieldValue, selectModelPair };
