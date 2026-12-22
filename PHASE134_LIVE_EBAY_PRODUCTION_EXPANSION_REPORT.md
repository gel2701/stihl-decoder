# Fase 134 — LIVE eBay Acquisition & Production Activation

**Uitgevoerd:** 2026-12-22 20:06–21:16 UTC
**Branch:** `freebuff/phase134-live-ebay` (release) en `freebuff/phase134-report` (rapport/docs)
**Productiecommit:** `7c33a7c5584916dc66701d35f366c6d05e2b99da` (PR #476, live 21:14:54Z)
**Bewijs:** `output/phase134/**`

> Alle cijfers zijn gemeten uit de live eBay-quotum-API, de uitgevoerde runner-batches, de bewaarde live checkpoints, het archief, de productie-API's en read-only HTTP-controles van de eigen site. Geen bestaande gate, quotumreserve, frontend, Amazon-instelling of SEO-plafond is gewijzigd. Geen echte affiliatelink is geopend.

## Samenvatting

De voorbereide wachtrij van 1.014 eBay-onderdelen is live uitgevoerd. Zeven automatisch opeenvolgende subbatches verwerkten **812 unieke onderdelen** met **3.595 Browse-calls** (3.248 search + 347 `getItem`, 0 `getItems`, 0× HTTP 429). Dat leverde **205 ACCEPT-onderdelen met 263 ACCEPT-aanbiedingen** op.

Na de bestaande productie-first add-only import zijn **253 nieuwe ACTIVE-aanbiedingen** toegevoegd voor **205 nieuwe unieke koopbare onderdelen**. In productie:

| KPI | Vóór | Na | Delta |
|---|---:|---:|---:|
| ACTIVE totaal | 18.156 | **18.409** | **+253** |
| ACTIVE eBay | 14.556 | **14.809** | **+253** |
| ACTIVE Amazon | 3.600 | **3.600** | **0** |
| Unieke koopbare onderdelen | 8.022 | **8.227** | **+205** |
| NL-koopbare onderdelen | 7.670 | **7.691** | **+21** |
| DE-koopbare onderdelen | 4.129 | **4.318** | **+189** |
| GSC-top 500 zonder kooplink | 319 | **319** | **0** |
| Open NEEDS_EVIDENCE | 1.091 | **1.344** | **+253** |
| Afgeronde eBay-checkpoints | 0 | **812** | **+812** |
| Open eBay-checkpoints | 1.014 | **202** | **−812** |

Aanvullend: beide markten 3.777 → 3.782 (+5), alleen NL 3.893 → 3.909 (+16), alleen DE 352 → 536 (+184), indexeerbaar 3.843 ongewijzigd. Alle **8.022/8.022** bestaande koopbare onderdelen zijn behouden.

De ambitiedoelen voor ACTIVE-aanbiedingen (250–400) en nieuwe unieke koopbare onderdelen (125–225) zijn gehaald met **253** en **205**. Het ambitiedoel van minimaal 50 extra unieke NL-koopbare onderdelen is **niet gehaald**: de netto groei is **+21**. Van de 263 ACCEPT-aanbiedingen hadden er slechts 25 aantoonbare levering naar Nederland (22 `EBAY_NL` + 3 cross-border `EBAY_DE`); 231 waren uitsluitend DE-leverbaar. Er is geen leverings- of kwaliteitsregel versoepeld.

---

## A. Werkelijk live quotum bij aanvang

Gemeten met de bestaande `EbayBrowseApiClient.getRateLimitQuota()` via de eBay Developer Analytics API (`/developer/analytics/v1_beta/rate_limit`), read-only:

| Veld | Waarde |
|---|---|
| Meetmoment vóór | 2026-12-22T20:06:09Z |
| Bron | eBay Analytics API `buy.browse` |
| Limiet | 5.000 |
| Verbruikt sinds reset | 1.300 |
| Resteerend | **3.700** |
| Reset | **2026-12-23T08:00:00Z** |
| `blocked` | `false` |
| Veiligheidsreserve | **120** |
| Bruikbaar boven reserve | **3.580** |
| `buy.browse.item.bulk` | 5.000 resterend (niet gebruikt) |

**Verbruik door andere workflows:** het dagvenster was vóór aanvang al met 1.300 calls belast door eerdere GitHub-workflows op `main` (Dual Market Affiliate Expansion 15:44Z, 16:03Z, 18:16Z; Affiliate growth 13:53Z). Vlak vóór de start waren **0** workflow-runs `in_progress` en **0** `queued`; de bestaande concurrency-groep `affiliate-ebay-quota-shared` bleef gerespecteerd doordat geen tweede eBay-run gelijktijdig liep. De runner is één keer gestart en heeft nooit twee ongecoördineerde batches naast elkaar gedraaid.

**Na de run:** 2026-12-22T21:03:07Z, `buy.browse` **140 remaining** (4.860/5.000 verbruikt), `blocked: false`, reset ongewijzigd 2026-12-23T08:00Z, 0× HTTP 429. De reserve van 120 is intact gebleven (140 > 120). De runner stopte met `QUOTA_BUDGET_REACHED` op de ingestelde call-limiet van 3.600 (3.595 client-calls). De externe teller daalde met 3.560 (3.700 → 140); het verschil van 35 met de clientregistratie van 3.595 is een teller-verschil in de Analytics-API, zoals eerder in Fase 123/131 vastgesteld.

## B. Uitgevoerde batches en API-calls

De bestaande runner `scripts/phase132_ebay_acquisition.mjs` is uitgevoerd met `--size 120 --reserve 120 --max-calls 3600 --out-dir output/phase134`, campagne `5339245312`, zonder wijziging van de engine. De uitvoermap is toegevoegd zodat `output/phase132/**` onaangetast blijft. De eerste 14 onderdelen waren de 14 openstaande Priority D-checkpoints uit Fase 130; daarna volgden 798 Priority D-onderdelen uit de Fase 132-selectie in bestaande volgorde.

| Batch | Onderzocht | Search | GetItem | Calls totaal | ACCEPT onderdelen / aanbiedingen | REVIEW onderdelen / kandidaten | REJECT onderdelen / matches | NO_LISTING_FOUND | Nieuw ACTIVE | Nieuwe unieke | Nieuwe NL | Duplicaten | Quotum na |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| batch_01 | 120 | 480 | 53 | 533 | 35 / 48 | 13 / 36 | 39 / 365 | 33 | 45 | 35 | 2 | 3 | 3.190 |
| batch_02 | 120 | 480 | 51 | 531 | 29 / 37 | 13 / 45 | 15 / 110 | 63 | 36 | 29 | 1 | 1 | 2.660 |
| batch_03 | 120 | 480 | 57 | 537 | 33 / 43 | 13 / 48 | 12 / 92 | 62 | 42 | 33 | 5 | 1 | 2.130 |
| batch_04 | 120 | 480 | 50 | 530 | 30 / 37 | 13 / 38 | 19 / 232 | 58 | 34 | 30 | 3 | 3 | 1.600 |
| batch_05 | 120 | 480 | 47 | 527 | 24 / 30 | 13 / 85 | 23 / 321 | 60 | 30 | 24 | 2 | 0 | 1.080 |
| batch_06 | 120 | 480 | 40 | 520 | 24 / 31 | 9 / 20 | 28 / 260 | 59 | 30 | 24 | 5 | 1 | 550 |
| batch_07 | 92 | 368 | 49 | 417 | 30 / 37 | 10 / 45 | 24 / 413 | 28 | 36 | 30 | 3 | 1 | 140 |
| **Totaal** | **812** | **3.248** | **347** | **3.595** | **205 / 263** | **84 / 317** | **160 / 1.793** | **363** | **253** | **205** | **21** | **10** | **140** |

- Iedere batch is direct na afronding bewaard in `output/phase134/batches/batch_0N.json`, met per onderdeel status, calls, ACCEPT/REVIEW/REJECT-kandidaten, fouten en het exacte quotum. Iedere voltooide onderdeelcheckpoint staat in `output/phase134/live_checkpoints/<part>.json`; de broncheckpoints in `output/phase132/checkpoints/` zijn ongewijzigd.
- Iedere ACCEPT-aanbieding is add-only in `output/phase134/run_store_search.json` bewaard (263 aanbiedingen, 205 onderdelen).
- **Opbrengst per 100 API-calls (totaal):** 7,04 nieuwe ACTIVE-aanbiedingen; 5,70 nieuwe unieke koopbare onderdelen; 0,58 nieuwe NL-koopbare onderdelen. Per batch: 5,69–8,63 nieuwe ACTIVE per 100 calls en 4,55–7,19 nieuwe unieke onderdelen per 100 calls.
- Geen HTTP 429, geen 5xx en geen onherstelde fout in de batches. Eén onderdeel in batch 7 is als `DEFERRED_QUOTA` blijven staan; 202 checkpoints zijn open.

## C. Nieuwe ACCEPT-aanbiedingen

- **Live gemeten:** 263 ACCEPT-aanbiedingen voor 205 onderdelen (205 eerste kooplinks + 48 extra aanbiedingen op diezelfde nieuwe onderdelen). 22 aanbiedingen zijn `EBAY_NL`, 231 zijn `EBAY_DE`.
- **Levering:** 25 aanbiedingen hebben bevestigde NL-levering (22 `EBAY_NL` + 3 cross-border `EBAY_DE` met bevestigde NL-levering); 231 hebben bevestigde DE-levering. Alle 263 hebben ten minste één bevestigde doelmarkt.
- **Import via bestaande `MeasuredOfferImporter` (productie-first, add-only):**
  - 263 gemeten → 263 `READY_TO_ACTIVATE`, 0 `ALREADY_ACTIVE`, 0 `PART_ALREADY_BUYABLE`, 0 `NEEDS_EVIDENCE`, 0 `REJECTED`.
  - 253 nieuwe aanbiedingen geïmporteerd; **10 duplicaten** (zelfde verkoper, zelfde product, zelfde marktplaats) overgeslagen; 0 updates, 0 gate-afwijzingen, 0 conflicten.
  - Archief `data/affiliate/ebay_offers.json`: **12.045 → 12.298 ACTIVE** (+253); actieve onderdelen **4.845 → 5.050** (+205); NL-aanbiedingen 7.317 → 7.339 (+22); DE-aanbiedingen 4.728 → 4.959 (+231). `verified: true`.
  - De persistente productiestore is niet direct beschreven of overschreven; de bestaande boot-reconciliatie heeft de 253 archiefrecords add-only aan productie toegevoegd. Productie groeide met exact dezelfde 253 ACTIVE.
- **REVIEW en afwijzingen:**
  - 84 REVIEW-onderdelen met 317 REVIEW-kandidaten zijn centraal geregistreerd in `data/affiliate/needs_evidence_candidates.json` via het bestaande ledger-mechanisme: **253 nieuwe OPEN-entries** en 64 bestaande entries bijgewerkt (status behouden). Elke entry heeft `blocking_reason`, `evidence_missing` en een concrete `next_evidence_step` (bijv. `COLLECT_LISTING_MPN_GTIN_AND_MODEL_SPECIFIC_IDENTITY` of `CONFIRM_SHIPPING_TO_DESTINATION_MARKET`). Open NEEDS_EVIDENCE: 1.091 → 1.344.
  - 160 REJECT-onderdelen met 1.793 afgewezen matches en 363 onderdelen met `NO_LISTING_FOUND`; deze zijn niet naar het archief of de centrale NEEDS_EVIDENCE-ledger verplaatst.

## D. Nieuwe ACTIVE-aanbiedingen in productie

Na deploy van `7c33a7c5` en read-only productieverificatie (21:16:26Z, `overall_passed: true`):

| Onderdeel | Vóór | Na | Delta |
|---|---:|---:|---:|
| ACTIVE totaal | 18.156 | **18.409** | **+253** |
| waarvan eBay | 14.556 | **14.809** | **+253** |
| waarvan Amazon | 3.600 | **3.600** | **0** |

- **Archief vs. productie vs. website:** 263 live ACCEPT-aanbiedingen → 253 nieuwe archiefrecords (10 duplicaten) → **253 daadwerkelijk ACTIVE in productie** → **253/253 zichtbaar/getoetst** via 256 verwachte items op 210 pagina's (3 aanbiedingen zijn op beide marktpagina's zichtbaar).
- **Productiepagina's:** 210/210 pagina's HTTP 200 en geslaagd; 256/256 verwachte aanbiedingen zichtbaar; 281 eBay-ankers gecontroleerd; 0 verkeerde hosts, 0 ongeldige trackinglinks, 0 ontbrekende marktplaatsbadges, 0 niet-leverbare links, 0 commerciële duplicaten. Alle 253 archief-URL's hebben de juiste host, `campid=5339245312`, de juiste `mkrid` en campagne-ID; de runtime voegt `customid=sd_eb_...` toe op de gerenderde ankers.
- **Behoud:** 8.022/8.022 baseline-onderdelen aanwezig; geen enkele KPI gedaald; bestaande ACTIVE-aanbiedingen zijn niet gewijzigd of verwijderd. Amazon bleef ongewijzigd 3.600 ACTIVE; scheduler aan, activatie uit (`production_activation_allowed: false`), daglimiet 200/200, 0 READY, statuses 7.228 DISCOVERED / 1.425 NEEDS_EVIDENCE / 154 ACTIVE / 198 ALREADY_ACTIVE / 22 REJECTED.
- **Overig read-only:** sitemaps NL 3.843 onderdelen (4.928 URL's), DE 2.389 onderdelen; indexeerbaar 3.843 ongewijzigd. Geen frontend-, koopknop-, Amazon- of SEO-wijziging in deze fase.

## E. Nieuwe unieke NL/DE-koopbare onderdelen

| Categorie | Aantal |
|---|---:|
| Nieuwe eerste kooplink (uniek onderdeel) | **205** |
| Nieuwe unieke NL-koopbare onderdelen | **21** |
| Nieuwe unieke DE-koopbare onderdelen | **189** |
| waarvan nieuw op beide markten | 5 |
| waarvan nieuw alleen NL | 16 |
| waarvan nieuw alleen DE | 184 |
| Extra aanbiedingen op reeds koopbare onderdelen | 0 |
| Extra aanbiedingen op de 205 nieuwe onderdelen | 48 |

De 253 nieuwe aanbiedingen bestaan uit 22 `EBAY_NL` en 231 `EBAY_DE`. NL-koopbaar groeide netto met 21 unieke onderdelen (7.670 → 7.691), DE-koopbaar met 189 (4.129 → 4.318). Het NL-doel van ≥ 50 extra unieke onderdelen is niet gehaald omdat de overgrote meerderheid van de live gevonden, volledig bewezen aanbiedingen alleen DE-levering bevestigde; 25 van de 263 aanbiedingen hadden NL-levering. De 3 cross-border `EBAY_DE`-aanbiedingen met NL-levering zijn volgens de bestaande bewijsregels meegenomen. De 319 GSC-top-500-onderdelen zonder kooplink zijn ongewijzigd; die hadden al afgeronde checkpoints en zijn niet opnieuw gezocht.

## F. Resterende checkpoints en bewijsblokkades

- **Checkpoints:** 812 van 1.014 afgerond en voltooid (`complete: true`), **202 open** in de bestaande selectie `output/phase132/phase132_batch_selection.json`. De eerstvolgende open onderdelen zijn `49505400100` (Zuiger), `49506782000` (Rubberring), `49507907400` (Krukasarm), `60007021800` (Sluitring), `60077068400` (Spatscherm). De 1.014 broncheckpoints in `output/phase132/checkpoints/` zijn intact.
- **Hervatpunt:** quotum 140 remaining met reserve 120; reset **2026-12-23T08:00:00Z**. Hervatcommando na de reset (dezelfde runner, dezelfde uitvoermap zodat de 812 voltooide live checkpoints worden overgeslagen): `EBAY_ENABLED=true EBAY_EPN_CAMPAIGN_ID=5339245312 node scripts/phase132_ebay_acquisition.mjs --size 120 --reserve 120 --max-calls 3600 --out-dir output/phase134`.
- **Bewijsblokkades:** 253 nieuw geregistreerde OPEN REVIEW-kandidaten + 64 bestaande wachten op listinggebonden identiteitsbewijs (MPN/GTIN/modelcorroboratie) en/of verzendbewijs; 1.344 OPEN NEEDS_EVIDENCE in totaal. Geen herhaalde scan van de 1.091 oude of 9.023 Amazon-archiefkandidaten; geen zelfcertificering; Two-Gate ongewijzigd.
- **Quotumblokkade:** met 140 remaining is de volgende zoekbatch niet veilig mogelijk binnen de reserve van 120. 202 checkpoints blijven daardoor open tot de reset van 2026-12-23T08:00Z.

## G. CI, PR's, deploy en productievalidatie

| Stap | Resultaat |
|---|---|
| Releasebranch | `freebuff/phase134-live-ebay` |
| Releasecommit | `1535a05b1638220f78dee4047c462b1d15fb47a2` |
| PR | **#476** — Phase 134: live eBay acquisition, add-only production import and review registration |
| CI | **10/10 groen**: quality-gate, 6 shards + node-contract-tests, trust-audit, browser-e2e |
| Merge | squash-merge met verwachte head-SHA op `main` |
| Squash-SHA | **`7c33a7c5584916dc66701d35f366c6d05e2b99da`** |
| Render-deploy | `/api/version` = `7c33a7c5`, environment `production`, database connected/persistent, schema 4; live 21:14:54Z |
| Productieverificatie | `output/phase134/production_verification.json`, **`overall_passed: true`**, 0 failures |
| Volledige paginacontrole | 210/210 pagina's, 256/256 items zichtbaar, 281 ankers, 0 fouten |
| Baseline | 8.022/8.022 onderdelen behouden, alle KPI's niet gedaald |
| Amazon | scheduler aan, activatie uit, 0 nieuwe ACTIVE/READY, 3.600 behouden |
| Lokale checks | `npm run test:gate` 7/7, `tests/phase133_always_on_growth.test.js` 4/4, `node --check` en `git diff --check` groen |
| Affiliatelinks geopend | **0** (uitsluitend read-only eigen-site HTTP-controles) |

Na de release is een aparte docs-/rapport-PR op `main` `7c33a7c5` gemaakt voor dit rapport, de productieverificatie en de registratie in `docs/AGENT_COORDINATION.md` en `docs/RELEASE_MERGE_PROTOCOL.md`; die wijzigt geen runtime-code of data.

### Wijzigingen in deze fase

- `scripts/phase132_ebay_acquisition.mjs`: optionele `--out-dir` (standaard `output/phase132`, bestaand gedrag ongewijzigd).
- `scripts/phase130_review_ledger.mjs`: optionele `--phase` en `--batch-label`, plus concreet veld `next_evidence_step` (additief; bestaande entries en statussen behouden).
- Nieuw: `scripts/phase134_import_ebay.mjs` (bestaande `MeasuredOfferImporter`, add-only), `scripts/phase134_production_verify.mjs` (read-only), `scripts/phase134_report_metrics.mjs`.
- Data: `data/affiliate/ebay_offers.json` (+253 ACTIVE), `data/affiliate/ebay_evidence_registry.json` (nieuwe live bewijsfeiten), `data/affiliate/needs_evidence_candidates.json` (253 nieuwe OPEN REVIEW-entries, 64 bestaande bijgewerkt).
- Bewijs: `output/phase134/**` (quota, batches, live checkpoints, run store, import- en verificatierapport, KPI's).
- Geen wijziging aan frontend, koopknoppen, Amazon-engine, Two-Gate, kill-switches, SEO-gates of cohortplafond.
