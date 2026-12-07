/**
 * Security response headers for STIHLDecoder.nl
 *
 * Phase 103 — Technical GEO hardening.
 *
 * Applied to every response through a writeHead wrapper so the ~120 existing
 * res.writeHead call sites do not have to be touched. CSP is intentionally
 * report-only: the site loads Tailwind from a CDN, uses inline JSON-LD and
 * inline bootstrap scripts, so a blocking policy would break rendering before
 * the violation reports have been reviewed.
 */

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  // Two years HSTS; browsers ignore it on plain HTTP, so it is safe to always send.
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains'
};

const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://www.googletagmanager.com https://www.google-analytics.com",
  "style-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com https://analytics.google.com",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

export const SECURITY_HEADER_NAMES = Object.freeze([
  ...Object.keys(SECURITY_HEADERS),
  'Content-Security-Policy-Report-Only'
]);

/**
 * Adds the security headers to a response without overriding headers that the
 * route already set explicitly.
 * @param {import('http').ServerResponse} res
 * @param {{ cspReportOnly?: boolean }} [options]
 */
export function installSecurityHeaders(res, options = {}) {
  const cspReportOnly = options.cspReportOnly !== false;

  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!res.getHeader(name)) res.setHeader(name, value);
  }
  if (cspReportOnly && !res.getHeader('Content-Security-Policy-Report-Only')) {
    res.setHeader('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY);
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

export { CSP_REPORT_ONLY };
