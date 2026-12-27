# Wave 10Q — Amazon Activation & Commercial Conversion Report

**Datum:** 27 december 2026 (`03:07 UTC`)  
**Live productiebaseline (bij aanvang):** `19.192` ACTIVE (`15.592` eBay / `3.600` Amazon) · `8.459` unieke koopbare onderdelen (`7.737` NL · `4.802` DE · `4.080` beide) · commit `35e3381e86330bc1363af9f216cafcadc11a067f`.

---

## 1. Prioriteit 0 — Drie `VERIFIED`-records (`verified_amazon_registry.json`)
Alle drie de `VERIFIED`-records zijn geëvalueerd met `TwoGateVerifier.verifyOffer`, `isGermanDeliveryFactFresh` en de live productiestatus:

| Onderdeel | ASIN | Marketplace | Al ACTIVE op productie? | Reden inactief & vervolgstap |
|---|---|---|---|---|
| `00003503500` | `B00SVDWDRG` | `amazon.de` | **Ja** (`B0874SJ4CK@nl`, `B0FHWFLZB8@de`) | Gecombineerde brandstofslang + filterset voor 025/MS 250, geen 1:1 los aanzuigfilter; `SHIPPING_UNKNOWN` (`2026-11-09` >30d). **Inactief houden.** |
| `36100000055` | `B013KONKZY` | `amazon.de` | **Ja** (`B004U7B83M@de`, `B07H2GSHPQ@nl`) | Identiteit aantoonbaar correct (`Oregon 90PX055E`), maar `SHIPPING_UNKNOWN` (`2026-11-11` >30d) + ontbrekende buybox. **Verse buybox-/leveringscontrole vereist.** |
| `11231201613` | `B00LAHKSDQ` | `amazon.de` | **Ja** (`B0CLF1NVZL@nl`, `B00NXZNTTI@de`) | Identiteit aantoonbaar correct (`Sägenspezi Luftfilter`), maar `SHIPPING_UNKNOWN` (`2026-11-09` >30d) zonder buybox. **Verse buybox-/leveringscontrole vereist.** |

**Netto nieuwe activaties uit P0:** `0` (zonder verzonnen/verouderd leveringsbewijs; alle 3 onderdelen hebben al `ACTIVE` NL+DE-dekking).

---

## 2. Prioriteit 1 — Route-B-herbeoordeling & Compacte Eigenaarverificatiebatch
- Alle `52` archiefkandidaten van de `14` Wave 10M-prioriteitsonderdelen zijn opnieuw beoordeeld met de **centrale** functies (`buildObservationIndex`, `recoverCandidateEvidence`, `classifyEvidenceRoute`, `TwoGateVerifier.verifyOffer`) zonder eigen merk-/productclassifier, zonder merkaannames uit titels en zonder `CONFIRMED` te verwarren met NL/DE-levering.
- Tegen de live productiesnapshot hebben **`13` van de `14` onderdelen** nog `0` kooplinks.
- Automatische live leveringsverificatie zonder Creators API is in deze runtime niet beschikbaar; daarom is één compacte, op `(ASIN, land)` gededupliceerde eigenaarverificatiebatch opgesteld in `output/wave10q/owner_verification_batch.json` en `output/wave10q/owner_verification_batch.md` (**`51` unieke product-landcombinaties**, schone `https://www.<marketplace>/dp/<ASIN>`-URL's zonder affiliatetracking, exacte ontbrekende bewijsstap per rij).

---

## 3. Prioriteit 2 — 19 `RESEARCH_REQUIRED`-records
- Alle `19` `RESEARCH_REQUIRED`-records uit `verified_amazon_registry.json` zijn ingedeeld:
  - `17` records in **Phase 73A Emergency Evidence Audit** (onbewezen productidentiteit/GTIN).
  - `1` record (`11231200606` / `B00LAHUJAS`): Zama-membraanset vs Walbro K20-WAT (`ZAMA_KIT_RELATION`).
  - `1` record (`00004007000` / `B00IKF8TH8`): Champion RCJ6 vs RCJ6Y / NGK BPMR7A vs BPMR8Y (`NGK_HEAT_RANGE_VARIANCE`).
- Geen van deze quarantainerecords is blind gepromoveerd of ongewijzigd opnieuw overgedragen aan Agent 1.

---

## 4. Amazon Global Earning & SiteStripe Exact Match Pilot
- **Pilotresultaat (`tests/wave10q_amazon_activation.test.js`):** Officieel gegenereerde SiteStripe-links met uitgeschakelde `'Lokale matches tonen'` (`https://www.amazon.nl/dp/<ASIN>?tag=srihldecoder2-21` en `amazon.de` met `srihldecode00-21`) worden door de bestaande [AmazonSiteStripeCandidate.js](file:///home/antigravity/gel2701/stihl-decoder/src/affiliate/AmazonSiteStripeCandidate.js) + [AmazonSiteStripeIntake.js](file:///home/antigravity/gel2701/stihl-decoder/src/affiliate/AmazonSiteStripeIntake.js) direct geaccepteerd als `ASIN_IDENTITY_UNVERIFIED` / `NEEDS_EVIDENCE` en verplicht door `TwoGateVerifier` geleid.
- Verzonnen URL-parameters (`?exactMatch=1`) worden strikt geweigerd (`INVALID_ASIN_URL`); alle bestaande `ACTIVE`-aanbiedingen (`3.600` Amazon) blijven ongewijzigd.

---

## 5. Autonome eBay-groei
- Huidige tijd `2026-12-27T03:07 UTC` ligt vóór het geplande dagrunvenster van `2026-12-27T08:30 UTC` (`PENDING_BEFORE_SCHEDULED_WINDOW`).
- Geen dubbele of geforceerde commerciële batch gestart; limieten (`5.000` quotum, `400` reserve, `1.400` batchmaximum) blijven ongewijzigd.
- Live wachtrijen (`COMMERCIAL_SEARCH_QUEUES.json`) bevatten `250` `NO_BUY_LINK`-kandidaten (incl. `36` SERIAL-4 P1) en `250` `NO_DE_LINK`-kandidaten (incl. `17` SERIAL-4 P2), inclusief de in `main` geactiveerde rotatie (`wave10p_commercial_growth`).
- **Eigen nieuwe activaties Wave 10Q:** `0` (in afwachting van eigenaarverificatiebatch + autonome 08:30 UTC-dagrun; `0` nieuwe parallelle groei t.o.v. `19.192` ACTIVE / `8.459` uniek).
