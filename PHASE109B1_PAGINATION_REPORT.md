# STIHLDecoder — Fase 109B.1: eBay-paginering & herstel van mislukte zoekrondes

## 1. Status

- **Alleen code, generator, zoekplan en tests zijn aangepast.** Er is vanuit deze omgeving geen live eBay-run uitgevoerd en geen productiestore gewijzigd; de productie blijft op **8.745 ACTIVE** eBay-aanbiedingen / **4.330** unieke koopbare onderdelen.
- **De PR is mergeklaar, niet gemerged.** Een merge start automatisch een Render-deploy en zou een lopende Render Shell-batch kunnen onderbreken. De Render-API van dit account geeft `Unauthorized` (`RENDER_LIST_SERVICES`), dus er kan niet worden vastgesteld of er nu een batch loopt.

## 2. Oorzaak (bewezen in de code)

`PHASE109B_SELLER_ROUTES` en `PHASE109B_OEM_SWEEP_TERMS` beschreven vervolgpagina's als `offsets: [50, 250, 450]` — een erfenis van Fase 109, waar met `limit=50` werd gezocht. Fase 109B verhoogde de paginagrootte naar `limit=200` maar hield die offsets. eBay Browse accepteert alleen `offset === 0 || offset % limit === 0`; `50 % 200`, `250 % 200` en `450 % 200` zijn geen 0.

Gevolg: **63 van de 143** geplande pagina's (in **38** pagineringsgroepen) konden per definitie alleen HTTP 400 opleveren. Twaalf zoekrondes verbruikten daadwerkelijk een call op zo'n onmogelijke pagina, drie rondes eindigden `DONE` en drie vervolgpagina's werden als `SKIPPED_EXHAUSTED_PAGE` afgeboekt.

Daar bovenop gold een tweede fout: de engine sloeg een zoekronde over zodra `progress.done_sweeps[task.id]` bestond. Een `ERROR`-vermelding maakte een zoekronde daardoor onzichtbaar voor de werkvoorraad, terwijl er niets was opgehaald.

## 3. Wat is aangepast

### 3.1 Eén centrale pagineringspoort (`src/affiliate/EbayBrowsePagination.js`)

- `validateBrowsePagination()` keurt offset/limiet, `limit` 1-200, `offset` 0-10.000 en de deelbaarheidsregel.
- `EbayBrowseApiClient.searchSweep()` roept die validatie aan **vóór** het OAuth-token en vóór elk HTTP-verzoek. Een ongeldige pagina geeft `pagination_rejected: true` met de echte reden en kost geen Browse-call.
- De engine valideert daarnaast zelf vóór het ophogen van de call-teller, zodat een ongeldige taak als `INVALID_PAGINATION` in het checkpoint belandt zonder dat er een call is verstuurd.

### 3.2 Dekkingsgestuurde planning in plaats van een offsetlijst

- `blocks` (aantal blokken van 200 resultaten) vervangt de hardgecodeerde offsetlijst in de bronconfiguratie.
- `buildCoverageIndex()` leest de echte checkpoints: een `DONE`-pagina dekt `[offset, offset + min(raw_count, limit))` en een pagina die minder dan `limit` resultaten teruggaf (of `total` bereikte) bewijst dat de resultatenset daar eindigt.
- `planCoveragePages()` legt geldige pagina's over het niet-gedekte bereik: `limit=200` waar het raster past, en kleinere geldige pagina's (`50`, dan `100`) om de ruimte achter een oude `limit=50`-pagina te vullen. Zo blijven `offset` en `limit` altijd geldig én aaneengesloten.
- **Een oude `DONE`-pagina van 50 resultaten geldt nooit als een volledig onderzochte pagina van 200.** De planner begint dan bij 50 en dekt 50-200 met twee geldige pagina's. Pas vier opeenvolgende 50-pagina's (0, 50, 100, 150) dekken het eerste blok van 200 en laten het overslaan.
- Volledig gedekte bereiken worden niet opnieuw bevraagd; de 58 oorspronkelijke Phase 109-sweeps worden nog steeds nooit herhaald (hun 50-pagina op offset 0 wordt als gedekt beschouwd).

### 3.3 `ERROR` is niet langer "afgerond"

- `isDefinitiveSweepCompletion()`: alleen `DONE` en `SKIPPED_EXHAUSTED_PAGE` gelden als definitief. `ERROR`, `INVALID_REQUEST`, `INVALID_PAGINATION`, `AUTH_FAILED` en `RETRY_EXHAUSTED` houden de zoekronde in de werkvoorraad en maken de run onvolledig.
- `classifySweepFailure()` onderscheidt **ongeldige aanvraag** (400/422 — nooit opnieuw), **quotum** (429 — stop en hervat later), **auth** (401/403), **tijdelijk** (5xx/netwerk) en **onbekend**.
- `nextSweepAttemptState()` begrenst pogingen (`maxSweepAttempts`, standaard 3) en slaat `attempts` op in het checkpoint, zodat een herstart de teller niet reset. Alleen tijdelijke fouten worden opnieuw geprobeerd.
- De echte eBay-foutcode en -melding worden bewaard: `searchSweep()` leest de foutbody (`errors[].errorId`, `message`, `longMessage`) en de checkpointvermelding krijgt `error_code`, `error_message`, `http_status`, `ebay_errors` en een begrensde `error_history`.
- Bij een geslaagde herkansing blijft de foutgeschiedenis staan (`recovered_from_errors`, `previous_error`, `error_history`), zodat de 12 HTTP 400-rondes traceerbaar blijven.

### 3.4 Migratie zonder reset

- `runLive()` bouwt de 109B-werkvoorraad nu bij elke run opnieuw uit **alle** bestaande checkpoints (`/var/data/phase109/batches`, `/var/data/phase109b/batches`, `output/phase109*`) in plaats van een verouderd plan te hergebruiken. Bestaande voortgang wordt dus hervat, niet gewist.
- Nieuwe taak-ID's bevatten de paginagrootte (`...:off50_l50`), zodat een oude foutvermelding (`...:off50` met `limit=200`) als historie bewaard blijft en niet door een nieuwe, geldige pagina wordt overschreven.
- Er is geen globale reset, geen `--reset`, en geen checkpoint of store-record verwijderd.

### 3.5 Generator, bronconfiguratie en zoekplan

- `scripts/phase109_ebay_expansion.mjs`: nieuwe modus `--mode build_109b_plan` regenereert het plan zonder SQLite of eBay-credentials; `build_109b` schrijft het pagineringscontract en de audit mee en weigert een ongeldig plan.
- `output/phase109b/sweep_plan_109b.json`: **143 → 181** pagina's, **0** ongeldige combinaties, 102 groepen volledig gedekt. Voorbeeld `daltonsatvs` (NL): `[50/200, 250/200, 450/200]` → `[50/50, 100/100, 200/200, 400/200]` (dekt 50-600 zonder gat).
- Alle 38 groepen die ongeldige pagina's bevatten, hebben nu een geldige vervanger (0 groepen zonder dekking).

## 4. Tests

`node --test tests/phase109b1_pagination_recovery.test.js` — 9/9 groen, plus de bestaande 109-suites (31/31 totaal):

1. elke denkbare ongeldige combinatie wordt geweigerd en elke geldige geaccepteerd;
2. het gegenereerde plan is geldig en dekt elke groep zonder hiaten/overlap;
3. het gecommitte plan bevat 0 ongeldige pagina's;
4. een oude `DONE`-pagina van 50 resultaten levert geldige pagina's 50/100 op (en vier 50-pagina's laten het 200-blok overslaan; een uitgeputte 50-pagina vraagt niets meer);
5. `ERROR` blijft herstelbaar, tijdelijke fouten worden begrensd herhaald (3 pogingen), 400 wordt nooit herhaald, 429 is een quotumstop;
6. een ongeldige taak wordt vóór verzending geblokkeerd (0 Browse-calls);
7. de client weigert een ongeldige pagina zonder HTTP-verzoek en bewaart `errorId`/`message` van een 400;
8. `DONE` en `SKIPPED_EXHAUSTED_PAGE` worden bij hervatten niet herhaald;
9. bestaande ACTIVE-aanbiedingen blijven intact en een checkpoint hervat na een callbudgetstop.

Daarnaast groen: `npm run test:gate` (consistentie + affiliate quality gate), `tests/phase109_ebay_expansion.test.js`, `phase109a_memory_and_resilience`, `phase109c_checkpoint_durability`, `phase109b_high_yield_seller_expansion`.

## 5. Productievervolg (Render Shell)

Geen reset, geen nieuwe batch-id nodig: de run leest alle bestaande checkpoints en plant alleen wat nog niet definitief is afgerond.

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109b --max-sweeps 25 --max-calls 500 --safety-margin 500 --memory-limit-mb 2048 --memory-headroom-mb 256
```

Na afloop (of tussentijds) de stand opvragen:

```bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile
```

## 6. Wat de run zelf rapporteert

De uitvoer bevat per run exact de gevraagde cijfers:

- `run_metrics.sweeps_completed` / `cumulative_metrics.sweeps_completed` — werkelijk uitgevoerde, geslaagde zoekrondes;
- `run_metrics.sweeps_recovered_from_error` — eerder foutgelopen pagina's die nu `DONE` zijn;
- `run_metrics.sweeps_pending` en `pending_sweeps` — rondes die nog openstaan (inclusief begrensd mislukte);
- `run_metrics.new_active_offers`, `new_first_buy_links`, `activations_by_seller`, `activations_by_category`;
- `store.active_before` / `store.active_after` en `cumulative_metrics.combined_buyable_after_run` — nieuwe ACTIVE en unieke koopbare onderdelen.

Het aantal unieke onderdelen dat voor het eerst koopbaar werd, is `store.active_after − store.active_before` alleen wanneer geen enkel onderdeel al een andere ACTIVE-aanbieding had; exact is het `run_metrics.new_first_buy_links` (aanbiedingen op een onderdeel zonder enige bestaande kooplink), te controleren met `--mode reconcile` (`counts.persistent_combined_buyable_parts` en `counts.duplicate_composite_keys`).

## 7. Niet gedaan / beperkingen

- **Geen merge.** De Render-API geeft `Unauthorized`, dus een actieve Render Shell-batch is niet controleerbaar; de opdracht schrijft in dat geval een mergeklare PR voor.
- **Geen live run** en dus nog geen gemeten aantallen nieuwe ACTIVE-aanbiedingen: die komen uit de eerstvolgende Render-run hierboven.
- De productiecheckpoints zijn hier niet leesbaar (`/var/data`), dus het gecommitte plan is gegenereerd met de lokale checkpointstand; de runtime bouwt het plan altijd opnieuw uit de werkelijke checkpoints.
- Lokaal konden de SQLite-afhankelijke suites niet draaien (native `better-sqlite3` is in deze omgeving niet gebouwd); de relevante 109-suites en de CI-gates draaien wel groen.
