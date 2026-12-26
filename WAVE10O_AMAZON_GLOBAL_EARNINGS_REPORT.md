# Wave 10O — Amazon Global Earnings & Aanvullende Wave 10N-verwerking

Datum: 26 december 2026 (aanvullende meting na de autonome dagrun van 27 december 2026 volgt via het herhaalbare meetscript).
Branch: `feat/wave10o-amazon-global-earnings` vanaf `main` `a073166ed619ecf3d3b05bb2ba20c0fd3b5a3fda` (Wave 10N, PR #536).
Alle aanvullende punten zijn in Wave 10O geïntegreerd. Er is geen aparte onderzoekswave.

## 1. Bevestigde internationale verdienmogelijkheden

De officiële Amazon-bronnen (gelezen op 26 december 2026) bevestigen twee verschillende dingen:

| Bron | Wat officieel is vastgelegd | Status voor STIHLDecoder |
|---|---|---|
| Nieuwe Global Earning-pagina `https://www.amazon.com/b?node=216882793011` | 10 commissielanden: Verenigde Staten, Canada, Verenigd Koninkrijk, Duitsland, Frankrijk, Italië, Spanje, Nederland, Polen en Zweden. Links en Storefront werken wereldwijd automatisch, zonder extra instelling, en sturen shoppers naar hun lokale Amazon-winkel. Bij ontbreken van een exacte match kan Amazon een best lokaal alternatief tonen. Belasting- en uitbetalingsgegevens zijn voor alle toepasselijke landen nodig. | **Bevestigd als programma- en commissiemogelijkheid.** Niet bevestigd als bewezen lokale productbeschikbaarheid, levering of omzet per land. |
| Oudere OneLink-help `GC4NVV7K3XNG99X5`, `GAGAL4V362SH7EC5`, `GYZCNZQ26AKTSM2B`, `G84KVZ7BTNXHF4UH` | Bestaande store-ID's kunnen automatisch Global Earning krijgen; redirectvoorkeuren (Exact match, Close match, Do not redirect) staan per tracking-ID; standaard is Close match; Exact match valt bij geen lokale match terug op lokaal zoeken; “Check Matching Products” toont een voorbeeld. | **Alleen gedocumenteerde legacy/OneLink-instellingen.** Of deze controls onder de nieuwe automatische Global Earning-inschrijving voor de bestaande NL/DE-tracking-ID's gelden, is zonder accounttoegang niet bevestigd. |

**Wat niet is bevestigd:** dat de bestaande tracking-ID's daadwerkelijk onder Global Earning zijn ingeschreven, welke store-ID eraan hangt, welke Exact match/Close match-instelling actief is, welke internationale doorverwijzingen in de praktijk gebeuren en welke commissies per land zijn toegekend. Er zijn **0** bevestigde internationale doorverwijzingen, **0** bevestigde internationale commissies en **0** bewezen nieuwe marketplace-landcombinaties gemeten.

**Beleidsgevolg:** een internationale doorverwijzing is geen compatibiliteitsbewijs en geen leveringsbewijs. Een redirectbestemming wordt nooit als geverifieerde aanbieding opgeslagen. De voorkeur blijft Exact match indien beschikbaar; een lokaal alternatief is voor STIHL-onderdelen niet automatisch passend. Two-Gate, Route A/B/C, Compatibility First en Activation First blijven ongewijzigd.

## 2. Status beide tracking-ID's

| Tracking-ID | Marketplace | Configuratie in deze omgeving | Global Earning-inschrijving | Exact match-instelling | Bewezen internationale omzet |
|---|---|---|---|---|---|
| `srihldecoder2-21` | `amazon.nl` | Geconfigureerd (bron: environment of repository-default; alleen de tagwaarde is openbaar, geen credentiaal) | `UNCONFIRMED_NO_ACCOUNT_ACCESS` | `UNCONFIRMED_NO_ACCOUNT_ACCESS` | `NOT_AVAILABLE` |
| `srihldecode00-21` | `amazon.de` | Geconfigureerd (bron: environment of repository-default) | `UNCONFIRMED_NO_ACCOUNT_ACCESS` | `UNCONFIRMED_NO_ACCOUNT_ACCESS` | `NOT_AVAILABLE` |

Beide ID's zijn in de bestaande directe NL/DE-links gebruikt en in de linkaudit gevalideerd. Er is geen geautoriseerde Associates Central-sessie, read-only export of API beschikbaar in deze omgeving. Daarom blijven inschrijving, store-ID-mapping, standaard tracking-ID per bestemming, US/Canada-belasting- en uitbetalingsstatus en landrapportage open. Geen fiscale gegevens, tokens of persoonlijke accountinformatie zijn opgeslagen of gepubliceerd.

## 3. Linkaudit

Publiek bewijs: `data/affiliate/amazon_global_earnings_audit.json` (script `scripts/wave10o_amazon_global_earnings_audit.mjs`).

- **Methode:** statische controle van bestaande URL's; **0** affiliatelinks geopend, **0** testaankopen, **0** kunstmatige affiliatikliks, **0** CAPTCHA-bypass of geo-tests.
- **Steekproef:** **86** gecontroleerde links waarvan **62** unieke bestaande ACTIVE-aanbiedingen uit het centrale register en **24** unieke YouTube-beschrijvingslinks (alle 24 gematcht aan het register). Stratificatie: Amazon.nl 6, Amazon.de 6, OEM/STIHL 6, aftermarket 6, supersessies 6, alternatieve ASIN's/extra aanbiedingen 6, onderhoudsproducten 6, video 23 unieke aanbiedingen/24 links. Accessoires: 0 bestaande ACTIVE Amazon-aanbiedingen beschikbaar voor de drie accessoireproducten; stratum eerlijk leeg gelaten.
- **Uitkomst:** **86/86** statisch geldig; **86/86** verwachte tracking-ID aanwezig en correct; **86/86** originele ASIN in het directe productpad correct; **62/62** zoekfallbacks geldig; **0** statische afwijkingen.
- **Marktverdeling:** `amazon.nl` 46, `amazon.de` 40 (inclusief videolinks). OEM/STIHL 35, aftermarket 51 (inclusief videolinks).
- **Niet gemeten:** eindbestemming, eindproductidentiteit, Exact match versus lokaal alternatief en commissietoekenning zijn per link expliciet `NOT_TESTED_NO_AUTHORIZED_GEO_TEST` / `NOT_OBSERVED_NO_ACCOUNT_REPORT_ACCESS`. `ascsubtag`-runtimewaarden zijn uit de publieke audit gefilterd.

## 4. Afwijkende of risicovolle doorverwijzingen

- **Statische afwijkingen:** 0 (geen verkeerde marketplace, tag, ASIN of ongeldige fallback in de steekproef).
- **Risico 1 — lokaal alternatief:** Amazon mag bij het ontbreken van een exacte match een “best local alternative” of lokale zoekpagina tonen. Dat is voor STIHL-onderdelen een compatibiliteits- en leveringsrisico. Maatregel: nooit redirectbestemmingen als aanbieding opslaan; Exact match blijft voorkeur; CTA belooft geen specifiek onderdeel of bestemming.
- **Risico 2 — onbevestigde instellingen:** de nieuwe Global Earning-automatisering kan per tracking-ID anders werken dan de oudere OneLink-controls. Zonder accounttoegang is Close match (met mogelijk lokaal alternatief) niet uit te sluiten.
- **Risico 3 — leveringsclaim:** de bestaande tooltip noemde levering naar NL/DE. De tooltip behoudt de bestaande bewezen leveringsproef voor het getoonde aanbod en voegt het voorbehoud toe dat Amazon de uiteindelijke winkel kan bepalen. De Amazon-knoptekst is neutraal geworden.
- **Waargenomen risico's in de praktijk:** 0 internationale doorverwijzingen en 0 productafwijkingen waargenomen, omdat er geen geautoriseerde geo-test is uitgevoerd.

## 5. Implementaties

| Onderdeel | Bestand | Effect |
|---|---|---|
| Centrale 10-landenconfiguratie en publieke status | `src/affiliate/AmazonGlobalEarnings.js` | Scheidt commissieland, website-taal, tracking-ID, inschrijvingsstatus, productbeschikbaarheid, levering, doorverwijzing en omzet per land. Geen ACTIVE-intake. |
| Statische linkaudit | `scripts/wave10o_amazon_global_earnings_audit.mjs`, `data/affiliate/amazon_global_earnings_audit.json` | 86 statische controles, gestratificeerd, zonder kliks of testaankopen. |
| Kansenanalyse | `scripts/wave10o_international_opportunities.mjs`, `output/wave10o/wave10o_international_opportunities.json` | Rangschikking op gemeten first-party bezoeken; GSC-landendata expliciet ontbrekend. |
| Herhaalbare nulpunt-/dagrun-/opbrengstmeting | `scripts/wave10o_priority_measurement.mjs`, `output/wave10o/wave10o_baseline.json`, `output/wave10o/wave10o_priority_measurement.json` | Nulmeting, 48 P1 + 18 P2, dagrun 27-12-detectie, queueverklaring, strategie-uitkomsten, onderscheid repository/productie/eerste link. |
| Dry-run-isolatie | `scripts/dual_market_affiliate_expansion.mjs` | Non-live schrijft nu naar `COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json` en `DUAL_MARKET_DRY_RUN_REPORT.json`; live queue, coverage, search history en ledger blijven ongemoeid. Live dry-run slaat queue-/coverage-writes over. |
| Per-strategie zoekrendement | `scripts/dual_market_affiliate_expansion.mjs` | `commercial_query_strategy_outcomes` telt per markt en strategie calls, activaties, eerste NL-links, eerste DE-links en eerste links totaal. |
| Monitor/API | `src/databaseMonitor.js`, `server.js`, `src/components/DatabaseMonitorTemplate.js` | Additief `amazon_global_earnings` in coverage-API en monitor; toont landen, tracking-status, audit en `Niet gemeten` voor omzet per land. Geen PII/fiscus. |
| Neutrale Amazon-CTA | `src/affiliate/OfferCtaCopy.js`, `src/components/MarketplaceButtons.js` | NL `Bekijk op Amazon`, DE `Bei Amazon ansehen`; servicekit-label behouden; eBay-copy en productlabels blijven. Tooltip behoudt leveringsproef met winkelvoorbehoud. |
| Tests en registratie | `tests/wave10o_amazon_global_earnings.test.js`, `tests/run_current_production_tests.js`, betrokken CTA-tests | Nieuwe Wave 10O-suite en bijgewerkte bestaande verwachtingen. |

## 6. Nieuwe ACTIVE-aanbiedingen

- **Door Wave 10O:** **0** nieuwe ACTIVE-aanbiedingen. Geen Amazon-register, Amazon-overlay, eBay-archief, aanbiedingsbestand of ledger is door Wave 10O gewijzigd.
- **Productie versus nulmeting:** 19.130 ACTIVE bij nulmeting (26-12 22:41Z) en gelijk in de herhaalde meting; geen groei in dit venster.
- **Laatste bestaande dagrun 26-12 (niet van Wave 10O):** ledger `51965766455`, `COMMERCIAL_RUN_COMPLETED`/`PUBLISHED`, 1.396 calls, 111 netto nieuwe ACTIVE-rijen, 108 eerste DE-links, 12 nieuwe unieke koopbare onderdelen. Deze groei is eigendom van de bestaande eBay-engine (Agent 2) en wordt niet aan Wave 10O toegeschreven.
- **Dagrun 27-12 vanaf 08:30 UTC:** bij het schrijven nog niet beschikbaar. Niet geforceerd en geen dubbele batch gestart. Status in `output/wave10o/wave10o_priority_measurement.json`: `PENDING_TARGET_RUN_NOT_YET_AVAILABLE`.

## 7. Nieuwe unieke koopbare onderdelen

- **Door Wave 10O:** **0** nieuwe unieke koopbare onderdelen. De combinatie-unie blijft 8.448; NL 7.733, DE 4.755, beide markten 4.040, NL-only 3.693, DE-only 715.
- **Internationale uitbreiding:** **0** bewezen nieuwe landen/marketplaces en **0** nieuwe lokale product- of leveringsbewijzen. De overige acht landen zijn uitsluitend potentiële commissielanden.
- **Nulmeting versus referentie:** de gevraagde referentie is bevestigd: 19.130 ACTIVE totaal, eBay 15.530, Amazon 3.600, 8.448 uniek koopbaar, NL 7.733, DE 4.755, beide 4.040.

## 8. Internationale commerciële kansen

- **Bevestigd programma:** 10 commissielanden, automatische lokale winkelroutering volgens Amazon, geen extra setup volgens Amazon. Dit is een **verdienmogelijkheid**, geen bewezen extra omzet of dekking.
- **Bestaande website:** alleen NL (`nl-NL`) en DE (`de-DE`) zijn ingericht; alleen daarvoor bestaan marketplace-tracking-ID's, bewezen offerdekking en lokale leveringsproeven. Geen nieuwe taalwebsite gebouwd.
- **Ontbrekende data:** de lokale GSC-export heeft alleen de dimensie `query` (geen land); GA4-landenrapportage en een geautoriseerde Amazon-landenrapportage ontbreken. Van de first-party analytics zijn de kliks grotendeels `UNKNOWN` (2.850), dus niet per land toe te wijzen. `confirmed_commissions.coverage_by_provider_marketplace` is leeg.
- **Meetbare vraag:** first-party bezoeken per land (geanonimiseerd, bestaand proxylandsignaal) voor de zes kandidaatlanden: FR 916, GB 133, PL 51, ES 37, IT 13, SE 11. De VS (154.076) en DE (23.045) staan daar los van; de VS is geen nieuwe website-taal in deze opdracht.
- **Commercial opportunity-score:** niet verzonnen; alleen first-party bezoeken zijn gemeten en als rangschikking gebruikt. Kans blijft `POTENTIAL_ONLY` tot lokale beschikbaarheid, levering en tracking apart zijn bewezen.

## 9. Aanbevolen landen onderbouwd met data

| Rang | Land | Marketplace | First-party bezoeken | GSC-landdata | Advies |
|---|---|---|---|---|---|
| 1 | Frankrijk (FR) | `amazon.fr` | 916 | Ontbreekt | Eerste kandidaat voor validatie van lokale vraag, taalbehoefte en leveringsbewijs. Geen automatische uitrol. |
| 2 | Verenigd Koninkrijk (GB) | `amazon.co.uk` | 133 | Ontbreekt | Tweede kandidaat; kleinere gemeten vraag, aparte valuta en belastingvereisten. |
| 3 | Polen (PL) | `amazon.pl` | 51 | Ontbreekt | Derde kandidaat; alleen na lokale validatie. |
| 4 | Spanje (ES) | `amazon.es` | 37 | Ontbreekt | Vierde kandidaat; alleen na lokale validatie. |
| 5 | Italië (IT) | `amazon.it` | 13 | Ontbreekt | Vijfde kandidaat; beperkte gemeten vraag. |
| 6 | Zweden (SE) | `amazon.se` | 11 | Ontbreekt | Zesde kandidaat; beperkte gemeten vraag. |

**Advies:** begin met FR als eerste validatieland, gevolgd door GB. Bouw geen nieuwe taalwebsite en activeer geen nieuwe marketplace-tracking-ID zonder eigenaarstoestemming en zonder bewezen lokale product- en leveringsdekking. De rangschikking is gebaseerd op gemeten first-party bezoeken, niet op GSC-landdata (die ontbreekt).

## 10. Groei per agent zonder dubbeltelling

| Eigenaar | Bijdrage in Wave 10O | Productie-effect | Toelichting |
|---|---|---|---|
| Agent 1 (Amazon matching/activatie) | 0 nieuwe ACTIVE | Amazon blijft 3.600 ACTIVE (2.180 unieke onderdelen); register 3.579 + overlay 154 | Wave 10O heeft geen Amazon-register, overlay of Two-Gate gewijzigd. |
| Agent 2 (eBay/dual-market) | 0 nieuwe ACTIVE | eBay blijft 15.530 ACTIVE (7.163 unieke store-onderdelen; 13.837 gepubliceerde directe aanbiedingen/6.353 onderdelen) | Laatste bestaande dagrun 26-12 leverde 111 ACTIVE/108 eerste DE/12 nieuwe unieke onderdelen; die staan los van Wave 10O. |
| Wave 10O | 0 ACTIVE, 0 unieke koopbare onderdelen, 0 eerste kooplinks, 0 repository-aanbiedingen | Geen delta | Alleen additieve configuratie, audit, meetscripts, dry-run-beveiliging, strategiemeting, monitor en neutrale CTA. |

**Dubbeltelling:** de combinatie 8.448 is de unie van NL- en DE-onderdelen (7.733 + 4.755 − 4.040 overlap = 8.448), niet de som. Agentbijdragen worden op eigen marktplaats/aanbieding geteld; Wave 10O claimt geen bestaande dagrungroei.

### Aanvullende Wave 10N-punten

1. **Autonome dagrun 27-12 vanaf 08:30 UTC:** nog niet beschikbaar op 26-12; `PENDING`. Het meetscript detecteert ledgerrecord voor venster `2026-12-27T08:00:00.000Z` en het rapport; zonder record blijft de uitkomst pending en wordt niets geforceerd.
2. **Werkelijke opbrengst SERIAL-4-reservering (48 P1 + 18 P2):** nulmeting vastgelegd in `output/wave10o/wave10o_baseline.json`. Van de 66 prioriteitsonderdelen staan 53 in de live wachtrijen (36 P1 in `NO_BUY_LINK`, 17 P2 in `NO_DE_LINK`). Tot de doelrun is de gemeten opbrengst tegen de nulmeting 0; echte eerste kooplinks zijn nog niet meetbaar. Het script vergelijkt na de run per onderdeel de marktenset en telt eerste NL/DE/gecombineerde links en extra-marktlinks afzonderlijk.
3. **13 prioriteitsonderdelen niet in wachtrijen:** 12 P1-onderdelen (`48504910101`, `52027501400`, `52027504700`, `52027509001`, `52027521000`, `52027521100`, `52027521201`, `52027533501`, `52027534001`, `52037570600`, `52037578900`, `52037579410`) vallen buiten het top-250-venster (12%-SERIAL-4-reserve = 30 gereserveerde slots, plus organisch geselecteerde onderdelen) en hebben geen zoekgeschiedenis/cooldown. Eén P2-onderdeel (`52030071003`) heeft een geldige cooldown tot `2026-12-29T15:23:46.860Z` na de DE-poging van 26-12. Cooldown van 3 dagen en quotumvoorwaarden zijn behouden; geen uitzondering geforceerd.
4. **Zoekrendement drie nieuwe strategieën:** `supersession-compact`, `nl-targeted-name` en `alt-name` zijn nog niet in de doelrun van 27-12 gebruikt; daarom nu `NOT_YET_MEASURED_IN_TARGET_RUN`. De laatste run van 26-12 gebruikte alleen bestaande strategieën (`checkpoint-untried`, `formatted`, `compact`, `gtin`). Het script telt voortaan per markt/strategie calls, activaties en eerste NL/DE/gecombineerde links.
5. **Dry-run-isolatie:** non-live dry-run schreef voorheen altijd de live `COMMERCIAL_SEARCH_QUEUES.json`; dat is hersteld naar `COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json`. Ook het dry-runrapport blijft apart. Coverage, search history en ledger worden bij dry-run niet geschreven; `persistCoverageAndQueues()`, checkpoints en flush zijn voor dry-run afgeschermd.
6. **Onderscheid repository/productie/eerste link:** repository heeft 13.059 ACTIVE eBay-rijen (5.452 unieke onderdelen) en 3.579 Amazon-registeroffers (3.446 ACTIVE: 1.617 NL/1.829 DE). Productie heeft 15.530 eBay-ACTIVE/7.163 onderdelen en 3.600 Amazon-ACTIVE (register + overlay), samen 8.448 unieke koopbare onderdelen. Een repositorytoevoeging is niet automatisch een netto productieaanbieding of eerste kooplink; Wave 10O voegde aan geen van beide iets toe.
7. **Actuele nulmeting:** op 26-12 22:41Z bevestigd: 19.130 ACTIVE, eBay 15.530, Amazon 3.600, 8.448 uniek, NL 7.733, DE 4.755, beide 4.040, NL-only 3.693, DE-only 715, catalogus 18.480.
8. **Prioriteit ontbrekende koopmogelijkheden:** 66 SERIAL-4-prioriteitsonderdelen (48 P1 zonder kooplink, 18 P2 NL-only zonder DE-link) blijven vooraan; bestaande 10%-/40%-vloer, 12%-reserve en volgorde zijn niet verlaagd of verhoogd. Geen nieuwe quotumverhoging of dubbele batch.

## 11. PR, CI, merge en productievalidatie

Status: **afgerond en productie gevalideerd**. Geen Codex Review gebruikt.

| Stap | Uitkomst |
|---|---|
| Lokale syntaxcontroles | `node --check` op nieuwe/gewijzigde modules en scripts en `git diff --check`: groen. |
| Gerichte tests en `npm run test:gate` | Wave 10O 13/13; CTA/affiliate 72/72; `test:gate` 7/7. |
| Commit en push | Eerste commit `3fb3b7e98e70ae55a1052de8c21aa1a83f4b0e80`; daarna main-merge `44d3ae697b9f40676cd2ffca6fbe449ba70576f9` (main was bijgewerkt met PR #537). |
| PR | [PR #538](https://github.com/gel2701/stihl-decoder/pull/538) — Wave 10O: Amazon Global Earnings & aanvullende Wave 10N-verwerking. |
| CI 10/10 | Run `52021243002` op head `44d3ae697b9f40676cd2ffca6fbe449ba70576f9`: `quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e` alle groen. |
| Squash-merge | Squash `4e792c85f3788483e6e8710a1f222baa006ca36a`. |
| Productievalidatie na Render-deploy | Live op `4e792c85f3788483e6e8710a1f222baa006ca36a` (`deployed_at` `2026-12-26T23:04:18.851Z`; `/api/version`: production, database connected/persistent, schema 4). Coverage-API 200 met `amazon_global_earnings`: 10 landen, NL/DE-tracking-ID's, audit `MEASURED_STATIC_AUDIT_ALL_VALID` (86 links, 0 afwijkingen, 0 doorverwijzingen), omzet `NOT_AVAILABLE`. `/database-monitor/` 200 met Global Earnings-sectie, tracking-ID's, `Niet gemeten` en zonder gevoelige gegevens. Live koopknoppen: NL-page `00006421231` en DE-page `42231410300` tonen de neutrale CTA's, geen oude CTA's, bestaande tags behouden; DE-tooltip toont het winkelvoorbehoud. Productieaantallen ongewijzigd: 19.130 ACTIVE (eBay 15.530 / Amazon 3.600), 8.448 uniek, NL 7.733, DE 4.755, beide 4.040. |

## 12. Resterende eigenaaracties

1. **Associates Central-toegang of read-only bewijs leveren:** schermopname/export van Global Earning-inschrijving en OneLink/Global Earning-instellingen per tracking-ID, inclusief Exact match/Close match/Do not redirect, store-ID-mapping en standaard tracking-ID per bestemmingsland.
2. **Belasting- en uitbetalingsstatus controleren** voor de Verenigde Staten, Canada en de overige betrokken landen; deel geen fiscale gegevens in de chat of repository.
3. **Geautoriseerde landenrapportage aanleveren** (Amazon Associates-rapport per land) zodat omzet per land van `NOT_AVAILABLE` naar gemeten kan.
4. **Dagrun 27-12 vanaf 08:30 UTC afwachten** en daarna `node scripts/wave10o_priority_measurement.mjs` opnieuw draaien voor de werkelijke SERIAL-4-opbrengst en strategie-uitkomsten. Geen extra of dubbele batch forceren.
5. **GSC-export met landdimensie of GA4-landenrapport** aanleveren om de FR/GB/PL/ES/IT/SE-rangschikking naast first-party bezoeken te onderbouwen.
6. **Landvalidatie vóór eventuele nieuwe taalversie:** lokale productbeschikbaarheid, levering en tracking per land bewijzen; FR eerst, daarna GB. Geen nieuwe taalwebsite zonder aparte opdracht.
7. **Na afloop van de cooldown** van `52030071003` (29-12 15:23 UTC) controleert de bestaande engine of het onderdeel weer in aanmerking komt; geen handmatige override nodig.

## Machineleesbare bewijzen

- `data/affiliate/amazon_global_earnings_audit.json`
- `output/wave10o/wave10o_international_opportunities.json`
- `output/wave10o/wave10o_baseline.json`
- `output/wave10o/wave10o_priority_measurement.json`
