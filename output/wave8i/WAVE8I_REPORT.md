# Wave 8I — Shared Knowledge Bank & Commercial Activation

Datum: 12 december 2026
Status: kennisbanklaag gebouwd en getest; commerciële run gemeten tegen productie.

## 1. Knowledge bank — toegang

De vijftien archieven staan volgens de opdracht op `C:\Users\GelliusSnippe\.agents`.
Deze uitvoeringsomgeving is een Linux-container zonder die schijf.

Gecontroleerd:

- `/` bevat geen Windows-mount; `/mnt` en `/media` zijn leeg.
- `C:\Users\GelliusSnippe\.agents` bestaat hier niet.
- `find / -maxdepth 3 -iname '*GelliusSnippe*'` geeft niets.
- `STIHL_EXISTING_ARCHIVES_RECOVERY_REPORT.md` is niet in deze omgeving aanwezig.

Status: **ACCESS_UNAVAILABLE (WINDOWS_PATH_NOT_MOUNTED)**.

Dit is een toegangsprobleem, géén ontbrekend bestand. Er is niets verzonnen en
geen archief als "missing" gerapporteerd.

Vereiste locatie: `C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank`.

Eenmalig op het werkstation:

```
node scripts/stihl_knowledge_bank.mjs build --source "C:\Users\GelliusSnippe\.agents"
node scripts/stihl_knowledge_bank.mjs verify  --root "C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank"
node scripts/stihl_knowledge_bank.mjs extract --root "C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank"
```

Daarna `STIHL_KNOWLEDGE_BANK_PATH` op die map zetten. De runner leest de bank dan
automatisch (`src/knowledge/KnowledgeBankPath.js`, `SharedKnowledgeBank.js`).

## 2. Knowledge bank — geleverd

| Onderdeel | Resultaat |
| --- | --- |
| Centrale map met `databases`, `archives`, `knowledge-graphs`, `reports`, `extracted-evidence` | aangemaakt door `build` |
| 15 gevraagde bestanden + herstelrapport | in code vastgelegd, kopiëren met behoud van origineel |
| SHA-256-manifest met bronpad, grootte, mtime en duplicaten | `manifest.json`, `verify` hertoetst elke hash |
| Duplicaten | per bestandsnaam gegroepeerd; identiek of afwijkend gemeld |
| Origineel ongewijzigd | alleen lezen en kopiëren; nooit verwijderen of overschrijven |
| Grote archieven buiten GitHub/Render | archieven blijven lokaal; alleen afgeleide JSONL is overdraagbaar |
| ZIP-inhoud | alleen inventaris (entry-count en namen), nooit uitpakken of herpubliceren |
| Bewijsstatus per feit | `UNVERIFIED_SOURCE_FACT` of `DOCUMENTARY_CORROBORATION`, met brondocument, pagina, originele bewijsdatum en herkomst |
| Onafhankelijkheid | `MARKETPLACE_DERIVED` feiten tellen nooit mee; een marktplaatslink bewijst zichzelf niet |
| Koppeling aan bestaande architectuur | feiten gaan naar `ProductIdentityIndex`; Two-Gate en `OfferEvidenceMatcher` beslissen nog steeds |
| Nieuwe parallelle matching-engine | geen |

Permanente afspraak vastgelegd in `AGENTS.md` (punt 9 en 10): altijd eerst de
geconfigureerde kennisbank controleren; toegang melden als toegangsprobleem;
verzamelde feiten zijn geen bewijs.

## 3. Kennisimport en identiteitsherstel

| Post | Aantal |
| --- | --- |
| Geïmporteerde bewezen feiten | **0** (bank niet bereikbaar) |
| Nieuwe GTIN-koppelingen | **0** |
| Nieuwe bewezen modelrelaties | **0** |
| Via kennisbank herstelde NEEDS_EVIDENCE-kandidaten | **0** |
| Nieuwe kandidaten uit discovery | **7** (blijven permanent in de ledger) |

De modelresolver uit Wave 8H is met gerichte regressietests gecontroleerd:
exacte id, variantbasis, `parts_model_variants`, geen samenvoeging van
verschillende modellen, geen verzonnen model bij een onbekende id
(`tests/wave8i_shared_knowledge.test.js`).

## 4. Productie-first admission

`src/affiliate/ProductionAdmission.js` vergelijkt elke aanbieding met de live
snapshot `/api/database-monitor/buyable-parts.json` en onderscheidt:

- eerste directe kooplink,
- eerste eBay-link,
- eerste Amazon-link,
- eerste Nederlandse koopmogelijkheid,
- eerste Duitse koopmogelijkheid,
- aanvullende aanbieding.

Zonder productiedata is géén first-purchase-claim toegestaan. Dubbele batches
tellen per onderdeel één eerste link.

Productiestand vóór publicatie (12-12-2026 19:37 UTC):

| Post | Aantal |
| --- | --- |
| Unieke koopbare onderdelen | 7.190 |
| eBay ACTIVE-aanbiedingen | 12.100 |
| Amazon ACTIVE-aanbiedingen | 3.446 |
| Totaal ACTIVE | 15.546 |
| eBay unieke onderdelen | 5.519 |
| eBay NL / DE (onderdelen) | 4.258 / 2.198 |
| Amazon NL / DE (onderdelen) | 1.617 / 1.823 |
| Opslag | PERSISTENT_STORE |

## 5. Commerciële run (PROVEN_SELLER)

| Post | Aantal |
| --- | --- |
| Nieuwe ACTIVE-aanbiedingen | **23** (alle `EBAY_NL`) |
| Nieuwe eerste kooplinks op productie | **23** (geen enkel onderdeel had al een kooplink) |
| Aanvullende aanbiedingen | 0 |
| API-calls totaal | 65 (27 search, 38 getItem, 1 OAuth) |
| API-calls per eerste kooplink | **2,83** |
| Quotum | 50/5.000 gebruikt, 4.950 restant, reset 13-12 08:00 UTC |
| Strategie | `PROVEN_SELLER`; stop na 6 units zonder opbrengst |
| Repository-store | 9.415 → 9.438 ACTIVE |
| NEEDS_EVIDENCE-ledger | 1.022 → 1.029 open (784 unieke onderdelen) |

De run is begrensd en hervatbaar; `output/wave8h/coverage.json` voorkomt dat
dezelfde zoekopdracht opnieuw wordt betaald.

Openstaande wachtrij: 1.029 kandidaten over 784 onderdelen; 381 onderdelen
hebben op productie nog geen enkele kooplink. Blokkades: 1.022 ×
`PRODUCT_IDENTITY_EVIDENCE`, 460 × `SHIPPING_TO_NL`, 7 × verouderde
`PRODUCT_IDENTITY_EVIDENCE_MISSING`.

## 6. Amazon

- 3.446 ACTIVE-aanbiedingen behouden; niets gedeactiveerd.
- De drie `VERIFIED`-kandidaten opnieuw getoetst:
  - `00003503500` — gecombineerde slang/filterset, geen 1:1 OEM-vervanger van het losse aanzuigfilter → inactief.
  - `36100000055` — Oregon 90PX055E, buybox niet actief en NL-levering onbevestigd → inactief.
  - `11231201613` — Sägenspezi catalogusmatch, NL-levering onbevestigd → inactief.
- Geen Creators API ontwikkeld; zonder API is beschikbaarheid en ASIN-identiteit niet opnieuw te bewijzen.

## 7. Tests en kwaliteit

- `tests/wave8i_shared_knowledge.test.js`: 15 tests groen (toegangsstatus, WSL-mount, manifest-hash en drift, bewijsvalidatie, onafhankelijkheid, productieclaims, modelresolver).
- `tests/wave8h_evidence_recovery.test.js`: groen.
- `npm run test:gate`: groen (0 contradicties, 0 GTIN-fouten, 0 ongeautoriseerde ACTIVE).
- `git diff --check`: schoon.

## 8. Release

- Branch: `wave8i-knowledge`, PR [#313](https://github.com/gel2701/stihl-decoder/pull/313).
- CI-run 49017485488: `node-contract-tests`, `browser-e2e` en `trust-audit` groen.
- Squash-merge: `919568e04da4cc24ebe43a5a04365b50b44c9d5f`.
- Render live op `919568e` (`/api/version`, `deployed_at` 19:46:53 UTC).

## 9. Productievalidatie

Meting 19:46:54 UTC op `919568e`:

| Post | Voor | Na | Verschil |
| --- | --- | --- | --- |
| Unieke koopbare onderdelen | 7.190 | **7.213** | +23 |
| eBay ACTIVE-aanbiedingen | 12.100 | **12.123** | +23 |
| Amazon ACTIVE-aanbiedingen | 3.446 | **3.446** | 0 |
| Totaal ACTIVE | 15.546 | **15.569** | +23 |
| eBay unieke onderdelen | 5.519 | **5.542** | +23 |
| eBay NL / DE (onderdelen) | 4.258 / 2.198 | **4.281 / 2.198** | +23 / 0 |
| Amazon NL / DE (onderdelen) | 1.617 / 1.823 | **1.617 / 1.823** | 0 |

- Alle 23 nieuwe onderdelen staan in `buyable_part_numbers` op productie.
- Steekproef `95120032333`, `11350281002`, `42377901304`: HTTP 200, eBay-link en `campid=5339245312` in de HTML (niet visueel bekeken).
- Eerste kooplinks op productie: **23 van 23** nieuwe aanbiedingen. Geen enkele was een aanvullende aanbieding.
- Mijlpaal 7.500: nog **287** unieke koopbare onderdelen.
- Efficiëntie: 65 API-calls / 23 eerste links = **2,83** (doel < 10).
