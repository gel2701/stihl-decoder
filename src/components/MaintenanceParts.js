/**
 * src/components/MaintenanceParts.js
 *
 * HANDLEIDINGEN-3 — compact maintenance & proven parts section for model pages,
 * German pages and the machine passport. Only proven model/part relations are
 * rendered with OEM links and direct buy buttons. Direct buttons are rendered
 * only when the existing affiliate registry has an active offer for the
 * visitor's market; no search alternatives are added here.
 */

import { MAINTENANCE_COMMERCE } from '../data/maintenanceCommerce.js';
import { getPartAffiliateOffers, consolidateOffersForDisplay } from '../search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../affiliate/MarketContext.js';

const MAX_ITEMS = 5;
const MAX_PARTS_WITH_OFFERS = 3;
const MAX_PARTS_NO_OFFERS = 2;
const MAX_INTERVALS = 4;

const ITEM_LABELS = {
  nl: {
    spark_plug: 'Bougie',
    air_filter: 'Luchtfilter',
    fuel_filter: 'Brandstoffilter',
    chain: 'Zaagketting',
    guide_bar: 'Zaagblad',
    mowing_head: 'Maaikop',
    cutting_blade: 'Snijmessen',
    lubrication: 'Smeerpunt aandrijfkop'
  },
  de: {
    spark_plug: 'Zündkerze',
    air_filter: 'Luftfilter',
    fuel_filter: 'Kraftstofffilter',
    chain: 'Sägekette',
    guide_bar: 'Führungsschiene',
    mowing_head: 'Mähkopf',
    cutting_blade: 'Schneidmesser',
    lubrication: 'Schmierpunkt Getriebekopf'
  }
};

const INTERVAL_LABELS = {
  nl: {
    spark_plug: 'Bougie',
    air_filter: 'Luchtfilter',
    exhaust_port: 'Uitlaatpoort',
    exhaust: 'Uitlaat',
    drive_head_lubrication: 'Smering aandrijfkop',
    valve_clearance: 'Klepspeling',
    combustion_chamber: 'Verbrandingsruimte',
    cutting_attachment: 'Snijgarnituur'
  },
  de: {
    spark_plug: 'Zündkerze',
    air_filter: 'Luftfilter',
    exhaust_port: 'Auslassöffnung',
    exhaust: 'Auspuff',
    drive_head_lubrication: 'Getriebekopf schmieren',
    valve_clearance: 'Ventilspiel',
    combustion_chamber: 'Brennraum',
    cutting_attachment: 'Schneidausrüstung'
  }
};

const STRINGS = {
  nl: {
    eyebrow: 'Onderhoud',
    title: 'Onderhoud en passende onderdelen',
    passportTitle: 'Onderhoud en passende onderdelen',
    proven: 'Bewezen onderdeel',
    specOnly: 'Alleen specificatie',
    variantSpecific: 'Uitvoeringsspecifiek',
    manualLink: (page) => `Handleiding p. ${page}`,
    manualMeta: (title, page, rev) => `Officiële handleiding ${title} · p. ${page}${rev ? ` · rev. ${rev}` : ''}`,
    intervalsTitle: 'Onderhoudsintervallen uit de handleiding',
    more: (count) => `Meer onderhoudsgegevens (${count})`,
    morePartsFor: (label) => `Aanvullende onderdelen: ${label}`,
    intro: 'Onderhoudsgegevens en onderdeelnummers uit officiële STIHL-handleidingen. Een koopknop verschijnt alleen bij een bewezen passend onderdeel met een actief aanbod voor dit land.',
    modelPageLink: 'Bekijk de volledige onderhoudssectie op de modelpagina →',
    disclaimer: 'Technische gegevens uit officiële handleidingen; onderdeelnummers alleen uit bewezen model-fitments. Controleer uitvoering en serienummer op de machine.',
    passportModelNote: 'Een modelhandleiding bevestigt geen individueel bouwjaar, serienummer of eigendom.',
    variantUnknown: 'Niet vastgesteld: de uitvoering of variant van deze machine. Alleen modelbrede onderhoudsgegevens worden getoond.',
    variantUnconfirmed: 'De opgegeven uitvoering is niet officieel bevestigd. Alleen modelbrede onderhoudsgegevens worden getoond.',
    variantMatch: (v) => `Uitvoering ${v}: variantgebonden onderhoudsgegevens zijn meegenomen waar bewezen.`,
    perInterval: (h) => `Elke ${h} bedrijfsuren`,
    rangeInterval: (a, b) => `Na ${a} bedrijfsuren, daarna elke ${b} bedrijfsuren`,
    gap: (v) => `elektrodenafstand ${v} mm`,
    lubricationSpec: (h) => `Elke ${h} bedrijfsuren controleren en zo nodig smeren (STIHL tandwielvet)`,
    lubricationGeneric: 'Regelmatig controleren en zo nodig smeren (STIHL tandwielvet)',
    airHd2: 'HD2-luchtfilter',
    airFleece: 'Vliesluchtfilter',
    airStandard: 'Luchtfilter',
    fuelPickup: 'Brandstofzuigkop',
    fuelFilter: 'Brandstoffilter',
    bladeSet: (q) => ` (set van ${q})`,
    bladeLength: (mm, inch) => `${mm}${inch ? ` / ${inch}"` : ''}`,
    partOem: 'OEM'
  },
  de: {
    eyebrow: 'Wartung',
    title: 'Wartung und passende Teile',
    passportTitle: 'Wartung und passende Teile',
    proven: 'Belegtes Teil',
    specOnly: 'Nur Spezifikation',
    variantSpecific: 'Ausführungsspezifisch',
    manualLink: (page) => `Anleitung S. ${page}`,
    manualMeta: (title, page, rev) => `Offizielle Anleitung ${title} · S. ${page}${rev ? ` · Rev. ${rev}` : ''}`,
    intervalsTitle: 'Wartungsintervalle aus der Anleitung',
    more: (count) => `Weitere Wartungsdaten (${count})`,
    morePartsFor: (label) => `Weitere Teile: ${label}`,
    intro: 'Wartungsdaten und Teilenummern aus offiziellen STIHL-Anleitungen. Ein Kaufbutton erscheint nur bei einem belegten passenden Teil mit aktivem Angebot für dieses Land.',
    modelPageLink: 'Vollständigen Wartungsbereich auf der Modellseite öffnen →',
    disclaimer: 'Technische Daten aus offiziellen Anleitungen; Teilenummern nur aus belegten Modell-Fitments. Ausführung und Seriennummer am Gerät prüfen.',
    passportModelNote: 'Eine Modellanleitung bestätigt kein individuelles Baujahr, keine Seriennummer und kein Eigentum.',
    variantUnknown: 'Nicht festgestellt: Variante oder Ausführung dieser Maschine. Es werden nur modellweite Wartungsdaten angezeigt.',
    variantUnconfirmed: 'Die angegebene Ausführung ist nicht offiziell bestätigt. Es werden nur modellweite Wartungsdaten angezeigt.',
    variantMatch: (v) => `Ausführung ${v}: ausführungsspezifische Wartungsdaten sind einbezogen, soweit belegt.`,
    perInterval: (h) => `Alle ${h} Betriebsstunden`,
    rangeInterval: (a, b) => `Nach ${a} Betriebsstunden, danach alle ${b} Betriebsstunden`,
    gap: (v) => `Elektrodenabstand ${v} mm`,
    lubricationSpec: (h) => `Alle ${h} Betriebsstunden prüfen und bei Bedarf schmieren (STIHL Getriebefett)`,
    lubricationGeneric: 'Regelmäßig prüfen und bei Bedarf schmieren (STIHL Getriebefett)',
    airHd2: 'HD2-Luftfilter',
    airFleece: 'Vlies-Luftfilter',
    airStandard: 'Luftfilter',
    fuelPickup: 'Kraftstoff-Saugkopf',
    fuelFilter: 'Kraftstofffilter',
    bladeSet: (q) => ` (Satz mit ${q} Stück)`,
    bladeLength: (mm, inch) => `${mm}${inch ? ` / ${inch}"` : ''}`,
    partOem: 'OEM'
  }
};

const offerCache = new Map();

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function localeKey(locale) {
  return String(locale || '').toLowerCase().startsWith('de') ? 'de' : 'nl';
}

function marketForLocale(locale) {
  return localeKey(locale) === 'de' ? 'DE' : 'NL';
}

function formatDecimal(value) {
  return String(value).replace('.', ',');
}

function formatDisplaySpec(value) {
  return String(value || '').replace(/(\d)\.(\d+)(?=\s*mm\b)/g, '$1,$2');
}

function formatPitch(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  if (Math.abs(num - 0.375) < 0.0005) return '3/8"';
  if (Math.abs(num - 0.25) < 0.0005) return '1/4"';
  if (Math.abs(num - 0.325) < 0.0005) return '0,325"';
  if (Math.abs(num - 0.404) < 0.0005) return '0,404"';
  return `${formatDecimal(num)}"`;
}

function formatLength(cm) {
  const num = Number(cm);
  if (!Number.isFinite(num) || num <= 0) return '';
  const rounded = Math.round(num * 10) / 10;
  return `${formatDecimal(rounded)} cm`;
}

function normalizeToken(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function partNumberDisplay(part) {
  if (part.part_number_display) return part.part_number_display;
  const pn = String(part.part_number || '');
  return pn.length === 11 ? `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}` : pn;
}

function partHref(partNumber, locale) {
  return localeKey(locale) === 'de' ? `/de/ersatzteil/${partNumber}/` : `/onderdeelnummer/${partNumber}/`;
}

function directOffersForPart(partNumber, partName, market) {
  const key = `${market}|${partNumber}|${partName || ''}`;
  if (offerCache.has(key)) return offerCache.get(key);
  let offers = [];
  try {
    const multi = getPartAffiliateOffers(partNumber, partName || '', { market });
    const candidates = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
    // Cross-border rule (same as databaseMonitor): a Dutch visitor may buy an
    // Amazon.de/eBay.de offer that is proven to ship to NL, but a German visitor
    // must never receive a non-DE marketplace link.
    const valid = candidates.filter((o) => o && o.url && (
      market === 'DE'
        ? validateMarketAffiliateUrl(o.url, 'DE').valid
        : (validateMarketAffiliateUrl(o.url, 'NL').valid || validateMarketAffiliateUrl(o.url, 'DE').valid)
    ));
    const sorted = sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
    // Keep the maintenance section compact: one primary direct button per
    // provider/brand/package slot. Extra alternative listings of the same part
    // stay available through the existing marketplace sections elsewhere.
    const consolidated = consolidateOffersForDisplay({ direct_offers: sorted, search_offers: [] }, { locale: market === 'DE' ? 'de-DE' : 'nl-NL' });
    offers = Array.isArray(consolidated?.direct_offers) && consolidated.direct_offers.length > 0
      ? consolidated.direct_offers
      : sorted;
  } catch {
    offers = [];
  }
  if (offerCache.size > 2000) offerCache.clear();
  offerCache.set(key, offers);
  return offers;
}

export function getMaintenanceCommerceModel(slug) {
  const key = String(slug || '').toLowerCase();
  return MAINTENANCE_COMMERCE?.models?.[key] || null;
}

function isVariantMismatch(modelData, variant, variantUnconfirmed) {
  const modelVariant = normalizeToken(modelData?.variant_key);
  const hasVariantSpecific = (modelData?.items || []).some((i) => i.variant_scope === 'VARIANT');
  if (!hasVariantSpecific) return { mismatch: false, unconfirmed: Boolean(variantUnconfirmed) };
  if (variantUnconfirmed) return { mismatch: true, unconfirmed: true };
  const supplied = normalizeToken(variant);
  if (!supplied) return { mismatch: true, unconfirmed: false };
  if (modelVariant && modelVariant !== 'base' && !supplied.includes(modelVariant)) {
    return { mismatch: true, unconfirmed: false };
  }
  return { mismatch: false, unconfirmed: false };
}

function partLabel(part, item, lang, strings) {
  const spec = part.part_spec || item.spec || '';
  const code = String(part.part_spec_code || '').toUpperCase();
  const rawName = String(part.part_name || '').toLowerCase();
  switch (item.key) {
    case 'spark_plug':
      return `${ITEM_LABELS[lang].spark_plug}${spec ? ` ${spec}` : ''}`;
    case 'air_filter':
      if (code.includes('HD2') || rawName.includes('hd2')) return strings.airHd2;
      if (code.includes('VLIES') || code.includes('FLEECE') || rawName.includes('vlies') || rawName.includes('fleece') || rawName.includes('felt') || rawName.includes('air filter pa')) {
        return strings.airFleece;
      }
      return strings.airStandard;
    case 'fuel_filter':
      if (code.includes('PICKUP') || code.includes('SUCTION') || rawName.includes('zuigkop') || rawName.includes('suction') || rawName.includes('pickup')) {
        return strings.fuelPickup;
      }
      return strings.fuelFilter;
    case 'chain': {
      const bits = [];
      if (part.part_pitch) bits.push(formatPitch(part.part_pitch));
      if (part.part_gauge_mm) bits.push(`${formatDecimal(part.part_gauge_mm)} mm`);
      return `${ITEM_LABELS[lang].chain}${bits.length ? ` ${bits.join(' · ')}` : (spec ? ` ${spec}` : '')}`;
    }
    case 'guide_bar': {
      const bits = [];
      const length = formatLength(part.part_length_cm);
      if (length) bits.push(length);
      if (part.part_pitch) bits.push(formatPitch(part.part_pitch));
      if (part.part_gauge_mm) bits.push(`${formatDecimal(part.part_gauge_mm)} mm`);
      return `${ITEM_LABELS[lang].guide_bar}${bits.length ? ` ${bits.join(' · ')}` : (spec ? ` ${spec}` : '')}`;
    }
    case 'mowing_head': {
      const headName = part.part_spec || item.spec || '';
      return `${ITEM_LABELS[lang].mowing_head}${headName ? ` ${headName}` : ''}`;
    }
    case 'cutting_blade': {
      const lengthMatch = String(part.part_name || '').match(/(\d{3,4})\s*mm/i);
      const inchMatch = String(part.part_name || '').match(/(\d+(?:[.,]\d+)?(?:\/\d+)?)\s*"/);
      const qty = Number(part.package_quantity);
      return `${ITEM_LABELS[lang].cutting_blade}${lengthMatch ? ` ${strings.bladeLength(lengthMatch[1], inchMatch ? inchMatch[1] : '')}` : ''}${Number.isFinite(qty) && qty > 1 ? strings.bladeSet(qty) : ''}`;
    }
    default:
      return ITEM_LABELS[lang][item.key] || item.label_key || item.key;
  }
}

function itemSpecText(item, lang, strings) {
  if (item.key === 'lubrication') {
    const hours = item.spec_details?.interval_hours ?? item.spec_details?.interval_range_hours?.[0] ?? null;
    if (Number.isFinite(Number(hours)) && Number(hours) > 0) return strings.lubricationSpec(Number(hours));
    return strings.lubricationGeneric;
  }
  const base = item.spec ? formatDisplaySpec(item.spec) : '';
  if (item.key === 'spark_plug') {
    const gap = item.spec_details?.electrode_gap_mm;
    const gapText = Number.isFinite(Number(gap)) && Number(gap) > 0 ? strings.gap(formatDecimal(gap)) : '';
    return [base, gapText].filter(Boolean).join(' · ');
  }
  return base;
}

function itemLabelText(item, lang) {
  return ITEM_LABELS[lang][item.key] || INTERVAL_LABELS[lang][item.key] || item.label_key || item.key;
}

function formatIntervalText(interval, lang, strings) {
  const range = interval.interval_range_hours;
  if (Array.isArray(range) && range.length === 2) {
    return strings.rangeInterval(range[0], range[1]);
  }
  const hours = Number(interval.interval_hours);
  if (Number.isFinite(hours) && hours > 0) return strings.perInterval(hours);
  return String(interval.interval_text || '');
}

function manualLinkHtml(manual, lang, strings) {
  if (!manual) return '';
  const page = manual.page;
  const pageUrl = manual.page_url || (manual.url && page ? `${manual.url}#page=${page}` : manual.url);
  const linkLabel = strings.manualLink(page ?? '?');
  const meta = strings.manualMeta(manual.title || 'STIHL', page ?? '?', manual.revision || '');
  const anchor = pageUrl
    ? `<a href="${escapeAttr(pageUrl)}" target="_blank" rel="noopener noreferrer" data-maintenance-manual-link="true" data-manual-document="${escapeAttr(manual.document_id || '')}" data-manual-page="${escapeAttr(page ?? '')}" data-manual-revision="${escapeAttr(manual.revision || '')}" class="text-orange-300 hover:underline font-semibold">${escapeHtml(linkLabel)} ↗</a>`
    : `<span class="text-gray-300 font-semibold">${escapeHtml(linkLabel)}</span>`;
  return `${anchor}<span class="text-gray-500"> · ${escapeHtml(meta)}</span>`;
}

function selectPrimaryParts(partsWithOffers, partsWithoutOffers) {
  if (partsWithOffers.length > 0) {
    const selected = partsWithOffers.slice(0, MAX_PARTS_WITH_OFFERS);
    if (selected.length < 2) {
      return selected.concat(partsWithoutOffers.slice(0, 2 - selected.length));
    }
    return selected;
  }
  return partsWithoutOffers.slice(0, MAX_PARTS_NO_OFFERS);
}

function buildSelectedItems(modelData, { market, variant, variantUnconfirmed, locale, maxItems = MAX_ITEMS }) {
  const lang = localeKey(locale);
  const strings = STRINGS[lang];
  const variantCheck = isVariantMismatch(modelData, variant, variantUnconfirmed);
  const allItems = Array.isArray(modelData?.items) ? modelData.items : [];
  const eligible = variantCheck.mismatch
    ? allItems.filter((item) => item.variant_scope !== 'VARIANT')
    : allItems;

  const prepared = eligible.map((item, index) => {
    const parts = (Array.isArray(item.parts) ? item.parts : []).map((part, partIndex) => ({
      part,
      partIndex,
      offers: directOffersForPart(part.part_number, part.part_name, market)
    }));
    const withOffers = parts
      .filter((p) => p.offers.length > 0)
      .sort((a, b) => (b.offers.length - a.offers.length) || (a.partIndex - b.partIndex));
    const withoutOffers = parts.filter((p) => p.offers.length === 0).sort((a, b) => a.partIndex - b.partIndex);
    const selectedParts = selectPrimaryParts(withOffers, withoutOffers);
    const selectedIds = new Set(selectedParts.map((p) => p.part.part_number));
    const extraParts = withOffers.concat(withoutOffers).filter((p) => !selectedIds.has(p.part.part_number));
    return {
      item,
      index,
      parts: selectedParts,
      extraParts,
      allParts: withOffers.concat(withoutOffers),
      offerCount: selectedParts.reduce((sum, p) => sum + p.offers.length, 0),
      hasProvenPart: (item.parts || []).length > 0
    };
  });

  // Proven parts first, items with direct offers first. Stable on input order.
  const score = (entry) => {
    if (entry.item.key === 'lubrication') return 5;
    if (entry.offerCount > 0) return 0;
    if (entry.hasProvenPart) return 1;
    return 2;
  };
  prepared.sort((a, b) => (score(a) - score(b)) || (a.index - b.index));
  const primary = prepared.slice(0, maxItems);
  const extraItems = prepared.slice(maxItems);
  const toEntry = (entry, parts) => ({
    item: entry.item,
    parts,
    label: itemLabelText(entry.item, lang),
    specText: itemSpecText(entry.item, lang, strings),
    status: entry.hasProvenPart ? 'EXPLICIT_PART_AND_MODEL' : 'SPEC_ONLY'
  });

  return {
    variantCheck,
    items: primary.map((entry) => toEntry(entry, entry.parts)),
    primaryPartExtras: primary
      .filter((entry) => entry.extraParts.length > 0)
      .map((entry) => ({ ...toEntry(entry, entry.extraParts), extraParts: true })),
    extraItems: extraItems.map((entry) => toEntry(entry, entry.allParts))
  };
}

function selectAllIntervals(modelData, lang, strings) {
  const seen = new Set();
  const list = [];
  for (const interval of Array.isArray(modelData?.intervals) ? modelData.intervals : []) {
    const key = `${interval.task_key}|${interval.interval_hours ?? ''}|${JSON.stringify(interval.interval_range_hours ?? null)}|${interval.page ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const text = formatIntervalText(interval, lang, strings);
    if (!text) continue;
    list.push({
      task_key: interval.task_key,
      label: INTERVAL_LABELS[lang][interval.task_key] || itemLabelText({ key: interval.task_key, label_key: interval.task_key }, lang),
      text,
      manual: interval.manual || null,
      page: interval.page ?? null,
      page_url: interval.manual?.page_url || (interval.manual?.url && interval.page ? `${interval.manual.url}#page=${interval.page}` : interval.manual?.url) || null,
      document_id: interval.manual?.document_id || null,
      revision: interval.manual?.revision || null
    });
  }
  return list;
}

function selectIntervals(modelData, lang, strings) {
  return selectAllIntervals(modelData, lang, strings).slice(0, MAX_INTERVALS);
}

/**
 * Render the compact maintenance section. Returns '' when the model has no
 * extracted maintenance data.
 */
export function renderMaintenancePartsSection({
  model,
  database,
  locale = 'nl-NL',
  slug = null,
  variant = null,
  variantUnconfirmed = false,
  headingLevel = 'h3',
  mode = 'model_page',
  maxItems = MAX_ITEMS,
  buyDedupeRegistry = null
} = {}) {
  const modelSlug = String(slug || model?.slug || '').toLowerCase();
  const modelData = getMaintenanceCommerceModel(modelSlug);
  if (!modelData) return '';
  const lang = localeKey(locale);
  const strings = STRINGS[lang];
  const market = marketForLocale(locale);
  const headingTag = ['h2', 'h3', 'h4'].includes(headingLevel) ? headingLevel : 'h3';
  const isPassport = mode === 'passport';
  const modelDefaultVariant = modelData.variant_key && modelData.variant_key !== 'base' ? modelData.variant_key : null;
  const { variantCheck, items, primaryPartExtras, extraItems } = buildSelectedItems(modelData, {
    market,
    variant: isPassport ? variant : (variant || modelDefaultVariant),
    variantUnconfirmed: isPassport ? variantUnconfirmed : false,
    locale,
    maxItems
  });
  const allIntervals = selectAllIntervals(modelData, lang, strings);
  const intervals = allIntervals.slice(0, MAX_INTERVALS);
  const extraIntervals = allIntervals.slice(MAX_INTERVALS);
  if (items.length === 0 && intervals.length === 0 && extraItems.length === 0) return '';

  const sectionId = isPassport
    ? (lang === 'de' ? 'passpoort-wartung-teile' : 'paspoort-onderhoud-onderdelen')
    : (lang === 'de' ? 'wartung-und-passende-teile' : 'onderhoud-onderdelen');
  const titleId = `${sectionId}-titel`;
  const heading = isPassport ? strings.passportTitle : strings.title;
  const modelName = modelData.model_name || model?.model_name || '';
  const modelSlugAttr = escapeAttr(modelSlug);

  const renderPartRows = (parts, item) => (parts.length > 0 ? `
      <div class="mt-2 space-y-1.5" data-maintenance-parts-list="true">
        ${parts.map(({ part, offers }) => {
          const pn = part.part_number;
          const label = partLabel(part, item, lang, strings);
          const buttonsHtml = offers.length > 0
            ? renderMultiMarketplaceButtonsHtml(
                { direct_offers: offers, search_offers: [] },
                {
                  locale,
                  partNumber: pn,
                  partName: part.part_name || label,
                  sectionContext: 'maintenance_parts',
                  modelContext: modelName,
                  modelSlug,
                  compact: true,
                  placement: isPassport ? 'passport_maintenance' : 'maintenance_parts',
                  dedupeRegistry: buyDedupeRegistry,
                  dedupeKey: pn
                }
              )
            : '';
          return `
            <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-950/70 border border-gray-800 px-2.5 py-2" data-maintenance-part="${escapeAttr(pn)}" data-part-name="${escapeAttr(part.part_name || '')}" data-direct-offer="${offers.length > 0 ? 'true' : 'false'}" data-market="${escapeAttr(market)}">
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                <span class="text-xs font-semibold text-gray-100">${escapeHtml(label)}</span>
                <a href="${escapeAttr(partHref(pn, locale))}" class="font-mono text-2xs font-bold text-orange-300 hover:underline whitespace-nowrap" data-maintenance-part-link="true">${escapeHtml(strings.partOem)} ${escapeHtml(partNumberDisplay(part))}</a>
              </div>
              ${buttonsHtml ? `<div class="flex flex-wrap items-center gap-1.5" data-maintenance-offers="true">${buttonsHtml}</div>` : ''}
            </div>
          `;
        }).join('')}
      </div>
    ` : '');

  const renderItemCard = (entry, extra = false) => {
    const item = entry.item;
    const manual = item.manual || null;
    const badge = entry.status === 'EXPLICIT_PART_AND_MODEL'
      ? `<span class="inline-flex items-center px-2 py-0.5 rounded border text-3xs font-bold bg-emerald-950/50 text-emerald-300 border-emerald-700/50" data-maintenance-status="EXPLICIT_PART_AND_MODEL">${escapeHtml(strings.proven)}</span>`
      : `<span class="inline-flex items-center px-2 py-0.5 rounded border text-3xs font-bold bg-amber-950/40 text-amber-300 border-amber-700/50" data-maintenance-status="SPEC_ONLY">${escapeHtml(strings.specOnly)}</span>`;
    const variantBadge = item.variant_scope === 'VARIANT'
      ? `<span class="inline-flex items-center px-2 py-0.5 rounded border text-3xs font-bold bg-blue-950/40 text-blue-300 border-blue-700/50" data-maintenance-variant-scope="VARIANT">${escapeHtml(strings.variantSpecific)}</span>`
      : '';
    const partsHtml = renderPartRows(entry.parts, item);
    return `
      <div class="rounded-xl border border-gray-800 bg-gray-950/40 p-3 space-y-1" data-maintenance-item="${escapeAttr(item.key)}" data-maintenance-relation="${escapeAttr(entry.status)}" data-variant-scope="${escapeAttr(item.variant_scope || 'MODEL_WIDE')}"${extra ? ' data-maintenance-extra-item="true"' : ''}>
        <div class="flex flex-wrap items-center gap-1.5">
          <${headingTag} class="text-sm font-bold text-white mr-1">${escapeHtml(entry.label)}</${headingTag}>
          ${badge}
          ${variantBadge}
        </div>
        ${entry.specText ? `<p class="text-xs text-gray-300" data-maintenance-spec="true">${escapeHtml(entry.specText)}</p>` : ''}
        ${manual ? `<p class="text-2xs text-gray-400 leading-relaxed" data-maintenance-manual="true">${manualLinkHtml(manual, lang, strings)}</p>` : ''}
        ${partsHtml}
      </div>
    `;
  };

  const itemRows = items.map((entry) => renderItemCard(entry, false));

  const renderIntervalList = (list) => `
      <ul class="space-y-1 text-2xs text-gray-300">
        ${list.map((interval) => {
          const link = interval.page_url
            ? `<a href="${escapeAttr(interval.page_url)}" target="_blank" rel="noopener noreferrer" class="text-orange-300 hover:underline font-semibold" data-maintenance-interval-page="${escapeAttr(interval.page ?? '')}" data-manual-document="${escapeAttr(interval.document_id || '')}">${escapeHtml(strings.manualLink(interval.page ?? '?'))} ↗</a>`
            : '';
          return `<li class="flex flex-wrap items-baseline gap-x-1.5" data-maintenance-interval="${escapeAttr(interval.task_key)}"><span class="font-semibold text-gray-200">${escapeHtml(interval.label)}:</span><span>${escapeHtml(interval.text)}</span>${link ? `<span class="text-gray-600">·</span>${link}` : ''}</li>`;
        }).join('')}
      </ul>
  `;

  const intervalsHtml = intervals.length > 0 ? `
    <div class="pt-2 border-t border-gray-800/80" data-maintenance-intervals="true">
      <h4 class="text-xs font-bold text-white mb-1.5">${escapeHtml(strings.intervalsTitle)}</h4>
      ${renderIntervalList(intervals)}
    </div>
  ` : '';

  const extraPartCount = primaryPartExtras.reduce((n, entry) => n + entry.parts.length, 0);
  const extraCount = extraPartCount + extraItems.length + extraIntervals.length;
  const extraHtml = extraCount > 0 ? `
    <details class="rounded-xl border border-gray-800 bg-gray-950/40 p-3" data-maintenance-more="true">
      <summary class="min-h-[44px] flex items-center cursor-pointer text-xs font-bold text-orange-300">${escapeHtml(strings.more(extraCount))}</summary>
      <div class="mt-2 space-y-2">
        ${primaryPartExtras.map((entry) => `
          <div class="rounded-xl border border-gray-800 bg-gray-950/40 p-3 space-y-1" data-maintenance-extra-parts="${escapeAttr(entry.item.key)}">
            <p class="text-xs font-bold text-white">${escapeHtml(strings.morePartsFor(entry.label))}</p>
            ${renderPartRows(entry.parts, entry.item)}
          </div>
        `).join('')}
        ${extraItems.map((entry) => renderItemCard(entry, true)).join('')}
        ${extraIntervals.length > 0 ? `<div class="pt-2 border-t border-gray-800/80" data-maintenance-extra-intervals="true"><h4 class="text-xs font-bold text-white mb-1.5">${escapeHtml(strings.intervalsTitle)}</h4>${renderIntervalList(extraIntervals)}</div>` : ''}
      </div>
    </details>
  ` : '';

  const uncertaintyNotes = [];
  const hasVariantScopedData = (modelData.items || []).some((i) => i.variant_scope === 'VARIANT');
  if (isPassport) {
    uncertaintyNotes.push(strings.passportModelNote);
    if (variantCheck.unconfirmed) uncertaintyNotes.push(strings.variantUnconfirmed);
    else if (variantCheck.mismatch) uncertaintyNotes.push(strings.variantUnknown);
    else if (hasVariantScopedData && variant && normalizeToken(variant)) uncertaintyNotes.push(strings.variantMatch(variant));
  }

  return `
    <section id="${sectionId}" class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3" data-maintenance-parts-section="true" data-maintenance-mode="${escapeAttr(mode)}" data-maintenance-locale="${escapeAttr(lang)}" data-model-slug="${modelSlugAttr}" aria-labelledby="${titleId}">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="block text-3xs uppercase tracking-wider font-bold text-orange-400">${escapeHtml(strings.eyebrow)}</span>
          <h2 id="${titleId}" class="text-lg font-bold text-white">${escapeHtml(heading)}</h2>
        </div>
        <span class="text-2xs text-gray-500">STIHL ${escapeHtml(modelName)}</span>
      </div>
      <p class="text-2xs text-gray-400 leading-relaxed">${escapeHtml(strings.intro)}</p>
      ${uncertaintyNotes.length > 0 ? `<div class="rounded-xl border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-2xs text-amber-200 space-y-0.5" data-maintenance-uncertainty="true">${uncertaintyNotes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}</div>` : ''}
      ${itemRows.length > 0 ? `<div class="space-y-2">${itemRows.join('')}</div>` : ''}
      ${intervalsHtml}
      ${extraHtml}
      <p class="text-2xs text-gray-500 leading-relaxed" data-maintenance-disclaimer="true">${escapeHtml(strings.disclaimer)}</p>
    </section>
  `;
}

/**
 * Build a localized payload for the machine passport API/client. Part offers
 * are resolved live for the requested market via the same Two-Gate offer
 * lookup that model pages and repair links use.
 */
export function buildMaintenancePassportData({
  slug,
  locale = 'nl-NL',
  market = null,
  variant = null,
  variantUnconfirmed = false,
  maxItems = 4
} = {}) {
  const modelData = getMaintenanceCommerceModel(slug);
  if (!modelData) {
    return {
      available: false,
      model_slug: slug || null,
      items: [],
      intervals: [],
      uncertainty: [],
      disclaimer: STRINGS[localeKey(locale)].disclaimer
    };
  }
  const lang = localeKey(locale);
  const strings = STRINGS[lang];
  const resolvedMarket = market === 'DE' || market === 'NL' ? market : marketForLocale(locale);
  const { variantCheck, items } = buildSelectedItems(modelData, {
    market: resolvedMarket,
    variant,
    variantUnconfirmed,
    locale,
    maxItems
  });
  const intervals = selectIntervals(modelData, lang, strings);
  const uncertainty = [strings.passportModelNote];
  const hasVariantScopedData = (modelData.items || []).some((i) => i.variant_scope === 'VARIANT');
  if (variantCheck.unconfirmed) uncertainty.push(strings.variantUnconfirmed);
  else if (variantCheck.mismatch) uncertainty.push(strings.variantUnknown);
  else if (hasVariantScopedData && variant && normalizeToken(variant)) uncertainty.push(strings.variantMatch(variant));

  return {
    available: hasVariantScopedData || items.length > 0 || intervals.length > 0,
    model_slug: modelData.model_slug || slug,
    model_name: modelData.model_name || '',
    variant_key: modelData.variant_key || null,
    has_variant_scoped_data: hasVariantScopedData,
    market: resolvedMarket,
    locale: lang === 'de' ? 'de-DE' : 'nl-NL',
    title: strings.passportTitle,
    intro: strings.intro,
    labels: {
      proven: strings.proven,
      specOnly: strings.specOnly,
      variantSpecific: strings.variantSpecific,
      manualLinkPrefix: lang === 'de' ? 'Anleitung S.' : 'Handleiding p.',
      manualMetaTemplate: strings.manualMeta('{title}', '{page}', '{rev}'),
      intervalsTitle: strings.intervalsTitle,
      partOem: strings.partOem,
      intro: strings.intro,
      modelPageLink: strings.modelPageLink
    },
    notes: {
      model: strings.passportModelNote,
      variantUnknown: strings.variantUnknown,
      variantUnconfirmed: strings.variantUnconfirmed,
      variantMatch: strings.variantMatch('{variant}')
    },
    model_href: MAINTENANCE_COMMERCE.models?.[modelData.model_slug || slug]
      ? `${lang === 'de' ? '/de' : ''}/${modelData.category_slug || 'modellen'}/${modelData.model_slug || slug}/`
      : null,
    items: items.map((entry) => ({
      key: entry.item.key,
      label: entry.label,
      spec_text: entry.specText || null,
      status: entry.status,
      variant_scope: entry.item.variant_scope || 'MODEL_WIDE',
      manual: entry.item.manual ? {
        document_id: entry.item.manual.document_id || null,
        title: entry.item.manual.title || '',
        revision: entry.item.manual.revision || null,
        page: entry.item.manual.page ?? null,
        page_url: entry.item.manual.page_url || entry.item.manual.url || null
      } : null,
      parts: entry.parts.map(({ part, offers }) => ({
        part_number: part.part_number,
        part_number_display: partNumberDisplay(part),
        part_name: part.part_name || '',
        label: partLabel(part, entry.item, lang, strings),
        href: partHref(part.part_number, locale),
        offers
      }))
    })),
    intervals: intervals.map((interval) => ({
      task_key: interval.task_key,
      label: interval.label,
      text: interval.text,
      page: interval.page,
      page_url: interval.page_url,
      document_id: interval.document_id,
      revision: interval.revision
    })),
    uncertainty,
    disclaimer: strings.disclaimer
  };
}
