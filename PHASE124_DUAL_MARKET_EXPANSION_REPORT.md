# Fase 124 — Dual-Market Expansion After Quota Reset

**Periode:** 17 december 2026 (UTC)
**Website:** `https://www.stihldecoder.nl` (Render)
**Repository:** `gel2701/stihl-decoder`
**Datacommit productie:** `f5b590dd2f779be8afd2b0f48e5a9467d6efead6` (PR #439; live hervatting 541 checkpoints + import 118 aanbiedingen)
**Laatste productiecommit:** `e561fdf0d3e28d23a385763d6702f7831723dce9` (PR #440; rapportage/resultaten, docs-only)
**Vorige datacommit:** `dd1147f64209127da9e6d83254a694a2f1bf5bc5` (PR #438; offline herstel 1 aanbieding)
**Baseline vóór Fase 124:** `871d6a09e3be5d4de9acbc9faab9bc4ad9b1627a`
**Status:** afgerond. De volledige Fase 123-werkvoorraad is hervat: 542 resterende onderdelen verwerkt (1 offline herstel + 541 live in 22 batches), 108 eerder onderzochte onderdelen niet opnieuw aangeraakt, 0 open checkpoints, add-only import van 119 ACTIVE-aanbiedingen en productieverificatie na deploy.

## 0. Uitkomst in één alinea

Het eBay Browse-quotum was vóór de reset **70 resterend** (limiet 5.000, gebruikt 4.930, 03:49Z) tegen de reserve van 120. Daardoor zijn vóór de reset **0 live calls** uitgevoerd en zijn de 541 open checkpoints bewaard. Eén eerder opgeslagen NEEDS_EVIDENCE-kandidaat (`11061621110`, eBay.nl, `v1|284171045146|0`) is offline hersteld met bestaand bewijs en add-only geïmporteerd (0 calls). Na de reset van 08:00Z is het quotum opnieuw gemeten: **5.000 resterend** (0 gebruikt, reset `2026-12-18T08:00:00Z`, geen 429/block). De 541 bewaarde checkpoints zijn hervat met de bestaande engine en ledgers in **22 batches van maximaal 25**: **2.179 live calls** (1.964 search + 215 getItem), **0 fouten**, 149 ACCEPT-aanbiedingen, 69 REVIEW, 193 REJECT en 130 NO_LISTING_FOUND. Na de run stonden **2.830 calls** resterend, ruim boven de reserve. Add-only import voegde in totaal **119 ACTIVE-aanbiedingen** toe (49 eBay.nl, 70 eBay.de; 1 offline + 118 live; 0 updates, 0 conflicten, 0 gate-afwijzingen). Dat leverde **16 eerste NL-**, **70 eerste DE-** en **74 eerste gecombineerde koopmogelijkheden** op. Productie na deploy `f5b590dd`: **119/119 nieuwe aanbiedingen gecontroleerd** (NL- en DE-pagina), **118/118 live PASS** en **39/39 retentie PASS**. De dekking groeide van NL 7.604 → **7.620**, DE 3.772 → **3.842** en gecombineerd 7.617 → **7.691**; alleen DE 13 → **71**, alleen NL 3.845 → **3.849**, beide 3.759 → **3.771**, geen van beide 10.863 → **10.789**. eBay staat op **13.835 ACTIVE / 6.220 onderdelen**; Amazon bleef ongewijzigd op **3.600 ACTIVE / 2.180 onderdelen**.

## 1. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Actuele quota vóór/na | Vóór reset: **70 → 70** resterend (limiet 5.000, gebruikt 4.930, 03:49Z/03:55Z, 0 calls wegens reserve 120). Na reset: **5.000** resterend (0 gebruikt, 08:33Z, reset `2026-12-18T08:00:00Z`) → na live run **2.830** resterend (analytics count 2.170; lokaal 2.179 calls geregistreerd, 09:09Z). 0 HTTP 429, niet geblokkeerd; marktplaatsen `EBAY_NL` en `EBAY_DE` |
| Resterende Fase 123-onderdelen | **542** bij aanvang (442 P0, 100 P1); 108 eerder onderzochte onderdelen overgeslagen; na offline herstel 541 open checkpoints (441 P0, 100 P1); na live run **0** |
| Nieuwe onderdelen verwerkt | **542** (1 offline herstel + 541 live in 22 batches van max. 25; geen nieuwe werkvoorraad) |
| Nog niet verwerkte onderdelen | **0** |
| API-calls gebruikt | **2.179** live Browse-calls (1.964 search + 215 `getItem`, 0 `getItems`); **0** calls voor offline herstel/review; quota-analytics zijn read-only |
| Calls per onderdeel | **4,03** (2.179 live calls / 541 live onderzochte onderdelen; 4,02 over alle 542 verwerkte onderdelen) |
| REVIEW-kandidaten gericht hersteld | **1** uit 32 opgeslagen NEEDS_EVIDENCE-kandidaten op 31 werkvoorraadonderdelen (offline hergebruik van bestaand bewijs, 0 calls). De 828 eerdere REVIEW-kandidaten zijn niet opnieuw massaal onderzocht; 69 live REVIEW-kandidaten blijven met blokkadereden bewaard |
| NEEDS_EVIDENCE → ACCEPT | **1** uit eerdere opgeslagen NEEDS_EVIDENCE-kandidaten (`11061621110`, offline); daarnaast **149** nieuwe ACCEPT-aanbiedingen uit live Browse-bewijs (totaal 150 ACCEPT-aanbiedingen in Fase 124) |
| Nieuwe ACTIVE eBay.nl | **49** (1 offline + 48 live; archief NL 7.116 → 7.165) |
| Nieuwe ACTIVE eBay.de | **70** (0 offline + 70 live; archief DE 4.050 → 4.120) |
| Nieuwe eerste NL-koopmogelijkheden | **16** (1 offline + 15 live) |
| Nieuwe eerste DE-koopmogelijkheden | **70** (0 offline + 70 live) |
| Nieuwe eerste gecombineerde koopmogelijkheden | **74** (1 offline + 73 live; elk onderdeel maximaal eenmaal geteld) |
| Bestaande ACTIVE met extra landdekking | **0** (geen bestaand ACTIVE-record verrijkt; 2 bestaande NL-koopbare onderdelen kregen een nieuwe DE-aanbieding en tellen als eerste DE-koopmogelijkheid) |
| Alleen NL koopbaar | **3.849** (was 3.845; +4) |
| Alleen DE koopbaar | **71** (was 13; +58) |
| Beide landen koopbaar | **3.771** (was 3.759; +12) |
| Geen van beide landen koopbaar | **10.789** (was 10.863; -74) |
| Unieke koopbare onderdelen NL | **7.620** (was 7.604; +16) |
| Unieke koopbare onderdelen DE | **3.842** (was 3.772; +70) |
| Unieke koopbare onderdelen gecombineerd | **7.691** (was 7.617; +74) |
| eBay ACTIVE totaal | **13.835** productie (was 13.734; +101) / **6.220** onderdelen; archief **11.285** ACTIVE (was 11.166; +119) / **4.243** onderdelen |
| Amazon ACTIVE totaal | **3.600** offers / **2.180** onderdelen; ongewijzigd, geen nieuwe geautoriseerde bron |
| Productiepagina's NL gecontroleerd | **119** nieuwe aanbiedingen (1 offline + 118 live): HTTP 200, onderdeelnummer, item-ID, campagne `5339245312` en directe kooplink voor NL-bewijs; **1/1 offline PASS + 118/118 live PASS**; daarnaast **39/39** retentiecontroles PASS |
| Productiepagina's DE gecontroleerd | **119** nieuwe aanbiedingen (1 offline + 118 live): HTTP 200, onderdeelnummer, campagne `5339245312`; NL-only aanbiedingen niet als directe DE-kooplink/badge en DE-only aanbiedingen niet als directe NL-kooplink/badge; **1/1 offline PASS + 118/118 live PASS**; daarnaast **39/39** retentiecontroles PASS |
| Bestaande ACTIVE behouden | **Ja**: add-only import (0 updates, 0 conflicten); 39/39 retentie PASS; geen verlies van NL-, DE- of gecombineerde dekking; Amazon 3.600 / 2.180 ongewijzigd |
| CI-status | **Groen (10/10)** voor PR #437 (run `49971746415`), PR #439 (run `50017838020`) en PR #440; 6 contract-shards, node-contract-tests, trust-audit, browser-e2e en quality-gate |
| PR-nummer | **#437** (offline herstel + import 1), **#439** (live hervatting 541 checkpoints + import 118), **#438** en **#440** (rapportage/resultaten) |
| Productiecommit | Datacommit **`f5b590dd2f779be8afd2b0f48e5a9467d6efead6`** (PR #439, deployed `2026-12-17T09:19:39.589Z`); laatste deploy **`e561fdf0d3e28d23a385763d6702f7831723dce9`** (PR #440, docs-only, deployed `2026-12-17T09:34:49.469Z`; dekkingssnapshot na deze deploy bevestigt 7.620 / 3.842 / 7.691) |

Toelichting quota: de geplande reset van 17 december 2026 08:00 UTC is niet als bewijs gebruikt. De quotumvoorziening is vóór en na de reset opnieuw gemeten. De 5.000 bulk-calls zijn niet gebruikt omdat bulk alleen levering/GTIN/affiliate zonder productidentiteit levert en een vaste NL-context heeft.

## 2. Werkvoorraad, batches, checkpoints en REVIEW

- **Bestaande Fase 123-werkvoorraad:** `output/phase123/commercial_workstock.json` (650 onderdelen). De 108 eerder onderzochte onderdelen en hun complete checkpoints zijn niet opnieuw onderzocht of aangeroepen. Geen nieuwe engine, geen nieuwe werkvoorraad en geen nieuwe prioriteringsarchitectuur.
- **Offline herstel (0 calls):** 542 resterende onderdelen zijn tegen productiedekking geclassificeerd (442 P0, 100 P1; 17 eerdere `DEFERRED_QUOTA` herkenbaar). 32 opgeslagen NEEDS_EVIDENCE-kandidaten op 31 onderdelen zijn offline geëvalueerd met bestaande `EbayHighVolumeEngine` en `EbayEvidenceRegistry`: **1 ACCEPT** (`11061621110`), **31 NEEDS_EVIDENCE**. De 828 eerdere REVIEW-kandidaten zijn alleen gegroepeerd op bestaande gegevens: 821 × productidentiteit/MPN ontbreekt, 775 × DE-verzendbewijs ontbreekt, 7 × NL-verzendbewijs ontbreekt, 7 × tegenstrijdig bewijs. Geen massa-`getItem`-ronde.
- **Checkpoints:** 541 per-onderdeel/per-bestemming checkpoints (`PENDING_QUOTA`) in `output/phase124/checkpoints` (bewaarde invoer, ongewijzigd). Live hervatting heeft alle 541 checkpoints afgerond; bijgewerkte checkpoints staan in `output/phase124/live/checkpoints` (541/541 compleet, 0 open).
- **Live batches:** 1 testbatch van 2 P0-onderdelen (8 search-calls; `00007034900`, `00007036300`) en 539 onderdelen in 22 batches van maximaal 25. De 2 testonderdelen zijn in de hoofdbatch als `CHECKPOINT_ALREADY_COMPLETE` overgeslagen; hun calls zijn apart geteld.
- **Live uitkomsten:** 149 ACCEPT-aanbiedingen (79 eBay.nl / 70 eBay.de; 149 unieke onderdelen), 69 REVIEW, 193 REJECT, 130 NO_LISTING_FOUND. 0 fouten en 0 resterende checkpoints.
- **Quotumverloop:** start 5.000 (08:33Z), testbatch 8 search, hoofdrun 1.956 search + 215 `getItem` = 2.171, totaal 2.179. Na run 2.830 resterend (09:09Z), 0 HTTP 429/block. Ruim boven de reserve van 120.

## 3. Import en eerste koopmogelijkheden

| Onderdeel | Offline (0 calls) | Live (541 onderdelen) | Totaal Fase 124 |
|---|---:|---:|---:|
| ACCEPT-aanbiedingen | 1 | 149 | 150 |
| Add-only toegevoegde ACTIVE | 1 | 118 | 119 |
| Waarvan eBay.nl | 1 | 48 | 49 |
| Waarvan eBay.de | 0 | 70 | 70 |
| Nieuwe unieke eBay-onderdelen | 1 | 73 | 74 |
| Extra aanbiedingen op al koopbare onderdelen | 0 | 45 | 45 |
| Eerste NL-koopmogelijkheid | 1 | 15 | 16 |
| Eerste DE-koopmogelijkheid | 0 | 70 | 70 |
| Eerste gecombineerde koopmogelijkheid | 1 | 73 | 74 |
| Bestaande ACTIVE met extra landdekking | 0 | 0 | 0 |

- Live import via bestaande `MeasuredOfferImporter`: 149 gemeten, 20 al ACTIVE (zelfde listing), 56 op al koopbaar onderdeel (45 extra zichtbaar, 11 slot gevuld), 73 klaar voor activatie; **118 toegevoegd** (73 nieuwe onderdelen + 45 extra), **0 updates**, **0 conflicten**, **0 gate-afwijzingen**.
- Archief: 11.166 → **11.285 ACTIVE**; NL 7.116 → 7.165 (+49), DE 4.050 → 4.120 (+70); actieve onderdelen 4.131 → **4.243**. Geen dubbele ACTIVE-records.
- De 73 live nieuwe onderdelen bestaan uit 5 NL-only, 58 DE-only en 10 beide-landen-onderdelen. Daarnaast kregen 2 bestaande NL-koopbare onderdelen (`00009302414`, `00009302543`) hun eerste DE-levering. DE groeit daardoor met 70 onderdelen (68 nieuwe DE-onderdelen + 2 bestaande onderdelen) en gecombineerd met 73.
- De 45 extra live aanbiedingen op al koopbare onderdelen zijn add-only toegevoegd; bestaande primaire kooplinks en badges blijven behouden. 17 extra NL-aanbiedingen verschijnen niet als primaire knop.
- **Verzendbewijs per land:** `ships_to_nl`, `ships_to_de`, `shipping_nl_decision`, `shipping_de_decision` en bewijsbron/datum blijven per bestemmingsland gescheiden. Import: 57 aanbiedingen met bevestigde NL-levering en 70 met bevestigde DE-levering; geen landbewijs verzonnen.
- **Behoud van bestaand bewijs:** 2 DE-aanbiedingen (`00009302414`, `00009302543`) hadden in de productiebaseline al bevestigde NL-levering voor marktplaats `ebay.de`; de productiestore beschermt dat eerdere NL-bewijs. Het archiefrecord zelf bewijst alleen DE (`ships_to_nl: false`, `ships_to_de: true`); er is geen NL-bewijs verzonnen. `mergeEbayOfferRecord` overschrijft bevestigde `shipping_status`/`shipping_status_de` nooit met `null` of een onbewezen status.

## 4. Productiecontrole en dekking

Gemeten via `/api/database-monitor/buyable-parts.json`; snapshot na datadeploy gegenereerd `2026-12-17T09:24:08.372Z` op commit `f5b590dd` en opnieuw bevestigd na docs-deploy `e561fdf0`.

| Moment | Amazon ACTIVE | eBay ACTIVE | Unieke koopbare NL | Unieke koopbare DE | Gecombineerd | Alleen NL | Alleen DE | Beide | Geen van beide |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Baseline `871d6a09` | 3.600 | 13.734 | 7.604 | 3.772 | 7.617 | 3.845 | 13 | 3.759 | 10.863 |
| Na offline herstel `dd1147f6` | 3.600 | 13.735 | 7.605 | 3.772 | 7.618 | 3.846 | 13 | 3.759 | 10.862 |
| Na live hervatting `f5b590dd` | **3.600** | **13.835** | **7.620** | **3.842** | **7.691** | **3.849** | **71** | **3.771** | **10.789** |

- **Offline herstel:** 1/1 nieuwe aanbieding NL+DE PASS, 38/38 retentie PASS.
- **Live hervatting:** 118/118 nieuwe aanbiedingen PASS; voor elke aanbieding zijn de NL- en DE-pagina gecontroleerd (118 NL + 118 DE, HTTP 200, onderdeelnummer en campagne `5339245312`). Eerste kooplinks (15 NL, 70 DE) staan als directe kooplink op de pagina van het bevestigde land; op pagina's van het andere land staat geen directe link naar dat item. Extra aanbiedingen verdringen de bestaande primaire link niet en lekken niet naar het andere land.
- **Retentie:** 39/39 PASS (38 Fase 123-aanbiedingen + 1 Fase 124 offline-aanbieding); geen NL-, DE- of gecombineerd dekkingverlies.
- **Badges en fallback:** marktbadges verschijnen uitsluitend bij bevestigd landbewijs; zoekfallbacks zijn nooit een bevestigde directe koopmogelijkheid; marktpublicatie is fail-closed bij ontbrekend of tegenstrijdig verzendbewijs.
- **Buyable-snapshot na live deploy:** 13.835 eBay ACTIVE / 6.220 onderdelen; Amazon 3.600 / 2.180; totaal 17.435 ACTIVE-aanbiedingen. Let op: het productiesnapshot telt 101 meer eBay-aanbiedingen dan de baseline, terwijl het archief add-only 119 records toevoegde; Het verschil van 18 is niet als extra productiegroei geteld. De groei in unieke koopbare onderdelen is volledig gebaseerd op de productie-snapshot: +74 gecombineerd.

## 5. Tests, release en productie

- `npm run test:gate`: **7/7 groen**; Phase 122 **9/9**, Phase 123 **9/9**, Phase 124 **7/7**, Phase 85 merge **5/5**; `node --check` op gewijzigde scripts en `git diff --check` groen. De gepinde archieftellingen in de Phase 122- en Phase 124-tests zijn bijgewerkt naar 11.285 ACTIVE / 4.243 actieve onderdelen.
- Getest zijn onder meer: Fase 123 NL/DE-publicatiefix, afzonderlijke leveringsbeslissingen, correcte marktdekking, geen dubbele telling, NL-only/DE-only/beide landen, ontbrekend en tegenstrijdig verzendbewijs, badges, zoekfallbacks, behoud van bestaande ACTIVE, geen overschrijving van bevestigd shippingbewijs, quotum/checkpoints, add-only import, affiliatecampagne en Amazon ongewijzigd.
- **PR #437** (offline herstel, head `520ed2261504f6714b4632be47d68da35394d22e`): CI 10/10 groen, squash `4152bd35667793ecf48bad69ff4e9558b9728ecf`; **PR #439** (live hervatting, head `428e8409dd05721f6b65655d2339256b79eb5b06`): CI 10/10 groen (run `50017838020`), squash `f5b590dd2f779be8afd2b0f48e5a9467d6efead6`; **PR #440** (rapportage/resultaten): CI 10/10 groen, squash `e561fdf0d3e28d23a385763d6702f7831723dce9`.
- Render-deploys bevestigd via `/api/version`: `f5b590dd` om 09:19:39Z, `e561fdf0` om 09:34:49Z. Geen nieuwe infrastructuur, geen nieuwe engine, geen nieuwe algemene werkvoorraad; bestaande registry, archief, campagne `5339245312`, Amazon Route A/B/C en Two-Gate, kill-switches en productiepublicatiecontroles zijn behouden.

## 6. Machineleesbare resultaten en bewijs

- **`output/phase124/phase124_results.json`** — resultaten van de offlinefase: baseline, quotum vóór reset, werkvoorraad, REVIEW-groepering, offline herstel (`11061621110`), importbewijs en 32 geëvalueerde kandidaten.
- **`output/phase124/live_results.json`** — resultaten van de live hervatting: quotum voor/na, 22 batches, 541 checkpoints, 149 ACCEPT-kandidaten, import, eerste koopmogelijkheden, dekking voor/na en productieverificatie (`schema_version: phase124-live-resume-results-v1`).
- **`output/phase124/live/**`** — 22 batchbestanden, bijgewerkte checkpoints (541 compleet), `run_store.json`, `acquisition_summary.json`, `quota_before.json`, `quota_after.json`, `ebay_import_receipt.json`, `production_checks.json`, `coverage_after.json`, `buyable_after.json`, `version_after.json`.
- **`output/phase124/checkpoints/`** — bewaarde 541 `PENDING_QUOTA`-invoercheckpoints (ongewijzigd als hervatbare basis); **`output/phase124/checkpoint_index.json`** — index met 108 onaangeroerde Fase 123-checkpoints, 541 hervatte checkpoints en het offline herstelde onderdeel.
- **`output/phase124/production_checks.json`**, **`coverage_after.json`**, **`buyable_after.json`**, **`version_after.json`**, **`quota_before.json`**, **`quota_after.json`**, **`quota_gate.json`**, **`workstock_resume.json`**, **`review_reevaluation.json`**, **`offline_recovery.json`**, **`ebay_import_receipt.json`**, **`run_store.json`** — bewijs en administratie van de volledige Fase 124.
- **`data/affiliate/ebay_offers.json`** — 119 add-only ACTIVE-records toegevoegd (49 eBay.nl, 70 eBay.de; campagne `5339245312`); bevestigd landbewijs per record behouden.
- **`PHASE124_LIVE_RESUME_REPORT.md`** — gedetailleerd verslag van de live hervatting; dit bestand is het verplichte eindrapport van de volledige Fase 124.
