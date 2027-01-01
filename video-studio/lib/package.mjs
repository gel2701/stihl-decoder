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

export async function exportPublicationPackage(projectId) {
  let project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  const renders = (project.renders || []).filter((r) => r.status === 'READY' && fs.existsSync(r.file));
  if (renders.length === 0) throw new Error('Render eerst minimaal één video voordat je het publicatiepakket exporteert.');
  if (!project.thumbnails?.variants?.length) throw new Error('Genereer eerst thumbnails.');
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

  // 1. Publication-ready videos
  for (const render of renders) {
    addCopy(render.file, `video/${render.lang}_${render.format}.mp4`);
    if (render.trailer_file) addCopy(render.trailer_file, `video/trailer_${render.lang}_${render.format}.mp4`);
  }

  // 2. Thumbnails
  const variants = project.thumbnails.variants || [];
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
  for (const lang of languages) {
    const render = renders.find((r) => r.lang === lang && r.format === 'youtube-16x9') || renders.find((r) => r.lang === lang);
    if (render?.srt_file) addCopy(render.srt_file, `subtitles/${lang}.srt`);
    if (render?.vtt_file) addCopy(render.vtt_file, `subtitles/${lang}.vtt`);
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
    brand: renderBrandSummary(brand),
    brand_profile: brand,
    terminology: terminologySnapshot(),
    studio_settings: publicSettingsSnapshot,
    renders: renders.map((r) => ({
      key: r.key, lang: r.lang, format: r.format, width: r.width, height: r.height, duration: r.duration,
      encoder: r.encoder, created_at: r.created_at, checks: r.checks, timeline: r.timeline
    })),
    thumbnails: {
      frame_time: project.thumbnails.frame_time,
      headlines: project.thumbnails.headlines,
      kickers: project.thumbnails.kickers,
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
    '- video/          Publicatieklare MP4-video\'s per taal en formaat (plus optionele trailer)',
    '- thumbnails/     Horizontale (1280×720) en verticale (1080×1920) thumbnails per taal',
    '- subtitles/      SRT- en VTT-ondertitels per taal',
    '- youtube/        Titels, beschrijvingen (NL/DE/EN/gecombineerd), hoofdstukken, hashtags, zoekwoorden, vastgezette reacties',
    '- affiliate/      Geverifieerde kooplinks en duurzame STIHLDecoder-links uit de bestaande affiliate-engine',
    '- project_settings.json, source_and_rights.json, registration_payload.json, videoobject.json',
    '',
    'Publicatie: upload de video zelf op YouTube, gebruik daarna de knop "Registreren na publicatie" in de Video Studio met de echte publicatiedatum en -tijd. Automatische publicatie op YouTube is niet ingebouwd; goedkeuring blijft handmatig.'
  ].join('\n'));

  const manifest = {
    dir: pkgDir,
    created_at: nowIso(),
    file_count: files.length,
    files,
    kit_summary: {
      products: kit.products.length,
      active_offer_products_nl: kit.affiliate_summary.products_with_active_offer_nl,
      active_offer_products_de: kit.affiliate_summary.products_with_active_offer_de,
      needs_evidence: kit.affiliate_summary.needs_evidence,
      video_object_valid: kit.video_object_valid
    }
  };
  project = updateProject(projectId, (p) => ({ ...p, package: manifest }));
  return { package: manifest, project };
}
