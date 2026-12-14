# Wave 10B — Continuous Affiliate Activation & Commercial Reliability

**Datum:** 2026-12-14
**Uitgangscommit (`main` en productie bij aanvang):** `9c68135` (`docs(amazon): fase 114 rapport met gemeten dekking en bronblokkades (#386)`)
**Productie:** <https://www.stihldecoder.nl> · Render-service `stihl-decoder`
**Branch:** `freebuff/3bf727302c64121fb383f69f`
**PR:** #388 (gemerged, squash `2effeba`)

---

## 1. Samenvatting

Deze wave levert twee P0-herstelwerkzaamheden en één harde, onwelkome meting:

1. **eBay Daily Guard is herschreven** van een "succesvolle workflow = dagrun"-regel naar een
   duurzaam resultaatrecord per quotumvenster met de vereiste uitkomsten
   (`COMMERCIAL_RUN_COMPLETED`, `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, `AUDIT_ONLY`,
   `RECOVERY_ONLY`, `SKIPPED`, `FAILED`, `RELEASE_PENDING`, `PUBLICATION_FAILED`).
   Een audit, een overgeslagen run of een mislukte GitHub-query kan geen commercieel quotum meer
   blokkeren of verbruiken; een batch die alleen nog publicatie nodig heeft wordt hersteld
   **zonder API-calls**.
2. **De drie vastgestelde Amazon-bewijsdefecten zijn structureel hersteld** in de archiefimport en
   in de engine: geen verzonnen fabrikantonderdeelnummer meer, onafhankelijk bewijs op
   onderdeelniveau telt niet meer als ASIN-bewijs, en een leverblok zonder vastgelegde bestemming
   is geen Nederlands leverbewijs meer. Alle drie zijn met regressietests vastgelegd.
3. **De commerciële groei is deze wave 0.** Dat is een meting, geen aanname: na het herstel bevat
   geen enkele van de 9.023 archiefkandidaten nog volledig bewijs onder de bestaande
   veiligheidsregels. De eerder gerapporteerde READY-voorraad rustte op precies de bewijsregels die
   nu zijn verwijderd. Er is niets geactiveerd dat niet bewezen is, en er is geen bestaande ACTIVE
   aanbieding verwijderd.

Wave 10B publiceerde zelf **0** nieuwe aanbiedingen. De productie groeide in dezelfde periode met
**+14** Amazon-aanbiedingen en **+1** Nederlands koopbaar onderdeel door de parallelle fase
115-vrijgave (PR #389/#390); die groei is niet aan deze wave toe te schrijven. Amazon-automatische
activatie staat in productie **uit** (`activation_enabled: false`, live gemeten); dat is de
belangrijkste resterende commerciële blokkade.

---

## 2. Meetpunten vóór en na

Live gemeten via `https://www.stihldecoder.nl/api/database-monitor/coverage.json` om
**14:44:57Z** (voor, commit `9c68135`) en **15:38Z** (na, commit `2effeba`).

| Meetpunt | Voor | Na | Netto verschil |
|---|---:|---:|---:|
| ACTIVE Amazon NL | 1.632 | 1.638 | +6 |
| ACTIVE Amazon DE | 1.829 | 1.837 | +8 |
| ACTIVE Amazon totaal | 3.461 | 3.475 | +14 |
| ACTIVE eBay totaal | 13.650 | 13.650 | 0 |
| Unieke koopbare onderdelen NL | 7.544 | 7.545 | +1 |
| Unieke koopbare onderdelen DE | 3.755 | 3.755 | 0 |
| Totale unieke koopbare onderdelen | 7.544 | 7.545 | +1 |
| READY_FOR_ACTIVATION | 88 (historische opgave) | 23 (runtime) · 0 (strikte archiefmeting) | zie §2a |
| Aangevuld bewijs | 0 | 4.449 kandidaten met vastgelegde NL-bestemming + 7 met werkelijk waargenomen MPN | +4.456 |
| NEEDS_EVIDENCE | niet reproduceerbaar | 8.237 (archief) · 21 (runtime Queue) | — |

**Belangrijk:** de +14 Amazon-aanbiedingen en +1 Nederlands koopbaar onderdeel zijn **niet** door
deze wave geactiveerd. Zij komen uit de parallelle eigenaarvrijgave van fase 115 (PR #389/#390),
die tijdens deze wave op `main` is gemerged. Wave 10B zelf heeft **0** nieuwe aanbiedingen
gepubliceerd; dat is het directe gevolg van de strikte bewijsregel en van de uitgeschakelde
Amazon-activatie in productie.

Toelichting op de READY-regel:

- De `88` komt uit de runtime-wachtrij op Render en is zonder beheerssleutel niet leesbaar
  (`/intern/amazon-continuous` geeft HTTP 401). Ik heb dat cijfer daarom niet als gemeten
  beschouwd.
- De reproduceerbare meting (`scripts/wave10b_amazon_evidence_audit.mjs`) over **9.023**
  archiefkandidaten geeft onder de **oude, gesimuleerde importregel 264 READY** en onder de
  **strikte regel 0 READY, 8.237 NEEDS_EVIDENCE en 786 REJECTED**.
- `output/phase113a/phase113a_candidate_review.json` (de bron van de 17 vrijgegeven kandidaten)
  meet 17 READY over 2.000 kandidaten. De 88 is met de gecommitte artefacten niet reproduceerbaar.

De daling is **geen verlies van aanbiedingen**: READY is werkkapitaal, geen live dekking.

### 2a. READY: drie verschillende getallen

| Bron | READY_FOR_ACTIVATION | Wat het is |
| --- | ---: | --- |
| Historische opgave Wave 10A | 88 | runtime-wachtrijstand, niet reproduceerbaar zonder beheerssleutel |
| Runtime Queue na deploy (15:38Z) | 23 | opgeslagen status van vóór de nieuwe bewijsregel; wordt bij herbeoordeling bijgesteld |
| Strikte archiefmeting (9.023 kandidaten) | 0 | volledig bewijs onder de bestaande regels |
| Gesimuleerde oude importregel | 264 | wat de oude regel als READY zou tellen (geen productiemeting) |

De 23 runtime-kandidaten zijn dus geen bewijs dat er 23 activeerbare aanbiedingen zijn; zij zijn
nog niet opnieuw door de strikte regel gegaan.

---

## 3. P0 — eBay Daily Guard hersteld

### Wat er mis was

`evaluateDailyRunGuard()` behandelde **elke** succesvolle workflowrun in het quotumvenster als een
afgeronde commerciële dagrun. Een overgeslagen run eindigt echter ook op `conclusion: success`
(de skip-stap is de laatste succesvolle stap), en een audit- of herstelrun zonder live API-calls
eveneens. Daardoor kon een audit een echte commerciële batch blokkeren, terwijl een handmatige
dispatch (`eventName !== 'schedule'`) juist **altijd** mocht doorgaan en dus dubbel kon verbruiken.

### Wat er nu staat

- `src/affiliate/DailyRunLedger.js` — duurzaam resultaatrecord per quotumvenster in
  `data/affiliate/ebay_daily_run_ledger.json`, atomaal geschreven, idempotent per
  venster + run-id, laatste 240 records. Statusmodel:
  `COMMERCIAL_RUN_COMPLETED`, `COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS`, `AUDIT_ONLY`,
  `RECOVERY_ONLY`, `SKIPPED`, `FAILED`, `RELEASE_PENDING`, `PUBLICATION_FAILED`.
- `evaluateDailyRunGuard()` in `src/affiliate/WorkflowCoordinator.js`:
  - alleen `COMMERCIAL_*` blokkeert een tweede commerciële batch;
  - audit (`skip_live_api` of `budget=0`) is altijd toegestaan, verbruikt niets en telt niet mee;
  - `force_run` is de enige expliciete uitzondering; een gewone handmatige dispatch respecteert
    het venster;
  - een mislukte GitHub-query geeft `GUARD_QUERY_FAILED_FAIL_CLOSED` en **geen** API-verbruik;
  - `RELEASE_PENDING`/`PUBLICATION_FAILED` levert `PUBLICATION_RECOVERY` met
    `skip_live_api=true` en de vastgelegde run-id voor artefactherstel; is de aanbiedingsstand al
    bijgewerkt, dan is de batch als gepubliceerd afgerond;
  - een geslaagde scheduled run blijft alleen in **bootstrap-modus** (nog geen ledgerrecord) als
    commerciële batch gelden; zodra het ledger bestaat is de classificatie exact.
- `scripts/check_daily_ebay_run_guard.mjs` — leest ledger, aanbiedingsstand en GitHub-runs, geeft
  `should_run`, `reason`, `mode`, `skip_live_api` en `recover_run_ids` uit.
- `scripts/record_ebay_daily_run_outcome.mjs` — schrijft het resultaatrecord na de batch en legt
  het in dezelfde automatische PR vast, zodat het de runner overleeft.
- `.github/workflows/dual-market-expansion.yml` — guard stuurt nu de modus; audit- en
  herstelmodus doen geen live API-calls; een publicatie-herstelrun start de expansie niet opnieuw;
  een run met alleen een ledgerwijziging krijgt een eigen `chore(ebay)`-PR in plaats van een
  misleidende expansietitel.

### Werkelijke uitvoering vandaag

- Ik heb **geen nieuwe commerciële eBay-batch gestart.** Het venster van 14 december bevat al een
  afgeronde en gepubliceerde batch: de handmatige run `49282221888` om 12:05:54Z (654 Browse-calls,
  PR #382, **+83** nieuwe ACTIVE-aanbiedingen, +84 eerste Duitse kooplinks, +3 eerste Nederlandse).
  Quotum na die run: **4.370 / 5.000**.
- De geplande crons `08:30Z`, `11:42Z` en `14:47Z` hebben op 14 december **niet** gedraaid. Dat is
  live gecontroleerd via de GitHub API om 14:46Z en 15:00Z: er is geen enkele
  `dual-market-expansion`-run op die tijdstippen. GitHub's scheduled wachtrij levert dus nog
  steeds niet.
- **Restrisico vandaag:** tot de deploy van deze wave draait het oude guardscript. Als de
  fallback-cron van 14:47Z alsnog start, kan die het venster opnieuw verbruiken. Dat is met de
  huidige productiecode niet te voorkomen; na de deploy geldt de nieuwe regel.

---

## 4. P0 — Amazon-bewijsheractisering

### Probleem A — ingevuld fabrikantonderdeelnummer

`manufacturer_part_number: mpnFromCheck(check) || part` is verwijderd. De import scheidt nu:

| Veld | Betekenis |
| --- | --- |
| `searched_part_number` | het nummer dat is gezocht |
| `canonical_part_number` | het canonieke STIHL-nummer |
| `manufacturer_part_number` | alleen een **werkelijk waargenomen** MPN uit de vastgelegde techspecs, anders `null` |
| `manufacturer_part_number_source` | `ARCHIVE_TECHSPECS` of `null` |
| `ean_gtin` + `gtin_source` | alleen een gevalideerde GTIN (`validateGtin`) |
| `independent_evidence_scope` | `ASIN_PART_RELATION`, `PART_ONLY` of `null` |

Bijkomend defect dat hierbij is gevonden: de Nederlandse techspecs gebruiken het label
`Onderdeelnummer`, dat de oude regex niet kende. Daardoor werd een werkelijk vastgelegd MPN
gemist en vervangen door het gezochte nummer. De regex leest nu ook `Onderdeelnummer` en
decodeert HTML-entiteiten. Resultaat: **7** kandidaten hebben een aantoonbaar waargenomen MPN,
**9.016** niet. Die laatsten krijgen geen verzonnen MPN meer.

### Probleem B — onafhankelijk bewijs

`readIndependentEvidenceMap()` legt nu per onderdeel vast welke ASIN('s) het bronrecord noemt
(gestructureerd veld, URL of titel). De import zet `independent_evidence_scope`:

- `ASIN_PART_RELATION` als het bronrecord de ASIN noemt;
- `PART_ONLY` als het record alleen het onderdeel noemt.

`evaluateAmazonCandidate()` geeft bij `PART_ONLY` **`NEEDS_EVIDENCE`** met
`INDEPENDENT_ASIN_RELATION_UNSUPPORTED`. Van de 9.023 kandidaten leunt **4.960** op
onderdeelniveau-bewijs; 74 daarvan zouden zonder die regel activeerbaar zijn geweest.

### Probleem C — verzendbewijs

`deliveryFromCheck()` controleert nu:

- **werkelijke bestemming**: het vastgelegde `glowLoc`-veld van de bronpagina
  (`Nederland`, `Niederlande`, `Locatie bijwerken`, anders) plus expliciete
  bestemmingsmarkeringen in het leverblok;
- **expliciete weigering**: een weigering wint altijd van positieve tekst, ook bij
  tegenstrijdigheid (status `CONFLICTING`, reden `CONFLICTING_NL_DELIVERY_EVIDENCE`);
- **datum van het oorspronkelijke bewijs**: `delivery_checked_at` → `shipping_checked_at` →
  `last_shipping_verified_de` → `checked_at`, met `EVIDENCE_UNDATED`/`EVIDENCE_STALE` (>30 dagen)
  en een harde `NL_DELIVERY_EVIDENCE_STALE` in de engine;
- **marketplace en landscontext**: een NL-bestemming op `amazon.de` bewijst alleen NL-levering,
  nooit DE-levering, en andersom;
- **bestemming buiten de markt**: `Vereinigte Staate...` geeft
  `DESTINATION_OUTSIDE_SUPPORTED_MARKETS` in plaats van een Nederlandse claim.

Dit herstel **hergebruikt bestaand bewijs** in plaats van kandidaten af te schrijven: van de
18.994 vastgelegde productchecks vermeldt `glowLoc` bij **8.673** "Nederland". Die vastgelegde
bestemming werd voorheen genegeerd. Na het herstel hebben **4.449** kandidaten een vastgelegde
NL-bestemming; **3.683** hebben alleen "Locatie bijwerken" of niets en blijven
`NL_DESTINATION_NOT_EVIDENCED`.

### Wat dat met de 15 recent geactiveerde overlay-aanbiedingen doet

`scripts/wave10b_amazon_evidence_audit.mjs` hercontroleert het vrijgegeven document
`data/affiliate/amazon_owner_release_113d.json` tegen de strikte regels, met de bestemming uit de
bestaande archiefcheck van dezelfde ASIN:

| Uitkomst | Aantal |
| --- | ---: |
| Kandidaten in het vrijgavedocument | 15 |
| Zonder vastgelegd NL-bestemmingsbewijs | 0 (bestemming aanvulbaar uit het archief) |
| Volledig READY onder de strikte regel | 0 |
| NEEDS_EVIDENCE onder de strikte regel | 15 |

De 15 aanbiedingen zijn **niet verwijderd of gedegradeerd**: hun productidentiteit rust op het
exacte onderdeelnummer in de titel en de NL-levering is met het archief aan te tonen. Wat niet
standhoudt is het **onafhankelijke bewijs**: dat is onderdeelniveau, geen ASIN-relatie. Dat is
vastgelegd in `output/wave10b/amazon_evidence_audit.json` en zichtbaar in de monitor. Een oordeel
over intrekken is aan de eigenaar; intrekken zonder nieuwe bron zou bestaande dekking kosten en
is niet uitgevoerd.

### Zichtbaarheid van de overlay in productie

Per onderdeelpagina live gecontroleerd (HTTP 200 en de getagde directe link aanwezig):

| Controle | Resultaat |
| --- | ---: |
| Onderdeelpagina's gecontroleerd | 15 |
| HTTP 200 | 15 |
| `https://www.amazon.nl/dp/<ASIN>?tag=srihldecoder2-21` aanwezig | **15 / 15** |

De overlay staat dus niet alleen in Database Monitor maar werkelijk op de onderdeelpagina's.

---

## 5. Amazon-productieconfiguratie (gemeten, zonder geheimen)

| Instelling | Gemeten status (15:38Z, commit `2effeba`) | Bron |
| --- | --- | --- |
| `AMAZON_CONTINUOUS_ENABLED` | **true** (scheduler draait) | `coverage.json → commercial_engines.amazon.scheduler_enabled` |
| `AMAZON_CONTINUOUS_ACTIVATION_ENABLED` | **false** (activatie dicht) | `coverage.json → commercial_engines.amazon.activation_enabled` |
| `AMAZON_DIRECT_ASIN_ENABLED` | onbekend (niet publiek) | Render-env niet leesbaar |
| `AMAZON_CONTINUOUS_INTERVAL_SECONDS` | onbekend (22 cycli op 163 verwerkte kandidaten wijst op de bestaande 900 s-stand) | Render-env niet leesbaar |
| `AMAZON_CONTINUOUS_BATCH_SIZE` | **5** (gemeten laatste batch) | `commercial_engines.amazon.last_batch_size` |
| Daglimiet | **200** (niet 400) | `commercial_engines.amazon.daily_limit` |
| Wachtrij | 2.012 kandidaten, 23 READY, 21 NEEDS_EVIDENCE | `commercial_engines.amazon` |
| Actieve bron | `EVIDENCE_ARCHIVE` | `commercial_engines.amazon.active_sources` |
| `AMAZON_ASSOCIATE_TAG_NL` / `_DE` | tag aanwezig (kooplinks met `srihldecoder2-21` werken) | productiepagina's |
| Kill-switch | uit (scheduler produceert cycli) | `cycles_total: 22` |
| Persistente schijf | `/var/data`, `persistent: true` | `/api/version` |

**Concrete blokkades:**

1. **Render-API geeft 401.** De deploy- en env-var-routes zijn niet leesbaar; ik kan de
   interval-, batch- en tagvariabelen niet onafhankelijk bevestigen.
2. **`/intern/amazon-continuous` geeft 401** ("ongeldige of ontbrekende beheerderssleutel").
   Daardoor zijn de runtime-wachtrij, `READY_FOR_ACTIVATION`-voorraad en de 15 overlay-records
   niet leesbaar vanuit deze omgeving.
3. Daarom is **geen productiepreflight op Render uitgevoerd** en is er **niets geactiveerd**.

### Exacte eenmalige instructie voor de eigenaar (Render → Environment)

Zet deze waarden in de Render-service `stihl-decoder` (Settings → Environment) en herstart:

```text
AMAZON_CONTINUOUS_ENABLED=true
AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true
AMAZON_DIRECT_ASIN_ENABLED=true
AMAZON_CONTINUOUS_INTERVAL_SECONDS=300
AMAZON_CONTINUOUS_BATCH_SIZE=5
AMAZON_ASSOCIATE_TAG_NL=srihldecoder2-21
AMAZON_ASSOCIATE_TAG_DE=srihldecode00-21
```

Laat `AMAZON_CONTINUOUS_KILL_SWITCH` weg of op `false`. Zonder
`AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true` blijft de worker kandidaten beoordelen maar niets
publiceren. Deze wave verandert die autorisatie niet zelf.

---

## 6. Commerciële groei en werkvoorraad

| Meting | Waarde |
| --- | ---: |
| Nieuwe gepubliceerde Amazon-aanbiedingen deze wave | 0 |
| Nieuwe gepubliceerde eBay-aanbiedingen deze wave | 0 (binnen dit venster al geleverd: +83 om 12:06Z) |
| Nieuwe unieke koopbare onderdelen deze wave | 0 |
| Archiefkandidaten ontsloten | 9.023 over 2.158 unieke onderdelen |
| Strikt READY | 0 |
| NEEDS_EVIDENCE | 8.237 |
| REJECTED | 786 |
| Kandidaten met alleen ontbrekend ASIN-bewijs (dichtst bij activatie) | 74 |
| Kandidaten met alleen ontbrekende NL-bestemming | 304 |
| Kandidaten zonder waargenomen MPN | 9.016 |
| Bronbeschikbaarheid | `EVIDENCE_ARCHIVE` READY (9.023); `SITESTRIPE`, `CREATORS_API`, `SUPPLIER_FEED`, `EXISTING_LINKS` = `SOURCE_UNAVAILABLE` |

De dichtstbijzijnde hefboom is **ASIN-gebonden onafhankelijk bewijs** (74 kandidaten) en daarna
**vastgelegde bezorgbestemming** (304 kandidaten). Geen van beide is zonder geautoriseerde bron
(Amazon Creators API, goedgekeurde SiteStripe-batch of leveranciersfeed) te sluiten. Er is niet
gescrapet en er is geen discovery-framework gebouwd.

---

## 7. Gedeelde STIHL-kennisbank

- Workstationpad: `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank`.
- Cloudroute: `gel2701/stihl-knowledge-bank-derived` met `KNOWLEDGE_BANK_DEPLOY_KEY`.
- Gemeten status in deze omgeving: **`KNOWLEDGE_BANK_ACCESS_UNAVAILABLE`**
  (`node scripts/wave8i_knowledge_recovery.mjs` → `knowledge_import.applied: false`).
  Dat is een omgevingsprobleem (geen deploy key in deze sandbox), geen ontbrekende kennisbank.
- Er is niets geïmporteerd en niets verzonnen; de kennisbank is niet opnieuw gebouwd of
  geëxtraheerd.

---

## 8. Commerciële monitoring

`collectCommercialHealthSnapshot()` en `/api/database-monitor/coverage.json` rapporteren nu:

- **per quotumvenster**: `window_outcome`, `window_recorded_at`, `commercial_run_completed`,
  `publication_pending`, `publication_landed` en de telling per uitkomst;
- **netto groei**: `new_active_offers_last_run` uit het ledgerrecord (geen tijdstempel-telling);
- **attributie**: `commercial_outcomes` met nieuwe activaties, verwerkte kandidaten,
  READY/NEEDS_EVIDENCE/REJECTED/SOURCE_UNAVAILABLE, `monitor_corrections: 0` en de regel dat een
  monitorcorrectie geen activatie is;
- **bewijskwaliteit van de overlay**: aantal overlay-aanbiedingen zonder vastgelegd
  NL-bestemmingsbewijs en zonder waargenomen MPN;
- **alarmering**: `EBAY_PUBLICATION_PENDING` zolang een batch alleen nog publicatie nodig heeft.

Op `/database-monitor/` staan dezelfde regels in het blok "Commerciële groei & autonome
affiliate-engines", inclusief de waarschuwing dat "nieuw vandaag" bij eBay ook herbevestigingen
telt.

---

## 9. Wat intact is gebleven

- 3.461 ACTIVE Amazon-aanbiedingen en 13.650 ACTIVE eBay-aanbiedingen: niets verwijderd.
- Canonieke data: 18.480 onderdelen, 181.394 fitments, 504 indexeerbare modellen per taal.
- Two-Gate, GTIN-validatie, `HistoricalMismatches`, marktplaatsvoorwaarden, kill-switches en
  persistente checkpoints.
- De 36.960 dynamische zoeklinks en de tags `srihldecoder2-21` (NL) en `srihldecode00-21` (DE).
- De veiligheidsreserve van 400 Browse-calls en de gedeelde quotumcoördinatie.

---

## 10. Tests en kwaliteit

Gerichte lokale controles (geen volledige suite):

| Controle | Resultaat |
| --- | --- |
| `node --check` op alle gewijzigde bestanden | PASS |
| `npm run test:gate` | 7/7 PASS |
| `tests/wave10b_continuous_commercial_growth.test.js` (nieuw, 12 tests) | PASS |
| `tests/wave10a_autonomous_commercial_growth.test.js` | PASS (twee fixtures bijgewerkt naar de strengere NL-bestemmingsregel) |
| `tests/phase113_amazon_continuous_engine.test.js` | PASS |
| `tests/phase114_amazon_discovery_feed.test.js`, `dual_market_expansion`, `de2_de_activation`, `wave8n_autonomous_growth` | PASS |
| `de11_amazon_refresh`, `de17_evidence_monitor`, `phase100`–`phase105`, `phase54a_h` | PASS |
| `tests/affiliate_foundation.test.js`, `tests/phase113a_amazon_continuous_admin.test.js` | FAIL — `unable to open database file`; op de ongewijzigde baseline `9c68135` identiek (omgevingsfout in deze sandbox: geen SQLite-bestand) |
| `tests/phase54a_parts_amazon_affiliate.test.js` | FAIL — "Must be disabled if tag is missing"; op de ongewijzigde baseline `9c68135` identiek (bestaand) |

Nieuwe regressietests dekken: audit/skip telt niet als dagrun, dispatch respecteert het venster,
mislukte GitHub-query faalt dicht, publicatieherstel zonder live calls, ledger-idempotentie,
geen verzonnen MPN, `PART_ONLY`-bewijs, NL-bestemming (inclusief `glowLoc` en buitenland),
tegenstrijdig/geweigerd verzendbewijs, verouderd bewijs en de monitoruitkomsten.

Volledige CI op PR #388: `quality-gate`, `trust-audit`, `browser-e2e`, alle zes
`node-contract-shard`-jobs en de aggregatie `node-contract-tests` zijn **groen** op de
uiteindelijke head `27154ad` (run `49321038872`).

---

## 11. Resterende blokkades

1. **Amazon-activatie staat uit in productie** (`AMAZON_CONTINUOUS_ACTIVATION_ENABLED` niet `true`).
   Zonder die schakelaar publiceert de worker niets, ook niet als bewijs volledig is.
2. **Geen Render-API- of beheerssleutel** in deze omgeving: geen deploypreflight, geen
   runtime-wachtrij, geen env-var-uitlezing (`/api/...` geeft 401 op `/intern/*`).
3. **Geen geautoriseerde Amazon-bron**: Creators API-credentials, SiteStripe-batch,
   leveranciersfeed en bestaand-linksbestand ontbreken. Daardoor kan het ontbrekende
   ASIN-gebonden bewijs niet automatisch worden aangevuld.
4. **Kennisbank niet bereikbaar** vanuit deze sandbox (`KNOWLEDGE_BANK_ACCESS_UNAVAILABLE`).
5. **Geen live eBay-batch gestart** omdat het venster al correct verwerkt is; de geplande crons
   van vandaag zijn door GitHub niet geleverd.
6. **Geen native CI- of productievalidatie uitgevoerd** vóór de PR; die volgt via GitHub Actions en
   de Render-deploy.

---

## 12. Noodzakelijke gebruikersacties

1. Zet de zeven Amazon-variabelen uit §5 in Render en herstart de service.
2. Lever een geautoriseerde bron voor ASIN-gebonden bewijs (Creators API-credentials of een
   goedgekeurde SiteStripe-batch) zodat de 74 + 304 kandidaten kunnen worden aangevuld.
3. Beslis of de 15 bestaande overlay-aanbiedingen mogen blijven staan op onderdeelniveau-bewijs;
   de wave heeft ze niet verwijderd en niets versoepeld.

---

## 13. Release

| Stap | Resultaat |
| --- | --- |
| Featurebranch | `freebuff/3bf727302c64121fb383f69f` vanaf `9c68135` |
| PR | **#388** — <https://github.com/gel2701/stihl-decoder/pull/388> (gemerged) |
| Commits | `7d82378` (code + tests + rapport), `7287f09` (branchnaam), `f459a64` (monitorvergelijking), `93c3ce8` (releasegegevens), `8bf1368` en `27154ad` (samenvoegen actuele `main`, inclusief fase 115) |
| CI op `27154ad` | run `49321038872`: `quality-gate`, `trust-audit`, `browser-e2e`, `node-contract-shard (1/6 … 6/6)` en `node-contract-tests` — alle groen |
| Squash-merge | **`2effeba6609248fe5ee369c680df1372061e0497`** op `main` |
| Render-deploy | **15:35:14Z**, `/api/version` = `2effeba`, `environment: production` |
| Productie na deploy | `/api/database-monitor/coverage.json` HTTP 200 met de nieuwe `window_outcome`- en `commercial_outcomes`-velden; `/database-monitor/` HTTP 200 met "Quotumvenster", "Commerciële batch afgerond" en de overlay-bewijsregel |
| Overlay-kooplinks | 15/15 onderdeelpagina's HTTP 200 met de getagde directe link (vóór de deploy gemeten; overlay staat nu op 29 aanbiedingen) |

---

## 14. Gewijzigde bestanden

- `src/affiliate/DailyRunLedger.js` (nieuw) — duurzaam resultaatrecord per quotumvenster.
- `src/affiliate/WorkflowCoordinator.js` — uitkomstgerichte guard, publicatieherstel, fail-closed query.
- `scripts/check_daily_ebay_run_guard.mjs` — ledger, modus en herstel-id's.
- `scripts/record_ebay_daily_run_outcome.mjs` (nieuw) — vastleggen van de uitkomst.
- `.github/workflows/dual-market-expansion.yml` — modusgestuurde uitvoering, geen live calls bij
  audit/herstel, ledger in de automatische PR.
- `src/affiliate/AmazonContinuousSources.js` — MPN-scheiding, ASIN-gebonden onafhankelijk bewijs,
  strikte bestemmings- en datumcontrole op verzendbewijs.
- `src/affiliate/AmazonContinuousEngine.js` — `PART_ONLY` → `NEEDS_EVIDENCE`, NL-bestemming en
  bewijsdatum verplicht, herkomst in het aanbod.
- `src/databaseMonitor.js`, `src/components/DatabaseMonitorTemplate.js` — dagrun-uitkomsten,
  bewijskwaliteit en attributie.
- `scripts/phase113b_activation_inventory.mjs` — geeft de nieuwe bewijsvelden door.
- `tests/wave10b_continuous_commercial_growth.test.js` (nieuw), `tests/wave10a_autonomous_commercial_growth.test.js`.
- `scripts/wave10b_amazon_evidence_audit.mjs` (nieuw) + `output/wave10b/amazon_evidence_audit.json`,
  `output/wave10b/AMAZON_EVIDENCE_AUDIT.md`.
