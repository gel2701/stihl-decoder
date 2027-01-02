import http from 'http';
import crypto from 'crypto';
import { startClarityDailyScheduler, getClarityPublicSummary, buildClaritySiteComparison } from './src/analytics/ClarityExportClient.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PRIMARY_HOST, PRIMARY_ORIGIN, SITE_URL, buildCanonicalUrl, getTrustedDeploymentHosts, SITE_AUTHOR, SITE_CONTENT_REVIEWED } from './src/config.js';
import {
  getDatabaseHealthSnapshot,
  getDatabasePath,
  isPersistentDiskActive,
  getDatabaseConnection,
  savePublicPassportRecord,
  getPublicPassportRecord,
  updatePublicPassportRecord
} from './src/databaseConfig.js';
import { sanitizePassportForShare, renderPublicPassportHtml } from './src/components/PublicPassportTemplate.js';
import { decodeStihlCode } from './src/decoder.js';
import { buildSearchableIdentities, normalizeSearchQuery } from './src/globalModelSearch.js';
import { getAutocompleteSuggestions } from './src/search/IntelligentSearchEngine.js';
import { searchIntelligentParts } from './src/search/IntelligentPartsSearchEngine.js';
import { handleDecodeApiV1 } from './src/StihlDecoderController.js';
import { renderModelPageHtml } from './src/components/ModelPageTemplate.js';
import { renderIntentPageHtml } from './src/components/IntentPageTemplate.js';
import { renderCategoryPageHtml } from './src/components/CategoryPageTemplate.js';
import { renderComparisonPageHtml } from './src/components/ComparisonPageTemplate.js';
import { renderModelPartsPageHtml } from './src/components/ModelPartsPageTemplate.js';
import { renderPartsDiscoveryPageHtml } from './src/components/PartsDiscoveryPageTemplate.js';
import { renderMaintenanceAccessoriesPage } from './src/components/MaintenanceAccessoriesPage.js';
import { ACCESSORIES_NL_PATH, ACCESSORIES_DE_PATH } from './src/maintenance/AccessoryCatalog.js';
import { renderPartDetailPageHtml } from './src/components/PartDetailPageTemplate.js';
import { renderPrivacyPolicyHtml } from './src/components/PrivacyPolicyTemplate.js';
import { PartCatalogResolver } from './src/parts/PartCatalogResolver.js';
import { PartNormalizer } from './src/parts/PartNormalizer.js';
import {
  loadArchiveDiagramCandidates,
  loadArchiveVisualValidation,
  findArchivePreviewDrawingById,
  buildArchivePreviewSection
} from './src/parts/DiagramSourceRegister.js';
import { renderArchivePreviewGalleryHtml } from './src/components/ArchivePreviewGalleryTemplate.js';
import { renderGuidePageHtml } from './src/components/GuidePageTemplate.js';
import { renderRepairFinderHtml } from './src/components/RepairFinderTemplate.js';
import { renderRepairAuthorityPageHtml } from './src/components/RepairAuthorityPageTemplate.js';
import { findRepairAuthorityEntryByNlPath, findRepairAuthorityEntryByDePath, getRepairAuthorityEntriesForModel } from './src/repair/RepairAuthorityCatalog.js';
import { resolveTechnicalFields } from './src/TechnicalFieldResolver.js';
import { buildRepairToPartsLinks } from './src/RepairToPartsIntelligence.js';
import { buildMaintenancePassportData } from './src/components/MaintenanceParts.js';
import { buildRepairSymptomDiagnostics } from './src/RepairSymptomIntelligence.js';
import { SERVICE_KITS_REGISTRY } from './src/data/serviceKitsRegistry.js';
import { getPartAffiliateOffers } from './src/search/IntelligentPartsSearchEngine.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from './src/affiliate/MarketContext.js';
import { generateSitemapXml, generateSitemapIndexXml, generateNlSitemapXml, generateDeSitemapXml, generateRobotsTxt } from './src/components/SitemapGenerator.js';
import { generateSeoAuditReport } from './src/components/SeoAuditEngine.js';
import { renderInternalQualityDashboardHtml } from './src/components/InternalQualityDashboardTemplate.js';
import { getOfficialManualLinksForModel } from './src/components/OfficialManuals.js';
import { measureCatalogCoverage } from './scripts/measure_catalog_coverage.mjs';
import { logStihlEvent, EVENT_TYPES, getOutboundTelemetrySummary, isBotUserAgent } from './src/components/AnalyticsTracker.js';
import { detectAutomatedClient } from './src/analytics/AffiliateClickIntegrity.js';
import { normalizeAffiliateClickFields } from './src/analytics/AffiliateClickFields.js';
import { normalizeSearchIntentTelemetry } from './src/analytics/SearchIntentNormalizer.js';
import { getAffiliateOverview, loadGscPriorityDocument } from './src/analytics/AffiliateOverviewReader.js';
import { renderBreadcrumbsHtml } from './src/components/Breadcrumbs.js';
import { AffiliateOfferResolver } from './src/affiliate/AffiliateOfferResolver.js';
import { defaultVerifiedOfferRegistry } from './src/affiliate/VerifiedOfferRegistry.js';
import { reconcileEbayStoreFromArchive, reconcileNeedsEvidenceLedgerFromArchive } from './src/affiliate/EbayStoreBootstrap.js';
import { getEbayOfferStorePath, getNeedsEvidenceLedgerPath, getPhase109OutputDir, resolveStorageRoot, getAmazonContinuousQueuePath, getAmazonContinuousStatusPath, getAmazonActiveOverlayPath, getCommissionLedgerPath, isPersistentStorageConfigured } from './src/affiliate/AffiliateStoragePaths.js';
import { previewPartnerCommissionCsv, importPartnerCommissionCsv, summarizeCommissionLedger } from './src/analytics/PartnerRevenueLedger.js';
import { renderAdminRevenueImportAuthGateHtml, renderAdminRevenueImportHtml } from './src/components/AdminRevenueImportTemplate.js';
import {
  ensureAndReconcileFieldObservations,
  enqueueFieldObservation,
  listSerialVerificationQueue,
  verifySerialObservationOfficially
} from './src/serial/SerialVerificationPipeline.js';

// Phase 96: proven eBay offers are committed to data/affiliate/ebay_offers.json,
// while the site reads the persistent store. Add the committed ACTIVE offers to
// that store once per boot via the normal write route; nothing is ever removed.
if (resolveStorageRoot().persistent) {
  try {
    const ebayBootstrap = reconcileEbayStoreFromArchive({
      archivePath: path.join(process.cwd(), 'data', 'affiliate', 'ebay_offers.json'),
      storePath: getEbayOfferStorePath(),
      campaignId: process.env.EBAY_EPN_CAMPAIGN_ID
    });
    if (ebayBootstrap.applied) {
      console.log(`[affiliate] eBay store reconciled with committed offers: +${ebayBootstrap.added} ACTIVE (${ebayBootstrap.already_present} already present, ${ebayBootstrap.rejected} rejected)`);
    }
    // The provider cached its offer snapshot when this module graph was
    // imported, i.e. before the reconciliation above wrote the committed
    // offers. Reload it so this process serves the published offers without
    // waiting for another restart.
    if (AffiliateOfferResolver.refreshDefaultEbayOffers({ ebayStorePath: getEbayOfferStorePath() })) {
      console.log('[affiliate] eBay resolver cache reloaded after boot reconciliation');
    }
    // Wave 8E: keep committed NEEDS_EVIDENCE candidates on the persistent disk.
    // Evidence only; nothing here can become an ACTIVE offer.
    const ledgerBootstrap = reconcileNeedsEvidenceLedgerFromArchive({
      archivePath: path.join(process.cwd(), 'data', 'affiliate', 'needs_evidence_candidates.json'),
      storePath: getNeedsEvidenceLedgerPath()
    });
    if (ledgerBootstrap.applied) {
      console.log(`[affiliate] NEEDS_EVIDENCE ledger reconciled: +${ledgerBootstrap.added} candidates (${ledgerBootstrap.total_after} stored)`);
    }
  } catch (error) {
    console.error('[affiliate] eBay store reconciliation skipped:', error.message);
  }
}

// Phase 59E.1: Controlled Amazon ASIN Live Pilot Launch (3 vetted spark plugs)
if (process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false') {
  defaultVerifiedOfferRegistry.productionActivationAllowed = true;
  // Phase 79B hotfix: direct-link eligibility comes from the registry data itself
  // (status ACTIVE + runtime Two-Gate verification + per-marketplace caps + NL
  // shipping proof). The old hardcoded 3-part fallback whitelist hid 83 of the 86
  // active parts behind a search fallback. An explicit operator override still wins.
  defaultVerifiedOfferRegistry.activeWhitelist = process.env.AMAZON_PILOT_ACTIVE_PARTS
    ? new Set(process.env.AMAZON_PILOT_ACTIVE_PARTS.split(',').map(s => PartNormalizer.normalizePartNumber(s.trim())).filter(Boolean))
    : null;
}

// Eager database initialization
getDatabaseConnection();
import {
  getSafeCategorySlug,
  getSafeModelPath,
  getSafeModelPartsPath,
  getValuationPublicationState,
  resolveComparisonRoute,
  isGuidePublished,
  isIntentPublished,
  CATEGORY_REGISTRY,
  getGuideRouteConfig,
  getIntentRouteConfig,
  INTENT_ROUTE_CONFIG,
  getCanonicalPartSeriesCodes
} from './src/publicationRules.js';
import { getPartIndexationPilotList, isPartIndexationPilotEnabled } from './src/seo/PartIndexationPilot.js';
import { isPartIndexable, getAllIndexablePartsList, getIndexablePartEntry } from './src/seo/PartIndexationRegistry.js';
import {
  getVerifiedPartsBySeries,
  hasVerifiedIndexSeries,
  getVerifiedIndexPartsForSeries
} from './src/parts/VerifiedPartNumberIndex.js';
import { installSiteAnalyticsResponseInjection } from './src/components/SiteAnalyticsInjector.js';
import { installSecurityHeaders } from './src/components/SecurityHeaders.js';
import { AUTHORITY_PAGES, renderAuthorityPageHtml } from './src/components/AuthorityPagesTemplate.js';
import { generateLlmsTxt } from './src/components/LlmsTxtGenerator.js';
import { collectDatabaseMonitorStats, collectBuyablePartsSnapshot, collectPartsWatchSnapshot, buildBuyableMarketSets, DATABASE_MONITOR_PATH } from './src/databaseMonitor.js';
import { renderDatabaseMonitorHtml } from './src/components/DatabaseMonitorTemplate.js';
import { buildVideoCommerceDashboard } from './src/video/VideoCommerceDashboard.js';
import {
  getVideoCommerceEntry,
  listVideoCommerceEntries,
  registerCustomVideoProfile,
  validateVideoProfileInput
} from './src/video/VideoCommerceRegistry.js';
import { resolveVideoProducts } from './src/video/VideoProductResolver.js';
import { generateYouTubeDescriptions } from './src/video/YouTubeDescriptionGenerator.js';
import {
  fetchYouTubePublicationMetadata,
  buildPublicationMetadataRecord
} from './src/video/YouTubePublicationMetadata.js';
import {
  getVideoDescriptionStatePath,
  recordDescriptionState
} from './src/video/VideoProfileStore.js';
import {
  VIDEO_COMMERCE_DASHBOARD_PATH,
  buildVideoCommerceCsv,
  renderVideoCommerceDashboardHtml
} from './src/components/VideoCommerceDashboardTemplate.js';
import { renderAdminLoginHtml } from './src/components/AdminLoginTemplate.js';
import {
  ADMIN_LOGIN_PATH,
  ADMIN_LOGOUT_PATH,
  ADMIN_SESSION_COOKIE,
  ADMIN_LOGIN_CSRF_COOKIE,
  createAdminAuth,
  getConfiguredAdminKey,
  parseCookies
} from './src/auth/AdminAuth.js';
import { buildStructuredData } from './src/components/StructuredData.js';
// Phase DE-1: German preview pages under /de/ (same data layer, German market).
import {
  renderGermanHomePage,
  renderGermanModelSearchPage,
  renderGermanModelPage,
  renderGermanModelPartsPage,
  renderGermanPartPage,
  renderGermanDecoderPage,
  renderGermanPassportPage,
  renderGermanLegalPage,
  renderGermanNotFoundPage
} from './src/components/de/GermanPages.js';
import { renderGermanPartsSearchPage } from './src/components/de/GermanPartsSearchPage.js';
import { renderGermanImprintPage, renderGermanPrivacyPage } from './src/components/de/GermanLegalPages.js';
import { renderGermanStartGuidePageHtml } from './src/components/de/ChainsawStartGuidePage.js';
import { isDePublishedModel, isDeIndexApproved } from './src/i18n/dePublication.js';
import { validateFeedbackSubmission, saveFeedbackEntry } from './src/feedback/FeedbackStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = process.env.PORT || 3000;
const publicEvidencePath = path.join(__dirname, 'data', 'public_evidence_facts.json');
const verifiedSpecsPath = path.join(__dirname, 'data', 'verified_technical_specifications_registry.json');

// Load database (JSON or SQLite fallback)
const jsonPath = path.join(__dirname, 'data', 'stihl_database.json');
let database = {};

try {
  if (fs.existsSync(jsonPath)) {
    database = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    console.log('✅ STIHL Database JSON successfully loaded.');
  }
} catch (err) {
  console.error('⚠️ Could not load stihl_database.json:', err);
}

try {
  if (fs.existsSync(publicEvidencePath)) {
    database.public_evidence = JSON.parse(fs.readFileSync(publicEvidencePath, 'utf8'));
    console.log('✅ Public evidence overlay successfully loaded.');
  }
} catch (err) {
  database.public_evidence = null;
  console.error('⚠️ Could not load public_evidence_facts.json, continuing in canonical-only mode:', err.message);
}

try {
  if (fs.existsSync(verifiedSpecsPath)) {
    database.verified_specifications = JSON.parse(fs.readFileSync(verifiedSpecsPath, 'utf8'));
    console.log(`✅ Verified technical specifications registry loaded (${database.verified_specifications.registry_model_count || 0} models).`);
  }
} catch (err) {
  database.verified_specifications = null;
  console.error('⚠️ Could not load verified_technical_specifications_registry.json:', err.message);
}

ensureAndReconcileFieldObservations(getDatabaseConnection(), database?.official_serial_anchors || null).catch(() => {});

const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.css': 'text/css',
  '.js': 'text/javascript; charset=UTF-8',
  '.mjs': 'text/javascript; charset=UTF-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

const KNOWN_CATEGORIES = Object.keys(CATEGORY_REGISTRY);
const MAX_JSON_BODY_BYTES = 32 * 1024;
const PUBLIC_ROOT_FILES = new Set([
  'index.html',
  'favicon.ico',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'favicon-48x48.png',
  'favicon-96x96.png',
  'favicon-192x192.png',
  'favicon-512x512.png',
  'apple-touch-icon.png',
  'og-image.png',
  'site.webmanifest'
]);
const PUBLIC_PREFIXES = ['/css/'];
const PUBLIC_EXACT_FILES = new Set([
  '/components/tools/GietklokHelper.js',
  '/src/components/StihlPassportGenerator.js',
  '/src/components/InstructionVideo.js',
  '/src/components/OfficialManuals.js',
  '/src/officialManualLabels.js',
  '/src/data/officialManualsRegistry.js',
  '/src/data/officialManualsEnrichment.js',
  '/src/assets/instruction-video-serial-ms391-ms311.jpg',
  '/src/assets/instruction-video-chain-2sI8UYaj0Bk.jpg',
  '/src/assets/instruction-video-start-6-causes-x_5tzX4gI0g.jpg',
  '/src/assets/instruction-video-cold-warm-start-izA9L2ynIGw.jpg',
  '/src/components/MachineDossierManager.js',
  '/src/components/AnalyticsTracker.js',
  '/src/components/SiteAnalytics.js',
  '/src/categoryWhitelist.js',
  '/src/driveClassification.js',
  '/src/globalModelSearch.js',
  '/src/modelNormalizer.js',
  '/src/modelRecommendations.js',
  '/src/publicEvidence.js',
  '/src/plantResolver.js',
  '/src/TechnicalFieldResolver.js',
  '/src/VariantIntelligence.js',
  '/src/RepairToPartsIntelligence.js',
  '/src/data/verifiedTechSpecsRegistry.js',
  '/src/data/serviceKitsRegistry.js',
  '/src/modelRelationships.js',
  '/src/ModelFamilyDriveRegistry.js',
  '/src/ModelMachineEligibilityRegistry.js',
  '/src/passport/PassportMaintenanceIntelligence.js',
  '/src/passport/MachineGarage.js',
  '/src/parts/MaintenancePartPriority.js',
  '/src/parts/PersonalPartsList.js',
  '/src/parts/PartsListPageControls.js',
  '/src/passport/PurchaseProofParser.js',
  '/src/utils/qrCode.js'
]);

const PUBLIC_VENDOR_FILE_MAP = new Map([
  ['/vendor/pdfjs/pdf.min.mjs', path.join(__dirname, 'node_modules/pdfjs-dist/build/pdf.min.mjs')],
  ['/vendor/pdfjs/pdf.worker.min.mjs', path.join(__dirname, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs')],
  ['/vendor/tesseract/tesseract.esm.min.js', path.join(__dirname, 'node_modules/tesseract.js/dist/tesseract.esm.min.js')],
  ['/vendor/tesseract/worker.min.js', path.join(__dirname, 'node_modules/tesseract.js/dist/worker.min.js')],
  ['/vendor/tesseract/core/tesseract-core.wasm.js', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core.wasm.js')],
  ['/vendor/tesseract/core/tesseract-core.wasm', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core.wasm')],
  ['/vendor/tesseract/core/tesseract-core-lstm.wasm.js', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js')],
  ['/vendor/tesseract/core/tesseract-core-lstm.wasm', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm')],
  ['/vendor/tesseract/core/tesseract-core-simd.wasm.js', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd.wasm.js')],
  ['/vendor/tesseract/core/tesseract-core-simd.wasm', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd.wasm')],
  ['/vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js')],
  ['/vendor/tesseract/core/tesseract-core-simd-lstm.wasm', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm')],
  ['/vendor/tesseract/core/tesseract-core-relaxedsimd.wasm.js', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd.wasm.js')],
  ['/vendor/tesseract/core/tesseract-core-relaxedsimd.wasm', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd.wasm')],
  ['/vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js')],
  ['/vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm', path.join(__dirname, 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm')],
  ['/vendor/tesseract/lang/eng.traineddata.gz', path.join(__dirname, 'node_modules/@tesseract.js-data/eng/4.0.0/eng.traineddata.gz')]
]);

const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 60;

function checkRateLimit(req) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1').split(',')[0].trim();
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || (now - entry.startTime > RATE_LIMIT_WINDOW_MS)) {
    rateLimitMap.set(ip, { count: 1, startTime: now });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_REQUESTS_PER_WINDOW;
}

const observationRateLimitMap = new Map();
const OBS_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const OBS_MAX_REQUESTS_PER_WINDOW = 10;

// Phase 103: feedback/correction intake is rate limited per client to prevent abuse.
const feedbackRateLimitMap = new Map();
const FEEDBACK_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_MAX_REQUESTS_PER_WINDOW = 5;

function checkFeedbackRateLimit(req) {
  const ip = getTrustedClientIp(req);
  const now = Date.now();
  const entry = feedbackRateLimitMap.get(ip);
  if (!entry || (now - entry.startTime > FEEDBACK_RATE_LIMIT_WINDOW_MS)) {
    feedbackRateLimitMap.set(ip, { count: 1, startTime: now });
    return false;
  }
  entry.count += 1;
  return entry.count > FEEDBACK_MAX_REQUESTS_PER_WINDOW;
}

function getTrustedClientIp(req) {
  // On Render deployments, Render sets the first X-Forwarded-For entry to the verified client IP.
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const parts = forwarded.split(',').map(p => p.trim()).filter(Boolean);
    if (parts.length > 0) {
      return parts[0];
    }
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

function checkObservationRateLimit(req) {
  const ip = getTrustedClientIp(req);
  const now = Date.now();
  const entry = observationRateLimitMap.get(ip);
  if (!entry || (now - entry.startTime > OBS_RATE_LIMIT_WINDOW_MS)) {
    observationRateLimitMap.set(ip, { count: 1, startTime: now });
    return false;
  }
  entry.count += 1;
  return entry.count > OBS_MAX_REQUESTS_PER_WINDOW;
}

const affiliateRateLimitMap = new Map();
const AFFILIATE_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const AFFILIATE_MAX_REQUESTS_PER_WINDOW = 30;
const AFFILIATE_RATE_LIMIT_MAX_KEYS = 5000;

function cleanupAffiliateRateLimitMap(now) {
  for (const [ip, entry] of affiliateRateLimitMap.entries()) {
    if (now - entry.startTime > AFFILIATE_RATE_LIMIT_WINDOW_MS) {
      affiliateRateLimitMap.delete(ip);
    }
  }
  if (affiliateRateLimitMap.size > AFFILIATE_RATE_LIMIT_MAX_KEYS) {
    const toDelete = affiliateRateLimitMap.size - AFFILIATE_RATE_LIMIT_MAX_KEYS;
    let count = 0;
    for (const key of affiliateRateLimitMap.keys()) {
      affiliateRateLimitMap.delete(key);
      count++;
      if (count >= toDelete) break;
    }
  }
}

function checkAffiliateRateLimit(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  if (affiliateRateLimitMap.size >= 100) {
    cleanupAffiliateRateLimitMap(now);
  }
  const entry = affiliateRateLimitMap.get(ip);
  if (!entry || (now - entry.startTime > AFFILIATE_RATE_LIMIT_WINDOW_MS)) {
    affiliateRateLimitMap.set(ip, { count: 1, startTime: now });
    return false;
  }
  entry.count += 1;
  return entry.count > AFFILIATE_MAX_REQUESTS_PER_WINDOW;
}

export function resetAffiliateRateLimits() {
  affiliateRateLimitMap.clear();
}

/**
 * Inspects request for the first-party stihl_cookie_consent=granted cookie.
 *
 * Note: A first-party cookie is a client-side indicator that the user accepted
 * consent in their browser, rather than cryptographic or independent server-side proof.
 * It serves to filter out non-consenting visitors, automated scrapers, and unverified direct
 * API hits before persisting affiliate events to SQLite.
 */
export function hasAffiliateConsentCookie(req) {
  if (!req || !req.headers) return false;
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader || typeof cookieHeader !== 'string') return false;
  const cookies = {};
  cookieHeader.split(';').forEach(c => {
    const idx = c.indexOf('=');
    if (idx > -1) {
      const k = c.substring(0, idx).trim();
      const v = c.substring(idx + 1).trim();
      cookies[k] = decodeURIComponent(v);
    }
  });
  return cookies['stihl_cookie_consent'] === 'granted';
}

export const hasVerifiedAffiliateConsent = hasAffiliateConsentCookie;

function isSameOriginRequest(req) {
  const origin = req.headers['origin'];
  const referer = req.headers['referer'];
  const secFetchSite = req.headers['sec-fetch-site'];

  if (secFetchSite && secFetchSite === 'cross-site') {
    return false;
  }

  const allowedHosts = getTrustedDeploymentHosts();

  function hostMatches(val) {
    if (!val) return false;
    try {
      const u = new URL(val);
      const h = u.hostname.toLowerCase();
      return allowedHosts.has(h);
    } catch {
      return false;
    }
  }

  if (origin) {
    return hostMatches(origin);
  }

  if (referer) {
    return hostMatches(referer);
  }

  return true;
}

function extractCoarseVisitorCountry(req) {
  const candidates = [
    ['cf-ipcountry', req?.headers?.['cf-ipcountry']],
    ['x-visitor-country', req?.headers?.['x-visitor-country']],
    ['x-country-code', req?.headers?.['x-country-code']]
  ];
  for (const [source, raw] of candidates) {
    const code = String(raw || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
      return { country: code, source };
    }
  }
  return { country: 'UNKNOWN', source: 'unknown' };
}

function siteLanguageForPath(pagePath = '/') {
  const clean = String(pagePath || '/');
  return (clean === '/de' || clean.startsWith('/de/')) ? 'de-DE' : 'nl-NL';
}

// Central server-side administrator sessions for internal dashboards. Future
// dashboards can reuse this instance and add their path to the allowlist below.
const adminAuth = createAdminAuth({ getExpectedKey: () => getConfiguredAdminKey(process.env) });
const ADMIN_ALLOWED_DASHBOARD_PATHS = new Set([VIDEO_COMMERCE_DASHBOARD_PATH]);

const server = http.createServer(async (req, res) => {
  installSiteAnalyticsResponseInjection(res, process.env.NODE_ENV === 'test' && new URL(req.url, 'http://localhost').searchParams.get('test') === '1');
  installSecurityHeaders(res);
  try {
  const forwardedHost = (req.headers['x-forwarded-host'] || req.headers.host || PRIMARY_HOST).toLowerCase();
  const forwardedProto = (req.headers['x-forwarded-proto'] || 'https').toLowerCase();
  const urlObj = new URL(req.url, `http://${forwardedHost}`);
  let pathname = urlObj.pathname;

  // 0. Canonical production host + protocol. Any request that reaches the app
  // on the apex host or over plain HTTP gets one permanent redirect directly
  // to https://www.stihldecoder.nl, preserving path and query string.
  const canonicalHost = forwardedHost.split(',')[0].trim().replace(/:\d+$/, '');
  const canonicalProto = forwardedProto.split(',')[0].trim().toLowerCase();
  if (canonicalHost === 'stihldecoder.nl' || canonicalHost === PRIMARY_HOST) {
    if (canonicalHost !== PRIMARY_HOST || canonicalProto === 'http') {
      res.writeHead(301, { Location: `${PRIMARY_ORIGIN}${urlObj.pathname}${urlObj.search}` });
      res.end();
      return;
    }
  }

  // 0b. Host redirects (apex -> www) are also handled by Render Edge CDN;
  // the application fallback above keeps the same target when reached directly.

  // Diagnostic Logging for Forensics (NO PII)
  if (process.env.NODE_ENV === 'production' || process.env.DEBUG_REDIRECTS) {
    if (pathname !== '/api/affiliate/track' && pathname !== '/api/affiliate/click') {
      console.log(`[HTTP-Request] host: "${req.headers.host}", x-forwarded-host: "${req.headers['x-forwarded-host']}", x-forwarded-proto: "${forwardedProto}", path: "${pathname}"`);
    }
  }

  // 0. Render Alignment: Node.js serves 200 OK directly for all incoming requests.
  // Host redirects (apex -> www) are handled cleanly by Render Edge CDN without application-level conflict.

  // 1. Dynamic Routes: sitemaps (Phase DE-6 + Wave 8M reliability hardening).
  //    /sitemap.xml      sitemap index -> /sitemap-nl.xml + /de/sitemap.xml
  //    /sitemap-nl.xml   exclusively Dutch indexable URLs
  //    /de/sitemap.xml   exclusively German indexable URLs (incl. qualified parts)
  if (pathname === '/sitemap.xml' || pathname === '/sitemap-nl.xml' || pathname === '/de/sitemap.xml') {
    const payload = getSitemapHttpPayload(pathname);
    const headers = {
      'Content-Type': 'application/xml; charset=UTF-8',
      'Content-Length': String(payload.byteLength),
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      'ETag': payload.etag,
      'Last-Modified': payload.lastModified,
      'Vary': 'Accept-Encoding',
      'X-Robots-Tag': 'noindex'
    };
    if (req.headers['if-none-match'] === payload.etag) {
      res.writeHead(304, {
        'Cache-Control': headers['Cache-Control'],
        'ETag': payload.etag,
        'Last-Modified': payload.lastModified,
        'Vary': 'Accept-Encoding'
      });
      res.end();
      return;
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(payload.body);
    return;
  }

  // 1b. Dynamic Route: GET /llms.txt (experimental AI-crawler index, Phase 103)
  if (pathname === '/llms.txt') {
    const llmsTxt = generateLlmsTxt(database, PRIMARY_ORIGIN);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex' });
    res.end(llmsTxt);
    return;
  }

  // 2. Dynamic Route: GET /robots.txt
  if (pathname === '/robots.txt') {
    const payload = getSitemapHttpPayload('/robots.txt');
    const headers = {
      'Content-Type': 'text/plain; charset=UTF-8',
      'Content-Length': String(payload.byteLength),
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      'ETag': payload.etag,
      'Vary': 'Accept-Encoding'
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(payload.body);
    return;
  }

  // 2b. Dynamic Route: GET /api/version
  if (pathname === '/api/version') {
    const persistent = isPersistentDiskActive();
    const databaseHealth = getDatabaseHealthSnapshot();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=UTF-8', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({
      repository: 'https://github.com/gel2701/stihl-decoder.git',
      commit: process.env.RENDER_GIT_COMMIT || '014e201',
      branch: process.env.RENDER_GIT_BRANCH || 'main',
      environment: process.env.NODE_ENV || 'production',
      database: {
        connected: databaseHealth.connected,
        persistent,
        path_type: persistent ? 'persistent_disk' : 'local_or_ephemeral',
        analytics_schema_ready: databaseHealth.analyticsSchemaReady,
        schema_version: databaseHealth.schemaVersion,
        last_error: databaseHealth.lastError
      },
      deployed_at: new Date().toISOString()
    }));
    return;
  }



  // Owner-approved separate maintenance catalog. Keep it outside the spare-parts SEO cohort.
  if ([ACCESSORIES_NL_PATH, ACCESSORIES_DE_PATH, ACCESSORIES_NL_PATH.slice(0, -1), ACCESSORIES_DE_PATH.slice(0, -1)].includes(pathname)) {
    if (!pathname.endsWith('/')) {
      res.writeHead(301, { Location: `${PRIMARY_ORIGIN}${pathname}/${urlObj.search}` });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8', 'X-Robots-Tag': 'noindex, follow' });
    res.end(renderMaintenanceAccessoriesPage({ locale: pathname === ACCESSORIES_DE_PATH ? 'de-DE' : 'nl-NL', query: urlObj.searchParams.get('q') || '' }));
    return;
  }

  // 2c. Phase DE-1: German preview under /de/.
  //
  // One application, one parts database. These routes reuse the canonical data
  // and the shared affiliate resolver, and evaluate offers against the German
  // delivery market only. The Dutch routes below are untouched.
  // Every German page answers with X-Robots-Tag: noindex until the editorial
  // gate DE_INDEX_APPROVED is opened.
  if (pathname === '/de' || pathname === '/de/' || pathname.startsWith('/de/')) {
    const germanHeaders = { 'Content-Type': 'text/html; charset=UTF-8' };
    if (!isDeIndexApproved()) {
      germanHeaders['X-Robots-Tag'] = 'noindex, follow';
    }
    const sendGermanHtml = (html, status = 200) => {
      res.writeHead(status, germanHeaders);
      res.end(html);
      return;
    };

    if (pathname === '/de') {
      res.writeHead(301, { Location: `${PRIMARY_ORIGIN}/de/` });
      res.end();
      return;
    }

    if (pathname === '/de/') {
      sendGermanHtml(renderGermanHomePage(database));
      return;
    }

    // Canonical trailing-slash form for the fixed German entry points.
    if (pathname === '/de/modelle' || pathname === '/de/seriennummer' || pathname === '/de/maschinenpass' ||
        pathname === '/de/meine-maschinen' || pathname === '/de/rechtliches' ||
        pathname === '/de/impressum' || pathname === '/de/datenschutz' || pathname === '/de/stoerungen' ||
        pathname === '/de/ratgeber/stihl-motorsaege-springt-nicht-an') {
      res.writeHead(301, { Location: `${PRIMARY_ORIGIN}${pathname}/` });
      res.end();
      return;
    }

    if (pathname === '/de/modelle/') {
      sendGermanHtml(renderGermanModelSearchPage(database, {
        query: urlObj.searchParams.get('q') || '',
        category: urlObj.searchParams.get('kategorie') || ''
      }));
      return;
    }

    // UX-1: German central parts search (parity with /onderdelen/).
    if (pathname === '/de/ersatzteile' || pathname === '/de/ersatzteile/') {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { Location: `${PRIMARY_ORIGIN}/de/ersatzteile/${urlObj.search}` });
        res.end();
        return;
      }
      const deQ = urlObj.searchParams.get('q') || '';
      logStihlEvent(EVENT_TYPES.PART_SEARCH, { page_path: '/de/ersatzteile/', site_language: 'de-DE', locale: 'de-DE', market: 'DE' }, req.headers['user-agent']);
      sendGermanHtml(renderGermanPartsSearchPage(database, {
        query: deQ,
        category: urlObj.searchParams.get('category') || 'all',
        machine_type: urlObj.searchParams.get('machine_type') || 'all',
        model: urlObj.searchParams.get('model') || 'all',
        page: urlObj.searchParams.get('page') || '1'
      }));
      return;
    }

    if (pathname === '/de/stoerungen/') {
      sendGermanHtml(renderRepairFinderHtml(database, {
        locale: 'de-DE',
        origin: PRIMARY_ORIGIN,
        modelQuery: urlObj.searchParams.get('modell') || urlObj.searchParams.get('model') || '',
        symptomQuery: urlObj.searchParams.get('symptom') || ''
      }));
      return;
    }

    if (pathname === '/de/ratgeber/stihl-motorsaege-springt-nicht-an/') {
      sendGermanHtml(renderGermanStartGuidePageHtml(database, PRIMARY_ORIGIN, {
        modelSlug: urlObj.searchParams.get('modell') || urlObj.searchParams.get('model') || '',
        variant: urlObj.searchParams.get('variante') || urlObj.searchParams.get('variant') || '',
        symptom: urlObj.searchParams.get('symptom') || ''
      }));
      return;
    }

    if (pathname === '/de/reparatur' || pathname === '/de/reparatur/') {
      res.writeHead(301, { Location: `${PRIMARY_ORIGIN}/de/stoerungen/` });
      res.end();
      return;
    }

    if (pathname.startsWith('/de/reparatur/')) {
      const deRepairEntry = findRepairAuthorityEntryByDePath(pathname);
      if (deRepairEntry) {
        if (pathname !== deRepairEntry.dePath) {
          res.writeHead(301, { Location: `${PRIMARY_ORIGIN}${deRepairEntry.dePath}` });
          res.end();
          return;
        }
        sendGermanHtml(renderRepairAuthorityPageHtml({
          entry: deRepairEntry,
          database,
          locale: 'de-DE',
          origin: PRIMARY_ORIGIN
        }));
        return;
      }
      sendGermanHtml(renderGermanNotFoundPage({ path: pathname }), 404);
      return;
    }

    if (pathname === '/de/seriennummer/') {
      const deInput = urlObj.searchParams.get('nr') || '';
      const deConfirmedModel = (urlObj.searchParams.get('bestaetigen') || urlObj.searchParams.get('confirmedModel') || '').trim().slice(0, 100);
      const deRangeVariant = (urlObj.searchParams.get('ausfuehrung') || urlObj.searchParams.get('rangeVariant') || '').trim().slice(0, 100);
      const deVariantUnconfirmed = urlObj.searchParams.get('ausfuehrungUnbestaetigt') === '1'
        || urlObj.searchParams.get('rangeVariantUnconfirmed') === '1';
      sendGermanHtml(renderGermanDecoderPage(database, {
        input: deInput,
        confirmedModel: deConfirmedModel,
        rangeVariant: deRangeVariant,
        rangeVariantUnconfirmed: deVariantUnconfirmed
      }));
      return;
    }

    if (pathname === '/de/maschinenpass/' || pathname === '/de/meine-maschinen/') {
      const dePassportGeo = extractCoarseVisitorCountry(req);
      logStihlEvent(EVENT_TYPES.PASSPORT_VIEW, {
        page_path: pathname,
        site_language: 'de-DE',
        locale: 'de-DE',
        market: 'DE',
        visitor_country: dePassportGeo.country,
        visitor_country_source: dePassportGeo.source
      }, req.headers['user-agent']);
      sendGermanHtml(renderGermanPassportPage(database));
      return;
    }

    if (pathname === '/de/rechtliches/') {
      sendGermanHtml(renderGermanLegalPage());
      return;
    }

    // Phase DE-3: full Anbieterkennzeichnung (§ 5 DDG) and Datenschutzerklärung.
    // Both read the operator identity from the environment; a missing mandatory
    // field is rendered as a visible blocker, never as an invented value.
    if (pathname === '/de/impressum/') {
      sendGermanHtml(renderGermanImprintPage());
      return;
    }

    if (pathname === '/de/datenschutz/') {
      sendGermanHtml(renderGermanPrivacyPage());
      return;
    }

    if (pathname.startsWith('/de/ersatzteil/')) {
      const rawGermanPart = pathname.slice('/de/ersatzteil/'.length).replace(/\/$/, '');
      const germanPartDigits = rawGermanPart.replace(/[^0-9]/g, '');
      if (germanPartDigits.length === 11) {
        const resolvedGermanPart = PartCatalogResolver.resolvePartNumber(germanPartDigits, database);
        if (resolvedGermanPart) {
          const visitorGeo = extractCoarseVisitorCountry(req);
          logStihlEvent(EVENT_TYPES.PART_PAGE_VIEW, {
            part_number: germanPartDigits,
            page_path: pathname,
            site_language: 'de-DE',
            locale: 'de-DE',
            market: 'DE',
            visitor_country: visitorGeo.country,
            visitor_country_source: visitorGeo.source
          }, req.headers['user-agent']);
        }
        const html = renderGermanPartPage(germanPartDigits, database);
        sendGermanHtml(html, resolvedGermanPart ? 200 : 404);
        return;
      }
      sendGermanHtml(renderGermanNotFoundPage({ path: pathname }), 404);
      return;
    }

    // /de/:category/:slug/ and /de/:category/:slug/ersatzteile/
    const germanParts = pathname.split('/').filter(Boolean);
    if (germanParts.length === 3 || germanParts.length === 4) {
      const germanCategorySlug = germanParts[1];
      const germanModelSlug = germanParts[2];
      const germanPartsSegment = germanParts[3] || null;
      const germanModel = findModelBySlug(germanModelSlug, database);

      if (germanModel && getSafeCategorySlug(germanModel) === germanCategorySlug && isDePublishedModel(germanModel)) {
        if (!germanPartsSegment) {
          const visitorGeo = extractCoarseVisitorCountry(req);
          logStihlEvent(EVENT_TYPES.MODEL_PAGE_VIEW, {
            model: germanModel.model_name,
            model_slug: germanModelSlug,
            page_path: pathname,
            site_language: 'de-DE',
            locale: 'de-DE',
            market: 'DE',
            visitor_country: visitorGeo.country,
            visitor_country_source: visitorGeo.source
          }, req.headers['user-agent']);
          sendGermanHtml(renderGermanModelPage(germanModel, database));
          return;
        }
        if (germanPartsSegment === 'ersatzteile') {
          const visitorGeoParts = extractCoarseVisitorCountry(req);
          logStihlEvent(EVENT_TYPES.MODEL_PARTS_PAGE_VIEW, {
            model: germanModel.model_name,
            model_slug: germanModelSlug,
            page_path: pathname,
            site_language: 'de-DE',
            locale: 'de-DE',
            market: 'DE',
            visitor_country: visitorGeoParts.country,
            visitor_country_source: visitorGeoParts.source
          }, req.headers['user-agent']);
          sendGermanHtml(renderGermanModelPartsPage(germanModel, database, {
            variant: urlObj.searchParams.get('variant') || urlObj.searchParams.get('variante') || '',
            configurationKey: urlObj.searchParams.get('config') || urlObj.searchParams.get('konfiguration') || '',
            diagram: urlObj.searchParams.get('diagram') !== null ? Number(urlObj.searchParams.get('diagram')) : null
          }));
          return;
        }
      }
    }

    sendGermanHtml(renderGermanNotFoundPage({ path: pathname }), 404);
    return;
  }

  // 3. REST API v1: POST /api/v1/decode
  if (pathname === '/api/v1/decode' && req.method === 'POST') {
    if (checkRateLimit(req)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=UTF-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ success: false, error: 'Te veel verzoeken. Probeer het over een minuut opnieuw.' }));
      return;
    }

    const bodyObj = await readJsonBody(req, res);
    if (bodyObj === null) return;

    if (bodyObj.serialNumber && typeof bodyObj.serialNumber === 'string') {
      bodyObj.serialNumber = bodyObj.serialNumber.trim().substring(0, 50).replace(/[^a-zA-Z0-9\s\.\-_\/]/g, '');
    }

    const result = await handleDecodeApiV1(bodyObj, database);
    // Privacy: never log the submitted serial number or query input.
    logStihlEvent(
      EVENT_TYPES.DECODER_USED,
      { page_path: '/api/v1/decode', action_context: 'decoder_v1' },
      req.headers['user-agent']
    );
    res.writeHead(result.statusCode, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(result.body));
    return;
  }

  // 4. REST API Lead Submission MVP Routes (Deprecated / Decommissioned in Phase 49A)
  // 5a-ter. REST API: POST /api/v1/feedback (Phase 103 correction & feedback intake)
  if (pathname === '/api/v1/feedback') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=UTF-8', 'Allow': 'POST' });
      res.end(JSON.stringify({ success: false, error: 'METHOD_NOT_ALLOWED' }));
      return;
    }

    if (checkFeedbackRateLimit(req)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ success: false, error: 'Te veel meldingen. Probeer het later opnieuw.' }));
      return;
    }

    const feedbackBody = await readJsonBody(req, res);
    if (feedbackBody === null) return;

    const validation = validateFeedbackSubmission(feedbackBody);
    if (!validation.ok) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ success: false, error: validation.errors.join('; ') }));
      return;
    }

    const stored = saveFeedbackEntry(validation.entry);
    if (!stored.stored) {
      console.error('[feedback] could not persist submission:', stored.error);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ success: false, error: 'Melding kon niet worden opgeslagen.' }));
      return;
    }

    console.log(`[feedback] stored ${validation.entry.type} submission ${stored.id}`);
    res.writeHead(202, { 'Content-Type': 'application/json; charset=UTF-8' });
    res.end(JSON.stringify({ success: true, id: stored.id, persistent: stored.persistent }));
    return;
  }

  if (pathname === '/api/v1/leads/repair' || pathname === '/api/v1/leads/sell') {
    res.writeHead(410, { 'Content-Type': 'application/json; charset=UTF-8', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ success: false, error: 'SERVICE_NOT_AVAILABLE' }));
    return;
  }

  // 5. REST API: GET /api/decode?code=...
  if (pathname === '/api/decode') {
    if (checkRateLimit(req)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=UTF-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ success: false, error: 'Te veel verzoeken. Probeer het over een minuut opnieuw.' }));
      return;
    }

    let code = (urlObj.searchParams.get('code') || '').trim();
    if (code.length > 50) code = code.substring(0, 50);
    code = code.replace(/[^a-zA-Z0-9\s\.\-_\/]/g, '');

    const confirmedModel = (urlObj.searchParams.get('confirmedModel') || '').trim().slice(0, 100);
    const rangeVariant = (urlObj.searchParams.get('rangeVariant') || '').trim().slice(0, 100);
    const rangeVariantUnconfirmed = urlObj.searchParams.get('rangeVariantUnconfirmed') === '1';
    const options = {
      ...(confirmedModel ? { confirmedModel } : {}),
      ...(confirmedModel && rangeVariantUnconfirmed ? { rangeVariant, rangeVariantUnconfirmed: true } : {})
    };

    const result = decodeStihlCode(code, database, options);
    // Privacy: the submitted code/serial stays out of analytics metadata.
    logStihlEvent(EVENT_TYPES.DECODER_USED, { page_path: '/api/decode', action_context: 'decoder' }, req.headers['user-agent']);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(result));
    return;
  }

  // 5a. REST API: GET /api/models (Searchable identity metadata only, Point 35)
  if (pathname === '/api/models' && req.method === 'GET') {
    const identities = buildSearchableIdentities(database).map((id) => ({
      slug: id.slug,
      model_name: id.model_name,
      category: id.category,
      evidence_available: id.has_evidence
    }));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(identities));
    return;
  }

  // 5a-2. REST API: GET /api/search-suggest?q=... (Phase 4 Intelligent Autocomplete)
  if (pathname === '/api/search-suggest' && req.method === 'GET') {
    const q = (urlObj.searchParams.get('q') || '').trim();
    const suggestions = getAutocompleteSuggestions(q, database, { limit: 6 });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ query: q, suggestions }));
    return;
  }

  // 5a-3. REST API: GET /api/parts-search (Phase 5 Intelligent Parts Search & Multi-Dimensional Catalog Filtering)
  if (pathname === '/api/parts-search' && req.method === 'GET') {
    const q = (urlObj.searchParams.get('q') || '').trim();
    const machineType = urlObj.searchParams.get('machine_type') || 'all';
    const model = urlObj.searchParams.get('model') || 'all';
    const category = urlObj.searchParams.get('category') || 'all';
    const compatibility = urlObj.searchParams.get('compatibility') || 'all';
    const hasDirectLink = urlObj.searchParams.get('has_direct_link') === 'true';
    const page = parseInt(urlObj.searchParams.get('page') || '1', 10) || 1;
    const limit = Math.min(Math.max(parseInt(urlObj.searchParams.get('limit') || '30', 10) || 30, 1), 100);

    const searchFilters = {
      machine_type: machineType,
      model: model,
      category: category,
      compatibility: compatibility,
      has_direct_link: hasDirectLink
    };

    const searchResults = searchIntelligentParts(q, searchFilters, { database, page, limit });

    if (q && q.length >= 2) {
      const safeIntent = normalizeSearchIntentTelemetry({
        query: q,
        results: searchResults.results || [],
        totalMatches: searchResults.total_matches,
        isExactPartLookup: searchResults.is_exact_part_lookup === true
      });
      if (safeIntent) {
        logStihlEvent(
          searchResults.total_matches > 0 ? EVENT_TYPES.PARTS_SEARCH_RESULTS : EVENT_TYPES.PARTS_SEARCH_NO_RESULTS,
          { ...safeIntent, page_path: '/api/parts-search' },
          req.headers['user-agent']
        );
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(searchResults));
    return;
  }

  // 5a-extra. Lazy Serial Anchor Lookup API for NL/DE Machine Passport Performance (Wave 9F)
  if (pathname === '/api/passport/serial-lookup' && req.method === 'GET') {
    const rawSerial = urlObj.searchParams.get('serial') || '';
    const cleanSerial = String(rawSerial).trim().replace(/[^a-zA-Z0-9]/g, '');
    if (!cleanSerial || cleanSerial.length < 8 || cleanSerial.length > 15) {
      res.writeHead(400, {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Robots-Tag': 'noindex, nofollow'
      });
      res.end(JSON.stringify({ success: false, error: 'INVALID_SERIAL' }));
      return;
    }

    const anchors = Array.isArray(database?.official_serial_anchors) ? database.official_serial_anchors : [];
    const matchedAnchor = anchors.find((a) => a && String(a.serial_number || '').replace(/[^a-zA-Z0-9]/g, '') === cleanSerial) || null;
    const decodeResult = decodeStihlCode(cleanSerial, database);

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify({
      ...decodeResult,
      success: true,
      cleaned: cleanSerial,
      official_serial_anchors: matchedAnchor ? [matchedAnchor] : [],
      factory_codes: database?.factory_codes || {}
    }));
    return;
  }

  // 5b. REST API: POST /api/field-observation (Phase 38C + Wave 9F Pipeline)
  if (pathname === '/api/field-observation') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'METHOD_NOT_ALLOWED' }));
      return;
    }

    if (!isSameOriginRequest(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'FORBIDDEN' }));
      return;
    }

    if (checkObservationRateLimit(req)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'RATE_LIMITED' }));
      return;
    }

    const bodyObj = await readJsonBody(req, res);
    if (bodyObj === null) return;

    try {
      const db = getDatabaseConnection();
      const result = await enqueueFieldObservation({ db, database, payload: bodyObj });
      if (!result.ok) {
        res.writeHead(result.statusCode || 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: false,
          error: result.error,
          ...(result.message ? { message: result.message } : {})
        }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        status: result.pipelineStatus,
        pipelineStatus: result.pipelineStatus,
        observationId: result.observationId,
        officialSerialVerified: result.officialSerialVerified,
        conflictDetected: Boolean(result.conflictDetected),
        already_received: Boolean(result.duplicate),
        duplicate: Boolean(result.duplicate),
        purchaseYearSeparateFromBuildYear: true
      }));
    } catch (dbErr) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'SERVICE_UNAVAILABLE' }));
    }
    return;
  }

  // 5a. Shareable Public Machine Passport API & Public Route (Phase 91)
  if (pathname === '/api/passports' && req.method === 'POST') {
    const bodyObj = await readJsonBody(req, res, 1200 * 1024);
    if (bodyObj === null) return;

    const sanitized = sanitizePassportForShare(bodyObj, database);
    if (sanitized.error) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ success: false, error: sanitized.error }));
      return;
    }

    try {
      const db = getDatabaseConnection();
      const shareId = `p${crypto.randomBytes(5).toString('hex')}`;
      const editToken = crypto.randomBytes(16).toString('hex');
      const editTokenHash = crypto.createHash('sha256').update(editToken).digest('hex');

      await savePublicPassportRecord(db, {
        shareId,
        editTokenHash,
        modelSlug: sanitized.model_slug,
        modelName: sanitized.model_name,
        payloadJson: JSON.stringify(sanitized)
      });

      const shareUrl = `/paspoort/${shareId}/`;
      res.writeHead(201, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({
        success: true,
        shareId,
        shareUrl,
        fullShareUrl: `${PRIMARY_ORIGIN}${shareUrl}`,
        editToken,
        passport: sanitized
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ success: false, error: 'PASSPORT_STORAGE_ERROR' }));
    }
    return;
  }

  const apiPassportMatch = pathname.match(/^\/api\/passports\/([a-z0-9_-]{4,32})\/?$/i);
  if (apiPassportMatch) {
    const shareId = apiPassportMatch[1];
    const db = getDatabaseConnection();

    if (req.method === 'GET') {
      try {
        const record = await getPublicPassportRecord(db, shareId);
        if (!record) {
          res.writeHead(404, { 'Content-Type': 'application/json; charset=UTF-8' });
          res.end(JSON.stringify({ success: false, error: 'PASSPORT_NOT_FOUND' }));
          return;
        }
        const payload = JSON.parse(record.payload_json);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({
          success: true,
          shareId,
          shareUrl: `/paspoort/${shareId}/`,
          fullShareUrl: `${PRIMARY_ORIGIN}/paspoort/${shareId}/`,
          created_at: record.created_at,
          updated_at: record.updated_at,
          passport: payload
        }));
      } catch {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ success: false, error: 'PASSPORT_READ_ERROR' }));
      }
      return;
    }

    if (req.method === 'PUT') {
      const bodyObj = await readJsonBody(req, res, 1200 * 1024);
      if (bodyObj === null) return;
      const editToken = String(bodyObj.editToken || bodyObj.edit_token || '').trim();
      if (!editToken) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ success: false, error: 'EDIT_TOKEN_REQUIRED' }));
        return;
      }
      const sanitized = sanitizePassportForShare(bodyObj, database);
      if (sanitized.error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ success: false, error: sanitized.error }));
        return;
      }
      try {
        const editTokenHash = crypto.createHash('sha256').update(editToken).digest('hex');
        const upd = await updatePublicPassportRecord(db, {
          shareId,
          editTokenHash,
          modelSlug: sanitized.model_slug,
          modelName: sanitized.model_name,
          payloadJson: JSON.stringify(sanitized)
        });
        if (!upd.updated) {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=UTF-8' });
          res.end(JSON.stringify({ success: false, error: 'INVALID_SHARE_OR_TOKEN' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({
          success: true,
          shareId,
          shareUrl: `/paspoort/${shareId}/`,
          fullShareUrl: `${PRIMARY_ORIGIN}/paspoort/${shareId}/`,
          passport: sanitized
        }));
      } catch {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ success: false, error: 'PASSPORT_UPDATE_ERROR' }));
      }
      return;
    }
  }

  const publicPassportMatch = pathname.match(/^\/paspoort\/([a-z0-9_-]{4,32})\/?$/i);
  if (publicPassportMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    const shareId = publicPassportMatch[1];
    try {
      const db = getDatabaseConnection();
      const record = await getPublicPassportRecord(db, shareId);
      if (!record) {
        renderNotFound(res);
        return;
      }
      const html = renderPublicPassportHtml(record, database, PRIMARY_ORIGIN);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=UTF-8',
        'X-Robots-Tag': 'noindex, nofollow'
      });
      res.end(req.method === 'HEAD' ? '' : html);
    } catch {
      renderNotFound(res);
    }
    return;
  }

  // 5a-bis. Editorial authority pages (E-E-A-T, Phase 103)
  const authorityMatch = /^\/([a-z-]+)\/?$/.exec(pathname);
  if (authorityMatch) {
    const authorityPage = AUTHORITY_PAGES.find((page) => page.slug === authorityMatch[1]);
    if (authorityPage) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}/${authorityPage.slug}/` });
        res.end();
        return;
      }
      const authorityCanonical = `${PRIMARY_ORIGIN}/${authorityPage.slug}/`;
      const authorityJsonLd = buildStructuredData({
        pageType: 'authority',
        authoritySlug: authorityPage.slug,
        pageTitle: authorityPage.title,
        pageDescription: authorityPage.description,
        dateModified: SITE_CONTENT_REVIEWED,
        breadcrumbs: [
          { name: 'Home', url: '/' },
          { name: authorityPage.navLabel || authorityPage.title, url: `/${authorityPage.slug}/` }
        ],
        url: authorityCanonical
      });
      const authorityHtml = renderAuthorityPageHtml(authorityPage.slug, {
        origin: PRIMARY_ORIGIN,
        jsonLd: authorityJsonLd
      });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
      res.end(authorityHtml);
      return;
    }
  }

  // 5a-ter. Public Database Monitor (Phase 104, real coverage numbers only) & Wave 7 zero-PII monitor APIs
  if (pathname === '/api/database-monitor/buyable-parts.json' && req.method === 'GET') {
    const buyableSnapshot = collectBuyablePartsSnapshot();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=60',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify(buyableSnapshot));
    return;
  }

  // Privacy-safe Microsoft Clarity aggregate snapshot. Never exposes API credentials,
  // recordings, Clarity visitor IDs, form data, or URL query parameters.
  if (pathname === '/api/database-monitor/clarity-summary.json' && req.method === 'GET') {
    const claritySummary = getClarityPublicSummary({
      filePath: path.join(path.dirname(getDatabasePath()), 'analytics', 'clarity-export-v1.json'),
      configured: Boolean(process.env.CLARITY_API_TOKEN)
    });
    let telemetrySummary = null;
    try { telemetrySummary = await getOutboundTelemetrySummary(); } catch {}
    let gscPriority = null;
    try { gscPriority = loadGscPriorityDocument(); } catch {}
    const payload = {
      ...claritySummary,
      site_comparison: buildClaritySiteComparison({ claritySummary, telemetrySummary, gscPriority })
    };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=300',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify(payload));
    return;
  }

  // Phase 137: read-only Parts Watch availability for locally watched canonical
  // parts. Reuses the existing ACTIVE runtime sets; no PII, no prices, no URLs.
  if (pathname === '/api/database-monitor/parts-watch.json' && req.method === 'GET') {
    const market = String(urlObj.searchParams.get('market') || 'NL').trim().toUpperCase() === 'DE' ? 'DE' : 'NL';
    const partsParam = String(urlObj.searchParams.get('parts') || '');
    const requestedParts = partsParam ? partsParam.split(',') : [];
    const watchSnapshot = collectPartsWatchSnapshot({ partNumbers: requestedParts, market });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=60',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify(watchSnapshot));
    return;
  }

  if (pathname === '/api/database-monitor/analytics-summary.json' && req.method === 'GET') {
    const analyticsSummary = await getOutboundTelemetrySummary({
      buyableByMarket: buildBuyableMarketSets(collectBuyablePartsSnapshot())
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=60',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify(analyticsSummary));
    return;
  }

  // Wave 8: aggregate commercial coverage, no offer rows and no personal data.
  // This is the measurement base for activation batches: it reports what the
  // runtime really publishes, not only what a store file contains.
  if (pathname === '/api/database-monitor/coverage.json' && req.method === 'GET') {
    const coverage = collectDatabaseMonitorStats(database);
    const payload = {
      generated_at: coverage.generatedAt,
      catalog_parts: coverage.canonicalPartCount,
      model_part_fitments: coverage.modelPartFitmentCount,
      indexable_seo_parts: coverage.indexableSeoPartCount,
      official_serial: coverage.officialSerialCoverage || null,
      amazon: {
        active_offers: coverage.activeAmazonOfferCount,
        unique_parts: coverage.amazonActiveUniquePartCount,
        marketplaces: coverage.amazonMarketplaceCounts,
        delivery_policy: 'LOCAL_MARKETPLACE_DEFAULT',
        local_marketplace_default_offers: coverage.amazonLocalMarketplaceDefaultOfferCount,
        delivery_basis: coverage.amazonDeliveryBasis || null,
        // Phase 114: the ACTIVE set is the committed registry plus the runtime
        // overlay, deduplicated on (part, marketplace, ASIN).
        registry_offers: coverage.verifiedAmazonOfferCount,
        overlay_offers: coverage.amazonOverlayOfferCount,
        overlay_rejected: coverage.amazonOverlayRejected,
        overlay_duplicates: coverage.amazonOverlayDuplicates
      },
      ebay: {
        store_active_offers: coverage.ebayActiveOffers,
        store_unique_parts: coverage.ebayActiveUniquePartCount,
        published_direct_offers: coverage.ebayPublishedOffers,
        published_unique_parts: coverage.ebayPublishedUniquePartCount,
        marketplaces: coverage.ebayPublishedMarketplaceCounts
      },
      combined: {
        store_unique_parts_with_buy_option: coverage.uniquePartsWithBuyOption,
        published_unique_parts_with_buy_option: coverage.publishedUniquePartsWithBuyOption,
        country_union_unique_parts: coverage.dualMarket?.overlap?.country_union_unique_parts ?? null,
        discrepancy_parts: (Number.isFinite(coverage.publishedUniquePartsWithBuyOption) && Number.isFinite(coverage.dualMarket?.overlap?.country_union_unique_parts))
          ? Math.abs(coverage.publishedUniquePartsWithBuyOption - coverage.dualMarket.overlap.country_union_unique_parts)
          : null
      },
      markets: coverage.dualMarket || null,
      gsc_priority_coverage: coverage.gscPriorityCoverage,
      commercial_engines: coverage.commercialEngines || null,
      amazon_global_earnings: coverage.amazonGlobalEarnings || null,
      definitions: {
        active_offer: 'status ACTIVE in de persistente store en runtime-overlay',
        published_direct_offer: "status ACTIVE en door dezelfde publicatiepoort als de productpagina's",
        unique_parts_with_buy_option: 'unieke onderdeelnummers met minimaal één Amazon- of eBayspecifieke kooplink',
        search_fallback_is_not_a_direct_link: true
      },
      unavailable: coverage.unavailable
    };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=60',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify(payload));
    return;
  }

  if (pathname === DATABASE_MONITOR_PATH || pathname === DATABASE_MONITOR_PATH.replace(/\/$/, '')) {
    if (!pathname.endsWith('/')) {
      res.writeHead(301, { Location: `${PRIMARY_ORIGIN}${DATABASE_MONITOR_PATH}` });
      res.end();
      return;
    }
    const monitorStats = collectDatabaseMonitorStats(database);
    const telemetrySummary = await getOutboundTelemetrySummary({
      buyableByMarket: buildBuyableMarketSets(collectBuyablePartsSnapshot())
    });
    const monitorHtml = renderDatabaseMonitorHtml({ ...monitorStats, telemetrySummary }, PRIMARY_ORIGIN);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=UTF-8',
      'Cache-Control': 'public, max-age=300'
    });
    res.end(monitorHtml);
    return;
  }

  // 5a-quater. Central NL Repair Symptom Finder (/storingen/)
  if (pathname === '/storingen' || pathname === '/storingen/') {
    if (pathname === '/storingen') {
      res.writeHead(301, { Location: `${PRIMARY_ORIGIN}/storingen/${urlObj.search || ''}` });
      res.end();
      return;
    }
    const html = renderRepairFinderHtml(database, {
      locale: 'nl-NL',
      origin: PRIMARY_ORIGIN,
      modelQuery: urlObj.searchParams.get('model') || '',
      symptomQuery: urlObj.searchParams.get('symptoom') || urlObj.searchParams.get('symptom') || ''
    });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
    res.end(html);
    return;
  }

  // 5a-quinquies. Curated NL Indexable Repair Authority Pages (/reparatie/<slug>/)
  if (pathname === '/reparatie' || pathname === '/reparatie/') {
    res.writeHead(301, { Location: `${PRIMARY_ORIGIN}/storingen/` });
    res.end();
    return;
  }
  if (pathname.startsWith('/reparatie/')) {
    const nlRepairEntry = findRepairAuthorityEntryByNlPath(pathname);
    if (nlRepairEntry) {
      if (pathname !== nlRepairEntry.nlPath) {
        res.writeHead(301, { Location: `${PRIMARY_ORIGIN}${nlRepairEntry.nlPath}` });
        res.end();
        return;
      }
      const html = renderRepairAuthorityPageHtml({
        entry: nlRepairEntry,
        database,
        locale: 'nl-NL',
        origin: PRIMARY_ORIGIN
      });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
      res.end(html);
      return;
    }
    renderNotFound(res);
    return;
  }

  // 5b. Privacy Policy & Cookie Statement (Phase 59B Legal Compliance Route)
  if (pathname === '/privacy' || pathname === '/privacy/' || pathname === '/cookiebeleid' || pathname === '/cookiebeleid/') {
    const html = renderPrivacyPolicyHtml(PRIMARY_ORIGIN);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=UTF-8',
      'X-Robots-Tag': 'noindex, follow'
    });
    res.end(html);
    return;
  }

  // 5b. REST API: POST /api/affiliate/track (Phase 59B Non-blocking Privacy-Conscious Click Tracking)
  if (pathname === '/api/affiliate/track' || pathname === '/api/affiliate/click') {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Allow': 'POST, OPTIONS',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', 'Allow': 'POST' });
      res.end(JSON.stringify({ success: false, error: 'METHOD_NOT_ALLOWED' }));
      return;
    }

    if (!isSameOriginRequest(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'FORBIDDEN_ORIGIN' }));
      return;
    }

    if (checkAffiliateRateLimit(req)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'RATE_LIMITED' }));
      return;
    }

    let bodyStr = '';
    req.on('data', chunk => {
      bodyStr += chunk;
      if (bodyStr.length > 8192) req.destroy();
    });

    req.on('end', () => {
      let data = {};
      try {
        if (bodyStr) data = JSON.parse(bodyStr);
      } catch {}

      // Cookie Consent Indicator Check (Phase 68.3 Privacy Protection)
      // Browser consent cannot be assumed from unverified JSON payload fields (e.g. data.consent)
      // or public query parameters (e.g. ?test=1).
      // Require first-party stihl_cookie_consent=granted cookie as indication of user consent.
      const hasConsent = hasAffiliateConsentCookie(req);

      if (!hasConsent) {
        // Fail-closed: Zero persistent event storage when consent is not indicated.
        // Acknowledge non-blockingly without storing analytics in SQLite.
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, recorded: false }));
        return;
      }

      const ALLOWED_AFFILIATE_HOSTS = new Set([
        'www.amazon.nl',
        'amazon.nl',
        'www.amazon.de',
        'amazon.de',
        'www.amazon.com',
        'amazon.com',
        'www.ebay.nl',
        'ebay.nl',
        'www.ebay.de',
        'ebay.de',
        'www.ebay.com',
        'ebay.com'
      ]);

      let destinationHost = 'amazon.nl';
      if (typeof data.destination_url === 'string') {
        try {
          const destUrl = new URL(data.destination_url);
          if (ALLOWED_AFFILIATE_HOSTS.has(destUrl.hostname.toLowerCase())) {
            destinationHost = destUrl.hostname.toLowerCase();
          }
        } catch {}
      }
      // eBay destinations were previously all recorded as amazon.nl, which
      // inflated the Amazon click count and hid the eBay share of outbound
      // clicks. Fall back to the claimed marketplace when the URL is unusable.
      if (destinationHost === 'amazon.nl' && typeof data.marketplace === 'string' && /^ebay\.(nl|de|com)$/i.test(data.marketplace.trim())) {
        destinationHost = data.marketplace.trim().toLowerCase();
      }

      const normPart = PartNormalizer.normalizePartNumber(data.part_number);
      const isProductVerified = Boolean(data.product_verified);
      const offerType = data.offer_type || (isProductVerified ? 'MANUAL_ASIN' : 'SEARCH_LINK');
      const linkType = data.link_type || (offerType === 'MANUAL_ASIN' ? 'DIRECT_ASIN' : 'SEARCH_FALLBACK');

      const rawOfferPos = Number(data.offer_position);
      const offerPosition = Number.isInteger(rawOfferPos) && rawOfferPos > 0 && rawOfferPos <= 50 ? rawOfferPos : null;

      const ua = req.headers['user-agent'] || '';
      // Phase 105: geautomatiseerd verkeer (WebDriver, automation-UA, verborgen
      // pagina) wordt als testmeting opgeslagen en nooit als commerciële klik.
      const automation = detectAutomatedClient({ userAgent: ua, visibilityState: data.visibility_state || 'visible' });
      const automationReason = automation.automated ? automation.reasons.join('+') : null;
      const isTestClick = automation.automated || (process.env.NODE_ENV === 'test' && data.is_test === 1);
      const isMobileUa = /mobile|android|iphone|ipad|ipod|blackberry|opera mini|iemobile/i.test(ua);
      const deviceType = data.device_type || (isMobileUa ? 'mobile' : 'desktop');
      const placement = data.placement || (isProductVerified ? 'verified_product_card' : 'search_fallback');
      const clickPagePath = data.page_path || '/';
      const normalizedClick = normalizeAffiliateClickFields({
        provider: data.provider,
        marketplace: data.marketplace,
        destination_url: data.destination_url,
        part_number: normPart,
        offer_id: data.offer_id,
        asin_if_known: data.asin_if_known,
        offer_reference: data.offer_reference,
        placement: data.placement,
        product_class: data.product_class,
        package_class: data.package_class,
        is_genuine_oem: (typeof data.is_genuine_oem === 'boolean' ? data.is_genuine_oem : (data.condition === 'ORIGINAL' ? true : undefined)),
        oem_brand_classification: data.oem_brand_classification,
        brand: data.brand,
        condition: data.condition,
        product_verified: isProductVerified,
        link_type: linkType,
        offer_position: offerPosition,
        page_path: clickPagePath,
        page_type: data.page_type,
        model: data.model
      });
      const isEbayClick = normalizedClick.provider === 'ebay';
      const visitorGeo = extractCoarseVisitorCountry(req);
      const clickSiteLanguage = siteLanguageForPath(clickPagePath);
      const clickMarket = normalizedClick.marketplace.endsWith('.de')
        ? 'DE'
        : 'NL';

      const clickVideoId = typeof data.video_id === 'string' && /^[a-zA-Z0-9_-]{6,32}$/.test(data.video_id.trim())
        ? data.video_id.trim()
        : null;
      const clickVideoKey = typeof data.video_key === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.video_key.trim())
        ? data.video_key.trim().toLowerCase()
        : null;
      const clickVideoPlacement = typeof data.video_placement === 'string' && /^[a-z0-9_-]{2,64}$/i.test(data.video_placement.trim())
        ? data.video_placement.trim().toLowerCase()
        : null;
      const clickVideoTopic = typeof data.video_topic === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.video_topic.trim())
        ? data.video_topic.trim().toLowerCase()
        : null;
      const clickProductId = typeof data.product_id === 'string' && /^stihl:\d{11}$/.test(data.product_id.trim())
        ? data.product_id.trim()
        : null;
      const clickDeliveryMarket = ['NL', 'DE'].includes(String(data.delivery_market || '').toUpperCase())
        ? String(data.delivery_market).toUpperCase()
        : (data.market === 'DE' ? 'DE' : 'NL');
      const clickTrafficSource = typeof data.traffic_source === 'string' && /^[a-z0-9_-]{2,32}$/i.test(data.traffic_source.trim())
        ? data.traffic_source.trim().toLowerCase()
        : 'internal';
      const clickModelSlug = typeof data.model_slug === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.model_slug.trim())
        ? data.model_slug.trim().toLowerCase()
        : null;
      const clickDiagnosisSymptom = typeof data.diagnosis_symptom === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.diagnosis_symptom.trim())
        ? data.diagnosis_symptom.trim().toLowerCase()
        : null;
      const clickDiagnosisCause = typeof data.diagnosis_cause === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.diagnosis_cause.trim())
        ? data.diagnosis_cause.trim().toLowerCase()
        : null;
      const clickDiagnosisPartGroup = typeof data.diagnosis_part_group === 'string' && /^[a-z0-9_-]{2,64}$/i.test(data.diagnosis_part_group.trim())
        ? data.diagnosis_part_group.trim().toLowerCase()
        : null;
      const clickDiagnosisVariant = typeof data.variant === 'string'
        ? data.variant.replace(/[^a-zA-Z0-9 ._+()\/-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || null
        : null;
      const clickDiagnosisEngineTech = ['PETROL_2STROKE', 'M_TRONIC', 'INJECTION'].includes(String(data.engine_technology || '').toUpperCase())
        ? String(data.engine_technology).toUpperCase()
        : null;

      const clickLogFields = {
        provider: normalizedClick.provider,
        marketplace: normalizedClick.marketplace,
        market: clickMarket,
        site_language: clickSiteLanguage,
        locale: clickSiteLanguage,
        visitor_country: visitorGeo.country,
        visitor_country_source: visitorGeo.source,
        revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
        offer_type: offerType,
        match_type: data.match_type || offerType,
        link_type: linkType,
        offer_position: offerPosition,
        asin_if_known: data.asin_if_known || null,
        product_verified: isProductVerified,
        destination_url: data.destination_url || null,
        part_number: normalizedClick.part_number,
        model: normalizedClick.model,
        model_slug: clickModelSlug,
        offer_id: normalizedClick.offer_id,
        placement: normalizedClick.placement,
        product_class: normalizedClick.product_class,
        page_type: normalizedClick.page_type,
        query_variant: data.query_variant || null,
        section_context: data.section_context || null,
        wave_identifier: data.wave_identifier || null,
        page_path: clickPagePath,
        source_page: clickPagePath,
        device_type: deviceType,
        is_mobile: deviceType === 'mobile',
        seo_tier: data.seo_tier || null,
        commercial_tier: data.commercial_tier || null,
        offer_reference: data.offer_reference || null,
        condition: data.condition || null,
        video_id: clickVideoId,
        video_key: clickVideoKey,
        video_placement: clickVideoPlacement,
        video_topic: clickVideoTopic,
        product_id: clickProductId || (normalizedClick.part_number ? `stihl:${normalizedClick.part_number}` : null),
        delivery_market: clickDeliveryMarket,
        traffic_source: clickTrafficSource,
        after_video: data.after_video === true ? true : undefined,
        after_diagnosis: data.after_diagnosis === true ? true : undefined,
        diagnosis_symptom: clickDiagnosisSymptom,
        diagnosis_cause: clickDiagnosisCause,
        diagnosis_part_group: clickDiagnosisPartGroup,
        variant: clickDiagnosisVariant,
        engine_technology: clickDiagnosisEngineTech,
        automation_reason: automationReason
      };

      logStihlEvent(EVENT_TYPES.AFFILIATE_CLICK, {
        ...clickLogFields,
        event_id: data.event_id || null
      }, req.headers['user-agent'], isTestClick);

      const specificEventType = isEbayClick
        ? (isProductVerified ? EVENT_TYPES.EBAY_VERIFIED_PRODUCT_CLICK : EVENT_TYPES.EBAY_SEARCH_FALLBACK_CLICK)
        : (isProductVerified ? EVENT_TYPES.AMAZON_VERIFIED_PRODUCT_CLICK : EVENT_TYPES.AMAZON_SEARCH_FALLBACK_CLICK);

      logStihlEvent(specificEventType, {
        ...clickLogFields,
        event_id: data.event_id ? `${data.event_id}_spec` : null
      }, req.headers['user-agent'], isTestClick);

      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, recorded: true }));
    });
    return;
  }

  // 5c. REST API: GET /api/affiliate/out (Phase 59B Disabled Redirect Behavior - Direct Links Enforced)
  if (pathname === '/api/affiliate/out') {
    res.writeHead(410, {
      'Content-Type': 'application/json',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify({
      success: false,
      error: 'REDIRECT_DISABLED',
      message: 'Intermediate affiliate redirecting is disabled for Amazon Associates compliance. Outbound affiliate navigation must use direct links.'
    }));
    return;
  }

  // 5d. REST API: POST /api/telemetry/event (Wave 9D/9E Privacy-Friendly Retention Telemetry — Zero PII)
  if (pathname === '/api/telemetry/event') {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Allow': 'POST, OPTIONS',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', 'Allow': 'POST' });
      res.end(JSON.stringify({ success: false, error: 'METHOD_NOT_ALLOWED' }));
      return;
    }

    if (!isSameOriginRequest(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'FORBIDDEN_ORIGIN' }));
      return;
    }

    if (checkAffiliateRateLimit(req)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'RATE_LIMITED' }));
      return;
    }

    let bodyStr = '';
    req.on('data', chunk => {
      bodyStr += chunk;
      if (bodyStr.length > 4096) req.destroy();
    });

    req.on('end', () => {
      let data = {};
      try {
        if (bodyStr) data = JSON.parse(bodyStr);
      } catch {}

      if (!hasAffiliateConsentCookie(req)) {
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, recorded: false }));
        return;
      }

      const ALLOWED_CLIENT_RETENTION_EVENTS = new Set([
        EVENT_TYPES.MACHINE_ADDED,
        EVENT_TYPES.PASSPORT_VIEW,
        EVENT_TYPES.PASSPORT_STARTED,
        EVENT_TYPES.PASSPORT_CREATED,
        EVENT_TYPES.PASSPORT_EXPORTED,
        EVENT_TYPES.MAINTENANCE_ADDED,
        EVENT_TYPES.MAINTENANCE_PLAN_CREATED,
        EVENT_TYPES.MAINTENANCE_COMPLETED,
        EVENT_TYPES.REPAIR_HISTORY_SAVED,
        EVENT_TYPES.MAINTENANCE_PART_CLICK,
        EVENT_TYPES.RETURNING_VISITOR,
        EVENT_TYPES.MACHINEGARAGE_OPENED,
        EVENT_TYPES.MACHINEGARAGE_CALENDAR_EXPORT,
        EVENT_TYPES.MACHINEGARAGE_PARTS_CLICK,
        EVENT_TYPES.MACHINEGARAGE_AFFILIATE_CLICK,
        EVENT_TYPES.MACHINEGARAGE_PART_SAVED,
        EVENT_TYPES.MACHINEGARAGE_PART_WATCH,
        EVENT_TYPES.MACHINEGARAGE_WATCH_AVAILABILITY,
        EVENT_TYPES.INSTRUCTION_VIDEO_OPEN,
        EVENT_TYPES.INSTRUCTION_VIDEO_START,
        EVENT_TYPES.INSTRUCTION_VIDEO_FOLLOWUP_CLICK,
        EVENT_TYPES.SERIAL_SEARCH_AFTER_VIDEO,
        EVENT_TYPES.PART_SEARCH_AFTER_VIDEO,
        EVENT_TYPES.START_DIAGNOSIS_STARTED,
        EVENT_TYPES.START_DIAGNOSIS_SYMPTOM_SELECTED,
        EVENT_TYPES.START_DIAGNOSIS_CAUSE_SELECTED,
        EVENT_TYPES.START_DIAGNOSIS_MACHINE_SELECTED,
        EVENT_TYPES.START_DIAGNOSIS_PART_SEARCH,
        EVENT_TYPES.PARTS_SEARCH,
        EVENT_TYPES.PARTS_SEARCH_SUCCESS,
        EVENT_TYPES.PARTS_SEARCH_NO_RESULTS,
        EVENT_TYPES.PARTS_DIAGRAM_OPEN,
        EVENT_TYPES.PARTS_DIAGRAM_POSITION_CLICK,
        EVENT_TYPES.PARTS_VISUAL_TYPE_CLICK,
        EVENT_TYPES.PART_DETAIL_VIEW,
        EVENT_TYPES.BUY_OPTIONS_VIEW,
        EVENT_TYPES.PASSPORT_START,
        EVENT_TYPES.PASSPORT_COMPLETE,
        EVENT_TYPES.EXTERNAL_LINK_CLICK
      ]);

      const rawType = String(data.event_type || data.eventType || '').trim().toLowerCase();
      if (!ALLOWED_CLIENT_RETENTION_EVENTS.has(rawType)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'INVALID_EVENT_TYPE' }));
        return;
      }

      const ua = req.headers['user-agent'] || '';
      const automation = detectAutomatedClient({ userAgent: ua, visibilityState: data.visibility_state || 'visible' });
      const automationReason = automation.automated ? automation.reasons.join('+') : null;
      const isTestEvent = automation.automated || (process.env.NODE_ENV === 'test' && data.is_test === 1);
      const isMobileUa = /mobile|android|iphone|ipad|ipod|blackberry|opera mini|iemobile/i.test(ua);
      const deviceType = isMobileUa ? 'mobile' : 'desktop';
      const visitorGeo = extractCoarseVisitorCountry(req);
      const eventPagePath = typeof data.page_path === 'string' && data.page_path.startsWith('/')
        ? data.page_path.slice(0, 120)
        : '/';
      const eventSiteLang = siteLanguageForPath(eventPagePath);
      const cleanModelSlug = typeof data.model_slug === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.model_slug.trim())
        ? data.model_slug.trim().toLowerCase()
        : null;
      const cleanPartNum = typeof data.part_number === 'string'
        ? PartNormalizer.normalizePartNumber(data.part_number)
        : null;
      const cleanActionContext = typeof data.action_context === 'string'
        ? data.action_context.trim().slice(0, 64)
        : null;
      const cleanVideoId = typeof data.video_id === 'string' && /^[a-zA-Z0-9_-]{6,32}$/.test(data.video_id.trim())
        ? data.video_id.trim()
        : null;
      const cleanVideoKey = typeof data.video_key === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.video_key.trim())
        ? data.video_key.trim().toLowerCase()
        : null;
      const cleanVideoPlacement = typeof data.video_placement === 'string' && /^[a-z0-9_-]{2,64}$/i.test(data.video_placement.trim())
        ? data.video_placement.trim().toLowerCase()
        : null;
      const cleanVideoTopic = typeof data.video_topic === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.video_topic.trim())
        ? data.video_topic.trim().toLowerCase()
        : null;
      const cleanProductId = typeof data.product_id === 'string' && /^stihl:\d{11}$/.test(data.product_id.trim())
        ? data.product_id.trim()
        : null;
      const cleanDeliveryMarket = ['NL', 'DE'].includes(String(data.delivery_market || '').toUpperCase())
        ? String(data.delivery_market).toUpperCase()
        : (eventSiteLang === 'de-DE' ? 'DE' : 'NL');
      const cleanTrafficSource = typeof data.traffic_source === 'string' && /^[a-z0-9_-]{2,32}$/i.test(data.traffic_source.trim())
        ? data.traffic_source.trim().toLowerCase()
        : 'internal';
      const afterVideo = data.after_video === true ? true : undefined;
      const cleanDiagnosisSymptom = typeof data.diagnosis_symptom === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.diagnosis_symptom.trim())
        ? data.diagnosis_symptom.trim().toLowerCase()
        : null;
      const cleanDiagnosisCause = typeof data.diagnosis_cause === 'string' && /^[a-z0-9-]{2,64}$/i.test(data.diagnosis_cause.trim())
        ? data.diagnosis_cause.trim().toLowerCase()
        : null;
      const cleanDiagnosisPartGroup = typeof data.diagnosis_part_group === 'string' && /^[a-z0-9_-]{2,64}$/i.test(data.diagnosis_part_group.trim())
        ? data.diagnosis_part_group.trim().toLowerCase()
        : null;
      const cleanDiagnosisVariant = typeof data.variant === 'string'
        ? data.variant.replace(/[^a-zA-Z0-9 ._+()\/-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || null
        : null;
      const cleanDiagnosisEngineTech = ['PETROL_2STROKE', 'M_TRONIC', 'INJECTION'].includes(String(data.engine_technology || '').toUpperCase())
        ? String(data.engine_technology).toUpperCase()
        : null;
      const afterDiagnosis = data.after_diagnosis === true ? true : undefined;
      const cleanResultStatus = ['SUCCESS', 'NO_RESULTS', 'EMPTY_QUERY', 'HAS_BUY_OPTIONS', 'NO_BUY_OPTIONS', 'BUY_OPTIONS_VISIBLE', 'HAS_DIRECT_OFFER'].includes(String(data.result_status || '').toUpperCase())
        ? String(data.result_status).toUpperCase()
        : null;
      const cleanPageType = typeof data.page_type === 'string' && /^[a-z0-9_-]{2,32}$/i.test(data.page_type.trim())
        ? data.page_type.trim().toLowerCase()
        : null;
      const cleanDiagramPosition = typeof data.diagram_position === 'string' && /^[A-Za-z0-9._-]{1,8}$/.test(data.diagram_position.trim())
        ? data.diagram_position.trim()
        : null;
      const cleanPlacement = typeof data.placement === 'string' && /^[a-z0-9_-]{2,64}$/i.test(data.placement.trim())
        ? data.placement.trim().toLowerCase()
        : null;
      const cleanPartner = typeof data.partner === 'string' && /^[a-z0-9_-]{2,32}$/i.test(data.partner.trim())
        ? data.partner.trim().toLowerCase()
        : null;
      const cleanExternalDestination = typeof data.external_destination === 'string' && /^[a-z0-9_-]{2,32}$/i.test(data.external_destination.trim())
        ? data.external_destination.trim().toLowerCase()
        : null;

      // Phase 137: deterministic event_id per day/part/model/market/action makes
      // repeated clicks or double sends collapse in the existing INSERT OR IGNORE.
      const demandEventTypes = new Set([
        EVENT_TYPES.MACHINEGARAGE_PART_SAVED,
        EVENT_TYPES.MACHINEGARAGE_PART_WATCH,
        EVENT_TYPES.MACHINEGARAGE_WATCH_AVAILABILITY
      ]);
      let deterministicEventId = null;
      if (demandEventTypes.has(rawType) && cleanPartNum) {
        const demandDay = new Date().toISOString().slice(0, 10);
        const demandMarket = eventSiteLang === 'de-DE' ? 'DE' : 'NL';
        const dedupeInput = [rawType, demandDay, cleanPartNum, cleanModelSlug || 'general', demandMarket, cleanActionContext || rawType].join('|');
        deterministicEventId = 'p137_' + crypto.createHash('sha256').update(dedupeInput).digest('hex').slice(0, 32);
      }

      // Zero PII: strip serial numbers, freeform notes, receipt text, names, emails.
      logStihlEvent(rawType, {
        model_slug: cleanModelSlug,
        part_number: cleanPartNum,
        provider: typeof data.provider === 'string' ? data.provider.trim().slice(0, 24).toLowerCase() : null,
        marketplace: typeof data.marketplace === 'string' ? data.marketplace.trim().slice(0, 32).toLowerCase() : null,
        page_path: eventPagePath,
        source_page: typeof data.source_page === 'string' && data.source_page.startsWith('/') ? data.source_page.slice(0, 120) : eventPagePath,
        section_context: typeof data.section_context === 'string' ? data.section_context.trim().slice(0, 64) : null,
        action_context: cleanActionContext,
        video_id: cleanVideoId,
        video_key: cleanVideoKey,
        video_placement: cleanVideoPlacement,
        video_topic: cleanVideoTopic,
        product_id: cleanProductId || (cleanPartNum ? `stihl:${cleanPartNum}` : null),
        delivery_market: cleanDeliveryMarket,
        traffic_source: cleanTrafficSource,
        after_video: afterVideo,
        after_diagnosis: afterDiagnosis,
        diagnosis_symptom: cleanDiagnosisSymptom,
        diagnosis_cause: cleanDiagnosisCause,
        diagnosis_part_group: cleanDiagnosisPartGroup,
        variant: cleanDiagnosisVariant,
        engine_technology: cleanDiagnosisEngineTech,
        result_status: cleanResultStatus,
        page_type: cleanPageType,
        diagram_position: cleanDiagramPosition,
        placement: cleanPlacement,
        partner: cleanPartner,
        external_destination: cleanExternalDestination,
        event_id: deterministicEventId || undefined,
        has_official_intervals: typeof data.has_official_intervals === 'boolean' ? data.has_official_intervals : undefined,
        site_language: eventSiteLang,
        market: eventSiteLang === 'de-DE' ? 'DE' : 'NL',
        locale: eventSiteLang,
        visitor_country: visitorGeo.country,
        visitor_country_source: visitorGeo.source,
        device_type: deviceType,
        is_mobile: deviceType === 'mobile',
        automation_reason: automationReason
      }, ua, isTestEvent);

      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, recorded: true }));
    });
    return;
  }

  // 5e. REST API: GET /api/passport/model-intelligence (Read-only model maintenance, repair & Two-Gate market offers)
  if (pathname === '/api/passport/model-intelligence' && req.method === 'GET') {
    const rawSlug = String(urlObj.searchParams.get('slug') || '').trim().toLowerCase();
    const market = String(urlObj.searchParams.get('market') || 'NL').trim().toUpperCase() === 'DE' ? 'DE' : 'NL';
    const locale = market === 'DE' ? 'de-DE' : 'nl-NL';
    const variant = String(urlObj.searchParams.get('variant') || '').trim().slice(0, 60);
    const variantUnconfirmed = ['1', 'true', 'yes'].includes(String(urlObj.searchParams.get('variant_unconfirmed') || '').trim().toLowerCase());
    const allModels = Array.isArray(database?.models) ? database.models : [];
    const selectedModel = allModels.find((m) => {
      const slug = String(m.slug || m.id || '').replace(/_/g, '-').toLowerCase();
      const nameSlug = String(m.model_name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      return slug === rawSlug || nameSlug === rawSlug;
    }) || null;

    if (!selectedModel) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=UTF-8', 'X-Robots-Tag': 'noindex, nofollow' });
      res.end(JSON.stringify({ success: false, error: 'MODEL_NOT_FOUND' }));
      return;
    }

    const selectedSlug = String(selectedModel.slug || String(selectedModel.id || '').replace(/_/g, '-')).toLowerCase();
    const resolvedFields = resolveTechnicalFields({
      exactModelObj: selectedModel,
      model_slug: selectedSlug,
      model: selectedModel.model_name,
      baseModel: selectedModel.model_name,
      resolvedModel: selectedModel.model_name,
      identityStatus: 'MODEL_CONFIRMED',
      category: selectedModel.category
    }, database);

    const offerLookup = (partNumber, partName) => {
      const multi = getPartAffiliateOffers(partNumber, partName, { market });
      const candidates = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
      const valid = candidates.filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
      return sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
    };

    const selectedSections = PartCatalogResolver.getSectionsForModel(selectedModel, null, null, database);
    const repairToParts = buildRepairToPartsLinks({
      slug: selectedSlug,
      technicalSpecs: resolvedFields?.technicalSpecs,
      database,
      modelSections: selectedSections,
      offerLookup,
      locale
    });

    const symptomDiagnostics = buildRepairSymptomDiagnostics({
      model: selectedModel,
      technicalSpecs: resolvedFields?.technicalSpecs,
      repairIntelligence: resolvedFields?.repairIntelligence || {},
      repairToParts,
      locale
    });

    const rawKits = Array.isArray(SERVICE_KITS_REGISTRY?.by_model_slug?.[selectedSlug])
      ? SERVICE_KITS_REGISTRY.by_model_slug[selectedSlug]
      : [];
    const serviceKits = rawKits.map((k) => {
      const kitOffers = k.part_number ? offerLookup(k.part_number, k.title || '') : [];
      const looseParts = Array.isArray(k.loose_parts)
        ? k.loose_parts.slice(0, 6).map((lp) => ({
            part_number: lp.part_number,
            part_name: lp.part_name,
            role: lp.role,
            available_offers: lp.part_number ? offerLookup(lp.part_number, lp.part_name || '') : []
          }))
        : [];
      return {
        kit_number: k.kit_number,
        part_number: k.part_number,
        part_number_formatted: k.part_number_formatted,
        title: k.title,
        contents: Array.isArray(k.contents) ? k.contents : [],
        revision_restrictions: Array.isArray(k.revision_restrictions) ? k.revision_restrictions : [],
        official_source_url: k.official_source_url || null,
        available_offers: kitOffers,
        loose_parts: looseParts
      };
    });

    const authorityGuides = getRepairAuthorityEntriesForModel(selectedSlug).map((entry) => ({
      id: entry.id,
      title: market === 'DE' ? entry.deH1 : entry.nlH1,
      path: market === 'DE' ? entry.dePath : entry.nlPath
    }));

    const manualData = getOfficialManualLinksForModel(selectedModel, market === 'DE' ? 'de' : 'nl');
    const officialManualGroups = (manualData.groups || []).map((group) => ({
      language: group.language,
      label: group.label,
      links: (group.links || []).map((link) => ({
        document_id: link.document_id || null,
        title: link.title || '',
        url: link.url || null,
        language: link.language || group.language,
        date: link.date || null,
        link_status: link.link_status || 'PENDING'
      }))
    }));
    const officialManuals = {
      available: officialManualGroups.some((group) => group.links.some((link) => link.link_status === 'OK' && link.url)),
      preferred_language: manualData.preferredLanguage,
      has_preferred_language: Boolean(manualData.hasPreferred),
      groups: officialManualGroups,
      section_href: market === 'DE' ? `/de/modell/${selectedSlug}/#officiele-stihl-handleidingen` : `/stihl/${selectedSlug}/#officiele-stihl-handleidingen`
    };

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': 'public, max-age=300',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(JSON.stringify({
      success: true,
      market,
      locale,
      model_slug: selectedSlug,
      model_name: selectedModel.model_name,
      category: selectedModel.category,
      driveClassification: resolvedFields?.driveClassification || null,
      technicalSpecs: resolvedFields?.technicalSpecs || {},
      repairIntelligence: resolvedFields?.repairIntelligence || {},
      repairLinks: Array.isArray(repairToParts?.links) ? repairToParts.links : [],
      repairSymptoms: Array.isArray(symptomDiagnostics?.symptoms) ? symptomDiagnostics.symptoms : [],
      serviceKits,
      authorityGuides,
      officialManuals,
      maintenance: buildMaintenancePassportData({ slug: selectedSlug, locale, market, variant: variant || null, variantUnconfirmed }),
      modelHref: market === 'DE' ? `/de/modell/${selectedSlug}/` : `/stihl/${selectedSlug}/`,
      partsHref: market === 'DE' ? `/de/ersatzteile/${selectedSlug}/` : `/onderdelen/${selectedSlug}/`,
      repairFinderHref: market === 'DE'
        ? `/de/stoerungen/?modell=${encodeURIComponent(selectedSlug)}`
        : `/storingen/?model=${encodeURIComponent(selectedSlug)}`
    }));
    return;
  }

  // 6. Category Landing Pages
  const cleanCategory = pathname.replace(/^\//, '').replace(/\/$/, '').toLowerCase();
  const categoryConfig = CATEGORY_REGISTRY[cleanCategory];
  if (categoryConfig) {
    if (categoryConfig.status === 'REDIRECT') {
      res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}${categoryConfig.destination}` });
      res.end();
      return;
    }
    if (categoryConfig.status === 'PUBLISHED') {
      const categoryHtml = renderCategoryPageHtml(cleanCategory, database, PRIMARY_ORIGIN);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
      res.end(categoryHtml);
      return;
    }
    renderNotFound(res);
    return;
  }

  // 7. Comparison Engine Routes (/vergelijk/ or /vergelijk/:pair/)
  if (pathname.startsWith('/vergelijk')) {
    const pairSlug = pathname.replace('/vergelijk/', '').replace('/vergelijk', '').replace(/\/$/, '');
    const comparisonRoute = resolveComparisonRoute(pairSlug, database);
    if (comparisonRoute.status === 'REDIRECT') {
      res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}/vergelijk/${comparisonRoute.canonicalSlug}/` });
      res.end();
      return;
    }
    if (comparisonRoute.status !== 'CANONICAL') {
      renderNotFound(res);
      return;
    }
    const html = renderComparisonPageHtml(comparisonRoute.canonicalSlug, database, PRIMARY_ORIGIN);
    logStihlEvent(EVENT_TYPES.COMPARISON_VIEWED, { pairSlug: comparisonRoute.canonicalSlug }, req.headers['user-agent']);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
    res.end(html);
    return;
  }

  // 8. Central Parts Discovery Page (/onderdelen/) and Model Parts Compatibility Pages (e.g. /kettingzagen/ms-261/onderdelen/)
  if (pathname.endsWith('/onderdelen/') || pathname.endsWith('/onderdelen')) {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length === 1 && parts[0].toLowerCase() === 'onderdelen') {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}/onderdelen/` });
        res.end();
        return;
      }
      const q = urlObj.searchParams.get('q') || urlObj.searchParams.get('parts_q') || '';
      const partsOptions = {
        category: urlObj.searchParams.get('category') || 'all',
        machine_type: urlObj.searchParams.get('machine_type') || 'all',
        model: urlObj.searchParams.get('model') || 'all',
        variant: urlObj.searchParams.get('variant') || urlObj.searchParams.get('variante') || '',
        compatibility: urlObj.searchParams.get('compatibility') || 'all',
        has_direct_link: urlObj.searchParams.get('has_direct_link') === 'true',
        page: parseInt(urlObj.searchParams.get('page') || '1', 10) || 1
      };
      const partsHtml = renderPartsDiscoveryPageHtml(q, database, PRIMARY_ORIGIN, partsOptions);
      if (!isBotUserAgent(req.headers['user-agent'])) {
        if (q && q.trim().length >= 2) {
          const normNo = PartNormalizer.normalizePartNumber(q);
          const resolvedPart = normNo ? PartCatalogResolver.resolvePartNumber(normNo, database) : null;
          const searchRes = resolvedPart ? [resolvedPart] : (normNo ? [] : PartCatalogResolver.searchParts(q, 1));
          const safeIntent = normalizeSearchIntentTelemetry({
            query: q,
            results: searchRes,
            totalMatches: searchRes.length,
            isExactPartLookup: Boolean(normNo),
            resolvedPart: resolvedPart || null
          });
          if (safeIntent) {
            logStihlEvent(
              searchRes.length > 0 ? EVENT_TYPES.PARTS_SEARCH_RESULTS : EVENT_TYPES.PARTS_SEARCH_NO_RESULTS,
              { ...safeIntent, page_path: '/onderdelen/' },
              req.headers['user-agent']
            );
          }
        } else {
          logStihlEvent(EVENT_TYPES.PART_SEARCH, { page_path: '/onderdelen/' }, req.headers['user-agent']);
        }
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
      res.end(partsHtml);
      return;
    }

    if (parts.length >= 2 && KNOWN_CATEGORIES.includes(parts[0].toLowerCase())) {
      const catSlug = parts[0].toLowerCase();
      const modelSlug = parts[1].toLowerCase();
      const targetModel = findModelBySlug(modelSlug, database);

      if (targetModel) {
        const canonicalCategory = getSafeCategorySlug(targetModel);
        if (!canonicalCategory) {
          renderNotFound(res);
          return;
        }
        if (canonicalCategory !== catSlug) {
          res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}/${canonicalCategory}/${modelSlug}/onderdelen/` });
          res.end();
          return;
        }
        const selectedConfig = urlObj.searchParams.get('config') || null;
        const selectedVariant = urlObj.searchParams.get('variant') || null;
        const selectedDiagram = urlObj.searchParams.get('diagram');
        // UX-3C: explicit archive drawing selection is a local-only preview gate.
        const selectedArchiveId = isLocalArchivePreviewEnabled() ? (urlObj.searchParams.get('archief') || '').trim() : '';
        let archiveDrawingId = null;
        let archiveSection = null;
        if (selectedArchiveId) {
          const archiveDrawing = findArchivePreviewDrawingById(selectedArchiveId);
          const modelMatch = archiveDrawing && (archiveDrawing.models || []).some((model) => (
            (model.model_slug && model.model_slug === modelSlug)
            || (model.model_id && (model.model_id === targetModel.id
              || model.model_id === targetModel.id.replace(/^stihl_/, '')
              || model.model_id === String(targetModel.slug || '').replace(/-/g, '_')))
            || (model.model_name && model.model_name === targetModel.model_name)
          ));
          if (!archiveDrawing || !modelMatch) {
            renderNotFound(res);
            return;
          }
          archiveDrawingId = archiveDrawing.drawing_id;
          archiveSection = buildArchivePreviewSection(archiveDrawing);
          if (!archiveSection || !Array.isArray(archiveSection.parts) || !archiveSection.parts.some((p) => PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position))) {
            renderNotFound(res);
            return;
          }
        }
        const partsHtml = renderModelPartsPageHtml(targetModel, database, PRIMARY_ORIGIN, {
          configurationKey: selectedConfig,
          variantKey: selectedVariant,
          diagramSectionIndex: archiveSection ? 0 : (selectedDiagram !== null ? Number(selectedDiagram) : null),
          archiveDrawingId,
          archiveSection
        });
        const nlPartsGeo = extractCoarseVisitorCountry(req);
        logStihlEvent(EVENT_TYPES.PART_SEARCH, { model: targetModel.model_name }, req.headers['user-agent']);
        logStihlEvent(EVENT_TYPES.MODEL_PARTS_PAGE_VIEW, {
          model: targetModel.model_name,
          model_slug: modelSlug,
          page_path: `/${canonicalCategory}/${modelSlug}/onderdelen/`,
          site_language: 'nl-NL',
          locale: 'nl-NL',
          market: 'NL',
          visitor_country: nlPartsGeo.country,
          visitor_country_source: nlPartsGeo.source
        }, req.headers['user-agent']);
        if (archiveDrawingId) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
        } else {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
        }
        res.end(partsHtml);
        return;
      }
    }
    renderNotFound(res);
    return;
  }

  // 8b. UX-3C local-only archive preview gallery (env-gated, never in production).
  if (pathname === '/intern/ux3b-archief' || pathname === '/intern/ux3b-archief/') {
    if (!isLocalArchivePreviewEnabled()) {
      renderNotFound(res);
      return;
    }
    const galleryHtml = renderArchivePreviewGalleryHtml({
      database,
      candidates: loadArchiveDiagramCandidates(),
      visualValidation: loadArchiveVisualValidation()
    });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=UTF-8',
      'Cache-Control': 'no-store, max-age=0',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    res.end(galleryHtml);
    return;
  }

  // 9. Protected Internal Route: GET /admin/seo-audit
  if (pathname === '/admin/seo-audit' || pathname === '/admin/seo-audit/') {
    const apiKey = req.headers['x-admin-key'];
    const expectedApiKey = process.env.ADMIN_AUDIT_KEY || '';
    if (process.env.NODE_ENV === 'production' && !expectedApiKey) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'X-Robots-Tag': 'noindex, nofollow' });
      res.end(JSON.stringify({ error: 'Admin audit secret ontbreekt op de server.' }));
      return;
    }
    if (process.env.NODE_ENV === 'production' && !timingSafeEqual(apiKey, expectedApiKey)) {
      res.writeHead(401, { 'Content-Type': 'application/json', 'X-Robots-Tag': 'noindex, nofollow' });
      res.end(JSON.stringify({ error: 'Geen toegang tot admin audit.' }));
      return;
    }

    const auditReport = generateSeoAuditReport(database, PRIMARY_ORIGIN);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify(auditReport, null, 2));
    return;
  }

  // 9b. Protected Internal Quality Audit Dashboard: GET /intern/kwaliteit or /intern/catalogus-dekking/
  const normalizedInternalPath = (pathname || '').toLowerCase().replace(/\/+$/, '');
  if (normalizedInternalPath === '/intern/kwaliteit' || normalizedInternalPath === '/intern/catalogus-dekking') {
    const expectedKey = process.env.INTERNAL_DASHBOARD_KEY || process.env.ADMIN_AUDIT_KEY || process.env.ADMIN_KEY || '';
    const authHeader = req.headers['authorization'] || '';
    const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerKey = req.headers['x-admin-key'] || req.headers['x-dashboard-key'] || null;
    const queryKey = urlObj.searchParams.get('key');
    const providedKey = headerKey || bearerKey || queryKey || '';

    const isJsonRequest = Boolean(req.headers['accept'] && req.headers['accept'].includes('application/json') && !req.headers['accept'].includes('text/html'));

    // Rule 1: Fail closed if no administrator key is configured on server
    if (!expectedKey) {
      res.writeHead(503, {
        'Content-Type': isJsonRequest ? 'application/json; charset=UTF-8' : 'text/html; charset=UTF-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      });
      if (isJsonRequest) {
        res.end(JSON.stringify({ error: 'Beheerderstoegang tot intern dashboard is niet geconfigureerd op deze server.' }));
      } else {
        res.end('<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><title>503 Niet Beschikbaar</title><meta name="robots" content="noindex, nofollow"></head><body style="font-family:sans-serif;background:#030712;color:#f9fafb;padding:2rem;text-align:center;"><h1>503 Niet Beschikbaar</h1><p>Beheerderstoegang tot het interne dashboard is momenteel niet geconfigureerd.</p></body></html>');
      }
      return;
    }

    // Rule 2: Constant-time authentication check
    if (!providedKey || !timingSafeEqual(providedKey, expectedKey)) {
      res.writeHead(401, {
        'Content-Type': isJsonRequest ? 'application/json; charset=UTF-8' : 'text/html; charset=UTF-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      });
      if (isJsonRequest) {
        res.end(JSON.stringify({ error: 'Geen toegang tot intern dashboard. Ongeldige of ontbrekende beheerderssleutel.' }));
      } else {
        res.end('<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><title>401 Geen Toegang</title><meta name="robots" content="noindex, nofollow"></head><body style="font-family:sans-serif;background:#030712;color:#f9fafb;padding:2rem;text-align:center;"><h1>401 Geen Toegang</h1><p>Geen toegang tot het interne dashboard. Beheerdersauthenticatie vereist.</p></body></html>');
      }
      return;
    }

    // Rule 3: Authorized access
    let reportData = null;
    const reportPath = path.resolve(__dirname, 'data', 'catalog_coverage_report.json');
    if (fs.existsSync(reportPath)) {
      try {
        reportData = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      } catch (e) {
        reportData = null;
      }
    }
    if (!reportData) {
      reportData = measureCatalogCoverage({ databasePath: getDatabasePath() });
    }

    if (isJsonRequest) {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      });
      res.end(JSON.stringify(reportData, null, 2));
      return;
    }

    let affiliateOverview = null;
    try {
      affiliateOverview = await getAffiliateOverview();
    } catch (error) {
      affiliateOverview = { error: String(error.message || error) };
    }
    const html = renderInternalQualityDashboardHtml(reportData, PRIMARY_ORIGIN, { affiliateOverview });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=UTF-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    res.end(html);
    return;
  }

  // 9c. Protected Affiliate Growth Status: GET /intern/affiliate-status
  //
  // Phase 109G — the batch runner writes `live_status.json` on the persistent
  // disk. This route exposes that document to an operator only. It fails closed
  // when no key is configured, uses the same constant-time comparison as the
  // other internal routes, and is never indexable.
  if (normalizedInternalPath === '/intern/affiliate-status') {
    const expectedKey = process.env.INTERNAL_DASHBOARD_KEY || process.env.ADMIN_AUDIT_KEY || process.env.ADMIN_KEY || '';
    const authHeader = req.headers['authorization'] || '';
    const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerKey = req.headers['x-admin-key'] || req.headers['x-dashboard-key'] || null;
    const queryKey = urlObj.searchParams.get('key');
    const providedKey = headerKey || bearerKey || queryKey || '';
    const noStore = {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    };

    if (!expectedKey) {
      res.writeHead(503, noStore);
      res.end(JSON.stringify({ error: 'Beheerderstoegang tot de groeistatus is niet geconfigureerd op deze server.' }));
      return;
    }
    if (!providedKey || !timingSafeEqual(providedKey, expectedKey)) {
      res.writeHead(401, noStore);
      res.end(JSON.stringify({ error: 'Geen toegang tot de groeistatus. Ongeldige of ontbrekende beheerderssleutel.' }));
      return;
    }

    const statusPath = path.join(getPhase109OutputDir('phase109g'), 'live_status.json');
    let statusDoc = null;
    try {
      if (fs.existsSync(statusPath)) statusDoc = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    } catch {
      statusDoc = null;
    }
    if (!statusDoc) {
      res.writeHead(404, noStore);
      res.end(JSON.stringify({ status: 'NO_STATUS_YET', message: 'Er is nog geen groeistatus geschreven op deze server.' }));
      return;
    }
    res.writeHead(200, noStore);
    res.end(JSON.stringify(statusDoc, null, 2));
    return;
  }

  // 9d. Protected Amazon Continuous Growth Overview: GET/POST /intern/amazon-continuous
  //
  // Phase 113 — the continuous engine writes its measured status to the
  // persistent disk. This route exposes that document and the pause/resume and
  // kill-switch controls to an authenticated operator only. It fails closed when
  // no key is configured and is never indexable.
  if (normalizedInternalPath === '/intern/amazon-continuous') {
    const expectedKey = process.env.INTERNAL_DASHBOARD_KEY || process.env.ADMIN_AUDIT_KEY || process.env.ADMIN_KEY || '';
    const authHeader = req.headers['authorization'] || '';
    const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerKey = req.headers['x-admin-key'] || req.headers['x-dashboard-key'] || null;
    const queryKey = urlObj.searchParams.get('key');
    const providedKey = headerKey || bearerKey || queryKey || '';
    const noStore = {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    };

    if (!expectedKey) {
      res.writeHead(503, noStore);
      res.end(JSON.stringify({ error: 'Beheerderstoegang tot de Amazon-engine is niet geconfigureerd op deze server.' }));
      return;
    }
    if (!providedKey || !timingSafeEqual(providedKey, expectedKey)) {
      res.writeHead(401, noStore);
      res.end(JSON.stringify({ error: 'Geen toegang tot de Amazon-engine. Ongeldige of ontbrekende beheerderssleutel.' }));
      return;
    }

    const queuePath = getAmazonContinuousQueuePath();
    const statusPath = getAmazonContinuousStatusPath();
    if (req.method === 'POST') {
      const action = String(urlObj.searchParams.get('action') || '').toLowerCase();
      if (!['pause', 'resume', 'kill-on', 'kill-off', 'run-once', 'activate-released', 'import-sitestripe', 'reconcile-queue'].includes(action)) {
        res.writeHead(400, noStore);
        res.end(JSON.stringify({ error: 'Onbekende actie. Gebruik pause, resume, kill-on, kill-off, run-once, activate-released, import-sitestripe of reconcile-queue.' }));
        return;
      }
      try {
        const { loadAmazonQueue, saveAmazonQueue, pauseAmazonQueue, resumeAmazonQueue, setAmazonQueueKillSwitch } = await import('./src/affiliate/AmazonContinuousQueue.js');
        if (action === 'run-once') {
          const { runAmazonContinuousCycle } = await import('./src/affiliate/AmazonContinuousEngine.js');
          const result = await runAmazonContinuousCycle({ queuePath, statusPath });
          res.writeHead(200, noStore);
          res.end(JSON.stringify({ action, processed: result.processed, reason: result.reason || null, status: result.status }, null, 2));
          return;
        }
        // Wave 10X — full-queue reconciliation against the current approved rules and
        // the live registry/overlay. Status-only: never activates, never removes an
        // offer and never touches ACTIVE or ALREADY_ACTIVE rows. dry_run=true is the
        // default; apply requires dry_run=false explicitly.
        if (action === 'reconcile-queue') {
          const { loadAmazonQueue, saveAmazonQueue, buildAmazonQueueStatus } = await import('./src/affiliate/AmazonContinuousQueue.js');
          const { VerifiedOfferRegistry } = await import('./src/affiliate/VerifiedOfferRegistry.js');
          const { reconcileQueueEvaluations, saveAmazonContinuousStatus } = await import('./src/affiliate/AmazonContinuousEngine.js');
          const queue = loadAmazonQueue(queuePath);
          const overlayPath = getAmazonActiveOverlayPath();
          const registry = new VerifiedOfferRegistry({ productionActivationAllowed: true, registryPath: process.env.AMAZON_VERIFIED_REGISTRY_PATH || undefined, overlayPath });
          try { registry.loadFromFile(process.env.AMAZON_VERIFIED_REGISTRY_PATH || undefined, { overlayPath }); } catch { /* baseline absent: fail closed */ }
          const dryRun = urlObj.searchParams.get('dry_run') !== 'false';
          const result = reconcileQueueEvaluations(queue, {
            registry,
            env: process.env,
            apply: !dryRun
          });
          if (!dryRun) {
            saveAmazonQueue(queuePath, queue);
            saveAmazonContinuousStatus(statusPath, buildAmazonQueueStatus(queue, { productionActivationAllowed: true }));
          }
          const includeResults = urlObj.searchParams.get('include_results') === 'true';
          const payload = {
            action,
            dry_run: dryRun,
            status_only: true,
            activation_allowed: false,
            rules_version: result.rules_version,
            evaluated: result.evaluated,
            changed: result.changed,
            statuses: result.statuses,
            changes: result.results.filter(row => row.changed)
          };
          if (includeResults) payload.results = result.results;
          res.writeHead(200, noStore);
          res.end(JSON.stringify(payload, null, 2));
          return;
        }

        // Phase 114 — SiteStripe batch import. A SiteStripe link proves only the
        // ASIN and the tag, never the part. Rows land in the persistent intake
        // store and in the continuous queue as NEEDS_EVIDENCE.
        if (action === 'import-sitestripe') {
          const body = await readJsonBody(req, res, 512 * 1024);
          if (body === null) return;
          const rows = Array.isArray(body) ? body : (Array.isArray(body?.links) ? body.links : (Array.isArray(body?.items) ? body.items : null));
          if (!rows) {
            res.writeHead(400, noStore);
            res.end(JSON.stringify({ error: 'Ongeldige batch. Stuur { links: [{ part_number, url }] } of een array.' }));
            return;
          }
          const { importSiteStripeBatch } = await import('./src/affiliate/AmazonSiteStripeIntake.js');
          const result = importSiteStripeBatch(rows, { queuePath, env: process.env });
          res.writeHead(result.applied === false ? 400 : 200, noStore);
          res.end(JSON.stringify({ action, ...result }, null, 2));
          return;
        }

        // Phase 113D — explicit owner release. The candidate list, the batch
        // bound and the approval id live in a committed release document. The
        // automatic scheduler keeps its own environment gate and stays off.
        if (action === 'activate-released') {
          const { runReleasedActivation } = await import('./src/affiliate/AmazonContinuousEngine.js');
          const result = await runReleasedActivation({
            approvalId: String(urlObj.searchParams.get('approval') || ''),
            // Optional whitelisted selector for a later release document, e.g.
            // release=115a reads amazon_owner_release_115a.json. The approval id
            // must match that document, so this selector grants nothing extra.
            releaseName: String(urlObj.searchParams.get('release') || ''),
            queuePath,
            statusPath,
            dryRun: urlObj.searchParams.get('dry_run') === 'true'
          });
          if (result.activated > 0) {
            try { AffiliateOfferResolver.refreshDefaultAmazonRegistry(); } catch (error) { console.error('[amazon-continuous] registry refresh failed:', error.message); }
          }
          res.writeHead(200, noStore);
          res.end(JSON.stringify({ action, ...result }, null, 2));
          return;
        }
        let queue = loadAmazonQueue(queuePath);
        if (action === 'pause') pauseAmazonQueue(queue, 'operator');
        if (action === 'resume') resumeAmazonQueue(queue);
        if (action === 'kill-on') setAmazonQueueKillSwitch(queue, true, 'operator_kill_switch');
        if (action === 'kill-off') setAmazonQueueKillSwitch(queue, false);
        saveAmazonQueue(queuePath, queue);
        res.writeHead(200, noStore);
        res.end(JSON.stringify({ action, paused: queue.control.paused, killed: queue.control.killed }, null, 2));
        return;
      } catch (error) {
        res.writeHead(500, noStore);
        res.end(JSON.stringify({ error: 'Actie mislukt.', message: String(error.message || error) }));
        return;
      }
    }

    let statusDoc = null;
    try {
      if (fs.existsSync(statusPath)) statusDoc = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    } catch {
      statusDoc = null;
    }
    if (!statusDoc) {
      const { loadAmazonQueue, buildAmazonQueueStatus } = await import('./src/affiliate/AmazonContinuousQueue.js');
      statusDoc = buildAmazonQueueStatus(loadAmazonQueue(queuePath));
    }
    let overlayTotal = 0;
    try {
      const overlayPath = getAmazonActiveOverlayPath();
      if (fs.existsSync(overlayPath)) {
        const overlay = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
        overlayTotal = Array.isArray(overlay.offers) ? overlay.offers.length : 0;
      }
    } catch {
      overlayTotal = 0;
    }
    // Phase 114 — daily growth view, measured from the persistent queue and the
    // merged ACTIVE set (committed registry + runtime overlay).
    let growth = null;
    try {
      const { buildAmazonGrowthReport } = await import('./src/affiliate/AmazonGrowthReport.js');
      growth = buildAmazonGrowthReport();
    } catch (error) {
      growth = { error: String(error.message || error) };
    }
    // Phase 119 — compact affiliate overview with clicks, placements, organic
    // GSC opportunities and explicit click-vs-sale separation.
    let affiliateOverview = null;
    try {
      affiliateOverview = await getAffiliateOverview();
    } catch (error) {
      affiliateOverview = { error: String(error.message || error) };
    }
    // Wave 10V — read-only queue inspection for the authenticated operator.
    // Activated only with an explicit ?queue_status= filter; returns the stored
    // queue items for that status (optionally comma-separated), bounded by
    // ?queue_limit= (default 50, max 200). No mutation and no state change.
    let queueItems = null;
    const queueStatusParam = String(urlObj.searchParams.get('queue_status') || '').trim();
    if (queueStatusParam) {
      try {
        const { loadAmazonQueue, AMAZON_QUEUE_STATUSES } = await import('./src/affiliate/AmazonContinuousQueue.js');
        const allowed = new Set(Object.values(AMAZON_QUEUE_STATUSES));
        const wanted = new Set(queueStatusParam.split(',').map(s => s.trim().toUpperCase()).filter(s => allowed.has(s)));
        const rawLimit = Number(urlObj.searchParams.get('queue_limit') || 50);
        const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.trunc(rawLimit))) : 50;
        const rawOffset = Number(urlObj.searchParams.get('queue_offset') || 0);
        const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.trunc(rawOffset) : 0;
        const queue = loadAmazonQueue(queuePath);
        const all = Object.values(queue.items || {});
        const matched = all.filter(item => wanted.has(String(item?.status || '').toUpperCase()));
        const items = matched.slice(offset, offset + limit).map(item => {
          const payload = item.source_payload || {};
          return {
            key: item.key,
            part_number: item.part_number,
            asin: item.asin,
            marketplace: item.marketplace,
            status: item.status,
            sources: item.sources || [],
            attempts: item.attempts ?? null,
            max_attempts: item.max_attempts ?? null,
            last_reasons: item.last_reasons || [],
            last_error: item.last_error || null,
            last_evaluated_at: item.last_evaluated_at || null,
            next_attempt_at: item.next_attempt_at || null,
            awaiting_new_evidence: item.awaiting_new_evidence === true,
            parked: item.parked === true,
            priority: item.priority ?? 0,
            first_seen_at: item.first_seen_at || null,
            updated_at: item.updated_at || null,
            candidate: {
              product_title: payload.product_title || payload.title || '',
              brand: payload.brand || '',
              description: String(payload.description || '').slice(0, 1000),
              bullets: Array.isArray(payload.bullets) ? payload.bullets.slice(0, 10) : payload.bullets || null,
              checked_at: payload.checked_at || payload.listing_observed_at || null,
              listing_observed_at: payload.listing_observed_at || null,
              source: payload.source || null,
              archive_path: payload.archive_path || null,
              delivery_status: payload.delivery_status || null,
              ships_to_nl: payload.ships_to_nl ?? null,
              ships_to_de: payload.ships_to_de ?? null
            }
          };
        });
        queueItems = {
          read_only: true,
          filter: [...wanted],
          matched: matched.length,
          offset,
          returned: items.length,
          limit,
          items
        };
      } catch (error) {
        queueItems = { read_only: true, error: String(error.message || error), items: [] };
      }
    }
    res.writeHead(200, noStore);
    res.end(JSON.stringify({ ...statusDoc, runtime_activated_offers: overlayTotal, growth, affiliate_overview: affiliateOverview, ...(queueItems ? { queue_items: queueItems } : {}) }, null, 2));
    return;
  }

  // 9e. Protected Admin Revenue CSV Import UI & API (Wave 9B)
  // Fail-closed behind INTERNAL_DASHBOARD_KEY / ADMIN_AUDIT_KEY / ADMIN_KEY.
  if (
    normalizedInternalPath === '/admin/revenue-import' ||
    normalizedInternalPath === '/api/admin/revenue-import/status' ||
    normalizedInternalPath === '/api/admin/revenue-import/preview' ||
    normalizedInternalPath === '/api/admin/revenue-import/commit'
  ) {
    const expectedKey = process.env.INTERNAL_DASHBOARD_KEY || process.env.ADMIN_AUDIT_KEY || process.env.ADMIN_KEY || '';
    const authHeader = req.headers['authorization'] || '';
    const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerKey = req.headers['x-admin-key'] || req.headers['x-dashboard-key'] || null;
    const queryKey = normalizedInternalPath === '/admin/revenue-import' ? urlObj.searchParams.get('key') : null;
    const providedKey = headerKey || bearerKey || queryKey || '';
    const isApiRoute = normalizedInternalPath.startsWith('/api/');
    const noStoreHeaders = {
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    };

    if (!expectedKey) {
      res.writeHead(503, {
        ...noStoreHeaders,
        'Content-Type': isApiRoute ? 'application/json; charset=UTF-8' : 'text/html; charset=UTF-8'
      });
      res.end(isApiRoute
        ? JSON.stringify({ error: 'Beheerderstoegang tot omzetimport is niet geconfigureerd op deze server.' })
        : renderAdminRevenueImportAuthGateHtml({ statusCode: 503, message: 'Beheerderstoegang tot omzetimport is momenteel niet geconfigureerd op deze server (ADMIN_AUDIT_KEY ontbreekt).' }));
      return;
    }

    if (!providedKey || !timingSafeEqual(providedKey, expectedKey)) {
      res.writeHead(401, {
        ...noStoreHeaders,
        'Content-Type': isApiRoute ? 'application/json; charset=UTF-8' : 'text/html; charset=UTF-8'
      });
      res.end(isApiRoute
        ? JSON.stringify({ error: 'Geen toegang tot omzetimport. Ongeldige of ontbrekende beheerderssleutel.' })
        : renderAdminRevenueImportAuthGateHtml({ statusCode: 401, message: 'Beheerdersauthenticatie vereist. Voer ADMIN_AUDIT_KEY in om CSV-rapportages te importeren.' }));
      return;
    }

    const ledgerPath = getCommissionLedgerPath();

    if (normalizedInternalPath === '/admin/revenue-import' && req.method === 'GET') {
      const summary = summarizeCommissionLedger({ ledgerPath });
      const html = renderAdminRevenueImportHtml({
        summary,
        initialKey: providedKey,
        storagePersistent: isPersistentStorageConfigured(),
        ledgerPath
      });
      res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'text/html; charset=UTF-8' });
      res.end(html);
      return;
    }

    if (normalizedInternalPath === '/api/admin/revenue-import/status' && req.method === 'GET') {
      const summary = summarizeCommissionLedger({ ledgerPath });
      res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({
        status: 'AUTHORIZED',
        storage_persistent: isPersistentStorageConfigured(),
        ledger_path: ledgerPath,
        summary
      }));
      return;
    }

    if ((normalizedInternalPath === '/api/admin/revenue-import/preview' || normalizedInternalPath === '/api/admin/revenue-import/commit') && req.method === 'POST') {
      const bodyObj = await readJsonBody(req, res, 5 * 1024 * 1024);
      if (!bodyObj) return;
      const csvText = typeof bodyObj.csvText === 'string' ? bodyObj.csvText : '';
      if (!csvText.trim()) {
        res.writeHead(400, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ error: 'CSV-tekst ontbreekt.' }));
        return;
      }
      try {
        if (normalizedInternalPath === '/api/admin/revenue-import/preview') {
          const preview = previewPartnerCommissionCsv({
            provider: bodyObj.provider,
            csvText,
            marketplace: bodyObj.marketplace || null,
            currency: bodyObj.currency || null,
            fxRatesToEur: bodyObj.fxRatesToEur || null,
            replaceOverlappingPeriods: bodyObj.replaceOverlappingPeriods !== false,
            filename: bodyObj.filename || null,
            ledgerPath
          });
          res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
          res.end(JSON.stringify(preview));
          return;
        }
        const commitResult = importPartnerCommissionCsv({
          provider: bodyObj.provider,
          csvText,
          marketplace: bodyObj.marketplace || null,
          currency: bodyObj.currency || null,
          fxRatesToEur: bodyObj.fxRatesToEur || null,
          replaceOverlappingPeriods: bodyObj.replaceOverlappingPeriods !== false,
          filename: bodyObj.filename || null,
          ledgerPath,
          persist: true
        });
        const updatedSummary = summarizeCommissionLedger({ ledgerPath });
        res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ ...commitResult, summary: updatedSummary }));
        return;
      } catch (err) {
        res.writeHead(400, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ error: String(err?.message || err) }));
        return;
      }
    }

    res.writeHead(405, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
    res.end(JSON.stringify({ error: 'Methode niet toegestaan.' }));
    return;
  }

  // 9f. Protected Admin Serial Verification Workqueue (Wave 9F)
  if (
    normalizedInternalPath === '/api/admin/serial-queue' ||
    normalizedInternalPath === '/api/admin/serial-queue/verify'
  ) {
    const expectedKey = process.env.INTERNAL_DASHBOARD_KEY || process.env.ADMIN_AUDIT_KEY || process.env.ADMIN_KEY || '';
    const authHeader = req.headers['authorization'] || '';
    const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerKey = req.headers['x-admin-key'] || req.headers['x-dashboard-key'] || null;
    const providedKey = headerKey || bearerKey || '';
    const noStoreHeaders = {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    };

    if (!expectedKey) {
      res.writeHead(503, noStoreHeaders);
      res.end(JSON.stringify({ error: 'Beheerderstoegang tot serienummer-werkvoorraad is niet geconfigureerd op deze server.' }));
      return;
    }

    if (!providedKey || !timingSafeEqual(providedKey, expectedKey)) {
      res.writeHead(401, noStoreHeaders);
      res.end(JSON.stringify({ error: 'Geen toegang tot serienummer-werkvoorraad.' }));
      return;
    }

    const db = getDatabaseConnection();
    if (normalizedInternalPath === '/api/admin/serial-queue' && req.method === 'GET') {
      const statusFilter = urlObj.searchParams.get('status') || null;
      const limit = Number(urlObj.searchParams.get('limit') || 100);
      const queue = await listSerialVerificationQueue(db, { status: statusFilter, limit });
      res.writeHead(200, noStoreHeaders);
      res.end(JSON.stringify({ ok: true, ...queue }));
      return;
    }

    if (normalizedInternalPath === '/api/admin/serial-queue/verify' && req.method === 'POST') {
      const bodyObj = await readJsonBody(req, res);
      if (bodyObj === null) return;
      const outcome = await verifySerialObservationOfficially({
        db,
        observationId: bodyObj.observationId,
        officialSource: bodyObj.officialSource,
        promotedReference: bodyObj.promotedReference,
        officialModelSlug: bodyObj.officialModelSlug || null,
        verifiedBuildYear: bodyObj.verifiedBuildYear ?? null,
        note: bodyObj.note || null
      });
      res.writeHead(outcome.statusCode || (outcome.ok ? 200 : 400), noStoreHeaders);
      res.end(JSON.stringify(outcome));
      return;
    }

    res.writeHead(405, noStoreHeaders);
    res.end(JSON.stringify({ error: 'Methode niet toegestaan.' }));
    return;
  }

  // 9e. Central administrator login/logout. Credentials are posted over HTTPS
  // to this route only; the session cookie is host-only, HttpOnly, Secure and
  // SameSite=Strict. No administrator key is accepted in the URL.
  if (normalizedInternalPath === ADMIN_LOGIN_PATH || normalizedInternalPath === ADMIN_LOGOUT_PATH) {
    res.__stihlDisableAnalyticsInjection = true;
    const noStoreHeaders = adminNoStoreHeaders('text/html; charset=UTF-8');

    if (!adminAuth.isConfigured()) {
      renderAdminLoginPageResponse(res, {
        statusCode: 503,
        errorMessage: 'Beheerderstoegang is niet geconfigureerd op deze server.',
        configured: false,
        nextPath: normalizeAdminNextPath(urlObj.searchParams.get('next'))
      });
      return;
    }

    if (normalizedInternalPath === ADMIN_LOGIN_PATH) {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const csrf = getOrCreateAdminLoginCsrf(req);
        renderAdminLoginPageResponse(res, {
          statusCode: 200,
          csrfToken: csrf.token,
          setCookie: csrf.setCookie,
          nextPath: normalizeAdminNextPath(urlObj.searchParams.get('next'))
        });
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { ...noStoreHeaders, 'Allow': 'GET, POST' });
        res.end('Methode niet toegestaan.');
        return;
      }
      if (process.env.NODE_ENV === 'production' && canonicalProto !== 'https') {
        renderAdminLoginPageResponse(res, {
          statusCode: 403,
          errorMessage: 'Inloggen is alleen toegestaan via een beveiligde HTTPS-verbinding.',
          nextPath: normalizeAdminNextPath(urlObj.searchParams.get('next'))
        });
        return;
      }
      if (!isSameOriginRequest(req)) {
        renderAdminLoginPageResponse(res, {
          statusCode: 403,
          errorMessage: 'Inloggen vanaf een andere site is niet toegestaan.',
          nextPath: normalizeAdminNextPath(urlObj.searchParams.get('next'))
        });
        return;
      }
      const form = await readFormBody(req, res, 8 * 1024);
      if (form === null) return;
      const nextPath = normalizeAdminNextPath(form.next);
      const cookies = parseCookies(req.headers.cookie);
      const cookieCsrf = cookies[ADMIN_LOGIN_CSRF_COOKIE] || '';
      if (!adminAuth.isValidLoginCsrf(cookieCsrf, String(form.csrf_token || ''))) {
        const freshCsrf = adminAuth.createLoginCsrfToken();
        renderAdminLoginPageResponse(res, {
          statusCode: 403,
          errorMessage: 'Beveiligingscontrole mislukt. Herlaad de pagina en probeer het opnieuw.',
          csrfToken: freshCsrf,
          setCookie: adminAuth.buildLoginCsrfCookie(freshCsrf),
          nextPath
        });
        return;
      }
      const existingSessionToken = cookies[ADMIN_SESSION_COOKIE] || '';
      const result = adminAuth.login({
        password: String(form.password || ''),
        ip: getTrustedClientIp(req),
        existingSessionToken
      });
      if (!result.ok) {
        const extraHeaders = result.status === 429
          ? { 'Retry-After': String(result.retryAfterSeconds || 60) }
          : {};
        renderAdminLoginPageResponse(res, {
          statusCode: result.status,
          errorMessage: result.message,
          csrfToken: cookieCsrf,
          nextPath,
          extraHeaders
        });
        return;
      }
      res.writeHead(303, {
        ...adminNoStoreHeaders('text/html; charset=UTF-8'),
        'Location': nextPath,
        'Set-Cookie': [
          adminAuth.buildSessionCookie(result.sessionToken),
          adminAuth.buildClearLoginCsrfCookie()
        ]
      });
      res.end();
      return;
    }

    // Logout is POST-only and requires the session-bound CSRF token.
    if (req.method !== 'POST') {
      res.writeHead(405, { ...noStoreHeaders, 'Allow': 'POST' });
      res.end('Methode niet toegestaan.');
      return;
    }
    if (process.env.NODE_ENV === 'production' && canonicalProto !== 'https') {
      res.writeHead(403, noStoreHeaders);
      res.end('Uitloggen is alleen toegestaan via een beveiligde HTTPS-verbinding.');
      return;
    }
    if (!isSameOriginRequest(req)) {
      res.writeHead(403, noStoreHeaders);
      res.end('Uitloggen vanaf een andere site is niet toegestaan.');
      return;
    }
    const sessionAuth = adminAuth.authenticateRequest(req);
    const form = await readFormBody(req, res, 8 * 1024);
    if (form === null) return;
    if (sessionAuth) {
      const providedCsrf = String(req.headers['x-csrf-token'] || form.csrf_token || '');
      if (!adminAuth.isValidCsrf(sessionAuth.session, providedCsrf)) {
        res.writeHead(403, noStoreHeaders);
        res.end(renderAdminLoginHtml({
          statusCode: 403,
          errorMessage: 'Uitloggen mislukt door een ongeldige beveiligingscontrole. Herlaad het dashboard en probeer het opnieuw.',
          csrfToken: sessionAuth.csrfToken,
          nextPath: normalizeAdminNextPath(form.next)
        }));
        return;
      }
      adminAuth.logout(req);
    }
    res.writeHead(303, {
      ...adminNoStoreHeaders('text/html; charset=UTF-8'),
      'Location': `${ADMIN_LOGIN_PATH}?next=${encodeURIComponent(normalizeAdminNextPath(form.next))}`,
      'Set-Cookie': adminAuth.buildClearSessionCookie()
    });
    res.end();
    return;
  }

  // 9f. Protected Video Commerce Dashboard (session cookie or existing header/bearer auth; fail-closed, noindex).
  if (
    normalizedInternalPath === VIDEO_COMMERCE_DASHBOARD_PATH ||
    normalizedInternalPath === '/api/admin/video-commerce/data' ||
    normalizedInternalPath === '/api/admin/video-commerce/export.json' ||
    normalizedInternalPath === '/api/admin/video-commerce/videos' ||
    normalizedInternalPath === '/api/admin/video-commerce/description-state'
  ) {
    res.__stihlDisableAnalyticsInjection = true;
    const expectedKey = getConfiguredAdminKey();
    const authHeader = req.headers['authorization'] || '';
    const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const headerKey = req.headers['x-admin-key'] || req.headers['x-dashboard-key'] || null;
    const providedKey = headerKey || bearerKey || '';
    const isApiRoute = normalizedInternalPath.startsWith('/api/');
    const noStoreHeaders = adminNoStoreHeaders(isApiRoute ? 'application/json; charset=UTF-8' : 'text/html; charset=UTF-8');

    if (!expectedKey) {
      if (isApiRoute) {
        res.writeHead(503, noStoreHeaders);
        res.end(JSON.stringify({ error: 'Beheerderstoegang tot video commerce is niet geconfigureerd op deze server.' }));
      } else {
        renderAdminLoginPageResponse(res, {
          statusCode: 503,
          errorMessage: 'Beheerderstoegang tot video commerce is niet geconfigureerd op deze server.',
          configured: false,
          nextPath: VIDEO_COMMERCE_DASHBOARD_PATH
        });
      }
      return;
    }

    const headerAuthenticated = Boolean(providedKey) && timingSafeEqual(providedKey, expectedKey);
    const sessionAuth = adminAuth.authenticateRequest(req);

    if (!headerAuthenticated && !sessionAuth) {
      if (isApiRoute) {
        res.writeHead(401, noStoreHeaders);
        res.end(JSON.stringify({ error: 'Geen toegang tot video commerce. Log in of gebruik een geldige beheerdersheader.' }));
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        const csrf = getOrCreateAdminLoginCsrf(req);
        renderAdminLoginPageResponse(res, {
          statusCode: 200,
          csrfToken: csrf.token,
          setCookie: csrf.setCookie,
          nextPath: VIDEO_COMMERCE_DASHBOARD_PATH
        });
      } else {
        res.writeHead(405, { ...noStoreHeaders, 'Allow': 'GET' });
        res.end(JSON.stringify({ error: 'Methode niet toegestaan.' }));
      }
      return;
    }

    if (req.method === 'POST' && !headerAuthenticated) {
      const providedCsrf = String(req.headers['x-csrf-token'] || '');
      if (!adminAuth.isValidCsrf(sessionAuth.session, providedCsrf)) {
        res.writeHead(403, noStoreHeaders);
        res.end(JSON.stringify({ error: 'Beveiligingscontrole (CSRF) mislukt. Herlaad het dashboard en probeer het opnieuw.' }));
        return;
      }
    }

    const dashboardCsrfToken = sessionAuth ? sessionAuth.csrfToken : '';
    if (normalizedInternalPath === '/api/admin/video-commerce/videos') {
      if (req.method === 'GET') {
        res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ videos: listVideoCommerceEntries() }));
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ error: 'Methode niet toegestaan.' }));
        return;
      }
      const bodyObj = await readJsonBody(req, res);
      if (bodyObj === null) return;
      const validation = validateVideoProfileInput(bodyObj);
      if (!validation.valid) {
        res.writeHead(400, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ ok: false, errors: validation.errors }));
        return;
      }
      const existing = getVideoCommerceEntry(validation.profile.videoKey);
      if (existing && existing.registered) {
        res.writeHead(409, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ ok: false, error: 'Deze video_key bestaat al in de centrale registry.' }));
        return;
      }
      // Confirm the YouTube ID and channel before registering. Can be skipped
      // only by an explicit verify_oembed=false for offline tests.
      if (bodyObj.verify_oembed !== false) {
        let oembed = null;
        try {
          const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${validation.profile.youtubeId}`)}&format=json`;
          const response = await fetch(oembedUrl, { signal: AbortSignal.timeout(8000) });
          if (response.ok) oembed = await response.json();
        } catch {
          oembed = null;
        }
        if (!oembed || !oembed.title) {
          res.writeHead(422, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
          res.end(JSON.stringify({ ok: false, error: 'YouTube-ID niet bevestigd via openbare oEmbed-controle.' }));
          return;
        }
        if (!/stihldecoder/i.test(String(oembed.author_name || ''))) {
          res.writeHead(422, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
          res.end(JSON.stringify({ ok: false, error: 'Video hoort niet bij het bevestigde STIHLDecoder-kanaal.' }));
          return;
        }
        validation.profile.verifiedMetadata = {
          source: `YouTube oEmbed: ${oembed.title} (${oembed.author_name})`,
          verified_on: new Date().toISOString().slice(0, 10)
        };
        if (!validation.profile.customTitle) {
          validation.profile.title = { nl: validation.profile.title.nl || oembed.title, de: validation.profile.title.de || validation.profile.title.nl || oembed.title };
        }
        // Fetch the real publication timestamp automatically (Data API when a
        // key is configured, otherwise the official channel Atom/RSS feed).
        // Missing metadata is stored as MISSING; no timestamp is invented.
        const publication = await fetchYouTubePublicationMetadata(validation.profile.youtubeId, {
          fetchImpl: fetch,
          apiKey: process.env.YOUTUBE_API_KEY || ''
        });
        const publicationRecord = buildPublicationMetadataRecord(publication);
        validation.profile.publicationMetadata = publicationRecord;
        validation.profile.uploadDate = publicationRecord.published_at;
        if (publicationRecord.status === 'VALID') {
          validation.profile.verifiedMetadata = {
            ...validation.profile.verifiedMetadata,
            publication_source: publicationRecord.source,
            publication_verified_at: publicationRecord.verified_at
          };
        }
      }
      const registered = registerCustomVideoProfile(validation.profile);
      const registrationWarnings = [];
      if (registered?.upload_date_status === 'MISSING') registrationWarnings.push('VIDEO_PUBLICATION_DATE_MISSING');
      else if (registered?.upload_date_status === 'INVALID') registrationWarnings.push('VIDEO_PUBLICATION_DATE_INVALID');
      else if (registered?.video_object_valid === false) registrationWarnings.push('VIDEO_OBJECT_METADATA_INVALID');
      res.writeHead(201, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ ok: true, video: registered, warnings: registrationWarnings }));
      return;
    }

    if (normalizedInternalPath === '/api/admin/video-commerce/description-state') {
      if (req.method !== 'POST') {
        res.writeHead(405, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ error: 'Methode niet toegestaan.' }));
        return;
      }
      const bodyObj = await readJsonBody(req, res);
      if (bodyObj === null) return;
      const videoKey = String(bodyObj.video_key || '').trim();
      const locale = String(bodyObj.locale || '').trim().toLowerCase();
      const kind = bodyObj.kind === 'exported' ? 'exported' : 'published';
      if (!videoKey || !['nl', 'de', 'combined'].includes(locale)) {
        res.writeHead(400, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ ok: false, error: 'video_key en locale (nl, de, combined) zijn verplicht.' }));
        return;
      }
      const resolved = resolveVideoProducts({ videoKey });
      if (!resolved) {
        res.writeHead(404, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
        res.end(JSON.stringify({ ok: false, error: 'Video niet gevonden in de centrale registry.' }));
        return;
      }
      const description = generateYouTubeDescriptions(resolved, { locale });
      const state = recordDescriptionState({
        videoKey,
        locale,
        hash: description.description_hash,
        kind,
        note: bodyObj.note ? String(bodyObj.note).slice(0, 200) : null
      }, { filePath: getVideoDescriptionStatePath() });
      res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ ok: true, video_key: videoKey, locale, kind, hash: description.description_hash, state: state.videos?.[videoKey]?.[locale] || null }));
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ error: 'Methode niet toegestaan.' }));
      return;
    }
    const dashboard = await buildVideoCommerceDashboard();
    if (normalizedInternalPath === VIDEO_COMMERCE_DASHBOARD_PATH) {
      res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'text/html; charset=UTF-8' });
      res.end(renderVideoCommerceDashboardHtml(dashboard, { csrfToken: dashboardCsrfToken }));
      return;
    }
    if (normalizedInternalPath === '/api/admin/video-commerce/export.json' && String(urlObj.searchParams.get('format') || 'json').toLowerCase() === 'csv') {
      res.writeHead(200, {
        ...noStoreHeaders,
        'Content-Type': 'text/csv; charset=UTF-8',
        'Content-Disposition': 'attachment; filename="video-commerce.csv"'
      });
      res.end(buildVideoCommerceCsv(dashboard));
      return;
    }
    res.writeHead(200, { ...noStoreHeaders, 'Content-Type': 'application/json; charset=UTF-8' });
    res.end(JSON.stringify({
      generated_at: dashboard.generatedAt,
      summary: dashboard.summary,
      totals: dashboard.totals,
      videos: dashboard.videos.map((video) => ({
        video_key: video.video_key,
        youtube_id: video.youtube_id,
        registered: video.video?.registered === true,
        video: video.video,
        products: video.products,
        missing_offers: video.missing_offers,
        descriptions: video.descriptions,
        monitor: video.monitor,
        analytics: video.analytics
      })),
      snapshot: dashboard.snapshot
    }, null, 2));
    return;
  }

  // 10. 301 Permanent Redirect for Legacy Routes (/modellen/* -> /:category/:slug/)
  if (pathname.startsWith('/modellen')) {
    const parts = pathname.split('/').filter(Boolean);
    let targetSlug = parts[parts.length - 1] || '';
    let targetModel = null;

    if (targetSlug && database.models) {
      const cleanSlug = targetSlug.toLowerCase().replace(/^stihl-/, '');
      targetModel = database.models.find(m => {
        const mSlug = (m.slug || m.id).toLowerCase();
        return mSlug === targetSlug.toLowerCase() || mSlug.replace(/^stihl-/, '') === cleanSlug;
      });
    }

    if (targetModel) {
      const safePath = getSafeModelPath(targetModel);
      if (!safePath) {
        renderNotFound(res);
        return;
      }
      res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}${safePath}` });
      res.end();
      return;
    }

    res.writeHead(301, { 'Location': PRIMARY_ORIGIN });
    res.end();
    return;
  }

  // 11. Guides SSR Route (/gidsen/:slug/)
  if (pathname.startsWith('/gidsen/')) {
    const guideSlug = pathname.replace('/gidsen/', '').replace(/\/$/, '');
    const guideConfig = getGuideRouteConfig(guideSlug);
    if (guideConfig.status === 'REDIRECT') {
      res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}${guideConfig.destination}` });
      res.end();
      return;
    }
    if (guideConfig.status === 'PUBLISHED') {
      const guides = database.guides || [];
      const guide = guides.find(g => g.slug === guideSlug);
      if (guide) {
        const html = renderGuidePageHtml(guide, database, PRIMARY_ORIGIN, {
          modelSlug: urlObj.searchParams.get('model') || urlObj.searchParams.get('modell') || '',
          variant: urlObj.searchParams.get('variant') || urlObj.searchParams.get('variante') || '',
          symptom: urlObj.searchParams.get('symptom') || ''
        });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
        res.end(html);
        return;
      }
    }
    renderNotFound(res);
    return;
  }

  // 11b. Phase 136: Mijn Machinegarage alias → canonical Dutch Machine Passport hub.
  // One indexable hub only; /mijn-machines/ redirects permanently and keeps all
  // existing queries/hash routing on the canonical hub.
  if (pathname === '/mijn-machines' || pathname === '/mijn-machines/') {
    const querySuffix = urlObj.search || '';
    res.writeHead(301, { Location: `${PRIMARY_ORIGIN}/stihl-paspoort/${querySuffix}` });
    res.end();
    return;
  }

  // 12. Intent Landing Pages
  const cleanPath = pathname.replace(/^\//, '').replace(/\/$/, '');
  if (INTENT_ROUTE_CONFIG[cleanPath]) {
    const intentConfig = getIntentRouteConfig(cleanPath);
    if (intentConfig.status === 'REDIRECT') {
      res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}${intentConfig.destination}` });
      res.end();
      return;
    }
    if (intentConfig.status === 'PUBLISHED') {
      const intentPages = database.intent_pages || [];
      const matchedIntent = intentPages.find(ip => ip.slug === cleanPath);
      if (matchedIntent) {
        if (cleanPath === 'stihl-paspoort' || cleanPath === 'mijn-machines') {
          const nlPassportGeo = extractCoarseVisitorCountry(req);
          logStihlEvent(EVENT_TYPES.PASSPORT_VIEW, {
            page_path: `/${cleanPath}/`,
            site_language: 'nl-NL',
            locale: 'nl-NL',
            market: 'NL',
            visitor_country: nlPassportGeo.country,
            visitor_country_source: nlPassportGeo.source
          }, req.headers['user-agent']);
        }
        const html = renderIntentPageHtml(matchedIntent, database, PRIMARY_ORIGIN);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
        res.end(html);
        return;
      }
      renderNotFound(res);
      return;
    }
    if (intentConfig.status === 'HOLD') {
      renderNotFound(res);
      return;
    }
  }

  // 13. Part Number Routes Hub (/onderdeelnummer/ & /onderdeelnummer/stihl-:series/ & /onderdeelnummer/:partNo/)
  if (cleanPath === 'onderdeelnummer') {
    const html = renderPartNumberHubHtml(database, PRIMARY_ORIGIN);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
    res.end(html);
    return;
  }

  if (pathname.startsWith('/onderdeelnummer/')) {
    const rawTarget = cleanPath.replace('onderdeelnummer/', '');
    const cleanDigits = rawTarget.replace(/[^0-9]/g, '');

    // Check if it's an 11-digit part number or formatted part lookup
    if (cleanDigits.length === 11) {
      const partHtml = renderPartDetailPageHtml(cleanDigits, database, PRIMARY_ORIGIN);
      const isIndexable = isPartIndexable(cleanDigits);
      const indexEntry = isIndexable ? getIndexablePartEntry(cleanDigits) : null;
      const nlPartGeo = extractCoarseVisitorCountry(req);
      logStihlEvent(EVENT_TYPES.PART_SEARCH, { part_number: cleanDigits }, req.headers['user-agent']);
      logStihlEvent(EVENT_TYPES.PART_PAGE_VIEW, {
        part_number: cleanDigits,
        page_path: pathname,
        site_language: 'nl-NL',
        locale: 'nl-NL',
        market: 'NL',
        visitor_country: nlPartGeo.country,
        visitor_country_source: nlPartGeo.source,
        seo_tier: indexEntry?.seo_tier || (isIndexable ? 'SEO_TIER_A' : 'SEO_TIER_C'),
        commercial_tier: indexEntry?.commercial_tier || 'COMMERCIAL_UNKNOWN',
        wave_identifier: indexEntry?.wave_identifier || (isIndexable ? 'indexed' : 'noindex')
      }, req.headers['user-agent']);
      const headers = { 'Content-Type': 'text/html; charset=UTF-8' };
      if (!isIndexable) {
        headers['X-Robots-Tag'] = 'noindex, follow';
      }
      res.writeHead(200, headers);
      res.end(partHtml);
      return;
    }

    const seriesCode = rawTarget.replace(/^stihl-/, '');
    const hasSeries = Boolean(
      (database.part_family_prefixes && database.part_family_prefixes[seriesCode]) ||
      (database.models || []).some((model) => model.series_code === seriesCode) ||
      hasVerifiedIndexSeries(seriesCode)
    );
    if (!hasSeries) {
      // Check if it resolves to a canonical part number directly
      const partResolved = PartCatalogResolver.resolvePartNumber(rawTarget, database);
      if (partResolved && partResolved.part_number) {
        const partHtml = renderPartDetailPageHtml(partResolved.part_number, database, PRIMARY_ORIGIN);
        const isIndexable = isPartIndexable(partResolved.part_number);
        const headers = { 'Content-Type': 'text/html; charset=UTF-8' };
        if (!isIndexable) {
          headers['X-Robots-Tag'] = 'noindex, follow';
        }
        res.writeHead(200, headers);
        res.end(partHtml);
        return;
      }
      renderNotFound(res);
      return;
    }
    const html = renderPartNumberSeriesHtml(seriesCode, database, PRIMARY_ORIGIN);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
    res.end(html);
    return;
  }

  // 14. Scoped Clean Category Model Routes
  const pathParts = pathname.split('/').filter(Boolean);
  if (pathParts.length === 2 && KNOWN_CATEGORIES.includes(pathParts[0].toLowerCase())) {
    const catSlug = pathParts[0].toLowerCase();
    const modelSlug = pathParts[1].toLowerCase();
    const targetModel = findModelBySlug(modelSlug, database);

    if (targetModel) {
      const canonicalCategory = getSafeCategorySlug(targetModel);
      if (!canonicalCategory) {
        renderNotFound(res);
        return;
      }
      if (canonicalCategory !== catSlug) {
        res.writeHead(301, { 'Location': `${PRIMARY_ORIGIN}/${canonicalCategory}/${modelSlug}/` });
        res.end();
        return;
      }
      const html = renderModelPageHtml(targetModel, database, PRIMARY_ORIGIN);
      const nlModelGeo = extractCoarseVisitorCountry(req);
      logStihlEvent(EVENT_TYPES.MODEL_IDENTIFIED, { model: targetModel.model_name }, req.headers['user-agent']);
      logStihlEvent(EVENT_TYPES.MODEL_PAGE_VIEW, {
        model: targetModel.model_name,
        model_slug: modelSlug,
        page_path: pathname,
        site_language: 'nl-NL',
        locale: 'nl-NL',
        market: 'NL',
        visitor_country: nlModelGeo.country,
        visitor_country_source: nlModelGeo.source
      }, req.headers['user-agent']);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
      res.end(html);
      return;
    }
  }

  // 15. Valuation Preview Routes (/waarde/:slug/)
  if (pathParts.length === 2 && pathParts[0].toLowerCase() === 'waarde') {
    const modelSlug = pathParts[1].toLowerCase();
    const targetModel = findModelBySlug(modelSlug, database);

    if (!targetModel) {
      renderNotFound(res);
      return;
    }

    logStihlEvent(EVENT_TYPES.VALUATION_STARTED, { model: modelSlug }, req.headers['user-agent']);
    const valuationState = getValuationPublicationState(targetModel);
    const modelPath = getSafeModelPath(targetModel);

    const valuationHtml = `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${valuationState.titleLabel} | STIHLDecoder</title>
  <meta name="description" content="${valuationState.metaDescription}">
  <link rel="canonical" href="${PRIMARY_ORIGIN}/waarde/${modelSlug}/">
  <meta name="robots" content="${valuationState.robotsContent}">
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto px-4 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="text-xl font-bold text-white flex items-center gap-2">
        <span class="w-8 h-8 rounded bg-orange-600 flex items-center justify-center font-black">S</span>
        STIHL Decoder
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Zoeken</a>
    </div>
  </header>
  <main id="main-content" class="max-w-4xl mx-auto px-4 py-8 flex-1 w-full space-y-6">
    <article class="bg-gray-900 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
      <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">Waardestatus</span>
      <h1 class="text-3xl font-extrabold text-white">${valuationState.titleLabel}</h1>
      <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
        <span class="text-xs text-gray-400 block font-medium">Publicatiestatus:</span>
        <span class="text-xl font-black text-orange-400">Nog onvoldoende modelspecifieke marktdata</span>
        <p class="text-xs text-gray-400 pt-2 border-t border-gray-800">
          Deze pagina blijft op <strong>${valuationState.robotsContent}</strong> totdat modelspecifieke marktwaarnemingen beschikbaar zijn. Gebruik het serienummer- en bronstatusrapport voor machine-identificatie, niet voor een prijsclaim.
        </p>
        ${modelPath ? `<p class="text-xs text-gray-400">Bekijk eerst de <a href="${modelPath}" class="text-orange-400 underline">modelgids van STIHL ${targetModel.model_name}</a> voor bronstatus en technische context.</p>` : ''}
      </div>
    </article>
  </main>
</body>
</html>`;

    res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
    res.end(valuationHtml);
    return;
  }

  // 16. Serve static files
  let filePath = resolveStaticFilePath(pathname);
  if (!filePath) {
    renderNotFound(res);
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.stat(filePath, (statErr, stats) => {
    if (statErr) {
      if (statErr.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=UTF-8' });
        res.end('<h1>404 Niet Gevonden</h1><p>De gevraagde pagina bestaat niet op STIHLDecoder.nl.</p>');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(`Server Fout: ${statErr.code}`);
      }
      return;
    }

    const etag = `W/"${stats.size}-${Math.floor(stats.mtimeMs)}"`;
    const isVersionedAsset = urlObj.searchParams.has('v');
    const isVendorAsset = pathname.startsWith('/vendor/');
    let cacheControl = 'public, max-age=0, must-revalidate';
    const isArchivePreviewAsset = pathname.startsWith('/archive-preview/');
    if (isArchivePreviewAsset) {
      cacheControl = 'private, no-store, max-age=0';
    } else if (isVendorAsset || (isVersionedAsset && (ext === '.css' || ext === '.js' || ext === '.mjs'))) {
      // Content-hashed URLs and pinned vendor bundles never change in place.
      cacheControl = 'public, max-age=31536000, immutable';
    } else if (ext === '.css' || ext === '.js' || ext === '.mjs') {
      cacheControl = 'public, max-age=86400, stale-while-revalidate=604800';
    } else if (ext === '.png' || ext === '.ico' || ext === '.svg' || ext === '.webp' || ext === '.jpg' || ext === '.jpeg' || ext === '.woff2' || ext === '.webmanifest') {
      cacheControl = 'public, max-age=2592000, stale-while-revalidate=604800';
    }

    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, {
        'ETag': etag,
        'Cache-Control': cacheControl
      });
      res.end();
      return;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        if (err.code === 'ENOENT') {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=UTF-8' });
          res.end('<h1>404 Niet Gevonden</h1><p>De gevraagde pagina bestaat niet op STIHLDecoder.nl.</p>');
        } else {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end(`Server Fout: ${err.code}`);
        }
      } else {
        const headers = {
          'Content-Type': contentType,
          'Cache-Control': cacheControl,
          'ETag': etag
        };
        if (pathname.startsWith('/archive-preview/')) headers['X-Robots-Tag'] = 'noindex, nofollow';
        res.writeHead(200, headers);
        res.end(content);
      }
    });
  });
  } catch (err) {
    console.error('Unhandled request error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ status: 'error', message: 'Interne serverfout.' }));
    } else {
      res.end();
    }
  }
});


function renderPartNumberHubHtml(database, baseUrl) {
  const verifiedSeries = getVerifiedPartsBySeries();
  const seriesCodes = [...new Set([...getCanonicalPartSeriesCodes(database), ...verifiedSeries.keys()])].sort();
  const seriesCardHtml = seriesCodes.map((code) => {
    const models = (database.models || []).filter((m) => m.series_code === code);
    const verifiedPartCount = (verifiedSeries.get(code) || []).length;
    const modelPreview = models.slice(0, 3).map((m) => m.model_name).join(', ') + (models.length > 3 ? '...' : '');
    const preview = modelPreview || (verifiedPartCount > 0
      ? `${verifiedPartCount} geverifieerde onderdelen met actieve aanbieding`
      : 'STIHL Machines');
    return `
      <a href="/onderdeelnummer/stihl-${code}/" class="bg-gray-950 p-3 rounded-xl border border-gray-800 hover:border-orange-500 block">
        <span class="font-mono font-bold text-orange-400">Serie ${code}</span>
        <span class="text-gray-400 block text-2xs truncate">${preview}</span>
        ${verifiedPartCount > 0 ? `<span class="text-2xs text-emerald-400 block">${verifiedPartCount} geverifieerde onderdelen</span>` : ''}
      </a>
    `;
  });
  const initialSeriesCards = seriesCardHtml.slice(0, 18).join('');
  const remainingSeriesCards = seriesCardHtml.slice(18).join('');
  const indexableParts = getAllIndexablePartsList();
  const partCardHtml = indexableParts.map(p => `
            <a href="/onderdeelnummer/${p.part_number}/" class="bg-gray-900/60 p-2.5 rounded-lg border border-gray-800/80 hover:border-orange-500/50 transition flex justify-between items-center group">
              <div>
                <span class="font-mono font-bold text-orange-400 block group-hover:underline">${p.part_number_display}</span>
                <span class="text-gray-400 text-3xs">${p.clean_name || 'Vervangingsonderdeel'}</span>
              </div>
              <span class="text-gray-500 group-hover:text-orange-400 text-xs">→</span>
            </a>
          `);
  const initialPartCards = partCardHtml.slice(0, 24).join('');
  const remainingPartCards = partCardHtml.slice(24).join('');

  // Curated popular & high-intent priority models with parts catalog support
  const popularSlugs = ['ms-210', 'ms-261', 'ms-440', 'br-600', 'bg-86', 'ms-200', 'ms-170', 'fs-55'];
  const popularModelLinks = popularSlugs.map((slug) => {
    const model = (database.models || []).find((m) => m.data_status !== 'EVIDENCE_STORE_LINKED' && ((m.slug || m.id).toLowerCase() === slug || m.slug === slug));
    if (!model) return '';
    const partsPath = getSafeModelPartsPath(model);
    if (!partsPath || !PartCatalogResolver.hasPartsForModel(model, database)) return '';
    return `
      <a href="${partsPath}" class="bg-gray-950 p-3 rounded-xl border border-gray-800 hover:border-orange-500 block text-xs">
        <span class="font-bold text-white block">STIHL ${model.model_name}</span>
        <span class="text-orange-400 text-2xs block">Bekijk onderdelen &amp; tekeningposities →</span>
      </a>
    `;
  }).filter(Boolean).join('');

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: 'Onderdeelnummers', url: '/onderdeelnummer/' }
  ];
  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        'itemListElement': [
          {
            '@type': 'ListItem',
            'position': 1,
            'name': 'Home',
            'item': `${baseUrl}/`
          },
          {
            '@type': 'ListItem',
            'position': 2,
            'name': 'Onderdeelnummers',
            'item': `${baseUrl}/onderdeelnummer/`
          }
        ]
      },
      {
        '@type': 'WebPage',
        'name': 'STIHL Onderdeelnummer Opzoeken & Onderdelen Gids',
        'description': 'Zoek alle 18.480 STIHL onderdeelnummers (Teilenummer) en 4-cijferige serie prefixes op. Verifieer direct bij welke STIHL modellen een onderdeel past.',
        'url': `${baseUrl}/onderdeelnummer/`,
        'inLanguage': 'nl-NL'
      }
    ]
  };

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>STIHL Onderdeelnummer Opzoeken & Onderdelen Gids | STIHLDecoder</title>
  <meta name="description" content="Zoek alle 18.480 STIHL onderdeelnummers (Teilenummer) en 4-cijferige serie prefixes op. Verifieer direct bij welke STIHL modellen een onderdeel past.">
  <link rel="canonical" href="${baseUrl}/onderdeelnummer/">
  <meta name="robots" content="index, follow">
  <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
  </script>
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
      <a href="/" class="text-xl font-bold text-white flex items-center gap-2">
        <span class="w-8 h-8 rounded bg-orange-600 flex items-center justify-center font-black">S</span>
        STIHL Decoder
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Zoeken</a>
    </div>
  </header>
  <main id="main-content" class="max-w-4xl mx-auto px-4 py-8 flex-1 w-full space-y-6">
    ${breadcrumbsHtml}
    <article class="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-6">
      <div class="space-y-2">
        <h1 class="text-3xl font-extrabold text-white">STIHL Onderdeelnummer Opzoeken & Onderdelengids</h1>
        <p class="text-xs text-gray-300">
          STIHL onderdeelnummers (11 cijfers) beginnen met een 4-cijferige serie-prefix die de machinetechnische familie aanduidt. Deze pagina is de ingang van de STIHL onderdelen catalogus: doorzoek de onderdelenlijst per serie, of gebruik de centrale onderdelenzoeker om een STIHL onderdeelnummer op te zoeken en te zien bij welke modellen het past. Een onderdeelnummer is iets anders dan het serienummer van de machine; controleer dat serienummer via de decoder op de homepage.
        </p>
        <div class="mt-3 p-4 rounded-xl bg-gradient-to-r from-orange-950/40 to-gray-900 border border-orange-500/30 space-y-3 text-xs">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span class="text-white font-bold block">🔍 Direct zoeken in alle 18.480 canonieke STIHL onderdelen</span>
              <span class="text-gray-400 text-2xs block">Zoek op 11-cijferig onderdeelnummer (bijv. 0000 400 7000), trefwoord of component.</span>
            </div>
            <a href="/onderdelen/" class="px-3.5 py-2 bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200 font-bold rounded-xl transition text-center shrink-0">
              Uitgebreid zoeken →
            </a>
          </div>
          <form action="/onderdelen/" method="get" role="search" class="flex flex-col sm:flex-row gap-2">
            <input type="search" name="q" placeholder="Voer STIHL onderdeelnummer of onderdeelnaam in (bijv. bougie, 1123 120 0605)..." class="flex-1 px-3.5 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/70" autocomplete="off">
            <button type="submit" class="px-5 py-2.5 bg-orange-600 hover:bg-orange-500 text-white font-bold rounded-xl transition shrink-0">Onderdeel opzoeken →</button>
          </form>
        </div>
      </div>

      <div class="space-y-3">
        <h2 class="text-lg font-bold text-white flex items-center gap-2">
          <span>Onderdelenseries & Prefixes</span>
          <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded">${seriesCodes.length} series</span>
        </h2>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
          ${initialSeriesCards}
        </div>
        ${remainingSeriesCards ? `
        <details class="bg-gray-900/40 border border-gray-800 rounded-xl px-3">
          <summary class="cursor-pointer py-2.5 min-h-[44px] text-xs font-semibold text-orange-300 hover:text-orange-200">
            Toon alle ${seriesCardHtml.length} series <span class="font-mono text-2xs text-gray-400">(+${seriesCardHtml.length - 18} meer)</span>
          </summary>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pb-3">
            ${remainingSeriesCards}
          </div>
        </details>
        ` : ''}
      </div>

      ${popularModelLinks ? `
      <div class="space-y-3 pt-4 border-t border-gray-800">
        <h2 class="text-lg font-bold text-white">Populaire STIHL Modellen & Onderdelen</h2>
        <p class="text-xs text-gray-400">Bekijk onderdelencatalogi met tekeningposities voor veelgebruikte modellen:</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          ${popularModelLinks}
        </div>
      </div>
      ` : ''}

      <div class="space-y-3 pt-4 border-t border-gray-800">
        <h2 class="text-lg font-bold text-white flex items-center gap-2">
          <span>Gedocumenteerde Onderdelen (Canonieke Catalogus)</span>
          <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded">${indexableParts.length} onderdelen</span>
        </h2>
        <p class="text-xs text-gray-400">Bekijk compatibiliteit en montagedetails van geselecteerde canonieke STIHL onderdelen:</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          ${initialPartCards}
        </div>
        ${remainingPartCards ? `
        <details class="bg-gray-900/40 border border-gray-800 rounded-xl px-3">
          <summary class="cursor-pointer py-2.5 min-h-[44px] text-xs font-semibold text-orange-300 hover:text-orange-200">
            Toon alle ${indexableParts.length} gedocumenteerde onderdelen <span class="font-mono text-2xs text-gray-400">(+${indexableParts.length - 24} meer)</span>
          </summary>
          <div class="grid grid-cols-1 sm:grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs pb-3">
            ${remainingPartCards}
          </div>
        </details>
        ` : ''}
      </div>
    </article>
  </main>
</body>
</html>`;
}

function renderPartNumberSeriesHtml(seriesCode, database, baseUrl) {
  const models = (database.models || []).filter((m) => m.series_code === seriesCode);
  const modelsContent = models.length > 0
    ? `<ul class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        ${models.map((m) => {
          const isPublished = m.data_status !== 'EVIDENCE_STORE_LINKED';
          const safePath = isPublished ? getSafeModelPath(m) : null;
          const partsPath = isPublished ? getSafeModelPartsPath(m) : null;
          const hasParts = isPublished && PartCatalogResolver.hasPartsForModel(m, database);
          return `<li class="bg-gray-900/60 p-3 rounded-xl border border-gray-800/80 space-y-1.5">
            <div class="flex justify-between items-start">
              ${safePath ? `<a href="${safePath}" class="font-bold text-orange-400 hover:underline">STIHL ${m.model_name}</a>` : `<span class="font-bold text-white">STIHL ${m.model_name}</span>`}
              <span class="text-gray-400 text-2xs">${m.category_name || m.category || 'STIHL Machine'}</span>
            </div>
            ${hasParts && partsPath ? `
              <div class="pt-1">
                <a href="${partsPath}" class="text-2xs font-semibold text-emerald-400 hover:underline flex items-center gap-1">
                  <span>🔧 Onderdelencatalogus &amp; tekeningposities →</span>
                </a>
              </div>
            ` : ''}
          </li>`;
        }).join('')}
      </ul>`
    : `<p class="text-gray-400 text-xs italic">Voor deze serie is momenteel nog geen betrouwbare modelkoppeling beschikbaar in de database. De geverifieerde onderdeelnummers hieronder zijn wel rechtstreeks te openen via hun eigen onderdelennummer.</p>`;

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: 'Onderdeelnummers', url: '/onderdeelnummer/' },
    { name: `Serie ${seriesCode}`, url: `/onderdeelnummer/stihl-${seriesCode}/` }
  ];
  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        'itemListElement': [
          {
            '@type': 'ListItem',
            'position': 1,
            'name': 'Home',
            'item': `${baseUrl}/`
          },
          {
            '@type': 'ListItem',
            'position': 2,
            'name': 'Onderdeelnummers',
            'item': `${baseUrl}/onderdeelnummer/`
          },
          {
            '@type': 'ListItem',
            'position': 3,
            'name': `Serie ${seriesCode}`,
            'item': `${baseUrl}/onderdeelnummer/stihl-${seriesCode}/`
          }
        ]
      },
      {
        '@type': 'WebPage',
        'name': `STIHL Serie ${seriesCode} Onderdeelnummers & Modellen`,
        'description': `Bekijk welke STIHL kettingzagen of machines gebruik maken van onderdeelnummers behorend tot serie ${seriesCode}.`,
        'url': `${baseUrl}/onderdeelnummer/stihl-${seriesCode}/`,
        'inLanguage': 'nl-NL'
      }
    ]
  };

  const indexableSeriesParts = getAllIndexablePartsList().filter(p => p.part_number.startsWith(seriesCode));
  const listedPartNumbers = new Set(indexableSeriesParts.map(p => p.part_number));
  const extraVerifiedParts = getVerifiedIndexPartsForSeries(seriesCode)
    .filter(p => !listedPartNumbers.has(p.part_number))
    .map(p => ({
      part_number: p.part_number,
      part_number_display: p.part_number_display,
      clean_name: p.part_name,
      category: p.amazon_active && p.ebay_active ? 'Amazon & eBay' : (p.amazon_active ? 'Amazon' : 'eBay')
    }));
  const seriesParts = [...indexableSeriesParts, ...extraVerifiedParts];
  const seriesPartsHtml = seriesParts.length > 0 ? `
      <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 text-xs space-y-3">
        <h3 class="font-bold text-white text-sm">Gedocumenteerde Onderdelen in Serie ${seriesCode}:</h3>
        <p class="text-2xs text-gray-400 leading-relaxed">Onderdelen met een gecontroleerde actieve aanbieding open je rechtstreeks via hun eigen onderdeelnummer. Deze index maakt onderdelen bereikbaar; hij claimt geen modelcompatibiliteit.</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          ${seriesParts.map(p => `
            <div class="bg-gray-900/70 p-3 rounded-lg border border-gray-800 flex justify-between items-center">
              <div>
                <a href="/onderdeelnummer/${p.part_number}/" class="font-bold text-orange-400 hover:underline">STIHL ${p.part_number_display}</a>
                <span class="text-2xs text-gray-400 block">${p.clean_name || 'Vervangingsonderdeel'}</span>
              </div>
              <span class="text-2xs font-mono text-gray-400 bg-gray-950 px-2 py-0.5 rounded border border-gray-800 capitalize">${p.category || 'overige'}</span>
            </div>
          `).join('')}
        </div>
      </div>
  ` : '';

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>STIHL Serie ${seriesCode} Onderdeelnummers & Compatibiliteit | STIHLDecoder</title>
  <meta name="description" content="Bekijk welke STIHL kettingzagen of machines gebruik maken van onderdeelnummers behorend tot serie ${seriesCode}.">
  <link rel="canonical" href="${baseUrl}/onderdeelnummer/stihl-${seriesCode}/">
  <meta name="robots" content="index, follow">
  <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
  </script>
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
      <a href="/" class="text-xl font-bold text-white flex items-center gap-2">
        <span class="w-8 h-8 rounded bg-orange-600 flex items-center justify-center font-black">S</span>
        STIHL Decoder
      </a>
      <a href="/onderdeelnummer/" class="text-xs text-orange-400 font-bold hover:underline">← Alle Onderdeelnummers</a>
    </div>
  </header>
  <main id="main-content" class="max-w-4xl mx-auto px-4 py-8 flex-1 w-full space-y-6">
    ${breadcrumbsHtml}
    <article class="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
      <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">Serie Code: ${seriesCode}</span>
      <h1 class="text-3xl font-extrabold text-white">STIHL Serie ${seriesCode} Onderdeelnummers</h1>
      <p class="text-xs text-gray-300">
        Onderdeelnummers die beginnen met <strong>${seriesCode}</strong> behoren tot de STIHL ${seriesCode} modelfamilie.
      </p>
      <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 text-xs space-y-3">
        <h3 class="font-bold text-white text-sm">Gekoppelde STIHL Modellen:</h3>
        ${modelsContent}
      </div>
      ${seriesPartsHtml}
      <div class="pt-2">
        <a href="/#decoder" class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition">
          Verifieer serienummer via Decoder →
        </a>
      </div>
    </article>
  </main>
</body>
</html>`;
}

const SERVER_BOOT_HTTP_DATE = new Date().toUTCString();
const sitemapResponseCache = new Map();

function getSitemapHttpPayload(routePath) {
  const key = `${routePath}:${PRIMARY_ORIGIN}:${isDeIndexApproved() ? '1' : '0'}:${database?.models?.length || 0}`;
  if (process.env.NODE_ENV !== 'test' && sitemapResponseCache.has(key)) {
    return sitemapResponseCache.get(key);
  }
  const body = routePath === '/sitemap.xml'
    ? generateSitemapIndexXml(PRIMARY_ORIGIN, database)
    : routePath === '/sitemap-nl.xml'
      ? generateNlSitemapXml(PRIMARY_ORIGIN, database)
      : routePath === '/de/sitemap.xml'
        ? generateDeSitemapXml(PRIMARY_ORIGIN, database)
        : generateRobotsTxt(PRIMARY_ORIGIN);
  const byteLength = Buffer.byteLength(body, 'utf8');
  const etag = `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
  const entry = { body, byteLength, etag, lastModified: SERVER_BOOT_HTTP_DATE };
  if (process.env.NODE_ENV !== 'test') {
    sitemapResponseCache.set(key, entry);
  }
  return entry;
}

server.listen(PORT, () => {
  console.log(`🚀 STIHL Decoder Server actief op http://localhost:${PORT}`);
  console.log(`   PRIMARY_HOST=${PRIMARY_HOST}`);
  console.log(`   PRIMARY_ORIGIN=${PRIMARY_ORIGIN}`);
  console.log(`   SITE_URL=${SITE_URL}`);
  console.log(`   DATABASE_PATH=${getDatabasePath()}`);
  console.log(`   NODE_ENV=${process.env.NODE_ENV || 'development'}`);
  setTimeout(() => {
    try { PartCatalogResolver.getSectionsForModel('ms_260', null, null, database); } catch (_) {}
    try {
      ['/sitemap.xml', '/sitemap-nl.xml', '/de/sitemap.xml', '/robots.txt'].forEach(getSitemapHttpPayload);
    } catch (_) {}
  }, 50).unref();
});

if (process.env.NODE_ENV !== 'test') {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      const forceTimer = setTimeout(() => process.exit(0), 10000);
      forceTimer.unref();
      server.close(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      });
    });
  }
}

// Phase 113 — in-process continuous Amazon cycle. Render runs one web service
// with a persistent disk, so the scheduler runs inside that service instead of
// a second paid worker. The engine takes the file lock before any work, which
// makes a second scheduler harmless. It stays off unless the owner enables it.
function startAmazonContinuousScheduler() {
  if (process.env.AMAZON_CONTINUOUS_ENABLED !== 'true') {
    console.log('[amazon-continuous] scheduler disabled (AMAZON_CONTINUOUS_ENABLED is not true)');
    return null;
  }
  const intervalSeconds = Math.max(60, Number(process.env.AMAZON_CONTINUOUS_INTERVAL_SECONDS) || 300);
  const batchSize = Math.min(20, Math.max(1, Number(process.env.AMAZON_CONTINUOUS_BATCH_SIZE) || 5));
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { runAmazonContinuousCycle } = await import('./src/affiliate/AmazonContinuousEngine.js');
      let buyableParts;
      try {
        const snap = collectBuyablePartsSnapshot();
        if (Array.isArray(snap?.buyable_part_numbers)) buyableParts = new Set(snap.buyable_part_numbers);
      } catch {
        buyableParts = undefined;
      }
      const result = await runAmazonContinuousCycle({ refreshSources: false, batchSize, buyableParts });
      if (result.processed) {
        const activatedCount = Array.isArray(result.batch_results)
          ? result.batch_results.filter(r => r.status === 'ACTIVE').length
          : (result.candidate_status === 'ACTIVE' ? 1 : 0);
        console.log(`[amazon-continuous] batch=${result.processed} (activated=${activatedCount}) last=${result.key}: ${result.candidate_status}${result.reasons?.length ? ` (${result.reasons.slice(0, 3).join('; ')})` : ''}`);
        if (activatedCount > 0) {
          try { AffiliateOfferResolver.refreshDefaultAmazonRegistry(); } catch (error) { console.error('[amazon-continuous] registry refresh failed:', error.message); }
        }
      } else {
        console.log(`[amazon-continuous] no candidate: ${result.reason}`);
      }
    } catch (error) {
      console.error('[amazon-continuous] cycle failed:', error.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalSeconds * 1000);
  timer.unref();
  const first = setTimeout(tick, 60 * 1000);
  first.unref();
  console.log(`[amazon-continuous] scheduler enabled: batch=${batchSize} every ${intervalSeconds}s`);
  return timer;
}

startAmazonContinuousScheduler();

// Wave 10E §2 — Render-side dispatch of the daily eBay commercial run.
// GitHub's cron does not start on time in this repository (measured delays of
// many hours on other workflows, no scheduled run at all for the eBay daily),
// so the same tested decision runs here, inside the existing web service. It
// stays off until the owner sets EBAY_DAILY_DISPATCH_ENABLED=true and supplies
// EBAY_DAILY_DISPATCH_TOKEN; a missing token never spends quota.
function startEbayDailyDispatchScheduler() {
  if (process.env.EBAY_DAILY_DISPATCH_ENABLED !== 'true') {
    console.log('[ebay-daily-dispatch] scheduler disabled (EBAY_DAILY_DISPATCH_ENABLED is not true)');
    return null;
  }
  import('./src/affiliate/EbayDailyDispatcher.js')
    .then(({ startEbayDailyDispatchScheduler: start }) => {
      start({
        env: process.env,
        fetchImpl: globalThis.fetch,
        log: message => console.log(message)
      });
    })
    .catch(error => console.error('[ebay-daily-dispatch] scheduler start failed:', error.message));
  return null;
}

startEbayDailyDispatchScheduler();

// Video Commerce daily monitor: runs inside this existing web service, reuses
// the existing affiliate stores (no external API calls) and stores snapshots
// and state on the persistent disk. Off in tests, on by default in production.
if (process.env.NODE_ENV !== 'test') {
  import('./src/video/VideoCommerceMonitorScheduler.js')
    .then(({ startVideoCommerceMonitorScheduler }) => startVideoCommerceMonitorScheduler({ env: process.env }))
    .catch(error => console.error('[video-commerce-monitor] scheduler start failed:', error.message));
}

// Clarity Data Export uses the existing Render persistent disk and token; no
// new paid worker, browser recording access, or affiliate-engine modifications.
if (process.env.NODE_ENV !== 'test' && process.env.CLARITY_API_TOKEN) {
  startClarityDailyScheduler({
    token: process.env.CLARITY_API_TOKEN,
    filePath: path.join(path.dirname(getDatabasePath()), 'analytics', 'clarity-export-v1.json')
  });
}

export { server, renderPartNumberHubHtml, renderPartNumberSeriesHtml };

function findModelBySlug(modelSlug, database) {
  const models = database.models || [];
  return models.find((model) => {
    const slug = (model.slug || model.id.replace(/_/g, '-')).toLowerCase();
    const cleanSlug = slug.replace(/^stihl-/, '');
    return slug === modelSlug || cleanSlug === modelSlug || model.id.toLowerCase() === modelSlug;
  }) || null;
}

function isLocalArchivePreviewEnabled() {
  return process.env.UX3B_LOCAL_ARCHIVE_PREVIEW === '1' && process.env.NODE_ENV !== 'production';
}

function resolveStaticFilePath(pathname) {
  if (pathname === '/') {
    return path.join(__dirname, 'index.html');
  }

  // UX-3B/UX-3C: local-only archive preview assets. Never served unless the explicit
  // local preview flag is enabled outside production; these files are not published artwork.
  if (pathname.startsWith('/archive-preview/')) {
    if (!isLocalArchivePreviewEnabled()) return null;
    const archiveDir = path.resolve(__dirname, 'output', 'ux3b', 'prepared', 'archive');
    const resolved = path.resolve(archiveDir, pathname.slice('/archive-preview/'.length));
    const relativePath = path.relative(archiveDir, resolved);
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) return null;
    return resolved;
  }

  const publicPrefix = PUBLIC_PREFIXES.find((prefix) => pathname.startsWith(prefix));
  if (publicPrefix) {
    const allowedDir = path.resolve(__dirname, publicPrefix.slice(1));
    const resolved = path.resolve(allowedDir, pathname.slice(publicPrefix.length));
    const relativePath = path.relative(allowedDir, resolved);

    // Only serve files that remain inside the requested public directory.
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      return null;
    }

    return resolved;
  }

  if (PUBLIC_EXACT_FILES.has(pathname)) {
    return path.resolve(path.join(__dirname, `.${pathname}`));
  }

  if (PUBLIC_VENDOR_FILE_MAP.has(pathname)) {
    return PUBLIC_VENDOR_FILE_MAP.get(pathname);
  }

  const normalizedPath = pathname.replace(/^\//, '');
  if (!PUBLIC_ROOT_FILES.has(normalizedPath)) {
    return null;
  }

  return path.join(__dirname, normalizedPath);
}

function renderNotFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/html; charset=UTF-8' });
  res.end(`<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>404 - Pagina niet gevonden | STIHLDecoder.nl</title>
  <meta name="robots" content="noindex, follow">
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto px-4 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="text-xl font-bold text-white flex items-center gap-2">
        <span class="w-8 h-8 rounded bg-orange-600 flex items-center justify-center font-black">S</span>
        STIHL Decoder
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Home</a>
    </div>
  </header>
  <main id="main-content" class="max-w-2xl mx-auto px-4 py-16 flex-1 w-full text-center space-y-6">
    <div class="inline-flex p-4 rounded-full bg-orange-500/10 text-orange-400 border border-orange-500/20 text-3xl font-black">
      404
    </div>
    <h1 class="text-3xl font-extrabold text-white">Pagina niet gevonden</h1>
    <p class="text-sm text-gray-400">
      De opgevraagde pagina bestaat niet of is tijdelijk ingetrokken in het kader van kwaliteitsborging.
    </p>
    <div class="pt-4 flex flex-wrap justify-center gap-3 text-xs">
      <a href="/#decoder" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold transition">
        Naar Serienummer Decoder
      </a>
      <a href="/kettingzagen/" class="px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 font-medium transition">
        Bekijk Modellen
      </a>
      <a href="/stihl-paspoort/" class="px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 font-medium transition">
        Mijn STIHL Paspoort
      </a>
    </div>
  </main>
  <footer class="border-t border-gray-800/80 py-6 text-center text-xs text-gray-500">
    STIHLDecoder.nl — Onafhankelijke STIHL machine-identificatie
  </footer>
</body>
</html>`);
}

function adminNoStoreHeaders(contentType = 'text/html; charset=UTF-8') {
  return {
    'Content-Type': contentType,
    'X-Robots-Tag': 'noindex, nofollow',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache'
  };
}

function normalizeAdminNextPath(value) {
  const candidate = String(value || '').trim();
  return ADMIN_ALLOWED_DASHBOARD_PATHS.has(candidate) ? candidate : VIDEO_COMMERCE_DASHBOARD_PATH;
}

function getOrCreateAdminLoginCsrf(req) {
  const cookies = parseCookies(req?.headers?.cookie);
  const existing = cookies[ADMIN_LOGIN_CSRF_COOKIE] || '';
  if (existing && adminAuth.isValidLoginCsrf(existing, existing)) {
    return { token: existing, setCookie: null };
  }
  const token = adminAuth.createLoginCsrfToken();
  return { token, setCookie: adminAuth.buildLoginCsrfCookie(token) };
}

function renderAdminLoginPageResponse(res, {
  statusCode = 200,
  errorMessage = '',
  csrfToken = '',
  setCookie = null,
  nextPath = VIDEO_COMMERCE_DASHBOARD_PATH,
  configured = true,
  extraHeaders = {}
} = {}) {
  const headers = {
    ...adminNoStoreHeaders('text/html; charset=UTF-8'),
    ...extraHeaders
  };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  res.__stihlDisableAnalyticsInjection = true;
  res.writeHead(statusCode, headers);
  res.end(renderAdminLoginHtml({ statusCode, errorMessage, csrfToken, nextPath, configured }));
}

async function readFormBody(req, res, maxBytes = 8 * 1024) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/x-www-form-urlencoded') {
    if (!res.headersSent) {
      res.writeHead(415, adminNoStoreHeaders('text/plain; charset=UTF-8'));
      res.end('Verwacht application/x-www-form-urlencoded.');
    }
    return null;
  }
  return await new Promise((resolve) => {
    let bodyStr = '';
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      bodyStr += chunk;
      if (Buffer.byteLength(bodyStr, 'utf8') > maxBytes) {
        tooLarge = true;
        bodyStr = '';
      }
    });
    req.on('end', () => {
      if (tooLarge) {
        if (!res.headersSent) {
          res.writeHead(413, adminNoStoreHeaders('text/plain; charset=UTF-8'));
          res.end('Formulier is te groot.');
        }
        resolve(null);
        return;
      }
      resolve(Object.fromEntries(new URLSearchParams(bodyStr)));
    });
    req.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(400, adminNoStoreHeaders('text/plain; charset=UTF-8'));
        res.end('Kon formulier niet lezen.');
      }
      resolve(null);
    });
  });
}

async function readJsonBody(req, res, maxBytes = MAX_JSON_BODY_BYTES) {
  let bodyStr = '';
  let bodyTooLarge = false;

  return await new Promise((resolve) => {
    req.on('data', (chunk) => {
      bodyStr += chunk;
      if (bodyStr.length > maxBytes) {
        bodyTooLarge = true;
        req.destroy();
      }
    });

    req.on('close', () => {
      if (bodyTooLarge && !res.headersSent) {
        res.writeHead(413, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ status: 'error', message: 'Request body is te groot.' }));
        resolve(null);
      }
    });

    req.on('end', () => {
      if (bodyTooLarge) {
        resolve(null);
        return;
      }

      try {
        resolve(bodyStr ? JSON.parse(bodyStr) : {});
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ status: 'error', message: 'Ongeldige JSON body.' }));
        resolve(null);
      }
    });

    req.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ status: 'error', message: 'Kon request body niet lezen.' }));
      }
      resolve(null);
    });
  });
}

function timingSafeEqual(actualValue, expectedValue) {
  if (typeof actualValue !== 'string' || typeof expectedValue !== 'string') {
    return false;
  }

  const aHash = crypto.createHash('sha256').update(actualValue).digest();
  const bHash = crypto.createHash('sha256').update(expectedValue).digest();

  return crypto.timingSafeEqual(aHash, bHash);
}
