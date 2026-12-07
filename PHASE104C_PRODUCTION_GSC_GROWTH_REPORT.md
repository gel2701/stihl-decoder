# Phase 104C — Productierelease, automatische GSC-intelligentie en affiliate-groei

Datum: 2 december 2026
Repository: `gel2701/stihl-decoder`
Productie: https://www.stihldecoder.nl
Rapportstatus: alle hieronder genoemde cijfers zijn in deze fase gemeten. Wat niet gemeten kon worden, staat expliciet als `NOT_MEASURED` of `BLOCKED`.

---

## 1. Release van PR #210

| Onderdeel | Waarde |
| --- | --- |
| PR | #210 — Phase 104B: volledige GSC-import, modelprofielen en affiliate-activatie |
| Head vóór merge | `ca4c27c4091b5083b5a62f2bb3a1408cee07ffc7` |
| CI-run | 46858554560 — quality-gate, trust-audit, browser-e2e en node-contract-tests alle vier `success` |
| Mergeable bij controle | `true`, status `clean` |
| Merge commit | `241f9896b790352e4e7b5b1dcb60e4655ef7cf2b` |
| Gemerged | 2 december 2026 |

De vereisten zijn vóór het mergen opnieuw opgehaald bij GitHub: de head-SHA was ongewijzigd `ca4c27c`, de PR was mergeable zonder conflicten en alle vier verplichte checks waren geslaagd. Er is niet op een eerdere, verouderde controle vertrouwd.

## 2. Productiedeploy en -controle

De Render-API gaf in deze omgeving `Unauthorized`, dus de deploy is geverifieerd via de productie-endpoint `/api/version` en via de daadwerkelijke HTML van productie:

```
commit:    241f9896b790352e4e7b5b1dcb60e4655ef7cf2b
branch:    main
environment: production
deployed_at: 2026-12-02T20:59:52.145Z
database:  connected true, persistent true, schema_version 3
```

Dat is dezelfde SHA als de merge commit: productie draait de release.

| Controle | Uitkomst (gemeten op productie) |
| --- | --- |
| Nieuwe SEO-profielen | `/kettingzagen/ms-210/` titel `STIHL MS 210: Onderdelen & Specificaties \| STIHLDecoder`, H1 `STIHL MS 210: Onderdelen, Specificaties, Serienummer`, metabeschrijving met `237 canonieke onderdelen … in 8 secties`. Nieuw profiel is actief. |
| Autoriteitspagina's | `/methodologie/`, `/bronnen/`, `/auteur/`, `/onafhankelijkheid/` → alle 200 |
| Kennisblokken | modelpagina bevat `data-knowledge-answer="phase104"` |
| Gemeten zoekvraagblok | modelpagina bevat `data-search-intent` en de markering `phase104b`; H2 `Gemeten zoekvraag voor de STIHL MS 210` |
| Zichtbare FAQ | `Veelgestelde Vragen over STIHL MS 210` op de modelpagina |
| Database Monitor | `/database-monitor/` 200 (18.469 bytes), `507 modellen`, 3.263 geverifieerde Amazon-records, `Dataset`-schema aanwezig |
| Structured data | modelpagina: `ProductModel` (2×), `FAQPage`, `Question`, `Answer`, `TechArticle`, `BreadcrumbList` + 3 `ListItem`, `Organization` (2×), `WebSite`, `Brand`, 7 `PropertyValue` |
| Sitemap | 200, **1.868** `<loc>`-URL's |
| llms.txt | 200, 5.417 bytes |
| Security-headers | 6 aanwezig: `strict-transport-security`, `x-content-type-options`, `x-frame-options`, `referrer-policy`, `permissions-policy`, `content-security-policy-report-only` |
| Mobiele weergave | `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">` en 17 responsieve `sm:`/`md:`/`lg:`-klassen op de modelpagina (statische controle, geen visuele viewport-test in deze omgeving) |
| Serienummerdecoder | homepage 200 (218.421 bytes) met de decoder en de werkende kopieeractie |
| Amazon-kooplinks | `/kettingzagen/ms-210/onderdelen/` 200 (1,28 MB) met **331** Amazon-links, o.a. `https://amazon.nl/dp/B001RM8J76?tag=srihldecoder2-21` en `https://amazon.de/dp/B007TK18ZU?tag=srihldecode00-21` |
| eBay-kooplinks | zelfde pagina: **256** eBay-links |
| Affiliate-tags | correct per marketplace: NL `srihldecoder2-21`, DE `srihldecode00-21`; op `/onderdeelnummer/41441200603/` 2× NL en 2× DE, geen verwisseling |

De modelpagina `/kettingzagen/ms-210/` zelf bevat geen directe kooplinks; die staan op de onderdelensectie van het model (`/onderdelen/`) en op de onderdeelnummerpagina's. Dat is bestaand ontwerp en is hier als feit vastgelegd, niet als tekortkoming.

## 3. GEO-nameting — twee rubrieken, apart gerapporteerd

De twee rubrieken meten verschillende dingen en zijn niet uitwisselbaar.

### 3.1 Oorspronkelijke GEO-rubriek (6 categorieën, extern)

| Categorie | Gewicht | Score in de nulmeting (`GEO-AUDIT-REPORT.md`, 2 december 2026) |
| --- | --- | --- |
| Citeerbaarheid | 25% | 43 |
| Structurele leesbaarheid | 20% | 15 |
| Multi-modale dekking | 20% | 36 |
| Autoriteit/merksignalen | 15% | 62 |
| Technische toegankelijkheid | 10% | 40 |
| Actualiteit van inhoud | 10% | 32 |
| **Totaal** | | **37,45 → 37/100 (Critical)** |

Nameting met dezelfde rubriek: **NOT_MEASURED**. De scorer van die rubriek (`citability_scorer.py`) zit niet in deze repository of omgeving, en zonder die scorer zou een eigen herberekening een andere meetmethode zijn. Ik presenteer daarom geen "nieuwe" score voor deze rubriek en vergelijk hem niet met de technische rubriek hieronder. Wat wél is gebeurd: de structuursignalen die Phase 103/104 hebben toegevoegd (kennisblok, FAQ, autoriteitspagina's) zijn in §2 afzonderlijk op productie gecontroleerd.

### 3.2 Technische 10-puntenrubriek (projecteigen script)

Zelfde script, zelfde 10 checks, zelfde methode — alleen ander moment:

| Meting | Moment | Score |
| --- | --- | --- |
| Productie, na deploy van #208 (vóór 104B) | 2 december 2026 | 80/100 |
| Lokaal met de 104B-wijzigingen | 2 december 2026 | 100/100 |
| **Productie, na deploy van #210** | **2 december 2026, 21:00 UTC** | **100/100 (10/10 checks)** |

De tien checks: llms.txt, Organization/WebSite-schema op de homepage, answer-first kennisblok, gemeten zoekvraagblok, zichtbare FAQ, antwoordblok op de categoriepagina, `Dataset`-schema op de monitor, sitemap met monitor-URL en 1.000+ URL's, zes beveiligingsheaders, vier autoriteitspagina's. Rapport: `reports/phase104b_geo_production.json`.

## 4. Automatische GSC-inname

### 4.1 Wat er is gebouwd

`scripts/phase104c_gsc_sync.mjs` haalt via de officiële Search Console API (`searchAnalytics.query`, scope `https://www.googleapis.com/auth/webmasters.readonly`) uitsluitend lezend data op voor `sc-domain:stihldecoder.nl`:

- laatste 7 definitieve dagen en laatste 28 definitieve dagen;
- de vergelijkbare perioden daarvoor (7 en 28 dagen verschoven);
- per venster zowel naar zoekwoord (`query`) als naar landingspagina (`page`);
- velden: vertoningen, klikken, CTR en gemiddelde positie, plus property-totalen;
- paginering tot 25.000 rijen per aanroep, `dataState: 'final'`, `type: 'web'`;
- herhaling met back-off bij 429/5xx, directe fout bij 401/403.

Uitvoer:

- gedateerde snapshot `data/gsc/api_snapshot_<einddatum>.json` (vensters, tellingen, totalen, versheid, queries en pagina's);
- exportbestand `data/gsc/gsc_export_<start>_<eind>.json` in het bestaande formaat, zodat `phase104b_import_gsc.mjs` en `phase104b_gsc_weekly.mjs` ongewijzigd doorwerken (geen tweede infrastructuur);
- statusrapport `reports/phase104c_gsc_sync.json`.

Statuswaarden en exitcodes: `SYNCED` (0), `STALE_DATA` (3 — geen nieuwe, definitieve periode of al een export voor die periode), `BLOCKED_NO_CREDENTIALS` (2), `ERROR` (1). Een bestaand exportbestand voor dezelfde periode wordt niet overschreven, zodat oude metingen niet stilzwijgend verdwijnen.

Autorisatie, in deze voorkeursorde: `GSC_SERVICE_ACCOUNT_JSON`, of `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`, of `GSC_CLIENT_ID` + `GSC_CLIENT_SECRET` + `GSC_REFRESH_TOKEN`. Optioneel `GSC_PROPERTY` en `GSC_FINALIZE_LAG_DAYS` (standaard 3). Credentials worden nooit gelogd of in een rapport geschreven; het rapport noemt alleen de modus en de benodigde variabelenamen.

De wekelijkse workflow `.github/workflows/gsc-weekly.yml` draait nu eerst de sync (met de secrets uit de repository), rapporteert de syncstatus, en verwerkt daarna de nieuwste export tot het weekrapport. Zonder autorisatie faalt de job niet stil: de sync schrijft `BLOCKED_NO_CREDENTIALS`, de job meldt dat expliciet en verwerkt de laatst beschikbare export. Snapshots, syncrapport en weekrapport gaan 90 dagen mee als artifact.

### 4.2 Status in deze omgeving

| Vraag | Antwoord |
| --- | --- |
| Is er automatisch gesynchroniseerd? | **Nee.** Status `BLOCKED_NO_CREDENTIALS`; er is niets opgehaald en er wordt geen synchronisatie geclaimd. |
| Welke autorisatie ontbreekt precies? | Een van: `GSC_SERVICE_ACCOUNT_JSON`; of `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`; of `GSC_CLIENT_ID` + `GSC_CLIENT_SECRET` + `GSC_REFRESH_TOKEN`. Het service-account of de OAuth-client moet leesrecht hebben op `sc-domain:stihldecoder.nl`. |
| Laatste succesvolle GSC-import | 2 december 2026, uit de export over 2–29 november 2026 (318 zoekvragen). |
| Datum laatste GSC-data | 29 november 2026 (laatste definitieve dag van die export). |
| Verouderingsdetectie | Actief: dezelfde periode levert `STALE_DATA` met reden `NO_NEWER_PERIOD_AVAILABLE`; een te oude nieuwste periode geeft `NEWEST_PERIOD_TOO_OLD`. |

De pijplijn is dus volledig werkend opgeleverd; alleen de autorisatie ontbreekt nog. Zodra één van de drie variabelensets als GitHub-secret of Render-environment-variabele beschikbaar is, haalt de wekelijkse job zonder codewijziging nieuwe data op.

## 5. Continue zoekintelligentie

Uit de bestaande export (2–29 november 2026): 318 zoekvragen, 1.090 vertoningen, 14 klikken (CTR 1,28%), gemiddelde positie 10,57; property 4.002 vertoningen / 143 klikken.

Wat deze fase toevoegt: **drie zoekvragen zonder landingspagina zijn opgelost** met een bestaand doel in plaats van een nieuwe pagina.

| Zoekvraag | Impressies | Positie | Doel | Onderbouwing |
| --- | --- | --- | --- | --- |
| `4144 120 0603` | 1 | 6,0 | `/onderdelen/?q=41441200603` | Onderdeel staat in de catalogus (`Stihl Carburettor C1M-S207A 4144 120 0603`), maar heeft geen eigen indexeerbare pagina. De bestaande zoekpagina toont exact dit resultaat (gecontroleerd: 1 resultaat, onderdeelnaam zichtbaar). |
| `4237-120-1800` | 1 | 8,0 | `/onderdelen/?q=42371201800` | Idem; onderdeel bestaat in de catalogus. |
| `0000 890 1701` | 1 | 6,0 | `/onderdelen/?q=00008901701` | Idem; onderdeel bestaat in de catalogus. |

Stand van de mapping: **298 van 318** zoekvragen gekoppeld aan een bestaand doel (was 295), 97 unieke doelen (was 94), 60 families, 18 onderdeelnummervragen.

Resterende 20 vragen zonder doel, met reden:

| Zoekvraag | Reden om géén pagina te maken |
| --- | --- |
| `1120 640 3001`, `1140 007 1012` | Onderdeelnummer staat niet in de catalogus; geen bestaande pagina kan het correct bedienen en er is geen betrouwbare inhoud voor een nieuwe pagina. |
| `stihl ms 120` | Model staat niet in de database (alleen FS 120, BT 120, FSA 120, MSA 120). Een pagina zou verzonnen specificaties vereisen. |
| `stihl bg58` | BG 58 bestaat niet in de database (BG 56/66/86 wel). |
| `stihl o21`, `en 341`, `bougie bg` | Onvoldoende eenduidig model- of onderdeelnummer; blijft `UNKNOWN`. |
| `br 900 stihl` | BR 900 staat niet in de database; BR 600 is een andere machine en mag niet als doel dienen. |
| `stihl 452`, `stihl 600` | Kale cijferreeks die niet eenduidig één machine aanwijst; bewust niet toegewezen. |
| `stihl e14` | Compacte schrijfwijze die niet eenduidig te ontleden is; geen alias toegevoegd om foutieve toewijzing te voorkomen. |
| `stihl accu`, `uitlaatdemper`, `stihl spark plug chart` | Algemene productvragen zonder bestaande pagina die ze inhoudelijk dekt; de onderdelenzoekpagina geeft voor deze termen geen resultaat (gecontroleerd). |
| `stihl product registratie`, `stihl registratie` | Gaat over registratie bij STIHL, niet over dit domein; geen eigen inhoud voor. |
| `how do i verify if my stihl is genuine?` | Intentie is merkechtheid; de bestaande autoriteitspagina's dekken dit onderwerp niet als landingspagina en een nieuwe pagina zou onbewezen claims vereisen. |
| `graag`, `ja`, `weet je het zeker` | Ruis zonder zoekintentie. |

Er zijn dus **geen nieuwe pagina's** gepubliceerd: voor geen van deze vragen is voldoende unieke, betrouwbare inhoud beschikbaar. Automatische publicatie van nieuwe SEO-teksten is niet toegepast. Cannibalization blijft `false` op basis van canoniek model + zoekintentie; query/page-data zit niet in de export en wordt niet geclaimd.

## 6. Affiliate-dekking, opnieuw gemeten

Runtime-baseline na de release (dezelfde poort als de site: kill-switch, Two-Gate, marketplacecaps, NL-verzending voor DE):

| Meting | Waarde |
| --- | --- |
| Canonieke onderdelen | 18.480 |
| Geverifieerde Amazon-records | 3.263 |
| Actieve Amazon-aanbiedingen | 3.207 (Amazon.nl 1.484, Amazon.de 1.723) |
| Actieve eBay-aanbiedingen | 7.894 (eBay.nl 5.619, eBay.de 2.275) |
| Unieke onderdelen met ≥1 koopoptie | 3.353 |

Er zijn dus geen nieuwe aanbiedingen bijgekomen sinds de vorige meting; de waarden zijn gelijk aan de stand na Phase 101.

Dekking per GSC-prioriteitsmodel (onderdelen die bij het model passen; "beide" = zowel een directe Amazon- als een directe eBay-link):

| Model | Onderdelen | Amazon | eBay | Beide | Zonder koopoptie | Dekking |
| --- | --- | --- | --- | --- | --- | --- |
| BG 86 | 169 | 64 | 129 | 62 | 38 | 77,5% |
| BR 600 | 239 | 59 | 100 | 15 | 95 | 60,3% |
| MS 201 | 303 | 50 | 51 | 23 | 225 | **25,7%** |
| MS 200 | 260 | 70 | 83 | 34 | 141 | 45,8% |
| MS 210 | 276 | 129 | 172 | 71 | 46 | 83,3% |
| MS 440 | 277 | 119 | 237 | 119 | 40 | 85,6% |
| MS 261 | 358 | 89 | 126 | 50 | 193 | 46,1% |
| MS 170 | 248 | 104 | 199 | 103 | 48 | 80,6% |
| BR 800 | 182 | 31 | 53 | 6 | 104 | 42,9% |
| FS 90 | 412 | 96 | 213 | 34 | 137 | 66,7% |
| BR 500 | 242 | 58 | 90 | 15 | 109 | 55,0% |
| MS 880 | 276 | 62 | 90 | 33 | 157 | 43,1% |
| MS 362 | 389 | 93 | 236 | 59 | 119 | 69,4% |
| MS 461 | 263 | 109 | 198 | 91 | 47 | 82,1% |
| FS 80 | 424 | 114 | 277 | 34 | 67 | 84,2% |
| FS 100 | 252 | 67 | 155 | 17 | 47 | 81,3% |
| MS 390 | 213 | 109 | 140 | 57 | 21 | 90,1% |
| MS 250 | 276 | 132 | 177 | 72 | 39 | 85,9% |
| MS 181 | 242 | 87 | 100 | 49 | 104 | 57,0% |
| MS 361 | 278 | 107 | 194 | 74 | 51 | 81,7% |
| **Totaal** | **5.579** | **1.749** | **3.020** | **1.018** | **1.828** | **67,2%** |

De onderdelen uit de GSC-export: 16 unieke genormaliseerde onderdeelnummers, waarvan er 12 een directe koopoptie hebben (10 met een Amazon-link, 8 met een eBay-link) en 4 geen. Rapport: `reports/phase104c_affiliate_coverage.json`.

Het slechtst gedekte prioriteitsmodel is de MS 201-familie (25,7%, 225 onderdelen zonder koopoptie); dat is ook het model met de meeste gemeten zoekvragen. Eén koopbaar onderdeel is nergens als "volledig gedekt" geteld: `fully_covered` is alleen waar als er nul onderdelen zonder koopoptie zijn, en dat is bij geen enkel model het geval.

## 7. Activation-first uitvoering

| Onderdeel | Uitkomst |
| --- | --- |
| Nieuwe ACTIVE-aanbiedingen (Amazon.nl / Amazon.de / eBay.nl / eBay.de) | **0 / 0 / 0 / 0** |
| Nieuwe unieke onderdelen met directe koopoptie | **0** |
| Automatisch aangevulde bewijsrecords | **0** |
| Marketplace-toegang in deze omgeving | Opnieuw gemeten op 2 december 2026: eBay Browse API → **HTTP 403**; Amazon.nl-zoekopdracht → **HTTP 503**. Geen `EBAY_*`- of `AMAZON_*`-credentials aanwezig. |
| Bestaande ACTIVE-set | Ongewijzigd behouden: 3.207 Amazon + 7.894 eBay |
| `NEEDS_EVIDENCE` | Ongewijzigd in de werkvoorraad |
| `REJECTED` | Niets toegevoegd; geen aantoonbaar onjuiste match gevonden |

De drie overgebleven `VERIFIED`-records zijn individueel nagelopen in plaats van opnieuw onderzocht:

| Onderdeel | ASIN | Marketplace | Uitkomst |
| --- | --- | --- | --- |
| 00003503500 | B00SVDWDRG | amazon.de | Onderdeel heeft al twee actieve aanbiedingen op deze marketplace; toevoegen levert geen nieuwe dekking. |
| 36100000055 | B013KONKZY | amazon.de | Idem: twee actieve aanbiedingen op hetzelfde onderdeel. |
| 11231201613 | B00LAHKSDQ | amazon.de | Voldoet niet aan de runtime-poort (`isOfferActive` = false). Blijft in de werkvoorraad. |

Conclusie: er is geen kandidaat die de bestaande poorten volledig doorstaat én nieuwe dekking oplevert. Er is daarom niets geactiveerd, niets versoepeld en geen cap, kill-switch of bewijsnorm aangepast. De marketplace-blockers staan hierboven los van de SEO-release: die is wel doorgegaan.

## 8. Gemeten groei

Productiebaseline direct na de release (`reports/phase104c_production_baseline.json`):

| Meting | Waarde | Status |
| --- | --- | --- |
| Organische vertoningen (zichtbare zoekvragen) | 1.090 | gemeten, periode 2–29 november 2026 |
| Organische klikken | 14 | gemeten, zelfde periode |
| CTR | 1,28% | gemeten |
| Gemiddelde positie | 10,57 | gemeten |
| Verkeer per prioriteitsmodel | zie `search_demand.top_models_by_impressions` | gemeten (familieaggregatie) |
| Nieuwe ACTIVE-aanbiedingen | 0 | gemeten |
| Nieuwe unieke koopbare onderdelen | 0 | gemeten |
| Dekkingspercentage per model | 25,7% – 90,1%, totaal 67,2% | gemeten |
| Automatisch aangevulde bewijsrecords | 0 | gemeten |
| Organische resultaten ná de release | — | `NOT_MEASURED`: er is nog geen nieuwe GSC-periode beschikbaar |
| Affiliate-uitgaande klikken | — | `NOT_MEASURED`: geen analytics-export beschikbaar |

De technische wijzigingen van deze fase (nieuwe modelprofielen, kennisblokken, monitor) zijn **geen bewijs van SEO-verkeersgroei**. De vergelijking met de baseline kan pas worden gemaakt zodra een volgende GSC-periode beschikbaar is; daarvoor is de pijplijn uit §4 klaar.

## 9. Validatie

| Check | Uitslag |
| --- | --- |
| `node scripts/check_affiliate_consistency.mjs` | exit 0 |
| `node tests/affiliate_quality_gate.test.js` | exit 0 |
| `node scripts/audit_public_trust_claims.mjs` | exit 0 |
| `node tests/phase104_geo_knowledge.test.js` | 66 asserties geslaagd |
| `node tests/phase104b_gsc_activation.test.js` | 149 asserties geslaagd |
| `node tests/phase104c_gsc_growth.test.js` (nieuw) | 114 asserties geslaagd |
| Volledige suite `node tests/run_current_production_tests.js` | **155/155 suites geslaagd, exit 0** |
| Productiecontrole §2 | uitgevoerd tegen de daadwerkelijke productie-HTML |

De nieuwe test dekt: meetvensters over de jaargrens, autorisatiedetectie, versheidsdetectie (`STALE_DATA`/`FRESH`/`NO_DATA`), paginering en foutdoorgifte van de API-aanroep, het exportformaat dat de bestaande import verwacht, de drie nieuwe onderdeelnummer-doelen, de dekkinsberekening (Amazon/eBay/beide/geen/percentage) en de consistentie tussen dekkingsrapport en productiebaseline.

### 9.1 Volledige suite

`node tests/run_current_production_tests.js` is na alle wijzigingen gedraaid: **155 van 155 suites geslaagd, exit 0**, inclusief de nieuwe Phase 104C-suite en de bestaande Phase 104/104B-suites. Browser-E2E en de mobiele viewports draaien in CI; in deze omgeving is geen Chromium aanwezig.

## 10. Resterende blockers

1. **GSC-autorisatie ontbreekt.** Zonder één van de drie variabelensets in GitHub Secrets of Render-environment wordt er niets gesynchroniseerd. De pijplijn is klaar; alleen de autorisatie niet.
2. **Marketplace-toegang ontbreekt.** eBay geeft 403, Amazon antwoordt met 503, en er zijn geen marketplace-credentials. Nieuwe activaties en automatisch aangevulde bewijsrecords zijn daardoor 0 gebleven — dat is een gemeten uitkomst, geen aanname.
3. **Oorspronkelijke GEO-rubriek niet hermeetbaar.** De externe scorer van die rubriek is hier niet beschikbaar; de nameting blijft `NOT_MEASURED` en wordt niet met de technische rubriek vergeleken.
4. **Organische nameting wacht op data.** Zonder nieuwe GSC-periode is er geen vergelijking met de baseline mogelijk.
5. **Affiliate-uitgaande klikken niet meetbaar.** Er is geen analytics-export in deze omgeving.
6. **Mobiele weergave alleen statisch gecontroleerd.** Viewport-metatag en responsieve klassen zijn aanwezig; een visuele viewport-test is in deze omgeving niet uitgevoerd (browser-E2E draait in CI).
