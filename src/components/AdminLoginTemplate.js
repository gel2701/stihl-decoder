/**
 * Central administrator login page for internal STIHLDecoder dashboards.
 *
 * The form posts the password over HTTPS to the shared /admin/login route.
 * It never contains or displays the administrator key and is excluded from
 * analytics and search indexing by the server.
 */

export const ADMIN_LOGIN_TITLE = 'Beheerder inloggen | STIHLDecoder';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

export function renderAdminLoginHtml({
  statusCode = 200,
  errorMessage = '',
  nextPath = '/admin/video-commerce',
  csrfToken = '',
  configured = true
} = {}) {
  const isError = Boolean(errorMessage);
  const isUnavailable = !configured;
  const badge = isUnavailable ? 'Tijdelijk niet beschikbaar' : 'Beveiligd beheer';
  const badgeClasses = isUnavailable
    ? 'bg-red-500/15 text-red-300 border-red-500/30'
    : 'bg-orange-500/20 text-orange-300 border-orange-500/30';
  const formDisabled = isUnavailable || !csrfToken;

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <meta name="referrer" content="same-origin">
  <title>${escapeHtml(ADMIN_LOGIN_TITLE)}</title>
  <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#admin-login-main">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto flex items-center justify-between gap-3">
      <a href="/" class="inline-flex min-w-0 items-center gap-3 rounded-lg" aria-label="STIHLDecoder.nl home">
        <span class="w-10 h-10 shrink-0 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30" aria-hidden="true">S</span>
        <span class="min-w-0">
          <span class="block text-base sm:text-lg font-black tracking-tight text-white leading-tight">STIHLDecoder<span class="text-orange-400">.nl</span></span>
          <span class="block text-2xs text-gray-400">Onafhankelijke STIHL machine-identificatie</span>
        </span>
      </a>
      <img src="/favicon-192x192.png" alt="STIHLDecoder.nl logo" width="40" height="40" class="w-10 h-10 rounded-lg border border-orange-500/30 bg-gray-950">
    </div>
  </header>

  <main id="admin-login-main" class="flex-1 w-full flex items-center justify-center px-4 py-10">
    <section class="w-full max-w-md bg-gray-900 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-5" aria-labelledby="admin-login-title">
      <div class="space-y-2">
        <span class="inline-block text-2xs font-mono uppercase tracking-wide px-2.5 py-0.5 rounded border ${badgeClasses}">${escapeHtml(badge)}</span>
        <h1 id="admin-login-title" class="text-2xl font-black tracking-tight text-white">Inloggen op het beheer</h1>
        <p class="text-xs text-gray-400">Voer het beheerderswachtwoord in om verder te gaan naar het interne dashboard.</p>
      </div>

      ${isError ? `<p role="alert" class="rounded-xl border ${statusCode === 429 ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : 'border-red-500/40 bg-red-500/10 text-red-200'} px-3 py-2.5 text-xs" data-admin-login-error>${escapeHtml(errorMessage)}</p>` : ''}

      ${isUnavailable ? `<p class="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200">De beheeromgeving is op deze server niet geconfigureerd. Neem contact op met de beheerder.</p>` : ''}

      <form method="POST" action="/admin/login" autocomplete="on" class="space-y-4" data-admin-login-form>
        <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
        <input type="hidden" name="next" value="${escapeHtml(nextPath)}">

        <label class="block space-y-2 text-xs" for="admin-username">
          <span class="block font-semibold text-gray-300">Gebruiker</span>
          <input id="admin-username" name="username" type="text" value="beheerder" autocomplete="username" readonly class="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-gray-300 text-sm">
        </label>

        <label class="block space-y-2 text-xs" for="admin-password">
          <span class="block font-semibold text-gray-300">Beheerderswachtwoord</span>
          <input id="admin-password" name="password" type="password" autocomplete="current-password" required autofocus ${formDisabled ? 'disabled' : ''} class="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70" placeholder="Voer wachtwoord in" aria-describedby="admin-password-note">
        </label>
        <p id="admin-password-note" class="text-2xs text-gray-500">Je wachtwoord wordt versleuteld via HTTPS verstuurd en niet in deze pagina opgeslagen.</p>

        <button type="submit" ${formDisabled ? 'disabled style="opacity:.55;cursor:not-allowed;"' : ''} class="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition" data-admin-login-submit>Inloggen</button>
      </form>

      <div class="border-t border-gray-800 pt-4 flex flex-wrap items-center justify-between gap-2 text-2xs text-gray-500">
        <a href="/" class="text-orange-400 hover:text-orange-300 font-semibold">← Terug naar STIHLDecoder.nl</a>
        <span>Beveiligde verbinding · sessie verloopt automatisch</span>
      </div>
    </section>
  </main>

  <footer class="border-t border-gray-800/80 py-5 text-center text-2xs text-gray-500">
    STIHLDecoder.nl — intern beheer · niet openbaar
  </footer>
</body>
</html>`;
}
