# STIHLDecoder — Instructievideo's startproblemen en NL/DE startdiagnose

**Datum:** 2026-12-24  
**Repository:** `gel2701/stihl-decoder`  
**Branch:** `freebuff/instruction-video-start-diagnosis` (implementatie) + `freebuff/instruction-video-start-diagnosis-docs` (rapport/registratie)  
**PR's:** #493 (implementatie, squash `339999d3035bc97380f1cab46263cebb7273631d`) en #494 (variantnaam-fix + verificatiescript, squash `a130c0a64d382be23d236eff5576d5f306a389ac`)  
**Productie:** `https://www.stihldecoder.nl` — live op `a130c0a6` sinds 2026-12-24T19:49:36Z

## 1. Video's en verificatie

| Video | YouTube-ID | Onderwerp | Uploaddatum | Thumbnail |
| --- | --- | --- | --- | --- |
| Kettingzaag koud en warm starten | `izA9L2ynIGw` | Koude/warme start en bedieningsfouten | 2026-12-23 | `src/assets/instruction-video-cold-warm-start-izA9L2ynIGw.jpg` (1280×720) |
| Kettingzaag start niet? De 6 oorzaken | `x_5tzX4gI0g` | 6 oorzaken van startproblemen | 2026-12-24 | `src/assets/instruction-video-start-6-causes-x_5tzX4gI0g.jpg` (1280×720) |

- Bereikbaarheid, embedbaarheid, titel, uploaddatum en thumbnail zijn geverifieerd via oEmbed, embed en watch-pagina; de lokale thumbnails zijn 1280×720 en worden live byte-voor-byte hetzelfde geserveerd.
- De videoduur kon niet betrouwbaar worden opgehaald (YouTube `LOGIN_REQUIRED`); daarom blijft `duration` in de registry en VideoObject bewust weggelaten in plaats van een onbewezen waarde te tonen.
- De centrale registry in `src/components/InstructionVideo.js` bevat de keys `cold-warm-start-stihl` en `start-causes-stihl`; bestaande component, huisstijl, consentafhandeling, lazy façade, YouTube-nocookie en `autoplay=0` zijn hergebruikt.

## 2. Centrale diagnose en technische inhoud

- **NL (bestaande gids, uitgebreid):** `https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/`  
  Titel/meta/FAQ uitgebreid voor de zoekintenties start niet (koud/warm), slaat direct af, krijgt geen benzine en heeft geen vonk. De gids blijft de enige centrale NL-diagnosepagina; er is geen dunne dubbele pagina gemaakt.
- **DE (nieuwe tegenhanger):** `https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/`  
  Duitse content, FAQ, bronnen, veiligheidsgrenzen, diagnosehulp en de melding `Hinweis: Das Video enthält niederländische Bildschirmtexte.` Bij ontbrekende slash volgt een 301 naar de canonieke slash-URL.
- **Interactieve helper** (`src/components/ChainsawStartDiagnosis.js`, server-rendered + progressieve client-JS):
  - 4 symptomen: start niet koud, start niet warm, start helemaal niet, start maar slaat direct af.
  - 6 controles: brandstof/mengsmering, luchtfilter, bougie/ontsteking, uitlaat/vonkenscherm (indien aanwezig), compressie/zuiger/cilinder, brandstoffilter/brandstofslangen/carburateur.
  - Model- en variantkeuze (GET-formulier; NL `model`/`variant`/`symptom`, DE `modell`/`variante`/`symptom`), verificatie tegen de bestaande catalogus en variantregistry.
  - Technische grenzen: M-Tronic (C-M), STIHL Injection (MS 500i), afwijkende startprocedures en veiligheidswaarschuwingen (geen vonktest met losse bougie, geen eigen compressiemeting, vonkenscherm nooit demonteren/wijzigen); onbekende of niet-benzine modellen krijgen geen onderdelen of aanbiedingen.
- **Accu/elektro en niet-kettingzagen** worden uitgesloten via `isPetrolChainsawForStartVideo` en de garagefilter; MSA/MSE/E-modellen en HT/GTA/hoogsnoeiers krijgen geen startvideo's of benzine-onderdelen.

## 3. Plaatsingen van de video's

| Omgeving | NL | DE | Video('s) en placement | Opmerkingen |
| --- | --- | --- | --- | --- |
| Centrale diagnose | `/gidsen/stihl-kettingzaag-start-niet/` | `/de/ratgeber/stihl-motorsaege-springt-nicht-an/` | Beide video's: `start_diagnosis_cold_warm`, `start_diagnosis_causes` | 2 triggers, 2 VideoObjects, geen iframe in HTML |
| Benzinekettingzaag-modelpagina | `/kettingzagen/<model>/` (bijv. `ms-261`) | `/de/kettingzagen/<model>/` | Koud/warm-video: `model_start` (compact inline) | Bestaande kettingvideo blijft; 6-oorzaken niet op de modelpagina om drukte te voorkomen |
| Modelonderdelenpagina | `/kettingzagen/<model>/onderdelen/` | `/de/kettingzagen/<model>/ersatzteile/` | 6-oorzaken: `model_parts_start` (compact inline) | Follow-up behoudt model én variant; bestaande kettingvideo blijft |
| Onderdelenzoeker | `/onderdelen/` bij startcontext (bijv. `?q=kettingzaag+start+niet`, `bougie`) | — | 6-oorzaken: `parts_start_finder` (card) | Alleen bij startcontext; zaagkettingcontext toont alleen de kettingvideo; generieke zoekopdracht geen video |
| Storingswijzer / startprobleemkennisbank | `/storingen/?model=<model>` en `/storingen/` | `/de/stoerungen/?modell=<model>` | Contextuele CTA naar de diagnosegids (`data-start-diagnosis-cta`) met behoud van model | Geen CTA voor accu/niet-benzine; overzicht heeft generieke CTA |
| Mijn Machinegarage | `/stihl-paspoort/` | `/de/maschinenpass/`, `/de/meine-maschinen/` | Beide video's: `machinegarage_start` (compacte link-triggers) | 4 triggers totaal (serienummer + ketting + 2 start); blok verborgen bij alleen accu/elektro/niet-kettingzaag; picker toont alleen benzinekettingzagen; follow-up behoudt model/variant |

Alle pagina's laden geen iframe vóór interactie. Op de diagnosepagina's en Machinegarage blijft het aantal video's per pagina begrensd (maximaal 2 starttriggers naast bestaande context).

## 4. Commerciële vervolgacties

Vanuit iedere relevante controle kan de bezoeker onderdelen zoeken voor zijn specifieke machine en variant:

- Onderdeelgroepen: bougies, luchtfilters, brandstoffilters, brandstofslangen, carburateurs (en revisiesets), ontstekingsmodules, cilinders/zuigers en uitlaatdelen.
- Alleen aantoonbaar compatibele onderdelen via de bestaande `PartCatalogResolver`-fitment en bestaande affiliate-engine; servicekits en oliezuigkoppen worden uitgesloten; geen onderdelen voor accu/elektro of niet-kettingzagen.
- Directe ACTIVE-aanbiedingen lopen via de bestaande Two-Gate/marktcontroles en bestaande tags, koopknopvolgorde en marketplacevoorwaarden. NL toont uitsluitend `amazon.nl`/`ebay.nl` (Amazon-tag `srihldecoder2-21`); DE uitsluitend `amazon.de`/`ebay.de` (Amazon-tag `srihldecode00-21`); alle kooplinks houden `rel="sponsored nofollow noopener"`.
- Live meting op de diagnosegidsen (MS 261 C-M): NL 13 compatibele onderdeelrijen en koopblokken met NL-marktplaatsen; DE 13 rijen en koopblokken met DE-marktplaatsen.
- De onderdelenzoeklinks vanaf de diagnose bevatten het gekozen model, de variant en `machine_type=kettingzagen`; de modelonderdelenpagina neemt de variantnaam nu ook aan als `variant=MS+261+C-M` (naast de registry-key `c_m`) en behoudt die in de startvideo-follow-up.

## 5. Analytics en conversiemeting

- Bestaande video-events (`instruction_video_open`, `instruction_video_start`, `instruction_video_followup_click`, `part_search_after_video`) zijn hergebruikt en uitgebreid met de nieuwe video-ID's/keys.
- Nieuwe diagnose-events: `start_diagnosis_started`, `start_diagnosis_symptom_selected`, `start_diagnosis_cause_selected`, `start_diagnosis_machine_selected`, `start_diagnosis_part_search`.
- Contextvelden: `diagnosis_symptom`, `diagnosis_cause`, `diagnosis_part_group`, `after_diagnosis`, `variant`, `engine_technology`, `model_slug`; diagnose-sessie `stihl_start_diagnosis_v1` (30 minuten).
- Affiliateklikken (first-party `/api/affiliate/track` en GA4) krijgen diagnosecontext mee; Amazon/eBay en NL/DE blijven gescheiden via bestaande provider/marketplace/market-velden, en video-ID/placement blijven herkenbaar.
- Volledige serienummers en andere persoonsgegevens worden niet gelogd; de context-sanitizer verwijdert onder meer `serial_number`.
- Browsercontrole op de preview heeft echte events zien versturen en verwerken, inclusief `after_diagnosis: true`, `diagnosis_symptom`, `diagnosis_cause`, `diagnosis_part_group`, `variant`, `engine_technology`, video-ID en marktplaats. De productievalidatie is read-only uitgevoerd (geen testevents in productie).

## 6. SEO

- NL: bestaande canonical blijft schoon `https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/`; hreflang `nl-NL` en `de-DE`; TechArticle, FAQPage en 2 VideoObjects met geverifieerde `uploadDate`, `embedUrl` (YouTube-nocookie) en `inLanguage`; geen `duration`.
- DE: canonical `https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/`; hreflang `nl-NL` en `de-DE`; TechArticle, FAQPage en 2 VideoObjects met Duitse `about`-labels.
- Sitemap: `/sitemap-nl.xml` bevat de NL-gids en geen DE-URL's; `/de/sitemap.xml` bevat de DE-gids en DE-modelonderdelen; `/sitemap.xml` blijft de index met beide sitemaps.
- Robuustheid: ongeldige symptomen/query's worden geëscaped en genegeerd; accu-/niet-benzine modellen leveren geen onderdelen of aanbiedingen; geen nieuwe dunne of dubbele SEO-pagina's.

## 7. Testresultaten en browser-QA

- **Lokale gerichte tests (groen):** `npm run test:gate`; `tests/instruction_video_integration.test.js` (11/11); `tests/start_diagnosis_integration.test.js` (5/5, nieuw opgenomen in `tests/run_current_production_tests.js`); `phase107b_public_variant_parts`, `phase107c_public_coverage`, `de6_international_seo`, `phase49b_guide_content/links/safety/sources`, `phase49a_content_quality/user_trust/drive_context`, `de_international_parity`, `phase136_machinegarage`, `clarity_data_export`, `homepage_browser_module_graph`, `critical_api_contracts`, `phase683_guide_registry/tracking_integrity`, `wave8m_sitemap_seo_analytics`.
- **Lokale uitzondering:** `ci_sharding_and_seed_cache` faalde lokaal alleen op de bestaande seed-cache-hit-melding (niet door deze wijzigingen); de volledige CI-suite is groen.
- **CI:** PR #493 run `51652996024` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`); PR #494 run `51654993969` 10/10 groen.
- **Browser-QA (cloudbrowser):**
  - NL en DE desktop (1024×768) en mobiel (432×659): diagnoseflow, symptoomkeuze, controle-openen, model/variant-selectie, GET-submit, server-rendered onderdelen/aanbiedingen, geen horizontale overflow, geen iframes vóór interactie.
  - Video-façade/modal: juiste video-ID en follow-up; YouTube-nocookie-iframe met `autoplay=0` na toestemming; bij consent `denied` geen iframe en zichtbare melding; zonder eerdere keuze laadt de expliciete klik de player (bestaand consentmodel van de component).
  - Machinegarage: startblok verborgen bij alleen accu-dossier, zichtbaar bij benzine-dossier, accu niet in de startpicker en model/variant behouden in follow-up.
  - Onderdelenzoeker: startcontext toont de 6-oorzaken-kaart en behoudt model/variant; zaagkettingcontext toont alleen de kettingvideo.
  - Live productie (mobiel 432×659): NL- en DE-gids met 13 onderdeelrijen, NL- respectievelijk DE-marktplaatsen, 2 triggers, taalmelding DE, schone console en alle assets HTTP 200.

## 8. Release en productiebevestiging

1. **PR #493** (implementatie): head `b529dd00cb276868a4b1dcb0f4741c4e14368c0a`, CI 10/10 groen, squash `339999d3035bc97380f1cab46263cebb7273631d`; productie live waargenomen 2026-12-24T19:36:40Z (`/api/version` `deployed_at` 19:37:06Z, environment `production`, database connected/persistent, schema 4).
2. **Live controle vond één variantretentie-gat:** NL modelonderdelenpagina selecteerde `?variant=MS+261+C-M` niet en liet de variant uit de startvideo-follow-up weg. Dit is hersteld in **PR #494** (head `4f69d4c548db16856aa9d1ad3c2d818392fa7ee3`, CI 10/10 groen, squash `a130c0a64d382be23d236eff5576d5f306a389ac`), met regressietests en het read-only verificatiescript `scripts/start_diagnosis_production_verify.mjs`.
3. **Productie na #494:** live sinds 2026-12-24T19:49:36Z; `/api/version` commit `a130c0a64d382be23d236eff5576d5f306a389ac`, environment `production`, database connected/persistent, schema 4.
4. **Read-only productievalidatie:** **75/75 controles geslaagd, 0 mislukt** (`output/start-diagnosis/production_validation.json`). Gecontroleerd zijn: release-identiteit; NL/DE-diagnosegidsen (canonical, hreflang, robots, TechArticle/FAQPage, 2 VideoObjects, 4 symptomen, 6 controles, veiligheids- en modelteksten); diagnose met model/variant/symptoom (13 onderdeelrijen, NL- dan wel DE-only marktplaatsen, tags en `rel`); model- en modelonderdelenpagina's NL/DE met variantbehoud; onderdelenzoeker-startcontext en negatieve zoekcontexten; storingswijzer NL/DE; Machinegarage NL/DE; accu-uitsluiting en escape van ongeldige invoer; assets (CSS, JS, thumbnails, 1-jaar immutable cache voor geversioneerde CSS); sitemaps; CSP `frame-src https://www.youtube-nocookie.com`.
5. **Waargenomen live responstijden (enkele read-only meting, geen snelheidsclaim):** gidsen ~127–215 ms, diagnose met query ~85–115 ms, modelonderdelen ~282–372 ms, onderdelenzoeker-startcontext ~286 ms.

## 9. Open Punten / Aandachtspunten

- Videoduur blijft onbekend (`null`); VideoObject bevat daarom geen `duration`.
- De kennisbank op de werkstationomgeving was niet toegankelijk in deze cloudomgeving; de technische basis is gebaseerd op de bestaande projectdocumentatie en officiële STIHL-handleidingen zoals eerder onderzocht.
- De productievalidatie is read-only uitgevoerd; er zijn geen affiliatelinks geopend en geen testevents naar productieanalytics geschreven. De echte eventverwerking is lokaal/preview gevalideerd en de live JS-hooks zijn aanwezig.
