# Fase 135 — Clarity UX Recovery & Conversion Optimization

**Repository:** `gel2701/stihl-decoder`  
**Website:** `https://www.stihldecoder.nl`  
**Clarity-project:** `zc7idfdot7`  
**Datum:** 22 december 2026  
**Branch:** `phase135-clarity-ux` (basis `bed99df3`, gesynchroniseerd met `main` `0d6a7192`)  
**PR:** #478 — head `e872742f03a66701fae8ce0ec3262b97ea87c03c`  
**CI:** run `51182367708` — alle 10 checks groen  
**Merge:** squash `eca553695ff46124f0d72762244e3f125dfa57cb`  
**Productie:** `eca55369` live waargenomen 22:16:13Z (Render, environment `production`, database connected/persistent, schema 4)

---

## A. Clarity-bevindingen

De Clarity-analyse van 20–22 december 2026 liet zeven mobiele sessies zien met klikken zonder direct zichtbaar effect.

- **Sessie A (20 december, 09:03)** — 8 min 57 s, 67 klikken, 5 pagina's, mobiele Samsung-browser. Herhaaldelijke klikken rond de serienummerinvoer (00:08–00:46), "Mijn machines" (00:56), digitaal machinepaspoort (01:42), eerste poging machinepaspoort maken (04:56), herhaaldelijk "Kies eerst een STIHL-model" (04:59–05:08), meerdere klikken op "Maak machinepaspoort" (05:50–05:54), opnieuw dezelfde blokkade (06:53–06:59), terug naar homepage (07:01) en meerdere zoekpogingen/dead clicks (07:29–08:55).
- **Sessie B (20 december, 10:20)** — 5 min 53 s, 38 klikken, 3 pagina's, dezelfde anonieme bezoeker als sessie A. Deze sessie is apart onderzocht op herhaling van dezelfde blokkade; niet elke klik is als foutmelding aangenomen.
- **Sessie C (22 december, 18:56)** — bezoeker uit Oostenrijk, mobiele Safari, start op `/de/seriennummer/`, voert serienummer in, krijgt geen bruikbaar onderdeelresultaat, gaat via "Zur Modellsuche" naar modelzoeken, probeert `MS 260/C` en `MS 260` en bereikt de MS 260-onderdelenpagina.
- **Overige sessies** — niet-effectieve klikken geregistreerd op `/onderdeelnummer/`, `/gidsen/serienummer-locaties/`, `/de/kettingzagen/025/` en `/de/kettingzagen/ms-280/`.

**Belangrijk onderscheid:** Clarity registreert interactieproblemen, maar niet iedere dead click is automatisch een programmeerfout. Clicks rond de serienummerinvoer kunnen deels focus-, toetsenbord- of scrollgedrag zijn. De hieronder beschreven codeproblemen zijn vóór de wijziging in de broncode gecontroleerd en met reproduceerbare tests bevestigd. De pagina's `/gidsen/serienummer-locaties/`, `/de/kettingzagen/025/` en `/de/kettingzagen/ms-280/` zijn niet zonder bewijs aangepast.

---

## B. Root-cause-analyse

### Echte codefouten

1. **Machinepaspoort — modelselectie (`src/components/IntentPageTemplate.js`)**
   - De oude zoeklogica verstopte niet-matchende `<option>`-elementen met `opt.hidden = !matches` en synchroniseerde `select-model` alleen wanneer de huidige optie verborgen was (`selectedOptions[0]?.hidden`).
   - Daardoor bleef de standaardoptie `-- Selecteer model --` actief terwijl de bezoeker wél resultaten zag. De knop "Maak machinepaspoort" bleef vervolgens blokkeren met "Kies eerst een STIHL-model.".
   - Verborgen `<option>`-elementen zijn bovendien niet betrouwbaar in mobiele browsers (Android Chrome, Samsung Internet, iOS Safari). Dit verklaart de herhaalde blokkade in sessie A.
   - De foutmelding stond niet direct onder het modelveld en werd bij herhaald klikken steeds opnieuw getoond zonder duidelijke herstelstap.

2. **Duitse modelzoeker — kaartnavigatie (`src/components/de/GermanPages.js`)**
   - De modelkaart had alleen een aanklikbare modelnaam, een afzonderlijke onderdelenlink en een afzonderlijke Störungshilfe-link. De regel `Motorsägen · Baureihe …` stond in een niet-interactief `<p>`-element.
   - Een klik op die regel had daardoor geen effect (Clarity-sessie C). De primaire kaart was niet als geheel aanklikbaar.

3. **Duitse serienummerzoeker (`src/components/de/GermanPages.js`, `/de/serienummer/`)**
   - Bij een serienummer zonder bevestigde modelidentiteit toonde de decoder wel eerlijk het ontbreken van een model, maar bood geen directe route om de modelnaam van het typeplaatje in te voeren en naar `/de/modelle/` te gaan. De Oostenrijkse bezoeker moest via "Zur Modellsuche" en meerdere pogingen verder.

4. **Duitse variantnormalisatie**
   - `MS260` en afwijkende spaties werden niet consistent genormaliseerd; `MS 260/C` en `MS 260 C` werden niet als bekende schrijfwijze van de gedocumenteerde basisreeks herkend. Een C-variant mag daarbij niet als officieel geverifieerd worden gepresenteerd.

5. **Nederlandse onderdeelzoeker (`src/components/PartsDiscoveryPageTemplate.js`)**
   - Bij een onbekend onderdeelnummer was de melding beperkt en ontbrak een duidelijke uitleg wat ontbreekt, welke bekende nummers uit dezelfde serie bestaan en welke vervolgstap de bezoeker kan nemen. De zoekwaarde werd wel behouden, maar de zoekwaarde werd op meerdere plekken niet consequent HTML-geëscaped.

### Onduidelijke UX (geen klassieke codecrash)

6. **Homepagezoeker (`index.html`)**
   - Eén zoekveld combineerde serienummer, model en onderdeelnummer op basis van automatische herkenning. Er was geen zichtbare expliciete zoekmodus, geen omschakelsuggestie bij een duidelijk ander invoertype, geen zichtbare laadstatus, geen blokkade tegen gelijktijdige zoekopdrachten en onvoldoende duidelijk herstel na een fout. Dit maakte het gedrag onvoorspelbaar.

7. **Mobiele interactie**
   - De problemen deden zich vrijwel uitsluitend op mobiel voor: verborgen native opties, kleine aanraakdoelen, en een modelfout die niet automatisch in beeld kwam. Op smalle schermen is een foutmelding buiten de viewport of achter het toetsenbord een directe uitvalreden.

### Alleen mogelijke Clarity-heuristieken

- Klikken rond de serienummerinvoer in sessie A kunnen focus- of toetsenbordinteracties zijn; de nieuwe zoekflow is verbeterd, maar niet elke klik is als defect bestempeld.
- Dead clicks op `/gidsen/serienummer-locaties/`, `/de/kettingzagen/025/` en `/de/kettingzagen/ms-280/` zijn niet in deze fase als codefout bevestigd en zijn daarom niet aangepast.
- Sessie B betreft dezelfde anonieme bezoeker als sessie A; herhaling van dezelfde blokkade is aannemelijk, maar niet zonder meer als nieuwe codefout geteld.

---

## C. Doorvoerde verbeteringen

### 1. Machinepaspoort — modelselectie

**Voorheen**
- Native `<select>` met verborgen `<option>`s; standaardoptie bleef actief; onduidelijke foutmelding; geen gerichte focus/scroll; geen UX-meting van modelkeuze.

**Gewijzigd gedrag**
- Zoeken en selecteren is één handeling via een expliciete resultatenlijst met knoppen (`#model-search-results`) met `role="listbox"` en duidelijke actieve/focus-stijlen.
- Exacte, ondubbelzinnige modelnaam (één match) wordt automatisch geselecteerd en zichtbaar gemaakt via `#model-selected-indicator`. Bij meerdere matches wordt nooit willekeurig een model gekozen; de bezoeker kiest expliciet.
- Een nieuwe zoekopdracht wist een eerdere selectie.
- Zonder model toont de knop direct onder het modelveld: **`Selecteer eerst het juiste STIHL-model uit de resultaten.`** (één element `#add-error-model`, `role="alert"`). De focus gaat naar het modelveld of de eerste resultaatknop en het veld wordt direct in beeld gescrolld. Alle ingevulde gegevens blijven behouden. Herhaald klikken levert geen dubbele meldingen op.
- Serienummer en bouwjaar blijven optioneel; bestaande dossiers, lokale opslag, PNG/PDF-export en handmatige modelkeuze blijven werken. Een handmatig model blijft `USER_CONFIRMED_MODEL` / `MODEL_PAGE_SELECTION` (gebruikerskeuze) en wordt niet als officiële serienummerverificatie gepresenteerd.
- UX-events: `ux_model_missing`, `ux_model_selected`, `ux_passport_created`.

**Bestanden:** `src/components/IntentPageTemplate.js`, `css/styles.css` (bestaande utility-classes hergebruikt), `tests/phase135_clarity_ux.test.js`, `tests/e2e/phase135_clarity_ux.spec.js`.

**Testresultaten**
- Contract/SSR: 6/6 groen.
- Playwright: Tests 1 (exact model zonder serienummer), 2 (geen model: inline fout, focus, geen dataverlies, tweede poging), 3 (meerdere matches, geen willekeurige keuze), 10 (mobiel 360/390) groen.
- Live productie (390×844): fouttekst exact, fout in viewport, nickname behouden, `MS 260` geselecteerd, selectiewaarde `ms-260`, preview bevat `STIHL MS 260`, geen horizontale overflow.

### 2. Homepagezoeker

**Voorheen**
- Automatische intentieherkenning zonder expliciete modus, zonder omschakelsuggestie, zonder laadstatus en zonder single-flight-bescherming. Foutmeldingen herstelden de knop niet altijd duidelijk en de zoekwaarde kon onduidelijk blijven.

**Gewijzigd gedrag**
- Drie duidelijke zoekmogelijkheden: serienummer controleren, model zoeken en onderdeelnummer zoeken. Intentkaarten behouden de bestaande labels `Onderdelen zoeken` en `Machine identificeren`.
- Expliciete modus via `explicitIntent` (`parts`/`serial`/`auto`) met zichtbare modusindicator (`#search-intent-mode`) en knop "Automatisch herkennen".
- Een expliciet gekozen zoektype wisselt niet onverwacht. Bij een duidelijk ander invoertype verschijnt een begrijpelijke suggestie (`#search-intent-suggestion`, bijvoorbeeld "Dit ziet eruit als een 9-cijferig serienummer, geen onderdeel of model." + knop "Controleer serienummer"). De zoekactie wordt geblokkeerd tot de bezoeker omschakelt; de zoekwaarde blijft staan.
- `AbortController` cancelt een oudere zoekopdracht en voorkomt gelijktijdige zoekopdrachten; de zoekknop wordt tijdens laden uitgeschakeld. Zichtbare laadstatus via `#decode-loading-state`.
- Foutmelding "De analyse kon niet worden uitgevoerd. Probeer het opnieuw." met herstelde knop en behouden zoekwaarde.
- Onderdeelnummerroute: directe vervolgstap naar `/onderdeelnummer/<11 cijfers>/` met behoud van bestaande routering, nummernormalisatie, historische serienummerregels en bronstatussen. Bij onbekend onderdeelnummer toont de waarschuwingskaart wat ontbreekt en een link naar de onderdelencatalogus.
- Bestaande helpertekst blijft behouden en is aangevuld met het onderscheid tussen een 9-cijferig serienummer en een 11-cijferig onderdeelnummer.
- UX-events: `ux_search_result`, `ux_search_no_result`, `ux_part_navigation`.

**Bestanden:** `index.html`, `tests/phase135_clarity_ux.test.js`, `tests/e2e/phase135_clarity_ux.spec.js`.

**Testresultaten**
- Playwright Test 4 (serienummer: intentie, laadstatus, dubbele klik → één request, foutherstel, expliciete modusconflict), Test 5 (onderdeelnummer `1123 120 1612` → `/onderdeelnummer/11231201612/`), Test 6 (`FS 350` → modelkaart en `/bosmaaiers/fs-350/onderdelen/`), Test 10 (mobiele overflow) groen.
- Live productie: `1123 120 1612` → knop `Zoek onderdeel`, detailhref `/onderdeelnummer/11231201612/`, geen overflow op 390 px.

### 3. Duitse modelzoeker (`/de/modelle/`)

**Voorheen**
- Alleen de modelnaam en losse links waren aanklikbaar; de categorie-/serieregel was niet-interactief; kleine touchdoelen; geen variantnormalisatie; geen terugknop vanaf de modelpagina.

**Gewijzigd gedrag**
- De volledige modelkaart is aanklikbaar via één primaire link met een gestrekte pseudo-element-overlay (`.de-model-card-primary::after`), zonder geneste links. De secundaire links naar onderdelen en Störungshilfe liggen bovenop en blijven afzonderlijk aanklikbaar.
- Duidelijke hover-, focus- en active-stijlen; secundaire links minimaal 44 px hoog; de primaire kaart en de categorie-/serieregel openen de modelpagina.
- Aparte directe links blijven bestaan: `/de/kettingzagen/ms-260/`, `/de/kettingzagen/ms-260/ersatzteile/` en `/de/stoerungen/?modell=ms-260`.
- Normalisatie van varianten: `MS 260`, `MS260`, `STIHL MS 260`, spaties en streepjes. `MS 260 C` en `MS 260/C` verwijzen naar de gedocumenteerde basisreeks met een eerlijke melding `nicht als geprüft bestätigt`; er wordt geen officieel verificatieniveau geclaimd. `MS 26` toont meerdere modellen; onbekende invoer toont "Keine Modelle gefunden"; categorie-filtering blijft werken.
- Modelpagina's hebben een terugknop naar de modelzoeker (`data-de-back-to-search`).

**Bestanden:** `src/components/de/GermanPages.js`, `src/i18n/messages/de-DE.js`, `css/styles.css`, `tests/phase135_clarity_ux.test.js`, `tests/e2e/phase135_clarity_ux.spec.js`.

**Testresultaten**
- Contract/SSR: normalisatie, kaartlinks, variantmelding, categorie-filter, geen resultaten en terugknop groen.
- Playwright Test 7 (kaartklik op categorie-/serieregel, aparte onderdelen-/Störungshilfe-links, terug naar zoeken) en Test 8 (varianten zonder verificatieclaims, meerdere resultaten, geen resultaten) groen.
- Live productie: kaart `ms-260` met primaire link, onderdelenlink en Störungshilfelink; variantfallback `nicht als geprüft bestätigt` zichtbaar; touchhoogtes 44 px; geen overflow op 360 en 390 px.

### 4. Duitse serienummerzoeker (`/de/serienummer/`)

**Voorheen**
- Bij niet-geïdentificeerd model geen directe handmatige modelinvoer naar de modelzoeker.

**Gewijzigd gedrag**
- Eerlijke tekst `Modell nicht bestätigt` met behoud van de bestaande serienummerresultaten, bewijsniveaus en veiligheidsmeldingen.
- Het serienummer wordt nooit als modelnaam gebruikt. Een GET-formulier naar `/de/modelle/` heeft een leeg modelveld (`name="q"`, `value=""`) en een directe link naar `/de/modelle/`.
- Handmatig ingevoerde modelnaam gaat naar `/de/modelle/?q=…` en blijft een gebruikerskeuze; de bewijsstatus wordt niet verhoogd.

**Bestanden:** `src/components/de/GermanPages.js`, `src/i18n/messages/de-DE.js`, `css/styles.css` (bestaande stijlen), tests.

**Testresultaten**
- Contract/SSR: `113012345` toont `SERIAL_NUMBER`, `Modell nicht bestätigt`, fallback, leeg `q`-veld, geen serial in `q`, geen officiële badge. Onderdeelnummers behouden hun directe route.
- Playwright Test 9: fallback zichtbaar, leeg modelveld, invullen `MS 260` → `/de/modelle/?q=MS+260` → MS 260-kaart → onderdelenpagina.
- Live productie: dezelfde fallbackflow bevestigd; modelveld start leeg; na invoer `MS 260` navigeert de site naar `/de/modelle/?q=MS+260` met zichtbare MS 260-kaart.

### 5. Nederlandse onderdeelzoeker (`/onderdelen/`, `/onderdeelnummer/`)

**Voorheen**
- Bij een onbekend onderdeelnummer beperkte uitleg en geen lijst met bekende onderdeelnummers uit dezelfde serie; zoekwaarde niet overal geëscaped.

**Gewijzigd gedrag**
- Not-found- en no-results-statussen (`data-part-not-found`, `data-parts-no-results`) met uitleg wat ontbreekt ("Wat ontbreekt is een catalogusvermelding voor dit exacte nummer."), behouden zoekwaarde in het invoerveld, bekende onderdeelnummers uit dezelfde prefix als die bestaan, en duidelijke CTA's naar `/onderdeelnummer/` en `/`.
- HTML-escaping van de zoekwaarde in nieuwe banners, invoerwaarde en titles/meta.
- Geen nieuwe compatibiliteitsclaims; bestaande exacte match, koopknoppen, affiliatebestemmingen, aanbiedingsvolgorde, OEM-/aftermarketclassificatie en Two-Gate zijn niet gewijzigd.

**Bestanden:** `src/components/PartsDiscoveryPageTemplate.js`, tests.

**Testresultaten**
- Contract/SSR: onbekend `1123 999 9999` toont not-found, behoudt zoekwaarde, biedt CTA's; XSS-query wordt geëscaped; bekend `1123 120 1612` behoudt de exacte match.
- Live productie: `/onderdelen/?q=1123 999 9999` toont not-found met behouden zoekwaarde en CTA's; `/onderdeelnummer/11231201612/` is HTTP 200 met behouden canonical en bestaande kooplinks.

### 6. Privacyveilige UX-telemetrie

**Bestanden:** `src/components/SiteAnalytics.js`.

- `window.trackStihlUx(eventName, params)` stuurt alleen na `getConsent() === 'granted'` en niet in `__stihlTestMode`.
- Vaste event-allowlist: `ux_model_missing`, `ux_model_selected`, `ux_search_result`, `ux_search_no_result`, `ux_part_navigation`, `ux_passport_created`.
- Vaste parameter-allowlist: `placement`, `intent`, `result_type`, `has_results`, `match_count_bucket`, `source`, `model_slug`; onbekende parameters worden verwijderd. Query's, serienummers en formulierinhoud worden nooit verzonden.
- Bestaande Clarity-loader (`zc7idfdot7`), consentlogica, bestaande gebeurtenissen (waaronder machinepaspoort, zoekgebruik, onderdeelpaginaweergaven en affiliateklikken) en testmodus zijn behouden.

**Testresultaten:** contracttest bevestigt geen event zonder toestemming, geen event bij `denied`/`null`, wel één event bij `granted`, verwijderen van `query`/`serial`/onbekende velden, weigeren van onbekende eventnamen en geen events in testmodus. Bestaande test `sitewide_google_analytics.test.js` blijft groen.

---

## D. Machinepaspoort

**Bewijs dat een bezoeker met alleen een gekozen STIHL-model een paspoort kan maken:**

- Playwright Test 1: `MS 260` invoeren → automatische ondubbelzinnige selectie (`ms-260`) → "Maak machinepaspoort" → `#modal-model-passport` zichtbaar, preview bevat `STIHL MS 260`, geen serienummer ingevuld.
- Playwright Test 2: zonder model → exacte foutmelding direct onder het veld, focus op modelveld, variant/nickname/bouwjaar behouden, tweede poging slaagt.
- Playwright Test 3: `MS 26` geeft meerdere resultaten, selectie blijft leeg tot expliciete keuze; daarna `MS 261` en paspoort bevat `STIHL MS 261`, niet `MS 260`.
- Playwright Test 11: bestaand paspoort openen, opslaan, heropenen en onderdelenlink werken; bestaande opslag/exportpaden blijven intact.
- Live productie 390×844: foutmelding exact en in viewport; nickname behouden; `MS 260` geselecteerd; modelpaspoort opent met `STIHL MS 260`; geen horizontale overflow.

---

## E. Zoekfunctionaliteit

- **Serienummer:** Test 4 bevestigt automatische herkenning (`Controleer serienummer`), laadstatus, één request bij dubbele klik, resultaatkaart, expliciete modus die niet stil wisselt, omschakelsuggestie en foutherstel met behoud van `113012345`/`184592301`.
- **Onderdeelnummer:** Test 5 bevestigt `1123 120 1612` → `Zoek onderdeel` → `#warning-card` → `/onderdeelnummer/11231201612/`; live productie dezelfde href en HTTP 200 op de detailpagina met canonical `https://www.stihldecoder.nl/onderdeelnummer/11231201612/`.
- **Modelnaam:** Test 6 bevestigt `FS 350` → `#model-card` met `FS 350` → `/bosmaaiers/fs-350/onderdelen/`.
- **Duits:** Test 7/8/9 en live productie bevestigen `MS 260`, `MS260`, `MS 260/C`, `MS 260 C`, categorieklik, terugknop, meerdere resultaten, geen resultaten, serienummerfallback en doorgang naar onderdelen.
- **Nederlands onderdeel niet gevonden:** SSR-test en live productie bevestigen not-found-uitleg, behouden zoekwaarde en vervolgstappen zonder onbewezen compatibiliteitsclaims.

---

## F. Mobiele tests

Getest met Playwright Chromium headless op **360×640** en **390×844** (browser-engine Chromium; geen fysieke Android Chrome-, Samsung Internet- of iOS Safari-toestellen en geen echte virtuele toetsenborden).

- **Geen horizontale overflow:** gecontroleerd op homepage, machinepaspoort, Duitse modelkaarten en live productie op 360 en 390 px.
- **Geen verborgen foutmeldingen:** validatiefout en zoekveld zijn na de fout direct in de viewport (`toBeInViewport` in Test 10; live productie `getBoundingClientRect` binnen viewport). De eerdere smooth-scroll liet de fout bij 360 px buiten beeld; daarom is de scroll direct gemaakt en is dit met een regression-test afgedwongen.
- **Bruikbare modelselectie:** op 360 en 390 px resultatenlijst, automatische selectie-indicator en paspoortaanmaak doorlopen; resultaat opent zonder overflow.
- **Touchdoelen:** primaire kaartlink en beide secundaire Duitse kaartlinks hebben een hoogte van minimaal 44 px (gemeten; live 44 px voor onderdelen en Störungshilfe).
- **Toetsenbordblokkade:** niet fysiek op iOS/Android getest. Wel is geborgd dat de foutmelding en het modelveld na validatie in het zichtbare viewport staan en de focus naar het modelveld gaat; werkelijke toetsenbordhoogtes verschillen per toestel en moeten na release in Clarity-sessies worden gecontroleerd.
- **Overige mobiele interacties:** dubbele klik op zoeken geeft één request; modale vensters, terugknop, model- naar onderdelenpagina en bestaande paspoortflow zijn in de browserjourneys meegenomen.
- **Desktop regressie:** bestaande suites en browserjourneys op desktopviewport blijven groen; CI `browser-e2e` is groen.

---

## G. Productie

| Onderdeel | Resultaat |
|---|---|
| PR | #478 — Phase 135: Clarity UX Recovery & Conversion Optimization |
| Head vóór merge | `e872742f03a66701fae8ce0ec3262b97ea87c03c` |
| CI-run | `51182367708` (pull_request) — **10/10 groen** |
| Checks | `quality-gate`, 6× `node-contract-shard`, `node-contract-tests` (198 suites incl. nieuwe suite), `trust-audit`, `browser-e2e` |
| Squash-merge | `eca553695ff46124f0d72762244e3f125dfa57cb` |
| Render-productie | `/api/version`: commit `eca553695ff46124f0d72762244e3f125dfa57cb`, environment `production`, database connected/persistent, analytics schema 4; live waargenomen 22:16:13Z |
| Live NL-routes | `/` (nieuwe zoekmodus-/suggestie-elementen), `/stihl-paspoort/` (picker, resultatenlijst, exacte fouttekst), `/onderdeelnummer/11231201612/` HTTP 200 met canonical en 2 koopankers, `/onderdelen/?q=1123%20999%209999` not-found met behouden zoekwaarde |
| Live DE-routes | `/de/modelle/?q=MS%20260` kaartlinks en `noindex`; `/de/modelle/?q=MS%20260%2FC` variantfallback `nicht als geprüft bestätigt`; `/de/seriennummer/?nr=113012345` fallback + leeg `q`-veld + `Modell nicht bestätigt` |
| Live mobiel | 390×844 machinepaspoort: exacte fout in viewport, nickname behouden, `MS 260` geselecteerd, preview `STIHL MS 260`, geen overflow; 360/390 Duitse kaart geen overflow, touch 44 px |
| Affiliate-aanbiedingen | Ongewijzigd behouden: read-only `buyable-parts.json` op 22:17Z: `active_offers_total` 18.409, `unique_parts_count` 8.227, NL 7.691, DE 4.318 (gelijk aan de stand van Fase 134). Geen affiliatelinks geopend tijdens verificatie. |
| Niet aangeraakt | Affiliate-aanbodregisters, eBay/Amazon-engines, Two-Gate, affiliate-URL's/tracking, bestaande koopknopteksten/-volgorde, ACTIVE-aanbiedingen, SEO-canonicals/URL-structuur, NL/DE-pariteit en bestaande huisstijl |
| Volgende PR | Docs-/rapportregistratie (HEAD) |

**Testnummers:** lokaal nieuwe contractsuite `tests/phase135_clarity_ux.test.js` 6/6, nieuwe Playwright-spec `tests/e2e/phase135_clarity_ux.spec.js` 12/12 (chromium headless, incl. 360/390 px), `npm run test:gate` groen, `git diff --check` schoon; bestaande relevante contract-/DE-/UX-/affiliate-suites groen; CI `browser-e2e` groen op de finale head. Local `npm ci` gebruikte `--ignore-scripts`; de browser-tests zijn daarom gedraaid met lokale tijdelijke systeembibliotheken en zonder de cloud-omgevingsvariabele `DATABASE_PATH`.

---

## H. Clarity-vervolgmeting

**Bestaande metingen behouden:** machinepaspoort gestart/aangemaakt, zoekgebruik, onderdeelpaginaweergaven, affiliateklikken en bestaande GA4/Clarity-flow. Clarity-project `zc7idfdot7` blijft consent-gated; zonder `stihl_cookie_consent = granted` wordt geen Clarity geladen en in testmodus wordt niets geladen.

**Nieuwe privacyveilige, geaggregeerde UX-events (alleen na toestemming, vaste allowlist):**

| Event | Doel | Toegestane parameters |
|---|---|---|
| `ux_model_missing` | poging zonder geldig model | `placement` |
| `ux_model_selected` | expliciete of eenduidige modelselectie | `placement`, `model_slug` |
| `ux_search_result` | zoekopdracht met resultaat | `placement`, `intent`, `result_type`, `has_results`, `match_count_bucket`, `source` |
| `ux_search_no_result` | zoekopdracht zonder resultaat | `placement`, `intent`, `result_type`, `has_results` |
| `ux_part_navigation` | doorklik naar onderdeel/onderdelenlijst | `placement`, `intent`, `result_type`, `has_results` |
| `ux_passport_created` | succesvol gemaakt paspoort | `placement`, `model_slug` |

Query's, serienummers en formulierinhoud worden nooit meegestuurd. Er is geen nieuwe tracking toegevoegd die toestemming omzeilt.

**Meetplan na release (zodra voldoende nieuwe sessies beschikbaar zijn):**
- Clarity dead clicks / rage clicks per pagina, vooral op `/stihl-paspoort/`, `/`, `/de/serienummer/` en `/de/modelle/`;
- aantal en verhouding `ux_model_missing` versus `ux_model_selected` en `ux_passport_created`;
- zoekopdrachten met/zonder resultaat per intentie en doorklik via `ux_part_navigation`;
- mobiele uitvalmomenten (breedte 360–390 px) en herhaalde validatiefouten.

**Beperking:** er zijn sinds de deploy nog geen nieuwe Clarity-sessies verzameld. Daarom wordt hier **geen conversiestijging of daling van dead clicks als bewezen resultaat geclaimd**. Clarity-heuristieken blijven indicatoren en worden pas als technisch defect bestempeld als ze met broncode en een reproduceerbare test worden bevestigd.
