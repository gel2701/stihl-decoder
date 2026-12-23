/**
 * Security response headers for STIHLDecoder.nl
 *
 * Phase 103 — Technical GEO hardening.
 * Phase 128 follow-up — Enforcing CSP with explicit third-party analytics
 * origins. Inline scripts/styles stay permitted because the templates render
 * inline JSON-LD, click handlers and style attributes; the policy now blocks
 * every unlisted origin instead of only reporting violations.
 *
 * Applied to every response through a writeHead wrapper so the ~120 existing
 * res.writeHead call sites do not have to be touched.
 */

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  // Two years HSTS; browsers ignore it on plain HTTP, so it is safe to always send.
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains'
};

const CSP_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.googletagmanager.com https://www.google-analytics.com https://www.clarity.ms https://scripts.clarity.ms",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data: https://www.google-analytics.com https://*.google-analytics.com https://region1.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.googletagmanager.com https://www.clarity.ms https://*.clarity.ms https://c.bing.com",
  "frame-src https://www.youtube-nocookie.com",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

export const CSP_HEADER_NAME = 'Content-Security-Policy';
export const CSP_REPORT_ONLY = CSP_POLICY;

export const SECURITY_HEADER_NAMES = Object.freeze([
  ...Object.keys(SECURITY_HEADERS),
  CSP_HEADER_NAME
]);

/**
 * Adds the security headers to a response without overriding headers that the
 * route already set explicitly.
 * @param {import('http').ServerResponse} res
 * @param {{ cspReportOnly?: boolean }} [options]
 */
export function installSecurityHeaders(res, options = {}) {
  const cspReportOnly = options.cspReportOnly === true;

  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!res.getHeader(name)) res.setHeader(name, value);
  }

  const hasExplicitCsp = Boolean(res.getHeader(CSP_HEADER_NAME) || res.getHeader('Content-Security-Policy-Report-Only'));
  if (!hasExplicitCsp) {
    if (cspReportOnly) {
      res.setHeader('Content-Security-Policy-Report-Only', CSP_POLICY);
    } else {
      res.setHeader(CSP_HEADER_NAME, CSP_POLICY);
    }
  }

  // Preserve the existing writeHead contract (statusCode, headers) while making
  // sure headers passed to writeHead win over the defaults set above.
  const originalWriteHead = res.writeHead.bind(res);
  res.writeHead = function writeHeadWithSecurityHeaders(statusCode, statusMessageOrHeaders, maybeHeaders) {
    const headers = statusMessageOrHeaders && typeof statusMessageOrHeaders === 'object'
      ? statusMessageOrHeaders
      : (maybeHeaders && typeof maybeHeaders === 'object' ? maybeHeaders : null);

    if (headers) {
      for (const [name, value] of Object.entries(headers)) {
        if (value != null) res.setHeader(name, value);
      }
    }

    return statusMessageOrHeaders && typeof statusMessageOrHeaders === 'object'
      ? originalWriteHead(statusCode)
      : originalWriteHead(statusCode, statusMessageOrHeaders, maybeHeaders);
  };
}

export { CSP_POLICY };
