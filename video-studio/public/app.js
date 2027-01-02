/* STIHLDecoder Video Studio — browser UI */
const state = {
  status: null,
  projects: [],
  project: null,
  jobs: [],
  step: 1,
  thumbs: null,
  commerce: null,
  costs: null,
  registration: null,
  previews: null,
  previewsProject: null,
  previewsLoadingFor: null,
  lastJobSignature: '',
  busy: false
};

const STEPS = [
  { n: 1, label: 'Importeren' },
  { n: 2, label: 'Talen' },
  { n: 3, label: 'Stijl & formaat' },
  { n: 4, label: 'Analyse' },
  { n: 5, label: 'Voorbeeld & correcties' },
  { n: 6, label: 'Renderen' },
  { n: 7, label: 'Exporteren & publiceren' }
];
const JOB_LABELS = {
  import: 'Import', analyze: 'Analyse', translate: 'Vertaling', thumbnails: 'Thumbnails',
  render: 'Renderen', package: 'Publicatiepakket', auto: 'Automatisch omzetten'
};
const LANG_LABELS = { nl: 'Nederlands', de: 'Duits', en: 'Engels', original: 'Originele taal' };
const FORMAT_LABELS = {
  'youtube-16x9': 'YouTube horizontaal 16:9',
  'shorts-9x16': 'YouTube Shorts 9:16',
  'reels-9x16': 'Instagram Reels 9:16',
  'facebook-16x9': 'Facebook-video 16:9'
};

function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmtTime(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}
function fmtDate(iso) {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString('nl-NL'); } catch { return iso; }
}
function fileUrl(projectId, relPath, download = false) {
  return `/api/file?project=${encodeURIComponent(projectId)}&path=${encodeURIComponent(relPath)}${download ? '&download=1' : ''}`;
}
function $(sel, root = document) { return root.querySelector(sel); }
function $$(sel, root = document) { return [...root.querySelectorAll(sel)]; }

async function api(method, url, body = undefined, raw = false) {
  const options = { method, headers: {} };
  if (body !== undefined && !raw) {
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  } else if (body !== undefined) {
    options.body = body;
  }
  const res = await fetch(url, options);
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const error = new Error(data?.error || `Fout ${res.status}`);
    error.payload = data;
    throw error;
  }
  return data;
}

async function copyText(text, label = 'Tekst') {
  const value = String(text || '');
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    else throw new Error('no clipboard');
    toast(`${label} gekopieerd.`);
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      toast(`${label} gekopieerd.`);
    } catch {
      toast('Kopiëren mislukt.', true);
    }
  }
}

function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.style.background = isError ? '#7f1d1d' : 'var(--orange)';
  el.style.color = isError ? '#fecaca' : '#14100a';
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), isError ? 6000 : 2800);
}
function banner(message, type = '') {
  const el = $('#banner');
  if (!message) { el.className = 'banner hidden'; el.textContent = ''; return; }
  el.className = `banner ${type}`;
  el.textContent = message;
}

/* ------------------------------- Loading ---------------------------------- */
async function loadStatus() {
  state.status = await api('GET', '/api/status');
  renderStatusPills();
}
async function loadProjects() {
  const data = await api('GET', '/api/projects');
  state.projects = data.projects || [];
  const saved = localStorage.getItem('vs_active_project');
  if (!state.project && saved && state.projects.some((p) => p.id === saved)) {
    await selectProject(saved);
  }
  renderProjectList();
}
async function loadProject(id = state.project?.id) {
  if (!id) return;
  const data = await api('GET', `/api/projects/${id}`);
  state.project = data.project;
  state.costs = data.costs;
  state.commerce = null;
  state.registration = null;
  state.previewsProject = null;
  state.previewsLoadingFor = null;
  localStorage.setItem('vs_active_project', id);
  state.projects = state.projects.map((p) => p.id === id ? {
    ...p, title: data.project.title, updated_at: data.project.updated_at,
    analysis_status: data.project.analysis?.status, source_status: data.project.source?.status,
    renders: (data.project.renders || []).length, package_ready: Boolean(data.project.package),
    thumbnails_ready: Boolean(data.project.thumbnails?.variants?.length), published: Boolean(data.project.publish?.published)
  } : p);
  renderAll();
}
async function selectProject(id) {
  state.step = 1;
  state.thumbs = null;
  await loadProject(id);
}
async function loadJobs() {
  const data = await api('GET', '/api/jobs');
  state.jobs = data.jobs || [];
  renderQueue();
  const active = state.jobs.filter((j) => ['queued', 'running', 'done', 'error'].includes(j.status)).slice(0, 12);
  const signature = active.map((j) => `${j.id}:${j.status}:${j.progress}`).join('|');
  if (signature !== state.lastJobSignature) {
    const activeForProject = state.project && active.some((j) => j.project_id === state.project.id && j.status === 'running');
    const justFinished = state.lastJobSignature && active.some((j) => j.project_id === state.project?.id && ['done', 'error'].includes(j.status) && !state.lastJobSignature.includes(`${j.id}:done`) && !state.lastJobSignature.includes(`${j.id}:error`));
    const previous = state.lastJobSignature;
    state.lastJobSignature = signature;
    if (state.project && (activeForProject || justFinished || (previous && signature.includes(`${state.project.id}`)))) {
      loadProject(state.project.id).catch(() => {});
    }
    if (justFinished) {
      const finished = active.find((j) => j.project_id === state.project?.id && (j.status === 'done' || j.status === 'error'));
      if (finished?.status === 'error') banner(`Taak mislukt: ${finished.error}`, 'error');
      else if (finished?.status === 'done') banner(`${JOB_LABELS[finished.kind] || finished.kind} afgerond.`, 'ok');
    }
  }
}

/* ------------------------------ Rendering --------------------------------- */
function renderStatusPills() {
  const el = $('#status-pills');
  const s = state.status;
  if (!s) { el.innerHTML = ''; return; }
  const pills = [];
  pills.push(`<span class="pill ${s.tools.ffmpeg ? 'ok' : 'err'}">FFmpeg: ${s.tools.ffmpeg ? 'aanwezig' : 'ontbreekt'}</span>`);
  pills.push(`<span class="pill ${s.tools.selected_encoder && s.tools.selected_encoder !== 'libx264' ? 'ok' : ''}">Encoder: ${esc(s.tools.selected_encoder || 'geen')}</span>`);
  pills.push(`<span class="pill ${s.brand_logo_available ? 'ok' : 'warn'}">Logo: ${s.brand_logo_available ? 'aanwezig' : 'ontbreekt'}</span>`);
  pills.push(`<span class="pill">OCR: ${esc((s.settings.ocrLanguages || []).join('+'))}</span>`);
  pills.push(`<span class="pill ${s.settings.transcriptionProvider === 'local' ? '' : 'warn'}">Transcriptie: ${esc(s.settings.transcriptionProvider)}${s.settings.whisperBinary ? ' (' + esc(s.settings.whisperBinary) + ')' : ''}</span>`);
  pills.push(`<span class="pill">Vertaling: ${esc(s.settings.translationProvider)}</span>`);
  pills.push(`<span class="pill ${s.commerce.dashboard_admin_key_configured ? 'ok' : 'warn'}">Dashboard-sleutel: ${s.commerce.dashboard_admin_key_configured ? 'aanwezig' : 'niet ingesteld'}</span>`);
  pills.push(`<span class="pill">Woordenlijst: ${s.terminology.terms_count} termen</span>`);
  pills.push(`<span class="pill" data-open-settings style="cursor:pointer">⚙ Instellingen</span>`);
  el.innerHTML = pills.join('');
  $('[data-open-settings]', el)?.addEventListener('click', openSettingsDialog);
}

function renderProjectList() {
  const el = $('#project-list');
  if (!state.projects.length) {
    el.innerHTML = '<p class="hint">Nog geen projecten. Maak een nieuw project aan met een YouTube-link of lokaal videobestand.</p>';
    return;
  }
  el.innerHTML = state.projects.map((p) => {
    const badges = [];
    if (p.source_status === 'SOURCE_FILE_REQUIRED') badges.push('<span class="tag warn">bronbestand nodig</span>');
    if (p.analysis_status === 'ANALYZED') badges.push('<span class="tag ok">geanalyseerd</span>');
    if (p.renders) badges.push(`<span class="tag ok">${p.renders} renders</span>`);
    if (p.package_ready) badges.push('<span class="tag ok">pakket</span>');
    if (p.published) badges.push('<span class="tag ok">gepubliceerd</span>');
    return `<div class="project-item ${state.project?.id === p.id ? 'active' : ''}" data-project="${esc(p.id)}">
      <div class="ttl">${esc(p.title || p.id)}</div>
      <div class="meta">${badges.join('') || '<span class="tag">nieuw</span>'}</div>
    </div>`;
  }).join('');
  $$('.project-item', el).forEach((item) => item.addEventListener('click', () => selectProject(item.dataset.project)));
}

function renderQueue() {
  const el = $('#queue-list');
  const jobs = state.jobs.slice(0, 12);
  if (!jobs.length) { el.innerHTML = '<p class="hint">Geen taken in de wachtrij.</p>'; return; }
  el.innerHTML = jobs.map((job) => {
    const eta = job.status === 'running' && job.eta_seconds !== null ? ` · nog ± ${job.eta_seconds}s` : '';
    return `<div class="job ${esc(job.status)}">
      <div class="row"><strong>${esc(JOB_LABELS[job.kind] || job.kind)}</strong><span class="hint">${esc(job.project_title || '')}</span></div>
      <div class="hint">${esc(job.status)}${eta}${job.stage ? ' · ' + esc(job.stage) : ''}</div>
      <div class="bar"><div style="width:${Math.max(2, Number(job.progress) || 0)}%"></div></div>
      ${job.detail ? `<div class="hint">${esc(job.detail)}</div>` : ''}
      ${job.error ? `<div class="err">${esc(job.error)}</div>` : ''}
      ${job.status === 'queued' ? `<div style="margin-top:6px"><button class="btn btn-sm btn-danger" data-cancel="${esc(job.id)}">Annuleren</button></div>` : ''}
    </div>`;
  }).join('');
  $$('[data-cancel]', el).forEach((btn) => btn.addEventListener('click', async () => {
    try { await api('DELETE', `/api/jobs/${btn.dataset.cancel}`); await loadJobs(); } catch (e) { toast(e.message, true); }
  }));
}

function projectStepDone(step) {
  const p = state.project;
  if (!p) return false;
  if (step === 1) return Boolean(p.source?.file);
  if (step === 2) return (p.options?.languages || []).length > 0;
  if (step === 3) return (p.options?.formats || []).length > 0;
  if (step === 4) return p.analysis?.status === 'ANALYZED';
  if (step === 5) return Boolean(p.translations && Object.keys(p.translations).length && p.thumbnails?.variants?.length);
  if (step === 6) return (p.renders || []).some((r) => r.status === 'READY');
  if (step === 7) return Boolean(p.package);
  return false;
}

function renderStepper() {
  const el = $('#stepper');
  el.innerHTML = STEPS.map((st) => `<button class="step-btn ${state.step === st.n ? 'active' : ''} ${projectStepDone(st.n) ? 'done' : ''}" data-step="${st.n}">
    <span class="num">${st.n}</span>${esc(st.label)}
  </button>`).join('');
  $$('.step-btn', el).forEach((b) => b.addEventListener('click', () => { state.step = Number(b.dataset.step); renderAll(); }));
}

function renderProjectHead() {
  const el = $('#project-head');
  const p = state.project;
  if (!p) {
    el.innerHTML = '<div><div class="title">Geen project geselecteerd</div><div class="meta">Maak hieronder een nieuw project aan.</div></div>';
    return;
  }
  const meta = [
    p.source?.file ? `bron: ${esc(p.source.filename || 'bestand')}` : (p.source?.metadata ? 'metadata opgehaald, bronbestand nodig' : 'geen bron'),
    p.source?.probe ? `${p.source.probe.width}×${p.source.probe.height} · ${fmtTime(p.source.probe.duration)}` : null,
    p.analysis?.status === 'ANALYZED' ? 'geanalyseerd' : 'niet geanalyseerd'
  ].filter(Boolean).join(' · ');
  el.innerHTML = `<div><div class="title">${esc(p.title || p.id)}</div><div class="meta">${meta}</div></div>
    <div class="row"><button class="btn btn-primary" id="head-auto" ${p.source?.file || p.source?.type === 'youtube' || p.source?.input ? '' : 'disabled'}>⚡ Automatisch omzetten</button></div>`;
  $('#head-auto')?.addEventListener('click', startAuto);
}

function renderAll() {
  renderProjectList();
  renderStepper();
  renderProjectHead();
  renderStep();
}

/* ------------------------------- Actions ---------------------------------- */
async function startAuto() {
  if (!state.project) { toast('Selecteer of maak eerst een project.', true); return; }
  try {
    const costs = state.costs || await api('GET', `/api/cost-preview?project=${state.project.id}`);
    if (costs.external_services?.length && costs.total_estimated_usd > 0) {
      const ok = confirm(`Externe AI-diensten kosten naar schatting $${costs.total_estimated_usd.toFixed(4)}:\n` +
        costs.external_services.map((s) => `- ${s.kind}: $${Number(s.estimated_usd).toFixed(4)}`).join('\n') + '\n\nDoorgaan?');
      if (!ok) return;
      const res = await api('POST', `/api/projects/${state.project.id}/auto`, { confirmPaidCalls: true });
      toast(`Automatisch omzetten in wachtrij (${res.job.id})`);
    } else {
      const res = await api('POST', `/api/projects/${state.project.id}/auto`, { confirmPaidCalls: false });
      toast(`Automatisch omzetten in wachtrij (${res.job.id})`);
    }
    await loadJobs();
  } catch (e) { toast(e.message, true); }
}

async function saveOptions(patch, message = 'Instellingen opgeslagen') {
  const data = await api('PUT', `/api/projects/${state.project.id}`, { options: patch });
  state.project = data.project;
  state.costs = data.costs;
  toast(message);
  renderAll();
}

async function uploadFile(file) {
  if (!state.project) return;
  const res = await fetch(`/api/projects/${state.project.id}/upload?filename=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Upload mislukt');
  state.project = data.project;
  toast('Bronbestand geïmporteerd.');
  renderAll();
}

/* ------------------------------- Step 1 ----------------------------------- */
function renderStep1(root) {
  const p = state.project;
  const s = state.status;
  const newBox = `
    <div class="new-project-box">
      <h3>Nieuw project</h3>
      <div class="grid-2">
        <label class="field">Titel (optioneel)
          <input type="text" id="np-title" placeholder="Bijv. Luchtfilter vervangen MS 261">
        </label>
        <label class="field">Brontype
          <select id="np-type">
            <option value="youtube">YouTube-link of Shorts</option>
            <option value="file">Lokaal videobestand (pad)</option>
            <option value="url">Directe mediabestanden-URL</option>
          </select>
        </label>
      </div>
      <label class="field">Video-URL of lokaal pad
        <input type="text" id="np-input" placeholder="https://www.youtube.com/watch?v=... of C:\\Videos\\instructie.mp4">
      </label>
      <div class="grid-2">
        <label class="field">Rechtenbasis
          <select id="np-basis">
            <option value="own-work">Eigen werk / eigen opname</option>
            <option value="own-youtube-channel">Eigen YouTube-kanaal</option>
            <option value="licensed">Licentie of toestemming van rechthebbende</option>
            <option value="public-allowed">Publiek toegestaan hergebruik (controleer licentie)</option>
          </select>
        </label>
        <label class="field">Opmerking over rechten
          <input type="text" id="np-rights-notes" placeholder="Bijv. eigen opname, 31-12-2026">
        </label>
      </div>
      <label class="check"><input type="checkbox" id="np-rights"> Ik bezit de benodigde gebruiks- en bewerkingsrechten voor dit bronmateriaal.</label>
      <label class="check"><input type="checkbox" id="np-replace" checked> Bestaande instructieteksten in beeld mogen worden vervangen door STIHLDecoder-opmaak (veiligheidswaarschuwingen en attributie blijven behouden).</label>
      <button class="btn btn-primary" id="np-create">Project aanmaken</button>
      <p class="hint" style="margin-top:8px">Bij een YouTube-link halen we titel, auteur, thumbnail en (indien publiek bevestigd) de publicatiedatum op. Downloaden gebeurt alleen voor toegestane bronnen met yt-dlp ingeschakeld; anders vragen we het bronbestand en blijft alle metadata behouden.</p>
    </div>`;

  let existing = '';
  if (p) {
    const meta = p.source?.metadata;
    const statusInfo = p.source?.status === 'SOURCE_FILE_REQUIRED'
      ? `<div class="banner error" style="position:static;margin:10px 0">Deze link geeft geen toegankelijke download voor de Video Studio. Lever het bijbehorende bronbestand aan; alle opgehaalde metadata blijft behouden.</div>`
      : (p.source?.status === 'RIGHTS_REQUIRED'
        ? '<div class="banner error" style="position:static;margin:10px 0">Bevestig eerst de rechten voordat dit materiaal wordt opgehaald.</div>'
        : (p.source?.file
          ? `<p><span class="tag ok">bronbestand aanwezig</span> ${esc(p.source.filename || '')} · ${p.source.probe ? `${p.source.probe.width}×${p.source.probe.height} · ${fmtTime(p.source.probe.duration)} · ${p.source.probe.has_audio ? 'met audio' : 'zonder audio'}` : ''}</p>`
          : '<p class="hint">Nog geen bronbestand.</p>'));
    const metaHtml = meta ? `
      <h3>YouTube-metadata</h3>
      <table class="table">
        <tr><th>Titel</th><td>${esc(meta.title || '—')}</td></tr>
        <tr><th>Auteur</th><td>${esc(meta.author || '—')} ${meta.channel_matches_configured === true ? '<span class="tag ok">STIHLDecoder-kanaal</span>' : (meta.channel_matches_configured === false ? '<span class="tag warn">ander kanaal</span>' : '')}</td></tr>
        <tr><th>Video-ID</th><td>${esc(meta.youtube_id)} ${meta.is_short ? '<span class="tag">Short</span>' : ''}</td></tr>
        <tr><th>Publicatiedatum</th><td>${meta.published_at_status === 'VALID' ? `${esc(meta.published_at)} <span class="tag ok">bevestigd</span> <span class="hint">${esc(meta.published_at_source || '')}</span>` : `<span class="tag warn">niet bevestigd (${esc(meta.published_at_error || 'onbekend')})</span>`}</td></tr>
        <tr><th>Link</th><td><a href="${esc(meta.url)}" target="_blank" rel="noopener">${esc(meta.url)}</a></td></tr>
      </table>
      ${(meta.warnings || []).map((w) => `<p class="hint">⚠ ${esc(w)}</p>`).join('')}` : '';

    existing = `<h3>Actief project: ${esc(p.title)}</h3>
      ${statusInfo}
      ${metaHtml}
      <div class="grid-2">
        <div>
          <h3>Lokaal bestand uploaden of pad opgeven</h3>
          <label class="field">Bestand kiezen (MP4, MOV, MKV, WEBM, M4V, AVI, MTS, MPEG)
            <input type="file" id="src-file" accept="video/*,.mkv,.m4v,.mts,.mpg,.mpeg">
          </label>
          <label class="field">Of lokaal pad
            <div class="row"><input type="text" id="src-path" placeholder="C:\\Videos\\instructie.mp4" style="flex:1"><button class="btn btn-secondary" id="src-path-btn">Gebruik pad</button></div>
          </label>
          <label class="field">Of YouTube-URL (opnieuw metadata ophalen)
            <div class="row"><input type="text" id="src-yt" placeholder="https://www.youtube.com/watch?v=..." style="flex:1"><button class="btn btn-secondary" id="src-yt-btn">Metadata ophalen</button></div>
          </label>
        </div>
        <div>
          <h3>Rechten</h3>
          <label class="check"><input type="checkbox" id="rights-confirmed" ${p.rights?.confirmed ? 'checked' : ''}> Rechten bevestigd</label>
          <label class="field">Basis
            <select id="rights-basis">
              ${['own-work', 'own-youtube-channel', 'licensed', 'public-allowed'].map((b) => `<option value="${b}" ${p.rights?.basis === b ? 'selected' : ''}>${b}</option>`).join('')}
            </select>
          </label>
          <label class="check"><input type="checkbox" id="rights-replace" ${p.rights?.allow_text_replacement !== false ? 'checked' : ''}> Instructieteksten in beeld vervangen toegestaan</label>
          <button class="btn btn-secondary" id="rights-save">Rechten opslaan</button>
        </div>
      </div>`;
  }

  root.innerHTML = `${newBox}${existing}`;
  $('#np-create', root).addEventListener('click', async () => {
    try {
      if (!$('#np-rights', root).checked) { toast('Bevestig eerst de rechten.', true); return; }
      const body = {
        title: $('#np-title', root).value.trim() || 'Nieuw project',
        source_type: $('#np-type', root).value,
        input: $('#np-input', root).value.trim(),
        rights: {
          confirmed: true,
          basis: $('#np-basis', root).value,
          notes: $('#np-rights-notes', root).value.trim(),
          allow_text_replacement: $('#np-replace', root).checked
        }
      };
      const data = await api('POST', '/api/projects', body);
      state.project = data.project;
      localStorage.setItem('vs_active_project', data.project.id);
      await loadProjects();
      await loadProject(data.project.id);
      if (data.project.source?.status === 'SOURCE_FILE_REQUIRED') {
        banner('YouTube-metadata opgehaald. Lever nu het bronbestand aan; de metadata blijft behouden.', '');
      } else if (data.warning) banner(data.warning, '');
      else toast('Project aangemaakt.');
    } catch (e) { toast(e.message, true); }
  });
  if (!p) return;
  $('#src-file', root)?.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try { toast('Bestand uploaden…'); await uploadFile(file); } catch (e) { toast(e.message, true); }
  });
  $('#src-path-btn', root)?.addEventListener('click', async () => {
    try {
      const data = await api('POST', `/api/projects/${p.id}/import`, { input: $('#src-path', root).value.trim(), source_type: 'file' });
      state.project = data.project; toast('Bronbestand gekoppeld.'); renderAll();
    } catch (e) { toast(e.message, true); }
  });
  $('#src-yt-btn', root)?.addEventListener('click', async () => {
    try {
      const data = await api('POST', `/api/projects/${p.id}/import`, { input: $('#src-yt', root).value.trim(), source_type: 'youtube' });
      state.project = data.project;
      banner(data.metadata_only ? 'Metadata opgehaald. Lever het bronbestand aan; de metadata blijft behouden.' : 'Video geïmporteerd.', '');
      renderAll();
    } catch (e) { toast(e.message, true); }
  });
  $('#rights-save', root)?.addEventListener('click', async () => {
    try {
      const data = await api('PUT', `/api/projects/${p.id}`, { rights: {
        confirmed: $('#rights-confirmed', root).checked,
        basis: $('#rights-basis', root).value,
        allow_text_replacement: $('#rights-replace', root).checked
      } });
      state.project = data.project; toast('Rechten opgeslagen.'); renderAll();
    } catch (e) { toast(e.message, true); }
  });
}

/* ------------------------------- Step 2 ----------------------------------- */
function costHtml(costs) {
  if (!costs?.available) return '<p class="hint">Kosteninschatting beschikbaar na de analyse.</p>';
  const rows = [];
  if (costs.external_services?.length) {
    for (const s of costs.external_services) rows.push(`<li>${esc(s.kind)}: <strong>$${Number(s.estimated_usd).toFixed(4)}</strong> · ${esc(s.units || '')} — ${esc(s.note || '')}</li>`);
  }
  return `<h3>Geschatte externe kosten</h3>
    ${rows.length ? `<ul>${rows.join('')}</ul><p><strong>Totaal: $${Number(costs.total_estimated_usd).toFixed(4)}</strong></p>` : '<p class="hint">Geen externe kosten: transcriptie, vertaling en voice-over lopen lokaal of staan uit.</p>'}
    <p class="hint">Externe diensten worden pas aangeroepen na voorafgaande bevestiging van de geschatte kosten.</p>`;
}

function renderStep2(root) {
  const p = state.project;
  if (!p) { root.innerHTML = '<p class="hint">Maak eerst een project aan.</p>'; return; }
  const langs = p.options.languages || [];
  const voice = p.options.voice || { mode: 'none' };
  root.innerHTML = `
    <h2>Talen en voice-over</h2>
    <h3>Talen voor de video-uitvoeringen</h3>
    <div class="row">${['nl', 'de', 'en', 'original'].map((l) => `<label class="check"><input type="checkbox" class="lang-check" value="${l}" ${langs.includes(l) ? 'checked' : ''}> ${LANG_LABELS[l]}</label>`).join('')}</div>
    <p class="hint">De originele taal is de taal die in de video wordt gedetecteerd of standaard Nederlands. Ondertitels worden per taal gegenereerd als SRT en VTT en optioneel ingebrand.</p>

    <h3>Voice-over</h3>
    <div class="grid-2">
      <div>
        <label class="field">Voice-overmodus
          <select id="voice-mode">
            <option value="none" ${voice.mode === 'none' ? 'selected' : ''}>Geen voice-over, uitsluitend instructieteksten</option>
            <option value="original" ${voice.mode === 'original' ? 'selected' : ''}>Originele stem behouden (indien toegestaan)</option>
            <option value="tts" ${voice.mode === 'tts' ? 'selected' : ''}>Voice-over via TTS-provider (lokaal Piper/Windows-stem of extern)</option>
            <option value="manual" ${voice.mode === 'manual' ? 'selected' : ''}>Handmatig ingesproken bestand importeren</option>
          </select>
        </label>
        <label class="field">Stem-ID (externe TTS; lokaal gebruikt de gekozen taalstem)
          <input type="text" id="voice-id" value="${esc(voice.voiceId || '')}" placeholder="Bijv. alloy, nova of eigen providerstem">
        </label>
        <p class="hint">Actieve TTS-provider: <strong>${esc(state.status?.settings?.ttsProvider || 'none')}</strong> · Piper: ${state.status?.tts?.piper?.available ? `beschikbaar (NL ${state.status?.tts?.piper?.voices?.nl ? '✓' : '—'}, DE ${state.status?.tts?.piper?.voices?.de ? '✓' : '—'}, EN ${state.status?.tts?.piper?.voices?.en ? '✓' : '—'})` : 'niet gevonden'} · Windows-stemmen: ${state.status?.tts?.windows_sapi?.available ? `${(state.status?.tts?.windows_sapi?.voices || []).length} gevonden` : 'niet beschikbaar (geen Windows)'}. Kies de provider onder Instellingen.</p>
        <div class="grid-2">
          <label class="field">Snelheid <input type="number" id="voice-rate" min="0.5" max="2" step="0.05" value="${voice.rate || 1}"></label>
          <label class="field">Volume <input type="number" id="voice-vol" min="0" max="3" step="0.1" value="${voice.volume ?? 1}"></label>
        </div>
      </div>
      <div>
        <h3>Handmatig ingesproken bestand per taal</h3>
        ${['nl', 'de', 'en'].map((l) => `<label class="field">${LANG_LABELS[l]} (${l})
          <div class="row"><input type="file" id="vo-${l}" accept="audio/*"><span class="hint">${p.voiceovers?.[l]?.manualFile ? 'bestand aanwezig' : 'geen bestand'}</span></div>
        </label>`).join('')}
        <p class="hint">De voice-over wordt automatisch gesynchroniseerd met de videobeelden (tempo 0,75–1,35×, daarna bijsnijden of stilte aanvullen). De synchronisatiecontrole staat bij de renderresultaten.</p>
      </div>
    </div>

    <h3>Achtergrondmuziek (alleen eigen of aantoonbaar toegestane muziek)</h3>
    <div class="grid-2">
      <label class="field">Pad naar muziekbestand
        <input type="text" id="music-file" value="${esc(voice.musicFile || '')}" placeholder="C:\\Muziek\\eigen-muziek.mp3">
      </label>
      <label class="field">Muziekvolume
        <input type="number" id="music-vol" min="0" max="1" step="0.01" value="${voice.musicVolume ?? 0.12}">
      </label>
    </div>
    <label class="check"><input type="checkbox" id="music-rights" ${voice.musicRightsConfirmed ? 'checked' : ''}> Ik bevestig dat ik dit muziekbestand mag gebruiken (geen muziek uit externe YouTube-video's).</label>

    <div class="row" style="margin-top:10px">
      <button class="btn btn-primary" id="opt-save">Opslaan</button>
      <button class="btn btn-secondary" id="btn-translate">Vertalingen vernieuwen</button>
    </div>
    <div id="cost-box" style="margin-top:12px">${costHtml(state.costs)}</div>`;

  $('#opt-save', root).addEventListener('click', async () => {
    const languages = $$('.lang-check', root).filter((c) => c.checked).map((c) => c.value);
    if (!languages.length) { toast('Kies minimaal één taal.', true); return; }
    try {
      await saveOptions({
        languages,
        voice: {
          mode: $('#voice-mode', root).value,
          voiceId: $('#voice-id', root).value.trim() || null,
          rate: Number($('#voice-rate', root).value),
          volume: Number($('#voice-vol', root).value),
          musicFile: $('#music-file', root).value.trim() || null,
          musicVolume: Number($('#music-vol', root).value),
          musicRightsConfirmed: $('#music-rights', root).checked
        }
      });
    } catch (e) { toast(e.message, true); }
  });
  $('#btn-translate', root).addEventListener('click', async () => {
    try {
      const res = await api('POST', `/api/projects/${p.id}/translate`, {});
      toast('Vertaling in wachtrij.'); await loadJobs();
      void res;
    } catch (e) { toast(e.message, true); }
  });
  for (const l of ['nl', 'de', 'en']) {
    $(`#vo-${l}`, root)?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const res = await fetch(`/api/projects/${p.id}/voiceover/upload?lang=${l}&filename=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Upload mislukt');
        state.project = data.project; toast(`Voice-over voor ${LANG_LABELS[l]} geïmporteerd.`); renderAll();
      } catch (e) { toast(e.message, true); }
    });
  }
}

/* ------------------------------- Step 3 ----------------------------------- */
function renderStep3(root) {
  const p = state.project;
  if (!p) { root.innerHTML = '<p class="hint">Maak eerst een project aan.</p>'; return; }
  const formats = p.options.formats || [];
  const brand = state.status?.brand;
  root.innerHTML = `
    <h2>STIHLDecoder-huisstijl en videoformaat</h2>
    <h3>Videoformaten</h3>
    <div class="row">${Object.entries(FORMAT_LABELS).map(([id, label]) => `<label class="check"><input type="checkbox" class="fmt-check" value="${id}" ${formats.includes(id) ? 'checked' : ''}> ${label}</label>`).join('')}</div>
    <h3>Automatische videobewerking</h3>
    <div class="grid-2">
      <div>
        <label class="check"><input type="checkbox" id="opt-silence" ${p.options.removeSilence ? 'checked' : ''}> Onnodige stiltes en lege fragmenten verwijderen (max. 40% van de video; technische inhoud blijft behouden)</label>
        <label class="check"><input type="checkbox" id="opt-replace" ${p.options.replaceOnScreenText ? 'checked' : ''}> Bestaande instructieteksten in beeld vervangen door STIHLDecoder-opmaak (nooit veiligheidswaarschuwingen of attributie)</label>
        <label class="check"><input type="checkbox" id="opt-burn" ${p.options.burnSubtitles ? 'checked' : ''}> Ondertitels inbranden in de video (SRT en VTT worden altijd apart opgeslagen)</label>
        <label class="check"><input type="checkbox" id="opt-trailer" ${p.options.createTrailer ? 'checked' : ''}> Korte trailer maken uit de volledige video</label>
      </div>
      <div>
        <label class="field">Trailerlengte (seconden) <input type="number" id="opt-trailer-sec" min="5" max="90" value="${p.options.trailerSeconds || 20}"></label>
        <label class="field">Uitsnedepunt verticale video (0 = links, 0.5 = midden, 1 = rechts)
          <input type="number" id="opt-focus" min="0" max="1" step="0.05" value="${p.options.focusX ?? (p.analysis?.focus_x ?? 0.5)}">
        </label>
        <p class="hint">Automatische herpositionering gebruikt het midden van gedetecteerde tekstdelen in beeld (${esc(p.analysis?.repositioning?.method || 'CENTER_FALLBACK')}).</p>
      </div>
    </div>
    <div class="row" style="margin-top:8px"><button class="btn btn-primary" id="opt3-save">Opslaan</button><button class="btn btn-secondary" id="brand-edit">Huisstijlprofiel bewerken</button></div>
    <h3>Centraal huisstijlprofiel</h3>
    <div class="grid-2">
      <div>
        <p>Kleuren: <span class="tag" style="border-color:${esc(brand?.colors?.orange || '#FF6600')}">Oranje ${esc(brand?.colors?.orange || '')}</span>
        <span class="tag" style="border-color:${esc(brand?.colors?.dark || '#121824')}">Donker ${esc(brand?.colors?.dark || '')}</span>
        <span class="tag">Wit ${esc(brand?.colors?.white || '')}</span></p>
        <p>Typografie: ${esc(brand?.font || '—')} · Logo: ${esc(brand?.logo_file ? brand.logo_file.split(/[\\/]/).pop() : 'niet gevonden')}</p>
        <p class="hint">Intro ${brand?.intro_seconds ?? 3}s · Outro ${brand?.outro_seconds ?? 4}s · Stapnummering, informatiebalk, NL/DE/EN-teksten en verwijzing naar STIHLDecoder.nl komen uit één profiel.</p>
      </div>
      <div>${brand?.colors ? `<div style="height:86px;border-radius:8px;overflow:hidden;display:flex;border:1px solid var(--border)">
        <div style="flex:1;background:${esc(brand.colors.orange)}"></div><div style="flex:2;background:${esc(brand.colors.dark)}"></div><div style="flex:1;background:${esc(brand.colors.anthracite)}"></div></div>` : ''}</div>
    </div>`;

  $('#opt3-save', root).addEventListener('click', async () => {
    const fmt = $$('.fmt-check', root).filter((c) => c.checked).map((c) => c.value);
    if (!fmt.length) { toast('Kies minimaal één formaat.', true); return; }
    try {
      await saveOptions({
        formats: fmt,
        removeSilence: $('#opt-silence', root).checked,
        replaceOnScreenText: $('#opt-replace', root).checked,
        burnSubtitles: $('#opt-burn', root).checked,
        createTrailer: $('#opt-trailer', root).checked,
        trailerSeconds: Number($('#opt-trailer-sec', root).value),
        focusX: Number($('#opt-focus', root).value)
      });
    } catch (e) { toast(e.message, true); }
  });
  $('#brand-edit', root).addEventListener('click', async () => {
    try {
      const data = await api('GET', '/api/brand');
      openJsonEditor('Huisstijlprofiel (JSON)', data.brand, async (obj) => {
        await api('PUT', '/api/brand', { brand: obj });
        await loadStatus();
        toast('Huisstijlprofiel opgeslagen.');
        renderAll();
      });
    } catch (e) { toast(e.message, true); }
  });
}

/* ------------------------------- Step 4 ----------------------------------- */
function renderStep4(root) {
  const p = state.project;
  if (!p) { root.innerHTML = '<p class="hint">Maak eerst een project aan.</p>'; return; }
  const a = p.analysis || {};
  const analyzed = a.status === 'ANALYZED';
  const parts = p.products || [];
  root.innerHTML = `
    <h2>Automatische analyse</h2>
    <div class="row">
      <button class="btn btn-primary" id="btn-analyze" ${p.source?.file ? '' : 'disabled'}>Analyseer video</button>
      <span class="hint">Transcriptie (${esc(state.status?.settings?.transcriptionProvider || '')}), OCR-taal: ${esc((state.status?.settings?.ocrLanguages || []).join(', '))} · intervale ${esc(state.status?.settings?.ocrIntervalSeconds)}s</span>
    </div>
    ${!p.source?.file ? '<p class="hint">Lever eerst een bronbestand aan.</p>' : ''}
    ${analyzed ? `
      <div class="grid-3" style="margin-top:12px">
        <div class="card"><strong>${(a.steps || []).length}</strong><div class="hint">stappen gevonden</div></div>
        <div class="card"><strong>${a.transcript?.length || 0}</strong><div class="hint">transcriptiesegmenten (${esc(a.transcript_status || '')})</div></div>
        <div class="card"><strong>${a.onscreen?.length || 0}</strong><div class="hint">tekstblokken in beeld (${(a.onscreen || []).filter((o) => o.replaceable).length} vervangbaar)</div></div>
      </div>
      <p class="hint">Taal: ${esc(a.language_detected || 'onbekend')} · duur ${fmtTime(a.duration)} · onderwerp ${esc(a.topic || 'general')} · stiltes ${(a.silences || []).length} · scènes ${(a.scenes || []).length}.</p>
      ${(a.uncertainties || []).length ? `<details open><summary>Onzekerheden (${a.uncertainties.length})</summary><ul>${a.uncertainties.map((u) => `<li><span class="tag warn">${esc(u.type)}</span> ${esc(u.message)} ${u.text ? `— “${esc(u.text)}”` : ''}</li>`).join('')}</ul></details>` : ''}

      <h3>Stappentijdlijn (aanpasbaar vóór het renderen)</h3>
      <table class="table" id="steps-table">
        <thead><tr><th>#</th><th>Start</th><th>Einde</th><th>Stapbeschrijving</th></tr></thead>
        <tbody>${(a.steps || []).map((s, i) => `<tr>
          <td>${i + 1}</td>
          <td><input type="number" step="0.01" data-step-start="${i}" value="${Number(s.start).toFixed(2)}" style="width:82px"></td>
          <td><input type="number" step="0.01" data-step-end="${i}" value="${Number(s.end).toFixed(2)}" style="width:82px"></td>
          <td><textarea data-step-text="${i}">${esc(s.text || s.title)}</textarea>${s.uncertain ? ' <span class="tag warn">onzeker</span>' : ''}</td>
        </tr>`).join('')}</tbody>
      </table>
      <button class="btn btn-secondary" id="btn-save-steps">Stappen opslaan</button>

      <details><summary>Transcriptie (${a.transcript?.length || 0} segmenten)</summary>
        ${(a.transcript || []).length ? `<table class="table"><thead><tr><th>Tijd</th><th>Tekst</th><th>Zekerheid</th></tr></thead><tbody>
          ${a.transcript.map((t, i) => `<tr><td>${fmtTime(t.start)}–${fmtTime(t.end)}</td><td><textarea data-transcript-text="${i}">${esc(t.text)}</textarea></td><td>${t.confidence !== null && t.confidence !== undefined ? `${t.confidence}%` : '—'} ${t.uncertain ? '<span class="tag warn">onzeker</span>' : ''}</td></tr>`).join('')}
        </tbody></table><button class="btn btn-secondary" id="btn-save-transcript">Transcriptie opslaan</button>` : '<p class="hint">Geen transcriptie beschikbaar (geen spraak, model ontbreekt of provider uitgeschakeld).</p>'}
      </details>

      <details><summary>Instructieteksten in beeld (OCR)</summary>
        ${(a.onscreen || []).length ? `<table class="table"><thead><tr><th>Tijd</th><th>Tekst</th><th>Zekerheid</th><th>Actie</th></tr></thead><tbody>
          ${a.onscreen.map((o) => `<tr><td>${fmtTime(o.start)}–${fmtTime(o.end)}</td><td>${esc(o.text)}</td><td>${o.confidence}%</td><td>${o.is_warning ? '<span class="tag warn">veiligheidswaarschuwing behouden</span>' : (o.protected ? '<span class="tag">attributie behouden</span>' : (o.replaceable ? '<span class="tag ok">wordt vervangen</span>' : '<span class="tag">niet vervangen</span>'))}</td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">Geen tekst in beeld gevonden.</p>'}
      </details>

      <div class="grid-3">
        <div><h3>Machinemodellen</h3>${(a.models || []).map((m) => `<span class="tag ${m.verified_in_model_index ? 'ok' : 'warn'}">${esc(m.model)}</span>`).join('') || '<span class="hint">—</span>'}</div>
        <div><h3>OEM-nummers</h3>${(a.oem_numbers || []).map((o) => `<span class="tag ${o.catalog_verified ? 'ok' : 'warn'}">${esc(o.display)}${o.catalog_verified ? '' : ' ?'}</span>`).join('') || '<span class="hint">—</span>'}</div>
        <div><h3>Gereedschappen</h3>${(a.tools || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('') || '<span class="hint">—</span>'}</div>
      </div>
      <h3>Veiligheidswaarschuwingen (altijd behouden)</h3>
      ${(a.warnings || []).map((w) => `<div><span class="tag warn">${esc(w.source)}</span> ${esc(w.text)} <span class="hint">${fmtTime(w.start)}–${fmtTime(w.end)}</span></div>`).join('') || '<p class="hint">Geen waarschuwingen gedetecteerd.</p>'}

      <h3>Productkoppeling (bestaande onderdelenindex en affiliate-engine)</h3>
      <p class="hint">Alleen producten waarvoor de bestaande engine een geverifieerde ACTIVE aanbieding heeft krijgen een kooplink. Andere producten krijgen een duurzame link naar STIHLDecoder.nl.</p>
      <div class="row"><input type="text" id="prod-search" placeholder="Zoek op artikelnummer of naam (bijv. 0000 120 1653 of luchtfilter)" style="flex:1"><button class="btn btn-secondary" id="prod-search-btn">Zoeken</button></div>
      <div id="prod-results"></div>
      <div id="prod-selected" style="margin-top:8px">${parts.length ? parts.map((pr) => `<span class="tag ok">${esc(pr.part_number)} <a href="#" data-remove-part="${esc(pr.part_number)}" style="color:#fca5a5">×</a></span>`).join('') : '<span class="hint">Nog geen producten gekoppeld. Automatisch omzetten vult gedetecteerde OEM-nummers en trefwoorden in.</span>'}</div>
      ${(a.suggested_parts || []).length ? `<div style="margin-top:8px"><span class="hint">Suggesties uit trefwoorden:</span> ${a.suggested_parts.filter((s) => s.candidate_part_number).map((s) => `<span class="tag">${esc(s.keyword)} → ${esc(s.candidate_part_number)} ${esc(s.candidate_name || '')} <a href="#" data-add-part="${esc(s.candidate_part_number)}" style="color:var(--orange)">+ toevoegen</a></span>`).join('')}</div>` : ''}
    ` : '<p class="hint">Nog niet geanalyseerd. Start de analyse om spraak, beeldtekst, stappen, modellen, onderdelen en waarschuwingen te detecteren.</p>'}`;

  $('#btn-analyze', root)?.addEventListener('click', async () => {
    try {
      const preview = await api('GET', `/api/cost-preview?project=${p.id}`);
      if (preview.external_services?.length && preview.total_estimated_usd > 0) {
        const ok = confirm(`Geschatte externe kosten: $${preview.total_estimated_usd.toFixed(4)}\n${preview.external_services.map((s) => `- ${s.kind}: $${s.estimated_usd}`).join('\n')}\n\nDoorgaan?`);
        if (!ok) return;
        await api('POST', `/api/projects/${p.id}/analyze`, { confirmPaidCalls: true });
      } else {
        await api('POST', `/api/projects/${p.id}/analyze`, {});
      }
      toast('Analyse in wachtrij.'); await loadJobs();
    } catch (e) { toast(e.message, true); }
  });
  $('#btn-save-steps', root)?.addEventListener('click', async () => {
    try {
      const steps = (a.steps || []).map((s, i) => ({
        start: Number($(`[data-step-start="${i}"]`, root).value),
        end: Number($(`[data-step-end="${i}"]`, root).value),
        text: $(`[data-step-text="${i}"]`, root).value,
        source: s.source, confidence: s.confidence, uncertain: false
      }));
      const data = await api('PUT', `/api/projects/${p.id}/analysis`, { steps });
      state.project = data.project; toast('Stappen opgeslagen. Vertalingen en renders zijn ongeldig gemaakt.'); renderAll();
    } catch (e) { toast(e.message, true); }
  });
  $('#btn-save-transcript', root)?.addEventListener('click', async () => {
    try {
      const transcript = (a.transcript || []).map((t, i) => ({ ...t, text: $(`[data-transcript-text="${i}"]`, root).value, uncertain: false }));
      const data = await api('PUT', `/api/projects/${p.id}/analysis`, { transcript });
      state.project = data.project; toast('Transcriptie opgeslagen.'); renderAll();
    } catch (e) { toast(e.message, true); }
  });
  $('#prod-search-btn', root)?.addEventListener('click', searchProducts);
  $('#prod-search', root)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') searchProducts(); });
  async function searchProducts() {
    const q = $('#prod-search', root).value.trim();
    if (!q) return;
    try {
      const data = await api('GET', `/api/products/search?q=${encodeURIComponent(q)}`);
      $('#prod-results', root).innerHTML = data.results.length ? `<table class="table"><tbody>${data.results.map((r) => `<tr><td>${esc(r.part_number_display)}</td><td>${esc(r.name)}<div class="hint">${esc(r.name_de || '')}</div></td><td><button class="btn btn-sm btn-secondary" data-add-part="${esc(r.part_number)}">Koppelen</button></td></tr>`).join('')}</tbody></table>` : '<p class="hint">Geen producten gevonden.</p>';
      bindPartButtons(root);
    } catch (e) { toast(e.message, true); }
  }
  bindPartButtons(root);
}

function bindPartButtons(root) {
  $$('[data-add-part]', root).forEach((el) => el.addEventListener('click', async (ev) => {
    ev.preventDefault();
    await changeProducts((products) => [...products, { part_number: el.dataset.addPart, source: 'manual' }]);
  }));
  $$('[data-remove-part]', root).forEach((el) => el.addEventListener('click', async (ev) => {
    ev.preventDefault();
    await changeProducts((products) => products.filter((pr) => pr.part_number !== el.dataset.removePart));
  }));
}

async function changeProducts(mutator) {
  const p = state.project;
  const next = mutator(structuredClone(p.products || []));
  try {
    const data = await api('PUT', `/api/projects/${p.id}/products`, { products: next });
    state.project = data.project;
    const missing = data.resolved?.missing_offers?.map((m) => m.part_number) || [];
    toast(`Producten opgeslagen${missing.length ? ` · NEEDS_EVIDENCE: ${missing.join(', ')}` : ''}`);
    renderAll();
  } catch (e) { toast(e.message, true); }
}

/* ------------------------------- Step 5 ----------------------------------- */
async function ensureThumbData() {
  if (state.thumbs || !state.project) return;
  try { state.thumbs = await api('GET', `/api/projects/${state.project.id}/thumbnails`); } catch { state.thumbs = null; }
}

function uncertainUnitHtml(p, lang, unit) {
  const t = p.translations?.[lang] || {};
  const step = (t.steps || []).find((s) => Math.abs(Number(s.start) - Number(unit.start)) < 0.05 && Math.abs(Number(s.end) - Number(unit.end)) < 0.05)
    || (t.steps || []).find((s) => Math.abs(Number(s.start) - Number(unit.start)) < 0.05);
  const sub = (t.subtitles || []).find((s) => Math.abs(Number(s.start) - Number(unit.start)) < 0.05);
  const sourceStep = step ? (p.analysis?.steps || []).find((s) => Math.abs(Number(s.start) - Number(step.start)) < 0.05) : null;
  const current = step?.text || sub?.text || unit.translated_text || '';
  const sourceText = sourceStep?.text || unit.source_text || '';
  const issues = (unit.issues || []).map((i) => i.type).filter(Boolean);
  return `<div class="uncertain-card" data-lang="${esc(lang)}" data-start="${esc(unit.start)}" data-end="${esc(unit.end)}" data-kind="${step ? 'step' : 'subtitle'}">
    <div class="row" style="justify-content:space-between">
      <strong>${esc(lang.toUpperCase())} · ${fmtTime(unit.start)}–${fmtTime(unit.end)}${step ? ` · stap ${esc(step.number)}` : ''}</strong>
      <span>${issues.map((type) => `<span class="tag warn">${esc(type)}</span>`).join('')}</span>
    </div>
    <div class="hint">Bron: ${esc(sourceText)}</div>
    <label class="field">Vertaling (direct te corrigeren en goed te keuren)
      <textarea class="uncertain-text" data-original="${esc(current)}">${esc(current)}</textarea>
    </label>
    <div class="row">
      <button class="btn btn-sm btn-primary" data-approve-uncertain>Goedkeuren en alleen dit fragment bijwerken</button>
      <span class="hint">Alleen dit fragment in ${esc(lang.toUpperCase())} wordt opnieuw verwerkt; overige talen, Shorts en renders blijven hergebruikt.</span>
    </div>
  </div>`;
}

function uncertainTranslationsHtml(p) {
  const translations = p.translations || {};
  const cards = [];
  for (const [lang, t] of Object.entries(translations)) {
    for (const unit of t.uncertain || []) cards.push(uncertainUnitHtml(p, lang, unit));
  }
  if (!cards.length) return '<p class="hint"><span class="tag ok">Geen onzekere vertalingen</span> Alle vertaaleenheden zijn betrouwbaar bevonden.</p>';
  return `<p class="hint">Deze fragmenten blokkeren de publicatiepoort tot ze zijn gecontroleerd. Bewerk de tekst en keur één fragment goed; daarna wordt uitsluitend dat fragment opnieuw verwerkt.</p>${cards.join('')}`;
}

function renderStep5(root) {
  const p = state.project;
  if (!p) { root.innerHTML = '<p class="hint">Maak eerst een project aan.</p>'; return; }
  if (p.analysis?.status !== 'ANALYZED') { root.innerHTML = '<p class="hint">Analyseer de video eerst.</p>'; return; }
  const translations = p.translations || {};
  const thumb = p.thumbnails || {};
  const langs = Object.keys(translations);
  root.innerHTML = `
    <h2>Voorbeeld en correcties</h2>
    <h3>Onzekere vertalingen direct bewerken en goedkeuren</h3>
    <div id="uncertain-box">${uncertainTranslationsHtml(p)}</div>
    <h3>Vertalingen en stappendeksten</h3>
    ${langs.length ? langs.map((lang) => {
      const t = translations[lang];
      return `<details ${lang === langs[0] ? 'open' : ''}><summary>${LANG_LABELS[lang] || lang} — provider ${esc(t.provider)} · ${t.uncertain?.length || 0} onzeker</summary>
        <table class="table"><thead><tr><th>#</th><th>Start</th><th>Tekst (aanpasbaar)</th></tr></thead><tbody>
        ${(t.steps || []).map((s, i) => `<tr><td>${s.number}</td><td>${fmtTime(s.start)}</td><td><textarea data-tr-step="${esc(lang)}:${i}" data-original="${esc(s.text)}">${esc(s.text)}</textarea>${s.manually_edited ? ' <span class="tag ok">eigen correctie</span>' : ''}${s.uncertain ? ' <span class="tag warn">vertaling onzeker — controleer</span>' : ''}</td></tr>`).join('')}
        </tbody></table>
        ${(t.uncertain || []).length ? `<p class="hint">Onzekere vertalingen: ${t.uncertain.map((u) => `<span class="tag warn">${esc((u.source_text || u.message || '').slice(0, 80))}</span>`).join('')}</p>` : ''}
      </details>`;
    }).join('') + '<button class="btn btn-secondary" id="btn-save-tr">Vertalingen opslaan</button>' : '<p class="hint">Nog geen vertalingen. Sla de talen op in stap 2 of start automatisch omzetten; vertalingen worden daarna automatisch aangemaakt.</p>'}

    <h3>Thumbnails (1280×720 horizontaal en 1080×1920 verticaal)</h3>
    <div class="grid-3">
      <label class="field">Frametijd (seconden)
        <input type="number" id="thumb-time" min="0" step="0.1" value="${thumb.frame_time ?? state.thumbs?.candidates?.[0]?.time ?? 1}">
      </label>
      ${(p.options.languages || ['nl']).filter((l) => l !== 'original').map((lang) => `<label class="field">Kop ${LANG_LABELS[lang]}
        <input type="text" id="thumb-head-${lang}" value="${esc(thumb.headlines?.[lang] || state.thumbs?.defaults?.headlines?.[lang] || '')}" maxlength="46">
      </label>`).join('')}
    </div>
    <div class="grid-3">
      ${(p.options.languages || ['nl']).filter((l) => l !== 'original').map((lang) => `<label class="field">Kicker ${LANG_LABELS[lang]}
        <input type="text" id="thumb-kick-${lang}" value="${esc(thumb.kickers?.[lang] || state.thumbs?.defaults?.kickers?.[lang] || '')}" maxlength="48">
      </label>`).join('')}
    </div>
    <div class="row">
      <button class="btn btn-primary" id="btn-thumbs">Thumbnails genereren</button>
      <span class="hint">${(state.thumbs?.candidates || []).map((c) => `${fmtTime(c.time)} (${esc(c.reason)})`).join(' · ')}</span>
    </div>
    ${(thumb.variants || []).length ? `<div class="thumb-grid">${thumb.variants.map((v) => `<div class="thumb-card">
      <img src="${fileUrl(p.id, pathRelative(p, v.file))}" alt="Thumbnail ${esc(v.variant)} ${esc(v.lang)}">
      <div class="cap">${esc(v.variant)} · ${esc(v.lang)} · ${v.width}×${v.height} · frame ${fmtTime(v.frame_time)}<br>${esc(v.headline)}</div>
      <a href="${fileUrl(p.id, pathRelative(p, v.file), true)}" class="hint">Download JPG</a>
    </div>`).join('')}</div>` : '<p class="hint" style="margin-top:8px">Nog geen thumbnails gegenereerd.</p>'}

    <h3>Commerciële preview (bestaande Video Commerce Engine)</h3>
    <button class="btn btn-secondary" id="btn-commerce">Beschrijvingen en productlinks vernieuwen</button>
    <div id="commerce-box" style="margin-top:8px">${renderCommerceBox()}</div>
    <div style="margin-top:10px">${costHtml(state.costs)}</div>`;

  async function saveTranslationPatch(patch, messagePrefix) {
    const data = await api('PUT', `/api/projects/${p.id}/translations`, { translations: patch, approved: true });
    state.project = data.project;
    state.previews = null;
    state.thumbs = null;
    const inv = data.invalidated || {};
    const parts = [];
    if (inv.project_renders?.length) parts.push(`volledige video`);
    if (inv.short_renders?.length) parts.push(`${inv.short_renders.length} Short-render(s)`);
    if (inv.thumbnails?.length) parts.push(`${inv.thumbnails.length} thumbnail(s)`);
    toast(`${messagePrefix}${parts.length ? ` Opnieuw verwerken: ${parts.join(', ')}.` : ' Geen renders opnieuw nodig; bestaande blijven hergebruikt.'}`);
    renderAll();
  }
  $$('[data-approve-uncertain]', root).forEach((btn) => btn.addEventListener('click', async () => {
    const card = btn.closest('.uncertain-card');
    const lang = card?.dataset.lang;
    const text = $('.uncertain-text', card)?.value.trim() || '';
    if (!text) { toast('Vul eerst een vertaling in.', true); return; }
    try {
      await saveTranslationPatch({
        [lang]: { units: [{ start: Number(card.dataset.start), end: Number(card.dataset.end), text }] }
      }, `Fragment goedgekeurd (${lang.toUpperCase()}).`);
    } catch (e) { toast(e.message, true); }
  }));
  $('#btn-save-tr', root)?.addEventListener('click', async () => {
    try {
      const patch = {};
      for (const lang of langs) {
        const changed = [];
        for (let i = 0; i < (translations[lang].steps || []).length; i += 1) {
          const s = translations[lang].steps[i];
          const area = $(`[data-tr-step="${lang}:${i}"]`, root);
          if (!area) continue;
          if (area.value.trim() === String(area.dataset.original || '').trim()) continue;
          changed.push({ number: s.number, text: area.value, start: s.start });
        }
        if (changed.length) patch[lang] = { steps: changed };
      }
      if (!Object.keys(patch).length) { toast('Geen gewijzigde fragmenten.'); return; }
      await saveTranslationPatch(patch, 'Gewijzigde fragmenten opgeslagen.');
    } catch (e) { toast(e.message, true); }
  });
  $('#btn-thumbs', root).addEventListener('click', async () => {
    try {
      const headlines = {};
      const kickers = {};
      for (const lang of (p.options.languages || ['nl']).filter((l) => l !== 'original')) {
        headlines[lang] = $(`#thumb-head-${lang}`, root)?.value || '';
        kickers[lang] = $(`#thumb-kick-${lang}`, root)?.value || '';
      }
      await api('POST', `/api/projects/${p.id}/thumbnails`, { frameTimes: { default: Number($('#thumb-time', root).value) }, headlines, kickers });
      state.thumbs = null;
      toast('Thumbnails in wachtrij.'); await loadJobs();
    } catch (e) { toast(e.message, true); }
  });
  $('#btn-commerce', root).addEventListener('click', async () => {
    try {
      const data = await api('GET', `/api/projects/${p.id}/commerce`);
      state.commerce = data.kit;
      $('#commerce-box', root).innerHTML = renderCommerceBox();
    } catch (e) { toast(e.message, true); }
  });
}

function pathRelative(project, file) {
  const norm = (value) => String(value || '').replace(/\\/g, '/');
  const base = norm(project.id);
  const f = norm(file);
  const idx = f.indexOf(`/projects/${base}/`);
  return idx >= 0 ? f.slice(idx + `/projects/${base}/`.length) : f.split('/').slice(-2).join('/');
}

function renderCommerceBox() {
  const kit = state.commerce;
  if (!kit) return '<p class="hint">Klik op “vernieuwen” om titels, beschrijvingen, hoofdstukken en geverifieerde productlinks te genereren met de bestaande Video Commerce Engine.</p>';
  const prodRows = (kit.products || []).map((pr) => `<tr><td>${esc(pr.part_number_display)}</td><td>${esc(pr.name)}</td><td>NL: ${(pr.markets?.NL?.active_offers || []).length} · DE: ${(pr.markets?.DE?.active_offers || []).length}</td><td>${esc(pr.compatibility_status || '')}</td></tr>`).join('');
  return `
    ${(kit.missing_offers || []).length ? `<p class="hint"><span class="tag warn">NEEDS_EVIDENCE</span> ${kit.missing_offers.map((m) => esc(m.part_number)).join(', ')} — geen kooplink, wel duurzame link.</p>` : ''}
    <table class="table"><thead><tr><th>Artikel</th><th>Naam</th><th>Actieve aanbiedingen</th><th>Compatibiliteit</th></tr></thead><tbody>${prodRows || '<tr><td colspan="4" class="hint">Geen producten gekoppeld.</td></tr>'}</tbody></table>
    <div class="grid-2">
      <div><h3>Titel NL</h3><pre class="output">${esc(kit.titles.nl.commercial)}\n\n${esc(kit.locales.nl.title)}</pre>
        <h3>Vastgezette reactie NL</h3><pre class="output">${esc(kit.pinned_comments.nl || '')}</pre>
        <h3>Hoofdstukken NL</h3><pre class="output">${esc(kit.chapters.nl || 'Onvoldoende stappen voor hoofdstukken (minimaal 3, startend bij 00:00).')}</pre></div>
      <div><h3>Titel DE</h3><pre class="output">${esc(kit.titles.de.commercial)}\n\n${esc(kit.locales.de.title)}</pre>
        <h3>Vastgezette reactie DE</h3><pre class="output">${esc(kit.pinned_comments.de || '')}</pre>
        <h3>Hoofdstukken DE</h3><pre class="output">${esc(kit.chapters.de || '—')}</pre></div>
    </div>
    <details><summary>Beschrijving NL</summary><pre class="output">${esc(kit.locales.nl?.description || '')}</pre></details>
    <details><summary>Beschrijving DE</summary><pre class="output">${esc(kit.locales.de?.description || '')}</pre></details>
    <details><summary>Beschrijving EN</summary><pre class="output">${esc(kit.locales.en?.description || '')}</pre></details>
    <details><summary>Gecombineerde beschrijving NL+DE</summary><pre class="output">${esc(kit.locales.combined?.description || '')}</pre></details>
    <p class="hint">VideoObject: ${kit.video_object_valid ? '<span class="tag ok">geldig met geverifieerde publicatiedatum</span>' : '<span class="tag warn">niet gegenereerd — alleen met een geverifieerde YouTube-publicatiedatum en -tijd</span>'}</p>`;
}

/* --------------------------- Playable previews ----------------------------- */
function renderPreviewSection(p) {
  if (!state.previews) return '<p class="hint">Voorbeelden laden…</p>';
  const previews = state.previews.previews || [];
  if (!previews.length) return '<p class="hint">Nog geen afspeelbare video\'s. Render eerst een video; daarna verschijnen hier voorbeelden met thumbnail, titel, beschrijving en kopieerknoppen.</p>';
  const gsc = state.previews.seo?.gsc || null;
  const gscHtml = gsc
    ? (gsc.available
      ? `<p class="hint">GSC-bron: ${esc(gsc.source || '')}${gsc.period ? ` (${esc(gsc.period)})` : ''} · ${gsc.matched?.length ? `relevante queries gebruikt: ${gsc.matched.map((m) => `<span class="tag">${esc(m.query)}</span>`).join('')}` : esc(gsc.note || 'geen relevante queries')}</p>`
      : `<p class="hint">GSC: ${esc(gsc.note || 'niet beschikbaar')}</p>`)
    : '';
  const cards = previews.map((v, idx) => `
    <div class="preview-card" data-preview-id="${esc(v.id)}">
      <div class="preview-thumb">${v.thumbnail ? `<img src="${fileUrl(p.id, v.thumbnail)}" alt="Thumbnail: ${esc(v.title)}">` : '<div class="preview-noimg">Geen thumbnail</div>'}</div>
      <div class="preview-body">
        <div class="row" style="justify-content:space-between">
          <strong>${v.kind === 'short' ? `Short ${esc(v.index)}` : 'Volledige video'} · ${esc(v.lang.toUpperCase())} · ${esc(v.channel?.site_label || '')}</strong>
          <span>${v.needs_review ? '<span class="tag warn">vertaling controleren</span>' : ''} ${v.audio?.measured ? `<span class="tag ${v.audio.ok ? 'ok' : 'warn'}">${esc(v.audio.integrated_lufs)} LUFS · piek ${esc(v.audio.true_peak_db)} dBFS</span>` : ''}</span>
        </div>
        <div class="hint">${v.width || '?'}×${v.height || '?'} · ${fmtTime(v.duration_seconds)}${v.audio?.measured ? ` · doel -16 LUFS` : ''}</div>
        <video controls preload="metadata" playsinline ${v.thumbnail ? `poster="${fileUrl(p.id, v.thumbnail)}"` : ''} src="${fileUrl(p.id, v.video)}"></video>
        <label class="field">Titel (${String(v.title || '').length}/100)
          <textarea readonly class="copy-field" data-copy-field="title:${idx}">${esc(v.title)}</textarea>
        </label>
        <label class="field">Beschrijving
          <textarea readonly class="copy-field" data-copy-field="description:${idx}">${esc(v.description)}</textarea>
        </label>
        <div class="row">
          <button class="btn btn-sm btn-primary" data-copy="title:${idx}">Kopieer titel</button>
          <button class="btn btn-sm btn-secondary" data-copy="description:${idx}">Kopieer beschrijving</button>
          ${(v.hashtags || []).length ? `<button class="btn btn-sm btn-secondary" data-copy="hashtags:${idx}">Kopieer hashtags</button>` : ''}
          <a class="btn btn-sm btn-ghost" href="${fileUrl(p.id, v.video, true)}">Download MP4</a>
        </div>
      </div>
    </div>`).join('');
  return `${gscHtml}<div class="preview-grid">${cards}</div>`;
}

function bindPreviewButtons(root) {
  $$('[data-copy]', root).forEach((btn) => btn.addEventListener('click', async () => {
    const [kind, idxRaw] = btn.dataset.copy.split(':');
    const entry = state.previews?.previews?.[Number(idxRaw)];
    if (!entry) return;
    const text = kind === 'hashtags' ? (entry.hashtags || []).join(' ') : (kind === 'title' ? entry.title : entry.description);
    await copyText(text || '', kind === 'title' ? 'Titel' : (kind === 'description' ? 'Beschrijving' : 'Hashtags'));
  }));
}

/* ------------------------------- Step 6 ----------------------------------- */
function renderStep6(root) {
  const p = state.project;
  if (!p) { root.innerHTML = '<p class="hint">Maak eerst een project aan.</p>'; return; }
  const renders = [...(p.renders || []), ...((p.shorts?.items || []).flatMap((s) => s.renders || []))].filter((r) => r.status === 'READY');
  const kindLabel = { 'vertical-long': 'verticale lange video → meerdere Shorts (max. 180 s)', 'short': 'verticale Short (≤ 180 s)', 'landscape-long': 'liggende lange video', 'clip': 'liggende clip' }[p.video_kind] || null;
  root.innerHTML = `
    <h2>Renderen</h2>
    ${kindLabel ? `<p class="hint">Videotype: ${esc(kindLabel)}</p>` : ''}
    ${p.analysis?.status !== 'ANALYZED' ? '<p class="hint">Analyseer de video eerst.</p>' : ''}
    <div class="grid-2">
      <div>
        <h3>Talen</h3>
        <div class="row">${(p.options.languages || []).map((l) => `<label class="check"><input type="checkbox" class="r-lang" value="${l}" checked> ${LANG_LABELS[l] || l}</label>`).join('')}</div>
        <h3>Formaten</h3>
        <div class="row">${(p.options.formats || []).map((f) => `<label class="check"><input type="checkbox" class="r-fmt" value="${f}" checked> ${FORMAT_LABELS[f] || f}</label>`).join('')}</div>
        <label class="check"><input type="checkbox" id="r-rerender"> Opnieuw renderen ook als de uitvoer al bestaat (anders resume/cache)</label>
      </div>
      <div>
        <p class="hint">De render gebruikt FFmpeg lokaal. Bestaande basis- en eindbestanden worden hergebruikt als de invoer niet is gewijzigd. Een onderbroken render hervat vanaf de laatste voltooide stap.</p>
        <p class="hint">Encoder: ${esc(state.status?.tools?.selected_encoder || '—')} · hardwareversnelling: ${Object.entries(state.status?.tools?.hardware || {}).filter(([, v]) => v).map(([k]) => k).join(', ') || 'niet beschikbaar'}</p>
        <button class="btn btn-primary" id="btn-render" ${p.analysis?.status === 'ANALYZED' && p.source?.file ? '' : 'disabled'}>Render starten</button>
      </div>
    </div>
    <h3>Renderresultaten (${renders.length})</h3>
    ${renders.length ? `<div class="render-grid">${renders.map((r) => `<div class="render-card">
      <strong>${esc(r.label || `${LANG_LABELS[r.lang] || r.lang} · ${FORMAT_LABELS[r.format] || r.format}`)}</strong>
      <div class="hint">${r.width}×${r.height} · ${fmtTime(r.duration)} · ${fmtBytes(r.size_bytes)} · ${esc(r.encoder || '')} · ${fmtDate(r.created_at)}</div>
      <video controls preload="metadata" src="${fileUrl(p.id, pathRelative(p, r.file))}"></video>
      <div class="checks">
        <span class="tag ${r.checks?.av_sync?.ok ? 'ok' : 'warn'}">sync: ${r.checks?.av_sync?.ok ? `ok (${r.checks.av_sync.drift_ms} ms)` : esc(r.checks?.av_sync?.message || 'onbekend')}</span>
        <span class="tag ${r.checks?.readability?.ok ? 'ok' : 'warn'}">leesbaarheid: ${r.checks?.readability?.ok ? 'ok' : 'aandacht'}</span>
        ${r.checks?.audio?.measured ? `<span class="tag ${r.checks.audio.ok ? 'ok' : 'warn'}">audio: ${esc(r.checks.audio.integrated_lufs)} LUFS · piek ${esc(r.checks.audio.true_peak_db)} dBFS</span>` : ''}
        ${r.checks?.readability?.warnings?.map((w) => `<span class="tag warn">${esc(w)}</span>`).join('')}
      </div>
      <div class="row" style="margin-top:6px">
        <a href="${fileUrl(p.id, pathRelative(p, r.file), true)}">Download MP4</a>
        <a href="${fileUrl(p.id, pathRelative(p, r.srt_file))}" target="_blank">SRT</a>
        <a href="${fileUrl(p.id, pathRelative(p, r.vtt_file))}" target="_blank">VTT</a>
        ${r.trailer_file ? `<a href="${fileUrl(p.id, pathRelative(p, r.trailer_file), true)}">Trailer</a>` : ''}
      </div>
      <details><summary>Stappen en tijdlijn</summary><pre class="output">${esc((r.steps || []).map((s) => `${fmtTime(s.start)}–${fmtTime(s.end)} ${s.text}`).join('\n'))}\n\nVerwijderde stiltes: ${r.timeline?.removed_seconds ?? 0}s · totaal ${fmtTime(r.timeline?.total_duration || 0)}</pre></details>
    </div>`).join('')}</div>` : '<p class="hint">Nog geen renders.</p>'}
    <h3>Afspeelbare voorbeelden per video</h3>
    <p class="hint">Per video en Short: afspeelbare video, thumbnail, titel, beschrijving en knoppen om titel, beschrijving en hashtags te kopiëren.</p>
    <div id="preview-section">${renderPreviewSection(p)}</div>`;

  bindPreviewButtons(root);
  $('#btn-render', root).addEventListener('click', async () => {
    try {
      const preview = await api('GET', `/api/cost-preview?project=${p.id}`);
      const languages = $$('.r-lang', root).filter((c) => c.checked).map((c) => c.value);
      const formats = $$('.r-fmt', root).filter((c) => c.checked).map((c) => c.value);
      if (!languages.length || !formats.length) { toast('Kies talen en formaten.', true); return; }
      let confirmPaid = false;
      if (preview.external_services?.length && preview.total_estimated_usd > 0) {
        confirmPaid = confirm(`Geschatte externe kosten: $${preview.total_estimated_usd.toFixed(4)}. Doorgaan?`);
        if (!confirmPaid) return;
      }
      await api('POST', `/api/projects/${p.id}/render`, { languages, formats, rerender: $('#r-rerender', root).checked, confirmPaidCalls: confirmPaid });
      toast('Render in wachtrij.'); await loadJobs();
    } catch (e) { toast(e.message, true); }
  });
}

/* ------------------------------- Step 7 ----------------------------------- */
function renderStep7(root) {
  const p = state.project;
  if (!p) { root.innerHTML = '<p class="hint">Maak eerst een project aan.</p>'; return; }
  const pkg = p.package;
  const pub = p.publish || {};
  const allReady = [...(p.renders || []), ...((p.shorts?.items || []).flatMap((s) => s.renders || []))].some((r) => r.status === 'READY');
  const hasThumbs = Boolean(p.thumbnails?.variants?.length) || (p.shorts?.items || []).some((s) => Object.keys(s.thumbnails || {}).length > 0);
  const readiness = p.publication_readiness || null;
  const readinessHtml = readiness ? `
    <p><span class="tag ${readiness.publication_ready ? 'ok' : 'warn'}">${readiness.publication_ready ? 'publicatieklaar' : 'niet publicatieklaar'}</span>
    ${readiness.publication_ready ? '' : `
      <ul class="hint">${(readiness.blockers || []).map((b) => `<li><strong>${esc(b.code)}</strong>: ${esc(b.message || '')}</li>`).join('')}</ul>`}</p>` : '<p class="hint">Publicatiestatus verschijnt nadat het pakket is geëxporteerd.</p>';
  const shorts = p.shorts?.items || [];
  const shortsHtml = shorts.length ? `
    <h3>Shorts (${shorts.length})</h3>
    <table class="table"><thead><tr><th>#</th><th>Bron</th><th>Titels</th><th>Video</th></tr></thead><tbody>
      ${shorts.map((s) => `<tr><td>${s.index}</td><td>${fmtTime(s.start)}–${fmtTime(s.end)} (${fmtTime(s.total_duration)})</td><td>${Object.entries(s.localization || {}).map(([l, loc]) => `<div><strong>${esc(l.toUpperCase())}:</strong> ${esc(loc.title)}${loc.needs_review ? ' <span class="tag warn">controle</span>' : ''}</div>`).join('')}</td><td>${(s.renders || []).map((r) => `<a href="${fileUrl(p.id, pathRelative(p, r.file))}" target="_blank">${esc(r.lang)}</a>`).join(' · ')}</td></tr>`).join('')}
    </tbody></table>` : '';
  root.innerHTML = `
    <h2>Exporteren en publiceren</h2>
    <h3>Publicatiestatus</h3>
    ${readinessHtml}
    <h3>Afspeelbare voorbeelden per video</h3>
    <div class="row"><button class="btn btn-sm btn-secondary" id="btn-preview-refresh">Voorbeelden vernieuwen</button></div>
    <div id="preview-section">${renderPreviewSection(p)}</div>
    ${shortsHtml}
    <h3>Publicatiepakket</h3>
    <div class="row">
      <button class="btn btn-primary" id="btn-package" ${allReady && hasThumbs ? '' : 'disabled'}>Exporteer publicatiepakket</button>
      ${pkg ? `<span class="hint">Map: <code>${esc(pkg.dir)}</code> · ${pkg.file_count} bestanden · ${fmtDate(pkg.created_at)}</span>` : '<span class="hint">Render en thumbnails zijn nodig voordat je kunt exporteren.</span>'}
    </div>
    ${pkg ? `<table class="table"><thead><tr><th>Bestand</th><th>Openen</th></tr></thead><tbody>
      ${pkg.files.map((f) => `<tr><td>${esc(f)}</td><td><a href="${fileUrl(p.id, `package/${f}`)}" target="_blank">openen</a> · <a href="${fileUrl(p.id, `package/${f}`, true)}">download</a></td></tr>`).join('')}
    </tbody></table>` : ''}

    <h3>Registratie in het bestaande Video Commerce Dashboard (na daadwerkelijke YouTube-publicatie)</h3>
    <p class="hint">Automatische publicatie op YouTube is niet ingebouwd; jij keurt goed en publiceert zelf. Vul de echte publicatiedatum en -tijd in uit YouTube Studio. Alleen met een geverifieerde datum en tijd wordt een VideoObject gegenereerd.</p>
    <div class="grid-2">
      <label class="field">YouTube-URL van de gepubliceerde video
        <input type="text" id="pub-url" value="${esc(pub.youtube_url || p.source?.metadata?.url || '')}" placeholder="https://www.youtube.com/watch?v=...">
      </label>
      <label class="field">Geverifieerde publicatiedatum en -tijd (ISO 8601 met tijdzone, bijv. 2026-12-31T14:00:00+01:00)
        <input type="text" id="pub-date" value="${esc(pub.published_at || '')}" placeholder="2026-12-31T14:00:00+01:00">
      </label>
    </div>
    <label class="check"><input type="checkbox" id="pub-confirm" ${pub.published ? 'checked' : ''}> De video is daadwerkelijk op YouTube gepubliceerd en de datum/tijd hierboven zijn geverifieerd.</label>
    <button class="btn btn-secondary" id="btn-publish">Registreren na publicatie</button>
    ${pub.published ? `<p style="margin-top:8px"><span class="tag ok">gepubliceerd</span> ${esc(pub.youtube_url || '')} · ${esc(pub.published_at || '')} · dashboard: ${esc(pub.dashboard_registration?.message || (pub.registered_at ? 'geregistreerd' : 'nog niet geregistreerd'))}</p>` : ''}
    ${pub.video_object_valid ? `<details open><summary>VideoObject (gevalideerd)</summary><pre class="output">${esc(JSON.stringify(pub.video_object, null, 2))}</pre></details>` : '<p class="hint">VideoObject nog niet beschikbaar zonder geverifieerde publicatiedatum en -tijd.</p>'}
    ${pub.registration_payload ? `<details><summary>Registratiepayload voor het dashboard</summary><pre class="output">${esc(JSON.stringify(pub.registration_payload, null, 2))}</pre></details>` : ''}`;

  bindPreviewButtons(root);
  $('#btn-preview-refresh', root)?.addEventListener('click', async () => {
    try {
      state.previews = null; state.previewsProject = null; state.previewsLoadingFor = null;
      const data = await api('GET', `/api/projects/${p.id}/previews`);
      state.previews = data;
      state.previewsProject = `${p.id}:${p.updated_at || ''}`;
      renderStep();
    } catch (e) { toast(e.message, true); }
  });
  $('#btn-package', root)?.addEventListener('click', async () => {
    try { await api('POST', `/api/projects/${p.id}/package`, {}); toast('Publicatiepakket in wachtrij.'); await loadJobs(); } catch (e) { toast(e.message, true); }
  });
  $('#btn-publish', root)?.addEventListener('click', async () => {
    try {
      const data = await api('POST', `/api/projects/${p.id}/publish`, {
        youtube_url: $('#pub-url', root).value.trim(),
        published_at: $('#pub-date', root).value.trim(),
        confirmed: $('#pub-confirm', root).checked
      });
      toast(data.ok ? `Registratie: ${data.code || 'gelukt'}` : `Niet geregistreerd: ${data.code || data.message}`);
      await loadProject(p.id);
    } catch (e) {
      const payload = e.payload || {};
      banner(payload.message || e.message, 'error');
      toast(payload.message || e.message, true);
    }
  });
}

function renderStep() {
  const root = $('#step-panel');
  if (!root) return;
  if (state.step === 1) renderStep1(root);
  else if (state.step === 2) renderStep2(root);
  else if (state.step === 3) renderStep3(root);
  else if (state.step === 4) renderStep4(root);
  else if (state.step === 5) renderStep5(root);
  else if (state.step === 6) renderStep6(root);
  else if (state.step === 7) renderStep7(root);
}

/* --------------------------- Settings / brand ----------------------------- */
function openSettingsDialog() {
  const dlg = $('#settings-dialog');
  const box = $('#settings-fields');
  const s = state.status?.settings || {};
  const secrets = state.status?.secrets || {};
  box.innerHTML = `
    <h3>Lokale hulpmiddelen</h3>
    <div class="grid-2">
      <label class="field">FFmpeg-pad (leeg = automatisch) <input type="text" id="set-ffmpeg" value="${esc(s.ffmpegPath || '')}"></label>
      <label class="field">ffprobe-pad (leeg = automatisch) <input type="text" id="set-ffprobe" value="${esc(s.ffprobePath || '')}"></label>
      <label class="field">Hardwareversnelling
        <select id="set-hw">${['auto', 'nvenc', 'qsv', 'amf', 'libx264'].map((v) => `<option value="${v}" ${s.hwAccel === v ? 'selected' : ''}>${v}</option>`).join('')}</select>
      </label>
      <label class="field">Output fps <input type="number" id="set-fps" value="${s.outputFps}" min="24" max="60"></label>
      <label class="field">Video CRF/kwaliteit <input type="number" id="set-crf" value="${s.videoCrf}" min="16" max="30"></label>
      <label class="field">Whisper CLI-pad <input type="text" id="set-wbin" value="${esc(s.whisperBinary || '')}" placeholder="whisper-cli of C:\\tools\\whisper\\main.exe"></label>
      <label class="field">Whisper-modelbestand <input type="text" id="set-wmodel" value="${esc(s.whisperModel || '')}" placeholder="ggml-small.bin"></label>
      <label class="field">Transcriptieprovider
        <select id="set-trans">${['local', 'openai', 'none'].map((v) => `<option value="${v}" ${s.transcriptionProvider === v ? 'selected' : ''}>${v}</option>`).join('')}</select>
      </label>
      <label class="field">OCR-talen (komma) <input type="text" id="set-ocr" value="${esc((s.ocrLanguages || []).join(','))}"></label>
      <label class="field">OCR-interval (s) <input type="number" id="set-ocrint" value="${s.ocrIntervalSeconds}" step="0.5" min="0.5"></label>
    </div>
    <h3>AI-diensten (configureerbaar)</h3>
    <div class="grid-2">
      <label class="field">Vertaalprovider
        <select id="set-trprov">${['local-ai', 'glossary', 'openai', 'libretranslate', 'manual'].map((v) => `<option value="${v}" ${s.translationProvider === v ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <span class="hint">local-ai = lokale OPUS-MT-vertaling (EN/NL/DE, geen externe kosten); glossary = alleen woordenlijst.</span>
      </label>
      <label class="field">OpenAI-compatibele basis-URL <input type="text" id="set-base" value="${esc(s.llmBaseUrl || '')}"></label>
      <label class="field">LLM-model <input type="text" id="set-model" value="${esc(s.llmModel || '')}"></label>
      <label class="field">LibreTranslate-URL <input type="text" id="set-libre" value="${esc(s.libretranslateUrl || '')}"></label>
      <label class="field">TTS-provider
        <select id="set-tts">${['none', 'piper', 'windows-sapi', 'openai', 'openai-compatible'].map((v) => `<option value="${v}" ${s.ttsProvider === v ? 'selected' : ''}>${v}</option>`).join('')}</select>
      </label>
      <label class="field">TTS-stem <input type="text" id="set-ttsvoice" value="${esc(s.ttsVoice || '')}"></label>
      <label class="field">TTS-model <input type="text" id="set-ttsmodel" value="${esc(s.ttsModel || '')}"></label>
      <label class="field">Piper-pad (leeg = automatisch) <input type="text" id="set-piper" value="${esc(s.piperBinary || '')}"></label>
      <label class="field">Piper-stem NL (.onnx, leeg = automatisch) <input type="text" id="set-piper-nl" value="${esc(s.piperVoices?.nl || '')}"></label>
      <label class="field">Piper-stem DE (.onnx, leeg = automatisch) <input type="text" id="set-piper-de" value="${esc(s.piperVoices?.de || '')}"></label>
      <label class="field">Piper-stem EN (.onnx, leeg = automatisch) <input type="text" id="set-piper-en" value="${esc(s.piperVoices?.en || '')}"></label>
      <label class="field">Windows-stem NL (SAPI, leeg = automatisch) <input type="text" id="set-sapi-nl" value="${esc(s.sapiVoices?.nl || '')}"></label>
      <label class="field">Windows-stem DE (SAPI) <input type="text" id="set-sapi-de" value="${esc(s.sapiVoices?.de || '')}"></label>
      <label class="field">Windows-stem EN (SAPI) <input type="text" id="set-sapi-en" value="${esc(s.sapiVoices?.en || '')}"></label>
      <label class="field">Prijs transcriptie ($/minuut) <input type="number" id="set-cost-tr" value="${s.transcribeCostPerMinuteUsd}" step="0.001"></label>
      <label class="field">Prijs vertaling ($/1M tokens) <input type="number" id="set-cost-tl" value="${s.translateCostPerMillionTokensUsd}" step="0.01"></label>
      <label class="field">Prijs TTS ($/1M tekens) <input type="number" id="set-cost-tts" value="${s.ttsCostPerMillionCharsUsd}" step="0.1"></label>
    </div>
    <h3>YouTube-import en dashboard</h3>
    <div class="grid-2">
      <label class="check"><input type="checkbox" id="set-ytdlp" ${s.ytDlpEnabled ? 'checked' : ''}> yt-dlp gebruiken voor toegestane eigen video's (geen omzeiling)</label>
      <label class="field">yt-dlp-pad <input type="text" id="set-ytdlp-path" value="${esc(s.ytDlpPath || 'yt-dlp')}"></label>
      <label class="field">Dashboard-URL <input type="text" id="set-dash" value="${esc(s.dashboardBaseUrl || '')}"></label>
      <label class="check"><input type="checkbox" id="set-confirm" ${s.confirmExternalCosts ? 'checked' : ''}> Externe kosten altijd vooraf bevestigen</label>
    </div>
    <h3>API-sleutels (lokaal opgeslagen in secrets.env, nooit in GitHub of rapporten)</h3>
    <div class="grid-2">
      <label class="field">OPENAI_API_KEY ${secrets.OPENAI_API_KEY?.configured ? '<span class="tag ok">ingesteld</span>' : '<span class="tag warn">niet ingesteld</span>'}
        <input type="password" id="sec-openai" placeholder="laat leeg om niet te wijzigen">
      </label>
      <label class="field">YOUTUBE_API_KEY ${secrets.YOUTUBE_API_KEY?.configured ? '<span class="tag ok">ingesteld</span>' : '<span class="tag warn">niet ingesteld</span>'}
        <input type="password" id="sec-yt" placeholder="laat leeg om niet te wijzigen">
      </label>
      <label class="field">DASHBOARD_ADMIN_KEY ${secrets.DASHBOARD_ADMIN_KEY?.configured ? '<span class="tag ok">ingesteld</span>' : '<span class="tag warn">niet ingesteld</span>'}
        <input type="password" id="sec-dash" placeholder="laat leeg om niet te wijzigen">
      </label>
      <label class="field">LIBRETRANSLATE_API_KEY ${secrets.LIBRETRANSLATE_API_KEY?.configured ? '<span class="tag ok">ingesteld</span>' : '<span class="tag warn">niet ingesteld</span>'}
        <input type="password" id="sec-libre" placeholder="laat leeg om niet te wijzigen">
      </label>
    </div>
    <p class="hint">Datamap: <code>${esc(state.status?.data_dir || '')}</code> · FFmpeg: ${esc(state.status?.tools?.ffmpeg_version || 'niet gevonden')} · Encoder: ${esc(state.status?.tools?.selected_encoder || '—')}</p>
    <p class="hint">Lokale stemmen: Piper ${state.status?.tts?.piper?.available ? 'beschikbaar' : 'niet gevonden'} (NL ${state.status?.tts?.piper?.voices?.nl ? '✓' : '—'}, DE ${state.status?.tts?.piper?.voices?.de ? '✓' : '—'}, EN ${state.status?.tts?.piper?.voices?.en ? '✓' : '—'}) · Windows-stemmen: ${state.status?.tts?.windows_sapi?.available ? `${(state.status?.tts?.windows_sapi?.voices || []).length} gevonden` : 'niet beschikbaar (geen Windows)'}. Whisper: ${esc(s.whisperBinary || 'niet ingesteld')} / ${esc(s.whisperModel || 'geen model')}.</p>`;
  dlg.showModal();
  $('#btn-save-settings').onclick = async () => {
    try {
      const settingsPatch = {
        ffmpegPath: $('#set-ffmpeg').value.trim(),
        ffprobePath: $('#set-ffprobe').value.trim(),
        hwAccel: $('#set-hw').value,
        outputFps: Number($('#set-fps').value),
        videoCrf: Number($('#set-crf').value),
        whisperBinary: $('#set-wbin').value.trim(),
        whisperModel: $('#set-wmodel').value.trim(),
        transcriptionProvider: $('#set-trans').value,
        ocrLanguages: $('#set-ocr').value.split(',').map((v) => v.trim()).filter(Boolean),
        ocrIntervalSeconds: Number($('#set-ocrint').value),
        translationProvider: $('#set-trprov').value,
        llmBaseUrl: $('#set-base').value.trim(),
        llmModel: $('#set-model').value.trim(),
        libretranslateUrl: $('#set-libre').value.trim(),
        ttsProvider: $('#set-tts').value,
        ttsVoice: $('#set-ttsvoice').value.trim(),
        ttsModel: $('#set-ttsmodel').value.trim(),
        piperBinary: $('#set-piper').value.trim(),
        piperVoices: {
          nl: $('#set-piper-nl').value.trim(),
          de: $('#set-piper-de').value.trim(),
          en: $('#set-piper-en').value.trim()
        },
        sapiVoices: {
          nl: $('#set-sapi-nl').value.trim(),
          de: $('#set-sapi-de').value.trim(),
          en: $('#set-sapi-en').value.trim()
        },
        transcribeCostPerMinuteUsd: Number($('#set-cost-tr').value),
        translateCostPerMillionTokensUsd: Number($('#set-cost-tl').value),
        ttsCostPerMillionCharsUsd: Number($('#set-cost-tts').value),
        ytDlpEnabled: $('#set-ytdlp').checked,
        ytDlpPath: $('#set-ytdlp-path').value.trim(),
        dashboardBaseUrl: $('#set-dash').value.trim(),
        confirmExternalCosts: $('#set-confirm').checked
      };
      await api('PUT', '/api/settings', { settings: settingsPatch });
      const secretPatch = {};
      for (const [id, key] of [['#sec-openai', 'OPENAI_API_KEY'], ['#sec-yt', 'YOUTUBE_API_KEY'], ['#sec-dash', 'DASHBOARD_ADMIN_KEY'], ['#sec-libre', 'LIBRETRANSLATE_API_KEY']]) {
        const value = $(id).value.trim();
        if (value) secretPatch[key] = value;
      }
      if (Object.keys(secretPatch).length) await api('PUT', '/api/settings/secrets', { secrets: secretPatch });
      await loadStatus();
      dlg.close();
      toast('Instellingen opgeslagen.');
      renderAll();
    } catch (e) { toast(e.message, true); }
  };
  $('#btn-refresh-tools').onclick = async () => {
    try { await api('POST', '/api/settings/tools/refresh', {}); await loadStatus(); toast('Hulpmiddelen opnieuw gecontroleerd.'); } catch (e) { toast(e.message, true); }
  };
}

function openJsonEditor(title, value, onSave) {
  const dlg = document.createElement('dialog');
  dlg.className = 'dialog';
  dlg.innerHTML = `<form method="dialog" class="dialog-body">
    <h2>${esc(title)}</h2>
    <textarea id="json-editor" style="min-height:420px;font-family:monospace">${esc(JSON.stringify(value, null, 2))}</textarea>
    <div class="dialog-actions"><button type="button" class="btn btn-primary" id="json-save">Opslaan</button><button type="submit" class="btn btn-ghost">Annuleren</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector('#json-save').addEventListener('click', async () => {
    try {
      const parsed = JSON.parse(dlg.querySelector('#json-editor').value);
      await onSave(parsed);
      dlg.close(); dlg.remove();
    } catch (e) { toast(`JSON ongeldig: ${e.message}`, true); }
  });
  dlg.addEventListener('close', () => dlg.remove());
}

/* -------------------------------- Wiring ---------------------------------- */
async function init() {
  $('#btn-new-project').addEventListener('click', () => { state.project = null; state.step = 1; renderAll(); });
  $('#btn-auto').addEventListener('click', startAuto);
  try {
    await loadStatus();
    await loadJobs();
    await loadProjects();
    if (!state.project && state.projects[0]) await selectProject(state.projects[0].id);
    else renderAll();
  } catch (e) {
    banner(`Kon de Video Studio niet initialiseren: ${e.message}`, 'error');
  }
  setInterval(() => { loadJobs().catch(() => {}); }, 1800);
  setInterval(() => { if (state.jobs.some((j) => j.status === 'running') && state.project) loadProject(state.project.id).catch(() => {}); }, 4000);
}

let thumbsLoadedFor = null;
const originalRenderStep = renderStep;
renderStep = function patchedRenderStep() {
  if (state.step === 5 && state.project && thumbsLoadedFor !== state.project.id) {
    thumbsLoadedFor = state.project.id;
    ensureThumbData().then(() => { if (state.step === 5) originalRenderStep(); }).catch(() => {});
  }
  if ((state.step === 6 || state.step === 7) && state.project) {
    const p = state.project;
    const key = `${p.id}:${p.updated_at || ''}`;
    if (state.previewsProject !== key && state.previewsLoadingFor !== key) {
      state.previewsLoadingFor = key;
      api('GET', `/api/projects/${p.id}/previews`).then((data) => {
        state.previews = data;
        state.previewsProject = key;
        if (state.project?.id === p.id && (state.step === 6 || state.step === 7)) originalRenderStep();
      }).catch(() => { state.previewsLoadingFor = null; });
    }
  }
  originalRenderStep();
};

init();
