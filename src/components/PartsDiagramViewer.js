/**
 * UX-1 / UX-3 — Central reusable interactive parts position diagram.
 *
 * Invariants:
 * 1. No OEM/third-party artwork is embedded or hotlinked. The schematic is a
 *    first-party layout built only from verified catalog positions. A real
 *    technical drawing is rendered only when the UX-3 rights register records
 *    publication_status PUBLICATION_ALLOWED with a permission reference and a
 *    local asset URL. It is never presented as an official STIHL drawing unless
 *    the recorded licence says so.
 * 2. Only fitments with a meaningful diagram_position are drawn. Parts without a
 *    verified position are never given guessed coordinates, and licensed-drawing
 *    hotspots must match a verified catalog part + position.
 * 3. Position -> part number -> part detail page -> buy options. Buy buttons are
 *    the existing verified MarketplaceButtons markup, cloned from the part row, so
 *    no second offer engine or extra offer markup is created.
 * 4. No-JS fallback: the selector is plain links and the existing part table/cards
 *    stay fully readable. Nodes are anchor links to the part row.
 * 5. Consent-gated telemetry: parts_diagram_open and parts_diagram_position_click
 *    carry only non-personal coarse fields (model slug, section, part number).
 * 6. UX-3: fullscreen, variant selection, zoom/pan, clickable positions with
 *    highlight, accompanying part list, NL/DE labels and verified external source
 *    references ("Bekijk technische onderdelentekening") without copying artwork.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { localizePartSectionName } from '../parts/PartSectionLabels.js';
import { PartNameNormalizer } from '../parts/PartNameNormalizer.js';

const COPY = {
  'nl-NL': {
    badge: 'Interactief positiediagram',
    title: (model) => `STIHL ${model} — onderdeelposities per groep`,
    note: 'Eigen schematische weergave op basis van geverifieerde catalogusposities. Geen officiële STIHL-tekening.',
    selectGroup: 'Kies een machinegroep',
    allGroups: 'Alle machinegroepen',
    selectVariant: 'Kies een uitvoering',
    baseVariant: 'Basisuitvoering',
    positions: (n) => `${n} geverifieerde posities`,
    unpositioned: (n) => `${n} zonder positienummer`,
    zoomIn: 'Inzoomen',
    zoomOut: 'Uitzoomen',
    zoomReset: 'Weergave herstellen',
    fullscreen: 'Volledig scherm',
    fullscreenExit: 'Volledig scherm sluiten',
    hintTitle: 'Kies een positienummer',
    hintBody: 'Klik of tik op een genummerd punt in het schema, op een positie in de onderdelenlijst of op een positie in de onderdelentabel. U ziet direct het onderdeelnummer, de benaming en de beschikbare koopmogelijkheden.',
    selectedTitle: 'Gekozen positie',
    positionLabel: 'Positie',
    partNumberLabel: 'Onderdeelnummer',
    detailLink: 'Bekijk onderdeelgegevens en compatibiliteit →',
    buyTitle: 'Koopmogelijkheden',
    noBuy: 'Geen directe kooplink in de tabel; open de onderdeelgegevens voor de vervolgroute.',
    scrollTable: 'Bekijk in onderdelentabel ↓',
    noscript: 'JavaScript is uitgeschakeld. Gebruik de onderdelentabel met positienummers hieronder; elk onderdeelnummer is direct aanklikbaar.',
    variantNote: 'Compatibiliteit geldt voor de geselecteerde machine en uitvoering.',
    compatLabel: 'Compatibiliteit',
    replacementLabel: 'Vervangingsnummer',
    variantBase: 'basisuitvoering',
    sourceLabel: 'Bron',
    langOther: 'Duitse benaming',
    langOtherEn: 'Duitse benaming',
    partListTitle: (n) => `Onderdelenlijst (${n})`,
    partListHint: 'Klik op een positie om het onderdeel te kiezen.',
    sourceButton: 'Bekijk technische onderdelentekening ↗',
    sourceNote: (source, label, date) => `Externe bron: ${source} · ${label}. Geverifieerd ${date}. De tekening staat op de bronpagina en wordt niet door ons gepubliceerd.`,
    sourceListTitle: (n) => `Alle geverifieerde tekeningen (${n})`,
    sourceGroupsTitle: (n) => `Onderdeelgroepen op de bronpagina (${n})`,
    matchPositions: (n) => `${n} overeenkomende posities`,
    matchGroup: 'machinegroep',
    licensedBadge: 'Technische onderdelentekening',
    licensedNote: (attribution) => `Getoonde technische tekening met vergunde bronvermelding: ${attribution}. De posities komen uit onze geverifieerde catalogus.`,
    licensedEmpty: 'Geladen tekening bevat geen geverifieerde posities; gebruik de onderdelenlijst.',
    archivePreviewBadge: 'Lokale archiefpreview',
    archivePreviewNote: 'Lokaal voorbereide archieftekening. Niet gepubliceerd; publicatierechten zijn niet bevestigd. De posities komen uit onze geverifieerde catalogus.'
  },
  'de-DE': {
    badge: 'Interaktives Positionendiagramm',
    title: (model) => `STIHL ${model} — Ersatzteilpositionen nach Baugruppe`,
    note: 'Eigene schematische Darstellung auf Basis verifizierter Katalogpositionen. Keine offizielle STIHL-Zeichnung.',
    selectGroup: 'Baugruppe wählen',
    allGroups: 'Alle Baugruppen',
    selectVariant: 'Ausführung wählen',
    baseVariant: 'Basisausführung',
    positions: (n) => `${n} verifizierte Positionen`,
    unpositioned: (n) => `${n} ohne Positionsnummer`,
    zoomIn: 'Vergrößern',
    zoomOut: 'Verkleinern',
    zoomReset: 'Ansicht zurücksetzen',
    fullscreen: 'Vollbild',
    fullscreenExit: 'Vollbild schließen',
    hintTitle: 'Position auswählen',
    hintBody: 'Klicke oder tippe auf eine nummerierte Position im Schema, in der Teileliste oder in der Teiletabelle. Teilenummer, Benennung und verfügbare Kaufoptionen erscheinen sofort.',
    selectedTitle: 'Gewählte Position',
    positionLabel: 'Position',
    partNumberLabel: 'Teilenummer',
    detailLink: 'Teiledetails und Kompatibilität ansehen →',
    buyTitle: 'Kaufoptionen',
    noBuy: 'Kein direkter Kauflink in der Liste; öffne die Teiledetails für die weitere Route.',
    scrollTable: 'In der Teileliste ansehen ↓',
    noscript: 'JavaScript ist deaktiviert. Nutze die Teileliste mit Positionsnummern unten; jede Teilenummer ist direkt anklickbar.',
    variantNote: 'Die Kompatibilität gilt für die gewählte Maschine und Ausführung.',
    compatLabel: 'Kompatibilität',
    replacementLabel: 'Ersatznummer',
    variantBase: 'Basisausführung',
    sourceLabel: 'Quelle',
    langOther: 'Niederländische Benennung',
    langOtherEn: 'Niederländische Benennung',
    partListTitle: (n) => `Teileliste (${n})`,
    partListHint: 'Tippe auf eine Position, um das Teil auszuwählen.',
    sourceButton: 'Technische Explosionszeichnung ansehen ↗',
    sourceNote: (source, label, date) => `Externe Quelle: ${source} · ${label}. Verifiziert am ${date}. Die Zeichnung liegt auf der Quellseite und wird nicht von uns veröffentlicht.`,
    sourceListTitle: (n) => `Alle verifizierten Zeichnungen (${n})`,
    sourceGroupsTitle: (n) => `Baugruppen auf der Quellseite (${n})`,
    matchPositions: (n) => `${n} übereinstimmende Positionen`,
    matchGroup: 'Baugruppe',
    licensedBadge: 'Technische Explosionszeichnung',
    licensedNote: (attribution) => `Angezeigte technische Zeichnung mit lizenzierter Quellenangabe: ${attribution}. Die Positionen stammen aus unserem verifizierten Katalog.`,
    licensedEmpty: 'Die geladene Zeichnung enthält keine verifizierten Positionen; nutze die Teileliste.',
    archivePreviewBadge: 'Lokale Archivvorschau',
    archivePreviewNote: 'Lokal vorbereitete Archivzeichnung. Nicht veröffentlicht; Publikationsrechte sind nicht bestätigt. Die Positionen stammen aus unserem verifizierten Katalog.'
  }
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function displayNameFor(part, locale) {
  if (locale === 'de-DE') {
    return part.part_name_de
      || PartNameNormalizer.normalizeGermanDisplayName(part.part_name_raw || part.part_name, part.part_number)
      || part.part_name_normalized
      || part.part_name
      || `STIHL ${part.part_number}`;
  }
  return part.part_name_normalized
    || PartNameNormalizer.normalizeDisplayName(part.part_name || part.part_name_raw, part.part_number)
    || part.part_name
    || `STIHL ${part.part_number}`;
}

function alternateNameFor(part, locale) {
  if (locale === 'de-DE') {
    return part.part_name_normalized
      || PartNameNormalizer.normalizeDisplayName(part.part_name || part.part_name_raw, part.part_number)
      || null;
  }
  return part.part_name_de
    || (part.part_name_raw ? PartNameNormalizer.normalizeGermanDisplayName(part.part_name_raw, part.part_number) : null);
}

function sectionLabelFor(section, locale, idx) {
  const raw = String(section?.section_name || section?.name || '').trim();
  const generic = locale === 'de-DE' ? 'Allgemeine Ersatzteile' : 'Algemene onderdelen';
  if (!raw || raw === 'Unresolved Diagram Section' || raw === 'general_unresolved') return `${generic} ${idx + 1}`;
  return localizePartSectionName(raw, locale, `${generic} ${idx + 1}`);
}

/**
 * Deterministic schematic layout for verified positions. Columns are spread
 * along an assembly axis; no coordinate is derived from an OEM drawing.
 */
export function layoutDiagramPositions(parts = []) {
  const positioned = [];
  const unpositioned = [];
  const seen = new Set();
  for (const part of Array.isArray(parts) ? parts : []) {
    if (!part || !part.part_number) continue;
    const partNumber = PartNormalizer.normalizePartNumber(part.part_number);
    if (!partNumber) continue;
    const rawPos = part.diagram_position != null ? String(part.diagram_position).trim() : '';
    if (PartNormalizer.isMeaningfulDiagramPosition(rawPos)) {
      const key = `${PartNormalizer.normalizeDiagramPosition(rawPos)}:${partNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);
      positioned.push({ ...part, part_number: partNumber, diagram_position: PartNormalizer.normalizeDiagramPosition(rawPos) });
    } else {
      unpositioned.push(part);
    }
  }
  positioned.sort((a, b) => {
    const na = parseInt(a.diagram_position, 10);
    const nb = parseInt(b.diagram_position, 10);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    return String(a.diagram_position).localeCompare(String(b.diagram_position)) || a.part_number.localeCompare(b.part_number);
  });

  const svgWidth = 800;
  const cols = Math.max(1, Math.min(8, Math.ceil(Math.sqrt(Math.max(1, positioned.length) * 2))));
  const rows = Math.max(1, Math.ceil(positioned.length / cols));
  const padX = 64;
  const padTop = 56;
  const rowHeight = 58;
  const svgHeight = padTop + Math.max(1, rows) * rowHeight + 24;
  const usableW = svgWidth - padX * 2;
  const hotspots = positioned.map((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = cols === 1 ? Math.round(svgWidth / 2) : Math.round(padX + (col / (cols - 1)) * usableW);
    const cy = padTop + row * rowHeight + 12;
    return {
      ...item,
      hotspot_id: `pos-${item.diagram_position}-${item.part_number}`,
      cx,
      cy,
      hit_radius: 22,
      coordinate_provenance: 'DETERMINISTIC_SCHEMATIC_GRID_LAYOUT'
    };
  });
  return { svgWidth, svgHeight, cols, rows, hotspots, unpositioned };
}

/**
 * Picks the selected section index among sections that contain at least one
 * verified position. Returns -1 when no section is drawable.
 */
export function resolveDiagramSectionIndex(sections = [], requestedIndex = 0) {
  const eligible = (Array.isArray(sections) ? sections : [])
    .map((section, idx) => ({ idx, hasPosition: (section?.parts || []).some((p) => PartNormalizer.isMeaningfulDiagramPosition(p?.diagram_position)) }))
    .filter((entry) => entry.hasPosition);
  if (eligible.length === 0) return -1;
  const requested = Number(requestedIndex);
  if (Number.isInteger(requested) && eligible.some((entry) => entry.idx === requested)) return requested;
  return eligible[0].idx;
}

function renderSourceRefsBlock({ copy, sourceRefs = [], primarySourceRef = null, licensedDrawing = null }) {
  const refs = Array.isArray(sourceRefs) ? sourceRefs.filter((ref) => ref && typeof ref.url === 'string' && ref.url.startsWith('https://')) : [];
  const primary = primarySourceRef && typeof primarySourceRef.url === 'string' ? primarySourceRef : (refs[0] || null);
  if (!primary && !licensedDrawing && refs.length === 0) return '';
  const matchText = (ref) => ref.matched_positions_in_section > 0
    ? copy.matchPositions(ref.matched_positions_in_section)
    : copy.matchGroup;
  const groupLinks = primary && !licensedDrawing && Array.isArray(primary.source_groups) && primary.source_groups.length > 0
    ? `<details class="rounded-lg bg-gray-950 border border-gray-800 px-3 py-2" data-diagram-source-groups="true">
        <summary class="cursor-pointer min-h-[44px] text-2xs font-semibold text-gray-300">${escapeHtml(copy.sourceGroupsTitle(primary.source_group_count || primary.source_groups.length))}</summary>
        <ul class="mt-1.5 space-y-1">
          ${primary.source_groups.map((group) => `<li><a href="${escapeHtml(group.url)}" target="_blank" rel="noopener noreferrer nofollow" class="inline-flex min-h-[44px] items-center text-2xs text-orange-300 hover:underline" data-diagram-source-group-link="true">${escapeHtml(group.label)}</a></li>`).join('')}
        </ul>
      </details>`
    : '';
  return `
    <div class="space-y-1.5" data-diagram-source-refs="true">
      ${licensedDrawing ? (licensedDrawing.preview_only
        ? `<p class="text-2xs text-amber-200 leading-relaxed" data-diagram-licensed-note="true" data-diagram-archive-preview-note="true">${escapeHtml(copy.archivePreviewNote)}</p>`
        : `<p class="text-2xs text-emerald-200 leading-relaxed" data-diagram-licensed-note="true">${escapeHtml(copy.licensedNote(licensedDrawing.attribution || licensedDrawing.licence || ''))}</p>`) : ''}
      ${primary && !licensedDrawing ? `<div class="flex flex-wrap items-center gap-2">
        <a href="${escapeHtml(primary.url)}" target="_blank" rel="noopener noreferrer nofollow" data-diagram-source-link="true" data-source-id="${escapeHtml(primary.source_id)}" class="inline-flex min-h-[44px] items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-orange-600/20 border border-orange-500/50 text-orange-200 text-xs font-bold hover:bg-orange-600/30">${escapeHtml(copy.sourceButton)}</a>
        <span class="text-2xs text-gray-400">${escapeHtml(primary.source_name)}${primary.matched_positions_in_section > 0 ? ` · ${escapeHtml(matchText(primary))}` : ''}</span>
      </div>
      <p class="text-2xs text-gray-400 leading-relaxed" data-diagram-source-note="true">${escapeHtml(copy.sourceNote(primary.source_name, primary.label, primary.verified_at))}</p>` : ''}
      ${groupLinks}
      ${refs.length > 1 ? `<details class="rounded-lg bg-gray-950 border border-gray-800 px-3 py-2" data-diagram-source-list="true">
        <summary class="cursor-pointer min-h-[44px] text-2xs font-semibold text-gray-300">${escapeHtml(copy.sourceListTitle(refs.length))}</summary>
        <ul class="mt-1.5 space-y-1">
          ${refs.map((ref) => `<li><a href="${escapeHtml(ref.url)}" target="_blank" rel="noopener noreferrer nofollow" data-diagram-source-alternative="true" data-source-id="${escapeHtml(ref.source_id)}" class="inline-flex min-h-[44px] items-center gap-1.5 text-2xs text-gray-300 hover:text-orange-300 hover:underline"><span class="font-semibold">${escapeHtml(ref.label)}</span><span class="text-gray-500">· ${escapeHtml(ref.source_name)} · ${escapeHtml(matchText(ref))}</span></a></li>`).join('')}
        </ul>
      </details>` : ''}
    </div>`.trim();
}

export function renderPartsDiagramViewerHtml({
  modelName = '',
  modelSlug = '',
  sections = [],
  selectedSectionIndex = null,
  locale = 'nl-NL',
  extraQuery = '',
  variantLabel = '',
  variantOptions = [],
  sourceRefs = [],
  primarySourceRef = null,
  licensedDrawing = null
} = {}) {
  const isDe = locale === 'de-DE';
  const copy = isDe ? COPY['de-DE'] : COPY['nl-NL'];
  const eligibleSections = (Array.isArray(sections) ? sections : []).filter((section) =>
    (section?.parts || []).some((part) => PartNormalizer.isMeaningfulDiagramPosition(part?.diagram_position))
  );
  if (eligibleSections.length === 0) return '';

  let chosenIndex = null;
  if (selectedSectionIndex !== null && Number.isInteger(Number(selectedSectionIndex))) {
    chosenIndex = eligibleSections.findIndex((section) => sections.indexOf(section) === Number(selectedSectionIndex));
  }
  if (chosenIndex === null || chosenIndex < 0) chosenIndex = 0;
  const section = eligibleSections[chosenIndex];
  const sectionIndex = sections.indexOf(section);
  const sectionLabel = sectionLabelFor(section, locale, sectionIndex);
  const { svgWidth, svgHeight, hotspots, unpositioned } = layoutDiagramPositions(section.parts || []);

  const selectorParams = (idx) => {
    const params = new URLSearchParams();
    params.set('diagram', String(idx));
    const extras = String(extraQuery || '').replace(/^[?&]+/, '');
    for (const [key, value] of new URLSearchParams(extras).entries()) params.set(key, value);
    return `?${params.toString()}#diagram-viewer`;
  };

  const compatibilityLabel = variantLabel
    ? `STIHL ${modelName} — ${variantLabel}`
    : `STIHL ${modelName} (${copy.variantBase})`;
  const partsJson = {};
  for (const hotspot of hotspots) {
    const primaryName = displayNameFor(hotspot, locale);
    const alternateName = alternateNameFor(hotspot, locale);
    const replacementNumber = hotspot.superseded_by ? PartNormalizer.normalizePartNumber(hotspot.superseded_by) : null;
    partsJson[hotspot.part_number] = {
      part_number: hotspot.part_number,
      part_number_display: hotspot.part_number_display || PartNormalizer.formatPartNumber(hotspot.part_number) || hotspot.part_number,
      position: hotspot.diagram_position,
      name: primaryName,
      name_alt: alternateName && alternateName !== primaryName ? alternateName : null,
      compat: compatibilityLabel,
      replacement: replacementNumber ? (PartNormalizer.formatPartNumber(replacementNumber) || replacementNumber) : null,
      replacement_url: replacementNumber ? `${isDe ? '/de/ersatzteil/' : '/onderdeelnummer/'}${replacementNumber}/` : null,
      supersession_source: hotspot.supersession_source_document || null,
      url: `${isDe ? '/de/ersatzteil/' : '/onderdeelnummer/'}${hotspot.part_number}/`
    };
  }
  const safeJson = JSON.stringify(partsJson).replace(/</g, '\\u003c');

  const connectorLines = hotspots.map((hotspot, idx) => {
    if (idx === 0 || idx % 8 === 0) return '';
    const prev = hotspots[idx - 1];
    return `<line x1="${prev.cx}" y1="${prev.cy}" x2="${hotspot.cx}" y2="${hotspot.cy}" stroke="#374151" stroke-width="1.5" stroke-dasharray="4 4" />`;
  }).join('');

  const schematicNodes = hotspots.map((hotspot) => {
    const label = displayNameFor(hotspot, locale);
    const displayNo = hotspot.part_number_display || PartNormalizer.formatPartNumber(hotspot.part_number) || hotspot.part_number;
    const shortLabel = String(label || '').length > 18 ? `${String(label).slice(0, 17).trimEnd()}…` : String(label || '');
    return `<a href="#diagram-part-${escapeHtml(hotspot.part_number)}"
        class="diagram-position-node"
        data-diagram-position-node="true"
        data-part-number="${escapeHtml(hotspot.part_number)}"
        data-diagram-position="${escapeHtml(hotspot.diagram_position)}"
        aria-label="${escapeHtml(copy.positionLabel)} ${escapeHtml(hotspot.diagram_position)}: STIHL ${escapeHtml(label)} (${escapeHtml(displayNo)})">
        <title>${escapeHtml(copy.positionLabel)} ${escapeHtml(hotspot.diagram_position)}: ${escapeHtml(label)} (${escapeHtml(displayNo)})</title>
        <circle cx="${hotspot.cx}" cy="${hotspot.cy}" r="${hotspot.hit_radius}" fill="transparent" />
        <circle class="diagram-node-dot" cx="${hotspot.cx}" cy="${hotspot.cy}" r="17" fill="#111827" stroke="#f97316" stroke-width="2.5" />
        <text x="${hotspot.cx}" y="${hotspot.cy + 4}" text-anchor="middle" fill="#ffffff" font-family="monospace" font-size="11" font-weight="bold" pointer-events="none">${escapeHtml(hotspot.diagram_position)}</text>
        <text x="${hotspot.cx}" y="${hotspot.cy + 34}" text-anchor="middle" fill="#9ca3af" font-family="sans-serif" font-size="9" pointer-events="none" data-diagram-node-label="true">${escapeHtml(shortLabel)}</text>
      </a>`;
  }).join('');

  // UX-3: licensed technical drawing (only when the rights register explicitly
  // allows publication and every hotspot matches a verified catalog position).
  const licensedHotspotByKey = new Map();
  if (licensedDrawing) {
    for (const hotspot of Array.isArray(licensedDrawing.hotspots) ? licensedDrawing.hotspots : []) {
      licensedHotspotByKey.set(`${hotspot.position}:${hotspot.part_number}`, hotspot);
    }
  }
  const licensedNodes = licensedDrawing
    ? hotspots.map((hotspot) => {
      const registered = licensedHotspotByKey.get(`${hotspot.diagram_position}:${hotspot.part_number}`);
      if (!registered) return '';
      const label = displayNameFor(hotspot, locale);
      const displayNo = hotspot.part_number_display || PartNormalizer.formatPartNumber(hotspot.part_number) || hotspot.part_number;
      return `<a href="#diagram-part-${escapeHtml(hotspot.part_number)}"
          class="diagram-position-node absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
          style="left:${registered.x_pct}%;top:${registered.y_pct}%;"
          data-diagram-position-node="true"
          data-part-number="${escapeHtml(hotspot.part_number)}"
          data-diagram-position="${escapeHtml(hotspot.diagram_position)}"
          aria-label="${escapeHtml(copy.positionLabel)} ${escapeHtml(hotspot.diagram_position)}: STIHL ${escapeHtml(label)} (${escapeHtml(displayNo)})">
          <title>${escapeHtml(copy.positionLabel)} ${escapeHtml(hotspot.diagram_position)}: ${escapeHtml(label)} (${escapeHtml(displayNo)})</title>
          <span class="diagram-node-dot inline-flex h-8 min-w-8 items-center justify-center rounded-full bg-gray-950 border-2 border-orange-500 px-1 font-mono text-xs font-bold text-white shadow-lg">${escapeHtml(hotspot.diagram_position)}</span>
        </a>`;
    }).join('')
    : '';
  const licensedHotspotCount = licensedDrawing
    ? hotspots.filter((hotspot) => licensedHotspotByKey.has(`${hotspot.diagram_position}:${hotspot.part_number}`)).length
    : 0;
  const drawingWidth = licensedDrawing ? licensedDrawing.width : svgWidth;
  const stageInnerHtml = licensedDrawing
    ? `<div class="relative select-none" data-diagram-licensed-drawing="true"${licensedDrawing.preview_only ? ' data-diagram-archive-preview="true"' : ''} style="width:${licensedDrawing.width}px;height:${licensedDrawing.height}px;">
        <img src="${escapeHtml(licensedDrawing.asset_url)}" alt="${escapeHtml(licensedDrawing.alt || copy.title(modelName))}" width="${licensedDrawing.width}" height="${licensedDrawing.height}" class="block w-full h-full select-none" loading="lazy" decoding="async" draggable="false" data-diagram-licensed-image="true"${licensedDrawing.preview_only ? ' data-diagram-archive-preview-image="true"' : ''} />
        ${licensedNodes}
        ${licensedHotspotCount === 0 ? `<p class="absolute inset-x-4 bottom-4 rounded-lg bg-gray-950/90 border border-amber-500/40 p-2 text-2xs text-amber-100">${escapeHtml(copy.licensedEmpty)}</p>` : ''}
      </div>`
    : `<svg viewBox="0 0 ${svgWidth} ${svgHeight}" width="${svgWidth}" height="${svgHeight}" role="img" aria-label="${escapeHtml(copy.title(modelName))} — ${escapeHtml(sectionLabel)}" class="block select-none">
        <rect x="6" y="6" width="${svgWidth - 12}" height="${svgHeight - 12}" rx="12" fill="#030712" stroke="#1f2937" stroke-width="1.5" />
        <text x="22" y="32" fill="#9ca3af" font-family="monospace" font-size="12">STIHL ${escapeHtml(modelName)} • ${escapeHtml(sectionLabel)}</text>
        ${connectorLines}
        ${schematicNodes}
      </svg>`;

  const sectionButtons = eligibleSections.map((entry) => {
    const idx = sections.indexOf(entry);
    const isCurrent = idx === sectionIndex;
    const label = sectionLabelFor(entry, locale, idx);
    const posCount = (entry.parts || []).filter((p) => PartNormalizer.isMeaningfulDiagramPosition(p?.diagram_position)).length;
    return `<a href="${escapeHtml(selectorParams(idx))}" data-diagram-section-link="${idx}" class="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-1.5 rounded-xl text-2xs font-semibold border transition ${isCurrent ? 'bg-orange-600 text-white border-orange-500' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-orange-500/60'}"${isCurrent ? ' aria-current="true"' : ''}>
      <span>${escapeHtml(label)}</span>
      <span class="font-mono opacity-70">${posCount}</span>
    </a>`;
  }).join('');

  const variantNavHtml = Array.isArray(variantOptions) && variantOptions.length > 1
    ? `<nav aria-label="${escapeHtml(copy.selectVariant)}" class="space-y-1.5" data-diagram-variant-nav="true">
        <span class="text-2xs font-mono uppercase tracking-wider text-gray-400 block">${escapeHtml(copy.selectVariant)}</span>
        <div class="flex flex-wrap gap-1.5">
          ${variantOptions.map((option) => `<a href="${escapeHtml(option.url)}" data-diagram-variant-link="${escapeHtml(option.key || 'base')}" class="inline-flex min-h-[44px] items-center px-3 py-1.5 rounded-xl text-2xs font-semibold border transition ${option.current ? 'bg-orange-600 text-white border-orange-500' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-orange-500/60'}"${option.current ? ' aria-current="true"' : ''}>${escapeHtml(option.label || copy.baseVariant)}</a>`).join('')}
        </div>
      </nav>`
    : '';

  const partListHtml = hotspots.length > 0
    ? `<div class="border-t border-gray-800 pt-3 space-y-1.5" data-diagram-part-list="true">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <span class="text-2xs font-mono uppercase tracking-wider text-gray-400">${escapeHtml(copy.partListTitle(hotspots.length))}</span>
          <span class="text-3xs text-gray-500">${escapeHtml(copy.partListHint)}</span>
        </div>
        <ol class="max-h-56 overflow-y-auto pr-1 space-y-1">
          ${hotspots.map((hotspot) => {
            const label = displayNameFor(hotspot, locale);
            const displayNo = hotspot.part_number_display || PartNormalizer.formatPartNumber(hotspot.part_number) || hotspot.part_number;
            return `<li><a href="#diagram-part-${escapeHtml(hotspot.part_number)}" data-diagram-list-item="true" data-part-number="${escapeHtml(hotspot.part_number)}" data-diagram-position="${escapeHtml(hotspot.diagram_position)}" class="flex items-center gap-2 min-h-[44px] px-2 py-1 rounded-lg border border-gray-800 hover:border-orange-500/60 hover:bg-gray-900 text-2xs leading-tight">
              <span class="font-mono font-bold text-orange-400 w-7 shrink-0 text-center">${escapeHtml(hotspot.diagram_position)}</span>
              <span class="font-mono text-gray-300 shrink-0">${escapeHtml(displayNo)}</span>
              <span class="text-gray-400 truncate">${escapeHtml(label)}</span>
            </a></li>`;
          }).join('')}
        </ol>
      </div>`
    : '';

  const sourceBlockHtml = renderSourceRefsBlock({ copy, sourceRefs, primarySourceRef, licensedDrawing });

  return `
<section id="diagram-viewer" class="interactive-diagram-viewer bg-gray-900 border border-gray-800 rounded-2xl p-4 sm:p-5 space-y-4" data-diagram-viewer="true" data-diagram-model-slug="${escapeHtml(modelSlug)}" data-diagram-section="${escapeHtml(sectionLabel)}" data-diagram-locale="${escapeHtml(locale)}"${licensedDrawing ? ' data-diagram-has-licensed-drawing="true"' : ''}${licensedDrawing?.preview_only ? ' data-diagram-archive-preview-root="true"' : ''}>
  <style data-diagram-viewer-style="true">
    #diagram-viewer:fullscreen { width: 100vw; height: 100vh; border-radius: 0; overflow: auto; padding: 1rem; background: #111827; }
    #diagram-viewer:fullscreen [data-diagram-stage] { height: calc(100vh - 220px) !important; }
    #diagram-viewer.diagram-fullscreen { position: fixed; inset: 0; z-index: 100; width: 100vw; height: 100vh; border-radius: 0; overflow: auto; padding: 1rem; background: #111827; }
    #diagram-viewer.diagram-fullscreen [data-diagram-stage] { height: calc(100vh - 220px) !important; }
    @media (min-width: 1024px) { #diagram-viewer .diagram-main-col { grid-column: span 2 / span 2; } }
    #diagram-viewer [data-diagram-canvas] { transform-origin: top left; }
    #diagram-viewer [data-diagram-licensed-drawing] [data-diagram-position-node] { transform: translate(-50%, -50%); }
    .diagram-node-active .diagram-node-dot { background: #f97316 !important; border-color: #ffffff !important; color: #ffffff !important; }
    .diagram-list-selected { border-color: #f97316 !important; background: rgba(249, 115, 22, 0.12) !important; }
  </style>
  <header class="space-y-1.5 border-b border-gray-800 pb-3">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-2xs font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-orange-500/10 text-orange-400 border border-orange-500/30">${escapeHtml(licensedDrawing ? (licensedDrawing.preview_only ? copy.archivePreviewBadge : copy.licensedBadge) : copy.badge)}</span>
      <span class="text-2xs font-mono text-gray-400">${escapeHtml(copy.positions(hotspots.length))}${unpositioned.length ? ` • ${escapeHtml(copy.unpositioned(unpositioned.length))}` : ''}</span>
    </div>
    <h2 class="text-base sm:text-lg font-bold text-white">${escapeHtml(copy.title(modelName))}</h2>
    <p class="text-2xs text-gray-400 leading-relaxed">${licensedDrawing ? escapeHtml(licensedDrawing.preview_only ? copy.archivePreviewNote : copy.licensedNote(licensedDrawing.attribution || licensedDrawing.licence || '')) : escapeHtml(copy.note)} ${escapeHtml(copy.variantNote)}</p>
  </header>

  ${variantNavHtml}

  <nav aria-label="${escapeHtml(copy.selectGroup)}" class="space-y-1.5" data-diagram-section-nav="true">
    <span class="text-2xs font-mono uppercase tracking-wider text-gray-400 block">${escapeHtml(copy.selectGroup)} · ${escapeHtml(copy.allGroups)}</span>
    <div class="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">${sectionButtons}</div>
  </nav>

  <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
    <div class="diagram-main-col lg:col-span-2 space-y-2">
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="${escapeHtml(copy.selectGroup)}">
        <button type="button" data-diagram-zoom="in" class="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-gray-950 border border-gray-700 text-gray-200 font-bold hover:border-orange-500" aria-label="${escapeHtml(copy.zoomIn)}">＋</button>
        <button type="button" data-diagram-zoom="out" class="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-gray-950 border border-gray-700 text-gray-200 font-bold hover:border-orange-500" aria-label="${escapeHtml(copy.zoomOut)}">－</button>
        <button type="button" data-diagram-zoom="reset" class="min-h-[44px] px-3 rounded-xl bg-gray-950 border border-gray-700 text-gray-300 text-2xs font-semibold hover:border-orange-500">${escapeHtml(copy.zoomReset)}</button>
        <button type="button" data-diagram-fullscreen="true" class="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-gray-950 border border-gray-700 text-gray-200 text-2xs font-semibold hover:border-orange-500" aria-label="${escapeHtml(copy.fullscreen)}" aria-pressed="false">⛶ <span data-diagram-fullscreen-label="true">${escapeHtml(copy.fullscreen)}</span></button>
      </div>
      ${sourceBlockHtml}
      <div class="relative w-full overflow-hidden bg-gray-950 border border-gray-800 rounded-xl" data-diagram-stage="true" style="height:min(60vh, 460px); touch-action:none; cursor:grab;">
        <div class="absolute left-0 top-0 origin-top-left" data-diagram-canvas="true" style="transform: translate(0px, 0px) scale(1); width:${drawingWidth}px;">
          ${stageInnerHtml}
        </div>
      </div>
    </div>

    <aside class="bg-gray-950/80 border border-gray-800 rounded-xl p-4 space-y-3" data-diagram-selected-panel="true" aria-live="polite">
      <div data-diagram-panel-hint="true" class="space-y-1.5">
        <h3 class="text-sm font-bold text-white">${escapeHtml(copy.hintTitle)}</h3>
        <p class="text-2xs text-gray-400 leading-relaxed">${escapeHtml(copy.hintBody)}</p>
      </div>
      <div data-diagram-panel-content="true" class="hidden space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-2xs font-mono uppercase tracking-wider text-orange-400">${escapeHtml(copy.selectedTitle)}</span>
          <span class="text-2xs font-mono font-bold text-white bg-orange-500/15 border border-orange-500/30 rounded px-2 py-0.5">${escapeHtml(copy.positionLabel)} <span data-diagram-panel-position="true"></span></span>
        </div>
        <div class="space-y-0.5">
          <a href="#" data-diagram-panel-detail="true" class="font-mono text-sm font-bold text-orange-400 hover:underline" data-diagram-panel-number="true"></a>
          <p class="text-sm font-semibold text-white" data-diagram-panel-name="true"></p>
          <p class="text-2xs text-gray-400 hidden" data-diagram-panel-name-alt="true"></p>
        </div>
        <dl class="text-2xs text-gray-300 space-y-1 border-t border-gray-800 pt-2">
          <div class="flex flex-wrap gap-x-2">
            <dt class="text-gray-400">${escapeHtml(copy.compatLabel)}:</dt>
            <dd data-diagram-panel-compat="true" class="font-semibold text-gray-200"></dd>
          </div>
          <div class="hidden flex-wrap gap-x-2" data-diagram-panel-replacement-row="true">
            <dt class="text-gray-400">${escapeHtml(copy.replacementLabel)}:</dt>
            <dd><a href="#" data-diagram-panel-replacement="true" class="font-mono font-bold text-amber-300 hover:underline"></a></dd>
          </div>
        </dl>
        <div class="space-y-1.5">
          <span class="text-2xs font-mono uppercase tracking-wider text-gray-400 block">${escapeHtml(copy.buyTitle)}</span>
          <div data-diagram-panel-buy="true" class="space-y-1.5"></div>
          <p data-diagram-panel-nobuy="true" class="hidden text-2xs text-gray-400">${escapeHtml(copy.noBuy)}</p>
        </div>
        <div class="pt-1 flex flex-col gap-2">
          <a href="#" data-diagram-panel-detail-link="true" class="inline-flex min-h-[44px] items-center justify-center px-3 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold text-center">${escapeHtml(copy.detailLink)}</a>
          <a href="#" data-diagram-panel-row-link="true" class="inline-flex min-h-[44px] items-center justify-center px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-gray-300 text-2xs font-semibold">${escapeHtml(copy.scrollTable)}</a>
        </div>
      </div>
      ${partListHtml}
    </aside>
  </div>

  <noscript>
    <div class="p-3 rounded-xl bg-gray-950 border border-gray-800 text-2xs text-gray-300">${escapeHtml(copy.noscript)}</div>
  </noscript>

  <script type="application/json" data-diagram-parts-json="true">${safeJson}</script>
  <script data-diagram-viewer-script="true">
    (function() {
      var root = document.querySelector('[data-diagram-viewer]');
      if (!root) return;
      var modelSlug = root.getAttribute('data-diagram-model-slug') || '';
      var section = root.getAttribute('data-diagram-section') || '';
      var partsData = {};
      try {
        var jsonEl = root.querySelector('[data-diagram-parts-json]');
        if (jsonEl) partsData = JSON.parse(jsonEl.textContent || '{}');
      } catch (e) { partsData = {}; }
      // SiteAnalytics is loaded with defer, so early events (for example the
      // IntersectionObserver open event) are queued until trackStihlEvent exists.
      var pendingEvents = [];
      var flushTimer = null;
      function flushPending() {
        if (typeof window.trackStihlEvent !== 'function') return false;
        var queue = pendingEvents.splice(0);
        queue.forEach(function(item) {
          try { window.trackStihlEvent(item.name, item.payload); } catch (e) {}
        });
        return true;
      }
      function scheduleFlush() {
        if (flushTimer) return;
        flushTimer = setInterval(function() {
          if (flushPending()) { clearInterval(flushTimer); flushTimer = null; }
        }, 100);
        setTimeout(function() { if (flushTimer) { clearInterval(flushTimer); flushTimer = null; } }, 8000);
      }
      function track(name, extra) {
        var payload = Object.assign({ model_slug: modelSlug, section_context: section, page_path: window.location.pathname }, extra || {});
        if (typeof window.trackStihlEvent === 'function') {
          try { window.trackStihlEvent(name, payload); } catch (e) {}
        } else {
          pendingEvents.push({ name: name, payload: payload });
          scheduleFlush();
        }
      }
      window.addEventListener('load', function() { flushPending(); }, { once: true });
      var opened = false;
      function markOpen() {
        if (opened) return;
        opened = true;
        track('parts_diagram_open', {});
      }
      if (typeof IntersectionObserver === 'function') {
        try {
          var io = new IntersectionObserver(function(entries) {
            entries.forEach(function(entry) { if (entry.isIntersecting) { markOpen(); io.disconnect(); } });
          }, { threshold: 0.25 });
          io.observe(root);
        } catch (e) { markOpen(); }
      } else {
        markOpen();
      }

      var stage = root.querySelector('[data-diagram-stage]');
      var canvas = root.querySelector('[data-diagram-canvas]');
      var licensedContent = canvas ? canvas.querySelector('[data-diagram-licensed-drawing]') : null;
      var scale = 1, tx = 0, ty = 0, fitScale = 1;
      function applyTransform() {
        if (canvas) canvas.style.transform = 'translate(' + tx + 'px, ' + ty + 'px) scale(' + scale + ')';
      }
      function clampScale(value) { return Math.max(0.05, Math.min(3, value)); }
      // Archived/licensed raster drawings can be wider than the stage. Start with
      // a fitted, centred view so the complete drawing is visible and readable;
      // zoom, pan and fullscreen remain unchanged.
      function fitDrawing() {
        if (!licensedContent || !stage || !canvas) {
          scale = 1; tx = 0; ty = 0; applyTransform();
          return;
        }
        var cw = licensedContent.offsetWidth || 1;
        var ch = licensedContent.offsetHeight || 1;
        var sw = stage.clientWidth || cw;
        var sh = stage.clientHeight || ch;
        var next = clampScale(Math.min(sw / cw, sh / ch, 1));
        fitScale = next;
        scale = next;
        tx = Math.max(0, Math.round((sw - cw * scale) / 2));
        ty = Math.max(0, Math.round((sh - ch * scale) / 2));
        applyTransform();
      }
      function zoomBy(factor, originX, originY) {
        var next = clampScale(scale * factor);
        var sx = originX != null ? originX : ((stage ? stage.clientWidth : 0) / 2);
        var sy = originY != null ? originY : ((stage ? stage.clientHeight : 0) / 2);
        tx = sx - ((sx - tx) / scale) * next;
        ty = sy - ((sy - ty) / scale) * next;
        scale = next;
        applyTransform();
      }
      root.querySelectorAll('[data-diagram-zoom]').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var mode = btn.getAttribute('data-diagram-zoom');
          if (mode === 'in') zoomBy(1.25);
          else if (mode === 'out') zoomBy(0.8);
          else if (licensedContent) fitDrawing();
          else { scale = 1; tx = 0; ty = 0; applyTransform(); }
        });
      });
      fitDrawing();
      var resizeFitTimer = null;
      window.addEventListener('resize', function() {
        if (!licensedContent) return;
        if (resizeFitTimer) clearTimeout(resizeFitTimer);
        resizeFitTimer = setTimeout(fitDrawing, 120);
      });

      // UX-3: fullscreen with native Fullscreen API and a CSS fallback.
      var fullscreenBtn = root.querySelector('[data-diagram-fullscreen]');
      var fullscreenLabel = root.querySelector('[data-diagram-fullscreen-label]');
      var fullscreenTextDefault = fullscreenLabel ? fullscreenLabel.textContent : '';
      function isFullscreen() {
        return document.fullscreenElement === root || root.classList.contains('diagram-fullscreen');
      }
      function updateFullscreenUi() {
        var active = isFullscreen();
        if (fullscreenBtn) fullscreenBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        if (fullscreenLabel && fullscreenBtn) {
          fullscreenLabel.textContent = active ? (fullscreenBtn.getAttribute('data-fullscreen-exit-label') || fullscreenTextDefault) : fullscreenTextDefault;
        }
        if (licensedContent) setTimeout(fitDrawing, 80);
      }
      function toggleFullscreen() {
        if (document.fullscreenElement) {
          if (document.exitFullscreen) { try { document.exitFullscreen(); } catch (e) {} }
          return;
        }
        if (root.classList.contains('diagram-fullscreen')) {
          root.classList.remove('diagram-fullscreen');
          updateFullscreenUi();
          return;
        }
        function enableCssFullscreen() {
          root.classList.add('diagram-fullscreen');
          updateFullscreenUi();
        }
        if (typeof root.requestFullscreen === 'function') {
          try {
            var request = root.requestFullscreen();
            if (request && typeof request.catch === 'function') request.catch(enableCssFullscreen);
            else if (!isFullscreen()) enableCssFullscreen();
          } catch (e) {
            enableCssFullscreen();
          }
        } else {
          enableCssFullscreen();
        }
      }
      if (fullscreenBtn) fullscreenBtn.addEventListener('click', toggleFullscreen);
      document.addEventListener('fullscreenchange', updateFullscreenUi);
      document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && root.classList.contains('diagram-fullscreen')) {
          root.classList.remove('diagram-fullscreen');
          updateFullscreenUi();
        }
      });

      // Pointer pan and two-finger pinch zoom on the diagram canvas only.
      var pointers = {};
      var moveStart = null;
      function pointerList() { return Object.keys(pointers).map(function(k) { return pointers[k]; }); }
      function distance(a, b) { return Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2)); }
      if (stage) {
        stage.addEventListener('pointerdown', function(e) {
          // UX-1: a tap/click on a position node must select the part, not start a pan.
          // Pointer capture on the stage would otherwise swallow the node click.
          if (e.target && e.target.closest && e.target.closest('[data-diagram-position-node]')) return;
          pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
          try { stage.setPointerCapture(e.pointerId); } catch (err) {}
          var list = pointerList();
          if (list.length === 1) {
            moveStart = { x: e.clientX - tx, y: e.clientY - ty };
          } else if (list.length === 2) {
            moveStart = { pinchDistance: distance(list[0], list[1]), pinchScale: scale };
          }
          stage.style.cursor = 'grabbing';
        });
        stage.addEventListener('pointermove', function(e) {
          if (!pointers[e.pointerId]) return;
          pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
          var list = pointerList();
          if (list.length === 1 && moveStart && moveStart.x != null) {
            tx = e.clientX - moveStart.x;
            ty = e.clientY - moveStart.y;
            applyTransform();
          } else if (list.length === 2 && moveStart && moveStart.pinchDistance) {
            var ratio = distance(list[0], list[1]) / moveStart.pinchDistance;
            scale = clampScale(moveStart.pinchScale * ratio);
            applyTransform();
          }
        });
        function endPointer(e) {
          delete pointers[e.pointerId];
          if (pointerList().length < 2) moveStart = pointerList().length === 1 ? { x: e.clientX - tx, y: e.clientY - ty } : null;
          if (pointerList().length === 0) stage.style.cursor = 'grab';
        }
        stage.addEventListener('pointerup', endPointer);
        stage.addEventListener('pointercancel', endPointer);
        stage.addEventListener('pointerleave', function(e) { if (pointers[e.pointerId]) endPointer(e); });
      }

      var panelHint = root.querySelector('[data-diagram-panel-hint]');
      var panelContent = root.querySelector('[data-diagram-panel-content]');
      var panelPosition = root.querySelector('[data-diagram-panel-position]');
      var panelNumber = root.querySelector('[data-diagram-panel-number]');
      var panelName = root.querySelector('[data-diagram-panel-name]');
      var panelNameAlt = root.querySelector('[data-diagram-panel-name-alt]');
      var panelCompat = root.querySelector('[data-diagram-panel-compat]');
      var panelReplacementRow = root.querySelector('[data-diagram-panel-replacement-row]');
      var panelReplacement = root.querySelector('[data-diagram-panel-replacement]');
      var panelBuy = root.querySelector('[data-diagram-panel-buy]');
      var panelNoBuy = root.querySelector('[data-diagram-panel-nobuy]');
      var panelDetail = root.querySelector('[data-diagram-panel-detail]');
      var panelDetailLink = root.querySelector('[data-diagram-panel-detail-link]');
      var panelRowLink = root.querySelector('[data-diagram-panel-row-link]');

      function clearHighlights() {
        root.querySelectorAll('[data-diagram-position-node]').forEach(function(node) {
          node.classList.remove('diagram-node-active');
          var dot = node.querySelector('.diagram-node-dot');
          if (dot && dot.tagName && dot.tagName.toLowerCase() === 'circle') { dot.setAttribute('fill', '#111827'); dot.setAttribute('stroke', '#f97316'); }
        });
        root.querySelectorAll('[data-diagram-list-item]').forEach(function(item) {
          item.classList.remove('diagram-list-selected');
        });
        document.querySelectorAll('[data-diagram-part-row].diagram-row-selected').forEach(function(row) {
          row.classList.remove('diagram-row-selected', 'ring-1', 'ring-orange-500', 'bg-orange-500/10');
        });
      }

      function selectPart(partNumber, position, scrollIntoView) {
        var info = partsData[partNumber];
        if (!info) return;
        clearHighlights();
        var node = root.querySelector('[data-diagram-position-node][data-part-number="' + partNumber + '"]');
        if (node) {
          node.classList.add('diagram-node-active');
          var dot = node.querySelector('.diagram-node-dot');
          if (dot && dot.tagName && dot.tagName.toLowerCase() === 'circle') { dot.setAttribute('fill', '#f97316'); dot.setAttribute('stroke', '#ffffff'); }
        }
        var listItem = root.querySelector('[data-diagram-list-item][data-part-number="' + partNumber + '"]');
        if (listItem) listItem.classList.add('diagram-list-selected');
        var row = document.querySelector('[data-diagram-part-row][data-part-number="' + partNumber + '"]');
        if (row) {
          row.classList.add('diagram-row-selected', 'ring-1', 'ring-orange-500', 'bg-orange-500/10');
          var details = row.closest('details');
          if (details) details.open = true;
        }
        if (panelHint) panelHint.classList.add('hidden');
        if (panelContent) panelContent.classList.remove('hidden');
        if (panelPosition) panelPosition.textContent = info.position || position || '';
        if (panelNumber) panelNumber.textContent = info.part_number_display || info.part_number;
        if (panelName) panelName.textContent = info.name || '';
        if (panelNameAlt) {
          if (info.name_alt) { panelNameAlt.textContent = info.name_alt; panelNameAlt.classList.remove('hidden'); }
          else { panelNameAlt.textContent = ''; panelNameAlt.classList.add('hidden'); }
        }
        if (panelCompat) panelCompat.textContent = info.compat || '';
        if (panelReplacementRow && panelReplacement) {
          if (info.replacement && info.replacement_url) {
            panelReplacement.href = info.replacement_url;
            panelReplacement.textContent = info.replacement;
            panelReplacementRow.classList.remove('hidden');
            panelReplacementRow.classList.add('flex');
          } else {
            panelReplacementRow.classList.add('hidden');
            panelReplacementRow.classList.remove('flex');
            panelReplacement.textContent = '';
          }
        }
        if (panelDetail) { panelDetail.href = info.url; panelDetail.textContent = info.part_number_display || info.part_number; }
        if (panelDetailLink) panelDetailLink.href = info.url;
        if (panelRowLink) panelRowLink.href = '#diagram-part-' + partNumber;
        if (panelBuy) {
          panelBuy.innerHTML = '';
          var buySource = row ? row.querySelector('[data-diagram-part-buy]') : null;
          if (buySource && buySource.innerHTML.trim()) {
            panelBuy.innerHTML = buySource.innerHTML;
            if (panelNoBuy) panelNoBuy.classList.add('hidden');
          } else {
            if (panelNoBuy) panelNoBuy.classList.remove('hidden');
          }
        }
        if (scrollIntoView && row && typeof row.scrollIntoView === 'function') {
          try { row.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
        }
        track('parts_diagram_position_click', { part_number: partNumber, diagram_position: String(info.position || position || '') });
      }

      root.addEventListener('click', function(e) {
        var node = e.target && e.target.closest ? e.target.closest('[data-diagram-position-node]') : null;
        if (node) {
          e.preventDefault();
          selectPart(node.getAttribute('data-part-number'), node.getAttribute('data-diagram-position'), false);
          return;
        }
        var listItem = e.target && e.target.closest ? e.target.closest('[data-diagram-list-item]') : null;
        if (listItem) {
          e.preventDefault();
          selectPart(listItem.getAttribute('data-part-number'), listItem.getAttribute('data-diagram-position'), false);
        }
      });

      // Selecting a part row directly also highlights its drawing position.
      document.querySelectorAll('[data-diagram-part-row][data-diagram-position]').forEach(function(row) {
        row.addEventListener('click', function(e) {
          if (e.target && e.target.closest && e.target.closest('a,button')) return;
          var pn = row.getAttribute('data-part-number');
          if (pn && partsData[pn]) selectPart(pn, row.getAttribute('data-diagram-position'), false);
        });
      });
    })();
  </script>
</section>`.trim();
}
