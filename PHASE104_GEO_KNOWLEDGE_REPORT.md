# Phase 104 — GEO Content, Knowledge Authority, Commercial Growth & GSC Keyword Intelligence

**Datum:** 2 december 2026
**Branch:** `freebuff/3fdb4101e7141c5c869f7dcf` (bovenop Phase 103, PR #208)
**Scope:** daadwerkelijke implementatie in de bestaande codebase; geen nieuw onderzoeksrapport, geen architectuurwijziging, geen Codex-review.

---

## 1. Samenvatting

Phase 103 leverde de autoriteitslaag (8 autoriteitspagina's, `llms.txt`, entiteitsschema,
security-headers, feedbackkanaal). Phase 104 voegt daar de inhoudelijke laag aan toe:

1. **Answer-first kennisblok per model** — 507 modelpagina's krijgen een zelfstandig
   kennisblok dat alleen feiten toont die de bestaande bronlaag als enkelvoudig bevestigd
   aanmerkt, met "niet gedocumenteerd" voor de rest.
2. **Categorie-antwoordblok** — 6 gepubliceerde categoriepagina's krijgen een
   antwoordblok met werkelijke aantallen en de bestaande serienummeruitleg.
3. **Database Monitor** — nieuwe publieke pagina `/database-monitor/` met de werkelijke
   dekking van de database in aantallen (geen persoonsgegevens).
4. **GSC-zoekintelligentie** — een engine die de bevestigde Search Console-baseline
   classificeert naar zoekintentie, elk zoekwoord aan de bestaande canonieke pagina koppelt
   en cannibalization detecteert, plus een zoekvraagblok per model.

De affiliate-laag is niet aangeraakt: Stage A en Stage B zijn groen, de ACTIVE-set, de
Two-Gate-verifier, de kill-switches en de marketplace-caps zijn ongewijzigd. Er is geen
nieuwe aanbieding geactiveerd en geen bestaande aanbieding verwijderd.

---

## 2. Model Knowledge Blocks

**Module:** `src/components/ModelKnowledgeBlock.js`, gerenderd op elke modelpagina via
`ModelPageTemplate.js` (sectie `#kennisblok`).

Opbouw (antwoord eerst, daarna toelichting, daarna bronvermelding):

- **Direct antwoord** in één alinea: machine-identificatie, bevestigde technische
  kerngegevens, onderdelen/tekeningposities, serienummeruitleg en zichtbare bronstatus.
- **Detailrijen**: modelidentificatie, aandrijving, productieperiode, serienummerlocatie,
  technische kerngegevens, onderdelen & tekeningen, bron & verificatie.
- **Interne links**: onderdelenpagina (indien onderdelen bestaan), categoriehub,
  modelvergelijking (indien geregistreerd), methodologie, bronnenoverzicht.
- **Bronvermelding** met de bestaande statuslabels en een expliciete regel dat ontbrekende
  waarden "niet gedocumenteerd" zijn en niet als nul of schatting worden getoond.

Regels die in code zijn afgedwongen:

| Situatie | Gedrag |
|---|---|
| Veld met `single_value_eligible` | als feit getoond, met bronstatus |
| Veld met `OFFICIAL_CONFLICTED` | **niet** als feit getoond |
| Productieperiode zonder bron | `Niet gedocumenteerd in de bronlaag` |
| Geen onderdelen | "Nog geen onderdelen met tekeningposities gepubliceerd" |
| Geen prijs/review/officiële affiliatie | nooit geclaimd |

Gemeten voorbeeld (lokaal, `/kettingzagen/ms-440/`):

> De STIHL MS 440 is een kettingzaag met seriecode 1128. De bronlaag bevestigt als
> technische kerngegevens: cilinderinhoud van 70.7 cc, motorvermogen van 4 kW. Er zijn 258
> canonieke onderdelen in 5 onderdelensecties aan dit model gekoppeld. Het serienummer staat
> doorgaans ingeslagen op het carter of motorhuis, of op het typeplaatje van de machine; een
> 11-cijferig nummer is een onderdeelnummer en geen uniek machinenummer.
> De zichtbare bronstatus: 9 specificaties uit officiële STIHL-documentatie.

Geen enkel model kreeg een verzonnen productieperiode, variant, prijs of review.

---

## 3. Categorie-antwoordblok

**Module:** `CategoryPageTemplate.js` (sectie `#categorie-antwoord`).

Per categorie wordt het blok berekend uit de werkelijke data: aantal gepubliceerde modellen,
aantal modellen met een onderdelensectie en de bestaande serienummeruitleg voor die
categorie. Ontbrekende gegevens worden benoemd, niet als nul gepresenteerd. Er zijn
6 gepubliceerde categorieën; elke categoriepagina rendert het blok.

---

## 4. Database Monitor

**Module:** `src/databaseMonitor.js` + `src/components/DatabaseMonitorTemplate.js`,
route `/database-monitor/` (non-slash → 301 naar trailing slash).

Live gemeten op de lokale build:

| Signaal | Waarde |
|---|---:|
| Modellen in de database | 507 |
| Canonieke onderdeelnummers | 18.480 |
| Model-onderdeelkoppelingen | 181.394 |
| Geïndexeerde onderdeelpagina's | 843 |
| Sitemap-URL's | 1.868 |
| Geverifieerde Amazon-records | 3.226 |
| Actieve eBay-aanbiedingen | 7.894 |
| Gepubliceerde categorieën | 6 |
| Laatste gegevensupdate | 2026-12-02 |

De datum van de laatste gegevensupdate is de meest recente wijzigingsdatum van de
gecontroleerde databestanden, niet de opbouwtijd van de pagina. De pagina publiceert geen
individuele serienummers, klantgegevens of omzet-/conversiecijfers, en heeft een
`Dataset`-schema met `variableMeasured`. De URL is toegevoegd aan `sitemap.xml`
(1.867 → 1.868) en aan `llms.txt` (5.261 → 5.417 bytes).

---

## 5. Interne linkstructuur

De nieuwe blokken sluiten aan op de bestaande canonieke URL's:

```
model → onderdelen & tekeningen → compatibele modellen → technische gids
      → methodologie/bronnen → directe koopmogelijkheid (op onderdeelpagina)
```

Er zijn geen nieuwe URL's per schrijfwijze en geen doorway-pagina's gemaakt. De enige nieuwe
URL is `/database-monitor/`, die vanuit de categorieblokken, het kennisblok, de sitemap en
`llms.txt` wordt gelinkt.

---

## 6. GSC-zoekintelligentie

**Baseline (bevestigd, `data/gsc/phase104_keyword_baseline.json`):**
property `sc-domain:stihldecoder.nl`, periode 2026-11-02 t/m 2026-11-29,
4.002 vertoningen, 143 klikken, CTR 3,57%, gemiddelde positie 7,82, 318 zichtbare unieke
zoekopdrachten.

**Module:** `src/seo/KeywordIntelligence.js` + `src/components/ModelSearchIntentBlock.js`
+ `scripts/phase104_keyword_digest.mjs` → `reports/phase104_keyword_digest.json`.

Wat de engine doet:

- **Normaliseren**: `STIHL MS-440`, `stihl  ms    440` en `stihl ms440` vallen samen op
  dezelfde zoeksleutel; het merk wordt als signaal gestript.
- **Zoekintentie**: `MODEL_IDENTIFICATION`, `SERIAL_NUMBER`, `PRODUCTION_YEAR`,
  `TECHNICAL_SPECIFICATIONS`, `PART_NUMBER_LOOKUP`, `PARTS_CATALOG`, `PARTS_DIAGRAM`,
  `REPAIR`, `MAINTENANCE`, `COMMERCIAL`, `TRANSACTIONAL`, `UNKNOWN`.
- **Modelmapping** met expliciete `model_variant`: MS 200 en MS 200 T, MS 201, MS 201 T en
  MS 201 TC blijven afzonderlijke machines. Er wordt niets samengevoegd wat technisch
  verschilt.
- **Doel-URL**: uitsluitend bestaande canonieke pagina's (modelpagina of onderdelenpagina),
  bepaald door de zoekintentie.
- **Cannibalization**: dezelfde zoekvraag naar twee doelen, of hetzelfde model binnen
  dezelfde intentie naar twee doelen. Modelpagina + onderdelenpagina is bewust géén conflict.
  Gemeten resultaat: **0 queryconflicten, 0 intentieconflicten**.
- **Wekelijks overzicht**: `node scripts/phase104_keyword_digest.mjs` schrijft het actuele
  overzicht met intentieverdeling, prioriteitsdekking, commerciële zoekopdrachten en
  cannibalization. Het script wijzigt geen productiepagina's.

Gemeten resultaat van de mapping:

| Intentie | Zoekvragen |
|---|---:|
| Modelidentificatie | 41 |
| Onderdelencatalogus | 13 |
| Onderdelentekening | 4 |
| Onderdeelnummer opzoeken | 4 |
| Serienummer | 3 |
| Technische specificaties | 3 |
| Commercieel | 1 |
| Reparatie | 1 |
| **Totaal gemapt** | **70** (24 modellen) |

Prioriteitsdekking: **19 van de 20** prioriteitsmodellen hebben een gemeten zoekvraag en
wijzen naar een bestaande pagina. **MS 201** heeft in deze baseline geen gemeten zoekvraag en
staat als `NO_MEASURED_QUERY` geregistreerd — dat is niet als dekking gepresenteerd.

Waar de zoekwoordenland in terechtkomt: H2/H3-koppen van het zoekvraagblok, de interne
linkteksten, de intro van de onderdeelnummerhub en de knowledge blocks. De bevestigde
zoektermen voor de onderdelenhub (`STIHL onderdelen catalogus`, `onderdelenlijst`,
`onderdeelnummer opzoeken`) zijn in de bestaande intro opgenomen; er zijn geen meta-keywords,
verborgen zoekwoorden of kunstmatige spelfouten toegevoegd. Engelse en Duitse zoektermen
worden alleen als intentiesignaal gebruikt en niet in de Nederlandse content geforceerd.

**Wat niet gemeten is:** per zoekwoord zijn geen vertoningen, klikken, CTR of posities
beschikbaar in de bevestigde baseline. Die blijven `null` en worden in het rapport als
`NOT_MEASURED` benoemd (geen enkel cijfer is verzonnen). Positie 11–20-lijsten, stijgende en
dalende modellen en "nieuwe zoekwoorden" kunnen daarom niet uit deze dataset worden afgeleid;
ze staan expliciet als niet-gemeten in de digest.

---

## 7. Validatie

| Controle | Resultaat |
|---|---|
| `node scripts/check_affiliate_consistency.mjs` (Stage A) | exit 0 — 3.428 records, 0 schendingen |
| `node tests/affiliate_quality_gate.test.js` (Stage B) | exit 0 — 7/7 gates |
| `node tests/phase104_geo_knowledge.test.js` | exit 0 — **65 assertions** |
| `node tests/run_current_production_tests.js` | **152/152 suites geslaagd, 0 failures** |
| `git diff --check` | schoon |
| `/database-monitor/` | 200, 18.469 bytes, juiste aantallen + `Dataset`-schema |
| `/database-monitor` | 301 naar trailing slash |
| `/kettingzagen/ms-440/` | 200, kennisblok + zoekvraagblok aanwezig |
| `/kettingzagen/ms-440/onderdelen/` | 200 |
| `/kettingzagen/` | 200, categorie-antwoordblok aanwezig |
| `/sitemap.xml` | 1.868 URL's, bevat `/database-monitor/` |
| `/llms.txt` | 200, 5.417 bytes, bevat Database Monitor |
| `node scripts/audit_public_trust_claims.mjs` | 1.089 pagina's, 130.383 interne links, 11.618 HTTP-200-bestemmingen: **0 gebroken links, 0 gebroken fragmenten, 0 CTA-mismatches, 0 onbewezen claims** |

De trust-audit vond één CTA-mismatch: een PARTS_DIAGRAM-zoekvraag wees naar de
modelpagina terwijl de linktekst "Bekijk onderdelen" beloofde. Dat is gerepareerd: alle
onderdelengerelateerde intenties wijzen nu naar de bestaande onderdelenpagina en de CTA-tekst
volgt de bestemming. Daarna was de audit 100% schoon.

**Niet uitgevoerd:** browser-E2E (`npx playwright test`, 34 journeys) en mobiele controle —
Chromium start niet in deze container (systeembibliotheken ontbreken, geen sudo). De
GitHub Actions browser-E2E-job draait dit wel op de PR-head. Live hermeting na deploy,
platformvermeldingen (ChatGPT/Perplexity/AI Overviews) en rankingposities zijn niet gemeten.

---

## 8. Wat deze fase niet claimt

- Geen verzonnen GSC-cijfers, prijzen, reviews, ratings of voorraad.
- Geen officiële STIHL-affiliatie of gegarandeerde pasvorm.
- Geen nieuwe affiliate-activaties en geen wijziging in de ACTIVE-set of kill-switches.
- Geen nieuwe pagina's per schrijfvariant en geen doorway-pagina's.
- Geen claim dat de GEO-score is gestegen: de citeerbaarheid is niet opnieuw gescoord in
  deze fase, omdat de scorer geen betrouwbare meting op de nieuwe blokken oplevert zonder
  volledige hermeting. De inhoud is aantoonbaar verbeterd; de score is **NOT_MEASURED**.

---

## 9. Backlog

**P0**
1. Per-zoekwoord GSC-metrics importeren zodra de export die levert, zodat CTR-kansen en
   posities 11–20 automatisch worden gerapporteerd.
2. Voor MS 201 een gemeten zoekvraag of expliciete dekking toevoegen zonder keyword te
   verzinnen.

**P1**
3. `lastmod` in de sitemap voor model- en onderdeel-URL's zodra betrouwbare datums bestaan.
4. FAQ per model uitbreiden waar al FAQ-tekst met bron bestaat.
5. `sameAs` koppelen zodra een profiel aantoonbaar eigendom is.

**P2**
6. Browser-E2E en mobiele controle inhalen op een host met Chromium.
7. Live hermeting van llms.txt, headers, sitemap en schema na merge/deploy.

---

## 10. Gewijzigde en nieuwe bestanden

**Nieuw**
- `src/components/ModelKnowledgeBlock.js`
- `src/components/ModelSearchIntentBlock.js`
- `src/components/DatabaseMonitorTemplate.js`
- `src/databaseMonitor.js`
- `src/seo/KeywordIntelligence.js`
- `scripts/phase104_keyword_digest.mjs`
- `tests/phase104_geo_knowledge.test.js`
- `data/gsc/phase104_keyword_baseline.json`
- `reports/phase104_keyword_digest.json`
- `PHASE104_GEO_KNOWLEDGE_REPORT.md`

**Gewijzigd**
- `server.js` — Database Monitor-route en bijgewerkte intro van de onderdeelnummerhub
- `src/config.js` — `DATABASE_MONITOR_PATH`
- `src/components/ModelPageTemplate.js` — kennisblok + zoekvraagblok
- `src/components/CategoryPageTemplate.js` — categorie-antwoordblok
- `src/components/SitemapGenerator.js` — Database Monitor in de sitemap
- `src/components/LlmsTxtGenerator.js` — Database Monitor in `llms.txt`
- `tests/run_current_production_tests.js` — Phase 104-suite geregistreerd
