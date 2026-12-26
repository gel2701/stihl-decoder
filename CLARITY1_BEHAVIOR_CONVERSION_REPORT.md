# STIHLDecoder — Fase CLARITY-1: Bezoekersgedrag & Conversierapport

**Clarity-project:** `zc7idfdot7`  
**Geanalyseerde opname:** `https://clarity.microsoft.com/shared/recording/239361ce-0eef-4548-b70e-7838f289e570` (Duitse mobiele bezoeker, 35m 01s, 46 klikken, 17 pagina's)  
**Productiedomein:** `https://www.stihldecoder.nl`

---

## 1. Geanalyseerde Clarity-gebeurtenissen
- **13:39–16:41:** Dead clicks op `Antriebsquelle (offiziell)`, `Offizielle STIHL-Quelle`, `Crankcase, Crankshaft` en `Quelle (Dokument)` op de Duitse HS 45-modelpagina.
- **16:46–20:20:** Herhaalde zoekopdrachten op `/de/seriennummer/`, gevolgd door een kort bezoek aan een onderdeelpagina.
- **20:23–25:22:** Zoekopdracht `HS 45`, herhaald openen van `/de/heggenscharen/hs-45/ersatzteile/` en veel interactie rond `Baugruppe`.
- **25:22–34:47:** Langdurig bezoek aan `/de/heggenscharen/hs-45/ersatzteile/` zonder uitgaande Amazon/eBay-klik.

---

## 2. Bevestigde problemen met bewijs (vs. vermoedelijke oorzaken)

| Waargenomen gedrag | Technisch bevestigde fout (codebewijs) |
|---|---|
| Herhaald blind klikken op `Baugruppe` op `/de/heggenscharen/hs-45/ersatzteile/` | `src/components/de/GermanPages.js` (`renderGermanModelPartsPage`) las `section.name` en `section.key` in plaats van `section.section_name` en `section.section_key` (zoals `PartCatalogResolver.getSectionsForModel` ze teruggeeft). Alle 11 accordions renden daardoor letterlijk met `<h2>Baugruppe</h2>` zonder groepsnaam, zonder zoek-/filterbalk, zonder reset en zonder markering van direct bestelbare onderdelen. |
| Dead clicks op `Crankcase, Crankshaft` op HS 45-modelpagina | De 6 `modelSections`-kaarten op `renderGermanModelPage` linkten allemaal naar hetzelfde kale `partsPath` zonder `?baugruppe=` of `#baugruppe-`-anker. |
| Dead clicks op `Offizielle STIHL-Quelle` en `Quelle (Dokument)` | `renderSpecCards` en het bewijsblok (`Quelle (Dokument)`) renden statische tekst in kaartjes zonder link naar `#officiele-stihl-handleidingen`, terwijl voor HS 45 wel officiële STIHL-PDF's beschikbaar zijn. |
| 5 herhaalde pogingen op `/de/seriennummer/` | Het invoerveld gebruikte `inputmode="numeric"` (cijfertoetsenbord op mobiel), foutmeldingen boden geen directe vervolgactie naar Modellsuche (`/de/modelle/?q=...`) of Teilesuche (`/de/ersatzteile/?q=...`), en herkende onderdeelnummers (`PART_NUMBER`) toonden geen directe koopopties. |
| Vervuilde Clarity-sessies vanaf preview-/testdomeinen | `SiteAnalytics.js` laadde `clarity.ms/tag/zc7idfdot7` op elk domein zodra `stihl_cookie_consent === 'granted'` was, inclusief `*.freebuff.site`, preview, dev, test en staging. (Opgelost in PR #537, commit `dc9806f`). |
| Ontbrekend `model` en `section_context` bij DE-onderdeelklikken | `renderGermanOfferBlock` (`src/components/de/GermanLayout.js`) gaf `modelContext` en `sectionContext` niet door aan `renderMultiMarketplaceButtonsHtml`, en `SiteAnalytics.js` stuurde nog geen gestructureerde Clarity-tags (`market`, `model`, `part_number`, `provider`, `marketplace`, `placement`). |

---

## 3. Opgeloste fouten & verbeteringen

### A. Mobiele Baugruppe- & onderdelenfilters (`GermanPages.js`)
- `section.section_name || section.name` en `section.section_key || section.key` hersteld; generieke labels (`Unresolved Diagram Section`, `Model Parts Breakdown`) vertaald naar leesbaar Duits (`Allgemeine Ersatzteile`, `Modell-Teileübersicht`).
- Directe, **nul-reload** filterbalk (`#de-parts-filter-bar`) toegevoegd voor alle Duitse modelonderdelenpagina's (mobiele touch-targets `min-h-[44px]`, responsive zonder overflow op 360/375/390px):
  - Zoekveld (`data-de-parts-search`) op onderdeelnummer, benaming, positie en Baugruppe.
  - `Baugruppe`-keuzelijst (`data-de-baugruppe-filter`) met onderdeelaantal per groep; geselecteerde Baugruppe blijft zichtbaar en opent automatisch.
  - Filterknop `✓ Nur direkt bestellbar (N)` (`data-de-buyable-only`) + badge `✓ Direkt bestellbar` vs `Suchanfrage / Details` op elke kaart.
  - Live telling (`X von Y Teilen in Z Baugruppen · N direkt bestellbar`), `Alle öffnen` / `Alle schließen`, `Filter zurücksetzen` en lege-staat-reset.
  - URL-ondersteuning `?baugruppe=...` en `#baugruppe-<idx>`.

### B. Technische bronverwijzingen zonder dead clicks (`GermanPages.js`)
- `renderSpecCards` en `Quelle (Dokument)` linken naar `#officiele-stihl-handleidingen` zodra via `getOfficialManualLinksForModel(model, 'de')` een geverifieerde `OK`-handleiding aanwezig is. Document-, pagina- en bewijsstatus blijven volledig intact.
- De 6 Baugruppe-kaarten op modelpagina's deep-linken direct naar `${partsPath}?baugruppe=...#baugruppe-<idx>`.

### C. Duitse serienummerzoeker (`/de/seriennummer/`)
- `inputmode="text"` en `enterkeyhint="search"` op mobiel, plus 1-regelige uitleg (9-cijferig = Seriennummer · 11-cijferig = Ersatzteilnummer · Modellname = Modellsuche).
- Bij `PART_NUMBER`: duidelijke melding *"Erkannt: Das ist eine STIHL-Ersatzteilnummer (keine Maschinen-Seriennummer)"*, directe koopblokken (`renderGermanOfferBlock`) en knoppen naar `/de/ersatzteil/<nr>/` en `/de/ersatzteile/?q=<nr>`.
- Bij fout/onbekende invoer: directe vervolgknoppen naar `Modell „...“ suchen →`, `In der Teilesuche öffnen →` en `Modellsuche →`, zonder onzekere resultaten te upgraden.

### D. Vergelijkingsmodellen gecontroleerd (gedeelde componenten)
Alle verbeteringen gelden generiek voor het volledige modellenbestand, inclusief de 6 gecontroleerde modellen (`hs-45`: 11 secties / 177 unieke delen; `ms-170`: 5 / 200; `ms-260`: 11 / 261; `ms-261`: 13 / 239; `fs-100`: 4 / 238; `hs-82-r`: 3 / 192).

### E. Clarity-datakwaliteit & affiliate-interacties (`SiteAnalytics.js`, `GermanLayout.js`)
- **Clarity host-guard (PR #537, `dc9806f`):** `zc7idfdot7` laadt uitsluitend op `www.stihldecoder.nl` en `stihldecoder.nl` (NL + DE), nooit op `*.freebuff.site`, preview, dev, test of staging; geen GTM-duplicatie; consent (`stihl_cookie_consent`) behouden.
- **Affiliate-attributie:** `renderGermanOfferBlock` geeft `modelContext`, `sectionContext`, `trackingMode` en `pageType` door. `handleAffiliateClick` registreert naast GA4 (`affiliate_click`) en `/api/affiliate/track` nu ook privacy-veilige Clarity-tags (`market`, `provider`, `marketplace`, `placement`, `button_type`, `page_type`, `model`, `part_number`) en event `affiliate_click` zonder PII of volledige affiliate-URL's.

---

## 4. Tests & Verificatie
- `tests/clarity1_ux_conversion.test.js`: **5/5 PASS** (geregistreerd in `tests/run_current_production_tests.js`)
- `tests/sitewide_google_analytics.test.js`: **PASS** (inclusief NL/DE productiehosts vs geblokkeerde `*.freebuff.site`/preview/staging/localhost)
- `tests/phase135_clarity_ux.test.js`: **6/6 PASS**
- `tests/de_international_parity.test.js`: **8/8 PASS**
- `npm run test:gate`: **7/7 PASS**
- Bestaande affiliate-baseline ongewijzigd (`19.130` ACTIVE, `8.448` unieke koopbare onderdelen; geen nieuwe onbewezen alternatieven geactiveerd).
