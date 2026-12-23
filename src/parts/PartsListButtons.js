/**
 * src/parts/PartsListButtons.js
 * Server-side HTML helper for the Phase 137 "save part" and "watch part"
 * buttons. It only renders the controls; the shared browser module
 * /src/parts/PartsListPageControls.js handles local storage and consent-gated
 * telemetry.
 */

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export const PARTS_CONTROLS_SCRIPT_HTML = '<script type="module" src="/src/parts/PartsListPageControls.js"></script>';

function normalizeCompatibleModels(compatibleModels = []) {
  const out = [];
  const seen = new Set();
  for (const entry of (Array.isArray(compatibleModels) ? compatibleModels : [])) {
    let slug = null;
    let name = null;
    if (typeof entry === 'string') {
      name = entry.trim();
    } else if (entry && typeof entry === 'object') {
      name = String(entry.model_name || entry.name || entry.model || '').trim() || null;
      const rawSlug = entry.model_slug || entry.slug || (
        entry.model_id ? String(entry.model_id).replace(/_/g, '-').toLowerCase() : null
      );
      if (rawSlug && /^[a-z0-9][a-z0-9._-]*$/i.test(String(rawSlug))) slug = String(rawSlug).toLowerCase();
    }
    if (!name && !slug) continue;
    if (!slug && name) slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, name: name || slug });
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * Renders the save (always) and watch (only when no verified offer exists)
 * buttons. Existing buy buttons stay untouched; these render below them.
 */
export function renderPartsListButtonsHtml({
  partNumber,
  partName = '',
  modelSlug = null,
  modelName = null,
  fitmentProven = false,
  locale = 'nl-NL',
  hasVerifiedOffer = false,
  allowModelSelect = false,
  compatibleModels = [],
  compact = false
} = {}) {
  const pn = String(partNumber || '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(pn)) return '';
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  const models = allowModelSelect && !modelSlug && !modelName ? normalizeCompatibleModels(compatibleModels) : [];
  const selectId = models.length > 0 ? `psl-model-select-${pn}` : null;
  const textSave = isGerman ? 'Teil merken' : 'Onderdeel bewaren';
  const textWatch = isGerman ? 'Teil beobachten' : 'Onderdeel volgen';
  const ariaSave = isGerman ? 'Dieses Teil lokal in Meine Maschinengarage speichern' : 'Dit onderdeel lokaal bewaren in Mijn Machinegarage';
  const ariaWatch = isGerman ? 'Dieses Teil lokal beobachten' : 'Dit onderdeel lokaal volgen';
  const common = [
    `data-part-number="${escapeAttr(pn)}"`,
    `data-part-name="${escapeAttr(partName)}"`,
    `data-model-slug="${escapeAttr(modelSlug || '')}"`,
    `data-model-name="${escapeAttr(modelName || '')}"`,
    `data-fitment-proven="${fitmentProven ? 'true' : 'false'}"`,
    selectId ? `data-psl-use-model-select="${escapeAttr(selectId)}"` : ''
  ].filter(Boolean).join(' ');
  const sizeClass = compact ? 'px-2.5 py-1.5 min-h-[44px] text-2xs' : 'px-3 py-2 min-h-[44px] text-xs';
  const selectHtml = selectId ? `
    <label class="block w-full sm:w-auto">
      <span class="sr-only">${isGerman ? 'Maschine auswählen' : 'Machine kiezen'}</span>
      <select id="${escapeAttr(selectId)}" data-psl-model-select="${escapeAttr(selectId)}" class="w-full sm:w-auto bg-gray-950 border border-gray-700 rounded-lg px-2 py-1.5 text-2xs text-gray-200">
        <option value="">${isGerman ? 'Keine Maschine ausgewählt (nicht als kompatibel markiert)' : 'Geen machine gekozen (niet als compatibel gemarkeerd)'}</option>
        ${models.map((m) => `<option value="${escapeAttr(m.slug)}" data-model-name="${escapeAttr(m.name)}" data-fitment-proven="true">STIHL ${escapeAttr(m.name)}</option>`).join('')}
      </select>
    </label>` : '';
  return `
    <div class="flex flex-wrap items-center gap-1.5 mt-1.5" data-psl-controls="true" data-psl-part="${escapeAttr(pn)}">
      ${selectHtml}
      <button type="button" ${common} data-psl-save="true" aria-label="${escapeAttr(ariaSave)}" class="${sizeClass} rounded-lg border border-orange-500/40 bg-orange-500/10 hover:bg-orange-500/20 text-orange-200 font-bold cursor-pointer whitespace-nowrap">${escapeAttr(textSave)}</button>
      ${hasVerifiedOffer ? '' : `<button type="button" ${common} data-psl-watch="true" aria-label="${escapeAttr(ariaWatch)}" class="${sizeClass} rounded-lg border border-gray-700 bg-gray-950 hover:border-orange-500/50 text-gray-200 font-bold cursor-pointer whitespace-nowrap">${escapeAttr(textWatch)}</button>`}
    </div>`;
}
