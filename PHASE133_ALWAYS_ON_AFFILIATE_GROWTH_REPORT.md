# Fase 133 — Always-On Affiliate Growth & Multi-Source Expansion

Datum: 2026-12-21 (UTC)
Repository: `gel2701/stihl-decoder`
Branch: `freebuff/phase133-always-on-growth`
Startpunt: `main` = `12fda54a5b835ccb27f59f0de3cad3f84a4b3527` (Fase 132; Fase 133 is het eerstvolgende vrije fasenummer).

## Samenvatting

Fase 133 heeft de groei gescheiden in onafhankelijke werkstromen. De eBay-werkstroom is uitsluitend door het actuele quotum geblokkeerd (120 remaining = 120 reserve; reset 2026-12-21T08:00Z) en heeft **0 API-calls** gedaan. De overige werkstromen zijn wel uitgevoerd: Amazon-worker geanalyseerd en geoptimaliseerd, kennisbank-ontbrekende-bewijsmatrix per open kandidaat, leveranciersonderzoek met gesloten statuses en aansluitplan, SEO-titel- en metaverbeteringen op bestaande pagina's, en koude-pad-optimalisaties met behoud van de geheugenwinst van Fase 131A.

Er zijn in deze fase **geen nieuwe marketplace-calls** gedaan en daarom **0 nieuwe ACTIVE-aanbiedingen, 0 nieuwe unieke koopbare onderdelen en 0 nieuwe bewezen Amazon-ASIN's**. Alle bestaande 18.156 ACTIVE-aanbiedingen en 8.022 unieke koopbare onderdelen zijn ongewijzigd behouden. De audit-, SEO-, leveranciers- en performanceverbeteringen zijn add-only/gedragsbehoudend en laten de bestaande Two-Gate, evidence-, origin- en kill-switch-regels intact.

## A. Productiebaseline en gerealiseerde groei

Baseline gemeten op 2026-12-20T23:37:20Z, productiecommit `3ccec37d400153f24e929f838dc03a9eec168dd1` (bewijs: `output/phase133/production_before.json`).

| KPI | Vóór | Na | Delta |
|---|---:|---:|---:|
| ACTIVE totaal | 18.156 | 18.156 | 0 |
| ACTIVE Amazon | 3.600 | 3.600 | 0 |
| ACTIVE eBay | 14.556 | 14.556 | 0 |
| Unieke koopbare onderdelen | 8.022 | 8.022 | 0 |
| Unieke NL-koopbare onderdelen | 7.670 | 7.670 | 0 |
| Unieke DE-koopbare onderdelen | 4.129 | 4.129 | 0 |
| GSC-prioriteitsonderdelen zonder kooplink | 319 | 319 | 0 |
| Herstelde NEEDS_EVIDENCE | 0 | 0 | 0 |
| Nieuwe bewezen Amazon-ASIN's | 0 | 0 | 0 |
| Nieuwe indexeerbare onderdelen | 0 (3.843 totaal) | 0 (3.843 totaal) | 0 |

Aanvullende productiewaarden (ongewijzigd): 18.480 canonieke onderdelen, 181.394 model-onderdeelrelaties, 3.843 indexeerbare NL-onderdelen. Verdeling markten: beide landen 3.777, alleen NL 3.893, alleen DE 352. Amazonmarktplaatsen: NL 1.638 / DE 1.962 aanbiedingen; eBay: 14.556 ACTIVE (13.551 direct gepubliceerd, 6.258 unieke onderdelen; NL 13.437 koopbare aanbiedingen / DE 4.018). Open `NEEDS_EVIDENCE`-voorraad: 1.091 listings / 728 unieke onderdelen.

### Aanvullende ratio's en tellers

| Meting | Waarde |
|---|---:|
| Nieuwe ACTIVE-aanbiedingen zonder nieuwe marketplace-API-calls | 0 |
| Nieuwe ACTIVE-aanbiedingen per 100 eBay-calls | n.v.t. (0 calls; geen deling) |
| Nieuwe unieke onderdelen per 100 eBay-calls | n.v.t. (0 calls) |
| Nieuwe NL-koopbare onderdelen per 100 eBay-calls | n.v.t. (0 calls) |
| Automatisch aangevuld bewijs | 0 nieuwe betrouwbare bewijsrecords |
| Amazon-worker cycli (cumulatief) | 662 |
| Amazon-worker verwerkt (cumulatief) | 1.822 |
| Amazon-worker daglimiet | 200/200 verwerkt op 2026-12-20 |
| Amazon-worker activaties | 154 cumulatief (alle bestaand uit archief; 0 vandaag) |
| Hergebruikte versus nieuwe ASIN's | bestaande archiefkandidaten (9.027 in wachtrij); 0 nieuwe ASIN's |
| Voortgang 1.014 voorbereide eBay-onderdelen | 0 afgerond, 1.014 open (14 hervat uit fase 130 + 1.000 nieuw) |
| API-budget eBay | limiet 5.000, remaining 120, reserve 120, bruikbaar 0; 0 calls |
| Resterende checkpoints | 1.014 open (0 completed) |
| Geautoriseerde leveranciersbronnen | 0 (`ACTIVE_AUTHORIZED`); 1 met publiek feedaanbod maar zonder publisherautorisatie |
| Koude responstijden (mediaan 3 runs) | coverage 2.836 → 2.274 ms; buyable 1.223 → 1.027 ms; `/de/` 3.665 → 2.571 ms |
| Warme responstijden (mediaan 3 runs) | buyable 14,5 → 17,6 ms; `/de/` 6,3 → 7,0 ms (binnen ruis) |

Onderscheid: *ontdekt* = alleen bestaande archiefkandidaten (0 nieuwe ASIN's); *geverifieerd* = bestaande 3.600 Amazon- en 14.556 eBay-aanbiedingen; *geactiveerd* = ongewijzigd 18.156; *daadwerkelijk zichtbaar* = bestaande productiekooplinks, na deploy gecontroleerd. Er worden geen inkomsten of verkopen geclaimd zonder officiële data.

## B. eBay-batchresultaten, quotum en hervatpunten

- Quotummeting 2026-12-20T22:52:02Z (bestaande Developer Analytics-meting): limiet 5.000, remaining **120**, reset **2026-12-21T08:00:00Z**, beleidsreserve 120 → **0 bruikbare calls**. Er zijn **0 calls** uitgevoerd en 0 affiliatelinks geopend.
- Fase 132-selectie: 1.014 onderdelen; alle 1.014 checkpoints zijn open (`complete != true`), 0 voltooid. Daarvan zijn 14 de eerder openstaande Priority D-onderdelen uit fase 130 (eerste: `41806407301` Rondselset, `41806410800` Borgplug, `90223411371` Torx-schroef, `41801213301` Gasklep) en 1.000 nieuw voorbereid in fase 132.
- De 319 GSC-prioriteitsonderdelen zijn niet opnieuw onderzocht; fase 132 had daarvan al afgeronde checkpoints/resultaten.
- Hervatplan (zonder calls): 7 gecontroleerde subbatches van 150 (batch 1–6) en 114 (batch 7), in de bestaande commerciële volgorde. Geschat verbruik bij 4 queries per onderdeel: 4.056 calls. Na de reset is theoretisch 5.000 − 120 = 4.880 calls bruikbaar; het volledige plan past daarin. Hervatcommando: `EBAY_ENABLED=true node scripts/phase132_ebay_acquisition.mjs --batch 1 --size 150 --reserve 120 --max-calls 3600`.
- Bestaande checkpoints worden hergebruikt en overgeslagen; geen bestaande checkpoint is verwijderd of opnieuw bevraagd. Bewijs: `output/phase133/ebay_checkpoint_states.json`, `output/phase133/ebay_resume_plan.json`.

**Blokkade:** eBay Browse-quotum 120 = reserve 120; reset pas om 08:00Z. Afgerond zonder op deze blokkade te wachten: volledige checkpointinventarisatie, hervatplan, quota-audit en de werkstromen B–E.

## C. Amazon-worker, kandidaatverrijking, ASIN-ontdekking en activaties

Gemeten via de bestaande beheerstatus (`/intern/amazon-continuous`, met beheersleutel; snapshot 2026-12-20T23:58:52Z) en vastgelegd in `output/phase133/amazon_admin_snapshot.json`, `output/phase133/amazon_admin_latest.json` en `output/phase133/amazon_worker_analysis.json`.

### Afzonderlijke succesmetingen

| Meting | Uitkomst |
|---|---|
| 1. Worker draait | Ja. Scheduler actief; `paused: false`, `killed: false`; 662 cycli; laatste cyclus 2026-12-20T23:58:52Z met reden `DAILY_LIMIT_REACHED`. Geregistreerde laatste succesvolle cyclus: 2026-12-16T23:09:04Z. |
| 2. Worker onderzoekt kandidaten | Ja. 1.822 kandidaten cumulatief verwerkt; daglimiet 200/200 op 2026-12-20. |
| 3. Worker ontdekt nieuwe ASIN's | Nee. 0 nieuwe ASIN's vandaag en cumulatief; enige actieve bron is `EVIDENCE_ARCHIVE`; 0 nieuwe kandidaten/technische matches vandaag. |
| 4. Worker vult bewijs aan | Gedeeltelijk: 1.084 cumulatieve `NEEDS_EVIDENCE`-resultaten; dagelijkse 200 eindigden in `NEEDS_EVIDENCE` (o.a. `BRAND_NOT_VERIFIABLE` 460, `MISSING_BRAND` 194, `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART` 123, `NL_DESTINATION_NOT_EVIDENCED` 82, `AMBIGUOUS_MULTIPLE_PART_NUMBERS` 68). Geen nieuw betrouwbaar bewijsrecord toegevoegd. |
| 5. Worker activeert aanbiedingen | Nee. 0 nieuwe ACTIVE vandaag; `production_activation_allowed: false`; `READY_FOR_ACTIVATION: 0`; activaties cumulatief 154 (uit bestaand archief, vóór deze fase). |

Wachtrijstanden: totaal 9.027; `DISCOVERED` 7.628, `NEEDS_EVIDENCE` 1.032 (`awaiting_new_evidence` 1.028; `tries_without_new_evidence` 1.032), `READY_FOR_ACTIVATION` 0, `ACTIVE` 154, `ALREADY_ACTIVE` 198, `REJECTED` 15, `TECHNICAL_MATCH_ACCEPTED` 0, `SOURCE_UNAVAILABLE` 0. Bronnen: `EVIDENCE_ARCHIVE` READY; `SITESTRIPE` (`SITESTRIPE_BATCH_NOT_CONFIGURED`), `CREATORS_API` (`MISSING_ENV`), `SUPPLIER_FEED` (`SUPPLIER_FEED_NOT_CONFIGURED`) en `EXISTING_LINKS` (`EXISTING_LINKS_FILE_NOT_CONFIGURED`) zijn `SOURCE_UNAVAILABLE`.

### Waarom geen activatie en welke toestemming ontbreekt

- Primaire reden: `PRODUCTION_ACTIVATION_DISALLOWED`. `AMAZON_CONTINUOUS_ACTIVATION_ENABLED` staat niet op `true` in de productieomgeving; `production_activation_allowed` is `false`. Dit is een eigenaars-/Render-env-beslissing die niet lokaal of in de repository gezet mag worden.
- Momenteel werkelijk activeerbare kandidaten: **0** (`READY_FOR_ACTIVATION` = 0). Er is dus niets buiten bestaande bevoegdheden geactiveerd.
- Aanvullend ontbreekt een geautoriseerde bron voor nieuwe ASIN-evidence (Creators API-referenties, SiteStripe-batch, leveranciersfeed of bestaand linksbestand). Zonder die bron kan de worker geen nieuwe ASIN's ontdekken of ontbrekend bewijs bij alternatieve ASIN's vinden.

### Gerichte worker-optimalisaties

- Prioriteitsscores worden eenmalig per kandidaat berekend in plaats van bij iedere sorteercomparison (voorkomt herhaalde GSC-set/modelopbouw).
- `READY_FOR_ACTIVATION`-kandidaten met reden `ACTIVATION_DISABLED_BY_POLICY` worden geparkeerd (`awaiting_new_evidence: true`) zolang productieactivering uit staat en verbruiken zo geen daglimiet; zodra `productionActivationAllowed === true` worden ze direct weer selecteerbaar zonder nieuw bewijs.
- Bestaande fingerprint-/`awaiting_new_evidence`-skip, daglimiet 200 en kill-switches zijn ongewijzigd; de daglimiet is niet verhoogd.
- Eén gedeelde `VerifiedOfferRegistry`-resolutie voor NL en DE in `databaseMonitor`.

**Blokkade:** automatische activatie ontbreekt (eigenaar/Render-env) en er zijn 0 READY-kandidaten. Afgerond: volledige meting, worker-optimalisaties, geparkeerde READY-selectie en een concrete lijst van ontbrekende toestemmingen.

## D. Kennisbank en evidence recovery

- Kennisbanktoegang: alleen via de GitHub-integratie (`gel2701/stihl-knowledge-bank-derived`, commit `d042beb0ec04a4ded2bb38bc551706d41735aa2f`), importversie `wave8j-knowledge-v2`; niet lokaal gemount. Inhoud: 4.749 `part_evidence`-records over 1.109 onderdelen; alleen `OEM_PART_NUMBER` (4.107) en `MODEL_COMPATIBILITY` (642). GTIN-, supersession-, servicekit- en listinggebonden bewijs: **0**. Proof-status: 3.029 `UNVERIFIED_SOURCE_FACT`, 1.720 `DOCUMENTARY_CORROBORATION`.
- Gerichte ontbrekende-bewijsmatrix op de bestaande open voorraad (zonder algemene herscan): 1.091 open listings over 728 unieke onderdelen. Blokkerende redenen: `PRODUCT_IDENTITY_EVIDENCE` 1.010 en `PRODUCT_IDENTITY_EVIDENCE_MISSING` 81. Ontbrekende categorieën: listing-MPN/productidentiteit 1.091, modelcompatibiliteitscorroboratie 1.091, marktverzendbewijs 347, merkidentiteit 323. Ontbrekende velden: `PRODUCT_IDENTITY_EVIDENCE` 1.010, `SHIPPING_TO_NL` 347, `LISTING_MPN` 81, `MODEL_COMPATIBILITY_CORROBORATION` 81. Markten: `EBAY_NL` 631, `EBAY_DE` 460. Vijf open onderdelen hebben een documentaire kennisbankmatch (alleen OEM-nummer/modelcompatibiliteit); dat sluit het listing-identiteitsgat niet.
- Uitkomst: 0 statuswijzigingen, 0 nieuwe betrouwbare bewijsrecords, 0 nieuwe `ACCEPT`s. Volledig bewezen zou `ACTIVE` worden, onvolledig blijft `NEEDS_EVIDENCE`, aantoonbaar onjuist `REJECTED`; de bestaande Two-Gate en bewijsregels zijn niet versoepeld en er is niet zelf gecertificeerd op basis van een marketplacevermelding.
- Bewijs: `output/phase133/knowledge_missing_evidence_matrix.json` (per kandidaat: bestaand bewijs, ontbrekende stap, markt, status; geen nieuwe status).

**Blokkade:** de kennisbank bevat geen listinggebonden MPN/model-/GTIN-bewijs en is niet lokaal beschikbaar. Afgerond: gerichte matrix, herkomst- en kennisbankinventarisatie, nul-effect vastgesteld zonder dezelfde scan te herhalen.

## E. Nieuwe leveranciers- en affiliatekanalen

Onderzocht op 2026-12-20 en vastgelegd in `SupplierFeedAdapter` en `output/phase133/supplier_connection_plan.json`. Geen contracten, aanmeldingen, trackinglinks of productobservaties verzonnen; alle adapters staan uit (`activation_allowed: false`, `adapter_ready: false`).

| Programma | Netwerk / ID | Status | Onderbouwing |
|---|---|---|---|
| Simon Profi-Technik (oud) | ADCELL 12457 | `PROGRAM_ENDED` | Programma beëindigd op 2026-03-01. |
| Simon Profi-Technik | AWIN 113884 | `NEEDS_AUTHORIZATION` | Actief merchantprogramma (Affilitizer Active sinds feb 2025; publieke deeplink met `awinmid=113884`), maar geen STIHLDecoder-publisheraccount, contract, geautoriseerde feed-URL of deeplink-template. |
| STIHL DE officiële shop | AWIN 20646 | `FEED_AVAILABLE` | Actief programma (8% CPO, 30 dagen cookie), publiek volledige productfeed CSV/XML + deeplinks, SEM verboden. Publisherautorisatie/feed-URL ontbreken; OEM-onderdelenassortiment, OEM-onderdeelnummers in de feed en NL-levering zijn onbewezen. |
| Schweihofer (DE) | direct | `NEEDS_EVIDENCE` | Sterke STIHL-onderdelencatalogus (o.a. 3.634 originele onderdelen), maar geen actief affiliateprogramma of geautoriseerde feed gevonden. |
| Stegemann (DE) | direct | `NEEDS_EVIDENCE` | STIHL-onderdelenwinkel met artikelnummers, maar geen actief affiliateprogramma of feed gevonden. |
| STIHL UK | AWIN 128489 | `UNSUITABLE` | Officieel programma, niet relevant voor NL/DE-onderdelendekking. |

Resultaat: geen enkele bron is `ACTIVE_AUTHORIZED`; een echte pilot is niet uitgevoerd omdat de vereiste toegangen ontbreken. Het technisch aansluitplan staat klaar in de bestaande adapter: statuswaarden (`ACTIVE_AUTHORIZED`, `FEED_AVAILABLE`, `NEEDS_AUTHORIZATION`, `NEEDS_EVIDENCE`, `PROGRAM_ENDED`, `UNSUITABLE`) en `buildSupplierConnectionPlan()`; activeren vereist eigenaarstoestemming plus publisher-ID, feed-URL en deeplink-template.

**Blokkade:** nieuwe commerciële contracten/aanmeldingen vereisen eigenaarstoestemming. Afgerond: leveranciersonderzoek, gesloten statusclassificatie, adapteruitbreiding en aansluitplan.

## F. SEO- en performanceverbeteringen

### SEO — bestaande pagina's eerst

- GSC-vraag (export 2026-11-02..2026-11-29, query/model-familie-impressies) gekoppeld aan bestaande canonieke fitments, indexeerbare registry (3.843) en productie-buyable snapshot (8.022). Grootste modelfamilies: MS 210 (126 impressies), MS 440 (111), BR 600 (89), MS 200 (75), MS 261 (62), BG 86 (58), MS 201 (58). Top bestaande indexeerbare+koopbare pagina's: #1 `11100849102` (Bus), #2 `96459487734` (O-ring), #3 `11251957200` (Starterpal); top 30 vastgelegd in `output/phase133/seo_top_gsc_buyable_pages.json`.
- Titels van alle 3.843 indexeerbare pagina's: het naambudget binnen de bestaande 80-tekentitel is verhoogd van 9 naar 24 tekens (prefix/partnummer en suffix behouden; totale titel ≤ 80 tekens). Het aantal titels met een afgekapte onderdeelnaam daalt van **2.772 naar 480** (−2.292). Voorbeeld `00006421239`: oud `STIHL 0000 642 1239 Ringkett… — Geschikte Modellen | STIHLDecoder`, nieuw `STIHL 0000 642 1239 Ringkettingwiel .325" 9T — Geschikte Modellen | STIHLDecoder`. Bewijs: `output/phase133/seo_title_impact.json`.
- Meta-descriptions van indexeerbare pagina's met een geverifieerde directe aanbieding noemen nu directe koopmogelijkheden en compatibiliteit, zonder prijs-, voorraad- of verkoopclaims. Geen AI-gegenereerde technische claims toegevoegd; alleen bestaande betrouwbare data (officiële MPN, naam, modellen, sectie).
- 76 pagina's zijn geaudit die alle inhoudelijke gates halen en alleen geblokkeerd zijn door `COHORT_CAPACITY_AVAILABLE` (70 uit fase 130, 6 uit fase 131). Ze staan niet in de indexeerbare registry of sitemap. Het Wave 7-cohortplafond blijft **3.000/3.000**; er is geen eigenaarsautorisatie voor verhoging en dus niets versoepeld of toegevoegd. Bewijs: `output/phase133/seo_cohort_blocked_audit.json`.
- Nieuwe indexeerbare onderdelen: 0; totaal blijft 3.843.

**Blokkade:** uitbreiding van het Wave 7-cohort vereist eigenaarsautorisatie; geen extra eBay-quotum nodig voor de optimalisaties. Afgerond: GSC-prioritering, titel/meta-optimalisatie op bestaande pagina's en cohortaudit.

### Performance — koude eerste paginalading

Zelfde reproduceerbare benchmark (`scripts/phase131a_runtime_benchmark.mjs`) in een schone worktree van HEAD `3ccec37d` met gekopieerde SQLite-database (vóór) en de fase-133-werkboom (na), 3 runs per kant; medianen vergeleken wegens hoge run-to-runvariantie op de gedeelde VM. Ruwe runs: `output/phase133/benchmark_before.json`, `output/phase133/benchmark_after.json`; samenvatting: `output/phase133/benchmark_summary.json`.

| Meting (mediaan 3 runs) | Vóór | Na | Verschil |
|---|---:|---:|---:|
| Koude coverage (`/api/database-monitor/coverage.json`) | 2.836,1 ms | 2.274,0 ms | −562,1 ms (−19,8%) |
| Koude buyable (`/api/database-monitor/buyable-parts.json`) | 1.223,0 ms | 1.027,2 ms | −195,8 ms (−16,0%) |
| Koude `/de/` | 3.664,6 ms | 2.571,0 ms | −1.093,6 ms (−29,8%) |
| Koude `/` | 9,4 ms | 12,0 ms | ruis |
| Startup | 1.372 ms | 1.580 ms | ruis |
| RSS na ready | 185 MB | 186 MB | behouden |
| RSS na eerste pass | 916 MB | 915 MB | behouden |
| VmHWM na eerste pass | 932 MB | 926 MB | −6 MB (geheugenwinst 131A behouden; blijft onder 1.039 MB) |
| Warme buyable | 14,5 ms | 17,6 ms | binnen ruis |
| Warme `/de/` | 6,3 ms | 7,0 ms | binnen ruis |

Doorgevoerde, meetbaar nuttige wijzigingen:
- `EbayOfferJsonStream`: byte-level Buffer-scanner met exacte slice-pariteit (12.045 slices, gelijke hash) en minder stringtoewijzingen.
- `GermanRepositoryEvidence` + `dePilotStats`: één parse en snapshot uit de records voor Duitse repository-evidence/pilotstats; geen dubbele scans.
- `databaseMonitor`: één `VerifiedOfferRegistry`-import voor NL+DE; bestaande Amazon-resolutie gedelegeerd.
- `AmazonContinuousQueue`: selectiescore eenmalig per kandidaat.
- Geen wijziging aan affiliate-data, gates of geheugenstrategie van 131A. De metingen hebben hoge variantie; de genoemde winst is de mediaan van drie runs en geen garantie per individuele aanvraag.

## G. PR's, commits, CI, deployment en daadwerkelijke productiecontrole

- **PR en commits:** PR #469 (`freebuff/phase133-always-on-growth`) met commits `534a1a2f` (hoofdwijziging), `4dece347` (80-tekentitel-fix) en `237797e1` (merge van `main` na gelijktijdige PR #470), squash-merge **`2babdc99378eaa0c080c899001d516a0d870ca26`** om 2026-12-21T00:33Z. Gelijktijdige Fase 133-uitvoering PR #470 was om 00:25:52Z als `7ccb5607` gemerged; onze branch is daarop bijgewerkt en CI is opnieuw gedraaid. Na onze merge is PR #471 (neutrale NL/DE-koopknoppen) als `c92ccfcf` gemerged; de nieuwe titel/meta bleef daarna live (gecontroleerd op `c92ccfcf`).
- **CI:** eerste run op `534a1a2f` faalde op de bestaande `phase54d`-contracttest (titel ≤ 80 tekens); titelbudget aangepast en `phase54d` + `phase133` lokaal 10/10 groen. Run op `4dece347`: 10/10 groen. Na merge met `main` op head `237797e1`: 10/10 groen (quality-gate, 6 contractshards, node-contract-tests, browser-e2e, trust-audit).
- **Render-deploy:** `/api/version` toont `2babdc99378eaa0c080c899001d516a0d870ca26`, `environment: production`, database connected/persistent, `analytics_schema_ready: true` (schema 4), `deployed_at: 2026-12-21T00:36:50.893Z`.
- **Productieverificatie 00:41:50Z (`overall_passed: true`, 0 failures):** `output/phase133/release_469_production_verification.json`. KPI's exact behouden: 18.156 ACTIVE (Amazon 3.600 / eBay 14.556), 8.022 unieke koopbare onderdelen, NL 7.670, DE 4.129; `baseline_retention` 8.022/8.022, 0 ontbrekend; sitemaps NL 4.928 URL's (3.843 onderdelen) en DE 3.392 URL's (2.388 onderdelen), HTTP 200; delta's alle 0. Amazon-status: scheduler aan, `production_activation_allowed: false`, 0 nieuwe ACTIVE, dag 21 dec 15/200 verwerkt, 665 cycli, statuses 7.613 DISCOVERED / 1.047 NEEDS_EVIDENCE / 0 READY / 154 ACTIVE / 198 ALREADY_ACTIVE / 15 REJECTED.
- **Zichtbare SEO-wijziging:** `/onderdeelnummer/00006421239/` toont titel `STIHL 0000 642 1239 Ringkettingwiel .325" 9T — Geschikte Modellen | STIHLDecoder` en meta-description met `Directe koopmogelijkheden en compatibiliteit.`; `11221902900` blijft binnen 80 tekens (`Startkoord 4.5 mm X 93…`), top-pagina's `11100849102` en `96459487734` tonen volledige namen. Bewijs: `output/phase133/production_seo_before.txt` en `production_seo_after.txt`.
- **Routes/headers:** `/`, `/de/`, `/database-monitor/`, `/onderdeelnummer/00006421239/` en `/onderdeelnummer/11221902900/` geven HTTP 200 met afdwingende `Content-Security-Policy`. Redirects: `https://stihldecoder.nl/` 1 hop en `http://www.stihldecoder.nl/` 1 hop naar `https://www.stihldecoder.nl/`; `http://stihldecoder.nl/` blijft 2 hops (bestaande edge-beperking). Geen affiliatelinks geopend.
- **DE-productiecontrole:** `DE_INDEX_APPROVED=true node scripts/de4_production_verification.mjs`: **62/62** checks geslaagd, 0 structurele fouten, 0 open blockers, DE-evidence in sync (00:43:26Z; `output/phase133/release_469_de4_production_verification.json`). `DE_INDEX_APPROVED=true node scripts/de3_launch_readiness.mjs`: **56/56** geslaagd, exit 0, `launch_blocked: false` (00:43:36Z; `output/phase133/release_469_de3_launch_readiness.json`).
- **Registratie:** rapport en coördinatie worden in de aansluitende docs-PR vastgelegd; `docs/RELEASE_MERGE_PROTOCOL.md` krijgt de release-entry voor #469.

## Overzicht geblokkeerde werkstromen

| Werkstroom | Blokkade | Reden | Al afgerond zonder te wachten |
|---|---|---|---|
| A — eBay | Quotum | 120 remaining = 120 reserve; reset 2026-12-21T08:00Z; 0 bruikbare calls | Checkpointinventarisatie (1.014 open), hervatplan 7 batches, quota-audit, 0 calls |
| B — Amazon activatie | Autorisatie + bronnen | `production_activation_allowed: false` (`AMAZON_CONTINUOUS_ACTIVATION_ENABLED` niet gezet); 0 READY; Creators API/SiteStripe/leveranciersfeed ontbreken | Workeranalyse, score-optimalisatie, READY-parking, één registry NL+DE, ontbrekende-toestemmingenlijst |
| C — Kennisbank | Bewijs | Kennisbank heeft alleen OEM-nummer/modelcompatibiliteit (0 GTIN/supersession/listinggebonden); alleen GitHub-integratie | Ontbrekende-bewijsmatrix 1.091 listings / 728 onderdelen; 0 accepts, regels ongewijzigd |
| D — Nieuwe kanalen | Contract/toestemming | Geen `ACTIVE_AUTHORIZED`; 6 programma's onderzocht; publisher-ID/feed/deeplink en eigenaarstoestemming nodig | Statusclassificatie, adapteruitbreiding, technisch aansluitplan, 0 links/contracten |
| E — SEO cohort | Eigenaarsautorisatie | Wave 7-cohortplafond 3.000/3.000; 76 pagina's alleen daarop geblokkeerd | Titels/meta van bestaande pagina's verbeterd, GSC-prioritering en cohortaudit |
| E — Performance | Geen blokkade | Mediaan koude endpointverbeteringen; hoge meetvariantie | Byte-scanner, snapshot-evidence, gedeelde registry, 3-run benchmark |
| Lokaal browser-e2e | Omgeving | Playwright lokaal faalt door ontbrekende `libglib-2.0.so.0` | Overgedragen aan CI `browser-e2e` (groen) |
