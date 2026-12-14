# Fase 115B — Amazon Activation Expansion & First Buy-Link Growth

Gemeten op 14 december 2026, 18:01–18:40 UTC, op productie `https://www.stihldecoder.nl`
(commit `e4444385251c6dbaf5b8d0cd9afa4d36e912ef7b`, PR #394).

## 1. Uitkomst in één alinea

De rest van de 108 gemeten combinaties is volledig afgehandeld, maar er is
**niets geactiveerd**. Van de 108 waren er 29 al verwerkt in 113D en 115A; de
overige 79 combinaties op 66 onderdelen zijn opnieuw door alle poorten gehaald.
Vijf begrensde eigenaarreleasedocumenten zijn voorbereid en op productie met een
droge run gecontroleerd: alle 59 kandidaten daarin kregen `NEEDS_EVIDENCE`. De
oorzaak is één regel die dezelfde dag is gemerged (Wave 10C, PR #392): activeren
mag alleen met `independent_evidence_scope = ASIN_PART_RELATION`. De bronledger
noemt geen enkele ASIN, dus elke archiefkandidaat krijgt `PART_ONLY` en faalt
gesloten. Nieuwe ACTIVE: **0**. Bestaande dekking bleef gelijk: **3.475 ACTIVE,
2.173 onderdelen, 7.545 onderdelen met Amazon- of eBay-link**.

## 2. Nulmeting (18:01 UTC, commit `d95f80a9`)

| Meetpunt | Waarde |
|---|---:|
| Amazon ACTIVE-aanbiedingen | 3.475 |
| Unieke onderdelen met Amazon-link | 2.173 |
| Waarvan `amazon.nl` / `amazon.de` | 1.638 / 1.837 |
| Gecommitte registry-aanbiedingen | 3.579 |
| Persistente overlay-aanbiedingen | 29 (0 afgekeurd, 0 dubbel) |
| Unieke onderdelen met Amazon- of eBay-link | 7.545 |
| Continuous queue | 9.023 items |
| Queue-statussen | READY 15, NEEDS_EVIDENCE 23, ACTIVE 29, REJECTED 8, DISCOVERED 8.948 |
| Scheduler | niet gepauzeerd, kill-switch uit, 36 cycli, daglimiet 200/200 |

De productie buyable-snapshot voor de prioritering is
`output/phase115b/production_buyable_parts.json` (18:02:01 UTC, 7.545 onderdelen
met een koopoptie en de marktplaatsen per onderdeel).

## 3. De restlijst van de 108 matches

| Stap | Aantal |
|---|---:|
| Gemeten READY in Fase 115 | 108 (86 onderdelen) |
| Al verwerkt in 113D (15) en 115A (15) | 29 |
| Resterend na deduplicatie | **79 (66 onderdelen)** |
| … `amazon.nl` / `amazon.de` | 41 / 38 |
| … titel met aantal of set (apart gehouden) | 24 |
| Dubbel voorkomen van dezelfde combinatie | 0 |

De 29 verwerkte combinaties zijn niet opnieuw aangeboden. De 79 resterende zijn
voor de zekerheid opnieuw door `evaluateAmazonCandidate()`, `TwoGateVerifier`,
`HistoricalMismatches`, `VerifiedOfferRegistry`, de marktplaats- en
verzendvoorwaarden en de verpakkingscontrole gehaald.

## 4. Prioritering tegen de actuele dekking

Prioriteit is berekend tegen de live buyable-snapshot, niet tegen een aanname:

| Prioriteit | Betekenis | Aantal |
|---|---|---:|
| A | onderdeel heeft geen enkele koopoptie (Amazon of eBay) | **0** |
| B | onderdeel heeft alleen een eBay-link | **0** |
| C1 | onderdeel heeft alleen de andere Amazon-marktplaats | **5** |
| C2 | onderdeel heeft deze marktplaats al | **74** |

Alle 66 onderdelen hadden dus al een directe Amazon-link. Er was geen eerste
koopmogelijkheid en geen eerste Amazon-link meer in deze voorraad. De 5 C1-
combinaties zouden een tweede marktplaatslink opleveren (bijvoorbeeld
`00003500520` op `amazon.nl` terwijl het onderdeel alleen `amazon.de` had).

## 5. Droge productiecontrole per voorbereide release

Vijf documenten (`115b1` … `115b5`, elk maximaal 15 kandidaten, eigen
approval-id) zijn op productie met `dry_run=true` gecontroleerd op commit
`e4444385`. Ruwe antwoorden:
`output/phase115b/production/dryrun_115b1.json` … `dryrun_115b5.json`.

| Meetpunt | 115b1 | 115b2 | 115b3 | 115b4 | 115b5 | Totaal |
|---|---:|---:|---:|---:|---:|---:|
| Kandidaten beoordeeld | 15 | 15 | 15 | 13 | 1 | **59** |
| READY | 0 | 0 | 0 | 0 | 0 | **0** |
| Nieuw ACTIVE Amazon.nl | 0 | 0 | 0 | 0 | 0 | **0** |
| Nieuw ACTIVE Amazon.de | 0 | 0 | 0 | 0 | 0 | **0** |
| Eerste kooplinks | 0 | 0 | 0 | 0 | 0 | **0** |
| Eerste Amazon-links | 0 | 0 | 0 | 0 | 0 | **0** |
| Extra aanbiedingen | 0 | 0 | 0 | 0 | 0 | **0** |
| ALREADY_ACTIVE | 0 | 0 | 0 | 0 | 0 | **0** |
| NEEDS_EVIDENCE | 15 | 15 | 15 | 13 | 1 | **59** |
| REJECTED | 0 | 0 | 0 | 0 | 0 | **0** |
| Werkelijk zichtbare directe kooplinks | 0 | 0 | 0 | 0 | 0 | **0** |

Verdeling van de eerste faalreden over de 59: `INDEPENDENT_EVIDENCE_SCOPE_UNKNOWN`
46, `BRAND_NOT_VERIFIABLE` 13. Marktplaatsen: 32 `amazon.nl`, 27 `amazon.de`.
Omdat geen document een passerende kandidaat bevat, zijn de vijf documenten weer
ingetrokken: `scripts/phase115b_release_plan.mjs` verwijdert elk `115b*`-document
zonder passerende kandidaat. De volledige kandidatenlijst met status en reden
blijft bewaard in `output/phase115b/phase115b_plan.json`.

## 6. De regel die werkelijk blokkeert

Wave 10C (PR #392, dezelfde dag gemerged) voegt één fail-closed eis toe aan
`evaluateAmazonCandidate()` en `activateContinuousOffer()`:

- `independent_evidence_scope` moet exact `ASIN_PART_RELATION` zijn;
- het bewijs moet gedateerd zijn;
- voor `amazon.nl` moet het leveringsdoel als `NL_CONFIRMED` vastliggen;
- voor `amazon.de` moet DE-levering met bewijs vastliggen.

De scope komt uit `readIndependentEvidenceMap()`: alleen een ledgerrecord dat de
ASIN zelf noemt, geeft `ASIN_PART_RELATION`. Gemeten:

| Meting | Waarde |
|---|---:|
| Records in `data/sources/ghs_stihl_source_ledger.json` | 16.522 |
| Records die een ASIN noemen | **0** |
| Archiefcombinaties met een onafhankelijke bewijs-URL | 4.931 |
| Archiefcombinaties met scope `ASIN_PART_RELATION` | **0** |
| Resterende 79 combinaties met scope `ASIN_PART_RELATION` | **0** |

Daarmee is de hele archiefbron onder de huidige regel niet activeerbaar. Dat is
geen fout in de uitvoering: Wave 10C meet zelf dat release 115A onder de nieuwe
regel 0 READY en 15 `NEEDS_EVIDENCE` geeft (`INDEPENDENT_ASIN_RELATION_UNSUPPORTED`,
`BRAND_NOT_VERIFIABLE`), en 113D hetzelfde. De hele archiefmeting komt op 8.909
`NEEDS_EVIDENCE`, 114 `REJECTED`, 0 READY
(`output/wave10c/wave10c_evidence_enrichment.json`).

## 7. Bewijsaanvulling (sectie 7 van de opdracht)

`scripts/phase115b_evidence_gaps.mjs` meet welke combinaties in een later
archief een vollediger bewijsstuk hebben dan de controle die de lezer als eerste
tegenkwam (Fase 115 bewaarde de oudste controle per combinatie):

| Meting | Waarde |
|---|---:|
| Archiefcombinaties | 9.023 |
| Combinaties met meer dan één controle | 1.063 |
| … met een later leveringsfeit | 690 |
| … dat onder de oude regel naar READY zou gaan | 29 |
| … dat onder de huidige regel naar READY gaat | **0** |
| … op een onderdeel zonder enige koopoptie | 0 |

Er is dus geen bewijs verzonnen of versoepeld. De 29 herstelde combinaties
stranden alsnog op de ontbrekende ASIN-scope, en geen ervan raakt een onderdeel
zonder koopoptie. De 24 kandidaten met een aantal- of settitel in de titel zijn
niet vrijgegeven; zij blijven `NEEDS_EVIDENCE` tot de verkochte hoeveelheid
bewezen is.

## 8. Verplichte totalen

| KPI | Resultaat |
|---|---:|
| Oorspronkelijke matches | 108 |
| Resterende matches na deduplicatie | 79 (66 onderdelen) |
| Releases uitgevoerd | 0 (5 voorbereid en droog gecontroleerd; alle kandidaten geweigerd door de bewijsregel) |
| Nieuwe ACTIVE totaal | 0 |
| Nieuwe unieke Amazon-onderdelen | 0 |
| Nieuwe eerste koopmogelijkheden | 0 |
| Kandidaten met aangevuld bewijs | 0 (29 technisch hersteld, 0 activeerbaar) |
| Totale Amazon ACTIVE na verwerking | 3.475 |
| Totale Amazon-dekking | 2.173 onderdelen |
| Totale Amazon + eBay-dekking | 7.545 onderdelen |
| Bestaande ACTIVE behouden | **Ja** — 3.475 ACTIVE, 29 overlay, 0 afgekeurd, 0 onderdrukt |
| Scheduler operationeel | **Ja** — 36 cycli, laatste 18:26 UTC, niet gepauzeerd, kill-switch uit, daglimiet 200/200 |
| Openstaande bewijsblokkades | `ASIN_PART_RELATION` ontbreekt voor elke archiefcombinatie (0 van 9.023); eerste faalredenen van de 79: `NL_DESTINATION_NOT_EVIDENCED` 41, `MISSING_BRAND` 21, `INDEPENDENT_ASIN_RELATION_UNSUPPORTED` 17 |
| Productiecommit | `e4444385251c6dbaf5b8d0cd9afa4d36e912ef7b` |

## 9. Waarom er geen extra unieke onderdelen bij kwamen

Twee onafhankelijke oorzaken, beide gemeten:

1. **De voorraad zelf.** Alle 66 resterende onderdelen hadden al een directe
   Amazon-link. Prioriteit A en B waren leeg; er was geen eerste koopoptie en
   geen eerste Amazon-link meer te winnen. De 5 C1-combinaties zouden alleen een
   tweede marktplaatslink toevoegen.
2. **De bewijsregel.** Zelfs die extra aanbiedingen zijn niet toe te voegen,
   omdat de ASIN-identiteit niet onafhankelijk is onderbouwd. De bron die dat zou
   kunnen, staat nog niet open.

## 10. Wat er is behouden

- 3.475 ACTIVE-aanbiedingen en 29 overlay-records, geen enkele verwijderd.
- De gecommitte registry (3.579 aanbiedingen) en de runtime-overlay.
- 36.960 dynamische Amazon-zoeklinks, affiliate-tags per marktplaats.
- Two-Gate, GTIN-controle, `HistoricalMismatches`, marktplaats- en
  verzendvoorwaarden, kill-switches, daglimieten en checkpoints.
- De scheduler en de bestaande release-route (`activate-released`, `release=`,
  approval-id, maximaal 15).
- Geen eBay-codewijziging, geen nieuwe betaalde dienst, geen scraping.

## 11. Eerstvolgende stap om de 79 alsnog te openen

De enige route die de fail-closed regel respecteert, is een geautoriseerde bron
die een **ASIN aan een onderdeelnummer koppelt**:

1. **Leveranciers- of merchantfeed met ASIN per MPN** — dan krijgt elke
   combinatie `ASIN_PART_RELATION` en kan de bestaande route in batches van 15
   duizenden kandidaten verwerken.
2. **SiteStripe-batch of Creators API** levert wel ASIN's, maar geen
   identiteitsbewijs; die rijen komen in de queue als `NEEDS_EVIDENCE` en
   hebben daarna nog steeds een onafhankelijke ASIN-vermelding nodig.
3. **Ledger verrijken**: neem in `data/sources/ghs_stihl_source_ledger.json` per
   record het veld `asin` (of een product-URL die de ASIN noemt) op, met een
   gecontroleerde ophaaldatum. Zodra dat veld gevuld is, geeft
   `readIndependentEvidenceMap()` automatisch `ASIN_PART_RELATION`.

Zonder één van deze drie blijft de teller op 0. De code, de batches en de
metingen staan klaar; alleen het ASIN-bewijs ontbreekt.
