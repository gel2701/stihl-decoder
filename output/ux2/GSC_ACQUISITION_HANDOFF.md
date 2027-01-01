# UX-2 — GSC acquisitiehandoff (ontbrekende aanbiedingen)

**Bron:** laatste final GSC-export `2026-11-02..2026-11-29` (property `sc-domain:stihldecoder.nl`, 318 queries, 4002 impressies, 143 klikken). Live GSC-sync is geblokkeerd zonder credentials (`BLOCKED_NO_CREDENTIALS`). GA4-landingspagina's zijn de actuele cross-check.

**Doel:** parallelle acquisitieagent Amazon / eBay / Bol.com. Deze lijst bevat alleen kandidaten; bestaande Two-Gate-verificatie, ACTIVE-status, leveringsregels en affiliate-engine blijven leidend.

## Samenvatting

- Geauditeerde commerciële GSC-zoekopdrachten: 100 van 238 commerciële kandidaten (318 totale rijen).
- Onderdeelnummers met missende marktplaats(en): 15 (waarvan 1 hoge prioriteit, 2 zonder enige directe aanbieding).
- Modeltargets met onvolledige koopdekking: 11; zoekopdrachten met onvoldoende koopbare resultaten: 3.
- Missende marktplaatsen over part-targets: bol.com: 14, ebay.nl: 9, amazon.nl: 6.
- Vindbaar: 95/100; direct koopbaar: 95/100; technische data begrijpelijk: 95; snellere route: 95; alternatieven: 93.

## Top part-targets (eerste 30)

| Onderdeel | Naam | GSC-query's | Impressies | Klikken | Bestaande marktplaatsen | Ontbreekt | Prioriteit |
|---|---|---|---|---:|---:|---|---|---|
| 4241 120 1800 | Filter | 4241 120 1800; 4241-120-1800 | 2 | 0 | amazon.de, amazon.nl, ebay.de, ebay.nl | bol.com | LAAG |
| 4147 640 0104 | Hoekoverbrenging | 4147 640 0104 | 1 | 1 | amazon.de, amazon.nl, ebay.de | bol.com, ebay.nl | HOOG |
| 0000 642 1223 | Ringkettingwiel 3/8" 7T | 0000 642 1223 | 2 | 0 | amazon.de, amazon.nl, ebay.de, ebay.nl | bol.com | MIDDEL |
| 4147 710 3800 | Drukplaat | 4147 710 3800 | 2 | 0 | ebay.de, ebay.nl | amazon.nl, bol.com | MIDDEL |
| 0000 350 0532 | Brandstoftankdop | 0000 350 0532 | 1 | 0 | amazon.de, amazon.nl, ebay.de | bol.com, ebay.nl | MIDDEL |
| 0000 350 3518 | Zuigkop | 0000 350 3518 | 1 | 0 | amazon.de, amazon.nl, ebay.de, ebay.nl | bol.com | LAAG |
| 0000 890 1701 | Set Of Testing Tools | 0000 890 1701 | 1 | 0 | ebay.de | amazon.nl, bol.com, ebay.nl | MIDDEL |
| 0000 998 0604 | Torsieveer | 0000-998-0604 | 1 | 0 | amazon.de, ebay.de, ebay.nl | amazon.nl, bol.com | MIDDEL |
| 1120 640 3001 | — | 1120 640 3001 | 1 | 0 | geen | amazon.nl, bol.com, ebay.nl | MIDDEL |
| 1121 648 6610 | Stootlijst | 1121 648 6610 | 1 | 0 | amazon.de, amazon.nl, ebay.de, ebay.nl | bol.com | LAAG |
| 1128 640 9100 | Klep | 1128 640 9100 | 1 | 0 | amazon.de, amazon.nl, ebay.de | bol.com, ebay.nl | MIDDEL |
| 1140 007 1012 | — | 1140 007 1012 | 1 | 0 | geen | amazon.nl, bol.com, ebay.nl | MIDDEL |
| 4144 120 0603 | Carburateur C1M-S207A | 4144 120 0603 | 1 | 0 | amazon.de, amazon.nl, ebay.de | bol.com, ebay.nl | MIDDEL |
| 4229 007 1700 | Vergasersatz | 4229 007 1700 | 1 | 0 | ebay.de | amazon.nl, bol.com, ebay.nl | MIDDEL |
| 4237 120 1800 | Filter | 4237-120-1800 | 1 | 0 | amazon.de, amazon.nl, bol.com, ebay.de | ebay.nl | LAAG |

## Bestanden

- Volledige audit: `output/ux2/gsc_conversion_audit.json`
- Machineleesbare handoff: `output/ux2/gsc_acquisition_handoff.json`

## Aandachtspunten voor acquisitie

1. Gebruik uitsluitend bestaande verificatiecategorieën en bronbewijs; geen aannames over pasvorm of levering.
2. Bol.com blijft NL-only; DE-doelen krijgen Amazon.de/eBay.de-targets.
3. Meld ontbrekende bronnen terug in het bestaande coördinatieregister; pas geen bestaande ACTIVE-aanbiedingen aan zonder bewijs.
4. Herhaal geen reeds afgeronde bronaudits zonder nieuwe informatie.
