# SERIAL-1 — Officiële STIHL-serienummerreeksen en ankers

**Datum:** 2026-12-25
**Branch:** `feat/serial-1-official-range-integration`
**PR:** #513
**Code-head vóór merge:** `86401b73b010e92ff47669719a6e21171ab9429e` (inclusief fusies met `main` `9ef80ed9` en `f976567f`)
**Squash-merge op `main`:** `01674b251e0a7faf99dd8f7f2d276add8efcaf59`

## 1. Uitkomst

De officiële STIHL-serienummergegevens zijn volledig geïmporteerd en actief geïntegreerd in de bestaande architectuur van STIHLDecoder. Niveau A (individuele officiële ankers), niveau B (onderbouwde serienummerreeksen als modelsuggestie) en niveau C (bestaande historische productie/fabriekscode-fallback) blijven strikt gescheiden.

| Onderdeel | Aantal |
|---|---:|
| Bestaande officiële ankers vóór import | 16.878 |
| Nieuwe individuele officiële ankers (niveau A) | 31.774 |
| Totaal individuele officiële ankers na import | 48.652 |
| Bestaande ankers binnen nieuwe reeksen | 16.368 |
| Bestaande ankers buiten nieuwe reeksen (behouden) | 510 |
| Geïmporteerde officiële serienummerreeksen | 1.124 |
| Unieke serienummers binnen reeksen | 275.171 |
| Serienummers in reeksen nieuw t.o.v. productiebaseline | 258.803 |
| Nieuwe ankers buiten reeksen | 11.957 |
| Netto nieuwe model-specifieke herkenningscapaciteit | 196.001 |
| Bronmodellen | 183 |
| Gekoppelde canonieke modellen | 111 |
| Bronvarianten | 100 |
| Alleen-reeksmodellen (zonder gekoppeld canoniek onderdeelmodel) | 10 |
| Conflicten opgelost | 2 |
| Resterende conflicten | 0 |

## 2. Bewijsarchitectuur

- **Niveau A — individuele officiële verificatie:** alle nieuwe positieve cachewaarnemingen (`STIHL_PRODUCT_API`, `OFFICIAL_STIHL_LOOKUP`, bewijsdatum 2026-12-24) zijn additief toegevoegd aan de bestaande ankerstructuur. Bestaande ankers zijn byte-voor-byte ongewijzigd gebleven; 0 bestaande ankers zijn overschreven.
- **Niveau B — onderbouwde reeks:** 1.124 reeksen staan afzonderlijk in `data/official_serial_ranges.json`, `data/stihl_database.json` en SQLite. Zij geven `identityStatus: PROBABLE_MODEL_SERIES`, `identitySource: OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION`, `resolutionLevel: SUPPORTED_SERIAL_RANGE_SUGGESTION`, `exactModel: null`, `officialAnchor: null`, `suggestionOnly: true` en `individualOfficialVerification: false`. Er wordt geen exact bouwjaar of productiekenmerk uit een niveau-B-reeks afgeleid.
- **Niveau C — historische fallback:** bestaande historische productie- en fabriekscodefallback is ongewijzigd. De decoderprioriteit is: officieel anker/alias → expliciete gebruikersbevestiging → onderbouwde reekssuggestie → historische productieperiode → fabriekscode.
- **Voorloopnullen:** begin- en eindwaarden blijven 9-cijferige strings; 64 reeksen hebben een beginwaarde met voorloopnul. De bestaande leading-zero counterfeitheuristiek blokkeert geverifieerde reeksen niet meer, maar blijft actief voor onbekende nummers buiten reeksen.

## 3. Bronbeveiliging en data-import

De originele bronbestanden en positieve API-waarnemingen zijn veiliggesteld in `data/import_batches/serials_2026-12-25/` met `manifest.json` en SHA-256-hashes:

- `STIHL_SERIENUMMERREEKSEN.csv` — SHA-256 `a198c414980f8a4f094a905c9293cd48c1c998ced75264e3260d59391b14aaf5`
- `STIHL_SERIENUMMERREEKSEN.md` — SHA-256 `3d6610a085e9a8d2569834065663967ea27879d277b0fac2d8c7539f0d716de8`
- `cache_robust.jsonl` — SHA-256 `e36568741953f9883fb109b74f87e474cf599284649e33348618398bec9050ed`
- `blocks_store_final.json` — SHA-256 `07ac0544d88aad082d5ea11f1c8b938931856961216a0d20f75d29f00072e2c2`
- `baseline_official_serial_anchors.json` — 16.878 ankers, SHA-256 `d6fd62b59cf5ee1430df0c6838c66271b827249734d0c06d4c019a24357c34b9`
- `baseline_stihl_database.json` — SHA-256 `0206af22790a1ab3c0e80f4670c31dc64cf52a60afb0c7ee75e5c9beee13dda9`

De import is reproduceerbaar met `node scripts/import_serial1_official_ranges.mjs`, gevolgd door `node data/seed.cjs --force`. Per reeks worden begin/eind, canoniek model-ID, officiële modelnaam, variant, materiaalnummer, categorie, positieve controlepunten, bron, bewijsdatum, grensbepalingsmethode, bewijsstatus en conflicten bewaard.

### Audits

- Duplicaten: 0
- Overlappende reeksen: 0
- Modelmismatches van positieve cachepunten binnen reeksen: 0
- Materiaalmismatches van positieve cachepunten binnen reeksen: 0
- Bestaande ankers overschreven: 0
- Nieuwe officiële ankers en reeksen zijn apart opgeslagen en worden in de Database Monitor niet dubbel geteld.
- JSON/SQLite-pariteit: 48.652 ankers, 1.124 reeksen, 275.171 reeksserials en 2 conflictrecords in beide opslagvormen.

### Alleen-reeksmodellen

Voor 10 bronmodellen ontbreekt een gekoppeld canoniek onderdeelmodel: `FS 251`, `FS 251 R`, `SP 452`, `SP 482`, `AP 300 S`, `AP 500 S`, `AP 500.0 S`, `AR 3000 L`, `HOS` en `USG`. Deze krijgen een deterministische reeks-ID (`stihl_range_<slug>`) met `canonical_model_linked: false`. De decoder toont een eerlijke suggestie zonder bevestigknop, onderdelenpad of technische compatibiliteitsclaim.

## 4. Conflicten

| Conflict | Conflicterende positieve serials | Resolutie | Resterend |
|---|---:|---|---:|
| FS 550-L ↔ FS 85 | 10 | Exclusie uit FS 85-reeksen; FS 85 opgesplitst in 5 subreeksen rond vreemde positieve punten; conflicterende serials blijven niveau A van FS 550-L | 0 |
| MS 440-VW Magnum Arctic ↔ MS 440 Magnum | 72 | Exclusie uit MS 440 Magnum-reeksen; MS 440 Magnum opgesplitst in 37 subreeksen; conflicterende serials blijven niveau A van MS 440-VW Magnum Arctic | 0 |

De correcte spelling `MS 440-VW Magnum Arctic` is vastgelegd; de bronlabelvariant `MS 440-VW Magnant Arctic` blijft als herkomstlabel in het conflictrecord staan. `163118080` blijft exact `MS 440-Z 3/8" RIM Magnum Motorsäge` via het bestaande officiële anker.

## 5. Integratie in bestaande functionaliteit

- **Decoder (NL):** `src/decoder.js` en `src/OfficialSerialRangeResolver.js`; reekssuggesties met bevestigknop, bronnaam, voorstelwaarde en variantwaarschuwing. Na bevestiging toont de decoder direct het canonieke onderdelenpad en directe onderdelen/kooplinks. Onzekere uitvoeringen krijgen `variantUnconfirmed`, `enteredVariant` en een duidelijke melding.
- **Decoder (DE):** `src/components/de/GermanPages.js`; Duitse badge, reeksnotitie, bevestigingslinks (`bestaetigen`, `ausfuehrung`, `ausfuehrungUnbestaetigt=1`), onderdelenlink en variantwaarschuwing.
- **Machinepaspoort:** `src/components/StihlPassportGenerator.js` toont bij een niveau-B-suggestie een aparte titel, uitleg, reeksbereik, controlepuntinformatie en waarschuwing dat er geen individuele STIHL-verificatie of exact bouwjaar is. Dit werkt voor NL en DE.
- **Mijn Machinegarage en dossiers:** `src/components/MachineDossierManager.js` en `src/passport/MachineGarage.js` bewaren `serial_range_suggestion` als suggestiemetadata. Een reekssuggestie overschrijft nooit het opgeslagen model of de bevestigde identiteit; opslaan en herladen behouden de metadata.
- **Automatische modelselectie, onderdelenzoeker, onderhoud en reparatie:** de bevestigde canonieke modelslug voedt de bestaande paden voor onderdelen, koopopties, onderhoud en reparatie. De model-intelligence-API levert daarnaast officiële handleidingen, reparatielinks en autoriteitsgidsen voor het bevestigde model.
- **Officiële handleidingen:** `server.js` verrijkt `/api/passport/model-intelligence` met `officialManuals` (beschikbaarheid, taalgroepen, links, status en sectielink) op basis van de bestaande officiële-manualsregistry.
- **Database Monitor:** `src/databaseMonitor.js` en `src/components/DatabaseMonitorTemplate.js` tonen een aparte sectie met individueel geverifieerde serials, bestaande en nieuwe ankers, reeksen, unieke reeksserials, gedekte modellen/varianten, alleen-reeksmodellen, conflicten, nieuwe herkenningscapaciteit en JSON/SQLite-pariteit.
- **Geen EXACT-status bij afgeleide matches:** niveau-B-resultaten houden `exactModel: null` en `officialAnchor: null`; pas na expliciete gebruikersbevestiging ontstaat `USER_CONFIRMED_MODEL`.

## 6. Tests

Nieuwe regressiesuite: `tests/serial1_official_range_integration.test.js` (10 tests, opgenomen in de productie-testinventaris en CI-shards):

- data-import, verplichte velden, voorloopnullen, archiefhashes en audits;
- bestaande en nieuwe officiële ankers, waaronder `163118080` en `010000000`;
- begin, midden en einde van de FS 85-reeks (suggestie zonder EXACT-status of bouwjaar);
- bevestiging en directe onderdelen/affiliatelinks;
- voorloopnullen in de 038-reeks en onbevestigde variant;
- nummers direct buiten een reeks en tussen reeksen;
- alleen-reeksmodel USG zonder onderdelen- of EXACT-claim;
- conflicten FS 550-L/FS 85 en MS 440-VW Magnum Arctic/MS 440 Magnum;
- Machinepaspoort, Machinegarage en dossieropslag in NL en DE;
- NL/DE-decoderpariteit en Duitse bevestigingsflow;
- Database Monitor-statistieken, geen dubbeltelling en JSON/SQLite-pariteit.

Lokale resultaten:

- `node --test tests/serial1_official_range_integration.test.js`: 10/10 groen.
- Gerichte bestaande suites voor officiële serialsemantiek, Phase 51/51B/53A, Phase 55E, Phase 58A/58A1, paspoortverrijking, Machinegarage, NL/DE-pariteit, officiële handleidingen en modelherkenning: groen.
- `npm run test:gate`: groen (affiliate-consistentie en Two-Gate; 0 overtredingen).
- `node --check` op gewijzigde JS/MJS/CJS-bestanden en `git diff --check`: groen.
- `tests/ci_sharding_and_seed_cache.test.js`: 212 suites (inclusief Wave 10L na fusie met `main`), 100% shard-dekking.
- `tests/phase53a_reproducibility.test.js`: 32/32 groen. De historische recheck-controles `163137915`, `163150360` en `163146400` blijven zonder officieel anker, zonder EXACT-status en met status `FORMAT_VALIDATED`; waar een serienummer in een niveau-B-reeks valt, is uitsluitend de expliciete niveau-B-suggestie toegestaan.
- `tests/e2e/wave9f_identity_passport_serial.spec.js`: onbekend serienummer voor de passport-verrijking gewijzigd naar `170000001` (buiten ankers en reeksen), omdat `184599999` nu een individueel officieel anker is.
- GitHub CI run `51817473366` op head `86401b73`: 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests` over 212 suites, `trust-audit`, `browser-e2e`). Eerdere run `51816715067` op `a7aacd37` was ook 10/10 groen.

## 7. Release en productie

- **PR:** #513 — https://github.com/gel2701/stihl-decoder/pull/513
- **CI:** run `51817473366` (head `86401b73b010e92ff47669719a6e21171ab9429e`): 10/10 groen.
- **Squash-merge:** `01674b251e0a7faf99dd8f7f2d276add8efcaf59` op `main`.
- **Render-deploy:** live waargenomen via `/api/version` op 2026-12-25 om 17:00:28Z (deployed_at `2026-12-25T17:00:50.467Z`) met `commit: 01674b251e0a7faf99dd8f7f2d276add8efcaf59`, `environment: production`, database connected/persistent en schema 4.
- **Productievalidatie:** uitgevoerd op 2026-12-25 vanaf 17:00Z; bewijs in `output/serial1/production_validation.json`.

### Productievalidatie (live)

| Controle | Resultaat |
|---|---|
| NL `/api/decode?code=161148380` | HTTP 200; `model: FS 85`, `identityStatus: PROBABLE_MODEL_SERIES`, `identitySource: OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION`, `exactModel: null`, `officialAnchor: null`, `suggestionOnly: true`, `individualOfficialVerification: false`; reeks `stihl_serial_range_0128` (161148351–161148409) |
| NL bevestiging `&confirmedModel=FS%2085` | `confirmedModel: FS 85`, `identityStatus: USER_CONFIRMED_MODEL`, `directParts.available: true`, 4 onderdelen, pad `/bosmaaiers/fs-85/onderdelen/`, eerste kooplink Amazon.nl met tag `srihldecoder2-21` |
| NL voorloopnul `010003985` | HTTP 200; `model: 038 M`, `identityStatus: PROBABLE_MODEL_SERIES`, `exactModel: null`, `officialAnchor: null`; reeks `stihl_serial_range_0005` (010003984–010004000) met `variant: M`, `variantUnconfirmed: true` |
| NL `163118080` | HTTP 200; `MS 440-Z 3/8" RIM Magnum Motorsäge`, `identityStatus: EXACT_MODEL_IDENTIFIED`, officieel anker `MY_STIHL` behouden |
| DE `/de/seriennummer/?nr=161148380` | HTTP 200; range-notitie en bevestigingslink `/de/seriennummer/?nr=161148380&bestaetigen=FS%2085` |
| DE bevestiging `&bestaetigen=FS%2085` | HTTP 200; onderdelenlink `/de/bosmaaiers/fs-85/ersatzteile` |
| DE `010003985` | HTTP 200; model `038` en variantwaarschuwing (niet als bevestigd) aanwezig |
| Homepage `/` | HTTP 200; decoder en reeksverwijzing aanwezig |
| `/api/passport/model-intelligence?slug=fs-85` | HTTP 200; `officialManuals.available: true`, NL- en DE-groep met handleiding `FS 80, FS 85` (L000017157), `section_href: /stihl/fs-85/#officiele-stihl-handleidingen` |
| `/api/database-monitor/coverage.json` | HTTP 200; 48.652 individueel geverifieerde serials, 1.124 reeksen, 275.171 reeksserials, 183 modellen, 111 canonieke modellen, 100 varianten, 2 opgeloste conflicten, 0 resterend, 196.001 nieuwe herkenningscapaciteit, `json_sqlite_parity.parity: true` |

## 8. Database Monitor-statistieken (verwacht op productie)

| Metriek | Waarde |
|---|---:|
| Individueel officieel geverifieerde serienummers | 48.652 |
| Bestaande individuele officiële ankers | 16.878 |
| Nieuwe individuele officiële ankers | 31.774 |
| Onderbouwde serienummerreeksen | 1.124 |
| Unieke serienummers binnen reeksen | 275.171 |
| Gedekte bronmodellen | 183 |
| Gedekte canonieke modellen | 111 |
| Gedekte varianten | 100 |
| Alleen-reeksmodellen | 10 |
| Opgeloste conflicten | 2 |
| Resterende conflicten | 0 |
| Nieuwe herkenningscapaciteit t.o.v. productiebaseline | 196.001 |
| Nieuwe reeksserials t.o.v. productiebaseline | 258.803 |
| Ankers binnen reeksen (overlap, niet dubbel geteld) | 36.185 |
| Ankers buiten reeksen | 12.467 |
| Unieke serienummers via ankers of reeksen | 287.638 (275.171 + 12.467 buiten reeksen) |
| JSON/SQLite-pariteit | `true` |
