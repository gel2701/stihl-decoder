# HANDLEIDINGEN-5 — Van bewezen onderhoudsonderdeel naar directe verkoop

Datum: 26 december 2026
Basis: productiecommit `5392c1ac` (na HANDLEIDINGEN-4 en Clarity-1)
Branch: `freebuff/handleidingen-5-maintenance-commerce`

## Samenvatting

De commerciële nulmeting is vastgelegd en het verschil tussen HANDLEIDINGEN-3 en HANDLEIDINGEN-4 is verklaard. Alle **80 bewezen onderhoudsonderdelen** zijn onderzocht op bestaande ACTIVE-aanbiedingen, ontbrekende NL/DE-routes, bestaande kandidaten en alternatieven.

Met gerichte live eBay-controles en alleen de bestaande Two-Gate-pijplijn zijn **9 nieuwe ACTIVE eBay-aanbiedingen** toegevoegd voor **6 bewezen onderhoudsonderdelen**:

- **2 onderdelen voor het eerst direct koopbaar**: `00004007027` (ZK H 10, 10-pack) en `00004007029` (ZK C 14, 10-pack), beide met DE-levering.
- **6 nieuwe DE-kooproutes**: de 2 nieuwe onderdelen plus `30050083403`, `41471404400`, `11421404401` en `42381404401` (alle vier waren NL-only).
- **0 nieuwe Amazon-aanbiedingen**: geen nieuwe ASIN voldeed aan volledige Two-Gate zonder nieuwe Creators API-toegang; bestaande Amazon-bewijsstatus is behouden.
- **Bestaande ACTIVE-aanbiedingen behouden**: alle 13.059 bestaande eBay-archiefrijen zijn ongewijzigd aanwezig (composietsleutel `item_id|marketplace|status`), plus 9 nieuwe ACTIVE-rijen.

Twee fail-closed verbeteringen zijn toegevoegd zonder de Two-Gate te versoepelen:

1. **Officiële catalogus-verpakkingseenheid**: een exacte officiële multipack (bijv. 10-pack bougies) wordt niet langer ten onrechte als losse BUNDLE_OR_KIT geweigerd; alleen wanneer onderdeelnaam en listing dezelfde expliciete verpakkingsgrootte noemen, het producttype klopt en geen extra onderdeel/kit wordt genoemd.
2. **Officiële STIHL-handleiding als aanvullend compatibiliteitsbewijs**: een titel-only listing met exact het doelonderdeelnummer kan alleen worden gecorroborreerd wanneer de listing dezelfde modelnaam noemt die in de officiële STIHL-onderhoudshandleiding voor dat exacte onderdeel is bewezen (met document- en paginareferentie). Zonder modeloverlap blijft de listing `TITLE_ONLY_NEEDS_EVIDENCE`.

## 1. Betrouwbare commerciële nulmeting

Vastgelegd op productiecommit `5392c1ac` in `output/handleidingen-5/production_before.json` (read-only, reproduceerbaar met `scripts/handleidingen5_production_measure.mjs`):

| Maat | Productie vóór |
| --- | ---: |
| ACTIVE-aanbiedingen totaal | **19.130** |
| — Amazon | 3.600 |
| — eBay | 15.530 |
| Unieke koopbare onderdelen (NL of DE) | **8.448** |
| — NL | 7.733 |
| — DE | 4.755 |
| — beide | 4.040 |
| — NL-only | 3.693 |
| — DE-only | 715 |
| Bewezen onderhoudsonderdelen | **80** |
| — NL ACTIVE | 73 |
| — DE ACTIVE | 68 |
| — beide | 68 |
| — NL-only | 5 |
| — DE-only | 0 |
| — geen kooproute | 7 |

Gedefinieerd:
- **ACTIVE-aanbieding**: één marketplace-listing in de productie-buyablesnapshot (`active_offers_total/amazon/ebay`).
- **Uniek koopbaar onderdeel**: canoniek STIHL-onderdeelnummer met minimaal één productieleveringsmarkt (NL en/of DE).
- **Bewezen onderhoudsonderdeel**: uniek onderdeelnummer in `data/maintenance_commerce.json`.
- **Gerenderde koopknop**: anchor met `rel="sponsored nofollow noopener"` binnen de productsectie `data-maintenance-parts-section="true"`.
- **Uniek direct gerenderd onderdeel**: unieke `data-maintenance-part`-rij met `data-direct-offer="true"` in de productsectie.

### Verklaring HANDLEIDINGEN-3 versus HANDLEIDINGEN-4

De koopknopaantallen zijn niet direct vergelijkbaar door verschillende scope en bron:

| Meting | Scope | NL-knoppen | DE-knoppen |
| --- | --- | ---: | ---: |
| HANDLEIDINGEN-3 | Live productie, eerste 45 modellen | 267 | 179 |
| HANDLEIDINGEN-4 | Lokale render met checked-in conservatieve snapshot; 130 NL-modellen en 76 DE-modellen onder de toen geldende DE-publicatiegate | 301 | 159 |
| Huidige productie (`5392c1ac`) | Live productie, alle 130 NL- en 130 DE-onderhoudssecties | **648** | **523** |

HANDLEIDINGEN-3 telde alleen de eerste 45 modellen live. HANDLEIDINGEN-4 renderde lokaal met de conservatieve snapshot (57 koopbare onderdelen) en maar 76 DE-pagina's. De huidige productie rendert inmiddels alle 130 NL- en 130 DE-secties met live aanbiedingen; daarom is 523 DE-knoppen geen regressie ten opzichte van 159, maar een grotere scope en actuelere aanbiedingsbron. De volledige uitleg en definities staan in `output/handleidingen-5/research.json` (`count_reconciliation`).

## 2. Onderzoek alle 80 bewezen onderhoudsonderdelen

Vastgelegd in `output/handleidingen-5/research.json` en `output/handleidingen-5/research_all_80_parts.md` (script `scripts/handleidingen5_research.mjs`, geen netwerk):

- **80/80** onderdelen met exact onderdeelnummer, bewezen modelcompatibiliteit (363 model-onderdeelrelaties met handleidingdocument en pagina), bestaande productiemarkten, bestaande eBay-archiefaanbiedingen, bestaande Amazon-registerrecords en bestaande NEEDS_EVIDENCE-records.
- Bestaand Amazon-bewijs: **113 records over 59 onderdelen** (49 `amazon.nl ACTIVE`, 51 `amazon.de ACTIVE`, 1 `VERIFIED`, 3 `RESEARCH_REQUIRED`, 3 `SUSPENDED`, 6 `INCORRECT_MATCH_CONFIRMED`). Alle niet-ACTIVE records zijn behouden; geen daarvan is gedwongen geactiveerd.
- Bestaand eBay-archief: **227 ACTIVE-rijen over 57 onderdelen** (inclusief de 9 nieuwe rijen).
- Bestaande NEEDS_EVIDENCE-ledger: **25 records over 16 onderhoudsonderdelen** (13 `EBAY_DE` met ontbrekende productidentiteit, 12 `EBAY_NL` met ontbrekende listing-MPN/modelcorroboratie). Ongewijzigd behouden.
- Gerichte live controle: **12 onderdelen** met een ontbrekende kooproute (7 zero-buy + 5 NL-only), 32 Browse-API-calls (23 in ronde 1, 9 in ronde 2), ruim boven de reserve van 400 (resterend quotum ~2.910), 0× HTTP 429.
- De 12 onderdelen zijn in prioriteitsvolgorde aangepakt: eerst zero-buy (`00004007026`, `00004007027`, `00004007028`, `00004007029`, `00004007030`, `36100020039`, `48127106062`), daarna NL-only (`11421404401`, `30030006817`, `30050083403`, `41471404400`, `42381404401`).

## 3. Toegevoegde aanbiedingen en kooproutes

Alleen add-only import via `MeasuredOfferImporter` (geen bestaande ACTIVE-rij gewijzigd of verwijderd):

| Onderdeel | Model(len) | Vóór | Na import | Toegevoegde ACTIVE eBay-aanbiedingen |
| --- | --- | --- | --- | --- |
| `00004007027` | FS 91 | geen | **DE** | 1× `EBAY_DE` (`v1\|820516061185\|0`) — officiële 10-pack |
| `00004007029` | MS 271, MS 291 | geen | **DE** | 1× `EBAY_DE` (`v1\|376564973347\|0`) — officiële 10-pack; duplicaat van zelfde verkoper overgeslagen |
| `30050083403` | HT 103/105/133/135 | NL | **NL+DE** | 2× `EBAY_DE` (`v1\|375691711077\|0`, `v1\|206765763902\|0`); tweede levert ook NL |
| `41471404400` | FS 240, FS 460 C-EM | NL | **NL+DE** | 1× `EBAY_DE` (`v1\|117499941288\|0`) |
| `11421404401` | MS 462 C-M | NL | **NL+DE** | 2× `EBAY_DE` (`v1\|165575604277\|0`, `v1\|375691743857\|0`) |
| `42381404401` | TS 420 | NL | **NL+DE** | 2× `EBAY_DE` (`v1\|257484825340\|0`, `v1\|168256222975\|0`) — via officiële handleiding TS 420 |

Totalen na lokale import (productie na deploy nog te meten):
- Nieuwe ACTIVE-aanbiedingen: **9** (Amazon 0, eBay 9; 9 met DE-levering, waarvan 1 ook NL-levering).
- Nieuwe unieke koopbare onderhoudsonderdelen: **2** (`00004007027`, `00004007029`).
- Nieuwe DE-kooproutes: **6** (`00004007027`, `00004007029`, `30050083403`, `41471404400`, `11421404401`, `42381404401`).
- Nieuwe NL-kooproutes: **0** (de 4 bestaande NL-onderdelen behielden hun NL-route; één nieuwe DE-aanbieding levert ook NL).
- Bewezen onderhoudsonderdelen met ACTIVE-aanbieding: NL 73 → **73**, DE 68 → **74**, beide 68 → **72**, unie 73 → **75**.
- Resterende NL-only: 1 (`30030006817`); resterende DE-only: 2 (`00004007027`, `00004007029`); resterende zero-buy: 5 (`00004007026`, `00004007028`, `00004007030`, `36100020039`, `48127106062`).
- Gerenderde koopknoppen en modellen met knop na deploy worden in §6 gemeten.

## 4. NEEDS_EVIDENCE en afgewezen kandidaten

- **Overblijvende NEEDS_EVIDENCE voor ontbrekende routes:** 5 live review-kandidaten voor `30030006817` (geen geldige DE-listing met productbewijs; één NL-aanbieding met alleen leveringsbewijs en aftermarket-MPN is niet geïmporteerd omdat deze geen DE-route oplevert) en de 5 zero-buy-onderdelen hebben geen enkele kandidaat die de Two-Gate haalt (`00004007026`: 20 afgewezen, `00004007028`: 7, `00004007030`: 5, `36100020039`: 10, `48127106062`: geen listing gevonden).
- `42381404401`: de eerder afgewezen `amazon.de`-match `B0BYDLNQXW` blijft `INCORRECT_MATCH_CONFIRMED`; de bestaande `amazon.nl`-aanbieding `B01K57TYPO` blijft ACTIVE. De twee nieuwe `EBAY_DE`-titels zijn gecorroborreerd via de officiële TS 420-handleiding (`STIHL-DVS_STIHL-ZBA-ZBA-0458-370-7621-I_ZBA_02_01`, pagina 33).
- **Overige live review-kandidaten** in de 12 gerichte checkpoints: 32 in totaal over 6 onderdelen; deze blijven in de checkpoints als NEEDS_EVIDENCE en zijn niet geïmporteerd. Geen daarvan is stilzwijgend goedgekeurd.
- **Bestaande ledger:** 25 NEEDS_EVIDENCE-records over 16 onderhoudsonderdelen en 13 niet-ACTIVE Amazon-registerrecords blijven behouden. Bewezen onjuiste Amazon-matches blijven `INCORRECT_MATCH_CONFIRMED`.

## 5. Mobiele kooproute (Clarity-bevindingen)

De Clarity-1-fixes voor de Duitse HS 45-opname zitten al in de basiscommit `5392c1ac` (mobiele Baugruppe-labels en de `Nur direkt bestellbar`-filterknop op `/de/.../ersatzteile/`). Met de cloudbrowser zijn op productie `5392c1ac` beoordeeld (screenshots in `output/handleidingen-5/mobile/`, 360px en 390px):

- **DE HS 45 modelpagina** (`/de/heggenscharen/hs-45/`): 4 onderhoudsonderdelen, 5 directe DE-koopknoppen (uitsluitend eBay.de/Amazon.de), 44px hoog, officiële handleidingsbronlinks met paginaverwijzing, geen horizontale overflow, geen Nederlandse labels in de sectie.
- **NL HS 45 modelpagina** (`/heggenscharen/hs-45/`): 4 onderdelen, 7 directe NL-koopknoppen (uitsluitend Amazon.nl/eBay.nl), 44px, officiële bronlinks, geen overflow.
- **Uitklapbare extra onderdelen** (MS 271 NL en DE, 360/390): gesloten `<details>` opent met 2 extra bewezen bougieonderdelen; alle knoppen 44px, geen overflow, extra onderdelen zonder aanbieding blijven OEM-link.
- **DE HS 45 onderdelenpagina** (`/de/heggenscharen/hs-45/ersatzteile/`): filterbalk zonder overflow, 11 echte Baugruppe-namen in de dropdown (geen generieke "Baugruppe"), bediening 44/48px; `Nur direkt bestellbar` wisselt van 256 naar 182 onderdelen en toont daarna de resetknop; statusregel en tellingen kloppen.
- **NL HS 45 onderdelenpagina**: geen horizontale overflow; marktplaatslabels komen overeen met de bijbehorende URL-hosts.

Geen nieuwe reproduceerbare fout in de onderhoudssectie gevonden; daarom is geen extra frontendwijziging nodig. De screenshots zijn daadwerkelijk bekeken (niet alleen DOM-metingen). Enige meetcorrectie in de controlescript: verborgen filterknoppen (hoogte 0) tellen niet als touchdoel en element-screenshots van lange pagina's zijn opnieuw genomen met vaste scrollpositie.

## 6. Productieverificatie na deploy

Na merge en Render-deploy wordt `scripts/handleidingen5_production_measure.mjs --out output/handleidingen-5/production_after.json` uitgevoerd. Verwachte productieaantallen: **19.139 ACTIVE** (Amazon 3.600, eBay 15.539), **8.450 unieke koopbare onderdelen**, onderhoudsonderdelen NL 73 / DE 74 / beide 72 / unie 75. De werkelijke nameting, behoud van bestaande ACTIVE-aanbiedingen en de gerenderde knoppen op productie worden hieronder na deploy vastgelegd (docs-PR).

## 7. Technische wijzigingen en reproduceerbaarheid

Gewijzigd:
- `src/affiliate/OfferEvidenceMatcher.js`: officiële packgrootte-parser en packbewuste bundelcontrole; officiële-handleidingcompatibiliteit voor titel-only listings met exact onderdeelnummer.
- `src/affiliate/EbayHighVolumeEngine.js`: catalogusnaam en officiële handleidingsmodellen doorgeven aan de identity-classificatie; packbewuste bundelcontrole.
- `src/affiliate/EbayBrowseApiClient.js` en `src/affiliate/EbayPlannedSearch.js`: catalogusnaam respectievelijk officiële handleidingsvelden doorgeven; vroege packbewuste bundelcontrole.
- `data/affiliate/ebay_offers.json`: +9 add-only ACTIVE-rijen (13.059 → 13.068), 0 bestaande rijen gewijzigd/verwijderd.
- `data/affiliate/ebay_evidence_registry.json`: 17 nieuwe bewijsrecords (3.491 → 3.508), 0 bestaande records gewijzigd/verwijderd.
- `tests/handleidingen5_maintenance_commerce.test.js`: 3 tests (pack-parsing, packbewuste bundelcontrole, officiële handleidingscorroboratie); geregistreerd in `tests/run_current_production_tests.js`.

Nieuw (scripts):
- `scripts/handleidingen5_maintenance_acquisition.mjs`: gerichte live eBay-verwerving met resume, quota/reserve-bewaking en filtering op daadwerkelijk geleverde ontbrekende markt.
- `scripts/handleidingen5_import_ebay.mjs`: productie-first add-only import met receipt.
- `scripts/handleidingen5_production_measure.mjs`: reproduceerbare voor-/nameting.
- `scripts/handleidingen5_research.mjs`: inventarisatie van alle 80 onderdelen uit bestaande data en receipts.
- `scripts/handleidingen5_mobile_check.mjs`: lokale Playwright-mobielcontrole (in deze sandbox zonder systeembibliotheken; visuele controle via cloudbrowser).

Bewijs onder `output/handleidingen-5/`: `targets.json`, live checkpoints, run stores, `ebay_import_receipt.json`, `ebay-round2/ebay_import_receipt.json`, `production_before.json`, `research.json`, `research_all_80_parts.md`, `mobile/*.png` en `mobile/mobile_check_before.json`.

Checks voor release:
- `node --test tests/handleidingen5_maintenance_commerce.test.js tests/handleidingen3_maintenance_commerce.test.js tests/official_stihl_manuals.test.js tests/wave8g_product_identity.test.js tests/phase80_affiliate_activation.test.js tests/phase80_1_activation_pipeline.test.js tests/phase80_2_evidence_recovery.test.js tests/phase107c_public_coverage.test.js`: 82/82 groen (let op: `phase80_affiliate_activation` vereist `env -u EBAY_MARKETPLACE_ID` in deze sandbox omdat de sandboxomgeving `EBAY_MARKETPLACE_ID=EBAY_NL` zet; met de variabele unset 12/12 groen; de fout is een omgevingsvariabele, geen codewijziging).
- `npm run test:gate`: 7/7 groen.
- `node --check` op alle gewijzigde/nieuwe scripts en modules: groen.
- `git diff --check`: schoon.
- Behoud archief: 13.059/13.059 bestaande composietrijen aanwezig en ongewijzigd; 9 nieuwe ACTIVE-rijen; evidence registry 3.491/3.491 bestaande records ongewijzigd, 17 nieuw.

Geen Codex-review en geen herarchitectuur. Agent 1 blijft eigenaar van Amazon-matching en Amazon-activatie; in deze fase zijn geen Amazon-ASIN's geactiveerd.
