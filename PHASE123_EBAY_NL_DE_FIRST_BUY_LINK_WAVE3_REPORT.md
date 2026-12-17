# Fase 123 — eBay NL + DE First Buy-Link Expansion, Wave 3

**Periode:** 17 december 2026 (UTC)
**Productie:** `https://www.stihldecoder.nl` (Render)
**Productiecommit:** `bb4833521ad41db434ec0acfafa0a35310bac736` (PR #435; hoofdrun PR #433 → `875d0690f9103d60b9b480e5665eb7150eb5f386`)
**Repository:** `gel2701/stihl-decoder`
**Status:** afgerond; 38 nieuwe ACTIVE eBay-aanbiedingen (22 eBay.nl + 16 eBay.de), 16 nieuwe eerste DE-koopmogelijkheden en 13 nieuwe eerste gecombineerde koopmogelijkheden live op productie.

## 0. Uitkomst in één alinea

De 828 REVIEW-aanbiedingen (261 onderdelen) uit Fase 122 zijn per bestemmingsland opnieuw geëvalueerd met de bestaande evidence-registry (389 hergebruikt, 60 gerichte `getItem`-aanvragen): 0 nieuwe ACCEPT, 821 blijven NEEDS_EVIDENCE, 7 bewezen REJECT; 821 hebben bevestigd NL-bewijs en 53 bevestigd DE-bewijs. Van de nieuwe werkvoorraad van 650 onderdelen (500 P0 + 150 P1; 250 niet gestart wegens quotumreserve) zijn 108 onderdelen in 5 batches van maximaal 25 verwerkt met bestaande `searchPartSummariesForDelivery`-zoekopdrachten per marktplaats en bestemmingsland. Dat leverde 46 ACCEPT-aanbiedingen (27 eBay.nl, 19 eBay.de) op. Add-only zijn 38 nieuwe ACTIVE-aanbiedingen geïmporteerd (22 eBay.nl + 16 eBay.de; 13 nieuwe onderdelen + 25 extra aanbiedingen op al koopbare onderdelen). **De eerste NL-koopmogelijkheden bleven gelijk (0 nieuw; NL-dekking bleef 7.604), de eerste DE-koopmogelijkheden groeiden met 16 en de eerste gecombineerde koopmogelijkheden met 13.** De productiecontrole na deploy is 38/38 groen: alle 16 eerste DE-links staan op de DE-pagina, DE-only aanbiedingen verschijnen niet als directe NL-kooplink en de NL-badge is niet meer actief op zoekfallbacklinks. Amazon.nl en Amazon.de zijn ongewijzigd (3.600 ACTIVE / 2.180 onderdelen).

## 1. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Actuele eBay-quota vóór/na | Fase-start 640 resterend (limiet 5.000, gebruikt 4.360, reset `2026-12-17T08:00:00Z`); eerste live call 610; na hoofdrun **130** (4.870 gebruikt; 480 calls volgens clientregistratie); NL-herstel apart waargenomen 100 → **90** (1 extra Browse search-request). Geen HTTP 429; reserve van 120 calls niet aangesproken |
| REVIEW-kandidaten opnieuw geëvalueerd | 828 aanbiedingen / 261 onderdelen (Fase 122 REVIEW-voorraad) |
| REVIEW → ACCEPT | 0 |
| Kandidaten met aanvullend verzendbewijs NL | 821 van 828 bevestigd NL-leverbaar; 53 bevestigd DE-leverbaar; 60 nieuwe `getItem`-aanvragen, 389 uit bestaande registry hergebruikt; 821 NEEDS_EVIDENCE, 7 REJECT |
| Kandidaten met aanvullend verzendbewijs DE | 53 van 828 bevestigd DE-leverbaar; per aanbieding afzonderlijk vastgelegd in `shipping_de_decision` / `shipping_de_evidence` |
| Nieuwe onderdelen onderzocht | 108 (58 P0 + 50 P1; 17 P0-slots DEFERRED_QUOTA binnen de veilige reserve) |
| Nieuwe batches | 5 batches van maximaal 25 (3 × P0, 2 × P1) |
| Browse API-calls | 480 in de hoofdrun: 60 review-`getItem` + 51 vervangen eerste P0-poging + 332 search + 37 `getItem`; daarnaast 1 gerichte NL-herstelsearch |
| Calls per onderdeel | 3,42 Browse-calls per onderzocht nieuw onderdeel (369 valid acquisition calls / 108) |
| Nieuwe ACCEPT-aanbiedingen eBay.nl | 27 |
| Nieuwe ACCEPT-aanbiedingen eBay.de | 19 |
| Nieuwe ACTIVE eBay.nl | 22 (archief 7.094 → 7.116) |
| Nieuwe ACTIVE eBay.de | 16 (archief 4.034 → 4.050) |
| **Nieuwe eerste NL-koopmogelijkheden** | **0** (NL was al 7.604; geen nieuwe NL-onderdelen gevonden; bestaande NL-dekking hersteld) |
| **Nieuwe eerste DE-koopmogelijkheden** | **16** |
| **Nieuwe eerste gecombineerde koopmogelijkheden** | **13** (unieke nieuwe onderdelen; 16 eerste DE-links waarvan 13 onderdelen nog in geen van beide landen koopbaar waren) |
| Alleen NL koopbaar | 3.845 (was 3.848) |
| Alleen DE koopbaar | 13 (was 0) |
| Beide landen koopbaar | 3.759 (was 3.756) |
| Geen van beide landen koopbaar | 10.863 (was 10.876) |
| Totale unieke koopbare onderdelen NL | **7.604** (was 7.604) |
| Totale unieke koopbare onderdelen DE | **3.772** (was 3.756; +16) |
| Totale unieke koopbare onderdelen gecombineerd | **7.617** (was 7.604; +13) |
| Totale ACTIVE eBay | 13.734 productiesnapshot (was 13.712; archief 11.166 ACTIVE; 6.145 unieke eBay-onderdelen) |
| Totale ACTIVE Amazon | 3.600 (2.180 unieke onderdelen; NL 1.638 / DE 1.962; ongewijzigd) |
| Nieuwe GSC-modeldekking | 13 nieuwe onderdelen over 14 modelfamilies, zie §5 |
| Productiepagina's NL gecontroleerd | 38 NL-onderdeelpagina's HTTP 200 met onderdeelnummer, campagne `5339245312` en bevestigde directe kooplink; 38/38 PASS |
| Productiepagina's DE gecontroleerd | 38 DE-pagina's HTTP 200; 16/16 verwachte DE-kooplinks zelf zichtbaar met item-ID en campagne; 0 niet-DE-leverbare aanbiedingen als directe DE-kooplink; 38/38 PASS |
| Bestaande ACTIVE behouden | Ja: archief add-only 38 toegevoegd / 0 bijgewerkt; herstel 1 bestaand record bijgewerkt (0 toegevoegd); Amazon 3.600 ongewijzigd; alle bestaande NL- en DE-dekking behouden (NL 7.604) |
| CI-status | Groen: PR #435 10/10 checks (quality-gate, 6/6 contractshards, node-contract-tests, trust-audit, browser-e2e); PR #433 eveneens groen |
| PR-nummer | #433 (hoofdrun), #435 (NL-gate, badgefix en NL-herstel; vervangt gesloten #434 na rebase op `main`) |
| Productiecommit | `bb4833521ad41db434ec0acfafa0a35310bac736` |

Toelichting quota: tussen fase-start (640) en review-start (610) zijn 30 calls verbruikt die niet in de Fase 123-clientregistratie zijn geboekt; de hoofdrun verbruikte aantoonbaar 480 calls (610 → 130). Tijdens/vóór het NL-herstel daalde de externe teller naar 100; de herstelclient deed exact 1 Browse search-request en de teller na afloop was 90. Er zijn daarna geen live calls meer uitgevoerd wegens de aangehouden reserve.

## 2. Nulmeting, eindmeting en productiecontrole

| Moment | Amazon ACTIVE | eBay ACTIVE | Unieke koopbare NL | Unieke koopbare DE | Gecombineerd | Alleen NL | Alleen DE | Beide | Geen van beide |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Voor (productiecommit `9c17893b6fb48a637de4295b24630a724fc5e9e1`) | 3.600 | 13.712 | 7.604 | 3.756 | 7.604 | 3.848 | 0 | 3.756 | 10.876 |
| Na deploy `bb483352` | **3.600** | **13.734** | **7.604** | **3.772** | **7.617** | **3.845** | **13** | **3.759** | **10.863** |

- Productie `/api/version` bevestigd op `bb4833521ad41db434ec0acfafa0a35310bac736`; buyable-snapshot en `database-monitor/coverage.json`: 13.734 eBay ACTIVE / 6.145 onderdelen (EBAY_NL 8.958, EBAY_DE 4.776), Amazon 3.600 / 2.180, totaal 17.334 ACTIVE-aanbiedingen.
- De productiecontrole is uitgevoerd met `scripts/phase123_verify_production.mjs`; volledige resultaten in `output/phase123/production_checks.json`.
- De 38 nieuwe archiefrecords zijn na deploy zichtbaar volgens verwachte landdekking; de productiestore telt 22 extra ACTIVE-aanbiedingen (13.712 → 13.734) omdat 16 van de 38 archiefrecords in de productiestore al als bestaande ACTIVE-record aanwezig waren en daar niet als nieuwe telling verschijnen. Alle 38 nieuwe aanbiedingen zijn afzonderlijk op productie gecontroleerd.

### 2.1 Live paginacontrole na deploy

| Controle | HTTP | Resultaat |
|---|---:|---|
| 38 × `/onderdeelnummer/<part>/` | 200 | 38/38 bevatten het juiste onderdeelnummer en campagne; 20 van de 23 NL-leverbare nieuwe aanbiedingen staan zelfstandig zichtbaar als directe kooplink (de overige 3 zijn extra aanbiedingen op al koopbare onderdelen en hebben een andere directe eBay-link primair); 0 DE-only aanbiedingen als directe NL-kooplink; 0 onterechte NL-badge |
| 38 × `/de/ersatzteil/<part>/` | 200 | 38/38 HTTP 200; 16/16 verwachte eerste DE-kooplinks zelfstandig zichtbaar met item-ID en `campid=5339245312`; 0 niet-DE-leverbare aanbiedingen als directe kooplink |
| Herstel `00001903421` (`v1|306099451117|0`) | 200 | NL- en DE-pagina tonen de aanbieding; beide leveringsbewijzen (`ships_to_nl: true`, `ships_to_de: true`) bevestigd; NL-dekking terug op 7.604 |
| Buyable-snapshot / coverage | 200 | NL 7.604, DE 3.772, gecombineerd 7.617; `neither` 10.863 |

De 3 extra NL-aanbiedingen die niet zelfstandig primair zichtbaar zijn (`00001303307`, `00003591210`, `00006642402`) zijn geldig geïmporteerde extra aanbiedingen op onderdelen die al een directe kooplink hadden; hun NL-pagina bevat een directe eBay-kooplink en campagne. Alle 38 onderdeelnummers zijn met HTTP 200 en campagne gecontroleerd.

Eerste productiecontrole na PR #433 (`875d0690`) vond 17 fouten: 14 DE-only aanbiedingen lekten als directe NL-kooplink met “Verzending NL bevestigd” op NL-pagina's, 3 extra NL-aanbiedingen waren niet primair zichtbaar en `00001903421` verloor zijn NL-bewijs. Deze fouten zijn voor de definitieve productiecontrole verholpen in PR #435 en met 38/38 PASS opnieuw gecontroleerd.

## 3. REVIEW-herstel (Fase 122-voorraad)

- 261 REVIEW-onderdelen / 828 aanbiedingen uit Fase 122 gegroepeerd en gededupliceerd op onderdeel + marketplace + item-ID; geen dubbele `getItem`-aanvragen voor dezelfde combinatie.
- Bewijs eerst uit de bestaande `EbayEvidenceRegistry` gehaald (389 hergebruikt); alleen waar nodig 60 gerichte `getItem`-aanvragen met PRODUCT-fieldgroup.
- Uitkomst: 0 ACCEPT, 821 NEEDS_EVIDENCE (waarvan 821 met bevestigd NL-bewijs en 53 met bevestigd DE-bewijs), 7 bewezen REJECT. Ontbrekend bewijs is als NEEDS_EVIDENCE vastgelegd, niet als bewezen onmogelijkheid.
- Per aanbieding zijn `shipping_nl_decision`, `shipping_de_decision`, `shipping_nl_evidence` en `shipping_de_evidence` afzonderlijk vastgelegd; een aanbieding op eBay.de is niet automatisch als DE-leverbaar en een aanbieding op eBay.nl niet automatisch als NL-only behandeld.

## 4. Nieuwe werkvoorraad en eBay-acquisitie

### 4.1 Werkvoorraad en prioriteit

- 650 nieuwe canonieke onderdelen geselecteerd (binnen 500–750), exclusief de 750 onderzochte Fase 121/122-onderdelen en exclusief bestaande koopbare onderdelen.
- Verdeling: P0 (in geen van beide landen koopbaar) 500; P1 (wel NL, niet DE) 150; P2 (wel DE, niet NL) 0 in de nieuwe selectie; P3/P4-signalen (klikintentie en GSC-modellen) zijn als secundair signaal in de sortering meegenomen.
- 108 onderdelen daadwerkelijk onderzocht in 5 batches van maximaal 25; 17 P0-slots zijn wegens de quotumreserve als `DEFERRED_QUOTA` blijven staan en niet met live calls aangeraakt.

### 4.2 Batchuitkomsten (nieuwe onderzochte onderdelen)

| Batch | Groep | Aantal | ACCEPT | REJECT | REVIEW | NO_LISTING_FOUND | DEFERRED_QUOTA |
|---|---|---:|---:|---:|---:|---:|---:|
| `p0_batch_01` | P0 | 25 | 5 | 18 | 1 | 1 | 0 |
| `p0_batch_02` | P0 | 25 | 5 | 19 | 1 | 0 | 0 |
| `p0_batch_03` | P0 | 25 | 3 | 5 | 0 | 0 | 17 |
| `p1_batch_01` | P1 | 25 | 16 | 3 | 6 | 0 | 0 |
| `p1_batch_02` | P1 | 25 | 14 | 1 | 9 | 1 | 0 |

### 4.3 Zoekwijze en classificatie

- Hergebruik van bestaande `EbayResumablePartSearch`, `EbayEvidenceRegistry`, `MeasuredOfferImporter`, checkpoints en kill-switches; geen nieuwe eBay-engine.
- Per onderdeel: bestaande listings/evidence hergebruikt, exacte STIHL-onderdeelnummers en bewezen MPN's, waar nodig compacte nummernotatie, zoekopdrachten op eBay.nl én eBay.de met afzonderlijke `deliveryCountry`-context voor NL en DE.
- Productidentiteit, merk/OEM, producttype, tegenstrijdige MPN's, kits/multipacks, affiliatecampagne `5339245312` en levering per bestemmingsland gecontroleerd met de bestaande regels (`PART_NUMBER_MISMATCH`, `CONFLICTING_MPN`, `PRODUCT_TYPE_CONFLICT`, `BUNDLE_OR_KIT`, `SHIPPING_NOT_CONFIRMED`, `CAMPAIGN_ID_MISMATCH`).
- 46 ACCEPT-aanbiedingen gemeten: 27 eBay.nl en 19 eBay.de; 30 met bevestigde NL-levering en 16 met bevestigde DE-levering.
- Import: 38 nieuwe ACTIVE-aanbiedingen (22 eBay.nl + 16 eBay.de) via `MeasuredOfferImporter`; 13 nieuwe onderdelen en 25 extra aanbiedingen op al koopbare onderdelen. 4 ACCEPT-aanbiedingen waren al ACTIVE en 4 waren niet nodig omdat de eBay-koopknop al aanwezig was. 0 `active_country_upgrades` toegepast (geen bestaande ACTIVE-aanbieding zonder extra landdekking gevonden die als upgrade nodig was).
- Eerste koopmogelijkheden: 0 eerste NL, 16 eerste DE, 13 eerste gecombineerde. Een onderdeel met zowel eerste NL als eerste DE telt in het gecombineerde totaal eenmaal; geen dubbele telling.

### 4.4 Nieuwe eerste DE-kooplinks (16)

| Onderdeel | Marketplace | eBay-item-ID | Eerste DE | Eerste gecombineerd |
|---|---|---|---:|---:|
| `00000071043` | EBAY_DE | `v1|155252758883|0` | ja | ja |
| `00000071044` | EBAY_DE | `v1|375691859493|0` | ja | ja |
| `00000820413` | EBAY_DE | `v1|165584231719|0` | ja | ja |
| `00001212300` | EBAY_DE | `v1|165856304370|0` | ja | ja |
| `00001414900` | EBAY_DE | `v1|376025541576|0` | ja | ja |
| `00001903421` | EBAY_DE | `v1|306099451117|0` | ja | nee (NL al koopbaar) |
| `00001903501` | EBAY_DE | `v1|376025542442|0` | ja | ja |
| `00003581808` | EBAY_DE | `v1|356117206925|0` | ja | ja |
| `00004308101` | EBAY_DE | `v1|375691861955|0` | ja | ja |
| `00006051015` | EBAY_DE | `v1|375691862216|0` | ja | ja |
| `00006300500` | EBAY_DE | `v1|376025543917|0` | ja | ja |
| `00006701700` | EBAY_DE | `v1|356737534671|0` | ja | ja |
| `00007000425` | EBAY_DE | `v1|357648104676|0` | ja | ja |
| `00007013600` | EBAY_DE | `v1|375691863262|0` | ja | ja |
| `00007033101` | EBAY_DE | `v1|375691863324|0` | ja | ja |
| `00007929601` | EBAY_DE | `v1|375691852219|0` | ja | ja |

Alle 16 hebben `shipping_de_decision: SHIPS_TO_DE_CONFIRMED` met DE-browse-leveringsbewijs en zijn na deploy op de DE-pagina gecontroleerd. Voor `00001903421` is het bestaande NL-bewijs met één gerichte `EBAY_DE:NL`-search hersteld; NL- en DE-bewijs blijven afzonderlijk bevestigd en het bestaande ACTIVE-record is bijgewerkt (0 nieuw).

## 5. Extra GSC-modeldekking

De 13 nieuwe eerste gecombineerde kooplinks liggen op onderdelen met bestaande model-fitments; er zijn geen extra GSC-calls gedaan.

| Modelfamilie | Nieuwe eerste kooplinks |
|---|---:|
| FS 510 | 4 |
| FS 560 | 4 |
| FS 491 | 3 |
| FS 561 | 3 |
| FS 461 | 2 |
| FR 460 | 1 |
| FS 411 | 1 |
| GS 461 | 1 |
| MS 241 | 1 |
| MS 441 | 1 |
| MS 661 | 1 |
| TS 710 | 1 |
| TS 910 | 1 |
| TSA 230 | 1 |

Een onderdeel kan aan meerdere modellen gekoppeld zijn; de som (26) is daarom hoger dan het aantal nieuwe onderdelen (13).

## 6. Amazon.nl en Amazon.de

| Bron | Uitkomst |
|---|---|
| Bestaande Amazon-archieven, registry en overlay | Geen nieuwe toegestane productinformatie voor deze werkvoorraad; 0 nieuwe ASIN's, 0 nieuwe READY, 0 nieuwe ACTIVE |
| Creators API / SiteStripe / leveranciersfeed | Niet geconfigureerd of geen nieuwe geautoriseerde bron; niet gebruikt |
| Bestaande ACTIVE Amazon-aanbiedingen | 3.600 offers / 2.180 unieke onderdelen; NL 1.638 / DE 1.962; ongewijzigd |
| Route A/B/C en Two-Gate | Ongewijzigd behouden |

Het beschikbare acquisitiebudget is daarom volledig aan eBay besteed.

## 7. Tests, release en productie

- Regressiesuite `tests/phase123_ebay_nl_de_wave3.test.js`: 9/9 groen, waaronder afzonderlijke NL/DE-dekking, eerste NL/DE/gecombineerde koopmogelijkheden, geen dubbele telling, ontbrekende/tegenstrijdige shippinginformatie, marketplace en campagne, producttype/MPN, REVIEW-herstel, add-only import, quota/checkpoints, behoud bestaande ACTIVE, Amazon ongewijzigd en de nieuwe test dat een DE-only aanbieding nooit op de NL-pagina of NL-badge verschijnt.
- Gerichte bestaande tests: Phase 85 merge-tests 4/4, focus-set 24/24 (`dual_market_expansion`, `wave8n`, `phase81`, `phase92`); `npm run test:gate`: 7/7 groen.
- PR #433 (hoofdrun) squash-merged als `875d0690f9103d60b9b480e5665eb7150eb5f386`; CI groen (10 checks). Productiecontrole op `875d0690` vond de 17 hierboven beschreven fouten.
- Fix-/herstel-PR #435: `PartDetailPageTemplate` resolvet op NL-pagina's expliciet `market: 'NL'` en filtert eBay-offers met `ships_to_nl === false`; de NL-badge sluit zoekfallbacklinks (`SEARCH_LINK`) uit; `EbayAffiliateProvider` vereist bij standaardpublicatie NL-bewijs; `EbayOfferStore.mergeEbayOfferRecord` laat bevestigd bewijs een eerder onbevestigd bewijsobject upgraden. CI 10/10 groen; squash-merged als `bb4833521ad41db434ec0acfafa0a35310bac736`; Render-deploy bevestigd via `/api/version`.
- Productie na `bb483352`: 38/38 productiechecks PASS (38 NL-pagina's, 38 DE-pagina's), dekking NL 7.604 / DE 3.772 / gecombineerd 7.617.
- Bestaande infrastructuur behouden: registry, archief, affiliate-tags, campagne-ID's, fitments, Two-Gate, checkpoints, scheduler, kill-switches, affiliateklikmetingen en zoekfallbacks zijn niet verwijderd of versoepeld. Geen nieuwe betaalde infrastructuur.

## 8. Machineleesbare resultaten

- **`output/phase123/phase123_results.json`** — verplichte machineleesbare resultatenlijst per kandidaat. Elke kandidaat bevat: `part_number`, `marketplace`, `item_id`, `product_identity_proof`, `shipping_nl_evidence`, `shipping_de_evidence`, `shipping_nl_decision`, `shipping_de_decision`, `active_status`, `first_nl_buy_opportunity`, `first_de_buy_opportunity`, `first_combined_buy_opportunity`, `production_check` en `commercial_priority`. Daarnaast bevat het bestand de samenvatting, nul-/einddekking, batchdocumenten, importbewijs, reviewresultaten en GSC-modeldekking. `coverage_after_source` is `production_snapshot`.
- `output/phase123/production_checks.json` — 38 live productiecontroles (NL en DE) met HTTP-status, item-ID, campagne, zichtbaarheid en snapshotvergelijking.
- `output/phase123/coverage_after.json`, `output/phase123/buyable_after.json` — productie-dekkingssnapshot na deploy.
- `output/phase123/review_recovery.json` — 828 review-aanbiedingen, 0 ACCEPT, 821 NEEDS_EVIDENCE, 7 REJECT, 60 `getItem` en quota.
- `output/phase123/import_receipt.json` — add-only importbewijs (archief 11.128 → 11.166 ACTIVE; 38 toegevoegd, 0 bijgewerkt).
- `output/phase123/quota_before.json`, `output/phase123/quota_after.json` — quotummetingen (640 → 130; herstel apart 100 → 90).
- `output/phase123/recovery_nl_00001903421.json`, `output/phase123/recovery_nl_checkpoint_00001903421.json`, `output/phase123/recovery_nl_run_store.json` — NL-herstelbewijs voor `00001903421`.
- `output/phase123/batches/` — batchresultaten; `output/phase123/phase123_workstock_candidates.json` en `output/phase123/commercial_workstock.json` — werkvoorraad en prioriteiten.
- `data/affiliate/ebay_offers.json` en `data/affiliate/ebay_evidence_registry.json` — bijgewerkte archief- en bewijsregistry.
