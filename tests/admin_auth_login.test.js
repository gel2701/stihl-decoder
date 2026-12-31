import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADMIN_SESSION_COOKIE,
  ADMIN_LOGIN_CSRF_COOKIE,
  createAdminAuth
} from '../src/auth/AdminAuth.js';
import { renderAdminLoginHtml } from '../src/components/AdminLoginTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

test('Central admin auth creates secure sessions, checks CSRF, prevents fixation, expires and rate-limits', () => {
  let clock = Date.parse('2026-12-31T10:00:00.000Z');
  const auth = createAdminAuth({
    getExpectedKey: () => 'unit-secret-key',
    now: () => clock,
    sessionTtlMs: 60_000,
    maxFailedAttempts: 5,
    failureWindowMs: 15 * 60_000,
    lockoutMs: 5 * 60_000
  });

  assert.equal(auth.isConfigured(), true);
  assert.equal(renderAdminLoginHtml({ csrfToken: 'csrf-token' }).includes('unit-secret-key'), false);

  const first = auth.login({ password: 'unit-secret-key', ip: '198.51.100.1' });
  assert.equal(first.ok, true);
  assert.equal(first.maxAgeSeconds, 60);
  assert.ok(first.sessionToken.length >= 32);
  assert.ok(first.csrfToken.length >= 32);
  assert.notEqual(first.sessionToken, first.csrfToken);
  assert.match(auth.buildSessionCookie(first.sessionToken), /^__Host-stihl_admin_session=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=60$/);
  assert.match(auth.buildClearSessionCookie(), /Max-Age=0/);

  const req = { headers: { cookie: `${ADMIN_SESSION_COOKIE}=${first.sessionToken}` } };
  const authenticated = auth.authenticateRequest(req);
  assert.ok(authenticated);
  assert.equal(authenticated.csrfToken, first.csrfToken);
  assert.equal(auth.isValidCsrf(authenticated.session, first.csrfToken), true);
  assert.equal(auth.isValidCsrf(authenticated.session, 'wrong-csrf'), false);

  const loginCsrf = auth.createLoginCsrfToken();
  assert.equal(auth.isValidLoginCsrf(loginCsrf, loginCsrf), true);
  assert.equal(auth.isValidLoginCsrf(loginCsrf, 'other-token'), false);
  assert.match(auth.buildLoginCsrfCookie(loginCsrf), /HttpOnly; Secure; SameSite=Lax/);

  clock += 30_000;
  const second = auth.login({
    password: 'unit-secret-key',
    ip: '198.51.100.1',
    existingSessionToken: first.sessionToken
  });
  assert.equal(second.ok, true);
  assert.notEqual(second.sessionToken, first.sessionToken, 'login must rotate the session ID');
  assert.equal(auth.authenticateRequest(req), null, 'session fixation attempt must invalidate the previous session');

  const activeReq = { headers: { cookie: `${ADMIN_SESSION_COOKIE}=${second.sessionToken}` } };
  assert.ok(auth.authenticateRequest(activeReq));
  assert.equal(auth.logout(activeReq), true);
  assert.equal(auth.authenticateRequest(activeReq), null);

  const third = auth.login({ password: 'unit-secret-key', ip: '198.51.100.2' });
  const thirdReq = { headers: { cookie: `${ADMIN_SESSION_COOKIE}=${third.sessionToken}` } };
  assert.ok(auth.authenticateRequest(thirdReq));
  clock += 60_001;
  assert.equal(auth.authenticateRequest(thirdReq), null, 'expired session must be rejected automatically');

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const failed = auth.login({ password: 'wrong-password', ip: '203.0.113.50' });
    assert.equal(failed.status, 401);
  }
  const locked = auth.login({ password: 'wrong-password', ip: '203.0.113.50' });
  assert.equal(locked.status, 429);
  assert.ok(locked.retryAfterSeconds > 0);
  const lockedCorrect = auth.login({ password: 'unit-secret-key', ip: '203.0.113.50' });
  assert.equal(lockedCorrect.status, 429, 'correct password must stay blocked during the lockout');
  clock += 5 * 60_000 + 1;
  assert.equal(auth.login({ password: 'unit-secret-key', ip: '203.0.113.50' }).ok, true);

  const disabledAuth = createAdminAuth({ getExpectedKey: () => '' });
  assert.equal(disabledAuth.login({ password: 'anything' }).status, 503);
});

test('Login page uses the STIHLDecoder logo, POST form, password managers, CSRF and a disabled configuration state', () => {
  const html = renderAdminLoginHtml({
    csrfToken: 'csrf-login-token',
    nextPath: '/admin/video-commerce'
  });
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /\/favicon-192x192\.png/);
  assert.match(html, /alt="STIHLDecoder\.nl logo"/);
  assert.match(html, /<form method="POST" action="\/admin\/login"/);
  assert.match(html, /name="password" type="password" autocomplete="current-password"/);
  assert.match(html, /name="username"[^>]+autocomplete="username"/);
  assert.match(html, /name="csrf_token" value="csrf-login-token"/);
  assert.match(html, /name="next" value="\/admin\/video-commerce"/);
  assert.match(html, /data-admin-login-submit>Inloggen</);
  assert.doesNotMatch(html, /data-admin-login-error/);
  const errorPage = renderAdminLoginHtml({ statusCode: 401, errorMessage: 'Onjuiste inloggegevens.', csrfToken: 'csrf-login-token' });
  assert.match(errorPage, /role="alert"/);
  assert.match(errorPage, /data-admin-login-error>Onjuiste inloggegevens\.</);

  const disabled = renderAdminLoginHtml({ configured: false, csrfToken: '' });
  assert.match(disabled, /niet geconfigureerd/);
  assert.match(disabled, /<button type="submit" disabled/);
});

test('Admin login, session access, CSRF-protected writes, header auth and logout work end to end', async () => {
  process.env.NODE_ENV = 'test';
  process.env.PORT = '0';
  process.env.DE_INDEX_APPROVED = 'true';
  process.env.SKIP_POSTINSTALL_SEED = '1';
  process.env.ADMIN_AUDIT_KEY = 'test-admin-session-key';
  process.env.EBAY_ENABLED = 'false';
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-auth-login-'));
  const testDbPath = path.join(rootDir, 'data', `test_admin_auth_${process.pid}.db`);
  process.env.DATABASE_PATH = testDbPath;
  process.env.VIDEO_COMMERCE_PROFILE_STORE_PATH = path.join(tempDir, 'profiles.json');
  process.env.VIDEO_COMMERCE_DESCRIPTION_STATE_PATH = path.join(tempDir, 'description-state.json');

  const { server } = await import('../server.js');
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const request = (pathname, { method = 'GET', headers = {}, body = '' } = {}) => new Promise((resolve, reject) => {
    const req = http.request(new URL(pathname, base), {
      method,
      headers: {
        Host: `127.0.0.1:${port}`,
        ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
        ...headers
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

  const setCookies = (response) => {
    const header = response.headers['set-cookie'];
    if (!header) return [];
    return Array.isArray(header) ? header : [header];
  };
  const cookieValue = (response, name) => {
    const match = setCookies(response).find((cookie) => cookie.startsWith(`${name}=`));
    return match ? match.split(';')[0].slice(name.length + 1) : '';
  };
  const formBody = (fields) => new URLSearchParams(fields).toString();
  const hiddenCsrf = (html) => {
    const match = html.match(/name="csrf_token" value="([^"]+)"/);
    return match ? match[1] : '';
  };
  const login = async (password, csrf, cookie, ip = '198.51.100.20') => request('/admin/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Forwarded-For': ip,
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: formBody({ password, csrf_token: csrf, next: '/admin/video-commerce' })
  });

  try {
    // 1. Direct dashboard URL shows a normal login form, with no admin key or data.
    const dashboardLogin = await request('/admin/video-commerce');
    assert.equal(dashboardLogin.status, 200);
    assert.equal(dashboardLogin.headers['x-robots-tag'], 'noindex, nofollow');
    assert.match(dashboardLogin.headers['cache-control'], /no-store/);
    assert.match(dashboardLogin.text, /data-admin-login-form/);
    assert.match(dashboardLogin.text, /action="\/admin\/login"/);
    assert.doesNotMatch(dashboardLogin.text, /data-video-commerce-card/);
    assert.doesNotMatch(dashboardLogin.text, /test-admin-session-key/);
    assert.doesNotMatch(dashboardLogin.text, /data-stihl-ga4|googletagmanager/);
    const loginCsrf = cookieValue(dashboardLogin, ADMIN_LOGIN_CSRF_COOKIE);
    assert.ok(loginCsrf);
    assert.match(setCookies(dashboardLogin).join('\n'), /HttpOnly; Secure; SameSite=Lax/);
    assert.equal(hiddenCsrf(dashboardLogin.text), loginCsrf);

    // 2. API remains protected and URL keys are not accepted.
    for (const pathname of [
      '/api/admin/video-commerce/data',
      '/api/admin/video-commerce/export.json?format=csv',
      '/api/admin/video-commerce/videos'
    ]) {
      const unauthApi = await request(pathname);
      assert.equal(unauthApi.status, 401, `${pathname} must stay closed without auth`);
      assert.equal(unauthApi.headers['x-robots-tag'], 'noindex, nofollow');
      assert.match(unauthApi.headers['cache-control'], /no-store/);
    }
    const urlKey = await request('/api/admin/video-commerce/data?key=test-admin-session-key');
    assert.equal(urlKey.status, 401);

    // 3. Login rejects missing CSRF and wrong credentials without creating a session.
    const noCsrf = await request('/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': '198.51.100.21' },
      body: formBody({ password: 'test-admin-session-key', csrf_token: 'wrong', next: '/admin/video-commerce' })
    });
    assert.equal(noCsrf.status, 403);
    assert.equal(cookieValue(noCsrf, ADMIN_SESSION_COOKIE), '');
    assert.doesNotMatch(noCsrf.text, /test-admin-session-key/);

    const wrongPassword = await login('wrong-password', loginCsrf, `${ADMIN_LOGIN_CSRF_COOKIE}=${loginCsrf}`, '198.51.100.22');
    assert.equal(wrongPassword.status, 401);
    assert.equal(cookieValue(wrongPassword, ADMIN_SESSION_COOKIE), '');
    assert.match(wrongPassword.text, /Onjuiste inloggegevens/);
    assert.match(wrongPassword.text, /role="alert"/);

    // 4. Correct password rotates into a secure session cookie and redirects to the dashboard.
    const loggedIn = await login('test-admin-session-key', loginCsrf, `${ADMIN_LOGIN_CSRF_COOKIE}=${loginCsrf}`);
    assert.equal(loggedIn.status, 303);
    assert.equal(loggedIn.headers.location, '/admin/video-commerce');
    const sessionCookieHeader = setCookies(loggedIn).find((cookie) => cookie.startsWith(`${ADMIN_SESSION_COOKIE}=`));
    assert.ok(sessionCookieHeader);
    assert.match(sessionCookieHeader, /Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800$/);
    assert.equal(setCookies(loggedIn).some((cookie) => cookie.startsWith(`${ADMIN_LOGIN_CSRF_COOKIE}=;`) && cookie.includes('Max-Age=0')), true);
    const sessionToken = cookieValue(loggedIn, ADMIN_SESSION_COOKIE);
    assert.ok(sessionToken);
    assert.doesNotMatch(loggedIn.text, /test-admin-session-key/);
    const sessionCookie = `${ADMIN_SESSION_COOKIE}=${sessionToken}`;

    // 5. Session grants dashboard, API, exports and browser CSRF token without any key in HTML/URL.
    const dashboard = await request('/admin/video-commerce', { headers: { Cookie: sessionCookie } });
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.text, /Video Commerce Dashboard/);
    assert.match(dashboard.text, /data-video-commerce-card="serial-location-ms391-ms311"/);
    assert.match(dashboard.text, /data-copy-description="nl"/);
    assert.match(dashboard.text, /Export JSON/);
    assert.match(dashboard.text, /Export CSV/);
    assert.match(dashboard.text, /action="\/admin\/logout"/);
    assert.doesNotMatch(dashboard.text, /test-admin-session-key/);
    assert.doesNotMatch(dashboard.text, /\?key=|x-admin-key/);
    assert.doesNotMatch(dashboard.text, /data-stihl-ga4|googletagmanager/);
    assert.equal(dashboard.headers['x-robots-tag'], 'noindex, nofollow');
    assert.match(dashboard.headers['cache-control'], /no-store/);
    const csrf = hiddenCsrf(dashboard.text);
    assert.ok(csrf);
    assert.notEqual(csrf, sessionToken);

    const data = await request('/api/admin/video-commerce/data', { headers: { Cookie: sessionCookie } });
    assert.equal(data.status, 200);
    const payload = JSON.parse(data.text);
    assert.equal(payload.videos.length, 6);
    assert.equal(data.headers['x-robots-tag'], 'noindex, nofollow');

    const jsonExport = await request('/api/admin/video-commerce/export.json', { headers: { Cookie: sessionCookie } });
    assert.equal(jsonExport.status, 200);
    assert.equal(JSON.parse(jsonExport.text).videos.length, 6);
    const csvExport = await request('/api/admin/video-commerce/export.json?format=csv', { headers: { Cookie: sessionCookie } });
    assert.equal(csvExport.status, 200);
    assert.match(csvExport.headers['content-type'], /text\/csv/);
    assert.match(csvExport.text, /video_key,youtube_id,is_short/);

    // 6. Session-authenticated writes require the session-bound CSRF token.
    const writeBody = JSON.stringify({ video_key: 'cleaning-maintenance-care-clean-kit', locale: 'nl', kind: 'published' });
    const writeHeaders = { 'Content-Type': 'application/json', Cookie: sessionCookie };
    const noCsrfWrite = await request('/api/admin/video-commerce/description-state', { method: 'POST', headers: writeHeaders, body: writeBody });
    assert.equal(noCsrfWrite.status, 403);
    assert.match(noCsrfWrite.text, /CSRF/);
    const wrongCsrfWrite = await request('/api/admin/video-commerce/description-state', { method: 'POST', headers: { ...writeHeaders, 'X-CSRF-Token': 'wrong' }, body: writeBody });
    assert.equal(wrongCsrfWrite.status, 403);
    const csrfWrite = await request('/api/admin/video-commerce/description-state', {
      method: 'POST',
      headers: { ...writeHeaders, 'X-CSRF-Token': csrf },
      body: writeBody
    });
    assert.equal(csrfWrite.status, 200);
    assert.equal(JSON.parse(csrfWrite.text).ok, true);

    // 7. Existing header authentication stays valid for API integrations and dashboard reads, without leaking the key.
    const headerData = await request('/api/admin/video-commerce/data', { headers: { 'x-admin-key': 'test-admin-session-key' } });
    assert.equal(headerData.status, 200);
    assert.equal(JSON.parse(headerData.text).videos.length, 6);
    assert.doesNotMatch(headerData.text, /test-admin-session-key/);
    const headerDashboard = await request('/admin/video-commerce', { headers: { 'x-admin-key': 'test-admin-session-key' } });
    assert.equal(headerDashboard.status, 200);
    assert.match(headerDashboard.text, /Video Commerce Dashboard/);
    assert.doesNotMatch(headerDashboard.text, /test-admin-session-key/);
    const headerWrite = await request('/api/admin/video-commerce/description-state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-key': 'test-admin-session-key' },
      body: writeBody
    });
    assert.equal(headerWrite.status, 200);

    // 8. Logout rejects a wrong CSRF token, then ends the session and clears the cookie.
    const badLogout = await request('/admin/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: sessionCookie },
      body: formBody({ csrf_token: 'wrong', next: '/admin/video-commerce' })
    });
    assert.equal(badLogout.status, 403);
    assert.equal((await request('/admin/video-commerce', { headers: { Cookie: sessionCookie } })).text.includes('Video Commerce Dashboard'), true);

    const logout = await request('/admin/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: sessionCookie },
      body: formBody({ csrf_token: csrf, next: '/admin/video-commerce' })
    });
    assert.equal(logout.status, 303);
    assert.equal(logout.headers.location, '/admin/login?next=%2Fadmin%2Fvideo-commerce');
    assert.match(setCookies(logout).join('\n'), /__Host-stihl_admin_session=; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=0/);

    const afterLogoutDashboard = await request('/admin/video-commerce', { headers: { Cookie: sessionCookie } });
    assert.equal(afterLogoutDashboard.status, 200);
    assert.match(afterLogoutDashboard.text, /data-admin-login-form/);
    assert.doesNotMatch(afterLogoutDashboard.text, /data-video-commerce-card/);
    const afterLogoutApi = await request('/api/admin/video-commerce/data', { headers: { Cookie: sessionCookie } });
    assert.equal(afterLogoutApi.status, 401);

    // 9. Brute-force protection locks one client after repeated failures.
    const rateCsrfResponse = await request('/admin/login');
    const rateCsrf = cookieValue(rateCsrfResponse, ADMIN_LOGIN_CSRF_COOKIE) || hiddenCsrf(rateCsrfResponse.text);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const failed = await login('wrong-password', rateCsrf, `${ADMIN_LOGIN_CSRF_COOKIE}=${rateCsrf}`, '203.0.113.77');
      assert.equal(failed.status, 401);
    }
    const rateLimited = await login('wrong-password', rateCsrf, `${ADMIN_LOGIN_CSRF_COOKIE}=${rateCsrf}`, '203.0.113.77');
    assert.equal(rateLimited.status, 429);
    assert.ok(Number(rateLimited.headers['retry-after']) >= 1);
    assert.match(rateLimited.text, /Te veel mislukte inlogpogingen/);
    const blockedCorrect = await login('test-admin-session-key', rateCsrf, `${ADMIN_LOGIN_CSRF_COOKIE}=${rateCsrf}`, '203.0.113.77');
    assert.equal(blockedCorrect.status, 429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(`${testDbPath}${suffix}`, { force: true });
    }
  }
});
