# Fase HANDLEIDINGEN-1 — Officiële STIHL-handleidingen en technische verrijking

Status: afgerond, gemerged als PR #505 (squash `a5bf246ea0597099f2f605cd640327c53467ab46`) en productie gevalideerd op `a5bf246e` (deploy 2026-12-25T01:14:28Z).

## 1. Geïmporteerde handleidingen per taal

`STIHL_HANDLEIDINGEN.csv` is gevalideerd en geïmporteerd: 762 unieke machines in 18 categorieën, met 1.494 taallinks: 631 Nederlands, 561 Duits en 302 Engels. Modelnaam, uitvoering, originele URL, titel, taal, datum en officiële STIHL-bron zijn behouden. Varianten zoals `MS 170`, `MS 170 2-MIX` en `MS 180 C-BE` zijn niet automatisch aan elkaar gekoppeld.

## 2. Unieke officiële documenten

879 unieke officiële PDF-documenten op `ssc.stihl.com`. Alle 879 URL's zijn gecontroleerd; 879/879 bereikbaar (HTTP 200/206). De linkstatus is gecachet in `data/official_manual_link_checks.json`; onbereikbare links worden niet als werkend getoond. Documenten worden direct vanaf de officiële STIHL-bron gelinkt en niet hergepubliceerd.

## 3. Modellen succesvol gekoppeld aan bestaande pagina's

237 bestaande canonieke modelpagina's zijn via strikt exacte modelnaam gekoppeld aan het documentatieregister. Op deze pagina's staan 530 gecontroleerde taallinks (216 Nederlands, 200 Duits, 114 Engels), alle 530 bereikbaar.

## 4. Modellen alleen opgenomen in het documentatieregister

525 machines hebben nog geen bestaande modelpagina en blijven zonder pagina in het documentatieregister (`data/official_manuals_registry.json`, browser-veilig `src/data/officialManualsRegistry.js`).

## 5. Gepubliceerde NL- en DE-handleidinglinks

NL-modelpagina's tonen het blok **Officiële STIHL-handleidingen**; DE-modelpagina's tonen **Offizielle STIHL-Handbücher**. NL-pagina's tonen Nederlands eerst, DE-pagina's Duits eerst. Ontbreekt de voorkeurstaal, dan wordt de beschikbare taal expliciet als fallback gelabeld (bijvoorbeeld Nederlands model zonder NL-handleiding). Elke knop linkt rechtstreeks naar de officiële STIHL-PDF en toont de handleidingdatum met de melding dat dit niet het bouwjaar is. Gepubliceerd op bestaande pagina's: 216 NL-links en 200 DE-links (plus 114 EN-fallbacklinks), samen 530.

## 6. Ontbrekende technische velden aangevuld

189 voorkeurs-PDF's zijn geëxtraheerd met paginabewijs; 0 extractiefouten. 846 ontbrekende velden zijn toegevoegd bij 161 modellen, verdeeld over:

| Veld | Toegevoegd |
|---|---:|
| `drive_source` | 152 |
| `engine_type` | 129 |
| `oil_mix_ratio` | 99 |
| `fuel_min_octane_ron` | 99 |
| `engine_configuration` | 72 |
| `drive_mechanism` | 66 |
| `fuel_tank_ml` | 65 |
| `electrode_gap_mm` | 40 |
| `spark_plug` | 36 |
| `oil_tank_ml` | 29 |
| `air_velocity_m_s` | 15 |
| `weight_kg` | 12 |
| `guide_bar_lengths_cm` | 11 |
| `idle_speed_rpm` | 8 |
| `chain_pitch` | 7 |
| `air_flow_m3_h` | 6 |

Samenvatting: bestaande ontbrekende kernvelden 1.332 → 1.036 (296 opgelost), nieuwe technische velden 2.370 → 1.820 (550 opgelost), totaal 3.702 → 2.856 (846 opgelost). Het aantal modellen met complete kernvelden steeg van 9 naar 17. Ieder gegeven draagt canoniek model-ID, waarde en eenheid, document-ID, taal/revisie, paginanummer, `OFFICIAL_STIHL_MANUAL` en extractiestatus; de bronpagina (`p. X` / `S. X`) staat op NL/DE-modelpagina's en in het machinepaspoort.

## 7. Specifiek: aandrijvingstypen en -mechanismen opgelost

- `drive_source` (brandstof-/aandrijvingstype): 152 modellen toegevoegd uit de handleiding, 0 conflicten.
- `drive_mechanism` (aandrijvingsmechanisme): 66 modellen toegevoegd, 0 conflicten.
- `engine_type`: 129 modellen; `engine_configuration`: 72 modellen.

Brandstofsoort en aandrijvingsmechanisme blijven gescheiden velden met eigen labels, ook in het machinepaspoort. Bestaande betrouwbaardere classificaties zijn niet overschreven.

## 8. Conflicten en NEEDS_EVIDENCE

- 104 conflicten geregistreerd bij 78 modellen: `displacement_cc` 4, `weight_kg` 37, `spark_plug` 55, `fuel_tank_ml` 1, `power_kw` 3, `idle_speed_rpm` 3, `chain_pitch` 1. Bestaande waarden zijn behouden en niet overschreven; het conflict staat apart geregistreerd.
- 448 bestaande feiten zijn gecorroborreerd.
- 68 modellen staan op `NEEDS_EVIDENCE` (image-only PDF of geen technische sectie; geen OCR uitgevoerd); 211 modellen hebben minstens één veld dat nog `NEEDS_EVIDENCE` is. Overige modelstatussen: 141 `PARTIAL`, 2 `CONFLICT_ONLY`, 26 `ENRICHED`.
- Documentrevisie: 103 documenten vermelden een concrete revisie, 86 niet.

## 9. Productieverificatie

Productie draaide op commit `a5bf246e` (branch `main`, environment `production`, database connected/persistent, schema 4). `/api/version` bevestigde deploy om 2026-12-25T01:14:28Z.

- `node scripts/handleidingen_production_verify.mjs`: **128/128 controles groen**. 24 modellen verdeeld over 8 kettingzagen, 5 bosmaaiers, 4 heggensnoeiers en 7 overige typen; NL- en DE-pagina's beide HTTP 200 met correcte handleiding, taalvolgorde, fallback, paginabewijs en directe officiële PDF-links.
- 24 officiële PDF-samples gecontroleerd: 24/24 bereikbaar (HTTP 206, `application/pdf`).
- Mobiele cloudbrowsercontrole op productie: NL `ms-170` (390 px), DE `ms-170` (390 px), NL `hs-82-r` (360 px) en NL `ms-261` (fallback naar DE) hebben het juiste blok, de juiste eerste taal, 44 px hoge officiële knoppen, geen horizontale overflow en 0 page-errors.
- Machinepaspoort op productie (`/stihl-paspoort/`, 390 px, dossier `MS 261 C-M`): `Aandrijvingsmechanisme`, `Motortyp`/`Tweetaktmotor` en paginabewijs (`p. X`) zichtbaar, 0 page-errors, geen overflow.
- CI op PR-head `bd00e9c9606281c28f4634ba327d756affca51c4`: 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`). Daarna squash-merge naar `a5bf246e`.
- Opmerking: het ingebouwde Playwright-browserdeel van het productiescript kon in de VM niet starten door ontbrekende systeembibliotheken (`BROWSER_SKIP`); de mobiele en paspoortcontroles hierboven zijn met de cloudbrowser op dezelfde productie-URL's uitgevoerd.

## 10. Behoud van bestaande SEO, serienummerdata en ACTIVE affiliatelinks

- Affiliate-snapshot vóór release (`fce9ca3e`): 18.904 ACTIVE aanbiedingen en 8.426 unieke koopbare onderdelen. Na deploy op `a5bf246e`: 18.904 ACTIVE en 8.426 uniek (NL 7.731, DE 4.541, beide markten 3.846). Geen regressie.
- NL- en DE-modelpagina's behouden gesponsorde affiliatiekoopknoppen; machinepaspoorthubs NL/DE blijven HTTP 200 met behoud van canonical.
- `trust-audit` en `browser-e2e` zijn groen op de PR-head; SEO-canonicals, sitemaps en bestaande serienummerdata zijn niet gewijzigd. Registers voor affiliateaanbiedingen, Two-Gate, tags, koopknopvolgorde en ACTIVE-status zijn niet aangepast.
- Aantal onderdelen (18.480) en fitments (181.394) en de bestaande SEO-indexatie zijn ongewijzigd; de nieuwe tests en quality gate (7/7) zijn groen.

## Bronnen en bewijs

- Rapport: `HANDLEIDINGEN-1_OFFICIAL_MANUALS_REPORT.md`
- PR: https://github.com/gel2701/stihl-decoder/pull/505 (squash `a5bf246e`)
- Productieverificatie: `output/handleidingen-1/production_validation.json`
- Affiliate-baseline: `output/handleidingen-1/pre_release_affiliate_baseline.json`
- Import- en extractierapporten: `data/official_manuals_import_report.json`, `data/official_manual_extraction_report.json`
