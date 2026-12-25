# SERIAL-2 — Serial Intelligence & Machine Catalog Expansion Report

**Datum:** 2026-12-25  
**Status:** Geïmplementeerd, lokaal geverifieerd, klaar voor PR/CI/merge en productievalidatie  
**Branch:** `feat/serial-2-catalog-expansion`

---

## 1. Overzicht & Koppeling van de 10 Ontbrekende Bronmodellen

Alle tien in SERIAL-1 nog niet canoniek gekoppelde bronmodellen zijn onderzocht op basis van officiële STIHL-bronnen (`ssc.stihl.com`, `stihl.nl`, `stihl.de`), de canonieke onderdelencatalogus (`data/parts_catalog.json`) en bestaande handleidingen, en zonder duplicaten ondergebracht in **8 canonieke catalogusvermeldingen** (canonieke catalogus uitgebreid van **507 → 515** modellen):

| Bronmodel(len) | Canoniek ID | Categorie | Aandrijving | Materiaalnummer(s) | Onderdelen (catalogus / koopbaar / wachtrij) | Officiële handleiding |
|---|---|---|---|---|---|---|
| `FS 251`, `FS 251 R` (variant) | `stihl_fs_251` | Bosmaaier / Trimmer (`bosmaaiers`) | Benzine (`PETROL`) | `41470122317`, `41470122318` | **290** / **132** / 158 | `0458-853-8201-A` (`ssc.stihl.com`) |
| `SP 452` | `stihl_sp_452` | Bosmaaier / Trimmer (`bosmaaiers`) | Benzine (`PETROL`) | `VB010110700` | — | `0458-822-0221-B` (`ssc.stihl.com`) |
| `SP 482` | `stihl_sp_482` | Bosmaaier / Trimmer (`bosmaaiers`) | Benzine (`PETROL`) | `VB010110701` | — | `0458-822-0221-B` (`ssc.stihl.com`) |
| `AP 300 S` | `stihl_ap_300_s` | Accu (`accus`) | Accu (`BATTERY`, 36V, 281 Wh) | `48504006580`, `48504006585` | **18** / **3** / 15 | — |
| `AP 500 S`, `AP 500.0 S` (alias) | `stihl_ap_500_s` | Accu (`accus`) | Accu (`BATTERY`, 36V, 337 Wh) | `EA014006500`, `EA014006505` | — | `STIHL_AP_500_S_150921.pdf` (`stihl.de`) |
| `AR 3000 L` | `stihl_ar_3000_l` | Accu (`accus`) | Accu (`BATTERY`, 36V, 1520 Wh) | `48714006521`, `48714006520` | **15** / **4** / 11 | — |
| `HOS` | `stihl_hos` | Slijpmachine (`toebehoren`) | Elektrisch (`ELECTRIC`, 230V) | `52027501000` | **18** / **3** / 15 | — |
| `USG` | `stihl_usg` | Slijpmachine (`toebehoren`) | Elektrisch (`ELECTRIC`, 230V) | `52037501000` | **58** / **6** / 52 | — |

Resultaat in `data/official_serial_ranges.json`:
- `linked_canonical_model_count`: **111 → 119**
- `range_only_model_count`: **10 → 0** (`range_only_models: []`)

---

## 2. Herstel van de Importarchitectuur (`scripts/import_serial1_official_ranges.mjs`)

1. **Geen ongefundeerde Benzine-fallback**: `driveTypeFor()` valt niet langer terug op `'Benzine'` bij onbekende aandrijving (`null` indien niet aantoonbaar). `USG` en `HOS` zijn geclassificeerd als `'Elektrisch'`; `AP`/`AR`/`AK`/`AS`/`AAI`/`PS` als `'Accu'`; `HTE`/`AL`/`ALS`/`120 V` als `'Elektrisch'`.
2. **Materiaalnummers op individuele officiële ankers**: alle **31.774** nieuwe ankers in `data/official_serial_anchors.json` en SQLite (`official_serial_anchors`) bewaren nu het waargenomen `material_number`.
3. **Officiële variantnaam & mappingonderscheid**: individuele ankers bewaren `model_name` (officiële API-variantnaam), `canonical_model_mapping`, `official_base_model`, `variant` en `variant_unconfirmed` (onderscheid tussen `EXACT_CANONICAL_MODEL` en `FAMILY_BASE_VARIANT_UNCONFIRMED`).
4. **Conflictdetectie zonder stilzwijgend overschrijven**: `parseCache()` detecteert afwijkende positieve waarnemingen voor hetzelfde serienummer (`POSITIVE_CACHE_CONFLICT`, `EXISTING_ANCHOR_VS_CACHE_CONFLICT`, `POST_SERIAL1_ANCHOR_VS_CACHE_CONFLICT`). Binnen het archief zijn **0** ruwe cacheconflicten en **2** naamnotatieverschillen tegen baseline-ankers (`195800000`: `TS 710i` vs `TS 710.0i`; `197000000`: `FR 480 C-E` vs `FR 480 C-E (4147)`) geregistreerd zonder enig bestaand anker te overschrijven (`existing_anchors_overwritten: 0`).
5. **Idempotente en additieve herimport**: `runOfficialSerialRangeImport()` gebruikt de actuele `data/official_serial_anchors.json` en `data/stihl_database.json` als uitgangspunt en behoudt ankers die ná SERIAL-1 zijn toegevoegd (geverifieerd in regressietest met extra anker `999888777`).

---

## 3. Onderdelen, Commerciële Integratie & NL/DE-Pariteit

- **Additieve onderdeelkoppeling zonder aantasting van canonieke invarianten**: `data/serial2_model_part_associations.json` en `src/parts/PartCatalogResolver.js` ontsluiten **399** serie-geverifieerde onderdeelkoppelingen voor `FS 251`, `AP 300 S`, `AR 3000 L`, `HOS` en `USG`, met behoud van exact **18.480** canonieke onderdelen en **181.394** canonieke `model_part_fitments`.
- **Commerciële overdracht (`output/serial2/commercial_priority_handoff.json`)**: **148** direct koopbare onderdelen met bestaande `ACTIVE` Amazon/eBay-aanbiedingen (`FS 251`: 132, `AP 300 S`: 3, `AR 3000 L`: 4, `HOS`: 3, `USG`: 6) en **251** ontbrekende onderdelen aangeleverd als prioriteitswachtrij voor Agent 1 en Agent 2 (zonder Creators API en zonder wijziging aan Route A/B/C of Two-Gate).
- **NL/DE-pariteit**: nieuwe categorieën `accus` (`STIHL Accu's` / `STIHL Akkus`) en `toebehoren` (`STIHL Toebehoren & Slijpmachines` / `STIHL Zubehör & Schärfgeräte`) gepubliceerd in `src/publicationRules.js`, `src/components/CategoryPageTemplate.js` en `src/i18n/dePublication.js`.

---

## 4. Lokale Verificatie

- `node tests/serial2_catalog_expansion.test.js`: **4/4** geslaagd
- `node tests/serial1_official_range_integration.test.js`: **10/10** geslaagd
- `node tests/de_international_parity.test.js`: **8/8** geslaagd
- `node tests/wave8n_autonomous_growth.test.js`: geslaagd
- `npm run test:gate`: **7/7** geslaagd
