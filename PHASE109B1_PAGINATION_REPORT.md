# STIHLDecoder — Fase 109B.1: eBay-paginering & herstel van mislukte zoekrondes

## 1. Status

- **Code, generator, zoekplan en tests zijn aangepast; er is geen live eBay-run uitgevoerd** en geen productiestore gewijzigd. De laatst bevestigde productiebaseline blijft **8.745 ACTIVE** eBay-aanbiedingen en **4.330** unieke koopbare onderdelen.
- De branch is bijgewerkt naar de nieuwste `main` (`62777aff`, PR #234) en bevat die wijzigingen ongewijzigd.
- **De PR is mergeklaar.** Of er een actieve Render Shell-batch loopt, is niet controleerbaar: de Render-API van dit account geeft `Unauthorized` (`RENDER_LIST_SERVICES`), en `/api/version` toont alleen de laatste deploy.

## 2. Oorzaak (bewezen in de code)

`PHASE109B_SELLER_ROUTES` en `PHASE109B_OEM_SWEEP_TERMS` beschreven vervolgpagina's als `offsets: [50, 250, 450]` — een erfenis van Fase 109, waar met `limit=50` werd gezocht. Fase 109B verhoogde de paginagrootte naar `limit=200` maar hield die offsets. eBay Browse accepteert alleen `offset === 0 || offset % limit === 0`; `50 % 200`, `250 % 200` en `450 % 200` zijn geen 0.

Gevolg: **63 van de 143** geplande pagina's (in **38** pagineringsgroepen) konden per definitie alleen HTTP 400 opleveren; twaalf zoekrondes verbruikten daar een call op.

Daarnaast gold een zoekronde als afgerond zodra `progress.done_sweeps[task.id]` bestond — ook bij `status: ERROR`. En `Number(null) === 0` liet een `DONE`-pagina met `total: null` als "uitgeput" gelden, waardoor resterende pagina's uit de werkvoorraad verdwenen.

## 3. Wat is aangepast

### 3.1 Eén centrale pagineringspoort (`src/affiliate/EbayBrowsePagination.js`)

- `validateBrowsePagination()` keurt offset/limiet, `limit` 1-200, `offset` 0-10.000 en de deelbaarheidsregel.
- `EbayBrowseApiClient.searchSweep()` roept die validatie aan **vóór** het OAuth-token en vóór elk HTTP-verzoek. Een ongeldige pagina geeft `pagination_rejected: true` met de echte reden en kost geen Browse-call.
- De engine valideert daarnaast zelf vóór het ophogen van de call-teller: een ongeldige taak wordt `INVALID_PAGINATION` zonder call.

### 3.2 Geen bewijs uit null/undefined (`readReportedCount`)

- `null`, `undefined`, lege strings, `NaN` en negatieve waarden betekenen **onbekend**, nooit nul. Een expliciete `0` blijft een echte nul.
- `buildCoverageIndex()` gebruikt die lezer voor `raw_count`, `summaries` én `total`: een pagina met `total: null` wordt niet uitgeput verklaard. Ontbreekt elk aantal, dan dekt de pagina **niets** en wordt ze opnieuw onderzocht in plaats van resultaten te verbergen.
- De engine leest `res.raw_count` en `res.total` op dezelfde manier: een volle pagina met onbekend totaal houdt de vervolgpagina's beschikbaar (`pageExhausted` blijft false).

### 3.3 Dekkingsgestuurde planning, alleen met bewijs

- `blocks` (aantal blokken van 200 resultaten) vervangt de hardgecodeerde offsetlijst.
- `planCoveragePages()` legt geldige pagina's over het niet-gedekte bereik: `limit=200` waar het raster past, kleinere geldige pagina's (`50`, `100`) om de ruimte achter een bewezen `limit=50`-pagina te vullen. Zonder bewijs start het plan op offset 0 en dekt het de volle 200-blokken.
- **Een oude `DONE`-pagina van 50 resultaten geldt nooit als een volledig onderzochte pagina van 200**: de planner begint bij 50 en dekt 50-200 met twee geldige pagina's; vier opeenvolgende 50-pagina's laten het 200-blok overslaan.
- **De 58 oorspronkelijke Phase 109-sweeps gelden alleen als onderzocht bij checkpoint-bewijs.** Zonder `DONE`-vermelding start het plan op offset 0 in plaats van resultaten 1-50 over te slaan. Het plan rapporteert dat expliciet in `original_sweep_evidence` (`with_evidence`, `without_evidence`, `not_planned`).

### 3.4 `ERROR` is niet langer "afgerond"

- `isDefinitiveSweepCompletion()`: alleen `DONE` en `SKIPPED_EXHAUSTED_PAGE` gelden als definitief.
- `classifySweepFailure()` onderscheidt **ongeldige aanvraag** (400/422 — nooit opnieuw), **quotum** (429 — stop en hervat later), **auth** (401/403), **tijdelijk** (5xx/netwerk) en **onbekend**.
- `nextSweepAttemptState()` begrenst pogingen (`maxSweepAttempts`, standaard 3) en slaat `attempts` op in het checkpoint. Alleen tijdelijke fouten worden opnieuw geprobeerd.
- De echte eBay-foutcode en -melding worden bewaard (`error_code`, `error_message`, `http_status`, `ebay_errors`) plus een begrensde `error_history`; bij herstel blijven `recovered_from_errors` en `previous_error` staan, zodat de 12 HTTP 400-rondes traceerbaar blijven.

### 3.5 Migratie zonder reset

- `--phase 109b` bouwt de werkvoorraad bij elke run opnieuw uit **alle** bestaande checkpoints in plaats van een verouderd plan te hergebruiken. Bestaande voortgang wordt hervat, niet gewist.
- Nieuwe taak-ID's bevatten de paginagrootte (`...:off50_l50`), zodat oude foutvermeldingen als historie bewaard blijven.
- Geen globale reset, geen `--reset`, geen verwijderd checkpoint of store-record.

### 3.6 Generator, bronconfiguratie en zoekplan

- `scripts/phase109_ebay_expansion.mjs`: `--mode build_109b_plan` regenereert het plan zonder SQLite of eBay-credentials; `build_109b` schrijft het pagineringscontract, de audit en het bewijsoverzicht mee en weigert een ongeldig plan.
- `output/phase109b/sweep_plan_109b.json`: **143 pagina's, 0 ongeldige combinaties**, 102 groepen volledig gedekt, **0 hiaten/overlap/duplicaten**. `saegenspezi_de` staat erin (DE, offset 0 en 200).
- Alle 38 groepen die ongeldige pagina's bevatten, hebben een geldige vervanger; de 38 originele groepen die 109B opnieuw bezoekt starten op 0 zolang er geen checkpoint-bewijs is.

## 4. Tests

`node --test tests/phase109b1_pagination_recovery.test.js` — **12/12** groen; 109-suites samen **34/34**:

1. elke ongeldige offset/limiet-combinatie wordt geweigerd, elke geldige geaccepteerd;
2. het gegenereerde plan is geldig en dekt elke groep zonder hiaten/overlap;
3. het gecommitte plan bevat 0 ongeldige pagina's, 58 oorspronkelijke sweeps correct verdeeld en `saegenspezi_de`;
4. een oude `DONE`-pagina van 50 resultaten levert geldige pagina's 50/100 op (en vier 50-pagina's laten het 200-blok overslaan; een uitgeputte pagina vraagt niets meer);
5. `ERROR` blijft herstelbaar, tijdelijke fouten worden begrensd herhaald (3 pogingen), 400 nooit, 429 is een quotumstop;
6. een ongeldige taak wordt vóór verzending geblokkeerd (0 Browse-calls);
7. de client weigert een ongeldige pagina zonder HTTP-verzoek en bewaart `errorId`/`message` van een 400;
8. `DONE` en `SKIPPED_EXHAUSTED_PAGE` worden bij hervatten niet herhaald;
9. `null`/`undefined`/lege totalen bewijzen nooit nul resultaten; een expliciete `total: 0` wel;
10. een volle pagina met onbekend totaal houdt de volgende pagina in de run;
11. de oorspronkelijke 58 pagina's gelden alleen als onderzocht mét checkpoint-bewijs;
12. bestaande ACTIVE-aanbiedingen blijven intact en een checkpoint hervat na een callbudgetstop.

Daarnaast groen: `npm run test:gate`, `tests/phase109_ebay_expansion.test.js`, `phase109a_memory_and_resilience`, `phase109c_checkpoint_durability`, `tests/phase109b_high_yield_seller_expansion.test.js` (34 tests in de 109-suite).

### Waarom het plan 143 pagina's telt en niet 181

Het eerdere plan van **181** pagina's behandelde de 58 oorspronkelijke Phase 109-sweeps als onderzocht op hun `limit=50`-pagina zonder dat daar bewijs voor was. Na de bewijsgating starten die 38 groepen op offset 0 en dekken ze het eerste blok met één `limit=200`-pagina in plaats van met de fijnmazige 50/100-pagina's: **143 geldige pagina's** met dezelfde of grotere dekking, **0** ongeldige combinaties, **0** hiaten, **0** overlap en **0** duplicaten. Alle 143 pagina's zijn opnieuw gevalideerd; `saegenspezi_de` staat met `offset 0` en `200` in het plan. Zodra de productiecheckpoints een `DONE`-vermelding voor zo'n originele pagina bevatten, verschuift de runtime-planner die groep automatisch naar 50.

## 5. Productievervolg (Render Shell)

Geen reset en geen nieuwe batch-id nodig: de run leest alle bestaande checkpoints en plant alleen wat nog niet definitief is afgerond.

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109b --max-sweeps 25 --max-calls 500 --safety-margin 500 --memory-limit-mb 2048 --memory-headroom-mb 256
```

Controleer vóór het starten of er nog een batch loopt:

```bash
ps aux | grep '[p]hase109_ebay_expansion' || echo "geen actieve batch"
```

Na afloop (of tussentijds) de stand opvragen:

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile
```

## 6. Wat de run rapporteert

- `run_metrics.sweeps_completed` / `cumulative_metrics.sweeps_completed` — werkelijk geslaagde zoekrondes;
- `run_metrics.sweeps_recovered_from_error` — eerder foutgelopen pagina's die nu `DONE` zijn;
- `run_metrics.sweeps_pending` en `pending_sweeps` — nog openstaande rondes;
- `run_metrics.new_active_offers`, `new_first_buy_links`, `activations_by_seller`, `activations_by_category`;
- `store.active_before` / `store.active_after` en `cumulative_metrics.combined_buyable_after_run`.

Het aantal unieke onderdelen dat voor het eerst koopbaar werd, is exact `run_metrics.new_first_buy_links`; te controleren met `--mode reconcile` (`counts.persistent_combined_buyable_parts`, `counts.duplicate_composite_keys`).

## 7. Niet gedaan / beperkingen

- **Geen merge**: de Render-API geeft `Unauthorized`, dus een actieve Render Shell-batch is niet controleerbaar. De PR staat mergeklaar; met bovenstaande `ps`-controle kan de merge direct veilig worden uitgevoerd.
- **Geen live run**: nieuwe ACTIVE-aantallen komen uit de eerstvolgende Render-run.
- De productiecheckpoints zijn hier niet leesbaar (`/var/data`), dus het gecommitte plan is gegenereerd met de lokale checkpointstand (0 checkpoints); de runtime bouwt het plan altijd opnieuw uit de werkelijke checkpoints.
- Lokaal konden de SQLite-afhankelijke suites niet draaien (native `better-sqlite3` ontbreekt); de relevante 109-suites en de CI-gates draaien wel groen.
