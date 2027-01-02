/**
 * Data-Driven Substantive Guide Page SSR Template for STIHLDecoder.nl
 * Phase 49B — Knowledge Base Content Rebuild
 */

import { PRIMARY_ORIGIN } from '../config.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { renderSeoMeta } from './SeoMeta.js';
import { buildStructuredData } from './StructuredData.js';
import {
  appendInstructionVideoJsonLd,
  renderInstructionVideoTriggerHtml,
  INSTRUCTION_VIDEO_START_CAUSES_KEY,
  INSTRUCTION_VIDEO_COLD_WARM_START_KEY
} from './InstructionVideo.js';
import { renderChainsawStartDiagnosisHtml } from './ChainsawStartDiagnosis.js';
import { isDeIndexApproved } from '../i18n/dePublication.js';
import { getStructuredGuide } from '../content/guides/index.js';
import { resolveGuideSource, getDeclaredSourceId } from '../guideSourceResolver.js';
import { renderAffiliateDisclosureHtml } from '../affiliate/AffiliateDisclosure.js';
import { AffiliateOfferResolver, defaultResolverInstance } from '../affiliate/AffiliateOfferResolver.js';
import { withAffiliateAttribution } from '../affiliate/Attribution.js';

const escapeOffer = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function resolveGuideOffers(parts) {
  return parts.map(part => {
    const partNumber = part.stihl_part_number.replace(/\s+/g, '');
    const offers = AffiliateOfferResolver.resolveOffers({ partNumber });
    const active = defaultResolverInstance.verifiedRegistry?.getActiveOffer?.(partNumber);
    const offer = offers.find(candidate => {
      if (candidate?.provider !== 'amazon' || candidate.part_number !== partNumber || typeof candidate.url !== 'string') return false;
      let url;
      try { url = new URL(candidate.url); } catch { return false; }
       const expectedTag = defaultResolverInstance.amazonProvider?.getAssociateTag?.(candidate.marketplace);
       if (url.protocol !== 'https:' || !['amazon.nl', 'amazon.de', 'amazon.com'].includes(url.hostname) || url.hostname !== candidate.marketplace || !expectedTag || url.searchParams.getAll('tag').length !== 1 || url.searchParams.get('tag') !== expectedTag) return false;
      if (candidate.link_type === 'DIRECT_ASIN') {
        return Boolean(active && candidate.is_verified === true && candidate.asin === active.asin && url.pathname === `/dp/${active.asin}` && url.hostname === active.marketplace);
      }
      return candidate.link_type === 'SEARCH_FALLBACK' && candidate.asin == null && candidate.is_verified === false && url.pathname === '/s' && Boolean(url.searchParams.get('k'));
    });
    return { part, offer };
  });
}

/**
 * Safely formats a locator object or string for human display.
 * Avoids rendering "[object Object]".
 */
export function formatLocator(locator) {
  if (!locator) return '';
  if (typeof locator === 'string') return locator.trim();
  if (typeof locator === 'object') {
    const parts = [];
    if (locator.page !== undefined && locator.page !== null && locator.page !== '') {
      parts.push(`p. ${locator.page}`);
    }
    if (locator.section && typeof locator.section === 'string' && locator.section.trim()) {
      parts.push(locator.section.trim());
    }
    if (locator.heading && typeof locator.heading === 'string' && locator.heading.trim()) {
      parts.push(locator.heading.trim());
    }
    return parts.join(' · ');
  }
  return String(locator);
}

export function renderGuidePageHtml(guide, database, baseUrl = PRIMARY_ORIGIN, options = {}) {
  const canonicalUrl = `${baseUrl}/gidsen/${guide.slug}/`;
  const isSerialLocations = guide.slug === 'serienummer-locaties';
  const isStartGuide = guide.slug === 'stihl-kettingzaag-start-niet';
  const structuredGuide = getStructuredGuide(guide.slug);
  const guideToUse = structuredGuide ? { ...guide, ...structuredGuide } : guide;

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: 'Gidsen', url: '/#kennisbank' },
    { name: guideToUse.shortTitle || guideToUse.title, url: `/gidsen/${guide.slug}/` }
  ];

  const jsonLdData = buildStructuredData({
    pageType: 'guide',
    guide: guideToUse,
    breadcrumbs,
    url: canonicalUrl
  });

  const serialLocationVideoHtml = isSerialLocations
    ? `<section data-instruction-video-section="guide" aria-label="Instructievideo serienummer" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({ locale: 'nl-NL', placement: 'serial_location_guide', variant: 'card' })}
      </section>`
    : '';
  if (isSerialLocations) {
    appendInstructionVideoJsonLd(jsonLdData, { locale: 'nl-NL' });
  }
  if (isStartGuide) {
    appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_START_CAUSES_KEY, locale: 'nl-NL' });
    appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_COLD_WARM_START_KEY, locale: 'nl-NL' });
  }

  const diagnosisHtml = isStartGuide
    ? renderChainsawStartDiagnosisHtml({
      locale: 'nl-NL',
      database,
      pagePath: `/gidsen/${guide.slug}/`,
      modelSlug: options.modelSlug || options.model || '',
      variant: options.variant || '',
      symptom: options.symptom || ''
    })
    : '';

  const alternates = isStartGuide && isDeIndexApproved()
    ? { 'nl-NL': `/gidsen/${guide.slug}/`, 'de-DE': '/de/ratgeber/stihl-motorsaege-springt-nicht-an/' }
    : null;

  const seoMetaHtml = renderSeoMeta({
    title: `${guideToUse.title} | STIHLDecoder Kennisbank`,
    description: guideToUse.metaDescription || guideToUse.description,
    canonicalUrl,
    ogType: 'article',
    jsonLdData,
    alternates
  });

  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div>
          <span class="text-xl font-bold tracking-tight text-white flex items-center gap-2">
            STIHL Decoder
            <span class="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">Kennisbank</span>
          </span>
          <p class="text-xs text-gray-400">STIHLDecoder Kennisbank</p>
        </div>
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Home</a>
    </div>
  </header>

  <main id="main-content" class="max-w-4xl mx-auto px-4 py-8 flex-1 w-full space-y-8">
    ${breadcrumbsHtml}

    <header class="space-y-3">
      <div class="flex items-center gap-2">
        <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">
          Praktische Handleiding
        </span>
        <span class="text-xs text-gray-400">Bijgewerkt voor betrouwbare inspectie</span>
      </div>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        ${guideToUse.title}
      </h1>
      <p class="text-sm text-gray-300 leading-relaxed max-w-3xl">
        ${guideToUse.metaDescription || guideToUse.description}
      </p>
    </header>

    ${serialLocationVideoHtml}

    ${isSerialLocations
      ? renderSerialLocationGuideBody()
      : ((structuredGuide || guideToUse.generationModelData || guideToUse.directAnswer || guideToUse.startProcedures || guideToUse.distinctionFramework || guideToUse.resultCategories || guideToUse.sources)
        ? renderStructuredGuideBody(guideToUse, { diagnosisHtml })
        : `
        <article class="bg-gray-900 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <p class="text-sm text-gray-300 leading-relaxed">${guide.description}</p>
        </article>
      `)}

    <!-- CTA Section to Decoder -->
    <section class="bg-gray-900 border border-gray-800 p-6 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 stihl-orange-glow">
      <div class="space-y-1">
        <h3 class="text-lg font-bold text-white">Serienummer controleren?</h3>
        <p class="text-xs text-gray-400">Voer het serienummer in onze decoder in voor directe formaat- en modelanalyse.</p>
      </div>
      <a href="/#decoder" class="bg-orange-600 hover:bg-orange-500 text-white font-bold px-6 py-3 rounded-xl transition shadow-md shadow-orange-600/30 text-sm whitespace-nowrap">
        Serienummer Analyseren →
      </a>
    </section>
  </main>

  <footer class="border-t border-gray-800 bg-gray-950 py-8 text-center text-xs text-gray-500 mt-12">
    <div class="max-w-6xl mx-auto px-4 space-y-3">
      <p class="font-medium text-gray-400">STIHL Machine & Serienummer Decoder Tool</p>
      <p class="max-w-3xl mx-auto text-gray-500 text-2xs leading-relaxed">
        <strong>Disclaimer:</strong> STIHLDecoder.nl is een onafhankelijk informatief hulpmiddel. Niet gelieerd aan, goedgekeurd door of gesponsord door ANDREAS STIHL AG & Co. KG.
      </p>
    </div>
  </footer>
  <script>
    document.addEventListener('click', function(event) {
      var link = event.target.closest('a[data-placement="guide_content"]');
      if (!link || !window.handleAffiliateClick) return;
      window.handleAffiliateClick(link, event, {
        provider: link.dataset.provider || 'amazon',
        marketplace: link.dataset.marketplace,
        part_number: link.dataset.partNumber,
        offer_type: link.dataset.offerType,
        asin_if_known: link.dataset.asin || null,
        offer_id: link.dataset.offerId || link.dataset.asin || null,
        product_class: link.dataset.productClass || null,
        page_type: 'repair',
        product_verified: link.dataset.offerType === 'MANUAL_ASIN',
        placement: 'guide_content',
        page_path: window.location.pathname
      });
    });
  </script>
</body>
</html>`;
}

function renderStructuredGuideBody(guide, { diagnosisHtml = '' } = {}) {
  const tocItems = [];
  if (diagnosisHtml) {
    tocItems.push({ href: '#diagnose', label: 'Interactieve Diagnosehulp' });
  }
  if (guide.warnings && guide.warnings.length > 0) {
    tocItems.push({ href: '#veiligheid', label: 'Veiligheid & Voorzorgsmaatregelen' });
  }
  if (guide.troubleshootingLevels) {
    tocItems.push({ href: '#niveaus', label: 'Veilige Diagnoseniveaus' });
  }
  if (guide.startProcedures) {
    tocItems.push({ href: '#startprocedure', label: 'Startprocedure: Koude vs Warme Motor' });
  }
  if (guide.floodedEngineRecovery) {
    tocItems.push({ href: '#verzopen-motor', label: 'Verzopen Motor Herstellen' });
  }
  if (guide.technicalInspections) {
    tocItems.push({ href: '#technische-inspecties', label: 'Brandstof, Bougie & Carburateur vs M-Tronic' });
  }
  if (guide.troubleshootingMatrix) {
    tocItems.push({ href: '#probleem-matrix', label: 'Probleem- & Oorzaakmatrix' });
  }
  if (guide.generationModelData && guide.generationModelData.length > 0) {
    tocItems.push({ href: '#generation-model-data', label: 'M-Tronic Generaties & Modellen' });
  }
  if (guide.distinctionFramework) {
    tocItems.push({ href: '#distinction-framework', label: 'Referentiekader voor Interpretatie' });
  }
  if (guide.resultCategories && guide.resultCategories.length > 0) {
    tocItems.push({ href: '#result-categories', label: 'Resultaatcategorieën' });
  }
  if (guide.inspectionChecklist && guide.inspectionChecklist.length > 0) {
    tocItems.push({ href: '#inspection-checklist', label: 'Inspectiechecklist' });
  }
  if (guide.whenToStopAndCallDealer) {
    tocItems.push({ href: '#wanneer-dealer', label: 'Wanneer Dealer Inschakelen?' });
  }
  if (guide.sources && guide.sources.length > 0) {
    tocItems.push({ href: '#bronnen', label: 'Bronnen en Beperkingen' });
  }
  if (guide.faq && guide.faq.length > 0) {
    tocItems.push({ href: '#faq', label: 'Veelgestelde Vragen (FAQ)' });
  }

  return `
    <article class="space-y-8 text-sm text-gray-300 leading-relaxed">
      <!-- 1. Direct Answer Card -->
      ${guide.directAnswer ? `
        <section id="kort-antwoord" class="bg-gradient-to-r from-orange-950/30 via-gray-900 to-gray-900 border border-orange-500/40 rounded-2xl p-6 sm:p-8 space-y-3 shadow-lg">
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full bg-orange-500 animate-pulse"></span>
            <h2 class="text-base sm:text-lg font-bold text-white uppercase tracking-wider">
              ${guide.directAnswer.heading}
            </h2>
          </div>
          <p class="text-sm sm:text-base text-gray-200 leading-relaxed font-medium">
            ${guide.directAnswer.content}
          </p>
        </section>
      ` : ''}

      ${diagnosisHtml || ''}

      <!-- 2. Table of Contents -->
      ${tocItems.length > 0 ? `
        <nav id="inhoud" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-3">
          <h2 class="text-xs font-mono uppercase tracking-widest text-gray-400 font-bold">Inhoudsopgave</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            ${tocItems.map((item, idx) => `
              <a href="${item.href}" class="text-orange-400 hover:underline">${idx + 1}. ${item.label}</a>
            `).join('')}
          </div>
        </nav>
      ` : ''}

      <!-- 3. Safety Warnings -->
      ${guide.warnings && guide.warnings.length > 0 ? `
        <section id="veiligheid" class="space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-red-600/20 text-red-400 flex items-center justify-center text-xs font-mono font-bold">!</span>
            Veiligheidswaarschuwingen & Startpositie
          </h2>
          <div class="grid grid-cols-1 gap-4">
            ${guide.warnings.map(w => `
              <div class="p-4 rounded-xl border ${w.severity === 'danger' ? 'bg-red-950/20 border-red-500/30 text-red-200' : 'bg-amber-950/20 border-amber-500/30 text-amber-200'} space-y-1 text-xs sm:text-sm">
                <strong class="font-bold block text-white">${w.title}</strong>
                <p class="leading-relaxed">${w.text}</p>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <!-- 4. Safe Troubleshooting Levels -->
      ${guide.troubleshootingLevels ? `
        <section id="niveaus" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <div class="space-y-1">
            <h2 class="text-xl font-bold text-white flex items-center gap-2">
              <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">2</span>
              Veilige Diagnoseniveaus
            </h2>
            <p class="text-xs text-gray-400">Wat kunt u veilig zelf proberen en wanneer is professionele service noodzakelijk?</p>
          </div>

          <div class="grid grid-cols-1 gap-4">
            ${guide.troubleshootingLevels.map(lvl => `
              <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-3">
                <div class="flex items-center justify-between flex-wrap gap-2">
                  <h3 class="font-bold text-white text-sm sm:text-base">${lvl.level}</h3>
                  <span class="px-2 py-0.5 rounded text-2xs font-mono font-semibold bg-gray-800 text-orange-400 border border-gray-700">
                    ${lvl.badge}
                  </span>
                </div>
                <p class="text-xs text-gray-400">${lvl.description}</p>
                <ul class="space-y-1.5 list-disc list-inside text-xs text-gray-300">
                  ${lvl.items.map(it => {
                    const text = (it && typeof it === 'object') ? (it.text || '') : String(it);
                    return `<li>${text}</li>`;
                  }).join('')}
                </ul>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <!-- 5. Start Procedures (Layer A: Generic Principle, Layer B: Documented Examples) -->
      ${guide.startProcedures ? `
        <section id="startprocedure" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">3</span>
            Startprocedure: Koude Motor versus Warme Motor
          </h2>

          ${guide.startProcedures.genericPrinciple ? `
            <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 space-y-2">
              <h3 class="text-sm font-bold text-orange-400 flex items-center gap-2">
                <span class="w-5 h-5 rounded-full bg-orange-500/20 text-orange-400 flex items-center justify-center text-xs font-bold">A</span>
                ${guide.startProcedures.genericPrinciple.heading || 'Basisprincipe voor Startprocedures'}
              </h3>
              <p class="text-xs sm:text-sm text-gray-300 leading-relaxed">${guide.startProcedures.genericPrinciple.text}</p>
            </div>
          ` : ''}

          ${guide.startProcedures.documentedExamples ? `
            <div class="space-y-4">
              <h3 class="text-sm font-mono uppercase tracking-widest text-gray-400 font-bold flex items-center gap-2">
                <span class="w-5 h-5 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center text-xs font-bold">B</span>
                Gedocumenteerde Fabrieksvoorbeelden per Model
              </h3>
              <div class="grid grid-cols-1 gap-4">
                ${Object.values(guide.startProcedures.documentedExamples).map(ex => {
                  const exampleSourceRefs = ex.sourceRefs || (ex.steps && ex.steps[0] && ex.steps[0].sourceRefs) || [];
                  const sourceLabels = exampleSourceRefs.map(ref => {
                    const src = (guide.sources || []).find(s => getDeclaredSourceId(s) === ref);
                    if (!src) return ref;
                    const res = resolveGuideSource(src, { throwOnError: false });
                    const canonical = res.resolved ? res.canonicalSource : null;
                    const title = src.documentTitle || src.document_title || src.title || (canonical ? canonical.document_title : null) || ref;
                    const loc = formatLocator(src.locator);
                    return loc ? `${title} (${loc})` : title;
                  });
                  const bronText = sourceLabels.length > 0 ? sourceLabels.join('; ') : (ex.sourceDoc || '');
                  return `
                  <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-3">
                    <div class="flex items-center justify-between flex-wrap gap-2 border-b border-gray-800 pb-2">
                      <h4 class="font-bold text-white text-sm sm:text-base text-orange-400">${ex.modelLabel}</h4>
                      ${bronText ? `
                      <span class="px-2 py-0.5 rounded text-2xs font-mono font-semibold bg-gray-900 text-gray-300 border border-gray-700">
                        Bron: ${bronText}
                      </span>` : ''}
                    </div>
                    ${ex.coldStartIntro ? `<p class="text-xs text-gray-400">${ex.coldStartIntro}</p>` : ''}
                    <ol class="space-y-3 list-decimal list-inside text-xs sm:text-sm text-gray-300">
                      ${ex.steps.map(s => `
                        <li class="pl-1 leading-relaxed">
                          <strong class="text-white">${s.title}:</strong> ${s.text}
                          ${s.sourceRefs ? `<span class="inline-block ml-1 px-1.5 py-0.5 bg-gray-900 text-gray-400 text-2xs font-mono rounded border border-gray-800">[${s.sourceRefs.join(', ')}]</span>` : ''}
                        </li>
                      `).join('')}
                    </ol>
                  </div>
                `;}).join('')}
              </div>
            </div>
          ` : ''}

          ${guide.startProcedures.coldStart ? `
            <!-- Cold Start (Legacy format) -->
            <div class="space-y-4">
              <div class="border-b border-gray-800 pb-2">
                <h3 class="text-base font-bold text-orange-400">${guide.startProcedures.coldStart.title}</h3>
                <p class="text-xs text-gray-400">${guide.startProcedures.coldStart.intro}</p>
              </div>
              <ol class="space-y-3 list-decimal list-inside text-xs sm:text-sm text-gray-300">
                ${guide.startProcedures.coldStart.steps.map(s => `
                  <li class="pl-1 leading-relaxed">
                    <strong class="text-white">${s.title}:</strong> ${s.text}
                    ${s.sourceRefs ? `<span class="inline-block ml-1 px-1.5 py-0.5 bg-gray-900 text-gray-400 text-2xs font-mono rounded border border-gray-800">[${s.sourceRefs.join(', ')}]</span>` : ''}
                  </li>
                `).join('')}
              </ol>
            </div>
          ` : ''}

          ${guide.startProcedures.warmStart ? `
            <!-- Warm Start (Legacy format) -->
            <div class="space-y-4 pt-4 border-t border-gray-800">
              <div class="border-b border-gray-800 pb-2">
                <h3 class="text-base font-bold text-orange-400">${guide.startProcedures.warmStart.title}</h3>
                <p class="text-xs text-gray-400">${guide.startProcedures.warmStart.intro}</p>
              </div>
              <ol class="space-y-3 list-decimal list-inside text-xs sm:text-sm text-gray-300">
                ${guide.startProcedures.warmStart.steps.map(s => `
                  <li class="pl-1 leading-relaxed">
                    <strong class="text-white">${s.title}:</strong> ${s.text}
                    ${s.sourceRefs ? `<span class="inline-block ml-1 px-1.5 py-0.5 bg-gray-900 text-gray-400 text-2xs font-mono rounded border border-gray-800">[${s.sourceRefs.join(', ')}]</span>` : ''}
                  </li>
                `).join('')}
              </ol>
            </div>
          ` : ''}
        </section>
      ` : ''}

      <!-- 6. Flooded Engine Recovery -->
      ${guide.floodedEngineRecovery ? `
        <section id="verzopen-motor" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <div class="space-y-1">
            <h2 class="text-xl font-bold text-white flex items-center gap-2">
              <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">4</span>
              ${guide.floodedEngineRecovery.title || 'Verzopen Motor Herstellen'}
            </h2>
            ${guide.floodedEngineRecovery.explanation ? `<p class="text-xs sm:text-sm text-gray-300 leading-relaxed">${guide.floodedEngineRecovery.explanation}</p>` : ''}
          </div>

          ${guide.floodedEngineRecovery.safetyNotice ? `
            <div class="bg-amber-950/20 border border-amber-500/30 rounded-xl p-4 text-xs text-amber-200">
              <strong>Veiligheidsinstructie:</strong> ${guide.floodedEngineRecovery.safetyNotice}
            </div>
          ` : ''}

          ${guide.floodedEngineRecovery.genericPrinciple ? `
            <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 space-y-2">
              <h3 class="text-sm font-bold text-orange-400 flex items-center gap-2">
                <span class="w-5 h-5 rounded-full bg-orange-500/20 text-orange-400 flex items-center justify-center text-xs font-bold">A</span>
                ${guide.floodedEngineRecovery.genericPrinciple.heading || 'Basisprincipe voor Verzopen Motor'}
              </h3>
              <p class="text-xs sm:text-sm text-gray-300 leading-relaxed">${guide.floodedEngineRecovery.genericPrinciple.text}</p>
            </div>
          ` : ''}

          ${guide.floodedEngineRecovery.documentedExamples ? `
            <div class="space-y-4">
              <h3 class="text-sm font-mono uppercase tracking-widest text-gray-400 font-bold flex items-center gap-2">
                <span class="w-5 h-5 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center text-xs font-bold">B</span>
                Gedocumenteerde Ontzopingsprocedures per Model
              </h3>
              <div class="grid grid-cols-1 gap-4">
                ${Object.values(guide.floodedEngineRecovery.documentedExamples).map(ex => {
                  const exampleSourceRefs = ex.sourceRefs || (ex.steps && ex.steps[0] && ex.steps[0].sourceRefs) || [];
                  const sourceLabels = exampleSourceRefs.map(ref => {
                    const src = (guide.sources || []).find(s => getDeclaredSourceId(s) === ref);
                    if (!src) return ref;
                    const res = resolveGuideSource(src, { throwOnError: false });
                    const canonical = res.resolved ? res.canonicalSource : null;
                    const title = src.documentTitle || src.document_title || src.title || (canonical ? canonical.document_title : null) || ref;
                    const loc = formatLocator(src.locator);
                    return loc ? `${title} (${loc})` : title;
                  });
                  const bronText = sourceLabels.length > 0 ? sourceLabels.join('; ') : (ex.sourceDoc || '');
                  return `
                  <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-3">
                    <div class="flex items-center justify-between flex-wrap gap-2 border-b border-gray-800 pb-2">
                      <h4 class="font-bold text-white text-sm sm:text-base text-orange-400">${ex.modelLabel}</h4>
                      ${bronText ? `
                      <span class="px-2 py-0.5 rounded text-2xs font-mono font-semibold bg-gray-900 text-gray-300 border border-gray-700">
                        Bron: ${bronText}
                      </span>` : ''}
                    </div>
                    ${ex.intro ? `<p class="text-xs text-gray-400">${ex.intro}</p>` : ''}
                    <ol class="space-y-3 list-decimal list-inside text-xs sm:text-sm text-gray-300">
                      ${ex.steps.map(s => `
                        <li class="pl-1 leading-relaxed">
                          <strong class="text-white">${s.title}:</strong> ${s.text}
                          ${s.sourceRefs ? `<span class="inline-block ml-1 px-1.5 py-0.5 bg-gray-900 text-gray-400 text-2xs font-mono rounded border border-gray-800">[${s.sourceRefs.join(', ')}]</span>` : ''}
                        </li>
                      `).join('')}
                    </ol>
                  </div>
                `;}).join('')}
              </div>
            </div>
          ` : ''}

          ${guide.floodedEngineRecovery.steps ? `
            <div class="space-y-3">
              <h3 class="text-sm font-bold text-white">Stappenplan voor ontzopen en droogmaken:</h3>
              <ol class="space-y-3 list-decimal list-inside text-xs sm:text-sm text-gray-300">
                ${guide.floodedEngineRecovery.steps.map(s => `
                  <li class="pl-1 leading-relaxed">
                    <strong class="text-white">${s.title}:</strong> ${s.text}
                    ${s.sourceRefs ? `<span class="inline-block ml-1 px-1.5 py-0.5 bg-gray-900 text-gray-400 text-2xs font-mono rounded border border-gray-800">[${s.sourceRefs.join(', ')}]</span>` : ''}
                  </li>
                `).join('')}
              </ol>
            </div>
          ` : ''}
        </section>
      ` : ''}

      <!-- 7. Technical Inspections: Fuel, Plug, Carb vs M-Tronic -->
      ${guide.technicalInspections ? `
        <section id="technische-inspecties" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">5</span>
            Brandstof, Bougie & Carburateur vs M-Tronic
          </h2>

          <!-- Fuel & Aging -->
          <div class="space-y-3">
            <h3 class="font-bold text-white text-base text-orange-400">${guide.technicalInspections.fuel.title}</h3>
            <p class="text-xs sm:text-sm text-gray-300">${guide.technicalInspections.fuel.text}</p>
            <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 text-xs text-gray-300 space-y-1">
              <strong class="text-amber-400 font-semibold block">Let op brandstofveroudering:</strong>
              <p>${guide.technicalInspections.fuel.agingNotice || guide.technicalInspections.fuel.agingWarning}</p>
            </div>
          </div>

          <!-- Spark plug -->
          <div class="space-y-3 pt-4 border-t border-gray-800">
            <h3 class="font-bold text-white text-base text-orange-400">${guide.technicalInspections.sparkPlug.title}</h3>
            <p class="text-xs sm:text-sm text-gray-300">${guide.technicalInspections.sparkPlug.text}</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              ${guide.technicalInspections.sparkPlug.colors.map(c => `
                <div class="bg-gray-950 p-3 rounded-lg border border-gray-800 text-xs">
                  <strong class="text-white block mb-0.5">${c.color}</strong>
                  <span class="text-gray-400">${c.meaning}</span>
                </div>
              `).join('')}
            </div>
            <p class="text-xs text-gray-400 italic">${guide.technicalInspections.sparkPlug.gapNotice}</p>
          </div>

          <!-- Carb vs M-Tronic -->
          <div class="space-y-3 pt-4 border-t border-gray-800">
            <h3 class="font-bold text-white text-base text-orange-400">${guide.technicalInspections.carburetorVsMtronic.title}</h3>
            <p class="text-xs sm:text-sm text-gray-300">${guide.technicalInspections.carburetorVsMtronic.text}</p>
            <p class="text-xs sm:text-sm text-gray-300">${guide.technicalInspections.carburetorVsMtronic.mtronicText}</p>
          </div>
        </section>
      ` : ''}

      <!-- 8. Troubleshooting Matrix -->
      ${guide.troubleshootingMatrix && guide.troubleshootingMatrix.length > 0 ? `
        <section id="probleem-matrix" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">6</span>
            Probleem- en Oorzaakmatrix
          </h2>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs text-gray-300 border border-gray-800 rounded-xl overflow-hidden">
              <thead class="bg-gray-950 text-gray-200 border-b border-gray-800 font-semibold">
                <tr>
                  <th class="p-3">Symptoom</th>
                  <th class="p-3">Mogelijke oorzaak</th>
                  <th class="p-3">Veilige eerste controle</th>
                  <th class="p-3">Volgende stap</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-800/60">
                ${guide.troubleshootingMatrix.map(m => `
                  <tr class="hover:bg-gray-850/40 transition">
                    <td class="p-3 font-semibold text-white whitespace-normal">${m.symptom}</td>
                    <td class="p-3 text-gray-300 whitespace-normal">${m.possibleCause}</td>
                    <td class="p-3 text-gray-300 whitespace-normal">${m.safeFirstCheck}</td>
                    <td class="p-3 text-gray-400 whitespace-normal">${m.nextStep}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      ` : ''}

      <!-- 12. Generation Model Data (M-Tronic reset guide) -->
      ${guide.generationModelData && guide.generationModelData.length > 0 ? `
        <section id="generation-model-data" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">G</span>
            M-Tronic Generaties &amp; Modellen
          </h2>
          <div class="space-y-4 text-xs sm:text-sm">
            ${guide.generationModelData.map(gen => `
              <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
                <h3 class="font-bold text-orange-400 text-sm">${gen.generation}</h3>
                ${gen.models && gen.models.length > 0 ? `<p class="text-gray-400 text-xs">Modellen: <span class="text-gray-300">${gen.models.join(', ')}</span></p>` : ''}
                ${gen.characteristics ? `<p class="text-gray-300"><strong class="text-white">Kenmerken:</strong> ${gen.characteristics}</p>` : ''}
                ${gen.procedureOverview ? `<p class="text-gray-300"><strong class="text-white">Procedure:</strong> ${gen.procedureOverview}</p>` : ''}
                ${gen.sourceRefs && gen.sourceRefs.length > 0 ? `
                  <p class="text-gray-400 text-xs font-mono">
                    Bron: ${gen.sourceRefs.map(ref => {
                      const src = (guide.sources || []).find(s => getDeclaredSourceId(s) === ref);
                      if (!src) return ref;
                      const res = resolveGuideSource(src, { throwOnError: false });
                      const canonical = res.resolved ? res.canonicalSource : null;
                      const title = src.documentTitle || src.document_title || src.title || (canonical ? canonical.document_title : null) || ref;
                      const loc = formatLocator(src.locator);
                      return loc ? `${title} (${loc})` : title;
                    }).join('; ')}
                  </p>
                ` : ''}
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <!-- 13. Distinction Framework (gietklok guide) -->
      ${guide.distinctionFramework ? `
        <section id="distinction-framework" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">D</span>
            Referentiekader voor Interpretatie
          </h2>
          ${guide.distinctionFramework.partCastDateVsMachineAssembly ? `
            <div class="space-y-3">
              <h3 class="font-bold text-white text-sm">${guide.distinctionFramework.partCastDateVsMachineAssembly.title}</h3>
              <div class="space-y-2">
                ${(guide.distinctionFramework.partCastDateVsMachineAssembly.points || []).map(p => `
                  <div class="bg-gray-950 p-4 rounded-xl border border-gray-800">
                    <strong class="text-orange-400 block text-xs mb-1">${p.label}</strong>
                    <p class="text-gray-300 text-xs sm:text-sm">${p.description}</p>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
          ${guide.distinctionFramework.mouldDateFormats ? `
            <div class="space-y-2">
              <h3 class="font-bold text-white text-sm">${guide.distinctionFramework.mouldDateFormats.title}</h3>
              ${guide.distinctionFramework.mouldDateFormats.description ? `<p class="text-gray-300 text-xs sm:text-sm">${guide.distinctionFramework.mouldDateFormats.description}</p>` : ''}
              ${guide.distinctionFramework.mouldDateFormats.elements && guide.distinctionFramework.mouldDateFormats.elements.length > 0 ? `
                <ul class="list-disc list-inside space-y-1 text-gray-300 text-xs sm:text-sm pl-2">
                  ${guide.distinctionFramework.mouldDateFormats.elements.map(e => `<li>${e}</li>`).join('')}
                </ul>
              ` : ''}
            </div>
          ` : ''}
          ${guide.distinctionFramework.replacedPartsNotice ? `
            <div class="bg-amber-950/30 border border-amber-700/40 p-4 rounded-xl space-y-1">
              <h3 class="font-bold text-amber-400 text-xs">${guide.distinctionFramework.replacedPartsNotice.title}</h3>
              <p class="text-gray-300 text-xs sm:text-sm">${guide.distinctionFramework.replacedPartsNotice.text}</p>
            </div>
          ` : ''}
        </section>
      ` : ''}

      <!-- 14. Result Categories (namaak herkennen guide) -->
      ${guide.resultCategories && guide.resultCategories.length > 0 ? `
        <section id="result-categories" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">R</span>
            Resultaatcategorieën
          </h2>
          <div class="space-y-3 text-xs sm:text-sm">
            ${guide.resultCategories.map(cat => `
              <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 space-y-1">
                <strong class="text-orange-400 block">${cat.label}</strong>
                <p class="text-gray-300">${cat.description}</p>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <!-- 15. Inspection Checklist (namaak herkennen guide) -->
      ${guide.inspectionChecklist && guide.inspectionChecklist.length > 0 ? `
        <section id="inspection-checklist" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">C</span>
            Inspectiechecklist
          </h2>
          <div class="space-y-3 text-xs sm:text-sm">
            ${guide.inspectionChecklist.map((item, i) => `
              <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 flex gap-3">
                <span class="text-orange-400 font-mono font-bold shrink-0 text-xs">${i + 1}.</span>
                <div class="space-y-1">
                  ${item.topic ? `<strong class="text-white block text-xs">${item.topic}</strong>` : ''}
                  <p class="text-gray-300">${item.text}</p>
                </div>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <!-- 9. When to Stop & Call Dealer -->
      ${guide.whenToStopAndCallDealer ? `
        <section id="wanneer-dealer" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">7</span>
            Wanneer stoppen met zelf proberen?
          </h2>
          <p class="text-xs sm:text-sm text-gray-300">
            Stop onmiddellijk met startpogingen en raadpleeg een erkende STIHL servicedealer bij een van de volgende situaties:
          </p>
          <ul class="space-y-2 list-disc list-inside text-xs sm:text-sm text-gray-300">
            ${guide.whenToStopAndCallDealer.map(w => {
              const text = (w && typeof w === 'object') ? (w.text || '') : String(w);
              return `<li>${text}</li>`;
            }).join('')}
          </ul>
        </section>
      ` : ''}

      <!-- 10. Sources and Limitations -->
      ${guide.sources && guide.sources.length > 0 ? `
        <section id="bronnen" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">8</span>
            Bronnen en Beperkingen
          </h2>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            ${guide.sources.map(s => {
              const res = resolveGuideSource(s, { throwOnError: false });
              const canonical = res.resolved ? res.canonicalSource : null;
              const pubId = s.publicationId || s.publication_id || (canonical ? canonical.publication_id : null);
              const label = pubId ? `Publicatie-ID: ${pubId}` : (s.sourceLabel ? `Bron-ID: ${s.sourceLabel}` : '');
              let scopeDisplay = null;
              if (typeof s.modelScope === 'string' && s.modelScope.trim()) {
                scopeDisplay = s.modelScope.trim();
              } else if (Array.isArray(s.model_scope)) {
                scopeDisplay = s.model_scope.join(' / ');
              } else if (typeof s.model_scope === 'string' && s.model_scope.trim()) {
                scopeDisplay = s.model_scope.trim();
              } else if (canonical && Array.isArray(canonical.model_scope) && canonical.model_scope.length > 0) {
                scopeDisplay = canonical.model_scope.join(' / ');
              }
              const titleDisplay = s.documentTitle || s.document_title || s.title || (canonical ? canonical.document_title : null) || 'Officiële Documentatie';
              return `
              <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 space-y-1">
                <strong class="text-white block font-semibold">${titleDisplay}</strong>
                <p class="text-gray-400 text-2xs font-mono">${label}${label && scopeDisplay ? ' | ' : ''}${scopeDisplay ? `Scope: ${scopeDisplay}` : ''}</p>
                ${formatLocator(s.locator) ? `<p class="text-gray-400 text-2xs font-mono">Vindplaats: ${formatLocator(s.locator)}</p>` : ''}
                <p class="text-gray-300 mt-1">${s.notes || s.note || ''}</p>
              </div>
            `;}).join('')}
          </div>
          <div class="bg-gray-950/60 border border-gray-800 p-4 rounded-xl text-2xs text-gray-400 leading-relaxed">
            <strong>Beperking van aansprakelijkheid:</strong> Deze gids biedt onafhankelijke technische en informatieve richtlijnen. Raadpleeg bij afwijkingen of specialistische werkzaamheden altijd de officiële handleiding van uw specifieke machine of een gecertificeerde STIHL dealer.
          </div>
        </section>
      ` : ''}

      <!-- 11. FAQ -->
      ${guide.faq && guide.faq.length > 0 ? `
        <section id="faq" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">9</span>
            Veelgestelde Vragen
          </h2>
          <div class="space-y-4 text-xs sm:text-sm">
            ${guide.faq.map(f => `
              <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
                <h3 class="font-bold text-white text-sm text-orange-400">${f.question}</h3>
                <p class="text-gray-300 leading-relaxed">${f.answer}</p>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}


      <!-- Model Spark Plug Specification Table (Phase 68) -->
      ${guide.modelSparkPlugTable && guide.modelSparkPlugTable.length > 0 ? `
        <section id="bougietabel" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
          <div class="flex items-center justify-between flex-wrap gap-2 border-b border-gray-800/80 pb-3">
            <h2 class="text-xl font-bold text-white flex items-center gap-2">
              <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">⚡</span>
              Bougietabel per STIHL Machine & Modelserie
            </h2>
            <span class="text-2xs font-mono text-gray-400 bg-gray-950 px-2.5 py-1 rounded border border-gray-800">Search Console Prioriteiten</span>
          </div>
          <p class="text-xs text-gray-400 leading-relaxed">
            Overzicht van schroefdraadafmetingen, voorgeschreven elektrodenafstand (0,5 mm) en fabrieksspecificaties conform officiële STIHL handleidingen.
          </p>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead>
                <tr class="text-gray-400 border-b border-gray-800 text-2xs font-mono uppercase tracking-wider">
                  <th class="py-2.5 pr-3">Machinegroep</th>
                  <th class="py-2.5 px-3">Modellen</th>
                  <th class="py-2.5 px-3">Draad & Sleutel</th>
                  <th class="py-2.5 px-3">Afstand & Moment</th>
                  <th class="py-2.5 pl-3">Aanbevolen Bougie</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-800/60">
                ${guide.modelSparkPlugTable.map(row => `
                  <tr class="hover:bg-gray-800/30 transition">
                    <td class="py-3 pr-3 font-semibold text-white">${row.modelGroup}</td>
                    <td class="py-3 px-3 font-mono text-orange-400 text-2xs">${row.models}</td>
                    <td class="py-3 px-3 text-gray-300 text-2xs font-mono">${row.thread}<br><span class="text-gray-500">Sleutel: ${row.hexSize}</span></td>
                    <td class="py-3 px-3 text-gray-300 text-2xs font-mono">${row.gap}<br><span class="text-gray-500">${row.torque}</span></td>
                    <td class="py-3 pl-3 text-gray-200 text-2xs font-bold">${row.recommendedPlugs}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      ` : ''}

      <!-- Step-by-Step Maintenance Guide (Phase 68) -->
      ${guide.stepByStepGuide && guide.stepByStepGuide.length > 0 ? `
        <section id="stappenplan" class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">🛠️</span>
            Stappenplan: Veilig Bougie Inspecteren & Vervangen
          </h2>
          <div class="space-y-4">
            ${guide.stepByStepGuide.map(s => `
              <div class="p-4 sm:p-5 rounded-xl bg-gray-950/70 border border-gray-800 space-y-2">
                <div class="flex items-center gap-2">
                  <span class="w-6 h-6 rounded-full bg-orange-600 text-white font-bold flex items-center justify-center text-xs">${s.step}</span>
                  <h3 class="font-bold text-white text-sm sm:text-base">${s.title}</h3>
                </div>
                <p class="text-xs sm:text-sm text-gray-300 leading-relaxed pl-8">${s.description}</p>
              </div>
            `).join('')}
          </div>
        </section>
      ` : ''}

      <!-- Verified Commercial Replacement Parts Section (Phase 68A) -->
      ${guide.verifiedParts && guide.verifiedParts.length > 0 ? (() => {
        const resolved = resolveGuideOffers(guide.verifiedParts);
        const directCount = resolved.filter(({ offer }) => offer?.link_type === 'DIRECT_ASIN').length;
        return `
        <section id="onderdelen" class="bg-gray-900 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6 text-xs">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-800/80 pb-3">
            <h2 class="text-xl font-bold text-white flex items-center gap-2">
              <span class="w-6 h-6 rounded-md bg-emerald-600/20 text-emerald-400 flex items-center justify-center text-xs font-mono">✓</span>
               ${directCount ? 'Geverifieerde Vervangingsonderdelen & Directe Links' : 'Vervangingsonderdelen & Zoekmogelijkheden'}
            </h2>
            <span class="text-2xs font-mono text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded border border-emerald-500/30">${directCount ? `${directCount} actieve productlinks` : 'Geen actieve productlinks'}</span>
          </div>
          <p class="text-xs text-gray-400 leading-relaxed">
             Controleer vóór aankoop altijd het onderdeelnummer en de uitvoering van uw machine. Alleen actieve, gecontroleerde aanbiedingen hebben een directe productlink; zoekresultaten zijn niet vooraf gecontroleerd.
          </p>
          <div class="space-y-4">
            ${resolved.map(({ part, offer }) => `
              <div class="p-5 rounded-xl bg-gradient-to-br from-gray-950 via-gray-900 to-gray-950 border border-emerald-500/30 hover:border-emerald-500/50 shadow-sm transition space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="text-3xs font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                      ${escapeOffer(offer?.product_label || offer?.badge_label || (offer ? 'Amazon-zoekopdracht (niet vooraf gecontroleerd)' : 'Geen aanbieding beschikbaar'))}
                    </span>
                    <span class="text-3xs font-mono px-2 py-0.5 rounded bg-gray-800 text-gray-300 border border-gray-700">
                      ${offer?.link_type === 'DIRECT_ASIN' ? escapeOffer(offer.oem_brand_classification === 'OEM_SUPPLIER_EQUIVALENT' ? 'OEM-leverancier kwaliteit' : 'Gecontroleerd product') : 'Pasvorm zelf controleren'}
                    </span>
                  </div>
                  <span class="text-3xs text-gray-400 font-mono">${offer?.link_type === 'DIRECT_ASIN' ? `ASIN: ${escapeOffer(offer.asin)} · ${escapeOffer(offer.marketplace)}` : 'Geen directe productlink'}</span>
                </div>

                <div>
                  <h3 class="text-sm sm:text-base font-bold text-white">${escapeOffer(offer?.title || 'Geen aanbieding beschikbaar')}</h3>
                  <p class="text-2xs text-gray-400 mt-1 leading-relaxed">${escapeOffer(offer?.description || 'Voor dit onderdeel is geen aanbieding beschikbaar.')}</p>
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-2xs border-t border-gray-800/60">
                  <div>
                    <span class="text-gray-400 block font-medium">Merk / Fabrikant:</span>
                    <span class="text-gray-200 font-bold">${escapeOffer(offer?.link_type === 'DIRECT_ASIN' ? (offer.manufacturer || offer.brand || 'Niet vermeld') : 'Niet bevestigd')}</span>
                  </div>
                  <div>
                    <span class="text-gray-400 block font-medium">Schroefdraad:</span>
                    <span class="text-gray-200 font-mono font-semibold">${escapeOffer(part.thread_spec)}</span>
                  </div>
                  <div>
                    <span class="text-gray-400 block font-medium">STIHL Onderdeel:</span>
                    <span class="text-orange-400 font-mono font-bold">${escapeOffer(part.stihl_part_number)}</span>
                  </div>
                  <div>
                    <span class="text-gray-400 block font-medium">Geschikt voor o.a.:</span>
                    <span class="text-gray-300 truncate block" title="${escapeOffer(part.suitable_for)}">${escapeOffer(part.suitable_for)}</span>
                  </div>
                </div>

                <div class="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-gray-800/40">
                  <span class="text-3xs text-gray-400 leading-tight">
                     ${offer?.link_type === 'DIRECT_ASIN' ? 'Directe productpagina. Geen onbevestigde prijs of voorraadclaims.' : 'Zoekresultaten zijn niet vooraf gecontroleerd. Controleer zelf de pasvorm.'}
                  </span>
                   ${offer ? `<a
                     href="${escapeOffer(withAffiliateAttribution(offer.url, { provider: offer.provider, marketplace: offer.marketplace, pageType: 'guide', partNumber: part.stihl_part_number, placement: 'guide_content', linkType: offer.link_type === 'DIRECT_ASIN' ? 'DIRECT_OFFER' : 'SEARCH_FALLBACK' }))}"
                     target="_blank"
                     rel="sponsored nofollow noopener"
                     class="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl ${offer.link_type === 'DIRECT_ASIN' ? 'bg-orange-600 hover:bg-orange-500 text-white' : 'bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-700'} font-bold text-xs shadow-sm hover:shadow transition flex-shrink-0 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 focus:ring-offset-gray-950"
                     aria-label="${escapeOffer(offer.cta_aria_label || offer.label)}"
                     data-part-number="${escapeOffer(offer.part_number)}"
                     data-direct-buy="${offer.link_type === 'DIRECT_ASIN'}"
                     data-offer-type="${offer.link_type === 'DIRECT_ASIN' ? 'MANUAL_ASIN' : 'SEARCH_LINK'}"
                     data-asin="${escapeOffer(offer.asin || '')}"
                     data-offer-id="${escapeOffer(offer.asin || offer.item_id || '')}"
                     data-product-class="${offer.link_type === 'DIRECT_ASIN' ? (offer.is_genuine_oem === true ? 'OEM' : (offer.is_genuine_oem === false ? 'aftermarket' : '')) : ''}"
                     data-marketplace="${escapeOffer(offer.marketplace)}"
                     data-placement="guide_content"
                     data-page-type="repair"
                   >
                     <span>${escapeOffer(offer.label)}</span>
                     <span aria-hidden="true">↗</span>
                   </a>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
           ${resolved.some(({ offer }) => offer) ? renderAffiliateDisclosureHtml({ className: 'mt-4' }) : ''}
         </section>
       `;
      })() : ''}

      <!-- 12. Relevant Links -->

      ${guide.relevantLinks && guide.relevantLinks.length > 0 ? `
        <nav id="links" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-3">
          <h2 class="text-xs font-mono uppercase tracking-widest text-gray-400 font-bold">Gerelateerde Gidsen & Onderdelen</h2>
          <div class="flex flex-wrap gap-3 text-xs">
            ${guide.relevantLinks.map(l => `
              <a href="${l.href}" class="px-3 py-1.5 rounded-lg bg-gray-950 border border-gray-800 text-orange-400 hover:border-orange-500/50 hover:underline">
                → ${l.label}
              </a>
            `).join('')}
          </div>
        </nav>
      ` : ''}
    </article>
  `;
}

function renderSerialLocationGuideBody() {
  return `
    <article class="space-y-8 text-sm text-gray-300 leading-relaxed">
      <!-- Intro & What is a Serial -->
      <section class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 class="text-xl font-bold text-white flex items-center gap-2">
          <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">1</span>
          Wat is een STIHL Serienummer?
        </h2>
        <p>
          Veel STIHL-machines gebruiken een 9-cijferig serienummer (bijvoorbeeld <code class="bg-gray-950 px-2 py-0.5 rounded text-orange-400 font-mono">163118080</code>). Neem het volledige serienummer exact over zoals het op de machine of het typeplaatje staat. De decoder kan bij bepaalde serienummerreeksen een herkomstindicatie geven. De zekerheid verschilt per reeks en productieperiode.
        </p>
        <div class="bg-blue-950/30 border border-blue-500/30 rounded-xl p-4 text-xs text-blue-200 space-y-2">
          <strong class="font-semibold text-blue-400 block">Cruciaal verschil: Serienummer vs. 11-cijferig Onderdeelnummer</strong>
          <p>
            Veel gebruikers verwarren een onderdeelnummer of gietnummer met een serienummer. Een 11-cijferig STIHL onderdeelnummer identificeert een onderdeel, component of samenstelling en is niet het unieke serienummer van de complete machine. Een <strong>onderdeelnummer (Teilenummer)</strong> bestaat uit 11 cijfers (bijvoorbeeld <code class="bg-gray-950 px-1.5 py-0.5 rounded font-mono text-white">1121 021 0800</code>) en begint met een 4-cijferige serie-prefix. Let op het onderscheid (onderdeelnummer ≠ automatisch gietnummer): een fysiek ingegoten nummer KAN een onderdeelnummer zijn, maar beide termen zijn niet universeel synoniem.
          </p>
        </div>
      </section>

      <!-- Pre-Inspection Safety & Cleaning -->
      <section class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 class="text-xl font-bold text-white flex items-center gap-2">
          <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">2</span>
          Veiligheidsmaatregelen & Reiniging vóór Inspectie
        </h2>
        <ul class="space-y-2 list-disc list-inside text-xs sm:text-sm">
          <li><strong>Machine uitschakelen:</strong> Schakel de machine altijd volledig uit en laat een warme motor afkoelen.</li>
          <li><strong>Accu veiligheid:</strong> Schakel de machine uit. Verwijder een uitneembare accu wanneer het ontwerp dat toestaat. Bij machines met geïntegreerde accu volgt u de uitschakel-/transportvergrendelingsprocedure uit de handleiding.</li>
          <li><strong>Olie en zaagsel verwijderen:</strong> Serienummers op kettingzagen zitten vaak bedekt onder aangekoekt kettingzaagsel en kleverige harsolie. Veeg de plek voorzichtig schoon met een droge doek of milde ontvetter. Krab niet met harde metalen voorwerpen over het carter om beschadiging van de stempel te voorkomen.</li>
        </ul>
      </section>

      <!-- Machine Categories Breakdown -->
      <section class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-6">
        <h2 class="text-xl font-bold text-white flex items-center gap-2">
          <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">3</span>
          Waar staat het serienummer per machinecategorie?
        </h2>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <!-- Kettingzagen -->
          <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
            <h3 class="font-bold text-white text-sm text-orange-400">1. Kettingzagen (MS / MSA / MSE)</h3>
            <p><strong>Veelvoorkomende inspectiepunten:</strong> De exacte locatie verschilt per model en generatie. Controleer eerst het carter ingeslagen in het metaal (vaak aan de rechterzijde of bovenzijde, nabij uitlaat of velkam) of de identificatiesticker (zoals op de kettingremhendel of handgreep). Raadpleeg bij twijfel de handleiding van uw specifieke uitvoering.</p>
          </div>

          <!-- Bosmaaiers -->
          <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
            <h3 class="font-bold text-white text-sm text-orange-400">2. Bosmaaiers & Trimmers (FS / FSA / FSE)</h3>
            <p><strong>Veelvoorkomende inspectiepunten:</strong> De positie kan variëren per serie en revisie. Controleer eerst het motorcarter (ingeslagen aan de onder- of achterzijde van het motorblok) of de typeplaatjessticker op de stuurboom of het motorhuis.</p>
          </div>

          <!-- Bladblazers -->
          <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
            <h3 class="font-bold text-white text-sm text-orange-400">3. Bladblazers (BG / BGA / BR)</h3>
            <p><strong>Veelvoorkomende inspectiepunten:</strong> De locatie hangt af van het modeltype. Controleer bij handblazers het motorhuis nabij de handgreep of aanzuigzijde; bij ruggedragen blazers het motorblok op het frame of de typeplaat op de rugdrager.</p>
          </div>

          <!-- Heggenscharen -->
          <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
            <h3 class="font-bold text-white text-sm text-orange-400">4. Heggenscharen (HS / HSA / HLA)</h3>
            <p><strong>Veelvoorkomende inspectiepunten:</strong> Het nummer kan zich bevinden op het metalen aandrijfhuis of motorcarter, of op het typeplaatje nabij de bedieningshandgrepen. Raadpleeg de officiële handleiding van uw uitvoering.</p>
          </div>

          <!-- Doorslijpers -->
          <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
            <h3 class="font-bold text-white text-sm text-orange-400">5. Doorslijpers (TS / TSA)</h3>
            <p><strong>Veelvoorkomende inspectiepunten:</strong> Staat doorgaans ingeslagen op het carter onder het filterdeksel of nabij de voorste handbeugel, of op de fabriekstypeplaat. Reinig steenstof voorzichtig om de tekens leesbaar te maken.</p>
          </div>

          <!-- Accu machines -->
          <div class="bg-gray-950 p-5 rounded-xl border border-gray-800 space-y-2">
            <h3 class="font-bold text-white text-sm text-orange-400">6. Accu-machines (AK, AP, AS Systemen)</h3>
            <p><strong>Veelvoorkomende inspectiepunten:</strong> Kan zich bevinden in het accuvak (verwijder een uitneembare accu vooraf; volg bij geïntegreerde accu de veiligheidsprocedure) op een barcode- en serienummersticker, of op het typeplaatje op de motorbehuizing.</p>
          </div>
        </div>
      </section>

      <!-- Stamped vs Sticker -->
      <section class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 class="text-xl font-bold text-white flex items-center gap-2">
          <span class="w-6 h-6 rounded-md bg-orange-600/20 text-orange-400 flex items-center justify-center text-xs font-mono">4</span>
          Ingeslagen Nummer versus Typeplaatjessticker
        </h2>
        <p>
          Wanneer zowel een ingeslagen nummer als een typeplaatje aanwezig zijn, vergelijk beide. Welke identificatiemarkering aanwezig is verschilt per model en generatie. Stickers kunnen in de loop der tijd door intensief gebruik, benzine of reinigingsmiddelen loslaten of onleesbaar worden. Bij machines met een ingeslagen carternummer biedt deze markering extra zekerheid om na te gaan of behuizingsdelen niet zijn gewisseld met andere machines.
        </p>
        <div class="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 text-xs text-amber-200">
          <strong class="font-semibold text-amber-400 block mb-1">Let op: Exacte positie kan variëren per generatie</strong>
          <p>
            Binnen dezelfde modelfamilie (zoals de klassieke 026 versus de moderne MS 261 C-M) heeft STIHL tijdens revisies de positie van stempels soms aangepast. Wij geven bewust een eerlijk overzicht van de meest voorkomende inspectiepunten zonder fictieve exacte coördinaten te verzinnen. Raadpleeg bij twijfel de officiële gebruikershandleiding van uw specifieke modeluitvoering.
          </p>
        </div>
      </section>
    </article>
  `;
}
