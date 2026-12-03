# Phase 106 — Operationele activatie en affiliate-conversie

Datum: 3 december 2026
Repository: `gel2701/stihl-decoder`
Productie: https://www.stihldecoder.nl
Bewijsbestand: `reports/phase106_operational_status.json`

Elk cijfer hieronder is in deze fase gemeten. Wat niet gemeten kon worden staat expliciet als `BLOCKED`, `NOT_ENABLED` of `NOT_MEASURABLE`; er zijn geen verkopen, conversies, klikken of autorisaties verzonnen.

## 1. Phase 105 afgesloten

PR #213 is opnieuw gecontroleerd en bijgewerkt:

| Onderdeel | Waarde |
| --- | --- |
| PR | #213 — Phase 105: affiliate-omzetmeting, klikintegriteit en conversion optimalisatie |
| Head bij afsluiten | `c834a8a…` + de Phase 106-correcties hieronder |
| Base bij controle | `b4e4e0b…`; main stond inmiddels op `673d95d…` (PR #214, Phase 103 Amazon evidence-to-activation) |
| Mergeable / state vóór correctie | `true` / `behind` — de base was verouderd |
| Actie | `main` (`673d95d`) in de Phase 105-branch gemerged en alle controles daarop opnieuw gedraaid |

Corrigenties vóór de release:

1. **Verkeersattributie verwijderd.** De claim "Google-organisch verklaart 7,48% van de Amazon-klikken" is geschrapt. `CommercialPerformance.js` kent geen aandeel meer toe (`CROSS_SYSTEM_NOT_ATTRIBUTABLE`); de 1.913 marketplaceklikken en 143 GSC-klikken staan naast elkaar als verschillende meetsystemen. De bijbehorende assertie is vervangen door een assertie die het **niet** claimen van een aandeel afdwingt.
2. **Verzonden artikelen zijn geen bevestigde kwalificerende verkopen.** De baseline van 2 besteld / 2 verzonden blijft de laatst gemeten stand; nergens wordt daaruit een kwalificerende verkoop afgeleid.
3. **Verouderde affiliate-aantallen vervangen** door de actuele meting (zie § 3).
4. **Fase-metadata gecorrigeerd.** `reports/phase105_affiliate_coverage.json` schreef `"phase": "104c"`; de generator heeft nu een expliciete `--phase=`-optie en het Phase 105-snapshot draagt `"phase": "105"`.
5. **Bron van de baseline benoemd.** De cijfers komen uit het Amazon Associates-dashboard (handmatige export/screenshot); er is geen CSV-export beschikbaar.
6. **Creators-drempel gecorrigeerd** naar de actuele officiële documentatie (zie § 4).

## 2. eBay — operationeel herstel

De bestaande productieroute is onderzocht en **niet** opnieuw gebouwd:

- Bestaande scripts: `scripts/ebay_bulk_pilot_100.mjs`, `phase100/101/102_ebay_activation*`, `phase102_finalize_ebay.mjs`.
- Bestaande voorraad: `data/affiliate/ebay_offers.json` — 7.894 ACTIVE (NL 5.619 / DE 2.275).
- De pilot weigert zonder `EBAY_EPN_CAMPAIGN_ID` (`5339245312`) en zonder `EBAY_CLIENT_ID`/`EBAY_CLIENT_SECRET`; gemeten uitkomst: `ABORT: EBAY_EPN_CAMPAIGN_ID must be 5339245312, got ""`.

Gemeten status: `NOT_ENABLED`, **0 verzoeken** naar de eBay-API, geen activatiebatch.

Productietoegang: de Render-integratie geeft `Unauthorized`. Daardoor zijn bestaande Render-services, hun variabelen (aanwezigheid/status), OAuth-vernieuwing, eerdere succesvolle activatiebatches en API-quota **niet** te controleren vanuit deze werkruimte. Ontbrekende variabelen lokaal bewijzen niet dat ze op productie ontbreken.

Benodigde gebruikershandelingen (geen geheimen in de chat):

1. Render-integratie opnieuw autoriseren, of in het Render-dashboard bevestigen dat `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` en `EBAY_EPN_CAMPAIGN_ID` op de service staan.
2. Daarna de bestaande activation-first-batch draaien voor de prioriteitsmodellen (MS 201, MS 200, MS 261, BR 600, BG 86, MS 210, MS 440, MS 170, BR 800, FS 90), eBay.nl en eBay.de.

## 3. Amazon activation-first

Opnieuw gemeten met dezelfde runtime-poort als de site (`reports/phase105_affiliate_coverage.json`, fase `105`):

| Meting | Waarde |
| --- | --- |
| Amazon actief | 3.279 (NL 1.511 / DE 1.768) |
| eBay actief | 7.894 (NL 5.619 / DE 2.275) |
| Unieke onderdelen met ≥1 koopoptie | 3.395 (18,37% van 18.480) |
| Dekking prioriteitsmodellen | 67,7% van 5.579 |
| Nieuwe ACTIVE-aanbiedingen deze fase | **0** |
| Nieuwe unieke koopbare onderdelen | **0** |
| Automatisch aangevulde bewijsrecords | **0** |

De werkvoorraad (`reports/phase105_activation_priority.json`) blijft 50 concrete onderdelen; de top: MS 201 (12.760), MS 200 (10.050), MS 261 (9.984), BR 600 (8.366), MS 210 (5.796). Er is niets geactiveerd en geen poort, cap of bewijsnorm versoepeld; `NEEDS_EVIDENCE` blijft staan en niets is aan `REJECTED` toegevoegd.

## 4. Creators API-eligibility

Officiële documentatie geraadpleegd op 3 december 2026 (https://affiliate-program.amazon.com/creatorsapi/docs/):

- enrollment in het Associates-programma voor de marketplace;
- **definitieve acceptatie** in het programma;
- ten minste **10 kwalificerende verkopen in de afgelopen 30 dagen**;
- registratie voor API-toegang en credentiaal per marketplace.

De code gebruikte 3 verkopen binnen 180 dagen; `AmazonCreatorsAdapter.js` is gecorrigeerd naar 10 verkopen in 30 dagen (met de officiële bron in de commentaren) en de Phase 72-assertie is meegewijzigd.

| Onderdeel | Uitkomst |
| --- | --- |
| Accountstatus | 2 verzonden eenheden van de vereiste 10 in 30 dagen; nog 8 nodig |
| Definitieve Associates-acceptatie | niet bevestigd |
| API-registratie | niet geregistreerd |
| Credentials | ontbreken: `AMAZON_CREATORS_CLIENT_ID`, `_CLIENT_SECRET`, `_PARTNER_TAG_NL`/`_DE`, `_CREDENTIAL_VERSION` (3.2) |
| Geslaagde API-verzoeken | 0 (preflight faalt gesloten, geen netwerkoproep) |
| Kunstmatige aankopen | Nee |

## 5. Productie-analytics validatie

`NOT_MEASURABLE` — er is geen geautoriseerde analytics-export uit productie. De eigen klikmeting in deze werkruimte is `LOCAL_ENVIRONMENT` (`NO_EVENTS_AVAILABLE`, 0 uitgaande klikken) en telt niet als productiecijfer. Daardoor zijn werkelijke gebruikersklikken, testevents, vermoedelijk automatiseringsverkeer, dubbele events en koopknoppositie niet te scheiden. Er is geen affiliateverkeer naar Amazon of eBay gestuurd om dit te "testen".

## 6. Koopervaring — echte visuele controle

Uitgevoerd met een echte Chromium-browser op productie, desktop 1440×900 en mobiel 390×844; screenshots in `reports/phase106_buyer_experience/`. Elke request buiten de eigen origin werd afgebroken; er is geen affiliate-link aangeklikt.

| Model | Pad | Kooplinks | Direct (`/dp/`, `/itm/`) | Zoekfallback | Verborgen tot uitklappen | Mobiel overflow |
| --- | --- | --- | --- | --- | --- | --- |
| BG 86 | `/bladblazers/bg-86/onderdelen/` | 584 | 262 | 322 | 0 | nee |
| MS 200 | `/kettingzagen/ms-200/onderdelen/` | 667 | 201 | 466 | 0 | nee |
| BR 600 | `/bladblazers/br-600/onderdelen/` | 791 | 233 | 558 | 0 | nee |
| MS 210 | `/kettingzagen/ms-210/onderdelen/` | 780 | 391 | 389 | 0 | nee |
| MS 261 | `/kettingzagen/ms-261/onderdelen/` | 802 | 276 | 526 | 0 | nee |
| MS 201 T | `/kettingzagen/ms-201-t/onderdelen/` | 0 | 0 | 0 | 0 | nee |

Totaal 3.624 kooplinks, waarvan 1.363 direct; **0** directe kooplinks worden pas na uitklappen zichtbaar — elke directe aanbieding is met één klik bereikbaar. Viewport-metatag aanwezig; 0 horizontale overflow; 0 tagverwisselingen NL/DE.

Bevindingen:

- Op mobiel staat de eerste koopmogelijkheid onder de intro- en gezinsblokken en de cookiebanner; de koopknoppen zelf zijn direct bereikbaar zodra de tabel in beeld is.
- **`/kettingzagen/ms-201/onderdelen/` geeft HTTP 404** en `/kettingzagen/ms-201-t/onderdelen/` toont 0 onderdelen. Prioriteitsmodel MS 201 (score 12.760, 220 onderdelen zonder koopoptie, 303 onderdelen in de catalogus) heeft daardoor geen kooproute op de site. Een extra publieke pagina zou de invariant van 843 indexeerbare SEO-onderdelen wijzigen; dat is zonder expliciete opdracht niet gedaan.

## 7. GSC

Bestaande Phase 104C-pijplijn opnieuw gedraaid: `BLOCKED_NO_CREDENTIALS` (exit 2), nieuwe periode t/m 29 november 2026 gedetecteerd, 0 rijen opgehaald, bestaande snapshots bewaard. Benodigd: één van `GSC_SERVICE_ACCOUNT_JSON`, `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`, of `GSC_CLIENT_ID` + `GSC_CLIENT_SECRET` + `GSC_REFRESH_TOKEN`, met leesrechten op `sc-domain:stihldecoder.nl`.

## 8. Commerciële rapportage

Voor en na deze fase gelijk: Amazon NL 1.913 klikken / 2 besteld / 2 verzonden / €3,54 (0,10% conversie, €0,001851 per klik). Amazon DE, eBay NL en eBay DE: `NOT_MEASURED`. Nieuwe gebruikersklikken: niet meetbaar (zie § 5). Nieuwe affiliate-inkomsten: geen gemeten rapportage.

## 9. Validatie

| Check | Uitslag |
| --- | --- |
| `node scripts/check_affiliate_consistency.mjs` | exit 0 (3.516 records, 0 overtredingen) |
| `node tests/affiliate_quality_gate.test.js` | exit 0 (7/7) |
| `node tests/phase105_affiliate_revenue.test.js` | exit 0 (105 asserties) |
| `node tests/phase104c_gsc_growth.test.js` | exit 0 |
| `node tests/phase683_tracking_integrity.test.js` | exit 0 |
| `node tests/phase102_amazon_evidence_recovery.test.js` | exit 0 |
| `node tests/phase103_amazon_evidence_activation.test.js` | exit 0 |
| `node tests/phase72_amazon_growth.test.js` | exit 0 |
| `node tests/phase68_affiliate_conversion.test.js` | exit 0 |
| `node --max-old-space-size=6144 scripts/audit_public_trust_claims.mjs` | exit 0 |
| `git diff --check` | schoon |
| Volledige suite + browser-E2E | in CI op de PR-head |

## 10. Resterende blokkades

1. Geen eBay-credentials in deze omgeving en geen Render-toegang (`Unauthorized`) om de productieconfiguratie te controleren.
2. Geen GSC-autorisatie.
3. Geen Creators API-credentials, geen definitieve Associates-acceptatie en 2 van 10 kwalificerende verkopen in 30 dagen.
4. Geen productie-analytics-export.
5. Prioriteitsmodel MS 201 heeft geen kooproute op de site (404); publicatie zou de 843-invariant wijzigen.

Deze fase is daarom geslaagd op wat aantoonbaar kon: de Phase 105-release is inhoudelijk gecorrigeerd en klaargezet, de bestaande eBay-route is onderzocht in plaats van herbouwd, de Creators-drempel is naar de officiële documentatie gecorrigeerd, en de koopervaring is voor het eerst echt visueel gemeten op desktop en mobiel. Nieuwe ACTIVE-aanbiedingen, gebruikersklikken en affiliate-inkomsten zijn **0** gebleven.
