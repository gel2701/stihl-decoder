# Video Commerce Engine — implementatie- en pilotrapport

Datum: 2026-12-24
Basis: `main` = `cd1ac825` (PR #499, Onderhoud & accessoires-catalogus, gemerged).
Branch: `freebuff/e234163f9ed4dd9392f09678`.

## 1. Voorbereiding

- `AGENTS.md`, `docs/AGENT_COORDINATION.md` en `docs/RELEASE_MERGE_PROTOCOL.md` gelezen.
- PR #499 is gemerged als `cd1ac825`. PR #500 stond bij aanvang nog open (head `dd6ca1ef`, merge-ref aanwezig) en is niet gewijzigd of overschreven.
- Bestaande infrastructuur geïnventariseerd: `InstructionVideo.js`, `AccessoryCatalog.js`, `AffiliateOfferResolver`/`getPartAffiliateOffers`, `MarketContext`, `VerifiedOfferRegistry`, `AffiliateStoragePaths`, `NeedsEvidenceLedger`, `AnalyticsTracker`, `SiteAnalytics`, `PartnerRevenueLedger`, `DatabaseMonitorTemplate` en de bestaande beveiligde beheerroutes.
- Geen Codex Review uitgevoerd. Geen bestaande ACTIVE-aanbieding verwijderd of gewijzigd. Geen productieactivering uitgevoerd. Geen tweede affiliate-engine gebouwd.

## 2. Wat is gebouwd

| Onderdeel | Bestand | Functie |
|---|---|---|
| Centrale video commerce registry | `src/video/VideoCommerceRegistry.js` | Eén registry die de bestaande `InstructionVideo.js`-video's uitbreidt met commerciële metadata: YouTube-ID/URL, titel/taal/vertalingen, onderwerp, onderhoudshandeling, machinecategorieën, modellen/varianten, OEM-artikelnummers, onderhoudsproducten/accessoires, gereedschap, verbruiksartikelen, bewijsreferenties, commerciële prioriteit, markten NL/DE, laatste commerciële verificatiedatum, status en productidentiteit op artikelnummer (`stihl:<11 cijfers>`). |
| Productresolver | `src/video/VideoProductResolver.js` | Selecteert automatisch producten uit de bestaande onderdelenindex en onderhoudscatalogus, en vraag de bestaande affiliate-engine per markt om aanbiedingen. Maximaal 5 primaire producten. Alleen bewezen ACTIVE, directe, geverifieerde aanbiedingen met correcte marktplaats, bestaande tag/campagne en bevestigde levering voor NL of DE. Ontbrekende aanbiedingen worden `NEEDS_EVIDENCE` of `MISSING_MARKET_COVERAGE` en verwijzen naar de bestaande werkvoorraad. |
| YouTube-beschrijvingen | `src/video/YouTubeDescriptionGenerator.js` | Genereert direct kopieerbare NL-, DE- en gecombineerde beschrijvingen: SEO-titel, intro, onderhoudshandeling, producten en artikelnummers, geverifieerde affiliatelinks, duurzame STIHLDecoder-links, transparante affiliatevermelding, hashtags en vastgezette reactie. Consistente UTM-parameters (`utm_source=youtube`, `utm_medium=video_description`, `utm_campaign=video_commerce`, `utm_content=<video_key>`). Bestaande Amazon-tag en eBay-campagne worden ongewijzigd hergebruikt. |
| Aanbodbewaking | `src/video/VideoOfferMonitor.js` | Vergelijkt de actuele planstatus met een vorige snapshot en signaleert verwijderde/verlopen aanbiedingen, gevonden vervangende geverifieerde ACTIVE-aanbiedingen, ontbrekende marktdekking, gewijzigde bewijsstatus en verouderde beschrijvingen. Read-only: verwijdert of activeert niets. |
| Analytics en attributie | `src/analytics/VideoCommerceAnalytics.js`, `AnalyticsTracker.js`, `SiteAnalytics.js`, `server.js` | Nieuwe dimensies `video_id`, `video_topic`, `product_id`, `part_number`, `marketplace`, `delivery_market`, `traffic_source`, `placement`, `offer_type`. Rapporteert per video: gemeten bezoeken, affiliateklikken, top-producten, klikken per marktplaats/markt en conversies alleen wanneer de bestaande ledger zelf de video-subid bevat. Measured clicks, bevestigde verkopen en niet aan een video toerekenbare verkopen staan expliciet gescheiden. |
| Beveiligd dashboard | `src/components/VideoCommerceDashboardTemplate.js`, `src/video/VideoCommerceDashboard.js`, `server.js` | `/admin/video-commerce` en `/api/admin/video-commerce/data`, `/api/admin/video-commerce/export.json?format=json|csv`. Fail-closed achter bestaande beheerderssleutel (`INTERNAL_DASHBOARD_KEY`/`ADMIN_AUDIT_KEY`/`ADMIN_KEY`), `noindex, nofollow`, `no-store`. Per video: producten, Amazon/eBay-aanbiedingen, NL/DE-dekking, ontbrekende koopmogelijkheden, verificatiestatus, laatste controle, bezoeken/klikken, conversiedata, gegenereerde beschrijvingen, waarschuwingen, één-klik kopiëren en JSON/CSV-export. |
| Read-only snapshotscript | `scripts/video_commerce_run.mjs` | Schrijft desgewenst snapshot/JSON/CSV. Geen achtergrondrunner, geen offermutatie, geen productieactivatie. |

## 3. Pilotresultaten (gemeten met de bestaande datastores, 2026-12-24)

Bron: `output/video-commerce/pilot.json` en `output/video-commerce/pilot.csv` (gegenereerd met `EBAY_ENABLED=true node scripts/video_commerce_run.mjs`).

- **Verwerkte video's:** 5 profielen: 4 geregistreerde instructievideo's en 1 commercieel profiel voor de onderhoudsvideo (nog niet geregistreerd; geen YouTube-ID verzonnen).
- **Gekoppelde producten:** 13 (5 zaagkettingvideo, 5 startproblemenvideo, 3 onderhoudsproducten).
- **Producten met bewezen ACTIVE kooplink:** 11.
- **Actieve aanbiedingen in het plan:** 33 aanbiedingsregels over 3 marktplaatsen/markten:
  - eBay.de met NL-levering: 8
  - eBay.de met DE-levering: 12
  - eBay.nl met NL-levering: 13
  - Amazon.nl / Amazon.de in dit plan: 0 (geen bewezen actieve Amazon-aanbieding op de geselecteerde producten)
- **Gekoppelde producten per video:**

| Video | YouTube-ID | Producten | Actieve aanbiedingen | Ontbrekend |
|---|---|---|---|---|
| Serienummer MS 391/MS 311 | `vzwNEZ-K9QE` | 0 (geen productkoppeling geforceerd) | 0 | 0 |
| Juiste zaagketting kiezen | `2sI8UYaj0Bk` | 5 (zaagkettingtandwielen, o.a. `11066402015`, `11146402000`) | 9 | 1 product zonder DE-dekking (`11116402002`) |
| Kettingzaag start niet | `x_5tzX4gI0g` | 5 (servicekits, luchtfilters) | 22 | 0 |
| Koud en warm starten | `izA9L2ynIGw` | 0 (startprocedure, geen product geforceerd) | 0 | 0 |
| Schoonmaken Care & Clean Kit (profiel, nog niet gepubliceerd) | — | 3 (`07825168607`, `07825168004`, `00008819400`) | 2 (bestaande eBay.de-aanbieding, NL en DE leverbaar) | 2 producten NEEDS_EVIDENCE NL/DE |

- **Nieuwe ACTIVE-affiliatelinks:** 0.
- **Nieuwe producten met directe koopmogelijkheid:** 0.
- **Nieuwe kandidaten met aanvullend bewijs:** 0. De bestaande vier onderhoudskandidaten in `data/maintenance_accessory_candidates.json` zijn ongewijzigd hergebruikt; er zijn geen nieuwe waarnemingen of quota-calls uitgevoerd.
- **Onderhoudsproducten specifiek:** Care & Clean Kit MS Plus (`07825168607`) en VarioClean Eco (`07825168004`) blijven `NEEDS_EVIDENCE` in NL en DE en hebben geen kooplink in de beschrijving. VarioClean (`00008819400`) gebruikt de bestaande bewezen kooplink.
- **Gegenereerde YouTube-beschrijvingen:** 15 stuks (5 video's × NL, DE en gecombineerd), met per beschrijving een hash en een voorgestelde vastgezette reactie. Zie `output/video-commerce/pilot.json`.

## 4. Affiliate- en YouTube-voorwaarden

Gecontroleerd op 2026-12-24:

- YouTube: affiliate-content is toegestaan; lange beschrijvingen kunnen klikbare externe links bevatten wanneer het kanaal toegang heeft tot "advanced features". Shorts-beschrijvingen en Shorts-reacties maken externe URL's niet klikbaar. De serienummer-video is een Short (`vzwNEZ-K9QE`), daarom staan de duurzame link en de vastgezette reactie ook als niet-klikbare tekst klaar. Bron: YouTube Help "Sharing links with your audiences" en "External links policy".
- Amazon Associates: de eigen tag moet in de link staan en de affiliate-vermelding moet duidelijk aanwezig zijn; de bestaande tag en de bestaande disclosure zijn hergebruikt. Bron: Amazon Associates Operating Agreement.
- eBay Partner Network: links mogen niet worden gewijzigd buiten de daarvoor ontworpen parameters; de bestaande campagne-ID en `customid`-subid-mechaniek zijn hergebruikt. Bron: eBay Partner Network Network Agreement.
- Geen automatische publicatie op YouTube uitgevoerd; beschrijvingen zijn alleen kopieerbaar gemaakt.

## 5. Tests en controles

- `node --test tests/video_commerce_engine.test.js`: **10/10 groen** (registry, offer-gates, geen geforceerde producten, max. 5 producten, NEEDS_EVIDENCE, NL/DE-scheiding, beschrijvingen, monitoring, analytics-scheiding, dashboard/XSS/CSV, beveiligde route incl. 401/200 en export).
- Gerichte bestaande tests: `instruction_video_integration.test.js`, `cleaning_maintenance_products.test.js`, `sitewide_google_analytics.test.js`: **20/20 groen** (met tijdelijke `DATABASE_PATH`; op deze cloudmachine is `/var/data` niet schrijfbaar, in CI wel).
- `npm run test:gate`: **7/7 groen** plus consistentiecheck.
- `node --check` op alle gewijzigde en nieuwe bestanden en `git diff --check`: groen.
- `scripts/video_commerce_run.mjs`: groen, JSON/CSV gegenereerd.
- Nieuwe suite geregistreerd in `tests/run_current_production_tests.js`.

## 6. Resteerende commerciële blokkades

- Care & Clean Kit MS Plus (`07825168607`) en VarioClean Eco (`07825168004`): geen bewezen ACTIVE-aanbieding voor NL of DE. Bestaande kandidaten en markt-zoekopdrachten staan in de bestaande werkvoorraad; activering vereist bestaande toelating, Two-Gate en eigenaarrelease.
- Zaagkettingtandwiel `11116402002`: actieve NL-dekking, geen bewezen DE-dekking.
- De onderhoudsvideo "Kettingzaag schoonmaken" is nog niet geregistreerd in `InstructionVideo.js`; het profiel levert wel de productselectie en beschrijvingen, maar verschijnt niet als gepubliceerde video.
- Amazon heeft in dit pilotplan geen bewezen ACTIVE-aanbiedingen op de geselecteerde producten; Amazon-productieactivatie blijft ongewijzigd uit.
- Conversies per video zijn alleen toerekenbaar wanneer een bestaande commissierapportage de video-subid bevat; anders staat de status expliciet op `NOT_ATTRIBUTABLE_TO_VIDEO` en worden verkopen niet aan een video toegerekend.
- Productie-uitrol: branch gepusht en PR geopend. Volgens `docs/RELEASE_MERGE_PROTOCOL.md` volgen CI, squash-merge door de releasecoördinator en de live productiecontrole na de Render-deploy; die zijn in deze ronde nog niet uitgevoerd.
