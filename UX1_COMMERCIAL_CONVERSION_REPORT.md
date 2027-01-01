# FASE UX-1 — Commercial Conversion, Interactive Parts Diagrams & Customer Experience

**Project:** STIHLDecoder.nl (`gel2701/stihl-decoder`)  
**Datum:** 2026-12-31  
**Branch:** `freebuff/5f18bf0b4f1021833017318c`  
**Status:** geïmplementeerd en lokaal gevalideerd (gerichte Node-suites, quality gate, echte browsertests desktop + mobiel, NL + DE). PR voorbereid; merge en productievalidatie wachten op de releasecoördinator volgens `docs/RELEASE_MERGE_PROTOCOL.md`.

## 1. Uitgevoerde verbeteringen

### Interactieve positiediagrammen (P0)
- Nieuwe centrale herbruikbare viewer `src/components/PartsDiagramViewer.js`, geïntegreerd in NL-modelonderdelenpagina's (`ModelPartsPageTemplate.js`) en DE-modelonderdelenpagina's (`GermanPages.js`).
- Eigen schematische weergave op basis van uitsluitend bewezen catalogusposities (`PartNormalizer.isMeaningfulDiagramPosition`). Geen OEM-/STIHL-tekening geëmbed; de viewer zegt expliciet dat het geen officiële STIHL-tekening is.
- Selecteerbare positienummers, koppeling positie → onderdeelnummer → detailpagina, markering van de positie en onderdeelrij, paneel met NL/DE-benamingen, directe koopknoppen gekloond uit de bestaande rij (één affiliate-engine) en keuze tussen machinegroepen.
- Inzoomen (knoppen), verschuiven en pinch-zoom; tikken op een positie start geen pan meer (pointer-capture fix). Zonder JavaScript blijven de sectielinks en de bestaande onderdelentabel werken.
- Modellen zonder bewezen posities (bijv. MS 192) krijgen geen viewer en geen verzonnen knopen; de modelpagina linkt dan naar de onderdelenzoeker in plaats van een ontbrekend diagram.

### Intelligente onderdelenzoeker (P0)
- Centrale resolver uitgebreid met Duitse/Nederlandse synoniemen (`Griffschale` ↔ `Handgreep-schaaldeel`, `Handgreepkap`, `Griffgehaeuse`, carburateurmerken zoals `Walbro`/`Zama`) en modelnotaties zonder spatie (`MS182`) en met suffix (`AP 500 S`, `MS 261 C-M`).
- Bug hersteld: UI-filterwaarde `all` werd als modelnaam gebruikt en verstoorde zoekopdrachten; `IntelligentPartsSearchEngine` behandelt `all` nu als afwezig.
- Nieuwe Duitse centrale onderdelenzoekpagina `/de/ersatzteile/` (`GermanPartsSearchPage.js`) met dezelfde engine, Duitse catalogusnamen (`part_name_de`), directe koopblokken en Duitse detailpagina's.
- NL-zoekpagina behoudt nu model- en `has_direct_link`-filters in formulier en links. Onderdelen zonder kooplink blijven zichtbaar met een vervolgroute.
- Getoonde zoekresultaten (met UI-filters `all`): `MS 260 carburateur` 7, `MS 182 Griffschale` 1 (`1148 791 0600`), `MS182 Griffschale` 1, `FS 65 Walbro` 5 (`4170 120 0602`), `MS 261 zuiger` 8, `STIHL MS 170 bougie` 11, `11480074101` 1, `1148 007 4101` 1, `AP 500 S` 5, `Griffschale` 130, `Zündkerze` 47.

### Commerciële machinepagina's
- Op iedere machinepagina (NL + DE) een zichtbaar actieblok: onderdelen zoeken met voorgevulde modelzoekbalk, onderdeelgroepen, positiediagram (alleen bij bewezen posities), onderhoudsonderdelen en servicekits.
- Interactieve technische specificatie: carburateurwaarde (bijv. `Walbro` bij FS 65) linkt naar `/onderdelen/?q=FS%2065%20Walbro` respectievelijk `/de/ersatzteile/?q=FS%2065%20Walbro`.
- Sectiekaarten op de NL-modelpagina deep-linken naar `?diagram=<idx>#section-<idx>`.
- Compacte sticky mobiele actie `🔍 Onderdelen zoeken` (+ `Mijn machine`) onderaan het scherm, met extra onderruimte zodat inhoud niet wordt afgedekt. De sticky actie verbergt zolang de cookiebanner open is.
- NL + DE detailpagina's voor onderdelen hebben een `← Terug naar zoekresultaten`-knop wanneer de bezoeker uit de zoekresultaten komt; zoekopdracht en filters blijven behouden (ook via sessieopslag als referrer ontbreekt).

### Clarity-bevindingen (structureel)
1. **MS 192 / MS 211 / TS 360 — klikken op niet-interactieve titels / wisselen tussen machine en gids:** duidelijke actieblokken en echte knoppen op de modelpagina; directe deep-link naar de viewer; sticky mobiele CTA; geen viewer of dode ankerlink bij MS 192 (0 bewezen posities).
2. **MS 182 DE — "Griffschale MS182" en klikken op bestelbaarheid:** Duitse synoniemherkenning levert direct `1148 791 0600`; nieuwe Duitse zoekpagina; bestelstatus is een label naast expliciete knoppen (`Teiledetails ansehen`, directe koopknoppen) in plaats van een losse klikbare indruk.
3. **FS 65 DE — klikken op Walbro:** carburateurwaarde is nu een echte link naar de Duitse onderdelenzoeker met `FS 65 Walbro`; resultaat toont `4170 120 0602` met koopblok.
4. **AP 500 S — serienummerinvoer en machinepaspoort:** expliciete uitleg dat Machinegarage alle machines op het apparaat is en Machinepaspoort het dossier van één machine; serienummer is niet verplicht; deep-link `#add=ap-500-s` opent de flow en stuurt `passport_start`; na opslaan toont het paspoort de actie `Serienummer toevoegen`; de detailweergave toont `Niet ingevuld — voeg serienummer toe` in plaats van een doodlopende status.
5. **Diagnosepagina kettingzaag:** bovenaan een directe knop naar onderdelen/positiediagram; binnen elke controle staan de bewezen compatibele onderdelen en zoeklinks nu vóór de technische stappenlijst.
6. **Overige externe link:** StopHeling-klikken worden als `external_link_click` met `partner: stopheling` gemeten en gebruiken niet `handleAffiliateClick`; affiliateklikken blijven apart.

## 2. Resultaatcijfers

### Diagramdekking (uit `output/ux1/diagram_stats.json`, alleen bewezen catalogusposities)
| Meting | Aantal |
|---|---:|
| Canonieke modellen in database | 515 |
| Modellen met onderdelen | 467 |
| Modellen met bewezen posities en viewer | 253 |
| Interactieve sectie-diagrammen (viewer per machinegroep) | 845 |
| Bewezen positiekoppelingen (uniek onderdeel + positie per sectie, basisweergave) | 43.431 |
| Som van unieke onderdelen per model (model-onderdeelcombinaties, basisweergave; geen wereldwijd uniek aantal) | 42.569 |

> **Correctie UX-1B:** 42.569 is de som over modellen en telt hetzelfde OEM-nummer per model opnieuw. Wereldwijd uniek met een betekenisvolle positie zijn 16.934 van de 18.480 catalogusonderdelen; zie `UX1B_RELEASE_VISUAL_PARTS_REPORT.md` en `output/ux1b/diagram_data_audit.json`.

| GSC-model | Secties | Onderdelen | Diagrammen | Positiekoppelingen |
|---|---:|---:|---:|---:|
| MS 182 | 3 | 146 | 3 | 146 |
| MS 192 | 1 | 19 | 0 | 0 |
| MS 211 | 3 | 210 | 2 | 196 |
| MS 260 | 11 | 292 | 10 | 265 |
| MS 261 | 13 | 247 | 9 | 224 |
| FS 65 | 2 | 93 | 1 | 82 |
| TS 360 | 3 | 308 | 2 | 297 |
| AP 500 S | 1 | 1 | 1 | 1 |

### Overige rapportagepunten
- **Opgeloste UX-problemen:** 6 van de 6 concrete Clarity-probleemgevallen structureel geadresseerd (zie §1), plus algemene fixes voor zoekfilters, mobiele sticky CTA, terugkeer naar zoekresultaten en niet-interactieve elementen.
- **Aantal verbeterde zoekroutes:** 11 gecontroleerde query's (incl. alle 8 gevraagde vormen en `Griffschale`/`Zündkerze`), 2 centrale onderdeelzoekpagina's (NL + DE), plus voorgevulde modelzoekbalken en carburateur-deeplinks op alle machinepagina's.
- **Navigatiestappen vóór → na (klikstappen in de nieuwe UI):**
  - Kooproute vanaf modelpagina: vóór 4 stappen (model → onderdelenlijst → sectie/scrollen → onderdeelpagina → koopoptie); na 2 stappen (model → positiediagram → positie selecteren → directe koopoptie in het paneel). Vanuit het paneel is de detailpagina één extra klik.
  - MS 182 DE zoekroute: vóór handmatig zoeken in de Duitse onderdelenlijst (geen Duitse zoekpagina); na 1 zoekstap met direct resultaat en koopblok.
  - Kettingzaagdiagnose: onderdelen en zoeklinks staan nu direct bij het openen van een controle, vóór de technische uitleg.
- **Commerciële meetbaarheid:** bestaande consent-gated telemetrie uitgebreid met `parts_search`, `parts_search_success`, `parts_search_no_results`, `parts_diagram_open`, `parts_diagram_position_click`, `part_detail_view`, `buy_options_view`, `passport_start`, `passport_complete` en `external_link_click`. Toegestane velden: model, onderdeelnummer, paginatype, resultaatstatus, positie, plaatsing, partner/bestemming. Geen serienummers of persoonsgegevens. Serverallowlist en `SiteAnalytics`-payload zijn gesaniteerd. Browsercheck bevestigde 5 echte telemetrieverzoeken met consent, de events `parts_search → parts_search_success → parts_diagram_open → parts_diagram_position_click → part_detail_view`, `passport_start → passport_complete`, en 0 verzoeken zonder consent.
- **Mobiele validatie:** Playwright Chromium, viewport 390×844, NL-modelpagina's MS 192, FS 65, MS 260 en AP 500 S: sticky CTA zichtbaar (y=783, hoogte 61, geen horizontale overflow); viewer-interactie, zoeken, detail-terugkeer en paspoortflow getest. Desktop 1366×900 voor NL + DE.
- **DE-validatie:** Duitse modelpagina's, onderdelenpagina's met viewer, `/de/ersatzteile/` (MS 182 Griffschale, FS 65 Walbro, geen-resultaten), Duitse detailpagina met terugknop, Duits paspoort met garage/paspoort-uitleg en diagnosispagina met onderdelen vóór techniek.
- **Behoud bestaande koopbare onderdelen / afspraken:** geen wijziging aan aanbiedingsregisters, affiliate-engine, Two-Gate, lokale Amazon-levering, tracking-ID's, OEM-classificatie of ACTIVE-aanbiedingen. `npm run test:gate` (affiliate-consistentie + 7 Two-Gate-gates) groen. Bestaande invarianten (18.480 onderdelen, 181.394 fitments, indexeerbaarheid) blijven gedekt door `phase61d_diagram_honesty.test.js` en de quality gate.
- **SEO/pariteit:** canonicals, hreflang, structured data en bestaande routes behouden. `/de/ersatzteile/` heeft een eigen canonical; zoekresultaat-URL's zijn `noindex, follow`; zonder JavaScript blijven onderdelenlijsten, filters en links bruikbaar.

## 3. Tests en bewijs
- Nieuw: `tests/ux1_commercial_conversion.test.js` — **12/12 groen** (zoekquery's, viewer-invarianten, geen verzonnen posities, NL/DE-modelpagina's, zoekpariteit, detail-terugkeer, telemetrie-allowlists, StopHeling-scheiding, paspoortacties, diagnosisvolgorde).
- Bestaande gerichte suites groen: `phase61d_diagram_honesty.test.js`, `phase56g_seo_affiliate_diagrams.test.js` (7/7), `phase56h_section_resolution.test.js`, `phase81_1_offer_visibility.test.js`, `de_international_parity.test.js` (8/8), `start_diagnosis_integration.test.js` (5/5), `npm run test:gate` (7/7).
- Echte browsertests: `scripts/ux1_browser_verify.mjs` — **35/35 groen**, 0 JavaScript-paginafouten; resultaat in `output/ux1/browser_verification.json`.
- Screenshots (18): `output/ux1/screenshots/*.png` (o.a. NL/DE desktop zoeken, viewer MS 260, FS 65 Walbro, MS 182 DE, AP 500 S paspoort, diagnosis MS 261, NL mobiel MS 192/FS 65/MS 260/AP 500 S).
- Overige bewijsbestanden: `output/ux1/diagram_stats.json`, `output/ux1/browser_verification.json`, `scripts/ux1_compute_stats.mjs`.

## 4. Blokkades en nog open punten
- **Bronrechten:** er zijn geen vrijgaveklare officiële STIHL-/GHS-tekeningen (bestaande Phase 77A-audit: 0 publiceerbare diagrammen, 2.376 `RIGHTS_UNKNOWN`, 3 PDF's publicatiebeperkt). Daarom is de viewer een eigen schematische visualisatie op basis van bewezen catalogusposities, nooit gepresenteerd als officiële STIHL-tekening. Geen nieuwe extracties of ongeautoriseerde assets gebruikt.
- **Fusie en productie:** volgens het mergeprotocol mag alleen de releasecoördinator `main` bijwerken en squashen. Deze branch is voorbereid voor PR; productie-release en productievalidatie zijn nog niet uitgevoerd op het moment van dit rapport. Na merge: productiecontroleren (o.a. `/onderdeelnummer/...`, modelonderdelenpagina's, `/de/ersatzteile/`, viewer en telemetrie-endpoint).
- **CI:** de verplichte GitHub Actions-checks moeten nog op de PR-head draaien; lokale gerichte tests en browsertests zijn groen.
- **Clarity-heremeting:** nog niet uitgevoerd; hiervoor zijn voldoende nieuwe productiesessies nodig. Dit zijn doelstellingen, geen gemeten resultaten: dead clicks < 10%, quick backs < 15%, meer succesvolle onderdeelzoekopdrachten en meer directe affiliateklikken.
- **Toekomstige partners:** ManoMano en een officiële STIHL-affiliatepartner zijn niet geïntegreerd; de bestaande affiliate-engine en disclosure blijven ongewijzigd klaar voor latere aansluiting.
