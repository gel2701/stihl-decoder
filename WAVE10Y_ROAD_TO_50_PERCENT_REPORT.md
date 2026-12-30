# Wave 10Y — Road to 50% Commercial Coverage

**Stand:** 2026-12-30 04:39Z · **Productie:** `fc3919f20e59dc2d7fe08ee336f6687ec769173b` (PR #578, squash, live 04:38:35Z) · **CI:** 10/10 groen · **Docs/report-PR:** volgt op branch `wave10y-report` · **Geen Codex Review.**

## 1. Samenvatting

- **50%-doel:** 9.240 unieke koopbare onderdelen van 18.480 (`ceil(18.480 × 0,5)`).
- **Uitgangspositie (productie 03:59Z):** 8.812 uniek koopbaar (47,68%), NL 7.777, DE 5.700, beide 4.665, alleen-NL 3.112, alleen-DE 1.035, zero-buy 9.668, ACTIVE 24.613. Resterend tot 50%: **428**. (Wave 10X eindigde op 8.807 / gat 433; de dagrun van 29-12 voegde +5 unieke onderdelen toe.)
- **Resultaat (productie 04:38:52Z, commit `fc3919f2`):** **9.068 uniek koopbaar (49,07%)**, NL 7.796, DE 5.956, beide 4.684, alleen-NL 3.112, alleen-DE 1.272, zero-buy 9.412, ACTIVE 24.903. **Resterend tot 50%: 172.**
- **Netto groei: +256 unieke koopbare onderdelen** = +257 nieuwe unieke onderdelen uit live eBay-acquisitie − 1 gecorrigeerde onterechte Amazon-aanbieding (`49505100301`, bewezen Nilfisk-conflict). Ten opzichte van Wave 10X (8.807 / gat 433) is het gat met 261 verkleind.
- **eBay live:** 1.279 verwerkte zero-buy-onderdelen, 1.724 calls, 305 actieve kandidaten → 292 add-only ACTIVE-records in `data/affiliate/ebay_offers.json` voor **257 nieuwe unieke onderdelen** (257/257 in productie koopbaar). **6,71 calls per nieuw uniek onderdeel** (de1: 6,45).
- **Offline hergebruik:** 0 extra nieuwe unieke onderdelen (10.746 checkpoints gescand; enige zero-buy-kandidaat `42037006310` blijft uitgesloten als omgekeerde supersessie). Alle groei komt daarmee uit live acquisitie.
- **Behoud:** 0 geldige bestaande koopbare onderdelen verloren; de enige verwijdering uit de baseline is de bewezen foutieve `49505100301`. Alle 10 eerdere QA-schorsingen (Wave 10U) blijven intact; geen bestaande ACTIVE-aanbiedingen verwijderd.
- **Dagrun:** de bewezen de1-strategie is onderdeel van de autonome dagelijkse `NO_BUY_LINK`-fase (eerste bezoek = één geformatteerde exacte DE-query); quotumregels 5.000/400/1.400 ongewijzigd; geen dubbele dagrun en geen extra batch gebruikt om een geblokkeerde dagrun te omzeilen.

## 2. Productie voor en na

| Maat | Voor (03:59Z, `ebdf8b79`) | Na (04:38:52Z, `fc3919f2`) | Delta |
|---|---:|---:|---:|
| Uniek koopbaar | 8.812 | **9.068** | **+256** |
| NL koopbaar | 7.777 | 7.796 | +19 |
| DE koopbaar | 5.700 | 5.956 | +256 |
| Beide markten | 4.665 | 4.684 | +19 |
| Alleen NL | 3.112 | 3.112 | 0 |
| Alleen DE | 1.035 | 1.272 | +237 |
| Zero-buy | 9.668 | 9.412 | −256 |
| Dekking | 47,68% | **49,07%** | +1,39 pt |
| Gat tot 50% (9.240) | 428 | **172** | −256 |
| ACTIVE-aanbiedingen totaal | 24.613 | 24.903 | +290 |
| — eBay | 16.231 | 16.523 | +292 |
| — Amazon (actief) | 8.382 | 8.380 | −2 |
| — Amazon overlay | 4.936 | 4.934 | −2 |
| — Amazon registry | 3.579 | 3.579 | 0 |

Productievalidatie: `/api/version` = `fc3919f20e59dc2d7fe08ee336f6687ec769173b`, environment `production`, database connected/persistent, schema 4; homepage HTTP 200; 257/257 geïmporteerde onderdelen aanwezig in `buyable_part_numbers`; baseline-verlieslijst = uitsluitend `["49505100301"]`; `49505100301` niet meer koopbaar; GSC-top-500 zonder kooplink = 296 (ongewijzigd).

## 3. eBay — bewijsvoering en schaling van de1

### 3.1 Strategie

- **`de1` (primair, geschaald):** één exacte geformatteerde OEM-query op `EBAY_DE:DE` per onderdeel (compact én gescheiden OEM-nummer via de bestaande query-opbouw), met de bewezen Wave 10X-matching (Duitse onderdeelnaam, modelnummer + onderdeeltype, officiële onderhouds-/reparatiesets, correcte aftermarket-alternatieven, catalogusbrede compatibiliteit en alleen bewezen supersessies in de juiste richting). Geen brede nieuwe onderzoeksronde; bestaande matcher en betaalde checkpoints hergebruikt.
- **`de1-de-name` (begrensd fallback-arm):** `STIHL <Duitse naam max. 3 woorden> <geformatteerd OEM>` op `EBAY_DE:DE`. Alleen als smalle vergelijking meegenomen (103 onderdelen), niet verder geschaald omdat de opbrengst per call lager is.
- **Verse pool:** 5.388 eligible zero-buy-onderdelen (5.166 met fitment); 4.182 zero-buy-checkpoints en 414 recente zoekgeschiedenis uitgesloten. Offline scan van alle 10.746 checkpoints leverde 0 extra nieuwe unieke onderdelen op (alleen `42037006310`, omgekeerde supersessie, uitgesloten). GSC zero-buy en supersessie-endpoints waren al gecheckpoint (0 vers).
- **Ranking:** fitmentbreedte eerst (bewezen Wave 10X-ranking), met GSC/supersessie/onderhoud als secundaire signalen. Meting: de eerste 288 de1-onderdelen onder de oude onderhoud-first-ranking gaven 40 unieke onderdelen (346 calls; 8,65 calls/uniek); de volgende 888 onderdelen onder fitment-first gaven 194 unieke onderdelen (1.163 calls; **5,99 calls/uniek**, trefkans 21,8%).

### 3.2 Resultaten per arm

| Arm | Onderdelen | Calls | Search | getItem | Actieve aanbiedingen | Nieuw uniek | Eerste NL* | Eerste DE* | Calls / nieuw uniek | Uitkomsten |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `de1` | 1.176 | 1.509 | 1.176 | 333 | 277 | 234 | 19 | 234 | 6,45 | ACCEPT 234, REVIEW 34, REJECT 177, NO_LISTING_FOUND 730, UNFINISHED 1 |
| `de1-de-name` | 103 | 215 | 183 | 32 | 28 | 23 | 2 | 23 | 9,35 | ACCEPT 23, REVIEW 1, REJECT 45, NO_LISTING_FOUND 34 |
| **Totaal** | **1.279** | **1.724** | — | — | **305** | **257** | **21** | **257** | **6,71** | — |

\* Acquisitiemeting (publicatie-eligible). De productiemeting komt uit op +19 NL en +256 DE (beide +19); het verschil van 2 NL-links komt doordat publicatie en marktdekking in productie leidend zijn.

### 3.3 Import en behoud

- 305 actieve kandidaten over 257 onderdelen → 292 add-only records (`part|marketplace|item`-sleutel; 13 dubbele kandidaten over checkpoints heen samengevoegd), 0 gate-afwijzingen, 0 conflicten; `verified_active` 13.790 → 14.082 (DE +292, NL-archief onveranderd); bestaande aanbiedingen niet aangeraakt.
- Productie na deploy: 257/257 geïmporteerde onderdelen koopbaar; geen enkel ander baseline-onderdeel verdwenen.
- Nieuwe eerste kooplinks: **19 eerste NL-kooplinks** en **257 eerste DE-kooplinks** (productie).

### 3.4 Quotum en uitvoering

- Regels ongewijzigd: 5.000 calls per venster, 400 reserve, 1.400 per autonome commerciële batch. Geen dubbele dagrun; geen extra batch om een geblokkeerde dagrun te omzeilen.
- Quotummeting: 03:51Z `count 2.160 / remaining 2.840`; run 1+2 (deels gestopt om budget naar de betere arm/ranking te verplaatsen) verbruikten samen 561 calls; run 2b startte 04:07:51Z met `count 2.720 / remaining 2.280` en budget 1.400. Run 2b gebruikte volgens eigen telemetrie **1.154 calls** (881 search + 273 getItem; state 1.163) en stopte met `RATE_LIMIT_OR_QUOTA_ERROR`. Daarna meldde eBay 04:22:50Z `count 5.000/5.000, remaining 0, reset 2026-12-30T08:00:00Z, blocked true`.
- **Afwijking, transparant vastgelegd:** (1) door twee voortijdige stops en herstarts kwam het cumulatieve callverbruik van deze Wave-batch op **1.724 calls** (>1.400); de teller van de runner stelt het budget per invocation in en niet cumulatief over herstarts. (2) Van de sprong 2.720 → 5.000 is 1.116 calls niet toe te rekenen aan de eigen telemetrie van deze runner (eigen verbruik 1.154/1.163); dit kan duiden op gelijktijdig gebruik van dezelfde eBay-appcredentials of tellergedrag. De 400-reserve is daardoor in dit venster niet gehaald. Na de stop zijn **geen verdere live eBay-calls** gedaan; de volgende acquisitie wacht op de reset van 08:00Z. Les voor volgende batches: het batchbudget cumulatief over herstarts in dezelfde batch afdwingen.

## 4. Autonome dagelijkse acquisitie

- **Integratie:** `src/affiliate/CommercialSearchQueues.js` exporteert `noBuyLinkDe1Query`, `isNoBuyLinkDe1PrimaryVisit` en `buildNoBuyLinkDe1Plan`; `scripts/dual_market_affiliate_expansion.mjs` gebruikt in `runNoBuyLinkPhase` bij het eerste bezoek de enkele geformatteerde exacte `de1`-query op `EBAY_DE:DE` (`marketOrder = ['DE']`) en bij latere bezoeken de resterende geplande varianten. De uitvoer rapporteert `no_buy_link_de1_primary_parts`. Quotumgrondslagen, venstergrens, 40%-vloer en 12%-reserve zijn niet gewijzigd; er is geen nieuwe workflow of extra batch toegevoegd.
- **Laatste dagrun (29-12, vóór integratie):** 1.390 calls, 98 nieuwe ACTIVE-aanbiedingen (88 eerste DE, 1 eerste NL), 5 nieuwe unieke koopbare onderdelen; ledgerrecord `PUBLISHED` (PR #576/#577), 5 vensters vastgelegd t/m `2026-12-29T08:00:00Z` (run `52519029210`). 444 calls gingen naar al gecheckpointte onderdelen zonder resultaat; de nieuwe eerste-bezoekstrategie vervangt die brede variantbezoeken.
- **Volgende dagrun:** vensterreset `2026-12-30T08:00Z`. De dagrun start met `de1` als primaire route voor de `NO_BUY_LINK`-fase (verwacht 560–680 calls op verse zero-buy-onderdelen, ongeveer 1 call per onderdeel). Bij de gemeten `de1`-trefkans (21,8% fitment-first) en 6,45 calls per nieuw uniek onderdeel is de verwachting ~90–120 nieuwe unieke onderdelen per dagrun; het resterende gat van 172 onderdelen wordt daarmee in 1–2 dagrunvensters gesloten. Geen extra Wave-batch vóór of naast de dagrun in hetzelfde venster.

## 5. Amazon — correctie en herbeoordeling

### 5.1 `49505100301` (bewezen fout, individueel gecorrigeerd)

- **Bewijs:** de gearchiveerde listing ASIN `B0HN7SMWL3` noemt Nilfisk RE130/RE110/RE100 hogedrukreinigers, merk Moliuoly, zonder enige STIHL-machine. Het onderdeel was in Wave 10R/10S/10T/10U al als `CONFLICT_PARTS` uitgesloten; de Route B-activatie in Wave 10X omzeilde de non-STIHL-controle. Er is geen nieuw bewijs dat hernieuwde activatie rechtvaardigt.
- **Correctie:** uitsluitend deze aanbieding toegevoegd aan het bestaande `data/affiliate/amazon_qa_suspended_offers.json` met 2 individuele QA-schorsingsrijen (`amazon.nl` + `amazon.de`, reden `NON_STIHL_MANUFACTURER_CONFLICT`). Bestand: 10 → 12 rijen; de 10 eerdere Wave 10U-schorsingen zijn ongewijzigd behouden.
- **Effect in productie:** `49505100301` niet meer koopbaar (was NL+DE); Amazon ACTIVE −2, overlay −2, uniek −1. Geen collectieve of onderdeelbrede schorsing; geen versoepeling van bestaand beleid.

### 5.2 Gerichte herbeoordeling (offline)

- **1.482 NEEDS_EVIDENCE-rijen = 613 onderdelen.** Slechts 4 zero-buy-onderdelen resten: `41281400601` (4-pack; alleen multipackbewijs), `11480201205` (titel mist onderdeelnummer), `11330201200` (twee onderdeelnummers op de listing; ambigu) en `00883421006` (werkbroek, geen onderdeel). 11 catalogusonderdelen betreffen officiële kits in NEEDS; 1.025 multipackrijen blijven ongewijzigd (geen nieuw READY-bewijs).
- **41 herstelde complete-machineclassificaties:** 27 unieke onderdelen, alle in productie koopbaar; 41 rijen bevestigd als afgehandeld.
- **Zero-buy-scans:** product-check-archief (9.023 kandidaten) → zero-buy-statussen 1 `READY_FOR_ACTIVATION` + 4 `NEEDS_EVIDENCE`; search-hit-archief → 9 zero-buy-onderdelen met hits (35 hits beoordeeld) → 1 READY. Die ene READY is `11484007100`, al in een eerdere owner-release en individueel QA-geschorst. **0 nieuwe geldige READY-kandidaten voor zero-buy-onderdelen.**
- **Wachtrij na herbeoordeling:** `NEEDS_EVIDENCE 1482`, `READY_FOR_ACTIVATION 0`, `REJECTED 13`, `ACTIVE 4946`, `ALREADY_ACTIVE 2644`. Agent 1 blijft eigenaar van het activatiebeleid (Two-Gate, Route A/B/C, Compatibility First, Activation First, lokale leveringsregels); geen parallelle Amazon-engine en geen Creators API-calls.

## 6. Creators API — gereedheid

- De bestaande `AmazonCreatorsAdapter` is aanwezig met transport/client/source; huidige modus `DISABLED`, bron `SOURCE_UNAVAILABLE`/`MISSING_ENV`.
- Ontbrekende omgevingsvariabelen (alleen namen): `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`, `AMAZON_CREATORS_CREDENTIAL_VERSION`, `AMAZON_CREATORS_PARTNER_TAG_DE`.
- Eigenaarsfeiten: Duitse PartnerNet-account 4 besteld / 3 verzonden; definitieve accountgoedkeuring aangevraagd of in voorbereiding; voor productgegevens via de Creators API geldt daarnaast de eis van 10 kwalificerende verkopen binnen 30 dagen.
- Geen credentials verzonnen, geen API-calls uitgevoerd, geen vertrouwelijke accountgegevens gepubliceerd en geen parallelle engine gebouwd. Zodra goedkeuring en referenties beschikbaar zijn, kan de bestaande adapter direct worden benut.

## 7. Nieuwe affiliatepartners

- **STIHL officieel affiliateprogramma** en **ManoMano Duitsland**: status blijft `NEEDS_AUTHORIZATION` / `PENDING_OWNER_PROGRAM_DATA`; `feed_mapping_ready: true`; geen feed-URL of tracking beschikbaar; **0 activaties, 0 fictieve links**. Zodra de eigenaar programmagoedkeuring en geautoriseerde productgegevens levert, krijgen deze bronnen prioriteit bij onderdelen die nergens koopbaar zijn.

## 8. Meting en acceptatie

| Gevraagde meting | Resultaat |
|---|---|
| Nieuwe unieke koopbare onderdelen | **+256 netto** (8.812 → 9.068): +257 eBay, −1 gecorrigeerde Nilfisk-listing |
| Eerste NL-kooplinks | **+19** (productie; acquisitie 21) |
| Eerste DE-kooplinks | **+256** (productie; acquisitie 257) |
| Nieuwe ACTIVE per leverancier | eBay **+292** (292 add-only records); Amazon **−2** (individuele QA-schorsing `49505100301`, geen nieuwe activaties) |
| Calls per nieuw uniek onderdeel | **6,71** (1.724 / 257); de1 **6,45** (1.509 / 234); de1-de-name 9,35 (215 / 23); fitment-first de1 5,99 (1.163 / 194) |
| Offline herstel vs live acquisitie | offline **0** nieuwe unieke onderdelen (10.746 checkpoints); live **257** nieuwe unieke onderdelen |
| GSC-prioriteitsdekking (top 500) | 296 zonder kooplink, 204 met kooplink (ongewijzigd; 0 verse GSC zero-buy-doelen) |
| Afstand tot 50% | **172 onderdelen** (9.240 − 9.068); dekking **49,07%**; zero-buy 9.412 |
| Resultaat autonome dagrun | 29-12: +5 uniek, 98 ACTIVE, 151 eerste DE, 1 eerste NL, 1.390 calls, `PUBLISHED`; de1 is nu primaire eerste-bezoekroute voor de dagrun van 30-12 (reset 08:00Z) |
| Behoud bestaande aanbiedingen | 0 geldige baseline-onderdelen verloren (alleen bewezen foutieve `49505100301` verwijderd); 257/257 nieuwe onderdelen live; 10 eerdere QA-schorsingen behouden |

**Checks en release:** gerichte tests `tests/wave10y_road_to_50.test.js` 4/4, `tests/wave10u_first_buy_coverage.test.js` 8/8, `tests/wave10m_commercial_coverage_acceleration.test.js` groen, `npm run test:gate` groen, `git diff --check` schoon. PR #578: CI 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`), squash `fc3919f20e59dc2d7fe08ee336f6687ec769173b`, Render-deploy live 2026-12-30T04:38:35Z; productiegegevens opgehaald 04:38:52Z. Geen Codex Review aangevraagd.

## 9. Vervolg tot 50%

- Nog **172 unieke onderdelen** tot 9.240; de verse zero-buy-pool is met 5.388 eligible onderdelen ruim voldoende.
- De volgende dagrun in het venster vanaf `2026-12-30T08:00Z` gebruikt `de1` als eerste-bezoekroute en zet de groei zonder nieuwe onderzoeksronde voort. Bij de gemeten opbrengst is 50% naar verwachting in 1–2 dagrunvensters bereikt.
- Aandachtspunten: cumulatief batchbudget over herstarts afdwingen; onverklaarde quotumconsumptie (1.116 calls) monitoren; 400-reserve en 1.400-batchgrens strikt respecteren; geen extra batch om een geblokkeerde dagrun te omzeilen.

## 10. Bewijsbestanden

- `output/wave10y/prod/buyable_before.json`, `version_before.json`, `buyable_after.json`, `version_after.json`, `wave10y_production_summary.json`
- `output/wave10y/ebay/acquisition_plan.json`, `acquisition_state.json`, `acquisition.json`, `live_checkpoints/` (1.279), `import_selection.json`, `ebay_import_receipt.json`, `quota_before_live.json`, `quota_after_live.json`, logs `live_run1.log`, `live_run2.log`, `live_run2b.log`, `import_run.log`
- `output/wave10y/amazon/reevaluation.json`
- `output/wave10y/partners/readiness.json`
- `output/phase102/PHASE102_EBAY_QUOTA.json`
- `data/affiliate/ebay_offers.json`, `data/affiliate/ebay_evidence_registry.json`, `data/affiliate/amazon_qa_suspended_offers.json`
- `scripts/wave10y_ebay_acquisition.mjs`, `scripts/wave10y_import_ebay.mjs`, `scripts/wave10y_amazon_reevaluation.mjs`, `src/affiliate/CommercialSearchQueues.js`, `scripts/dual_market_affiliate_expansion.mjs`
- `tests/wave10y_road_to_50.test.js`, `tests/wave10u_first_buy_coverage.test.js`, `tests/wave10m_commercial_coverage_acceleration.test.js`, `tests/run_current_production_tests.js`
