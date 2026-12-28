/**
 * Central STIHLDecoder instruction-video component.
 *
 * One registry drives every placement, modal, structured-data block and
 * analytics event. Future videos only need one entry in INSTRUCTION_VIDEOS:
 * link them to model slugs, part numbers and maintenance topics, then use
 * findInstructionVideos() or renderInstructionVideoTriggerHtml().
 *
 * The module is browser-safe: it has no Node imports and can be served
 * directly to the browser (see PUBLIC_EXACT_FILES in server.js).
 *
 * Privacy and performance:
 * - No iframe or external player script is rendered on page load.
 * - The thumbnail is a local lazy-loaded asset with explicit dimensions.
 * - The YouTube privacy-enhanced player loads only after an explicit click.
 * - If consent is "denied", the player is not loaded at all.
 * - Analytics payloads are allowlisted and never accept serial-number fields.
 */

export const INSTRUCTION_VIDEO_MODAL_ID = 'stihl-instruction-video-modal';
export const INSTRUCTION_VIDEO_SCRIPT_ATTR = 'data-stihl-instruction-video';
export const INSTRUCTION_VIDEO_LOCAL_THUMBNAIL = '/src/assets/instruction-video-serial-ms391-ms311.jpg';
export const INSTRUCTION_VIDEO_CHAIN_KEY = 'chain-selection-stihl';
export const INSTRUCTION_VIDEO_CHAIN_LOCAL_THUMBNAIL = '/src/assets/instruction-video-chain-2sI8UYaj0Bk.jpg';
export const INSTRUCTION_VIDEO_START_CAUSES_KEY = 'start-causes-stihl';
export const INSTRUCTION_VIDEO_START_CAUSES_LOCAL_THUMBNAIL = '/src/assets/instruction-video-start-6-causes-x_5tzX4gI0g.jpg';
export const INSTRUCTION_VIDEO_COLD_WARM_START_KEY = 'cold-warm-start-stihl';
export const INSTRUCTION_VIDEO_COLD_WARM_START_LOCAL_THUMBNAIL = '/src/assets/instruction-video-cold-warm-start-izA9L2ynIGw.jpg';
export const INSTRUCTION_VIDEO_SESSION_KEY = 'stihl_instruction_video_viewed_v1';
export const INSTRUCTION_VIDEO_SESSION_WINDOW_MS = 30 * 60 * 1000;
export const INSTRUCTION_VIDEO_CONSENT_KEY = 'stihl_cookie_consent';
export const INSTRUCTION_VIDEO_JSONLD_MARKER = '<!--STIHL_INSTRUCTION_VIDEO_JSONLD-->';
export const INSTRUCTION_VIDEO_STYLESHEET_PATH = '/css/instruction-video.css';

const SITE_ORIGIN = 'https://www.stihldecoder.nl';
const DEFAULT_VIDEO_KEY = 'serial-location-ms391-ms311';

// Official YouTube channel that owns every registered instruction video.
export const YOUTUBE_CHANNEL_ID = 'UCRpgQkqBA26f1KwNw6IMyog';
export const YOUTUBE_UPLOAD_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Validate a full ISO 8601 upload timestamp. A date without time/timezone or a
 * datetime without timezone is rejected: Google Search Console needs a full
 * timestamp with explicit timezone. No value is ever filled in automatically.
 */
export function validateUploadDateTime(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return { valid: false, code: 'UPLOAD_DATE_MISSING', message: 'uploadDate ontbreekt.' };
  }
  const raw = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)
    || /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(raw)) {
    return { valid: false, code: 'UPLOAD_DATE_TIMEZONE_MISSING', message: 'uploadDate mist een volledige tijd en tijdzone (bijvoorbeeld 2026-12-24T20:27:10Z).' };
  }
  if (!YOUTUBE_UPLOAD_DATE_PATTERN.test(raw)) {
    return { valid: false, code: 'UPLOAD_DATE_INVALID', message: 'uploadDate is geen geldige ISO 8601-datum/tijd met tijdzone.' };
  }
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/);
  if (!match) {
    return { valid: false, code: 'UPLOAD_DATE_INVALID', message: 'uploadDate is geen geldige ISO 8601-datum/tijd met tijdzone.' };
  }
  const [, year, month, day, hour, minute, second, , zone, , offsetHour, offsetMinute] = match;
  const y = Number(year), mo = Number(month), d = Number(day), h = Number(hour), mi = Number(minute), s = Number(second);
  const calendar = new Date(Date.UTC(y, mo - 1, d));
  const calendarOk = calendar.getUTCFullYear() === y && calendar.getUTCMonth() === mo - 1 && calendar.getUTCDate() === d;
  if (!calendarOk || h > 23 || mi > 59 || s > 59) {
    return { valid: false, code: 'UPLOAD_DATE_INVALID', message: 'uploadDate bevat een ongeldige kalenderdatum of kloktijd.' };
  }
  if (zone !== 'Z') {
    const oh = Number(offsetHour), om = Number(offsetMinute);
    if (oh > 14 || om > 59 || (oh === 14 && om !== 0)) {
      return { valid: false, code: 'UPLOAD_DATE_INVALID', message: 'uploadDate bevat een ongeldige tijdzone-offset.' };
    }
  }
  if (Number.isNaN(Date.parse(raw))) {
    return { valid: false, code: 'UPLOAD_DATE_INVALID', message: 'uploadDate is niet parseerbaar als datum/tijd.' };
  }
  return { valid: true, code: null, message: null, normalized: raw };
}

/**
 * Validate the metadata needed for a complete, safe VideoObject. Returns
 * errors instead of a partial schema; callers must omit the VideoObject when
 * valid is false while keeping the normal video UI.
 */
export function validateVideoObjectMetadata(video) {
  const errors = [];
  if (!video || typeof video !== 'object') {
    return { valid: false, errors: [{ field: 'video', code: 'VIDEO_MISSING', message: 'Videometadata ontbreekt.' }], upload_date_status: 'MISSING', normalized_upload_date: null };
  }
  if (!String(video.youtubeTitle || '').trim()) {
    errors.push({ field: 'name', code: 'NAME_MISSING', message: 'VideoObject name (videotitel) ontbreekt.' });
  }
  const thumbnails = Array.isArray(video.thumbnailUrl) ? video.thumbnailUrl : [video.thumbnailUrl];
  if (thumbnails.length === 0 || thumbnails.some((url) => typeof url !== 'string' || !url.trim())) {
    errors.push({ field: 'thumbnailUrl', code: 'THUMBNAIL_URL_MISSING', message: 'VideoObject thumbnailUrl ontbreekt.' });
  } else {
    for (const url of thumbnails) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') throw new Error('not https');
      } catch {
        errors.push({ field: 'thumbnailUrl', code: 'THUMBNAIL_URL_INVALID', message: 'VideoObject thumbnailUrl is ongeldig: ' + url });
      }
    }
  }
  const upload = validateUploadDateTime(video.uploadDate);
  if (!upload.valid) {
    errors.push({ field: 'uploadDate', code: upload.code, message: upload.message });
  }
  let embedOk = false;
  if (typeof video.embedUrl === 'string' && video.embedUrl.trim()) {
    try {
      const parsed = new URL(video.embedUrl);
      const expectedPath = '/embed/' + video.youtubeId;
      embedOk = parsed.protocol === 'https:'
        && ['www.youtube-nocookie.com', 'www.youtube.com'].includes(parsed.hostname)
        && parsed.pathname === expectedPath
        && parsed.search === '';
    } catch {
      embedOk = false;
    }
  }
  if (!embedOk) {
    errors.push({ field: 'embedUrl', code: 'EMBED_URL_INVALID', message: 'VideoObject embedUrl is ongeldig of past niet bij de bevestigde YouTube-ID.' });
  }
  return {
    valid: errors.length === 0,
    errors,
    upload_date_status: upload.valid ? 'VALID' : (upload.code === 'UPLOAD_DATE_MISSING' ? 'MISSING' : 'INVALID'),
    normalized_upload_date: upload.valid ? upload.normalized : null
  };
}

/**
 * Verified on 2026-12-24 via YouTube oEmbed, the public watch page and a
 * HEAD/GET check of the maxres thumbnail and nocookie embed. Duration was not
 * publicly exposed, so it is deliberately omitted from the VideoObject.
 */
const CHAIN_VIDEO_COPY = Object.freeze({
  'nl-NL': Object.freeze({
    eyebrow: 'STIHL kettingzagen · zaagkettingen',
    triggerLabel: 'Welke zaagketting past op mijn machine?',
    triggerAria: 'Bekijk de instructievideo: welke zaagketting past op mijn machine?',
    playLabel: 'Video afspelen',
    playAria: 'Instructievideo afspelen: welke zaagketting past op mijn STIHL kettingzaag?',
    modalTitle: 'Welke zaagketting past op jouw STIHL kettingzaag?',
    modalSubtitle: 'Instructievideo over kettingsteek, groefbreedte, aandrijfschakels en zaagbladlengte',
    scopeNote: 'De video laat zien hoe je kettingsteek, groefbreedte (aandrijfschakel), aantal aandrijfschakels en zaagbladlengte afstemt op jouw machine. Voorbeeldmaten uit de video zijn niet universeel passend: controleer altijd de specificaties en handleiding van je eigen STIHL-model.',
    languageNotice: '',
    followUp: 'Vind de juiste zaagketting voor jouw STIHL-machine.',
    followUpHref: '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen',
    followUpAria: 'Vind de juiste zaagketting voor jouw STIHL-machine in de onderdelenzoeker.',
    youtubeLink: 'Bekijk op YouTube',
    youtubeLinkAria: 'Bekijk de instructievideo op YouTube in een nieuw tabblad',
    closeLabel: 'Video sluiten',
    consentDenied: 'De externe video is niet geladen omdat u cookies heeft geweigerd. Gebruik de YouTube-link om de video te bekijken.',
    afterVideoLabel: 'Vervolgstap na de video'
  }),
  'de-DE': Object.freeze({
    eyebrow: 'STIHL Motorsägen · Sägeketten',
    triggerLabel: 'Welche Sägekette passt auf meine Maschine?',
    triggerAria: 'Instructievideo ansehen: Welche Sägekette passt auf meine Maschine?',
    playLabel: 'Video abspielen',
    playAria: 'Instructievideo abspielen: Welche Sägekette passt auf deine STIHL Motorsäge?',
    modalTitle: 'Welche Sägekette passt auf deine STIHL Motorsäge?',
    modalSubtitle: 'Instructievideo über Kettenteilung, Nutbreite, Treibglieder und Führungsschienenlänge',
    scopeNote: 'Das Video zeigt, wie du Kettenteilung, Nutbreite (Treibgliedstärke), Anzahl der Treibglieder und die Länge der Führungsschiene auf deine Maschine abstimmst. Die Beispielmaße im Video passen nicht universell: Prüfe immer die Spezifikationen und die Anleitung deiner eigenen STIHL-Maschine.',
    languageNotice: 'Hinweis: Das Video enthält niederländische Bildschirmtexte.',
    followUp: 'Finde die passende Sägekette für deine STIHL-Maschine.',
    followUpHref: '/de/modelle/',
    followUpAria: 'Finde die passende Sägekette für deine STIHL-Maschine auf der Ersatzteilseite.',
    youtubeLink: 'Auf YouTube ansehen',
    youtubeLinkAria: 'Instructievideo auf YouTube in einem neuen Tab öffnen',
    closeLabel: 'Video schließen',
    consentDenied: 'Das externe Video wurde nicht geladen, weil Sie Cookies abgelehnt haben. Öffnen Sie die Video-Seite über den YouTube-Link.',
    afterVideoLabel: 'Nächster Schritt nach dem Video'
  })
});

const START_CAUSES_COPY = Object.freeze({
  'nl-NL': Object.freeze({
    eyebrow: 'STIHL kettingzagen · startproblemen',
    triggerLabel: 'Video: 6 oorzaken bij startproblemen',
    triggerAria: 'Bekijk de instructievideo: 6 oorzaken bij startproblemen van een STIHL kettingzaag',
    playLabel: 'Video afspelen',
    playAria: 'Instructievideo afspelen: 6 oorzaken bij startproblemen van een STIHL kettingzaag',
    modalTitle: 'Kettingzaag start niet? De 6 oorzaken',
    modalSubtitle: 'Instructievideo over brandstof, luchtfilter, bougie, uitlaat, compressie en brandstoftoevoer',
    scopeNote: 'De video noemt zes veelvoorkomende oorzaken van startproblemen. Gebruik de diagnosehulp en de handleiding van jouw model voor de veilige controle; de video vervangt geen modelgerichte handleiding.',
    languageNotice: '',
    followUp: 'Open de diagnosehulp: kettingzaag start niet',
    followUpHref: '/gidsen/stihl-kettingzaag-start-niet/#diagnose',
    followUpAria: 'Open de diagnosehulp: kettingzaag start niet',
    youtubeLink: 'Bekijk op YouTube',
    youtubeLinkAria: 'Bekijk de instructievideo op YouTube in een nieuw tabblad',
    closeLabel: 'Video sluiten',
    consentDenied: 'De externe video is niet geladen omdat u cookies heeft geweigerd. Gebruik de YouTube-link om de video te bekijken.',
    afterVideoLabel: 'Vervolgstap na de video'
  }),
  'de-DE': Object.freeze({
    eyebrow: 'STIHL Motorsägen · Startprobleme',
    triggerLabel: 'Video: 6 Ursachen bei Startproblemen',
    triggerAria: 'Instructievideo ansehen: 6 Ursachen bei Startproblemen einer STIHL Motorsäge',
    playLabel: 'Video abspielen',
    playAria: 'Instructievideo abspielen: 6 Ursachen bei Startproblemen einer STIHL Motorsäge',
    modalTitle: 'Motorsäge springt nicht an? Die 6 Ursachen',
    modalSubtitle: 'Instructievideo über Kraftstoff, Luftfilter, Zündkerze, Auspuff, Kompression und Kraftstoffzufuhr',
    scopeNote: 'Das Video nennt sechs häufige Ursachen für Startprobleme (niederländische Bildschirmtexte). Nutze die Diagnosehilfe und die Anleitung deines Modells für die sichere Prüfung; das Video ersetzt keine modellspezifische Anleitung.',
    languageNotice: 'Hinweis: Das Video enthält niederländische Bildschirmtexte.',
    followUp: 'Zur Diagnosehilfe: Motorsäge springt nicht an',
    followUpHref: '/de/ratgeber/stihl-motorsaege-springt-nicht-an/#diagnose',
    followUpAria: 'Zur Diagnosehilfe: Motorsäge springt nicht an',
    youtubeLink: 'Auf YouTube ansehen',
    youtubeLinkAria: 'Instructievideo auf YouTube in einem neuen Tab öffnen',
    closeLabel: 'Video schließen',
    consentDenied: 'Das externe Video wurde nicht geladen, weil Sie Cookies abgelehnt haben. Öffnen Sie die Video-Seite über den YouTube-Link.',
    afterVideoLabel: 'Nächster Schritt nach dem Video'
  })
});

const COLD_WARM_START_COPY = Object.freeze({
  'nl-NL': Object.freeze({
    eyebrow: 'STIHL kettingzagen · koud & warm starten',
    triggerLabel: 'Video: koud en warm starten',
    triggerAria: 'Bekijk de instructievideo: koud en warm starten van een STIHL kettingzaag',
    playLabel: 'Video afspelen',
    playAria: 'Instructievideo afspelen: koud en warm starten van een STIHL kettingzaag',
    modalTitle: 'Kettingzaag koud en warm starten',
    modalSubtitle: 'Instructievideo over de koude start, de warme start en veelvoorkomende bedieningsfouten',
    scopeNote: 'De video laat de koude en warme startprocedure zien. De juiste stand van choke, startknop en decompressieklep verschilt per STIHL-model en generatie: controleer altijd de handleiding van jouw machine.',
    languageNotice: '',
    followUp: 'Open de diagnosehulp: kettingzaag start niet',
    followUpHref: '/gidsen/stihl-kettingzaag-start-niet/#diagnose',
    followUpAria: 'Open de diagnosehulp: kettingzaag start niet',
    youtubeLink: 'Bekijk op YouTube',
    youtubeLinkAria: 'Bekijk de instructievideo op YouTube in een nieuw tabblad',
    closeLabel: 'Video sluiten',
    consentDenied: 'De externe video is niet geladen omdat u cookies heeft geweigerd. Gebruik de YouTube-link om de video te bekijken.',
    afterVideoLabel: 'Vervolgstap na de video'
  }),
  'de-DE': Object.freeze({
    eyebrow: 'STIHL Motorsägen · Kalt- & Warmstart',
    triggerLabel: 'Video: Kalt- und Warmstart',
    triggerAria: 'Instructievideo ansehen: Kalt- und Warmstart einer STIHL Motorsäge',
    playLabel: 'Video abspielen',
    playAria: 'Instructievideo abspielen: Kalt- und Warmstart einer STIHL Motorsäge',
    modalTitle: 'Motorsäge kalt und warm starten',
    modalSubtitle: 'Instructievideo über den Kaltstart, den Warmstart und häufige Bedienfehler',
    scopeNote: 'Das Video zeigt den Kalt- und Warmstartvorgang (niederländische Bildschirmtexte). Die richtige Stellung von Choke, Stoppschalter und Dekompressionsventil unterscheidet sich je nach STIHL-Modell und Generation: Prüfe immer die Anleitung deiner Maschine.',
    languageNotice: 'Hinweis: Das Video enthält niederländische Bildschirmtexte.',
    followUp: 'Zur Diagnosehilfe: Motorsäge springt nicht an',
    followUpHref: '/de/ratgeber/stihl-motorsaege-springt-nicht-an/#diagnose',
    followUpAria: 'Zur Diagnosehilfe: Motorsäge springt nicht an',
    youtubeLink: 'Auf YouTube ansehen',
    youtubeLinkAria: 'Instructievideo auf YouTube in einem neuen Tab öffnen',
    closeLabel: 'Video schließen',
    consentDenied: 'Das externe Video wurde nicht geladen, weil Sie Cookies abgelehnt haben. Öffnen Sie die Video-Seite über den YouTube-Link.',
    afterVideoLabel: 'Nächster Schritt nach dem Video'
  })
});

const CLEANING_VIDEO_COPY = Object.freeze({
  'nl-NL': Object.freeze({
    eyebrow: 'STIHL kettingzagen · onderhoud',
    triggerLabel: 'Video: kettingzaag schoonmaken in 7 stappen',
    triggerAria: 'Bekijk de instructievideo: kettingzaag schoonmaken in 7 stappen met Care & Clean Kit MS Plus',
    playLabel: 'Video afspelen',
    playAria: 'Instructievideo afspelen: kettingzaag schoonmaken in 7 stappen',
    modalTitle: 'Kettingzaag schoonmaken in 7 stappen',
    modalSubtitle: 'Instructievideo over reinigen met de Care & Clean Kit MS Plus en VarioClean',
    scopeNote: 'De video laat zien hoe je een STIHL kettingzaag in zeven stappen reinigt. Gebruik reinigingsmiddelen volgens de gebruiksaanwijzing en controleer altijd de handleiding van jouw model.',
    languageNotice: '',
    followUp: 'Onderhoud & accessoires voor je kettingzaag',
    followUpHref: '/onderhoud-accessoires/',
    followUpAria: 'Bekijk onderhoud & accessoires voor je kettingzaag',
    youtubeLink: 'Bekijk op YouTube',
    youtubeLinkAria: 'Bekijk de instructievideo op YouTube in een nieuw tabblad',
    closeLabel: 'Video sluiten',
    consentDenied: 'De externe video is niet geladen omdat u cookies heeft geweigerd. Gebruik de YouTube-link om de video te bekijken.',
    afterVideoLabel: 'Vervolgstap na de video'
  }),
  'de-DE': Object.freeze({
    eyebrow: 'STIHL Motorsägen · Pflege',
    triggerLabel: 'Video: Motorsäge in 7 Schritten reinigen',
    triggerAria: 'Instructievideo ansehen: Motorsäge in 7 Schritten reinigen',
    playLabel: 'Video abspielen',
    playAria: 'Instructievideo abspielen: Motorsäge in 7 Schritten reinigen',
    modalTitle: 'Motorsäge in 7 Schritten reinigen',
    modalSubtitle: 'Instructievideo über die Reinigung mit dem Care & Clean Kit MS Plus und VarioClean',
    scopeNote: 'Das Video zeigt, wie du eine STIHL Motorsäge in sieben Schritten reinigst (niederländische Bildschirmtexte). Verwende Reinigungsmittel gemäß Anleitung und prüfe immer die Anleitung deines Modells.',
    languageNotice: 'Hinweis: Das Video enthält niederländische Bildschirmtexte.',
    followUp: 'Pflege & Zubehör für deine Motorsäge',
    followUpHref: '/de/pflege-zubehoer/',
    followUpAria: 'Pflege & Zubehör für deine Motorsäge ansehen',
    youtubeLink: 'Auf YouTube ansehen',
    youtubeLinkAria: 'Instructievideo auf YouTube in einem neuen Tab öffnen',
    closeLabel: 'Video schließen',
    consentDenied: 'Das externe Video wurde nicht geladen, weil Sie Cookies abgelehnt haben. Öffnen Sie die Video-Seite über den YouTube-Link.',
    afterVideoLabel: 'Nächster Schritt nach dem Video'
  })
});

const MOWING_LINE_VIDEO_COPY = Object.freeze({
  'nl-NL': Object.freeze({
    eyebrow: 'STIHL bosmaaiers · TrimCut 31-2',
    triggerLabel: 'Video: maaidraad vervangen bij TrimCut 31-2',
    triggerAria: 'Bekijk de instructievideo: maaidraad vervangen bij een TrimCut 31-2 maaikop',
    playLabel: 'Video afspelen',
    playAria: 'Instructievideo afspelen: maaidraad vervangen bij TrimCut 31-2',
    modalTitle: 'Maaidraad vervangen bij TrimCut 31-2',
    modalSubtitle: 'Instructievideo over het vervangen van maaidraad bij de STIHL TrimCut 31-2',
    scopeNote: 'De video laat zien hoe je de maaidraad vervangt bij een STIHL bosmaaier met een TrimCut 31-2 maaikop. Controleer altijd de diameter, lengte en handleiding van jouw machine; niet elke maaidraad is universeel passend.',
    languageNotice: '',
    followUp: 'Bekijk maaidraad en bosmaaieronderdelen',
    followUpHref: '/onderdelen/?q=maaidraad',
    followUpAria: 'Bekijk maaidraad en bosmaaieronderdelen in de onderdelenzoeker',
    youtubeLink: 'Bekijk op YouTube',
    youtubeLinkAria: 'Bekijk de instructievideo op YouTube in een nieuw tabblad',
    closeLabel: 'Video sluiten',
    consentDenied: 'De externe video is niet geladen omdat u cookies heeft geweigerd. Gebruik de YouTube-link om de video te bekijken.',
    afterVideoLabel: 'Vervolgstap na de video'
  }),
  'de-DE': Object.freeze({
    eyebrow: 'STIHL Freischneider · TrimCut 31-2',
    triggerLabel: 'Video: Mähfaden bei TrimCut 31-2 wechseln',
    triggerAria: 'Instructievideo ansehen: Mähfaden bei TrimCut 31-2 wechseln',
    playLabel: 'Video abspielen',
    playAria: 'Instructievideo abspielen: Mähfaden bei TrimCut 31-2 wechseln',
    modalTitle: 'Mähfaden bei TrimCut 31-2 wechseln',
    modalSubtitle: 'Instructievideo über den Wechsel des Mähfadens am STIHL TrimCut 31-2',
    scopeNote: 'Das Video zeigt, wie du den Mähfaden an einem STIHL Freischneider mit TrimCut 31-2 Mähkopf wechselst (niederländische Bildschirmtexte). Prüfe immer Durchmesser, Länge und Anleitung deiner Maschine; nicht jeder Mähfaden ist universell geeignet.',
    languageNotice: 'Hinweis: Das Video enthält niederländische Bildschirmtexte.',
    followUp: 'Mähfaden und Freischneider-Ersatzteile ansehen',
    followUpHref: '/de/modelle/',
    followUpAria: 'Mähfaden und Freischneider-Ersatzteile ansehen',
    youtubeLink: 'Auf YouTube ansehen',
    youtubeLinkAria: 'Instructievideo auf YouTube in einem neuen Tab öffnen',
    closeLabel: 'Video schließen',
    consentDenied: 'Das externe Video wurde nicht geladen, weil Sie Cookies abgelehnt haben. Öffnen Sie die Video-Seite über den YouTube-Link.',
    afterVideoLabel: 'Nächster Schritt nach dem Video'
  })
});

export const INSTRUCTION_VIDEOS = Object.freeze({
  [DEFAULT_VIDEO_KEY]: Object.freeze({
    key: DEFAULT_VIDEO_KEY,
    youtubeId: 'vzwNEZ-K9QE',
    youtubeTitle: 'STIHLDecoder Serienummer MS391 MS311',
    watchUrl: 'https://www.youtube.com/shorts/vzwNEZ-K9QE',
    canonicalWatchUrl: 'https://www.youtube.com/watch?v=vzwNEZ-K9QE',
    embedUrl: 'https://www.youtube-nocookie.com/embed/vzwNEZ-K9QE',
    youtubeChannelUrl: 'https://www.youtube.com/@Stihldecoder',
    uploadDate: '2026-12-21T23:00:10Z',
    duration: null,
    inLanguage: 'nl-NL',
    hasDutchScreenText: true,
    thumbnailUrl: 'https://i.ytimg.com/vi/vzwNEZ-K9QE/oar2.jpg',
    localThumbnailPath: INSTRUCTION_VIDEO_LOCAL_THUMBNAIL,
    thumbnailWidth: 1080,
    thumbnailHeight: 1920,
    aspectRatio: '9 / 16',
    title: {
      nl: 'Waar vind ik mijn serienummer? (STIHL MS 391 en MS 311)',
      de: 'Wo finde ich meine Seriennummer? (STIHL MS 391 und MS 311)'
    },
    description: {
      nl: 'Instructievideo van STIHLDecoder: waar staat het serienummer bij de STIHL MS 391 en MS 311? De video toont de locatie voor deze modellen; bij andere modellen kan de locatie verschillen.',
      de: 'Instructievideo von STIHLDecoder (niederländische Bildschirmtexte): Wo befindet sich die Seriennummer bei der STIHL MS 391 und MS 311? Bei anderen Modellen kann die Position abweichen.'
    },
    // Scope is deliberately limited to the models confirmed in this video.
    models: Object.freeze(['ms-391', 'ms-311']),
    modelNames: Object.freeze(['MS 391', 'MS 311']),
    categories: Object.freeze([]),
    parts: Object.freeze([]),
    maintenance: Object.freeze([]),
    topics: Object.freeze(['serial-number', 'machine-identification']),
    verifiedMetadataSource: 'YouTube kanaal-RSS-feed (Atom, kanaal UCRpgQkqBA26f1KwNw6IMyog), published exact gecontroleerd op 2026-12-28'
  }),
  [INSTRUCTION_VIDEO_CHAIN_KEY]: Object.freeze({
    key: INSTRUCTION_VIDEO_CHAIN_KEY,
    youtubeId: '2sI8UYaj0Bk',
    youtubeTitle: 'STIHLDecoder Juiste zaagketting kiezen',
    watchUrl: 'https://www.youtube.com/watch?v=2sI8UYaj0Bk',
    canonicalWatchUrl: 'https://www.youtube.com/watch?v=2sI8UYaj0Bk',
    embedUrl: 'https://www.youtube-nocookie.com/embed/2sI8UYaj0Bk',
    youtubeChannelUrl: 'https://www.youtube.com/@Stihldecoder',
    uploadDate: '2026-12-24T00:18:02Z',
    duration: null,
    inLanguage: 'nl-NL',
    hasDutchScreenText: true,
    thumbnailUrl: 'https://i.ytimg.com/vi/2sI8UYaj0Bk/maxresdefault.jpg',
    localThumbnailPath: INSTRUCTION_VIDEO_CHAIN_LOCAL_THUMBNAIL,
    thumbnailWidth: 1280,
    thumbnailHeight: 720,
    aspectRatio: '16 / 9',
    title: {
      nl: 'Welke zaagketting past op jouw STIHL kettingzaag?',
      de: 'Welche Sägekette passt auf deine STIHL Motorsäge?'
    },
    description: {
      nl: 'Instructievideo van STIHLDecoder: hoe bepaal je welke zaagketting op je STIHL kettingzaag past? Let op kettingsteek, groefbreedte (aandrijfschakel), aantal aandrijfschakels en de lengte van je zaagblad. Raadpleeg altijd de handleiding en specificaties van je eigen machine; voorbeeldmaten in de video zijn niet universeel toepasbaar.',
      de: 'Instructievideo von STIHLDecoder (niederländische Bildschirmtexte): Wie bestimmst du, welche Sägekette auf deine STIHL Motorsäge passt? Beachte Kettenteilung, Nutbreite (Treibgliedstärke), Anzahl der Treibglieder und die Länge der Führungsschiene. Prüfe immer die Anleitung und Spezifikationen deiner eigenen Maschine; die Beispielmaße im Video gelten nicht universell.'
    },
    // Applies to all chainsaws rather than a single model; pages decide placement.
    models: Object.freeze([]),
    modelNames: Object.freeze([]),
    categories: Object.freeze(['kettingzagen', 'accu-kettingzagen']),
    parts: Object.freeze([]),
    maintenance: Object.freeze([]),
    topics: Object.freeze(['saw-chain', 'chain-selection', 'kettingsteek', 'groefbreedte', 'aandrijfschakels', 'zaagblad']),
    copy: CHAIN_VIDEO_COPY,
    verifiedMetadataSource: 'YouTube kanaal-RSS-feed (Atom, kanaal UCRpgQkqBA26f1KwNw6IMyog), published exact gecontroleerd op 2026-12-28'
  }),
  [INSTRUCTION_VIDEO_START_CAUSES_KEY]: Object.freeze({
    key: INSTRUCTION_VIDEO_START_CAUSES_KEY,
    youtubeId: 'x_5tzX4gI0g',
    youtubeTitle: 'STIHLDecoder Kettingzaag start niet 6 oorzaken',
    watchUrl: 'https://www.youtube.com/watch?v=x_5tzX4gI0g',
    canonicalWatchUrl: 'https://www.youtube.com/watch?v=x_5tzX4gI0g',
    embedUrl: 'https://www.youtube-nocookie.com/embed/x_5tzX4gI0g',
    youtubeChannelUrl: 'https://www.youtube.com/@Stihldecoder',
    uploadDate: '2026-12-24T18:02:30Z',
    duration: null,
    inLanguage: 'nl-NL',
    hasDutchScreenText: true,
    thumbnailUrl: 'https://i.ytimg.com/vi/x_5tzX4gI0g/maxresdefault.jpg',
    localThumbnailPath: INSTRUCTION_VIDEO_START_CAUSES_LOCAL_THUMBNAIL,
    thumbnailWidth: 1280,
    thumbnailHeight: 720,
    aspectRatio: '16 / 9',
    title: {
      nl: 'Kettingzaag start niet? De 6 oorzaken',
      de: 'Motorsäge springt nicht an? Die 6 Ursachen'
    },
    description: {
      nl: 'Instructievideo van STIHLDecoder: zes veelvoorkomende oorzaken waarom een STIHL kettingzaag niet start, van brandstof en luchtfilter tot bougie, uitlaat, compressie en brandstoftoevoer.',
      de: 'Instructievideo von STIHLDecoder (niederländische Bildschirmtexte): sechs häufige Ursachen, warum eine STIHL Motorsäge nicht anspringt, von Kraftstoff und Luftfilter bis Zündkerze, Auspuff, Kompression und Kraftstoffzufuhr.'
    },
    models: Object.freeze([]),
    modelNames: Object.freeze([]),
    categories: Object.freeze(['kettingzagen']),
    parts: Object.freeze([]),
    maintenance: Object.freeze([]),
    topics: Object.freeze(['start-problems', 'troubleshooting', 'fuel', 'ignition', 'compression']),
    about: Object.freeze({
      nl: Object.freeze(['STIHL kettingzaag start niet', 'Kettingzaag startproblemen', 'Kettingzaag onderhoud en reparatie']),
      de: Object.freeze(['STIHL Motorsäge springt nicht an', 'Startprobleme bei Motorsägen', 'Motorsägen-Wartung und -Reparatur'])
    }),
    copy: START_CAUSES_COPY,
    verifiedMetadataSource: 'YouTube kanaal-RSS-feed (Atom, kanaal UCRpgQkqBA26f1KwNw6IMyog), published exact gecontroleerd op 2026-12-28; duur niet publiek beschikbaar'
  }),
  [INSTRUCTION_VIDEO_COLD_WARM_START_KEY]: Object.freeze({
    key: INSTRUCTION_VIDEO_COLD_WARM_START_KEY,
    youtubeId: 'izA9L2ynIGw',
    youtubeTitle: 'STIHLDecoder Kettingzaag koud en warm starten instructie',
    watchUrl: 'https://www.youtube.com/watch?v=izA9L2ynIGw',
    canonicalWatchUrl: 'https://www.youtube.com/watch?v=izA9L2ynIGw',
    embedUrl: 'https://www.youtube-nocookie.com/embed/izA9L2ynIGw',
    youtubeChannelUrl: 'https://www.youtube.com/@Stihldecoder',
    uploadDate: '2026-12-24T00:54:45Z',
    duration: null,
    inLanguage: 'nl-NL',
    hasDutchScreenText: true,
    thumbnailUrl: 'https://i.ytimg.com/vi/izA9L2ynIGw/maxresdefault.jpg',
    localThumbnailPath: INSTRUCTION_VIDEO_COLD_WARM_START_LOCAL_THUMBNAIL,
    thumbnailWidth: 1280,
    thumbnailHeight: 720,
    aspectRatio: '16 / 9',
    title: {
      nl: 'Kettingzaag koud en warm starten',
      de: 'Motorsäge kalt und warm starten'
    },
    description: {
      nl: 'Instructievideo van STIHLDecoder: hoe start je een STIHL kettingzaag koud en warm? Let op de startprocedure, choke en het verschil per model en generatie.',
      de: 'Instructievideo von STIHLDecoder (niederländische Bildschirmtexte): Wie startest du eine STIHL Motorsäge kalt und warm? Beachte den Startvorgang, den Choke und die Unterschiede je nach Modell und Generation.'
    },
    models: Object.freeze([]),
    modelNames: Object.freeze([]),
    categories: Object.freeze(['kettingzagen']),
    parts: Object.freeze([]),
    maintenance: Object.freeze([]),
    topics: Object.freeze(['cold-start', 'warm-start', 'starting-procedure', 'choke']),
    about: Object.freeze({
      nl: Object.freeze(['STIHL kettingzaag koud starten', 'STIHL kettingzaag warm starten', 'Startprocedure kettingzaag']),
      de: Object.freeze(['STIHL Motorsäge kalt starten', 'STIHL Motorsäge warm starten', 'Startvorgang Motorsäge'])
    }),
    copy: COLD_WARM_START_COPY,
    verifiedMetadataSource: 'YouTube kanaal-RSS-feed (Atom, kanaal UCRpgQkqBA26f1KwNw6IMyog), published exact gecontroleerd op 2026-12-28; duur niet publiek beschikbaar'
  }),
  'cleaning-maintenance-care-clean-kit': Object.freeze({
    key: 'cleaning-maintenance-care-clean-kit',
    youtubeId: 'CO6mNhjLfIM',
    youtubeTitle: 'STIHL kettingzaag schoonmaken in 7 stappen | Care & Clean Kit MS Plus',
    watchUrl: 'https://www.youtube.com/watch?v=CO6mNhjLfIM',
    canonicalWatchUrl: 'https://www.youtube.com/watch?v=CO6mNhjLfIM',
    embedUrl: 'https://www.youtube-nocookie.com/embed/CO6mNhjLfIM',
    youtubeChannelUrl: 'https://www.youtube.com/@Stihldecoder',
    uploadDate: '2026-12-24T20:27:10Z',
    duration: null,
    inLanguage: 'nl-NL',
    hasDutchScreenText: true,
    thumbnailUrl: 'https://i.ytimg.com/vi/CO6mNhjLfIM/maxresdefault.jpg',
    localThumbnailPath: null,
    thumbnailWidth: 1280,
    thumbnailHeight: 720,
    aspectRatio: '16 / 9',
    title: {
      nl: 'Kettingzaag schoonmaken in 7 stappen | Care & Clean Kit MS Plus',
      de: 'Motorsäge in 7 Schritten reinigen | Care & Clean Kit MS Plus'
    },
    description: {
      nl: 'Instructievideo van STIHLDecoder: reinig je STIHL kettingzaag in zeven stappen met de Care & Clean Kit MS Plus en VarioClean.',
      de: 'Instructievideo von STIHLDecoder (niederländische Bildschirmtexte): Reinige deine STIHL Motorsäge in sieben Schritten mit dem Care & Clean Kit MS Plus und VarioClean.'
    },
    models: Object.freeze([]),
    modelNames: Object.freeze([]),
    categories: Object.freeze(['kettingzagen']),
    parts: Object.freeze([]),
    maintenance: Object.freeze([]),
    topics: Object.freeze(['cleaning', 'maintenance', 'care-clean-kit', 'varioclean']),
    about: Object.freeze({
      nl: Object.freeze(['STIHL kettingzaag schoonmaken', 'Care & Clean Kit MS Plus', 'VarioClean']),
      de: Object.freeze(['STIHL Motorsäge reinigen', 'Care & Clean Kit MS Plus', 'VarioClean'])
    }),
    copy: CLEANING_VIDEO_COPY,
    verifiedMetadataSource: 'YouTube kanaal-RSS-feed (Atom, kanaal UCRpgQkqBA26f1KwNw6IMyog), published exact gecontroleerd op 2026-12-28'
  }),
  'mowing-line-trimcut-31-2': Object.freeze({
    key: 'mowing-line-trimcut-31-2',
    youtubeId: 'pFIZ9W1XIb4',
    youtubeTitle: 'STIHLDecoder TrimCut 31-2 draad vervangen',
    watchUrl: 'https://www.youtube.com/watch?v=pFIZ9W1XIb4',
    canonicalWatchUrl: 'https://www.youtube.com/watch?v=pFIZ9W1XIb4',
    embedUrl: 'https://www.youtube-nocookie.com/embed/pFIZ9W1XIb4',
    youtubeChannelUrl: 'https://www.youtube.com/@Stihldecoder',
    uploadDate: '2026-12-23T23:32:02Z',
    duration: null,
    inLanguage: 'nl-NL',
    hasDutchScreenText: true,
    thumbnailUrl: 'https://i.ytimg.com/vi/pFIZ9W1XIb4/maxresdefault.jpg',
    localThumbnailPath: null,
    thumbnailWidth: 1280,
    thumbnailHeight: 720,
    aspectRatio: '16 / 9',
    title: {
      nl: 'Maaidraad vervangen bij TrimCut 31-2',
      de: 'Mähfaden bei TrimCut 31-2 wechseln'
    },
    description: {
      nl: 'Instructievideo van STIHLDecoder: vervang stap voor stap de maaidraad bij een STIHL bosmaaier met TrimCut 31-2 maaikop.',
      de: 'Instructievideo von STIHLDecoder (niederländische Bildschirmtexte): Wechsle den Mähfaden an einem STIHL Freischneider mit TrimCut 31-2 Mähkopf Schritt für Schritt.'
    },
    models: Object.freeze(['trimcut-31-2']),
    modelNames: Object.freeze(['TrimCut 31-2']),
    categories: Object.freeze(['bosmaaiers']),
    parts: Object.freeze([]),
    maintenance: Object.freeze([]),
    topics: Object.freeze(['mowing-line', 'line-replacement', 'trimcut-31-2']),
    about: Object.freeze({
      nl: Object.freeze(['TrimCut 31-2', 'Maaidraad vervangen', 'STIHL bosmaaier onderhoud']),
      de: Object.freeze(['TrimCut 31-2', 'Mähfaden wechseln', 'STIHL Freischneider Wartung'])
    }),
    copy: MOWING_LINE_VIDEO_COPY,
    verifiedMetadataSource: 'YouTube kanaal-RSS-feed (Atom, kanaal UCRpgQkqBA26f1KwNw6IMyog), published exact gecontroleerd op 2026-12-28'
  })
});

const VIDEO_COPY = Object.freeze({
  'nl-NL': Object.freeze({
    eyebrow: 'STIHL MS 391 · MS 311',
    triggerLabel: 'Waar vind ik mijn serienummer?',
    triggerAria: 'Bekijk de instructievideo: waar vind ik mijn serienummer?',
    playLabel: 'Video afspelen',
    playAria: 'Instructievideo afspelen: waar vind ik mijn serienummer?',
    modalTitle: 'Waar vind ik mijn serienummer?',
    modalSubtitle: 'Instructievideo voor de STIHL MS 391 en MS 311',
    scopeNote: 'In de video zie je waar het serienummer bij de STIHL MS 391 en MS 311 zit. Voor andere modellen kan de locatie verschillen.',
    languageNotice: '',
    followUp: 'Serienummer gevonden? Zoek jouw machine op.',
    followUpHref: '/#decoder',
    followUpAria: 'Serienummer gevonden? Zoek jouw machine op in de serienummerzoeker.',
    youtubeLink: 'Bekijk op YouTube',
    youtubeLinkAria: 'Bekijk de instructievideo op YouTube in een nieuw tabblad',
    closeLabel: 'Video sluiten',
    consentDenied: 'De externe video is niet geladen omdat u cookies heeft geweigerd. Gebruik de YouTube-link om de video te bekijken.',
    afterVideoLabel: 'Vervolgstap na de video'
  }),
  'de-DE': Object.freeze({
    eyebrow: 'STIHL MS 391 · MS 311',
    triggerLabel: 'Wo finde ich meine Seriennummer?',
    triggerAria: 'Instructievideo ansehen: Wo finde ich meine Seriennummer?',
    playLabel: 'Video abspielen',
    playAria: 'Instructievideo abspielen: Wo finde ich meine Seriennummer?',
    modalTitle: 'Wo finde ich meine Seriennummer?',
    modalSubtitle: 'Instructievideo für die STIHL MS 391 und MS 311',
    scopeNote: 'Im Video wird gezeigt, wo sich die Seriennummer bei der STIHL MS 391 und MS 311 befindet. Bei anderen Modellen kann die Position abweichen.',
    languageNotice: 'Hinweis: Das Video enthält niederländische Bildschirmtexte.',
    followUp: 'Seriennummer gefunden? Suche jetzt deine Maschine.',
    followUpHref: '/de/seriennummer/',
    followUpAria: 'Seriennummer gefunden? Suche jetzt deine Maschine im Seriennummern-Decoder.',
    youtubeLink: 'Auf YouTube ansehen',
    youtubeLinkAria: 'Instructievideo auf YouTube in einem neuen Tab öffnen',
    closeLabel: 'Video schließen',
    consentDenied: 'Das externe Video wurde nicht geladen, weil Sie Cookies abgelehnt haben. Öffnen Sie die Video-Seite über den YouTube-Link.',
    afterVideoLabel: 'Nächster Schritt nach dem Video'
  })
});

const SAFE_ANALYTICS_PARAM_KEYS = Object.freeze([
  'video_id',
  'video_key',
  'video_placement',
  'placement',
  'page_path',
  'source_page',
  'section_context',
  'action_context',
  'after_video',
  'model_slug',
  'locale',
  'market'
]);

const SAFE_ANALYTICS_VALUE_KEYS = new Set([
  'video_placement',
  'placement',
  'section_context',
  'action_context'
]);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

export function normalizeInstructionVideoLocale(locale) {
  const raw = String(locale || '').trim().toLowerCase();
  return raw.startsWith('de') ? 'de-DE' : 'nl-NL';
}

export function getInstructionVideoCopy(locale = 'nl-NL', videoRef = DEFAULT_VIDEO_KEY) {
  const normalized = normalizeInstructionVideoLocale(locale);
  const video = getInstructionVideo(videoRef);
  const videoCopy = video?.copy?.[normalized];
  if (videoCopy) return Object.freeze({ ...VIDEO_COPY[normalized], ...videoCopy });
  return VIDEO_COPY[normalized];
}

/**
 * Resolve a video by registry key or YouTube ID. Returns null when unknown.
 */
export function getInstructionVideo(keyOrYoutubeId = DEFAULT_VIDEO_KEY) {
  const needle = String(keyOrYoutubeId || '').trim();
  if (!needle) return null;
  if (INSTRUCTION_VIDEOS[needle]) return INSTRUCTION_VIDEOS[needle];
  return Object.values(INSTRUCTION_VIDEOS).find((video) => video.youtubeId === needle) || null;
}

/**
 * Generic registry lookup for future instruction videos. All provided
 * criteria must match. Empty/undefined criteria are ignored.
 *
 * Example: findInstructionVideos({ modelSlug: 'ms-391', maintenance: 'chain-tensioning' })
 */
export function matchesInstructionVideo(video, { modelSlug = null, partNumber = null, maintenance = null, topic = null, category = null } = {}) {
  if (!video || typeof video !== 'object') return false;
  const normalizedModel = modelSlug ? String(modelSlug).trim().toLowerCase() : null;
  const normalizedPart = partNumber ? String(partNumber).replace(/\s+/g, '').toLowerCase() : null;
  const normalizedMaintenance = maintenance ? String(maintenance).trim().toLowerCase() : null;
  const normalizedTopic = topic ? String(topic).trim().toLowerCase() : null;
  const normalizedCategory = category ? String(category).trim().toLowerCase() : null;
  const models = Array.isArray(video.models) ? video.models : [];
  const parts = Array.isArray(video.parts) ? video.parts : [];
  const maintenanceTopics = Array.isArray(video.maintenance) ? video.maintenance : [];
  const topics = Array.isArray(video.topics) ? video.topics : [];
  const categories = Array.isArray(video.categories) ? video.categories : [];
  if (normalizedModel && !models.some((entry) => String(entry).toLowerCase() === normalizedModel)) return false;
  if (normalizedPart && !parts.some((entry) => String(entry).replace(/\s+/g, '').toLowerCase() === normalizedPart)) return false;
  if (normalizedMaintenance && !maintenanceTopics.some((entry) => String(entry).toLowerCase() === normalizedMaintenance)) return false;
  if (normalizedTopic && !topics.some((entry) => String(entry).toLowerCase() === normalizedTopic)) return false;
  if (normalizedCategory && !categories.some((entry) => String(entry).toLowerCase() === normalizedCategory)) return false;
  return true;
}

export function findInstructionVideos(criteria = {}) {
  return Object.values(INSTRUCTION_VIDEOS).filter((video) => matchesInstructionVideo(video, criteria));
}

export function findInstructionVideosForModel(modelSlug, { topic = null } = {}) {
  if (!modelSlug) return [];
  return findInstructionVideos({ modelSlug, topic });
}

export function getInstructionVideoForModel(modelSlug, options = {}) {
  return findInstructionVideosForModel(modelSlug, options)[0] || null;
}

export function isChainsawVideoModel(model) {
  if (!model || typeof model !== 'object') return false;
  const categorySlug = String(model.category_slug || '').trim().toLowerCase();
  const category = String(model.category || '').trim().toLowerCase();
  const isChainsawCategory = ['kettingzagen', 'accu-kettingzagen'].includes(categorySlug)
    || /kettingzaag|motorsäge|motorsaege|chainsaw/.test(category);
  if (!isChainsawCategory) return false;
  // Pole pruners and pruning saws share the kettingzagen category slug but are
  // not chainsaws; keep their pages free of the chainsaw chain-selection video.
  return !/hoogsnoeier|snoeizaag|hochentaster|heckenschere|pole pruner|pruning saw/.test(category);
}

export function isPetrolChainsawForStartVideo(model) {
  if (!isChainsawVideoModel(model)) return false;
  const categorySlug = String(model.category_slug || '').trim().toLowerCase();
  const category = String(model.category || '').trim().toLowerCase();
  const fuel = String(model.fuel_type || model.fuel || model.drive_type || '').trim().toLowerCase();
  const name = String(model.model_name || model.name || '').trim().toLowerCase();
  if (categorySlug === 'accu-kettingzagen' || categorySlug === 'elektrische-kettingzagen') return false;
  if (/battery|accu|electric|elektro|akku/.test(fuel)) return false;
  if (/accu|batterij|elektro|electric|akku/.test(category)) return false;
  if (/^\s*(?:msa|mse|e)\s*\d/i.test(name)) return false;
  if (/\b(?:akku|accu|batterij|battery|elektro|electric)\b/.test(name)) return false;
  return true;
}

export function findInstructionVideosForCategory(categorySlug) {
  if (!categorySlug) return [];
  return findInstructionVideos({ category: categorySlug });
}

/**
 * Only an explicit "denied" consent blocks the external player. Without a
 * stored choice the click itself is the user interaction that loads it.
 */
export function canLoadEmbed(consent) {
  return consent !== 'denied';
}

/**
 * Allowlisted analytics payload. Any serial-number, query or freeform key is
 * dropped here before data reaches GA4 or the first-party telemetry endpoint.
 */
export function sanitizeInstructionVideoAnalyticsParams(params = {}) {
  const safe = {};
  if (!params || typeof params !== 'object') return safe;
  for (const key of SAFE_ANALYTICS_PARAM_KEYS) {
    if (!(key in params)) continue;
    const value = params[key];
    if (value === undefined || value === null) continue;
    if (key === 'after_video') {
      if (typeof value === 'boolean') safe[key] = value;
      continue;
    }
    const text = String(value).trim();
    if (!text) continue;
    if (SAFE_ANALYTICS_VALUE_KEYS.has(key) && !/^[a-z0-9:_-]+$/i.test(text)) {
      safe[key] = text.toLowerCase().replace(/[^a-z0-9:_-]+/g, '_').slice(0, 64);
      continue;
    }
    safe[key] = text.slice(0, 120);
  }
  return safe;
}

/**
 * Convert a stored "video watched" marker into context for follow-up actions.
 * No serial number can be present in this shape.
 */
export function deriveAfterVideoContext(viewState, nowMs = Date.now()) {
  if (!viewState || typeof viewState !== 'object') return null;
  const startedAt = Number(viewState.started_at);
  if (!Number.isFinite(startedAt)) return null;
  if (nowMs - startedAt < 0 || nowMs - startedAt > INSTRUCTION_VIDEO_SESSION_WINDOW_MS) return null;
  const videoId = typeof viewState.video_id === 'string' ? viewState.video_id : null;
  if (!videoId) return null;
  return {
    video_id: videoId,
    video_key: typeof viewState.video_key === 'string' ? viewState.video_key : DEFAULT_VIDEO_KEY,
    video_placement: typeof viewState.video_placement === 'string' ? viewState.video_placement : 'generic',
    after_video: true
  };
}

function isLandscapeVideo(video) {
  return video.thumbnailWidth > video.thumbnailHeight || video.orientation === 'landscape';
}

function normalizeFollowUpHref(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (!(raw.startsWith('/') || raw.startsWith('#') || raw.startsWith('?'))) return null;
  if (raw.length > 320 || /[\u0000-\u001f"'<>]/.test(raw)) return null;
  return raw;
}

function normalizeFollowUpLabel(value) {
  const raw = String(value || '').trim();
  return raw ? raw.slice(0, 180) : null;
}

function buildTriggerAttributes(video, { placement, locale, modelSlug = null, followUpHref = null, followUpLabel = null }) {
  const safeFollowUpHref = normalizeFollowUpHref(followUpHref);
  const safeFollowUpLabel = normalizeFollowUpLabel(followUpLabel);
  return [
    'type="button"',
    'data-instruction-video-open="true"',
    `data-video-key="${escapeHtml(video.key)}"`,
    `data-video-id="${escapeHtml(video.youtubeId)}"`,
    `data-video-placement="${escapeHtml(placement)}"`,
    `data-video-locale="${escapeHtml(locale)}"`,
    modelSlug ? `data-video-model="${escapeHtml(modelSlug)}"` : '',
    safeFollowUpHref ? `data-video-followup-href="${escapeHtml(safeFollowUpHref)}"` : '',
    safeFollowUpLabel ? `data-video-followup-label="${escapeHtml(safeFollowUpLabel)}"` : '',
    'aria-haspopup="dialog"'
  ].filter(Boolean).join(' ');
}

/**
 * Render the visible trigger for a placement.
 * Variants:
 * - "link": compact button for the serial-number search input.
 * - "inline": compact button inside the add-machine modal.
 * - "card": 9:16 thumbnail card for model and serial-information pages.
 *
 * Never renders an iframe or autoplaying element.
 */
export function renderInstructionVideoTriggerHtml({
  video: videoRef = DEFAULT_VIDEO_KEY,
  locale = 'nl-NL',
  placement = 'generic',
  variant = 'link',
  modelSlug = null,
  followUpHref = null,
  followUpLabel = null
} = {}) {
  const video = getInstructionVideo(videoRef);
  if (!video) return '';
  const normalizedLocale = normalizeInstructionVideoLocale(locale);
  const copy = getInstructionVideoCopy(normalizedLocale, video.key);
  const attrs = buildTriggerAttributes(video, {
    placement,
    locale: normalizedLocale,
    modelSlug,
    followUpHref: followUpHref || copy.followUpHref,
    followUpLabel: followUpLabel || copy.followUp
  });
  const uploadValidation = validateUploadDateTime(video.uploadDate);
  const isoDate = uploadValidation.valid ? ` data-video-published="${escapeHtml(uploadValidation.normalized)}"` : '';
  const landscape = isLandscapeVideo(video);
  const aspectLabel = landscape ? '16:9' : '9:16';

  if (variant === 'card') {
    return `<button ${attrs} class="stihl-video-card${landscape ? ' stihl-video-card--landscape' : ''}" aria-label="${escapeHtml(copy.playAria)}"${isoDate}>
      <span class="stihl-video-card-thumb" data-video-aspect="${aspectLabel}">
        <img src="${escapeHtml(video.localThumbnailPath)}" alt="" width="${video.thumbnailWidth}" height="${video.thumbnailHeight}" loading="lazy" decoding="async">
        <span class="stihl-video-card-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
      </span>
      <span class="stihl-video-card-copy">
        <span class="stihl-video-card-eyebrow">${escapeHtml(copy.eyebrow)}</span>
        <span class="stihl-video-card-title">${escapeHtml(copy.triggerLabel)}</span>
        <span class="stihl-video-card-scope">${escapeHtml(copy.scopeNote)}</span>
        ${copy.languageNotice ? `<span class="stihl-video-card-lang">${escapeHtml(copy.languageNotice)}</span>` : ''}
        <span class="stihl-video-card-cta"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg> ${escapeHtml(copy.playLabel)}</span>
      </span>
    </button>`;
  }

  const extraClass = variant === 'inline' ? ' stihl-video-trigger--inline' : '';
  const wrapClass = variant === 'inline' ? 'stihl-video-trigger-wrap stihl-video-trigger-wrap--inline' : 'stihl-video-trigger-wrap';
  return `<span class="${wrapClass}" data-instruction-video-trigger-wrap="true">
      <button ${attrs} class="stihl-video-trigger${extraClass}" aria-label="${escapeHtml(copy.triggerAria)}"${isoDate}>
        <span class="stihl-video-trigger-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
        <span>${escapeHtml(copy.triggerLabel)}</span>
      </button>
      ${copy.languageNotice ? `<span class="stihl-video-trigger-note">${escapeHtml(copy.languageNotice)}</span>` : ''}
    </span>`;
}

/**
 * Schema.org VideoObject with only verified metadata. Duration is omitted
 * because YouTube did not expose a verified value.
 */
export function buildInstructionVideoJsonLd(video, locale = 'nl-NL') {
  const validation = validateVideoObjectMetadata(video);
  // Never publish an incomplete or invalid VideoObject; the visible video
  // trigger and modal stay available independently.
  if (!validation.valid) return null;
  const normalizedLocale = normalizeInstructionVideoLocale(locale);
  const copy = getInstructionVideoCopy(normalizedLocale, video.key);
  const node = {
    '@type': 'VideoObject',
    '@id': `${SITE_ORIGIN}/#video-${video.youtubeId}`,
    name: video.youtubeTitle,
    description: video.description[normalizedLocale === 'de-DE' ? 'de' : 'nl'],
    thumbnailUrl: [video.thumbnailUrl],
    uploadDate: video.uploadDate,
    embedUrl: video.embedUrl,
    url: video.watchUrl,
    sameAs: [video.canonicalWatchUrl],
    inLanguage: video.inLanguage,
    publisher: {
      '@type': 'Organization',
      name: 'STIHLDecoder',
      url: `${SITE_ORIGIN}/`
    },
    isPartOf: { '@id': `${SITE_ORIGIN}/#website` },
    about: (() => {
      const localeKey = normalizedLocale === 'de-DE' ? 'de' : 'nl';
      if (video.about && typeof video.about === 'object' && !Array.isArray(video.about)) {
        const names = Array.isArray(video.about[localeKey]) ? video.about[localeKey] : (Array.isArray(video.about.nl) ? video.about.nl : []);
        if (names.length > 0) return names.map((name) => ({ '@type': 'Thing', name }));
      }
      if (Array.isArray(video.about) && video.about.length > 0) {
        return video.about.map((name) => ({ '@type': 'Thing', name }));
      }
      return video.modelNames.length > 0
        ? video.modelNames.map((name) => ({ '@type': 'Thing', name: `STIHL ${name}` }))
        : [{ '@type': 'Thing', name: 'STIHL kettingzagen en zaagkettingen' }];
    })(),
    potentialAction: {
      '@type': 'WatchAction',
      target: video.watchUrl
    },
    text: copy.scopeNote
  };
  return {
    '@context': 'https://schema.org',
    ...node
  };
}

export function renderInstructionVideoJsonLd({ video: videoRef = DEFAULT_VIDEO_KEY, locale = 'nl-NL' } = {}) {
  const video = getInstructionVideo(videoRef);
  if (!video) return null;
  return buildInstructionVideoJsonLd(video, locale);
}

/**
 * Append the VideoObject node to an existing JSON-LD graph. Returns the same
 * object so callers can pass it straight to SeoMeta.
 */
export function appendInstructionVideoJsonLd(jsonLdData, options = {}) {
  if (!jsonLdData || typeof jsonLdData !== 'object') return jsonLdData;
  const node = renderInstructionVideoJsonLd(options);
  if (!node) return jsonLdData;
  const { '@context': _context, ...entity } = node;
  if (!Array.isArray(jsonLdData['@graph'])) {
    const context = jsonLdData['@context'];
    const existing = {};
    for (const [key, value] of Object.entries(jsonLdData)) {
      if (key !== '@context' && key !== '@graph') existing[key] = value;
    }
    for (const key of Object.keys(jsonLdData)) delete jsonLdData[key];
    if (context) jsonLdData['@context'] = context;
    jsonLdData['@graph'] = Object.keys(existing).length > 0 ? [existing] : [];
  }
  const alreadyPresent = jsonLdData['@graph'].some((entry) => entry && entry['@type'] === 'VideoObject' && entry['@id'] === entity['@id']);
  if (!alreadyPresent) jsonLdData['@graph'].push(entity);
  return jsonLdData;
}

function readHtmlAttribute(attributes, name) {
  const match = String(attributes || '').match(new RegExp(`\\b${name}="([^"]*)"`, 'i'));
  return match ? match[1] : null;
}

function renderJsonLdScript(videoRef, locale) {
  const data = renderInstructionVideoJsonLd({ video: videoRef, locale });
  if (!data) return '';
  return `<script type="application/ld+json">\n${JSON.stringify(data, null, 2)}\n</script>`;
}

/**
 * Server-side upgrade for static HTML (homepage):
 * - replaces data-instruction-video-mount placeholders with the real trigger
 * - replaces the JSON-LD marker with the VideoObject block
 * - adds the deferred module script when a trigger is present
 * Idempotent: calling it twice does not duplicate the script or JSON-LD.
 */
export function injectInstructionVideoIntoHtml(html) {
  if (typeof html !== 'string' || !html) return html;
  let output = html;

  output = output.replace(
    /<div\s+([^>]*data-instruction-video-mount="[^"]+"[^>]*)>\s*<\/div>/gi,
    (match, attributes) => {
      const videoRef = readHtmlAttribute(attributes, 'data-instruction-video-mount') || DEFAULT_VIDEO_KEY;
      const placement = readHtmlAttribute(attributes, 'data-instruction-video-placement') || 'generic';
      const locale = readHtmlAttribute(attributes, 'data-instruction-video-locale') || 'nl-NL';
      const variant = readHtmlAttribute(attributes, 'data-instruction-video-variant') || 'link';
      const modelSlug = readHtmlAttribute(attributes, 'data-instruction-video-model');
      const followUpHref = readHtmlAttribute(attributes, 'data-instruction-video-followup-href');
      const followUpLabel = readHtmlAttribute(attributes, 'data-instruction-video-followup-label');
      return renderInstructionVideoTriggerHtml({ video: videoRef, placement, locale, variant, modelSlug, followUpHref, followUpLabel });
    }
  );

  if (output.includes(INSTRUCTION_VIDEO_JSONLD_MARKER)) {
    output = output.replace(INSTRUCTION_VIDEO_JSONLD_MARKER, renderJsonLdScript(DEFAULT_VIDEO_KEY, 'nl-NL'));
  }

  const needsAssets = output.includes('data-instruction-video-open="true"');
  const hasScript = output.includes(`${INSTRUCTION_VIDEO_SCRIPT_ATTR}="1"`);
  const hasStyles = output.includes('data-stihl-instruction-video-css="1"');
  if (needsAssets) {
    const tags = [
      !hasStyles ? `<link rel="stylesheet" href="${INSTRUCTION_VIDEO_STYLESHEET_PATH}?v=instruction-video-3" data-stihl-instruction-video-css="1">` : '',
      !hasScript ? `<script type="module" src="/src/components/InstructionVideo.js?v=instruction-video-3" ${INSTRUCTION_VIDEO_SCRIPT_ATTR}="1"></script>` : ''
    ].filter(Boolean).join('\n  ');
    if (tags) {
      if (output.includes('</head>')) {
        output = output.replace('</head>', `  ${tags}\n</head>`);
      } else if (output.includes('</body>')) {
        output = output.replace('</body>', `  ${tags}\n</body>`);
      } else {
        output += `\n${tags}`;
      }
    }
  }

  return output;
}

export function buildInstructionVideoScriptTag() {
  return `<script type="module" src="/src/components/InstructionVideo.js?v=instruction-video-3" ${INSTRUCTION_VIDEO_SCRIPT_ATTR}="1"></script>`;
}

/* --------------------------------------------------------------------------
 * Browser behaviour
 * ------------------------------------------------------------------------ */

function readConsent() {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(INSTRUCTION_VIDEO_CONSENT_KEY);
    if (stored) return stored;
  } catch {
    // Fall through to the cookie mirror used by SiteAnalytics.js.
  }
  try {
    const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${INSTRUCTION_VIDEO_CONSENT_KEY}=([^;]+)`));
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

function readViewState() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(INSTRUCTION_VIDEO_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeViewState(state) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(INSTRUCTION_VIDEO_SESSION_KEY, JSON.stringify(state));
  } catch {
    // Session storage may be unavailable (private mode); analytics still runs per page.
  }
}

function pageLocale() {
  if (typeof window === 'undefined') return 'nl-NL';
  return window.location.pathname === '/de' || window.location.pathname.startsWith('/de/') ? 'de-DE' : 'nl-NL';
}

function isSerialLikeInput(value) {
  const normalized = String(value || '').replace(/\s+/g, '');
  return /^\d{7,12}$/.test(normalized);
}

function sendVideoEvent(eventName, params) {
  if (typeof window === 'undefined') return;
  const safe = sanitizeInstructionVideoAnalyticsParams({
    ...params,
    page_path: params?.page_path || window.location.pathname || '/',
    locale: params?.locale || pageLocale(),
    market: params?.market || (pageLocale() === 'de-DE' ? 'DE' : 'NL')
  });
  // Never forward anything except the allowlisted video fields.
  if (typeof window.trackStihlEvent === 'function') {
    window.trackStihlEvent(eventName, safe);
  }
}

function buildModalHtml(video, locale, options = {}) {
  const copy = getInstructionVideoCopy(locale, video.key);
  const landscape = isLandscapeVideo(video);
  const aspectLabel = landscape ? '16:9' : '9:16';
  const followUpHref = normalizeFollowUpHref(options.followUpHref) || copy.followUpHref;
  const followUpLabel = normalizeFollowUpLabel(options.followUpLabel) || copy.followUp;
  return `<div class="stihl-video-dialog${landscape ? ' stihl-video-dialog--landscape' : ''}" role="document">
    <div class="stihl-video-dialog-head">
      <div class="stihl-video-dialog-heading">
        <p class="stihl-video-eyebrow">${escapeHtml(copy.eyebrow)}</p>
        <h2 id="stihl-video-modal-title" class="stihl-video-title">${escapeHtml(copy.modalTitle)}</h2>
        <p class="stihl-video-subtitle">${escapeHtml(copy.modalSubtitle)}</p>
      </div>
      <button type="button" class="stihl-video-close" data-video-close aria-label="${escapeHtml(copy.closeLabel)}">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
    <div class="stihl-video-stage" data-video-stage="facade" data-video-aspect="${aspectLabel}" style="aspect-ratio: ${video.aspectRatio || '9 / 16'};">
      <button type="button" class="stihl-video-poster" data-video-play aria-label="${escapeHtml(copy.playAria)}">
        <img class="stihl-video-poster-img" src="${escapeHtml(video.localThumbnailPath)}" alt="" width="${video.thumbnailWidth}" height="${video.thumbnailHeight}" decoding="async">
        <span class="stihl-video-poster-shade" aria-hidden="true"></span>
        <span class="stihl-video-play-circle" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
        <span class="stihl-video-poster-label">${escapeHtml(copy.playLabel)}</span>
      </button>
    </div>
    <p class="stihl-video-consent-note hidden" data-video-consent-note role="status">${escapeHtml(copy.consentDenied)}</p>
    <div class="stihl-video-after">
      ${copy.languageNotice ? `<p class="stihl-video-language-note" data-video-language-note="true">${escapeHtml(copy.languageNotice)}</p>` : ''}
      <p class="stihl-video-scope" data-video-scope-note="true">${escapeHtml(copy.scopeNote)}</p>
      <a class="stihl-video-followup" href="${escapeHtml(followUpHref)}" data-video-followup="true" aria-label="${escapeHtml(copy.followUpAria)}">
        <span>${escapeHtml(followUpLabel)}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6"/></svg>
      </a>
      <a class="stihl-video-youtube-link" href="${escapeHtml(video.watchUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(copy.youtubeLinkAria)}">${escapeHtml(copy.youtubeLink)} ↗</a>
    </div>
  </div>`;
}

/**
 * Initialise modal, facade, follow-up hooks and window.stihlInstructionVideo.
 * Safe to call multiple times and safe during SSR (no-op without window).
 */
export function initInstructionVideoClient() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__stihlInstructionVideoInitialized) return;
  window.__stihlInstructionVideoInitialized = true;

  let modalEl = null;
  let active = null;
  let lastFocused = null;
  let previousBodyOverflow = '';

  function ensureModal() {
    if (modalEl && modalEl.isConnected) return modalEl;
    modalEl = document.getElementById(INSTRUCTION_VIDEO_MODAL_ID);
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = INSTRUCTION_VIDEO_MODAL_ID;
      modalEl.className = 'stihl-video-modal hidden';
      modalEl.setAttribute('role', 'dialog');
      modalEl.setAttribute('aria-modal', 'true');
      modalEl.setAttribute('aria-labelledby', 'stihl-video-modal-title');
      modalEl.setAttribute('data-instruction-video-modal', 'true');
      document.body.appendChild(modalEl);
    }
    return modalEl;
  }

  function markVideoStarted(video, placement, locale) {
    if (!active) return;
    if (active.startTracked) return;
    active.startTracked = true;
    writeViewState({
      video_id: video.youtubeId,
      video_key: video.key,
      video_placement: placement,
      started_at: Date.now()
    });
    sendVideoEvent('instruction_video_start', {
      video_id: video.youtubeId,
      video_key: video.key,
      video_placement: placement,
      section_context: 'instruction_video_start',
      locale,
      model_slug: active.modelSlug || undefined
    });
  }

  function sendYouTubeCommand(iframe, func, args = []) {
    try {
      iframe.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube-nocookie.com');
    } catch {
      // The visitor can still use the native player controls.
    }
  }

  function loadPlayer(modal, video, locale) {
    const copy = getInstructionVideoCopy(locale, video.key);
    const stage = modal.querySelector('[data-video-stage]');
    if (!stage) return;

    if (!canLoadEmbed(readConsent())) {
      const notice = modal.querySelector('[data-video-consent-note]');
      if (notice) notice.classList.remove('hidden');
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.className = 'stihl-video-iframe';
    iframe.title = video.youtubeTitle;
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.loading = 'eager';
    iframe.src = `${video.embedUrl}?autoplay=0&enablejsapi=1&playsinline=1&rel=0&modestbranding=1&origin=${encodeURIComponent(window.location.origin)}`;

    let playRequested = false;
    iframe.addEventListener('load', () => {
      if (playRequested) return;
      playRequested = true;
      // Explicit click already happened: ask the loaded player to start.
      sendYouTubeCommand(iframe, 'playVideo');
    });

    stage.classList.add('is-player');
    stage.setAttribute('data-video-stage', 'player');
    stage.replaceChildren(iframe);

    // A click on the poster is the explicit start action. The YouTube state
    // message below is a fallback for clicks inside the native player.
    if (active) markVideoStarted(video, active.placement, locale);

    // Keep the modal restore target stable and make sure assistive tech is
    // informed that playback was initiated by the visitor.
    stage.setAttribute('aria-label', copy.playLabel);
  }

  function openModal(trigger) {
    const videoRef = trigger?.getAttribute('data-video-key') || DEFAULT_VIDEO_KEY;
    const video = getInstructionVideo(videoRef);
    if (!video) return;
    const locale = normalizeInstructionVideoLocale(trigger?.getAttribute('data-video-locale') || pageLocale());
    const placement = trigger?.getAttribute('data-video-placement') || 'generic';
    const modelSlug = trigger?.getAttribute('data-video-model') || null;
    const followUpHref = trigger?.getAttribute('data-video-followup-href') || null;
    const followUpLabel = trigger?.getAttribute('data-video-followup-label') || null;

    const modal = ensureModal();
    lastFocused = trigger || document.activeElement;
    active = { video, placement, locale, modelSlug, followUpHref, followUpLabel, startTracked: false };
    modal.innerHTML = buildModalHtml(video, locale, { followUpHref, followUpLabel });
    modal.classList.remove('hidden');
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    sendVideoEvent('instruction_video_open', {
      video_id: video.youtubeId,
      video_key: video.key,
      video_placement: placement,
      section_context: 'instruction_video_open',
      model_slug: modelSlug || undefined,
      locale
    });

    const playButton = modal.querySelector('[data-video-play]');
    if (playButton) playButton.focus({ preventScroll: true });
  }

  function closeModal({ restoreFocus = true } = {}) {
    if (!modalEl) return;
    modalEl.classList.add('hidden');
    modalEl.classList.remove('is-open');
    modalEl.setAttribute('aria-hidden', 'true');
    modalEl.innerHTML = '';
    document.body.style.overflow = previousBodyOverflow;
    active = null;
    if (restoreFocus && lastFocused && typeof lastFocused.focus === 'function' && lastFocused.isConnected) {
      lastFocused.focus({ preventScroll: true });
    }
    lastFocused = null;
  }

  function afterVideoContext() {
    return deriveAfterVideoContext(readViewState(), Date.now());
  }

  function notifySerialSearch() {
    const context = afterVideoContext();
    if (!context) return false;
    sendVideoEvent('serial_search_after_video', {
      ...context,
      section_context: 'serial_search_after_video',
      action_context: 'after_instruction_video'
    });
    return true;
  }

  function notifyPartSearch(actionContext = 'after_instruction_video') {
    const context = afterVideoContext();
    if (!context) return false;
    sendVideoEvent('part_search_after_video', {
      ...context,
      section_context: 'part_search_after_video',
      action_context: actionContext
    });
    return true;
  }

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const opener = target.closest('[data-instruction-video-open]');
    if (opener) {
      event.preventDefault();
      openModal(opener);
      return;
    }

    if (target.closest('[data-video-close]')) {
      event.preventDefault();
      closeModal();
      return;
    }

    if (modalEl && target === modalEl) {
      closeModal();
      return;
    }

    const playButton = target.closest('[data-video-play]');
    if (playButton && active) {
      event.preventDefault();
      loadPlayer(modalEl, active.video, active.locale);
      return;
    }

    const followUpLink = target.closest('[data-video-followup]');
    if (followUpLink) {
      if (active) {
        const context = {
          video_id: active.video.youtubeId,
          video_key: active.video.key,
          video_placement: active.placement,
          after_video: true,
          model_slug: active.modelSlug || undefined,
          locale: active.locale
        };
        sendVideoEvent('instruction_video_followup_click', {
          ...context,
          section_context: 'instruction_video_followup_click',
          action_context: 'follow_up_cta'
        });
        if (active.video.key === INSTRUCTION_VIDEO_CHAIN_KEY) {
          sendVideoEvent('part_search_after_video', {
            ...context,
            section_context: 'part_search_after_video',
            action_context: 'chain_video_followup'
          });
        }
      }
      // Let the link navigate or scroll, but stop playback and release scroll lock.
      closeModal({ restoreFocus: false });
      return;
    }

    const partsLink = target.closest('a[href]');
    if (partsLink && afterVideoContext()) {
      const rawHref = partsLink.getAttribute('href') || '';
      if (rawHref.startsWith('/onderdelen/') || rawHref.startsWith('/onderdelen?') || /\/ersatzteile\/?(?:$|[?#])/.test(rawHref)) {
        notifyPartSearch('parts_link_click');
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (!modalEl || modalEl.classList.contains('hidden')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key === 'Tab') {
      const focusable = Array.from(modalEl.querySelectorAll('button, a[href], iframe, [tabindex]:not([tabindex="-1"])'))
        .filter((element) => !element.disabled && element.getAttribute('aria-hidden') !== 'true');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  window.addEventListener('message', (event) => {
    if (!event.origin || !/^https:\/\/(www\.)?youtube(-nocookie)?\.com$/.test(event.origin)) return;
    let data = event.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch { return; }
    }
    if (!data || data.event !== 'onStateChange' || data.info !== 1) return;
    if (!active) return;
    markVideoStarted(active.video, active.placement, active.locale);
  });

  // German decoder uses a plain GET form. Count a serial-like lookup only
  // when the visitor watched the instruction video earlier in this session.
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const action = form.getAttribute('action') || '';
    if (action === '/de/seriennummer/') {
      const input = form.querySelector('input[name="nr"]');
      if (input && isSerialLikeInput(input.value)) {
        notifySerialSearch();
      }
    }
    if (action === '/onderdelen/' || action === '/onderdelen') {
      notifyPartSearch('parts_search_form');
    }
  }, true);

  window.stihlInstructionVideo = {
    open(videoRef = DEFAULT_VIDEO_KEY, options = {}) {
      const video = getInstructionVideo(videoRef);
      if (!video) return false;
      const locale = normalizeInstructionVideoLocale(options.locale || pageLocale());
      const placement = options.placement || 'generic';
      const followUpHref = options.followUpHref || null;
      const followUpLabel = options.followUpLabel || null;
      const modal = ensureModal();
      lastFocused = document.activeElement;
      active = { video, placement, locale, modelSlug: options.modelSlug || null, followUpHref, followUpLabel, startTracked: false };
      modal.innerHTML = buildModalHtml(video, locale, { followUpHref, followUpLabel });
      modal.classList.remove('hidden');
      modal.classList.add('is-open');
      modal.setAttribute('aria-hidden', 'false');
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      sendVideoEvent('instruction_video_open', {
        video_id: video.youtubeId,
        video_key: video.key,
        video_placement: placement,
        section_context: 'instruction_video_open',
        model_slug: options.modelSlug || undefined,
        locale
      });
      modal.querySelector('[data-video-play]')?.focus({ preventScroll: true });
      return true;
    },
    close() {
      closeModal();
    },
    notifySerialSearch,
    notifyPartSearch,
    renderTrigger: renderInstructionVideoTriggerHtml,
    getAfterVideoContext: afterVideoContext,
    getVideo: getInstructionVideo,
    getVideos: () => Object.values(INSTRUCTION_VIDEOS),
    findInstructionVideos,
    findInstructionVideosForModel,
    findInstructionVideosForCategory
  };
}

// Auto-initialise in the browser only. In Node (tests/SSR) this is a no-op.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initInstructionVideoClient, { once: true });
  } else {
    initInstructionVideoClient();
  }
}
