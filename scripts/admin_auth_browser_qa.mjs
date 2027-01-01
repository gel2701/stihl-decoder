/**
 * Browser QA for the central administrator login and Video Commerce Dashboard.
 *
 * Usage:
 *   ADMIN_AUDIT_KEY=... node scripts/admin_auth_browser_qa.mjs \
 *     --base=https://www.stihldecoder.nl \
 *     --output=output/admin-auth/browser_qa_production.json \
 *     --screenshots=output/admin-auth/production
 *
 * The password is read from the named environment variable and is never
 * written to the report, URL, storage, console output or screenshots.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const match = arg.match(/^--([^=]+)=(.*)$/);
  return match ? [match[1], match[2]] : [arg.replace(/^--/, ''), 'true'];
}));

const base = String(args.base || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const passwordEnv = String(args['password-env'] || 'ADMIN_AUDIT_KEY');
const password = process.env[passwordEnv] || '';
const outputPath = args.output || 'output/admin-auth/browser_qa.json';
const screenshotsDir = args.screenshots || 'output/admin-auth/screenshots';
const expectedVideos = Number.parseInt(args['expected-videos'] || '6', 10);

if (!password) {
  console.error(`Missing password environment variable: ${passwordEnv}`);
  process.exit(2);
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.mkdirSync(screenshotsDir, { recursive: true });

const viewports = [
  { name: 'desktop', width: 1440, height: 1000, screenshot: true },
  { name: 'mobile390', width: 390, height: 844, screenshot: true },
  { name: 'mobile360', width: 360, height: 800, screenshot: false }
];

let version = null;
try {
  const response = await fetch(`${base}/api/version`);
  if (response.ok) version = await response.json();
} catch {
  version = null;
}

const browser = await chromium.launch({ headless: true });
const report = {
  generated_at: new Date().toISOString(),
  base,
  version: version ? {
    commit: version.commit,
    environment: version.environment,
    deployed_at: version.deployed_at,
    database_connected: version.database?.connected === true
  } : null,
  password_source: passwordEnv,
  results: [],
  overall_passed: true
};

try {
  for (let index = 0; index < viewports.length; index += 1) {
    const viewport = viewports[index];
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      extraHTTPHeaders: { 'X-Forwarded-For': `198.51.100.${101 + index}` }
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    const checks = {};
    const response = await page.goto(`${base}/admin/video-commerce`, { waitUntil: 'networkidle' });
    const loginHtml = await page.content();
    const loginMetrics = await page.evaluate(() => {
      const logo = document.querySelector('img[alt="STIHLDecoder.nl logo"]');
      const passwordInput = document.querySelector('input[name="password"]');
      const submit = document.querySelector('[data-admin-login-submit]');
      const submitRect = submit?.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        hasLoginForm: Boolean(document.querySelector('[data-admin-login-form]')),
        hasCards: Boolean(document.querySelector('[data-video-commerce-card]')),
        logoComplete: Boolean(logo?.complete),
        logoNaturalWidth: logo?.naturalWidth || 0,
        passwordAutocomplete: passwordInput?.getAttribute('autocomplete') || '',
        passwordType: passwordInput?.getAttribute('type') || '',
        submitHeight: submitRect ? submitRect.height : 0,
        robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
        title: document.title,
        hasAnalytics: Boolean(document.querySelector('[data-stihl-ga4], script[src*="googletagmanager"], script[src*="google-analytics"]'))
      };
    });

    checks.dashboard_url_shows_login_form = response?.status() === 200
      && loginMetrics.hasLoginForm
      && !loginMetrics.hasCards
      && loginMetrics.title.includes('Beheerder inloggen');
    checks.login_page_robots_noindex_nofollow = loginMetrics.robots === 'noindex, nofollow';
    checks.logo_loaded = loginMetrics.logoComplete && loginMetrics.logoNaturalWidth > 0;
    checks.password_field_secure_and_password_manager_ready = loginMetrics.passwordType === 'password'
      && loginMetrics.passwordAutocomplete === 'current-password';
    checks.login_touch_target = loginMetrics.submitHeight >= 44;
    checks.login_no_horizontal_overflow = loginMetrics.scrollWidth <= loginMetrics.innerWidth + 1;
    checks.login_no_analytics = !loginMetrics.hasAnalytics;
    checks.login_no_admin_key_in_html = !loginHtml.includes(password);
    checks.login_no_key_in_url = !page.url().includes('key=');

    if (viewport.screenshot) {
      await page.screenshot({ path: path.join(screenshotsDir, `${viewport.name}-login.png`), fullPage: true });
    }

    // 1. Wrong credentials are rejected with a clear error and no session cookie.
    await page.fill('input[name="password"]', 'definitely-wrong-password');
    await Promise.all([
      page.waitForURL((url) => url.pathname === '/admin/login'),
      page.click('[data-admin-login-submit]')
    ]);
    await page.waitForLoadState('networkidle');
    const wrongText = await page.locator('[data-admin-login-error]').textContent().catch(() => '');
    const cookiesAfterWrong = await context.cookies();
    checks.wrong_password_rejected = page.url().endsWith('/admin/login')
      && /Onjuiste inloggegevens/.test(wrongText || '')
      && await page.locator('[data-admin-login-form]').count() === 1;
    checks.no_session_cookie_after_wrong_password = !cookiesAfterWrong.some((cookie) => cookie.name === '__Host-stihl_admin_session');

    // 2. Correct credentials create a session and redirect to the dashboard.
    await page.fill('input[name="password"]', password);
    await Promise.all([
      page.waitForURL((url) => url.pathname === '/admin/video-commerce'),
      page.click('[data-admin-login-submit]')
    ]);
    await page.waitForLoadState('networkidle');
    const dashboardHtml = await page.content();
    const dashboardMetrics = await page.evaluate(() => ({
      title: document.title,
      cards: document.querySelectorAll('[data-video-commerce-card]').length,
      logoutButton: Boolean(document.querySelector('[data-admin-logout]')),
      copyButtons: document.querySelectorAll('[data-copy-description], [data-copy-pinned]').length,
      titleCopyButtons: document.querySelectorAll('[data-copy-title]').length,
      titleBlocks: document.querySelectorAll('[data-video-title-block]').length,
      titlesWithinLimit: [...document.querySelectorAll('[data-video-title]')].every((node) => (node.textContent || '').length > 0 && (node.textContent || '').length <= 100),
      titleLengthLabelsMatch: [...document.querySelectorAll('[data-video-title-block]')].every((block) => {
        const locale = block.getAttribute('data-video-title-block');
        const title = block.querySelector('[data-video-title]')?.textContent || '';
        const lengthLabel = block.querySelector('[data-title-length]')?.textContent || '';
        return lengthLabel.startsWith(`${title.length}/100 tekens`);
      }),
      csrfMeta: Boolean(document.querySelector('meta[name="csrf-token"]')),
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
      hasAnalytics: Boolean(document.querySelector('[data-stihl-ga4], script[src*="googletagmanager"], script[src*="google-analytics"]')),
      exportLinks: [...document.querySelectorAll('a[href*="/api/admin/video-commerce/export"]')].map((link) => link.getAttribute('href')),
      keyInUrl: window.location.href.includes('key=')
    }));
    // Re-run the secret checks with the real password passed as an argument, never stored in the page.
    const secretChecks = await page.evaluate((secret) => ({
      keyInHtml: document.documentElement.outerHTML.includes(secret),
      keyInLocalStorage: JSON.stringify(window.localStorage).includes(secret),
      keyInSessionStorage: JSON.stringify(window.sessionStorage).includes(secret)
    }), password);

    checks.login_redirected_to_dashboard = page.url().endsWith('/admin/video-commerce')
      && dashboardMetrics?.title.includes('Video Commerce Dashboard');
    checks.dashboard_all_registered_videos = dashboardMetrics?.cards === expectedVideos;
    checks.dashboard_logout_button_present = dashboardMetrics?.logoutButton === true;
    checks.dashboard_copy_buttons_present = (dashboardMetrics?.copyButtons || 0) >= expectedVideos * 6;
    checks.dashboard_title_copy_buttons_present = dashboardMetrics?.titleCopyButtons === expectedVideos * 3
      && dashboardMetrics?.titleBlocks === expectedVideos * 3;
    checks.dashboard_titles_within_youtube_limit = dashboardMetrics?.titlesWithinLimit === true
      && dashboardMetrics?.titleLengthLabelsMatch === true;
    checks.dashboard_csrf_token_present = dashboardMetrics?.csrfMeta === true;
    checks.dashboard_exports_have_no_key_query = (dashboardMetrics?.exportLinks || []).length === 2
      && dashboardMetrics.exportLinks.every((link) => !link.includes('key='));
    checks.dashboard_robots_noindex_nofollow = dashboardMetrics?.robots === 'noindex, nofollow';
    checks.dashboard_no_horizontal_overflow = dashboardMetrics != null
      && dashboardMetrics.scrollWidth <= dashboardMetrics.innerWidth + 1;
    checks.dashboard_no_analytics = dashboardMetrics?.hasAnalytics === false;
    checks.no_admin_key_in_dashboard_url_html_storage = dashboardMetrics?.keyInUrl === false
      && secretChecks.keyInHtml === false
      && secretChecks.keyInLocalStorage === false
      && secretChecks.keyInSessionStorage === false
      && !dashboardHtml.includes(password);

    const sessionCookie = (await context.cookies()).find((cookie) => cookie.name === '__Host-stihl_admin_session');
    checks.session_cookie_flags = Boolean(sessionCookie)
      && sessionCookie.httpOnly === true
      && sessionCookie.secure === true
      && sessionCookie.sameSite === 'Strict'
      && sessionCookie.expires > (Date.now() / 1000);

    const apiChecks = await page.evaluate(async () => {
      const dataResponse = await fetch('/api/admin/video-commerce/data');
      const dataJson = await dataResponse.json().catch(() => ({}));
      const jsonResponse = await fetch('/api/admin/video-commerce/export.json');
      const csvResponse = await fetch('/api/admin/video-commerce/export.json?format=csv');
      const csvText = await csvResponse.text().catch(() => '');
      return {
        dataStatus: dataResponse.status,
        dataVideos: dataJson.videos?.length || 0,
        jsonStatus: jsonResponse.status,
        csvStatus: csvResponse.status,
        csvContentType: csvResponse.headers.get('content-type') || '',
        csvHasHeader: /^video_key,youtube_id,is_short/.test(csvText),
        csvHasTitles: /title_nl,title_de,title_combined,title_limit_ok/.test(csvText)
      };
    });
    checks.dashboard_api_accessible_with_session = apiChecks.dataStatus === 200 && apiChecks.dataVideos === expectedVideos;
    checks.dashboard_json_export_accessible = apiChecks.jsonStatus === 200;
    checks.dashboard_csv_export_accessible = apiChecks.csvStatus === 200
      && /text\/csv/.test(apiChecks.csvContentType)
      && apiChecks.csvHasHeader
      && apiChecks.csvHasTitles;

    const copyResult = await page.evaluate(async () => {
      const button = document.querySelector('[data-copy-description="nl"]');
      if (!button) return { clicked: false, label: '', clipboardLength: 0 };
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 350));
      let clipboardLength = 0;
      try {
        const text = await navigator.clipboard.readText();
        clipboardLength = text.length;
      } catch {}
      return { clicked: true, label: button.textContent || '', clipboardLength };
    });
    checks.copy_function_works = copyResult.clicked
      && (copyResult.label === 'Gekopieerd' || copyResult.clipboardLength > 0);

    const titleCopyResult = await page.evaluate(async () => {
      const button = document.querySelector('[data-copy-title="nl"]');
      if (!button) return { clicked: false, label: '', copiedMatchesTitle: false, copiedLength: 0 };
      const title = button.closest('[data-video-title-block]')?.querySelector('[data-video-title]')?.textContent || '';
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 350));
      let clipboardText = '';
      try {
        clipboardText = await navigator.clipboard.readText();
      } catch {}
      return { clicked: true, label: button.textContent || '', copiedMatchesTitle: clipboardText === title, copiedLength: clipboardText.length };
    });
    checks.title_copy_button_works = titleCopyResult.clicked
      && titleCopyResult.label === 'Titel gekopieerd'
      && titleCopyResult.copiedMatchesTitle
      && titleCopyResult.copiedLength > 0;

    if (viewport.screenshot) {
      await page.screenshot({ path: path.join(screenshotsDir, `${viewport.name}-dashboard.png`), fullPage: false });
    }

    // 3. Logout ends the session and clears access to the dashboard and APIs.
    await Promise.all([
      page.waitForURL((url) => url.pathname === '/admin/login'),
      page.click('[data-admin-logout]')
    ]);
    await page.waitForLoadState('networkidle');
    const afterLogoutApi = await page.evaluate(async () => (await fetch('/api/admin/video-commerce/data')).status);
    const cookiesAfterLogout = await context.cookies();
    checks.logout_returns_login_form = await page.locator('[data-admin-login-form]').count() === 1
      && await page.locator('[data-video-commerce-card]').count() === 0;
    checks.session_cookie_cleared_after_logout = !cookiesAfterLogout.some((cookie) => cookie.name === '__Host-stihl_admin_session');
    checks.api_closed_after_logout = afterLogoutApi === 401;
    checks.no_page_errors = pageErrors.length === 0;

    const passed = Object.values(checks).every(Boolean);
    if (!passed) report.overall_passed = false;
    report.results.push({
      viewport,
      passed,
      checks,
      page_errors: pageErrors,
      console_error_count: consoleErrors.length
    });
    await context.close();
  }
} finally {
  await browser.close();
}

report.summary = {
  viewports: report.results.length,
  passed_viewports: report.results.filter((result) => result.passed).length,
  total_checks: report.results.reduce((sum, result) => sum + Object.keys(result.checks).length, 0),
  passed_checks: report.results.reduce((sum, result) => sum + Object.values(result.checks).filter(Boolean).length, 0)
};
fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ overall_passed: report.overall_passed, summary: report.summary, output: outputPath }));
process.exit(report.overall_passed ? 0 : 1);
