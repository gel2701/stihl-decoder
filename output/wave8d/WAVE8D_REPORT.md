# Wave 8D — modelgerichte commerciële opschaling

Gemeten: 2026-12-11T01:26:40.822Z

## Totalen

- Browse-calls (sweeps + bewijsaanvulling): **490**
- Nieuwe eerste kooplinks: **94**
- Calls per eerste kooplink: **5.21**
- Items gezien: 33604; kandidaten met één canoniek onderdeelnummer: 640
- Beoordeeld: 329 NEEDS_EVIDENCE, 154 REJECT
- Aanvullende bewijscalls (getItem): 304

## Per run

| Run | Calls | Eerste kooplinks | Calls per link | Bewijscalls | Gestopt |
|---|---:|---:|---:|---:|---|
| wave8d_01 | 360 | 69 | 5.22 | 220 | YIELD_STALL |
| wave8d_02 | 130 | 25 | 5.2 | 84 | CALL_BUDGET_REACHED |

## Opbrengst per model (modellen met een nieuwe eerste kooplink)

| Model | Calls | Kandidaten | Eerste kooplinks | Calls per link |
|---|---:|---:|---:|---:|
| SR 450 | 14 | 17 | 9 | 1.56 |
| MS 151 | 29 | 41 | 7 | 4.14 |
| HS 46 | 8 | 11 | 6 | 1.33 |
| TS 460 | 12 | 12 | 6 | 2 |
| BT 360 | 14 | 14 | 6 | 2.33 |
| MS 150 | 17 | 17 | 6 | 2.83 |
| SR 320 | 7 | 8 | 5 | 1.4 |
| HS 56 | 7 | 7 | 4 | 1.75 |
| MM 55 | 7 | 10 | 4 | 1.75 |
| TS 760 | 10 | 12 | 4 | 2.5 |
| SR 340 | 5 | 4 | 3 | 1.67 |
| HT 135 | 10 | 11 | 3 | 3.33 |
| SR 430 | 3 | 5 | 2 | 1.5 |
| SR 400 | 4 | 8 | 2 | 2 |
| HS 87 | 4 | 3 | 2 | 2 |
| BR 340 | 5 | 8 | 2 | 2.5 |
| BT 45 | 5 | 4 | 2 | 2.5 |
| FR 131 | 5 | 6 | 2 | 2.5 |
| MM 56 | 5 | 7 | 2 | 2.5 |
| MS 162 | 7 | 9 | 2 | 3.5 |
| MS 182 | 8 | 9 | 2 | 4 |
| HT 105 | 2 | 2 | 1 | 2 |
| GS 461 | 3 | 2 | 1 | 3 |
| TS 510 | 4 | 12 | 1 | 4 |
| SR 420 | 4 | 3 | 1 | 4 |
| FR 460 | 5 | 3 | 1 | 5 |
| SG 71 | 5 | 7 | 1 | 5 |
| HS 86 | 5 | 6 | 1 | 5 |
| MS 212 | 6 | 6 | 1 | 6 |
| FS 500 | 7 | 7 | 1 | 7 |
| FS 360 | 8 | 13 | 1 | 8 |
| TS 440 | 9 | 7 | 1 | 9 |
| FS 550 | 11 | 9 | 1 | 11 |
| HSA 94 | 33 | 51 | 1 | 33 |

## Zoekvarianten

| Variant | Calls | Kandidaten | Eerste kooplinks | Calls per link |
|---|---:|---:|---:|---:|
| MODEL_DEEP|EBAY_NL|offset_200 | 140 | 495 | 69 | 2.03 |
| MODEL_DEEP|EBAY_NL|offset_400 | 46 | 145 | 25 | 1.84 |

## Store

- ACTIVE-aanbiedingen: 8700 (NL 6281 / DE 2419)

## Productie na deze wave

- Snapshot: 2026-12-11T01:26:40.962Z
- Koopbare onderdelen: 6612
- eBay koopbare onderdelen: 4864
- eBay ACTIVE-aanbiedingen: 11330
- Amazon koopbare onderdelen: 2171

## Uitgangssituatie en eindmeting

- Productie voor deze wave: 6.612 koopbare onderdelen, 4.864 eBay-onderdelen, 11.330 eBay ACTIVE-aanbiedingen, 3.446 Amazon ACTIVE-aanbiedingen.
- Store voor deze wave: 8.606 ACTIVE (NL 6.187 / DE 2.419).
- Store na deze wave: 8.700 ACTIVE (NL 6.281 / DE 2.419). Dat is +94 ACTIVE-aanbiedingen, alle op EBAY_NL.
- Productie na de deploy (snapshot 2026-12-11T01:47:30Z): **6.706 koopbare onderdelen**, 4.958 eBay-onderdelen, **11.424 eBay ACTIVE-aanbiedingen**, 3.446 Amazon ACTIVE-aanbiedingen. Dat is +94 koopbare onderdelen, +94 eBay-onderdelen en +94 eBay-aanbiedingen.
- Ontbrekende catalogusonderdelen voor de start: 11.868. Elk daarvan is als productie-first filter gebruikt; een onderdeel dat productie al verkoopt is nooit gezocht of gepubliceerd.

## Wat er anders liep dan Wave 8C

- Sweeps van 200 items per call in plaats van 100.
- Diepe pagina's: offset 200 en 400 van de bewezen modelquery `STIHL <model>`. Wave 8C las alleen offset 0 en 100 (100 items per pagina).
- Alleen MODEL_SWEEP. Geen OEM-ladder en geen kitzoektocht: die maten in Wave 8C 331 calls voor 1 link en 68 calls voor 0 links.
- De 69 links van run 1 kwamen uit offset 200 (2,03 sweep-calls per link); de 25 links van run 2 uit offset 400 (1,84 sweep-calls per link). Inclusief bewijsaanvulling is dat 5,21 calls per eerste kooplink over de campagne.

## Dynamische quotumverdeling

- Ronde 1 gaf 140 modellen elk één pagina, in volgorde van GSC-prioriteit (BR 600, MS 660, FS 45, HSA 45) en daarna het aantal ontbrekende onderdelen.
- Ronde 2 gaf het resterende quotum aan de 34 modellen die in ronde 1 een link opleverden. 12 modellen hadden opbrengst, 34 in totaal over beide runs.
- Beste opbrengst: SR 450 (9 links in 14 calls), HS 46 (6 in 8), MS 151 (7 in 29), TS 460 (6 in 12), BT 360 (6 in 14), MS 150 (6 in 17).
- Duurste meting: HSA 94 (1 link in 33 calls door bewijsaanvulling). Zulke varianten krijgen in de volgende wave geen quotum zonder nieuwe aanleiding.
- Dekking: 387 zoekeenheden zijn vastgelegd in `output/wave8d/coverage.json`; 198 daarvan waren al door Wave 8C betaald en zijn niet herhaald.

## Duitse marketplace

- Run 1 en 2 leverden alle 94 links op EBAY_NL.
- Aparte DE-meting: 5 sweeps op offset 200 voor BR 600, MS 660 en FS 45. BR 600 en MS 660 gaven 0 kandidaten; FS 45 gaf 2 kandidaten, beide NEEDS_EVIDENCE (geen bevestigde NL-levering). Resultaat: 0 eerste kooplinks.
- Conclusie: DE blijft een bewijsprobleem (NL-levering), geen zoekprobleem. Er is niets versoepeld; DE-kandidaten blijven bewaard als NEEDS_EVIDENCE.

## Automatisch aangevuld bewijs

- 304 `getItem`-calls zijn gebruikt om een titel-only kandidaat van MPN/GTIN/aspecten te voorzien via de bestaande `evaluateOffer()`-route.
- 299 kandidaten bleven NEEDS_EVIDENCE na beoordeling; 154 zijn REJECT op een bestaande blokkeerstap. Geen enkele bestaande ACTIVE-aanbieding is verwijderd of verlaagd.
- De store bewaart alleen ACTIVE; NEEDS_EVIDENCE wordt niet gepersisteerd. Daarom is er in deze wave geen EVIDENCE_RECOVERY-pass op oude kandidaten uitgevoerd: er was geen lokale bron om uit te herstellen.

## Amazon en service kits

- Amazon: geen Creators API-clientreferenties in de omgeving (alleen associatietags). De bestaande 3.446 ACTIVE-aanbiedingen en 2.171 koopbare onderdelen zijn ongewijzigd. Geen Chromium- of transportwerk uitgevoerd.
- Service kits: geen nieuwe kitzoektocht en geen catalogusimport. De 49 kits blijven een aparte commerciële categorie met de bestaande bewijsregels.

## Streefdoelen

| Doel | Stand | Verschil |
|---|---:|---:|
| 7.000 koopbare onderdelen | 6.706 gemeten op productie | 294 te gaan |
| 7.500 koopbare onderdelen | - | 794 te gaan |
| 12.000 eBay ACTIVE-aanbiedingen | 11.424 gemeten op productie | 576 te gaan |
| Minder dan 20 calls per eerste kooplink | 5,21 | doel gehaald |

De 7.000 is met het resterende dagquotum niet haalbaar: 294 links × 5,21 calls = ongeveer 1.530 Browse-calls, en in dit venster waren 550 calls beschikbaar. De methode is klaar om in volgende vensters door te lopen op dezelfde dekking en dezelfde bewijsregels.

## Quotum

- Voor de wave: 550 van 5.000 resterend (reset 2026-12-11T08:00Z).
- Campagne: 490 calls (360 + 130), plus 5 calls voor de DE-meting en 6 calls voor twee smoke-tests van het script.
- Na de wave: ongeveer 45 calls resterend; de veiligheidsmarge is gerespecteerd.

## Release en live controle

- PR #288, drie verplichte checks groen (node-contract-tests, trust-audit, browser-e2e), squash-merge `799ff23`.
- Live gecontroleerd na de deploy: `/onderdeelnummer/65031290910/`, `/onderdeelnummer/94856480810/` en `/onderdeelnummer/94616202900/` geven HTTP 200 met een eBay-kooplink `data-offer-type="EXACT_MPN"` en een campagnepad (`campid`).
- Machinepaspoort: `/stihl-paspoort/` geeft HTTP 200 en de route `#maak=` staat in de pagina.
