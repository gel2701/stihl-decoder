# WAVE 11C — eBay Release Recovery Report

**Datum:** 2027-01-01  
**PR:** #605 (`automation/dual-market-82`)  
**Squash-merge:** `07b63bdf455db6a66ca0a5c6ce3103ecdcb64ac9`  
**Productie live:** 2027-01-01T21:42:26Z (`/api/version` commit `07b63bdf`, environment `production`, database connected/persistent, schema 4)

## 1. Doel en uitgangspunt

De reeds gevonden eBay-batch uit run `53120346502` (artifact `dual-market-report-53120346502`) is gepubliceerd via PR #605 zonder nieuwe eBay Browse API-calls. Er is geen nieuwe discovery gestart, geen handmatige deblokkering van het eBay-quotum uitgevoerd en de quota-guard is niet gewijzigd. Het quotumvenster blijft geblokkeerd tot 2 januari 09:00 CET.

## 2. Synchronisatie, CI en de trust-auditfout

- PR #605 stond oorspronkelijk op head `f50642f2` met basis `f23e6f8b`. Main liep sindsdien door tot `d7708330` en daarna `38b1b6d0` (Bol phase 6, #610). De PR-branch is met beide standen schoon gemerged (merge-commits `bc7fed72` en `b3d800ba`); de enige wijziging van de PR bleef de 8 data-/outputbestanden van de batch.
- De eerste CI-run `53122685532` op `f50642f2` had 9/10 groene checks. Alleen `trust-audit` faalde (job `164501493895`) op `HTTP 500` voor `/bosmaaiers/fsa-56/`.
- De fout is niet reproduceerbaar op de route zelf:
  - productie op main (`d7708330` en na deploy `38b1b6d0`) gaf `200` voor `/bosmaaiers/fsa-56/`;
  - de lokaal met main gesynchroniseerde PR-branch (`b3d800ba`) gaf 5/5 keer `200` (73.226 bytes) op die route.
- De trust-audit is herhaald via een nieuwe CI-ronde op de gesynchroniseerde head:
  - run `53201003994` op `bc7fed72`: 10/10 groen;
  - run `53202308114` op `b3d800ba`: 10/10 groen, inclusief `trust-audit` (21:29:09–21:39:59Z).
- Er is geen code- of auditwijziging nodig geweest en geen kwaliteitscontrole versoepeld. De eerdere trust-auditmelding past bij de eerder vastgelegde tijdelijke HTTP-clientfouten (UX-2B).

## 3. Batch, deduplicatie en behoud van bestaande aanbiedingen

- `data/affiliate/ebay_offers.json`: 14.222 → 14.318 rijen (+96), alle 96 nieuw met status `ACTIVE`, marktplaats `EBAY_DE`, `decision: ACCEPT`, `shipping_status_de: SHIPS_TO_DE_CONFIRMED` en een geldige `www.ebay.de`-affiliate-URL.
- Alle 14.222 bestaande rijen zijn behouden; 0 verwijderd. Deduplicatie tegen de actuele main (`38b1b6d0`) leverde 0 nieuwe dubbele item/part-combinaties. De ene bestaande dubbele rij (`EBAY_NL`, `v1|175764190989|475159693468`) is ongewijzigd gebleven.
- De batch bevat 96 nieuwe aanbiedingen voor 96 verschillende onderdelen. De PR-rapportage noemt 36 eerste eBay-kooplinks en 87 eerste eBay-DE-links (overlappend); dit sluit aan op de productiemeting hieronder.
- De productiestore nam bij boot-reconciliatie 81 van de 96 nieuwe aanbiedingen als extra ACTIVE eBay-aanbieding op (`ebay_active_offers_count` 16.657 → 16.738). De overige 15 zijn bij de add-only samenvoeging met de persistente store niet als nieuwe sleutel toegevoegd (bestaande store-aanbieding of deduplicatie). Alle 96 staan ACTIVE in de repository en alle 96 onderdeelnummers zijn in productie DE-leverbaar.

## 4. Productiecontrole vóór en na deployment

Baseline: `2027-01-01T21:27:56Z` (productiecommit `38b1b6d0`). Nameting: `2027-01-01T21:42:55Z` (productiecommit `07b63bdf`).

| Metriek | Vóór | Na | Delta |
|---|---:|---:|---:|
| Unieke koopbare onderdelen | 9.141 | 9.177 | **+36** |
| NL-unieke koopbare onderdelen | 7.804 | 7.804 | **0** |
| DE-unieke koopbare onderdelen | 6.089 | 6.176 | **+87** |
| Beide markten | 4.752 | 4.803 | +51 |
| Alleen NL | 3.052 | 3.001 | −51 |
| Alleen DE | 1.337 | 1.373 | +36 |
| ACTIVE-aanbiedingen totaal | 25.097 | 25.178 | **+81** |
| eBay ACTIVE-aanbiedingen | 16.657 | 16.738 | **+81** |
| eBay ACTIVE-onderdelen | 7.879 | 7.918 | +39 |
| Amazon ACTIVE-aanbiedingen / onderdelen | 8.380 / 2.321 | 8.380 / 2.321 | 0 / 0 |
| Bol ACTIVE-aanbiedingen / onderdelen | 60 / 53 | 60 / 53 | 0 / 0 |

- **Nieuwe ACTIVE-aanbiedingen:** 96 nieuwe ACTIVE `EBAY_DE`-aanbiedingen in de batch; de productieteller steeg netto met 81 ACTIVE eBay-aanbiedingen (zie §3).
- **Nieuwe eerste kooplinks:** productie NL **0**, DE **+87** onderdelen; totaal **+36** nieuwe unieke koopbare onderdelen. De 36 nieuwe onderdelen zijn allemaal DE-only nieuw ten opzichte van de nulmeting; 51 bestaande NL-only-onderdelen kregen hun eerste DE-levering.
- **Voortgang richting 50% van 18.480:** 9.141/18.480 = 49,46% → **9.177/18.480 = 49,66%**. Het 50%-doel ligt op 9.240 onderdelen; er resteren **63** onderdelen.
- **Geen verlies:** 0 verloren koopbare onderdelen, 0 verloren leveringsmarkten per onderdeel en 0 verloren marketplaces. Amazon en Bol zijn ongewijzigd.
- **Zichtbaarheid:** 96/96 nieuwe onderdeelnummers zijn in productie DE-leverbaar. Op de live DE-onderdelenpagina's (`/de/ersatzteil/<nr>/`) zijn 90/96 nieuwe item-ID's direct terug te vinden; de 6 niet getoonde nieuwe aanbiedingen horen bij onderdelen die al vóór de release DE-koopbaar waren en tonen hun bestaande actieve DE-aanbiedingen.
- **Live Browse-calls in deze release:** **0**. Er is alleen bestaande data gepubliceerd; er zijn geen eBay-API-scripts of discovery-batches uitgevoerd en de quota-ledger/quota-guard is niet aangepast.

## 5. Release

- PR #605: head na synchronisatie `b3d800ba528986c5c18d48a77bb144ac30a09342`, CI run `53202308114` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `browser-e2e`, `trust-audit`), squash-merge `07b63bdf455db6a66ca0a5c6ce3103ecdcb64ac9`.
- Productie live waargenomen `2027-01-01T21:42:26Z`; `/api/version` commit `07b63bdf`, environment `production`, database connected/persistent, schema 4.
- Bewijs: `output/wave11c/release_summary.json`, `output/wave11c/live_offers_check.json`, `output/wave11c/buyable_before.json`, `output/wave11c/buyable_after.json`, `output/wave11c/coverage_before.json`, `output/wave11c/coverage_after.json`.
- Docs-/registratie-PR op branch `docs/wave11c-release`; geen Codex Review.
