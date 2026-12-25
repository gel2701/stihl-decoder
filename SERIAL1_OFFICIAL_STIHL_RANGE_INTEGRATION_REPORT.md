# Fase SERIAL-1 — Official STIHL Serial Range Integration Report

**Datum:** 2026-12-25  
**Status:** Geïmplementeerd, gemerged, gedeployed en op productie gevalideerd  
**Code PR:** [#513](https://github.com/gel2701/stihl-decoder/pull/513) (`feat/serial-1-official-range-integration`)  
**Head SHA (PR #513):** `86401b73b010e92ff47669719a6e21171ab9429e`  
**CI Run (PR #513):** [`51817473366`](https://github.com/gel2701/stihl-decoder/actions/runs/51817473366) — 10/10 checks groen  
**Squash-merge SHA:** `01674b251e0a7faf99dd8f7f2d276add8efcaf59` (gemerged 2026-12-25T16:58:43Z)  
**Productie gevalideerd op:** `709be59757f41b0c930e5f4331f8182a5b165380` (`deployed_at: 2026-12-25T18:02:31.881Z`, database connected/persistent, schema 4)

---

## 1. Overzicht & Kerncijfers

| Metriek | Resultaat |
|---|---|
| Bestaande individuele officiële ankers (baseline) | **16.878** (16.368 binnen nieuwe reeksen, 510 daarbuiten; 0 overschreven) |
| Nieuwe individuele officiële ankers (Niveau A, additief) | **31.774** |
| Totaal individueel officieel geverifieerde serienummers | **48.652** |
| Geïmporteerde onderbouwde serienummerreeksen (Niveau B) | **1.124** |
| Unieke serienummers binnen onderbouwde reeksen | **275.171** (waarvan **258.803** nieuw t.o.v. baseline-ankers) |
| Netto uitbreiding herkenbare serienummers t.o.v. productiebaseline | **+196.001** (totaal identificeerbare unie ankers ∪ reeksen: **287.638** zonder dubbeltelling) |
| Gedekte bronmodellen / canonieke modellen / varianten | **183** bronmodellen / **111** canonieke modellen / **100** varianten (**10** range-only modellen) |
| Gevonden conflicten | **2** (`FS 550-L ↔ FS 85` [10 punten], `MS 440-VW Magnum Arctic ↔ MS 440 Magnum` [72 punten]) |
| Opgeloste / resterende conflicten | **2 opgelost** / **0 resterend** |
| JSON/SQLite-pariteit | **100%** (`anchors: 48.652`, `ranges: 1.124`, `range_serials: 275.171`, `models: 507`) |

---

## 2. Bronverificatie & Veiligstelling

De bronbestanden zijn gearchiveerd onder `data/import_batches/serials_2026-12-25/` met manifest-hashes in `data/import_batches/serials_2026-12-25/manifest.json`:

- `STIHL_SERIENUMMERREEKSEN.csv` (`sha256: a198c414980f8a4f094a905c9293cd48c1c998ced75264e3260d59391b14aaf5`, 1.124 reeksen; identiek aan het aangeleverde bronbestand)
- `STIHL_SERIENUMMERREEKSEN.md`
- `baseline_official_serial_anchors.json` (16.878 ankers)
- `baseline_stihl_database.json`
- `blocks_store_final.json`
- `cache_robust.jsonl`

Alle 16.878 bestaande officiële ankers (inclusief de 510 ankers buiten de nieuwe reeksen) zijn byte-voor-byte ongewijzigd behouden (`existing_anchors_overwritten: 0`). Voorloopnullen zijn als 9-cijferige strings behouden (64 reeksen starten met `0`, startend vanaf `010000000`).

---

## 3. Bewijsarchitectuur & Conflictresolutie

De strikte scheiding tussen de drie bewijsniveaus is geïmplementeerd in `src/OfficialSerialRangeResolver.js`, `src/decoder.js` en `data/seed.cjs`:

1. **Niveau A (`OFFICIAL_STIHL_LOOKUP`)**: Individueel waargenomen STIHL-verificaties in `data/official_serial_anchors.json` en SQLite-tabel `official_serial_anchors`. Houdt hoogste prioriteit (`EXACT_MODEL_IDENTIFIED`).
2. **Expliciete gebruikersbevestiging (`USER_CONFIRMED_MODEL`)**: Bevestiging door de bezoeker op basis van typeplaatje of reekssuggestie.
3. **Niveau B (`OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION`)**: Onderbouwde serienummerreeksen in `data/official_serial_ranges.json` en SQLite-tabel `official_serial_ranges`. Levert `PROBABLE_MODEL_SERIES` als modelsuggestie (`individualOfficialVerification: false`, `suggestionOnly: true`), **zonder** `EXACT`-claim, **zonder** bouwjaarafleiding (`estimatedYears: null`), en **zonder** voorbarige onderdelencatalogus-/compatibiliteitsclaims vóór bevestiging.
4. **Niveau C (`SERIAL_RANGE` / `SERIAL_FORMAT`)**: Bestaande historische productieperiode- en fabriekscode-fallback blijft intact.

### Expliciete conflicten
- **`SERIAL_CONFLICT_FS550L_FS85` (`FS 550-L ↔ FS 85`)**: 10 positieve `FS 550-L`-controlepunten (`41160112343`) behouden als Niveau A-anker; de `FS 85`-reeks is opgesplitst rond de conflicterende punten (`SPLIT_RETAINED_MODEL_RANGES_AROUND_FOREIGN_POSITIVE_POINTS`, 0 resterende conflicten).
- **`SERIAL_CONFLICT_MS440VW_ARCTIC_MS440_MAGNUM` (`MS 440-VW Magnant Arctic ↔ MS 440 Magnum`)**: 72 positieve `MS 440-VW Magnum Arctic`-controlepunten behouden als Niveau A-anker; de `MS 440 Magnum`-reeks is opgesplitst rond deze punten (0 resterende conflicten).

---

## 4. Integratie in Functionaliteit & Database Monitor

- **Decoder (`src/decoder.js`, `index.html`, `src/components/de/GermanPages.js`)**: Ondersteunt Niveau A, Niveau B-suggesties met bevestigingsactie naar onderdelen/koopopties, onbevestigde variantwaarschuwing (`variant_unconfirmed`), en eerlijke weergave van de 10 range-only modellen zonder canonieke onderdelenkoppeling (`USG`, `HOS`, `FS 251`, etc.).
- **Machinepaspoort & Mijn Machinegarage (`src/components/StihlPassportGenerator.js`, `src/components/MachineDossierManager.js`, `src/passport/MachineGarage.js`)**: Bewaart Niveau B-reeksen als `serial_range_suggestion` met `suggestionOnly: true` en `individualOfficialVerification: false` op NL en DE, zonder opgeslagen modellen te overschrijven.
- **Database Monitor (`src/databaseMonitor.js`, `src/components/DatabaseMonitorTemplate.js`)**: Rapporteert afzonderlijke statistieken onder `official_serial` in `/api/database-monitor/coverage.json` en 12 `data-official-serial-metric`-kaarten op `/database-monitor/` zonder dubbeltelling tussen ankers en reeksen.

---

## 5. Lokale Tests & Productievalidatie

### Lokale verificatie (op `main` na squash-merge + Wave 10M)
- `node tests/serial1_official_range_integration.test.js`: **10/10 geslaagd** (data-import & archiefhashes, Niveau A ankers incl. `163118080` en `010000001`, Niveau B begin/midden/eind `FS 85`, voorloopnullen `038 M`, grenswaarden direct buiten/tussen reeksen, range-only modellen `USG`, conflicten `FS 550-L`/`FS 85` en `MS 440-VW Magnum Arctic`/`MS 440 Magnum`, Machinepaspoort & Machinegarage NL/DE, Duitse decoder + onderdelenroute, Database Monitor & JSON/SQLite-pariteit).
- `npm run test:gate`: **7/7 geslaagd** (3.781 affiliatemanifestrecords, 0 schendingen).

### Live productievalidatie (`https://www.stihldecoder.nl`, commit `709be597`)
1. **`/api/version`**: `environment: "production"`, `database.connected: true`, `database.persistent: true`, `schema_version: 4`.
2. **`/api/database-monitor/coverage.json`**:
   - `official_serial.individually_verified_serials`: `48652` (`existing: 16878`, `new: 31774`)
   - `official_serial.supported_serial_ranges`: `1124` (`unique_serials_in_supported_ranges: 275171`, `covered_models: 183`, `covered_variants: 100`)
   - `official_serial.conflicts_total`: `2`, `resolved_conflicts`: `2`, `remaining_conflicts`: `0`
   - `official_serial.new_recognition_capability_vs_production_baseline`: `196001`
   - `official_serial.json_sqlite_parity.parity`: `true`
   - `combined.published_unique_parts_with_buy_option`: `8436` (`discrepancy_parts: 0`)
3. **Live Decoder API (`GET /api/decode?code=...`)**:
   - `163118080` → `MS 440-Z 3/8" RIM Magnum Motorsäge`, `EXACT_MODEL_IDENTIFIED`, `OFFICIAL_STIHL_LOOKUP`, `supportedRange: null`
   - `010000001` → `051`, `EXACT_MODEL_IDENTIFIED`, `OFFICIAL_STIHL_LOOKUP`, `supportedRange: null`
   - `161148351`, `161148380`, `161148409` → `FS 85`, `PROBABLE_MODEL_SERIES`, `OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION`, `exactModel: null`, `estimatedYears: null`, `supportedRange.rangeId: "stihl_serial_range_0128"`, `suggestionOnly: true`, `individualOfficialVerification: false`
   - `161130189` → `MODEL_NOT_IDENTIFIED`, `SERIAL_RANGE`, `supportedRange: null`
   - `161151725` → `MS 440 Magnum`, `PROBABLE_MODEL_SERIES`, `supportedRange.rangeId: "stihl_serial_range_0143"`, `suggestionOnly: true`
4. **Live NL/DE pagina's & Onderdelenzoeker**:
   - `/de/seriennummer/?nr=161148380` → HTTP 200 met `data-de-decoder-badge="supported-range"`, `data-de-confirm-model="FS 85"`, `data-de-range-suggestion="true"`
   - `/de/seriennummer/?nr=161148380&bestaetigen=FS%2085` → HTTP 200 met `data-de-decoder-badge="confirmed"` en `/de/bosmaaiers/fs-85/ersatzteile/`
   - `/bosmaaiers/fs-85/onderdelen/` → HTTP 200 (**319** actieve koopknoppen)
   - `/de/bosmaaiers/fs-85/ersatzteile/` → HTTP 200 (**256** actieve koopknoppen)
   - `/stihl-paspoort/` & `/de/maschinenpass/` → HTTP 200
   - `/database-monitor/` → HTTP 200 met alle **12** `data-official-serial-metric`-indicatoren.
