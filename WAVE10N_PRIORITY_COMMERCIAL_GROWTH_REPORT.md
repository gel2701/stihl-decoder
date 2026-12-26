# Wave 10N — Priority Completion & Commercial Growth Report

**Datum:** 2026-12-26  
**Branch:** `feat/wave10n-priority-commercial-growth`  
**Baseline (live gemeten):** `19.130` ACTIVE aanbiedingen, `8.448` unieke koopbare onderdelen (`7.733` NL / `4.755` DE), `66` bevestigde SERIAL-4-prioriteitsonderdelen (`48` zonder kooplink, `18` alleen NL / missen DE) + `253` overige kandidaten.

---

## 1. Begrensde prioriteitsreserve binnen bestaande routebudgetten

- **Implementatie (`src/affiliate/CommercialSearchQueues.js` + `scripts/dual_market_affiliate_expansion.mjs`):**
  - `SERIAL4_PRIORITY_RESERVE_SHARE = 0.12` (12%, binnen de gevraagde 10–15% bandbreedte).
  - [`interleaveSerial4PriorityQueue()`](src/affiliate/CommercialSearchQueues.js) reserveert tot **30** van de **250** posities per wachtrij voor bevestigde `serial4_verified_priority`-onderdelen, terwijl **88%** (`220` posities) gereserveerd blijft voor bestaande GSC-, gebruikersvraag- en onderhoudsprioriteiten.
  - **Geen verhoging van het totale API-budget:** quotumlimiet `5.000`, veiligheidsreserve `400`, batchmaximum `1.400` en de conditionele `40%`-budgetvloer (`NO_BUY_LINK_MINIMUM_SHARE = 0.40`) blijven ongewijzigd.
- **Gemeten effect in `output/dual-market/COMMERCIAL_SEARCH_QUEUES.json` (`--dry-run`, 0 API-calls):**
  - `NO_BUY_LINK` (top 250): bevat nu **`36` van de `48`** bevestigde P1-onderdelen (6 via reguliere `demand_tier` + 30 via 12%-reserve), zodat alle 48 binnen 2 reguliere dagruns onderzocht worden.
  - `NO_DE_LINK` (top 250): bevat nu **`17` van de `18`** bevestigde P2-onderdelen.

---

## 2. Optimalisatie van `NO_BUY_LINK`-zoekrendement

In [`buildNoBuyLinkQueryPlan()`](src/affiliate/CommercialSearchQueues.js) zijn (met strikte `attempted`-deduplicatie zodat geen enkele zoekopdracht herhaald wordt) toegevoegd:
- **`supersession-compact`:** 11-cijferig vervangend onderdeelnummer zonder spaties naast het geformatteerde nummer.
- **`nl-targeted-name`:** gerichte Nederlandse zoekopdracht (`STIHL <NL-naam> <XXXX XXX XXXX>`) wanneer `market === 'NL'`.
- **`alt-name`:** alternatieve onderdeelbenamingen (`meta.alt_names`) gecombineerd met het geformatteerde STIHL-nummer.
- Alle zoekopdrachten blijven begrensd en zonder herhaling van reeds geprobeerde combinaties.

---

## 3. Bescherming van historische LIVE-rapporten bij dry-runs

- In `scripts/dual_market_affiliate_expansion.mjs` schrijven `--dry-run` en non-live runs voortaan naar `output/dual-market/DUAL_MARKET_DRY_RUN_REPORT.json` (`DRY_RUN_REPORT_PATH`) in plaats van `output/dual-market/DUAL_MARKET_REPORT.json` (`REPORT_PATH`).
- Hierdoor kan een dry-run nooit een historisch `LIVE` / `COMMERCIAL`-rapport overschrijven.

---

## 4. Amazon & Autonome dagrun (27 december)

- **Amazon (Agent 1):** geen Creators API, geen gefabriceerd bewijs, geen afwijzingen uitsluitend wegens ontbrekend onafhankelijk ASIN-bewijs, en geen herhaling van geblokkeerde `HTTP 503`-aanvragen naar `amazon.de`/`amazon.nl`.
- **Autonome dagrun (26 vs 27 december):**
  - Dagrun `51965766455` (26 dec) voltooide reeds met `1.396` calls (`111` nieuwe `ACTIVE`, `12` eerste unieke koopbare onderdelen, `108` eerste DE-kooplinks); geen dubbele commerciële batch gestart (`0` live API-calls in Wave 10N).
  - De eerstvolgende autonome dagrun van **27 december (`08:30 UTC`)** pikt automatisch de nieuwe `COMMERCIAL_SEARCH_QUEUES.json` op met behoud van `5.000` quotum, `400` reserve, `1.400` batchlimiet en duurzame `PUBLISHED`-ledgerregistratie.

---

## 5. Testresultaten

- `npm run test:gate` (7/7 PASS, 3.781 records, 0 schendingen)
- `node tests/wave10n_priority_commercial_growth.test.js` (4/4 PASS)
- `node tests/wave10m_commercial_coverage_acceleration.test.js` (13/13 PASS)
- `node tests/wave10l_measured_commercial_scaling.test.js` (4/4 PASS)
- `git diff --check` (0 fouten)
