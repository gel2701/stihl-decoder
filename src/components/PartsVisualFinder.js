/**
 * UX-1B — Visual part-type finder ("Onderdeel herkennen").
 *
 * Invariants:
 * 1. All illustrations are first-party, generic part-type pictograms. They are
 *    NOT official STIHL drawings and they do not claim machine geometry or a
 *    catalog diagram position.
 * 2. A pictogram only links to parts that already exist as verified fitments in
 *    the current model/variant view. No compatibility is invented.
 * 3. Buy buttons are cloned from the existing server-rendered part row, so the
 *    existing verified offer engine and affiliate markup stay authoritative.
 * 4. Without JavaScript the existing parts table stays fully usable; the
 *    noscript fallback links directly to matching rows.
 * 5. Telemetry is consent-gated through the existing SiteAnalytics tracker and
 *    carries only coarse, non-personal fields.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';

const svgOpen = '<svg viewBox="0 0 64 64" class="w-12 h-12 shrink-0" aria-hidden="true" focusable="false">';
const ICONS = {
  sparkplug: `${svgOpen}
    <rect x="26" y="3" width="12" height="17" rx="4" fill="#e5e7eb" stroke="#9ca3af" stroke-width="2"/>
    <rect x="24" y="9" width="16" height="3" fill="#f97316"/>
    <path d="M20 20h24l-4 8H24z" fill="#9ca3af" stroke="#6b7280" stroke-width="2"/>
    <rect x="26" y="28" width="12" height="18" fill="#6b7280" stroke="#4b5563" stroke-width="2"/>
    <path d="M26 34h12M26 39h12M26 44h12" stroke="#9ca3af" stroke-width="1.5"/>
    <path d="M24 47h16l-3 9h-10z" fill="#4b5563"/>
    <path d="M29 52h6" stroke="#f97316" stroke-width="2.5"/>
  </svg>`,
  airfilter: `${svgOpen}
    <rect x="9" y="14" width="46" height="36" rx="8" fill="#374151" stroke="#9ca3af" stroke-width="2"/>
    <path d="M17 18v28M25 18v28M33 18v28M41 18v28M49 18v28" stroke="#f97316" stroke-width="2.5"/>
    <rect x="6" y="24" width="5" height="16" rx="2" fill="#111827" stroke="#6b7280" stroke-width="2"/>
    <rect x="53" y="24" width="5" height="16" rx="2" fill="#111827" stroke="#6b7280" stroke-width="2"/>
  </svg>`,
  fuelfilter: `${svgOpen}
    <rect x="19" y="20" width="26" height="32" rx="5" fill="#4b5563" stroke="#d1d5db" stroke-width="2"/>
    <path d="M27 20V10M37 20V10" stroke="#9ca3af" stroke-width="3" stroke-linecap="round"/>
    <path d="M19 30h26M19 38h26M19 46h26" stroke="#f97316" stroke-width="2"/>
    <circle cx="32" cy="12" r="3" fill="#111827" stroke="#9ca3af" stroke-width="2"/>
  </svg>`,
  carburetor: `${svgOpen}
    <rect x="8" y="18" width="48" height="30" rx="6" fill="#4b5563" stroke="#d1d5db" stroke-width="2"/>
    <circle cx="22" cy="33" r="9" fill="#111827" stroke="#f97316" stroke-width="2.5"/>
    <circle cx="42" cy="33" r="7" fill="#111827" stroke="#9ca3af" stroke-width="2.5"/>
    <path d="M12 18v-6h10v6M42 48v7h10v-7" fill="#6b7280" stroke="#d1d5db" stroke-width="2"/>
    <circle cx="14" cy="24" r="1.6" fill="#e5e7eb"/><circle cx="50" cy="24" r="1.6" fill="#e5e7eb"/>
  </svg>`,
  sawchain: `${svgOpen}
    <path d="M12 32c0-12 9-20 20-20s20 8 20 20-9 20-20 20-20-8-20-20z" fill="none" stroke="#9ca3af" stroke-width="4"/>
    <path d="M12 32l-5-5M16 20l-5-4M25 14l-3-6M35 13l2-6M44 18l5-4M51 27l6-2M52 37l6 2M47 46l4 5M37 51l2 6M27 52l-2 6M17 47l-5 5M10 39l-6 2" stroke="#f97316" stroke-width="3" stroke-linecap="round"/>
  </svg>`,
  guidebar: `${svgOpen}
    <path d="M13 25h30l12 7-12 7H13a7 7 0 0 1 0-14z" fill="#4b5563" stroke="#d1d5db" stroke-width="2"/>
    <path d="M20 32h34" stroke="#f97316" stroke-width="2.5" stroke-dasharray="4 3"/>
    <circle cx="54" cy="32" r="3.5" fill="#111827" stroke="#f97316" stroke-width="2"/>
    <path d="M13 28v8" stroke="#111827" stroke-width="3"/>
  </svg>`,
  starter: `${svgOpen}
    <circle cx="31" cy="30" r="21" fill="#374151" stroke="#d1d5db" stroke-width="2"/>
    <circle cx="31" cy="30" r="7" fill="#111827" stroke="#f97316" stroke-width="3"/>
    <path d="M44 39l10 13" stroke="#9ca3af" stroke-width="4" stroke-linecap="round"/>
    <rect x="49" y="47" width="11" height="8" rx="4" transform="rotate(52 49 47)" fill="#f97316"/>
    <path d="M20 17l3 5M42 17l-3 5M15 35l5-2M47 35l-5-2" stroke="#9ca3af" stroke-width="2"/>
  </svg>`,
  sprocket: `${svgOpen}
    <path d="M32 5l4 6 7-2 2 7 7 2-2 7 6 4-6 4 2 7-7 2-2 7-7-2-4 6-4-6-7 2-2-7-7-2 2-7-6-4 6-4-2-7 7-2 2-7 7 2z" fill="#9ca3af" stroke="#4b5563" stroke-width="1.5"/>
    <circle cx="32" cy="32" r="13" fill="#374151" stroke="#f97316" stroke-width="3"/>
    <circle cx="32" cy="32" r="6" fill="#111827" stroke="#d1d5db" stroke-width="2"/>
  </svg>`,
  blade: `${svgOpen}
    <circle cx="32" cy="32" r="24" fill="#374151" stroke="#d1d5db" stroke-width="2"/>
    <path d="M32 8l7 13 14 2-10 10 3 14-14-7-14 7 3-14L11 23l14-2z" fill="none" stroke="#f97316" stroke-width="2.5" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="5" fill="#111827" stroke="#e5e7eb" stroke-width="2"/>
  </svg>`,
  piston: `${svgOpen}
    <rect x="17" y="8" width="30" height="20" rx="3" fill="#9ca3af" stroke="#e5e7eb" stroke-width="2"/>
    <path d="M17 13h30M17 18h30" stroke="#374151" stroke-width="2"/>
    <circle cx="32" cy="22" r="3.5" fill="#111827" stroke="#f97316" stroke-width="2"/>
    <path d="M17 28h30v10l-6 6H23l-6-6z" fill="#4b5563" stroke="#9ca3af" stroke-width="2"/>
    <path d="M27 39v7M37 39v7" stroke="#9ca3af" stroke-width="3" stroke-linecap="round"/>
    <path d="M25 58h14" stroke="#f97316" stroke-width="4" stroke-linecap="round"/>
  </svg>`,
  cylinder: `${svgOpen}
    <rect x="18" y="10" width="28" height="44" rx="4" fill="#4b5563" stroke="#d1d5db" stroke-width="2"/>
    <rect x="25" y="10" width="14" height="9" fill="#111827" stroke="#9ca3af" stroke-width="2"/>
    <path d="M18 24h28M18 32h28M18 40h28M18 48h28" stroke="#9ca3af" stroke-width="2.5"/>
    <path d="M46 24h6M46 32h6M46 40h6" stroke="#f97316" stroke-width="3" stroke-linecap="round"/>
    <circle cx="32" cy="31" r="6" fill="#111827" stroke="#f97316" stroke-width="2"/>
  </svg>`,
  clutch: `${svgOpen}
    <circle cx="30" cy="32" r="20" fill="none" stroke="#9ca3af" stroke-width="3"/>
    <path d="M30 12a20 20 0 0 1 17 30l-8-2a11 11 0 0 0-9-16z" fill="#f97316" stroke="#fb923c" stroke-width="1.5"/>
    <path d="M13 32a20 20 0 0 0 31 17l-4-8a11 11 0 0 1-16-9z" fill="#4b5563" stroke="#d1d5db" stroke-width="1.5"/>
    <circle cx="30" cy="32" r="7" fill="#111827" stroke="#e5e7eb" stroke-width="2"/>
    <path d="M30 25v-8M38 32h9" stroke="#f97316" stroke-width="3" stroke-linecap="round"/>
    <path d="M48 26c4 1 7 4 8 8" fill="none" stroke="#9ca3af" stroke-width="2" stroke-linecap="round"/>
  </svg>`,
  oilpump: `${svgOpen}
    <rect x="10" y="20" width="38" height="28" rx="6" fill="#4b5563" stroke="#d1d5db" stroke-width="2"/>
    <circle cx="22" cy="34" r="7" fill="#111827" stroke="#f97316" stroke-width="2.5"/>
    <circle cx="37" cy="34" r="5" fill="#111827" stroke="#9ca3af" stroke-width="2"/>
    <path d="M22 34l12-8" stroke="#f97316" stroke-width="2"/>
    <path d="M48 24h4v10h-4M10 28H6v10h4" fill="#6b7280" stroke="#d1d5db" stroke-width="2"/>
    <path d="M20 20V12h8l4 8" fill="none" stroke="#9ca3af" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M44 50c0 4-5 4-5 8" fill="none" stroke="#f97316" stroke-width="2.5" stroke-linecap="round"/>
  </svg>`,
  ignition: `${svgOpen}
    <rect x="12" y="18" width="26" height="28" rx="4" fill="#374151" stroke="#d1d5db" stroke-width="2"/>
    <path d="M17 18v28M22 18v28M27 18v28M32 18v28" stroke="#6b7280" stroke-width="2"/>
    <rect x="36" y="22" width="10" height="20" rx="3" fill="#f97316" stroke="#fdba74" stroke-width="1.5"/>
    <path d="M46 30h7l4-6" fill="none" stroke="#9ca3af" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="57" cy="24" r="3" fill="#111827" stroke="#f97316" stroke-width="2"/>
    <path d="M18 46v8h14v-8" fill="#4b5563" stroke="#9ca3af" stroke-width="2"/>
  </svg>`,
  muffler: `${svgOpen}
    <rect x="7" y="20" width="42" height="25" rx="10" fill="#4b5563" stroke="#d1d5db" stroke-width="2"/>
    <path d="M14 26h28M14 32h28M14 38h28" stroke="#1f2937" stroke-width="2"/>
    <circle cx="18" cy="32" r="2" fill="#f97316"/><circle cx="32" cy="32" r="2" fill="#f97316"/>
    <path d="M7 27H2v11h5" fill="#6b7280" stroke="#d1d5db" stroke-width="2"/>
    <path d="M49 27h6l6-6" fill="none" stroke="#9ca3af" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M24 20v-7h10" fill="none" stroke="#9ca3af" stroke-width="3" stroke-linecap="round"/>
  </svg>`
};

export const VISUAL_PART_TYPES = Object.freeze([
  {
    id: 'sparkplug',
    labels: { nl: 'Bougie', de: 'Zündkerze' },
    regex: /\b(spark plug|bougie|zündkerze|zuendkerze)\b/i,
    exclude: /\b(boot|stecker|connector|coil|kabel)\b/i,
    icon: ICONS.sparkplug
  },
  {
    id: 'airfilter',
    labels: { nl: 'Luchtfilter', de: 'Luftfilter' },
    regex: /\b(air filter|luchtfilter|luftfilter|filter element|filterelement)\b/i,
    exclude: /\b(base|housing|cover|voet|deksel|gehäuse|deckel)\b/i,
    icon: ICONS.airfilter
  },
  {
    id: 'fuelfilter',
    labels: { nl: 'Brandstoffilter', de: 'Kraftstofffilter' },
    regex: /\b(fuel filter|brandstoffilter|benzinfilter|kraftstofffilter|pickup body|zuigkop|saugkopf)\b/i,
    exclude: /\b(hose|slang|leitung|line)\b/i,
    icon: ICONS.fuelfilter
  },
  {
    id: 'carburetor',
    labels: { nl: 'Carburateur', de: 'Vergaser' },
    regex: /\b(carburetor|carburettor|carburateur|vergaser)\b/i,
    icon: ICONS.carburetor
  },
  {
    id: 'piston',
    labels: { nl: 'Zuiger', de: 'Kolben' },
    regex: /\b(piston|zuiger|kolben)\b/i,
    exclude: /\b(ring|veer|pen|pin|cilinder|cylinder|zylinder)\b/i,
    icon: ICONS.piston
  },
  {
    id: 'cylinder',
    labels: { nl: 'Cilinder', de: 'Zylinder' },
    regex: /\b(cylinder|cilinder|zylinder)\b/i,
    exclude: /\b(head|deksel|deckel|cover|kit|set|pakking|gasket|voet|base|flansch|flange)\b/i,
    icon: ICONS.cylinder
  },
  {
    id: 'clutch',
    labels: { nl: 'Koppeling', de: 'Kupplung' },
    regex: /\b(clutch|koppeling|kupplung)\b/i,
    exclude: /\b(drum|trommel|spring|veer|feder|shoe|schoen|backen|sprocket|kettingwiel|kettenrad)\b/i,
    icon: ICONS.clutch
  },
  {
    id: 'oilpump',
    labels: { nl: 'Oliepomp', de: 'Ölpumpe' },
    regex: /\b(oil pump|oliepomp|ölpumpe|oelpumpe|schmierölpumpe|oil pump kit)\b/i,
    exclude: /\b(cover|deksel|deckel|seal|keerring|dichtung|hose|slang)\b/i,
    icon: ICONS.oilpump
  },
  {
    id: 'ignition',
    labels: { nl: 'Ontsteking', de: 'Zündung' },
    regex: /\b(ignition (module|coil|coil pack|unit|system)?|ontstekingsmodule|ontstekingsspoel|ontsteking|zündmodul|zündspule|zündung|zuendmodul|zuendspule)\b/i,
    exclude: /\b(spark plug|bougie|kerze|switch|schalter|schakelaar|wire|lead|kabel)\b/i,
    icon: ICONS.ignition
  },
  {
    id: 'muffler',
    labels: { nl: 'Uitlaatdemper', de: 'Schalldämpfer' },
    regex: /\b(muffler|exhaust|uitlaat(?:demper|pijp|bocht)?|schalldämpfer|auspuff)\b/i,
    exclude: /\b(gasket|pakking|dichtung|cover|shield|spark arrestor|funkenfänger)\b/i,
    icon: ICONS.muffler
  },
  {
    id: 'sawchain',
    labels: { nl: 'Zaagketting', de: 'Sägekette' },
    regex: /\b(saw chain|zaagketting|sägekette|treibglied|cutting chain|picco)\b/i,
    exclude: /\b(sprocket|kettingwiel|kettenrad|cover|deksel|deckel|guard)\b/i,
    icon: ICONS.sawchain
  },
  {
    id: 'guidebar',
    labels: { nl: 'Zaagblad', de: 'Führungsschiene' },
    regex: /\b(guide bar|zaagblad|führungsschiene|schwert)\b/i,
    icon: ICONS.guidebar
  },
  {
    id: 'starter',
    labels: { nl: 'Starter', de: 'Starter' },
    regex: /\b(recoil starter|rewind starter|trekstarter|handstarter|startkabel|starter handle|starter rope|starterseil|startvorrichtung|starter cover|fan housing with rewind|repeteerstarter)\b/i,
    icon: ICONS.starter
  },
  {
    id: 'sprocket',
    labels: { nl: 'Kettingwiel', de: 'Kettenrad' },
    regex: /\b(chain sprocket|kettingwiel|rim sprocket|kettenrad|sprocket|clutch drum|koppelingstrommel)\b/i,
    exclude: /\b(cover|deksel|deckel|abdeckung|guard)\b/i,
    icon: ICONS.sprocket
  },
  {
    id: 'blade',
    labels: { nl: 'Maaiblad', de: 'Mähblatt' },
    regex: /\b(cutting blade|maaiblad|mähblatt|grass cutting blade|brushcutter blade|schneidblatt|cutter blade|slagmes|driehoeksmes|maaimes|snijmes|polycut|durocut|brush knife)\b/i,
    exclude: /\b(chain|guide bar|zaagblad)\b/i,
    icon: ICONS.blade
  }
]);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Keeps pictogram labels within the machine's drive/category context so a
 * battery tool never shows fuel/ignition part types and a trimmer never shows
 * chainsaw chain/bar types (existing public trust audit rule).
 */
export function visualExcludeTypesForContext({ isBattery = false, categorySlug = '' } = {}) {
  const exclude = new Set();
  if (isBattery) {
    for (const type of ['sparkplug', 'carburetor', 'fuelfilter', 'starter', 'ignition', 'muffler', 'piston', 'cylinder', 'clutch']) exclude.add(type);
  }
  const category = String(categorySlug || '').toLowerCase();
  if (category.includes('bosmaaiers')) {
    for (const type of ['sawchain', 'guidebar', 'sprocket']) exclude.add(type);
  }
  if (category.includes('kettingzagen')) exclude.add('blade');
  return [...exclude];
}

function partDisplayName(part, locale) {
  if (locale === 'de-DE') {
    return part.part_name_de || part.part_name || part.part_name_raw || part.part_name_normalized || `STIHL ${part.part_number}`;
  }
  return part.part_name_normalized || part.part_name || part.part_name_raw || `STIHL ${part.part_number}`;
}

/**
 * Groups verified parts of the current model/variant view by recognizable
 * part type. Only parts passed in are considered; no part is added.
 */
export function buildVisualPartGroups(parts = [], locale = 'nl-NL', options = {}) {
  const excludeTypes = new Set(Array.isArray(options.excludeTypes) ? options.excludeTypes : []);
  const uniqueParts = new Map();
  for (const raw of Array.isArray(parts) ? parts : []) {
    if (!raw || !raw.part_number) continue;
    const partNumber = PartNormalizer.normalizePartNumber(raw.part_number);
    if (!partNumber || uniqueParts.has(partNumber)) continue;
    const replacementNumber = raw.superseded_by ? PartNormalizer.normalizePartNumber(raw.superseded_by) : null;
    const name = partDisplayName(raw, locale);
    uniqueParts.set(partNumber, {
      part_number: partNumber,
      part_number_display: raw.part_number_display || PartNormalizer.formatPartNumber(partNumber) || partNumber,
      name,
      section_name: raw.section_name || '',
      superseded_by: replacementNumber,
      superseded_by_display: replacementNumber ? (PartNormalizer.formatPartNumber(replacementNumber) || replacementNumber) : null
    });
  }
  const allParts = Array.from(uniqueParts.values());
  const groups = [];
  for (const type of VISUAL_PART_TYPES) {
    if (excludeTypes.has(type.id)) continue;
    const matched = allParts.filter((part) => {
      const haystack = `${part.name} ${part.section_name}`;
      if (!type.regex.test(haystack)) return false;
      if (type.exclude && type.exclude.test(haystack)) return false;
      return true;
    });
    if (matched.length === 0) continue;
    groups.push({
      id: type.id,
      label: locale === 'de-DE' ? type.labels.de : type.labels.nl,
      icon: type.icon,
      parts: matched
    });
  }
  return groups;
}

export function renderPartsVisualFinderHtml({
  modelName = '',
  modelSlug = '',
  variantLabel = '',
  parts = [],
  locale = 'nl-NL',
  excludeTypes = [],
  buyUrlForPart = null,
  pageType = 'model_parts'
} = {}) {
  const isDe = locale === 'de-DE';
  const groups = buildVisualPartGroups(parts, locale, { excludeTypes });
  if (groups.length === 0) return '';
  const copy = isDe ? {
    badge: 'Teil erkennen',
    title: (model) => `STIHL ${model}: Ersatzteil anhand des Bauteiltyps finden`,
    note: 'Eigene, allgemeine Piktogramme für Bauteiltypen — keine offizielle STIHL-Zeichnung und keine Katalogposition. Die Zuordnung beruht ausschließlich auf dokumentierter Kompatibilität.',
    compat: 'Kompatibilität',
    replacement: 'Ersatznummer',
    hintTitle: 'Wähle ein Bauteil aus',
    hintBody: 'Klicke oder tippe auf ein Piktogramm. Du siehst sofort Teilename, Teilenummer, Kompatibilität, eventuelle Ersatznummer und die verfügbaren Kaufoptionen.',
    morePrefix: 'weitere passende Teile in der Teileliste unten',
    noBuy: 'Kein direkter Kauflink; öffne die Teiledetails.',
    buyLink: 'Teil und Kaufoptionen ansehen →',
    detailLink: 'Teiledetails und Kompatibilität →',
    noscript: 'JavaScript ist deaktiviert. Nutze die Teileliste unten; diese Piktogramme sind nur eine zusätzliche Hilfe.',
    base: 'Basisausführung'
  } : {
    badge: 'Onderdeel herkennen',
    title: (model) => `STIHL ${model}: onderdeel vinden op onderdeeltype`,
    note: 'Eigen, algemene technische illustraties van onderdeeltypen — geen officiële STIHL-tekening en geen cataloguspositie. De koppeling komt uitsluitend uit bewezen compatibiliteit.',
    compat: 'Compatibiliteit',
    replacement: 'Vervangingsnummer',
    hintTitle: 'Kies een onderdeeltype',
    hintBody: 'Klik of tik op een pictogram. U ziet direct de onderdeelbenaming, het OEM-nummer, de compatibiliteit, een eventueel vervangingsnummer en de beschikbare koopmogelijkheden.',
    morePrefix: 'meer passende onderdelen in de onderdelentabel hieronder',
    noBuy: 'Geen directe kooplink; bekijk de onderdeelgegevens.',
    buyLink: 'Bekijk onderdeel en koopopties →',
    detailLink: 'Bekijk onderdeelgegevens en compatibiliteit →',
    noscript: 'JavaScript is uitgeschakeld. Gebruik de onderdelentabel hieronder; deze pictogrammen zijn alleen een extra hulpmiddel.',
    base: 'basisuitvoering'
  };
  const compatibilityLabel = variantLabel ? `STIHL ${modelName} — ${variantLabel}` : `STIHL ${modelName} (${copy.base})`;
  const partsJson = {};
  for (const group of groups) {
    for (const part of group.parts) {
      partsJson[part.part_number] = {
        part_number: part.part_number,
        part_number_display: part.part_number_display,
        name: part.name,
        compat: compatibilityLabel,
        replacement: part.superseded_by_display,
        replacement_url: part.superseded_by ? `${isDe ? '/de/ersatzteil/' : '/onderdeelnummer/'}${part.superseded_by}/` : null,
        url: `${isDe ? '/de/ersatzteil/' : '/onderdeelnummer/'}${part.part_number}/`,
        buy_url: typeof buyUrlForPart === 'function' ? (buyUrlForPart(part) || null) : null,
        buy_label: copy.buyLink
      };
    }
  }
  const visualData = {
    parts: partsJson,
    groups: groups.map((group) => ({
      id: group.id,
      label: group.label,
      parts: group.parts.map((part) => part.part_number)
    }))
  };
  const safeJson = JSON.stringify(visualData).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

  const buttonsHtml = groups.map((group) => `
    <button type="button" data-visual-type="${escapeHtml(group.id)}" aria-pressed="false"
      class="visual-type-btn min-h-[44px] flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl bg-gray-950 border border-gray-800 text-gray-200 hover:border-orange-500/70 focus:outline-none focus:ring-2 focus:ring-orange-500/70 transition">
      ${group.icon}
      <span class="text-2xs font-semibold text-center leading-tight">${escapeHtml(group.label)}</span>
      <span class="text-2xs font-mono text-gray-400">${group.parts.length}</span>
    </button>`).join('');

  const noscriptLinks = groups.map((group) => {
    const links = group.parts.slice(0, 3).map((part) => {
      const target = partsJson[part.part_number]?.buy_url || `#diagram-part-${part.part_number}`;
      return `<a href="${escapeHtml(target)}" class="text-orange-400 underline font-mono">${escapeHtml(part.part_number_display)}</a>`;
    }).join(', ');
    return `<li><strong>${escapeHtml(group.label)}</strong>: ${links}${group.parts.length > 3 ? ` (+${group.parts.length - 3})` : ''}</li>`;
  }).join('');

  return `
<section data-parts-visual-finder="true" data-visual-model-slug="${escapeHtml(modelSlug)}" data-visual-locale="${escapeHtml(locale)}" data-visual-page-type="${escapeHtml(pageType)}"
  class="bg-gray-900/90 border border-orange-500/30 rounded-2xl p-4 sm:p-5 space-y-3">
  <header class="space-y-1 border-b border-gray-800 pb-3">
    <span class="text-2xs font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-orange-500/10 text-orange-400 border border-orange-500/30">${escapeHtml(copy.badge)}</span>
    <h2 class="text-base sm:text-lg font-bold text-white">${escapeHtml(copy.title(modelName))}</h2>
    <p class="text-2xs text-gray-400 leading-relaxed">${escapeHtml(copy.note)} <span class="text-gray-300 font-semibold">${escapeHtml(compatibilityLabel)}</span></p>
  </header>
  <div class="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-5 gap-2" role="group" aria-label="${escapeHtml(copy.hintTitle)}" data-visual-type-grid="true">
    ${buttonsHtml}
  </div>
  <div data-visual-panel="true" aria-live="polite" class="bg-gray-950/80 border border-gray-800 rounded-xl p-4 space-y-3">
    <div data-visual-panel-hint="true" class="space-y-1">
      <h3 class="text-sm font-bold text-white">${escapeHtml(copy.hintTitle)}</h3>
      <p class="text-2xs text-gray-400 leading-relaxed">${escapeHtml(copy.hintBody)}</p>
    </div>
    <div data-visual-panel-content="true" class="hidden space-y-3">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h3 class="text-sm font-bold text-white" data-visual-panel-title="true"></h3>
        <span class="text-2xs font-mono text-gray-400" data-visual-panel-count="true"></span>
      </div>
      <div data-visual-panel-list="true" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div>
      <p data-visual-panel-more="true" class="hidden text-2xs text-gray-400"></p>
    </div>
  </div>
  <noscript>
    <div class="p-3 rounded-xl bg-gray-950 border border-gray-800 text-2xs text-gray-300 space-y-1.5">
      <p>${escapeHtml(copy.noscript)}</p>
      <ul class="list-disc pl-4 space-y-1">${noscriptLinks}</ul>
    </div>
  </noscript>
  <script type="application/json" data-visual-parts-json="true">${safeJson}</script>
  <script data-parts-visual-finder-script="true">
    (function () {
      var root = document.querySelector('[data-parts-visual-finder]');
      if (!root) return;
      var modelSlug = root.getAttribute('data-visual-model-slug') || '';
      var pageType = root.getAttribute('data-visual-page-type') || 'model_parts';
      var partsData = {};
      var groups = {};
      try {
        var jsonEl = root.querySelector('[data-visual-parts-json]');
        var parsed = jsonEl ? JSON.parse(jsonEl.textContent || '{}') : {};
        partsData = parsed.parts || {};
        (parsed.groups || []).forEach(function (group) { groups[group.id] = group; });
      } catch (e) { partsData = {}; groups = {}; }
      var panelHint = root.querySelector('[data-visual-panel-hint]');
      var panelContent = root.querySelector('[data-visual-panel-content]');
      var panelTitle = root.querySelector('[data-visual-panel-title]');
      var panelCount = root.querySelector('[data-visual-panel-count]');
      var panelList = root.querySelector('[data-visual-panel-list]');
      var panelMore = root.querySelector('[data-visual-panel-more]');
      var MAX_ITEMS = 12;

      function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
      }

      function renderItem(pn) {
        var info = partsData[pn];
        if (!info) return null;
        var card = el('article', 'bg-gray-900 border border-gray-800 rounded-xl p-3 space-y-1.5');
        var head = el('div', 'flex flex-wrap items-baseline justify-between gap-2');
        var number = el('a', 'font-mono text-xs font-bold text-orange-400 hover:underline', info.part_number_display || pn);
        number.href = info.url;
        number.setAttribute('data-visual-panel-part', 'true');
        head.appendChild(number);
        card.appendChild(head);
        var nameLink = el('a', 'text-xs font-semibold text-white hover:text-orange-300 hover:underline block', info.name || '');
        nameLink.href = info.url;
        nameLink.setAttribute('data-visual-panel-name', 'true');
        card.appendChild(nameLink);
        var meta = el('div', 'text-2xs text-gray-400 space-y-0.5');
        meta.appendChild(el('p', '', '${copy.compat}: ' + (info.compat || '')));
        if (info.replacement && info.replacement_url) {
          var rep = el('p', '');
          rep.appendChild(document.createTextNode('${copy.replacement}: '));
          var repLink = el('a', 'font-mono font-bold text-amber-300 hover:underline', info.replacement);
          repLink.href = info.replacement_url;
          rep.appendChild(repLink);
          meta.appendChild(rep);
        }
        card.appendChild(meta);
        var actions = el('div', 'pt-1.5 flex flex-col gap-1.5');
        var row = document.querySelector('[data-diagram-part-row][data-part-number="' + pn + '"]');
        var buySource = row ? row.querySelector('[data-diagram-part-buy]') : null;
        if (buySource && buySource.innerHTML.trim()) {
          var buyWrap = el('div', 'flex flex-col gap-1.5 w-full');
          buyWrap.innerHTML = buySource.innerHTML;
          actions.appendChild(buyWrap);
        } else if (info.buy_url) {
          var buyLink = el('a', 'inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-orange-500/50 bg-orange-600/20 px-3 py-2 text-2xs font-semibold text-orange-300 hover:bg-orange-600/30', info.buy_label || '${copy.buyLink}');
          buyLink.href = info.buy_url;
          buyLink.setAttribute('data-visual-panel-buy-link', 'true');
          actions.appendChild(buyLink);
        } else {
          actions.appendChild(el('p', 'text-2xs text-gray-400', '${copy.noBuy}'));
        }
        var detail = el('a', 'inline-flex min-h-[44px] items-center text-2xs font-semibold text-orange-400 hover:underline', '${copy.detailLink}');
        detail.href = info.url;
        actions.appendChild(detail);
        card.appendChild(actions);
        return card;
      }

      function selectType(typeId) {
        var group = groups[typeId];
        if (!group) return;
        root.querySelectorAll('[data-visual-type]').forEach(function (btn) {
          var active = btn.getAttribute('data-visual-type') === typeId;
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
          btn.classList.toggle('border-orange-500', active);
          btn.classList.toggle('bg-orange-500/15', active);
          btn.classList.toggle('border-gray-800', !active);
        });
        if (panelHint) panelHint.classList.add('hidden');
        if (panelContent) panelContent.classList.remove('hidden');
        if (panelTitle) panelTitle.textContent = group.label;
        if (panelCount) panelCount.textContent = group.parts.length + ' ${isDe ? 'Teile' : 'onderdelen'}';
        if (panelList) {
          panelList.innerHTML = '';
          group.parts.slice(0, MAX_ITEMS).forEach(function (pn) {
            var item = renderItem(pn);
            if (item) panelList.appendChild(item);
          });
        }
        if (panelMore) {
          var rest = Math.max(0, group.parts.length - MAX_ITEMS);
          if (rest > 0) { panelMore.textContent = '+' + rest + ' ${copy.morePrefix}'; panelMore.classList.remove('hidden'); }
          else { panelMore.textContent = ''; panelMore.classList.add('hidden'); }
        }
        try {
          if (typeof window.trackStihlEvent === 'function') {
            window.trackStihlEvent('parts_visual_type_click', {
              model_slug: modelSlug,
              placement: 'parts_visual_finder',
              page_type: pageType,
              action_context: typeId
            });
          }
        } catch (e) {}
      }

      root.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-visual-type]') : null;
        if (!btn) return;
        selectType(btn.getAttribute('data-visual-type'));
      });
    })();
  </script>
</section>`.trim();
}
