/**
 * src/seo/OwnerGscReports.js
 *
 * Search Console facts the site owner read in the Search Console interface and
 * reported back. This environment has no authorized Search Console access
 * (`GSC_ACCESS_TOKEN` / `GSC_SITE_URL` are absent), so these entries are kept as
 * a separate, labelled source that is never mixed into an API block and never
 * extrapolated to URLs the owner did not inspect.
 *
 * Rules:
 *  - One entry per owner session, with the date it was read.
 *  - Only what was reported: a URL status is recorded as INDEXED,
 *    DISCOVERED_NOT_INDEXED or UNKNOWN, and never estimated.
 *  - A later session replaces an earlier one for the same URL. The history stays
 *    in the array so growth between two dates stays visible.
 */

import { DE_PREFIX } from '../i18n/locales.js';

export const PROVENANCE_OWNER_REPORT = 'GSC_OWNER_REPORT';

/**
 * @typedef {Object} OwnerGscReport
 * @property {string} source_id
 * @property {string} provenance
 * @property {string} collected_on
 * @property {string} reported_by
 * @property {Array<Object>} properties
 * @property {Object} sitemap
 * @property {Array<{path: string, google_status: string, google_note: string, mobile_crawl?: string, canonical?: string}>} url_states
 */

/** @type {ReadonlyArray<OwnerGscReport>} */
export const OWNER_GSC_REPORTS = Object.freeze([
  Object.freeze({
    source_id: 'owner_gsc_2026-12-08',
    provenance: PROVENANCE_OWNER_REPORT,
    collected_on: '2026-12-08',
    reported_by: 'site owner, read in the Search Console interface',
    properties: [
      { property: 'sc-domain:stihldecoder.nl', type: 'domain', exists: true },
      { property: 'https://www.stihldecoder.nl/de/', type: 'url_prefix', exists: true }
    ],
    sitemap: {
      submitted: true,
      submitted_on: '2026-12-08',
      submitted_url: 'https://www.stihldecoder.nl/de/sitemap.xml',
      urls_received: 75,
      errors: 0,
      warnings: 0,
      read_by_google: true
    },
    url_states: [
      { path: '/de/', google_status: 'UNKNOWN', google_note: 'URL is unknown to Google at the first inspection.' },
      { path: '/de/kettingzagen/ms-261/', google_status: 'UNKNOWN', google_note: 'URL is unknown to Google at the first inspection.' },
      { path: '/de/kettingzagen/ms-261/ersatzteile/', google_status: 'DISCOVERED_NOT_INDEXED', google_note: 'Discovered, not yet indexed.' }
    ]
  }),
  Object.freeze({
    source_id: 'owner_gsc_2026-12-10',
    provenance: PROVENANCE_OWNER_REPORT,
    collected_on: '2026-12-10',
    reported_by: 'site owner, read in the Search Console interface and reported in the DE-9 brief',
    properties: [
      { property: 'sc-domain:stihldecoder.nl', type: 'domain', exists: true },
      { property: 'https://www.stihldecoder.nl/de/', type: 'url_prefix', exists: true }
    ],
    sitemap: {
      submitted: true,
      submitted_on: '2026-12-08',
      submitted_url: 'https://www.stihldecoder.nl/de/sitemap.xml',
      urls_received: 75,
      errors: 0,
      warnings: 0,
      read_by_google: true,
      read_on: '2026-12-10'
    },
    sitemap_index: {
      url: 'https://www.stihldecoder.nl/sitemap.xml',
      read_by_google: true,
      read_on: '2026-12-10'
    },
    url_states: [
      {
        path: '/de/',
        google_status: 'INDEXED',
        google_note: 'Indexed. Mobile crawl successful. Google selected the page\'s own URL as canonical.',
        mobile_crawl: 'SUCCESSFUL',
        canonical: 'CORRECT_SELF_REFERENCING'
      },
      {
        path: '/de/kettingzagen/ms-261/ersatzteile/',
        google_status: 'INDEXED',
        google_note: 'Indexed. Mobile crawl successful. Google selected the page\'s own URL as canonical.',
        mobile_crawl: 'SUCCESSFUL',
        canonical: 'CORRECT_SELF_REFERENCING'
      }
    ]
  })
]);

/**
 * The most recent owner session. Falls back to the newest entry by date so a
 * future report only has to be appended to the list.
 *
 * @param {ReadonlyArray<OwnerGscReport>} [reports]
 * @returns {OwnerGscReport|null}
 */
export function getLatestOwnerGscReport(reports = OWNER_GSC_REPORTS) {
  const list = Array.isArray(reports) ? reports.filter(report => report && report.collected_on) : [];
  if (!list.length) return null;
  return list.slice().sort((a, b) => String(a.collected_on).localeCompare(String(b.collected_on))).pop();
}

/**
 * Counts the URLs the owner reported as indexed in the latest session.
 *
 * @param {OwnerGscReport|null} [report]
 * @returns {number}
 */
export function countOwnerReportedIndexed(report = getLatestOwnerGscReport()) {
  if (!report || !Array.isArray(report.url_states)) return 0;
  return report.url_states.filter(state => state.google_status === 'INDEXED').length;
}

/**
 * German path of a URL the owner inspected, so an audit can compare the reported
 * status with the live page. Only `/de/` paths are part of the German surface.
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isGermanOwnerPath(path) {
  return String(path || '').startsWith(`${DE_PREFIX}/`);
}
