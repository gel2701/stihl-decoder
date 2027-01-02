/**
 * Publication package. Every finished project gets its own folder with
 * publication-ready MP4s, horizontal and vertical thumbnails, subtitles per
 * language, YouTube titles/descriptions/pinned comments, affiliate information
 * from the existing engine, project settings and source/rights information.
 */
import fs from 'node:fs';
import path from 'node:path';
import { round, nowIso, writeJsonAtomic, readJson } from './util.mjs';
import { getProject, updateProject, projectFile } from './projects.mjs';
import { loadSettings } from './settings.mjs';
import { loadBrandProfile, renderBrandSummary } from './brand.mjs';
import { generateCommercialKit, buildRegistrationPayload, resolveCommerceProducts } from './commerce.mjs';
import { terminologySnapshot } from './terminology.mjs';
import { allChannelSummaries, channelSummary, getChannelProfile } from './channels.mjs';
import { buildShortLocalization } from './shorts.mjs';
import { normalizeSourceLanguage } from './translate.mjs';

function ensureCleanDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function copyIfExists(src, dest) {
  if (!src || !fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return true;
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${String(text ?? '')}`.trimEnd() + '\n');
}

async function trackedAffiliateLinks(project, products) {
  const gen = await import('../../src/video/YouTubeDescriptionGenerator.js');
  const links = [];
  for (const product of products) {
    for (const market of ['NL', 'DE']) {
      const entry = product.markets?.[market];
      const offers = (entry?.active_offers || []).map((offer) => ({
        marketplace: offer.marketplace,
        provider: offer.provider,
        offer_id: offer.offer_id,
        tracked_url: gen.buildVideoAffiliateUrl(offer, {
          videoKey: project.id, market, partNumber: product.part_number, locale: market === 'DE' ? 'de' : 'nl'
        }),
        disclosure_required: true,
        verification_status: 'ACTIVE_VERIFIED_BY_EXISTING_ENGINE'
      }));
      links.push({
        part_number: product.part_number,
        part_number_display: product.part_number_display,
        name: product.name,
        name_de: product.name_de,
        market,
        offer_status: entry?.offer_status || 'NEEDS_EVIDENCE',
        offers,
        durable_link: entry?.landing_page || null,
        durable_link_with_utm: entry?.landing_page ? gen.withYoutubeUtm(entry.landing_page, project.id, { market, locale: market === 'DE' ? 'de' : 'nl', content: `product-${product.part_number}` }) : null,
        compatibility: product.compatibility,
        compatibility_status: product.compatibility_status,
        two_gate: 'UNCHANGED — only offers already ACTIVE and eligible in the existing STIHLDecoder engine are included.'
      });
    }
  }
  return links;
}

/**
 * Collect all READY output videos: classic renders plus per-Short renders.
 * Returns entries `{ render, short }` (short is null for a full-length render).
 */
/**
 * Build playable preview cards for every READY output (full videos and Shorts):
 * thumbnail, localized title, description, hashtags, video stream and audio
 * loudness check. Relative paths are safe to use in the Studio browser UI.
 */
export function buildProjectPreviews(project, kit = null) {
  const previews = [];
  const thumbs = project.thumbnails?.variants || [];
  const findThumb = (lang, orientation) => thumbs.find((v) => v.lang === lang && v.variant === orientation)
    || thumbs.find((v) => v.variant === orientation) || null;
  const rel = (file) => relProjectPath(project, file);
  for (const render of project.renders || []) {
    if (render.status !== 'READY' || !render.file || !fs.existsSync(render.file)) continue;
    const lang = render.lang === 'original' ? 'nl' : render.lang;
    const locale = kit?.locales?.[lang] || null;
    const channel = channelSummary(lang);
    const manual = project.title_meta?.[lang]?.source === 'manual' ? project.titles?.[lang] : null;
    const title = locale?.title || manual || project.titles?.[lang] || project.title;
    const thumb = findThumb(lang, render.orientation === 'portrait' ? 'vertical' : 'horizontal');
    previews.push({
      id: `full-${render.key || lang}`,
      kind: 'full',
      index: null,
      lang,
      channel,
      title,
      description: locale?.description || '',
      hashtags: kit?.hashtags?.[lang] || [],
      thumbnail: thumb?.file ? rel(thumb.file) : null,
      thumbnail_file: thumb?.file || null,
      video: rel(render.file),
      video_file: render.file,
      duration_seconds: render.duration ?? null,
      width: render.width || null,
      height: render.height || null,
      format: render.format || null,
      needs_review: false,
      ready: true,
      audio: render.checks?.audio || null
    });
  }
  for (const short of project.shorts?.items || []) {
    for (const render of short.renders || []) {
      if (render.status !== 'READY' || !render.file || !fs.existsSync(render.file)) continue;
      const lang = render.lang === 'original' ? 'nl' : render.lang;
      const channel = channelSummary(lang);
      const loc = short.localization?.[lang]
        || buildShortLocalization(short, { ...project, translations: short.translations || project.translations }, lang, { channel: getChannelProfile(lang) });
      const thumb = short.thumbnails?.[lang] || null;
      previews.push({
        id: `short-${short.index}-${lang}`,
        kind: 'short',
        index: short.index,
        lang,
        channel,
        title: loc?.title || render.label || `Short ${short.index}`,
        description: loc?.description || '',
        hashtags: loc?.hashtags || [],
        thumbnail: thumb?.file ? rel(thumb.file) : null,
        thumbnail_file: thumb?.file || null,
        video: rel(render.file),
        video_file: render.file,
        duration_seconds: render.duration ?? short.total_duration ?? null,
        width: render.width || null,
        height: render.height || null,
        format: render.format || 'shorts-9x16',
        needs_review: Boolean(loc?.needs_review),
        ready: true,
        start: short.start ?? null,
        end: short.end ?? null,
        audio: render.checks?.audio || null
      });
    }
  }
  previews.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'short' ? -1 : 1;
    if ((a.index || 0) !== (b.index || 0)) return (a.index || 0) - (b.index || 0);
    return String(a.lang).localeCompare(String(b.lang));
  });
  return previews;
}

function relProjectPath(project, file) {
  const norm = (value) => String(value || '').replace(/\\/g, '/');
  const target = norm(file);
  const marker = `/projects/${norm(project.id)}/`;
  const idx = target.indexOf(marker);
  if (idx >= 0) return target.slice(idx + marker.length);
  try {
    return path.relative(projectFile(project.id, ''), file).replace(/\\/g, '/');
  } catch {
    return path.basename(file);
  }
}

export function collectReadyOutputs(project) {
  const out = [];
  for (const render of project.renders || []) {
    if (render.status === 'READY' && render.file && fs.existsSync(render.file)) out.push({ render, short: null });
  }
  for (const short of project.shorts?.items || []) {
    for (const render of short.renders || []) {
      if (render.status === 'READY' && render.file && fs.existsSync(render.file)) out.push({ render, short });
    }
  }
  return out;
}

/**
 * Publication gate: the status "publication-ready" is blocked when a
 * translation is missing or not reliable, when a Short needs translation
 * review, when rights are not cleared or when there is no finished render.
 */
export function computePublicationReadiness(project, outputs = null) {
  const blockers = [];
  const allOutputs = outputs || collectReadyOutputs(project);
  if (!allOutputs.length) {
    blockers.push({ code: 'NO_READY_RENDERS', message: 'Er is nog geen voltooide video-render.' });
  }
  const rights = project.rights || {};
  if (rights.basis === 'test' || /niet voor publicatie|not for publication/i.test(String(rights.notes || '')) || rights.confirmed !== true) {
    blockers.push({ code: 'RIGHTS_NOT_CLEARED_FOR_PUBLICATION', message: rights.basis === 'test' || /niet voor publicatie/i.test(String(rights.notes || ''))
      ? 'De bronrechten zijn als testmateriaal vastgelegd (niet voor publicatie).'
      : 'De bronrechten zijn niet bevestigd voor publicatie.' });
  }
  const sourceLang = normalizeSourceLanguage(project.analysis, project);
  const languages = (project.options?.languages || ['nl']).filter((l) => l !== 'original');
  for (const lang of languages) {
    const t = project.translations?.[lang];
    if (!t) {
      blockers.push({ code: 'TRANSLATION_MISSING', lang, message: `Vertaling voor ${lang.toUpperCase()} ontbreekt.` });
      continue;
    }
    if (lang === sourceLang) continue;
    if (t.quality?.reliable === false) {
      blockers.push({
        code: 'TRANSLATION_UNRELIABLE', lang, provider: t.provider || null,
        unreliable: t.quality.unreliable ?? null, total: t.quality.total ?? null,
        issues: (t.quality.issues || []).slice(0, 12).map((i) => ({ type: i.type, start: i.start, end: i.end })),
        message: `Vertaling ${lang.toUpperCase()} is onvoldoende betrouwbaar (${t.quality.unreliable ?? '?'} van ${t.quality.total ?? '?'} eenheden). Controleer en corrigeer de tekst.`
      });
    } else if (!t.quality && (t.provider === 'glossary' || t.provider === 'manual' || (t.uncertain || []).length > 0)) {
      blockers.push({
        code: 'TRANSLATION_UNVERIFIED', lang, provider: t.provider || null,
        message: `Vertaling ${lang.toUpperCase()} gebruikt provider ${t.provider || 'onbekend'} zonder betrouwbaarheidscontrole.`
      });
    }
  }
  for (const short of project.shorts?.items || []) {
    for (const [lang, loc] of Object.entries(short.localization || {})) {
      if (loc?.needs_review) {
        blockers.push({ code: 'SHORT_TRANSLATION_REVIEW', short: short.index, lang, message: `Short ${short.index} (${lang.toUpperCase()}) bevat niet-vertrouwde vertaling.` });
      }
    }
    for (const [lang, t] of Object.entries(short.translations || {})) {
      if (lang !== sourceLang && t?.quality?.reliable === false) {
        blockers.push({
          code: 'SHORT_TRANSLATION_UNRELIABLE', short: short.index, lang,
          unreliable: t.quality.unreliable ?? null, total: t.quality.total ?? null,
          message: `Vertaling van Short ${short.index} (${lang.toUpperCase()}) is onvoldoende betrouwbaar.`
        });
      }
    }
  }
  return {
    publication_ready: blockers.length === 0,
    status: blockers.length === 0 ? 'PUBLICATION_READY' : 'BLOCKED',
    blockers,
    checked_at: nowIso()
  };
}

export async function exportPublicationPackage(projectId) {
  let project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  const allOutputs = collectReadyOutputs(project);
  const renders = allOutputs.map((entry) => entry.render);
  const shortThumbnails = (project.shorts?.items || []).flatMap((s) => Object.values(s.thumbnails || {}).filter(Boolean));
  if (renders.length === 0) throw new Error('Render eerst minimaal één video voordat je het publicatiepakket exporteert.');
  if (!project.thumbnails?.variants?.length && !shortThumbnails.length) throw new Error('Genereer eerst thumbnails.');
  const settings = loadSettings();
  const brand = loadBrandProfile();

  const kit = await generateCommercialKit(project);
  const registration = await buildRegistrationPayload(project);
  const resolvedProducts = await resolveCommerceProducts(project);
  const links = await trackedAffiliateLinks(project, resolvedProducts.primary_products);
  const pkgDir = ensureCleanDir(projectFile(project.id, 'package'));
  const files = [];
  const addCopy = (src, rel) => {
    if (copyIfExists(src, path.join(pkgDir, rel))) files.push(rel);
  };
  const addText = (rel, text) => {
    writeText(path.join(pkgDir, rel), text);
    files.push(rel);
  };
  const addJson = (rel, value) => {
    writeJsonAtomic(path.join(pkgDir, rel), value);
    files.push(rel);
  };

  // 1. Publication-ready videos (full renders and per-Short renders)
  for (const { render, short } of allOutputs) {
    if (short) {
      addCopy(render.file, `shorts/short_${short.index}/video/${render.lang}_${render.format}.mp4`);
      if (render.srt_file) addCopy(render.srt_file, `shorts/short_${short.index}/subtitles/${render.lang}.srt`);
      if (render.vtt_file) addCopy(render.vtt_file, `shorts/short_${short.index}/subtitles/${render.lang}.vtt`);
    } else {
      addCopy(render.file, `video/${render.lang}_${render.format}.mp4`);
      if (render.trailer_file) addCopy(render.trailer_file, `video/trailer_${render.lang}_${render.format}.mp4`);
    }
  }

  // 1b. Shorts metadata per language (title, description, hashtags, thumbnail, voice-over text)
  const shortItems = project.shorts?.items || [];
  if (shortItems.length) {
    const manifest = { generated_at: nowIso(), mode: 'shorts', kind: project.shorts.kind || 'vertical-long', max_seconds: 180, shorts: [] };
    for (const short of shortItems) {
      const entry = {
        index: short.index, start: short.start, end: short.end,
        content_duration: short.content_duration, total_duration: short.total_duration,
        score: short.score, reasons: short.reasons || [], step_numbers: short.step_numbers || [],
        title_source: short.title_source, languages: {}
      };
      for (const lang of ['nl', 'de', 'en']) {
        const loc = short.localization?.[lang];
        const thumb = short.thumbnails?.[lang] || null;
        if (!loc) continue;
        const render = (short.renders || []).find((r) => r.lang === lang && r.status === 'READY');
        const channel = channelSummary(lang);
        const meta = {
          channel,
          lang,
          title: loc.title,
          description: loc.description,
          hashtags: loc.hashtags || [],
          thumbnail_headline: loc.thumbnail_headline,
          thumbnail_kicker: loc.thumbnail_kicker,
          needs_review: Boolean(loc.needs_review),
          voiceover_text: loc.voiceover_text || '',
          video: render ? `shorts/short_${short.index}/video/${render.lang}_${render.format}.mp4` : null,
          duration_seconds: render?.duration ?? short.total_duration,
          thumbnail: thumb ? `shorts/short_${short.index}/thumbnails/vertical_${lang}.jpg` : null
        };
        entry.languages[lang] = { title: meta.title, description: meta.description, needs_review: meta.needs_review, video: meta.video, thumbnail: meta.thumbnail, duration_seconds: meta.duration_seconds };
        addJson(`shorts/short_${short.index}/${lang}_youtube.json`, meta);
        if (thumb?.file) addCopy(thumb.file, `shorts/short_${short.index}/thumbnails/vertical_${lang}.jpg`);
      }
      manifest.shorts.push(entry);
    }
    addJson('shorts/shorts_manifest.json', manifest);
  }

  // 2. Thumbnails
  const variants = project.thumbnails?.variants || [];
  for (const v of variants) {
    addCopy(v.file, `thumbnails/${v.variant}_${v.lang}_${v.width}x${v.height}.jpg`);
  }
  const primaryLang = project.options.languages.includes('nl') ? 'nl' : (project.options.languages[0] || 'nl');
  for (const variant of ['horizontal', 'vertical']) {
    const best = variants.find((v) => v.variant === variant && v.lang === primaryLang) || variants.find((v) => v.variant === variant);
    if (best) {
      const target = variant === 'horizontal' ? 'thumbnails/horizontal_1280x720.jpg' : 'thumbnails/vertical_1080x1920.jpg';
      addCopy(best.file, target);
    }
  }

  // 3. Subtitles per language
  const languages = [...new Set(renders.map((r) => r.lang))];
  const fullRenders = renders.filter((r) => !r.short_index);
  for (const lang of languages) {
    const render = fullRenders.find((r) => r.lang === lang && r.format === 'youtube-16x9') || fullRenders.find((r) => r.lang === lang);
    if (render?.srt_file) addCopy(render.srt_file, `subtitles/${lang}.srt`);
    if (render?.vtt_file) addCopy(render.vtt_file, `subtitles/${lang}.vtt`);
  }

  // 3b. Channel profiles and market-specific affiliate link sets (existing engine only)
  const channelProfiles = allChannelSummaries().filter((c) => languages.includes(c.language) || !languages.length);
  addJson('channels/profiles.json', { generated_at: nowIso(), profiles: channelProfiles });
  for (const channel of channelProfiles) {
    addJson(`channels/${channel.id}/affiliate_links.json`, {
      generated_at: nowIso(),
      channel,
      market: channel.market,
      policy: 'Alleen aanbiedingen die in de bestaande STIHLDecoder-engine ACTIVE en markt-eligibel zijn voor deze markt. Two-Gate, marktvoorwaarden en Activation-First blijven ongewijzigd.',
      links: links.filter((entry) => entry.market === channel.market)
    });
  }

  // 4. YouTube titles, descriptions, hashtags, keywords, chapters, pinned comments
  for (const lang of ['nl', 'de', 'en']) {
    const locale = kit.locales[lang];
    if (!locale) continue;
    addText(`youtube/${lang}_title.txt`, kit.titles[lang].commercial);
    addText(`youtube/${lang}_youtube_title.txt`, kit.titles[lang].youtube);
    addText(`youtube/${lang}_description.txt`, locale.description);
    addText(`youtube/${lang}_pinned_comment.txt`, kit.pinned_comments[lang] || '');
    addText(`youtube/${lang}_hashtags.txt`, (kit.hashtags[lang] || []).join(' '));
    addText(`youtube/${lang}_keywords.txt`, (kit.keywords[lang] || []).join(', '));
    if (kit.chapters[lang]) addText(`youtube/${lang}_chapters.txt`, kit.chapters[lang]);
  }
  if (kit.locales.combined) {
    addText('youtube/combined_description.txt', kit.locales.combined.description);
    addText('youtube/combined_pinned_comment.txt', kit.locales.combined.pinned_comment || '');
  }

  // 5. Affiliate information (existing engine only)
  addJson('affiliate/affiliate_links.json', {
    generated_at: nowIso(),
    video_key: project.id,
    policy: 'Alleen aanbiedingen die in de bestaande STIHLDecoder-engine ACTIVE en markt-eligibel zijn. Two-Gate, marktvoorwaarden en Activation-First blijven ongewijzigd.',
    summary: kit.affiliate_summary,
    missing_offers: kit.missing_offers,
    links
  });
  addText('affiliate/README.txt', [
    'Affiliate-informatie is gegenereerd met de bestaande STIHLDecoder-engine.',
    'Alleen geverifieerde ACTIVE aanbiedingen hebben een kooplink.',
    'Producten zonder bewezen aanbieding (NEEDS_EVIDENCE) hebben alleen een duurzame link naar STIHLDecoder.nl.',
    'Neem de affiliatevermelding op in de YouTube-beschrijving; die staat al in youtube/*_description.txt.'
  ].join('\n'));

  // 6. Project settings and source/rights information
  const publicSettingsSnapshot = { ...settings };
  delete publicSettingsSnapshot.port;
  addJson('project_settings.json', {
    exported_at: nowIso(),
    project_id: project.id,
    title: project.title,
    titles: project.titles,
    options: project.options,
    products: project.products,
    languages,
    formats: [...new Set(renders.map((r) => r.format))],
    channels: channelProfiles,
    shorts_mode: shortItems.length ? 'shorts' : 'single',
    brand: renderBrandSummary(brand),
    brand_profile: brand,
    terminology: terminologySnapshot(),
    studio_settings: publicSettingsSnapshot,
    renders: renders.map((r) => ({
      key: r.key, lang: r.lang, format: r.format, width: r.width, height: r.height, duration: r.duration,
      encoder: r.encoder, created_at: r.created_at, checks: r.checks, timeline: r.timeline
    })),
    thumbnails: {
      frame_time: project.thumbnails?.frame_time ?? null,
      headlines: project.thumbnails?.headlines ?? null,
      kickers: project.thumbnails?.kickers ?? null,
      variants: variants.map((v) => ({ variant: v.variant, lang: v.lang, width: v.width, height: v.height, frame_time: v.frame_time, headline: v.headline }))
    }
  });
  addJson('source_and_rights.json', {
    source: {
      type: project.source.type,
      input: project.source.input,
      filename: project.source.filename,
      original_sha256: project.source.original_sha256 || null,
      metadata: project.source.metadata,
      probe: project.source.probe,
      acquired_at: project.source.acquired_at,
      acquisition: project.source.acquisition || null
    },
    rights: project.rights,
    notes: [
      'Originele bronbestanden blijven onaangeroerd in de map originals van het project.',
      'Auteursrechtelijke watermerken en verplichte attributie worden niet verwijderd of afgedekt.',
      'Veiligheidswaarschuwingen worden altijd behouden.',
      'De technische inhoud van de instructie is niet aangepast: alleen stiltes, kaders, tekstopmaak en audio zijn bewerkt.',
      'Lettertype: Roboto Condensed (SIL Open Font License 1.1). Logo: bestaand STIHLDecoder.nl-logo (favicon-512x512.png); vervang dit in het huisstijlprofiel door het officiële logobestand indien gewenst.',
      'Muziek of voice-over van derden alleen gebruiken met aantoonbare toestemming; geen stemklonen en geen muziek uit externe video\'s.'
    ],
    detected_warnings_preserved: project.analysis?.warnings || [],
    analysis_uncertainties: (project.analysis?.uncertainties || []).map((u) => ({ type: u.type, message: u.message })),
    translations: Object.fromEntries(Object.entries(project.translations || {}).map(([lang, t]) => [lang, {
      provider: t.provider, translated_at: t.translated_at, source_hash: t.source_hash, glossary_version: t.glossary_version,
      uncertain_count: t.uncertain?.length || 0,
      uncertain: (t.uncertain || []).map((u) => ({ type: u.type, start: u.start, end: u.end, message: u.message }))
    }]))
  });

  // 7. Registration + VideoObject (only with verified publish datetime)
  addJson('registration_payload.json', {
    generated_at: nowIso(),
    published: Boolean(project.publish?.published),
    validation: registration.validation,
    endpoint: registration.endpoint,
    method: registration.method,
    payload: registration.input,
    dashboard_registration: project.publish?.dashboard_registration || null
  });
  if (kit.video_object_valid && kit.video_object) {
    addJson('videoobject.json', kit.video_object);
  } else {
    addText('videoobject.NOT_AVAILABLE.txt', [
      'VideoObject is niet gegenereerd.',
      'Reden: er is nog geen geverifieerde YouTube-publicatiedatum en -tijd vastgelegd.',
      'Registreer de video na daadwerkelijke publicatie in de Video Studio; gebruik daarbij de echte datum en tijd uit YouTube Studio. Vul nooit een geschatte datum in.'
    ].join('\n'));
  }

  addText('README.txt', [
    `STIHLDecoder Video Studio publicatiepakket — ${project.title}`,
    `Geëxporteerd: ${nowIso()}`,
    '',
    'Inhoud:',
    '- video/          MP4-video\'s per taal en formaat (plus optionele trailer)',
    '- shorts/         Zelfstandige Shorts (max. 180 s) per taal met titel, beschrijving, thumbnail en ondertitels',
    '- channels/       Kanaalprofielen (NL: STIHLDecoder.nl, DE: STIHLDecoder.nl/de/) met marktgerichte affiliatelinks',
    '- publication_readiness.json  Publicatiestatus en blokkades (bijv. onbetrouwbare vertaling of testrechten)',
    '- previews.json   Afspeelbare voorbeelden per video/Short met thumbnail, titel, beschrijving en hashtags',
    '- seo/gsc_keywords.json  Gebruikte bestaande GSC-query\'s en natuurlijke titelbron',
    '- thumbnails/     Horizontale (1280×720) en verticale (1080×1920) thumbnails per taal',
    '- subtitles/      SRT- en VTT-ondertitels per taal',
    '- youtube/        Titels, beschrijvingen (NL/DE/EN/gecombineerd), hoofdstukken, hashtags, zoekwoorden, vastgezette reacties',
    '- affiliate/      Geverifieerde kooplinks en duurzame STIHLDecoder-links uit de bestaande affiliate-engine',
    '- project_settings.json, source_and_rights.json, registration_payload.json, videoobject.json',
    '',
    'Publicatie: upload de video zelf op YouTube, gebruik daarna de knop "Registreren na publicatie" in de Video Studio met de echte publicatiedatum en -tijd. Automatische publicatie op YouTube is niet ingebouwd; goedkeuring blijft handmatig.'
  ].join('\n'));

  const readiness = computePublicationReadiness(project, allOutputs);
  addJson('publication_readiness.json', readiness);
  const previews = buildProjectPreviews(project, kit);
  addJson('previews.json', { generated_at: nowIso(), count: previews.length, previews });
  if (kit.seo) addJson('seo/gsc_keywords.json', { generated_at: nowIso(), ...kit.seo });

  const manifest = {
    dir: pkgDir,
    created_at: nowIso(),
    file_count: files.length,
    publication_ready: readiness.publication_ready,
    publication_status: readiness.status,
    publication_blockers: readiness.blockers.map((b) => b.code),
    files,
    kit_summary: {
      products: kit.products.length,
      active_offer_products_nl: kit.affiliate_summary.products_with_active_offer_nl,
      active_offer_products_de: kit.affiliate_summary.products_with_active_offer_de,
      needs_evidence: kit.affiliate_summary.needs_evidence,
      video_object_valid: kit.video_object_valid
    }
  };
  project = updateProject(projectId, (p) => ({ ...p, package: manifest, publication_readiness: readiness }));
  return { package: manifest, project, publication_readiness: readiness };
}
