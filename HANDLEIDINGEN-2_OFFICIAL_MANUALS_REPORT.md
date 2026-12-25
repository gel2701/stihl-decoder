# Fase HANDLEIDINGEN-2 — Officiële STIHL-handleidingen verdiepen en corrigeren

Status: afgerond; PR #520 en follow-up PR #521 zijn gemerged en op productie gevalideerd (commit `9393288d1bbe48f5529a841846c9e95187bf489a`).

## 1. Opgeloste conflicten

- Fase 1 had 104 conflicten. Daarvan zijn **68 opgelost** en blijven **36** open als `CONFLICT_NOT_OVERWRITTEN` met reden (zie punt 2). De 68 opgeloste conflicten betreffen vooral goedgekeurde bougie-opties (`RESOLVED_APPROVED_OPTIONS`) en door v2-verrijking gecorroboorde waarden.
- In v2 zijn **80 conflicten opgelost**: 44 `RESOLVED_APPROVED_OPTIONS`, 16 `RESOLVED_V2_CORROBORATED`, 6 `RESOLVED_CORRECTED`, 13 `RESOLVED_V2_EXTRACTION_CORRECTION` en 1 `RESOLVED_EXTRACTION_ERROR` (`fs-40:power_kw`).
- **6 bewezen veldcorrecties** zijn toegepast via een expliciete Tier 0-correctie-override in `src/TechnicalFieldResolver.js`. Elke correctie heeft document-ID, paginanummer en de oude waarde; de correctie geldt alleen wanneer de bestaande waarde nog overeenkomt met die oude waarde. Bestaande waarden worden nooit stil overschreven. Eén twijfelgeval (`hl-145:weight_kg`) is afgehouden en niet gepubliceerd (zie punt 2). Vier `ms-400`-velden zijn **niet** gecorrigeerd: de generieke MS 400 C-M houdt beide officiële generaties (66,8/62,6 cm³, 4,0/3,9 kW, 5,4/5,3 pk, 5,8/5,5 kg) als `MULTIPLE_OFFICIAL_REVISIONS`; de handleiding bevestigt alleen generatie 1 en de resolver kiest geen enkelvoudige waarde.
- **3 geometrische bronfouten** zijn met officiële handleidingpagina's hersteld in de bronregisters, zodat boring/slag/inhoud consistent zijn: `fr-350` boring 35 → 40 mm en inhoud 30,8 → 40,2 cm³ (FR 350/450/480 p. 137); `fs-350` boring 38 → 40 mm en inhoud 36,3 → 40,2 cm³ (FS 300/350/400/450/480 p. 135, ook in publiek bewijs); `fs-40` boring 34,8 → 34 mm, slag 31,8 → 30 mm en inhoud 30,2 → 27,2 cm³ (FS 40/50 p. 76). Daarna bleven 6 expliciete resolvercorrecties over (zie tabel).

| Model | Veld | Oud | Nieuw | Pagina | Document |
|---|---|---:|---:|---:|---|
| `br-380` | `weight_kg` | 8,9 | 9,1 | 84 | `STIHL-Legacy-L000014506` |
| `fs-131` | `spark_plug` | — | NGK CMR 6 H, STIHL ZK C 10, BOSCH USR 4AC | 118 | `STIHL-DVS_STIHL-ZBA-ZBA-0458-432-9421-B_ZBA_08_01` |
| `fs-96` | `displacement_cc` | 32 | 31,7 | 36 | `STIHL-Legacy-L000007085` |
| `mm-55` | `power_kw` | 0,8 | 0,75 | 79 | `STIHL-DVS_STIHL-ZBA-ZBA-0458-469-9421-C_ZBA_07_01` |
| `ms-461` | `chain_pitch` | 1/4" P | 3/8" | 49 | `STIHL-DVS_STIHL-ZBA-ZBA-0458-773-7621-A_ZBA_04_01` |
| `fs-40` | `electrode_gap_mm` | 0,8 | 0,5 | 75 | `STIHL-DVS_STIHL-ZBA-ZBA-0458-546-9421-E_ZBA_04_01` |

## 2. Resterende conflicten met reden

**68 conflicten** bij **51 modellen** blijven open. De bestaande waarde blijft staan; het conflict staat apart met een reden. Geen automatische overschrijving bij twijfel.

| Veld | Aantal | Reden | Modellen |
|---|---:|---|---|
| `power_kw` | 8 | `MEASUREMENT_STANDARD_OR_REVISION_DIFFERENCE` (7), `MULTIPLE_OFFICIAL_REVISIONS` (1) | 036, bg-72, fs-260, ms-231, ms-271, ms-311, ms-400, sr-420 |
| `power_hp` | 13 | `MEASUREMENT_STANDARD_OR_REVISION_DIFFERENCE` (12), `MULTIPLE_OFFICIAL_REVISIONS` (1) | 036, fs-260, fs-550, gs-461, mm-55, ms-200-t, ms-231, ms-261, ms-261-c-m, ms-271, ms-311, ms-400, sr-420 |
| `displacement_cc` | 3 | `MULTIPLE_OFFICIAL_REVISIONS` (3) | 056, ms-260, ms-400 |
| `weight_kg` | 36 | `MEASUREMENT_OR_EQUIPMENT_DEFINITION` (35), `MULTIPLE_OFFICIAL_REVISIONS` (1) | 056, 088, bga-45, br-420, br-700, bt-360, fr-350, fs-131, fs-240, fs-260, fs-261, fs-91, fsa-135, fse-60, gs-461, hla-135, hla-65, hla-85, hsa-86, hse-42, ht-75, km-130, km-131, km-55, ms-311, ms-391, ms-400, ms-881, msa-200-c-b, msa-220-c-b, mse-141-c-q, sh-56, sh-86, sr-200, sr-420, ts-700 |
| `spark_plug` | 4 | `MULTIPLE_APPROVED_SPARK_PLUG_OPTIONS_UNRESOLVED` (2), `OFFICIAL_SOURCES_DISAGREE_ON_SPARK_PLUG` (2) | fs-91, fs-96, km-130, ms-311 |
| `fuel_tank_ml` | 2 | `ROUNDING_OR_REVISION_DIFFERENCE` (2) | hl-45, ts-460 |
| `idle_speed_rpm` | 2 | `REVISION_OR_SOURCE_DIFFERENCE` (2) | ms-381, sr-430 |

Totaal per reden: `MEASUREMENT_OR_EQUIPMENT_DEFINITION` 35, `MEASUREMENT_STANDARD_OR_REVISION_DIFFERENCE` 19, `MULTIPLE_OFFICIAL_REVISIONS` 6, `ROUNDING_OR_REVISION_DIFFERENCE` 2, `MULTIPLE_APPROVED_SPARK_PLUG_OPTIONS_UNRESOLVED` 2, `OFFICIAL_SOURCES_DISAGREE_ON_SPARK_PLUG` 2, `REVISION_OR_SOURCE_DIFFERENCE` 2. Volledige details: `data/official_manual_enrichment.json` en `output/handleidingen-2/conflict_summary.json`.

- **Afgehouden wegens ondubbelzinnige variantrij:** `hl-145:weight_kg` is niet gepubliceerd. De handleidingrij noemt HL 0° 500 mm (1,4 kg), HL 145° 500 mm (1,8 kg) en HL 145° 600 mm (1,9 kg); de extractor koos ten onrechte 1,4 kg van de HL 0°-rij. Het veld staat als `AMBIGUOUS_VARIANT_WEIGHT_MULTIPLE_VALUES` in `withheld_fields` en blijft `NEEDS_EVIDENCE`; de resolver geeft geen gewicht voor `hl-145`.

## 3. Nieuwe kernvelden

- Alle **399** unieke officiële PDF's zijn opnieuw geëxtraheerd met **0 fouten**; **249** canonieke modellen zijn verwerkt.
- **1.150 ontbrekende velden** zijn toegevoegd bij **201 modellen** (was 161 modellen in fase 1). Status: 48 `NEEDS_EVIDENCE`, 163 `PARTIAL`, 38 `ENRICHED`; 211 modellen hebben nog minstens één `NEEDS_EVIDENCE`-veld.
- Bestaande ontbrekende kernvelden binnen de 237 fase-1-pagina's: **1.332 → 979** (−353; fase 1 kwam op 1.036). Over alle 249 pagina's: **1.420 → 1.051**.
- Modellen met een **complete kernset**: **9 → 17** (fase 1) → **23** na fase 2 (+6 ten opzichte van fase 1, +14 ten opzichte van de nulmeting).
- Nieuwe technische velden (alle 249 pagina's): ontbrekend **3.036 → 2.254**; totaal ontbrekend **4.456 → 3.305**.

| Veld | Toegevoegd |
|---|---:|
| `engine_type` | 167 |
| `fuel_min_octane_ron` | 127 |
| `oil_mix_ratio` | 118 |
| `drive_mechanism` | 108 |
| `engine_configuration` | 100 |
| `fuel_tank_ml` | 81 |
| `electrode_gap_mm` | 42 |
| `spark_plug` | 38 |
| `oil_tank_ml` | 31 |
| `chain_pitch` | 26 |
| `chain_gauge_mm` | 26 |
| `guide_bar_lengths_cm` | 23 |
| `weight_kg` | 18 |
| `air_velocity_m_s` | 17 |
| `idle_speed_rpm` | 13 |
| `power_hp` | 6 |
| `air_flow_m3_h` | 6 |
| `blowing_force_n` | 3 |
| `power_kw` | 1 |
| `drive_source` | 199 (corroboraties van bestaande classificatie) |

## 4. Nieuwe aandrijvingsbronnen

`drive_source` is gescheiden van mechanische overbrenging. De 249 gekoppelde modellen hadden al een bestaande classificatie zonder `unknown`; de handleidingen leveren **199 paginagebonden corroboraties** van die classificatie, **0 conflicten** en **0 nieuwe bronwaarden**. Bestaande waarden zijn niet overschreven. `engine_type` kreeg 167 nieuwe waarden.

## 5. Nieuwe aandrijvingsmechanismen

`drive_mechanism` kreeg **108 nieuwe waarden** voor modellen die dit veld nog misten; **0 conflicten**. Mechanische overbrenging wordt nooit afgeleid uit alleen het machinetype. `engine_type` (167) en `engine_configuration` (100) blijven aparte velden. Het machinepaspoort toont energiebron, motortype en mechanische overbrenging met eigen labels.

## 6. Extra complete paspoorten

- **23** modellen hebben nu alle kernvelden compleet (was 17 na fase 1; 9 bij de nulmeting): **+6** extra complete paspoorten ten opzichte van fase 1.
- Het machinepaspoort toont drie bewijsklassen met eigen labels NL/DE: **Officieel geverifieerd** / **Ander betrouwbaar bewijs** / **Niet vastgesteld** (`data-passport-evidence-classes="true"`).
- Een scope-noot maakt expliciet dat een officiële handleiding nooit serienummer, productiejaar of eigendom verifieert; die staan onder **Niet vastgesteld** of **Ander betrouwbaar bewijs**. De noot staat ook in de publieke paspoorttemplate (`data-public-passport-manual-scope-note="true"`).
- Het paspoort toont extra velden zoals `blowing_force_n` en `chain_gauge_mm` (indien geen kettingsteek) en paginabewijs in de vorm `(✓ STIHL <document>, p. <pagina>)` / `S. <pagina>`.

## 7. Extra gekoppelde handleidingen

- **22 veilige koppelingen** toegevoegd: **259 canonieke machines** gekoppeld aan **249 unieke bestaande modelpagina's** (was 237 machines / 237 pagina's in fase 1).
- Op die pagina's staan nu **578 gecontroleerde taallinks** (235 NL, 219 DE, 124 EN), alle 578 bereikbaar (was 530 in fase 1: +48 taallinks).
- **503 machines** blijven alleen in het documentatieregister; **0 nieuwe pagina's** zijn gemaakt.
- Register blijft 762 machines / 1.494 taallinks / 879 unieke officiële documenten; alle 879 links hebben status `OK`.
- De koppeling gebruikt strikt exacte canonieke matches en weigert variant-/generatiemismatches (zie punt 9).

## 8. Resultaat van de 68 moeilijke documenten

- Fase 1 had **68 modellen** met status `NEEDS_EVIDENCE`. Na v2 zijn er **20** naar `PARTIAL` of `ENRICHED` gegaan; **48 modellen** staan nog op `NEEDS_EVIDENCE`.
- De fase-1 moeilijke lijst bevatte 62 modellen met 96 documenten; daarvan zijn **14 modellen** nu voorzien van minstens één nieuw veld. De **48 resterende modellen** hebben 77 documenten: **72 image-only scans** en **5 tekstdocumenten** (2 modellen hebben alleen image-only docs; 2 modellen hebben een tekstdocument zonder nieuw publiceerbaar kernveld).
- **Gerichte OCR** is uitgevoerd op **5 image-only documenten** en elke waarde is na OCR visueel gecontroleerd op de gerenderde originele pagina:
  - **E 10** (NL, PDF p. 16 / gedrukt p. 15): 1,1 kW, 4,1 kg met 30 cm snijgarnituur, olietank 230 ml, ketting 3/8", snijlengten 30/35/40 cm, netvoeding/universeelmotor.
  - **FS 60** (DE, PDF p. 21 / gedrukt p. 20): 19,8 cm³, 0,66 kW, 5,8 kg met Polycut, brandstoftank 450 ml, 1:25, NGK BMR-6 A, elektrodenafstand 0,6–0,7 mm.
  - **BG 60** (DE, PDF p. 23 / gedrukt p. 22): 19,8 cm³, 0,63 kW, 620 m³/h, 4,0 kg zonder blaasbuis, 500 ml, NGK BMR-6 A, 0,6–0,7 mm.
  - **BG 61** (NL, PDF p. 23 / gedrukt p. 22): 19,8 cm³, 650 m³/h, 4,0 kg zonder blaaspijp, 500 ml, NGK BMR-6 A, 0,6 mm, 1:40/1:25.
  - **HS 76** (NL, PDF p. 21 / gedrukt p. 20): 23,9 cm³, 370 ml, NGK BPMR 7 A / Bosch WSR 6 F, 0,5 mm, max. 7.500/min, gewichten HS 76/600 5,2 kg en HS 76/750 5,4 kg (uitvoeringsafhankelijk).
- OCR-fouten zijn expliciet gecorrigeerd na visuele controle (bijv. `0,45 l` → OCR `0,451`; `1,1 kW` → OCR `11 kw`; `4,1 kg` → OCR `41kg`; `650 m³/h` → OCR `650 cm?¥h`).
- De 5 kandidaten staan **apart** in `output/handleidingen-2/ocr_verified_candidates.json` met status `VISUALLY_VERIFIED_CANDIDATE_NOT_PUBLISHED`; zij zijn **niet** automatisch aan de officiële verrijking toegevoegd. De overige 72 image-only documenten zijn niet ge-OCR'd en blijven `NEEDS_EVIDENCE`; er zijn geen waarden verzonnen. Volledige lijst: `output/handleidingen-2/hard_models_v2.json`.

## 9. Nieuwe veilige koppelingen uit de 525

- Van de 525 registry-only machines zijn **22 veilig gekoppeld** en blijven **503** registry-only.
- Uitgesloten van koppeling (503): `NO_SAFE_CANONICAL_MATCH` 175, `NO_CANONICAL_MODEL` 114, `TYPE_NOT_IN_MODEL_DATABASE` 97, `GENERATION_MISMATCH` 70, `VARIANT_OR_GENERATION_DIFFERENCE` 47.
- De 22 toevoegingen zijn exacte canonieke matches (o.a. `FS 40 4144 → FS 40`, `FS 56 (4144) → FS 56`, `MSA 160.0 C-B → MSA 160 C-B`, `BGA 250.0 → BGA 250`). Geen variant- of generatiealiassen, geen dunne nieuwe pagina's, geen pagina's zonder bestaande canonieke URL. Rapport: `data/official_manual_model_links_report.json` en `output/handleidingen-2/link_v2_rerun.json`.

## 10. Productieverificatie

- **PR #520** (Fase HANDLEIDINGEN-2) is met squash gemerged als `a166ba2c26f092b30af78344b71de75e376794c5`; de CI-run was 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`).
- De eerste productieverificatie gaf 192/193: op de NL-pagina van FS 131 stond de gecorrigeerde bougiewaarde wel, maar de bronpagina `p. 118` ontbrak. Dat is hersteld in **PR #521** (squash `9393288d1bbe48f5529a841846c9e95187bf489a`, CI 10/10 groen); de NL-pagina toont nu de publieke veldprovenance als fallback.
- Productie draait op commit `9393288d1bbe48f5529a841846c9e95187bf489a` (waargenomen `/api/version`: environment `production`, deployed `2026-12-25T19:19:46.092Z`, database connected/persistent).
- **Productieverificatie 193/193 groen** (`scripts/handleidingen_production_verify.mjs`, 34 modellen NL/DE over kettingzaag, bosmaaier, heggensnoer en overig): officiële handleidingenblokken en taallinks, technische verrijking met paginabewijs, alle 6 correcties met paginabewijs NL/DE (inclusief FS 131 `p. 118`), 34 officiële PDF-samples bereikbaar, paspoorthubs NL/DE, assets schema v2 en bestaande SEO/affiliate-assets.
- De lokale Playwright-browser in het verificatiescript sloeg over (`BROWSER_SKIP`, geen browserbinary); de mobiele cloudbrowsercontroles zijn daarna apart uitgevoerd en zijn allemaal groen: NL MS 170 390px (3 officiële links, minimaal 44px, geen overflow, canonical), DE MS 170 390px (Duits eerst, 3 links), NL HS 82 R 360px (3 links), NL FS 131 390px (6 links, `Bougie` + `p. 118` zichtbaar), en het machinepaspoort MS 261 C-M 390px met lokaal zaad (motortype, bronpagina, drie bewijsklassen, scope-noot, geen overflow, geen consolefouten).

## 11. Behoud van ACTIVE-affiliatelinks

- Pre-release baseline (`output/handleidingen-2/pre_release_affiliate_baseline.json`, 2026-12-25T00:23:37Z): **18.904 ACTIVE aanbiedingen / 8.426 unieke onderdelen**.
- Productiesnapshot na deploy (`/api/database-monitor/buyable-parts.json`, 2026-12-25T19:19Z): **19.023 ACTIVE aanbiedingen / 8.436 unieke onderdelen**; beide boven de baseline, dus geen affiliatieregressie. De snapshot kan door parallel werk op `main` hoger liggen; de verificatie is read-only en heeft geen affiliatelinks geopend.
- De NL- en DE-modelpagina's behouden hun gesponsorde koopknoppen (`rel="sponsored nofollow noopener"`); de productiecontrole bevestigt dit en de bestaande SEO-canonicals en paspoorthubs blijven HTTP 200.
- De onderdelen- en fitmentbestanden zijn in PR #520 en #521 niet gewijzigd; de fase voegt alleen handleidingverrijking, bronfixes, paspoortweergave en de NL-provenancefix toe.

## Bronnen en bewijs

- PR's: https://github.com/gel2701/stihl-decoder/pull/520 en follow-up https://github.com/gel2701/stihl-decoder/pull/521
- Data: `data/official_manual_enrichment.json`, `data/official_manual_extraction_report.json`, `data/official_manuals_registry.json`, `data/official_manuals_import_report.json`, `data/official_manual_model_links_report.json`
- Bewijs: `output/handleidingen-2/compile_v2_summary.json`, `output/handleidingen-2/conflict_summary.json`, `output/handleidingen-2/hard_models_v2.json`, `output/handleidingen-2/ocr_verified_candidates.json`, `output/handleidingen-2/link_v2_rerun.json`, `output/handleidingen-2/production_validation.json`
- Tests: `tests/official_stihl_manuals.test.js` (18/18), `npm run test:gate` (7/7), `tests/passport_model_data_integrity.test.js`, `tests/model_first_passport.test.js`, `tests/passport_hardening.test.js`
