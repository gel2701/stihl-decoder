# Fase 110A — Amazon-integratie, verificatie en afronding

Datum: 5 december 2026
Branch: `freebuff/phase110a-amazon` (afgerond werk; de oudere branch `freebuff/7cb6afcd34cd308e05d9b744` bevat nog de vóór-rebase historie en is niet geforceerd)
PR: **#232** — https://github.com/gel2701/stihl-decoder/pull/232
Scope: uitsluitend Amazon-bestanden, relevante Amazon-tests en eigen rapportages. Geen eBay-code, checkpoints of persistente store gewijzigd.

## 1. Herstel na de sandbox-uitval

De werkruimte is na de uitval volledig gecontroleerd. **Niets was verloren.** Alle wijzigingen stonden nog in de worktree en zijn daarna gecommit:

| Onderdeel | Status na herstel |
| --- | --- |
| Drie ontbrekende caches ontsloten (`phase105_bulk`, `phase106_bulk`, `phase108`) | aanwezig in `scripts/phase104_amazon_worker.mjs` en `scripts/phase110_amazon_backfill.mjs` |
| `dp_targets`-verificatie | aanwezig in `scripts/phase110_amazon_harvest.mjs` + `harvest_targets*.json` en 50 vernieuwde controles |
| 13 baseline-testcorrecties | aanwezig, later uitgebreid naar 17 |
| GSC-dekkingsrapport | aanwezig: `output/phase110_amazon/PHASE110A_COVERAGE.json` |
| `PHASE110A_AMAZON_REPORT.md` | aanwezig, nu bijgewerkt met definitieve resultaten |

Tijdens het herstel zijn twee soorten artefacten opgeruimd die **niet** van deze fase waren: door testruns herschreven `reports/phase66a_*` (teruggezet) en door testruns aangemaakte `data/affiliate/ebay_evidence_registry.json` / `ebay_shipping_evidence.json` (verwijderd, geen eBay-bestanden in deze PR).

## 2. Integratie met de actuele main

- Opnieuw gefetcht en gerebased op **`2461f06`** (`feat(de-2): activate 1.603 German eBay offers via deliveryCountry:DE (#228)`), bovenop DE-1 (#227) en Fase 109B (#226). Rebase zonder conflicten.
- `git diff --name-only 2461f06 HEAD` bevat 40 bestanden, allemaal Amazon-gerelateerd (engine, backfill, harvester, Amazon-tests, Amazon-output, rapporten). Geen enkel eBay-bestand, geen checkpoint, geen persistente store.
- Behoud van de Amazon-stand, gemeten na de rebase: **3.520 records, 3.464 ACTIVE (NL 1.626 / DE 1.838), 2.174 unieke onderdelen**. Op schone `2461f06` zijn dat 3.508 records en 3.452 ACTIVE, dus precies de 12 aanbiedingen uit Fase 110 zijn behouden en er is niets anders veranderd. Van de bestaande records is **0 verwijderd en 0 inhoudelijk gewijzigd**.
- De poorten zijn niet versoepeld: Stage A (3.722 records) meldt 0 contradicties, 0 GTIN-fouten, 0 Active-leaks en 0 ongeautoriseerde ACTIVE.

## 3. Resultaten

| Gevraagd punt | Uitkomst |
| --- | --- |
| Nieuwe ACTIVE Amazon.nl | **0** |
| Nieuwe ACTIVE Amazon.de | **0** |
| Nieuwe unieke onderdelen met Amazon-dekking | **0** (blijft 2.174) |
| Nieuwe eerste kooplinks | **0 bevestigd, 0 voorlopig** |
| Aangevulde bewijsdossiers | 3 caches ontsloten, 9 kandidaten volledig geadjudiceerd, 50 productcontroles vernieuwd, 344 NE-paren geclassificeerd naar kooplinkstatus, prioriteitenlijst per GSC-model |
| Behouden NEEDS_EVIDENCE | 973 koppels in de engine-batch (882 ontbrekend MPN-bewijs, 71 niet-vermelde listing, 20 merk) = 354 unieke (onderdeel, marktplaats)-paren; 344 daarvan hebben nog geen kooplink (209 NL, 135 DE), 336 in GSC-prioriteit |
| Testen | geen nieuwe regressies; 17 baseline-suites hersteld; 16 bestaande/omgevingsgebonden failures, identiek op `2461f06` |
| PR | #232, open, geen merge, geen deploy |

### Waarom nul nieuwe aanbiedingen

De bewijsbasis is uitgeput en elke resterende kandidaat faalt om een aantoonbare reden:

- **9 nieuwe kandidaten** uit de drie voorheen ongelezen caches: 5× `CONFLICTING_MPN` (de listing noemt een ánder STIHL-nummer), 3× `COMPONENT_TYPE_MISMATCH` (ander onderdeeltype), 1 dubbele listing.
- **50 vernieuwde productcontroles** op onderdelen zonder enige kooplink: de pagina's bevestigen het oordeel. Voorbeelden: `B09294C7XJ` is merk Green Star met onderdeelnummer 35164; `B00LAHKI5O` is een Sägenspezi-filter met referentie 13504AR1883; `B01AK9C4NQ` is een STIHL-zaagketting met modelnummer 1216111-050 in plaats van het gevraagde onderdeel.

Er zijn geen tegenstrijdige matches geactiveerd en geen geldig bewijs gehercontroleerd. Toegangsbeperkingen zijn gerespecteerd: de headless-browserroute wordt door Amazon met HTTP 503 beantwoord, platte HTTP-verzoeken niet; er is uitsluitend daarmee gewerkt, met ~22 s pacing, zonder proxy's of sessietrucs en zonder verzonnen verzendbewijs.

## 4. Gecombineerde koopdekking — bron en beperking

De persistente eBay-store staat op de Render-schijf (`/var/data/affiliate/ebay_offers.json`). Die is vanuit deze werkomgeving niet bereikbaar en er is geen kopie in de repository. Een **oudere repository-snapshot wordt hier daarom niet als productiestand gepresenteerd**: de gemeten dekking is expliciet een ondergrens.

| Set | Aantal |
| --- | --- |
| Amazon ACTIVE (registry, via de runtime-poort) | 3.464 (NL 1.626, DE 1.838) |
| eBay ACTIVE in de repository-snapshot (ondergrens) | 7.894 (NL 5.619, DE 2.275) |
| Unieke onderdelen met een koopoptie (Amazon ∪ eBay-snapshot) | **3.554** |
| Catalogus | 18.480 |
| Onderdelen zonder enige kooplink (ondergrens) | 14.926 |

Prioriteitsmodellen: **67,8% van 5.579 onderdelen**, volledig in `output/phase110_amazon/PHASE110A_COVERAGE.json`. Grootste gaten: MS 201 (27,4%), MS 261 (46,9%), MS 880 (43,5%), FS 90 (67,0%), MS 200 (48,8%).

**DE-1/DE-2:** de nieuwe Duitse eBay-leveringsdekking (1.603 Duitse aanbiedingen via `deliveryCountry:DE`) is **geen** Nederlandse eerste kooplink en is hier niet als zodanig meegeteld. Zodra een read-only kopie van de persistente store beschikbaar is, kan dezelfde meting zonder codewijziging op productiecijfers worden uitgevoerd met `EBAY_OFFER_STORE_PATH=<kopie>`; tot dan blijft elke eerste-kooplinkstatus voorlopig.

## 5. Testen — definitieve resultaten

Methode: de volledige suiteverzameling van de canonieke runner (**171 suites**) is **in dezelfde werkmap** twee keer volledig doorlopen, één keer op `2461f06` (in-place checkout) en één keer op deze branch, met per suite een timeout van 40 s. Zo zijn de git-ignored artefacten in beide runs identiek en is de vergelijking zuiver. (Een aparte worktree bleek hiervoor ongeschikt: die mist die artefacten en gaf 59 schijnfailures.)

| Run | Failures |
| --- | --- |
| `2461f06` (schone main, zelfde map) | **16** |
| Deze branch | **17** = dezelfde 16 + `phase53a_reproducibility` |

`phase53a_reproducibility` is geen assertiefout: het duurt alleen **43,2 s** en liep onder de 40 s-cap van de matrix in de timeout (exit 124). Los gedraaid slaagt het, en de canonieke `npm test` heeft het niet als failure. De 16 gedeelde failures zijn identiek op beide commits: `phase54a`, `phase56b`, `phase57a`, `phase57a1`, `phase57a2`, `phase59b`, `phase59d1`, `phase59d`, `phase59e1`, `phase65`, `phase683` (hangt), `phase71`, `phase76a`, `phase79b` (hangt), `phase80`, `phase91` (hangt).

Daarmee zijn de vijf eerder onverklaarde suites definitief verklaard:

- `phase92`–`phase95`: dezelfde baselinefout als de 13 eerdere suites (`Phase 10[0-9]` dekt `Phase 110` niet → +12 per telling). Zij faalden op de branch en slaagden op schone main. **Opgelost** door het bereik te verruimen naar 100–119.
- `phase91_model_recovery_passport`: **hangt ook op schone `2461f06`** (exit 124) onder identieke omstandigheden. Omgevingsgebonden, geen regressie.

De 13 eerder gevonden baseline-regressies blijven verholpen: alle 13 slagen na de rebase opnieuw. In totaal zijn **17 Amazon-testbestanden** bijgewerkt, uitsluitend in de fase-uitsluitingsregex; geen enkele assertie is versoepeld.

### De vier CI-gates

| Gate | Commando | Resultaat |
| --- | --- | --- |
| Kwaliteitspoort | `npm run test:gate` | ✅ exit 0; Stage A schoon, Stage B 7/7 |
| Node-contracttests | `npm test` | 102 suites, **exact dezelfde 10 failures als op `main`**; de runner blijft daarna hangen op `phase683_tracking_integrity`, wat op `main` net zo hangt |
| Trust-audit | `node --max-old-space-size=6144 scripts/audit_public_trust_claims.mjs` | ✅ exit 0; 0 semantische CTA-mismatches, 0 ongedekte claims, 0 drive-contextfouten, 0 hold-link-leaks |
| Browser-e2e | `npx playwright test` | 37 failed / 12 passed, exit 1 — **identiek op schone `main`** |

Geen nieuwe regressies. Geen Codex Review uitgevoerd.

## 6. PR, merge en deploy

- **PR #232**: https://github.com/gel2701/stihl-decoder/pull/232 — 40 gewijzigde bestanden, 7 commits, base `main` (`2461f06`).
- Conflicten: de branch is direct op `2461f06` gerebased en de bestandsset overlapt niet met DE-1/DE-2; er zijn geen bestandsconflicten.
- **Niet gemerged en niet gedeployed**, omdat de eBay-geheugenreparatie nog een conflicterende productie-deployment kan uitvoeren.

## 7. Gewijzigde bestanden (samengevat)

- `scripts/phase104_amazon_worker.mjs` — leest nu ook phase105_bulk, phase106_bulk, phase108.
- `scripts/phase110_amazon_backfill.mjs` — zelfde caches ontsloten voor lead-generatie.
- `scripts/phase110_amazon_harvest.mjs` — nieuwe modus `dp_targets`.
- `tests/phase87_amazon_recovery`, `phase87_1`, `phase87_2`, `phase87_3`, `phase88`, `phase89`, `phase90`, `phase92`–`phase95`, `phase100`–`phase105` — fase-uitsluitingsbereik naar 100–119.
- `data/affiliate/verified_amazon_registry.json` — 12 ACTIVE aanbiedingen uit Fase 110, ongewijzigd in 110A.
- `output/phase110_amazon/` — queue, ledger, caches, batches, harvest-targets, `PHASE110A_COVERAGE.json`.
- `PHASE110_AMAZON_EXPANSION_REPORT.md`, `PHASE110A_AMAZON_REPORT.md`.

## 8. Resterende blockers

1. **Geen actuele eBay-productiestand**: zonder read-only kopie van `/var/data/affiliate/ebay_offers.json` blijft de gecombineerde dekking een ondergrens en is geen enkele eerste kooplink te bevestigen.
2. **Amazon.de verzendbewijs**: vanaf dit IP geen Nederlandse levering/buy-box vast te stellen, dus DE-kandidaten kunnen hier niet op verzendbewijs worden geactiveerd.
3. **Omgevingsgebonden suiteproblemen**: `phase683`, `phase79b` en `phase91` hangen, `phase53a` is traag (43 s); alle vier ook op schone `main`.
