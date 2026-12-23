/**
 * src/parts/PartsListPageControls.js
 * Phase 137 — shared browser controls for the personal parts list, Parts Watch
 * and personal maintenance tasks. Browser-safe ES module. No account, no
 * tracking without consent, no pop-ups. All personal data stays local.
 */

import {
  PART_STATUS,
  PART_COMPATIBILITY,
  WATCH_STATUS,
  WATCH_TRANSITION,
  PERSONAL_PARTS_STORAGE_KEY,
  PARTS_WATCH_STORAGE_KEY,
  addSavedPart,
  updateSavedPart,
  removeSavedPart,
  loadSavedParts,
  summarizeSavedParts,
  addToWatchlist,
  removeFromWatchlist,
  loadWatchlist,
  evaluateWatchAvailability,
  getPendingWatchNotifications,
  markWatchNotificationSeen,
  shouldRecordDemandAction,
  exportPersonalPartsBackup,
  importPersonalPartsBackup
} from '/src/parts/PersonalPartsList.js';
import { loadDossiers } from '/src/components/MachineDossierManager.js';
import { buildMachineGarageCalendarIcs, buildPersonalTasksIcs } from '/src/passport/MachineGarage.js';

const PERSONAL_TASKS_KEY = 'stihl_machinegarage_personal_tasks_v1';
const MAX_PERSONAL_TASKS = 100;
const MAX_PERSONAL_TASK_LABEL = 140;

const IS_GERMAN = (() => {
  try {
    const lang = document.documentElement.lang || '';
    if (lang.toLowerCase().startsWith('de')) return true;
    if (window.__STIHL_PASSPORT_LOCALE__ && String(window.__STIHL_PASSPORT_LOCALE__).toLowerCase().startsWith('de')) return true;
    return window.location.pathname === '/de' || window.location.pathname.startsWith('/de/');
  } catch {
    return false;
  }
})();
const MARKET = IS_GERMAN ? 'DE' : 'NL';

const TXT = IS_GERMAN ? {
  save: 'Teil merken',
  saved: 'Gemerkt ✓',
  watch: 'Teil beobachten',
  watching: 'Wird beobachtet ✓',
  saveAria: 'Dieses Teil lokal in Meine Maschinengarage speichern',
  watchAria: 'Dieses Teil lokal beobachten, bis eine geprüfte Kaufoption verfügbar ist',
  saveOk: 'Lokal gespeichert. Ein gemerktes Teil ist nicht automatisch kompatibel.',
  saveDup: 'Dieses Teil ist für diese Maschine bereits gespeichert.',
  watchOk: 'Wird lokal beobachtet. Wir prüfen die bestehende Angebotslage bei Ihrem nächsten Besuch.',
  watchDup: 'Dieses Teil wird bereits beobachtet.',
  partsTitle: 'Meine Teileliste & Teile-Watch',
  partsLead: 'Speichern Sie Teile pro Maschine, verfolgen Sie fehlende Teile und planen Sie eigene Wartungsschritte. Alles bleibt lokal auf diesem Gerät.',
  savedTitle: 'Gespeicherte Teile',
  savedEmpty: 'Noch keine Teile gespeichert. Nutzen Sie „Teil merken“ auf Modell-, Teile- oder Teilenummer-Seiten.',
  watchTitle: 'Teile-Watch (nicht kaufbare Teile)',
  watchEmpty: 'Keine beobachteten Teile. Nutzen Sie „Teil beobachten“ bei Teilen ohne geprüfte Kaufoption.',
  notificationsTitle: 'Lokale Meldungen zu beobachteten Teilen',
  notificationSeen: 'Als gelesen markieren',
  remove: 'Entfernen',
  qty: 'Menge',
  note: 'Persönliche Notiz (nur lokal)',
  noteSave: 'Notiz speichern',
  noteSaved: 'Notiz lokal gespeichert.',
  added: 'Hinzugefügt',
  compat: 'Kompatibilität',
  compatConfirmed: 'Kompatibel (durch Fitment belegt)',
  compatUnproven: 'Nicht für dieses Modell belegt',
  compatNoMachine: 'Keine Maschine ausgewählt',
  status: 'Status',
  statusSaved: 'Gemerkt',
  statusPurchased: 'Gekauft',
  statusReceived: 'Erhalten',
  statusInstalled: 'Eingebaut',
  markPurchased: 'Als gekauft markieren',
  markReceived: 'Als erhalten markieren',
  markInstalled: 'Als eingebaut markieren',
  availability: 'Kaufoption',
  avAvailable: 'Geprüfte Kaufoption im Markt verfügbar',
  avNotAvailable: 'Keine geprüfte Kaufoption im Markt',
  avNeedsEvidence: 'Kandidat – Nachweis fehlt (NEEDS_EVIDENCE)',
  avNotMeasured: 'Kaufoption nicht gemessen',
  openPart: 'Teileseite öffnen',
  watchNoOffer: 'Keine geprüfte Kaufoption',
  watchNeedsEvidence: 'Nachweis fehlt (NEEDS_EVIDENCE)',
  watchAvailable: 'Verfügbar',
  watchNoLonger: 'Nicht mehr verfügbar',
  transFirst: 'Erste geprüfte Kaufoption verfügbar',
  transNewSupplier: 'Neuer Lieferant verfügbar',
  transAdditional: 'Zusätzliches Angebot verfügbar',
  transWithdrawn: 'Angebot zurückgezogen',
  transExpired: 'Angebot abgelaufen',
  tasksTitle: 'Eigene Wartungsaufgaben',
  tasksLead: 'Eigene Erinnerungen, getrennt von offiziell dokumentierten Wartungsintervallen. Nur Modell- und Fitment-Daten werden verwendet; keine erfundenen Intervalle.',
  taskLabel: 'Aufgabe',
  taskDate: 'Geplantes Datum',
  taskMachine: 'Maschine (optional)',
  taskAdd: 'Aufgabe hinzufügen',
  taskComplete: 'Als erledigt markieren',
  taskCost: 'Kosten (EUR, optional)',
  taskDone: 'Erledigt',
  taskPlanned: 'Geplant',
  taskRemove: 'Entfernen',
  taskEmpty: 'Noch keine eigenen Wartungsaufgaben.',
  taskUserBadge: 'Eigene Erinnerung – kein offizielles Intervall',
  taskHistory: 'Wartungshistorie & Kosten',
  taskHistoryEmpty: 'Noch keine abgeschlossenen Aufgaben.',
  taskTotalCost: 'Gesamtkosten erledigter Aufgaben',
  taskOpenParts: 'Offene gemerkte Teile',
  taskIcs: 'Eigene Aufgaben als .ics exportieren',
  taskIcsDossier: 'Maschinenkalender (.ics) exportieren',
  backupExport: 'Lokale Sicherung exportieren',
  backupImport: 'Sicherung importieren',
  backupImportOk: 'Sicherung importiert.',
  backupImportErr: 'Sicherung konnte nicht importiert werden.',
  watchCheckError: 'Angebotsprüfung derzeit nicht verfügbar.',
  compatibilityNote: 'Gemerkt bedeutet nie automatisch kompatibel. Maßgeblich sind die belegten Fitments.',
  offerNote: 'Keine Vorrats-, Lieferzeit- oder Preisversprechen. Status basiert ausschließlich auf dem bestehenden ACTIVE-/Buyable-Register.'
} : {
  save: 'Onderdeel bewaren',
  saved: 'Bewaard ✓',
  watch: 'Onderdeel volgen',
  watching: 'Wordt gevolgd ✓',
  saveAria: 'Dit onderdeel lokaal bewaren in Mijn Machinegarage',
  watchAria: 'Dit onderdeel lokaal volgen tot een geverifieerde koopmogelijkheid beschikbaar is',
  saveOk: 'Lokaal bewaard. Bewaard betekent nooit automatisch compatibel.',
  saveDup: 'Dit onderdeel staat al voor deze machine in je lijst.',
  watchOk: 'Wordt lokaal gevolgd. We controleren de bestaande aanbiedingslage bij je volgende bezoek.',
  watchDup: 'Dit onderdeel wordt al gevolgd.',
  partsTitle: 'Mijn onderdelenlijst & Parts Watch',
  partsLead: 'Bewaar onderdelen per machine, volg ontbrekende onderdelen en plan je eigen onderhoud. Alles blijft lokaal op dit apparaat.',
  savedTitle: 'Bewaarde onderdelen',
  savedEmpty: 'Nog geen onderdelen bewaard. Gebruik “Onderdeel bewaren” op model-, onderdelen- of onderdeelnummerpagina’s.',
  watchTitle: 'Parts Watch (niet-koopbare onderdelen)',
  watchEmpty: 'Geen gevolgde onderdelen. Gebruik “Onderdeel volgen” bij onderdelen zonder geverifieerde koopmogelijkheid.',
  notificationsTitle: 'Lokale meldingen over gevolgde onderdelen',
  notificationSeen: 'Markeer als gelezen',
  remove: 'Verwijderen',
  qty: 'Aantal',
  note: 'Persoonlijke notitie (alleen lokaal)',
  noteSave: 'Notitie opslaan',
  noteSaved: 'Notitie lokaal opgeslagen.',
  added: 'Toegevoegd',
  compat: 'Compatibiliteit',
  compatConfirmed: 'Compatibel (bewezen fitment)',
  compatUnproven: 'Niet bewezen voor dit model',
  compatNoMachine: 'Geen machine gekozen',
  status: 'Status',
  statusSaved: 'Bewaard',
  statusPurchased: 'Aangeschaft',
  statusReceived: 'Ontvangen',
  statusInstalled: 'Gemonteerd',
  markPurchased: 'Markeer als aangeschaft',
  markReceived: 'Markeer als ontvangen',
  markInstalled: 'Markeer als gemonteerd',
  availability: 'Koopmogelijkheid',
  avAvailable: 'Geverifieerde koopmogelijkheid in markt beschikbaar',
  avNotAvailable: 'Geen geverifieerde koopmogelijkheid in markt',
  avNeedsEvidence: 'Kandidaat – bewijs ontbreekt (NEEDS_EVIDENCE)',
  avNotMeasured: 'Koopmogelijkheid niet gemeten',
  openPart: 'Onderdeelpagina openen',
  watchNoOffer: 'Geen geverifieerde koopmogelijkheid',
  watchNeedsEvidence: 'Bewijs ontbreekt (NEEDS_EVIDENCE)',
  watchAvailable: 'Beschikbaar',
  watchNoLonger: 'Niet meer beschikbaar',
  transFirst: 'Eerste geverifieerde koopmogelijkheid beschikbaar',
  transNewSupplier: 'Nieuwe leverancier beschikbaar',
  transAdditional: 'Aanvullende aanbieding beschikbaar',
  transWithdrawn: 'Aanbieding ingetrokken',
  transExpired: 'Aanbieding verlopen',
  tasksTitle: 'Persoonlijke onderhoudstaken',
  tasksLead: 'Eigen herinneringen, gescheiden van officieel gedocumenteerde onderhoudsintervallen. Alleen model- en fitmentgegevens worden gebruikt; geen verzonnen intervallen.',
  taskLabel: 'Taak',
  taskDate: 'Geplande datum',
  taskMachine: 'Machine (optioneel)',
  taskAdd: 'Taak toevoegen',
  taskComplete: 'Markeer als afgerond',
  taskCost: 'Kosten (EUR, optioneel)',
  taskDone: 'Afgerond',
  taskPlanned: 'Gepland',
  taskRemove: 'Verwijderen',
  taskEmpty: 'Nog geen persoonlijke onderhoudstaken.',
  taskUserBadge: 'Eigen herinnering – geen officieel interval',
  taskHistory: 'Onderhoudshistorie & kosten',
  taskHistoryEmpty: 'Nog geen afgeronde taken.',
  taskTotalCost: 'Totale kosten afgeronde taken',
  taskOpenParts: 'Openstaande bewaarde onderdelen',
  taskIcs: 'Eigen taken als .ics exporteren',
  taskIcsDossier: 'Machineagenda (.ics) exporteren',
  backupExport: 'Lokale back-up exporteren',
  backupImport: 'Back-up importeren',
  backupImportOk: 'Back-up geïmporteerd.',
  backupImportErr: 'Back-up kon niet worden geïmporteerd.',
  watchCheckError: 'Aanbiedingscontrole is nu niet beschikbaar.',
  compatibilityNote: 'Bewaard betekent nooit automatisch compatibel. Bewezen fitments zijn bepalend.',
  offerNote: 'Geen voorraad-, leverings- of prijsclaims. Status is uitsluitend gebaseerd op het bestaande ACTIVE-/buyable-register.'
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'text') node.textContent = String(value);
    else if (key === 'className') node.className = String(value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'checked' || key === 'disabled' || key === 'selected') node[key] = Boolean(value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function formatDate(value) {
  if (!value) return '';
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString(IS_GERMAN ? 'de-DE' : 'nl-NL', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  } catch {
    return String(value);
  }
}

function formatEuro(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return '€ ' + num.toFixed(2).replace('.', ',');
}

function partPageHref(partNumber) {
  const pn = String(partNumber || '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(pn)) return '#';
  return IS_GERMAN ? `/de/ersatzteil/${pn}/` : `/onderdeelnummer/${pn}/`;
}

function pagePathPartsHref(modelSlug) {
  return null;
}

function showInlineMessage(anchor, message, isError = false) {
  if (!anchor || !anchor.parentElement) return;
  let box = anchor.parentElement.querySelector('[data-psl-msg]');
  if (!box) {
    box = el('span', { className: 'text-2xs block mt-1', dataset: { pslMsg: 'true' }, role: 'status', 'aria-live': 'polite' });
    anchor.parentElement.appendChild(box);
  }
  box.textContent = message;
  box.className = 'text-2xs block mt-1 ' + (isError ? 'text-red-300' : 'text-emerald-300');
  clearTimeout(box.__pslTimer);
  box.__pslTimer = setTimeout(() => { try { box.remove(); } catch {} }, 6000);
}

function currentMarketFetchParts() {
  const saved = loadSavedParts();
  const watch = loadWatchlist();
  const pns = new Set();
  for (const item of saved) pns.add(item.part_number);
  for (const item of watch) pns.add(item.part_number);
  return [...pns].slice(0, 60);
}

let availabilityCache = { parts: {}, fetchedAt: 0, error: false };

async function fetchWatchAvailability({ force = false } = {}) {
  const parts = currentMarketFetchParts();
  if (parts.length === 0) {
    availabilityCache = { parts: {}, fetchedAt: Date.now(), error: false };
    return availabilityCache;
  }
  if (!force && Date.now() - availabilityCache.fetchedAt < 60_000) return availabilityCache;
  try {
    const url = '/api/database-monitor/parts-watch.json?market=' + encodeURIComponent(MARKET) + '&parts=' + encodeURIComponent(parts.join(','));
    const res = await fetch(url, { method: 'GET', credentials: 'omit', headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('HTTP_' + res.status);
    const data = await res.json();
    availabilityCache = { parts: data && typeof data.parts === 'object' ? data.parts : {}, fetchedAt: Date.now(), error: false };
  } catch {
    availabilityCache = { parts: {}, fetchedAt: Date.now(), error: true };
  }
  return availabilityCache;
}

/* ----------------------------- personal tasks ----------------------------- */

function sanitizePersonalTask(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const label = String(raw.label || '').replace(/\s+/g, ' ').trim().slice(0, MAX_PERSONAL_TASK_LABEL);
  if (!label) return null;
  const due = typeof raw.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.due_date) ? raw.due_date : null;
  const status = raw.status === 'COMPLETED' ? 'COMPLETED' : 'PLANNED';
  const cost = raw.cost_eur !== null && raw.cost_eur !== undefined && Number.isFinite(Number(raw.cost_eur)) && Number(raw.cost_eur) >= 0
    ? Number(Number(raw.cost_eur).toFixed(2))
    : null;
  const id = typeof raw.id === 'string' && /^pt_[a-z0-9_]+$/i.test(raw.id)
    ? raw.id
    : 'pt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  return {
    schema_version: 1,
    id,
    label,
    due_date: due,
    model_slug: typeof raw.model_slug === 'string' && /^[a-z0-9._-]{1,80}$/i.test(raw.model_slug) ? raw.model_slug.toLowerCase() : null,
    model_name: typeof raw.model_name === 'string' ? raw.model_name.slice(0, 100) : null,
    part_numbers: Array.isArray(raw.part_numbers)
      ? [...new Set(raw.part_numbers.map((n) => String(n || '').replace(/\D/g, '')).filter((n) => /^\d{11}$/.test(n)))].slice(0, 20)
      : [],
    cost_eur: cost,
    status,
    source: 'USER_PLANNED',
    official_interval: false,
    created_at: typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString(),
    completed_at: typeof raw.completed_at === 'string' ? raw.completed_at : null
  };
}

export function loadPersonalTasks() {
  try {
    const raw = localStorage.getItem(PERSONAL_TASKS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(sanitizePersonalTask).filter(Boolean).slice(0, MAX_PERSONAL_TASKS) : [];
  } catch {
    return [];
  }
}

function savePersonalTasks(tasks) {
  try {
    localStorage.setItem(PERSONAL_TASKS_KEY, JSON.stringify((Array.isArray(tasks) ? tasks : []).map(sanitizePersonalTask).filter(Boolean).slice(0, MAX_PERSONAL_TASKS)));
    return true;
  } catch {
    return false;
  }
}

/* ----------------------------- button handlers ----------------------------- */

function resolveButtonContext(btn, pn) {
  const ctx = {
    part_number: pn,
    part_name: btn.dataset.partName || null,
    model_slug: btn.dataset.modelSlug ? String(btn.dataset.modelSlug).toLowerCase() : null,
    model_name: btn.dataset.modelName || null,
    variant: btn.dataset.variant || null,
    machine_ref: btn.dataset.machineRef || null,
    fitment_proven: btn.dataset.fitmentProven === 'true'
  };
  if (btn.dataset.pslUseModelSelect) {
    const sel = document.getElementById(btn.dataset.pslUseModelSelect);
    const opt = sel && sel.selectedOptions && sel.selectedOptions[0];
    if (sel && sel.value && opt) {
      ctx.model_slug = sel.value;
      ctx.model_name = opt.dataset.modelName || opt.textContent || null;
      ctx.fitment_proven = opt.dataset.fitmentProven === 'true';
    } else {
      ctx.model_slug = null;
      ctx.model_name = null;
      ctx.fitment_proven = false;
    }
  }
  return ctx;
}

function enhanceButtons() {
  document.querySelectorAll('[data-psl-save]').forEach((btn) => {
    if (btn.dataset.pslEnhanced === 'true') return;
    btn.dataset.pslEnhanced = 'true';
    const pn = String(btn.dataset.partNumber || '').replace(/\D/g, '');
    if (!/^\d{11}$/.test(pn)) return;
    const isSaved = () => {
      const ctx = resolveButtonContext(btn, pn);
      return loadSavedParts().some((item) => item.part_number === pn
        && (item.model_slug || null) === (ctx.model_slug || null));
    };
    const paint = () => { btn.textContent = isSaved() ? TXT.saved : TXT.save; };
    if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', TXT.saveAria);
    btn.type = 'button';
    paint();
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const tempStorage = {
        getItem: (k) => (k === PERSONAL_PARTS_STORAGE_KEY ? localStorage.getItem(k) : null),
        setItem: (k, v) => localStorage.setItem(k, v)
      };
      const ctx = resolveButtonContext(btn, pn);
      const result = addSavedPart({
        part_number: pn,
        part_name: ctx.part_name,
        model_slug: ctx.model_slug,
        model_name: ctx.model_name,
        variant: ctx.variant,
        machine_ref: ctx.machine_ref,
        fitment_proven: ctx.fitment_proven,
        compatibility_status: ctx.fitment_proven ? undefined : (ctx.model_slug || ctx.model_name ? PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL : PART_COMPATIBILITY.NO_MACHINE_SELECTED),
        source_page: window.location.pathname,
        market: MARKET
      }, tempStorage);
      if (!result.success) {
        showInlineMessage(btn, result.error || 'ERROR', true);
        return;
      }
      paint();
      showInlineMessage(btn, result.duplicate ? TXT.saveDup : TXT.saveOk);
      if (!result.duplicate && shouldRecordDemandAction({ part_number: pn, model_slug: ctx.model_slug, market: MARKET, action: 'SAVE_PART' })) {
        window.trackStihlEvent?.('machinegarage_part_saved', {
          part_number: pn,
          model_slug: ctx.model_slug,
          compatibility_status: result.item?.compatibility_status || null,
          page_path: window.location.pathname,
          source_page: window.location.pathname,
          section_context: 'parts_list_save',
          action_context: 'save_part'
        });
      }
      renderHub().catch(() => {});
    });
  });

  document.querySelectorAll('[data-psl-watch]').forEach((btn) => {
    if (btn.dataset.pslEnhanced === 'true') return;
    btn.dataset.pslEnhanced = 'true';
    const pn = String(btn.dataset.partNumber || '').replace(/\D/g, '');
    if (!/^\d{11}$/.test(pn)) return;
    const isWatched = () => loadWatchlist().some((item) => item.part_number === pn && item.market === MARKET);
    const paint = () => { btn.textContent = isWatched() ? TXT.watching : TXT.watch; };
    if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', TXT.watchAria);
    btn.type = 'button';
    paint();
    btn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const tempStorage = {
        getItem: (k) => (k === PARTS_WATCH_STORAGE_KEY ? localStorage.getItem(k) : null),
        setItem: (k, v) => localStorage.setItem(k, v)
      };
      const ctx = resolveButtonContext(btn, pn);
      const result = addToWatchlist({
        part_number: pn,
        part_name: ctx.part_name,
        model_slug: ctx.model_slug,
        model_name: ctx.model_name,
        compatibility_status: ctx.fitment_proven ? PART_COMPATIBILITY.CONFIRMED_BY_FITMENT : (ctx.model_slug || ctx.model_name ? PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL : PART_COMPATIBILITY.NO_MACHINE_SELECTED),
        source_page: window.location.pathname,
        market: MARKET
      }, tempStorage);
      if (!result.success) {
        showInlineMessage(btn, result.error || 'ERROR', true);
        return;
      }
      paint();
      showInlineMessage(btn, result.duplicate ? TXT.watchDup : TXT.watchOk);
      if (!result.duplicate && shouldRecordDemandAction({ part_number: pn, model_slug: ctx.model_slug, market: MARKET, action: 'WATCH_PART' })) {
        window.trackStihlEvent?.('machinegarage_part_watch', {
          part_number: pn,
          model_slug: ctx.model_slug,
          compatibility_status: result.item?.compatibility_status || null,
          page_path: window.location.pathname,
          source_page: window.location.pathname,
          section_context: 'parts_list_watch',
          action_context: 'watch_part'
        });
      }
      renderHub().catch(() => {});
    });
  });
}

/* --------------------------------- hub UI --------------------------------- */

function badge(text, style) {
  return el('span', { className: 'inline-flex items-center px-2 py-0.5 rounded-full border text-3xs font-bold ' + style, text });
}

function compatibilityLabel(status) {
  if (status === PART_COMPATIBILITY.CONFIRMED_BY_FITMENT) return { label: TXT.compatConfirmed, style: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' };
  if (status === PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL) return { label: TXT.compatUnproven, style: 'bg-amber-500/10 text-amber-300 border-amber-500/30' };
  return { label: TXT.compatNoMachine, style: 'bg-neutral-800 text-neutral-300 border-neutral-700' };
}

function statusLabel(status) {
  if (status === PART_STATUS.PURCHASED) return TXT.statusPurchased;
  if (status === PART_STATUS.RECEIVED) return TXT.statusReceived;
  if (status === PART_STATUS.INSTALLED) return TXT.statusInstalled;
  return TXT.statusSaved;
}

function watchStatusLabel(status) {
  if (status === WATCH_STATUS.AVAILABLE) return { label: TXT.watchAvailable, style: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' };
  if (status === WATCH_STATUS.NO_LONGER_AVAILABLE) return { label: TXT.watchNoLonger, style: 'bg-red-500/10 text-red-300 border-red-500/30' };
  if (status === WATCH_STATUS.NEEDS_EVIDENCE) return { label: TXT.watchNeedsEvidence, style: 'bg-amber-500/10 text-amber-300 border-amber-500/30' };
  return { label: TXT.watchNoOffer, style: 'bg-neutral-800 text-neutral-300 border-neutral-700' };
}

function transitionLabel(type) {
  if (type === WATCH_TRANSITION.FIRST_AVAILABILITY) return TXT.transFirst;
  if (type === WATCH_TRANSITION.NEW_SUPPLIER) return TXT.transNewSupplier;
  if (type === WATCH_TRANSITION.ADDITIONAL_OFFER) return TXT.transAdditional;
  if (type === WATCH_TRANSITION.OFFER_WITHDRAWN) return TXT.transWithdrawn;
  if (type === WATCH_TRANSITION.OFFER_EXPIRED) return TXT.transExpired;
  return type;
}

function availabilityLabel(partNumber) {
  const info = availabilityCache.parts[partNumber];
  if (!info) return { label: TXT.avNotMeasured, style: 'bg-neutral-800 text-neutral-300 border-neutral-700' };
  if (info.available) return { label: TXT.avAvailable, style: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' };
  if (info.needs_evidence) return { label: TXT.avNeedsEvidence, style: 'bg-amber-500/10 text-amber-300 border-amber-500/30' };
  return { label: TXT.avNotAvailable, style: 'bg-neutral-800 text-neutral-300 border-neutral-700' };
}

function machineLabel(dossier) {
  const machine = dossier?.machine || {};
  return String(machine.nickname || machine.model_name || dossier?.identity?.model_name || dossier?.identity?.model_slug || dossier?.id || '').trim();
}

function dossierSlug(dossier) {
  return String(dossier?.identity?.model_slug || dossier?.machine?.model_slug || dossier?.model_slug || '').trim().toLowerCase() || null;
}

async function runWatchCheck({ force = false } = {}) {
  const watchlist = loadWatchlist();
  if (watchlist.length === 0) return;
  const snapshot = await fetchWatchAvailability({ force });
  if (snapshot.error) return;
  const currentByPart = {};
  for (const item of watchlist) {
    const info = snapshot.parts[item.part_number];
    if (info) currentByPart[item.part_number] = { ...info, market: MARKET };
  }
  const evaluation = evaluateWatchAvailability({ watchlist, currentByPart, now: new Date(), persist: true });
  for (const transition of evaluation.transitions) {
    const actionContext = transition.type === WATCH_TRANSITION.FIRST_AVAILABILITY
      ? 'WATCH_AVAILABILITY_FIRST'
      : 'WATCH_AVAILABILITY_OFFER';
    if (!shouldRecordDemandAction({
      part_number: transition.part_number,
      model_slug: watchlist.find((w) => w.id === transition.id)?.model_slug || null,
      market: MARKET,
      action: actionContext
    })) continue;
    window.trackStihlEvent?.('machinegarage_watch_availability', {
      part_number: transition.part_number,
      model_slug: watchlist.find((w) => w.id === transition.id)?.model_slug || null,
      page_path: window.location.pathname,
      source_page: window.location.pathname,
      section_context: 'parts_watch',
      action_context: actionContext
    });
  }
}

function downloadTextFile(text, fileName, mime) {
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {}
}

function sectionCard(title, children, id = null) {
  return el('section', {
    className: 'bg-neutral-900 border border-neutral-800 rounded-2xl p-4 space-y-3 text-xs',
    id: id || undefined,
    dataset: { pslSection: id || title }
  }, [
    el('h3', { className: 'text-sm font-bold text-white', text: title }),
    ...children
  ]);
}

function renderSavedSection(saved, summary) {
  const wrap = el('div', { className: 'space-y-2', dataset: { pslSavedList: 'true' } });
  if (saved.length === 0) {
    wrap.appendChild(el('p', { className: 'text-2xs text-neutral-400', text: TXT.savedEmpty }));
    return wrap;
  }
  const compatNote = el('p', { className: 'text-2xs text-amber-300/90', text: TXT.compatibilityNote });
  wrap.appendChild(compatNote);
  for (const item of summary.items) {
    const compat = compatibilityLabel(item.compatibility_status);
    const avail = availabilityLabel(item.part_number);
    const card = el('article', {
      className: 'bg-neutral-950 border border-neutral-800 rounded-xl p-3 space-y-2',
      dataset: { pslSavedPart: item.part_number, pslSavedId: item.id, pslCompatibility: item.compatibility_status }
    });
    const top = el('div', { className: 'flex flex-wrap items-start justify-between gap-2' });
    const left = el('div', { className: 'space-y-0.5 min-w-0' });
    left.appendChild(el('a', {
      href: partPageHref(item.part_number),
      className: 'font-mono text-sm font-bold text-orange-400 hover:underline',
      text: item.part_number
    }));
    if (item.part_name) left.appendChild(el('p', { className: 'text-2xs text-neutral-200 break-words', text: item.part_name }));
    const machineBits = [item.model_name || item.model_slug || '', item.variant || ''].filter(Boolean).join(' · ');
    left.appendChild(el('p', { className: 'text-3xs text-neutral-400', text: (machineBits || TXT.compatNoMachine) + ' · ' + TXT.added + ': ' + formatDate(item.added_at) }));
    top.appendChild(left);
    const badges = el('div', { className: 'flex flex-wrap gap-1.5' });
    badges.appendChild(badge(compat.label, compat.style));
    badges.appendChild(badge(avail.label, avail.style));
    badges.appendChild(badge(statusLabel(item.status), item.status === PART_STATUS.INSTALLED ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-neutral-800 text-neutral-200 border-neutral-700'));
    top.appendChild(badges);
    card.appendChild(top);

    const controls = el('div', { className: 'grid grid-cols-1 sm:grid-cols-3 gap-2 items-end' });
    const qtyLabel = el('label', { className: 'space-y-1 block' }, [
      el('span', { className: 'text-3xs text-neutral-400 block', text: TXT.qty }),
      el('input', {
        type: 'number', min: '1', max: '999', value: String(item.quantity),
        className: 'w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-xs text-white',
        'aria-label': TXT.qty + ' ' + item.part_number,
        onChange: (event) => {
          const res = updateSavedPart(item.id, { quantity: Number(event.target.value) || 1 });
          if (res.success) renderHub().catch(() => {});
        }
      })
    ]);
    controls.appendChild(qtyLabel);
    const statusButtons = el('div', { className: 'flex flex-wrap gap-1.5 sm:col-span-2' });
    const nextSteps = [
      { from: [PART_STATUS.SAVED, PART_STATUS.PURCHASED, PART_STATUS.RECEIVED], to: PART_STATUS.PURCHASED, label: TXT.markPurchased },
      { from: [PART_STATUS.PURCHASED], to: PART_STATUS.RECEIVED, label: TXT.markReceived },
      { from: [PART_STATUS.PURCHASED, PART_STATUS.RECEIVED], to: PART_STATUS.INSTALLED, label: TXT.markInstalled }
    ];
    for (const step of nextSteps) {
      if (!step.from.includes(item.status)) continue;
      statusButtons.appendChild(el('button', {
        type: 'button',
        className: 'px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-2xs font-semibold text-neutral-200 cursor-pointer',
        text: step.label,
        dataset: { pslStatusStep: step.to },
        onClick: () => {
          const res = updateSavedPart(item.id, { status: step.to });
          if (res.success) renderHub().catch(() => {});
        }
      }));
    }
    statusButtons.appendChild(el('a', {
      href: partPageHref(item.part_number),
      className: 'px-2.5 py-1.5 rounded-lg bg-neutral-900 border border-neutral-700 text-2xs font-semibold text-orange-300 no-underline hover:border-orange-500/50',
      text: TXT.openPart + ' →'
    }));
    controls.appendChild(statusButtons);
    card.appendChild(controls);

    const noteWrap = el('div', { className: 'grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-end' });
    const noteInput = el('textarea', {
      rows: '2',
      maxlength: '500',
      placeholder: TXT.note,
      'aria-label': TXT.note + ' ' + item.part_number,
      className: 'w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-xs text-white',
      text: item.note || ''
    });
    noteInput.value = item.note || '';
    noteWrap.appendChild(noteInput);
    noteWrap.appendChild(el('button', {
      type: 'button',
      className: 'px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-2xs font-semibold text-neutral-200 cursor-pointer',
      text: TXT.noteSave,
      dataset: { pslSaveNote: item.id },
      onClick: () => {
        const res = updateSavedPart(item.id, { note: noteInput.value });
        if (res.success) showInlineMessage(noteWrap, TXT.noteSaved);
      }
    }));
    card.appendChild(noteWrap);

    card.appendChild(el('button', {
      type: 'button',
      className: 'text-2xs text-red-300 hover:text-red-200 underline cursor-pointer',
      text: TXT.remove,
      dataset: { pslRemoveSaved: item.id },
      onClick: () => {
        removeSavedPart(item.id);
        renderHub().catch(() => {});
      }
    }));
    wrap.appendChild(card);
  }
  return wrap;
}

function renderWatchSection(watchlist) {
  const wrap = el('div', { className: 'space-y-2', dataset: { pslWatchList: 'true' } });
  if (watchlist.length === 0) {
    wrap.appendChild(el('p', { className: 'text-2xs text-neutral-400', text: TXT.watchEmpty }));
    return wrap;
  }
  wrap.appendChild(el('p', { className: 'text-2xs text-neutral-400', text: TXT.offerNote }));
  for (const item of watchlist) {
    const st = watchStatusLabel(item.status);
    const card = el('article', {
      className: 'bg-neutral-950 border border-neutral-800 rounded-xl p-3 space-y-1.5',
      dataset: { pslWatchPart: item.part_number, pslWatchId: item.id, pslWatchStatus: item.status, pslWatchMarket: item.market }
    });
    const top = el('div', { className: 'flex flex-wrap items-start justify-between gap-2' });
    const left = el('div', { className: 'space-y-0.5 min-w-0' });
    left.appendChild(el('a', { href: partPageHref(item.part_number), className: 'font-mono text-sm font-bold text-orange-400 hover:underline', text: item.part_number }));
    if (item.part_name) left.appendChild(el('p', { className: 'text-2xs text-neutral-200', text: item.part_name }));
    left.appendChild(el('p', { className: 'text-3xs text-neutral-400', text: (item.model_name || item.model_slug || '—') + ' · ' + item.market + ' · ' + TXT.added + ': ' + formatDate(item.added_at) }));
    top.appendChild(left);
    top.appendChild(badge(st.label, st.style));
    card.appendChild(top);
    if (item.watch_state?.checked_at) {
      card.appendChild(el('p', { className: 'text-3xs text-neutral-500', text: (IS_GERMAN ? 'Zuletzt geprüft: ' : 'Laatst gecontroleerd: ') + formatDate(item.watch_state.checked_at) }));
    }
    card.appendChild(el('button', {
      type: 'button',
      className: 'text-2xs text-red-300 hover:text-red-200 underline cursor-pointer',
      text: TXT.remove,
      dataset: { pslRemoveWatch: item.id },
      onClick: () => {
        removeFromWatchlist(item.id);
        renderHub().catch(() => {});
      }
    }));
    wrap.appendChild(card);
  }
  return wrap;
}

function renderNotifications(notifications) {
  const wrap = el('div', { className: 'space-y-2', dataset: { pslNotifications: String(notifications.length) } });
  if (notifications.length === 0) return wrap;
  for (const n of notifications) {
    const card = el('div', {
      className: 'bg-emerald-950/30 border border-emerald-700/50 rounded-xl p-3 space-y-1.5',
      dataset: { pslNotificationType: n.type, pslNotificationPart: n.part_number, pslNotificationUnique: String(Boolean(n.counts_as_new_unique_buyable)) }
    });
    card.appendChild(el('p', { className: 'text-xs font-bold text-emerald-200', text: transitionLabel(n.type) }));
    card.appendChild(el('p', { className: 'text-2xs text-emerald-100/90', text: `${n.part_number}${n.part_name ? ' · ' + n.part_name : ''} · ${n.market}` }));
    if (n.type === WATCH_TRANSITION.ADDITIONAL_OFFER || n.type === WATCH_TRANSITION.NEW_SUPPLIER) {
      card.appendChild(el('p', { className: 'text-3xs text-emerald-200/70', text: IS_GERMAN ? 'Keine neue einzigartige Kaufgelegenheit: dieses Teil war im Markt bereits kaufbar.' : 'Geen nieuwe unieke koopmogelijkheid: dit onderdeel was in de markt al koopbaar.' }));
    }
    const actions = el('div', { className: 'flex flex-wrap gap-2' });
    actions.appendChild(el('a', { href: partPageHref(n.part_number), className: 'text-2xs font-semibold text-orange-300 hover:underline', text: TXT.openPart + ' →' }));
    actions.appendChild(el('button', {
      type: 'button',
      className: 'text-2xs text-emerald-200 hover:text-white underline cursor-pointer',
      text: TXT.notificationSeen,
      dataset: { pslNotificationSeen: n.id },
      onClick: () => {
        markWatchNotificationSeen(n.id);
        renderHub().catch(() => {});
      }
    }));
    card.appendChild(actions);
    wrap.appendChild(card);
  }
  return wrap;
}

function renderTaskSection(savedCountInfo) {
  const tasks = loadPersonalTasks();
  const dossiers = (() => { try { return loadDossiers(); } catch { return []; } })();
  const wrap = el('div', { className: 'space-y-3', dataset: { pslTasks: 'true' } });
  wrap.appendChild(el('p', { className: 'text-2xs text-neutral-400 leading-relaxed', text: TXT.tasksLead }));

  const form = el('form', { className: 'grid grid-cols-1 sm:grid-cols-4 gap-2 items-end', dataset: { pslTaskForm: 'true' } });
  const labelInput = el('input', { type: 'text', required: true, maxlength: String(MAX_PERSONAL_TASK_LABEL), placeholder: TXT.taskLabel, 'aria-label': TXT.taskLabel, className: 'w-full bg-neutral-950 border border-neutral-700 rounded-lg px-2 py-1.5 text-xs text-white sm:col-span-2' });
  const dateInput = el('input', { type: 'date', value: todayIso(), 'aria-label': TXT.taskDate, className: 'w-full bg-neutral-950 border border-neutral-700 rounded-lg px-2 py-1.5 text-xs text-white' });
  const machineSelect = el('select', { 'aria-label': TXT.taskMachine, className: 'w-full bg-neutral-950 border border-neutral-700 rounded-lg px-2 py-1.5 text-xs text-white' });
  machineSelect.appendChild(el('option', { value: '', text: TXT.taskMachine }));
  for (const d of dossiers) {
    const label = machineLabel(d);
    if (!label) continue;
    machineSelect.appendChild(el('option', { value: d.id || '', text: label, dataset: { modelSlug: dossierSlug(d) || '', modelName: d.machine?.model_name || d.identity?.model_name || '' } }));
  }
  form.appendChild(labelInput);
  form.appendChild(dateInput);
  form.appendChild(machineSelect);
  form.appendChild(el('button', { type: 'submit', className: 'px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-2xs font-bold cursor-pointer', text: TXT.taskAdd, dataset: { pslTaskAdd: 'true' } }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const label = labelInput.value.trim();
    if (!label) return;
    const selected = machineSelect.selectedOptions?.[0];
    const next = [...loadPersonalTasks(), sanitizePersonalTask({
      label,
      due_date: dateInput.value || null,
      model_slug: selected?.dataset?.modelSlug || null,
      model_name: selected?.dataset?.modelName || (selected?.value ? selected.textContent : null),
      source: 'USER_PLANNED'
    })].filter(Boolean).slice(-MAX_PERSONAL_TASKS);
    savePersonalTasks(next);
    renderHub().catch(() => {});
  });
  wrap.appendChild(form);

  const planned = tasks.filter((t) => t.status === 'PLANNED');
  const completed = tasks.filter((t) => t.status === 'COMPLETED');
  if (tasks.length === 0) wrap.appendChild(el('p', { className: 'text-2xs text-neutral-400', text: TXT.taskEmpty }));

  const list = el('div', { className: 'space-y-2', dataset: { pslTaskList: 'true' } });
  for (const task of planned) {
    const card = el('article', { className: 'bg-neutral-950 border border-neutral-800 rounded-xl p-3 space-y-1.5', dataset: { pslTaskId: task.id, pslTaskStatus: task.status } });
    card.appendChild(el('div', { className: 'flex flex-wrap items-center justify-between gap-2' }, [
      el('p', { className: 'text-xs font-bold text-white', text: task.label }),
      badge(TXT.taskUserBadge, 'bg-blue-500/10 text-blue-200 border-blue-500/30')
    ]));
    card.appendChild(el('p', { className: 'text-2xs text-neutral-300', text: `${TXT.taskPlanned}: ${task.due_date || '—'}${task.model_name ? ' · ' + task.model_name : ''}` }));
    const actions = el('div', { className: 'flex flex-wrap items-center gap-2' });
    const costInput = el('input', { type: 'number', min: '0', step: '0.01', placeholder: TXT.taskCost, 'aria-label': TXT.taskCost, className: 'w-28 bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1 text-2xs text-white' });
    const icsSource = task.model_slug && dossiers.length > 0
      ? dossiers.find((d) => dossierSlug(d) === task.model_slug) || null
      : null;
    actions.appendChild(costInput);
    actions.appendChild(el('button', {
      type: 'button',
      className: 'px-2.5 py-1 rounded-lg bg-emerald-700/40 hover:bg-emerald-700/60 border border-emerald-600/40 text-2xs font-semibold text-emerald-200 cursor-pointer',
      text: TXT.taskComplete,
      dataset: { pslTaskComplete: task.id },
      onClick: () => {
        const next = loadPersonalTasks().map((t) => t.id === task.id
          ? sanitizePersonalTask({ ...t, status: 'COMPLETED', completed_at: new Date().toISOString(), cost_eur: costInput.value === '' ? null : Number(costInput.value) })
          : t);
        savePersonalTasks(next);
        renderHub().catch(() => {});
      }
    }));
    if (task.model_slug && icsSource) {
      actions.appendChild(el('button', {
        type: 'button',
        className: 'px-2.5 py-1 rounded-lg bg-neutral-800 border border-neutral-700 text-2xs font-semibold text-neutral-200 cursor-pointer',
        text: TXT.taskIcsDossier,
        onClick: () => {
          try {
            const ics = buildMachineGarageCalendarIcs({
              dossier: icsSource,
              modelContext: {},
              locale: IS_GERMAN ? 'de-DE' : 'nl-NL',
              todayStr: todayIso()
            });
            if (ics) downloadTextFile(ics, 'stihl-' + (task.model_slug || 'machine') + (IS_GERMAN ? '-kalender.ics' : '-agenda.ics'), 'text/calendar;charset=utf-8');
          } catch {}
        }
      }));
    }
    actions.appendChild(el('button', {
      type: 'button',
      className: 'text-2xs text-red-300 hover:text-red-200 underline cursor-pointer',
      text: TXT.taskRemove,
      onClick: () => {
        savePersonalTasks(loadPersonalTasks().filter((t) => t.id !== task.id));
        renderHub().catch(() => {});
      }
    }));
    card.appendChild(actions);
    list.appendChild(card);
  }
  wrap.appendChild(list);

  const history = el('div', { className: 'space-y-2 border-t border-neutral-800 pt-3', dataset: { pslTaskHistory: 'true' } });
  history.appendChild(el('h4', { className: 'text-xs font-bold text-neutral-200', text: TXT.taskHistory }));
  if (completed.length === 0) {
    history.appendChild(el('p', { className: 'text-2xs text-neutral-400', text: TXT.taskHistoryEmpty }));
  } else {
    const total = completed.reduce((sum, t) => sum + (Number(t.cost_eur) || 0), 0);
    history.appendChild(el('p', { className: 'text-2xs text-neutral-300', text: TXT.taskTotalCost + ': ' + formatEuro(total) + ' · ' + TXT.taskOpenParts + ': ' + String(savedCountInfo?.open ?? 0) }));
    for (const task of completed) {
      history.appendChild(el('p', {
        className: 'text-2xs text-neutral-400',
        text: `${formatDate(task.completed_at || task.created_at)} · ${task.label}${task.cost_eur !== null ? ' · ' + formatEuro(task.cost_eur) : ''}${task.model_name ? ' · ' + task.model_name : ''}`
      }));
    }
  }
  wrap.appendChild(history);

  const tools = el('div', { className: 'flex flex-wrap gap-2 border-t border-neutral-800 pt-3' });
  tools.appendChild(el('button', {
    type: 'button',
    className: 'px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-2xs font-semibold text-neutral-200 cursor-pointer',
    text: TXT.taskIcs,
    dataset: { pslTasksIcs: 'true' },
    onClick: () => {
      try {
        const ics = buildPersonalTasksIcs(planned, { locale: IS_GERMAN ? 'de-DE' : 'nl-NL' });
        if (ics) downloadTextFile(ics, IS_GERMAN ? 'stihl-eigene-wartung.ics' : 'stihl-eigen-onderhoud.ics', 'text/calendar;charset=utf-8');
      } catch {}
    }
  }));
  tools.appendChild(el('button', {
    type: 'button',
    className: 'px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-2xs font-semibold text-neutral-200 cursor-pointer',
    text: TXT.backupExport,
    dataset: { pslBackupExport: 'true' },
    onClick: () => {
      const backup = exportPersonalPartsBackup();
      downloadTextFile(JSON.stringify(backup, null, 2), IS_GERMAN ? 'stihl-maschinengarage-teile-backup.json' : 'stihl-machinegarage-onderdelen-backup.json', 'application/json');
    }
  }));
  const importLabel = el('label', { className: 'px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-2xs font-semibold text-neutral-200 cursor-pointer' }, [
    el('span', { text: TXT.backupImport }),
    el('input', {
      type: 'file', accept: 'application/json,.json', className: 'sr-only', dataset: { pslBackupImport: 'true' },
      onChange: async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const result = importPersonalPartsBackup(text);
          hubFlash = { text: result.success ? TXT.backupImportOk : TXT.backupImportErr, error: !result.success };
          renderHub().catch(() => {});
        } catch {
          hubFlash = { text: TXT.backupImportErr, error: true };
          renderHub().catch(() => {});
        }
      }
    })
  ]);
  tools.appendChild(importLabel);
  wrap.appendChild(tools);
  return wrap;
}

let hubRendering = false;
let hubRenderQueued = false;
let hubFlash = null;

export async function renderHub() {
  const root = document.querySelector('[data-psl-hub]');
  if (!root) return;
  if (hubRendering) { hubRenderQueued = true; return; }
  hubRendering = true;
  try {
    let watchlist = loadWatchlist();
    if (watchlist.length > 0) {
      try { await runWatchCheck({ force: false }); } catch {}
      watchlist = loadWatchlist();
    }
    const saved = loadSavedParts();
    const summary = summarizeSavedParts(saved, { market: MARKET, availabilityByPart: availabilityCache.parts });
    const notifications = getPendingWatchNotifications(watchlist);
    root.replaceChildren();
    root.appendChild(el('p', { className: 'text-xs text-neutral-300 leading-relaxed', text: TXT.partsLead }));
    root.appendChild(el('p', { className: 'text-2xs text-neutral-400', text: TXT.offerNote }));
    if (hubFlash) {
      root.appendChild(el('p', { className: 'text-2xs ' + (hubFlash.error ? 'text-red-300' : 'text-emerald-300'), text: hubFlash.text, role: 'status', dataset: { pslHubFlash: 'true' } }));
      hubFlash = null;
    }
    if (availabilityCache.error) {
      root.appendChild(el('p', { className: 'text-2xs text-amber-300', text: TXT.watchCheckError }));
    }
    if (notifications.length > 0) {
      root.appendChild(sectionCard(TXT.notificationsTitle, [renderNotifications(notifications)], 'machinegarage-parts-notifications'));
    }
    root.appendChild(sectionCard(TXT.savedTitle + ' (' + summary.counts.total + ')', [renderSavedSection(saved, summary)], 'machinegarage-saved-parts'));
    root.appendChild(sectionCard(TXT.watchTitle + ' (' + watchlist.length + ')', [renderWatchSection(watchlist)], 'machinegarage-watchlist'));
    root.appendChild(sectionCard(TXT.tasksTitle, [renderTaskSection(summary.counts)], 'machinegarage-personal-tasks'));
    root.dataset.pslHubReady = 'true';
    root.dataset.pslMarket = MARKET;
  } finally {
    hubRendering = false;
    if (hubRenderQueued) { hubRenderQueued = false; setTimeout(() => { renderHub().catch(() => {}); }, 0); }
  }
}

let initialized = false;
export async function initPartsListControls() {
  if (initialized) return;
  initialized = true;
  enhanceButtons();
  if (document.querySelector('[data-psl-hub]')) {
    await fetchWatchAvailability({ force: false });
    await renderHub();
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { initPartsListControls().catch(() => {}); });
  } else {
    initPartsListControls().catch(() => {});
  }
  // Dynamically rendered dossier part cards (garage overview) are enhanced too.
  try {
    let observerTimer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(observerTimer);
      observerTimer = setTimeout(() => { try { enhanceButtons(); } catch {} }, 40);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  } catch {}
  window.addEventListener('storage', (event) => {
    if (event.key === PERSONAL_PARTS_STORAGE_KEY || event.key === PARTS_WATCH_STORAGE_KEY || event.key === PERSONAL_TASKS_KEY) {
      renderHub().catch(() => {});
    }
  });
}

export const PARTS_LIST_CONTROLS_TXT = TXT;
export const PARTS_LIST_CONTROLS_MARKET = MARKET;
