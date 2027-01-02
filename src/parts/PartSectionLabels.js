/**
 * UX-2C — Central NL/DE labels for parts diagram section groups.
 *
 * The parts catalog and diagram exports still carry English group names from
 * the source data. This module translates them at presentation time only:
 * stored section names, section keys, fitment matching and tracking contexts
 * stay untouched. Model codes and part numbers are preserved.
 */

const GENERIC_LABELS = Object.freeze({
  nl: 'Algemene onderdelen',
  de: 'Allgemeine Ersatzteile'
});

const EXACT_LABELS = Object.freeze({
  'Model Parts Breakdown': { nl: 'Modelonderdelen', de: 'Modell-Teileübersicht' },
  'M-Schneidwerkzeuge, Schutz': { nl: 'M-Snijgereedschappen, bescherming', de: 'M-Schneidwerkzeuge, Schutz' },
  'M-Schneidwerkzeuge Schutz': { nl: 'M-Snijgereedschappen bescherming', de: 'M-Schneidwerkzeuge Schutz' },
  'Usg / 5203 & 5202 Onderdelen': { nl: 'Usg / 5203 & 5202 onderdelen', de: 'Usg / 5203 & 5202 Teile' },
  'Hos / 5202 Slijpschijven & Onderdelen': { nl: 'Hos / 5202 slijpschijven & onderdelen', de: 'Hos / 5202 Schleifscheiben & Teile' },
  'Slijpschijven & Onderdelen': { nl: 'Slijpschijven & onderdelen', de: 'Schleifscheiben & Teile' },
  'Serie 4147 Onderdelen': { nl: 'Serie 4147 onderdelen', de: 'Serie 4147 Teile' },
  'SP 452 Onderdelen': { nl: 'SP 452 onderdelen', de: 'SP 452 Teile' }
});

// Longer phrases are listed before their component words. Every entry is
// translated case-insensitively while preserving the source capitalisation.
const PHRASE_RULES = [
  ['Miscellaneous Lubricants and Greases', { nl: 'diverse smeermiddelen en vetten', de: 'verschiedene Schmierstoffe und Fette' }],
  ['Support with Guard with Water Attachment', { nl: 'steun met bescherming en wateraansluiting', de: 'Halterung mit Schutz und Wasseranschluss' }],
  ['Fan Housing Outer', { nl: 'buitenste ventilatorhuis', de: 'äußeres Lüftergehäuse' }],
  ['Carburetor Housing', { nl: 'carburateurbehuizing', de: 'Vergasergehäuse' }],
  ['Clutch Housing', { nl: 'koppelingshuis', de: 'Kupplungsgehäuse' }],
  ['Handle Housing', { nl: 'handgreepbehuizing', de: 'Griffgehäuse' }],
  ['Chain Sprocket', { nl: 'kettingwiel', de: 'Kettenrad' }],
  ['Chain Brake', { nl: 'kettingrem', de: 'Kettenbremse' }],
  ['Water Attachment', { nl: 'wateraansluiting', de: 'Wasseranschluss' }],
  ['AV System', { nl: 'AV-systeem', de: 'AV-System' }],
  ['Support with Guard', { nl: 'steun met bescherming', de: 'Halterung mit Schutz' }],
  ['Wrap Around Handle', { nl: 'rondom handgreep', de: 'Rundumgriff' }],
  ['Wrap Around Handlebar', { nl: 'rondom handgreep', de: 'Rundumgriff' }],
  ['Two Handed Handle Bar', { nl: 'tweehands handgreep', de: 'Zweihand-Griffbügel' }],
  ['Two-Handed Handle Bar', { nl: 'tweehands handgreep', de: 'Zweihand-Griffbügel' }],
  ['Two Handed', { nl: 'tweehands', de: 'Zweihand' }],
  ['Two-Handed', { nl: 'tweehands', de: 'Zweihand' }],
  ['TWO-HANDED', { nl: 'tweehands', de: 'Zweihand' }],
  ['Electric Motor', { nl: 'elektromotor', de: 'Elektromotor' }],
  ['Ignition System', { nl: 'ontstekingssysteem', de: 'Zündanlage' }],
  ['Wiring Harness', { nl: 'kabelboom', de: 'Kabelbaum' }],
  ['Carburetor Bracket', { nl: 'carburateurbeugel', de: 'Vergaserhalterung' }],
  ['Carburetor WT-426', { nl: 'carburateur WT-426', de: 'Vergaser WT-426' }],
  ['Carb WT-427 -WT-581 -WT-590', { nl: 'carburateur WT-427 -WT-581 -WT-590', de: 'Vergaser WT-427 -WT-581 -WT-590' }],
  ['Chain Sprocket Cover', { nl: 'kettingwielkap', de: 'Kettenraddeckel' }],
  ['Chain Tensioner', { nl: 'kettingspanner', de: 'Kettenspanner' }],
  ['Chain Cover', { nl: 'kettingkap', de: 'Kettenabdeckung' }],
  ['Fan Housing with Rewind Starter', { nl: 'ventilatorhuis met trekstarter', de: 'Lüftergehäuse mit Seilzugstarter' }],
  ['Rewind Starter', { nl: 'trekstarter', de: 'Seilzugstarter' }],
  ['Rewind', { nl: 'trekstarter', de: 'Seilzugstarter' }],
  ['Connector', { nl: 'verbindingsstuk', de: 'Verbindungsstück' }],
  ['Drive Tube Assembly', { nl: 'aandrijfbuis', de: 'Antriebsrohr' }],
  ['Drive Tube', { nl: 'aandrijfbuis', de: 'Antriebsrohr' }],
  ['Engine Housing', { nl: 'motorbehuizing', de: 'Motorgehäuse' }],
  ['Gear Housing', { nl: 'tandwielhuis', de: 'Getriebegehäuse' }],
  ['Gear Head', { nl: 'tandwielkast', de: 'Getriebekopf' }],
  ['Tank Housing', { nl: 'tankbehuizing', de: 'Tankgehäuse' }],
  ['Tank Handle', { nl: 'tankgreep', de: 'Tankgriff' }],
  ['Fuel Tank', { nl: 'brandstoftank', de: 'Kraftstofftank' }],
  ['Pressurized Water Tank', { nl: 'drukwatertank', de: 'Druckwassertank' }],
  ['Water Tank', { nl: 'watertank', de: 'Wassertank' }],
  ['Oil Pump', { nl: 'oliepomp', de: 'Ölpumpe' }],
  ['Pressure Pump', { nl: 'drukpomp', de: 'Druckpumpe' }],
  ['Air Filter', { nl: 'luchtfilter', de: 'Luftfilter' }],
  ['Throttle Control', { nl: 'gasbediening', de: 'Gassteuerung' }],
  ['throttle Control', { nl: 'gasbediening', de: 'Gassteuerung' }],
  ['Control Handle', { nl: 'bedieningsgreep', de: 'Bediengriff' }],
  ['Transport Guard', { nl: 'transportbescherming', de: 'Transportschutz' }],
  ['Loop Handle', { nl: 'lusgreep', de: 'Rundumgriff' }],
  ['Bike Handle', { nl: 'fietsgreep', de: 'Fahrradgriff' }],
  ['Handle Bar', { nl: 'handgreep', de: 'Griffbügel' }],
  ['Handlebar Support', { nl: 'handgreepsteun', de: 'Griffbügelhalterung' }],
  ['Handle Frame', { nl: 'handgreepframe', de: 'Griffrahmen' }],
  ['Handlebar', { nl: 'handgreep', de: 'Griffbügel' }],
  ['Service Kits', { nl: 'servicekits', de: 'Service-Kits' }],
  ['Service Kit', { nl: 'servicekit', de: 'Service-Kit' }],
  ['Cleaning Products', { nl: 'reinigingsproducten', de: 'Reinigungsprodukte' }],
  ['Gutter Cleaning', { nl: 'gootreiniger', de: 'Dachrinnenreinigung' }],
  ['Cutting Tools', { nl: 'snijgereedschap', de: 'Schneidwerkzeuge' }],
  ['Cutting Head Polycut', { nl: 'maaikop Polycut', de: 'Schneidkopf Polycut' }],
  ['Polycut Head', { nl: 'Polycut maaikop', de: 'Polycut-Kopf' }],
  ['Grass Cutting Blade', { nl: 'grasmaaimes', de: 'Grasmähblatt' }],
  ['Blade', { nl: 'mes', de: 'Blatt' }],
  ['Pleated Hose', { nl: 'geribbelde slang', de: 'Faltschlauch' }],
  ['Valve Timing Gear', { nl: 'klepdistributie', de: 'Ventiltrieb' }],
  ['Ignition', { nl: 'ontsteking', de: 'Zündung' }],
  ['Charging Cable', { nl: 'laadkabel', de: 'Ladekabel' }],
  ['Assembly Stand', { nl: 'montagestandaard', de: 'Montageständer' }],
  ['Serial Number', { nl: 'serienummer', de: 'Seriennummer' }],
  ['Hand Guard', { nl: 'handbescherming', de: 'Handschutz' }],
  ['Tightening Torques', { nl: 'aanhaalmomenten', de: 'Anziehdrehmomente' }],
  ['Cutter Bar', { nl: 'maaibalk', de: 'Mähbalken' }],
  ['Crankcase', { nl: 'carter', de: 'Kurbelgehäuse' }],
  ['Cylinder', { nl: 'cilinder', de: 'Zylinder' }],
  ['Deflector', { nl: 'afschermkap', de: 'Ablenkschild' }],
  ['Muffler', { nl: 'demper', de: 'Schalldämpfer' }],
  ['Carburetor', { nl: 'carburateur', de: 'Vergaser' }],
  ['Carb', { nl: 'carburateur', de: 'Vergaser' }],
  ['Clutch', { nl: 'koppeling', de: 'Kupplung' }],
  ['Cover', { nl: 'kap', de: 'Abdeckung' }],
  ['Shroud', { nl: 'kap', de: 'Abdeckung' }],
  ['Fan Housing', { nl: 'ventilatorhuis', de: 'Lüftergehäuse' }],
  ['Container', { nl: 'reservoir', de: 'Behälter' }],
  ['Harness', { nl: 'draagstel', de: 'Tragegurt' }],
  ['Wheel Kit', { nl: 'wielset', de: 'Radsatz' }],
  ['Nozzle', { nl: 'sproeikop', de: 'Düse' }],
  ['Heating', { nl: 'verwarming', de: 'Heizung' }],
  ['Tools', { nl: 'gereedschap', de: 'Werkzeuge' }],
  ['Extras', { nl: "extra's", de: 'Zubehör' }],
  ['Lubricants', { nl: 'smeermiddelen', de: 'Schmierstoffe' }],
  ['Greases', { nl: 'vetten', de: 'Fette' }],
  ['Miscellaneous', { nl: 'divers', de: 'Verschiedenes' }],
  ['Motor', { nl: 'motor', de: 'Motor' }],
  ['pawl', { nl: 'pal', de: 'Sperrklinke' }],
  ['Outer', { nl: 'buitenste', de: 'äußeres' }],
  ['Tank', { nl: 'tank', de: 'Tank' }],
  ['Pump', { nl: 'pomp', de: 'Pumpe' }],
  ['Filter', { nl: 'filter', de: 'Filter' }],
  ['Handle', { nl: 'handgreep', de: 'Griff' }],
  ['Chain', { nl: 'ketting', de: 'Kette' }],
  ['Sprocket', { nl: 'kettingwiel', de: 'Kettenrad' }],
  ['Housing', { nl: 'behuizing', de: 'Gehäuse' }],
  ['Assembly', { nl: 'samenstelling', de: 'Baugruppe' }],
  ['System', { nl: 'systeem', de: 'System' }],
  ['and', { nl: 'en', de: 'und' }],
  ['with', { nl: 'met', de: 'mit' }],
  ['Support', { nl: 'steun', de: 'Halterung' }],
  ['Guard', { nl: 'bescherming', de: 'Schutz' }],
  ['Water', { nl: 'water', de: 'Wasser' }],
  ['Attachment', { nl: 'aansluiting', de: 'Anschluss' }],
  ['Kit', { nl: 'set', de: 'Satz' }],
  ['Cap', { nl: 'dop', de: 'Kappe' }],
  ['Hose', { nl: 'slang', de: 'Schlauch' }],
  ['Blade', { nl: 'mes', de: 'Blatt' }],
  ['Cat.', { nl: 'met katalysator', de: 'mit Kat.' }],
  ['Onderdelen', { nl: 'onderdelen', de: 'Teile' }],
  ['Slijpschijven', { nl: 'slijpschijven', de: 'Schleifscheiben' }],
  ['Usg', { nl: 'Usg', de: 'Usg' }],
  ['Hos', { nl: 'Hos', de: 'Hos' }],
  ['Serie', { nl: 'serie', de: 'Serie' }]
];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMPILED_RULES = PHRASE_RULES
  .map(([term, labels]) => ({
    term,
    labels,
    regex: new RegExp(`(?<![A-Za-z0-9])${escapeRegex(term).replace(/\s+/g, '\\s+')}(?![A-Za-z0-9])`, 'gi')
  }))
  .sort((a, b) => b.term.length - a.term.length);

function preserveCase(match, translation) {
  if (!match) return translation;
  if (/^[A-Z]/.test(match)) return translation.charAt(0).toUpperCase() + translation.slice(1);
  return translation;
}

function languageFor(locale) {
  return String(locale || '').toLowerCase().startsWith('de') ? 'de' : 'nl';
}

/**
 * Returns a display label for a diagram section group in Dutch or German.
 * Unknown section names keep their model codes and punctuation.
 *
 * @param {string} sectionName Raw catalog section name
 * @param {string} [locale] 'nl-NL' or 'de-DE'
 * @param {string|null} [fallback] Label for empty/generic unresolved sections
 * @returns {string}
 */
export function localizePartSectionName(sectionName, locale = 'nl-NL', fallback = null) {
  const lang = languageFor(locale);
  const raw = String(sectionName ?? '').trim();
  if (!raw || raw === 'Unresolved Diagram Section' || raw === 'general_unresolved') {
    return fallback || GENERIC_LABELS[lang];
  }
  if (EXACT_LABELS[raw]) return EXACT_LABELS[raw][lang];

  let translated = raw;
  for (const rule of COMPILED_RULES) {
    translated = translated.replace(rule.regex, (match) => preserveCase(match, rule.labels[lang]));
  }
  // Some compound labels concatenate words without a space (e.g. "CarburetorWT"),
  // so replace remaining whole words that were not yet translated.
  return translated
    .replace(/\s+([,.;])/g, '$1')
    .replace(/\/\s+/g, '/ ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const PART_SECTION_LABELS = Object.freeze({
  localizePartSectionName,
  GENERIC_LABELS
});
