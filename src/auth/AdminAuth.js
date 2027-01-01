/**
 * Central administrator authentication for internal STIHLDecoder dashboards.
 *
 * Reuses the existing fail-closed administrator key (INTERNAL_DASHBOARD_KEY,
 * ADMIN_AUDIT_KEY or ADMIN_KEY) and turns it into a short-lived, server-side
 * session after a POST login. No key is stored in URLs, HTML, localStorage or
 * logs. Session cookies are host-only, HttpOnly, Secure and SameSite=Strict.
 *
 * Other internal dashboards can reuse this module and the shared /admin/login
 * route without changing their existing header-key integrations.
 */

import crypto from 'crypto';

export const ADMIN_SESSION_COOKIE = '__Host-stihl_admin_session';
export const ADMIN_LOGIN_CSRF_COOKIE = '__Host-stihl_admin_csrf';
export const ADMIN_LOGIN_PATH = '/admin/login';
export const ADMIN_LOGOUT_PATH = '/admin/logout';
export const ADMIN_DEFAULT_SESSION_TTL_SECONDS = 8 * 60 * 60;
export const ADMIN_DEFAULT_LOGIN_CSRF_TTL_SECONDS = 15 * 60;
export const ADMIN_DEFAULT_MAX_FAILED_ATTEMPTS = 5;
export const ADMIN_DEFAULT_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const ADMIN_DEFAULT_LOCKOUT_MS = 15 * 60 * 1000;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export function getConfiguredAdminKey(env = process.env) {
  const key = env?.INTERNAL_DASHBOARD_KEY || env?.ADMIN_AUDIT_KEY || env?.ADMIN_KEY || '';
  return typeof key === 'string' ? key : '';
}

export function safeEqual(actualValue, expectedValue) {
  if (typeof actualValue !== 'string' || typeof expectedValue !== 'string') {
    return false;
  }
  const aHash = crypto.createHash('sha256').update(actualValue).digest();
  const bHash = crypto.createHash('sha256').update(expectedValue).digest();
  return crypto.timingSafeEqual(aHash, bHash);
}

export function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    const rawValue = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

export function getAdminSessionTtlSeconds(env = process.env) {
  const parsed = Number.parseInt(String(env?.ADMIN_SESSION_TTL_SECONDS || ''), 10);
  if (!Number.isFinite(parsed)) return ADMIN_DEFAULT_SESSION_TTL_SECONDS;
  return Math.min(Math.max(parsed, 60), 24 * 60 * 60);
}

export function createAdminAuth(options = {}) {
  const getExpectedKey = typeof options.getExpectedKey === 'function'
    ? options.getExpectedKey
    : () => getConfiguredAdminKey(process.env);
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const sessionTtlMs = Number.isFinite(options.sessionTtlMs)
    ? options.sessionTtlMs
    : getAdminSessionTtlSeconds() * 1000;
  const loginCsrfTtlMs = Number.isFinite(options.loginCsrfTtlMs)
    ? options.loginCsrfTtlMs
    : ADMIN_DEFAULT_LOGIN_CSRF_TTL_SECONDS * 1000;
  const maxFailedAttempts = Number.isFinite(options.maxFailedAttempts)
    ? options.maxFailedAttempts
    : ADMIN_DEFAULT_MAX_FAILED_ATTEMPTS;
  const failureWindowMs = Number.isFinite(options.failureWindowMs)
    ? options.failureWindowMs
    : ADMIN_DEFAULT_FAILURE_WINDOW_MS;
  const lockoutMs = Number.isFinite(options.lockoutMs)
    ? options.lockoutMs
    : ADMIN_DEFAULT_LOCKOUT_MS;
  const maxSessions = Number.isFinite(options.maxSessions) ? options.maxSessions : 100;
  const maxRateLimitEntries = Number.isFinite(options.maxRateLimitEntries) ? options.maxRateLimitEntries : 5000;

  const sessions = new Map();
  const loginFailures = new Map();

  function sessionTtlSeconds() {
    return Math.max(1, Math.floor(sessionTtlMs / 1000));
  }

  function loginCsrfTtlSeconds() {
    return Math.max(1, Math.floor(loginCsrfTtlMs / 1000));
  }

  function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
  }

  function createOpaqueToken() {
    return crypto.randomBytes(32).toString('base64url');
  }

  function pruneExpiredSessions(currentTime) {
    for (const [tokenHash, session] of sessions.entries()) {
      if (session.expiresAt <= currentTime) sessions.delete(tokenHash);
    }
  }

  function pruneExpiredFailures(currentTime) {
    for (const [ip, entry] of loginFailures.entries()) {
      const lockExpired = !entry.lockedUntil || entry.lockedUntil <= currentTime;
      const windowExpired = currentTime - entry.firstFailureAt > failureWindowMs;
      if (lockExpired && windowExpired) loginFailures.delete(ip);
    }
    if (loginFailures.size > maxRateLimitEntries) {
      const excess = loginFailures.size - maxRateLimitEntries;
      let removed = 0;
      for (const ip of loginFailures.keys()) {
        loginFailures.delete(ip);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }

  function createSession() {
    const currentTime = now();
    pruneExpiredSessions(currentTime);
    if (sessions.size >= maxSessions) {
      let oldestHash = null;
      let oldestSeen = Infinity;
      for (const [tokenHash, session] of sessions.entries()) {
        if (session.lastSeenAt < oldestSeen) {
          oldestSeen = session.lastSeenAt;
          oldestHash = tokenHash;
        }
      }
      if (oldestHash) sessions.delete(oldestHash);
    }
    const sessionToken = createOpaqueToken();
    const csrfToken = createOpaqueToken();
    const tokenHash = hashToken(sessionToken);
    const session = {
      tokenHash,
      csrfToken,
      createdAt: currentTime,
      lastSeenAt: currentTime,
      expiresAt: currentTime + sessionTtlMs
    };
    sessions.set(tokenHash, session);
    return { session, sessionToken };
  }

  function validateSessionToken(sessionToken) {
    if (typeof sessionToken !== 'string' || !TOKEN_PATTERN.test(sessionToken)) return null;
    const tokenHash = hashToken(sessionToken);
    const session = sessions.get(tokenHash);
    if (!session) return null;
    const currentTime = now();
    if (session.expiresAt <= currentTime) {
      sessions.delete(tokenHash);
      return null;
    }
    session.lastSeenAt = currentTime;
    return session;
  }

  function destroySession(sessionToken) {
    if (typeof sessionToken !== 'string' || !sessionToken) return false;
    return sessions.delete(hashToken(sessionToken));
  }

  function authenticateRequest(req) {
    const cookies = parseCookies(req?.headers?.cookie);
    const sessionToken = cookies[ADMIN_SESSION_COOKIE] || '';
    if (!sessionToken) return null;
    const session = validateSessionToken(sessionToken);
    if (!session) return null;
    return { session, csrfToken: session.csrfToken };
  }

  function isValidCsrf(session, providedToken) {
    if (!session || typeof providedToken !== 'string' || !providedToken) return false;
    return safeEqual(providedToken, session.csrfToken);
  }

  function createLoginCsrfToken() {
    return createOpaqueToken();
  }

  function isValidLoginCsrf(cookieToken, formToken) {
    if (typeof cookieToken !== 'string' || typeof formToken !== 'string') return false;
    if (!TOKEN_PATTERN.test(cookieToken) || !TOKEN_PATTERN.test(formToken)) return false;
    return safeEqual(cookieToken, formToken);
  }

  function login({ password = '', ip = 'unknown', existingSessionToken = '' } = {}) {
    const expectedKey = getExpectedKey();
    if (!expectedKey) {
      return {
        ok: false,
        status: 503,
        message: 'Beheerderstoegang is niet geconfigureerd op deze server.'
      };
    }

    const currentTime = now();
    pruneExpiredFailures(currentTime);
    const rateEntry = loginFailures.get(ip);
    if (rateEntry?.lockedUntil && rateEntry.lockedUntil > currentTime) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: Math.max(1, Math.ceil((rateEntry.lockedUntil - currentTime) / 1000)),
        message: 'Te veel mislukte inlogpogingen. Probeer het later opnieuw.'
      };
    }

    const passwordMatches = safeEqual(String(password ?? ''), expectedKey);
    if (!passwordMatches) {
      const existing = rateEntry && currentTime - rateEntry.firstFailureAt <= failureWindowMs
        ? rateEntry
        : { count: 0, firstFailureAt: currentTime, lockedUntil: 0 };
      existing.count += 1;
      if (existing.count >= maxFailedAttempts) {
        existing.lockedUntil = currentTime + lockoutMs;
        loginFailures.set(ip, existing);
        return {
          ok: false,
          status: 429,
          retryAfterSeconds: Math.max(1, Math.ceil(lockoutMs / 1000)),
          message: 'Te veel mislukte inlogpogingen. Probeer het later opnieuw.'
        };
      }
      loginFailures.set(ip, existing);
      return {
        ok: false,
        status: 401,
        message: 'Onjuiste inloggegevens. Controleer het beheerderswachtwoord en probeer het opnieuw.'
      };
    }

    loginFailures.delete(ip);
    if (existingSessionToken) destroySession(existingSessionToken);
    const { session, sessionToken } = createSession();
    return {
      ok: true,
      status: 200,
      sessionToken,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
      maxAgeSeconds: sessionTtlSeconds()
    };
  }

  function logout(req) {
    const cookies = parseCookies(req?.headers?.cookie);
    const sessionToken = cookies[ADMIN_SESSION_COOKIE] || '';
    if (!sessionToken) return false;
    return destroySession(sessionToken);
  }

  function buildSessionCookie(sessionToken) {
    return `${ADMIN_SESSION_COOKIE}=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${sessionTtlSeconds()}`;
  }

  function buildClearSessionCookie() {
    return `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }

  function buildLoginCsrfCookie(csrfToken) {
    return `${ADMIN_LOGIN_CSRF_COOKIE}=${csrfToken}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${loginCsrfTtlSeconds()}`;
  }

  function buildClearLoginCsrfCookie() {
    return `${ADMIN_LOGIN_CSRF_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }

  function getSessionCount() {
    pruneExpiredSessions(now());
    return sessions.size;
  }

  return {
    isConfigured: () => Boolean(getExpectedKey()),
    createLoginCsrfToken,
    isValidLoginCsrf,
    login,
    logout,
    authenticateRequest,
    getSessionFromRequest: authenticateRequest,
    isValidCsrf,
    destroySession,
    buildSessionCookie,
    buildClearSessionCookie,
    buildLoginCsrfCookie,
    buildClearLoginCsrfCookie,
    getSessionCount
  };
}
