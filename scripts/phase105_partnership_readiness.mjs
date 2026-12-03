/**
 * scripts/phase105_partnership_readiness.mjs
 *
 * Meet de actuele gereedheid van de marketplace-koppelingen zonder iets te
 * claimen dat niet is aangetoond:
 * - Amazon Creators API: bestaande preflight (geen netwerkoproep) en bestaande
 *   adapter-eligibility op basis van werkelijk verzonden eenheden;
 * - eBay Browse API: bestaande client-preflight en, alleen wanneer volledig
 *   geconfigureerd, één geautoriseerde tokenpoging met classificatie van 401/
 *   403/429;
 * - Google Search Console: bestaande autorisatiedetectie van Phase 104C.
 *
 * Er worden geen credentials gelogd, geen aankopen gedaan en geen quota
 * verspild aan zoekopdrachten zonder toegang.
 *
 * Gebruik: node scripts/phase105_partnership_readiness.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCreatorsProbe } from './phase67_creators_probe.mjs';
import { detectAuthMode, REQUIRED_ENV_VARS } from './phase104c_gsc_sync.mjs';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { AmazonCreatorsAdapter } from '../src/affiliate/AmazonCreatorsAdapter.js';
import { classifyEbayAccess, describeCreatorsReadiness, PARTNERSHIP_STATUS } from '../src/affiliate/PartnershipReadiness.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportPath = path.join(rootDir, 'reports', 'phase105_partnership_readiness.json');

function readJson(relativePath) {
  const absolute = path.join(rootDir, relativePath);
  if (!fs.existsSync(absolute)) return null;
  return JSON.parse(fs.readFileSync(absolute, 'utf8'));
}

async function main() {
  const baseline = readJson('reports/phase105_commercial_baseline.json');
  const shippedUnits = baseline?.totals?.shipped ?? null;

  const preflightNl = await runCreatorsProbe(['--preflight', '--marketplace', 'amazon.nl']);
  const preflightDe = await runCreatorsProbe(['--preflight', '--marketplace', 'amazon.de']);
  const adapter = new AmazonCreatorsAdapter({ mode: 'DISABLED' });
  const eligibility = adapter.checkEligibility({ qualifyingSalesCount: Number.isFinite(shippedUnits) ? shippedUnits : 0 });

  const ebayClient = new EbayBrowseApiClient();
  const ebayPreflight = ebayClient.preflight();
  let ebayProbe = { httpStatus: null, authError: null };
  if (ebayPreflight.ready) {
    const token = await ebayClient.getAccessToken();
    ebayProbe = { httpStatus: token ? 200 : null, authError: token ? null : ebayClient.lastAuthError };
  }
  const ebayAccess = classifyEbayAccess({
    enabled: ebayPreflight.enabled,
    ready: ebayPreflight.ready,
    missing: ebayPreflight.missing,
    httpStatus: ebayProbe.httpStatus,
    authError: ebayProbe.authError
  });

  const gscAuthMode = detectAuthMode(process.env);

  const report = {
    phase: '105',
    generated_at: new Date().toISOString(),
    amazon_creators: describeCreatorsReadiness({ preflightNl, preflightDe, eligibility }),
    ebay_browse: {
      ...ebayAccess,
      probe: ebayPreflight.ready ? 'AUTHORIZED_TOKEN_ATTEMPT' : 'NOT_PROBED',
      rate_limit_probe: 'NOT_CALLED',
      note: ebayPreflight.ready
        ? 'Alleen een tokenpoging met bestaande autorisatie; geen zoekopdracht en geen nieuw quotum verbruikt.'
        : 'Niet geconfigureerd; er is geen enkel verzoek naar de eBay-API gedaan.'
    },
    google_search_console: {
      status: gscAuthMode ? 'AUTHORIZED_' + gscAuthMode : PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS,
      auth_mode: gscAuthMode,
      required_env_variants: Object.values(REQUIRED_ENV_VARS),
      scope: 'https://www.googleapis.com/auth/webmasters.readonly',
      note: 'Uitsluitend lezende inname; zonder autorisatie wordt er niets gesynchroniseerd.'
    },
    rules: {
      credentials_never_logged: true,
      artificial_purchases: false,
      searches_without_access: false,
      quota_respected: true
    }
  };

  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('▶ Phase 105 — marketplace-gereedheid');
  console.log(`  Amazon Creators: ${report.amazon_creators.status}, eligibility ${eligibility.eligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE'} (${eligibility.salesCount}/${eligibility.salesRequired} verzonden, nog ${eligibility.salesRemaining})`);
  console.log(`  eBay Browse: ${ebayAccess.status}${ebayAccess.missing_env_vars?.length ? ` (ontbrekend: ${ebayAccess.missing_env_vars.join(', ')})` : ''}`);
  console.log(`  Google Search Console: ${report.google_search_console.status}`);
  console.log('  rapport: reports/phase105_partnership_readiness.json');
}

main();
