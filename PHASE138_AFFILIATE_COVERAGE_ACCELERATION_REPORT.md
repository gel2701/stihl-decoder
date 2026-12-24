# Fase 138 — Affiliate Coverage Acceleration & User Demand Activation

**Uitgevoerd:** 2026-12-23 23:56Z – 2026-12-24 01:17Z
**Productie vóór uitvoering:** `a85136b0b83b28d4337d28570b61dc61d5ee85fb` (productie-instance `15383dce`-basis; 18.409 ACTIVE / 8.227 unieke koopbare onderdelen)
**Productie na uitvoering:** `eb78bdd1389a8c3a46ef7f1056f9e1dff65ff83b` (PR #488, squash; live waargenomen 2026-12-24T01:09:02Z, `/api/version` vastgelegd met `deployed_at` 2026-12-24T01:17:17.554Z; latere productieobservatie `0ddd4b7e2af57ca1e677220029909e83f07ade62`, docs-PR #489 voor de instructievideo van #487, geverifieerd 2026-12-24T01:33:27Z met dezelfde affiliatiecijfers)
**Rapportstatus:** alle onderstaande cijfers zijn gemeten; bewijs onder `output/phase138/**` en `output/phase138/report_metrics.json`.

## 1. Samenvatting

Fase 138 heeft de bestaande openstaande bewijs- en aanbodcapaciteit daadwerkelijk verbruikt zonder nieuwe queue, engine, versoepeling van Two-Gate/bewijsregels, caps of kill-switches en zonder Codex Review.

| Indicator | Voor | Na | Delta |
|---|---:|---:|---:|
| Totaal ACTIVE-aanbiedingen (productie) | 18.409 | **18.788** | **+379** |
| waarvan eBay ACTIVE | 14.809 | **15.188** | **+379** |
| waarvan Amazon ACTIVE | 3.600 | 3.600 | 0 |
| Unieke koopbare onderdelen | 8.227 | **8.373** | **+146** |
| NL-koopbare onderdelen | 7.691 | **7.719** | **+28** |
| DE-koopbare onderdelen | 4.318 | **4.466** | **+148** |
| GSC-top 500 zonder kooplink | 319 | 319 | 0 |
| Archief ACTIVE-rijen (`data/affiliate/ebay_offers.json`) | 12.298 | 12.705 | +407 rijen |
| Archief actieve onderdelen | 5.050 | 5.304 | +254 |
| OPEN needs-evidence-kandidaten | 1.344 (808 onderdelen) | **1.182 (690 onderdelen)** | −162 items / −118 onderdelen |
| Openstaande eBay-checkpoints (eigen selectie) | 202 | **0** | −202 |
| eBay Browse-quotum remaining | 3.600 | 330 | 3.270 verbruikt; reserve 300 intact |

- **Eerste koopmogelijkheden:** 28 nieuwe NL-koopbare onderdelen en 148 nieuwe DE-koopbare onderdelen; 30 onderdelen werden in beide markten tegelijk nieuw koopbaar. Alleen-NL daalde met 2 (3.909→3.907) doordat 2 alleen-NL-onderdelen ook DE-koopbaar werden; alleen-DE steeg van 536 naar 654 (+118).
- **Verdeling eigen groei vs. gelijktijdige fases:** de baseline is gemeten op productiecommit `a85136b0`, inclusief gelijktijdige PR #485/#486 (instructievideo serienummer; affiliate-aantallen ongewijzigd op 18.409/8.227). Tijdens de uitvoering is PR #487 (instructievideo zaagketting, `9186a69e`) gemerged; die wijzigt alleen video/analytics en geen affiliate-aanbiedingen of -aantallen. Onze eigen deploy bevat uitsluitend de add-only import van Fase 138; de volledige +379 ACTIVE / +146 onderdelen is daarom aan deze fase toe te rekenen.
- **Publiek bereikbaar:** 407 archiefrijen geïmporteerd (385 unieke eBay-listings; 22 extra rijen zijn een tweede-marktplaatskopie van dezelfde listing). Daarvan zijn 380 listings op ten minste één marktpagina zichtbaar, 3 onderdrukt als commercieel duplicaat en 2 buiten de bestaande alternatieven-cap; 0 nieuwe listings zijn onverklaard niet bereikbaar. Productieverificatie: 343/343 pagina's geslaagd, 445/445 verwachte vermeldingen gedekt (439 zichtbaar + 3 commercieel duplicaat + 3 alternatieven-cap), 896 eBay-ankers met 0 host-, tracking-, badge-, leverings- of duplicaatfouten.

## 2. Voorbereiding en baseline

- `AGENTS.md`, `docs/AGENT_COORDINATION.md`, `docs/RELEASE_MERGE_PROTOCOL.md` en `PHASE137_MACHINEGARAGE_SMART_MAINTENANCE_REPORT.md` gelezen. Eerstvolgende vrije fase: **138**. Geen openstaande eigen batch, lock of workflow in uitvoering bij start.
- Productiebaseline opnieuw gemeten (`output/phase138/buyable_before.json`, `coverage_before.json`, `version_before.json`, `archive_before_summary.json`, `quota_at_start.json`): 18.409 ACTIVE (Amazon 3.600 / eBay 14.809), 8.227 unieke koopbare onderdelen, NL 7.691, DE 4.318, beide 3.782, alleen-NL 3.909, alleen-DE 536; GSC-top 500 zonder kooplink 319; indexeerbaar 3.843; archief 12.298 ACTIVE / 5.050 actieve onderdelen (NL-marktplaats 7.339, DE 4.959).
- Open ledger: 1.344 OPEN needs-evidence-kandidaten (808 unieke onderdelen). Open checkpoints: 202 (Fase 132/134-selectie); daarnaast 420 Priority-D-fallbackonderdelen geselecteerd via bestaande `scripts/phase132_growth_selection.mjs` met nieuwe optie `--extra-checkpoints`.
- eBay Browse-quotum bij start: 3.600 remaining (1.400/5.000, reset 2026-12-24T08:00Z, 0× 429/blocked). Bestaande veiligheidsreserve 300 aangehouden; er zijn geen parallelle conflicterende batches gestart.

## 3. Evidence recovery

### 3.1 Bestaande kandidaten en kennisbank

Prioritering in `scripts/phase138_ledger_evidence_recovery.mjs` volgt de bestaande volgorde: onderdelen zonder enige koopmogelijkheid → onderdelen zonder koopmogelijkheid in de betreffende markt → GSC-prioriteit → aantoonbare Machinegarage/Parts Watch-vraag → reeds gedeeltelijk betrouwbaar bewijs. De bestaande `ReviewEvidenceBatch`/`EbayHighVolumeEngine` en registry zijn hergebruikt; bewijs werd niet opnieuw opgevraagd als het vers in de registry stond.

- **Kennisbankoverlap** (`output/phase138/knowledge_evidence_overlap.json`): van de 1.344 open kandidaten hebben 47 onderdelen kennisbank-evidence (282 records: 4.749 records/1.109 onderdelen in de lokale bundle). 5 onderdelen hebben aanvullende documentaire fitments (37 records). Er zijn **0 listing-gebonden GTIN-/alternatief-feiten**, dus 0 automatische ACCEPT/REJECT en 0 statuswijzigingen op grond van de kennisbank alleen. Ontbrekend bewijs blijft OPEN met bestaande `next_evidence_step`; niets is afgeschreven.

### 3.2 Ledger-recovery (2 passes)

| Pass | Kandidaten | Netwerk-getItems | Registry-hergebruik | ACCEPT-aanbiedingen | ACCEPT-onderdelen | Engine-REJECT | Item unavailable |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 (volledige ledger na live review-import) | 1.421 | 382 (388 requests) | 1.033 | 316 | 225 | 7 | 6 |
| 2 (na expansie-review-import) | 1.243 | 108 (118 requests) | 1.125 | 55 | 28 | 6 | 10 |
| **Totaal** | — | **490** | **2.158** | **371** | **253 (0 overlap)** | **13** | **16** |

- Geen search-fallbacks; geen gedeferred getItems. Quotumverloop recovery 1: 2.760→2.230; recovery 2: 450→340.
- **Ledger-afhandeling:** alleen een engine-REJECT met bewezen conflict wordt `REJECTED`; een bewezen ACCEPT wordt na import `RECOVERED` (`PHASE138_EVIDENCE_ACCEPTED`); ontbrekend bewijs blijft `OPEN`.
- **Review-registratie:** 261 REVIEW-kandidaten uit 66 live-onderdelen zijn via de bestaande review-ledger-import geregistreerd: 222 nieuwe OPEN-entries en 39 bestaande entries bijgewerkt (live 77 nieuw/13 bijgewerkt; expansie deel 1 92/5; expansie deel 2 53/21).
- **Eindstand ledger:** 2.227 totaal: **1.182 OPEN** (690 unieke onderdelen), **977 RECOVERED**, **68 REJECTED**. Van de 1.344 baseline-kandidaten zijn 282 RECOVERED, 3 REJECTED en 1.059 nog OPEN. Van de 222 nieuwe review-kandidaten zijn 89 RECOVERED, 10 REJECTED en 123 nog OPEN. Ten opzichte van de baseline is het aantal OPEN-kandidaten met 162 gedaald en het aantal unieke open onderdelen met 118, ondanks de 222 nieuw geregistreerde kandidaten.
- **Restblokkades open kandidaten** (gemeten in recovery 2): productidentiteit/MPN-bewijs ontbreekt (1.180 kandidaat-meldingen), tegenstrijdige MPN (6), verzending niet bevestigd (1), DE-affiliatelink niet beschikbaar (1). Dit zijn geen afwijzingen; ze blijven OPEN voor gerichte bewijsaanvulling.

## 4. Live eBay-uitvoering

Alle runs gebruikten de bestaande `scripts/phase132_ebay_acquisition.mjs` met vooraf geselecteerde checkpoints, batchgrootte ≤ 200, reserve 300 en sequentiële batches. Bestaande ACTIVE-aanbiedingen zijn niet gewijzigd of verwijderd.

| Run | Onderdelen | Calls | ACCEPT (aanb./onderdelen) | REVIEW-onderdelen / kandidaten | Engine-REJECT | NO_LISTING_FOUND |
|---|---:|---:|---:|---:|---:|---:|
| Open checkpoints (batch 1) | 200 | 844 (800 search + 44 getItem) | 29 / 29 | 26 / 90 | 48 | 97 |
| Resterende 2 open checkpoints | 2 | 8 | 0 / 0 | 0 / 0 | 0 | 2 |
| Expansie Priority D deel 1 | 200 | 831 (800 search + 31 getItem) | 23 / 23 | 14 / 97 | 33 | 130 |
| Expansie Priority D deel 2 | 200 | 857 (800 search + 57 getItem) | 42 / 42 | 26 / 74 | 62 | 70 |
| Expansie Priority D deel 3 | 20 | 82 | 2 / 2 | 0 / 0 | 6 | 12 |
| **Totaal** | **622** | **2.622** | **96 / 96** | **66 / 261** | **149** | **311** |

- **Checkpoints:** 202/202 open checkpoints afgerond (200 in batch 1, de laatste 2 apart) en 420/420 expansiecheckpoints afgerond in drie runs (200+200+20); **0 open checkpoints** over in de eigen selecties. Broncheckpoints en live bewijs staan onder `output/phase138/live/`, `expansion_live*`, `live_remaining/` en `expansion_checkpoints/`.
- **Quotum:** 3.600 remaining bij start; 2.760 na de eerste live-run; 2.230 na recovery 1; 1.400 na expansie deel 1; 540 na deel 2; 460 na deel 3; 450 na de 2 resterende checkpoints; 340 na recovery 2; eindmeting **330 remaining** (4.670/5.000, reset 2026-12-24T08:00Z, 0× 429, geen blokkade). De reserve van 300 is gerespecteerd.
- **Calls en overhead:** 3.112 productieve netwerkcalls (2.622 live + 490 recovery). De quotumdelta is 3.270; het verschil van 158 calls bestaat uit een dubbel gestarte recoverypoging (109 handmatige calls + een afgebroken timeoutpoging) en snapshot-afronding. Deze overhead is niet als bewijsresultaat geteld.

## 5. Import en commerciële validatie

### 5.1 Add-only imports

Beide imports via bestaande `scripts/phase134_import_ebay.mjs` / `MeasuredOfferImporter`, productie-first, add-only, zonder wijziging van bestaande ACTIVE-aanbiedingen.

| Import | Gemeten aanbiedingen | Classificatie | Toegevoegd | Overgeslagen | Gate-afwijzingen / conflicten |
|---|---:|---|---:|---:|---:|
| 1 (live + recovery 1) | 345 | 251 `PART_ALREADY_BUYABLE` (41 `extra_offer_slot_filled`) + 94 `READY_TO_ACTIVATE` | 291 | 13 duplicaten | 0 / 0 |
| 2 (expansie + recovery 2) | 122 | 122 `READY_TO_ACTIVATE` | 116 | 6 duplicaten | 0 / 0 |
| **Totaal** | **467** | **407 rijen geïmporteerd** | **407** | **19** | **0 / 0** |

- Archief: 12.298→12.589→**12.705** ACTIVE; NL-marktplaats 7.339→7.390→**7.406**; DE-marktplaats 4.959→5.199→**5.299**; actieve archiefonderdelen 5.050→5.224→**5.304** (+254).
- Verwachte nieuwe productieonderdelen uit de imports: 66 (import 1) + 80 (import 2) = 146; dat komt exact overeen met de gemeten productiegroei van 8.227→8.373 (+146).

### 5.2 Commerciële validatie (`output/phase138/commercial_validation.json`)

Alle 407 geïmporteerde rijen (312 unieke onderdelen; 67 NL-rijen / 340 DE-rijen) zijn read-only gevalideerd; niets is afgewezen:

- **Productidentiteit:** 402× `EXACT_MPN` + 5× `EXACT_PART_NUMBER_WITH_CORROBORATION`; 407/407 met identiteitscorroboratie in het bewijs.
- **Onderdeelnummer:** 407/407 canoniek 11-cijferig catalogusonderdeel (`data/parts_catalog.json`).
- **Compatibiliteit:** uitsluitend de bestaande engine-uitkomst (Two-Gate) is overgenomen; er zijn geen extra modelcompatibiliteitsclaims toegevoegd.
- **Origineel/aftermarket:** 92 rijen met STIHL/Viking-merk, 1 met "Genuine" en 3 met een aftermarket-merk; 311 rijen hebben geen merkenveld. Dat laatste is gelijk aan de bestaande archiefpraktijk (3.645 van de 12.298 bestaande ACTIVE-rijen hadden een leeg merk). De UI kent het label "Origineel STIHL" alleen toe bij een STIHL-merk/classificatie; deze rijen krijgen geen OEM-claim.
- **Marktgeschiktheid:** 407/407 hebben minimaal één bevestigde leveringsmarkt (`SHIPS_TO_NL_CONFIRMED` 229 rijen; `SHIPS_TO_DE_CONFIRMED` 216 rijen).
- **Affiliateparameters:** 407/407 met juiste host (`ebay.nl`/`ebay.de`), `campid=5339245312` en het juiste `mkrid`; op de live pagina's 896 ankers met geldige `customid`-attributie, 0 fouten.
- **Publieke bereikbaarheid:** zie §8; 0 gate-afwijzingen, 0 conflicten, 0 niet-toegestane claims.

## 6. Amazon Activation-First

Gemeten via het bestaande productie-endpoint `/intern/amazon-continuous` (read-only, met beheerderssleutel) en de buyable/coverage-snapshots; er zijn geen Amazon-API-calls gedaan en geen aanbiedingen geactiveerd.

- **Wachtrij bij start** (`output/phase138/amazon_continuous_before.json`): 9.027 kandidaten — DISCOVERED 7.028, NEEDS_EVIDENCE 1.625, READY_FOR_ACTIVATION **0**, ACTIVE 154, ALREADY_ACTIVE 198, REJECTED 22. Daglimiet 200/200 verbruikt, 0 nieuwe ACTIVE in 7 dagen, `production_activation_allowed: false`, scheduler aan, niet gepauzeerd/gekilld.
- **Bronnen:** SiteStripe, Creators API, leveranciersfeed en bestaande links staan alle op `SOURCE_UNAVAILABLE` (ontbrekende env/credentials). De 318 archief-READY-kandidaten zijn allemaal al gedekt; er zijn 0 ongebruikte READY-kandidaten.
- **Na afloop** (productieverificatie 01:17Z en hercontrole 01:33Z op `0ddd4b7e`): wachtrij nog steeds 9.027, READY 0, ACTIVE 154 (onveranderd), ALREADY_ACTIVE 198; NEEDS_EVIDENCE 1.659→1.664, DISCOVERED 6.993→6.988, REJECTED 23, dagverwerking 30→40/200. De verschuiving DISCOVERED→NEEDS_EVIDENCE/REJECTED is het gevolg van de gelijktijdige eigen Amazon-scheduler (dagcyclus), niet van Fase 138; Amazon-productie-ACTIVE bleef 3.600 en `production_activation_allowed` bleef `false`.
- **Blokkade:** geen geautoriseerde Creators/SiteStripe/leveranciersbronnen en geen activatieautorisatie; 0 nieuwe ASIN's/READY/ACTIVE. Niet versoepeld.

## 7. Bol.com en Awin

Read-only controle van omgeving en bestaande `SupplierFeedAdapter`-capabilities (`output/phase138/partner_access_and_demand.json`); 0 netwerkcalls, 0 trackinglinks gemaakt, 0 activaties.

- **Bol.com (Site ID 1573864):** adapter `NEEDS_AUTHORIZATION`, `authorized: false`, API- en feedtoegang niet bevestigd. `BOL_CLIENT_ID`, `BOL_SECRET`, `BOL_AFFILIATE_SITE_ID`, `BOL_SITE_ID` en `BOL_API_KEY` zijn niet ingesteld. Geen Marketing Catalog API-, Reporting API- of productfeedtoegang; geen pilot.
- **Simon Profi-Technik (Awin 113884):** `NEEDS_AUTHORIZATION`, `authorized: false`, geen publisher-account, contracttoestemming, geautoriseerde feed-URL of deeplink-template; `AWIN_API_TOKEN`, `AWIN_PUBLISHER_ID` en `AWIN_FEED_URL` zijn niet ingesteld. Geen pilot van 100 onderdelen.
- **Overige programma's:** Simon ADCELL 12457 is beëindigd; STIHL DE Awin 20646 heeft publiek een feed maar `authorized: false` en geen feed-URL/publisher-toestemming; Schweihofer/Stegemann staan op `NEEDS_EVIDENCE`; STIHL UK is `UNSUITABLE`. **Blokkade:** eigenaarstoestemming/contract, publisher-account, feed-URL, deeplink-template en API-credentials ontbreken.

## 8. Machinegarage User Demand

Gemeten uit productie-analytics (`output/phase138/analytics_at_start.json`, gegenereerd 2026-12-23T23:56:30Z; samengevat in `partner_access_and_demand.json`).

| Signaal | Waarde |
|---|---:|
| Toegevoegde machines | 0 |
| Opgeslagen onderdelen | 0 |
| Gevolgde onderdelen (Parts Watch) | 0 |
| Parts Watch eerste beschikbaarheid / aanbiedingen | 0 / 0 |
| Afgerond onderhoud | 0 |
| Affiliateklikken vanuit Machinegarage | 0 |
| Terugkerende bezoekers | 4 |
| Passport-weergaven / onderhoudsdeelklikken | 159 / 3 |

- **User Demand:** `NO_PRODUCTION_DEMAND_YET`, 0 gededupliceerde signalen, 0 unieke onderdelen/modellen, 3 ongeldige/onbekende rijen overgeslagen (consent-gated; test/bot/automatisering uitgesloten). De bestaande prioritering blijft neutraal; er is geen frontendwijziging nodig of gedaan.
- **Affiliateklikken:** startmeting 2.901 echte kliks (2.861 Amazon / 40 eBay) tegenover 2.897 in Fase 137; dit verschil is gelijktijdig organisch verkeer en niet aan deze fase toegerekend.

## 9. Productieverificatie en publieke bereikbaarheid

Uitgevoerd met `scripts/phase138_production_verify.mjs` (read-only; 0 affiliatelinks geopend, 0 databaseschrijvingen): eerst op productiecommit `eb78bdd1` (2026-12-24T01:17Z) en na aanscherping van de verklaring voor bestaande onderdrukkingsregels opnieuw op productiecommit `0ddd4b7e` (2026-12-24T01:33:27Z, `deployed_at` 01:33:14Z). `output/phase138/production_verification.json`: **`overall_passed: true`**, **0 failures**, 343/343 pagina's; affiliatiecijfers identiek op beide commits.

- **Productie:** `/api/version` environment `production`, database connected en persistent (schema 4). Sitemaps: NL 3.843 / DE 2.394 unieke onderdeelpagina's, consistent met coverage; indexeerbaar 3.843 ongewijzigd.
- **Baselinebehoud:** 8.227/8.227 baseline-onderdelen aanwezig; geen KPI gedaald; Amazon- en eBay-coverage gelijk aan buyable-snapshot.
- **Nieuwe aanbiedingen:** 407/407 archiefrijen ACTIVE met correcte host, campid en mkrid; 0 zonder bevestigde leveringsmarkt.
- **Paginacontrole:** 343/343 pagina's geslaagd (alle NL- en DE-pagina's met nieuwe aanbiedingen); 445/445 verwachte vermeldingen gedekt: 439 zichtbaar, 3 onderdrukt als commercieel duplicaat (bestaande `sameCommercialEbayOffer`-regel na bestaande merkprojectie) en 3 buiten de bestaande alternatieven-cap (maximaal 3 compacte alternatieven naast de primaire aanbieding). Op distincte listings: 385 gecontroleerd; 380 op ten minste één marktpagina zichtbaar, 3 commercieel duplicaat, 2 buiten de alternatieven-cap; **0 onverklaard niet bereikbaar**.
- **Kwaliteit op pagina's:** 896 eBay-ankers; 0 verkeerde host, 0 ongeldige tracking, 0 ontbrekende marktplaatsbadge, 0 niet-leverbare links, 0 commerciële duplicaatparen zichtbaar.
- **Verklaring productieteller 379 vs. 407 archiefrijen:** 22 rijen zijn een tweede-marktplaatskopie van dezelfde eBay-listing (385 unieke listings); daarnaast verhoogden 28 archiefrijen de productie-ACTIVE-teller niet doordat de persistente productiestore (die 2.511 ACTIVE-records buiten het repo-archief bevat) bestaande records samenvoegt. De productieteller (+379) en het aantal zichtbare nieuwe listings (380) verschillen daardoor met 1; dit is geen niet-bereikbare listing.

## 10. Succesindicatoren

| Indicator | Gemeten resultaat |
|---|---|
| Nieuwe ACTIVE-aanbiedingen (productie) | **+379** (18.409→18.788; eBay 14.809→15.188, Amazon onveranderd) |
| Archief toegevoegd | 407 rijen (385 unieke listings; 0 gate-afwijzingen/conflicten) |
| Nieuwe unieke koopbare onderdelen | **+146** (8.227→8.373) |
| Eerste NL-koopmogelijkheden | **+28** (7.691→7.719) |
| Eerste DE-koopmogelijkheden | **+148** (4.318→4.466); 30 onderdelen nieuw in beide markten |
| Extra GSC-prioriteitsdekking | 0 (GSC-top 500 zonder kooplink 319→319; geen enkele kandidaat uit de top 500 kwam erbij) |
| Automatisch aangevuld bewijs | 490 netwerk-getItems + 2.158 registry-hergebruik; 371 ACCEPT-aanbiedingen (253 onderdelen) uit ledger-recovery; 0 statuswijzigingen puur uit niet-listing-gebonden kennisbankfeiten |
| Afgehandelde NEEDS_EVIDENCE-kandidaten | baseline: 285 van 1.344 (282 RECOVERED, 3 REJECTED); totaal ledger OPEN 1.344→1.182 (808→690 onderdelen) ondanks +222 nieuwe review-kandidaten |
| Publiek bereikbare nieuwe koopmogelijkheden | 380 zichtbare nieuwe listings op 343 pagina's; 445/445 vermeldingen gedekt; 0 fouten |
| API-calls per nieuw koopbaar onderdeel | **21,3 productieve calls** (3.112/146); 22,4 inclusief 158 overhead (3.270/146) |
| API-calls per nieuw ACTIVE-aanbod | 8,2 productieve calls (3.112/379); 8,6 quotum-calls |
| Affiliate-coverage voor → na | ACTIVE 18.409→18.788; unieke koopbare onderdelen 8.227→8.373; eBay store-unieke onderdelen 6.891→7.068; NL 7.691→7.719; DE 4.318→4.466; beide 3.782→3.812; archief ACTIVE 12.298→12.705 |

## 11. Release en quality gates

- **Lokale checks:** `npm run test:gate` groen (7/7), `node --check` op alle nieuwe/aangepaste scripts, `git diff --check` groen. Geen Codex Review aangevraagd of uitgevoerd.
- **PR #488** (`freebuff/phase138-coverage-acceleration`): eerste head `2de22ddb`, CI-run `51477387089` 10/10 groen. Omdat `main` tijdens de run naar `9186a69e` (#487) ging en de branch strikte up-to-date-checks heeft, is `main` gemerged in de branch (head `4cba902b`), opnieuw CI-run `51478465338` 10/10 groen (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests`, `trust-audit`, `browser-e2e`), daarna squash-merge **`eb78bdd1389a8c3a46ef7f1056f9e1dff65ff83b`**.
- **Render-deploy:** productie `/api/version` commit `eb78bdd1`, environment production, database persistent; live verificatie 01:17Z geslaagd.
- **Tweede PR (docs/rapport):** deze rapportregistratie, de aangescherpte read-only productieverificatie (gebruikt de bestaande productie-functies `selectPublishableEbayOffer` en `consolidateOffersForDisplay` om onderdrukking door bestaande regels exact te verklaren) en de bijgewerkte metrics staan in de aansluitende docs-PR; registratie in `docs/AGENT_COORDINATION.md` en `docs/RELEASE_MERGE_PROTOCOL.md`. De productieobservatie `0ddd4b7e` (docs-PR #489 van Agent 2) wijzigt geen affiliate-aanbiedingen of -aantallen.

## 12. Blokkades en restwerk

- **Geen Bol.com/Awin-toegang:** zie §7; vereist eigenaarstoestemming, publisher-account, feed-URL, deeplink-template en API-credentials. Geen pilot uitgevoerd.
- **Amazon:** geen Creators/SiteStripe/leveranciersreferenties en `production_activation_allowed: false`; 0 READY; 318 archief-READY allemaal gedekt. Geen nieuwe ASIN's/ACTIVE.
- **User Demand:** nog geen echte productievraag (`NO_PRODUCTION_DEMAND_YET`); prioritering blijft neutraal tot consent-gated signalen binnenkomen.
- **eBay-capaciteit:** eindstand 330 remaining (reserve 300 intact; reset 2026-12-24T08:00Z). Verdere live runs vereisen een nieuwe quotumcontrole en dezelfde reserve/batchregels. Open ledger 1.182 (690 onderdelen) wacht op listing-gebonden bewijs (o.a. productidentiteit/MPN, verzending, DE-affiliatelink).
- **Kennisbank:** niet-listing-gebonden feiten kunnen zonder listing-relatie geen ACCEPT opleveren; bronuitbreiding blijft nodig (B13).

## 13. Bewijsbestanden

- Metrics: `output/phase138/report_metrics.json`; productieverificatie: `output/phase138/production_verification.json`; commerciële validatie: `output/phase138/commercial_validation.json`; partner/User Demand: `output/phase138/partner_access_and_demand.json`.
- Voor/na: `buyable_before.json`, `buyable_after.json`, `coverage_before.json`, `coverage_after.json`, `version_before.json`, `version_after.json`, `archive_before_summary.json`, `quota_at_start.json`, `quota_after.json`.
- Live runs: `live/`, `expansion_live/`, `expansion_live2/`, `expansion_live3/`, `live_remaining/` (inclusief checkpoints, batches, run stores en `ebay_acquisition.json`); selecties: `open_checkpoint_selection.json`, `expansion_selection*.json`, `remaining_selection.json`, `expansion_checkpoints/`.
- Recovery/ledger: `ledger_recovery.json`, `ledger_recovery2.json`, `recovery/`, `review_ledger_import*.json`, `ledger_reconcile*.json`, `ledger_decisions*.json`.
- Imports: `ebay_import_receipt.json`, `ebay_import_receipt_expansion.json`, `import/`, `import_expansion/`.
- Scripts: `scripts/phase138_ledger_evidence_recovery.mjs`, `scripts/phase138_apply_ledger_decisions.mjs`, `scripts/phase138_production_verify.mjs`, `scripts/phase138_report_metrics.mjs`, `scripts/phase138_commercial_validation.mjs`; uitgebreid: `scripts/phase132_growth_selection.mjs` (`--extra-checkpoints`).
