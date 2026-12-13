# PHASE 108D — Container Memory Safety & Production Evidence Activation

**Repository:** `gel2701/stihl-decoder` · **Branch:** `freebuff/phase108d-memory` · **Basis:** `65bdf3d` (PR #222, actuele `main`)

---

## 1. Uitgangssituatie

| Gegeven | Waarde |
|---|---|
| Actuele `main` bij start | `65bdf3dc61eb90a75aaca5dd07904efc45d221c4` (PR #222) |
| Fase 107C-dekking (gemeten, niet opnieuw geclaimd) | 3.542 ACTIVE / 3.542 bereikbaar / 0 ontbrekend |
| Fase 108 (`5c46114`) | 3.554 gecombineerde koopbare onderdelen (+12) |
| Render-service | Starter, **512 MiB** containerlimiet |
| Gemeten normaal containergebruik (webserver) | **~348 MiB** |
| Bevestigde OOM-kill | **2026-12-04T21:39:54.898311Z** (12/40 onderdelen verwerkt) |
| queue_50-checkpoint | 12/40 verwerkt, 28 resterend, 1 `NEEDS_EVIDENCE`, 0 nieuwe ACTIVE |

De Phase 107C-beveiliging (`process.memoryUsage().rss` tegen 400 MiB) meet alleen het batchproces. 400 MiB batch + ~348 MiB webserver in één container van 512 MiB kan per definitie niet: de container wordt gekild vóórdat de RSS-drempel wordt bereikt. Deze fase vervangt die signalering door een containerbrede meting.

## 2. Kritieke correctie — containerbrede geheugenbewaking

Nieuw: `src/affiliate/ContainerMemoryGuard.js`.

- **cgroup v2**: `memory.max`, `memory.current`, `memory.events` (`oom`, `oom_kill`, …).
- **cgroup v1**: `memory.limit_in_bytes`, `memory.usage_in_bytes`, `memory.oom_control` (`oom_kill`).
- `max` en de v1-waarde `9223372036854771712` worden als *onbeperkt* gelezen en vallen terug op het procesbudget.
- **Geen cgroup-signaal** (lokaal/Windows): het bestaande 400 MiB-procesbudget blijft als fallback, met `source: PROCESS_RSS`.
- `process.memoryUsage().rss` is alleen nog **diagnostiek** (`process_rss_mb`, `peak_process_rss_mb`), nooit meer de enige stopvoorwaarde.

Beschikbare capaciteit:

```
available_mb = container_limit_mb − container_usage_mb − reserve_mb
toegestaan   = available_mb ≥ min_available_mb
```

Standaard `reserve_mb = 64` (aantoonbare headroom voor de productie-webserver en tijdelijke pieken) en `min_available_mb = 96`. Bij 512 MiB en 348 MiB webservergebruik is dat 100 MiB beschikbaar: net toegestaan, en de bewaking stopt zodra de container boven ~352 MiB komt — vóór de kernel kill.

Gecontroleerde stadia (`guard.check(stage)`), vóór elke zware stap:

| Stadium | Waar |
|---|---|
| `BEFORE_REGISTRY_LOAD` | vóór het volledige laden van de offerstore |
| `BEFORE_API_REQUEST` | vóór OAuth/quota, vóór elk `getItem`, vóór elke Browse-zoekopdracht, per onderdeel |
| `BEFORE_EVIDENCE_ENRICHMENT` | vóór het laden van de 146 bewijsrecords |
| `BEFORE_RESULT_PUBLISH` | vóór de afsluitende rapportage |

Bij onvoldoende capaciteit: checkpoint atomair wegschrijven, **geen nieuwe API-verzoeken**, geen aanbiedingen verwijderen of verliezen, gecontroleerde stop met `stopped: CONTAINER_MEMORY_BUDGET` en exitcode 4. De afsluitende rapportage slaat dan de tweede volledige store-load over (`store.after_source: MEMORY_SAFE_FORECAST*`), zodat het rapport zelf geen OOM kan veroorzaken.

## 3. Geheugenoptimalisatie

| Bevinding | Herstel |
|---|---|
| `EbayLiveRecoveryRunner.buildAndWriteReport()` laadde de **volledige offerstore opnieuw** na elke run, alleen om aantallen te tellen. | Aantallen komen nu uit de reeds geladen snapshot + het document dat `saveEbayOfferStore` al teruggeeft (`INCREMENTAL_STORE_FORECAST`). Geen tweede load. |
| `scripts/phase100_ebay_activation.mjs` deed hetzelfde in `writeResult()` (elke 5 onderdelen) en bouwde per publicatie een `AffiliateOfferResolver` over de store. | Forecast-tellingen; resolver-check wordt bij geheugendruk overgeslagen (`resolver_check: SKIPPED_MEMORY_BUDGET`). |
| De eind-save in phase100 schreef alle reeds bewaarde aanbiedingen opnieuw weg. | Alleen nog niet-bewaarde aanbiedingen worden geschreven; per onderdeel bewijs wordt direct bewaard. |
| Twee runners met **verschillende batch-ID's** konden dezelfde `ebay_offers.json` gelijktijdig read-merge-write doen (verloren aanbiedingen). | Nieuwe globale atomaire lock op het storepad: `src/affiliate/AffiliateStoreLock.js`, `<store>.lock` via `open(..., 'wx')`; levende houder → `AFFILIATE_STORE_ALREADY_LOCKED` (exit 5), stale lock wordt overgenomen. |
| Checkpoints konden half geschreven worden. | Alle checkpoint-/resultaatschrijfacties zijn tmp-bestand + `rename` (atomair); progress wordt per onderdeel en per item bewaard. |
| Bewijsverrijking/registries zonder geheugencheck. | `BEFORE_EVIDENCE_ENRICHMENT` en `BEFORE_REGISTRY_LOAD` in de CLI en runner. |
| Kandidaten met bestaand OEM-bewijs werden in bestandsvolgorde verwerkt. | Stabiele sortering: gevalideerde GTIN → GHS-bron → dealer-bron eerst. **Alleen volgorde**; geen poort, cap of bewijsnorm versoepeld. |

## 4. Productie-bewijsherstel (146 `NEEDS_EVIDENCE`)

Hergebruikt: `scripts/phase108_ebay_recovery_run.mjs --mode live_ebay` + `EbayLiveRecoveryRunner` (Phase 108C), inclusief de bestaande `EbayBrowseApiClient`, `EbayHighVolumeEngine`, `OfferEvidenceMatcher`, `EbayEvidenceRegistry` en `EbayShippingEvidenceRegistry`. Geen parallelle logica.

Gemeten uit `output/phase108/enriched_ebay_146_candidates.json` (geen nieuwe API-verzoeken):

| Bewijsstuk | Aantal |
|---|---:|
| Kandidaten totaal | 146 |
| Met GHS-archiefbron | 48 |
| Met dealerbron | 3 |
| Met gevalideerde GTIN | 3 |
| `READY_FOR_REVERIFY` | 0 |
| Nog `NEEDS_EVIDENCE` | 146 |

**Kandidaat `11400202950`** (item `v1|880135399769|0`, EBAY_NL): ongewijzigd `NEEDS_EVIDENCE`. De bronnen bevestigen OEM `1140 020 2950`, maar niet het listing-MPN-veld van deze vermelding, en de listing noemt alleen "MS362 C-M" — modelcompatibiliteit is niet onafhankelijk gecorroboreerd. Geen titelmatch als zelfstandig bewijs, geen activatie.

Live-uitvoering is in deze workspace niet mogelijk: `EBAY_CLIENT_ID` / `EBAY_CLIENT_SECRET` / `EBAY_EPN_CAMPAIGN_ID` ontbreken, dus **0 Browse-verzoeken** en **0 nieuwe ACTIVE**. De runner faalt gesloten (exit 2) en de CLI stopt op `CONTAINER_MEMORY_BUDGET` (exit 4) vóór OAuth wanneer de container te vol is.

## 5. queue_50 hervatten

Checkpoint `/var/data/phase107/batches/queue_50_progress.json` is **niet** gereset en vanuit deze workspace niet leesbaar (Render persistent disk): status `NOT_READABLE_FROM_WORKSPACE`. De 28 resterende onderdelen blijven ongewijzigd open.

Exact uitvoerbaar, geheugengecontroleerd commando (Render Shell, bestaande checkpoint):

```bash
cd /opt/render/project/src && EBAY_ENABLED=true node --max-old-space-size=384 \
  scripts/phase100_ebay_activation.mjs \
  --input output/phase107/batches/queue_50.json \
  --batch-id queue_50 \
  --out-dir /var/data/phase107 \
  --live \
  --memory-budget-mb 384 \
  --memory-reserve-mb 64 \
  --min-available-mb 96 \
  --result-every-parts 5
```

- `--memory-reserve-mb 64` houdt 64 MiB containerheadroom vrij; de limiet wordt uit cgroup v2 gelezen (geen handmatige 512 nodig).
- Stopt gecontroleerd met `stopped: CONTAINER_MEMORY_BUDGET`, exitcode 4; checkpoint blijft, quotient wordt niet verder verbruikt.
- Hervatten = hetzelfde commando opnieuw (geen `--reset`).

Bewijsverrijking (146 onderdelen), zelfde bewaking:

```bash
cd /opt/render/project/src && EBAY_ENABLED=true node --max-old-space-size=384 \
  scripts/phase108_ebay_recovery_run.mjs --mode live_ebay \
  --input output/phase108/batches/ebay_ne_146_render.json \
  --out-dir /var/data/phase108 \
  --memory-budget-mb 384 --memory-reserve-mb 64 --min-available-mb 96
```

**Capaciteitsbeoordeling (aantoonbaar):** bij het gemeten normaalgebruik van ~348 MiB blijft in een 512 MiB-container ~164 MiB over, waarvan de guard 64 MiB reserveert en 96 MiB als minimum eist. Een run die de volledige eBay-offerstore (7.894 aanbiedingen) plus bewijsregisters laadt, past daar waarschijnlijk niet in: de guard zal dan direct weigeren of na enkele onderdelen stoppen. Dat is de veilige uitkomst, maar het betekent ook dat **de 512 MiB Starter geen geschikte batchomgeving is**. Opties, zonder betaalde wijziging zonder toestemming:

1. **Aanbevolen:** draai de batch op een aparte Render-service/instance zonder webserver (zelfde image, eigen persistent disk of gedeelde mount), zodat de volle 512 MiB voor de batch beschikbaar is; of
2. een groter Render-plan (bijv. 1–2 GiB) — **vereist expliciete toestemming van de eigenaar**;
3. de store in delen verwerken (kleinere batches) — de guard en checkpoints ondersteunen dat al.

## 5b. Correctheid na de automatische review

De automatische review op de PR kwam van de **ChatGPT Codex Connector**-app (repo-instelling, niet door ons aangevraagd; die start bij het openen van een PR). Alle drie de bevindingen waren terecht en zijn opgelost, zonder de normen te versoepelen:

1. **Geheugenstop midden in de item-lus** markeerde het onderdeel als verwerkt (het `break` verliet alleen de item-lus). Nu verlaat een gelabelde `break parts` het onderdeel zelf, wordt de checkpoint atomair bewaard en blijft het onderbroken onderdeel onverwerkt; de hervatting onderzoekt hetzelfde item opnieuw (test 3b).
2. **Lock met onleesbare houder** kon een levende lock van een andere runner wegnemen. De houder wordt nu volledig geschreven vóór publicatie (temp + `linkSync`, dus geen lege lock meer), een onleesbare lock is *bezet* tenzij aantoonbaar oud (2 s gratie), en een stale takeover verwijdert alleen de exact geïnspecteerde inode (dev+ino-controle).
3. **Licht rapport** gebruikte de beginstand in plaats van de bijgewerkte forecast bij een geheugenstop; nu gebruikt ook het lichte rapport `storeCountsForecast` (alleen scalaire tellingen, geen extra store-load).

Uitzetten van die automatische review: in de repo-/org-instellingen onder **Settings → GitHub Apps** (of chatgpt.com/codex/cloud/settings/general, "Code review") de ChatGPT Codex Connector voor deze repo uitschakelen. De review is geen voorwaarde voor deze PR en is niet als gate gebruikt.

## 6. Amazon activation-first

Nieuw: `src/affiliate/AmazonActivationFirst.js`.

- Ontbrekende `AMAZON_CREATORS_CLIENT_ID` / `_SECRET` blokkeren **alleen** `LIVE_DISCOVERY` en `LIVE_ASIN_VERIFICATION`.
- De toegestane evidence-to-activation-routes blijven open: `VERIFIED_REGISTRY_EVIDENCE` en `BULK_ENGINE_2_CACHED_EVIDENCE`, voor **Amazon.nl én Amazon.de**.
- `two_gate_unchanged`, `caps_unchanged`, `kill_switches_unchanged`, `shipping_rules_unchanged`, `evidence_norms_unchanged` staan expliciet op `true`; een operator-kill-switch (`AMAZON_DIRECT_ASIN_ENABLED=false`, `AMAZON_AFFILIATE_ENABLED=false`) schakelt activatie alsnog uit.
- `selectEvidenceBackedAmazonOffers()` levert uitsluitend `ACTIVE` registry-records met een affiliate-URL.

Resultaat in deze workspace: **0 nieuwe Amazon-activaties** — er zijn geen nieuwe, onafhankelijk gecorroboreerde ASIN-records bijgekomen en er is geen live marktplaatsverkeer uitgevoerd. Bestaande ACTIVE-records zijn niet gewijzigd of verwijderd.

## 7. Validatie en metingen

### Nieuwe en bestaande suites

| Check | Resultaat |
|---|---|
| `tests/phase108d_container_memory.test.js` (nieuw, 8 tests) | **8/8** |
| `tests/phase108c_ebay_live_recovery.test.js` | **3/3** |
| `tests/phase108_ebay_recovery.test.js` | **1/1** |
| `tests/phase107c_public_coverage.test.js` | **8/8** |
| Stage A `scripts/check_affiliate_consistency.mjs` | exit 0, 0 lekken / 0 ongeautoriseerde ACTIVE |
| Stage B `tests/affiliate_quality_gate.test.js` | 7/7 |
| `npm run test:gate` | exit 0 |
| `node scripts/audit_public_trust_claims.mjs` (solo) | 0 broken fragments, 0 CTA-mismatches, 0 unsupported claims, 0 drive-context-errors, 0 hold-link-leaks |
| `node tests/run_current_production_tests.js` (lokaal) | **166/167** suites; de enige fout was `phase53a` (DB-hash) door gelijktijdig draaiende DB-schrijvende runs; solo **32/32** |
| `git diff --check` | schoon |
| Playwright e2e lokaal | **niet uitvoerbaar** in deze VM: `chrome-headless-shell` mist `libglib-2.0.so.0` en er is geen root/sudo om systeembibliotheken te installeren |

### Vier CI-quality-gates op PR [#224](https://github.com/gel2701/stihl-decoder/pull/224)

| Gate | `4b20d4b` (functie) | `681090b` (na reviewfixes + merge met main/phase109) |
|---|---|---|
| `quality-gate` | ✅ success | ✅ success |
| `trust-audit` | ✅ success | ✅ success |
| `browser-e2e` | ✅ success | ✅ success |
| `node-contract-tests` | ✅ success (volledige suite in schone checkout) | ✅ success |
| PR-status | — | `mergeable: true`, `mergeable_state: clean` |

De drie Codex-bevindingen zijn opgelost vóór deze groene run; de PR is gemerged met de nieuwste `main` (phase109) en de productielijst bevat nu beide suites.

De nieuwe suite dekt: cgroup v2/v1/RSS-fallback en `max`/onbeperkt, lage capaciteit, stop vóór zware initialisatie, stop midden in de batch, checkpoint-resume zonder dubbele API-calls, gelijktijdige runners op één store, stale-lock-overname, atomaire checkpoints, OOM-veilige publicatie, bewijs-prioritering, CLI-gedrag (exit 4 vóór OAuth / exit 2 zonder credentials) en Amazon activation-first.

### Gemeten waarden (`reports/phase108d_memory_evidence.json`)

| Meting | Waarde |
|---|---|
| Containersignaal in deze workspace | `PROCESS_RSS` (geen cgroup-bestanden in deze VM) |
| Proces-RSS bij meting | 53 MiB |
| Beschikbaar onder fallbackbudget | 347 MiB |
| **Piek proces-RSS tijdens de 108D-suite** | **54 MiB** |
| Kandidaat-bewijsrecords | 146 (48 GHS, 3 dealer, 3 GTIN) |
| Nieuwe ACTIVE-aanbiedingen (live) | **0** |
| Nieuwe koopbare onderdelen (live) | **0** |
| eBay API-quotum | `NOT_MEASURED_FROM_WORKSPACE`, 0 verbruikt |
| queue_50-checkpoint | `NOT_READABLE_FROM_WORKSPACE`, niet gereset |

De containerlimiet/gebruik zijn in deze workspace niet meetbaar omdat `/sys/fs/cgroup/memory.*` ontbreekt; op Render leest de guard die bestanden wel. De gerapporteerde piek (54 MiB) is daarom de proces-RSS van de testsuite, niet het productiecontainergebruik.

## 8. Wat niet is uitgevoerd (en waarom)

- **Geen live eBay-batch**: geen credentials in deze workspace; de Render Shell-commando's staan hierboven. Er zijn 0 API-verzoeken gedaan en 0 aanbiedingen geactiveerd.
- **Geen Amazon-activaties**: Creators-credentials ontbreken en er zijn geen nieuwe gecorroboreerde ASIN-records; de evidence-to-activation-routes zijn wel open en getest.
- **GSC**: geen credentials, geen wijziging.
- **Geen Codex-review** aangevraagd of als releasevoorwaarde gebruikt. De automatische Codex-review is een repository/ChatGPT-Codex-instelling (de connector reageert op PR-open of `@codex review`), niet iets in deze codebase; uitschakelen gebeurt in de Codex/ChatGPT-instellingen of via de GitHub-app-configuratie van de repo.

## 9. Conclusie

De OOM-oorzaak is structureel hersteld: de runners bewaken nu het **containerbudget** (cgroup v2/v1) in plaats van alleen hun eigen RSS, reserveren aantoonbaar ruimte voor de webserver, stoppen gecontroleerd met `CONTAINER_MEMORY_BUDGET`, bewaren elk bewijsstuk atomair en serialiseren op één globale store-lock. De afsluitende rapportage veroorzaakt geen extra geheugenpiek meer.

De 512 MiB Starter is voor de volledige eBay-batch aantoonbaar krap (~164 MiB resterend); de guard zal daar veilig stoppen. Voor een volledige live-run is een aparte batchomgeving of een groter plan nodig — beide vragen expliciete toestemming. queue_50 en de 146 bewijsrecords staan klaar om met de bovenstaande commando's te worden hervat, zonder reset en zonder versoepeling van Two-Gate, caps, kill-switches, verzendvoorwaarden of bewijsnormen.
