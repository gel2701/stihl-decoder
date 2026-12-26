# SERIAL-4 — Documentary Fitment Recovery & Commercial Coverage Correction Report

**Datum:** 2026-12-26  
**Branch:** `feat/serial-4-documentary-fitment`  
**Uitgangspunt:** Herstel de SERIAL-3 marktmeetfout via `ProductionAdmission.js`, vervang de onjuiste 380-onderdelenoverdracht zonder eBay-API-calls, en herstel documentair compatibiliteitsbewijs voor `FS 251`, `SP 452`, `SP 482`, `AP 300 S`, `AP 500 S`, `AR 3000 L`, `HOS` en `USG` met behoud van alle kandidaten en `ACTIVE`-aanbiedingen.

---

## 1. Herstel van de bewezen meetfout (`scripts/serial3_verify_fitments_and_handoff.mjs`)

- **Oorzaak in SERIAL-3:** `/api/database-monitor/buyable-parts.json` levert `delivery_markets_by_part` met kleine letters (`"nl"`, `"de"`), terwijl SERIAL-3 op `"NL"` en `"DE"` controleerde en daardoor ten onrechte `0/380` koopbare onderdelen rapporteerde.
- **Oplossing:**
  - `scripts/serial3_verify_fitments_and_handoff.mjs` gebruikt nu `buildProductionSnapshot()` en `assessProductionSnapshot()` uit `src/affiliate/ProductionAdmission.js` (0 eBay-API-calls).
  - Snapshot-actualiteit en -geldigheid (`maxAgeHours: 24`, `reliable`, `reasons`) worden gecontroleerd; ontbrekende of verouderde productiedata levert `UNKNOWN` op en claimt nooit dat een onderdeel geen kooplink heeft.
  - Strikte scheiding tussen:
    - **`BOTH_MARKETS_BUYABLE`:** `62` unieke onderdelen
    - **`NL_ONLY_MISSING_DE`:** `114` unieke onderdelen (alleen in DE-wachtrij)
    - **`DE_ONLY_MISSING_NL`:** `43` unieke onderdelen (alleen in NL-wachtrij)
    - **`NO_BUY_LINK_ANYWHERE`:** `162` unieke onderdelen (in beide wachtrijen)
  - **Werkelijk ontbrekende koopmogelijkheden:** `205` ontbrekend voor NL (`162 + 43`), `276` ontbrekend voor DE (`162 + 114`), `319` ontbrekend in minstens één markt (in plaats van de foutieve `380`).
  - Bestanden bijgewerkt: `output/serial4/commercial_priority_handoff.json`, `output/serial3/commercial_priority_handoff.json`, `output/serial2/commercial_priority_handoff.json`.

---

## 2. Documentaire fitment-recovery (`+32 VERIFIED`, behoud van alle kandidaten)

Alle **399** originele SERIAL-2-kandidaten zijn behouden en eerder bevestigd bewijs blijft bij herimport behouden (`hasNonPrefixEvidence()` + `DOCUMENTARY_EVIDENCE`).

| Canoniek model | `VERIFIED` (SERIAL-3 → SERIAL-4) | `NEEDS_EVIDENCE` | `REJECTED` | Hergebruikte live kooplinks (`VERIFIED`: NL / DE) | Documentaire bronnen |
|---|---:|---:|---:|---:|---|
| `stihl_fs_251` | `0 → 5` (**+5**) | `286` | `0` | **5 NL / 4 DE** | Fabrieks-IPL `4147 012 2317` / `2318` (Garland Saw, AllDade, Lawn Barn): `41471410300` (luchtfilter), `41471904003` (starter), `41474001310` (ontsteking), `41471200624` (carburateur), `00004007011` (bougie CMR6H). |
| `stihl_sp_452` | `0 → 3` (**+3**) | `0` | `0` | **3 NL / 2 DE** | STIHL Service Kit `4147 007 4101` & OEM-kruisverwijzingen: `41471410300`, `41471602000` (koppeling), `00004007011`. |
| `stihl_sp_482` | `0 → 3` (**+3**) | `0` | `0` | **3 NL / 2 DE** | STIHL Service Kit `4147 007 4101` & OEM-kruisverwijzingen: `41471410300`, `41471602000`, `00004007011`. |
| `stihl_ap_300_s` | `2 → 6` (**+4**) | `12` | `0` | **3 NL / 2 DE** | AP-draagsysteem/holster/tas/gordel (`48504900400`, `48504405101`, `48504910101`, `48504900500`). |
| `stihl_ap_500_s` | `1 → 5` (**+4**) | `0` | `0` | **3 NL / 2 DE** | `48506020900` (`ap_500:s`) + AP-draagsysteem/holster/tas/gordel. |
| `stihl_ar_3000_l` | `3 → 8` (**+5**) | `6` | `1` | **4 NL / 2 DE** | `AR-3000-L-Onderdelen-tekening.pdf` & L&S Engineers (`48714901200`, `48714901300`, `48714900300`, `48710071001`, `48718200800`); `48714006510` blijft `REJECTED`. |
| `stihl_hos` | `13 → 18` (**+5**) | `0` | `0` | **6 NL / 3 DE** | L&S Engineers / GHS / Keizers (`52027507000`, `52027507002`, `52027507010`, `52027507020`, `52028936000`). |
| `stihl_usg` | `54 → 57` (**+3**) | `0` | `1` | **17 NL / 4 DE** | `USG.pdf` / L&S Engineers / Motoruf (`52034350805`, `52034401800`, `52034482003`); `52027501701` (`REJECTED`, alleen HOS; USG gebruikt `5203 750 1701`). |
| **Totaal** | **73 → 105 (+32)** | **304** | **2** | **Alle 8 modellen commercieel gedekt** | **411 relaties totaal; geen enkele kandidaat weggegooid.** |

---

## 3. Runtime & Testresultaten

- `src/parts/PartCatalogResolver.js` voegt nu ook samengestelde model-slugs (`ap_300_s`, `ap_500_s`) samen met hun `serial2`-bewezen accessoires in `getPartsForModel()`.
- **Gerichte lokale tests (alle groen):**
  - `node tests/serial4_documentary_fitment.test.js` (4/4 PASS)
  - `node tests/serial3_verified_fitment.test.js` (PASS)
  - `node tests/serial2_catalog_expansion.test.js` (4/4 PASS)
  - `node tests/de_international_parity.test.js` (8/8 PASS)
  - `node tests/canonical_policy.test.js` (PASS)
  - `npm run test:gate` (7/7 PASS, 3.781 affiliaterecords, 0 schendingen)
  - `git diff --check` (0 fouten)
