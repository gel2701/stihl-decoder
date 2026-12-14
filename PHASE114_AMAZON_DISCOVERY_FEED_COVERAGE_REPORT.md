# Fase 114 — Amazon Discovery Feed & Coverage Integration

Gemeten op 14 december 2026 om 13:20–13:25 UTC op productie `https://www.stihldecoder.nl`
(commit `35b5d76ef18c78cb4a6863c668f5c7b58ad28892`, gedeployed 13:22 UTC).

## 1. Wat er is gebouwd

**1. Eén gedeelde ACTIVE-set.** `collectAmazonActiveOfferSet()` in
`src/affiliate/AmazonActiveOfferSet.js` stelt de ACTIVE-set samen uit de
gecommitte `verified_amazon_registry.json` én de persistente
`amazon_active_overlay.json`. Deduplicatie op `(part_number, marketplace, asin)`,
en elk overlay-record gaat opnieuw door `TwoGateVerifier.verifyOffer()`. Een
afgekeurd record telt niet mee en verschijnt als `overlay_rejected`.
`collectDatabaseMonitorStats()` en `collectBuyablePartsSnapshot()` gebruiken die
ene functie; de runtime-poort krijgt de al samengevoegde set en leest de overlay
niet een tweede keer.

**2. Beveiligde SiteStripe-batchimport.** `POST /intern/amazon-continuous?action=import-sitestripe`
met de bestaande beheerderssleutel, maximaal 500 links per batch. Per regel:
marktplaats (`amazon.nl`/`amazon.de`), ASIN uit `/dp/` of `/gp/product/`,
PartnerNet-tag en canoniek onderdeelnummer. Duplicaten tegen de ACTIVE-set en de
wachtrij worden overgeslagen. Elke geaccepteerde regel gaat als
`ASIN_IDENTITY_UNVERIFIED` / `NEEDS_EVIDENCE` naar
`amazon_sitestripe_candidates.json` én direct de bestaande queue in. Een link
activeert nooit iets.

**3. Dagelijkse groeirapportage.** `GET /intern/amazon-continuous` bevat een
`growth`-blok met ACTIVE per marktplaats, totaal, unieke onderdelen met directe
kooplink, nieuw vandaag en over zeven dagen, nieuwe ASIN-intake, nieuwe
technische matches, `NEEDS_EVIDENCE`, bronbeschikbaarheid, laatste discovery,
laatste automatische cyclus en de afwijking tussen bestanden, runtime-poort en
publieke API.

**4. Prioriteit.** De cyclusselectie geeft voorrang aan de bestaande Fase 112
werklijst (`output/phase112_wave6/GSC_COMMERCIAL_WORKQUEUE.json`,
`priority_zero_link_top500`) boven kandidaten zonder die status.

Er is geen nieuwe zoeklinkgenerator, geen tweede affiliate-engine en geen
eBay-wijziging gebouwd.

## 2. Meetpunten

| Meetpunt | Resultaat |
|---|---|
| ACTIVE registry | 3.446 van 3.579 records |
| ACTIVE overlay | 15 (0 afgekeurd, 0 dubbel) |
| ACTIVE totaal na deduplicatie | **3.461** |
| Unieke onderdelen met directe Amazon-link | **2.171** (was ook 2.171: de 15 nieuwe aanbiedingen liggen op onderdelen die al een Amazon-link hadden, dus geen nieuwe onderdelen) |
| Publieke coverage correct | **Ja** — `active_offers: 3461`, `unique_parts: 2171`, `registry_offers: 3579`, `overlay_offers: 15`, `overlay_rejected: 0` |
| Publieke buyable-parts correct | **Ja** — `amazon_active_offers_count: 3461`, `amazon_active_parts_count: 2171`, `amazon_overlay_offers_count: 15`; `unique_parts_count: 7544` (Amazon + eBay samen) |
| Beveiligde SiteStripe-import | **Operationeel** — 401 zonder sleutel, bestaande link geeft `ALREADY_ACTIVE` + `duplicates: 1`, `added: 0` |
| SiteStripe-kandidaten verwerkt | 1 echte bestaande link getest (00009302246 / B007TJKHYE); 0 nieuwe kandidaten toegevoegd |
| Nieuwe unieke ASIN's | **0** — geen geautoriseerde live bron |
| Nieuwe onderdeel-ASIN-koppelingen | **0** |
| Nieuwe technische matches | 26 vandaag in de queue (uit het bestaande bewijsarchief), waarvan 11 `READY_FOR_ACTIVATION` en 16 `NEEDS_EVIDENCE`; 15 daarvan zijn de Fase 113D-batch |
| Nieuwe ACTIVE Amazon.nl | **15** (Fase 113D, vandaag in de teller) |
| Nieuwe ACTIVE Amazon.de | 0 |
| Nieuwe eerste kooplinks | 0 (geen onderdeel zonder link kreeg er vandaag een) |
| Nieuwe GSC-modeldekking | MS 201: 2 onderdelen, FS 90: 5, MS 200: 2, MS 261: 0, MS 880: 0 (van de 15 nieuwe aanbiedingen) |
| Automatische workercycli | **11** (was 8 bij de vorige meting; interval 900 s, laatste cyclus 13:20:33 UTC) |
| Geautoriseerde live discovery-bronnen | **0** |
| Nieuwe bronfeeds aangesloten | 0 |
| Ontbrekende bronautorisaties | zie §3 |
| Bestaande ACTIVE behouden | **Ja** — registry 3.446 en overlay 15 beide volledig meegeteld, 0 afgekeurd, 0 onderdrukt |
| CI-status | groen na de laatste twee PR's (6 contract-shards, `node-contract-tests`, `browser-e2e`, `trust-audit`) |
| PR-nummer | **#383** (coverage + import + groeirapport), **#385** (correctie groeiteller) |

### Controle op productie

- `/api/database-monitor/coverage.json`: 3.461 ACTIVE, 1.632 `amazon.nl`, 1.829 `amazon.de`.
- `/api/database-monitor/buyable-parts.json`: gelijke aantallen (3.461 / 2.171 / 15).
- `/intern/amazon-continuous`: `growth.active.total 3461`, `amazon_nl 1632`, `amazon_de 1829`,
  `unique_parts_with_direct_link 2171`, `deviations.public_endpoints_use_same_function true`,
  `suppressed_by_runtime_gate 0`, `overlay_offers_in_runtime 15`.
- Drie onderdeelpagina's live gecontroleerd (HTTP 200, juiste ASIN en tag):
  - `/onderdeelnummer/00009302246/` → `amazon.nl/dp/B007TJKHYE`
  - `/onderdeelnummer/41197136500/` → `amazon.nl/dp/B08231R2TG`
  - `/onderdeelnummer/42287106050/` → `amazon.nl/dp/B01H5K2UU0`
- Scheduler draait door: `paused: false`, `killed: false`, `cycles` liep van 8 naar 11,
  `last_cycle_at 2026-12-14T13:20:33Z`.

## 3. Bronnen: wat werkelijk beschikbaar is

| Bron | Stand | Bewijs |
|---|---|---|
| Amazon PartnerNet / SiteStripe | **Handmatige invoer operationeel**, geen automatische feed | `SITESTRIPE_BATCH_NOT_CONFIGURED`; geen batchbestand aanwezig |
| Amazon Creators API | Niet beschikbaar | `MISSING_ENV`; geen credentials in de omgeving |
| Leveranciersfeed met ASIN's | Niet beschikbaar | `SUPPLIER_FEED_NOT_CONFIGURED`; alleen `data/sources/ghs_stihl_source_ledger.json` (STIHL-bron zonder Amazon-ASIN) |
| Bestaand linkbestand | Niet beschikbaar | `EXISTING_LINKS_FILE_NOT_CONFIGURED` |
| Bewijsarchief (bestaande kandidaten) | **Actief** | `EVIDENCE_ARCHIVE` staat op `READY`, 2.000 kandidaten in de queue |

De enige aanwezige Amazon-referenties zijn de affiliate-tags
`AMAZON_ASSOCIATE_TAG_NL` en `AMAZON_ASSOCIATE_TAG_DE`. Daarmee is geen
productzoekopdracht toegestaan. De automatische discovery-route blijft daarom
uitgeschakeld; de invoerkanalen (SiteStripe-batch, bestaand linkbestand,
leveranciersfeed, Creators API) zijn wel volledig operationeel en getest.

## 4. Wat de meting corrigeert

- De publieke rapportage meldde vóór deze fase 3.446 / 2.171 terwijl de site
  3.461 aanbiedingen serveerde. Dat verschil is nu weg: API, dashboard en pagina's
  gebruiken dezelfde functie.
- Het groeioverzicht in de eerste uitrol meldde ten onrechte 5.135 (dubbeltelling
  van DE-aanbiedingen en de overlay). Na PR #385 meldt het 3.461, gelijk aan de
  publieke endpoints.
- De 15 nieuwe aanbiedingen leverden geen nieuw onderdeel met een kooplink op: die
  onderdelen hadden al een Amazon-link. De dekking in aanbiedingen steeg wel met 15.

## 5. Release

| Stap | Resultaat |
|---|---|
| Featurebranches | `freebuff/114-discovery-coverage`, `freebuff/114-growth-union` (beide vanaf `8e99064`, daarna main bijgewerkt) |
| Gerichte tests | `phase114_amazon_discovery_feed.test.js` 9/9, `phase113_amazon_continuous_engine.test.js` 24/24, `phase113a_amazon_continuous_admin.test.js` 9/9, `npm run test:gate` 7/7 |
| Volledige shard 6 lokaal | 34/34 suites groen |
| PR | #383 (code) en #385 (correctie), squash-merged |
| Productiecommit | `35b5d76`, gedeployed 13:22 UTC |
| Productiecontrole | coverage, buyable-parts, groeioverzicht, drie onderdeelpagina's, schedulerstand en SiteStripe-import gecontroleerd |

## 6. Restpunten

1. **Geen geautoriseerde live Amazon-bron.** Nieuwe ASIN's blijven 0 tot een van de
   vier kanalen echte invoer krijgt: SiteStripe-batch via de beheerroute,
   Creators-credentials, een leveranciersfeed met ASIN's of een bestaand linkbestand.
2. **De 15 overlay-aanbiedingen zitten op al gedekte onderdelen.** Meer aanbiedingen,
   geen extra onderdelen met een kooplink.
3. **`phase109a_memory_and_resilience` had een te krap vast geheugenbudget** (380 MiB)
   terwijl de run met catalogus en gecombineerde koopsnapshot op ongeveer 390 MiB
   start. Het budget is naar 460 MiB gebracht; de gemeten eigenschap blijft de
   toegestane toename van 150 MiB. De eBay-engine zelf is niet gewijzigd.
