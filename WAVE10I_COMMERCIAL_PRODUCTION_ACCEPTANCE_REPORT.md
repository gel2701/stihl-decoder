# Wave 10I — Commercial Production Acceptance

**Datum:** 2026-12-24 (UTC)
**Agent:** Agent 2 (Wave 10I)
**Branch:** `freebuff/wave10i-commercial-acceptance` vanaf `main` `4aa2cdd246274d3c7dc75b15159a6e8072b82453`
**Status:** root cause van de falende autonome dagrun gevonden en verholpen; 24 niet-gepubliceerde eBay.de-aanbiedingen bewaard; 500 Amazon-kandidaten afgestemd en aan Agent 1 aangeboden; productie groei tot nu toe volledig van Agent 1.
**Release:** PR #497 (head `3fb9e6cc2be0de3fa2b23bf1fcfac65392e13a77`), CI 10/10 groen, squash `93e51317dd927b835efac8210c9d836435e8017f`; productie live 2026-12-24T22:44:54Z, verificatie 22:45:12Z `overall_passed: true`.

## 1. Samenvatting en eerlijke status

- De autonome commerciële dagrun van Agent 2 faalt sinds **17 december 2026** iedere dag met dezelfde fout: `ReferenceError: isCoverageFresh is not defined` in `scripts/dual_market_affiliate_expansion.mjs` (regel 1177, `runNlQueuePhase`). Wave 10H voegde de aanroepen toe maar niet de import uit `src/affiliate/CommercialSearchQueues.js`.
- De dagrun van **17-12 08:30 UTC bestond niet**: GitHub-cron liep vertraagd. De watchdog startte om 15:00:17Z een `workflow_dispatch`-run `50082599021` (run #21, `main` `e561fdf0`). Die run faalde om 15:03:35Z in stap 10; PR, CI, merge en deploy (stap 17) zijn overgeslagen.
- **Live groei door Agent 2 in deze wave: 0 nieuwe ACTIVE-aanbiedingen, 0 nieuwe unieke koopbare onderdelen, 0 eerste NL/DE-kooplinks, 0 extra GSC-modeldekking.** De run crashte vóór publicatie en vóór de queue-fasen; er is geen dubbele of geforceerde batch gestart.
- De gefaalde run had in zijn artefact wél **24 nieuwe ACTIVE `EBAY_DE`-aanbiedingen** (23 onderdelen) en **636 gewijzigde aanbiedingen** (o.a. 615 NL-aanbiedingen met DE-verzendbewijs). Deze zijn niet in `main` of productie gekomen en compact bewaard in `output/wave10i/wave10i_lost_offers_preserved.json`.
- **Fix:** één regel toegevoegd aan het bestaande importblok van `scripts/dual_market_affiliate_expansion.mjs` (`isCoverageFresh`). Regressietest toegevoegd die elke gebruikte `CommercialSearchQueues`-export tegen de import controleert, plus eenheidstests voor `isCoverageFresh`, budgetgrenzen en de bewijsartefacten. De nieuwe test is geregistreerd in `tests/run_current_production_tests.js`, zodat CI hem daadwerkelijk draait.
- **Amazon-overdracht:** de 500 Wave 10H-kandidaten zijn afgestemd: 199 `READY_FOR_ACTIVATION` staan vooraan, 301 `NEEDS_EVIDENCE` hebben een concrete volgende bewijsstap. Overlap met eerdere leveringen (31 rijen met Wave 10D), bestaande ACTIVE-aanbiedingen, productiedekking, geverifieerde documenten versus `UNVERIFIED_CURATED` en alternatieve ASIN's zijn vastgelegd. Agent 1 blijft eigenaar van matching en activatie; er is niets geactiveerd en geen Creators API gebruikt.
- **Productiestand 2026-12-24 22:26Z** (commit `4aa2cdd2`): **18.877 ACTIVE** (Amazon 3.600 / eBay 15.277), **8.426 unieke koopbare onderdelen**, NL 7.731 / DE 4.517. Sinds de Wave 10H-nulmeting (16-12 22:46Z) is dat **+1.627 ACTIVE en +880 unieke koopbare onderdelen**, volledig toe te schrijven aan Agent 1.

## 2. Synchronisatie

- Branch `freebuff/wave10i-commercial-acceptance` is gemaakt vanaf en bijgewerkt naar `origin/main` `4aa2cdd246274d3c7dc75b15159a6e8072b82453` ("Onderhoud: Care & Clean Kit en VarioClean op kettingzaagpagina's (#496)").
- Gelezen: `AGENTS.md`, `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md`, `WAVE10H_LIVE_COMMERCIAL_ACCELERATION_REPORT.md`, `src/affiliate/CommercialSearchQueues.js`, `src/affiliate/WorkflowCoordinator.js`, `scripts/dual_market_affiliate_expansion.mjs`, de runlogs en artefacten van 17-12 en 24-12, het main-ledger en de productiesnapshot.
- Agent 1-bestanden (Amazon-matching, `TwoGateVerifier`, registry, eBay-store `data/affiliate/ebay_offers.json`) zijn niet gewijzigd. Geen Codex Review. Geen nieuwe infrastructuur gebouwd.

## 3. Live eBay-dagrun — meting 17 december en vervolg

### 3.1 Trigger, run-ID en uitvoering

| Meetpunt | Waarde |
|---|---|
| Venster | 2026-12-17T08:00:00Z (geplande run vanaf 08:30 UTC) |
| Run om 08:30 UTC | **niet uitgevoerd** (GitHub-cron vertraagd) |
| Eerdere watchdog | run `50003086043` (07:42Z): venster 16-12, `WINDOW_COMMERCIAL_COMPLETED`, `should_dispatch: false` |
| Watchdog vóór dispatch | run `50082497937`, job `154406803925`; besluit 15:00:17Z: `should_dispatch: true`, reason `NO_RUN_IN_WINDOW` |
| Gestarte dagrun | **run `50082599021`** (run #21), job `154407157230`, event `workflow_dispatch`, `main` `e561fdf0`, gestart 15:00:20Z |
| Uitkomst | **FAILED** om 15:03:35Z; stap 10 faalde; PR/CI/merge/deploy (stap 17) overgeslagen |
| Fout | `ReferenceError: isCoverageFresh is not defined` — `runNlQueuePhase` (`scripts/dual_market_affiliate_expansion.mjs:1177:7`) ← `runQueuePhase` (`:1679:13`) ← `main` (`:1698:11`) |
| Run-ledger in artefact | `outcome: FAILED`, `reason: FAILED_BEFORE_PUBLICATION`, `live_api_calls: null`, `records_in_ledger: 4`, `window_start_utc: 2026-12-17T08:00:00Z` |
| Main-ledger | 3 records t/m 16-12; de gefaalde run is niet op `main` gecommit |

Vervolgruns op 17-12 (`50086465192` 15:18Z, `50112375974` 17:20Z, `50136758060` 19:19Z) zijn idempotent overgeslagen met `GUARD_RUN_FAILED_WITHOUT_LEDGER` (0 calls, 0 artefacten, geen PR). Daarna faalde iedere dag een nieuwe run met exact dezelfde fout: `50265779220` (18-12), `50477106541` (19-12), `50636552915` (20-12), `50762641525` (21-12), `51099797347` (22-12), `51288684707` (23-12) en `51547521458` (24-12 08:39:30Z, job `159311236009`). Watchdogrun `51547447936` (job `159310982479`) startte de run van 24-12 met `NO_RUN_IN_WINDOW`. **Er is geen dubbele of geforceerde batch gestart.**

### 3.2 Gevraagde runmetrieken

| Meetpunt | Gemeten resultaat |
|---|---|
| API-verbruik per zoekwachtrij | **NIET MEETBAAR**: crash in `runNlQueuePhase` vóór de queue-fasen en vóór ledger-persist; `live_api_calls: null`; geen zoekhistorie weggeschreven |
| Bewijs vóór crash | seller-sweep (10%) en direct-DE (5%) liepen wél; bovengrens **210 calls** (15% van batchmaximum 1.400) vóór de eerste queue-aanroep |
| Quotum | Phase 124 eindigde 17-12 09:09Z op 2.830 remaining; meting Phase 125 op 18-12 01:41Z: 2.500 remaining (delta 330). Door ontbrekende `live_api_calls` niet exact aan deze run toe te wijzen; **niet als exact verbruik gerapporteerd** |
| Nieuwe ACTIVE-aanbiedingen (gepubliceerd) | **0**; in het artefact staan 24 nieuwe ACTIVE `EBAY_DE`-aanbiedingen (23 onderdelen) die nooit zijn gepubliceerd |
| Eerste NL-kooplinks | **0** |
| Eerste DE-kooplinks | **0** (gepubliceerd) |
| Nieuwe unieke koopbare onderdelen | **0** |
| Extra GSC-modeldekking | **0** |
| Calls per nieuwe koopmogelijkheid | **NIET MEETBAAR** (0 gepubliceerd, calls niet vastgelegd) |
| Automatische PR, CI, merge, deployment | **geen** (stap 17 overgeslagen) |
| Werkelijk zichtbare kooplinks uit deze run | **0**; de 24 offers bestaan alleen in het artefact |

### 3.3 Artefactanalyse van run 50082599021

| Meetpunt | Waarde |
|---|---:|
| Aanbiedingen vóór → na | 11.285 → 11.309 |
| Nieuw | **24** (alle `EBAY_DE`, alle `ACTIVE`, 23 onderdelen; o.a. `42831958220`, `11444004704`, `00008933706`, `11400801630`, `42411201800` 2×) |
| Gewijzigd | **636** (615 `EBAY_NL` met `shipping_evidence_de`/`last_shipping_verified_de`, 32 `ships_to_de` true, 22 `shipping_status_de`, 21 `de_activation`; 66 `affiliate_url_de`) |
| Verwijderd | 0 |
| `coverage.json` | identiek aan main (crash vóór persist) |

Huidige overlap van de 24 offers met productie (2026-12-24): 7 exacte offer-keys staan in de main-store; alle 23 unieke onderdelen zijn al ACTIVE op de main-store; 15 unieke onderdelen (16 offers) hebben nu DE-dekking; **8 onderdelen missen iedere DE-dekking** (`00008933706`, `11460302002`, `96400031600`, `11191628915`, `92272160600`, `00009975523`, `00007047400`, `11060291210`); 13 onderdelen hebben een `ebay.de`-providerdekking, 10 niet. De offers zijn niet handmatig geïmporteerd (Agent 1 bezit publicatie; geen geforceerde batch) en staan bewaard in `output/wave10i/wave10i_lost_offers_preserved.json`.

**Zichtbare kooplinks op onderdeelpagina's (steekproef 2026-12-24 22:26Z):** `/onderdeelnummer/00008933706/` (HTTP 200) toont 6 sponsored links, waaronder een directe eBay.nl-itemlink (`278066430095`) en Amazon-zoekfallbacks; `/de/ersatzteil/00008933706/` (HTTP 200) toont 2 sponsored links die beide zoekfallback zijn (`ebay.de/sch`, `amazon.de/s?k`) en **geen directe kooplink**. Dit bevestigt dat de verloren `EBAY_DE`-offers niet zichtbaar zijn geworden op de DE-pagina.

## 4. Optimalisatie op werkelijke resultaten

- **Concreet gemeten probleem:** de dagrun faalde iedere dag op één ontbrekende import (`isCoverageFresh`). Alleen dat is opgelost; er zijn geen routegewichten, prioriteiten, budgetten of matchingregels aangepast zonder route-opbrengstmeting (die ontbreekt omdat de run vóór de queue-fasen crashte).
- **Fix:** `isCoverageFresh` toegevoegd aan het bestaande importblok uit `../src/affiliate/CommercialSearchQueues.js`. Aanroepen staan nu op regels 662, 1069, 1178, 1179 en 1413.
- **Behoud van grenzen:** quotumlimiet 5.000, veiligheidsreserve 400 en batchmaximum 1.400 (`MAX_BATCH_BUDGET_CALLS = 1400`) zijn ongewijzigd en met tests vastgelegd; onbekend quotum geeft nog steeds `QUOTA_UNKNOWN` met budget 0 en 400 remaining geeft `RESERVE_PROTECTED`.
- **Voorrang en herhaling:** bestaande prioriteit (eerste koopmogelijkheid → eerste NL/DE-link → GSC → onderhoud/reparatie → extra) en cooldown/zoekhistorie zijn niet versoepeld; de cooldownfunctie `isCoverageFresh` is nu daadwerkelijk beschikbaar in het script. Bestaande zoekhistorie en bewijs zijn niet gewist of opnieuw bevraagd.
- **CI-gat gedicht:** de bestaande `tests/wave10*`-suites stonden niet in `tests/run_current_production_tests.js`; de nieuwe regressiesuite `tests/wave10i_commercial_production_acceptance.test.js` is toegevoegd aan de shardrunner, zodat de importregressie in CI wordt beschermd.

## 5. Amazon-overdracht — 500 kandidaten afgestemd met Agent 1

Bron: `output/wave10h/wave10h_candidate_delivery.json`; verwerkt in `output/wave10i/wave10i_amazon_handoff_500.json`. Agent 1 blijft eigenaar van Amazon-matching en activatie; `matching_policy_changed: false`, `activation_performed: false`, `amazon_creators_api_used: false`.

| Meetpunt | Waarde |
|---|---:|
| Rijen / unieke onderdelen / unieke ASIN's | 500 / 294 / 466 |
| `READY_FOR_ACTIVATION` (voorrang, eerst geordend) | **199** |
| `NEEDS_EVIDENCE` (met volgende bewijsstap) | **301** |
| `amazon.nl` / `amazon.de` | 98 / 402 |
| Rijen met alternatieve ASIN's (totaal aantal ASIN's) | 325 (1.148) |
| Overlap Wave 10D (400 rijen) | **31 exacte rijen** (29 READY, 2 NEEDS); 43 gedeelde onderdelen |
| Overlap Wave 10E / 10F / 10G (zelfde 267 rijen) | 0 exacte rijen; 43 gedeelde onderdelen met elk |

**Reeds bestaande ACTIVE-aanbiedingen en productiedekking (2026-12-24):**

| Meetpunt | Waarde |
|---|---:|
| Registry ACTIVE-aanbiedingen (bron) | 3.446 |
| Exacte ASIN+marktplaats al ACTIVE in registry | 157 (READY 138, NEEDS 19) |
| Onderdeel+marktplaats al ACTIVE in registry | 236 |
| ASIN al ACTIVE op enige marktplaats | 191 |
| READY die eerst runtime-overlaycontrole nodig hebben (niet exact in registry) | 61 |
| Productiedekking voor de rij-marktplaats | 257 |
| Productiedekking voor enige Amazon-marktplaats | 353 |
| Geen Amazon-dekking | 147 rijen / 56 onderdelen (alle NEEDS) |
| READY al gedekt in productie voor de rij-marktplaats | **199 / 199** |
| NEEDS zonder enige koopoptie in productie | 28 rijen / 14 onderdelen |

De runtime-overlay (`amazon_active_overlay.json`, 154 aanbiedingen in productie) leeft alleen op Render en is lokaal niet per ASIN in te zien; daarom staat bij iedere rij `runtime_overlay_check_required: true`. **Voorrang voor READY:** alle 199 READY staan vóór de 301 NEEDS; 138 zijn al exact ACTIVE in de registry, 61 vragen een overlaycontrole vóór activatie. Omdat 199/199 READY al productiedekking hebben op hun marktplaats, zit de meeste nieuwe commerciële waarde in de **147 NEEDS-rijen (56 onderdelen) zonder Amazon-dekking**, waarvan 28 rijen / 14 onderdelen nog helemaal geen koopoptie hebben.

**Bewijskwaliteit — onderscheid geverifieerd document vs `UNVERIFIED_CURATED`:**

| Klasse | Rijen |
|---|---:|
| `VERIFIED_DOCUMENT` (documentaire fitments met `DOCUMENTARY_CORROBORATION` en/of `OFFICIAL_SOURCE_VERIFIED`) | **7** (6 READY + 1 NEEDS) |
| `UNVERIFIED_CURATED` (o.a. `official_parts_documentation` met status `UNVERIFIED_CURATED`, of gecureerde fitmentwaarnemingen sparepartsworld/ghs) | **465** |
| `STRUCTURAL_OR_ARCHIVE_ONLY` (catalogus-, supersessie-, alternatieve-ASIN- of archiefwaarneming) | **27** |
| `NO_ENRICHMENT` | **1** |

- Documentaire fitments (`proof_status: DOCUMENTARY_CORROBORATION`): 6 rijen, alle READY (`07811201117`, `56050071027`, `11108934000`, `56050071000`, `56050071028`, `56050071029`).
- Officiële onderdelendocumentatie: 9 rijen = **8 `UNVERIFIED_CURATED`** + **1 `OFFICIAL_SOURCE_VERIFIED`** (`42410074100`, STIHL Service Kit Manual 0458-007-0036, NEEDS).
- `UNVERIFIED_CURATED` is uitdrukkelijk **geen** geverifieerd document en telt niet als documentbewijs.
- **Hergebruik:** iedere rij heeft `evidence_reuse.reuse_existing_evidence: true`; bestaand bewijs wordt niet opnieuw gecontroleerd, alleen `evidence_missing` wordt aangevuld.
- **Alternatieve ASIN's:** alle 325 rijen met alternatieven behouden de volledige lijst; ontbrekende onafhankelijke ASIN-vermelding is nergens als afkeuring behandeld (`missing_independent_asin_is_not_rejection: true`).

**Next steps voor de 301 `NEEDS_EVIDENCE`-rijen (per reden):**

| Reden | Rijen | Volgende bewijsstap |
|---|---:|---|
| `BRAND_NOT_VERIFIABLE` | 204 | Merk bewijzen vanuit bestaande listing-/fabrikantbron; merkevidence aanvullen |
| `MISSING_BRAND` | 39 | Merkinformatie aanvullen uit bestaande listing-/archiefbron |
| `AMBIGUOUS_MULTIPLE_PART_NUMBERS` | 25 | Exact canoniek onderdeelnummer in titel/MPN bevestigen; documentgebonden fitment toevoegen |
| `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART` | 22 | Onderdeelnummer in titel/MPN bevestigen; beschrijvingsvermelding niet als titelbewijs hergebruiken |
| `AMBIGUOUS_KIT_OR_ASSEMBLY` (`REPAIR_KIT` 4, `SERVICE_KIT` 1, `TUNE_UP_KIT` 1) | 6 | Samenstelling kit vaststellen; niet als los onderdeel activeren zonder setbewijs |
| `NO_DELIVERY_FACT` | 2 | Leveringsfeiten voor de bestemming (DE/NL) vastleggen |
| `TITLE_MISSING_PART_NUMBER` | 2 | Onderdeelnummer in titel/MPN bevestigen |
| `NL_DESTINATION_NOT_EVIDENCED` | 1 | NL-leveringsbewijs vastleggen |

Elke NEEDS-rij bevat daarnaast zijn eigen `reasons`, `evidence_missing`, `evidence_filled` en `agent1_next_step`.

## 6. Resultaten en commerciële groei

### 6.1 Productiestand en groei sinds de Wave 10H-nulmeting

| Meetpunt | 16-12 22:46Z (nulmeting) | 24-12 22:26Z (nu) | Delta |
|---|---:|---:|---:|
| ACTIVE-aanbiedingen totaal | 17.250 | **18.877** | **+1.627** |
| eBay ACTIVE | 13.654 | 15.277 | +1.623 |
| Amazon ACTIVE | 3.596 | 3.600 | +4 |
| Unieke koopbare onderdelen | 7.546 | **8.426** | **+880** |
| NL-koopbaar | 7.546 | 7.731 | +185 |
| DE-koopbaar | 3.755 | 4.517 | +762 |

Aanvullend op 24-12 22:26Z: beide markten 3.822, NL-only 3.909, DE-only 695; Amazon registry 3.579 + overlay 154 (0 afgekeurd, 0 duplicaten); eBay store 15.277 ACTIVE (13.808 direct gepubliceerd); GSC-prioriteitsmodellen 20/20 buyable; GSC-top500 zonder kooplink 315 (Fase 139, niet gedaald door de gefaalde dagruns). Dispatcher: `enabled: false`, `DISPATCHER_DISABLED` (eigenaar moet `EBAY_DAILY_DISPATCH_ENABLED=true` en `EBAY_DAILY_DISPATCH_TOKEN` op Render zetten).

### 6.2 Commerciële groei per agent (afzonderlijk)

| Agent | Nieuwe ACTIVE-aanbiedingen | Nieuwe unieke koopbare onderdelen | Eerste NL/DE-kooplinks | Extra GSC-dekking | Toelichting |
|---|---:|---:|---:|---:|---|
| **Agent 1** | **+1.627** (eBay +1.623, Amazon +4) | **+880** | NL +185, DE +762 | 315 GSC-top500 zonder kooplink over (Fase 139) | Eigen live runs, ledger-recovery en eigenaarreleases in Fases 121–139; deze wave heeft Agent 1-werk niet gewijzigd |
| **Agent 2** (autonome dagruns) | **0** | **0** | 0 | 0 | Dagruns 17–24 december faalden op `isCoverageFresh`; 0 gepubliceerde offers/kooplinks; 24 `EBAY_DE`-offers uit de 17-12-run alleen als bewijs bewaard |

De volledige groei sinds 16-12 is dus toe te schrijven aan Agent 1. De Wave 10I-fix maakt de autonome run van Agent 2 weer uitvoerbaar; het live bewijs daarvan valt buiten deze meting (volgende venster 25-12 vanaf 08:00Z).

### 6.3 Bewijs, checks en open punten

- **Artefacten:** `output/wave10i/wave10i_dayrun_measurement.json`, `output/wave10i/wave10i_lost_offers_preserved.json`, `output/wave10i/wave10i_amazon_handoff_500.json`, `output/wave10i/wave10i_production_snapshot.json`, `output/wave10i/wave10i_production_verification.json`.
- **Lokale checks:** `node --check scripts/dual_market_affiliate_expansion.mjs` en `node --check tests/wave10i_commercial_production_acceptance.test.js` groen; `tests/wave10i_commercial_production_acceptance.test.js` **7/7**; `tests/wave10h_live_commercial_acceleration.test.js`, `tests/wave10g_commercial_growth.test.js`, `tests/wave10f_dispatcher_acceptance.test.js`, `tests/dual_market_expansion.test.js`, `tests/de2_de_activation.test.js` groen; `npm run test:gate` groen (exit 0); `git diff --check` groen. `tests/ci_sharding_and_seed_cache.test.js` faalt lokaal op de seed-cacheverwachting omdat de SQLite-seed in deze sandbox ontbreekt; dit is niet door deze wijziging veroorzaakt.
- **Open punten / blokkades:** (1) productiebewijs van de fix volgt uit de volgende autonome run (25-12 08:00–08:30Z) — geen run geforceerd; (2) Render-dispatcher blijft uit (`DISPATCHER_DISABLED`, B10) en GitHub-cron loopt vertraagd; (3) 61 READY-rijen vragen overlaycontrole door Agent 1 vóór activatie, 147 NEEDS-rijen (56 onderdelen) wachten op bewijs voor eerste Amazon-dekking; (4) 24 verloren `EBAY_DE`-offers blijven bewijs tot een volgende live run of Agent 1 ze valideert; 8 onderdelen daarvan hebben nog geen DE-dekking.

### 6.4 Release en productievalidatie

- **PR #497** (`Wave 10I: Commercial Production Acceptance`), head `3fb9e6cc2be0de3fa2b23bf1fcfac65392e13a77`; CI 10/10 groene checks (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`); squash-merge `93e51317dd927b835efac8210c9d836435e8017f`.
- **Productie** om 2026-12-24T22:44:54Z live op `93e51317`; `/api/version` bevestigt commit `93e51317dd927b835efac8210c9d836435e8017f`, environment `production`, database connected/persistent.
- **Productievalidatie 22:45:12Z** (`output/wave10i/wave10i_production_verification.json`): `overall_passed: true`, 13/13 checks, 0 failures. Coverage/buyable ongewijzigd: 18.877 ACTIVE (Amazon 3.600 / eBay 15.277), 8.426 unieke koopbare onderdelen, NL 7.731 / DE 4.517, beide 3.822, NL-only 3.909, DE-only 695; Amazon registry 3.579 + overlay 154; GSC-prioriteitsmodellen 20/20 buyable; dispatcher `DISABLED (DISPATCHER_DISABLED)`; `/database-monitor/`, `/onderdeelnummer/00008933706/` en `/de/ersatzteil/00008933706/` HTTP 200. Geen baselineverlies; geen affiliatelinks geopend; geen testevents naar productieanalytics.
