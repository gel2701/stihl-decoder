# Wave 10P — Commercial Growth & French Market Readiness

**Datum:** 27 december 2026
**Agent:** Agent 2 (Wave 10P)
**Branch:** `feat/wave10p-commercial-growth`
**Basis:** actuele `main` `9f4687aa` (docs-afronding HANDLEIDINGEN-5; productiecommit `9f4687aa` sinds 2026-12-27 00:32Z)
**Status:** afgerond, gemerged via PR #543 (squash `0321bddb`) en productie gevalideerd na Render-deploy op 2026-12-27 01:20Z.

## 1. Hoofddoel en uitkomst

Wave 10P maakte meer onderdelen daadwerkelijk koopbaar met de bestaande pipeline, hield de Amazon-handover bij Agent 1 en legde een meetbaar, maar nog niet gebouwd, voorstel voor Frankrijk neer.

| Onderdeel | Uitkomst |
|---|---|
| Nieuwe bewezen ACTIVE-aanbiedingen (import) | **7** add-only eBay-rijen (5 unieke onderdelen); productie bevestigd: 19.139 → 19.146 ACTIVE, 8.450 → 8.455 unieke koopbare onderdelen |
| Nieuwe unieke koopbare onderdelen | **5** in de add-only import: 4 SERIAL-4 P1 + 1 Amazon-handover zero-buy |
| Eerste kooplinks per markt | **2 eerste NL-kooplinks en 5 eerste DE-kooplinks** (5 nieuwe onderdelen: 2 NL+DE, 3 DE-only), productie bevestigd |
| SERIAL-4 P1-systematiek | 48 P1 + 18 P2 verwerkt; dagelijkse rotatie laat alle 48 P1 over 8 dagen aan de beurt komen; 12 oude buiten-de-top-250 P1 zijn op stap 1 opgenomen |
| Onderhoudsdekking | Alle 80 bewezen onderhoudsonderdelen geïnventariseerd; productie: 75 met kooproute, 72 beide markten, 8 gaten; 5 gap-onderdelen staan in de top-250 van de nieuwe wachtrijpreview, 3 respecteren een geldige cooldown; geen fictieve kits |
| GSC-prioriteit en SERIAL-4 | 12 voorheen uitgesloten SERIAL-4 P1 gericht live onderzocht; 4 leverden 6 aanbiedingen op (3 nieuwe onderdelen met eerste DE-link) |
| Automatisch aangevuld productbewijs | 7 gemeten ACCEPT-aanbiedingen via bestaande `EbayResumablePartSearch`/`EbayHighVolumeEngine`; 0 versoepeling van Two-Gate, Route A/B/C of delivery-bewijs |
| Meetbaar zoekrendement | 223 live calls voor 26 onderdelen; 5 nieuwe koopbare onderdelen = **44,6 calls per nieuw koopbaar onderdeel** (31,9 per nieuwe ACTIVE-rij), bevestigd in productie |
| Frankrijk | 916 first-party paginaweergaven (3,74× de overige vijf kandidaten), maar lage betrouwbaarheid en geen bevestigde Franse GSC-vraag; `/fr/`-voorstel met hergebruik van bestaande modules, **niets gebouwd** |
| Amazon-groei | Geen nieuwe ASIN's/ACTIVE-activaties door Agent 2; 147 rijen/56 onderdelen gecontroleerd; na deploy 43/56 met kooproute, 13 zero-buy, 1 gewijzigd delta-record (`48127106059`) voor Agent 1; 4 geblokkeerde registry-records |

## 2. Preflight

- `AGENTS.md`, `.agents/skills/stihldecoder-quality-gate/SKILL.md`, `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md`, `WAVE10O_AMAZON_GLOBAL_EARNINGS_REPORT.md` en `HANDLEIDINGEN-5_MAINTENANCE_COMMERCE_REPORT.md` gelezen.
- Tijdens de preflight publiceerde Agent HANDLEIDINGEN-5 de docs-afronding PR #542 (squash `9f4687aa`); de featurebranch is daarop fast-forwarded. De productiecommit bleef inhoudelijk gelijk (alleen rapport/coördinatie/releaselog).
- Open PR's van andere agents (o.a. oude #518/#515) zijn niet aangeraakt.
- Geen Codex Review aangevraagd.

## 3. Commerciële nulmeting (27-12-2026, vóór Wave 10P)

Live read-only meting op productiecommit `9f4687aa`:

| Indicator | Wave 10O (nulmeting) | 27-12 vóór Wave 10P | Verschil | Eigenaar van verschil |
|---|---:|---:|---:|---|
| ACTIVE totaal | 19.130 | **19.139** | +9 | HANDLEIDINGEN-5 (PR #541), niet Wave 10P |
| eBay ACTIVE | 15.530 | **15.539** | +9 | HANDLEIDINGEN-5 |
| Amazon ACTIVE | 3.600 | **3.600** | 0 | — |
| Unieke koopbare onderdelen | 8.448 | **8.450** | +2 | HANDLEIDINGEN-5 |
| NL uniek | 7.733 | **7.733** | 0 | — |
| DE uniek | 4.755 | **4.761** | +6 | HANDLEIDINGEN-5 |
| Beide markten | 4.040 | **4.044** | +4 | HANDLEIDINGEN-5 |
| NL-only | 3.693 | **3.689** | −4 | HANDLEIDINGEN-5 |
| DE-only | 715 | **717** | +2 | HANDLEIDINGEN-5 |

De groei van +9 ACTIVE/+2 unieke onderdelen sinds Wave 10O komt volledig van HANDLEIDINGEN-5 (2 nieuwe onderdelen `00004007027`, `00004007029` en 9 add-only aanbiedingen). Wave 10P claimt die groei niet als eigen groei.

Na deze meting werd main bijgewerkt met de parallelle fase HANDLEIDINGEN-6 (PR #545, squash `02ccfe19`, extra onderhoudsroutes in data/scripts). Die latere groei valt buiten Wave 10P en wordt hier niet geclaimd; alle Wave 10P-cijfers in dit rapport zijn gemeten op `0321bddb`.

**Productie na Wave 10P (gemeten 01:20:32Z op `0321bddb`):** 19.146 ACTIVE (eBay 15.546 / Amazon 3.600), 8.455 unieke koopbare onderdelen, NL 7.735, DE 4.766, beide 4.046, NL-only 3.689, DE-only 720. Dat is **+7 ACTIVE en +5 unieke koopbare onderdelen** ten opzichte van de nulmeting van 27-12 00:50Z; Amazon bleef 3.600. Baselinebehoud: 8.450/8.450 bestaande koopbare onderdelen aanwezig, 0 verlies van leveringsmarkten of marketplaces, 5 nieuwe onderdelen (`output/wave10p/production_preservation.json`).

Bewijs: `output/handleidingen-5/production_after.json` (nameting HANDLEIDINGEN-5), `output/wave10p/maintenance_gap_inventory.json`, `output/wave10p/ebay/ebay_import_receipt.json`.

## 4. Autonome eBay-dagrun van 27 december

Stand om **2026-12-27 00:23Z**, opnieuw gecontroleerd om 00:52Z en 01:22Z (na de Wave 10P-deploy):

- Het dagrunvenster start om 08:00Z; de geplande autonome run start om 08:30Z.
- `scripts/wave10o_priority_measurement.mjs` is uitgevoerd en rapporteert **`PENDING_TARGET_RUN_NOT_YET_AVAILABLE`**.
- Er is geen ledgerrecord voor `window_start_utc = 2026-12-27T08:00:00.000Z` en het rapport bevat nog geen run van 27 december.
- Laatste ledgerrecord is de run van 26 december (`run_id 51965766455`, `COMMERCIAL_RUN_COMPLETED`, 1.396 calls, 111 nieuwe ACTIVE repository-aanbiedingen, 12 nieuwe koopbare onderdelen). Dit is geen 27-12-resultaat en wordt niet als zodanig gerapporteerd.
- **Geen dubbele of geforceerde batch gestart.** De gerichte acquisitie hieronder gebruikt een eigen run-map en een eigen quotumbudget en is geen dagrun.

Daarom blijven werkelijk gebruikte dagrun-calls, dagrun-ACTIVE, dagrun-unieke onderdelen, eerste NL/DE-links, opbrengst per wachtrij/strategie, SERIAL-4-dagrunopbrengst, calls per dagrun-koopmogelijkheid en automatische PR/CI/merge/deploy/ledgerregistratie voor 27-12 **PENDING**. Zodra de run en het rapport beschikbaar zijn, kan `node scripts/wave10o_priority_measurement.mjs` opnieuw worden gedraaid.

## 5. SERIAL-4-prioriteitsonderdelen, rotatie en cooldown

### 5.1 Systematiek

- P1: 48 onderdelen (handoff `no_buy_link_anywhere_queue` met VERIFIED-relatie). P2: 18 onderdelen (`nl_only_missing_de_queue` met VERIFIED-relatie).
- De 12%-reservering is behouden: binnen de top-250 van een wachtrij zijn 30 posities voor SERIAL-4-prioriteit (12%) en blijven de top-220 niet-SERIAL-4-prioriteiten intact.
- De 30 gereserveerde posities worden dagelijks deterministisch gerouleerd over de volledige SERIAL-4-prioriteitslijst (`computeSerial4RotationStep`, anker 2026-12-26T00:00Z, stap 1 op 27-12). Daardoor bezetten dezelfde 30 onderdelen niet elke dag de posities en krijgt elk P1-onderdeel over 8 opeenvolgende dagen een beurt.
- De 30 posities worden verspreid over de eerste 120 posities van het bereikbare begin van de wachtrij (niet achteraan), zodat de dagelijkse runner ze daadwerkelijk kan bereiken.
- De 12 P1-onderdelen die bij Wave 10O buiten de top-250 vielen, zijn op 27-12 (stap 1) allemaal opgenomen: `48504910101`, `52027501400`, `52027504700`, `52027509001`, `52027521000`, `52027521100`, `52027521201`, `52027533501`, `52027534001`, `52037570600`, `52037578900`, `52037579410`.
- De wachtrijpreview van 27-12 bevat 30/48 P1 in `NO_BUY_LINK` (posities 3, 7, …, 119) en 17/18 P2 in `NO_DE_LINK`. De andere 18 P1 wachten op hun volgende rotatiedag.
- **Cooldown `52030071003`** (P2) blijft gerespecteerd: geen nieuwe zoekpoging, bestaande cooldown tot `2026-12-29T15:23:46.860Z` blijft staan en het onderdeel is niet in de acquisitiedoelen opgenomen.
- Quotum en guard zijn niet gewijzigd: limiet 5.000, reserve 400, batchmaximum 1.400, idempotente dagrun-guard, duurzame ledger en dry-run-isolatie blijven ongewijzigd.

### 5.2 Bewijs

- Dry-run `node scripts/dual_market_affiliate_expansion.mjs --dry-run`: rotatiestap 1; `NO_BUY_LINK` 250 met 30 SERIAL-4 (posities 3–119); `NO_DE_LINK` 250 met 17 SERIAL-4.
- Regressietests: 8 Wave 10P-tests + bestaande Wave 10N/10M-tests **28/28 groen**.
- Dry-runbestanden zijn niet gecommit (conform dry-run-isolatie).

## 6. Amazon-groei zonder Creators API

- Geen Creators API gebruikt; Agent 1 blijft eigenaar van Amazon-matching, Two-Gate en activatie.
- De 147 Wave 10K-kandidaten voor 56 onderdelen zijn opnieuw tegen actuele productie, registry, eBay-archief, onderhoudsdata en supersessies gelegd: `output/wave10p/amazon_candidate_delta.json`.
- Stand vóór de Wave 10P-import: 42/56 onderdelen hebben een kooproute (vooral eBay), 14/56 hebben geen enkele kooproute: `00883421006`, `11330201200`, `11480201205`, `11480302015`, `11484007100`, `41281400601`, `41470074102`, `42410074100`, `42441202300`, `42827900301`, `48117003401`, `48127106059`, `49505100301`, `61517042130`.
- 4 registry-records blijven geblokkeerd (2 `SUSPENDED`, 2 `INCORRECT_MATCH_CONFIRMED`); 0 ACTIVE Amazon-records voor deze 56 onderdelen.
- Kennisbank: `ACCESS_UNAVAILABLE` in deze omgeving; niets uit de kennisbank geïmporteerd of verzonnen. Onderhoudsdata en supersessies leverden voor deze 56 onderdelen 0 nieuwe bewijskoppelingen.
- De parallelle Wave 10P-update PR #544 heeft op 27-12 in PartnerNet bevestigd dat Global Earning voor 10/10 landen actief is (NL primaire markt, bestaande NL/DE-tracking-ID's voor geconsolideerde rapportage; 30-daagse commissies NL € 3,54 / DE € 1,21). Dit wijzigt geen enkele Amazon-activatie en bewijst geen lokale beschikbaarheid of levering buiten NL/DE.
- Daarom zijn vóór de eigen eBay-import **0 nieuwe of verbeterde records** aan Agent 1 overgedragen en zijn de 147 ongewijzigde Wave 10K-rijen niet opnieuw verzonden. Na de Wave 10P-import en productiedeploy is `48127106059` niet langer zero-buy (eBay DE); de opnieuw gemeten delta bevat **1 gewijzigd record** (0→DE eBay-kooproute), 146 ongewijzigde Wave 10K-rijen zijn niet opnieuw verzonden, 13 van de 56 onderdelen blijven zero-buy en 43 hebben een kooproute.
- De 14 zero-buy-onderdelen zijn in de gerichte eBay-run meegenomen: 1 ACCEPT (`48127106059`), 8 REVIEW/56 kandidaten (blijven `NEEDS_EVIDENCE`, niet geactiveerd), 4 REJECT, 1 NO_LISTING_FOUND. REJECT betekent hier een bestaande engine-afwijzing, niet dat Agent 1 een Amazon-ASIN definitief mag afkeuren.
- Bewijsvoorwaarden ongewijzigd: Compatibility First, Activation First, Two-Gate, Route A/B/C, ontbrekende onafhankelijke ASIN-match is geen afkeurreden, ontbrekend bewijs blijft `NEEDS_EVIDENCE`, alternatieve ASIN's en bestaande ACTIVE blijven behouden, geen versoepeling van markt-/leveringsvoorwaarden.

## 7. Onderhoud commercieel benutten

Uit `data/maintenance_commerce.json` (130 modelpagina's, 80 bewezen onderdeelnummers met officiële handleidingreferenties):

| Categorie | Bewezen onderdelen | NL-route | DE-route | Gat | Toelichting |
|---|---:|---:|---:|---:|---|
| Bougies (`spark_plug`) | 9 | 4 | 6 | 5 | 3 zero-buy + 2 DE-only |
| Luchtfilters (`air_filter`) | 46 | 46 | 46 | 0 | volledig |
| Brandstoffilters (`fuel_filter`) | 4 | 4 | 4 | 0 | volledig |
| Zaagkettingen (`chain`) | 3 | 2 | 2 | 1 | `36100020039` zero-buy |
| Zaagbladen (`guide_bar`) | 9 | 9 | 8 | 1 | `30030006817` NL-only |
| Maaibladen/messen (`cutting_blade`) | 6 | 5 | 5 | 1 | `48127106062` zero-buy |
| Maaikoppen (`mowing_head`) | 3 | 3 | 3 | 0 | volledig |
| Smeermiddelen (`lubrication`) | 0 | 0 | 0 | — | 22 officiële lubrication-items, maar 0 met canoniek onderdeelnummer; niets verzonnen |
| Servicekits | 0 | 0 | 0 | — | niet in de bewezen 80-onderdelenset; bestaande servicekit-aanbiedingen lopen via de bestaande engine |
| Reinigings-/onderhoudsproducten | 0 | 0 | 0 | — | 3 producten in `data/maintenance_accessories.json` met bestaande admission (`NEEDS_EVIDENCE`/`CENTRAL_REGISTRY`), 0 nieuwe ACTIVE |
| Maaidraden (`trimmer_line`) | 0 | 0 | 0 | — | geen bewezen itemkey/onderdeelnummer in de dataset; geen fictieve koppeling |

**Gaten (8):**

| Onderdeel | Categorie | Situatie | Wachtrijpreview 27-12 | Opmerking |
|---|---|---|---|---|
| `48127106062` | Maaiblad | zero-buy | `NO_BUY_LINK` positie 1 | bewezen onderhoudsprioriteit |
| `00004007028` | Bougie | zero-buy | `NO_BUY_LINK` positie 2 | officiële packgrootte-exceptie uit H5 blijft gelden |
| `36100020039` | Zaagketting | zero-buy | `NO_BUY_LINK` positie 4 | — |
| `00004007027` | Bougie | DE-only, mist NL | `NO_NL_LINK` positie 5 | — |
| `30030006817` | Zaagblad | NL-only, mist DE | `NO_DE_LINK` positie 1 | — |
| `00004007026` | Bougie | zero-buy | — | geldige cooldown tot 2026-12-28T09:00:36Z |
| `00004007030` | Bougie | zero-buy | — | geldige cooldown tot 2026-12-28T09:00:25Z |
| `00004007029` | Bougie | DE-only, mist NL | — | geldige cooldown tot 2026-12-28T09:00:24Z |

**Wat is geïmplementeerd:**

- Bewezen onderhoudsonderdelen krijgen `maintenance_proven_priority=true`, `maintenance_item_keys` en het aantal officiële handleidingsreferenties in de bestaande wachtrijmetadata.
- Binnen de bestaande maintenance-tier rangschikken bewezen onderhoudsonderdelen vóór generieke onderhoudsnamen die alleen op naam matchen. Alleen rangorde; geen wijziging van vraagscore, totale wachtrijgrootte, 12%-reserve, 40%-vloer of quota.
- Geen fictieve servicekits, smeermiddelen of maaidraden toegevoegd. Officiële handleidingen blijven het compatibiliteitsbewijs binnen het bestaande beleid.
- Productienameting op `0321bddb`: 80 bewezen onderhoudsonderdelen (NL 73 / DE 74 / unie 75 / beide 72 / zero-buy 5), 8 gaten ongewijzigd; gerenderde onderhoudsknoppen NL 648 / DE 534, unieke directe onderhoudsonderdelen 74; geen extra onderhoudsaanbiedingen in deze golf.
- Bewijs: `output/wave10p/maintenance_gap_inventory.json`, `output/wave10p/production_after.json`; code: `src/affiliate/MaintenanceCommercialPriority.js`, `src/affiliate/CommercialSearchQueues.js`, `scripts/dual_market_affiliate_expansion.mjs`.

## 8. Frankrijk als derde markt voorbereiden

### 8.1 Meetbare signalen en beperkingen

- First-party analytics (all-time landenverdeling uit geanonimiseerde proxyheader): **FR 916 paginaweergaven**; GB 133, PL 51, ES 37, IT 13, SE 11. De overige vijf kandidaten samen: 245; FR is daarmee 3,74× zo groot. FR is 0,471% van 194.347 paginaweergaven met bekend land (totaal ongewogen 296.943).
- **Meetperiode/betrouwbaarheid:** de landenverdeling is een all-time aggregatie over de volledige analytics-database; de 24u/7d/28d/30d/90d-vensters bevatten geen FR-rij (7d: DE 8, NL 4, SR 2, BE 1; 28d/30d/90d: alleen UNKNOWN/BE/DE/NL/SR). Daardoor is FR niet per recent venster te bevestigen. Betrouwbaarheid: **laag tot matig** (grove proxylanden, paginaweergaven ≠ unieke bezoekers, geen land×pagina-crosstab).
- **Organische bezoekers:** `NOT_MEASURED_NO_LIVE_ANALYTICS_SESSIONS`; FR-klikken zijn niet per land beschikbaar (alleen 2.850 klikken met onbekend land).
- **Franse zoekopdrachten (GSC-export 2–29 november 2026, 318 queryrijen, alleen query-dimensie):** taalsignalen NL 279 / DE 8 / EN 31. Eén Franse zoekopdracht met hoge zekerheid: `stihl ms 440 vue éclatée` (2 impressies, 0 kliks, gemiddelde positie 36,5). Geen GSC-landdimensie; Franse vraag is dus **niet bevestigd** met geautoriseerde landendata.
- **Serienummeridentificatie:** 7 serienummergerelateerde queries in de export, alle NL/DE/EN (o.a. `stihl serienummer controleren` 11 impressies/5 kliks); **0 met Franse zoektermen**. Franse serienummervraag is in deze export niet waargenomen.
- **Populaire machine-/onderdeelpagina's:** geen land×pagina-crosstab; alleen landbrede model-CTR (MS 261 564, MS 260 504, MS 170 497, BR 600 437, …). Deze zijn expliciet niet als FR-pagina's geclaimd.
- GA4/GSC-landtoegang is niet geautoriseerd aanwezig; geen officiële Franse cijfers gebruikt.

### 8.2 Amazon.fr en levering naar Frankrijk

- **Global Earning is op 27-12-2026 door de eigenaar in PartnerNet bevestigd voor 10/10 landen**, met Nederland als primaire markt en bestaande NL/DE-tracking-ID's voor geconsolideerde rapportage (parallelle Wave 10P-update PR #544, squash `2c75a1e5`; NL/DE 30-daagse commissies € 3,54 / € 1,21). Bestaande links worden internationaal ondersteund; Frankrijk heeft **geen aparte Amazon.fr-tracking-ID** en wordt via de primaire NL Global Earning gedekt. De per-link Exact match-schakelaar (`Lokale matches tonen`) staat niet voor alle bulklinken gecontroleerd; lokale Franse beschikbaarheid en levering zijn niet bewezen en er zijn geen Franse commissies gemeten.
- **0 productie-onderdelen** hebben bewezen levering naar Frankrijk; de huidige buyablesnapshot kent NL/DE-levering. Een internationale Amazon-doorverwijzing is geen compatibiliteits-, leverings- of activatiebewijs. **0 Franse ACTIVE-aanbiedingen** gemaakt.
- Status: `POTENTIAL_ONLY`; 0 waargenomen Franse redirects of commissies.

### 8.3 Concreet `/fr/`-voorstel (niet gebouwd)

Routeprefix `/fr/`, taal `fr-FR`, hreflang `fr-FR`/`nl-NL`/`de-DE`/`x-default`, één canonieke URL per model/onderdeel en geen taalparameter of databasekopie.

| Hergebruik | Bron | Aanpak |
|---|---|---|
| Centrale machinedatabase | `data/stihl_database.json` + bestaande resolvers | ongewijzigd; alleen Franse presentatielaag |
| Serienummerdatabase/decoder | bestaande serienummer- en paspoortmodules | zelfde resolvers en bewijsstatus |
| Onderdeeldatabase en fitments | `data/parts_catalog.json`, canonieke fitments | zelfde 18.480 onderdelen/fitments; Franse namen als presentatie |
| Compatibiliteitsgegevens | bestaande Compatibility First-regels | geen versoepeling; \"Compatibilité confirmée\" alleen waar de engine dit toestaat |
| Onderhoudshandleidingen | `data/maintenance_commerce.json`, officiële manuals | zelfde documenten en onderdeelkoppelingen; Franse labels |
| Machinepaspoort/Machinegarage | bestaande local-first modules | zelfde opslag/logica, Franse localizer zoals DE |
| VideoCommerceRegistry | `src/video/VideoCommerceRegistry.js` | zelfde registry en toewijzing; Franse UI/consentteksten |
| Affiliate-infrastructuur | MarketContext, providers, ProductionAdmission, Two-Gate | bestaande engine; FR pas markt na bewezen levering en eigen tracking-ID |

**Fasering:**

1. **Validatie (nu):** GSC-landenexport en GA4-landenrapport over een bekend venster; Franse zoekvraag, top-pagina's en FR-levering bevestigen. Geen publieke FR-pagina's.
2. **Localizer en fundament:** Franse vertaling, router, hreflang/canonical en read-only machine-/serienummer-/onderdeelpagina's zonder affiliate-activatie.
3. **Commerciële ontdekking:** alleen bewezen FR-levering via de bestaande engine en een apart geconfigureerde Amazon.fr-tracking-ID.
4. **Uitrol en meting:** indexatiegates, sitemap, parity-tests en conversiemeting; pas daarna besluiten over verdere uitbreiding.

**Vereist vóór publicatie:** bevestigd FR-verkeer uit GSC/GA4, bevestigde Franse zoekvraag, per-link Exact match-controle, bewezen lokale Franse beschikbaarheid en levering naar FR per aanbieding, juridische/consentteksten en parity-tests. Global Earning 10/10 is bevestigd via de primaire NL-markt; er is geen aparte FR-tracking-ID. **Geen volledige Franse site gebouwd** zonder afzonderlijke eigenaartoestemming.

Bewijs: `output/wave10p/france_readiness.json`.

## 9. Gerichte live eBay-acquisitie (26 prioriteitsonderdelen)

### 9.1 Doelen en uitvoering

- **12 SERIAL-4 P1** die bij Wave 10O buiten de top-250 vielen (nu via rotatie opgenomen).
- **14 Amazon-handover zero-buy-onderdelen** zonder enige koopoptie.
- Bestaande pipeline: `EbayBrowseApiClient`, `EbayResumablePartSearch`, `EbayHighVolumeEngine`, `EbayEvidenceRegistry`, `saveEbayOfferStoreStreaming`; per onderdeel exacte geformatteerde en compacte onderdeelnummerquery's, vier marktplaats/leveringscombinaties voor zero-buy.
- Quotum vóór: 2.910 remaining (limiet 5.000, reset 2026-12-27T08:00Z); quotum ná: 2.700. **223 calls** (208 search + 15 get_item), 0× HTTP 429, reserve 400 gerespecteerd. Geen dagrun gestart.

### 9.2 Uitkomsten per groep

| Groep | Onderdelen | ACCEPT-onderdelen | ACCEPT-aanbiedingen | REVIEW-onderdelen | REJECT-onderdelen | Geen listing |
|---|---:|---:|---:|---:|---:|---:|
| SERIAL-4 P1-rotatie | 12 | 4 | 6 | 0 | 4 | 4 |
| Amazon-handover zero-buy | 14 | 1 | 1 | 8 | 4 | 1 |
| **Totaal** | **26** | **5** | **7** | **8** | **8** | **5** |

- **ACCEPT (5 onderdelen / 7 aanbiedingen):**
  - `48127106059` (Amazon-handover zero-buy): 1× `EBAY_DE`, `EXACT_MPN`, DE-levering.
  - `52027509001` (SERIAL-4 P1): 1× `EBAY_DE`, `EXACT_MPN`, DE-levering.
  - `52027533501` (SERIAL-4 P1): 2× `EBAY_DE`, `EXACT_MPN`; één aanbieding met bevestigde NL- en DE-levering.
  - `52027534001` (SERIAL-4 P1): 2× `EBAY_DE`, `EXACT_MPN`, DE-levering.
  - `52037578900` (SERIAL-4 P1): 1× `EBAY_DE`, `EXACT_MPN`, NL- en DE-levering.
- **REVIEW:** 8 onderdelen / 56 kandidaten; allemaal `PRODUCT_IDENTITY_EVIDENCE_MISSING` of bestaande engine-reden (o.a. `DE_AFFILIATE_URL_UNAVAILABLE`); blijven `NEEDS_EVIDENCE`, niets geactiveerd.
- **REJECT:** 8 onderdelen; bestaande engine-afwijzing, niets geïmporteerd.
- **NO_LISTING_FOUND:** 5 onderdelen.

### 9.3 Add-only import en productie-effect

`node scripts/handleidingen5_import_ebay.mjs --out-dir output/wave10p/ebay`:

- 7 gemeten aanbiedingen → **7 `READY_TO_ACTIVATE` → 7 add-only toegevoegd**; 0 already active, 0 needs evidence, 0 rejected, 0 conflicts, 0 gate-afwijzingen, 0 updates.
- eBay-archief: **13.068 → 13.075 ACTIVE**; actieve onderdelen 5.457 → 5.462; NL-marktplaats 7.426 ongewijzigd; DE-marktplaats 5.642 → 5.649.
- 5 nieuwe koopbare onderdelen: `48127106059`, `52027509001`, `52027533501`, `52027534001`, `52037578900`. Alle 7 rijen zijn nieuw; geen bestaande ACTIVE-rij gewijzigd of verwijderd.
- Productiegroei na deploy `0321bddb` (01:20:32Z): **19.139 → 19.146 ACTIVE (+7; eBay 15.539 → 15.546, Amazon 3.600 ongewijzigd)** en **8.450 → 8.455 unieke koopbare onderdelen (+5)**; NL 7.733 → 7.735 (+2), DE 4.761 → 4.766 (+5), beide 4.044 → 4.046 (+2), NL-only 3.689 ongewijzigd, DE-only 717 → 720 (+3). Vijf nieuwe onderdelen: `48127106059`, `52027509001` en `52027534001` DE-only; `52027533501` en `52037578900` NL+DE. **2 eerste NL-kooplinks en 5 eerste DE-kooplinks**.
- Productiebehoud en zichtbaarheid: 8.450/8.450 baseline-onderdelen aanwezig, 0 verlies van leveringsmarkten/marketplaces; 10/10 nieuwe onderdeelspagina's (5 NL `/onderdeelnummer/.../` + 5 DE `/de/ersatzteil/.../`) HTTP 200 met sponsored anchors; 7 nieuwe aanbiedingen bevestigd in de productie-buyablesnapshot (`output/wave10p/production_after.json`, `output/wave10p/production_preservation.json`).
- Bewijs: `output/wave10p/ebay/ebay_acquisition.json`, `targets.json`, `quota_before_acquisition.json`, `quota_after_acquisition.json`, `ebay_import_receipt.json`, `run_store_search.json`; `data/affiliate/ebay_offers.json` en `data/affiliate/ebay_evidence_registry.json` (add-only).

## 10. Quotum, betrouwbaarheid en isolatie

- eBay-limiet **5.000**, reserve **400**, autonoom batchmaximum **1.400** ongewijzigd.
- Idempotente dagrun-guard, duurzame ledger, dry-run-isolatie en veilige herstel-/publicatielogica niet gewijzigd.
- Gerichte run gebruikte eigen `--out-dir output/wave10p/ebay` en stopte niet op de reserve (2.700 remaining na afloop); geen dagrun gedupliceerd of geforceerd.
- `git diff --check` groen; bestaande data add-only.

## 11. Tests en release

- Gerichte regressietests: `tests/wave10p_commercial_growth.test.js` (8 tests) + `tests/wave10n_priority_commercial_growth.test.js` + `tests/wave10m_commercial_coverage_acceleration.test.js` + `tests/handleidingen5_maintenance_commerce.test.js`: **28/28 groen**.
- `npm run test:gate`: **7/7 groen**; `git diff --check` groen.
- Nieuwe tests geregistreerd in `tests/run_current_production_tests.js`.
- **Release:** PR #543, head `df02b243773c68a19b4248fb4ba13b1cd6622620`, CI run `52035925254` **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`), squash `0321bddb37ea6c2a33599f687e73d6f34516ed93`. Render-productie live sinds 01:20:19Z (`/api/version` commit `0321bddb`, production, database connected/persistent, schema 4). Productievalidatie: 19.146 ACTIVE / 8.455 uniek / 5 nieuwe onderdelen / 8.450 baseline behouden / 10/10 nieuwe pagina's HTTP 200; docs-afronding via follow-up docs-PR.

## 12. Wat niet is gebouwd, niet geclaimd of nog open

- Geen Franse website, geen Franse ACTIVE-aanbiedingen en geen FR-tracking-ID aangemaakt.
- Geen Amazon-activaties of nieuwe Amazon-ASIN's door Agent 2; 13 zero-buy-onderdelen resteren (na de eigen `48127106059`-import); 8 REVIEW-onderdelen blijven `NEEDS_EVIDENCE`.
- Geen fictieve servicekits, smeermiddelen, maaidraden of reinigingsproducten; `lubrication` heeft officiële items zonder onderdeelnummers.
- Dagrun 27-12 is PENDING; dagrunuitkomsten zijn niet geclaimd.
- FR-verkeer is niet bevestigd met een recent venster, GSC-landdimensie, GA4-landenrapport of land×pagina-crosstab; FR-levering is niet bewezen.
- Productiegroei van de Wave 10P-import is na de productiemeting op `0321bddb` bevestigd: +7 ACTIVE / +5 unieke koopbare onderdelen; dagrun 27-12 en verdere Franse validatie blijven open.
