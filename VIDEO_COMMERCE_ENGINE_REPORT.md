# Video Commerce Engine — productierapport

Datum: 2026-12-25
Branch: `freebuff/e234163f9ed4dd9392f09678`
Basis: `origin/main` gesynchroniseerd in de branch, inclusief HANDLEIDINGEN-1 (PR #505/#508), Wave 10K (PR #506/#507), #509 en de afronding van PR #500 (`95d4604c`). PR #501 is volgens protocol squash-gemerged en live gedeployed.

## 1. Herstel CI en release

- CI-run `51686570706` (shard 6/6) faalde op `tests/phase56b_amazon_exact_match_pilot.test.js`: de Test 11-scan vond de ongecontroleerde directe Amazon-link `amazon.nl/dp/B00PCDHH1A` in `tests/video_commerce_engine.test.js`.
- De testfixture bouwt geen URL meer zelf. De test leest een bestaande gecontroleerde ACTIVE Amazon-aanbieding uit `data/affiliate/verified_amazon_registry.json` en wijzigt alleen de tag om de bestaande marktgate te testen. Er is geen URL-samenstelling, geen verborgen link en geen wijziging aan de veiligheidstest of regex.
- `tests/phase56b_amazon_exact_match_pilot.test.js` lokaal: **12/12 groen** (Test 7 lokaal met de standaard fallback-tag; in CI zonder afwijkende tag-env). Geen Codex Review uitgevoerd.
- PR #500 is volgens protocol bijgewerkt met `main`, haalde 10/10 groene checks op head `fb4a4e9f` en is squash-gemerged als `95d4604c`.
- `docs/AGENT_COORDINATION.md` is met `main` samengevoegd; documentatieconflicten zijn opgelost door werk van beide kanten te behouden. PR #501 is daarna gesynchroniseerd met `main` `95d4604c`.
- PR #501 CI-run `51809158873` op head `8cff10d0`: **10/10 groen** (quality-gate, 6 shards, node-contract-tests, trust-audit, browser-e2e). Squash-merge: `1d2c2f9f` (volledig `1d2c2f9f4d1e11776ef78eb0f572c58c4aa8440c`). Productie meldt `/api/version` commit `1d2c2f9f`, environment `production`, database persistent, schema 4, gedeployed om `2026-12-25T15:55:04.334Z`.
- PR #511 (afronding: mobiele kaartkopfix + productieregistratie) CI-run `51811804477` op head `2a35a040`: **10/10 groen**. Squash-merge: `257e9ff12600f1c428886d2efdad246fec9da812`. Productie meldt commit `257e9ff1`, environment `production`, database persistent, schema 4, gedeployed om `2026-12-25T16:15:26.342Z`.

## 2. Wat is gebouwd en verbeterd

| Onderdeel | Bestand | Wijziging |
|---|---|---|
| Centrale registry | `src/video/VideoCommerceRegistry.js` | 6 geregistreerde video's (5 lange video's + 1 Short); nieuwe profielen voor de bevestigde Care & Clean-video (`CO6mNhjLfIM`) en TrimCut 31-2-video (`pFIZ9W1XIb4`); nieuwe onderwerpregels `saw-chain`, `guide-bar`, `mowing-line`, `mowing-head`; custom admin-profielen via overlay; validatie van beheerinvoer. |
| Persistente opslag | `src/video/VideoProfileStore.js` | Custom profielen, snapshot, monitorstate en publicatiestatus van beschrijvingen onder de bestaande persistente opslagroot (`/var/data/video-commerce` op Render, lokaal `data/video-commerce`). Atomaire writes. |
| Productresolver | `src/video/VideoProductResolver.js` | Round-robin per onderwerpregel zodat elke relevante categorie aan bod komt; voorkeur voor producten met bewezen fitment; `fitment_model_pattern`-filter voor TrimCut 31-2-mowaidraad; bewezen fitments uit `PartCatalogResolver`; nooit een universele pasvormclaim. |
| Beschrijvingen | `src/video/YouTubeDescriptionGenerator.js` | NL/DE/gecombineerd, UTM (`utm_source=youtube`, `utm_campaign=video_commerce`, `utm_content=<video_key>`), duurzame links, affiliatevermelding, vastgezette reactie, vastgezette `link_clickable`/`platform_note` voor lange video's versus Shorts. |
| Automatische monitoring | `src/video/VideoOfferMonitor.js`, `src/video/VideoCommerceMonitorScheduler.js`, `server.js` | Dagelijkse in-process run in de bestaande webservice; detecteert individueel verdwenen aanbiedingen ook als andere actief blijven, marktdekkings- en bewijsstatuswijzigingen, en vervangende geverifieerde aanbiedingen. Verouderde beschrijvingen worden alleen gesignaleerd bij een echt hashverschil met de laatst geëxporteerde of handmatig als gepubliceerd gemarkeerde versie. Daglock + bestandslock voorkomen dubbele runners; geen dubbele kandidaten; geen externe API-calls. Ontbrekende aanbiedingen gaan naar de bestaande marktgerichte `NeedsEvidenceLedger`-werkvoorraad met echte marktplaats en listing-ID; de bestaande `CANDIDATE_MISSING_EVIDENCE`-wachtrij neemt ze op. |
| Dashboard | `src/video/VideoCommerceDashboard.js`, `src/components/VideoCommerceDashboardTemplate.js`, `server.js`, `css/styles.css`, `css/tailwind.css` | `/admin/video-commerce` met voorbeeld, kopieerknoppen voor beschrijving en vastgezette reactie, NL/DE/gecombineerd, status concept/gepubliceerd/verouderd, laatste controle, ontbrekende/verouderde links, Amazon/eBay-dekking per markt, gemeten bezoeken/klikken/bevestigde verkopen/commissie, en een beveiligd formulier voor nieuwe video's. `sr-only`-fix en herbouwde Tailwind-CSS voor mobiele layout zonder horizontale overflow. In de afrondings-PR is de kaartkop op mobiel gestapeld (`flex-col` → `sm:flex-row`), zodat titels en metadata niet meer in een smalle kolom afbreken. |
| Beheer-API | `server.js` | `POST /api/admin/video-commerce/videos` (admin-auth, validatie, oEmbed-controle op STIHLDecoder-kanaal, centrale registry) en `POST /api/admin/video-commerce/description-state` (markeer als gepubliceerd; server berekent de hash). Bestaande fail-closed auth, `noindex`, `no-store` blijven ongewijzigd. |
| Attributie | `src/components/SiteAnalytics.js` | UTM-landingscontext (`utm_campaign=video_commerce`, `utm_content=<video_key>`, `utm_term`) vult `video_key`, `video_placement=youtube_landing`, `traffic_source=youtube` en behoudt de markt; bestaande consent- en dubbele-klikbeveiliging blijft. |
| Gerichte bewijsverrijking | `scripts/video_commerce_evidence_enrichment.mjs`, `output/video-commerce/evidence_enrichment.json` | Hergebruik van bestaande bewezen aanbiedingen en bestaande kandidaten; 0 live API-calls, 0 nieuwe ACTIVE. |

## 3. Commerciële productselectie (gemeten met productievlaggen, 2026-12-25)

Bron: `output/video-commerce/pilot.json`, `pilot.csv`, `evidence_enrichment.json`.

- **Zaagkettingvideo:** 3 echte zaagkettingen (`36100000044`, `36160000050`, `36210000152`) en 2 passende zaagbladen (`30030005217`, `30030005221`); geen kettingtandwielen. Alle 5 hebben bewezen fitment.
- **Startproblemenvideo:** 2 bougies (`00004007000`, `00004007011`), 1 luchtfilter (`00001201653`), 1 brandstofopvoer/filter (`00003503504`) en 1 passende onderhoudsset (`11300074100`); alle 5 met bewezen fitment.
- **Kettingszaag schoonmaken:** Care & Clean Kit MS Plus (`07825168607`), VarioClean Eco (`07825168004`), VarioClean (`00008819400`) en 2 passende servicekits (`11300074100`, `11300074101`). De eerste twee blijven `NEEDS_EVIDENCE`.
- **TrimCut 31-2 maaidraad vervangen:** 3 maaidraden met bewezen fitment voor `MOWING HEAD TRIMCUT 31 2` (`00009302340`, `00009302422`, `00009302535`) en 2 TrimCut-maaikoppen (`40027102198` TrimCut C32-2, `40037102122` TrimCut C42-2); geen universele pasvormclaim.
- **Serienummer en koud/warm starten:** 0 producten; geen geforceerde koppelingen.
- Elk product toont een expliciete compatibiliteitsregel: bewezen fitment met aantal modellen, of "geen modelspecifieke fitment bewezen; niet universeel passend".

## 4. Volledige videodekking

Het bevestigde STIHLDecoder-kanaal heeft 5 lange video's en 1 Short. Alle 6 zijn nu opgenomen in de centrale registry:

| Video | YouTube-ID | Type | Geregistreerd |
|---|---|---|---|
| STIHLDecoder Short (serienummer) | `vzwNEZ-K9QE` | Short | ja |
| Juiste zaagketting kiezen | `2sI8UYaj0Bk` | lang | ja |
| Kettingzaag start niet | `x_5tzX4gI0g` | lang | ja |
| Koud en warm starten | `izA9L2ynIGw` | lang | ja |
| Kettingzaag schoonmaken in 7 stappen \| Care & Clean Kit MS Plus | `CO6mNhjLfIM` | lang | ja |
| STIHLDecoder TrimCut 31-2 draad vervangen | `pFIZ9W1XIb4` | lang | ja |

- De IDs zijn bevestigd via openbare YouTube oEmbed (auteur Stihldecoder) en thumbnail-controle. Publicatiedatum en duur zijn niet publiek bevestigd en daarom weggelaten; er zijn geen data verzonnen.
- Openstaande ontbrekende IDs: geen. Nieuwe video's kunnen via het beveiligde dashboardformulier of `POST /api/admin/video-commerce/videos` worden toegevoegd; de centrale registry blijft de enige bron.

## 5. Commerciële dekking en bewijsverrijking

- **Video's:** 6.
- **Gekoppelde producten in het plan:** 20 (18 met bewezen ACTIVE kooplink, 2 `NEEDS_EVIDENCE`).
- **Actieve aanbiedingsregels in het plan:** 71: Amazon.nl 12, Amazon.de 19, eBay.nl 17, eBay.de 23. NL-dekking 46, DE-dekking 25.
- **Unieke producten in de verrijking:** 19; 17 met bewezen dekking in zowel NL als DE, 2 `NEEDS_EVIDENCE`.
- **Nieuwe ACTIVE affiliatelinks:** 0. **Nieuwe ACTIVE-aanbiedingen:** 0. Bestaande ACTIVE-aanbiedingen zijn niet verwijderd of gewijzigd.
- **Bewijsstukken hergebruikt:** bestaande `VerifiedOfferRegistry` (Amazon NL/DE), bestaande eBay-offerstore (NL/DE), bestaande fitmentindex (`data/model_part_fitments.json` via `PartCatalogResolver`), bestaande onderhoudscatalogus en `data/maintenance_accessory_candidates.json`. Live marketplace-API-calls: 0.
- **Care & Clean Kit MS Plus (`07825168607`) en VarioClean Eco (`07825168004`):** alleen de bestaande kandidaten zijn aanwezig (`EBAY_DE 356730871118` respectievelijk `EBAY_NL 306839310286`), met ontbrekende eigenaarstoelating, exacte pakket/match en leveringsbewijs. Aanvullend webonderzoek leverde geen bevestigde Amazon.nl/DE-ASIN op; er is niets verzonnen. Beide blijven `NEEDS_EVIDENCE` in NL en DE en hebben geen kooplink in de beschrijving.
- **VarioClean (`00008819400`):** gebruikt de bestaande bewezen kooplinks; de bestaande Amazon-kandidaat (`B00PCDHH1A`, mogelijk nieuwere MPN-variant) blijft ongeactiveerd wegens ontbrekende supersessie-/Route A-B- en leveringsbewijzen.

## 6. Automatische monitoring

- `server.js` start `startVideoCommerceMonitorScheduler()` in de bestaande webservice (zelfde patroon als de bestaande Amazon continuous- en eBay daily-scheduler). De scheduler staat uit in `NODE_ENV=test` en kan met `VIDEO_COMMERCE_MONITOR_ENABLED=false` worden uitgezet; in productie draait hij standaard.
- Dagelijkse run, daglock en bestandslock, persistente snapshot/state onder de bestaande persistente opslagroot, exported hash/gepubliceerde hash per beschrijving, en toevoeging van ontbrekende aanbiedingen aan de bestaande marktgerichte `NeedsEvidenceLedger` met echte marktplaats en listing-ID (`EBAY_DE` `v1|356730871118|0` voor `07825168607`; `EBAY_NL` `v1|306839310286|0` voor `07825168004`). Bestaande OPEN-records worden hergebruikt en nooit overschreven; er wordt geen synthetische marktplaats `VIDEO_COMMERCE` meer gebruikt.
- De monitor-doorGifte is getest via de bestaande `buildCommercialSearchQueues`: het ontbrekende videoproduct verschijnt in `CANDIDATE_MISSING_EVIDENCE` met de echte markt en listing-ID, zodat de bestaande affiliate-vervolging het bewijs kan ophalen.
- Bewijs `output/video-commerce/monitor_daily_run.json`: eerste run verwerkt 6 video's / 20 producten, 46 NL- en 25 DE-aanbiedingsregels, 24 waarschuwingen (inclusief informatieve conceptmeldingen), 2 marktgerichte ledger-toevoegingen, snapshot bestaat; tweede run op dezelfde dag na een gesimuleerde herstart wordt overgeslagen met `ALREADY_RAN_TODAY`.
- Live productie: dashboard-snapshot gegenereerd om `2026-12-25T15:55:30Z` met 6 video's, 20 producten, 18 met actieve kooplink, 59 actieve NL- en 24 actieve DE-aanbiedingsregels, 3 ontbrekende aanbiedingen (Care & Clean Kit, VarioClean Eco en voor `36100050039` alleen markt DE) en 26 waarschuwingen (inclusief informatieve conceptmeldingen). De monitor schreef de export-hashes en de bestaande marktgerichte ledger bij; de productie-opslag staat op de persistente Render-disk (`/var/data`).
- Automatische wijziging van YouTube-beschrijvingen op YouTube zelf is niet gebouwd en niet uitgevoerd.

## 7. Browser-QA en volledige commerciële route

Lokaal getest tegen de echte server op `http://127.0.0.1:3099` met Chromium (desktop 1280×900 en mobiel 390×844). Bewijs: `output/video-commerce/browser_qa.json`, `dashboard-desktop.png`, `dashboard-mobile.png`.

- **Dashboard desktop en mobiel:** HTTP 200 met beheerkey; 6 kaarten; 6 voorbeelden; 18 kopieerknoppen voor beschrijving en 18 voor vastgezette reactie; NL/DE/gecombineerd aanwezig; marktdekking, laatste controle, ontbrekende/verouderde badges en adminformulier per 6 kaarten; `bodyOverflow: 0` op desktop en mobiel; `h1` zichtbaar; geen consolefouten (behalve de verwachte 401 van de onaangemelde test).
- **Kopieer- en publicatieflow:** beschrijving en vastgezette reactie zijn via de knoppen naar het klembord gekopieerd; "Markeer als gepubliceerd" zet de status direct op "Gepubliceerd" en persisteert de hash via de beveiligde API.
- **Beveiliging:** onaangemelde pagina en API geven 401; onaangemelde POST geeft 401; export zonder sleutel geeft 401; met header-auth staat de beheersleutel niet in de HTML; `no-store` en `noindex, nofollow` blijven actief.
- **Volledige route:** YouTube-UTM-landingspagina `/onderhoud-accessoires/?q=00008819400&utm_source=youtube&utm_campaign=video_commerce&utm_content=cleaning-maintenance-care-clean-kit` gaf 200 en toonde het product; de gecontroleerde eBay-deeplink (bestaande campagne-ID en subid) is gevolgd; exact één `/api/affiliate/track`-payload werd verstuurd met `video_key=cleaning-maintenance-care-clean-kit`, `video_placement=youtube_landing`, `traffic_source=youtube`, `delivery_market=DE`, `part_number=00008819400`, `product_id=stihl:00008819400`, `revenue_status=OUTBOUND_CLICK_UNCONFIRMED`. Door de headless-testbrowser is `is_test=1` gezet (bestaande botbeveiliging); dubbele analytics zijn niet opgetreden.
- **Voorwaarden:** YouTube staat affiliate-content toe binnen het spambeleid; lange beschrijvingen zijn klikbaar bij advanced features; Shorts-beschrijvingen en -reacties zijn niet klikbaar. Amazon-tag en eBay-EPN-campagne zijn ongewijzigd hergebruikt; disclosures staan in de beschrijvingen.
- **Conversies:** uitsluitend bevestigde verkopen/commissie uit de bestaande ledger met video-subid worden getoond. In de pilot zijn 0 video-toegerekende verkopen en € 0,00 commissie gemeten; de status staat op `NOT_ATTRIBUTABLE_TO_VIDEO` / `UNKNOWN_NO_REPORT` waar de rapportage ontbreekt. Geen conversieattributie verzonnen.
- **Live productiecontrole op `https://www.stihldecoder.nl/admin/video-commerce`:** onaangemelde dashboard- en API-routes, JSON/CSV-export en beide POST-routes geven **401**; met beheerheader **200**. Dashboard toont 6 kaarten, 6 voorbeelden, 18 beschrijvings- en 18 reactiekopieerknoppen (6× NL, 6× DE, 6× gecombineerd), marktdekking NL/DE per kaart, beheerformulier en publicatieknoppen; de beheerkey staat niet in de HTML; `no-store`, `noindex, nofollow` en CSP blijven actief. Browsercontrole op desktop (1280×900) en mobiel (390×844): `bodyOverflow: 0`, geen console- of page-errors, h1 zichtbaar, NL- en DE-beschrijvingen verschillen en bevatten beide YouTube-UTM; klik op beschrijving en vastgezette reactie zette “Gekopieerd” en vulde het klembord met respectievelijk 4.512 en 426 tekens. Export JSON (6 video's) en CSV werken met auth. Beveiligde POST weigert ongeldige invoer met 400, weigert een bestaande `video_key` met 409 en onaangemeld met 401. Beschrijvingsstatus `exported` voor `cleaning-maintenance-care-clean-kit`/NL werd gezet en bleef na een nieuwe dashboard-GET zichtbaar (export-hash `fnv1a_0cd97da2`), waarmee persistente opslag is aangetoond. De landingspagina met YouTube-UTM gaf 200, toonde het product en bevatte één gecontroleerde eBay.de-link met campagne en attributie; er is niet op geklikt (geen echte affiliateklik). Baseline ACTIVE-aanbiedingen bleef gelijk: 19.023 totaal (3.600 Amazon, 15.423 eBay), 8.436 unieke koopbare onderdelen, NL 7.733, DE 4.647. Bewijs: `output/video-commerce/production_browser_qa.json`, `production_browser_qa_final.json` en `production-dashboard-desktop.png`/`production-dashboard-mobile.png`.
- **Na de mobiele fix (productiecommit `257e9ff1`, 16:15Z):** opnieuw gecontroleerd op 1280×900 en 390×844: 6 kaarten, 6 voorbeelden, 18 beschrijvings- en 18 reactiekopieerknoppen, 6 marktdekkingblokken (NL/DE), `h1` zichtbaar, `bodyOverflow: 0`, geen console- of page-errors, beheerkey niet in HTML, 0 smalle tekstblokken; alle kaarttitels zijn op mobiel 324px breed (was 27px). Kopieerknop werkte opnieuw (`Gekopieerd`, 4.512 tekens, UTM en video_key aanwezig). Onaangemelde dashboard/API/export-routes geven 401. Baseline ACTIVE ongewijzigd: 19.023 totaal / 8.436 unieke koopbare onderdelen (NL 7.733, DE 4.647; Amazon 3.600, eBay 15.423).

## 8. Tests en controles

- `tests/video_commerce_engine.test.js`: **14/14 groen**, inclusief round-robin-relevantie, TrimCut-fitment, admin-validatie, custom-profielroute, publicatiestatus-API en dagelijkse monitorcycle met dedupe/persistentie/marktgerichte ledger-doorGifte naar `CANDIDATE_MISSING_EVIDENCE`.
- `tests/instruction_video_integration.test.js`: **11/11 groen**.
- `tests/cleaning_maintenance_products.test.js`: **5/5 groen**.
- `tests/phase56b_amazon_exact_match_pilot.test.js`: **12/12 groen** (Test 11 ongewijzigd en groen; Test 7 lokaal groen zonder afwijkende fallback-tag-env).
- `npm run test:gate`: **7/7 groen**.
- `node --check` op alle gewijzigde bestanden en `git diff --check`: groen.
- `npm run build:css`: groen; `css/tailwind.css` opnieuw gegenereerd met de nieuwe dashboardklassen (`max-h-96`, `overflow-x-hidden`) en `css/styles.css` uitgebreid met de `sr-only`-fix.

## 9. Dashboard-URL en YouTube-beschrijvingen

- **Werkende productie-URL:** `https://www.stihldecoder.nl/admin/video-commerce` — live op productiecommit `257e9ff1` (PR #511, inclusief mobiele kaartkopfix), beveiligd met de bestaande beheerderssleutel (`INTERNAL_DASHBOARD_KEY`, `ADMIN_AUDIT_KEY` of `ADMIN_KEY`), via header `x-admin-key`, `Authorization: Bearer` of `?key=`.
- **Lokaal geverifieerde URL:** `http://127.0.0.1:3099/admin/video-commerce` (QA-server niet in productie).
- **Direct kopieerbare beschrijvingen voor alle 6 video's:** `output/video-commerce/youtube_descriptions.md` (NL, DE en gecombineerd, inclusief vastgezette reactie per video). Dezelfde teksten staan per video in het dashboard en in `output/video-commerce/pilot.json`.

## 10. Resteerde blokkades

1. **Release afgerond:** PR #500 is squash-gemerged (`95d4604c`); PR #501 is na 10/10 groene CI op head `8cff10d0` squash-gemerged (`1d2c2f9f`), gedeployed en live gevalideerd. PR #511 (mobiele kaartkopfix + registratie) is na 10/10 groene CI op head `2a35a040` squash-gemerged (`257e9ff1`), gedeployed en live opnieuw gevalideerd. Deze regis­tratie-PR is docs-only.
2. **Care & Clean Kit MS Plus (`07825168607`) en VarioClean Eco (`07825168004`):** geen bewezen ACTIVE-aanbieding in NL of DE; bestaande kandidaten missen eigenaarstoelating/Two-Gate/match- en leveringsbewijs. Blijven `NEEDS_EVIDENCE`; geen geforceerde activatie.
3. **Amazon-kandidaat VarioClean (`00008819400`, ASIN `B00PCDHH1A`):** mogelijk nieuwere MPN-variant; supersessie, Route A/B en marktleveringsbewijs ontbreken. Blijft ongeactiveerd.
4. **Conversieattributie:** geen bestaande commissierapportage met video-subid gevonden; bevestigde video-verkopen en commissie blijven daarom 0 en worden niet afgeleid uit klikken.
5. **YouTube-beschrijvingen:** niet automatisch op YouTube geplaatst; alleen kopieerbaar gemaakt. Publicatie blijft handmatig.
