# Wave 10E — Autonomous eBay Recovery & First Buy-Link Growth

**Datum:** 2026-12-15
**Agent:** Agent 2 (Wave 10E)
**Uitgangspunt:** `main` op `a767b8c` (coördinatiebestand gemerged)
**Productie:** <https://www.stihldecoder.nl>
**Gemeten productiestand:** 2026-12-15 00:22Z — Amazon **3.574** (NL 1.638 / DE 1.936), eBay **13.650**, unieke koopbare onderdelen NL **7.545**, DE **3.755**, overlay 128 met `overlay_rejected: 0`.

---

## 1. Samenvatting

1. **De eBay-cron van `dual-market-expansion.yml` is nooit afgegaan, en dat is een registratieprobleem van die ene workflow, niet van GitHub, het quotum of de app.** De cron staat sinds **13-12-2026 11:55Z** op `main`, de workflow is `active`, GitHub Actions staat aan, en de andere geplande workflows van dezelfde repository startten die dag wel op tijd (GSC 14-12 22:04Z, DE evidence refresh 14-12 21:09Z). Er is dus **geen enkele** run met `event: schedule` geweest sinds de cron bestond.
2. **De structurele oplossing is een eigen scheduler-workflow**: `.github/workflows/ebay-daily-dispatch.yml` draait elke 30 minuten en start de dagrun alleen als het huidige quotumvenster na 08:30Z nog **geen enkele** run heeft. Een werkende cron en de watchdog kunnen dus nooit twee batches in één venster starten.
3. **De dagrun zelf werkt.** De handmatige run van 14-12 12:06Z leverde **87 eerste kooplinks** (84 DE, 3 NL) bij **654 API-calls**: **7,52 calls per eerste kooplink**. Die run werd alleen niet automatisch gepubliceerd: de auto-merge stopte op `node-contract-tests` en PR #382 is daarna handmatig gemerged.
4. **Waar de volgende groei zit is nu per onderdeel gemeten**: 10.935 catalogusonderdelen hebben **geen enkele** directe kooplink, 2.889 koopbare onderdelen hebben **geen Duitse** kooplink, en 5.367 koopbare onderdelen hebben eBay zonder Amazon. De querylijst voor de volgende eBay-run staat op prioriteit klaar.
5. **Er is niets geactiveerd en geen regel gewijzigd.** Deze wave levert de scheduler, de meting, de querylijst en 267 bewijsrijen aan Agent 1. De centrale matchingregels, `TwoGateVerifier` en de eigenaarreleases zijn niet aangeraakt.

---

## 2. Afbakening met Agent 1

| Onderdeel | Eigenaar | Wat Wave 10E deed |
|---|---|---|
| Amazon-matchingbeleid, Route A/B/C, `TwoGateVerifier` | Agent 1 | **niet gewijzigd** |
| Herbeoordeling van de 338 ASIN-relation-rijen | Agent 1 | niet uitgevoerd; 267 rijen opnieuw gerangschikt aangeleverd |
| Eigenaarreleases (max. 15) | Agent 1 | geen releasedocument gemaakt |
| eBay-dagrun, scheduler, bewijsverrijking, kennisbank | Agent 2 | **wel** (§3–§7) |
| Nieuwe kennisbank | — | niet gebouwd; bestaande verificatie hergebruikt (§6) |

---

## 3. Oorzaak van blokkade B8 (eBay-schedule)

De opdracht vraagt de oorzaak, niet een omweg. Daarom is elk denkbaar onderdeel apart gecontroleerd.

| Controle | Uitkomst | Bron |
|---|---|---|
| Cron in de workflow | `30 8 * * *`, `42 11 * * *`, `47 14 * * *` | bestand op `main` |
| Sinds wanneer staat er een cron op `main` | sinds **13-12 11:55Z** (één regel), sinds **14-12 12:30Z** drie regels | `git log -S "cron:"` |
| Workflowstatus | `active` | GitHub workflows-API |
| GitHub Actions ingeschakeld | `enabled: true`, `allowed_actions: all` | Actions-permissies-API |
| Runs van deze workflow | **11**, alle elf `workflow_dispatch` | runs-API |
| Runs met `event: schedule` | **0** | runs-API |
| Verwachte momenten die zijn verstreken | 14-12 **08:30Z** (cron bestond al 20 uur) en 14-12 **14:47Z** | berekend uit de cron en de git-historie |
| Andere geplande workflows | GSC **wel** 14-12 22:04Z, DE evidence refresh **wel** 14-12 21:09Z | runs-API |
| GitHub App-preflight in de laatste run | **geslaagd** (stap 6, 12:06:19Z) | joblog run `49282221888` |
| `concurrency` | groep `affiliate-ebay-quota-shared`, `cancel-in-progress: false`; een geblokkeerde run zou als `queued` zichtbaar zijn — die is er niet | workflow + runs-API |
| Dagrun-guard en ledger | werken; de guard beslist per venster en de ledger is gevuld | `scripts/check_daily_ebay_run_guard.mjs`, `src/affiliate/DailyRunLedger.js` |
| Quotumcoördinatie | quotum na de run 630/5.000, reserve 400 gerespecteerd | `output/dual-market/DUAL_MARKET_REPORT.json` |

**Conclusie.** De scheduler van GitHub werkt in deze repository; de registratie van déze ene workflow levert geen scheduled run op. Er is geen aanwijzing voor een quotum-, App-, concurrency- of ledgerprobleem: de App-preflight slaagde in dezelfde workflow, en de guard/ledger zijn pas relevant nadat een run bestaat. Wat er precies in GitHub's scheduler misgaat is van buiten niet in te zien; daarom is het niet "opgelost" door te wachten, maar door de planning los te koppelen van die ene registratie.

De 08:30Z-run van **15-12** was op het moment van dit rapport nog niet verstreken (00:2xZ). Deze wave wacht daar niet op en claimt die run dus ook niet als bewijs.

---

## 4. Werkelijke oplossing: dispatch-watchdog

| Onderdeel | Bestand |
|---|---|
| Workflow met eigen cron `*/30 * * * *` | `.github/workflows/ebay-daily-dispatch.yml` |
| Beslislogica (puur, getest) | `src/affiliate/EbayDispatchWatchdog.js` |
| Uitvoering (leest runs, dispatcht) | `scripts/ebay_daily_dispatch_watchdog.mjs` |
| Tests | `tests/wave10e_ebay_dispatch_watchdog.test.js` (6) |

De watchdog beslist streng:

1. **Vóór 08:30Z** van het venster: nooit dispatchen (`BEFORE_PRIMARY_SLOT`).
2. **Een run in het venster die loopt**: niets doen (`RUN_IN_PROGRESS`).
3. **Een run in het venster die klaar is** — geslaagd, mislukt of geannuleerd: niets doen (`WINDOW_ALREADY_HAS_RUN`). Een mislukte run wordt dus niet in een lus herhaald en het dagelijkse quotum wordt niet dubbel gebruikt.
4. **Geen run in het venster**: één dispatch met het bestaande begrensde budget (`budget=1400`), `force_run=false`, `create_pr=true`, `auto_merge_after_ci=true`.

De drie bestaande cronregels blijven staan. De `concurrency`-groep van de dagrun (`cancel-in-progress: false`) zorgt dat een gelijktijdige cron- en watchdogstart in de wachtrij komt, waar de bestaande guard hem zonder API-calls laat afvallen.

---

## 5. Bewijs van autonome uitvoering

Wat **vastgesteld** is:

- De watchdog-workflow is een nieuwe, aparte workflow met een eigen cronregistratie; de elf bestaande runs van de dagrun zijn niet meer de enige bron van planning.
- De beslislogica is met 6 tests vastgelegd, inclusief de drie gevallen waarin **niet** gedispatcht mag worden.
- De eerste geplande momenten van de watchdog zijn elk half uur (`:00` en `:30`), dus de eerstvolgende observatie volgt binnen 30 minuten na de merge.

Wat **niet** vastgesteld is op het moment van schrijven, en daarom ook niet als geslaagd gerapporteerd:

- een daadwerkelijk uitgevoerde `event: schedule`-run van de watchdog;
- de dispatch van 15-12 08:30Z en de publicatie daarvan.

Deze wave meldt die twee pas als ze in de runlijst staan. Een handmatige inhaalrun is geen bewijs van autonome planning en is hier ook niet als bewijs gebruikt.

---

## 6. Eerste koopmogelijkheden — gemeten

Bron: `/api/database-monitor/buyable-parts.json` (`marketplace_by_part`) en `/api/database-monitor/coverage.json`, 15-12 00:2xZ. Uitvoer: `output/wave10e/wave10e_growth_priorities.json` en `.md`.

### 6.1 Dekking per marktplaatscombinatie

| Markten met een directe kooplink | Onderdelen |
|---|---:|
| `ebay.nl` | 2.688 |
| `ebay.de` + `ebay.nl` | 1.453 |
| `ebay.de` | 1.226 |
| `amazon.de` + `amazon.nl` | 903 |
| `amazon.de` | 382 |
| `amazon.nl` | 187 |
| `amazon.de` + `amazon.nl` + `ebay.de` + `ebay.nl` | 172 |
| `amazon.de` + `amazon.nl` + `ebay.nl` | 127 |
| `amazon.nl` + `ebay.de` | 97 |
| overige combinaties (6) | 328 |

### 6.2 Eerste-koopgaten

| Gat | Onderdelen |
|---|---:|
| Catalogusonderdelen zonder **enige** directe kooplink | **10.935** |
| Koopbare onderdelen zonder **Duitse** kooplink | **2.889** |
| Koopbare onderdelen zonder Nederlandse kooplink | 1.658 |
| eBay zonder Amazon | **5.367** |
| Amazon zonder eBay | 1.472 |
| Beide providers | 706 |

De catalogus telt 18.480 onderdelen en 7.545 daarvan hebben een kooplink. De 10.935 zonder kooplink zijn de scherpste eerste-koopkans; 1.452 daarvan horen bij een GSC-prioriteitsmodel.

### 6.3 GSC-modellen met de grootste kloof

| Model | Tier | Onderdelen | Met kooplink | Gat |
|---|---|---:|---:|---:|
| MS 362 | P2 | 389 | 280 | **109** |
| MS 261 | P1 | 358 | 266 | **92** |
| MS 201 | P1 | 303 | 222 | **81** |

### 6.4 Querylijst voor de volgende eBay-run

`output/wave10e/wave10e_first_buy_part_queue.json` — 13.824 onderdelen in de eigenaarorde, 1.500 daarvan geleverd:

| Kenmerk | Onderdelen |
|---|---:|
| Geen enkele kooplink | 10.935 |
| Wel NL, geen DE | 2.889 |
| GSC-prioriteitsmodel | 1.452 |
| Onderhoudsonderdeel | 168 |
| Reparatieonderdeel | 538 |
| Servicekit | 0 |

De dagrun gebruikt deze volgorde nu echt: `scripts/dual_market_affiliate_expansion.mjs` sorteert de DE-gap-query met `sortByFirstBuyRank()` en meldt `first_buy_queue_parts_matched` in het rapport. De lijst **herordent** alleen; hij voegt geen onderdeel toe en versoepelt geen poort.

---

## 7. Opbrengst per API-call

Gemeten uit de laatste dagrun (`output/dual-market/DUAL_MARKET_REPORT.json`, 14-12 12:06Z):

| Meetpunt | Waarde |
|---|---:|
| Nieuwe eerste kooplinks | **87** |
| waarvan eerste DE-kooplink | 84 |
| waarvan eerste NL-kooplink | 3 |
| eBay Browse API-calls | 654 |
| **Calls per eerste kooplink** | **7,52** |
| Eerste kooplinks per 1.000 calls | 133 |
| Quotum na de run | 630 / 5.000 |
| Reserve gerespecteerd | ja (400) |

Dat is de meetlat voor de volgende run: een lagere waarde dan 7,52 betekent winst in plaats van meer aanbiedingen op onderdelen die al verkopen.

---

## 8. Merk- en fabrikantnummerbewijs (B5, B6, B7)

Wat deze wave **niet** doet: bewijs verzinnen, GTIN's afleiden uit een Amazon-pagina, of een ontbrekende GTIN als afwijzingsgrond gebruiken.

| Bewijsgat | Stand | Wat Wave 10E oplevert |
|---|---|---|
| `BRAND_NOT_VERIFIABLE` | 4.911 kandidaten | geen nieuw merkbewijs; wel de 267 rijen opnieuw gerangschikt zodat Agent 1 eerst de onderdelen met een eerste koopkans beoordeelt |
| `MISSING_BRAND` | 1.628 kandidaten | idem |
| GTIN | 211 unieke, 0 conflicten, 0 in de kennisbank | ongewijzigd; de keten blijft gesloten zonder onafhankelijke bron |
| Fabrikantnummer | waargenomen in 7 van 9.023 archiefrijen | ongewijzigd; blijft het tweede bewijsgat |
| Meerder ASIN's per onderdeel | 2.033 onderdelen | hergebruikt, niet opnieuw geëxtraheerd |

**Aan Agent 1 geleverd:** `output/wave10e/wave10e_candidate_delivery.json` — 267 rijen op 251 onderdelen in het bestaande eigenaarsformaat, met per rij de nieuwe velden `growth_coverage`, `growth_flags` en `primary_priority`. Van die rijen zijn 3 eBay-zonder-Amazon en 12 NL-zonder-DE; de rest heeft al een kooplink en is daarom lager gerangschikt.

---

## 9. Kennisbank — hergebruikt, niet herbouwd

| Controle | Uitkomst | Bron |
|---|---|---|
| Verificatierun | `49409200743` | bestaand |
| Status | `READY` | bestaand |
| Manifestbestanden | 16 | bestaand |
| Evidencerecords | 4.749 (1.720 bruikbaar) | bestaand |
| OEM-nummers | 151 (als `UNVERIFIED_SOURCE_FACT`) | bestaand |
| Modelrelaties | 302 | bestaand |
| GTIN's | 0 | bestaand |
| Documentaire fitments in de repository | **279** | `data/knowledge_bank_supplemental.json` |
| Onderdelen buiten de catalogus | 88 | idem |
| Nieuwe extractie in deze wave | **nee** | — |
| eBay-calls in deze wave | **0** | — |

De kennisbankrelaties worden dus gebruikt waar ze al in de keten zitten (`ProductIdentityIndex`-import als bronfeit) en niet opnieuw geëxtraheerd. Een bronfeit activeert niets.

---

## 10. Groeidoelen

| Doel | Stand 00:22Z | Afstand | Wat nodig is |
|---|---:|---:|---|
| 4.000 unieke koopbare onderdelen DE | 3.755 | **245** | eerste DE-kooplinks; 2.889 koopbare onderdelen wachten daarop |
| 5.000 DE (tweede doel) | 3.755 | 1.245 | idem, meerdere dagruns |
| 8.000 unieke koopbare onderdelen NL | 7.545 | **455** | eerste NL-kooplinks |
| 10.000 NL (tweede doel) | 7.545 | 2.455 | idem |
| 15.000 ACTIVE eBay-aanbiedingen | 13.650 | **1.350** | werkende dagrun (nu structureel geregeld) + quotum |

---

## 11. Resterende blokkades

1. **De eerste geplande watchdog-run moet nog worden waargenomen.** De oplossing staat klaar en is getest; het bewijs volgt uit de runlijst.
2. **Auto-publicatie van een dagrun is één keer gestopt** op `node-contract-tests` (PR #382, 14-12 12:20Z). Die run is daarna handmatig gemerged. De volgende dagrun moet aantonen dat de auto-merge nu wel doorkomt; dat is niet opnieuw getest in deze wave.
3. **10.935 catalogusonderdelen zonder kooplink**: de eBay-zoekopdracht per onderdeel is de enige route zonder nieuwe bron.
4. **Geen Creators API, SiteStripe-bestand of leveranciersfeed** (B1–B3): geen nieuwe ASIN's, GTIN's of MPN's.
5. **Geen beheerstoegang tot Render** (B4): de runtime-store en het ledger zijn alleen via de publieke coverage-API te lezen.
6. **Merkgat en MPN-gat blijven** (B5, B7): zonder nieuwe bron niet op te lossen.
7. **Servicekits**: 0 onderdelen in de catalogus dragen een servicekit-sectie, dus prioriteit 5 levert voorlopig niets.

---

## 12. Release

| Onderdeel | Waarde |
|---|---|
| Branch | `freebuff/3bf727302c64121fb383f69f` |
| Nieuwe bestanden | `src/affiliate/EbayDispatchWatchdog.js`, `src/affiliate/GrowthPriority.js`, `scripts/ebay_daily_dispatch_watchdog.mjs`, `scripts/wave10e_growth_priority_delivery.mjs`, `.github/workflows/ebay-daily-dispatch.yml`, 2 testbestanden, `output/wave10e/*` |
| Gewijzigd bestand | `scripts/dual_market_affiliate_expansion.mjs` (alleen de sortering van de DE-gap-query) |
| Lokale checks | `node --check` (4 bestanden), 13 nieuwe tests, `npm run test:gate`, `git diff --check` |
| CI | volgt bij de merge (§13) |
| Merge-methode | squash, geen bypass, geen Codex Review |

---

## 13. Productievalidatie

Wordt na de deploy ingevuld met de echte meting: `/api/version`, `/api/database-monitor/coverage.json` en een HTTP-controle van `/database-monitor/`. Deze wave publiceert of verwijdert geen aanbieding, dus de verwachting is dat Amazon, eBay, NL en DE gelijk blijven.
