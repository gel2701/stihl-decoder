# SERIAL-4 — Commercial Activation Sprint Report

**Datum:** 2026-12-26  
**Branch:** `feat/serial-4-commercial-activation`  
**Uitgangspunt:** Verwerk `output/serial4/commercial_priority_handoff.json` via Agent 1 (Amazon) en Agent 2 (eBay) zonder dubbele commerciële batch, zonder onterechte afwijzingen, zonder nieuwe infrastructuur en met harde stopregel bij gebrek aan verifieerbaar live-/archiefbewijs.

---

## 1. Live Productie-hercontrole vóór uitvoering

Gemeten tegen live `/api/database-monitor/buyable-parts.json` (`19.130` ACTIVE aanbiedingen, `8.448` unieke koopbare onderdelen: `7.733` NL / `4.755` DE):
- **Prioriteit 1 (`VERIFIED`, geen kooplink in NL of DE):** `48` unieke onderdelen
- **Prioriteit 2 (`VERIFIED`, alleen NL, mist DE):** `18` unieke onderdelen
- **Overige kandidaatonderdelen (`NEEDS_EVIDENCE`, mist ≥ 1 markt):** `253` unieke onderdelen

---

## 2. Bewijsaanvulling `SP 452` / `SP 482` koppeling `41471602000`

- De eBay-advertentie (`ebay.com/itm/178542065863`) is verwijderd als bewijsbron in `scripts/serial3_verify_fitments_and_handoff.mjs` en `data/serial2_model_part_associations.json`.
- Vervangen door onafhankelijke STIHL-onderdelendealers:
  - `https://www.gardenhirespares.co.uk/st4147-160-2000-genuine-stihl-clutch-4147-160-2000.html` (`SP452`, `SP482`)
  - `https://dittagiannuzzoangelo.it/en/products/filtro-aria-codice-4180-141-0300-copia-2` (`SP 452`)
  - `https://www.hermanosdiaz.es/tienda/Jgo-zapatas-y-muelles-de-embrague-desbrozadora-stihl-Stihl-41471602000_8857273_gp` (`SP 452`, `SP 482`)

---

## 3. Resultaten per Agent & Harde Stopregel

### Agent 1 — Amazon
- **Nieuwe `ACTIVE`-aanbiedingen:** `0`
- **Nieuwe unieke koopbare onderdelen:** `0`
- **Eerste NL- / DE-kooplinks:** `0` NL / `0` DE
- **Werkelijk API-verbruik:** `0` calls (geen Creators API)
- **Archiefscan (`data/affiliate/`):**
  - `48` P1-onderdelen: `0` kandidaat-ASIN's aanwezig in enig archief (`verified_amazon_registry.json`, `amazon_de1_*`, `de10_*`–`de14_*`, `amazon_owner_release_*`, `needs_evidence_candidates.json`).
  - `18` P2-onderdelen: `41471904003` (`B0F4CH2K5R` `amazon.nl` ACTIVE; `B0HCBNPQ9P` `amazon.de` ACTIVE maar `de14_evidence_audit.json` = `MISSING` DE-verzendbewijs) en `41471602000` (`B0FF4LT737` `amazon.nl` ACTIVE).
- **Harde stopregel (Agent 1):** Directe HTTP-aanvragen naar `amazon.de` / `amazon.nl` vanuit deze sandbox retourneren `HTTP 503` (bot-bescherming; nooit omzeild), en archieven bevatten geen ongebruikte ASIN's met geldig Route A/B + NL/DE-verzendbewijs. Geen aanbieding gefabriceerd of geactiveerd.

### Agent 2 — eBay
- **Nieuwe `ACTIVE`-aanbiedingen (deze sprint):** `0` (vandaag al `111` nieuwe `ACTIVE` aanbiedingen en `108` eerste DE-kooplinks gepubliceerd door autonome dagrun `51965766455` om `2026-12-26T15:26:17Z`)
- **Nieuwe unieke koopbare onderdelen (deze sprint):** `0`
- **Werkelijk API-verbruik (deze sprint):** `0` live calls (autonome dagrun `51965766455` verbruikte `1.396` van `1.400` batchlimiet; quotum `5.000`, reserve `400`)
- **Harde stopregel (Agent 2):** Autonome dagrun `51965766455` is vandaag al voltooid; geen dubbele commerciële batch gestart.
- **Wachtrij-integratie (`CommercialSearchQueues.js` + `dual_market_affiliate_expansion.mjs`):**
  - `serial4_verified_priority` toegevoegd aan `commercialPartRank()` (`serial4_rank`) en gevoed vanuit `data/serial2_model_part_associations.json` (`VERIFIED`).
  - Dry-run zonder API-calls (`node scripts/dual_market_affiliate_expansion.mjs --dry-run`): `P1` in top-250 `NO_BUY_LINK` steeg van `1 → 6`, `P2` in top-250 `NO_DE_LINK` steeg van `0 → 2` (binnen Wave 10M `demand_tier`-volgorde).

---

## 4. Commerciële dekking van de 8 nieuwe modellen (live gemeten)

Gemeten tegen actuele productie (`/api/database-monitor/buyable-parts.json`, `19.130` ACTIVE):
- `FS 251`: `5` NL / `4` DE (`VERIFIED`: `5`)
- `SP 452`: `3` NL / `2` DE (`VERIFIED`: `3`)
- `SP 482`: `3` NL / `2` DE (`VERIFIED`: `3`)
- `AP 300 S`: `3` NL / `2` DE (`VERIFIED`: `6`)
- `AP 500 S`: `3` NL / `2` DE (`VERIFIED`: `5`)
- `AR 3000 L`: `4` NL / `2` DE (`VERIFIED`: `8`)
- `HOS`: `6` NL / `3` DE (`VERIFIED`: `18`)
- `USG`: `17` NL / `4` DE (`VERIFIED`: `57`)

---

## 5. Tests & Release

- Gerichte lokale checks groen: `npm run test:gate` (7/7), `tests/serial4_documentary_fitment.test.js` (4/4), `tests/serial3_verified_fitment.test.js`, `tests/wave10m_commercial_coverage_acceleration.test.js` (13/13), `git diff --check`.
- Release volgt via PR (geen Codex Review), CI, squash-merge, Render-deploy en concrete productievalidatie.
