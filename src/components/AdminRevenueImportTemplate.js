/**
 * src/components/AdminRevenueImportTemplate.js
 *
 * Wave 9B — Protected Admin Revenue CSV Import UI (Amazon Associates & eBay EPN)
 *
 * Fail-closed behind `ADMIN_AUDIT_KEY` / `INTERNAL_DASHBOARD_KEY`.
 * Provides a non-mutating dry-run Preview before committing CSV data into the
 * persistent Render/local Commission Ledger.
 */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderAdminRevenueImportAuthGateHtml({ statusCode = 401, message = 'Beheerderssleutel vereist.' } = {}) {
  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <title>${statusCode} Beheerderstoegang — Omzetimport | STIHLDecoder</title>
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex items-center justify-center p-4 font-sans">
  <main class="max-w-md w-full bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
    <div class="space-y-1">
      <span class="text-2xs font-mono uppercase tracking-wide px-2.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">${statusCode} Afgeschermd</span>
      <h1 class="text-xl font-bold text-white pt-1">Omzet- &amp; Commissieimport (Beheer)</h1>
      <p class="text-xs text-gray-300">${escapeHtml(message)}</p>
    </div>
    ${statusCode === 401 ? `
    <form id="adminAuthForm" class="space-y-3">
      <label class="block space-y-1 text-xs">
        <span class="text-gray-300 font-semibold">Beheerderssleutel (ADMIN_AUDIT_KEY)</span>
        <input id="adminKeyInput" type="password" autocomplete="current-password" required class="w-full px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70" placeholder="Voer sleutel in">
      </label>
      <p id="authError" class="text-xs text-red-400 hidden"></p>
      <button type="submit" class="w-full px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition">Ontgrendel omzetimport →</button>
    </form>
    <script>
      (function () {
        var form = document.getElementById('adminAuthForm');
        if (!form) return;
        form.addEventListener('submit', async function (e) {
          e.preventDefault();
          var key = (document.getElementById('adminKeyInput')?.value || '').trim();
          var err = document.getElementById('authError');
          if (!key) return;
          try {
            var res = await fetch('/api/admin/revenue-import/status', { headers: { 'x-admin-key': key } });
            if (!res.ok) {
              err.textContent = 'Ongeldige beheerderssleutel (' + res.status + ').';
              err.classList.remove('hidden');
              return;
            }
            window.location.href = '/admin/revenue-import/?key=' + encodeURIComponent(key);
          } catch (_) {
            err.textContent = 'Verbindingsfout bij controleren van sleutel.';
            err.classList.remove('hidden');
          }
        });
      })();
    </script>
    ` : ''}
    <a href="/database-monitor/" class="inline-block text-xs text-orange-400 hover:underline">← Terug naar publieke Database Monitor</a>
  </main>
</body>
</html>`;
}

export function renderAdminRevenueImportHtml({ summary = {}, initialKey = '', storagePersistent = false, ledgerPath = '' } = {}) {
  const overall = summary.overall || {};
  const coverageEntries = Object.values(summary.coverage_by_provider_marketplace || {});
  const recentImports = Array.isArray(summary.imports) ? summary.imports : [];

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <title>Omzet- &amp; Commissieimport (Beheer) | STIHLDecoder</title>
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <header class="border-b border-gray-800 bg-gray-900/90 sticky top-0 z-40">
    <div class="max-w-5xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <span class="text-2xs font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30">Intern Beheer · noindex</span>
        <h1 class="text-xl font-bold text-white mt-1">Commissie- &amp; Omzetimport (Amazon Associates &amp; eBay EPN)</h1>
      </div>
      <div class="flex items-center gap-3 text-xs">
        <a href="/database-monitor/#revenue-conversion-dashboard" class="text-orange-400 hover:underline">Database Monitor →</a>
        <a href="/" class="text-gray-400 hover:text-white">Home</a>
      </div>
    </div>
  </header>

  <main class="max-w-5xl mx-auto px-4 py-6 w-full space-y-6">
    <section class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
      <div class="bg-gray-900 border border-gray-800 rounded-xl p-3">
        <span class="text-2xs text-gray-400 block">Status &amp; Bevestigde Commissie</span>
        <span class="text-lg font-black text-white font-mono">${escapeHtml(overall.display_commission || 'Onbekend')}</span>
        <span class="text-3xs text-gray-400 block">${escapeHtml(overall.data_status || 'UNKNOWN_NO_REPORT')}</span>
      </div>
      <div class="bg-gray-900 border border-gray-800 rounded-xl p-3">
        <span class="text-2xs text-gray-400 block">Bevestigde verkopen / Openstaand</span>
        <span class="text-lg font-black text-white font-mono">${escapeHtml(overall.display_sales || 'Onbekend')}</span>
        <span class="text-3xs text-gray-400 block">Pending: ${overall.pending_items ?? 'Onbekend'} · Niet verzonden: ${overall.ordered_unshipped_items ?? 'Onbekend'}</span>
      </div>
      <div class="bg-gray-900 border border-gray-800 rounded-xl p-3">
        <span class="text-2xs text-gray-400 block">Retouren &amp; Correcties</span>
        <span class="text-lg font-black text-white font-mono">${overall.cancelled_or_returned_items ?? 'Onbekend'}</span>
        <span class="text-3xs text-gray-400 block">Neg. correcties: ${overall.negative_adjustments_eur != null ? `€${Number(overall.negative_adjustments_eur).toFixed(2)}` : 'Onbekend'}</span>
      </div>
      <div class="bg-gray-900 border border-gray-800 rounded-xl p-3">
        <span class="text-2xs text-gray-400 block">Opslag (Render Disk)</span>
        <span class="text-sm font-bold ${storagePersistent ? 'text-emerald-300' : 'text-amber-300'}">${storagePersistent ? 'Persistent disk actief' : 'Lokale opslag'}</span>
        <span class="text-3xs text-gray-400 block truncate" title="${escapeHtml(ledgerPath)}">${escapeHtml(ledgerPath)}</span>
      </div>
    </section>

    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-lg font-bold text-white">1. CSV-rapportage voorvertonen vóór verwerking</h2>
        <span class="text-2xs text-gray-400">Preview wijzigt het grootboek niet</span>
      </div>

      <form id="revenueImportForm" class="space-y-4 text-xs">
        <input type="hidden" id="sessionAdminKey" value="${escapeHtml(initialKey)}">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <label class="space-y-1 block">
            <span class="text-gray-300 font-semibold">Provider</span>
            <select id="csvProvider" class="w-full px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white">
              <option value="amazon">Amazon Associates</option>
              <option value="ebay">eBay Partner Network (EPN)</option>
            </select>
          </label>
          <label class="space-y-1 block">
            <span class="text-gray-300 font-semibold">Marketplace</span>
            <select id="csvMarketplace" class="w-full px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white">
              <option value="">Automatisch detecteren</option>
              <option value="amazon.nl">amazon.nl</option>
              <option value="amazon.de">amazon.de</option>
              <option value="ebay.nl">ebay.nl</option>
              <option value="ebay.de">ebay.de</option>
            </select>
          </label>
          <label class="space-y-1 block">
            <span class="text-gray-300 font-semibold">Valuta (optioneel)</span>
            <select id="csvCurrency" class="w-full px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white">
              <option value="">Automatisch / uit CSV</option>
              <option value="EUR">EUR (€)</option>
              <option value="USD">USD ($)</option>
              <option value="GBP">GBP (£)</option>
            </select>
          </label>
          <label class="space-y-1 block">
            <span class="text-gray-300 font-semibold">FX naar EUR (indien niet-EUR)</span>
            <input id="csvFxRate" type="number" step="0.0001" min="0" placeholder="bijv. 0.92" class="w-full px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white">
          </label>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <label class="space-y-1 block">
            <span class="text-gray-300 font-semibold">Kies officieel CSV-bestand</span>
            <input id="csvFileInput" type="file" accept=".csv,.txt,text/csv" class="w-full text-xs text-gray-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-gray-800 file:text-white hover:file:bg-gray-700">
          </label>
          <label class="flex items-center gap-2 text-gray-300 pb-2">
            <input id="replaceOverlaps" type="checkbox" checked class="rounded bg-gray-950 border-gray-700 text-orange-500">
            <span>Vervang overlappende periode-aggregaten automatisch</span>
          </label>
        </div>

        <label class="space-y-1 block">
          <span class="text-gray-300 font-semibold">Of plak CSV-inhoud rechtstreeks</span>
          <textarea id="csvTextarea" rows="7" class="w-full px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-gray-100 font-mono text-2xs" placeholder="Plak hier het officiële Amazon Associates- of eBay EPN-CSV-bestand..."></textarea>
        </label>

        <div class="flex flex-wrap gap-3">
          <button type="button" id="previewBtn" class="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold transition">2. Preview genereren</button>
          <button type="button" id="commitBtn" disabled class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold transition">3. Definitief verwerken →</button>
        </div>
      </form>

      <div id="previewResultBox" class="hidden rounded-xl border border-gray-800 bg-gray-950/90 p-4 space-y-3 text-xs"></div>
      <div id="commitResultBox" class="hidden rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-4 text-xs text-emerald-200"></div>
    </section>

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs">
      <h2 class="text-base font-bold text-white">Rapportagedekking per provider &amp; marketplace</h2>
      ${coverageEntries.length > 0 ? `
        <div class="overflow-x-auto">
          <table class="w-full text-left">
            <thead>
              <tr class="text-2xs uppercase text-gray-400 border-b border-gray-800">
                <th class="pb-2 pr-3">Provider</th>
                <th class="pb-2 pr-3">Marketplace</th>
                <th class="pb-2 pr-3">Periode</th>
                <th class="pb-2 pr-3">Regels</th>
                <th class="pb-2 pr-3">Valuta</th>
                <th class="pb-2">Lifecycle</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-800">
              ${coverageEntries.map((c) => `
                <tr>
                  <td class="py-2 pr-3 font-mono text-white">${escapeHtml(c.provider)}</td>
                  <td class="py-2 pr-3 text-orange-300 font-semibold">${escapeHtml(c.marketplace)}</td>
                  <td class="py-2 pr-3 font-mono text-gray-300">${escapeHtml(c.earliest_date || '?')} t/m ${escapeHtml(c.latest_date || '?')}</td>
                  <td class="py-2 pr-3 font-mono">${escapeHtml(c.entry_count)}</td>
                  <td class="py-2 pr-3 font-mono">${escapeHtml((c.currencies || []).join(', '))}</td>
                  <td class="py-2 text-2xs text-gray-400">${escapeHtml(JSON.stringify(c.lifecycle_counts || {}))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : '<p class="text-gray-400">Nog geen officiële commissierapportages geïmporteerd. Status toont Onbekend.</p>'}

      ${recentImports.length > 0 ? `
        <h3 class="text-xs font-bold uppercase tracking-wide text-gray-400 pt-3">Laatste importacties (alleen beheerder)</h3>
        <ul class="space-y-1 text-2xs font-mono text-gray-300">
          ${recentImports.map((imp) => `<li>${escapeHtml(imp.imported_at)} · ${escapeHtml(imp.provider)} · ${escapeHtml(imp.filename || 'inline.csv')} · +${imp.rows_added ?? 0} nieuw / ~${imp.rows_updated ?? 0} gewijzigd / =${imp.rows_skipped_duplicate ?? 0} dup</li>`).join('')}
        </ul>
      ` : ''}
    </section>

    <details open class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-revenue-setup-guide="wave9c">
      <summary class="cursor-pointer font-bold text-white flex items-center justify-between gap-2 select-none">
        <span>Beheerdershandleiding: ADMIN_AUDIT_KEY op Render &amp; officiële CSV-export (Amazon / eBay EPN)</span>
        <span class="text-2xs font-mono text-orange-400">Wave 9C Handleiding</span>
      </summary>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-gray-800 text-gray-300 leading-relaxed">
        <div class="bg-gray-950/80 border border-gray-800 rounded-xl p-4 space-y-2">
          <h3 class="font-bold text-white">1. Eenmalige Render-instelling (ADMIN_AUDIT_KEY)</h3>
          <ol class="list-decimal pl-5 space-y-1">
            <li>Open het <strong>Render Dashboard</strong> → selecteer de webservice <code class="text-orange-300">stihl-decoder</code> → tabblad <strong>Environment</strong>.</li>
            <li>Klik op <strong>Add Environment Variable</strong> met sleutel <code class="text-orange-300 font-bold">ADMIN_AUDIT_KEY</code> en een sterk willekeurig geheim (minimaal 32 tekens, geen spaties).</li>
            <li>(Optioneel voor interne monitorroutes) voeg tevens <code class="text-orange-300">INTERNAL_DASHBOARD_KEY</code> toe.</li>
            <li>Klik op <strong>Save Changes</strong>; Render herstart met persistente opslag op <code class="text-gray-200">/var/data</code> (<code>partner_revenue_ledger.json</code> blijft bewaard tussen deploys).</li>
            <li>Bezoek daarna <code class="text-orange-300">/admin/revenue-import/</code> met beheersleutel via <code class="text-gray-200">x-admin-key</code> header, Bearer-token of het beveiligde sessieformulier. Deel deze pagina of sleutel nooit openbaar.</li>
          </ol>
        </div>
        <div class="bg-gray-950/80 border border-gray-800 rounded-xl p-4 space-y-2">
          <h3 class="font-bold text-white">2. Officiële CSV-rapportages exporteren &amp; verifiëren</h3>
          <ul class="list-disc pl-5 space-y-1">
            <li><strong>Amazon Associates</strong> (<code class="text-gray-200">amazon.nl</code> tag <code>srihldecoder2-21</code> / <code class="text-gray-200">amazon.de</code> tag <code>srihldecode00-21</code>): open <em>Associates Central → Reports → Orders / Earnings Report</em> → exporteer als CSV en kies bij import respectievelijk markt <strong>NL</strong> of <strong>DE</strong>.</li>
            <li><strong>eBay Partner Network (EPN)</strong> (campagnes <code class="text-gray-200">1346-53482-19255-0</code> NL / <code class="text-gray-200">707-53477-19255-0</code> DE): open <em>EPN Portal → Reports → Transaction Detail / Earnings</em> → exporteer als CSV.</li>
            <li><strong>Veilige workflow</strong>: klik altijd eerst op <em>Preview genereren</em>. Gedeeltelijk overlappende periodeaggregaten (zoals <code>1–30 nov</code> vs <code>25 nov–10 dec</code>) en dubbeltelling met detailregels worden automatisch geblokkeerd zonder dataverlies.</li>
            <li><strong>CLI-alternatief</strong>: <code class="text-2xs text-gray-200 block mt-1 bg-gray-900 p-2 rounded">node scripts/import_commission_report.mjs --provider=amazon --market=NL --file=rapport.csv --dry-run</code></li>
          </ul>
        </div>
      </div>
    </details>
  </main>

  <script>
    (function () {
      var fileInput = document.getElementById('csvFileInput');
      var textarea = document.getElementById('csvTextarea');
      var previewBtn = document.getElementById('previewBtn');
      var commitBtn = document.getElementById('commitBtn');
      var previewBox = document.getElementById('previewResultBox');
      var commitBox = document.getElementById('commitResultBox');
      var filename = 'handmatig.csv';

      fileInput?.addEventListener('change', async function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        filename = file.name;
        textarea.value = await file.text();
        commitBtn.disabled = true;
      });

      textarea?.addEventListener('input', function () {
        commitBtn.disabled = true;
      });

      function buildPayload() {
        var currency = document.getElementById('csvCurrency').value || null;
        var fxVal = parseFloat(document.getElementById('csvFxRate').value || '');
        var fxRatesToEur = (currency && currency !== 'EUR' && fxVal > 0) ? { [currency]: fxVal } : null;
        return {
          provider: document.getElementById('csvProvider').value,
          marketplace: document.getElementById('csvMarketplace').value || null,
          currency: currency,
          fxRatesToEur: fxRatesToEur,
          replaceOverlappingPeriods: Boolean(document.getElementById('replaceOverlaps').checked),
          filename: filename,
          csvText: textarea.value
        };
      }

      async function callEndpoint(url) {
        var key = document.getElementById('sessionAdminKey').value;
        var res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-key': key },
          body: JSON.stringify(buildPayload())
        });
        var data = await res.json();
        if (!res.ok) throw new Error(data.error || ('Fout ' + res.status));
        return data;
      }

      function esc(v) {
        return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      }

      previewBtn?.addEventListener('click', async function () {
        commitBox.classList.add('hidden');
        previewBox.classList.remove('hidden');
        previewBox.textContent = 'Preview berekenen...';
        try {
          var p = await callEndpoint('/api/admin/revenue-import/preview');
          var conflicts = Array.isArray(p.overlap_conflicts) ? p.overlap_conflicts : [];
          var conflictHtml = conflicts.map(function (c) {
            return '<div class="p-2.5 rounded bg-red-950/60 border border-red-500/40 text-red-200 font-semibold">' + esc((c.code ? c.code + ': ' : '') + (c.message || 'Overlapconflict gedetecteerd')) + '</div>';
          }).join('');
          var warnHtml = (p.warnings || []).map(function (w) {
            return '<div class="p-2 rounded bg-amber-950/50 border border-amber-500/30 text-amber-200">' + esc(w.message || w.type) + '</div>';
          }).join('');
          var rowsHtml = (p.sample_rows || []).map(function (r) {
            return '<tr><td class="py-1 pr-2 font-mono">' + esc(r.date || '-') + '</td><td class="py-1 pr-2">' + esc(r.marketplace || '-') + '</td><td class="py-1 pr-2 font-mono">' + esc(r.transaction_id || '-') + '</td><td class="py-1 pr-2">' + esc(r.status) + '</td><td class="py-1 pr-2">' + esc(r.confirmed_items) + '/' + esc(r.ordered_items) + '</td><td class="py-1 font-mono">' + esc(r.currency) + ' ' + esc(r.original_commission) + '</td></tr>';
          }).join('');
          var blockedBanner = p.blocked
            ? '<div class="p-2.5 rounded bg-red-950/70 border border-red-500/50 text-red-100 font-bold">Import geblokkeerd: voorkom verlies van historische omzet of dubbeltelling. Verwerking uitgeschakeld.</div>'
            : '';
          previewBox.innerHTML =
            '<div class="font-bold text-white">' + (p.blocked ? 'Preview geblokkeerd (' + esc(p.provider) + ')' : 'Preview gereed (' + esc(p.provider) + ')') + '</div>' +
            blockedBanner +
            conflictHtml +
            '<div class="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono">' +
              '<div class="p-2 rounded bg-gray-900">Totaal: ' + esc(p.rows_total) + '</div>' +
              '<div class="p-2 rounded bg-gray-900 text-emerald-300">Nieuw: ' + esc(p.rows_new) + '</div>' +
              '<div class="p-2 rounded bg-gray-900 text-blue-300">Bijgewerkt: ' + esc(p.rows_updated) + '</div>' +
              '<div class="p-2 rounded bg-gray-900 text-gray-400">Dubbel overgeslagen: ' + esc(p.rows_skipped_duplicate) + '</div>' +
              '<div class="p-2 rounded bg-gray-900 text-amber-300">Overlap vervangen: ' + esc(p.rows_superseded_overlap) + '</div>' +
            '</div>' +
            '<div>Geprojecteerde bevestigde commissie: <strong>' + esc(p.projected_overall?.display_commission || 'Onbekend') + '</strong> (' + esc(p.projected_overall?.display_sales || '0') + ' st.)</div>' +
            warnHtml +
            (rowsHtml ? '<table class="w-full text-2xs"><thead><tr class="text-gray-400 border-b border-gray-800"><th class="text-left pr-2">Datum</th><th class="text-left pr-2">Markt</th><th class="text-left pr-2">ID</th><th class="text-left pr-2">Status</th><th class="text-left pr-2">Bev./Best.</th><th class="text-left">Commissie</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' : '');
          commitBtn.disabled = Boolean(p.blocked) || Number(p.rows_total || 0) <= 0;
        } catch (err) {
          previewBox.innerHTML = '<span class="text-red-400 font-bold">Preview mislukt: ' + esc(err.message) + '</span>';
          commitBtn.disabled = true;
        }
      });

      commitBtn?.addEventListener('click', async function () {
        commitBtn.disabled = true;
        commitBox.classList.remove('hidden');
        commitBox.textContent = 'Importeren naar persistent grootboek...';
        try {
          var res = await callEndpoint('/api/admin/revenue-import/commit');
          commitBox.innerHTML = 'Import voltooid (' + esc(res.status) + '): +' + esc(res.rows_added) + ' nieuw, ~' + esc(res.rows_updated) + ' bijgewerkt, =' + esc(res.rows_skipped_duplicate) + ' duplicaten overgeslagen. Bevestigde commissie: <strong>' + esc(res.summary?.overall?.display_commission || 'Onbekend') + '</strong>.';
        } catch (err) {
          commitBox.innerHTML = '<span class="text-red-400">Import mislukt: ' + esc(err.message) + '</span>';
        }
      });
    })();
  </script>
</body>
</html>`;
}
