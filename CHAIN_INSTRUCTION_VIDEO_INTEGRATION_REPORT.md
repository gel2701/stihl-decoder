# Instructievideo zaagketting — integratie- en productierapport

**Datum:** 2026-12-24  
**Video:** https://youtu.be/2sI8UYaj0Bk (YouTube-ID `2sI8UYaj0Bk`)  
**Titel:** Welke zaagketting past op jouw STIHL kettingzaag?  
**Branch:** `freebuff/instruction-video-chain` (code) en `freebuff/instruction-video-chain-docs` (registratie)  
**Basis:** `main` `a85136b0` (gesynchroniseerd met de actuele `main` vóór aanvang; geen openstaande wijzigingen van andere agenten overschreven)

## 1. Geverifieerde videometadata en embedbaarheid

Gecontroleerd op 2026-12-23/24:

| Veld | Waarde | Bron/status |
|---|---|---|
| YouTube-ID | `2sI8UYaj0Bk` | opgegeven video |
| Titel | `STIHLDecoder Juiste zaagketting kiezen` | YouTube oEmbed (`https://www.youtube.com/oembed?url=https://youtu.be/2sI8UYaj0Bk&format=json`, HTTP 200) |
| Auteur | `Stihldecoder` (`https://www.youtube.com/@Stihldecoder`) | oEmbed |
| Publicatiedatum | `2026-12-23` | vastgelegd als `uploadDate` in de VideoObject |
| Duur | niet openbaar blootgelegd | **weggelaten** uit VideoObject (niet verzonnen) |
| Embed | `https://www.youtube-nocookie.com/embed/2sI8UYaj0Bk` | HTTP 200; player met `autoplay=0`, `playsinline=1` |
| Watch-URL | `https://www.youtube.com/watch?v=2sI8UYaj0Bk` | bereikbaar |
| Thumbnail (extern) | `https://i.ytimg.com/vi/2sI8UYaj0Bk/maxresdefault.jpg` (1280×720, 16:9) | HTTP 200, `image/jpeg`, 268.477 bytes |
| Thumbnail (lokaal) | `src/assets/instruction-video-chain-2sI8UYaj0Bk.jpg` (1280×720, 268.477 bytes) | lokaal gekopieerd en geserveerd via `PUBLIC_EXACT_FILES` in `server.js` |
| Formaat | 16:9 horizontaal, Nederlandse schermteksten | kaart-, modal- en playerverhouding exact `16:9` (ratio `1.7778`) |
| Modelscope | echte STIHL-kettingzagen | via `isChainsawVideoModel(model)`; HT/GTA/FS en overige niet-kettingzagen uitgesloten |

## 2. Gerealiseerde plaatsingen

Eén centrale component (`src/components/InstructionVideo.js`), één gedeelde modal/facade, en per pagina maximaal één trigger per video. De nieuwe video heeft registry-key `chain-selection-stihl`; de bestaande serienummervideo blijft ongewijzigd werken.

| Locatie | URL('s) | Plaatsingssleutel | Vorm en follow-up |
|---|---|---|---|
| Zaagkettingzoeker / onderdelenzoeker | `/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen` (en andere kettinggerelateerde zoekopdrachten of `category=zaaguitrusting`) | `parts_chain_finder` | 16:9-kaart **Welke zaagketting past op mijn machine?**; follow-up **Vind de juiste zaagketting voor jouw STIHL-machine.** naar dezelfde zoekresultaten met behoud van query/filters en `#parts-results` |
| NL-modelpagina's van kettingzagen | `/kettingzagen/ms-260/`, `/kettingzagen/ms-391/`, `/kettingzagen/ms-311/` en overige kettingzagen | `model_chain` | 16:9-kaart in de onderdelensectie (of fallback zonder preview); follow-up naar `/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen&model=<slug>#parts-results` |
| NL-modelonderdelenpagina's van kettingzagen | `/kettingzagen/ms-260/onderdelen/`, `/kettingzagen/ms-391/onderdelen/`, `/kettingzagen/ms-311/onderdelen/` (met behoud van `?variant=`) | `model_parts_chain` | 16:9-kaart bij de zaagkettingsectie; follow-up naar `#chain-parts` of `#section-N`, met behoud van model en variant in de URL |
| DE-modelpagina's van kettingzagen | `/de/kettingzagen/ms-260/`, `/de/kettingzagen/ms-391/`, `/de/kettingzagen/ms-311/` en overige kettingzagen | `model_chain` | 16:9-kaart met Duitse copy, taalvermelding en follow-up **Finde die passende Sägekette für deine STIHL-Maschine.** naar `/de/kettingzagen/<slug>/ersatzteile/` |
| DE-modelonderdelenpagina's van kettingzagen | `/de/kettingzagen/ms-260/ersatzteile/`, `/de/kettingzagen/ms-391/ersatzteile/`, `/de/kettingzagen/ms-311/ersatzteile/` (met behoud van `?variant=`) | `model_parts_chain` | 16:9-kaart met Duitse copy en taalvermelding; follow-up naar `#de-parts-sections` met behoud van model en variant |
| Mijn Machinegarage NL | `/stihl-paspoort/` (Parts Watch-sectie) | `machinegarage_chain` | één kettingtrigger; client-side gekoppeld aan geselecteerde kettingzaag + variant; follow-up `/kettingzagen/<slug>/onderdelen/?variant=<raw>`; selector bij meerdere kettingzagen; HT/GTA-dossiers uitgesloten; zonder kettingzaag de generieke onderdelenzoeker |
| Mijn Machinegarage DE | `/de/maschinenpass/`, `/de/meine-maschinen/` | `machinegarage_chain` | idem met Duitse copy/taalvermelding en follow-up `/de/kettingzagen/<slug>/ersatzteile/?variant=<raw>` |

**Niet geplaatst / inventarisatie:**

- **Kennisbank:** er bestaan binnen deze repository geen bestaande kennisbankartikelen over kettingsteek, aandrijfschakels, groefbreedte of zaagbladen. Daarom is geen nieuwe, inhoudsarme SEO-gids toegevoegd; de video is uitsluitend gekoppeld aan bestaande pagina's met echte toegevoegde waarde.
- **Videobibliotheek:** er bestond geen aparte videobibliotheek. De centrale registry is uitgebreid met `getVideos()` en lookup-helpers, zodat de bestaande centrale structuur als enige bron dient.
- **Uitsluitingen:** HT 56, GTA 26, FS 38 en generieke `/onderdelen/`-pagina's zonder zaagkettingcontext tonen **0** kettingtriggers en **0** bijbehorende VideoObjects. De serienummervideo op MS 391/MS 311 en op `/stihl-paspoort/` + `/de/maschinenpass/` blijft aanwezig; daar staan beide video's elk één keer (2 triggers, 2 VideoObjects).

## 3. Technische implementatie

- **Herbruik centrale component:** `src/components/InstructionVideo.js` en `css/instruction-video.css`; geen tweede video-implementatie of tweede modal.
- **16:9:** kaart (`stihl-video-card--landscape`) en modal (`stihl-video-dialog--landscape`) met `aspect-ratio: 16 / 9`; player-stage exact 16:9 op desktop en mobiel.
- **Lazy laden en geen externe player vóór interactie:** kaartthumbnail gebruikt de lokale 1280×720-afbeelding met `loading="lazy"`, `decoding="async"` en expliciete `width`/`height`. Er staat geen `<iframe>` of YouTube-script in de HTML; vóór klik zijn geen requests naar YouTube of `ytimg.com` gemeten.
- **Consent:** bij `stihl_cookie_consent=denied` wordt na klik op afspelen geen iframe geladen en verschijnt de bestaande consentmelding. Alleen bij `granted` wordt na een expliciete klik de `youtube-nocookie.com`-player aangemaakt met `autoplay=0`.
- **Geen autoplay, geen dubbele integraties:** per video per pagina één trigger; de bestaande serienummervideo en de nieuwe kettingvideo delen dezelfde modal en analytics.
- **Duitse versie:** kaart en modal tonen `Hinweis: Das Video enthält niederländische Bildschirmtexte.`; Duitse titel, beschrijving en follow-uptekst zijn aanwezig.
- **Layoutverschuivingen:** vaste afmetingen en aspect-ratio's; gemeten `layout-shift`-som `0` op desktop en mobiel; geen horizontale overflow op 1366×900 en 390×844.
- **Tekstuele scope:** elke kaart/modal vermeldt dat voorbeeldmaten uit de video niet universeel passend zijn en dat de specificaties/handleiding van de eigen machine leidend zijn.

## 4. Commerciële integratie

- Bij de video staat de herkenbare vervolgstap **Vind de juiste zaagketting voor jouw STIHL-machine.** (NL) / **Finde die passende Sägekette für deine STIHL-Maschine.** (DE).
- De follow-up verwijst uitsluitend naar de bestaande zaagketting-/onderdelenzoeker of bestaande modelonderdelenpagina's; de reeds geselecteerde machine en variant blijven behouden (`model=<slug>` op modelpagina's, `?variant=<raw>` in Machinegarage en op modelonderdelenpagina's).
- Affiliate-aanbiedingen blijven afkomstig uit de bestaande actieve, bewezen compatibele Amazon-/eBay-registers en de bestaande affiliate-engine. Er zijn **geen** nieuwe affiliatelinks, aanbodregisters, tags, Two-Gate-regels, koopknopvolgorten of ACTIVE-statussen gewijzigd.
- Voorbeeldmaten uit de video worden nergens als universeel passend gepresenteerd; de UI wijst expliciet op de eigen machine en handleiding.

## 5. SEO, VideoObject en Core Web Vitals

- **VideoObject:** geverifieerde metadata (titel, beschrijving, `thumbnailUrl` naar de YouTube-maxresdefault, `uploadDate: 2026-12-23`, `embedUrl` naar youtube-nocookie, `url`/`sameAs` naar de watch-URL, `inLanguage: nl-NL`, publisher/organization, `about`, `potentialAction`). Geen `duration` toegevoegd omdat geen geverifieerde duur beschikbaar is.
- Waar een pagina al plain WebPage JSON-LD had, is dat omgezet naar `@graph`, zodat het VideoObject geldig en zonder dubbele root-objecten wordt opgenomen.
- **NL/DE-titels en -beschrijvingen:** de registry bevat video-specifieke NL- en DE-copy; DE-beschrijvingen vermelden de Nederlandse schermteksten en de niet-universele voorbeeldmaten.
- **Geen dunne/dubbele SEO-pagina's:** geen nieuwe gids of bibliotheekpagina aangemaakt; alleen bestaande relevante pagina's uitgebreid.
- **Core Web Vitals:** lokale en productiemeting gaf `CLS = 0` op de geteste NL- en DE-pagina's; thumbnail en modal gebruiken vaste afmetingen; geen iframe of externe video-request bij load. LCP/INP zijn niet gesynthetisch geclaimd.

## 6. Analytics en privacy

Binnen de bestaande structuur (`AnalyticsTracker`, `SiteAnalytics`, first-party `/api/telemetry/event`, GA4):

| Gebeurtenis | Moment | Veilige velden |
|---|---|---|
| `instruction_video_open` | openen van de modal | `video_id`, `video_key`, `video_placement`, `section_context` |
| `instruction_video_start` | klik op afspelen/start player | idem |
| `instruction_video_followup_click` | klik op de vervolgstap | idem + `after_video: true`, `action_context: follow_up_cta` |
| `part_search_after_video` | zoekopdracht na een videostart in dezelfde sessie | `video_id`, `video_key`, `video_placement`, `after_video: true`, `action_context` |

- Nieuwe eventnamen zijn toegevoegd aan de client- en server-allowlists (`AnalyticsTracker`, `SiteAnalytics`, `server.js`).
- Actieve after-video-context (`video_id`, `video_key`, `video_placement`, `after_video`) wordt toegevoegd aan bestaande zoek- en affiliateklikmetingen (first-party `/api/affiliate/track` en GA4 `affiliate_click`) zolang de video in dezelfde sessie binnen 30 minuten is gestart.
- De sessiemarkering `stihl_instruction_video_viewed_v1` bevat alleen video-ID, videosleutel, plaatsing en tijdstip; geen volledige serienummers of vrije tekst.
- Zonder consent (`stihl_cookie_consent` niet `granted`) worden geen first-party events of GA4-events verstuurd en blijft de externe player uit.

## 7. Testresultaten

### 7.1 Lokale gerichte checks

- `node --check` op alle gewijzigde JS-bestanden: groen.
- `git diff --check`: groen.
- `npm run test:gate`: groen.
- `tests/instruction_video_integration.test.js`: **11/11 groen** (registry, 16:9, NL/DE-copy, VideoObject, analytics-allowlist, HTTP-plaatsingen NL/DE, MS 260 ketting-only, MS 391/MS 311 beide video's, HT/GTA-exclusie, thumbnails, CSS/asset, broncontrole).
- Eerder gerichte regressies groen: `de_international_parity`, `phase136_machinegarage`, `phase131a_machinegarage`, `offer_cta_copy`, `critical_api_contracts`, `phase5_intelligent_parts_search`, `sitewide_google_analytics`, `phase135_clarity_ux`, `phase49b_guide_content`, `phase49b_guide_links`, `phase683_guide_registry`.

### 7.2 Lokale browser-QA (Playwright Chromium, lokale server, NL + DE)

**11/11 controlegroepen geslaagd, 0 console/page-errors:**

- NL `/onderdelen/` zaagkettingzoeker (1366×900): 16:9-kaart en modal, lazy thumbnail 1280×720, geen iframe/YouTube-request vóór klik, `youtube-nocookie.com/embed/2sI8UYaj0Bk?...autoplay=0`, consent `denied` blokkeert player, `instruction_video_open`, `instruction_video_start`, `instruction_video_followup_click` en `part_search_after_video` ontvangen; follow-up behoudt `q`, `category`, `machine_type` en `#parts-results`.
- Affiliateklik na video: first-party `/api/affiliate/track` en GA4 `affiliate_click` bevatten `video_id: 2sI8UYaj0Bk`, `video_key: chain-selection-stihl`, `video_placement` en `after_video: true`; bestaande bewezen aanbieding (Amazon DE `B001FUATK0`, `product_verified: true`) bleef ongewijzigd.
- Handmatige zoekopdracht na video: `part_search_after_video` met `action_context: parts_search_form` ontvangen.
- NL mobiel 390×844: 16:9-kaart, modal 366 px breed en binnen viewport, geen overflow.
- NL modelpagina's: MS 260 alleen kettingvideo (1 trigger, 1 VideoObject, 0 serienummer); MS 391 serienummer 9:16 + ketting 16:9 (2 triggers, 2 VideoObjects).
- NL modelonderdelenpagina MS 260 met `?variant=C-BE`: kettingtrigger 1, serienummer 0, follow-up `#chain-parts`, variant behouden, mobiele modal 366 px, 1 VideoObject.
- DE modelpagina MS 391 en DE modelonderdelenpagina MS 260 (390×844): Duitse kaart/modal, taalvermelding, 16:9, follow-up `/de/kettingzagen/ms-391/ersatzteile/` respectievelijk `#de-parts-sections`, modal binnen viewport.
- Machinegarage NL: 2 triggers totaal (serienummer + ketting), één kettingtrigger, selector bij 2 kettingzagen, HT-dossier uitgesloten, follow-up `/kettingzagen/ms-260/onderdelen/?variant=C-BE` en na selectie `/kettingzagen/ms-261/onderdelen/?variant=C-M`; met alleen HT-dossier blijft de generieke follow-up en ontbreekt de selector.
- Machinegarage DE mobiel: 2 triggers totaal, follow-up `/de/kettingzagen/ms-260/ersatzteile/?variant=C-BE`, Duitse taalvermelding en modal binnen viewport.
- VideoObject-pariteit op 7 NL/DE-pagina's: ketting-VideoObject telkens 1, serienummer-VideoObject aanwezig op MS 391 en beide Machinegarage-hubs; 0 iframes; `uploadDate 2026-12-23`, `embedUrl`, `thumbnailUrl` en `inLanguage` gecontroleerd; DE-beschrijving bevat `niederländische Bildschirmtexte` en `Sägekette`.
- Gemeten `CLS = 0` en geen horizontale overflow op de geteste desktop- en mobiele pagina's.

### 7.3 GitHub Actions CI

- **PR #487**, run **51477231805** op head `e8442cc4bf62b15169526809e19a4844196dc18d`: **10/10 checks groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `browser-e2e`, `trust-audit`).

## 8. Productiebevestiging

- **Release:** PR #487 squash-merged als **`9186a69eac1703d4da4b57cea9bc08fa1db4556c`**.
- **Deploy:** Render-productie draait op `9186a69e`; `/api/version` meldt `environment: production`, `database.connected: true`, `deployed_at: 2026-12-24T01:01:00.074Z` (eerste waarneming 01:00:28Z).
- **Live HTTP-controle (2026-12-24 01:01–01:04Z):** 10/10 positieve routes HTTP 200 met het verwachte aantal triggers en VideoObjects, 0 iframes en aanwezige instructievideo-CSS:
  - `/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen`: 1 kettingtrigger, 1 VideoObject.
  - `/kettingzagen/ms-260/`: 1 kettingtrigger, 1 VideoObject.
  - `/kettingzagen/ms-391/` en `/kettingzagen/ms-311/`: elk 2 triggers (serienummer + ketting), 2 VideoObjects.
  - `/kettingzagen/ms-260/onderdelen/?variant=C-BE`: 1 kettingtrigger, 0 serienummer, 1 VideoObject.
  - `/de/kettingzagen/ms-260/`: 1 kettingtrigger, 1 VideoObject, Duitse taalvermelding.
  - `/de/kettingzagen/ms-391/`: 2 triggers, 2 VideoObjects, Duitse taalvermelding.
  - `/de/kettingzagen/ms-260/ersatzteile/`: 1 kettingtrigger, 1 VideoObject, Duitse taalvermelding.
  - `/stihl-paspoort/`: 2 triggers, 2 VideoObjects.
  - `/de/maschinenpass/`: 2 triggers, 2 VideoObjects, Duitse taalvermelding.
- **Negatieve routes:** `/onderdelen/`, `/onderdelen/?q=bougie` en `/bosmaaiers/fs-38/` geven HTTP 200 met 0 triggers, 0 VideoObjects en zonder videostijlen.
- **Assets:** `/css/instruction-video.css` HTTP 200 `text/css` (9.975 bytes), `/src/components/InstructionVideo.js` HTTP 200 JavaScript (46.368 bytes), `/src/assets/instruction-video-chain-2sI8UYaj0Bk.jpg` HTTP 200 `image/jpeg` (268.477 bytes, exact gelijk aan lokaal bestand).
- **CSP:** live homepage-respons bevat `frame-src https://www.youtube-nocookie.com`.
- **Live browsercontrole (Playwright Chromium tegen productie, 0 console/page-errors, telemetrie/affiliateverkeer in de test geblokkeerd om productiecijfers niet te beïnvloeden):**
  - NL `/onderdelen/` desktop 1366×900: 16:9-kaart en modal (760 px), lazy thumbnail 1280×720, 0 iframes/YouTube-requests vóór klik, player `youtube-nocookie.com/embed/2sI8UYaj0Bk?...autoplay=0`, follow-up behoudt query/filters en `#parts-results`, `CLS = 0`.
  - NL `/onderdelen/` mobiel 390×844 met consent `denied`: 0 iframes na klik, consentmelding zichtbaar.
  - DE `/de/kettingzagen/ms-260/` mobiel 390×844: 1 trigger, 0 serienummer, Duitse taalmelding in kaart en modal, modal 366 px en binnen viewport, follow-up `/de/kettingzagen/ms-260/ersatzteile/`, speler pas na klik, `CLS = 0`.
  - NL `/kettingzagen/ms-391/` desktop: 2 triggers, serienummer-modal 9:16 en ketting-modal 16:9 met titel `Welke zaagketting past...`.
  - NL `/stihl-paspoort/` desktop met lokaal dossier MS 260 variant `C-BE`: follow-up in kaart en modal exact `/kettingzagen/ms-260/onderdelen/?variant=C-BE`.

**Eindstatus:** integratie, merge, release en live validatie afgerond; de nieuwe video staat op alle relevante NL/DE-locaties met behoud van bestaande affiliate- en consentregels, zonder wijziging aan aanbodregisters, Two-Gate, tags, koopknopvolgorde of ACTIVE-statussen.
