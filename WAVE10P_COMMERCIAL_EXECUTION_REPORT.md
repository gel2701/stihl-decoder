# Wave 10P — Gecombineerd Eindrapport: Global Earning, Inkomstenbescherming & Commercial Execution

**Datum:** 27 december 2026  
**Productiebaseline:** `19.139` ACTIVE (`15.539` eBay / `3.600` Amazon) · `8.450` unieke koopbare onderdelen (`7.733` NL · `4.761` DE)

---

## 1. Bescherming van commerciële inkomsten
- Exacte commissie- en omzetbedragen zijn **volledig verwijderd** uit de publieke Database Monitor (`/database-monitor/`) en de coverage-API (`/api/database-monitor/coverage.json`).
- De door de eigenaar bevestigde 30-daagse PartnerNet-cijfers worden uitsluitend bewaard in het geautoriseerde, door `.gitignore` uitgesloten privébestand `output/wave10p/private_partnernet_commissions.json`.
- Publiekelijk blijven zichtbaar: Global Earning `10/10` landen actief, programmastatus `CONFIRMED_10_OF_10_COUNTRIES_ACTIVE`, primaire markt `NL`, gekoppelde rapportage (`srihldecoder2-21` + `srihldecode00-21`), technische linkauditstatus (`MEASURED_STATIC_AUDIT`) en toekomstige OneLink-markt `BE` (`amazon.com.be`, `account_created: false`).

## 2. Global Earning & Exact Match-linkconfiguratie
- **PartnerNet-bevestiging (27-12-2026):** `10/10` landen actief, Nederland primair, `srihldecoder2-21` (NL) en `srihldecode00-21` (DE) gekoppeld voor geconsolideerde rapportage.
- **Nederlandse documentatie:** Nederlandse creators nemen automatisch deel; bestaande affiliatelinks worden internationaal ondersteund; Exact Match kan per link worden ingesteld via de schakelaar **`Lokale matches tonen`** in **SiteStripe** en **GetLink**, zonder verzonnen URL-parameters (`no_invented_url_parameters: true`).
- **Strikte scheiding:** Accountregistratie en gekoppelde rapportage vormen geen bewijs voor lokale productbeschikbaarheid, verzending of internationale commissietoekenning in de overige 8 landen.

## 3. Groeianalyse & Autonome eBay-dagrun
| Groeicategorie | Aantallen t.o.v. baseline (`19.130` → `19.139`) | Toelichting |
|---|---|---|
| **Eigen groei (Wave 10P)** | `0` ACTIVE / `0` API-calls | Geen dubbele commerciële batch gestart; 27-12 `08:30 UTC`-run blijft `PENDING`. |
| **Parallelle groei (HANDLEIDINGEN-5, PR #541)** | `+9` eBay ACTIVE (`15.530 → 15.539`), `+2` unieke onderdelen (`8.448 → 8.450`), `+6` DE (`4.755 → 4.761`) | Onderdelen `00004007027` en `00004007029` voor het eerst koopbaar; `30050083403`/`41471404400`/`11421404401`/`42381404401` NL → NL+DE. |
| **Herstelgroei** | `0` | Geen extra herstelimport in dit venster. |

- **Laatste afgeronde dagrun (26-12, `51965766455`):** `1.396` calls, `+111` netto ACTIVE, `12` eerste unieke onderdelen (`NO_BUY_LINK`: `518` calls → `12`), `108` eerste DE-kooplinks (`NO_DE_LINK`: `580` calls → `88`, `direct_de_verification`: `28` → `8`, `NO_BUY_LINK`: `12`).
- **Wave 10N-strategieën & SERIAL-4-rotatie:** `supersession-compact`, `nl-targeted-name` en `alt-name` staan klaar voor de eerstvolgende dagrun (`27-12 08:30 UTC`). Van de `66` SERIAL-4-prioriteitsonderdelen staan er `53` in de actieve wachtrijen, `12` P1-onderdelen achter de top-250/12%-reserve (schuiven na verwerking automatisch op) en `1` P2-onderdeel (`52030071003`) in geldige cooldown tot `2026-12-29T15:23:46.860Z`.

## 4. Amazon-bewijsverrijking voor Agent 1 (zonder Creators API)
- **Geen algemene audit, maar direct uitvoerbaar handoff-pakket** in `output/wave10p/wave10p_commercial_handoff.json`:
  - `14` ongedekte prioriteitsonderdelen met `52` archiefkandidaten, waarvan **`41` kandidaten** onder Route B (`AmazonMatchingPolicy`) alle inhoudelijke eisen bezitten (`title`, `brand`, `listing_mpn_observed`) en uitsluitend nog wachten op een verse NL/DE-leveringscontrole.
  - `22` niet-actieve registry-records (`3` `VERIFIED` + `19` `RESEARCH_REQUIRED`) gebundeld voor directe verwerking door Agent 1.
  - `0` kandidaten afgewezen wegens ontbrekend onafhankelijk ASIN-bewijs; `3.600` bestaande ACTIVE Amazon-aanbiedingen volledig behouden.

## 5. Frankrijk (`FR`) & België (`BE`) voorbereiding
- Vastgelegd in `output/wave10p/wave10p_fr_be_preparation.json`:
  - **Frankrijk (`FR`, `/fr/`, `fr-FR`, `amazon.fr`):** hoogste prioriteit uit Wave 10O (`recommended_order[0] = 'FR'`), actief in Global Earning (`10/10`), nog `0` live pagina's/aanbiedingen; vereist `fr-FR`-i18n, `AMAZON_ASSOCIATE_TAG_FR`/OneLink, `EBAY_FR` + FR-verzendbewijs en `hreflang`/canonical-gates.
  - **België (`BE`, `amazon.com.be`, `nl-BE`/`fr-BE`):** geplande toekomstige OneLink-markt (`account_created: false`, geen nieuw account aangemaakt), vereist eerst geobserveerde NL-OneLink-redirect en afzonderlijk `BE`-leveringsbewijs.

## 6. Verificatie & Coördinatie
- `tests/wave10o_amazon_global_earnings.test.js` (13/13), `tests/wave10p_commercial_execution.test.js` (2/2) en `npm run test:gate` (7/7) groen.
- `docs/AGENT_COORDINATION.md` bevat alle eerdere registraties ongewijzigd en is aangevuld met Wave 10P.
