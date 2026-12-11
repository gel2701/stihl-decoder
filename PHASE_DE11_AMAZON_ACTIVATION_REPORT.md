# Fase DE-11 — uitbreiding Amazon.de-activatie

Vastgesteld op 11 december 2026. Basis: DE-10, commit `a7ce036`. De
marktgebonden poort uit DE-10 is niet herbouwd; deze fase vult de wachtrij,
activeert de bewezen kandidaten en levert de bewijsverversing.

## 1. Uitgangspositie en eindstand

| | voor DE-11 | na DE-11 |
| --- | --- | --- |
| ACTIVE Amazon.de-aanbiedingen met Duits bewijs | 795 | **1.669** |
| Onderdelen met directe Amazon.de-kooplink | 790 | **1.663** |
| Aanbiedingen met Duits bewijs (alle statussen) | 806 | **1.680** |
| ACTIVE Amazon.de-aanbiedingen zonder Duits bewijs | 1.034 | **160** |
| Amazon.nl ACTIVE | 1.617 | 1.617 |
| Aanbiedingen in het register | 3.579 | 3.579 |

Het verschil 1.680 tegenover 1.669 is dezelfde groep als in DE-10: 11 records
met bewijs staan op `INCORRECT_MATCH_CONFIRMED` (Wave 6A) en zijn niet
koopbaar. Hun aantal is niet veranderd.

## 2. Wat er is gecontroleerd

- 1.176 ASIN's in de bewijsadministratie: 953 nieuwe uit de wachtrij en 223 die
  al in DE-10/AMAZON-DE-1 waren gecontroleerd.
- 0 CAPTCHA-stops, 0 blokkades, 0 mislukte runs. De runner stopt bij een
  robotcontrole en hervat daarna waar hij was.
- Afleverlocatie bij elke meting: `10115 Berlin` (expliciete Duitse locatie).
- Prioriek: eerst onderdelen zonder enige Duitse koopmogelijkheid (74), dan
  onderdelen met alleen eBay.de (7), dan de rest (953).
- De 81 eerder onderzochte kandidaten zijn niet opnieuw bezocht; hun negatieve
  meting was één dag oud en er was geen nieuw bewijs.

## 3. Uitkomst per rapportpunt

1. **ASIN's gecontroleerd:** 1.176 (953 nieuw in deze fase).
2. **Kandidaten met nieuw Duits bewijs:** 874 aanbiedingen op 873 onderdelen.
3. **Nieuwe ACTIVE Amazon.de-aanbiedingen:** geen nieuwe records. 874 bestaande
   ACTIVE-aanbiedingen kregen hun Duitse leveringsbewijs; het aantal ACTIVE
   blijft 1.829 omdat er geen aanbieding bij komt of af gaat.
4. **Extra unieke onderdelen met Amazon.de-kooplink:** 873 (790 → 1.663).
5. **Eerste Duitse directe koopmogelijkheid:** 873 onderdelen. Daarvan hadden
   844 onderdelen nog geen enkel Duits kanaal (geen Amazon.de-bewijs en geen
   eBay.de-link).
6. **Alternatieve ASIN's:** 209 kandidaten gevonden voor 72 van de 81
   prioriteitsonderdelen; 208 daarvan leveren aantoonbaar naar `10115 Berlin`.
   **0 geactiveerd** — zie §5.
7. **NEEDS_EVIDENCE per reden:** 160 ACTIVE aanbiedingen zonder Duits bewijs:
   - 81: eerder onderzocht, geen Duits leveringsbewijs (niet herhaald);
   - 79: nieuwe meting zonder Duits leveringsbewijs (`NO_GERMAN_DELIVERY_PROOF`:
     geen Duitse belofte, geen buy-knop of niet leverbaar naar 10115);
   - 9 onderdelen zonder bruikbaar alternatief bij de zoekcontrole.
8. **Status bewijsverversing:** gebouwd en getest, zie §4.
9. **Productiecijfers voor/na:** zie §6.
10. **Amazon.nl en eBay.nl/de:** ongewijzigd, zie §7.

## 4. Bewijsverversing (herbruikbaar patroon van de eBay-verversing)

- `src/affiliate/AmazonDeEvidenceRefresh.js` — pure logica: vers bewijs wordt
  hergebruikt, bijna verlopen bewijs wordt eerst gepland, verlopen bewijs faalt
  gesloten, en alleen een geaccepteerde meting (HTTP 200, Duitse afleverlocatie,
  buy-knop, tijdstempel binnen 30 dagen, dezelfde ASIN) wordt een nieuw feit.
- `scripts/amazon_de_refresh.mjs` — begrensd en herstartbaar: droogloop is de
  standaard, `--apply` schrijft met back-up, `--parts=N` begrenst de run,
  `--window-days` bepaalt hoe vroeg bewijs aan de beurt komt, `--now` maakt de
  vervalcontrole reproduceerbaar.
- Alleen de Duitse velden van een bestaand ACTIVE-record kunnen wijzigen. Status,
  productmatch, titel, prijs, affiliate-URL en alle Nederlandse feiten blijven
  gelijk. Er wordt niets toegevoegd, verwijderd of automatisch gepubliceerd.
- Bewezen gedrag op de huidige dataset:
  - vandaag: 1.669 bruikbaar, 160 zonder bewijs, 0 verlopen, 0 wijzigingen;
  - op 20 januari 2027: 1.669 verlopen, 0 herschreven, 1.669 blijven verlopen
    (fail closed), 0 Nederlandse records gewijzigd.
- Twee nieuwe tests dekken dit gedrag; `node tests/de11_amazon_refresh.test.js`
  is 9/9 groen.

## 5. Waarom de alternatieve ASIN's niet zijn geactiveerd

Een nieuwe ASIN is een nieuwe aanbieding. Volgens `AGENTS.md` (regel 3 en 4) mag
die pas koopbaar worden na de volledige Two-Gate-productverificatie, waarin een
onafhankelijke bron de ASIN aan fabrikant, MPN en het fysieke product koppelt.
Een Amazon-titel alleen is geen zulke bron. Automatisch activeren zou
`ASIN_IDENTITY_UNVERIFIED` omzeilen en is daarom niet gedaan.

De vondsten staan klaar in `data/affiliate/de11_alternative_asins.json` met
per kandidaat: ASIN, titel, prijs, aflevertekst, Duitse leveringsuitkomst en het
oordeel `ALTERNATIVE_FOUND_NEEDS_TWO_GATE`. Ze zijn direct te gebruiken als
invoer voor de bestaande verificatiepijplijn.

## 6. Productie-uitkomst

De Duitse website publiceert onderdelen op de pagina's van 43 gepubliceerde
modellen (3.347 onderdelen). Van de 874 nieuwe bewijzen ligt **geen enkele** op
een onderdeel van een gepubliceerde Duitse modelpagina. De zichtbare Duitse
koopknoppen blijven daarom gelijk: 795 aanbiedingen op 790 onderdelen, met
dezelfde affiliatetag `srihldecode00-21`.

Dat is geen fout in de activatie maar de grens van de huidige publicatie: de
wachtrij bevatte alleen onderdelen buiten de gepubliceerde modellen. De 874
bewijzen worden zichtbaar zodra meer modellen worden gepubliceerd. Dit is na de
deploy op productie gecontroleerd (zie §7).

## 7. Bevestiging dat niets anders is veranderd

- Aanbiedingen voor/na: 3.579 → 3.579 (geen record toegevoegd of verwijderd).
- Statuswijzigingen: 0.
- Gewijzigde Nederlandse records: 0 (Amazon.nl ACTIVE blijft 1.617).
- `data/affiliate/ebay_offers.json`: niet gewijzigd.
- Elke nieuwe Duitse link draagt `tag=srihldecode00-21`; geen Nederlandse tag op
  een Duitse pagina.
- Verlopen Duits bewijs: 0 op het moment van de meting.

## 8. Herhalen

```bash
node scripts/de10_candidate_queue.mjs                 # wachtrij verversen
# browser: scripts/de10_evidence_runner.cjs (prioriteiten, limiet, budget)
npm run activate:de11                                 # bewijs toepassen
npm run refresh:amazon-de                             # verversing (droogloop)
npm run test:de11
```
