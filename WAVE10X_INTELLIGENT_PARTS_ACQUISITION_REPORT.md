# Wave 10X — Intelligent Parts Acquisition & 50% Coverage Acceleration

**Datum:** 2026-12-28
**Beleid:** Amazon Local Delivery First (`LOCAL_MARKETPLACE_DEFAULT`), nationale marketplace = standaard leveringsmarkt, grensoverschrijdend alleen met apart bewijs, Compatibility First / Activation First, exacte onderdeelnummerreferentie (Route B), geen universele MPN/GTIN/ASIN-eis, `REJECTED` alleen bij bewezen fouten, ontbrekend bewijs = `NEEDS_EVIDENCE`, bestaande ACTIVE-aanbiedingen behouden, maximaal 15 kandidaten per eigenaarrelease, geen collectieve/part-level schorsing
**PR's:** #571 (squash `ceb7447e73e7dc30183416979da715594846ffe6`, live 20:46Z), #573 (squash `83ce53f747b3458604ecc6a444b28cde02ce0c0f`, CI 10/10 groen, live `2026-12-28T21:25:15Z`), #574 (squash `baab4a8888b2a6ae91306ac4b1bc8c0b70e4549a`, CI 10/10 groen, live `2026-12-28T21:43:11Z`), rapport/docs-PR volgt op branch `wave10x-report`
**Productie vóór (28-12 20:29Z):** `24.083` ACTIVE (`8.286` Amazon / `15.797` eBay; overlay `4.840`, registry `3.579`), `8.513` unieke koopbare onderdelen (`NL 7.753` / `DE 5.256` / beide `4.496` / alleen-NL `3.257` / alleen-DE `760`), zero-buy `9.967`, coverage `46,07%`, gat tot 50% `727`
**Productie na deploy (28-12 21:43Z, commit `baab4a88`):** `24.525` ACTIVE (`8.382` Amazon / `16.143` eBay; overlay `4.936`, registry `3.579`), `8.807` unieke koopbare onderdelen (`NL 7.776` / `DE 5.549` / beide `4.518` / alleen-NL `3.258` / alleen-DE `1.031`), zero-buy `9.673`, coverage `47,66%`, gat tot 50% `433`

---

## 1. Samenvatting

- **Werkelijk nieuwe unieke koopbare onderdelen: 294** (`8.513 → 8.807`): **293** uit eBay-acquisitie en **1** uit Amazon (`49505100301`). **0 bestaande koopbare onderdelen verloren** (baseline-set volledig behouden).
- **NL/DE-dekking:** NL `7.753 → 7.776` (+23), DE `5.256 → 5.549` (+293), beide markten `4.496 → 4.518` (+22), alleen-DE `760 → 1.031` (+271), alleen-NL `3.257 → 3.258` (+1). Zero-buy `9.967 → 9.673`; coverage `46,07% → 47,66%`; afstand tot 50% (`9.240`) `727 → 433` (**-294**).
- **Aanbiedingen:** productie ACTIVE `24.083 → 24.525` (+442 zichtbaar: Amazon +96, eBay +346). Amazon: 97 aanbiedingen geactiveerd; 96 zichtbaar, 1 (`11484007100`, bestaande individuele QA-schorsing) blijft terecht verborgen en telt niet mee als groei. eBay: 346 add-only aanbiedingen toegevoegd, 0 conflicts, 0 gate-afwijzingen, 0 updates, 0 verwijderingen.
- **eBay:** 97 Wave 10W-checkpoints offline herbeoordeeld (24 REVIEW / 47 NO_LISTING_FOUND / 26 REJECT; 270 kandidaten); 1 offline herstelkandidaat (`42037006310`) uitgesloten als omgekeerde supersessie. Live: 6 strategieën, 1.381 onderdelen, 2.417 calls; bewezen winnaar `de1` automatisch geschaald in twee batches (`1.342` + `1.075` calls); **293 nieuwe unieke koopbare onderdelen** voor 358 gemeten aanbiedingen; `6,32` calls per nieuw uniek onderdeel voor `de1`.
- **Amazon:** volledige resterende wachtrij (4.037 open rijen) herbeoordeeld; 188 verouderde READY-status structureel opgelost; 41 onterechte `PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE`-afwijzingen hersteld (27 onderdelen) na een componentguard; 1.482 NEEDS_EVIDENCE volledig geclassificeerd; 97 READY-kandidaten in 7 begrensde eigenaarreleases (max 15) geactiveerd; 1 nieuw uniek onderdeel daadwerkelijk koopbaar in NL en DE.
- **Partners:** bestaande `SupplierFeedAdapter` uitgebreid voor geautoriseerde STIHL-affiliate- en ManoMano DE-feeds (OEM, EAN/GTIN, vervangingsnummers, benamingen, marketplace/leveringsland, affiliatelink, deduplicatie, cataloguskoppeling). Beide blijven `NEEDS_AUTHORIZATION`; geen fictieve links, geen activatie, geen nieuwe infrastructuur.
- **Autonome dagrun:** structurele oorzaak hersteld in PR #571 (tests afhankelijk van muteerbare `output/dual-market/*`-bestanden vervangen door vaste fixtures; verouderde READY wordt vóór de cyclus gereconcilieerd). Betaalde resultaten zijn duurzaam vastgelegd (checkpoints, evidence registry, archief) en zonder nieuwe API-calls gepubliceerd. Keten Discovery → matching → activatie → PR → CI → merge → deployment → productievalidatie aantoonbaar groen.
- **Kwaliteit:** gerichte tests `tests/wave10c_evidence_recovery.test.js` (9/9) en `tests/phase131a_supplier_adapter.test.js` (8/8) groen; `npm run test:gate` groen; GitHub CI 10/10 groen op PR #573 en PR #574.

---

## 2. eBay — herbeoordeling resterende kandidaten (offline vs live gescheiden)

### 2.1 Offline herbeoordeling (0 API-calls)

`scripts/wave10x_ebay_reassess.mjs` → `output/wave10x/ebay/reassessment.json`, `offline_recovery.json`, `no_listing_targets.json`:

| Uitkomst Wave 10W-checkpoints | Aantal |
|---|---:|
| `REVIEW` | 24 |
| `NO_LISTING_FOUND` | 47 |
| `REJECT` | 26 |
| **Totaal** | **97** |

- 270 kandidaten gescand (41 REVIEW-, 229 REJECT-kandidaten); 0 bestaande actieve kandidaten overschreven.
- Offline herstel: **1** kandidaat `42037006310` (`VERIFIED_REPLACEMENT`, item `v1|165876391043|0`, titel “Düse 4203-700-6306”); de importer heeft deze **uitgesloten** als `REVERSE_SUPERSESSION_NOT_REPLACEMENT` (het betreft een omgekeerde verwijzing naar het al actieve `42037006306`).
- 46 resterende zero-buy `NO_LISTING_FOUND`-onderdelen kregen een alternatieve compacte + dashed querystrategie (`wave10v-no-listing`).

### 2.2 Live resultaten per strategie

| Strategie | Onderzochte onderdelen | Calls | Bruikbare kandidaten | Nieuwe ACTIVE-aanbiedingen | Nieuwe unieke koopbare onderdelen | Eerste NL-links* | Eerste DE-links* | Calls per nieuw uniek onderdeel |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `de1` (1 doel `EBAY_DE`, exact geformatteerd, automatisch geschaald) | 1.115 | 1.435 | 270 | 270 | **227** | 17 | 227 | **6,32** |
| `local2` (NL+DE, geformatteerd) | 70 | 176 | 27 | 27 | 21 | 1 | 21 | 8,38 |
| `four` (4 marktplaatsen) | 60 | 270 | 25 | 25 | 17 | 1 | 17 | 15,88 |
| `adaptive` (NL+DE, compacte fallback) | 70 | 270 | 32 | 32 | 24 | 2 | 24 | 11,25 |
| `wave10v-no-listing` (46 oude NO_LISTING-fails) | 46 | 185 | 1 | 1 | 1 | 0 | 1 | 185,00 |
| `gsc-alt` (20 GSC zero-buy oude checkpoints) | 20 | 81 | 3 | 3 | 3 | 2 | 2 | 27,00 |
| **Totaal** | **1.381** | **2.417** | **358** | **358** | **293** | — | — | **8,25** |

\* `first_nl_links`/`first_de_links` zijn de door de acquisitiescript gemeten eerste landslinks per onderdeel; de productie-eindmeting hieronder is leidend.

- **Automatische opschaling:** `bestScaleArms()` koos `de1` (beste unieke onderdelen per call: `0,158`; 20,4% van onderzochte onderdelen leverde een nieuw uniek koopbaar onderdeel). `de1` is als enige arm geschaald in beide calls; geen opschaling van onbewezen armen.
- **Batch 1:** 1.342 calls (cap 1.350), 534 onderdelen; **batch 2:** 1.075 calls (cap 1.140), 847 onderdelen. Geen dubbele dagrun; geen honderden identieke queries.
- **Quotum:** 4.530/5.000 gebruikt, **470 remaining** (>400 reserve; reset `2026-12-29T08:00Z`); batchmaximum 1.400 gerespecteerd; 1.381 van de 7.086 verse zero-buy doelen gebruikt (19,5%).
- **Gemeten productie-effect eBay:** 293/293 geïmporteerde onderdelen zijn direct koopbaar; archief `13.346 → 13.692` (+346), productie eBay-aanbiedingen `15.797 → 16.143` (+346). Hiervan 21 onderdelen in NL+DE, 271 alleen DE en 1 alleen NL; plus 1 nieuw Amazon-onderdeel in beide markten.

---

## 3. Amazon — volledige resterende werkvoorraad

### 3.1 Volledige reconciliatie (status-only, geen activatie/verwijdering)

- **Nulmeting:** 9.085 wachtrijrijen. `POST /intern/amazon-continuous?action=reconcile-queue&dry_run=false` (PR #571) evalueerde **4.037** open rijen en wijzigde **3.577** statussen. Eindstand: `ACTIVE 4.850`, `ALREADY_ACTIVE 2.644`, `NEEDS_EVIDENCE 1.482`, `REJECTED 54`, `READY_FOR_ACTIVATION 55`.
- **188 verouderde READY-statussen** zijn structureel opgelost: het ging om 55 rijen / 43 unieke onderdelen waarvan de meeste al buyable waren; slechts 1 nieuw uniek onderdeel (`49505100301`, 2 rijen `amazon.nl`/`amazon.de`, ASIN `B0HN7SMWL3`). `runAmazonContinuousCycle()` reconcileert sindsdien verouderde READY vóór selectie (PR #571).

### 3.2 Component- vs. complete-machineclassificatie

- 43 van de 54 `REJECTED`-rijen waren `PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE` terwijl de titels duidelijk componenten betroffen (zuiger, pakking, vliegwiel, uitlaat, carburateur, oliepomp, enz. voor “benzine kettingzaag”).
- `PART_COMPONENT_RE`-guard toegevoegd in `src/affiliate/AmazonContinuousEngine.js`: complete-machine-afwijzing geldt alleen als de titel geen expliciet componentwoord noemt. Echte complete machines en de 2 `42550194930` handsproeier-rijen blijven `REJECTED`.
- Productie-hercontrole na deploy: **1.591** open rijen geëvalueerd, **41** gewijzigd (`REJECTED → READY_FOR_ACTIVATION`); eindstand `NEEDS_EVIDENCE 1.482`, `READY_FOR_ACTIVATION 96`, `REJECTED 13` (2 complete machine, 9 bewezen ander onderdeelnummer, 2 packaging-classificatiecontradictie).
- **1.482 NEEDS_EVIDENCE volledig geclassificeerd** (`output/wave10x/amazon/needs_evidence_items.json`, 613 unieke onderdelen): 1.025 multipack/package-quantity (bestaande regel: multipacks worden niet als enkelstuk geactiveerd), 153 `AMBIGUOUS_MULTIPLE_PART_NUMBERS`, 98 `COMPLETE_ASSEMBLY`, 62 `TUNE_UP_KIT`, 56 `MULTI_COMPONENT_SET`, 45 `REPAIR_KIT`, 32 `TITLE_MISSING_PART_NUMBER`, 11 `SERVICE_KIT`. Geen daarvan is onterecht afgewezen; het blijven `NEEDS_EVIDENCE`.

### 3.3 Alternatieve ASIN's uit bestaande archieven

- Alle 37 bestaande `search_hits_amazon_(nl|de).json`-archieven offline doorgelopen op zero-buy-onderdelen met exact onderdeelnummer in de titel (`output/wave10x/amazon/archive_ready_scan.json`): 9.780 onderdeel/archiefcombinaties, 44 exacte treffers, **4 READY** over 2 onderdelen (`11484007100`, `49505100301`). `11484007100` (ASIN `B0CG6QR5HM`) is toegevoegd aan release 1, maar blijft door de bestaande individuele QA-schorsing buiten de publieke buyable-set; geen QA-schorsing omzeild of verwijderd. `49505100301` is de nieuwe unieke Amazon-koopoptie in NL+DE.

### 3.4 Eigenaarreleases en activatie

- 7 begrensde documenten `data/affiliate/amazon_owner_release_wave10x1..7.json` (`WAVE10X-OWNER-RELEASE-2026-12-28-R1..R7`), elk max 15 kandidaten, 97 kandidaten over 71 onderdelen, gerangschikt op ontbrekende commerciële dekking (nieuwe unieke onderdelen eerst, daarna eerste NL/DE-links, GSC-prioriteit, extra aanbiedingen).
- Dry-run 7/7: alle 97 kandidaten `READY_FOR_ACTIVATION` (15/15/15/15/15/15/7). Live apply: **97/97 ACTIVE**, 0 needs/rejected, 96 zichtbaar in productie (`amazon_active_offers_count 8.286 → 8.382`), overlay `4.840 → 4.936`; 71 unieke onderdelen, waarvan 1 nieuw uniek koopbaar (`49505100301`, NL+DE; 2 zichtbare rijen) en 94 extra aanbiedingen op bestaande buyable onderdelen; 1 kandidaat (`11484007100`) blijft door QA-schorsing verborgen. Geen Creators API gebruikt; geen captcha omzeild.

---

## 4. Nieuwe commerciële partners — voorbereiding in bestaande adapter

- `src/affiliate/SupplierFeedAdapter.js` uitgebreid zonder nieuwe infrastructuur:
  - OEM-onderdeelnummer, EAN/GTIN, vervangende onderdeelnummers (`replacement_direction_verified: false`), productbenamingen;
  - genormaliseerde marketplace en `delivery_country` (feed-assertie; leveringsbewijs blijft `false`);
  - gevalideerde HTTPS-affiliatelink (`supplier_affiliate_link`), centrale deduplicatie (`buildSupplierDedupKey`, `dedupeSupplierFeedRecords`) en exacte cataloguskoppeling (`linkSupplierRecordsToCatalog`, activatie `false`, fitment vereist bestaande DB);
  - bestaande `parseAdcellCsvFeed` dedupliceert rijen en rapporteert `duplicates`/`duplicate_count`; `stihl_official_affiliate_pending` en `manomano_de_pending` hebben `feed_mapping_ready: true` en ondersteunde velden.
- Beide programma's blijven `NEEDS_AUTHORIZATION` / `PENDING_OWNER_PROGRAM_DATA`: geen goedkeuring, geen echte feed-URL of trackinglink, dus **0 geactiveerde aanbiedingen** en **0 fictieve links**. Tests `tests/phase131a_supplier_adapter.test.js`: 8/8 groen.

---

## 5. Autonome dagrun — structurele oorzaak en herstel

- **Oorzaak:** CI-publicatie/dagrun faalde doordat `tests/wave10l_measured_commercial_scaling.test.js` en `tests/wave10n_priority_commercial_growth.test.js` muteerbare `output/dual-market/*`-bestanden als testfixture gebruikten; die bestanden zijn niet duurzaam aanwezig/actueel in de CI-omgeving.
- **Herstel (PR #571):** tests vervangen door vaste/synthetische fixtures; `queue_offset`-paginering en `reconcile-queue` toegevoegd; `runAmazonContinuousCycle()` reconcilieert verouderde READY vóór selectie; gerichte tests uitgebreid.
- **Duurzame publicatie:** betaalde eBay-resultaten staan in `output/wave10x/ebay/live_checkpoints/**` (1.381 per-onderdeel checkpoints), `data/affiliate/ebay_evidence_registry.json` en het geïmporteerde archief. De productie-import gebruikte **0 nieuwe API-calls** en bevestigde de volledige keten Discovery → matching → activatie → PR → CI (10/10) → merge → deployment → productievalidatie op #571, #573 en #574.

---

## 6. Productiemeting vóór → na

| Metriek | Voor (20:29Z) | Na (21:43Z, `baab4a88`) | Delta |
|---|---:|---:|---:|
| Unieke koopbare onderdelen | 8.513 | **8.807** | **+294** |
| NL-koopbaar | 7.753 | 7.776 | +23 |
| DE-koopbaar | 5.256 | 5.549 | +293 |
| Beide markten | 4.496 | 4.518 | +22 |
| Alleen-NL | 3.257 | 3.258 | +1 |
| Alleen-DE | 760 | 1.031 | +271 |
| Zero-buy | 9.967 | 9.673 | -294 |
| Coverage (van 18.480) | 46,07% | **47,66%** | +1,59 pt |
| Gat tot 50% (9.240) | 727 | **433** | **-294** |
| ACTIVE-aanbiedingen totaal | 24.083 | 24.525 | +442 |
| Amazon-aanbiedingen | 8.286 | 8.382 | +96 (97 geactiveerd, 1 QA-geschorst) |
| eBay-aanbiedingen | 15.797 | 16.143 | +346 |
| Amazon overlay | 4.840 | 4.936 | +96 |
| Amazon registry | 3.579 | 3.579 | 0 |
| Baseline koopbare onderdelen verloren | — | **0** | 0 |

Productievalidatie: `/api/version` commit `baab4a8888b2a6ae91306ac4b1bc8c0b70e4549a`, environment `production`, database connected/persistent, schema 4; `output/wave10x/prod/wave10x_production_summary.json`, `buyable_after.json`, `version_after.json`. Alle 293 geïmporteerde eBay-onderdelen staan in de buyable-set; geen enkel baseline-onderdeel verdwenen.

---

## 7. Acceptatiecriteria

| Criterium | Status |
|---|---|
| Commerciële groei aantoonbaar in productie | **Ja:** +294 unieke koopbare onderdelen, live gemeten |
| Geen verlies bestaande aanbiedingen | **Ja:** 0 baseline-onderdelen verwijderd; 0 bestaande ACTIVE-aanbiedingen aangepast |
| Geen dubbele acquisitie | **Ja:** verwerkte onderdelen/checkpoints uitgesloten; 0 dubbele imports |
| Geen onterechte afwijzingen | **Ja:** 41 onterechte complete-machine-afwijzingen hersteld; echte complete machines/sprayers en bewezen fouten blijven afgewezen |
| Nieuwe unieke koopbare onderdelen afzonderlijk gemeten | **Ja:** 294 (293 eBay + 1 Amazon) |
| NL- en DE-dekking afzonderlijk gemeten | **Ja:** NL +23, DE +293, beide +22 |
| Zoekrendement per strategie inzichtelijk | **Ja:** tabel §2.2 met calls/onderdelen/kandidaten/ACTIVE/unieke onderdelen/calls per onderdeel |
| Actuele afstand tot 50% | **433** onderdelen (9.240 - 8.807) |
| Gerichte tests, quality gate, CI groen | **Ja:** 9/9 + 8/8 + `test:gate` + CI 10/10 op #573 en #574 |
| Merge, deployment, live productievalidatie | **Ja:** #573 en #574 gemerged, gedeployed en gevalideerd; docs-PR volgt |
| Coördinatiebestand bijgewerkt | **Ja:** `docs/AGENT_COORDINATION.md` |
| Geen Codex Review | **Ja:** niet aangevraagd |

---

## 8. Restpunt en vervolg

- Nog **433** nieuwe unieke koopbare onderdelen tot 50%. De bewezen `de1`-strategie leverde 227 nieuwe unieke onderdelen op 1.115 onderdelen (20,4%) voor 1.435 calls (`6,32` calls per nieuw uniek onderdeel). Bij gelijke opbrengst is ~2.740 calls nodig voor de resterende 433; de verse pool bevat nog ~5.705 ongebruikte zero-buy-onderdelen.
- Quotum na Wave 10X: 470 remaining (limiet 5.000, reserve 400, batch 1.400, reset `2026-12-29T08:00Z`). Volgende dagrun kan zonder extra onderzoeksronde verder schalen met `de1`; geen dubbele run en geen extra batches buiten quotum.
- Amazon: 1.482 `NEEDS_EVIDENCE` wachten op listinggebonden bewijs (vooral multipack-/kitverduidelijking); `11484007100` blijft door bestaande QA-schorsing verborgen; STIHL-affiliate en ManoMano DE wachten op programmagoedkeuring/feeddata van de eigenaar. Geen policyversoepeling of fictieve links toegevoegd.
- Bewijs: `output/wave10x/**` (o.a. `ebay/reassessment.json`, `ebay/acquisition.json`, `ebay/ebay_import_receipt.json`, `amazon/reconcile_apply*.json`, `amazon/ready_plan.json`, `amazon/activate_release_wave10x*.json`, `prod/wave10x_production_summary.json`).
