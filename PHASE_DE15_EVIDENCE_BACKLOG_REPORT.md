# DE-15 — Uitvoering van de achterstand in Duitse Amazon-bewijzen

Datum: 12 december 2026. Basis: DE-14, productiecommit `79655e4`.

Deze fase bouwt niets nieuws: zij gebruikt de bestaande audit, wachtrij, batchmeting
en toepassing (`scripts/de14_evidence_audit.mjs`, `scripts/de14_evidence_queue.mjs`,
`scripts/de14_evidence_batch.cjs` → `scripts/de13_evidence_batch.cjs`,
`scripts/amazon_de_refresh.mjs`). Elke meting hieronder komt uit een echte
productpagina op amazon.de met afleverlocatie 10115 Berlin.

## 1. ASIN's werkelijk opnieuw gecontroleerd

| Meting | Aantal |
|---|---|
| Actieve Duitse Amazon.de-records | 1.829 |
| Vandaag live gemeten in de cloud-browser | **1.829** (100%) |
| Daarvan met Duits leveringsbewijs | **1.657** |
| Daarvan zonder aanvaard bewijs | **172** |

De 1.657 bevestigingen bestaan uit 210 bewijzen die de DE-14-run van vanochtend al
vernieuwde en **1.447 bewijzen die DE-15 nieuw bevestigde**. Meting in 55 batches,
steeds de oudste vervaldatum eerst, met de bestaande wachtrij als voortgang.

Bron: `data/affiliate/de14_evidence_raw.json` (1.829 meetrecords),
`data/affiliate/de14_evidence_queue.json` (0 openstaand).

## 2. Nieuw bevestigde verzendbewijzen

| Meting | Voor DE-15 | Na DE-15 |
|---|---|---|
| Bewijs geldig (jonger dan 30 dagen) | 1.669 | **1.674** |
| Bewijsdatum 12-12-2026 | 210 | **1.657** |
| Records zonder enig Duits bewijs | 160 | **155** |
| Verlopen bewijs | 0 | **0** |
| Statussen gewijzigd | — | **0** |
| Nederlandse records gewijzigd | — | **0** |

Alle 1.657 vernieuwingen komen uit een nieuw gemeten Duitse leveringsbelofte plus
een zichtbare koopknop. Geen tijdstempel is zonder meting vernieuwd.

## 3. Niet bevestigde ASIN's

172 metingen leverden geen aanvaard bewijs op:

| Reden | Aantal |
|---|---|
| "Derzeit nicht verfügbar" (geen Duitse levering) | 119 |
| HTTP 404 (productpagina bestaat niet meer) | 26 |
| Overig: geen Duitse belofte of geen koopknop | 27 |

Deze records houden hun oude bewijs of blijven zonder bewijs. Fail-closed: er is
niets verlengd en niets als bevestigd getoond.

## 4. Resterende achterstand

| Groep | Aantal |
|---|---|
| Nog niet gemeten | **0** |
| Zonder enig Duits bewijs (`NEEDS_EVIDENCE`) | 155 |
| Bewijs verloopt 6 januari 2027 | 17 (13 van 7 dec, 4 van 11 dec) |

De wachtrij is leeg: `npm run queue:de14` meldt 0 openstaande vernieuwingen. De 155
records zonder bewijs zijn vandaag opnieuw gemeten en blijven `NEEDS_EVIDENCE`; zij
krijgen pas een koopknop bij een echte Duitse leveringsbelofte.

## 5. Nieuwe vroegste vervaldatum en bewijsverdeling

| Bewijsdatum | Records | Vervalt |
|---|---|---|
| 7 december 2026 | 13 | 6 januari 2027 |
| 11 december 2026 | 4 | 10 januari 2027 |
| 12 december 2026 | 1.657 | 11 januari 2027 |
| geen bewijs | 155 | — |

Vroegste vervaldatum: **6 januari 2027**, 24 dagen vanaf vandaag (was ook
6 januari, maar met 404 records in plaats van 17).

**Aandachtspunt:** doordat de hele achterstand in één pass is weggewerkt, vervallen
1.657 bewijzen op dezelfde dag (11 januari 2027). Dat is de tegenhanger van
maximale vernieuwing in één run. Spreid de volgende runs over meerdere dagen
(14–30 december) zodat de vervaldatums niet op één dag samenvallen; de wachtrij
ondersteunt dat met de regel "oudste eerst" en een limiet per run.

## 6. Benodigde dagelijkse capaciteit

| Kengetal | Waarde |
|---|---|
| Bewijzen te vernieuwen voor 6 januari | 1.674 |
| Dagen tot eerste vervaldatum | 24 |
| Strikt nodig per dag | **70** |
| Aanbevolen per dag (25% marge) | **88** |
| Maximum per run | 88 |

In deze omgeving haalt één browsermeting van ±95 seconden 30–34 ASIN's. De
capaciteit is dus ongeveer 30 per run van 2 minuten; 88 per dag vraagt drie runs.

## 7. Status van de bewijsverversingsworkflow

De procedure werkt en is vandaag volledig gebruikt:

1. `npm run audit:de14` — stand en risico's.
2. `npm run queue:de14` — herstartbare wachtrij met cooldown van 3 dagen voor
   mislukte metingen.
3. `require('./scripts/de14_evidence_batch.cjs').run(page, context, {limit, budgetMs})`
   in de geautoriseerde cloud-browser met 10115 Berlin.
4. `node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence data/affiliate/de14_evidence_raw.json --phase DE-15`.

Er is **geen geplande run**: geen cron of scheduler start de browsercontrole. De
uitvoering is geassisteerd en herstartbaar; claim dus geen automatische uitvoering.

Eén correctie in de code was nodig: de verversing overschreef de activatiefase van
een aanbieding (`german_delivery_activation.phase`). Daardoor verloren 1.656
records hun DE-10/DE-11-herkomst en viel de DE-12/DE-13-verantwoording terug van
387 naar 1 onderdeel. `src/affiliate/AmazonDeEvidenceRefresh.js` houdt nu de fase
en het activatiemoment vast en schrijft de vernieuwing in `refreshed_at` en
`refresh_phase`. `tests/de14_evidence_continuity.test.js` controleert dat.

## 8. Onderdelen dat koopbaarheid dreigt te verliezen

| Meting | Aantal |
|---|---|
| Onderdelen met maar één Duitse koopoptie | 1.530 |
| Daarvan verliest de enige optie binnen 21 dagen | **1** (`11231900600`) |

## 9. Productiecontrole voor en na

Baseline vóór de deploy: 466 Amazon.de- en 1.893 eBay.de-koopknoppen op de Duitse
pagina's. Na de deploy zijn dezelfde zeven onderdelen gecontroleerd: MS 170,
MS 260, MS 261, MS 880, HT 131, FS 300 en TS 420, plus Amazon.nl, eBay.nl en
eBay.de. Uitkomst staat in `data/affiliate/de14_production_verification.json` en
in de tabel hieronder.

| Controle | Voor | Na |
|---|---|---|
| Duitse Amazon.de-koopknoppen (7 pagina's) | 466 | **466** |
| eBay.de-koopknoppen (7 pagina's) | 1.893 | **1.893** |
| Checks van `npm run verify:de14` | — | **9/9 groen** |
| Regressies Amazon.nl / eBay.nl | 0 | **0** |

Na de deploy van `2936aae` staat de nieuwe bewijsdatum op productie:

| Pagina | 05.12.2026 | 07.12.2026 | 10.12.2026 | 12.12.2026 |
|---|---|---|---|---|
| MS 170 | 30 | 5 | 0 | **77** |
| MS 260 | 45 | 13 | 1 | **92** |
| MS 261 | 24 | 3 | 5 | **68** |
| MS 880 | 26 | 4 | 3 | **48** |
| HT 131 | 40 | 3 | 0 | **70** |

De resterende oude datums horen bij de 172 metingen die vandaag geen Duits
bewijs opleverden; die records houden hun vorige bewijs en krijgen geen nieuwe
datum.

## 10. Oorzaak dat verdere verwerking niet mogelijk was

De achterstand is niet blijven liggen door capaciteit: alle 1.829 records zijn
vandaag gemeten. Wat overblijft is geen achterstand maar een eigenschap van de
data:

- 155 records hebben geen Duitse leveringsbelofte op de productpagina. Amazon
  toont "Derzeit nicht verfügbar" of de pagina geeft 404; dan is er geen bewijs om
  te bevestigen en blijft de koopknop weg (fail-closed).
- 17 records zijn vandaag gemeten maar afgewezen; hun oude bewijs geldt tot
  6 januari 2027. Opnieuw meten mag pas na de cooldown van 3 dagen.

## Checks

| Check | Uitkomst |
|---|---|
| `node tests/de14_evidence_continuity.test.js` | 9 checks groen |
| `node tests/de13_german_coverage.test.js` | groen |
| `node tests/de12_german_coverage.test.js` | groen |
| `node tests/de11_amazon_refresh.test.js` | 9 checks groen |
| `node tests/de1_german_market.test.js` | 24 checks groen |
| `npm run test:gate` | 7 checks groen |
| `npm run audit:de14` | 1.829 actief, 1.674 geldig, 155 zonder bewijs |
| `npm run queue:de14` | 0 openstaand |
