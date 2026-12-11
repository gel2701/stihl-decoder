# Wave 8F — Shipping Evidence Recovery & Commerciële Scaling

Gemeten op 11 december 2026. Alle cijfers komen uit de runbestanden in
`output/wave8f/`, `output/wave8d/` en de live productie-endpoint. Niets is
geschat.

## 1. Uitgangssituatie (gemeten vóór deze wave)

| Meting | Waarde |
| --- | --- |
| Unieke koopbare onderdelen (productie) | 7.107 |
| eBay-onderdeelnummers met een kooplink | 5.359 |
| eBay ACTIVE aanbiedingen | 11.825 |
| Amazon ACTIVE aanbiedingen | 3.446 |
| eBay-onderdeelnummers met NL-levering | 4.207 |
| eBay-onderdeelnummers met DE-levering | 1.996 (1.152 daarvan DE-only) |
| Browse-quotum | 3.050 gebruikt, 1.950 over |
| Bulk-itemquotum (`buy.browse.item.bulk`) | 0 gebruikt, 5.000 over |

## 2. Waarom alle 212 herstelkandidaten op SHIPPING_NOT_CONFIRMED stonden

Vier oorzaken, alle vier aangetoond met live antwoorden:

1. **Geen postcode in de bestemmingscontext.** `buildEndUserContext()` stuurde
   alleen `country%3DNL`. De officiële Browse-gids eist ook de postcode wanneer
   een land postcodes gebruikt. Zonder postcode geeft eBay bij berekende
   verzending geen bruikbare bestemming terug.
2. **`getItem` levert de bestemming in een ander veld.** Bij berekende
   verzending is `shipToLocations` leeg en staat de bestemming in
   `shippingOptions[].shipToLocationUsedForEstimate` (`{postalCode: "1017AB",
   country: "NL"}`). Dat veld werd niet gelezen, dus bewezen NL-levering gold
   als "onbekend". Dit is de kern van de muur.
3. **Het bewijsregister bewaarde het verzendbewijs niet.** De zoekopdracht die
   de kandidaat vond, had `filter=deliveryCountry:NL` en HTTP 200. Die
   bevestiging werd wel gebruikt bij de vondst, maar niet in de snapshot
   opgeslagen. Elke latere offline herbeoordeling zag daardoor "onbekend".
4. **De LEVERINGSZOEKOPDRACHT gebruikte een andere header.**
   `searchPartSummariesForDelivery()` zette alleen de landcode in de context,
   terwijl de rest van de client (sinds deze wave) land + postcode gebruikt.

### Wat is aangepast

- `src/affiliate/EbayBrowseApiClient.js`: één `buildEndUserContext(country)`
  voor zoeken, sweep, `getItem` en `getItems`; NL-referentiepostcode `1017AB`
  (openbare stadsreferentie, geen persoonsadres), overschrijfbaar met
  `EBAY_CONTEXTUAL_ZIP`. `searchPartSummariesForDelivery()` gebruikt nu
  dezelfde context. Nieuwe `getItems()` voor het bulk-itemquotum, met een eigen
  OAuth-scope en een expliciete `BULK_SCOPE_UNAVAILABLE`-uitkomst.
- `src/affiliate/EbayShippingEvidence.js`: `shipToLocationUsedForEstimate`
  telt als bestemming. Een schatting voor een ander land bewijst NL niet.
- `src/affiliate/NeedsEvidenceLedger.js`: de snapshot bewaart nu het
  `deliveryCountry:NL`-bewijs en de schattingsbestemming, zodat herstel offline
  hetzelfde bewijs ziet als de vondst.
- `src/affiliate/OfferEvidenceMatcher.js`: Franstalige verkopersaspecten
  (`Numéro de pièce fabricant`, `Référence fabricant`) gelden als MPN-aspect.
  Alleen een exacte 11-cijferige match telt; de Two-Gate is niet versoepeld.

## 3. Postcodepilot (gecontroleerd, dezelfde aanbiedingen)

Vijf kandidaten, elk twee keer opgevraagd met `getItem`
(`output/wave8f/postcode_pilot.json`):

| Context | `shippingOptions` terug | schatting voor NL | NL-levering bevestigd |
| --- | --- | --- | --- |
| `country=NL` (oud) | 5 / 5 | 0 / 5 | 0 / 5 |
| `country=NL,zip=1017AB` | 5 / 5 | 5 / 5 | 5 / 5 |

De oude context geeft dus een verzendoptie zonder bestemming; de postcodecontext
geeft dezelfde optie mét `shipToLocationUsedForEstimate.country = NL`.

Pilot op 25 kandidaten (`wave8f_pilot_01`): 25× `getItem` met oude context en
25× met postcode gaven vóór de parserfix allebei lege `shipToLocations`; 20
gerichte `deliveryCountry:NL`-zoekopdrachten bevestigden 17 kandidaten. Na de
parserfix bevestigde `wave8f_pilot_02` bij 12 van 12 kandidaten de NL-levering
uit opgeslagen bewijs, zonder nieuwe oproep.

## 4. Bewijsherstel: resultaat en grens

- Alle 619 open kandidaten zijn herbeoordeeld; **0** daarvan kan met verzendbewijs
  alleen worden geactiveerd. Ze missen allemaal productidentiteit: geen enkele
  heeft een verkopers-MPN die het gezochte nummer bevat, en vrijwel geen enkele
  heeft een onderdeelnummer in een gestructureerd aspect.
- Gericht op kandidaten waar identiteit wél bewezen is: 8 kandidaten, 8
  `getItem`-oproepen, **6 geactiveerd**, 2 correct afgewezen
  (`CONFLICTING_MPN`, bewezen verkeerde match).
- Register: 662 kandidaten, 620 open, 40 hersteld, 2 afgewezen.
- Ontbrekend verzendbewijs is nooit als "niet leverbaar" behandeld; de
  classificatie blijft NL bevestigd / DE bevestigd / onbekend / expliciet
  uitgesloten.

## 5. Bulk-items (`getItems`)

- Het endpoint is een **Limited Release**-API (alleen voor geselecteerde
  partners) en vraagt de aparte scope `buy.item.bulk`.
- Onze applicatie is daar niet voor geautoriseerd: de tokenaanvraag met die
  scope wordt geweigerd (`BULK_SCOPE_UNAVAILABLE`), 5 pogingen, 0 items.
- Het quotum blijft dus ongebruikt (0 van 5.000). Er is geen quota-omzeiling
  toegepast.

## 6. MODEL_SWEEP vervolg

Twee batches, beide gestopt omdat de zoekdekking op was (niet omdat het budget
op was):

| Batch | Calls | Nieuwe eerste kooplinks | Calls per link | Bijzonder |
| --- | --- | --- | --- | --- |
| `wave8f_01` | 140 | 4 | 35,0 | dekking uitgeput na 108 eenheden |
| `wave8f_02` | 235 | 5 | 47,0 | prioriteitsmodellen geforceerd, 4 korte pagina's overgeslagen |
| **Totaal** | **375** | **9** | **41,7** | |

- Prioriteitmodellen MS 500i, HS 46, MSE 220, MS 150, TS 760, BR 340, BT 45 en
  HSA 56 zijn met `--force-models` vooraan gezet. Hun pagina's waren al gedekt;
  de opbrengst bleef nul.
- Korte pagina's worden niet meer verdiept: een pagina met minder dan 200
  resultaten heeft geen volgende pagina. Dat scheelt lege oproepen.
- Beste modellen: MS 311 (3 links uit 8 calls), FC 85 en FS 62 (elk 1 link uit
  10 calls), MS 650 (3 links uit 13 calls).
- DE-leveringsvarianten (`MODEL_DEEP|EBAY_DE|offset_400`) leverden 3 links uit
  17 calls; NL diepe pagina's 1 link uit 70 calls.

De opbrengst per link is structureel gedaald van 10,6 (Wave 8E) naar 41,7 calls.
Daarom is na 375 calls gestopt; de rest van het quotum is niet verbruikt.

## 7. Rapportage-integriteit

| Post | Aantal | Toelichting |
| --- | --- | --- |
| Door de runner getelde eenheden (Wave 8E) | 4.261 | 2.345 zoekopdrachten + 1.916 `getItem`-pogingen |
| Door eBay geregistreerd Browse-quotum (Wave 8E) | 3.050 | gemeten via Developer Analytics |
| Afzonderlijke `getItem`-oproepen in de herstelpass | 115 | alle 115 leverden geen nieuw bewijs |

Het verschil van 1.211 komt uit twee meetbare oorzaken:

1. **Cachetreffers.** De runner telt een `getItem` als oproep, ook wanneer het
   antwoord uit de geheugencache komt en er dus geen HTTP-verzoek vertrekt. In
   `wave8f_02` zijn 235 eenheden geteld tegen 228 echte HTTP-verzoeken
   (188 zoek + 40 `getItem` + 1 token), waarvan 7 cachetreffers.
2. **Meetvertraging.** De Analytics-teller loopt achter op de werkelijkheid. In
   `wave8e_01` stond de teller bij de start op 0 en na 1.053 eenheden op 130.
   Bij `wave8f_02` registreerde eBay 210 terwijl er 228 HTTP-verzoeken waren.

Vanaf deze wave telt de client echte HTTP-verzoeken
(`httpRequests`/`cacheHits`), zodat een volgende meting exact te herleiden is.

**Waarom staan 34 kandidaten als hersteld terwijl de herstelpass nul activaties
gaf?** Die 34 zijn niet door de herstelpass hersteld, maar later door de
modelsweep geactiveerd; `markRecovered()` schreef daar de notitie
`ACTIVATED_BY_MODEL_SWEEP`. De herstelpass van Wave 8E schreef 0 activaties.
In deze wave zijn 6 kandidaten door herstel geactiveerd en als
`ACTIVATED_BY_SHIPPING_EVIDENCE:GET_ITEM_WITH_ZIP` geregistreerd, plus 2 als
afgewezen. Er is geen dubbele registratie: een aanbieding wordt alleen
geschreven als de winkelsleutel nog niet ACTIVE is.

## 8. Commerciële stand na deploy (gemeten 2026-12-11T19:51:12Z)

| Doel | Nu | Doel | Tekort |
| --- | --- | --- | --- |
| eBay ACTIVE aanbiedingen | 11.825 → **11.840** | 12.000 | 160 |
| Unieke koopbare onderdelen | 7.107 → **7.117** | 7.500 | 383 |
| eBay-onderdelen met kooplink | 5.359 → **5.369** | — | — |
| NL-koopdekking (eBay) | 4.207 → **4.217** | — | — |
| DE-koopdekking (eBay) | 1.996 → **2.000** | — | — |
| Calls per eerste kooplink | 41,7 (8F) | < 10 | niet gehaald |

Alle 15 nieuwe aanbiedingen zijn op productie zichtbaar; de productie-store vult
zich bij boot aan met het archief (alleen toevoegen), dus de winkel groeide 1:1
mee van 9.101 naar 9.116 ACTIVE.

De winkel in de repo groeide van 9.101 naar 9.116 ACTIVE aanbiedingen
(NL 6.539, DE 2.577). Vijftien nieuwe eerste kooplinks: 9 uit de sweep en 6 uit
bewijsherstel.

## 9. Wat niet is gehaald en waarom

- **12.000 ACTIVE en 7.500 koopbaar**: de zoekdekking is uitgeput. De resterende
  1.530 Browse-calls hebben geen zinvolle eenheid meer; meer uitgeven zou alleen
  dezelfde pagina's opnieuw kopen.
- **Minder dan 10 calls per link**: nieuwe resultaten komen nu vooral van diepe
  pagina's die al eerder zijn gelezen. Zonder nieuwe listings of een nieuwe
  zoekvariant daalt de opbrengst niet verder.
- **Bulk-items**: niet geautoriseerd voor deze applicatie.
- **Amazon**: ongewijzigd; geen Creators-clientreferenties.

## 10. Release

- Snelle CI: gerichte tests lokaal (`wave8f_shipping_context`, `phase76a`,
  `phase80`, `de2`, `wave8e_needs_evidence_ledger`, `phase96`, `npm run
  test:gate`, `git diff --check`), daarna één GitHub Actions-run.
- Geen Codex Review, geen nieuwe audits of parallelle engines.
- Productievalidatie: `/api/database-monitor/buyable-parts.json` en drie
  onderdeelpagina's met een eBay-kooplink.

### Uitkomst

- CI: `node-contract-tests` (6 shards + aggregator), `browser-e2e` en
  `trust-audit` groen op head `3d72fc6`.
- Merge: PR #298 squash-merged als `3c7d7a2`.
- Productie na deploy: 7.117 koopbaar, 5.369 eBay-onderdeelnummers, 11.840 eBay
  ACTIVE, Amazon 3.446.
- Steekproef `/onderdeelnummer/42440071022/`, `/11470201200/` en
  `/41281200608/`: HTTP 200 met eBay-kooplink (campid 5339245312).
