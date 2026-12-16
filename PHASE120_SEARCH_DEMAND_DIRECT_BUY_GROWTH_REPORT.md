# Fase 120 — Search Demand to Direct Buy Links

**Periode:** 16 december 2026 (UTC)  
**Productie:** `https://www.stihldecoder.nl` (Render)  
**Productiecommit:** `1aac247fcbd719dabc16bd97a90a40ebde07ed34` (PR #423, gedeployed 2026-12-16T23:07:14.169Z)  
**Repository:** `gel2701/stihl-decoder`, branch `freebuff/phase120`  
**Status:** afgerond; code, werkvoorraad, release `120a1` en productiecontrole zijn live.

## 0. Uitkomst in één alinea

De historische affiliateklikken zijn nu betrouwbaar gesplitst: van 2.878 echte klikken zijn er 82 directe productlinkklikken (Amazon 62, eBay 20) en 2.796 dynamische zoeklinkklikken (Amazon 2.790, eBay 6); 0 klikken waren niet classificeerbaar. De GSC-vraag is gescheiden in A (14 catalogusonderdelen met exacte nummervraag, waarvan 2 zonder kooplink), B (3 gekoppelde onderdelen, alle al koopbaar) en C (1.687 onderdelen zonder kooplink in 63 modelfamilies, uitsluitend familiecontext). De commerciële werkvoorraad bevat 250 onderdelen zonder kooplink; 248 hebben een gemeten first-party signaal. Uit de toegestane bronnen zijn 208 vastgelegde DE11-kandidaten opnieuw geëvalueerd: 6 zijn READY via Route B, waarvan 2 in productie al ACTIVE bleken en 4 nieuw zijn geactiveerd op Amazon.de. **Het primaire doel — nieuwe eerste koopmogelijkheden — is in deze fase niet gehaald: 0 onderdelen kregen voor het eerst een kooplink.** De 4 nieuwe ACTIVE-links betreffen onderdelen die al een kooplink hadden. Voor de 1.689 ongedekte GSC-onderdelen is geen toegestane bron met geldige, verse Amazon-ASIN plus listingbewijs beschikbaar.

## 1. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Historische zoekklikken geanalyseerd | 2.878 echte affiliateklikken (2.880 events, 2 test/geautomatiseerd uitgesloten) |
| Directe productlinkklikken | 82 (Amazon 62, eBay 20) |
| Dynamische Amazon-zoeklinkklikken | 2.790 (totaal dynamische zoeklinks 2.796: Amazon 2.790 + eBay 6) |
| Niet betrouwbaar classificeerbaar | 0 (alle 2.878 hadden een opgeslagen `destination_url`; 0 andere affiliatebestemmingen) |
| GSC-categorie A-onderdelen | 14 canonieke catalogusonderdelen (16 queryrijen; 12 met kooplink, 2 zonder; 2 exacte nummers niet in catalogus) |
| GSC-categorie B-onderdelen | 3 gekoppelde onderdelen (4 queryrijen; alle 3 al koopbaar; 0 zonder kooplink) |
| GSC-categorie C-onderdelen | 1.687 onderdelen zonder kooplink in 63 modelfamilies (235 queryrijen; alleen familiecontext, geen per-onderdeel vraag) |
| Commerciële prioriteitsonderdelen | 250 (maximaal 250; uniek) |
| Prioriteitsonderdelen zonder kooplink | 250 (A 2, B 0, C 248) |
| Nieuwe unieke ASIN's | 4 |
| Nieuwe onderdeel-ASIN-koppelingen | 4 |
| Kandidaten met aangevuld bewijs | 6 (Route B hergebruikt/gevalideerd; 208 DE11-kandidaten geëvalueerd) |
| Nieuwe READY-kandidaten | 4 (totaal 6 READY geëvalueerd; 2 bleken al ACTIVE en zijn behouden) |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 4 |
| Nieuwe unieke Amazon-onderdelen | 0 (2.180 blijft gelijk) |
| Nieuwe eerste koopmogelijkheden | 0 (alle 4 nieuwe ACTIVE-onderdelen hadden al een kooplink) |
| Extra GSC-modeldekking | 0 per model (63 gemeten families / 58 met fitments ongewijzigd; per model in §6 en `output/phase120/phase120_results.json`) |
| Totale Amazon ACTIVE | 3.600 (Amazon.nl 1.638 / Amazon.de 1.962; registry 3.446 + runtime-overlay 154) |
| Totale unieke koopbare onderdelen | 7.546 (Amazon 2.180 unieke onderdelen; eBay 6.073; gecombineerd 7.546; 10.934 zonder kooplink) |
| Affiliateklikmeting operationeel | Ja (2.878 echte kliks; bestemmingsanalyse en veilige zoekregistratie live; bestaande consent en cookies ongewijzigd) |
| Scheduler operationeel | Ja: queue 9.023, `paused:false`, `killed:false`, daglimiet 200 (200 verwerkt vandaag); automatische activatie uit; actieve bron alleen `EVIDENCE_ARCHIVE` |
| CI-status | Groen: run `49926749989`, 10/10 jobs succesvol (`quality-gate`, 6/6 contractshards, `node-contract-tests`, `trust-audit`, `browser-e2e`) |
| PR-nummer | #423 (code, werkvoorraad en release `120a1`); dit rapport volgt in een aparte docs-PR |
| Productiecommit | `1aac247fcbd719dabc16bd97a90a40ebde07ed34` (gedeployed 2026-12-16T23:07:14.169Z) |
| Resterende externe blokkades | Live GSC API niet geautoriseerd; Creators API, SiteStripe-batch, leveranciersfeed en EXISTING_LINKS niet geconfigureerd; STIHL-kennisbank niet gemount; geen officiële verkoop-/commissierapportage; geen toegestane bron met geldige Amazon-ASIN voor de 1.689 ongedekte onderdelen |

## 2. Nulmeting en productiecontrole

| Moment | Amazon ACTIVE | NL / DE | Unieke Amazon-onderdelen | Unieke koopbare onderdelen | eBay ACTIVE | Overlay | Zonder kooplink |
|---|---:|---|---:|---:|---:|---:|---:|
| Voor (2026-12-16 22:26Z) | 3.596 | 1.638 / 1.958 | 2.180 | 7.546 | 13.654 | 150 | 10.934 |
| Na release `120a1` (23:09Z) | **3.600** | **1.638 / 1.962** | **2.180** | **7.546** | 13.654 | **154** | **10.934** |

- Catalogus: 18.480 canonieke onderdelen; 181.394 fitments.
- Runtime-overlay: 154 geaccepteerd, 0 afgekeurd, 0 dubbele sleutels; `runtime_active_total` = `file_active_total` = 3.600.
- Queue na activatie: `DISCOVERED` 8.428, `NEEDS_EVIDENCE` 237, `READY_FOR_ACTIVATION` 0, `ACTIVE` 154, `ALREADY_ACTIVE` 198, `REJECTED` 10, `SOURCE_UNAVAILABLE` 0.
- `production_activation_allowed: false`; de automatische scheduler bleef uit. Alleen de bestaande expliciete `activate-released`-route is gebruikt.
- Bronnen: alleen `EVIDENCE_ARCHIVE` = READY. `SITESTRIPE`, `CREATORS_API`, `SUPPLIER_FEED` en `EXISTING_LINKS` = `SOURCE_UNAVAILABLE` (fail-closed, alleen die bron geblokkeerd).

### 2.1 Live paginacontrole

| Onderdeel | Route | HTTP | Controle |
|---|---|---:|---|
| `11231950400` | `/de/ersatzteil/11231950400/` | 200 | `B007TK13C8` en Amazon-link aanwezig |
| `11251957200` | `/de/ersatzteil/11251957200/` | 200 | `B003RJTC00` en Amazon-link aanwezig |
| `41370801604` | `/de/ersatzteil/41370801604/` | 200 | `B007TK0P8Q` en Amazon-link aanwezig |
| `41801801151` | `/de/ersatzteil/41801801151/` | 200 | `B08TRKPCSP` en Amazon-link aanwezig |
| `42290071700` | `/onderdeelnummer/42290071700/` | 200 | zoekfallback aanwezig; nog geen directe kooplink |
| `00008901701` | `/onderdeelnummer/00008901701/` | 200 | zoekfallback aanwezig; nog geen directe kooplink |
| `07811201117`, `11221903400` | bestaande ACTIVE-aanbiedingen | 200 | in productie al ACTIVE; niet opnieuw geactiveerd |

## 3. Historische affiliateklikken

Bron: bestaande first-party `analytics_events` uit productie via het bestaande beveiligde `/intern/amazon-continuous`-overzicht. Een klik is geen verkoop. Classificatie gebruikt de opgeslagen `destination_url` als leidende bron; alleen bij ontbreken daarvan expliciet opgeslagen `link_type`/`offer_type`. Zoektermen komen uitsluitend uit de opgeslagen bestemmings-URL (`k`, `field-keywords`, `_nkw`, `q`); niets is verzonnen of aangevuld.

| Bestemmingssoort | Kliks | Waarvan vanaf zoekresultaatpagina | Waarvan vanaf onderdeeldetailpagina |
|---|---:|---:|---:|
| Amazon direct product (`/dp/`, `/gp/product/`) | 62 | 49 | 13 |
| Amazon dynamische zoeklink (`/s?k=`) | 2.790 | 2.768 | 22 |
| eBay direct product (`/itm/`) | 20 | 20 | 0 |
| eBay dynamische zoeklink (`/sch/`, `_nkw`) | 6 | 6 | 0 |
| Andere bestaande affiliatebestemming | 0 | 0 | 0 |
| Niet betrouwbaar classificeerbaar | 0 | 0 | 0 |
| **Totaal** | **2.878** | **2.843** | **35** |

- **Paginatype versus bestemming:** 2.843 kliks kwamen van een zoekresultaatpagina (69 direct, 2.774 dynamische zoeklink); 35 van een onderdeeldetailpagina (13 direct, 22 dynamische zoeklink). Een klik op een zoeklink vanaf een detailpagina is als zoekbestemming geteld, niet als directe productlink.
- **Veldbeschikbaarheid:** datum 2.878; `destination_url` 2.878; provider/marketplace 2.878; paginapad/-type 2.878; onderdeelnummer 2.878; model 2.619; opgeslagen `offer_id` 82; zoekterm uit bestemmings-URL 2.796; nieuwe Phase 119-velden `placement`/`page_type` 0 (historische rijen zijn met bestaande regels uit metadata genormaliseerd).
- **Ontbrekende gegevens:** 259 kliks missen een model; 0 missen onderdeelnummer of bestemmings-URL; 0 zoeklinks missen een opgeslagen zoekterm; 0 zoektermen zijn als onveilig afgewezen. 100% is classificeerbaar op bestemmingssoort; paginatype is voor historische rijen afgeleid uit het opgeslagen paginapad.
- **Top veilige zoekbestemmingstermen (kliks):** `stihl 00003503504` (4), `stihl 1141 120 1602 luchtfilter` (4), `stihl 00009302802` (3), `stihl 4282 120 0611` (3), `stihl 0000 997 5515` (2), `stihl 00003503500` (2), `stihl 11231602050` (2), `stihl 1125 140 0607` (2), `stihl 11251290500` (2), `stihl 1140 007 4101 onderhoudsset hd2` (2). Volledige lijst (50) in `output/phase120/affiliate_overview.json` en `output/phase120/phase120_results.json`.
- **On-site zoekevents:** de bestaande leesquery is begrensd op 100.000 rijen; de nieuwste 100.000 bevatten 10 events met een genormaliseerde intent (8 model+type, 2 model) en 99.990 legacy-events zonder genormaliseerde zoekterm. Historische vrije zoektekst is nooit opgeslagen en niet gereconstrueerd. Nieuwe events slaan uitsluitend veilige normalisaties op (`PART:<11 cijfers>`, `MODEL:<model>|TYPE:<categorie>`, `TEXT_SHA256:<hash>`), geen ruwe vrije tekst.

## 4. GSC A/B/C

De oorspronkelijke GSC-export (`data/gsc/gsc_export_2026-11-02_2026-11-29.json`, 2–29 november 2026, 4.002 vertoningen, 143 klikken) is ongewijzigd gelezen. Van de 318 gemeten mappingrijen zijn er 318 gebruikt; 0 ongemeten overgeslagen.

| Categorie | Queryrijen | Vertoningen | Klikken | Onderdelen / families |
|---|---:|---:|---:|---|
| A — exacte onderdeelnummervraag | 16 | 18 | 1 | 14 catalogusonderdelen; 12 met kooplink, 2 zonder |
| B — model + concreet onderdeeltype | 4 | 9 | 0 | 3 gekoppelde onderdelen (alle 3 al koopbaar); 0 zonder kooplink |
| C — algemene modelvraag (alleen context) | 235 | 894 | 6 | 63 modelfamilies; 1.687 onderdelen zonder kooplink als familiecontext |
| A niet in catalogus (apart) | 2 | — | — | `11206403001`, `11400071012` |
| Niet gekoppeld (informatief/algemeen) | 61 | 167 | 7 | niet aan onderdelen toegerekend |
| **Totaal** | **318** | **1.090 zichtbaar** | **14 zichtbaar** | — |

- **A zonder kooplink:** `42290071700` (Carburateur-revisieset, 1 vertoning, 0 klikken) en `00008901701` (Set Of Testing Tools, 1 vertoning, 0 klikken). Dit zijn de twee sterkste commerciële prioriteiten (rang 1 en 2).
- **B-query's:** `carburateur stihl bg 86` (1 vertoning; koppelt `42411200606`, `42411200607`, `42411200623`), `stihl bg 86 carburetor` (4 vertoningen; zelfde 3 onderdelen), `stihl bg86 fuel filter` (1 vertoning; 0 gekoppelde onderdelen in BG 86), `stihl ms 201 tc ketting` (3 vertoningen; 0 gekoppelde onderdelen in MS 201). Alle gekoppelde B-onderdelen zijn al koopbaar.
- **Geen kunstmatige verspreiding:** bij C is `gsc_impressions` en `gsc_clicks` per onderdeel `null`; de directe vraagscores zijn 0. Familiecontext dient alleen als secundaire ordening na score en herkenbaar onderdeeltype. De oorspronkelijke GSC-data zijn niet gewijzigd.

## 5. Commerciële werkvoorraad (max. 250)

Bestanden: `output/phase120/commercial_workstock.json` (volledige werkvoorraad), `output/phase120/gsc_demand_categories.json` (A/B/C-classificatie) en `output/phase120/phase120_workstock_candidates.json` (machineleesbare per-onderdeel records).

- 250 unieke onderdelen, alle zonder directe kooplink: A 2, B 0, C 248.
- 248 van de 250 hebben een gemeten first-party signaal (253 part-kliks totaal; geen modelkliks kunstmatig verspreid). Ontbrekende signalen leveren 0 punten op en verhogen de score nooit.
- Kandidaatbeschikbaarheid: 247 onderdelen hebben geen geëvalueerde Amazon-kandidaat in de beschikbare bronnen; 3 hebben alleen een bestaande archiefkandidaat met ontbrekend bewijs (o.a. `BRAND_NOT_VERIFIABLE`, `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART`). eBay-actieve data (13.654 aanbiedingen, 6.073 unieke onderdelen) is alleen als identiteitsondersteuning beschikbaar en bewijst geen Amazon-ASIN; geen van de 250 werkvoorraadonderdelen had een eBay-koppeling in de gebruikte bron.
- Score: `categorie (A 40 / B 25 / C 5) + directe vraag (0–25, alleen A/B) + first-party (0–20) + ontbrekende kooplink (10) + technische info (0–5)`.

| Rang | Onderdeel | Omschrijving | GSC | Categorie | Familiecontext | Modellen | First-party kliks | Score |
|---:|---|---|---|---|---|---:|---:|---:|
| 1 | 4229 007 1700 | Carburateur-revisieset | A | Carburateur | — | 2 | 0 | 69 |
| 2 | 0000 890 1701 | Set Of Testing Tools | A | OVERIG | — | 1 | 0 | 68 |
| 3 | 1130 967 1500 | Typeplaatje 017 | C | OVERIG | 017 | 1 | 3 | 37 |
| 4 | 4241 121 4702 | Regelmembraan | C | E - Carburetor 4137/28 | BG 86 | 22 | 2 | 36 |
| 5 | 1123 120 9700 | Pompzuigerset | C | Zuiger | HL 45 | 6 | 2 | 28 |
| 6 | 1118 122 6700 | H-stelschroef (volgas) | C | OVERIG | MS 210 | 14 | 2 | 28 |
| 7 | 0000 007 1300 | Set O-Rings N 4x2-Epdm70 | C | D - Cutting tools, Deflector (18.2017) | FS 80 | 29 | 1 | 28 |
| 8 | 0000 351 3201 | Huls | C | F - Air filter, Fuel tank | HL 45 | 8 | 1 | 28 |
| 9 | 0000 400 7026 | Bougie STIHL ZK C 10 (1= set van 40) | C | Bougie | MS 201 | 49 | 1 | 27 |
| 10 | 0000 121 4700 | Regelmembraan | C | OVERIG | MS 200 | 13 | 1 | 26 |
| 11 | 0000 430 9900 | Behuizingshelft (onder) | C | OVERIG | MS 261 | 14 | 1 | 26 |
| 12 | 0000 491 0100 | Opvangzak 2-in-1 laser | C | OVERIG | MS 261 | 14 | 1 | 26 |
| 13 | 0000 350 0542 | Kettingolietankdop | C | OVERIG | MS 172 | 3 | 1 | 26 |
| 14 | 0000 359 1207 | Afdichtring | C | OVERIG | MS 172 | 3 | 1 | 26 |
| 15 | 0000 930 2281 | Startkoord 2.7mm x 30.8m | C | Startkoord | MS 210 | 35 | 1 | 25 |

Elk record in `commercial_workstock.json` bevat onderdeelnummer, omschrijving, compatibele modellen, onderdeelcategorie, GSC-categorie en gemeten waarden (of `null` bij C), first-party signalen, koopdekking, beschikbare kandidaten, ontbrekende bewijsvelden en een concrete volgende acquisitieactie.

## 6. Acquisitie en activatie

### 6.1 Gebruikte toegestane bronnen

| Bron | Uitkomst |
|---|---|
| Bestaande `EVIDENCE_ARCHIVE` / Fase 117-archief | Geen nieuwe eerste kooplink; op ongedekte onderdelen 45 rijen/23 onderdelen met 0 READY |
| Vastgelegde DE11-capture (`data/affiliate/de11_alternative_asins.json`, 2026-12-11) | 208 deliverable kandidaten geëvalueerd: 201 `NEEDS_EVIDENCE`, 1 `REJECTED`, 6 `READY_FOR_ACTIVATION` (Route B) |
| eBay-offers | 13.654 ACTIVE / 6.073 onderdelen; alleen identiteits-/MPN-/GTIN-ondersteuning, geen Amazon-ASIN-bewijs |
| STIHL-kennisbank | `ACCESS_UNAVAILABLE (WINDOWS_PATH_NOT_MOUNTED)` |
| Creators API / SiteStripe / leveranciersfeed / bestaande links | niet geconfigureerd / `SOURCE_UNAVAILABLE` |
| Ongeautoriseerde Amazon-scraping | niet gebruikt |

### 6.2 Release `120a1`

Releasebestand: `data/affiliate/amazon_owner_release_120a1.json`; approval-id `PHASE120-OWNER-RELEASE-2026-12-16-A1`; 6 kandidaten (limiet 15). Eerst dry-run (`activated: 0`, `already_active: 2`, `evaluated: 6`), daarna apply (`activated: 4`, `already_active: 2`, `needs_evidence: 0`, `rejected: 0`). Route B (`AMAZON_LISTING_COMPATIBLE`) zonder verplicht extern ASIN-document; datum 2026-12-11, `ships_to_de: true`, `SHIPS_TO_DE_CONFIRMED`, `ships_to_nl: null`.

| Onderdeel | ASIN | Marktplaats | Uitkomst | Toelichting |
|---|---|---|---|---|
| `07811201117` | `B001PH42LA` | amazon.de | `ALREADY_ACTIVE` | bestaande ACTIVE behouden; niet opnieuw geactiveerd |
| `11221903400` | `B007TK1EXQ` | amazon.de | `ALREADY_ACTIVE` | bestaande ACTIVE behouden; niet opnieuw geactiveerd |
| `11231950400` | `B007TK13C8` | amazon.de | `ACTIVE` | nieuw geactiveerd 23:09:04Z; overlay 151 |
| `11251957200` | `B003RJTC00` | amazon.de | `ACTIVE` | nieuw geactiveerd 23:09:04Z; overlay 152 |
| `41370801604` | `B007TK0P8Q` | amazon.de | `ACTIVE` | nieuw geactiveerd 23:09:04Z; overlay 153 |
| `41801801151` | `B08TRKPCSP` | amazon.de | `ACTIVE` | nieuw geactiveerd 23:09:04Z; overlay 154 |

- Alle 4 nieuwe ACTIVE-onderdelen hadden al een bestaande kooplink (Amazon.nl + Amazon.de), dus **0 nieuwe unieke Amazon-onderdelen en 0 nieuwe eerste koopmogelijkheden**.
- Alle bestaande 3.596 ACTIVE-aanbiedingen, de 36.960 dynamische Amazon-zoeklinks, affiliate-tags, Two-Gate, HistoricalMismatches, kill-switches, eBay-logica en Fase 118-koopopties zijn ongewijzigd behouden.

### 6.3 Extra GSC-modeldekking per model

Extra dekking = 0 voor ieder model: er zijn geen nieuwe modelpagina's of nieuwe GSC-vraagstromen toegevoegd. De 63 gemeten families (58 met fitments) zijn opnieuw geclassificeerd. `Werkvoorraad` is het aantal van de 250 prioriteitsonderdelen dat aan de familie is gekoppeld (onderdelen kunnen aan meerdere families gekoppeld zijn; tellingen tellen daardoor op tot meer dan 250).

| Model | GSC-vertoningen | GSC-klikken | Werkvoorraad | Extra dekking |
|---|---:|---:|---:|---:|
| MS 210 | 126 | 1 | 18 | 0 |
| MS 440 | 111 | 0 | 34 | 0 |
| BR 600 | 89 | 0 | 47 | 0 |
| MS 200 | 75 | 1 | 6 | 0 |
| MS 261 | 62 | 0 | 13 | 0 |
| BG 86 | 58 | 1 | 19 | 0 |
| MS 201 | 58 | 0 | 7 | 0 |
| MS 362 | 47 | 0 | 12 | 0 |
| MS 880 | 35 | 0 | 16 | 0 |
| BR 500 | 31 | 0 | 48 | 0 |
| MS 461 | 27 | 0 | 28 | 0 |
| MS 170 | 22 | 0 | 17 | 0 |
| FS 80 | 18 | 0 | 41 | 0 |
| MS 390 | 12 | 0 | 13 | 0 |
| BR 800 | 11 | 0 | 24 | 0 |
| FS 100 | 11 | 0 | 27 | 0 |
| FS 90 | 9 | 0 | 29 | 0 |
| MS 181 | 9 | 0 | 9 | 0 |
| MS 250 | 9 | 1 | 17 | 0 |
| MS 361 | 6 | 0 | 9 | 0 |
| MSA 120 | 6 | 0 | 0 | 0 |
| SR 420 | 6 | 0 | 13 | 0 |
| FS 300 | 5 | 0 | 20 | 0 |
| BG 72 | 4 | 0 | 3 | 0 |
| HS 202 | 3 | 0 | 0 | 0 |
| HSE 81 | 3 | 0 | 2 | 0 |
| HT 75 | 3 | 0 | 22 | 0 |
| MS 150 | 3 | 0 | 4 | 0 |
| 017 | 2 | 0 | 16 | 0 |
| 051 | 2 | 0 | 2 | 0 |
| BT 45 | 2 | 0 | 4 | 0 |
| FS 106 | 2 | 1 | 14 | 0 |
| FS 66 | 2 | 0 | 8 | 0 |
| MS 172 | 2 | 0 | 15 | 0 |
| MS 230 | 2 | 0 | 17 | 0 |
| MS 340 | 2 | 0 | 11 | 0 |
| SH 86 | 2 | 0 | 17 | 0 |
| 021 | 1 | 0 | 13 | 0 |
| 026 | 1 | 0 | 12 | 0 |
| 070 | 1 | 0 | 6 | 0 |
| BG 58 | 1 | 0 | 0 | 0 |
| BR 550 | 1 | 0 | 39 | 0 |
| BR 900 | 1 | 0 | 0 | 0 |
| BT 130 | 1 | 0 | 19 | 0 |
| FS 25 | 1 | 0 | 12 | 0 |
| FS 36 | 1 | 0 | 11 | 0 |
| FS 460 | 1 | 0 | 14 | 0 |
| FS 72 | 1 | 0 | 12 | 0 |
| HL 45 | 1 | 0 | 19 | 0 |
| HS 452 | 1 | 0 | 1 | 0 |
| HS 80 | 1 | 0 | 11 | 0 |
| HS 81 | 1 | 0 | 10 | 0 |
| HSA 85 | 1 | 0 | 0 | 0 |
| KM 111 | 1 | 0 | 31 | 0 |
| MS 120 | 1 | 0 | 0 | 0 |
| MS 180 | 1 | 0 | 19 | 0 |
| MS 211 | 1 | 0 | 13 | 0 |
| MS 260 | 1 | 0 | 13 | 0 |
| MS 290 | 1 | 0 | 16 | 0 |
| MS 460 | 1 | 0 | 23 | 0 |
| SP 200 | 1 | 1 | 0 | 0 |
| SP 471 | 1 | 0 | 0 | 0 |
| TSA 230 | 1 | 0 | 0 | 0 |

## 7. Verbeterde toekomstige zoekintentieregistratie

- Bestaand `analytics_events`/`AnalyticsTracker` uitgebreid met alleen veilige whitelistvelden: `matched_part_numbers` en `direct_buy_available`; bestaande velden `query_type`, `search_query_normalized`, `matched_model`, `result_count` worden nu ook daadwerkelijk gevuld voor `/api/parts-search` en `/onderdelen/`.
- Rauwe `query` wordt niet meer gelogd (en stond historisch niet in de whitelist). Normalisatie: exact onderdeelnummer → `PART:<11 cijfers>`, model + type → `MODEL:<model>|TYPE:<categorie>`, alleen type → `TYPE:<categorie>|TEXT_SHA256:<hash>`, overige tekst → `TEXT_SHA256:<hash>`. Geen vrije tekst, geen persoonsgegevens, geen nieuwe cookies, geen tweede analyticsplatform, geen dubbele events.
- Lege zoekactie op `/onderdelen/` logt alleen `page_path` zonder vrije tekst. Bestaande consentflow en clientbeacon zijn niet veranderd.

## 8. Tests, CI en release

- `npm run test:gate`: 7/7 groen.
- Nieuwe gerichte test `tests/phase120_search_demand_direct_buy.test.js`: 7/7 groen (direct vs zoeklink, geen verzonnen termen, A/B/C, model-/onderdeelkoppeling, geen C-verspreiding, ASIN-deduplicatie, Route B zonder extern document, Two-Gate/marketplace, eerste kooplink-prioriteit, bestaande ACTIVE behouden, affiliateklik/consent/privacy, scheduler/checkpoints, dekkingsrapportage).
- Gerichte bestaande tests groen: Fase 119, 118, 116, 113, 113A, 68, 105 en Wave 10H (`env -u` nodig voor oudere tests die de lokale Amazon-tagvariabelen niet verwachten; in CI groen).
- PR #423: squash-merge `1aac247fcbd719dabc16bd97a90a40ebde07ed34`; CI-run `49926749989` 10/10 groen; Render-productiecommit bevestigd via `/api/version`.

## 9. Machineleesbare bestanden

- `output/phase120/phase120_results.json` — samengevoegde resultaten, klikanalyse, GSC-tellingen, activatie, coverage voor/na, per-model dekking.
- `output/phase120/commercial_workstock.json` — prioriteitslijst van 250 onderdelen met alle gevraagde velden.
- `output/phase120/phase120_workstock_candidates.json` — per prioriteitsonderdeel categorie, familiecontext, signalen en kandidaten.
- `output/phase120/gsc_demand_categories.json` — A/B/C-classificatie per GSC-query en samenvattingen.
- `output/phase120/release_120a1_evaluation.json` — evaluatie van alle 208 DE11-kandidaten.
- `output/phase120/release_120a1_dryrun.json` en `output/phase120/release_120a1_apply.json` — productie-uitkomsten.
- `output/phase120/affiliate_overview.json`, `coverage_before.json`, `coverage_after.json`, `buyable_before.json`, `buyable_after.json`, `continuous_before.json`, `continuous_after.json` — live meetstanden.
- `data/affiliate/amazon_owner_release_120a1.json` — gebruikte owner-release.

## 10. Resterende externe blokkades en eerlijke conclusie

1. Geen geautoriseerde live GSC API; alleen de export van 2–29 november 2026.
2. Geen Amazon Creators API (`MISSING_ENV`), geen SiteStripe-batch, geen leveranciersfeed en geen EXISTING_LINKS-bestand.
3. STIHL-kennisbank niet gemount in de cloud.
4. Geen geautoriseerde bron voor verse Amazon-vermeldingen op de 1.689 ongedekte GSC-onderdelen; daarom blijven alle 250 werkvoorraadonderdelen zonder nieuwe kooplink en zijn nieuwe eerste koopmogelijkheden 0.
5. Geen officiële verkoop-/commissierapportage; omzet en conversies blijven `Onbekend`.

**Conclusie:** Fase 120 levert wel de gevraagde scheiding van exacte onderdeelvraag en algemene modelvraag, een betrouwbare bestemmingsanalyse van alle 2.878 historische klikken, een werkvoorraad van 250 onderdelen zonder kooplink, veilige toekomstige zoekregistratie en 4 nieuwe correcte ACTIVE Amazon.de-links. Het hoofddoel — meer onderdelen voor het eerst rechtstreeks koopbaar maken — is niet gehaald zonder nieuwe geautoriseerde productbronnen of toegang tot de bestaande kennisbank.
