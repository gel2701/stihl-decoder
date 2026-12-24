# Fase 139 — GSC Priority Coverage & Evidence-First Expansion

Datum: 2026-12-24 (UTC). Branch `freebuff/phase139-gsc-priority`, PR #491, squash `feaf399ca4ef585303e7a703f8a5a87f7bacb3e2`. Productie live waargenomen 2026-12-24T19:04:09Z (`/api/version` commit `feaf399c`, environment production, database connected/persistent). Rapport gegenereerd uit gemeten bestanden in `output/phase139/**`; samenvattende machineleesbare cijfers in `output/phase139/report_metrics.json` en `output/phase139/production_verification.json`.

## 1. Samenvatting

- **Commerciële groei (eigen, add-only import):** 89 ACTIVE-aanbiedingen toegevoegd, **53 nieuwe unieke koopbare onderdelen** (geen enkel daarvan was in de baseline koopbaar). Productie: **18.877 ACTIVE** (Amazon 3.600 ongewijzigd, eBay 15.188→15.277), **8.426 unieke koopbare onderdelen** (8.373→8.426), NL 7.719→7.731 (+12), DE 4.466→4.517 (+51), beide markten 3.812→3.822 (+10), DE-only 654→695 (+41), NL-only 3.907→3.909 (+2).
- **GSC-prioriteit:** 319 GSC-top500-onderdelen zonder kooplink geanalyseerd (156 REJECT met bewezen conflict, 56 REVIEW, 107 NO_LISTING_FOUND). 163 REVIEW+NO_LISTING_FOUND-onderdelen live hercontroleerd via de bestaande runner (0 open checkpoints, 671 calls) → **4 nieuwe koopbare GSC-onderdelen** (`41401227100` rank 73, `42277083405` rank 150, `11280848301` rank 195, `41471202201` rank 480; alle `EBAY_DE`, `EXACT_MPN`). **GSC-top500 zonder kooplink: 319→315 (−4).**
- **Live eBay-capaciteit:** quotum 3.590→390 remaining (reserve 300 intact, 0× 429, reset 2026-12-25T08:00Z). Expansie op 600 Priority-D-fallback-onderdelen: run 1 (200 onderdelen, 806 calls) → 6 ACCEPT; run 2 (200 onderdelen, 851 calls) → 39 ACCEPT; run 3 was door `--size 120` een dubbele overlap-run (indices 240–359, 480 calls) → 29 ACCEPT die al ACTIVE uit run 2 waren, 0 nieuwe rijen.
- **Evidence recovery:** 1.342 OPEN-ledgerkandidaten (739 onderdelen) verwerkt met de bestaande recovery-engine: 1.031 registry-reuses, 297 netwerk-getItems → 50 ACCEPT-aanbiedingen voor 22 onderdelen (EBAY_DE 38 / EBAY_NL 12), 6 engine-REJECT, 14 item-unavailable. Ledger: 2.227→2.387 totaal; **1.182→1.286 OPEN** (+104 door 160 nieuw geregistreerde REVIEW-kandidaten; van de 1.182 baseline-OPEN zijn 50 RECOVERED en 6 REJECTED, 1.126 blijven OPEN), RECOVERED 977→1.027, REJECTED 68→74.
- **Publicatie:** `overall_passed: true`. 63/63 pagina's, 100/100 verwachte vermeldingen gedekt (98 zichtbaar, 1 commercieel duplicaat, 1 buiten alternatieven-cap), 124 eBay-ankers 0 fouten, 89/89 trackinglinks geldig, 8.373/8.373 baseline-onderdelen behouden.
- **Efficiëntie:** 3.185 productieve calls / 53 nieuwe koopbare onderdelen = **60,1 calls/onderdeel** (exclusief de 480 calls van de dubbele run 3: 51,0). Phase 138 was 21,3; de hoogrenderende voorraad is grotendeels uitgeput en de GSC-hercontrole kostte 671 calls voor 4 onderdelen. Eerlijk gerapporteerd, niet verdoezeld.
- **Amazon / Bol / Awin / Machinegarage:** geen nieuwe toegang; Amazon 0 READY/0 nieuwe ACTIVE (`production_activation_allowed: false`), Bol/Awin `NEEDS_AUTHORIZATION` (0 pilots), User Demand `NO_PRODUCTION_DEMAND_YET` (0 gededupliceerde signalen).
- **Geen** Two-Gate-, bewijs-, cap-, kill-switch- of frontendwijzigingen; geen Codex Review; alleen bestaande engines/scripts hergebruikt (6 nieuwe read-only/uitvoerscripts onder `scripts/phase139_*.mjs`).

## 2. Voorbereiding en baseline

- `main` bij start: `cebed8d0c053bdef9166ab89c4e1d4827e4ab0bd` (Fase 138 docs-merge); branch `freebuff/phase139-gsc-priority` vanaf deze commit. Fasenummer 139 vrij (hoogste geregistreerde fase 138; `docs/AGENT_COORDINATION.md` §3 bevatte geen Fase 139).
- Geen actieve live eBay-run of lock bij start; geen open workflow in uitvoering. Eigen checkpoints: 0 open (wachtrij Fase 138 volledig afgerond).
- Baseline opnieuw gemeten in productie (2026-12-24 17:48–17:57Z, commit `cebed8d0`, `output/phase139/{buyable_before,coverage_before,version_before,ledger_before,archive_before_summary,amazon_continuous_before,analytics_at_start,quota_at_start}.json`):
  - 18.788 ACTIVE (Amazon 3.600 / eBay 15.188); 8.373 unieke koopbare onderdelen; NL 7.719; DE 4.466; beide 3.812; NL-only 3.907; DE-only 654; catalogus 18.480; 50%-doel 9.240.
  - GSC-top500 zonder kooplink 319; indexeerbare SEO-onderdelen 3.843; sitemap NL 3.843 / DE 2.388.
  - Archief: 12.705 ACTIVE-rijen / 5.304 actieve onderdelen (NL-marktplaats 7.406, DE 5.299).
  - Ledger: 2.227 (OPEN 1.182 / 690 onderdelen, RECOVERED 977, REJECTED 68).
  - eBay Browse-quotum 3.590 remaining (1.410/5.000, reset 2026-12-25T08:00Z); veiligheidsreserve 300.

## 3. GSC Priority Recovery

### 3.1 Analyse van de 319 GSC-onderdelen (`output/phase139/gsc_workstock_analysis.json`)

- Alle 319 hebben een checkpoint van 2026-12-20 met uitsluitend de geformatteerde OEM-query op 4 targets: **156 REJECT** (bewezen conflicten: 1.444 `PART_NUMBER_MISMATCH`, 51 `CONFLICTING_TITLE_PART_NUMBER`, 29 `BUNDLE_OR_KIT`, 3 `CONFLICTING_MPN`), **56 REVIEW**, **107 NO_LISTING_FOUND**.
- 30 onderdelen hebben 46 OPEN ledger-items; 18 onderdelen hebben 54 kennisbankrecords (53 `OEM_PART_NUMBER`, 1 `MODEL_COMPATIBILITY`); 0 actieve archief- of Amazon-aanbiedingen; 1 bewezen supersessie (`11281621000 → 11281621001`) die al live als `VERIFIED_REPLACEMENT` op de pagina staat (4 aanbiedingen, live gehercontroleerd: HTTP 200, 4× `VERIFIED_REPLACEMENT`, nieuw nummer genoemd).
- Besluit: 156 REJECT niet opnieuw zoeken (bewezen conflict); 163 REVIEW+NO_LISTING_FOUND vormen de eerste commerciële werkvoorraad (`output/phase139/gsc_selection.json`, 163 checkpoints in `output/phase139/gsc_checkpoints/`).

### 3.2 Alternatieve schrijfwijzen (experiment, niet uitgerold)

- 2 experimenten van 40 calls (80 calls totaal): compact (zonder spaties), hyphen-variant en `STIHL compact` op een steekproef van 10 onderdelen per experiment (`query_form_experiment.json`, `query_form_marginal_experiment.json`).
- Resultaat: **0 marginale unieke listings** die de geformatteerde query niet al opleverde. Niet uitgerold; bestaande queryvorm gehandhaafd.

### 3.3 Live hercontrole 163 onderdelen (`output/phase139/gsc_live/**`)

- Bestaande runner `phase132_ebay_acquisition.mjs`, 3 batches in één out-dir (80 + 80 + 3), 671 calls (geen 429), 163/163 checkpoints afgerond, 0 open; quotum 3.590→2.840.
- Uitkomst: **4 ACCEPT** (4 actieve aanbiedingen, `EBAY_DE`-only, `EXACT_MPN`, DE-levering), 45 REVIEW (94 review-kandidaten), 106 NO_LISTING_FOUND, 8 REJECT.
- Transities t.o.v. de checkpoints van 2026-12-20 (alle 163): 2 REVIEW→ACCEPT, 2 NO_LISTING_FOUND→ACCEPT, 6 REVIEW→REJECT, 2 NO_LISTING_FOUND→REJECT, 3 REVIEW→NO_LISTING_FOUND, 45 REVIEW→REVIEW, 103 NO_LISTING_FOUND→NO_LISTING_FOUND.
- Review-ledger import: 94 gezien, 56 nieuw (28 onderdelen), 38 merged bestaand.

## 4. Evidence Recovery

- Review-ledger imports voor de expansieruns: run 1 14 gezien → 1 nieuw/13 bestaand; run 2 109 gezien → 103 nieuw (32 onderdelen)/6 bestaand. Geen kandidaten afgeschreven; alles staat als OPEN met `next_evidence_step`.
- Bestaande `phase138_ledger_evidence_recovery.mjs` op alle 1.342 OPEN-kandidaten (739 unieke onderdelen; 505 zonder enige koopoptie, 625 zonder koopoptie in eigen markt, 899 met fresh registry-evidence): 1.031 registry-reuses, 311 getItem-requests/297 netwerk-getItems, 0 gedeferd, 0 search-fallbacks → **50 ACCEPT-aanbiedingen voor 22 onderdelen** (EBAY_DE 38 / EBAY_NL 12), 6 engine-REJECT, 14 item-unavailable. Resterende blokkades: 1.281 `PRODUCT_IDENTITY_EVIDENCE_MISSING`, 6 `CONFLICTING_MPN`, 4 `SHIPPING_NOT_CONFIRMED`, 1 `DE_AFFILIATE_URL_UNAVAILABLE`.
- Reconcile (`newly_recovered: 40`) en `phase138_apply_ledger_decisions.mjs` (`accepted_recovered_applied: 10`, `rejected_applied: 6`).
- Ledger-eindstand gemeten: **2.387 totaal = 1.286 OPEN (723 onderdelen) / 1.027 RECOVERED / 74 REJECTED** (was 2.227 = 1.182 OPEN/690 onderdelen, 977 RECOVERED, 68 REJECTED). De OPEN-werkvoorraad steeg per saldo met 104 doordat 160 nieuwe REVIEW-kandidaten werden geregistreerd; van de oorspronkelijke 1.182 zijn 50 RECOVERED en 6 REJECTED (1.126 resteren).

## 5. Live eBay-uitbreiding

Selectie: bestaande `phase132_growth_selection.mjs --target 600` → `output/phase139/expansion_selection.json` (600 Priority-D-fallback, 0 Priority-D-modellen, 600 unieke onderdelen). Bewust 200+200+120 i.p.v. 200+200+200 om ~300 calls voor ledger-recovery te bewaren.

| Run | Out-dir | Bedoelde selectie | Werkelijk verwerkt | Calls | Quotum | ACCEPT | REVIEW (kandidaten) | REJECT | NLF |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `expansion_live` | indices 0–199 | 200 | 806 (800 search + 6 getItem) | 2.840→2.030 | 6 | 11 (14) | 53 | 130 |
| 2 | `expansion_live2` | indices 200–399 | 200 | 851 (800 + 51) | 2.030→1.180 | 39 | 13 (109) | 43 | 105 |
| 3 | `expansion_live3` | bedoeld 400–519 | **240–359 (dubbel)** | 480 (480 + 0) | 1.180→700 | 29 (allemaal al ACTIVE uit run 2) | 3 (48) | 16 | 72 |

- **Fout in run 3, transparant:** de runner berekent de batchgrens als `(batch − 1) × size`. Met `--size 120 --batch 3` werd daardoor indices 240–359 opnieuw verwerkt in plaats van 400–519. Gevolg: 480 calls besteed aan al onderzochte onderdelen; de 29 ACCEPT-aanbiedingen waren identiek aan run 2 (add-only import classificeerde ze als `already_active: 29`, 0 toegevoegd). Geen dataverlies, geen dubbele rijen; de 480 calls zijn volledig in de call- en efficiëntiecijfers meegenomen.
- Selectie-indices 400–599 (200 onderdelen) zijn niet verwerkt; zij blijven samen met de open checkpoints van de selectie klaar voor de volgende run (`--size 200 --batch 3`).
- Eindquotum: **390 remaining** (4.610/5.000; `output/phase139/quota_after.json`; reset 2026-12-25T08:00Z); reserve 300 niet geraakt; 0× 429.

## 6. Import en commerciële validatie

Add-only via bestaande `phase134_import_ebay.mjs` (MeasuredOfferImporter); 0 gate-afwijzingen, 0 conflicten.

| Bron | Gemeten | Toegevoegd | Nieuwe productie-onderdelen | Archief ACTIVE na |
|---|---|---|---|---|
| GSC-run | 4 | 4 | 4 | 12.709 |
| Expansie run 1 | 6 | 6 | 6 | 12.715 |
| Expansie run 2 | 39 | 39 | 39 | 12.754 |
| Expansie run 3 | 29 | 0 (already_active 29) | 0 | 12.754 |
| Ledger-recovery | 50 | 40 (10 dedupe) | 22 | 12.794 |
| **Totaal** | 128 | **89** | **53 uniek** | **12.794** |

- Archief: ACTIVE 12.705→12.794 (+89), NL-marktplaats 7.406→7.424 (+18), DE-marktplaats 5.299→5.370 (+71), actieve onderdelen 5.304→5.357 (+53); 80 distinct listings (89 rijen), 0 dubbele rijen.
- Commerciële validatie (`output/phase139/commercial_validation.json`, `passed: true`, 0 failures): 87 `EXACT_MPN` + 2 `EXACT_PART_NUMBER_WITH_CORROBORATION`; 89/89 identiteitscorroboratie; 31 rijen met bevestigde NL-levering, 69 met bevestigde DE-levering; 89/89 geldige affiliate-parameters (campagne `5339245312`); 89/89 canoniek catalogusonderdeel; merkklasse 47 OEM STIHL-groep, 2 aftermarket/derde partij, 40 onbekend (geen merkclaim).

## 7. Amazon, Bol.com en Awin

- **Bol.com Site ID 1573864 / Bol Marketing Catalog API / Reporting API / productfeed:** `BOL_CLIENT_ID`, `BOL_SECRET`, `BOL_AFFILIATE_SITE_ID`, `BOL_SITE_ID`, `BOL_API_KEY` ontbreken; `access_confirmed: false`; programma `NEEDS_AUTHORIZATION`; 0 pilotkandidaten, 0 activaties.
- **Awin / Simon-Profi-Technik (programma 113884):** `AWIN_API_TOKEN`, `AWIN_PUBLISHER_ID`, `AWIN_FEED_URL` ontbreken; `authorized: false`; 0 pilotkandidaten, 0 activaties.
- **Leveranciersprogramma's (7):** 0 `ACTIVE_AUTHORIZED` — 1 `PROGRAM_ENDED` (ADCELL 12457), 2 `NEEDS_AUTHORIZATION` (Bol, Simon AWIN), 1 `FEED_AVAILABLE` (STIHL DE AWIN 20646, niet geautoriseerd), 2 `NEEDS_EVIDENCE` (Schweihofer, Stegemann), 1 `UNSUITABLE` (STIHL UK). GeenSupplierFeedAdapter-pilot uitgevoerd (voorwaarde niet vervuld).
- **Amazon (`output/phase139/amazon_continuous_before.json`):** wachtrij 9.027 (DISCOVERED 6.828 / NEEDS_EVIDENCE 1.821 / READY 0 / ACTIVE 154 / ALREADY_ACTIVE 198 / REJECTED 26), dag 200/200 (`DAILY_LIMIT_REACHED`), `production_activation_allowed: false`, bronnen uitsluitend `EVIDENCE_ARCHIVE`; 0 nieuwe READY/ASIN's; productie-ACTIVE 3.600 ongewijzigd.

## 8. Machinegarage en User Demand

- Uit `output/phase139/partner_access_and_demand.json` (peiling 17:57Z): `NO_PRODUCTION_DEMAND_YET`, 0 gededupliceerde signalen (3 ongeldige/testrijen overgeslagen, 0 echte vraag). Machinegarage-usage: `opened 1`, `machines_added 0`, `parts_saved 0`, `parts_watched 0`, `watch_first_availability 0`, `watch_offers 0`, `maintenance_completed 0`, `parts_clicks 0`, `affiliate_clicks 0`, `returning_visitors 5`.
- Passport: 179 weergaven, 0 machines toegevoegd, 0 passpoorten aangemaakt, 3 `maintenance_part_clicks`; echte affiliate-clicks 2.902 (amazon 2.862 / ebay 40). Geen fictieve vraag of conversie gerapporteerd; geen frontendwijziging (geen concrete fout vastgesteld).

## 9. Productieverificatie en publieke bereikbaarheid

Gemeten via `scripts/phase139_production_verify.mjs` (read-only, 0 database-writes, 0 affiliatelinks geopend) op commit `feaf399c`, `deployed_at` 2026-12-24T19:04:09.525Z, database connected/persistent (`output/phase139/production_verification.json`):

- **`overall_passed: true`, `failures: []`.**
- **KPI's na deploy:** 18.877 ACTIVE (Amazon 3.600 / eBay 15.277), 8.426 unieke koopbare onderdelen, NL 7.731, DE 4.517, beide 3.822, NL-only 3.909, DE-only 695; GSC-top500 zonder kooplink 315; indexeerbaar 3.843.
- **Delta t.o.v. baseline:** ACTIVE +89 (geheel eBay; Amazon 0), unieke onderdelen +53, NL +12, DE +51, beide +10; GSC −4.
- **Behoud baseline:** 8.373/8.373 baseline-onderdelen aanwezig, 0 ontbrekend.
- **Nieuwe koopmogelijkheden:** 89/89 rijen ACTIVE in archief, 89/89 tracking/host/campagne correct, 0 rijen zonder bevestigde leveringsmarkt.
- **Publieke pagina's:** 63/63 pagina's geslaagd (NL/DE per nieuwe leverbare combinatie), 100/100 verwachte aanbiedingen gedekt: 98 direct zichtbaar, 1 onderdrukt als commercieel duplicaat, 1 buiten de bestaande alternatieven-displaycap, 0 niet-publiceerbaar; 124 eBay-ankers op de pagina's, 0 verkeerde hosts, 0 ongeldige trackinglinks, 0 ontbrekende badges, 0 niet-leverbare links, 0 commerciële duplicaatparen getoond.
- **GSC-vervanging:** `/onderdeelnummer/11281621000/` HTTP 200, 4× `VERIFIED_REPLACEMENT`, vervangend nummer `11281621001` genoemd (bestaand, niet nieuw).
- **Sitemaps (read-only):** NL HTTP 200 / 3.843 unieke onderdelen; DE HTTP 200 / 2.394 unieke onderdelen.
- **Nieuwe GSC-koopbare onderdelen in productie:** `41401227100` (rank 73), `42277083405` (rank 150), `11280848301` (rank 195), `41471202201` (rank 480).

## 10. Succesindicatoren

| Indicator | Gemeten resultaat |
|---|---|
| Nieuwe unieke koopbare onderdelen | **+53** (8.373→8.426; 53/53 add-only import, alle niet in baseline koopbaar) |
| Nieuwe ACTIVE-aanbiedingen | **+89** (18.788→18.877; eBay 15.188→15.277; Amazon 3.600 ongewijzigd) |
| Afname 319 ontbrekende GSC-prioriteitsonderdelen | **319→315 (−4)**; 4 nieuwe koopbare GSC-onderdelen (`41401227100`, `42277083405`, `11280848301`, `41471202201`) |
| Eerste NL- en DE-koopmogelijkheden | NL unieke koopbare onderdelen +12 (7.719→7.731), DE +51 (4.466→4.517), beide markten +10; 31 nieuwe rijen met bevestigde NL-levering, 69 met DE-levering |
| Automatisch aangevuld bewijs | 50 ACCEPT-aanbiedingen voor 22 onderdelen uit ledger-recovery (1.031 registry-reuses, 297 netwerk-getItems); 0 kandidaten afgeschreven als NEEDS_EVIDENCE; 160 nieuwe + 57 bijgewerkte review-kandidaten geregistreerd |
| Afname OPEN-werkvoorraad | 1.182→1.286 OPEN (+104 per saldo door 160 nieuwe REVIEW-kandidaten); van de 1.182 baseline-OPEN: 50 RECOVERED, 6 REJECTED, 1.126 OPEN; open onderdelen 690→723 |
| Calls per nieuw koopbaar onderdeel | **60,1** (3.185 calls / 53); exclusief de 480 overhead-calls van dubbele run 3: **51,0**; Phase 138: 21,3. Quotumdelta 3.200 (60,4/onderdeel) |
| Publiek bereikbare nieuwe koopmogelijkheden | 63/63 pagina's, 100/100 vermeldingen gedekt (98 zichtbaar + 1 commercieel duplicaat + 1 alternatieven-cap), 124 ankers 0 fouten; 8.373/8.373 baseline behouden |
| Voortgang richting 50% dekking | 45,31%→**45,60%** (8.426/18.480; nog 814 unieke onderdelen tot 9.240) |

**Onderscheid eigen groei / meetcorrecties / gelijktijdige fases:** alle +89 rijen en +53 onderdelen komen uit de eigen add-only imports van Fase 139. Geen meetcorrecties toegepast: archief-baseline 12.705 ACTIVE en productie-baseline 18.788 ACTIVE zijn vóór de eerste import vastgelegd; de delta is exact gelijk aan de som van de vijf import-receipts. Geen gelijktijdige wijzigingen: tussen baseline `cebed8d0` en squash `feaf399c` staat op `main` alleen de squash-commit van PR #491 (`git log cebed8d0..feaf399c`). `concurrent_changes: []`.

## 11. Release en quality gates

- Branch `freebuff/phase139-gsc-priority` vanaf `cebed8d0`; commits `d515eb91` (scripts, data, bewijs) + `6683d427` (startregistratie docs) → PR #491.
- Lokale checks: `npm run test:gate` groen (7 pass/0 fail), `node --check` op alle nieuwe scripts, `git diff --check` schoon. Geen Codex Review aangevraagd of uitgevoerd.
- CI op head `6683d427d1e80c0cf488c48ee11e7bb0eac8560f` (Actions run `51648167702`): **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`).
- Squash-merge: `feaf399ca4ef585303e7a703f8a5a87f7bacb3e2`. Render-deploy waargenomen: `/api/version` commit `feaf399c`, environment production, `deployed_at` 2026-12-24T19:04:09.525Z; verificatie 19:04Z `overall_passed: true`.
- Geen wijzigingen aan Two-Gate, bewijsregels, caps, kill-switches, SEO-cohortplafond, frontend of koopknoppen; 7 bestaande scripts ongewijzigd hergebruikt voor de uitvoering.

## 12. Blokkades en restwerk

- **GSC-rest (315):** 156 REJECT zijn bewezen conflicten (partnummer-/titelconflict, bundel/kit); de 159 overige onderdelen (van de 56 REVIEW: 2 ACCEPT, 45 REVIEW, 6 REJECT, 3 NLF; van de 107 NLF: 2 ACCEPT, 2 REJECT, 103 NLF) wachten op listinggebonden bewijs (identiteit/MPN, verzending, DE-affiliatelink); kennisbank bevat geen listinggebonden feiten. Alleen 1 bewezen supersessie gevonden (bestaand live).
- **eBay-quotum:** 390 remaining (reserve 300) tot reset 2026-12-25T08:00Z; selectie-indices 400–599 (200 onderdelen) niet verwerkt; 1.286 OPEN ledger-kandidaten/723 onderdelen wachten op listinggebonden bewijs. Volgende run: bestaande runner met `--size 200 --batch 3` (indices 400–599) na reset.
- **Run-3-overhead:** 480 calls (15,1% van de calls) besteed aan dubbele verwerking door afwijkende `--size`; borging voor volgende runs: batchgrootte gelijk houden aan de eerdere runs (of expliciete startindex gebruiken).
- **Bol/Awin (B19), Amazon (B20), User Demand (B21):** ongewijzigde blokkades — ontbrekende credentials/toestemming/bronnen respectievelijk 0 productievraag.
- **Datakwaliteit nieuwe rijen:** 40 van de 89 rijen hebben geen merkinformatie in de listing (`UNKNOWN`), 2 zijn aftermarket; identiteitsmatch is 89/89 onderbouwd (`EXACT_MPN` of `EXACT_PART_NUMBER_WITH_CORROBORATION`) en er zijn geen merkclaims gedaan.

## 13. Bewijsbestanden

- Analyse/selectie: `output/phase139/gsc_workstock_analysis.json`, `gsc_selection.json`, `gsc_checkpoints/`, `expansion_selection.json`, `expansion_checkpoints/`.
- Experimenten: `output/phase139/query_form_experiment.json`, `query_form_marginal_experiment.json`.
- Live runs: `output/phase139/{gsc_live,expansion_live,expansion_live2,expansion_live3}/**` (checkpoints, `batches/*.json`, run stores, `*.log`).
- Recovery/ledger: `output/phase139/ledger_recovery.json`, `ledger_decisions.json`, `ledger_reconcile*.json`, `recovery/**`, `review_ledger_import_*.json`, `ledger_before.json`.
- Import/validatie: `output/phase139/ebay_import_receipt_{gsc,exp1,exp2,exp3,recovery}.json`, `commercial_validation.json`.
- Toegang/vraag: `output/phase139/partner_access_and_demand.json`, `amazon_continuous_before.json`, `analytics_at_start.json`.
- Quotum: `output/phase139/quota_at_start.json`, `quota_after.json`.
- Productie: `output/phase139/buyable_before.json`, `buyable_after.json`, `coverage_before.json`, `coverage_after.json`, `version_before.json`, `version_after.json`, `production_verification.json`, `report_metrics.json`, `archive_before_summary.json`.
- Scripts: `scripts/phase139_gsc_workstock_analysis.mjs`, `phase139_priority_selection.mjs`, `phase139_access_and_demand.mjs`, `phase139_production_verify.mjs`, `phase139_commercial_validation.mjs`, `phase139_report_metrics.mjs`.
- Hergebruikte bestaande engines (ongewijzigd): `phase132_ebay_acquisition.mjs`, `phase132_growth_selection.mjs`, `phase134_import_ebay.mjs`, `phase130_review_ledger.mjs`, `phase130_ledger_reconcile.mjs`, `phase138_ledger_evidence_recovery.mjs`, `phase138_apply_ledger_decisions.mjs`.
- Data: `data/affiliate/ebay_offers.json` (+89 add-only ACTIVE), `data/affiliate/ebay_evidence_registry.json`, `data/affiliate/needs_evidence_candidates.json` (ledger 2.387).
