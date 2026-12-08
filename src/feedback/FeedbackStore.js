/**
 * Feedback & correction intake for STIHLDecoder.nl
 *
 * Phase 103 — the contact and corrections pages need a real, working intake.
 * Submissions are appended as JSON Lines to the persistent storage root that is
 * already used for the affiliate stores, so a deploy does not lose messages.
 *
 * Privacy: no IP address, user agent or other identifier is stored. Only what
 * the visitor explicitly submits (message, optional contact address, page URL).
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { resolveStorageRoot } from '../affiliate/AffiliateStoragePaths.js';

export const FEEDBACK_TYPES = Object.freeze(['vraag', 'correctie', 'overig']);
export const FEEDBACK_ISSUE_CATEGORIES = Object.freeze(['wrong_part', 'wrong_offer', 'no_nl_shipping', 'broken_link', 'other']);
export const FEEDBACK_MESSAGE_MIN = 10;
export const FEEDBACK_MESSAGE_MAX = 4000;
export const FEEDBACK_CONTACT_MAX = 200;
export const FEEDBACK_PAGE_URL_MAX = 500;
export const FEEDBACK_META_MAX = 80;

export function getFeedbackDir(env = process.env) {
  return path.join(resolveStorageRoot(env).root, 'feedback');
}

export function getFeedbackStorePath(env = process.env) {
  return path.join(getFeedbackDir(env), 'feedback.jsonl');
}

function cleanText(value) {
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
}

/**
 * Validates an incoming feedback payload.
 * @param {unknown} body parsed JSON body
 * @returns {{ ok: boolean, errors: string[], entry?: object }}
 */
export function validateFeedbackSubmission(body) {
  const errors = [];
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};

  const type = cleanText(payload.type || '').toLowerCase();
  if (!FEEDBACK_TYPES.includes(type)) {
    errors.push(`type moet een van: ${FEEDBACK_TYPES.join(', ')}`);
  }

  const message = cleanText(payload.message || '');
  if (message.length < FEEDBACK_MESSAGE_MIN) {
    errors.push(`bericht moet minimaal ${FEEDBACK_MESSAGE_MIN} tekens bevatten`);
  } else if (message.length > FEEDBACK_MESSAGE_MAX) {
    errors.push(`bericht mag maximaal ${FEEDBACK_MESSAGE_MAX} tekens bevatten`);
  }

  if (payload.consent !== true) {
    errors.push('toestemming voor het opslaan van de melding ontbreekt');
  }

  let contact = null;
  if (payload.contact != null && String(payload.contact).trim() !== '') {
    contact = cleanText(payload.contact);
    if (contact.length > FEEDBACK_CONTACT_MAX) {
      errors.push(`contactgegeven mag maximaal ${FEEDBACK_CONTACT_MAX} tekens bevatten`);
    }
  }

  let pageUrl = null;
  if (payload.page_url != null && String(payload.page_url).trim() !== '') {
    pageUrl = cleanText(payload.page_url);
    if (pageUrl.length > FEEDBACK_PAGE_URL_MAX) {
      errors.push(`pagina-URL mag maximaal ${FEEDBACK_PAGE_URL_MAX} tekens bevatten`);
    }
  }

  let partNumber = null;
  if (payload.part_number != null && String(payload.part_number).trim() !== '') {
    const cleanedPart = cleanText(payload.part_number).slice(0, FEEDBACK_META_MAX);
    const digitsOnly = cleanedPart.replace(/\D/g, '');
    partNumber = digitsOnly.length === 11 ? digitsOnly : cleanedPart;
  }

  let offerId = null;
  if (payload.offer_id != null && String(payload.offer_id).trim() !== '') {
    offerId = cleanText(payload.offer_id).slice(0, FEEDBACK_META_MAX);
  }

  let marketplace = null;
  if (payload.marketplace != null && String(payload.marketplace).trim() !== '') {
    marketplace = cleanText(payload.marketplace).slice(0, FEEDBACK_META_MAX);
  }

  let issueCategory = null;
  if (payload.issue_category != null && String(payload.issue_category).trim() !== '') {
    const rawCat = cleanText(payload.issue_category).toLowerCase();
    if (FEEDBACK_ISSUE_CATEGORIES.includes(rawCat)) {
      issueCategory = rawCat;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    errors: [],
    entry: {
      id: crypto.randomUUID(),
      received_at: new Date().toISOString(),
      type,
      message,
      contact,
      page_url: pageUrl,
      ...(partNumber ? { part_number: partNumber } : {}),
      ...(offerId ? { offer_id: offerId } : {}),
      ...(marketplace ? { marketplace } : {}),
      ...(issueCategory ? { issue_category: issueCategory } : {})
    }
  };
}

/**
 * Appends a validated entry to the feedback store.
 * @param {object} entry entry from validateFeedbackSubmission
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ id: string, stored: boolean, persistent: boolean, error?: string }}
 */
export function saveFeedbackEntry(entry, env = process.env) {
  const root = resolveStorageRoot(env);
  const dir = path.join(root.root, 'feedback');
  const file = path.join(dir, 'feedback.jsonl');

  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
    return { id: entry.id, stored: true, persistent: root.persistent };
  } catch (error) {
    return { id: entry.id, stored: false, persistent: root.persistent, error: error.message };
  }
}
