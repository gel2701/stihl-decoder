# Fase 110A — Amazon-integratie en First-Buy Expansie

Datum: 5 december 2026
Branch: `freebuff/7cb6afcd34cd308e05d9b744`
Scope: uitsluitend Amazon-bestanden en eigen rapportages. Geen eBay-code, checkpoints of persistente stores gewijzigd.

## 1. Samenvatting

| Doel | Resultaat |
| --- | --- |
| Bestaande ACTIVE Amazon-aanbiedingen behouden | **3.464 behouden** (NL 1.626, DE 1.838), 0 verwijderd, 0 gewijzigd |
| 12 nieuwe geverifieerde aanbiedingen uit Fase 110 behouden | **12/12 behouden**, ongewijzigd en opnieuw door de poorten beoordeeld |
| Nieuwe ACTIVE Amazon.nl | **0** |
| Nieuwe ACTIVE Amazon.de | **0** |
| Nieuwe unieke onderdelen met Amazon-dekking | **0** |
| Nieuwe eerste kooplinks (Amazon + eBay) | **0 bevestigd** (0 voorlopig) |
| Aangevulde bewijsdossiers | **27 productcontroles vernieuwd**, **9 nieuwe kandidaten geadjudiceerd**, **3 caches ontsloten** |
| Resterende NEEDS_EVIDENCE | **973 koppels** in de engine-batch, waarvan **354 unieke (onderdeel, marktplaats)-paren**; **344 daarvan hebben nog géén kooplink** (209 NL, 135 DE; 336 in GSC-prioriteit) |
| CI | kwaliteitspoort ✅, trust-audit ✅, contracttests 10 falende suites (identiek op ongewijzigde `main`), browser-e2e 37 failed/12 passed (identiek op ongewijzigde `main`) |
| PR / merge / deploy | PR zie §8; **niet gemerged, niet gedeployed** |

De uitkomst is een negatief resultaat op de succescriteria, en dat is hier het eerlijke antwoord: alle nog resterende kandidaten in de bestaande bewijsbasis falen aantoonbaar op de bestaande poorten. Er is geen onderdeel bijgekomen met een eerste directe koopmogelijkheid.

## 2. Stap 1 — Integratie van de bestaande resultaten

1. De Amazon-branch is gerebased op de actuele `main`: `d274864` (`feat(phase109b): high-yield paginated seller expansion & reconciler reporting (#226)`). De rebase verliep zonder conflicten.
2. `git diff --name-only d274864 HEAD` bevat **uitsluitend** Amazon-bestanden:

```
PHASE110_AMAZON_EXPANSION_REPORT.md
data/affiliate/verified_amazon_registry.json
output/phase110_amazon/...
scripts/build_phase110_amazon_report.mjs
scripts/phase104_amazon_build_queue.mjs
scripts/phase104_amazon_worker.mjs
scripts/phase110_amazon_backfill.mjs
scripts/phase110_amazon_harvest.mjs
```

Geen enkel bestand met `ebay` in de naam is aangeraakt; de eBay-store, checkpoints en productiebranches zijn ongemoeid gelaten.

3. Behoud van de aanbiedingen is byte-niveau gecontroleerd: de registry bevat voor en na Fase 110A **3.520 records met 0 toegevoegde, 0 verwijderde en 0 inhoudelijk gewijzigde aanbiedingen**; alleen de fase- en tijdstempelmetavelden zijn bijgewerkt. ACTIVE blijft 3.464 (NL 1.626, DE 1.838).
4. De poorten zijn niet versoepeld. `TwoGateVerifier`, `HistoricalMismatches`, GS1-controlecijfers, merkeis, MPN-eis, producttype-eis en het NL-verzendbewijs voor DE staan op dezelfde instellingen. De engine-run eindigde met `CONTRADICTION_VIOLATIONS: 0`, `UNVERIFIED_ACTIVE_LEAKS: 0`, `UNAUTHORIZED_ACTIVE_OFFERS: 0` over 3.722 geauditeerde records, en Stage A/B van de kwaliteitspoort zijn groen.
5. Er zijn geen mergeconflicten opgetreden, dus er hoefde niets opgelost te worden.

## 3. Stap 2 — Prioriteit op basis van de actuele gecombineerde dekking

**Belangrijkste beperking, expliciet:** de persistente eBay-store staat op de Render-schijf (`/var/data/affiliate/ebay_offers.json`, respectievelijk `EBAY_OFFER_STORE_PATH` / `AFFILIATE_DATA_DIR`). Die schijf is vanuit deze werkomgeving niet bereikbaar: `/var/data` bestaat hier niet, er is geen Render-shell gebruikt (er loopt een eBay-productiebatch) en er is geen kopie van de store in de repository. Daarmee is de opgegeven productiestand (eBay 8.535 ACTIVE, gecombineerd 4.105 unieke onderdelen) **niet verifieerbaar** vanaf deze host.

Daarom is de selectie gebaseerd op de meest recente *reproduceerbare* dekking, met de ariefwaarde als **ondergrens**:

| Set | Aantal |
| --- | --- |
| Amazon ACTIVE (registry, via de runtime-poort) | 3.464 (NL 1.626, DE 1.838) |
| eBay ACTIVE in de repository-snapshot | 7.894 (NL 5.619, DE 2.275) |
| Unieke onderdelen met een koopoptie (Amazon ∪ eBay, archief) | **3.554** |
| Catalogus | 18.480 |
| Onderdelen zonder enige kooplink (ondergrens) | 14.926 |

Gevolg voor de rapportage: elke eerste kooplink in dit rapport zou als *voorlopig* moeten gelden, omdat de actuele eBay-dekking ontbreekt. Er zijn in deze fase geen eerste kooplinks geactiveerd, dus die situatie doet zich niet voor.

De dekking per GSC-prioriteitsmodel is opnieuw gemeten met de bestaande, read-only tool (`scripts/phase104c_affiliate_coverage.mjs`), volledig in `output/phase110_amazon/PHASE110A_COVERAGE.json`. Totaal: **67,8% van 5.579 prioriteitsonderdelen**.

Grootste resterende gaten (onderdeel zonder enige kooplink):

| Model | Onderdelen | Zonder kooplink | Dekking |
| --- | --- | --- | --- |
| MS 201 | 303 | 220 | 27,4% |
| MS 261 | 358 | 190 | 46,9% |
| MS 880 | 276 | 156 | 43,5% |
| FS 90 | 412 | 136 | 67,0% |
| MS 200 | 260 | 133 | 48,8% |
| MS 362 | 389 | 118 | 69,7% |
| BR 500 | 242 | 108 | 55,4% |
| MS 181 | 242 | 104 | 57,0% |
| BR 600 | 239 | 94 | 60,7% |
| BR 800 | 182 | 93 | 48,9% |

Deze modellen zijn de logische doelgroep voor de volgende run, in deze volgorde.

### Wat nodig is om de productiestand wél te toetsen

Een read-only kopie van de persistente store, bijvoorbeeld `cp /var/data/affiliate/ebay_offers.json` naar een pad buiten `/var/data`, of het bestand als artifact aanleveren. Zodra die kopie beschikbaar is, kan dezelfde meting zonder codewijziging op productiecijfers worden uitgevoerd:

```
EBAY_OFFER_STORE_PATH=<pad naar kopie> node scripts/phase104c_affiliate_coverage.mjs --phase=110b
```

## 4. Stap 3 — Activatiepogingen

De volgorde was: bestaande, onafhankelijk geverifieerde bewijzen hergebruiken vóór er nieuwe verzoeken worden gedaan.

### 4.1 Ontsluiten van caches die de engine nooit las

De Phase 110-backfill en de engine lazen de caches van phase87–104 en phase110, maar niet `phase105_bulk`, `phase106_bulk` en `phase108`. Die zijn nu toegevoegd aan zowel de backfill (`scripts/phase110_amazon_backfill.mjs`) als de cachemerger van de engine (`scripts/phase104_amazon_worker.mjs`). Dat is geen versoepeling: het is bestaande, eerder opgehaalde controle-informatie die de poorten tot nu toe niet konden zien.

Resultaat: **9 nieuwe kandidaten op 8 onderdelen** (7 NL, 2 DE) die nog geen aanbieding hadden. Alle 9 zijn door de bestaande engine beoordeeld en **afgewezen op aantoonbaar verkeerde matches**:

| ASIN | Onderdeel | Reden |
| --- | --- | --- |
| B0GYMTT325 | 11411625801 | `CONFLICTING_MPN:11281605000` |
| B003ZULE7K | 30030006813 | `CONFLICTING_MPN:30030086813` |
| B0GGGY4X99 | 11231602001 | `CONFLICTING_MPN:11231602050` |
| B00JW5PZSG | 42010071014 | `CONFLICTING_MPN:42010071038` |
| B0G1RQ1ZZB | 11181200601 | `CONFLICTING_MPN:11181200600` |
| B0H3BSMB4N | 11417913112 | `COMPONENT_TYPE_MISMATCH (expected spring)` |
| B0HSNQJQY9 | 11251602005 | `COMPONENT_TYPE_MISMATCH (expected clutch)` |
| B00M31HNGS | 11227909103 | `COMPONENT_TYPE_MISMATCH (expected guard/deflector)` |

Dit is de correcte uitkomst: listings die een *ander* STIHL-nummer of een ander onderdeeltype claimen, mogen geen kooplink worden.

### 4.2 Doelgerichte harvest op onderdelen zonder kooplink

Uit de engine-batch komt een scherp afgebakende pool: **354 unieke (onderdeel, marktplaats)-paren** met `MISSING_INDEPENDENT_MPN_EVIDENCE`, waarvan **344 zonder enige kooplink** (209 NL, 135 DE) en **336 in een GSC-prioriteitsmodel**. Voor die paren bestaat al een ASIN dat via een eerdere zoekopdracht aan het onderdeel is gekoppeld, maar de opgeslagen productcontrole bewijst het MPN niet.

Daarvoor is `--mode dp_targets` toegevoegd aan `scripts/phase110_amazon_harvest.mjs`: het vernieuwt de productcontrole van precies die paren met de huidige parser (die meer velden leest dan de oudere fasen, zoals de technische specificatietabel) en schrijft het resultaat in de cachemodellen die de engine leest. Er wordt niets geactiveerd; de engine beslist opnieuw.

Resultaat van de vernieuwde controles: **0 nieuwe ACTIVE**. De vernieuwde pagina's bevestigen het bestaande oordeel. Enkele voorbeelden:

| ASIN | Onderdeel | Wat de vernieuwde pagina laat zien |
| --- | --- | --- |
| B09294C7XJ | 00001212702 | titel "BOBINEAU", merk Green Star, onderdeelnummer 35164 — geen STIHL-onderdeel |
| B00LAHKI5O | 00003500542 | Sägenspezi-luchtfilter, fabrikantreferentie 13504AR1883 |
| B01AK9C4NQ | 00003591207 | STIHL-zaagketting, maar modelnummer 1216111-050 — ander onderdeel |

Toegangsbeperkingen zijn gerespecteerd: er is geen blokkade omzeild. De headless-browserroute wordt door Amazon met HTTP 503 beantwoord; platte HTTP-verzoeken worden wel normaal bediend. Er is daarom uitsluitend via gewone HTTP-verzoeken met normale pacing (~22 s per verzoek) gewerkt, zonder proxy's, zonder sessie-trucs en zonder verzonnen verzendbewijs. Amazon.de geeft vanaf dit IP een niet-Nederlandse afleverlocatie zonder buy-box, waardoor DE-verzendbewijs hier niet valt vast te stellen; DE-kandidaten zijn daarom niet op verzendbewijs geactiveerd.

## 5. Resultaat per gevraagd punt

- **Nieuwe ACTIVE Amazon.nl:** 0.
- **Nieuwe ACTIVE Amazon.de:** 0.
- **Nieuwe unieke onderdelen met Amazon-dekking:** 0. Totaal blijft 2.174.
- **Nieuwe eerste kooplinks over beide aanbieders:** 0 bevestigd, 0 voorlopig.
- **Aangevulde bewijsdossiers:** 3 voorheen ongelezen caches ontsloten (phase105_bulk, phase106_bulk, phase108), 9 kandidaten met volledige adjudicatie vastgelegd, 27 productcontroles vernieuwd met de actuele parser, 354 NE-paren geclassificeerd naar kooplinkstatus, en een prioriteitenlijst per GSC-model.
- **Overgebleven NEEDS_EVIDENCE:** 973 koppels in de batch (`MISSING_INDEPENDENT_MPN_EVIDENCE` 882, `NOT_LISTED_HTTP_200` 71, merkproblemen 20), te herleiden tot 354 unieke (onderdeel, marktplaats)-paren; 344 daarvan hebben nog geen enkele kooplink.

## 6. Wat dit betekent

De bestaande bewijsbasis is uitgeput. Elke kandidaat die er nog in zat, is nu daadwerkelijk beoordeeld, en de rest faalt om een aantoonbare reden: een conflicterend onderdeelnummer, een verkeerd onderdeeltype, een niet-bestaande listing, of een aftermarket-product dat het STIHL-nummer niet voert. Meer aanbiedingen op al koopbare onderdelen leveren geen nieuwe eerste kooplink op, en dat is precies wat de opdracht vraagt.

De volgende echte groei moet dus uit nieuwe marketplace-inventaris komen, niet uit hergebruik. Concreet, in volgorde van verwachte opbrengst:

1. Een read-only kopie van de persistente eBay-store, zodat de prioritering en de eerste-kooplinkstatus tegen productie kunnen worden vastgesteld in plaats van tegen de archief-snapshot.
2. Nieuwe Amazon-zoekopdrachten per GSC-model in plaats van per onderdeelnummer, gericht op de modellen met het grootste gat (MS 201, MS 261, MS 880, FS 90, MS 200): de bestaande zoekroute op exact het geformateerde onderdeelnummer levert vrijwel alleen listings op die het nummer al voeren.
3. Een IP/omgeving met werkende Amazon-toegang voor Amazon.de, zodat NL-verzendbewijs voor DE-kandidaten wél vast te stellen is.

## 7. CI-resultaten

| Gate | Commando | Resultaat |
| --- | --- | --- |
| Kwaliteitspoort (Stage A + Stage B) | `npm run test:gate` | ✅ exit 0; Stage A 3.722 records schoon (0 contradicties, 0 GTIN-fouten, 0 Active-leaks), Stage B 7/7 tests |
| Node-contracttests | `npm test` | 10 falende suites van de 130; alle 10 falen identiek op ongewijzigde `d274864` in een aparte worktree |
| Trust-audit | `node --max-old-space-size=6144 scripts/audit_public_trust_claims.mjs` | ✅ exit 0; 0 mismatches, 0 ongedekte claims, 0 hold-link-leaks (met 6 GiB heap; met de standaardheap wordt het proces door de OOM-killer beëindigd) |
| Browser-e2e | `npx playwright test` | 37 failed / 12 passed, exit 1 — identiek aan de gedocumenteerde uitkomst op ongewijzigde `main` |

Falende suites (alle tien ook op `d274864`): `phase54a_parts_amazon_affiliate`, `phase56b_amazon_exact_match_pilot`, `phase57a1_affiliate_discovery_evidence`, `phase57a2_real_evidence_import_security`, `phase57a_parts_affiliate_linking`, `phase59b_amazon_affiliate_compliance`, `phase59d1_production_readiness_consistency`, `phase59d_verified_amazon_product_links`, `phase59e1_live_pilot_simulation`, `phase65_production_safety`.

Er zijn dus **geen nieuwe regressies**: dezelfde suites falen met en zonder deze wijzigingen, in dezelfde worktree-opzet.

## 8. PR, merge en deploy

- PR: zie de pull request op de branch `freebuff/7cb6afcd34cd308e05d9b744` (Amazon-wijzigingen, geen Codex Review).
- **Niet gemerged.** De eBay-agent werkt aan de Render-geheugenproblemen; mergen en deployen gebeurt pas als dat veilig is.
- **Niet gedeployed.**

## 9. Gewijzigde bestanden

- `data/affiliate/verified_amazon_registry.json` — 12 ACTIVE aanbiedingen uit Fase 110, 0 wijzigingen in Fase 110A.
- `scripts/phase104_amazon_worker.mjs` — leest nu ook phase105_bulk, phase106_bulk en phase108.
- `scripts/phase110_amazon_backfill.mjs` — zelfde caches ontsloten voor de lead-generatie.
- `scripts/phase110_amazon_harvest.mjs` — nieuwe modus `dp_targets` voor gerichte bewijsvernieuwing op onderdelen zonder kooplink.
- `output/phase110_amazon/` — queue, ledger, caches, batches, `harvest_targets*.json`, `PHASE110A_COVERAGE.json`.
- `PHASE110_AMAZON_EXPANSION_REPORT.md` — rapport van Fase 110.
- `PHASE110A_AMAZON_REPORT.md` — dit rapport.
