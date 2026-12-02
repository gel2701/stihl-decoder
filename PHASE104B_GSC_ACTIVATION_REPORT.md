# Phase 104B — GSC-integratie, contentoptimalisatie en affiliate-activatie

**Repository:** gel2701/stihl-decoder
**Uitvoering:** 2 december 2026
**Basis:** gemeten GSC-export `sc-domain:stihldecoder.nl`, 2 t/m 29 november 2026
**Uitgangspunt:** Phase 104 is gemerged (PR #208) en op productie gecontroleerd. Phase 104B bouwt daarop verder vanaf `main`.

Alle cijfers in dit rapport komen uit de aangeleverde export, de canonieke database (`data/stihl_database.db`) of een HTTP-meting. Waar iets niet meetbaar was, staat dat expliciet als `NOT_MEASURED` en is niets aangevuld.

---

## 1. PR #208 afgesloten en productie geverifieerd

| Controle | Resultaat |
| --- | --- |
| Head bij controle | `25b1d56` (gelijk aan opgegeven head) |
| Verplichte checks | quality-gate, trust-audit, browser-e2e, node-contract-tests: alle SUCCESS |
| Merge | uitgevoerd (merge commit `f31fb19`) |
| Productie `/database-monitor/` | HTTP 200, 18.469 bytes, bevat "507 modellen" en `Dataset`-schema |
| Productie modelpagina (`/kettingzagen/ms-210/`) | HTTP 200, bevat `data-knowledge-answer` (kennisblok) |
| Productie `/sitemap.xml` | HTTP 200, 1.865 URL's, bevat de monitor-URL |
| Productie `/llms.txt` | HTTP 200, 5.417 bytes |
| Autoriteitspagina's | `/methodologie/`, `/bronnen/`, `/auteur/`, `/onafhankelijkheid/`: alle 200 |
| Beveiligingsheaders | CSP-report-only, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy, HSTS: alle aanwezig |
| Affiliate op productie | bestaande ACTIVE-set ongewijzigd (zie §6) |

De eerste productiecontrole direct na de merge gaf nog 404 op `/database-monitor/`; de deploy is daarna afgerond en bij hercontrole bevestigd. De uitgestelde GEO-productienameting is uitgevoerd (zie §9).

**Mobiele controle:** de browser-E2E-suite draait de kritieke flows op viewports 390×640, 390×740 en 390×844 (`tests/e2e/critical-homepage.spec.js`) en is op deze head groen. Er is in deze omgeving geen Chromium beschikbaar, dus de suite is niet lokaal herhaald; de modelpagina's zelf zitten niet in de E2E-specs.

---

## 2. Volledige GSC-import

Bronbestand: `data/gsc/gsc_export_2026-11-02_2026-11-29.json` (ongewijzigd overgenomen, 318 rijen `[query, clicks, impressions, position]`).

| Validatie | Gemeten | Verwacht | Status |
| --- | --- | --- | --- |
| Unieke zoekopdrachten | 318 | 318 | ✅ |
| Vertoningen (zichtbare zoekopdrachten) | 1.090 | 1.090 | ✅ |
| Klikken (zichtbare zoekopdrachten) | 14 | 14 | ✅ |
| CTR zichtbaar | 1,28% | — | gemeten |
| Gemiddelde positie zichtbaar (gewogen naar vertoningen) | 10,57 | — | gemeten |
| Property-vertoningen | 4.002 | 4.002 | ✅ |
| Property-klikken | 143 | 143 | ✅ |
| Property-CTR / positie | 3,57% / 7,82 | — | gemeten |

Het verschil tussen 4.002 en 1.090 vertoningen is het deel dat Google niet per zoekopdracht prijsgeeft. Beide waarden staan apart in de baseline (`measurement`) en worden nooit bij elkaar opgeteld of tegen elkaar uitgespeeld.

De beperkte baseline van 70 zoekwoorden is vervangen door `data/gsc/phase104_keyword_baseline.json` (schema 2.0.0): alle 318 zoekvragen met hun gemeten vertoningen, klikken, CTR en positie, plus `model_family`, `canonical_model`, `model_variant`, `target`, `target_source`, `part_number` en `variant_without_own_page`.

Importeur: `scripts/phase104b_import_gsc.mjs` (herhaalbaar, valideert de sommen en schrijft `reports/phase104b_gsc_analysis.json`).

---

## 3. Classificatie van alle 318 zoekopdrachten

### 3.1 Zoekintentie

| Intentie | Aantal |
| --- | --- |
| Modelidentificatie | 194 |
| Onderdelencatalogus | 41 |
| Onderdeelnummer opzoeken | 23 |
| Technische specificaties | 13 |
| Onbekend (blijft UNKNOWN) | 13 |
| Onderdelentekening | 11 |
| Categorieoverzicht | 9 |
| Serienummer | 7 |
| Productiejaar | 4 |
| Reparatie | 2 |
| Databasedekking | 1 |
| **Totaal** | **318** |

### 3.2 Commerciële relevantie (nieuw criterium)

| Relevantie | Aantal | Betekenis |
| --- | --- | --- |
| HIGH | 75 | onderdelen zoeken, onderdeelnummer opzoeken, onderdelentekening |
| MEDIUM | 213 | modelidentificatie met bestaande pagina, specificaties, reparatie, onderhoud, categorie |
| LOW | 30 | serienummer, productiejaar, onbekende termen |

### 3.3 Koppeling aan bestaande pagina's

| Kengetal | Waarde |
| --- | --- |
| Zoekvragen met bestaand doel | **295** |
| Zoekvragen zonder bestaand doel (expliciet `NEEDS_TARGET`) | **23** |
| Unieke doelpagina's | **94** |
| Gemeten modellen | **69** |
| Gemeten families | **59** (60 familieregels in de baseline) |
| Vragen over een uitvoering zonder eigen pagina → bestaande familiepagina | **28** |
| Concrete onderdeelnummer-vragen | **18** |

Zonder doel blijven onder meer vier onderdeelnummers waarvoor geen onderdeelpagina bestaat (`0000 890 1701`, `1120 640 3001`, `1140 007 1012`, `4144 120 0603`), plus termen als `stihl 452`, `stihl 600`, `stihl bg58`, `stihl o21`, `graag`, `ja`, `weet je het zeker`. Die zijn niet geforceerd op een verkeerde pagina gezet.

### 3.4 Kansen uit de export

| Kans | Aantal (max. 25 gerapporteerd) | Voorbeelden |
| --- | --- | --- |
| Veel vertoningen, lage CTR (≥10 vertoningen, CTR ≤2%) | 21 | `stihl ms 210` (69 vertoningen), `stihl 440 ms` (45), `stihl ms210` (28) |
| Positie 11–20 | 25 | `stihl br 600` (13,7), `stihl ms 261` (17,4), `stihl onderdelen` (17,2) |
| Commerciële vragen (HIGH) | 75 | onderdelen- en onderdeelnummervragen |
| Zonder landingspagina | 23 | zie §3.3 |

### 3.5 Cannibalization

`cannibalization_detected: false`. De analyse is gebaseerd op `canonical_model` + zoekintentie en op `TARGET_URL_ANALYSIS`; `query_page_data_available: false`, omdat de export geen query/page-combinaties bevat. Een gewenste bestemmingspagina is dus nergens als bewijs van daadwerkelijke cannibalization gebruikt.

---

## 4. Familie-intelligentie

- Iedere zoekvraag heeft nu `model_family`, `canonical_model` en `model_variant`.
- Familiecijfers zijn aggregaten: CTR = som klikken / som vertoningen, gemiddelde positie gewogen naar vertoningen. Beide zijn in de tests tegen de ruwe rijen nagerekend.
- **MS 201 is niet langer `NO_MEASURED_QUERY`:** 22 gemeten zoekvragen, 58 vertoningen, positie 10,2, met één bestaande familiepagina (`/kettingzagen/ms-201-t/`, MS 201 TC-M) en transparant variantlabel.
- **MS 200 en MS 200 T** blijven twee machines met twee pagina's; **MS 201 T** en **MS 201 TC** blijven afzonderlijke varianten. Familiecijfers worden nergens als compatibiliteitsbewijs gebruikt.
- Signalen en CTA's op een modelpagina komen alleen van vragen die aan díe pagina of dat model zijn toegewezen: `stihl ms200t onderdelen` verschijnt niet op de MS 200-pagina, maar op die van MS 200 T. De familie blijft beschikbaar als meetaggregaat, niet als paginabewijs.
- 28 vragen over een uitvoering zonder eigen pagina wijzen naar de familiepagina van die uitvoering, nooit naar een andere machine. Onderdelen zonder eigen onderdelenpagina gaan naar `/onderdelen/?q=<model>` van dezelfde familie.
- Kale cijferreeksen (`stihl 261`) worden alleen toegewezen bij een unieke MS-familie; `stihl 452` en `stihl 600` blijven ongemapt in plaats van geraden.

### Dekking van de twintig prioriteitsmodellen

| Model | Zoekvragen | Vertoningen | Klikken | CTR | Gem. positie | Pagina |
| --- | --- | --- | --- | --- | --- | --- |
| BG 86 (P1) | 12 | 58 | 1 | 1,7% | 6,2 | `/bladblazers/bg-86/` |
| MS 201 (P1) | 22 | 58 | 0 | 0,0% | 10,2 | `/kettingzagen/ms-201-t/` |
| MS 200 (P1) | 16 | 75 | 1 | 1,3% | 8,0 | `/kettingzagen/ms-200/` |
| BR 600 (P1) | 14 | 89 | 0 | 0,0% | 14,4 | `/bladblazers/br-600/` |
| MS 210 (P1) | 13 | 126 | 1 | 0,8% | 8,0 | `/kettingzagen/ms-210/` |
| MS 440 (P1) | 10 | 111 | 0 | 0,0% | 9,3 | `/kettingzagen/ms-440/` |
| MS 261 (P1) | 19 | 62 | 0 | 0,0% | 14,8 | `/kettingzagen/ms-261/` |
| BR 500 (P2) | 4 | 31 | 0 | 0,0% | 9,2 | `/bladblazers/br-500/` |
| MS 880 (P2) | 10 | 35 | 0 | 0,0% | 7,5 | `/kettingzagen/ms-880/` |
| MS 362 (P2) | 8 | 47 | 0 | 0,0% | 11,8 | `/kettingzagen/ms-362/` |
| MS 170 (P2) | 10 | 22 | 0 | 0,0% | 13,3 | `/kettingzagen/ms-170/` |
| MS 461 (P2) | 4 | 27 | 0 | 0,0% | 10,5 | `/kettingzagen/ms-461/` |
| FS 80 (P2) | 7 | 18 | 0 | 0,0% | 10,0 | `/bosmaaiers/fs-80/` |
| BR 800 (P2) | 5 | 11 | 0 | 0,0% | 7,4 | `/bladblazers/br-800/` |
| FS 100 (P3) | 4 | 11 | 0 | 0,0% | 6,5 | `/bosmaaiers/fs-100/` |
| MS 390 (P3) | 3 | 12 | 0 | 0,0% | 8,5 | `/kettingzagen/ms-390/` |
| MS 250 (P3) | 5 | 9 | 1 | 11,1% | 9,7 | `/kettingzagen/ms-250/` |
| FS 90 (P3) | 5 | 9 | 0 | 0,0% | 15,2 | `/bosmaaiers/fs-90/` |
| MS 181 (P3) | 6 | 9 | 0 | 0,0% | 10,3 | `/kettingzagen/ms-181/` |
| MS 361 (P3) | 2 | 6 | 0 | 0,0% | 8,7 | `/kettingzagen/ms-361/` |

**20/20 prioriteitsmodellen hebben een bestaande pagina én een gemeten familie** (voorheen 19/20 meetbaar; MS 201 ontbrak).

---

## 5. SEO-optimalisatie van de bestaande pagina's

Nieuw: `src/seo/ModelSeoProfile.js`. `ModelPageTemplate` gebruikt dat profiel voor `<title>`, metabeschrijving, H1, intro, variantensectie en FAQ. Alle **507** modelpagina's krijgen daarmee een uniek profiel; de 20 prioriteitsmodellen krijgen daarnaast de gemeten zoekvraag in het zoekvraagblok.

Wat per model concreet verandert:

| Onderdeel | Voor | Na |
| --- | --- | --- |
| `<title>` | generieke modeltitel | `STIHL <model>: Onderdelen & Specificaties \| STIHLDecoder` (max. 70 tekens, uniek per model) |
| Metabeschrijving | wisselende/afgekapte tekst | 145–160 tekens met modelnaam, aantal canonieke onderdelen, secties, bevestigde specs en serienummerverwijzing; nooit midden in een woord afgekapt |
| H1 | modelnaam | `STIHL <model>: Onderdelen, Specificaties, Serienummer` (of `Modelinfo, Specificaties, Serienummer` zonder onderdelenpagina) |
| Intro | korte standaardtekst | data-gedreven intro met onderdelen, secties en bronstatus; ontbrekende fabrieksgegevens expliciet als niet gedocumenteerd |
| Varianten | geen | sectie met uitsluitend bestaande pagina's van dezelfde familie |
| FAQ | geen | 2–4 vragen (`parts`, `specs`, `intent`, `variants`) met `data-model-faq`-markers |
| Zoekvraagblok | alleen bij meting, zonder cijfers | gemeten vertoningen, klikken, CTR en positie per zoekvraag, meetperiode, familie-noot en CTA naar de werkelijke bestemming |

Per prioriteitsmodel (gemeten titellengte / metatitel-beschrijvingslengte / FAQ-onderdelen / variantlink):

| Model | Nieuw `<title>` | Titel-lengte | Meta-lengte | FAQ-onderdelen | Variantlink |
| --- | --- | --- | --- | --- | --- |
| BG 86 (P1) | `STIHL BG 86: Onderdelen & Specificaties \| STIHLDecoder` | 54 | 148 | parts/specs/intent | — |
| MS 201 TC-M (P1) | `STIHL MS 201 TC-M: Modelinfo & Specificaties \| STIHLDecoder` | 59 | 159 | parts/specs/intent | — |
| MS 200 / 020 T (P1) | `STIHL MS 200 / 020 T: Onderdelen & Specificaties \| STIHLDecoder` | 63 | 156 | parts/specs/variants/intent | MS 200 T |
| BR 600 (P1) | `STIHL BR 600: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 149 | parts/specs/intent | — |
| MS 210 (P1) | `STIHL MS 210: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| MS 440 (P1) | `STIHL MS 440: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| MS 261 (P1) | `STIHL MS 261: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 149 | parts/specs/variants/intent | MS 261 C-M |
| BR 500 (P2) | `STIHL BR 500: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| MS 880 (P2) | `STIHL MS 880: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| MS 362 (P2) | `STIHL MS 362: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/variants/intent | MS 362 C-M |
| MS 170 (P2) | `STIHL MS 170: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| MS 461 (P2) | `STIHL MS 461: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| FS 80 (P2) | `STIHL FS 80: Onderdelen & Specificaties \| STIHLDecoder` | 54 | 146 | parts/specs/intent | — |
| BR 800 (P2) | `STIHL BR 800: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 146 | parts/specs/intent | — |
| FS 100 (P3) | `STIHL FS 100: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/variants/intent | FS 100 RX |
| MS 390 (P3) | `STIHL MS 390: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| MS 250 (P3) | `STIHL MS 250: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| FS 90 (P3) | `STIHL FS 90: Onderdelen & Specificaties \| STIHLDecoder` | 54 | 146 | parts/specs/intent | — |
| MS 181 (P3) | `STIHL MS 181: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |
| MS 361 (P3) | `STIHL MS 361: Onderdelen & Specificaties \| STIHLDecoder` | 55 | 148 | parts/specs/intent | — |

Elke metabeschrijving noemt het model, zodat geen twee pagina's dezelfde beschrijving delen: over alle 507 modelpagina's zijn 507 unieke beschrijvingen gemeten (0 duplicaten, lengte 145–159 tekens), en de topical-authoritycontrole over 1.868 sitemap-URL's meldt 0 dubbele titels en 0 dubbele beschrijvingen.

Randvoorwaarden die zijn gerespecteerd: geen meta-keywords, geen keyword-stuffing, geen doorway-pagina's, geen onbewezen technische claims, geen verplichte tekstlengtes (de lengtes zijn een gemeten uitkomst, geen doel op zich). `STIHL serienummer controleren` is onaangetast: nog steeds naar `/`, 5 klikken, positie 2,55.

### Onderdeelpagina's

Er zijn **geen bestaande onderdeelpagina's herschreven**; dat was ook niet nodig. Wel zijn 18 concrete onderdeelnummer-vragen nu expliciet aan de bestaande pagina `/onderdeelnummer/<nummer>/` gekoppeld. Vier onderdeelnummers hebben geen bestaande pagina en blijven `NEEDS_TARGET` in plaats van een nieuwe doorway-pagina te krijgen.

---

## 6. Affiliate-activatie

Uitgevoerd: `scripts/phase104b_affiliate_coverage.mjs` → `reports/phase104b_affiliate_activation.json`.

**Nieuwe ACTIVE-aanbiedingen: 0** (Amazon.nl 0, Amazon.de 0, eBay.nl 0, eBay.de 0); **nieuwe unieke onderdelen met directe koopmogelijkheid: 0**.

| Oorzaak | Vaststelling |
| --- | --- |
| eBay-API | directe verzoeken antwoorden 403 |
| Amazon-API/productdata | geen antwoord binnen 20 s, geen credentialed toegang |
| Gevolg | geen nieuwe ASIN-identiteit of Two-Gate-bewijs → niets geactiveerd |

De bestaande ACTIVE-set is volledig behouden en niet aangepast (Two-Gate, kill-switches, caps en marketplacevoorwaarden ongewijzigd). Tijdens deze fase is op `main` Phase 101 gemerged (+37 ACTIVE, van 3.170 naar 3.207); die toename komt niet uit Phase 104B en is hieronder meegeteld omdat de branch met `main` is samengevoegd:

| Marketplace | Actief | Unieke onderdelen |
| --- | --- | --- |
| Amazon.nl | 1.484 | — |
| Amazon.de | 1.723 | — |
| eBay.nl | 5.619 | — |
| eBay.de | 2.275 | — |
| **Totaal** | **11.101 aanbiedingen** | **3.353 unieke onderdelen met ≥1 koopoptie** |

Amazon: 3.263 geverifieerde records, waarvan 3.207 actief (34 suspended, 19 research, 3 geverifieerd-maar-niet-actief). Die 3 laatsten blijven in de werkvoorraad (`NEEDS_EVIDENCE`); niets is op `REJECTED` gezet zonder tegenstrijdig bewijs.

Batchdekking van de zeven gevraagde modellen (totaal onderdelen / koopbaar):

| Model | Onderdelen | Met koopoptie |
| --- | --- | --- |
| BG 86 | 169 | 131 |
| BR 600 | 239 | 144 |
| MS 201-familie | 303 | 78 |
| MS 170 | 248 | 200 |
| MS 261-familie | 358 | 165 |
| BR 800 | 182 | 78 |
| FS 90 | 412 | 275 |

Automatisch aangevulde bewijsrecords: **0**. Zonder marketplace-bron is aanvullen niet mogelijk; er is niets verzonnen.

---

## 7. Database Monitor

`/database-monitor/` toont nu apart (alles uit de database, geen schattingen):

| Metric | Waarde |
| --- | --- |
| Geverifieerde Amazon-records (VERIFIED) | 3.263 |
| Daadwerkelijk actieve Amazon-aanbiedingen (ACTIVE) | 3.207 |
| Amazon.nl / Amazon.de | 1.484 / 1.723 |
| Actieve eBay-aanbiedingen | 7.894 |
| eBay.nl / eBay.de | 5.619 / 2.275 |
| Unieke onderdelen met ≥1 directe koopoptie | 3.353 |
| Dekking per marketplace | 4 regels (aanbiedingen + unieke onderdelen) |
| Geverifieerde model-onderdeelkoppelingen (officiële STIHL-bron) | 6.340 |
| Totale model-onderdeelkoppelingen | 181.394 |
| GSC-prioriteitsmodellen met pagina | 20/20 |
| Ontbrekende bronnen | 0 (`unavailable: []`) |

VERIFIED en ACTIVE staan als aparte regels met eigen labels, zodat 3.263 nooit als "actieve aanbiedingen" wordt gelezen. "Actief" wordt bepaald door dezelfde runtime-poort als de site (kill-switch, Two-Gate, marketplacecaps, NL-verzending voor DE, eventuele whitelist): met `AMAZON_DIRECT_ASIN_ENABLED=false` meldt de monitor 0 actieve Amazon-aanbiedingen in plaats van de opgeslagen 3.207 (getest). De officiële koppelingen zijn een deelverzameling van het totaal en worden niet dubbel geteld (in de tests gecontroleerd).

---

## 8. Wekelijkse GSC-verwerking

- `scripts/phase104b_gsc_weekly.mjs` leest de nieuwste export, vergelijkt met de vorige snapshot, schrijft `data/gsc/weekly/snapshot_<periode-eind>.json` en `reports/phase104b_gsc_weekly.json`.
- Het script controleert eerst of de baseline bij de gekozen export hoort (periode, aantal vragen, vertoningen, klikken). Wijkt die af, dan wordt de baseline uit precies die export opnieuw opgebouwd; een oud totaal onder een nieuwe periode kan daardoor niet meer worden gerapporteerd. Getest met een synthetische export van 1 zoekvraag en 2 vertoningen: het rapport meldde daarna 1 vraag, 2 vertoningen en 1 klik.
- Eerste snapshot: `snapshot_2026-11-29.json`. Delta's: `NOT_MEASURED` (er is nog geen tweede export, dus nieuwe/stijgende/dalende zoekwoorden zijn niet vast te stellen).
- Live GSC-koppeling: **niet beschikbaar**. Het script controleert `GSC_CLIENT_EMAIL`, `GSC_PRIVATE_KEY` en `GOOGLE_APPLICATION_CREDENTIALS`; geen daarvan is aanwezig. Er wordt geen automatische synchronisatie geclaimd.
- `.github/workflows/gsc-weekly.yml` verwerkt elke maandag 05:00 UTC de nieuwste export, faalt expliciet zonder exportbestand en bewaart rapport + snapshot 90 dagen als artifact. Nieuwe data komt binnen via een exportbestand in de repository; dat is de enige betrouwbare route zonder credentials.

Rapportage per run: nieuwe zoekwoorden, prioriteitsmodellen, stijgers/dalers, CTR-kansen, positie 11–20, commerciële intenties en ontbrekende koopmogelijkheden (`missing_buy_options: NOT_MEASURED`).

---

## 9. GEO-productiemeting

Rubric: 10 checks van elk 10 punten, elk op basis van een echte HTTP-opvraag (`scripts/phase104b_geo_production_measure.mjs`). Rapporten: `reports/phase104b_geo_production.json` (productie) en `reports/phase104b_geo_local.json` (lokaal).

| Meting | Moment | Score |
| --- | --- | --- |
| Productie, na deploy van #208 (vóór 104B) | 2 december 2026 | **80/100** |
| Lokaal, met de 104B-wijzigingen | 2 december 2026 | **100/100** |
| Productie, na deploy van 104B | nog niet gedeployed | `NOT_MEASURED` |

Wat in de voormeting ontbrak en in 104B is toegevoegd: het gemeten zoekvraagblok per modelpagina en de zichtbare FAQ per modelpagina (elk 10 punten). De acht andere checks (llms.txt, Organization/WebSite-schema, kennisblok, categorie-antwoord, Dataset-schema, sitemap, beveiligingsheaders, autoriteitspagina's) waren al groen.

De eerdere documentaudit uit `GEO-AUDIT-REPORT.md` (37/100) gebruikt een andere rubric en is daarom niet één-op-één vergelijkbaar; die waarde staat alleen als historische notitie in het rapport.

---

## 10. Validatie

| Check | Resultaat |
| --- | --- |
| `scripts/check_affiliate_consistency.mjs` (Stage A) | exit 0 — alle manifests, GTIN's en aanbiedingen consistent |
| `tests/affiliate_quality_gate.test.js` (Stage B) | exit 0 — 0 fail |
| Trust audit (`scripts/audit_public_trust_claims.mjs`) | exit 0 — 0 link-leaks, alle routes/claims clean |
| `tests/phase104_geo_knowledge.test.js` | 66 assertions geslaagd | `tests/phase104b_gsc_activation.test.js` (nieuw) | 149 assertions geslaagd |
| Volledige suite (`tests/run_current_production_tests.js`) | ✅ 153/153 suites geslaagd, 0 mislukt |
| Browser E2E (incl. mobiele viewports) | alleen in CI; lokaal geen Chromium beschikbaar |
| `tests/production_validation.test.js` (topical authority) | ✅ GO — 1.868 sitemap-URL's, 0 dubbele titels, 0 dubbele metabeschrijvingen, 0 canonieke fouten, 0 noindex-fouten, 0 orphans |
| Structured data / sitemap / SSR | gedekt door de suite en de productiemeting |
| Keywordmapping- en affiliate-regressies | gedekt door de suite |

Toegevoegd aan de suite: `tests/phase104b_gsc_activation.test.js` (GSC-totalen, classificatie, families, doelen, SEO-profielen, monitorcijfers).

---

## 11. Resterende blockers

1. **Geen live Search Console-API.** Wekelijkse verwerking draait op exportbestanden; zonder export blijven delta's `NOT_MEASURED`.
2. **Geen marketplace-API's.** eBay 403, Amazon time-out: geen nieuwe activaties en geen automatisch aangevuld bewijs. De ACTIVE-set blijft zoals hij is.
3. **Geen Chromium in deze omgeving.** Browser E2E en de mobiele controle zijn alleen in CI uitgevoerd, niet lokaal herhaald.
4. **GEO-productiescore na 104B** is pas meetbaar na deploy van deze PR.
5. **Vier onderdeelnummers uit de export** hebben geen bestaande onderdeelpagina en blijven `NEEDS_TARGET`.
6. **23 zoekvragen zonder bestaand doel** (waaronder onduidelijke termen) zijn bewust niet geforceerd.

---

## 12. Bestanden

Nieuw:
- `src/seo/ModelSeoProfile.js`
- `scripts/phase104b_import_gsc.mjs`, `scripts/phase104b_gsc_weekly.mjs`, `scripts/phase104b_affiliate_coverage.mjs`, `scripts/phase104b_geo_production_measure.mjs`
- `data/gsc/gsc_export_2026-11-02_2026-11-29.json`, `data/gsc/phase104_keyword_baseline.json`, `data/gsc/weekly/snapshot_2026-11-29.json`
- `reports/phase104b_gsc_analysis.json`, `reports/phase104b_gsc_weekly.json`, `reports/phase104b_affiliate_activation.json`, `reports/phase104b_geo_production.json`, `reports/phase104b_geo_local.json`
- `tests/phase104b_gsc_activation.test.js`
- `.github/workflows/gsc-weekly.yml`

Gewijzigd:
- `src/seo/KeywordIntelligence.js` (familie-aggregatie, echte metrieken, commerciële relevantie, kansen, digest)
- `src/components/ModelPageTemplate.js`, `src/components/ModelSearchIntentBlock.js`, `src/components/DatabaseMonitorTemplate.js`
- `src/databaseMonitor.js` (VERIFIED vs ACTIVE, marketplace-dekking, prioriteitsdekking)
- `tests/phase104_geo_knowledge.test.js`, `tests/run_current_production_tests.js`
