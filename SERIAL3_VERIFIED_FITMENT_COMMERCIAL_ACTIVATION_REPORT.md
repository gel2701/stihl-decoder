# SERIAL-3 — Verified Fitment & Commercial Activation Report

**Datum:** 2026-12-26  
**Branch:** `feat/serial-3-verified-fitment`  
**Uitgangspunt:** Bewijs aanvullen in plaats van kandidaten afschrijven. Alle 399 SERIAL-2-kandidaten zijn behouden, aangevuld met bewezen bewijs en zonder verlies van bestaande data of `ACTIVE`-aanbiedingen.

---

## 1. Compatibiliteitsherstel (`data/serial2_model_part_associations.json`)

In SERIAL-2 kregen alle 399 prefix-gekoppelde onderdelen in `data/serial2_model_part_associations.json` automatisch `fitment_scope: "BASE_MODEL_CONFIRMED"` op basis van een gedeelde 4-cijferige seriecode (`4147`, `4850`, `4871`, `5202`, `5203`).

In SERIAL-3 zijn alle 399 kandidaatrelaties geaudit tegen:
- SQLite `model_part_fitments` (`data/stihl_database.db`),
- canonieke onderdelenomschrijvingen (`data/parts_catalog.json`),
- bewezen supersessies (`data/parts_supersessions.json`),
- officiële handleidingen (`data/official_manuals_registry.json`).

**Status van de gedeelde STIHL-kennisbank:** `ACCESS_UNAVAILABLE` in deze Linux-sandbox (`WINDOWS_PATH_NOT_MOUNTED` voor `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank`; cloud-repository `gel2701/stihl-knowledge-bank-derived` buiten token-scope).

### Resultaat per model

| Canoniek model | Totaal kandidaten | `VERIFIED` (`BASE_MODEL_CONFIRMED`) | `NEEDS_EVIDENCE` | `REJECTED` | Toelichting |
|---|---:|---:|---:|---:|---|
| `stihl_fs_251` | 290 | 0 | 290 | 0 | Gedeelde `4147`-serie (`FS 240/260/360/410/460`); geen model-specifiek `FS 251`-bewijs in SQLite/catalogus; niet als bevestigd gepresenteerd. |
| `stihl_ap_300_s` | 18 | 2 | 16 | 0 | `48504006585` (AP 300 S accu) en `48506020900` (AP-accuvakafdekking) bewezen; 16 AP-systeemaccessoires als `NEEDS_EVIDENCE`. |
| `stihl_ap_500_s` *(nieuw toegevoegd)* | 1 | 1 | 0 | 0 | `48506020900` bewezen via canonieke `EXACT_CONFIGURATION`-fitment op `ap_500` variant `s` (`SparePartsWorld` AP 500 S). |
| `stihl_ar_3000_l` | 15 | 3 | 11 | 1 | `48714006520` (AR 3000 L), `48714402000` (AR L aansluitkabel), `48714900400` (AR L draagsysteem) `VERIFIED`; `48714006510` (AR 2000 L accu) `REJECTED`. |
| `stihl_hos` | 18 | 13 | 5 | 0 | 13 onderdelen bewezen via canonieke `hos_sharpeners`-fitments; 5 `usg_sharpeners`-specifieke slijpschijven als `NEEDS_EVIDENCE`. |
| `stihl_usg` | 58 | 54 | 4 | 0 | 53 onderdelen via `usg_sharpeners`-fitments + `52032000008` (`Stihl Usg Chain Sharpening Kit`) `VERIFIED`; 4 overige als `NEEDS_EVIDENCE`. |
| **Totaal** | **400** *(399 origineel + 1 nieuw)* | **73** | **326** | **1** | **Alle 399 originele kandidaten behouden.** |

### Runtime-integratie (`src/parts/PartCatalogResolver.js`)
- `loadSerial2Associations()` filtert voortaan strikt op `compatibility_status === 'VERIFIED'` en `fitment_scope === 'BASE_MODEL_CONFIRMED'`.
- `NEEDS_EVIDENCE` en `REJECTED` worden **nooit** als bevestigde compatibiliteit gepresenteerd op modelpagina's, in de onderdelenzoeker, Machinepaspoort of Mijn Machinegarage (`getSerial2CandidateAudit()` houdt de volledige audit apart beschikbaar).
- `loadDefaultPartsData()` indexeert bewezen `serial2`-fitments voortaan ook in `cachedFitmentsByPartMap`, zodat compatibiliteitsoverzichten op onderdeelpagina's (`/onderdeelnummer/...` en `/de/ersatzteil/...`) de nieuw bevestigde modellen (`AP 300 S`, `AP 500 S`, `AR 3000 L`, `HOS`, `USG`) direct tonen.

---

## 2. Volledige commerciële overdracht (`Agent 1` & `Agent 2`)

- **Truncatie hersteld:** `missingParts.slice(0, 30)` in `scripts/serial2_expand_catalog.mjs` is verwijderd en vervangen door volledige, onafgekapte overdracht in `scripts/serial3_verify_fitments_and_handoff.mjs`.
- **Bestanden:** `output/serial3/commercial_priority_handoff.json` en `output/serial2/commercial_priority_handoff.json`.
- **Deduplicatie:** 400 relaties (exclusief 1 `REJECTED`) -> **380 unieke onderdeelnummers**, met behoud van alle model- en variantrelaties per onderdeel.
- **Gemeten live koopbaarheid tegen productie (`/api/database-monitor/buyable-parts.json`):**
  - **NL koopbaar:** `0 / 380` (`missing_nl_unique_parts: 380`)
  - **DE koopbaar:** `0 / 380` (`missing_de_unique_parts: 380`)
  - Volledige wachtrij (`380` unieke onderdelen, met `VERIFIED` vooraan) beschikbaar voor Agent 1 (Amazon, Route A/B/C + Two-Gate) en Agent 2 (eBay, NL/DE-expansie).

---

## 3. Resterende catalogusuitbreiding (`SP 452`, `SP 482`, `AP 500 S`)

- **`AP 500 S` (`stihl_ap_500_s`):** `48506020900` (Cover for AP battery slot) aangetoond en geactiveerd als `VERIFIED` fitment op basis van canonieke `EXACT_CONFIGURATION` (`ap_500`, variant `s`).
- **`SP 452` (`stihl_sp_452`) & `SP 482` (`stihl_sp_482`):** Categorieën (`Bosmaaier / Trimmer`, `bosmaaiers`, `PETROL`, consistent met bestaande `stihl_sp_450`/`stihl_sp_451`/`stihl_sp_481`), officiële handleidingen (`official_manuals_registry.json`) en `specs_verified: false` gecontroleerd. In `parts_catalog.json` en `model_part_fitments` zijn momenteel geen `VB01`/`SP 452`/`SP 482`-specifieke onderdelen aanwezig; geen onbewezen fitments verzonnen.

---

## 4. Invarianten & Testresultaten

- **Canonieke invariant-controles (allen behouden):**
  - `515` canonieke modellen
  - `48.652` officiële serienummerankers
  - `1.124` officiële serienummerreeksen
  - `18.480` canonieke onderdelen
  - `181.394` canonieke `model_part_fitments`
- **Lokale gerichte verificatie (alle geslaagd):**
  - `npm run test:gate` (3.781 affiliaterecords, 0 schendingen, 7/7 gates)
  - `node tests/serial3_verified_fitment.test.js` (PASS)
  - `node tests/serial2_catalog_expansion.test.js` (4/4 PASS)
  - `node tests/serial1_official_range_integration.test.js` (10/10 PASS)
  - `node tests/de_international_parity.test.js` (8/8 PASS)
  - `node tests/canonical_policy.test.js` (PASS)
  - `git diff --check` (0 fouten)
