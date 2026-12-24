# Instructievideo serienummer — integratierapport

**Datum:** 2026-12-23  
**Video:** https://youtube.com/shorts/vzwNEZ-K9QE (YouTube-ID `vzwNEZ-K9QE`)  
**Branch:** `freebuff/3bf727302c64121fb383f69f`  
**Basis:** `main` `15383dce` (bijgewerkt met de nieuwste `main`, inclusief Phase 136/137 Machinegarage)

## 1. Geverifieerde videometadata

Gecontroleerd op 2026-12-23 via YouTube oEmbed, de openbare watchpagina en directe embedverzoeken:

| Veld | Waarde | Bron/status |
|---|---|---|
| YouTube-ID | `vzwNEZ-K9QE` | opgegeven video |
| Titel | `STIHLDecoder Serienummer MS391 MS311` | oEmbed/watchpagina |
| Auteur | `Stihldecoder` (`https://www.youtube.com/@Stihldecoder`) | oEmbed |
| Publicatiedatum | `2026-12-21` | watchpagina (`uploadDate` in VideoObject) |
| Duur | niet openbaar blootgelegd | **weggelaten** uit VideoObject (niet verzinnen) |
| Embed | `https://www.youtube-nocookie.com/embed/vzwNEZ-K9QE` | HTTP 200; `autoplay=0` |
| Watch-URL | `https://www.youtube.com/shorts/vzwNEZ-K9QE` | bereikbaar |
| Thumbnail | `https://i.ytimg.com/vi/vzwNEZ-K9QE/oar2.jpg` (1080×1920, 9:16) | lokaal gekopieerd naar `src/assets/instruction-video-serial-ms391-ms311.jpg` |
| Modelscope | uitsluitend MS 391 en MS 311 | bevestigd in videotitel en thumbnail; niet geclaimd voor andere modellen |

De video toont de locatie van het ingeslagen serienummer bij de STIHL MS 391 en MS 311. Alle interfacecopy zegt expliciet dat de locatie bij andere modellen kan verschillen.

## 2. Gerealiseerde plaatsingen

Eén centrale component, precies één trigger per pagina (geen dubbele implementaties):

| Locatie | URL('s) | Plaatsingssleutel | Vorm |
|---|---|---|---|
| Serienummerzoeker homepage | `/` (`#decoder`, onder invoerveld) | `home_serial_search` | zichtbare knop **Waar vind ik mijn serienummer?** |
| Duitse serienummerzoeker | `/de/seriennummer/` (naast invoerveld) | `de_serial_search` | knop **Wo finde ich meine Seriennummer?** met taalmelding |
| Machine toevoegen aan Mijn Machinegarage | `/stihl-paspoort/` (`#modal-add`, bij serienummerveld) | `passport_add_machine` | inline knop in het toevoegformulier |
| Machine toevoegen (DE) | `/de/maschinenpass/`, `/de/meine-maschinen/` | `passport_add_machine` | inline knop met taalmelding |
| Modelpagina's NL | `/kettingzagen/ms-391/`, `/kettingzagen/ms-311/` | `model_page` | 9:16-thumbnailkaart |
| Modelpagina's DE | `/de/kettingzagen/ms-391/`, `/de/kettingzagen/ms-311/` | `model_page` | 9:16-thumbnailkaart met taalmelding |
| Bestaande serienummerinformatiepagina | `/gidsen/serienummer-locaties/` | `serial_location_guide` | 9:16-thumbnailkaart |

Niet geplaatst op andere modelpagina's (gecontroleerd op NL/DE MS 260: 0 triggers, 0 VideoObject).

## 3. Centrale component en toekomstige uitbreiding

Bestanden:

- `src/components/InstructionVideo.js` — browser-veilige module zonder Node-imports; zowel SSR-helpers als clientmodal/facade/analytics.
- `css/instruction-video.css` — videostijlen; wordt alleen op pagina's met een trigger toegevoegd door de bestaande `SiteAnalyticsInjector`, zodat de homepage (die `styles.css` niet laadt) geen brede stijlwijziging krijgt.
- `src/assets/instruction-video-serial-ms391-ms311.jpg` — lokale 9:16-thumbnail.
- `tests/instruction_video_integration.test.js` — gerichte contract-, SSR-, HTTP- en privacyregressies.

Registry en lookup:

- `INSTRUCTION_VIDEOS` bevat per video: `key`, `youtubeId`, titel, NL/DE-titel en -beschrijving, thumbnail, `uploadDate`, `inLanguage`, `embedUrl`, `watchUrl`, `models`, `modelNames`, `parts`, `maintenance`, `topics`.
- `getInstructionVideo(keyOrYoutubeId)`, `findInstructionVideos({ modelSlug, partNumber, maintenance, topic })`, `matchesInstructionVideo(video, criteria)`, `findInstructionVideosForModel(modelSlug)` en `getInstructionVideoForModel(modelSlug)`.
- Een toekomstige video toevoegen: één entry in `INSTRUCTION_VIDEOS` met bijvoorbeeld `models: ['ms-261']`, `parts: ['1121 020 0800']` en/of `maintenance: ['chain-tensioning']`, en renderen met `renderInstructionVideoTriggerHtml({ video: '<key>', locale, placement, variant, modelSlug })`. Dezelfde modal, consentlogica, VideoObject en analytics werken direct mee.
- `injectInstructionVideoIntoHtml(html)` rendert de statische homepage-mount, voegt het VideoObject toe en plaatst alleen bij aanwezigheid van een trigger de centrale CSS + module script (idempotent).

## 4. Vormgeving en functionaliteit

- Bestaande donkere STIHLDecoder-huisstijl met oranje accenten; verticale verhouding `aspect-ratio: 9 / 16` in kaart, modal en iframe.
- Aantrekkelijke lokale thumbnail met afspeelknop; kaartvariant op model- en gidspagina's, compacte knop bij invoervelden.
- Responsieve modal (`z-index: 120`) opent boven de bestaande toevoegmodal (`z-index: 95`), sluit via knop, Escape of backdrop, houdt focus binnen de modal en herstelt focus naar de trigger.
- Ingevoerde serienummers blijven behouden: de trigger is `type="button"`, de video-modal raakt het onderliggende formulier niet aan (browser gecontroleerd op homepage en in `#modal-add`).
- Geen automatisch afspelende video: geen iframe in de HTML, iframe wordt pas na expliciete klik op de afspeelknop aangemaakt met `autoplay=0`; de startactie is de klik van de bezoeker.
- Follow-up onder de video: **Serienummer gevonden? Zoek jouw machine op.** (NL → `/#decoder`; DE → `/de/seriennummer/`).
- Duitse versie: `Hinweis: Das Video enthält niederländische Bildschirmtexte.` zichtbaar bij trigger én in de modal.
- Scope van de getoonde locatie staat zichtbaar bij elke kaart en in de modal: bevestigd voor MS 391 en MS 311, niet voor alle STIHL-modellen.

## 5. SEO, prestaties en Core Web Vitals

- **VideoObject** via `renderInstructionVideoJsonLd()` op alle videopagina's: `name`, `description`, `thumbnailUrl`, `uploadDate: 2026-12-21`, `embedUrl`, `url`, `sameAs`, `inLanguage: nl-NL`, `publisher`, `about` (MS 391/MS 311). Geen `duration` omdat geen geverifieerde waarde beschikbaar is.
- **Lazy loading:** kaartthumbnails gebruiken `loading="lazy"` en `decoding="async"` met expliciete `width="1080" height="1920"`; de modal-thumbnail wordt pas bij openen aangemaakt.
- **Lichtgewicht embed:** geen YouTube-script of iframe op paginaweergave; de iframe met `youtube-nocookie.com` wordt pas na klik geladen, en helemaal niet bij consent `denied`. De thumbnail is lokaal, dus ook vóór klik geen externe videorequest.
- **Layout shifts:** geen invoeging van externe inhoud op load; vaste aspect ratio's en afmetingen. Browsercontrole op de homepage gaf `layout-shift`-som `0` (geen gemeten verschuiving) en geen horizontale overflow op 1366×900 en 390×844.
- **CSP:** `frame-src https://www.youtube-nocookie.com` toegevoegd aan `SecurityHeaders.js`; alleen de privacy-enhanced player is toegestaan.

## 6. Conversie en analytics

Binnen de bestaande analyticsstructuur (`window.trackStihlEvent`, `AnalyticsTracker`, GA4, first-party `/api/telemetry/event`):

| Gebeurtenis | Moment | Belangrijkste veilige velden |
|---|---|---|
| `instruction_video_open` | openen van de modal | `video_id`, `video_key`, `video_placement`, `section_context` |
| `instruction_video_start` | klik op afspelen / start van de player | `video_id`, `video_key`, `video_placement`, `section_context` |
| `serial_search_after_video` | serienummerzoekopdracht na eerdere videostart in dezelfde sessie | `video_id`, `video_key`, `video_placement`, `after_video: true` |
| `machine_added` (bestaand) | machine toevoegen aan Mijn Machinegarage / toevoegformulier / aankoopbewijs | bestaande velden + video-context (`video_id`, `video_key`, `video_placement`, `after_video: true`) |
| `passport_created` (bestaand) | aanmaken Machinepaspoort | bestaande velden + video-context |
| `passport_saved` (bestaand) | opslaan model-only paspoort | bestaande velden + video-context |

Privacy:

- Nieuwe velden zijn toegevoegd aan de whitelist (`AnalyticsTracker`) en aan de server- en client-side allowlists.
- `sanitizeInstructionVideoAnalyticsParams()` accepteert uitsluitend een vaste set videovelden; serienummer-, query- en vrije tekstvelden worden vóór verzending verwijderd.
- De sessiemarkering `stihl_instruction_video_viewed_v1` in `sessionStorage` bevat alleen video-ID, videosleutel, plaatsing en tijdstip (30 minuten venster), geen serienummer.
- Bestaande privacylekken in de decoder-logging zijn gesloten: `/api/v1/decode` logt niet langer het serienummer als `model` en `/api/decode` logt niet langer de ingevoerde code als `input`.
- Zonder toestemming (`stihl_cookie_consent` niet `granted`) wordt geen first-party telemetrie opgeslagen en geen GA4-event verstuurd; bij `denied` wordt de externe player niet geladen.

## 7. Testresultaten (lokaal, op bijgewerkte `main`)

Groen:

- **PR #485 CI:** 10/10 checks groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `browser-e2e`, `trust-audit`) op head `6d977dac`.
- `node --check` op alle gewijzigde JS-bestanden en `git diff --check`.
- `tests/instruction_video_integration.test.js` — 9/9 tests: registry, toekomstige koppeling, NL/DE-copy, facade/lazy/no-autoplay, VideoObject, analytics-allowlist, consent, idempotente injectie, CSP, HTTP-plaatsingen (NL/DE), één trigger per pagina, geen video op MS 260, centrale CSS/thumbnail/module-servering, telemetrie-allowlist en broncontrole op serial-privacy.
- `npm run test:gate` — groen.
- `homepage_browser_module_graph.test.js`, `ux_modernization_fase1_2.test.js`, `wave9d_passport_retention.test.js`, `phase49a_content_quality.test.js`, `de_international_parity.test.js` (8/8), `critical_api_contracts.test.js`, `offer_cta_copy.test.js`, `phase136_machinegarage.test.js`, `ci_sharding_and_seed_cache.test.js`, `phase32_production_analytics_freeze.test.js`, `audit_remediation.test.js` — groen.

Browsercontrole (echte browser, lokale server):

- Desktop 1366×900 en mobiel 390×844, NL en DE: homepage, `/de/seriennummer/`, `/stihl-paspoort/`, `/de/maschinenpass/`, `/de/meine-maschinen/` (DE machinegarage), NL/DE MS 391/MS 311, `/gidsen/serienummer-locaties/`.
- Eén trigger per pagina; modal gecentreerd en binnen viewport; 9:16-verhouding exact `0.5625`; geen horizontale overflow; Duitse taalmelding zichtbaar; follow-up volledig zichtbaar; focus op afspeelknop; Escape sluit en herstelt focus; invoer blijft behouden.
- Consent `denied`: na klik op afspelen geen iframe, wel duidelijke melding. Consent `granted`: iframe pas na klik met `youtube-nocookie.com` en `autoplay=0`; `instruction_video_open`, `instruction_video_start` en na zoekopdracht `serial_search_after_video` ontvangen; payloads bevatten geen serienummer.
- Vóór interactie geen externe YouTube/ytimg-requests en `layout-shift`-som `0`.

Niet lokaal groen (bestaande omgevingsbeperking, niet veroorzaakt door deze wijziging): `tests/phase137_smart_maintenance.test.js` faalt lokaal op de SQLite-telling (`0 !== 1`) omdat de persistente `/var/data`-database in deze sandbox niet beschikbaar is; `tests/frontend_module_dependency_serving.test.js` is een legacy-test buiten de CI-suite die dynamische imports in `index.html` niet volgt. Beide staan niet in de nieuwe suite en zijn niet aangepast.

## 8. Productiebevestiging

**Release:** PR #485 squash-merged als `b2a0eceef3979d2733ea40e7e7e0cec0abdebaec` (CI 10/10 groen op PR-head `6d977dac`; ook de CI-run op `main` na merge is 10/10 groen). Render-productie draait op commit `b2a0ecee`; `/api/version` meldt `environment: production`, `branch: main`, database connected/persistent (schema 4), `deployed_at: 2026-12-24T00:00:30.632Z`.

Live gecontroleerd op 2026-12-24 00:00–00:05Z:

- **HTTP-routes:** `/`, `/de/seriennummer/`, `/stihl-paspoort/`, `/de/maschinenpass/`, `/de/meine-maschinen/`, `/kettingzagen/ms-391/`, `/kettingzagen/ms-311/`, `/de/kettingzagen/ms-391/`, `/de/kettingzagen/ms-311/` en `/gidsen/serienummer-locaties/` geven HTTP 200 met precies **1 trigger**, **1 VideoObject**, **0 iframes** en de instructievideo-CSS; `vzwNEZ-K9QE` staat op elke videopagina.
- **Scope:** `/kettingzagen/ms-260/` geeft HTTP 200 met **0 triggers**, **0 VideoObject** en zonder videostijlen.
- **Assets:** `/css/instruction-video.css` (200, `text/css`), `/src/components/InstructionVideo.js` (200, JavaScript) en `/src/assets/instruction-video-serial-ms391-ms311.jpg` (200, `image/jpeg`).
- **CSP:** live homepage-respons bevat `frame-src https://www.youtube-nocookie.com`.
- **Copy NL/DE:** homepage bevat `Waar vind ik mijn serienummer?`; `/de/seriennummer/` bevat `Wo finde ich meine Seriennummer?` en de melding over Nederlandse schermteksten; DE-modelpagina's en DE-machinegarage bevatten de taalmelding eveneens.
- **Live browsercontrole (productie):** homepage (1366×900) opent de modal met follow-up `Serienummer gevonden? Zoek jouw machine op.`, exacte 9:16-ratio `0.5625`, past binnen de viewport, **0 iframes** vóór afspelen, **0 externe YouTube/ytimg-requests** vóór openen, ingevoerd serienummer `184592301` behouden en Escape sluit de modal. DE MS 391 (390×844) toont 1 trigger, 1 VideoObject, de DE-taalmelding in kaart en modal, modal past binnen viewport, ratio `0.5625`, 0 iframes vóór klik en geen horizontale overflow.
