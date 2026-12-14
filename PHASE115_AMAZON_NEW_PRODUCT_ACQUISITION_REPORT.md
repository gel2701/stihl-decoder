# Fase 115 — Amazon New Product Acquisition & Coverage Growth

Gemeten op 14 december 2026, 14:20–15:20 UTC, op productie `https://www.stihldecoder.nl`
(commit na release `6892e01aed455d60ef378deb143927abf17183f8`).

## 1. Uitkomst in één alinea

Er is geen nieuwe, geautoriseerde bron met nieuwe ASIN's gevonden. Zes kanalen zijn
onderzocht; alleen het bestaande bewijsarchief is bruikbaar en dat archief bevat
alleen al eerder geziene ASIN's. Uit dat archief zijn 108 combinaties gekomen die
alle bestaande poorten passeren en nog niet ACTIVE waren. Daarvan zijn er 14
geactiveerd via de bestaande eigenaarrelease. Dat leverde 2 nieuwe onderdelen met
een directe Amazon-link en 1 echt eerste kooplink op. Nieuwe unieke ASIN's: **0**.

## 2. Bronnen: wat werkelijk beschikbaar is

| # | Bron | Stand | Bewijs |
|---|---|---|---|
| 1 | Amazon Creators API (PartnerNet) | **Niet beschikbaar** | `MISSING_ENV`; geen `AMAZON_CREATORS_CLIENT_ID`/`_SECRET` in de omgeving |
| 2 | SiteStripe-batchimport | **Functie klaar, geen invoer** | `SITESTRIPE_BATCH_NOT_CONFIGURED`; geen batchbestand of persistente invoer aanwezig |
| 3 | Leveranciersfeed met ASIN's | **Niet beschikbaar** | `SUPPLIER_FEED_NOT_CONFIGURED`; `data/sources/ghs_stihl_source_ledger.json` heeft onderdeel → catalogus-URL, geen ASIN |
| 4 | Bestaand linkbestand | **Niet beschikbaar** | `EXISTING_LINKS_FILE_NOT_CONFIGURED` |
| 5 | Bewijsarchief (`output/*/product_checks_amazon_*.json`) | **Actief** | `EVIDENCE_ARCHIVE: READY`, 22 archieven, 9.023 kandidaten |
| 6 | STIHL-kennisbank (afgeleide bundel) | **Toegang ontbreekt** | `scripts/wave8i_knowledge_recovery.mjs` meldt `KNOWLEDGE_BANK_ACCESS_UNAVAILABLE`; geen Windows-pad en geen `KNOWLEDGE_BANK_DEPLOY_KEY` in deze omgeving. Niets geïmporteerd. |

### Creators API: de exacte voorwaarden

- Het account moet definitief zijn toegelaten tot Amazon Associates voor **elke**
  marktplaats waarvoor je de API gebruikt (amazon.nl en amazon.de zijn aparte
  accounts/tags).
- Minimaal **10 qualified sales in de laatste 30 dagen** per account. Zonder
  verkopen in 30 opeenvolgende dagen vervalt de toegang weer.
- Registratie via Associates Central → Creators API, daarna credentials
  (client-id, client-secret, versie) genereren.
- Startquotum: 1 request per seconde en 8.640 per dag; daarna schaalt het mee met
  shipped revenue. `SearchItems`, `GetItems`, `GetVariations`, `GetBrowseNodes`;
  marktplaats via de `x-marketplace`-header met een geldige partner-tag.
- PA-API 5 is vervallen: oude AWS-sleutels werken niet meer.

De affiliate-tags `AMAZON_ASSOCIATE_TAG_NL` en `AMAZON_ASSOCIATE_TAG_DE` zijn
aanwezig, maar een tag geeft geen productzoekrecht. Zonder de vier
Creators-variabelen blijft bron 1 dicht.

## 3. Wat er technisch is gevonden en gerepareerd

1. **Bron B sloeg twee archieven over.** `ARCHIVE_PHASES` miste `phase112_wave6` en
   `phase113_wave7` terwijl beide bestanden op schijf staan; 413 productcontroles
   zijn nooit gelezen. Toegevoegd. Een test faalt nu zodra een archief in `output/`
   niet is geregistreerd.
   Gemeten opbrengst van die twee archieven: **0 kandidaten**, omdat geen enkele
   titel precies één canoniek onderdeelnummer noemt. De blinde vlek is weg, er is
   niets verzonnen.
2. **De activatieroute kon maar één releasedocument lezen.** `activate-released`
   las altijd `amazon_owner_release_113d.json`, waardoor een latere eigenaarrelease
   onmogelijk was (de eerste poging gaf `APPROVAL_ID_MISMATCH`). Nu kiest
   `release=<naam>` een document uit `data/affiliate/amazon_owner_release_<naam>.json`
   met een strikt naamprincipe; het approval-id moet nog steeds kloppen en elke
   kandidaat gaat opnieuw door alle poorten.
3. **Meetbaarheid.** `scripts/phase115_acquisition_report.mjs` beoordeelt elke
   archiefcombinatie met de bestaande engine en schrijft
   `output/phase115/phase115_acquisition.json`. Het script leest alleen: geen
   netwerk, geen writes naar queue, registry of overlay.

Er is geen nieuwe crawler, wachtrij, feedadapter of engine gebouwd.

## 4. Gemeten opbrengst van de bronnen

| Meting | Waarde |
|---|---:|
| Archieven gelezen | 22 van 22 |
| Archiefkandidaten | 9.023 (4.140 amazon.nl, 4.883 amazon.de) |
| Verschillende onderdelen in die kandidaten | 2.158 |
| Verschillende ASIN's in die kandidaten | 7.472 |
| Al ACTIVE | 2.644 |
| In registry maar niet ACTIVE | 31 |
| Nieuwe onderdeel-ASIN-combinaties (niet in registry) | 6.348 |
| … waarvan de ASIN al in de registry stond | 434 |
| … met een ASIN die nog niet in de registry stond | 5.914 |
| **Nieuw ontdekte ASIN's** | **0** |
| Activeerbaar na alle poorten | 108 (86 onderdelen) |
| `NEEDS_EVIDENCE` | 5.621 |
| Afgekeurd | 619 |
| Onderdelen zonder enige koopoptie in de catalogus | 10.935 van 18.480 |

De 5.914 "ASIN's niet in de registry" zijn geen ontdekkingen: elke ASIN komt uit
een eerder productcontrolebestand. Volgens de opdracht telt hergebruik van een
archiefhit niet als nieuwe vondst, dus die teller blijft 0.

Belangrijkste blokkades in de 5.621 `NEEDS_EVIDENCE`-gevallen:
`BRAND_NOT_VERIFIABLE` 4.141, `MISSING_BRAND` 706, `AMBIGUOUS_MULTIPLE_PART_NUMBERS`
442, kit/variant (`TUNE_UP_KIT` 43, `REPAIR_KIT` 91, `COMPLETE_ASSEMBLY` 82,
`MULTI_COMPONENT_SET` 38, `SERVICE_KIT` 10),
`INDEPENDENT_ASIN_CORROBORATION_MISSING` 54, multipack 12, geen leveringsfeit 2.
Afgekeurd: `EXACT_PART_NUMBER_NOT_IN_TITLE` 576, complete machine 43.

## 5. Wat er in productie is geactiveerd

De eigenaarrelease `data/affiliate/amazon_owner_release_115a.json` bevatte 15
kandidaten. Selectieregel: eerst het onderdeel dat zijn eerste koopoptie krijgt,
dan het onderdeel dat zijn eerste Amazon-link krijgt, daarna één kandidaat per
onderdeel met de minste bestaande ACTIVE-aanbiedingen (DE vóór NL). Titels met een
aantal of een set zijn overgeslagen (9 stuks), zodat niemand een 4-pack of
50-stuksdoos als één onderdeel krijgt.

Resultaat van de release op productie: **15 beoordeeld, 14 ACTIVE, 1 al ACTIVE,
0 `NEEDS_EVIDENCE`, 0 afgekeurd** (15:12 UTC).

| Marktplaats | Onderdeel | ASIN | Rol |
|---|---|---|---|
| amazon.nl | 30030006813 | B003ZULE7K | **eerste koopoptie van dit onderdeel** |
| amazon.de | 00009580923 | B003RJX3DC | eerste directe Amazon-link |
| amazon.de | 94900007900 | B01HHOO9US | extra productoptie |
| amazon.de | 11211201617 | B00JW5Y2N0 | extra productoptie |
| amazon.de | 00003500520 | B01A9F2XRS | extra productoptie |
| amazon.nl | 42231901001 | B007TK1I9Q | extra productoptie |
| amazon.nl | 94900007915 | B001OKDAY8 | extra productoptie |
| amazon.nl | 94900007850 | B000PCAEF4 | extra productoptie |
| amazon.nl | 07813198410 | B007TJKHVM | extra productoptie |
| amazon.nl | 00009302619 | B00KVFL7L0 | extra productoptie |
| amazon.de | 41331241500 | B014FFPQEA | extra productoptie |
| amazon.de | 40037102115 | B0H1HNDP5C | extra productoptie |
| amazon.de | 11236403200 | B0CGF1XXF1 | extra productoptie |
| amazon.de | 11286403206 | B00NMXNN10 | extra productoptie |

`30050003905` / `B003RJPS58` bleef `ALREADY_ACTIVE`; die is niet dubbel geteld.

Vóór de release: 3.461 ACTIVE, 2.171 unieke onderdelen, NL 1.632, DE 1.829.
Na de release: **3.475 ACTIVE, 2.173 unieke onderdelen, NL 1.638, DE 1.837**.
Alle drie de publieke bronnen geven hetzelfde: `coverage.json`,
`buyable-parts.json` en het `growth`-blok van `/intern/amazon-continuous`.
Unieke onderdelen met een Amazon- of eBay-kooplink: 7.544 → **7.545** (de ene kant
was al eBay-gedekt).

Live gecontroleerd op echte onderdeelpagina's (HTTP 200, juiste ASIN en tag):

- `/onderdeelnummer/30030006813/` → `amazon.nl/dp/B003ZULE7K?tag=srihldecoder2-21`
- `/onderdeelnummer/00009580923/` → `amazon.de/dp/B003RJX3DC?tag=srihldecode00-21`
- `/onderdeelnummer/11236403200/` → `amazon.nl/dp/B0CGF1XXF1` (DE-aanbieding als tweede knop)
- `/onderdeelnummer/42231901001/` → `amazon.nl/dp/B007TK1I9Q?tag=srihldecoder2-21`

## 6. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Nieuwe productbronnen onderzocht | 6 |
| Bruikbare geautoriseerde bronnen | 1 (het bestaande bewijsarchief); 0 met nieuwe ASIN's |
| Prioriteitsonderdelen geselecteerd | 500 (Fase 112 zero-link werkqueue) |
| Onderdelen werkelijk doorzocht | 2.158 |
| Nieuwe unieke ASIN's | **0** |
| Nieuwe onderdeel-ASIN-combinaties | 6.348 gemeten; 108 activeerbaar; 14 geactiveerd |
| Nieuwe technische matches | 108 |
| Nieuwe ACTIVE Amazon.nl | 6 |
| Nieuwe ACTIVE Amazon.de | 8 |
| Nieuwe unieke onderdelen met Amazon-kooplink | 2 (2.171 → 2.173) |
| Nieuwe eerste kooplinks | 1 (`30030006813`, eerste koopoptie ooit) |
| Nieuwe GSC-modeldekking | MS 201: 0, MS 261: 0, MS 880: 0, FS 90: 0, MS 200: 0 — geen van de 14 onderdelen heeft een fitment op deze modellen en geen van de 500 prioriteitsonderdelen kwam in de bron voor |
| Kandidaten met aangevuld bewijs | 0 (geen nieuw bewijs verzameld; 14 activeerden op bestaand bewijs) |
| Resterende NEEDS_EVIDENCE | 17 in de queue; 5.621 archiefcombinaties in de meting |
| Bestaande ACTIVE behouden | **Ja** — 3.446 registry + 29 overlay, 0 afgekeurd, 0 onderdrukt |
| Nieuwe bron daadwerkelijk aangesloten | **Nee** — geen nieuwe bron; bestaande bron B is nu compleet |
| Automatische worker operationeel | **Ja** — 20 cycli, laatste 15:11 UTC, niet gepauzeerd, kill-switch uit |
| CI-status | Groen op #387 en #389: 6 contract-shards, `node-contract-tests`, `browser-e2e`, `trust-audit` |
| PR-nummer | **#387** (archief + meting + release), **#389** (releasekeuze), **#390** (dit rapport) |

## 7. Waarom de streefwaarde van 100 nieuwe ASIN's niet is gehaald

De streefwaarde vroeg om 500 prioriteitsonderdelen via nieuwe bronnen. Geen van de
zes kanalen geeft zonder toestemming toegang tot nieuwe productgegevens:

- Creators API: accounttoelating plus 10 qualified sales per 30 dagen per marktplaats.
- SiteStripe en bestaand linkbestand: er is geen door de eigenaar aangeleverde set
  links; de enige geteste link uit Fase 114 was al ACTIVE.
- Leveranciersfeed: geen enkele aanwezige dataset publiceert Amazon-ASIN's.
- Kennisbank: geen leestoegang vanuit deze omgeving.

Een batch van 500 onderdelen "doorzoeken" zonder bron zou alleen bestaande
archiefhits hergebruiken en dat is precies wat de opdracht verbiedt.

## 8. Eerstvolgende stap om de toegang echt te krijgen

1. Open Associates Central voor `srihldecoder2-21` (NL) en `srihldecode00-21` (DE)
   en controleer bij "Payment/Reports" het aantal qualified sales van de laatste
   30 dagen.
2. Zijn dat er per marktplaats 10 of meer: vraag via het Associates-contactformulier
   definitieve toelating en Creators API-toegang aan, en genereer daarna de
   credentials.
3. Zet de waarden in het Render-dashboard als `AMAZON_CREATORS_CLIENT_ID`,
   `AMAZON_CREATORS_CLIENT_SECRET` en (per marktplaats) de partner-tag en
   credential-versie. Zet ze niet in de repository.
4. Daarna kan `SearchItems` per onderdeelnummer zoeken en kan bron C alsnog
   honderden nieuwe ASIN's aanvoeren. De adapter staat al klaar; hij meldt nu
   `ADAPTER_READY_NO_QUERY_SCHEDULED` of `MISSING_ENV`.

Zijn er geen 10 qualified sales per marktplaats, dan is de commerciële route de
enige werkende: de beveiligde SiteStripe-batch (`?action=import-sitestripe`,
maximaal 500 links) of een leveranciersfeed met bewezen gebruiksrecht en ASIN's.

## 9. Ongewijzigd gebleven

Zoeklinkgenerator (36.960 links), ACTIVE-registry, runtime-overlay, scheduler,
affiliate-tags, Two-Gate, GTIN-controle, HistoricalMismatches,
marktplaats- en verzendvoorwaarden, kill-switches en alle eBay-code zijn niet
gewijzigd. Er is geen betaalde infrastructuur bijgekomen.
