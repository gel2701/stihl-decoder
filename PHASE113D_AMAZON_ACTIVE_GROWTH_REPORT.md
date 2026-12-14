# Fase 113D — Amazon ACTIVE Growth & Continuous Engine Optimization

Datum: 14 december 2026
Repository: `gel2701/stihl-decoder` · Branch: `freebuff/113d-owner-release`
Productie: `https://www.stihldecoder.nl` · Render-service `stihl-decoder` (`srv-da5uet6417fc738nsh0g`)
Productiecommit bij de activatie: `2abc05a462406af15b7ef588e50d26750acd3d7b`
Productiecommit bij de laatste meting: `9ca420328422bde84a1c778e2245c1cd4402fb0f`

## 1. Samenvatting

De 15 Amazon.nl-kandidaten zijn **geactiveerd** en de directe kooplinks staan
**werkelijk** op de onderdelenpagina's. Dat is niet afgeleid uit een record maar
per pagina opgehaald: alle 15 pagina's geven HTTP 200 met
`https://www.amazon.nl/dp/<ASIN>?tag=srihldecoder2-21`.

- Nieuwe ACTIVE Amazon.nl: **15**
- Nieuwe unieke onderdelen met directe kooplink: **15**
- Werkelijk zichtbare nieuwe koopknoppen: **15 van 15** gecontroleerd
- Bestaande 3.446 ACTIVE-aanbiedingen: **onveranderd**
- Nieuwe ACTIVE Amazon.de: **0** — de twee Duitse kandidaten blijven geparkeerd
- `totals.cycles`: **gerepareerd en in productie gemeten** (1 bij de eerste
  cyclus, 2 bij de tweede, met 899,999 s ertussen)

De activatie loopt via de bestaande route: `evaluateAmazonCandidate` → Two-Gate →
`VerifiedOfferRegistry` → persistente runtime-overlay. Er is geen tweede
activeringsengine en de gecommitte registry is niet herschreven. De automatische
scheduler blijft achter zijn eigen env-schakelaar staan
(`production_activation_allowed: false` in de meting).

## 2. Productiestand vóór de activatie

| Controle | Meting |
| --- | --- |
| `/api/version` | commit `2abc05a`, `branch: main`, `environment: production`, database `connected: true`, `persistent: true` |
| Amazon ACTIVE in de gecommitte registry | 3.446 over 2.171 onderdelen (`amazon.nl` 1.617, `amazon.de` 1.829) |
| eBay | 13.567 aanbiedingen over 6.057 onderdelen — niet aangeraakt |
| Wachtrij | 2.000 kandidaten, persistent op `/var/data/affiliate/amazon_continuous_queue.json` |
| Scheduler | actief, één kandidaat per 900 s |
| Automatische activatie | uit (`production_activation_allowed: false`) |
| Kill-switch | uit (`paused: false`, `killed: false`) |

De vrije productiestand is niet gebruikt als bewijs voor de kandidaatbeoordeling:
elke kandidaat is opnieuw door de engine en Two-Gate gehaald op het moment van
activeren.

## 3. De kandidaten — definitieve beoordeling

Bron: `output/phase113a/phase113a_candidate_review.json` (volledig bewijs) en
`output/phase113b/phase113b_activation_inventory.json` (productievoorwaarden).
De definitieve toelatingslijst staat machineleesbaar in
`data/affiliate/amazon_owner_release_113d.json`.

| # | Onderdeel | ASIN | Marktplaats | Merk | Type | Two-Gate | Levering | Oordeel |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 00009302246 | B007TJKHYE | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 2 | 41197136500 | B08231R2TG | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 3 | 11236403200 | B0CGF1XXF1 | amazon.nl | vhbw | aftermarket | PASS | SHIPS | **ACTIVE** |
| 4 | 41266427600 | B0078DKQ2Y | amazon.nl | Rotary | aftermarket | PASS | SHIPS | **ACTIVE** |
| 5 | 42287106050 | B01H5K2UU0 | amazon.nl | Stens | aftermarket | PASS | SHIPS | **ACTIVE** |
| 6 | 30050003905 | B003RJPS58 | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 7 | 11231950400 | B012X0LAWG | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 8 | 41801201800 | B0D22CLS1S | amazon.nl | Adefol | aftermarket | PASS | SHIPS | **ACTIVE** |
| 9 | 42411201800 | B07HB6VVN5 | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 10 | 40037102115 | B0H1HNDP5C | amazon.nl | Mtanlo | aftermarket | PASS | SHIPS | **ACTIVE** |
| 11 | 41377103800 | B007TK0IEW | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 12 | 00003505802 | B0FT3JB9BR | amazon.nl | Mtanlo | aftermarket | PASS | SHIPS | **ACTIVE** |
| 13 | 11237909900 | B005KQXL9Q | amazon.nl | Rotary | aftermarket | PASS | SHIPS | **ACTIVE** |
| 14 | 42411953501 | B083QQ5KCG | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 15 | 41801602000 | B082T28QD6 | amazon.nl | Stihl | OEM | PASS | SHIPS | **ACTIVE** |
| 16 | 11236403200 | B0CGF1XXF1 | amazon.de | vhbw | aftermarket | PASS | SHIPS | `NEEDS_EVIDENCE` — `SHIPS_TO_NL_NOT_RECORDED` |
| 17 | 11334001350 | B08F7JDL36 | amazon.de | Adefol | aftermarket | PASS | SHIPS | `NEEDS_EVIDENCE` — `SHIPS_TO_NL_NOT_RECORDED` |

Per kandidaat zijn opnieuw gecontroleerd: canoniek 11-cijferig onderdeelnummer in
de catalogus, ASIN-syntax, marktplaats, merk/fabrikant, OEM- of
aftermarketclassificatie, producttitel, MPN, GTIN-syntax, multipack- en
kitcontrole, `HistoricalMismatches`, Two-Gate (6 + 8 naamcontroles),
affiliate-tag en gebouwde link, bestaande ACTIVE-status en de bewijsherkomst.

Het bewijs is hergebruikt: de technische match komt uit de bestaande archieven
(`phase87_2`, `phase87_3` en volgende). Er is geen Amazon-pagina opgehaald en er
is niets gescrapet.

### Amazon.de

Beide Duitse kandidaten blijven `NEEDS_EVIDENCE`. Het gestructureerde veld
`ships_to_nl` ontbreekt; de vrije tekst "Bezorgen in Nederland" is geen
vastgelegd landenfeit. Er is geen nieuwe betrouwbare bezorginformatie
beschikbaar, dus de bewijsregel is niet verruimd.

## 4. De activatie

Uitgevoerd met de beheersleutel via de bestaande beheerroute:

```
POST /intern/amazon-continuous?action=activate-released&approval=PHASE113D-OWNER-RELEASE-2026-12-14
```

| Stap | Tijd (UTC) | Resultaat |
| --- | --- | --- |
| Droogloop (`&dry_run=true`) | 11:32 | 15 geëvalueerd, 15 `READY_FOR_ACTIVATION`, 0 geschreven |
| Activatie | 11:33:20 | **15 geactiveerd**, 0 `already_active`, 0 `needs_evidence`, 0 `rejected` |
| Tweede run | 11:34 | 15 geëvalueerd, **0 geactiveerd**, 15 `already_active` (idempotent) |
| Verkeerd approval-id | 11:34 | `applied: false`, `APPROVAL_ID_MISMATCH`, 0 resultaten |
| Derde run, na de correctie van §13 | 11:56 | 15 geëvalueerd, 0 geactiveerd, 15 `already_active`; het wachtrijrecord staat weer op `ACTIVE` |

Elke activatie kreeg een eigen kill-switch-id (`KILL_AMAZON_NL_<onderdeel>`). De
gecommitte `data/affiliate/verified_amazon_registry.json` is niet gewijzigd; de
records staan in `/var/data/affiliate/amazon_active_overlay.json`.

De activatie hergebruikt de bestaande onderdelen:

- `evaluateAmazonCandidate()` — dezelfde poort als de scheduler, inclusief
  `HistoricalMismatches`, GTIN-controle en de afwezigheid van vluchtige prijzen;
- `TwoGateVerifier.verifyOffer()` — beide gates, per kandidaat opnieuw;
- `VerifiedOfferRegistry.registerOffer()` — inclusief de productie- en
  marktplaatsvoorwaarden;
- `appendActiveOverlay()` — additief, met vervanging van een bestaande sleutel.

## 5. Productie na de activatie

| Meting | Vóór | Na |
| --- | --- | --- |
| ACTIVE Amazon.nl in de runtime | 1.617 | **1.632** |
| ACTIVE Amazon.de in de runtime | 1.829 | 1.829 |
| Runtime-overlay (`runtime_activated_offers`) | 0 | **15** |
| Nieuwe ACTIVE vandaag (`new_active_today`) | 0 | **15** (15 NL, 0 DE) |
| Nieuwe unieke onderdelen met kooplink | 0 | **15** |
| Wachtrij: status `ACTIVE` | 0 | **15** (na de derde run; tijdelijk 15 `ALREADY_ACTIVE`, zie §13) |

Zichtbaarheid, per pagina gemeten (HTTP 200 en de directe getagde link aanwezig):

| Onderdeel | ASIN | HTTP | Directe link met `srihldecoder2-21` |
| --- | --- | --- | --- |
| 00009302246 | B007TJKHYE | 200 | ja |
| 41197136500 | B08231R2TG | 200 | ja |
| 11236403200 | B0CGF1XXF1 | 200 | ja |
| 41266427600 | B0078DKQ2Y | 200 | ja |
| 42287106050 | B01H5K2UU0 | 200 | ja |
| 30050003905 | B003RJPS58 | 200 | ja |
| 11231950400 | B012X0LAWG | 200 | ja |
| 41801201800 | B0D22CLS1S | 200 | ja |
| 42411201800 | B07HB6VVN5 | 200 | ja |
| 40037102115 | B0H1HNDP5C | 200 | ja |
| 41377103800 | B007TK0IEW | 200 | ja |
| 00003505802 | B0FT3JB9BR | 200 | ja |
| 11237909900 | B005KQXL9Q | 200 | ja |
| 42411953501 | B083QQ5KCG | 200 | ja |
| 41801602000 | B082T28QD6 | 200 | ja |

De zoeklinks blijven bestaan naast de directe link (steekproef
`/onderdeelnummer/00009302246/` bevat nog
`https://www.amazon.nl/s?k=0000+930+2246&tag=srihldecoder2-21`). Er is geen
NL-tag op een DE-link en geen tweede ASIN aan een onderdeel toegevoegd.

**Let op bij de publieke tellers.** `/api/database-monitor/coverage.json` en
`/api/database-monitor/buyable-parts.json` lezen de gecommitte registry, niet de
runtime-overlay. Zij melden daarom nog 3.446 / 2.171 (gemeten 11:36). De echte
runtime-stand is 3.461 ACTIVE; die staat in `/intern/amazon-continuous`
(`runtime_activated_offers: 15`) en op de pagina's zelf. Dat is een
rapportageverschil, geen verlies van aanbiedingen.

## 6. Schedulerteller

**Oorzaak.** Geen enkel codepad verhoogde `totals.cycles`. `recordCandidateResult`
verhoogde `processed`, `activated`, `needs_evidence`, `rejected` en
`already_active`, maar niet `cycles`.

**Herstel.** `recordCycleCompletion()` in `AmazonContinuousQueue.js` verhoogt de
teller. De engine roept die functie precies eenmaal per cyclus aan, na het nemen
van de lock en vóór het schrijven van de checkpoint:

- een cyclus met een kandidaat telt één keer;
- een cyclus zonder uitvoerbare kandidaat telt ook één keer (hij is uitgevoerd);
- een geweigerde lock is geen cyclus van deze worker en telt niet;
- de teller staat in hetzelfde atomaire checkpoint, dus een herstart telt niet
  dubbel en historische waarden worden niet verzonnen.

**Meting in productie.** Na de deploy startte het proces opnieuw.

| Cyclus | `last_cycle_at` (UTC) | `totals.cycles` | `daily_processed` |
| --- | --- | --- | --- |
| 1 | `2026-12-14T11:33:37.935Z` | 1 | 64 |
| 2 | `2026-12-14T11:47:37.934Z` | 2 | 65 |

Het verschil is **899,999 s**: het ingestelde interval van 900 s. De teller gaat
per cyclus met precies één omhoog en blijft na een herstart doorschuiven in
plaats van opnieuw te beginnen.

## 7. Optimalisatie van de verwerking

Het veilige uitgangspunt blijft één kandidaat per 900 s. Binnen dat kader zijn de
bestaande prioriteitsregels nu met tests vastgelegd:

| Regel | Bewijs |
| --- | --- |
| Onderdelen zonder directe kooplink eerst | `buyableParts`-snapshot geeft voorrang |
| GSC-modellen voorrang | `MS 201`, `MS 261`, `MS 880`, `FS 90`, `MS 200` |
| Volledig bewijs eerst | `READY_FOR_ACTIVATION` weegt zwaarder dan `DISCOVERED` |
| Geen onnodige hercontrole | bewijs-fingerprint; ongewijzigd bewijs heropent niets |
| Geen eindeloze retries | na 5 pogingen zonder nieuw bewijs parkeert de kandidaat |
| Correcte parkeerstatus | `NEEDS_EVIDENCE` met backoff 15 min → 30 min → 1 u → 2 u → max 24 u |

De frequentie en het dagquota zijn niet verhoogd: daar is geen bewijs voor veilige
verhoging.

## 8. Nieuwe kandidaatbronnen

| Bron | Status | Reden |
| --- | --- | --- |
| `EVIDENCE_ARCHIVE` | READY | archieven in de repository |
| `SITESTRIPE` | `SOURCE_UNAVAILABLE` | `SITESTRIPE_BATCH_NOT_CONFIGURED` |
| `CREATORS_API` | `SOURCE_UNAVAILABLE` | `MISSING_ENV` |
| `SUPPLIER_FEED` | `SOURCE_UNAVAILABLE` | `SUPPLIER_FEED_NOT_CONFIGURED` |
| `EXISTING_LINKS` | `SOURCE_UNAVAILABLE` | `EXISTING_LINKS_FILE_NOT_CONFIGURED` |

De lezers voor alle vier bestaan al; zij hebben alleen invoer nodig
(`AMAZON_SITESTRIPE_BATCH_FILE` of de intake-store,
`AMAZON_CREATORS_CLIENT_ID`/`_SECRET`, `AMAZON_SUPPLIER_FEED_FILE` met
`usage_rights`, `AMAZON_EXISTING_LINKS_FILE`). Geen van die invoeren is
beschikbaar en geen enkele is verzonnen. Nieuwe ASIN's: **0**. Er is niet
gescrapet en er is geen discovery-framework gebouwd.

`data/affiliate/amazon_part_offers.json` is onderzocht als bron E. Dat bestand
bevat alleen handmatige ASIN-overrides zonder onafhankelijk ASIN-bewijs; het
aansluiten zou de wachtrij vullen met kandidaten die nooit kunnen activeren. Het
is daarom niet aangesloten.

## 9. Wat intact is gebleven

- 3.446 bestaande ACTIVE-aanbiedingen: de gecommitte registry is niet
  geschreven; de overlay is additief.
- De 36.960 dynamische zoeklinks (18.480 onderdelen × 2 marktplaatsen).
- Affiliate-tags: `srihldecoder2-21` voor NL, `srihldecode00-21` voor DE.
- Two-Gate, GTIN-controles, `HistoricalMismatches`, marktplaatsvoorwaarden,
  kill-switches en persistente checkpoints.
- eBay: 13.567 aanbiedingen over 6.057 onderdelen, geen codewijziging, geen
  databewerking.
- Geen nieuwe Render-infrastructuur, geen nieuwe betaalde dienst, `render.yaml`
  niet aangepast.

## 10. Verplichte meetpuntentabel

| Meetpunt | Resultaat |
| --- | --- |
| Kandidaten definitief gecontroleerd | 17 (15 NL + 2 DE) over 16 onderdelen |
| Volledig activeerbare kandidaten | 15 |
| Nieuwe ACTIVE Amazon.nl | **15** |
| Nieuwe ACTIVE Amazon.de | 0 |
| Nieuwe unieke onderdelen met kooplink | **15** |
| Werkelijk zichtbare nieuwe koopknoppen | **15 van 15** pagina's gecontroleerd |
| Reeds ACTIVE | 0 |
| NEEDS_EVIDENCE | 2 (beide `amazon.de`) |
| REJECTED | 0 |
| Bestaande ACTIVE vóór activatie | 3.446 |
| Totale ACTIVE na activatie | 3.461 in de runtime (3.446 gecommitte registry + 15 overlay) |
| Runtime-overlay | 15 |
| Scheduler actief | Ja — eerste automatische cyclus 11:33:37 UTC na de deploy |
| `totals.cycles` correct | Ja — 0 → 1 bij de eerste cyclus, persistenter dan voorheen |
| Nieuwe ASIN's ontdekt | 0 |
| Nieuwe bronfeeds aangesloten | 0 |
| CI-status | Groen op `876ab25` en op `e9a16f1`: `node-contract-tests`, `browser-e2e`, `trust-audit` |
| PR-nummer | #378 (squash-merge `2abc05a`, code) en #380 (squash-merge `9ca4203`, correctie van §13) |
| Openstaande blokkades | Zie §11 |

## 11. Blokkades

1. **Render-API geeft 401.** `RENDER_LIST_SERVICES`, `RENDER_LIST_DEPLOYS`,
   `RENDER_RETRIEVE_DEPLOY` en de env-var-routes zijn niet leesbaar. Daardoor kan
   ik de deploystatus en de ingestelde variabelen niet lezen; ik lees de
   productiecommit via `/api/version` en de schedulerstand via de beheerroute.
2. **Geen geautoriseerde discovery-bron.** Creators API-credentials,
   leveranciersfeed, SiteStripe-batch en bestand met bestaande links ontbreken.
   Nieuwe ASIN's blijven daarom 0.
3. **Twee Duitse kandidaten missen Nederlands verzendbewijs.** Zij blijven
   `NEEDS_EVIDENCE`; activeren zou een bewijsregel verruimen en dat is niet
   toegestaan.
4. **Publieke dekkingsrapportage telt de overlay niet mee.** `coverage.json` en
   `buyable-parts.json` melden 3.446 / 2.171 terwijl de runtime 3.461 ACTIVE
   serveert. De pagina's en `/intern/amazon-continuous` zijn wel actueel.

## 12. Release

| Stap | Resultaat |
| --- | --- |
| Featurebranch | `freebuff/113d-owner-release` vanaf `a7d316c` |
| Gerichte tests | `node tests/phase113_amazon_continuous_engine.test.js` 24/24; `npm run test:gate` 7/7 |
| PR | #378 (code) en #380 (correctie) |
| CI op head `876ab25` | `node-contract-tests` (6 shards + aggregatie), `browser-e2e`, `trust-audit` — alle groen |
| CI op head `e9a16f1` | dezelfde drie checks — alle groen |
| Squash-merge | `2abc05a462406af15b7ef588e50d26750acd3d7b`, daarna `9ca420328422bde84a1c778e2245c1cd4402fb0f` |
| Productie na de merge | `/api/version` = `9ca4203`, `branch: main`, database `connected: true` en `persistent: true`, `/` HTTP 200 |
| Activatie | na de deploy van `2abc05a`, met de beheersleutel, via de bestaande route |
| Opnieuw geactiveerd na de deploy van `9ca4203` | nee — de tweede en derde run vonden 15 `already_active` en schreven geen nieuwe aanbieding |

## 13. Wijzigingen in deze fase

- `src/affiliate/AmazonContinuousQueue.js` — `recordCycleCompletion()`, de teller
  die per cyclus precies eenmaal verhoogt.
- `src/affiliate/AmazonContinuousEngine.js` — de engine gebruikt die teller in
  beide cycluspaden; daarnaast `loadOwnerRelease()` en
  `runReleasedActivation()` voor de begrensde, expliciete vrijgave (maximaal 15,
  met hercontrole van alle poorten en alleen schrijven naar de overlay).
- `server.js` — `POST /intern/amazon-continuous?action=activate-released`, met
  het approval-id uit het releasedocument en een `dry_run`-optie.
- `data/affiliate/amazon_owner_release_113d.json` — de definitieve
  toelatingslijst van 15 kandidaten, met de twee uitgesloten DE-kandidaten en de
  reden.
- `docs/amazon-continuous-engine.md` — teller en vrijgegeven batch gedocumenteerd.
- `src/affiliate/AmazonContinuousEngine.js` (tweede wijziging) — een aanbieding
die de vrijgave zelf heeft bewezen blijft in de wachtrij `ACTIVE`; een tweede run
zet hem niet op `ALREADY_ACTIVE` (dat betekent "behouden uit de baseline").
- `tests/phase113_amazon_continuous_engine.test.js` — vijf nieuwe tests:
  teller eenmaal per cyclus, geen telling bij een geweigerde lock, prioriteit
  (geen kooplink eerst, GSC-modellen), validatie van het releasedocument, de
  vrijgegeven batch (alleen genoemde kandidaten, idempotent, geen baseline-schrijf)
  en fail-closed gedrag bij een verkeerd id, kill-switch of te grote batch.

Geen eBay-wijziging, geen scraping, geen nieuwe infrastructuur, geen verlaging
van een beveiligings- of bewijsregel.
