/**
 * src/parts/PersonalPartsList.js
 * Phase 137 — Smart Maintenance & Parts Watch (browser-safe, pure, local-first).
 *
 * Reuses the existing canonical part identities (11-digit STIHL part numbers)
 * and the existing local dossier storage. No account, no server storage and no
 * second catalog: everything here lives in localStorage on the user's device.
 *
 * Rules enforced in this module:
 *  - A saved part is NEVER automatically compatible. Compatibility is only
 *    `CONFIRMED_BY_FITMENT` when explicit proven fitment context was supplied
 *    (for example a model-parts page backed by the canonical fitment catalog).
 *  - Duplicate part records for the same part/model/variant are merged, never
 *    duplicated.
 *  - Watch availability never invents stock, delivery time or price. Status is
 *    derived from the existing ACTIVE / buyable snapshots only.
 *  - A new offer on an already buyable part is never counted as a new unique
 *    buy opportunity (`counts_as_new_unique_buyable` is false).
 */

export const PERSONAL_PARTS_STORAGE_KEY = 'stihl_machinegarage_parts_v1';
export const PARTS_WATCH_STORAGE_KEY = 'stihl_machinegarage_watch_v1';
export const PARTS_WATCH_STATE_KEY = 'stihl_machinegarage_watch_state_v1';
export const PARTS_DEMAND_LOCAL_KEY = 'stihl_machinegarage_demand_local_v1';
export const PERSONAL_PARTS_SCHEMA_VERSION = 1;

export const PERSONAL_PARTS_MAX_ITEMS = 200;
export const WATCHLIST_MAX_ITEMS = 100;
export const MAX_PERSONAL_NOTE_LENGTH = 500;
export const MAX_PART_NAME_LENGTH = 160;
export const MAX_QUANTITY = 999;

export const PART_STATUS = Object.freeze({
  SAVED: 'SAVED',
  PURCHASED: 'PURCHASED',
  RECEIVED: 'RECEIVED',
  INSTALLED: 'INSTALLED'
});

export const PART_COMPATIBILITY = Object.freeze({
  CONFIRMED_BY_FITMENT: 'CONFIRMED_BY_FITMENT',
  NOT_PROVEN_FOR_MODEL: 'NOT_PROVEN_FOR_MODEL',
  NO_MACHINE_SELECTED: 'NO_MACHINE_SELECTED'
});

export const WATCH_STATUS = Object.freeze({
  NO_VERIFIED_OFFER: 'NO_VERIFIED_OFFER',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  AVAILABLE: 'AVAILABLE',
  NO_LONGER_AVAILABLE: 'NO_LONGER_AVAILABLE'
});

export const WATCH_TRANSITION = Object.freeze({
  NO_CHANGE: 'NO_CHANGE',
  FIRST_AVAILABILITY: 'FIRST_AVAILABILITY',
  NEW_SUPPLIER: 'NEW_SUPPLIER',
  ADDITIONAL_OFFER: 'ADDITIONAL_OFFER',
  OFFER_WITHDRAWN: 'OFFER_WITHDRAWN',
  OFFER_EXPIRED: 'OFFER_EXPIRED'
});

export const WATCH_NOTIFICATION_TYPES = Object.freeze([
  WATCH_TRANSITION.FIRST_AVAILABILITY,
  WATCH_TRANSITION.NEW_SUPPLIER,
  WATCH_TRANSITION.ADDITIONAL_OFFER,
  WATCH_TRANSITION.OFFER_WITHDRAWN,
  WATCH_TRANSITION.OFFER_EXPIRED
]);

const VALID_PART_STATUSES = new Set(Object.values(PART_STATUS));
const VALID_COMPATIBILITY = new Set(Object.values(PART_COMPATIBILITY));
const VALID_WATCH_STATUSES = new Set(Object.values(WATCH_STATUS));

function normalizePartNumber(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return /^\d{11}$/.test(digits) ? digits : null;
}

function safeText(value, maxLength) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, ' ').trim().slice(0, maxLength);
  return text || null;
}

function normalizeSlug(value) {
  const text = String(value ?? '').trim().toLowerCase().slice(0, 80);
  return /^[a-z0-9][a-z0-9._-]*$/.test(text) ? text : null;
}

function normalizeMarket(value, fallback = 'NL') {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'NL' || raw === 'NEDERLAND' || raw === 'NL-NL') return 'NL';
  if (raw === 'DE' || raw === 'DEUTSCHLAND' || raw === 'DE-DE') return 'DE';
  return fallback;
}

function normalizeIsoNow(now) {
  if (now instanceof Date && !Number.isNaN(now.getTime())) return now.toISOString();
  if (typeof now === 'string' && Number.isFinite(Date.parse(now))) return new Date(now).toISOString();
  if (typeof now === 'number' && Number.isFinite(now)) return new Date(now).toISOString();
  return new Date().toISOString();
}

function normalizeProvenList(list, maxItems = 24, maxLength = 100) {
  const out = [];
  const seen = new Set();
  for (const raw of (Array.isArray(list) ? list : [])) {
    const text = safeText(raw, maxLength);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeQuantity(value, fallback = 1) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const int = Math.trunc(num);
  if (int < 1) return fallback;
  return Math.min(int, MAX_QUANTITY);
}

function normalizeNote(value) {
  if (value === null || value === undefined) return null;
  // Keep line breaks out of shared exports; notes stay local only.
  const text = String(value).replace(/\r\n?/g, '\n').trim().slice(0, MAX_PERSONAL_NOTE_LENGTH);
  return text || null;
}

function getStorage(customStorage = null) {
  if (customStorage && typeof customStorage.getItem === 'function') return customStorage;
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') return localStorage;
  } catch {
    // storage may be blocked
  }
  return null;
}

function readJsonList(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonList(storage, key, list) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(key, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function modelNamesMatch(provenModelNames, modelName) {
  if (!modelName) return false;
  const norm = (v) => String(v || '').toLowerCase().replace(/^stihl[\s_-]+/i, '').replace(/[^a-z0-9]+/g, '');
  const target = norm(modelName);
  if (!target) return false;
  return (Array.isArray(provenModelNames) ? provenModelNames : []).some((n) => norm(n) === target);
}

/**
 * Compatibility is evidence-based. A user-selected machine without proven
 * fitment records stays explicitly NOT_PROVEN_FOR_MODEL.
 */
export function computeCompatibilityStatus({
  modelSlug = null,
  modelName = null,
  variant = null,
  provenModelSlugs = [],
  provenModelNames = [],
  fitmentProven = false,
  requestedStatus = null
} = {}) {
  const slug = normalizeSlug(modelSlug);
  if (!slug && !safeText(modelName, 100)) {
    return PART_COMPATIBILITY.NO_MACHINE_SELECTED;
  }
  if (requestedStatus === PART_COMPATIBILITY.NO_MACHINE_SELECTED) {
    return PART_COMPATIBILITY.NO_MACHINE_SELECTED;
  }
  const provenSlugs = normalizeProvenList(provenModelSlugs, 32, 80).map((s) => s.toLowerCase());
  const provenNames = normalizeProvenList(provenModelNames, 32, 100);
  const slugProven = Boolean(slug && provenSlugs.includes(slug));
  const nameProven = modelNamesMatch(provenNames, modelName);
  if (slugProven || nameProven) return PART_COMPATIBILITY.CONFIRMED_BY_FITMENT;
  // `fitmentProven` alone is only trusted together with explicit model context
  // (model page / model parts page backed by canonical fitments). A bare
  // boolean without a model never proves compatibility.
  if (fitmentProven === true && Boolean(slug || name) && requestedStatus !== PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL) {
    return PART_COMPATIBILITY.CONFIRMED_BY_FITMENT;
  }
  if (requestedStatus === PART_COMPATIBILITY.CONFIRMED_BY_FITMENT) {
    // A stored CONFIRMED status is only kept when the proven lists still match.
    return PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL;
  }
  return PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL;
}

function sanitizeProven(item) {
  return {
    proven_model_slugs: normalizeProvenList(item?.proven_model_slugs, 32, 80).map((s) => s.toLowerCase()),
    proven_model_names: normalizeProvenList(item?.proven_model_names, 32, 100)
  };
}

export function buildSavedPartId(partNumber, modelSlug = null, variant = null) {
  const pn = normalizePartNumber(partNumber);
  if (!pn) return null;
  const slug = normalizeSlug(modelSlug) || 'general';
  const varPart = variant ? String(variant).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) : '';
  return `pp_${pn}_${slug}${varPart ? '_' + varPart : ''}`;
}

export function sanitizeSavedPart(raw, { now = new Date() } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const partNumber = normalizePartNumber(raw.part_number);
  if (!partNumber) return null;
  const modelSlug = normalizeSlug(raw.model_slug);
  const modelName = safeText(raw.model_name, 100);
  const variant = safeText(raw.variant, 80);
  const machineRef = safeText(raw.machine_ref, 80);
  const proven = sanitizeProven(raw);
  // Recompute compatibility from the stored proof. A stored CONFIRMED flag is
  // never trusted on its own: the proven model lists must still match.
  const compatibility = computeCompatibilityStatus({
    modelSlug,
    modelName,
    variant,
    provenModelSlugs: proven.proven_model_slugs,
    provenModelNames: proven.proven_model_names,
    requestedStatus: VALID_COMPATIBILITY.has(raw.compatibility_status) ? raw.compatibility_status : null
  });
  const safeCompatibility = compatibility;
  const addedAt = (typeof raw.added_at === 'string' && Number.isFinite(Date.parse(raw.added_at)))
    ? new Date(raw.added_at).toISOString()
    : normalizeIsoNow(now);
  return {
    schema_version: PERSONAL_PARTS_SCHEMA_VERSION,
    id: buildSavedPartId(partNumber, modelSlug, variant),
    part_number: partNumber,
    part_name: safeText(raw.part_name, MAX_PART_NAME_LENGTH),
    model_slug: modelSlug,
    model_name: modelName,
    variant,
    machine_ref: machineRef,
    compatibility_status: safeCompatibility,
    proven_model_slugs: proven.proven_model_slugs,
    proven_model_names: proven.proven_model_names,
    quantity: normalizeQuantity(raw.quantity, 1),
    note: normalizeNote(raw.note),
    status: VALID_PART_STATUSES.has(raw.status) ? raw.status : PART_STATUS.SAVED,
    added_at: addedAt,
    updated_at: (typeof raw.updated_at === 'string' && Number.isFinite(Date.parse(raw.updated_at)))
      ? new Date(raw.updated_at).toISOString()
      : addedAt,
    source_page: (typeof raw.source_page === 'string' && raw.source_page.startsWith('/')) ? raw.source_page.slice(0, 120) : null,
    market: normalizeMarket(raw.market, 'NL')
  };
}

export function loadSavedParts(customStorage = null) {
  const storage = getStorage(customStorage);
  const rows = readJsonList(storage, PERSONAL_PARTS_STORAGE_KEY);
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const clean = sanitizeSavedPart(row);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    out.push(clean);
  }
  return out;
}

export function saveSavedParts(items, customStorage = null) {
  const storage = getStorage(customStorage);
  const clean = (Array.isArray(items) ? items : [])
    .map((item) => sanitizeSavedPart(item))
    .filter(Boolean)
    .slice(0, PERSONAL_PARTS_MAX_ITEMS);
  return writeJsonList(storage, PERSONAL_PARTS_STORAGE_KEY, clean);
}

/**
 * Adds a part to the local personal parts list. A second save of the same
 * canonical part for the same model/variant updates the existing record.
 */
export function addSavedPart(input = {}, customStorage = null, { now = new Date() } = {}) {
  const partNumber = normalizePartNumber(input.part_number);
  if (!partNumber) return { success: false, error: 'INVALID_PART_NUMBER', duplicate: false, item: null };
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE', duplicate: false, item: null };
  const nowIso = normalizeIsoNow(now);
  const modelSlug = normalizeSlug(input.model_slug);
  const modelName = safeText(input.model_name, 100);
  const variant = safeText(input.variant, 80);
  const machineRef = safeText(input.machine_ref, 80);
  const proven = sanitizeProven({
    proven_model_slugs: [
      ...(Array.isArray(input.proven_model_slugs) ? input.proven_model_slugs : []),
      ...(input.fitment_proven === true && modelSlug ? [modelSlug] : [])
    ],
    proven_model_names: [
      ...(Array.isArray(input.proven_model_names) ? input.proven_model_names : []),
      ...(input.fitment_proven === true && modelName ? [modelName] : [])
    ]
  });
  const compatibility = computeCompatibilityStatus({
    modelSlug,
    modelName,
    variant,
    provenModelSlugs: proven.proven_model_slugs,
    provenModelNames: proven.proven_model_names,
    fitmentProven: input.fitment_proven === true,
    requestedStatus: input.compatibility_status || null
  });
  const id = buildSavedPartId(partNumber, modelSlug, variant);
  const existingList = loadSavedParts(storage);
  const index = existingList.findIndex((item) => item.id === id);

  if (index >= 0) {
    const prev = existingList[index];
    const mergedProvenSlugs = normalizeProvenList([...(prev.proven_model_slugs || []), ...proven.proven_model_slugs], 32, 80).map((s) => s.toLowerCase());
    const mergedProvenNames = normalizeProvenList([...(prev.proven_model_names || []), ...proven.proven_model_names], 32, 100);
    const mergedModelSlug = prev.model_slug || modelSlug;
    const mergedModelName = prev.model_name || modelName;
    let mergedCompatibility = prev.compatibility_status;
    if (
      (mergedModelSlug && mergedProvenSlugs.includes(mergedModelSlug)) ||
      modelNamesMatch(mergedProvenNames, mergedModelName)
    ) {
      mergedCompatibility = PART_COMPATIBILITY.CONFIRMED_BY_FITMENT;
    } else if (mergedModelSlug || mergedModelName) {
      mergedCompatibility = PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL;
    } else {
      mergedCompatibility = PART_COMPATIBILITY.NO_MACHINE_SELECTED;
    }
    const updated = sanitizeSavedPart({
      ...prev,
      part_name: prev.part_name || safeText(input.part_name, MAX_PART_NAME_LENGTH),
      model_slug: mergedModelSlug,
      model_name: mergedModelName,
      variant: prev.variant || variant,
      machine_ref: machineRef || prev.machine_ref,
      compatibility_status: mergedCompatibility,
      proven_model_slugs: mergedProvenSlugs,
      proven_model_names: mergedProvenNames,
      quantity: input.quantity !== undefined ? normalizeQuantity(input.quantity, prev.quantity) : prev.quantity,
      note: input.note !== undefined && input.note !== null && String(input.note).trim() !== ''
        ? normalizeNote(input.note)
        : prev.note,
      status: prev.status,
      added_at: prev.added_at,
      updated_at: nowIso,
      source_page: prev.source_page || (typeof input.source_page === 'string' && input.source_page.startsWith('/') ? input.source_page.slice(0, 120) : null),
      market: prev.market || normalizeMarket(input.market, 'NL')
    }, { now: nowIso });
    existingList[index] = updated;
    if (!saveSavedParts(existingList, storage)) {
      return { success: false, error: 'STORAGE_WRITE_FAILED', duplicate: true, item: null };
    }
    return { success: true, duplicate: true, added: false, updated: true, item: updated };
  }

  if (existingList.length >= PERSONAL_PARTS_MAX_ITEMS) {
    return { success: false, error: 'PARTS_LIST_LIMIT_REACHED', duplicate: false, item: null };
  }
  const item = sanitizeSavedPart({
    schema_version: PERSONAL_PARTS_SCHEMA_VERSION,
    id,
    part_number: partNumber,
    part_name: safeText(input.part_name, MAX_PART_NAME_LENGTH),
    model_slug: modelSlug,
    model_name: modelName,
    variant,
    machine_ref: machineRef,
    compatibility_status: compatibility,
    proven_model_slugs: proven.proven_model_slugs,
    proven_model_names: proven.proven_model_names,
    quantity: normalizeQuantity(input.quantity, 1),
    note: normalizeNote(input.note),
    status: PART_STATUS.SAVED,
    added_at: nowIso,
    updated_at: nowIso,
    source_page: typeof input.source_page === 'string' && input.source_page.startsWith('/') ? input.source_page.slice(0, 120) : null,
    market: normalizeMarket(input.market, 'NL')
  }, { now: nowIso });
  existingList.push(item);
  if (!saveSavedParts(existingList, storage)) {
    return { success: false, error: 'STORAGE_WRITE_FAILED', duplicate: false, item: null };
  }
  return { success: true, duplicate: false, added: true, updated: false, item };
}

export function updateSavedPart(id, patch = {}, customStorage = null, { now = new Date() } = {}) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE', item: null };
  const list = loadSavedParts(storage);
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return { success: false, error: 'PART_NOT_FOUND', item: null };
  const prev = list[index];
  const nowIso = normalizeIsoNow(now);
  const nextPatch = { ...prev, updated_at: nowIso };

  if (patch.quantity !== undefined) nextPatch.quantity = normalizeQuantity(patch.quantity, prev.quantity);
  if (patch.note !== undefined) nextPatch.note = normalizeNote(patch.note);
  if (patch.status !== undefined) {
    const status = String(patch.status).trim().toUpperCase();
    if (!VALID_PART_STATUSES.has(status)) return { success: false, error: 'INVALID_STATUS', item: null };
    nextPatch.status = status;
  }
  let modelChanged = false;
  if (patch.model_slug !== undefined) {
    nextPatch.model_slug = normalizeSlug(patch.model_slug);
    modelChanged = true;
  }
  if (patch.model_name !== undefined) {
    nextPatch.model_name = safeText(patch.model_name, 100);
    modelChanged = true;
  }
  if (patch.variant !== undefined) nextPatch.variant = safeText(patch.variant, 80);
  if (patch.machine_ref !== undefined) nextPatch.machine_ref = safeText(patch.machine_ref, 80);
  if (patch.proven_model_slugs !== undefined) {
    nextPatch.proven_model_slugs = normalizeProvenList([...(prev.proven_model_slugs || []), ...(patch.proven_model_slugs || [])], 32, 80).map((s) => s.toLowerCase());
  }
  if (patch.proven_model_names !== undefined) {
    nextPatch.proven_model_names = normalizeProvenList([...(prev.proven_model_names || []), ...(patch.proven_model_names || [])], 32, 100);
  }
  if (patch.fitment_proven === true) {
    if (nextPatch.model_slug) nextPatch.proven_model_slugs = normalizeProvenList([...(nextPatch.proven_model_slugs || []), nextPatch.model_slug], 32, 80);
    if (nextPatch.model_name) nextPatch.proven_model_names = normalizeProvenList([...(nextPatch.proven_model_names || []), nextPatch.model_name], 32, 100);
  }
  if (modelChanged || patch.fitment_proven === true) {
    // Recalculate explicitly: switching a machine never inherits an old proof.
    const slug = nextPatch.model_slug || null;
    const name = nextPatch.model_name || null;
    const slugs = (nextPatch.proven_model_slugs || []).map((s) => s.toLowerCase());
    const names = nextPatch.proven_model_names || [];
    if (!slug && !name) nextPatch.compatibility_status = PART_COMPATIBILITY.NO_MACHINE_SELECTED;
    else if ((slug && slugs.includes(slug)) || modelNamesMatch(names, name)) nextPatch.compatibility_status = PART_COMPATIBILITY.CONFIRMED_BY_FITMENT;
    else nextPatch.compatibility_status = PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL;
  }
  // The id is stable for a record; it is never rewritten to a duplicate id.
  nextPatch.id = prev.id;
  nextPatch.added_at = prev.added_at;
  const updated = sanitizeSavedPart(nextPatch, { now: nowIso });
  list[index] = updated;
  if (!saveSavedParts(list, storage)) return { success: false, error: 'STORAGE_WRITE_FAILED', item: null };
  return { success: true, item: updated };
}

export function removeSavedPart(id, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE' };
  const list = loadSavedParts(storage);
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) return { success: false, error: 'PART_NOT_FOUND' };
  return { success: saveSavedParts(next, storage), removed: true };
}

export function clearSavedParts(customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE' };
  return { success: writeJsonList(storage, PERSONAL_PARTS_STORAGE_KEY, []) };
}

export function summarizeSavedParts(items = [], { market = 'NL', availabilityByPart = null } = {}) {
  const list = (Array.isArray(items) ? items : []).map((item) => sanitizeSavedPart(item)).filter(Boolean);
  const activeMarket = normalizeMarket(market, 'NL');
  const counts = {
    total: list.length,
    open: list.filter((item) => item.status !== PART_STATUS.INSTALLED).length,
    installed: list.filter((item) => item.status === PART_STATUS.INSTALLED).length,
    saved: list.filter((item) => item.status === PART_STATUS.SAVED).length,
    purchased: list.filter((item) => item.status === PART_STATUS.PURCHASED).length,
    received: list.filter((item) => item.status === PART_STATUS.RECEIVED).length,
    compatibility_confirmed: list.filter((item) => item.compatibility_status === PART_COMPATIBILITY.CONFIRMED_BY_FITMENT).length,
    compatibility_unproven: list.filter((item) => item.compatibility_status === PART_COMPATIBILITY.NOT_PROVEN_FOR_MODEL).length,
    no_machine_selected: list.filter((item) => item.compatibility_status === PART_COMPATIBILITY.NO_MACHINE_SELECTED).length
  };
  const rows = list.map((item) => {
    const avail = availabilityByPart && typeof availabilityByPart === 'object'
      ? availabilityByPart[item.part_number]
      : null;
    const markets = avail && Array.isArray(avail.markets) ? avail.markets.map((m) => String(m).toLowerCase()) : null;
    const available = markets ? markets.includes(activeMarket.toLowerCase()) : null;
    return {
      ...item,
      market: activeMarket,
      availability: available === null
        ? 'NOT_MEASURED'
        : (available ? WATCH_STATUS.AVAILABLE : WATCH_STATUS.NO_VERIFIED_OFFER),
      has_verified_offer_in_market: available
    };
  });
  return { items: rows, counts, market: activeMarket };
}

/* ------------------------------------------------------------------ */
/* Parts Watch (local watchlist for parts without a verified offer)    */
/* ------------------------------------------------------------------ */

function availabilitySignature(availability) {
  const offersRaw = Array.isArray(availability?.offers) ? availability.offers : [];
  const offers = [];
  const seen = new Set();
  for (const offer of offersRaw) {
    const provider = safeText(offer?.provider, 24)?.toLowerCase();
    const marketplace = safeText(offer?.marketplace, 32)?.toLowerCase();
    if (!provider && !marketplace) continue;
    const key = `${provider || 'unknown'}|${marketplace || 'unknown'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    offers.push({ provider: provider || 'unknown', marketplace: marketplace || 'unknown' });
  }
  const available = availability?.available === true;
  const offerCount = Number.isFinite(Number(availability?.offer_count))
    ? Math.max(0, Math.trunc(Number(availability.offer_count)))
    : offers.length;
  const supplierKeys = offers.map((o) => `${o.provider}|${o.marketplace}`).sort();
  return {
    available,
    offer_count: available ? Math.max(offerCount, offers.length) : 0,
    offers,
    supplier_keys: supplierKeys,
    provider_set: [...new Set(offers.map((o) => o.provider))].sort(),
    marketplace_set: [...new Set(offers.map((o) => o.marketplace))].sort(),
    needs_evidence: availability?.needs_evidence === true,
    checked_at: null
  };
}

function normalizeWatchItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const partNumber = normalizePartNumber(raw.part_number);
  if (!partNumber) return null;
  const market = normalizeMarket(raw.market, 'NL');
  const status = VALID_WATCH_STATUSES.has(raw.status)
    ? raw.status
    : WATCH_STATUS.NO_VERIFIED_OFFER;
  const watchState = raw.watch_state && typeof raw.watch_state === 'object'
    ? {
        available: raw.watch_state.available === true,
        offer_count: Number.isFinite(Number(raw.watch_state.offer_count)) ? Math.max(0, Math.trunc(Number(raw.watch_state.offer_count))) : 0,
        offers: Array.isArray(raw.watch_state.offers) ? raw.watch_state.offers.map((o) => ({ provider: safeText(o?.provider, 24) || 'unknown', marketplace: safeText(o?.marketplace, 32) || 'unknown' })).slice(0, 20) : [],
        supplier_keys: normalizeProvenList(raw.watch_state.supplier_keys, 20, 64),
        provider_set: normalizeProvenList(raw.watch_state.provider_set, 20, 24),
        marketplace_set: normalizeProvenList(raw.watch_state.marketplace_set, 20, 32),
        needs_evidence: raw.watch_state.needs_evidence === true,
        checked_at: typeof raw.watch_state.checked_at === 'string' ? raw.watch_state.checked_at : null
      }
    : null;
  const notification = raw.notification && typeof raw.notification === 'object' && WATCH_NOTIFICATION_TYPES.includes(raw.notification.type)
    ? {
        type: raw.notification.type,
        created_at: typeof raw.notification.created_at === 'string' ? raw.notification.created_at : null,
        seen: raw.notification.seen === true,
        market,
        previous_offer_count: Number.isFinite(Number(raw.notification.previous_offer_count)) ? Number(raw.notification.previous_offer_count) : null,
        current_offer_count: Number.isFinite(Number(raw.notification.current_offer_count)) ? Number(raw.notification.current_offer_count) : null,
        counts_as_new_unique_buyable: raw.notification.counts_as_new_unique_buyable === true
      }
    : null;
  const history = Array.isArray(raw.transition_history)
    ? raw.transition_history.filter((h) => h && WATCH_NOTIFICATION_TYPES.includes(h.type)).slice(-20).map((h) => ({
        type: h.type,
        at: typeof h.at === 'string' ? h.at : null,
        market,
        counts_as_new_unique_buyable: h.counts_as_new_unique_buyable === true
      }))
    : [];
  return {
    schema_version: PERSONAL_PARTS_SCHEMA_VERSION,
    id: `pw_${partNumber}_${market.toLowerCase()}`,
    part_number: partNumber,
    part_name: safeText(raw.part_name, MAX_PART_NAME_LENGTH),
    model_slug: normalizeSlug(raw.model_slug),
    model_name: safeText(raw.model_name, 100),
    market,
    compatibility_status: VALID_COMPATIBILITY.has(raw.compatibility_status)
      ? raw.compatibility_status
      : PART_COMPATIBILITY.NO_MACHINE_SELECTED,
    status,
    added_at: (typeof raw.added_at === 'string' && Number.isFinite(Date.parse(raw.added_at))) ? new Date(raw.added_at).toISOString() : normalizeIsoNow(new Date()),
    last_checked_at: typeof raw.last_checked_at === 'string' ? raw.last_checked_at : null,
    has_ever_been_available: raw.has_ever_been_available === true,
    first_available_at: typeof raw.first_available_at === 'string' ? raw.first_available_at : null,
    watch_state: watchState,
    notification,
    transition_history: history,
    source_page: (typeof raw.source_page === 'string' && raw.source_page.startsWith('/')) ? raw.source_page.slice(0, 120) : null
  };
}

export function loadWatchlist(customStorage = null) {
  const storage = getStorage(customStorage);
  const rows = readJsonList(storage, PARTS_WATCH_STORAGE_KEY);
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const clean = normalizeWatchItem(row);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    out.push(clean);
  }
  return out;
}

export function saveWatchlist(items, customStorage = null) {
  const storage = getStorage(customStorage);
  const clean = (Array.isArray(items) ? items : []).map(normalizeWatchItem).filter(Boolean).slice(0, WATCHLIST_MAX_ITEMS);
  return writeJsonList(storage, PARTS_WATCH_STORAGE_KEY, clean);
}

/**
 * Adds a part to the local watchlist. Current availability is taken from the
 * existing buyable snapshot only, never guessed.
 */
export function addToWatchlist(input = {}, customStorage = null, { now = new Date(), availabilityByPart = null } = {}) {
  const partNumber = normalizePartNumber(input.part_number);
  if (!partNumber) return { success: false, error: 'INVALID_PART_NUMBER', duplicate: false, item: null };
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE', duplicate: false, item: null };
  const market = normalizeMarket(input.market, 'NL');
  const nowIso = normalizeIsoNow(now);
  const existingList = loadWatchlist(storage);
  const id = `pw_${partNumber}_${market.toLowerCase()}`;
  const duplicate = existingList.some((item) => item.id === id);
  const availability = availabilityByPart && typeof availabilityByPart === 'object'
    ? availabilityByPart[partNumber] || null
    : null;
  if (duplicate) {
    const existing = existingList.find((item) => item.id === id);
    return { success: true, duplicate: true, added: false, item: existing };
  }
  if (existingList.length >= WATCHLIST_MAX_ITEMS) {
    return { success: false, error: 'WATCHLIST_LIMIT_REACHED', duplicate: false, item: null };
  }
  const signature = availabilitySignature(availability);
  const status = signature.available
    ? WATCH_STATUS.AVAILABLE
    : (signature.needs_evidence ? WATCH_STATUS.NEEDS_EVIDENCE : WATCH_STATUS.NO_VERIFIED_OFFER);
  const item = normalizeWatchItem({
    part_number: partNumber,
    part_name: safeText(input.part_name, MAX_PART_NAME_LENGTH),
    model_slug: normalizeSlug(input.model_slug),
    model_name: safeText(input.model_name, 100),
    market,
    compatibility_status: VALID_COMPATIBILITY.has(input.compatibility_status)
      ? input.compatibility_status
      : PART_COMPATIBILITY.NO_MACHINE_SELECTED,
    status,
    added_at: nowIso,
    last_checked_at: nowIso,
    has_ever_been_available: signature.available,
    first_available_at: signature.available ? nowIso : null,
    watch_state: { ...signature, checked_at: nowIso },
    notification: null,
    transition_history: [],
    source_page: typeof input.source_page === 'string' && input.source_page.startsWith('/') ? input.source_page.slice(0, 120) : null
  });
  existingList.push(item);
  if (!saveWatchlist(existingList, storage)) {
    return { success: false, error: 'STORAGE_WRITE_FAILED', duplicate: false, item: null };
  }
  return { success: true, duplicate: false, added: true, item };
}

export function removeFromWatchlist(id, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE' };
  const list = loadWatchlist(storage);
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) return { success: false, error: 'WATCH_ITEM_NOT_FOUND' };
  return { success: saveWatchlist(next, storage), removed: true };
}

export function clearWatchlist(customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE' };
  return { success: writeJsonList(storage, PARTS_WATCH_STORAGE_KEY, []) };
}

export function markWatchNotificationSeen(id, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE' };
  const list = loadWatchlist(storage);
  const item = list.find((row) => row.id === id);
  if (!item) return { success: false, error: 'WATCH_ITEM_NOT_FOUND' };
  if (item.notification) item.notification.seen = true;
  const ok = saveWatchlist(list, storage);
  return { success: ok, item: ok ? item : null };
}

/**
 * Compares the stored watch state with fresh availability from the existing
 * buyable snapshot. Every transition is classified and kept locally.
 * Only the first-ever availability in a market counts as a new unique buy
 * opportunity.
 */
export function evaluateWatchAvailability({
  watchlist = null,
  currentByPart = {},
  customStorage = null,
  now = new Date(),
  persist = true
} = {}) {
  const storage = getStorage(customStorage);
  const list = Array.isArray(watchlist) ? watchlist.map(normalizeWatchItem).filter(Boolean) : loadWatchlist(storage);
  const nowIso = normalizeIsoNow(now);
  const updated = [];
  const transitions = [];
  const notifications = [];
  const counts = {
    first_availability: 0,
    new_supplier: 0,
    additional_offer: 0,
    offer_withdrawn: 0,
    offer_expired: 0,
    new_unique_buyable: 0,
    non_unique_new_offers: 0
  };
  const checkedParts = new Set();

  for (const item of list) {
    const currentRaw = currentByPart && typeof currentByPart === 'object'
      ? (currentByPart[item.part_number] || null)
      : null;
    // The endpoint returns one object per requested market; a manual map may
    // hold per-market entries. Only the watched market is evaluated.
    let availability = currentRaw;
    if (currentRaw && currentRaw.markets && typeof currentRaw.markets === 'object') {
      availability = currentRaw.markets[item.market.toLowerCase()] || currentRaw.markets[item.market] || null;
    }
    if (currentRaw && typeof currentRaw.available === 'boolean' && currentRaw.market && normalizeMarket(currentRaw.market, item.market) !== item.market) {
      availability = null;
    }
    if (!availability) {
      updated.push(item);
      continue;
    }
    checkedParts.add(item.part_number);
    const prev = item.watch_state || null;
    const sig = availabilitySignature(availability);
    const prevAvailable = Boolean(prev && prev.available);
    const prevOfferCount = prev ? Number(prev.offer_count) || 0 : 0;
    const prevSuppliers = new Set(Array.isArray(prev?.supplier_keys) ? prev.supplier_keys : []);
    const hasNewSupplier = sig.supplier_keys.some((key) => !prevSuppliers.has(key));

    let transition = WATCH_TRANSITION.NO_CHANGE;
    if (sig.available) {
      if (!item.has_ever_been_available && !prevAvailable) {
        transition = WATCH_TRANSITION.FIRST_AVAILABILITY;
      } else if (!prevAvailable) {
        // It was available before, then disappeared. A returning offer is never
        // a new unique buy opportunity; classify it by supplier change.
        transition = hasNewSupplier ? WATCH_TRANSITION.NEW_SUPPLIER : WATCH_TRANSITION.ADDITIONAL_OFFER;
      } else if (hasNewSupplier) {
        transition = WATCH_TRANSITION.NEW_SUPPLIER;
      } else if (sig.offer_count > prevOfferCount) {
        transition = WATCH_TRANSITION.ADDITIONAL_OFFER;
      } else if (sig.offer_count < prevOfferCount) {
        transition = WATCH_TRANSITION.OFFER_WITHDRAWN;
      }
    } else if (prevAvailable) {
      transition = WATCH_TRANSITION.OFFER_EXPIRED;
    }

    const countsAsNewUnique = transition === WATCH_TRANSITION.FIRST_AVAILABILITY;
    const countsAsNewOffer = transition === WATCH_TRANSITION.NEW_SUPPLIER
      || transition === WATCH_TRANSITION.ADDITIONAL_OFFER
      || transition === WATCH_TRANSITION.OFFER_WITHDRAWN
      || transition === WATCH_TRANSITION.OFFER_EXPIRED;

    let nextStatus;
    if (sig.available) nextStatus = WATCH_STATUS.AVAILABLE;
    else if (prevAvailable) nextStatus = WATCH_STATUS.NO_LONGER_AVAILABLE;
    else if (sig.needs_evidence) nextStatus = WATCH_STATUS.NEEDS_EVIDENCE;
    else nextStatus = WATCH_STATUS.NO_VERIFIED_OFFER;

    const next = {
      ...item,
      status: nextStatus,
      last_checked_at: nowIso,
      has_ever_been_available: item.has_ever_been_available || sig.available,
      first_available_at: item.first_available_at || (countsAsNewUnique ? nowIso : null),
      watch_state: { ...sig, checked_at: nowIso }
    };

    if (transition !== WATCH_TRANSITION.NO_CHANGE) {
      const historyEntry = {
        type: transition,
        at: nowIso,
        market: item.market,
        counts_as_new_unique_buyable: countsAsNewUnique
      };
      next.transition_history = [...(item.transition_history || []), historyEntry].slice(-20);
      next.notification = {
        type: transition,
        created_at: nowIso,
        seen: false,
        market: item.market,
        previous_offer_count: prevOfferCount,
        current_offer_count: sig.available ? sig.offer_count : 0,
        counts_as_new_unique_buyable: countsAsNewUnique
      };
      if (countsAsNewUnique) counts.first_availability += 1;
      else if (countsAsNewOffer) {
        counts.non_unique_new_offers += 1;
        if (transition === WATCH_TRANSITION.NEW_SUPPLIER) counts.new_supplier += 1;
        else if (transition === WATCH_TRANSITION.ADDITIONAL_OFFER) counts.additional_offer += 1;
        else if (transition === WATCH_TRANSITION.OFFER_WITHDRAWN) counts.offer_withdrawn += 1;
        else if (transition === WATCH_TRANSITION.OFFER_EXPIRED) counts.offer_expired += 1;
      }
      if (countsAsNewUnique) counts.new_unique_buyable += 1;
      transitions.push({
        id: item.id,
        part_number: item.part_number,
        market: item.market,
        type: transition,
        status: nextStatus,
        previous_offer_count: prevOfferCount,
        current_offer_count: sig.available ? sig.offer_count : 0,
        counts_as_new_unique_buyable: countsAsNewUnique
      });
      notifications.push({ ...next.notification, id: item.id, part_number: item.part_number, part_name: item.part_name });
    }
    // Keep older notifications visible only if no new transition occurred.
    updated.push(next);
  }

  const persisted = persist && storage ? saveWatchlist(updated, storage) : false;
  const expectedParts = new Set(list.map((item) => item.part_number));
  return {
    check_complete: expectedParts.size === checkedParts.size,
    checked_parts: [...checkedParts],
    watchlist: updated,
    transitions,
    notifications,
    counts,
    persisted
  };
}

export function getPendingWatchNotifications(watchlist = []) {
  return (Array.isArray(watchlist) ? watchlist : [])
    .map(normalizeWatchItem)
    .filter((item) => item && item.notification && item.notification.seen === false)
    .map((item) => ({ ...item.notification, id: item.id, part_number: item.part_number, part_name: item.part_name }));
}

/**
 * Local-only dedupe ledger for demand actions. Prevents repeated clicks from
 * producing multiple demand events on the same day even before the server-side
 * dedupe runs.
 */
export function shouldRecordDemandAction({
  part_number,
  model_slug = null,
  market = 'NL',
  action = '',
  customStorage = null,
  now = new Date()
} = {}) {
  const pn = normalizePartNumber(part_number);
  const act = safeText(action, 48)?.toUpperCase();
  if (!pn || !act) return false;
  const storage = getStorage(customStorage);
  if (!storage) return true; // no local ledger available; server still dedupes
  const nowDate = new Date(normalizeIsoNow(now));
  const day = nowDate.toISOString().slice(0, 10);
  const key = `${day}|${pn}|${normalizeSlug(model_slug) || 'general'}|${normalizeMarket(market, 'NL')}|${act}`;
  let ledger = {};
  try {
    const raw = storage.getItem(PARTS_DEMAND_LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ledger = parsed;
  } catch {
    ledger = {};
  }
  if (ledger[key]) return false;
  ledger[key] = nowDate.toISOString();
  // Keep the ledger bounded to the most recent 1,000 keys.
  const entries = Object.entries(ledger);
  if (entries.length > 1000) {
    entries.sort((a, b) => String(b[1]).localeCompare(String(a[1])));
    ledger = Object.fromEntries(entries.slice(0, 1000));
  }
  try {
    storage.setItem(PARTS_DEMAND_LOCAL_KEY, JSON.stringify(ledger));
  } catch {
    // ignore storage quota problems
  }
  return true;
}

/**
 * Local backup/import of the personal parts list and watchlist. Dossier backup
 * (V2) stays unchanged; this is a separate, explicitly local export.
 */
export function exportPersonalPartsBackup(customStorage = null) {
  const storage = getStorage(customStorage);
  return {
    format: 'stihldecoder-machinegarage-parts-backup',
    format_version: 1,
    exported_at: new Date().toISOString(),
    saved_parts: loadSavedParts(storage),
    watchlist: loadWatchlist(storage)
  };
}

export function importPersonalPartsBackup(raw, customStorage = null) {
  const storage = getStorage(customStorage);
  if (!storage) return { success: false, error: 'STORAGE_NOT_AVAILABLE' };
  let doc = raw;
  if (typeof raw === 'string') {
    try { doc = JSON.parse(raw); } catch { return { success: false, error: 'INVALID_JSON' }; }
  }
  if (!doc || typeof doc !== 'object' || doc.format !== 'stihldecoder-machinegarage-parts-backup') {
    return { success: false, error: 'INVALID_BACKUP_FORMAT' };
  }
  const saved = (Array.isArray(doc.saved_parts) ? doc.saved_parts : []).map((item) => sanitizeSavedPart(item)).filter(Boolean).slice(0, PERSONAL_PARTS_MAX_ITEMS);
  const watch = (Array.isArray(doc.watchlist) ? doc.watchlist : []).map(normalizeWatchItem).filter(Boolean).slice(0, WATCHLIST_MAX_ITEMS);
  const okParts = writeJsonList(storage, PERSONAL_PARTS_STORAGE_KEY, saved);
  const okWatch = writeJsonList(storage, PARTS_WATCH_STORAGE_KEY, watch);
  return { success: okParts && okWatch, saved_parts: saved.length, watchlist: watch.length };
}
