# Wave 8C — high-yield activatie

Gemeten: 2026-12-11T00:32:24.383Z

## Strategieën

| Strategie | Calls | Kandidaten gezien | Unieke onderdelen | Eerste kooplinks | Calls per link |
|---|---:|---:|---:|---:|---:|
| MODEL_SWEEP | 282 | 655 | 293 | 38 | 7.42 |
| PART_LADDER | 331 | 0 | 1 | 1 | 331 |
| SERVICE_KITS | 68 | 3 | 0 | 0 | - |
| EVIDENCE_RECOVERY | 0 | 0 | 0 | 0 | - |

## Totalen

- Browse-calls: **1120**
- Nieuwe eerste kooplinks: **38**
- Nieuwe ACTIVE-aanbiedingen in de store: **38**
- Calls per eerste kooplink: **29.47** (Wave 8B: 48)
- Store nu: 8606 ACTIVE (NL 6187 / DE 2419)

## Runs

| Run | Calls | Eerste kooplinks | Calls per link | Gestopt |
|---|---:|---:|---:|---|
| wave8c_01 | 318 | 14 | 22.71 | PART_LADDER_BUDGET_REACHED |
| wave8c_02 | 26 | 0 | - | PART_LADDER_BUDGET_REACHED |
| wave8c_03 | 149 | 15 | 9.93 | PART_LADDER_BUDGET_REACHED |
| wave8c_04 | 320 | 11 | 29.09 | PART_LADDER_BUDGET_REACHED |
| wave8c_05 | 211 | 7 | 30.14 | PART_LADDER_BUDGET_REACHED |
| wave8c_06_recovery | 0 | 0 | - | PART_LADDER_BUDGET_REACHED |
| wave8c_07 | 96 | 1 | 96 | PART_LADDER_BUDGET_REACHED |

## Productie

- Koopbare onderdelen: 6574 -> 6612
- eBay koopbare onderdelen: 4826 -> 4864
- eBay ACTIVE-aanbiedingen: 11292 -> 11330
- Eindmeting productiesnapshot: 2026-12-11T01:09:48Z (aantal ongewijzigd na de deploy)

## Rapportage-integriteit: 48 batchresultaten tegenover 38 eerste kooplinks

De zeven runbestanden tellen samen **48** nieuwe eerste kooplinks. Na ontdubbeling blijven **38** unieke onderdelen over. Het verschil is geen fout en geen dubbel gepubliceerde aanbieding:

- 10 onderdeelnummers kregen in twee verschillende batches een eigen eerste kooplink en zijn dus twee keer geteld: 44016803300, 11080071050, 43086407900, 11081601501, 11081207000, 65031293010, 95129334030, 43081623201, 30010009223, 00001303007.
- Elke batch berekent zijn eigen resultaat tegen de store op het moment dat die batch start. Een onderdeel dat in batch 1 al een link kreeg, kan in batch 3 via een andere aanbieding opnieuw als nieuw eindresultaat van die batch verschijnen. Dat is een nieuwe ACTIVE-aanbieding, maar geen nieuwe eerste kooplink voor het onderdeel.
- Het commerciële eindresultaat is daarom **38 nieuwe eerste kooplinks** en **38 nieuwe ACTIVE-aanbiedingen**. De som van 48 is een batchteller en telt niet als campagneoogst.
- Vanaf Wave 8D rapporteert de runner daarom uitsluitend de ontdubbelde set `new_first_link_parts` uit de store, niet de som van batchtellers.

