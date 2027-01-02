/**
 * UX-3C — Local-only archive preview gallery.
 *
 * Rendered only by the env-gated /intern/ux3b-archief/ route when
 * UX3B_LOCAL_ARCHIVE_PREVIEW=1 and NODE_ENV !== production. It lists the 38
 * real exploded views, the reviewed technical detail drawings and an overview
 * of all 60 models with prepared images. Links open the existing interactive
 * viewer on the existing model parts page with ?archief=<id>.
 */

import { getSafeCategorySlug } from '../publicationRules.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function modelSlugFor(model) {
  return String(model?.slug || String(model?.id || '').replace(/_/g, '-')).toLowerCase();
}

function modelPathFor(model) {
  const category = getSafeCategorySlug(model);
  const slug = modelSlugFor(model);
  return category ? `/${category}/${slug}/onderdelen/` : `/onderdelen/?model=${encodeURIComponent(slug)}`;
}

export function renderArchivePreviewGalleryHtml({ database = {}, candidates = {}, visualValidation = {} } = {}) {
  const modelsByName = new Map();
  for (const model of database.models || []) {
    modelsByName.set(String(model.id), model);
    modelsByName.set(String(model.model_name || '').toLowerCase(), model);
  }
  const modelFor = (entry) => modelsByName.get(String(entry.model_id))
    || modelsByName.get(String(entry.model_name || '').toLowerCase())
    || { id: entry.model_id, model_name: entry.model_name, slug: entry.model_slug };
  const linkForDrawing = (drawing, modelEntry = null) => {
    if (modelEntry) {
      return `${modelPathFor(modelEntry)}?archief=${encodeURIComponent(drawing.drawing_id)}#diagram-viewer`;
    }
    const first = drawing.models?.[0];
    if (!first) return '#';
    const model = modelsByName.get(String(first.model_id)) || modelsByName.get(String(first.model_name || '').toLowerCase());
    if (!model) return '#';
    return `${modelPathFor(model)}?archief=${encodeURIComponent(drawing.drawing_id)}#diagram-viewer`;
  };
  const drawings = Array.isArray(candidates.drawings) ? candidates.drawings : [];
  const exploded = drawings.filter((d) => d.classification === 'EXPLODED_VIEW');
  const technical = drawings.filter((d) => d.classification === 'TECHNICAL_DETAIL_DRAWING');
  const validationByName = new Map((visualValidation.models || []).map((m) => [m.model_id, m]));
  const integratedTechnical = new Set(visualValidation.integrated_technical_drawing_ids || []);
  const reviewByName = new Map((visualValidation.drawings || []).map((d) => [d.drawing_id, d]));
  const summary = visualValidation.summary || {};
  const excluded = technical.filter((d) => !integratedTechnical.has(d.drawing_id));

  const explodedByModel = new Map();
  for (const drawing of exploded) {
    for (const model of drawing.models || []) {
      if (!explodedByModel.has(model.model_id)) explodedByModel.set(model.model_id, []);
      explodedByModel.get(model.model_id).push(drawing);
    }
  }

  const explodedCards = exploded.map((drawing) => {
    const modelLinks = (drawing.models || []).map((m) => {
      const model = modelFor(m);
      return `<a href="${escapeHtml(linkForDrawing(drawing, model))}" class="gallery-model-link">STIHL ${escapeHtml(m.model_name)}</a>`;
    }).join(' ');
    const hotspots = Number(drawing.hotspot_count) || 0;
    return `<article class="gallery-card" data-archive-gallery-drawing="${escapeHtml(drawing.drawing_id)}" data-archive-gallery-classification="EXPLODED_VIEW">
      <div class="gallery-card-top">
        <span class="pill orange">Explosietekening</span>
        <span class="pill ${hotspots > 0 ? 'green' : 'amber'}">${hotspots > 0 ? `${hotspots} klikbare posities` : '0 bevestigde callouts — onderdelenlijst'}</span>
      </div>
      <h3>${escapeHtml(drawing.machine_group_nl || drawing.machine_group || drawing.drawing_id)}</h3>
      <p class="meta">${escapeHtml(drawing.source_document.file_name)} · pagina ${escapeHtml(drawing.source_document.page)} · ${escapeHtml(drawing.part_binding_count || 0)} bewezen onderdeelkoppelingen</p>
      <div class="gallery-links">${modelLinks}</div>
      <code>${escapeHtml(drawing.drawing_id)}</code>
    </article>`;
  }).join('');

  const technicalCards = technical.filter((d) => integratedTechnical.has(d.drawing_id)).map((drawing) => {
    const row = reviewByName.get(drawing.drawing_id);
    const modelLinks = (drawing.models || []).map((m) => {
      const model = modelFor(m);
      return `<a href="${escapeHtml(linkForDrawing(drawing, model))}" class="gallery-model-link">STIHL ${escapeHtml(m.model_name)}</a>`;
    }).join(' ');
    return `<article class="gallery-card" data-archive-gallery-drawing="${escapeHtml(drawing.drawing_id)}" data-archive-gallery-classification="TECHNICAL_DETAIL_DRAWING">
      <div class="gallery-card-top">
        <span class="pill blue">Technische detailtekening</span>
        <span class="pill green">Geïntegreerd</span>
      </div>
      <h3>${escapeHtml(drawing.machine_group || 'Technische detailtekening')}</h3>
      <p class="meta">${escapeHtml(drawing.source_document.file_name)} · pagina ${escapeHtml(drawing.source_document.page)} · ${escapeHtml(drawing.proven_part_count || 0)} bewezen onderdelen · ${escapeHtml(row?.visual_metrics?.width || '?')}×${escapeHtml(row?.visual_metrics?.height || '?')} px</p>
      <div class="gallery-links">${modelLinks}</div>
      <code>${escapeHtml(drawing.drawing_id)}</code>
    </article>`;
  }).join('');

  const modelRows = (visualValidation.models || []).map((entry) => {
    const model = modelsByName.get(String(entry.model_id)) || { id: entry.model_id, model_name: entry.model_name, slug: entry.model_slug };
    const explodedIds = entry.exploded_drawing_ids || [];
    const technicalIds = entry.integrated_technical_drawing_ids || [];
    const archiveIds = [...explodedIds, ...technicalIds];
    const archiveLinks = archiveIds.slice(0, 3).map((id) => {
      const drawing = drawings.find((d) => d.drawing_id === id);
      if (!drawing) return '';
      const label = id.startsWith('ux3b-ipl-') ? 'explosie' : 'detail';
      return `<a href="${escapeHtml(linkForDrawing(drawing, model))}" class="mini-link">${label}</a>`;
    }).join(' ');
    return `<tr data-archive-gallery-model="${escapeHtml(entry.model_slug)}">
      <td><a href="${escapeHtml(modelPathFor(model))}" class="model-link">STIHL ${escapeHtml(entry.model_name)}</a></td>
      <td class="num">${escapeHtml(entry.prepared_drawings || 0)}</td>
      <td class="num">${escapeHtml(entry.integrated_exploded_views || 0)}</td>
      <td class="num">${escapeHtml(entry.integrated_technical_drawings || 0)}</td>
      <td class="num">${escapeHtml(entry.hotspots_available || 0)}</td>
      <td>${archiveLinks || '<span class="muted">alleen archiefbeeld beschikbaar</span>'}</td>
    </tr>`;
  }).join('');

  const excludedRows = excluded.map((drawing) => {
    const row = reviewByName.get(drawing.drawing_id);
    return `<tr>
      <td><code>${escapeHtml(drawing.drawing_id)}</code></td>
      <td>${escapeHtml((drawing.models || []).map((m) => m.model_name).join(', '))}</td>
      <td>${escapeHtml(drawing.machine_group || '')}</td>
      <td>${escapeHtml(row?.review_outcome || 'NOT_INTEGRATED')}</td>
      <td>${escapeHtml(row?.review_reason || '')}</td>
    </tr>`;
  }).join('');

  const outcomes = summary.technical_outcomes || {};

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <title>Lokale archiefpreview — UX-3C | STIHLDecoder</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #030712; color: #f3f4f6; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.5; }
    a { color: #fdba74; }
    .wrap { max-width: 1200px; margin: 0 auto; padding: 24px 16px 64px; }
    .banner { border: 1px solid #b45309; background: #451a03; color: #fde68a; border-radius: 14px; padding: 14px 16px; margin: 14px 0 22px; font-size: 14px; }
    h1 { font-size: 28px; line-height: 1.2; margin: 8px 0 6px; }
    h2 { font-size: 20px; margin: 34px 0 6px; }
    h3 { font-size: 15px; margin: 10px 0 4px; }
    .lede { color: #9ca3af; font-size: 14px; max-width: 850px; }
    .stats { display: flex; flex-wrap: wrap; gap: 10px; margin: 16px 0 6px; }
    .stat { background: #111827; border: 1px solid #1f2937; border-radius: 12px; padding: 8px 12px; font-size: 13px; }
    .stat strong { color: #fb923c; font-family: ui-monospace, monospace; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; margin-top: 12px; }
    .gallery-card { background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 13px; display: flex; flex-direction: column; gap: 4px; }
    .gallery-card p { margin: 0; }
    .gallery-card code { color: #6b7280; font-size: 11px; margin-top: 6px; overflow-wrap: anywhere; }
    .gallery-card-top { display: flex; flex-wrap: wrap; gap: 6px; }
    .pill { display: inline-block; font-size: 11px; font-family: ui-monospace, monospace; padding: 2px 7px; border-radius: 999px; border: 1px solid #374151; color: #d1d5db; }
    .pill.orange { border-color: #9a3412; color: #fdba74; background: rgba(249,115,22,.1); }
    .pill.green { border-color: #166534; color: #86efac; background: rgba(34,197,94,.1); }
    .pill.amber { border-color: #92400e; color: #fcd34d; background: rgba(245,158,11,.1); }
    .pill.blue { border-color: #1d4ed8; color: #93c5fd; background: rgba(59,130,246,.1); }
    .meta { color: #9ca3af; font-size: 12px; }
    .gallery-links { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .gallery-model-link, .mini-link { display: inline-flex; align-items: center; min-height: 34px; padding: 4px 10px; border-radius: 9px; background: #1f2937; border: 1px solid #374151; color: #fed7aa; text-decoration: none; font-size: 12px; font-weight: 600; }
    .gallery-model-link:hover, .mini-link:hover { border-color: #f97316; }
    .model-link { color: #fdba74; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #1f2937; vertical-align: top; }
    th { color: #9ca3af; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
    td.num { font-family: ui-monospace, monospace; text-align: right; }
    .muted { color: #6b7280; font-size: 12px; }
    .table-wrap { overflow-x: auto; border: 1px solid #1f2937; border-radius: 12px; margin-top: 12px; }
    details { margin-top: 12px; }
    summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; color: #d1d5db; font-weight: 600; }
    .back { display: inline-flex; min-height: 44px; align-items: center; color: #d1d5db; }
  </style>
</head>
<body>
  <main class="wrap">
    <a class="back" href="/">← STIHLDecoder lokaal</a>
    <h1>Lokale archiefpreview — UX-3C</h1>
    <p class="lede">Beveiligde lokale testomgeving voor de 137 voorbereide UX-3B-afbeeldingen. Alle tekeningen zijn <strong>lokaal, niet gepubliceerd</strong> en hebben geen bevestigde publicatierechten. De viewer gebruikt uitsluitend bewezen catalogusposities en bestaande koopopties.</p>
    <div class="banner" data-archive-gallery-local-only="true">Lokale testomgeving — niet indexeren, niet publiceren. Deze route en de afbeeldingen zijn alleen beschikbaar met <code>UX3B_LOCAL_ARCHIVE_PREVIEW=1</code> buiten productie.</div>
    <div class="stats">
      <span class="stat"><strong>${escapeHtml(exploded.length)}</strong> explosietekeningen beschikbaar</span>
      <span class="stat"><strong>${escapeHtml(integratedTechnical.size)}</strong> van ${escapeHtml(technical.length)} technische tekeningen geïntegreerd</span>
      <span class="stat"><strong>${escapeHtml(summary.models_with_prepared_images || 0)}</strong> modellen met beschikbare afbeeldingen</span>
      <span class="stat"><strong>${escapeHtml(summary.total_confirmed_hotspots || 0)}</strong> bevestigde hotspots</span>
      <span class="stat"><strong>${escapeHtml(candidates.metrics?.ipl_part_bindings_total || 0)}</strong> bewezen IPL-onderdeelkoppelingen</span>
    </div>

    <h2>1. Beschikbare explosietekeningen (${exploded.length})</h2>
    <p class="lede">Alle 38 voorbereide explosietekeningen uit de drie lokale IPL's. Klik op een model om de tekening in de bestaande viewer te openen. Vier pagina's hebben geen bevestigde calloutcoördinaten en tonen de bewezen onderdelenlijst zonder verzonnen posities.</p>
    <div class="grid">${explodedCards || '<p class="muted">Geen explosietekeningen gevonden.</p>'}</div>

    <h2>2. Geïntegreerde technische detailtekeningen (${integratedTechnical.size} van ${technical.length})</h2>
    <p class="lede">Geen van de 99 technische detailtekeningen is geïntegreerd: het zijn onderdelenlijsten, onderhouds-/afsteltekeningen, instructiestappen, tekstfragmenten of foto's zonder bruikbare catalogus-posities voor onderdelenidentificatie. Alle 99 staan met reden in de tabel onderaan; lokaal blijven ze beschikbaar in het UX-3B-register.</p>
    <div class="grid">${technicalCards || '<p class="muted">Geen geïntegreerde technische tekeningen.</p>'}</div>

    <h2>3. Overzicht van alle 60 modellen met beschikbare afbeeldingen</h2>
    <p class="lede">Voorbereide afbeeldingen per model uit UX-3B; geïntegreerde weergaven zijn direct in de lokale preview te openen.</p>
    <div class="table-wrap">
      <table data-archive-gallery-models="true">
        <thead>
          <tr><th>Model</th><th>Voorbereid</th><th>Explosie</th><th>Detail</th><th>Hotspots</th><th>Lokale preview</th></tr>
        </thead>
        <tbody>${modelRows}</tbody>
      </table>
    </div>

    <h2>4. Beoordeling van de 99 technische detailtekeningen</h2>
    <p class="lede">Uitkomst van de visuele controle: ${escapeHtml(Object.entries(outcomes).map(([k, v]) => `${k}: ${v}`).join(' · '))}. Niet-geïntegreerde tekeningen blijven lokaal beschikbaar in het UX-3B-register, maar worden niet aan de viewer toegevoegd omdat ze niet bijdragen aan onderdelenidentificatie.</p>
    <details>
      <summary>De ${excluded.length} niet-geïntegreerde technische tekeningen tonen</summary>
      <div class="table-wrap">
        <table data-archive-gallery-excluded="true">
          <thead><tr><th>Tekening</th><th>Model(len)</th><th>Machinegroep</th><th>Uitkomst</th><th>Reden</th></tr></thead>
          <tbody>${excludedRows}</tbody>
        </table>
      </div>
    </details>

    <h2>5. Overige controles</h2>
    <ul class="lede">
      <li>Aanvullende IPL-PDF-zoektocht in resterende lokale archieven: <strong>${escapeHtml(0)}</strong> nieuwe IPL-PDF's gevonden (zie <code>data/ux3c_additional_ipl_search.json</code>).</li>
      <li>Openbare publicatie: <strong>0</strong> tekeningen; het bestaande rechtenregister blijft leidend per afzonderlijke tekening.</li>
      <li>Alle afbeeldingen staan lokaal onder <code>output/ux3b/prepared/archive/</code> (gitignored) en zijn niet opgenomen in de publieke website of GitHub.</li>
    </ul>
  </main>
</body>
</html>`;
}
