# Phase 110 — Amazon affiliate expansie (parallelle run)

Deze batch is uitsluitend Amazon-werk. Er is niets gewijzigd aan eBay-code, eBay-checkpoints of de persistente eBay-store.

## Uitgangspunt (gemeten bij aanvang van de batch)

| Meting | Waarde |
| :--- | ---: |
| Amazon ACTIVE | 3452 |
| Amazon.nl | 1619 |
| Amazon.de | 1833 |
| Unieke onderdelen met Amazon-aanbieding | 2173 |
| Gecombineerde Amazon/eBay-dekking (aantoonbaar, live stores) | 3554 |

De laatst aantoonbare gecombineerde dekking in de repository is **3554** onderdelen (Amazon 2.173 + eBay 1.794 unieke onderdelen, 3.554 verenigd). Het in de opdracht genoemde aantal van 3.880 is met de huidige stores niet reproduceerbaar; eerste kooplinks zijn daarom tegen 3.554 gerekend.

## Resultaat

| Meting | Voor | Na | Delta |
| :--- | ---: | ---: | ---: |
| Amazon ACTIVE | 3452 | 3464 | +12 |
| Amazon.nl ACTIVE | 1619 | 1626 | +7 |
| Amazon.de ACTIVE | 1833 | 1838 | +5 |
| Unieke onderdelen met Amazon-kooplink | 2173 | 2174 | +1 |
| Gecombineerde dekking | 3554 | 3554 | +0 |

- **Nieuwe ACTIVE Amazon.nl:** 7
- **Nieuwe ACTIVE Amazon.de:** 5
- **Nieuwe unieke onderdelen met Amazon-kooplink:** 1
- **Nieuwe eerste kooplinks over beide marketplaces:** 0 (het ene nieuwe onderdeel had al eBay-dekking, dus het is geen eerste kooplink)
- **Onderdelen met eBay-dekking die nu ook Amazon hebben:** 1
- **Tweede-marketplace-uitbreidingen:** 11

| Onderdeel | Marketplace | ASIN | Merk | Eerste kooplink |
| :--- | :--- | :--- | :--- | :--- |
| 11181900600 | amazon.nl | B001OK9XF8 | Stens | nee |
| 00003500536 | amazon.nl | B07NF68RGH | Stihl | nee |
| 11407924902 | amazon.nl | B08TRN7H69 | Stihl | nee |
| 30050007605 | amazon.nl | B00IF6ZTGG | Stihl | nee |
| 00009304305 | amazon.nl | B01BBV3VG6 | Stihl | nee |
| 30020009753 | amazon.nl | B00KO1RTSG | Stihl | nee |
| 41441809500 | amazon.nl | B0G4NLCVY3 | VGOL | nee |
| 00006421223 | amazon.de | B076FWKPGH | Stihl | nee |
| 96380031581 | amazon.de | B0DC6M1Y56 | Gubeter | nee |
| 41801200604 | amazon.de | B0GVCS6KCR | Hoypeyfiy | nee |
| 00009302340 | amazon.de | B00RW6FAQO | Stihl | nee |
| 11410302012 | amazon.de | B08D6QKRSY | Mtanlo | nee |

## Bewijsdossiers

- Aangevulde bewijsdossiers: **12**
- Nieuwe onafhankelijke GTIN-corroboratie: **0**
- Nieuwe dealer-/archiefonderbouwing: **7**

## Resterende NEEDS_EVIDENCE

- Open slots: **382**
- Unieke onderdelen: **301**
- Daarvan zonder enige directe kooplink: **281**

| Blokkade | Aantal |
| :--- | ---: |
| MISSING_INDEPENDENT_MPN_EVIDENCE | 317 |
| BAD_OR_MISSING_BRAND:Generic | 13 |
| NOT_LISTED_HTTP_200 | 49 |
| BAD_OR_MISSING_BRAND:empty | 2 |
| BAD_OR_MISSING_BRAND:universel | 1 |

## Werkwijze

1. Bestaande engine hergebruikt: `scripts/phase104_amazon_worker.mjs` (TwoGateVerifier, HistoricalMismatches, GTIN-validatie, multipack- en NL-leveringsguards) is ongewijzigd in zijn oordeel; alleen de outputmap, fase-label en kill-switch-namespace zijn overschrijfbaar gemaakt zodat fases elkaar niet overschrijven.
2. `scripts/phase110_amazon_backfill.mjs` ontsluit reeds gefetchte, reeds gecontroleerde listings uit de samengevoegde caches (phase87 t/m phase110): alleen listings die live staan, een buy-box hebben, niet naar NL-weigering zijn, STIHL noemen en in hun eigen titel precies één 11-cijferig STIHL-nummer voeren dat een canoniek catalogusonderdeel is.
3. Die 541 leads (335 NL, 206 DE) zijn daarna door de bestaande engine opnieuw beoordeeld; 12 haalden alle poorten, de rest is met reden afgewezen (multipack, conflicterend MPN, componenttype, merk) of blijft NEEDS_EVIDENCE.
4. `scripts/phase110_amazon_harvest.mjs` haalt, waar de host dat toelaat, nieuwe live evidence op (zoekresultaten + /dp/).

## Beperkingen van deze omgeving (transparant)

- De headless browser wordt door Amazon geblokkeerd (HTTP 503) vanaf dit IP; platte HTTP-requests worden wel bediend. Nieuwe live zoekacties zijn daarom sterk gerate-limiteerd (ongeveer 2-3 requests per minuut) en leverden in deze run geen extra exacte MPN-treffers op.
- Amazon.de-pagina's vanaf dit IP tonen een Amerikaanse afleverlocatie zonder buy-box; NL-leveringsbewijs is daar niet vast te stellen. De 5 nieuwe DE-offers komen daarom uit eerder vastgelegde DE-checks met expliciet NL-leveringsbewijs.
- Amazon-adreswijziging (afleverland NL) vereist een echte browsersessie en kon hier niet worden uitgevoerd.

## Verificatie

- `scripts/check_affiliate_consistency.mjs`: schoon (3.710 records, 0 overtredingen, 0 GTIN-fouten, 0 ongeautoriseerde ACTIVE-offers).
- Alle 3.452 bestaande ACTIVE-offers zijn byte-identiek gebleven; 0 verwijderd, 0 gewijzigd, 12 toegevoegd.
- CI: quality-gate geslaagd. De overige drie checks (node-contract-tests, trust-audit, browser-e2e) falen in deze omgeving op precies dezelfde suites als op een onaangeraakte HEAD-checkout (geverifieerd via een aparte worktree): 10 suites falen identiek op HEAD, trust-audit wordt door de host om het geheugen afgebroken, browser-e2e geeft 37/12 op zowel HEAD als deze branch.
