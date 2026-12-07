/**
 * src/components/de/GermanLegalPages.js
 *
 * Phase DE-3 — German Anbieterkennzeichnung (§ 5 DDG) and a German
 * Datenschutzerklärung (Art. 13 GDPR) based on what this application actually
 * processes.
 *
 * Facts used on the privacy page are taken from the running code, not assumed:
 *  - GA4 measurement ID comes from SiteAnalyticsInjector.js (consent mode v2,
 *    analytics_storage denied by default, anonymize_ip);
 *  - Microsoft Clarity (project zc7idfdot7) is loaded only after consent;
 *  - browser storage keys: stihl_cookie_consent, stihl_saved_machines;
 *  - the correction/feedback intake stores only the submitted message, an
 *    optional contact value and the page URL, without IP address or user agent;
 *  - the rate limiter keeps the IP address in memory only.
 *
 * Anything the operator has to supply (postal address, e-mail, register, VAT ID)
 * is rendered from src/legal/germanLegalProfile.js. A missing mandatory field is
 * shown as a visible blocker instead of an invented value.
 */

import { renderGermanDocument, renderGermanBreadcrumbs, buildGermanJsonLd } from './GermanLayout.js';
import { escapeHtml, translate } from '../../i18n/index.js';
import { getGermanLegalProfile, getGermanLegalBlockers } from '../../legal/germanLegalProfile.js';
import { GA_MEASUREMENT_ID } from '../SiteAnalyticsInjector.js';

const t = (key, vars) => translate('de-DE', key, vars);

const HOME_PATH = '/de/';
const IMPRINT_PATH = '/de/impressum/';
const PRIVACY_PATH = '/de/datenschutz/';
const LEGAL_PATH = '/de/rechtliches/';

/** Must match CLARITY_PROJECT_ID in src/components/SiteAnalytics.js (asserted by tests). */
export const CLARITY_PROJECT_ID = 'zc7idfdot7';

function renderBlockerBox(profile) {
  if (profile.ready) return '';
  const items = getGermanLegalBlockers(profile)
    .filter(blocker => blocker.mandatory)
    .map(blocker => `<li class="text-amber-100/90"><span class="font-semibold text-amber-200">${escapeHtml(blocker.label_de)}</span> — ${escapeHtml(t('legal.blockerValuePending'))}</li>`)
    .join('');
  return `
    <div class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 space-y-2 text-xs" data-legal-blocker-count="${profile.mandatoryMissing.length}">
      <h2 class="text-base font-bold text-amber-300">${escapeHtml(t('legal.blockerTitle'))}</h2>
      <p class="text-amber-100/90 leading-relaxed">${escapeHtml(t('legal.blockerBody'))}</p>
      <ul class="space-y-1 text-amber-100/90">${items}</ul>
    </div>`;
}

function renderValue(value, fallbackKey = 'legal.valueMissing') {
  if (value === null || value === undefined || value === '') {
    return `<span class="text-amber-300/90" data-legal-missing="true">${escapeHtml(t(fallbackKey))}</span>`;
  }
  return escapeHtml(String(value));
}

function renderAddressBlock(lines, fallbackKey = 'legal.valueMissing') {
  if (!Array.isArray(lines) || lines.length === 0) return renderValue(null, fallbackKey);
  return lines.map(line => escapeHtml(line)).join('<br>');
}

function renderSection({ heading, html, id }) {
  return `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs"${id ? ` id="${escapeHtml(id)}"` : ''}>
      <h2 class="text-lg font-bold text-white">${escapeHtml(heading)}</h2>
      <div class="text-gray-300 leading-relaxed space-y-2">${html}</div>
    </section>`;
}

/**
 * Imprint sections. Exported so tests and the launch-readiness gate can verify
 * the mandatory content without parsing the whole document.
 *
 * @param {ReturnType<typeof getGermanLegalProfile>} profile
 * @returns {Array<{id: string, heading: string, html: string}>}
 */
export function buildGermanImprintSections(profile) {
  const p = profile;
  return [
    {
      id: 'anbieter',
      heading: 'Angaben gemäß § 5 DDG',
      html: `<dl class="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-x-4 gap-y-2">
        <dt class="text-gray-400">Betreiber</dt>
        <dd class="text-gray-100">${renderValue(p.companyName || p.operatorName)}${p.companyName && p.operatorName ? `<br><span class="text-gray-300">${escapeHtml(p.operatorName)}</span>` : ''}</dd>
        <dt class="text-gray-400">Anschrift</dt>
        <dd class="text-gray-100" data-legal-field="address">${renderAddressBlock(p.addressLines)}</dd>
        <dt class="text-gray-400">Website</dt>
        <dd class="text-gray-100">${escapeHtml(p.origin)}/de/</dd>
      </dl>`
    },
    {
      id: 'kontakt',
      heading: 'Kontakt',
      html: `<dl class="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-x-4 gap-y-2">
        <dt class="text-gray-400">E-Mail</dt>
        <dd class="text-gray-100" data-legal-field="email">${renderValue(p.email)}</dd>
        <dt class="text-gray-400">Telefon</dt>
        <dd class="text-gray-100" data-legal-field="phone">${renderValue(p.phone, 'legal.phoneOptional')}</dd>
      </dl>
      <p class="text-2xs text-gray-400">${escapeHtml(t('legal.contactNote'))}</p>`
    },
    {
      id: 'register',
      heading: 'Registereintrag und Umsatzsteuer',
      html: `<dl class="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-x-4 gap-y-2">
        <dt class="text-gray-400">Handelsregister</dt>
        <dd class="text-gray-100">${renderValue(p.registry, 'legal.registryNotApplicable')}</dd>
        <dt class="text-gray-400">Umsatzsteuer-ID</dt>
        <dd class="text-gray-100">${renderValue(p.vatId, 'legal.vatNotApplicable')}</dd>
      </dl>`
    },
    {
      id: 'verantwortlich',
      heading: 'Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV',
      html: `<p>${renderValue(p.responsiblePerson || p.companyName || p.operatorName)}</p>
      <p>${renderAddressBlock(p.responsibleAddressLines.length > 0 ? p.responsibleAddressLines : p.addressLines)}</p>`
    },
    {
      id: 'streitbeilegung',
      heading: 'Verbraucherstreitbeilegung',
      html: `<p>${escapeHtml(t('legal.vsbg'))}</p>`
    },
    {
      id: 'haftung',
      heading: 'Haftung für Inhalte und Links',
      html: `<p>${escapeHtml(t('legal.liabilityBody'))}</p>
      <p>${escapeHtml(t('legal.linksBody'))}</p>`
    },
    {
      id: 'urheberrecht',
      heading: 'Urheberrecht und Marken',
      html: `<p>${escapeHtml(t('legal.copyrightBody'))}</p>
      <p>${escapeHtml(t('legal.trademarkBody'))}</p>`
    },
    {
      id: 'unabhaengigkeit',
      heading: 'Unabhängigkeit und Affiliate-Hinweise',
      html: `<p>${escapeHtml(t('home.independenceBody'))}</p>
      <p>${escapeHtml(t('affiliate.disclosureText'))}</p>
      <p>${escapeHtml(t('affiliate.amazon'))}</p>
      <p>${escapeHtml(t('legal.affiliatePartners'))}</p>`
    }
  ];
}

/**
 * German imprint page.
 * @param {ReturnType<typeof getGermanLegalProfile>} [profile]
 * @returns {string}
 */
export function renderGermanImprintPage(profile = getGermanLegalProfile()) {
  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs([
        { name: t('common.home'), path: HOME_PATH },
        { name: t('legal.title'), path: LEGAL_PATH },
        { name: t('legal.imprintTitle'), path: IMPRINT_PATH }
      ])}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('legal.imprintTitle'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('legal.imprintLead'))}</p>
      <p class="text-2xs text-gray-500">${escapeHtml(t('legal.updatedAt'))}</p>
    </section>

    ${renderBlockerBox(profile)}
    ${buildGermanImprintSections(profile).map(renderSection).join('')}

    <section class="text-2xs text-gray-500 space-y-1">
      <p><a href="${PRIVACY_PATH}" class="text-orange-400 hover:underline">${escapeHtml(t('legal.privacyTitle'))} →</a></p>
      <p><a href="${LEGAL_PATH}" class="text-orange-400 hover:underline">← ${escapeHtml(t('legal.title'))}</a></p>
    </section>
  `;

  const jsonLdData = buildGermanJsonLd({
    path: IMPRINT_PATH,
    name: t('legal.imprintTitle'),
    description: t('legal.imprintDescription'),
    breadcrumbs: [
      { name: t('common.home'), path: HOME_PATH },
      { name: t('legal.title'), path: LEGAL_PATH },
      { name: t('legal.imprintTitle'), path: IMPRINT_PATH }
    ]
  });

  return renderGermanDocument({
    title: `${t('legal.imprintTitle')} | STIHLDecoder`,
    description: t('legal.imprintDescription'),
    path: IMPRINT_PATH,
    neutralPath: '/privacy/',
    bodyHtml: body,
    jsonLdData,
    existsInBothLanguages: false
  });
}

/**
 * Privacy sections. Exported for the readiness gate.
 * @param {ReturnType<typeof getGermanLegalProfile>} profile
 * @returns {Array<{id: string, heading: string, html: string}>}
 */
export function buildGermanPrivacySections(profile) {
  const p = profile;
  return [
    {
      id: 'verantwortlicher',
      heading: '1. Verantwortlicher',
      html: `<p>Verantwortlich für die Datenverarbeitung auf dieser Website ist:</p>
      <p class="text-gray-100">${renderValue(p.companyName || p.operatorName)}<br>${renderAddressBlock(p.addressLines)}<br>E-Mail: ${renderValue(p.email)}</p>
      <p class="text-2xs text-gray-400">${escapeHtml(t('legal.dpoNote'))}</p>`
    },
    {
      id: 'grundsaetze',
      heading: '2. Grundsätze und Umfang',
      html: `<p>${escapeHtml(t('privacy.principles'))}</p>
      <p>${escapeHtml(t('privacy.noAccounts'))}</p>`
    },
    {
      id: 'hosting',
      heading: '3. Hosting und Server-Logfiles',
      html: `<p>${escapeHtml(t('privacy.hosting'))}</p>
      <p>${escapeHtml(t('privacy.rateLimit'))}</p>`
    },
    {
      id: 'reichweite',
      heading: '4. Reichweitenmessung mit Einwilligung',
      html: `<p>${escapeHtml(t('privacy.gaIntro', { id: GA_MEASUREMENT_ID }))}</p>
      <ul class="list-disc list-inside space-y-1">
        <li>${escapeHtml(t('privacy.gaConsent'))}</li>
        <li>${escapeHtml(t('privacy.gaAnonymize'))}</li>
        <li>${escapeHtml(t('privacy.clarity', { id: CLARITY_PROJECT_ID }))}</li>
        <li>${escapeHtml(t('privacy.gaRevoke'))}</li>
      </ul>
      <p class="text-2xs text-gray-400">${escapeHtml(t('privacy.consentStorage'))}</p>`
    },
    {
      id: 'affiliate',
      heading: '5. Affiliate-Links zu eBay und Amazon',
      html: `<p>${escapeHtml(t('privacy.affiliateIntro'))}</p>
      <ul class="list-disc list-inside space-y-1">
        <li>${escapeHtml(t('privacy.affiliateEbay'))}</li>
        <li>${escapeHtml(t('privacy.affiliateAmazon'))}</li>
        <li>${escapeHtml(t('privacy.affiliateNoCookies'))}</li>
        <li>${escapeHtml(t('privacy.affiliateNoCost'))}</li>
      </ul>`
    },
    {
      id: 'lokal',
      heading: '6. Lokale Speicherung im Browser',
      html: `<p>${escapeHtml(t('privacy.localStorageIntro'))}</p>
      <ul class="list-disc list-inside space-y-1">
        <li><code class="font-mono text-3xs text-gray-200">stihl_cookie_consent</code> — ${escapeHtml(t('privacy.localConsent'))}</li>
        <li><code class="font-mono text-3xs text-gray-200">stihl_saved_machines</code> — ${escapeHtml(t('privacy.localMachines'))}</li>
      </ul>
      <p class="text-2xs text-gray-400">${escapeHtml(t('privacy.localDelete'))}</p>`
    },
    {
      id: 'feedback',
      heading: '7. Korrektur- und Feedback-Formular',
      html: `<p>${escapeHtml(t('privacy.feedback'))}</p>
      <p>${escapeHtml(t('privacy.feedbackLegal'))}</p>`
    },
    {
      id: 'empfaenger',
      heading: '8. Empfänger und Drittländer',
      html: `<p>${escapeHtml(t('privacy.recipients'))}</p>`
    },
    {
      id: 'dauer',
      heading: '9. Speicherdauer',
      html: `<p>${escapeHtml(t('privacy.retention'))}</p>`
    },
    {
      id: 'rechte',
      heading: '10. Ihre Rechte',
      html: `<p>${escapeHtml(t('privacy.rights'))}</p>
      <p>${escapeHtml(t('privacy.complaint'))}</p>`
    },
    {
      id: 'automatisiert',
      heading: '11. Keine automatisierte Entscheidungsfindung',
      html: `<p>${escapeHtml(t('privacy.noAutomated'))}</p>`
    },
    {
      id: 'aenderungen',
      heading: '12. Änderungen dieser Erklärung',
      html: `<p>${escapeHtml(t('privacy.changes'))}</p>`
    }
  ];
}

/**
 * German privacy page.
 * @param {ReturnType<typeof getGermanLegalProfile>} [profile]
 * @returns {string}
 */
export function renderGermanPrivacyPage(profile = getGermanLegalProfile()) {
  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs([
        { name: t('common.home'), path: HOME_PATH },
        { name: t('legal.title'), path: LEGAL_PATH },
        { name: t('legal.privacyTitle'), path: PRIVACY_PATH }
      ])}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('legal.privacyTitle'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('legal.privacyLead'))}</p>
      <p class="text-2xs text-gray-500">${escapeHtml(t('legal.updatedAt'))}</p>
    </section>

    ${renderBlockerBox(profile)}
    ${buildGermanPrivacySections(profile).map(renderSection).join('')}

    <section class="text-2xs text-gray-500 space-y-1">
      <p><a href="${IMPRINT_PATH}" class="text-orange-400 hover:underline">${escapeHtml(t('legal.imprintTitle'))} →</a></p>
      <p><a href="${LEGAL_PATH}" class="text-orange-400 hover:underline">← ${escapeHtml(t('legal.title'))}</a></p>
    </section>
  `;

  const jsonLdData = buildGermanJsonLd({
    path: PRIVACY_PATH,
    name: t('legal.privacyTitle'),
    description: t('legal.privacyDescription'),
    breadcrumbs: [
      { name: t('common.home'), path: HOME_PATH },
      { name: t('legal.title'), path: LEGAL_PATH },
      { name: t('legal.privacyTitle'), path: PRIVACY_PATH }
    ]
  });

  return renderGermanDocument({
    title: `${t('legal.privacyTitle')} | STIHLDecoder`,
    description: t('legal.privacyDescription'),
    path: PRIVACY_PATH,
    neutralPath: '/privacy/',
    bodyHtml: body,
    jsonLdData,
    existsInBothLanguages: false
  });
}

export const GERMAN_LEGAL_PATHS = Object.freeze({
  hub: LEGAL_PATH,
  imprint: IMPRINT_PATH,
  privacy: PRIVACY_PATH
});
