# Wave 9B — Search Visibility & Revenue Intelligence: Eindrapport

Datum: 14 december 2026 (UTC)  
Vertrekpunt: Wave 9A live (`4f97c3e`, PR #368)

---

## 1. Gerichte SEO-optimalisatie per prioriteitsmodel & zoekwoordkannibalisatie

### Oorzaken vastgesteld vóór optimalisatie
- **SERP-snippets misten bevestigde fabrieksgegevens**:
  - In NL las [`ModelSeoProfile.js`](src/seo/ModelSeoProfile.js) uitsluitend `public_evidence_facts.json` (474 feiten) in plaats van [`TechnicalFieldResolver.js`](src/TechnicalFieldResolver.js) inclusief `VERIFIED_TECH_SPECS_REGISTRY`. Daardoor toonden o.a. `024`, `FS 310`, `HSA 45` en `SHE 71` hun bevestigde cilinderinhoud/vermogen wél op de pagina maar **niet** in hun `<meta name="description">`.
  - In DE nam [`buildGermanModelMeta`](src/components/de/GermanPages.js) nog geen enkel gedocumenteerd technisch gegeven op en eindigde elke modelbeschrijving op het algemene `"Technische Werte nur mit Quelle."` zonder concrete zoekwaarden voor queries zoals `stihl 044 technische daten`, `066`, `ms 341`, `024`, `ms 230` en `ms 260`.
- **Zoekwoordkannibalisatie**:
  - Duitse homepage `/de/` (`STIHL Seriennummer entschlüsseln und Ersatzteile finden`) had dezelfde hoofdkopfocus als `/de/seriennummer/` (`STIHL Seriennummer entschlüsseln`).
  - `ms-200` (`MS 200 / 020 T`) en `ms-200-t` (`MS 200 T`), `ms-341` (binnen serie `1135` naast `ms-361`) en `she-71` (naast blazer `bge-71`) hadden geen expliciete rolafbakening en directe kruisverwijzing in titel, intro/lead en uitvoeringsbanner.

### Uitgevoerde verbeteringen
1. **Nederlandse prioriteitsmodellen (`MS 261`, `MS 200 T`, `MS 201 TC-M`, `FS 310`, `029`, `HSA 45`, `024`, `044`, `066`, `MS 341`, `MS 230`, `MS 260`)**:
   - `ModelSeoProfile.readConfirmedSpecs()` leest nu de volledig opgeloste, enkelvoudige specificaties via `resolveTechnicalFields()` (met behoud van onderdrukking bij `OFFICIAL_CONFLICTED` zoals `MS 260` revisie-ambiguïteit tussen 48,7 cc en 50,2 cc).
   - `024` (`42 cc`), `FS 310` (`36.3 cc`), `044` (`70.7 cc`), `MS 341` (`59 cc`) e.a. tonen nu direct gedocumenteerde fabrieksdata in metabeschrijving, intro en FAQ; grammatica `"1 secties"` gecorrigeerd naar `"1 sectie"`.
2. **Duitse prioriteitsmodellen (`044`, `066`, `MS 341`, `024`, `MS 230`, `MS 260`) & `/de/seriennummer/`**:
   - `buildGermanModelMeta()` accepteert nu `resolvedFields` en plaatst gedocumenteerde waarden (`cm³`, `kW`, `PS`, `kg`, `Zündkerze`) vooraan in de Duitse `<meta name="description">` zonder beloftes bij ontbrekende data; grammatica `"1 Baugruppen"` gecorrigeerd naar `"1 Baugruppe"`.
   - `/de/` (`src/i18n/messages/de-DE.js`) gericht op catalogus, onderdelen en technische data (`STIHL Ersatzteile, Technische Daten & Modelle im Überblick`); `/de/seriennummer/` exclusief toegespitst op `"STIHL Seriennummer prüfen: Baujahr, Werkcode & Modell"` met behoud van bewijsgrens (`Baujahr nur mit Primärquelle`).
3. **Modelonderscheid zonder samenvoeging (`MS 200`, `MS 200 T`, `MS 341`, `SHE 71`)**:
   - NL & DE modelpagina's en metadata tonen expliciet uitvoeringsonderscheid (`Achterhandgreep`/`Heckgriff` vs `Top-Handle` voor `MS 200`/`MS 200 T`; `59 cc / 59 cm³` voor `MS 341` los van `MS 361`; `Bladzuiger 230V`/`Elektro-Saughäcksler (1,1 kW)` voor `SHE 71` los van `BGE 71`) met wederzijdse links, zonder verschillende modellen kunstmatig gelijk te maken.

---

## 2. Centrale Storingszoeker (NL + DE)

- **Nieuwe gedeelde template [`src/components/RepairFinderTemplate.js`](src/components/RepairFinderTemplate.js)** en routes:
  - Nederlands: **`/storingen/`** (`?model=<slug>&symptoom=<id>`)
  - Duits: **`/de/stoerungen/`** (`?modell=<slug>&symptom=<id>`)
- **Hergebruik zonder tweede engine**: gebruikt rechtstreeks `resolveTechnicalFields`, `buildRepairToPartsLinks`, `buildRepairSymptomDiagnostics`, `renderRepairSymptomSectionHtml` en de landspecifieke marktgates (`NL` / `DE`). Geen onbewezen diagnoses of merk-/modelcompatibiliteit; accugereedschap (zoals `HSA 45`) krijgt geen carburateur- of bougie-advies.
- **SEO & Indexatie**: canonieke `/storingen/` en `/de/stoerungen/` zijn `index, follow` met wederzijdse `hreflang`-tags en opgenomen in `sitemap-nl.xml` en `de/sitemap.xml`; gefilterde parametercombinaties (`?model=...`) blijven `noindex, follow`.
- **Vindbaarheid uitgebreid** vanuit:
  - NL homepage (`index.html`: `#tab-intent-repairs` → `/storingen/`) en DE homepage (`/de/` hero + globale navigatie in [`GermanLayout.js`](src/components/de/GermanLayout.js)).
  - Onderdelen- & modelzoekpagina's ([`PartsDiscoveryPageTemplate.js`](src/components/PartsDiscoveryPageTemplate.js), waar tevens het verouderde label `18.373` is gecorrigeerd naar `18.480`, en `/de/modelle/`).
  - NL & DE modelpagina's (directe contextuele navigatielink naar `/storingen/?model=<slug>` resp. `/de/stoerungen/?modell=<slug>`).
  - NL & DE Machinepaspoorten (`/stihl-paspoort/` en `/de/maschinenpass/`).

---

## 3. Financiële correctheid omzetregistratie & beveiligde CSV-import

### Herstelpunten in [`src/analytics/PartnerRevenueLedger.js`](src/analytics/PartnerRevenueLedger.js) & [`AmazonAssociatesReport.js`](src/analytics/AmazonAssociatesReport.js)
1. **Stabiele transactie-identiteit (`entity_key`) & bijwerken bij statuswijziging**:
   - eBay EPN met `transaction_id` gebruikt `ebay|tx|<marketplace>|<transaction_id>` (niet langer een hash van de volledige CSV-regel); mutaties (`PENDING` → `CONFIRMED` → `PAID` of `CANCELLED`/`REVERSED`) werken de bestaande boeking deterministisch bij zonder dubbeltelling.
   - Zonder `transaction_id` of bij periode-aggregaten voorkomt `datesOverlap`-controle dat overlappende rapportagevensters voor dezelfde `(provider, marketplace, tracking/asin/campaign)` dubbel worden opgeteld (`rows_superseded_overlap`).
2. **Amazon besteld vs. verzonden (`ORDERED_UNSHIPPED`)**:
   - Het foutieve `(shipped || ordered) - returned` is vervangen door `Math.max(0, shipped - returned)`. Bestelde maar nog niet verzonden artikelen (`ordered > 0, shipped === 0`) krijgen status `ORDERED_UNSHIPPED` (`confirmed_items = 0`) en tellen **nooit** als bevestigde verkoop.
3. **Retouren, annuleringen en negatieve correcties**:
   - Retouren (`Retouren`/`Returned`) en geannuleerde transacties (`REVERSED`/`CANCELLED`) verminderen `confirmed_items` of worden als `returned_items` geregistreerd; negatieve commissiecorrecties (clawbacks) blijven negatief behouden in `negative_adjustments_eur` en worden netto verrekend in `confirmed_commission_eur`.
4. **Valuta- en wisselkoersveiligheid**:
   - Ondersteunt expliciete `Currency`/`Valuta`-kolom of opgave (`EUR`, `USD`, `GBP`). Niet-EUR bedragen zonder opgegeven wisselkoers (`fxRatesToEur`) worden nooit stilletjes als `€` opgeteld, maar tonen `currency_status: NON_EUR_FX_RATE_REQUIRED` / `MIXED_CURRENCIES_FX_REQUIRED` en `confirmed_commission_eur: null`.
5. **Exacte rapportagedekking**: `coverage_by_provider_marketplace` rapporteert begindatum, einddatum, aantal boekingen, valuta's en lifecycle-verdeling per provider + marketplace.
6. **Persistente opslag op Render & vertrouwelijkheid**:
   - [`getCommissionLedgerPath`](src/affiliate/AffiliateStoragePaths.js) gebruikt op Render `/var/data/analytics/commission_ledger.json`.
   - [`AnalyticsTracker.js`](src/components/AnalyticsTracker.js) verwijdert `imports` (bestandsnamen/hashes) uit het publieke `/api/database-monitor/analytics-summary.json` en toont uitsluitend geaggregeerde aantallen en `Onbekend` zolang geen commissierapportage is geïmporteerd.

### Beveiligde Admin CSV-importinterface ([`AdminRevenueImportTemplate.js`](src/components/AdminRevenueImportTemplate.js) & [`server.js`](server.js))
- Routes `/admin/revenue-import/`, `/api/admin/revenue-import/status`, `/api/admin/revenue-import/preview` en `/api/admin/revenue-import/commit` zijn strikt fail-closed afgeschermd met `INTERNAL_DASHBOARD_KEY` / `ADMIN_AUDIT_KEY` (`503` indien niet ingesteld, `401` bij ongeldige/ontbrekende sleutel, `timingSafeEqual`, `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`).
- **Verplichte Preview vóór verwerking**: `POST /api/admin/revenue-import/preview` draait via `previewPartnerCommissionCsv()` zonder schijfmutatie en toont aantallen nieuw, bijgewerkt, dubbel overgeslagen, overlap vervangen, lifecycle-verdeling, valutawaarschuwingen en voorbeeldrules voordat `Commit` wordt vrijgegeven.

---

## 4. Cloudkennisbank permanent toegankelijk

- [`src/knowledge/KnowledgeBankPath.js`](src/knowledge/KnowledgeBankPath.js) herkent naast de workstationlocatie (`C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank`) en WSL-mount automatisch Linux cloud/cache-locaties (`$RUNNER_TEMP/stihl-knowledge-bank`, `$HOME/.agents/stihl-knowledge-bank`, `/var/data/stihl-knowledge-bank`) wanneer `STIHL_KNOWLEDGE_BANK_PATH` niet handmatig is gezet, en vermeldt bij afwezigheid van een mount zowel de workstationlocatie als het privécloudarchief `gel2701/stihl-knowledge-bank-derived`.
- [`AGENTS.md`](AGENTS.md) legt de permanente werkinstructie vast voor Windows- en Linux/CI-agents (`gel2701/stihl-knowledge-bank-derived`, `secrets.KNOWLEDGE_BANK_DEPLOY_KEY`, `node scripts/stihl_knowledge_bank.mjs verify --root "$STIHL_KNOWLEDGE_BANK_PATH"`, zonder publicatie van ruwe archieven, PII of geheimen).
- Verificatie op GitHub Actions: workflow `.github/workflows/wave8j-cloud-knowledge-activation.yml` liep succesvol op de drie meest recente runs (`49106833614`, `49055797457`, `49042525212`). In deze devbox-sandbox blijft directe GitHub-API-toegang tot `gel2701/stihl-knowledge-bank-derived` afgeschermd (`Resource not accessible by integration`) en lokaal `ACCESS_UNAVAILABLE (WINDOWS_PATH_NOT_MOUNTED)` — conform verwachting zonder `KNOWLEDGE_BANK_DEPLOY_KEY`.

---

## 5. Nederlandse & Duitse gelijkwaardigheid en performance

### Reproduceerbare lokale mobiele browsertabel (Chrome 390×844, lokaal — geen RUM-gebruikersmeting)
| Route | FCP | LCP | CLS | INP-probe | JS-aanvragen / bytes | Horizontale overflow |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| `/` (NL home) | 820 ms | 996 ms | 0 | 0,8 ms | 4 / 27,4 KB | Nee |
| `/kettingzagen/ms-261/` | 784 ms | 784 ms | 0 | 2,1 ms | 2 / 15,2 KB | Nee |
| `/de/kettingzagen/044/` | 604 ms | 632 ms | 0 | 2,3 ms | 2 / 15,2 KB | Nee |
| `/de/seriennummer/` | 232 ms | 232 ms | 0 | 2,8 ms | 2 / 15,2 KB | Nee |
| `/storingen/?model=ms-261` | 1.884 ms | 2.000 ms | 0 | 1,7 ms | 2 / 15,2 KB | Nee |
| `/de/stoerungen/?modell=044` | 1.092 ms | 1.100 ms | 0 | 11,0 ms | 2 / 15,2 KB | Nee |

- **Vastgestelde bottleneck & herstel**: De eerste koude render van `/de/maschinenpass/` deed voorheen duizenden dubbele `getPartAffiliateOffers(..., { market: 'DE' })`-aanroepen binnen `buildServiceKitMapForModels` (~18 s lokaal). Door per-onderdeel memoïsatie en caching in `IntentPageTemplate.js` daalt herhaalde server-rendering naar sub-seconde niveau (en voorkomt Playwright 30s-time-outs in `de_international_parity.spec.js`).
- Alle gecontroleerde pagina's hadden `CLS = 0`, `has_tailwind_cdn = false`, `overflow_x = false`, `imgs_without_alt = 0` en werkende koop- en navigatieknoppen. Dit zijn **lokale browsertests**; voor echte bezoekersdata (RUM / CrUX / GSC-klikken) is voldoende productiebezoek over de weken na livegang vereist.

---

## 6. Autonome commerciële eBay-engine

- Inspectie van `dual-market-expansion.yml` op GitHub Actions (peildatum 14 dec 2026 ~02:01 UTC):
  - Laatste uitgevoerde run: `49167456373` (`workflow_dispatch`, `2026-12-13T21:39:56Z`) — **geslaagd (`success`)**.
  - Reguliere geplande dagrun (`--event=schedule`, cron `30 8 * * *` UTC): nog **geen** geplande run geregistreerd (`[]`) na afronding van Wave 9A; de reguliere dagelijkse workflow blijft ongemoeid om zelfstandig op schema te draaien.

---

## 7. Verificatie & Release

- Lokaal gerund en geslaagd:
  - `node tests/wave9b_visibility_revenue.test.js`
  - `node tests/wave9a_growth_conversion_revenue.test.js`
  - `npm run test:gate`
  - `node tests/phase104b_gsc_activation.test.js`
  - `node tests/de18_german_conversion.test.js`
  - `node tests/de6_international_seo.test.js`
  - `node tests/de_international_parity.test.js`
  - `node tests/wave8i_shared_knowledge.test.js` & `node tests/wave8j_knowledge_bank.test.js`
  - Playwright specs: `wave9b_repair_seo.spec.js`, `wave9a_growth_conversion.spec.js`, `de_international_parity.spec.js`
- Doorgevoerd op featurebranch, geverifieerd via GitHub Actions CI (`node-contract-tests`, `trust-audit`, `browser-e2e`), gemerged zonder Codex Review en gecontroleerd op live `https://www.stihldecoder.nl/`.
