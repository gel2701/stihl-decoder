/**
 * German rendering for the central start-problem diagnosis page.
 * URL: /de/ratgeber/stihl-motorsaege-springt-nicht-an/
 */

import { PRIMARY_ORIGIN } from '../../config.js';
import { buildGermanJsonLd, renderGermanBreadcrumbs, renderGermanDocument } from './GermanLayout.js';
import { renderChainsawStartDiagnosisHtml } from '../ChainsawStartDiagnosis.js';
import {
  appendInstructionVideoJsonLd,
  INSTRUCTION_VIDEO_START_CAUSES_KEY,
  INSTRUCTION_VIDEO_COLD_WARM_START_KEY
} from '../InstructionVideo.js';
import { escapeHtml } from '../../i18n/index.js';
import { deStartGuide, DE_START_GUIDE_PATH, DE_START_GUIDE_NEUTRAL_PATH } from '../../content/guides/de/startGuide.js';

function renderFaqHtml(faq) {
  return (faq || []).map((item, index) => `
    <div class="bg-gray-950/70 border border-gray-800 rounded-xl p-4 space-y-1.5" data-de-faq-item="${index}">
      <h3 class="text-sm font-bold text-white">${escapeHtml(item.question)}</h3>
      <p class="text-xs text-gray-300 leading-relaxed">${escapeHtml(item.answer)}</p>
    </div>`).join('');
}

export function renderGermanStartGuidePageHtml(database = {}, baseUrl = PRIMARY_ORIGIN, options = {}) {
  const path = DE_START_GUIDE_PATH;
  const url = `${PRIMARY_ORIGIN}${path}`;
  const breadcrumbs = [
    { name: 'Startseite', path: '/de/' },
    { name: 'Störungssuche', path: '/de/stoerungen/' },
    { name: 'Motorsäge springt nicht an', path }
  ];

  const jsonLdData = buildGermanJsonLd({
    path,
    name: deStartGuide.title,
    description: deStartGuide.metaDescription,
    breadcrumbs
  });
  jsonLdData['@graph'].push({
    '@type': 'TechArticle',
    '@id': `${url}#article`,
    headline: deStartGuide.title,
    description: deStartGuide.metaDescription,
    inLanguage: 'de-DE',
    mainEntityOfPage: { '@id': `${url}#webpage` },
    datePublished: '2026-12-24',
    dateModified: deStartGuide.lastReviewed,
    author: { '@type': 'Organization', name: 'STIHLDecoder', url: `${PRIMARY_ORIGIN}/de/` },
    publisher: { '@type': 'Organization', name: 'STIHLDecoder', url: `${PRIMARY_ORIGIN}/` },
    about: [
      { '@type': 'Thing', name: 'STIHL Motorsäge springt nicht an' },
      { '@type': 'Thing', name: 'Startprobleme bei Motorsägen' },
      { '@type': 'Thing', name: 'STIHL Motorsäge kalt und warm starten' }
    ]
  });
  jsonLdData['@graph'].push({
    '@type': 'FAQPage',
    '@id': `${url}#faq`,
    inLanguage: 'de-DE',
    mainEntity: deStartGuide.faq.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer }
    }))
  });
  appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_START_CAUSES_KEY, locale: 'de-DE' });
  appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_COLD_WARM_START_KEY, locale: 'de-DE' });

  const diagnosisHtml = renderChainsawStartDiagnosisHtml({
    locale: 'de-DE',
    database,
    pagePath: path,
    modelSlug: options.modelSlug || options.model || '',
    variant: options.variant || '',
    symptom: options.symptom || ''
  });

  const bodyHtml = `
    ${renderGermanBreadcrumbs(breadcrumbs)}

    <header class="space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">Ratgeber</span>
        <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-gray-800 text-gray-300 border border-gray-700">Interaktive Diagnose</span>
        <span class="text-xs text-gray-400">Zuletzt geprüft: ${escapeHtml(deStartGuide.lastReviewed)}</span>
      </div>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">STIHL Motorsäge springt nicht an? Ursachen und Lösungen</h1>
      <p class="text-sm text-gray-300 leading-relaxed max-w-4xl">${escapeHtml(deStartGuide.metaDescription)}</p>
      <p class="text-xs text-gray-400 leading-relaxed max-w-4xl">${escapeHtml(deStartGuide.videoNote)}</p>
    </header>

    <article class="space-y-8 text-sm text-gray-300 leading-relaxed">
      <section id="kurzantwort" class="bg-gradient-to-r from-orange-950/30 via-gray-900 to-gray-900 border border-orange-500/40 rounded-2xl p-5 sm:p-8 space-y-3">
        <h2 class="text-base sm:text-lg font-bold text-white uppercase tracking-wider">Kurzantwort</h2>
        <p class="text-xs sm:text-sm text-gray-200 leading-relaxed">${escapeHtml(deStartGuide.shortAnswer)}</p>
        <a href="#diagnose" class="inline-flex items-center gap-2 text-xs font-bold text-orange-400 hover:underline min-h-[44px]">Zur interaktiven Diagnosehilfe →</a>
      </section>

      ${diagnosisHtml}

      <section id="startvorgang" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 sm:p-8 space-y-4 scroll-mt-24">
        <h2 class="text-xl font-bold text-white">Kaltstart und Warmstart: Modellunterschiede bei STIHL Motorsägen</h2>
        <p class="text-xs sm:text-sm text-gray-300">Die Startprozedur ist nicht bei jeder STIHL Motorsäge gleich. Entscheidend sind Modell, Generation und Bedienungselemente wie Choke, Primer, Dekompressionsventil oder Startautomatik. Folge immer der Anleitung deiner konkreten Maschine.</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          ${deStartGuide.modelDifferences.map((item) => `
            <div class="bg-gray-950/70 border border-gray-800 rounded-xl p-4 space-y-1.5">
              <h3 class="text-sm font-bold text-orange-400">${escapeHtml(item.title)}</h3>
              <p class="text-xs text-gray-300 leading-relaxed">${escapeHtml(item.text)}</p>
            </div>`).join('')}
        </div>
      </section>

      <section id="sicherheitsgrenzen" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 sm:p-8 space-y-3 scroll-mt-24">
        <h2 class="text-xl font-bold text-white">Was du selbst prüfen darfst – und was nicht</h2>
        <p class="text-xs sm:text-sm text-gray-300">Die Diagnosehilfe beschränkt sich bewusst auf sichere Sicht- und Bedienprüfungen. Riskante Testmethoden und Eingriffe in Motor, Auspuff oder Elektronik gehören in die Werkstatt.</p>
        <ul class="space-y-2 list-disc list-inside text-xs sm:text-sm text-gray-300">
          ${deStartGuide.safetyBoundaries.map((item) => `<li class="leading-relaxed">${escapeHtml(item)}</li>`).join('')}
        </ul>
      </section>

      <section id="fachhaendler" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 sm:p-8 space-y-3 scroll-mt-24">
        <h2 class="text-xl font-bold text-white">Wann zur Motorsäge der Fachhändler kommen sollte</h2>
        <ul class="space-y-2 list-disc list-inside text-xs sm:text-sm text-gray-300">
          ${deStartGuide.dealerWhen.map((item) => `<li class="leading-relaxed">${escapeHtml(item)}</li>`).join('')}
        </ul>
      </section>

      <section id="quellen" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 sm:p-8 space-y-3 scroll-mt-24">
        <h2 class="text-xl font-bold text-white">Quellen und Grenzen</h2>
        <p class="text-xs sm:text-sm text-gray-300 leading-relaxed">${escapeHtml(deStartGuide.sourcesNote)}</p>
        <p class="text-xs text-gray-400 leading-relaxed">${escapeHtml(deStartGuide.affiliateNote)}</p>
      </section>

      <section id="faq" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 sm:p-8 space-y-4 scroll-mt-24">
        <h2 class="text-xl font-bold text-white">Häufige Fragen zu Startproblemen bei STIHL Motorsägen</h2>
        <div class="space-y-3">${renderFaqHtml(deStartGuide.faq)}</div>
      </section>

      <nav id="weiterlesen" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 sm:p-8 space-y-3" aria-label="Weiterführende Seiten">
        <h2 class="text-xs font-mono uppercase tracking-widest text-gray-400 font-bold">Weiterführende Seiten</h2>
        <div class="flex flex-wrap gap-3 text-xs">
          <a href="/de/modelle/" class="px-3 py-1.5 rounded-lg bg-gray-950 border border-gray-800 text-orange-400 hover:border-orange-500/50 hover:underline min-h-[44px] inline-flex items-center">→ Modellsuche und Ersatzteile</a>
          <a href="/de/stoerungen/" class="px-3 py-1.5 rounded-lg bg-gray-950 border border-gray-800 text-orange-400 hover:border-orange-500/50 hover:underline min-h-[44px] inline-flex items-center">→ Störungssuche</a>
          <a href="/de/maschinenpass/" class="px-3 py-1.5 rounded-lg bg-gray-950 border border-gray-800 text-orange-400 hover:border-orange-500/50 hover:underline min-h-[44px] inline-flex items-center">→ Maschinenpass</a>
          <a href="/de/seriennummer/" class="px-3 py-1.5 rounded-lg bg-gray-950 border border-gray-800 text-orange-400 hover:border-orange-500/50 hover:underline min-h-[44px] inline-flex items-center">→ Seriennummern-Decoder</a>
        </div>
        <p class="text-2xs text-gray-500">Niederländische Fassung dieser Seite: <a href="${escapeHtml(DE_START_GUIDE_NEUTRAL_PATH)}" hreflang="nl-NL" lang="nl" class="text-orange-400 hover:underline">Kettingzaag start niet</a></p>
      </nav>
    </article>`;

  return renderGermanDocument({
    title: `${deStartGuide.title} | STIHLDecoder`,
    description: deStartGuide.metaDescription,
    path,
    neutralPath: DE_START_GUIDE_NEUTRAL_PATH,
    bodyHtml,
    jsonLdData,
    existsInBothLanguages: true
  });
}
