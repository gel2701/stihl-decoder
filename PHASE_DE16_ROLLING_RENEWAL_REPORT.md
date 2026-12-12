# Phase DE-16 — gespreide Amazon-bewijsverversing (rolling renewal)

Vastgesteld op 12 december 2026. Basis: DE-15 (`#315`, `#317`, main `722e05a`).

Doel: voorkomen dat 1.657 Duitse Amazon-bewijzen op 11 januari 2027 tegelijk
vervallen, zonder de meetmotor, de bewijsregistratie of de wachtrij te vervangen.
Er is geen nieuwe architectuur bijgekomen: één planningsmodule, één script en één
test, bovenop `scripts/de14_evidence_batch.cjs`, `scripts/de13_evidence_batch.cjs`
en `scripts/amazon_de_refresh.mjs`.

## 1. Actuele aantallen geldige, verlopen en ontbrekende bewijzen

Gemeten op 12 december 2026 uit `data/affiliate/verified_amazon_registry.json`
(1.829 ACTIVE `amazon.de`-records):

| Stand | Records |
| --- | --- |
| Bruikbaar Duits bewijs | 1.674 |
| Verlopen bewijs | 0 |
| Zonder enig Duits bewijs (`NEEDS_EVIDENCE`) | 155 |
| Totaal | 1.829 |

Eerste vervaldatum: **6 januari 2027** (25 dagen marge). Van de 1.674 bruikbare
bewijzen zijn er 1.530 de enige Duitse koopoptie van hun onderdeel.

## 2. Vervaldatums per dag tot 12 januari 2027

| Vervaldatum | Bewijzen | Herkomst (`german_delivery_activation.phase`) |
| --- | --- | --- |
| 6 januari 2027 | 13 | AMAZON-DE-1 |
| 10 januari 2027 | 4 | DE-11 |
| 11 januari 2027 | 1.657 | DE-15 (5), DE-14 (210), DE-11 (870), DE-10 (142), AMAZON-DE-1 (391), DE-13 (39) |
| **Totaal t/m 11 januari** | **1.674** | |

Na 11 januari 2027 valt er niets meer te verversen dat nog werkt; de 155 records
zonder bewijs hebben geen datum en staan los.

## 3. Werkelijk opnieuw gecontroleerde ASIN's in deze fase

**0.** Dat is een uitkomst van de planning, geen achterstand:

- Alle 1.829 actieve records zijn vandaag (DE-15, 12 december 2026 rond 20:42)
  gemeten. Een hermeting op dezelfde dag levert dezelfde vervaldatum op
  (12 december + 30 dagen = 11 januari), dus zij spreidt niets en is verboden
  door de regel "recente bewijzen niet onnodig opnieuw onderzoeken".
- De 155 kandidaten zonder Duits bewijs zijn vandaag ook gemeten en zitten in de
  bestaande cooldown van drie dagen; de eerstvolgende toegestane hercontrole is
  **15 december 2026 20:42**.
- Het schema begint op **21 december 2026**. Vanaf die dag zijn per dag 88 ASIN's
  nodig; dat is de eerste dag waarop een verversing de vervaldatum écht
  verschuift.

De nieuwe wachtrij is wel aangemaakt en gecontroleerd: `queue:de16` schrijft
`data/affiliate/de14_evidence_queue.json` met `phase: DE-16` en 0 openstaande
regels; de bestaande runner meldt in dat geval `QUEUE_EMPTY` en doet niets. De
browsenrun zelf is in deze fase niet gestart, omdat er niets te meten was.

## 4. Nieuw bevestigde bewijzen

**0 in deze fase.** Er is geen bewijs geschreven, geen datum verschoven en geen
registerrecord gewijzigd. De 1.674 bevestigde bewijzen zijn die van DE-15.

## 5. Dagelijkse noodzakelijke capaciteit

| Post | Waarde |
| --- | --- |
| Te verversen bewijzen | 1.674 |
| Capaciteit per dag (gemeten: 30–34 per run, 3 runs) | 88 |
| Benodigde dagen | 20 |
| Eerste verversingsdag | 21 december 2026 |
| Laatste verversingsdag | 9 januari 2027 (2 dagen marge vóór 11 januari) |
| Piekmoment na spreiding | 88 per dag, 20 januari – 8 februari 2027 |
| Stabiele toestand daarna | 56 per dag (1.674 / 30) |
| Planning toereikend | ja (`capacity_sufficient: true`, 0 oninbaar) |

Het schema is niet met de hand verdeeld: `buildRollingRenewalPlan` rekent
`dagen = ceil(bewijzen / capaciteit)`, legt het einde twee dagen vóór de laatste
vervalsdatum en vult de dagen van achteren naar voren. Zo wordt niets eerder
herdateerd dan nodig en komt er geen nieuwe piek.

## 6. Status automatische of geassisteerde uitvoering

| Vorm | Status |
| --- | --- |
| Volledig automatische, geautoriseerde uitvoering | **Niet aanwezig en niet geclaimd.** |
| Geassisteerde browserverificatie | Huidige praktijk: `npm run queue:de16`, daarna drie browsenruns, daarna `amazon_de_refresh.mjs --apply --phase DE-16`. |
| Handmatig gestarte batchverwerking | Gelijk aan bovenstaand; de wachtrij is de uitvoerbare vorm. |

Onderzocht: de enige cron voor Duits bewijs is
`.github/workflows/de-evidence-refresh.yml` (dagelijks 04:20 UTC) en die werkt via
de eBay-API, niet via een browser. Een geplande Actions-job met de bestaande
Playwright-batch is technisch mogelijk (Playwright staat al in CI), maar is hier
niet gebouwd en niet getest. Amazon kan een datacenter-IP met een robotcontrole
beantwoorden; de fail-closed regel stopt de batch dan en ververst niets, terwijl
de planning stil achterloopt. Daarom blijft de uitvoering geassisteerd en is er
geen schema-actie toegevoegd.

## 7. Resterend risico voor onderdelen met één kooplink

- 1.530 onderdelen hebben precies één Duitse koopoptie; 1.529 daarvan hebben
  geldig bewijs en staan in het schema. Binnen elke vervaldatum gaan zij als
  eerste de wachtrij in, zodat een gemiste dag de minste koopknoppen kost.
- Restrisico: worden twee opeenvolgende dagen overgeslagen, dan schuift de
  planning op richting de vervaldatum. Oplossing: inhaalrun met
  `--capacity=120`; het schema herrekent en haalt de gemiste dag in.
- **Prioriteitsonderdeel `11231900600`**: dit onderdeel heeft één `amazon.de`-
  record (`B007TK16FC`, status `MISSING`) en géén andere Duitse koopoptie.
  Meting van vandaag: HTTP 200, juiste titel ("Stihl Genuine 1123 190 0600
  Rückspulfeder"), maar geen koopknop en geen Duitse leveringsbelofte. Het
  onderdeel verliest dus geen werkende link; het heeft er geen. Hercontrole na de
  cooldown op 15 december 2026; blijft de koopknop weg, dan is een alternatieve
  listing nodig (zie punt 8).

## 8. Status van de 155 onbewezen kandidaten

- 155 records op 155 verschillende onderdelen; geen enkel onderdeel heeft
  daarnaast een ander ACTIVE `amazon.de`-record, dus er is geen zusterlisting die
  het gat vult.
- Alle 155 zijn vandaag gemeten en afgewezen; de cooldown blokkeert hercontrole
  tot **15 december 2026 20:42**. Zij staan buiten het verversingsschema: een
  record zonder Duits bewijs krijgt geen nieuwe datum.
- Geen van de 155 is geactiveerd, gehermatcht of verwijderd. Een aantoonbaar
  onjuiste match is niet aangetroffen.
- Werkvoorraadregel: alleen opnieuw zoeken na de cooldown, en alleen wanneer een
  andere verkoper of een alternatieve listing mogelijk is. Een negatief resultaat
  wordt hergebruikt in plaats van in een lus opnieuw gemeten.

## 9. Productiecontrole en NL-regressies

`npm run verify:de14` tegen `https://www.stihldecoder.nl`, 12 december 2026:
9/9 checks groen (`all_200`, `amazon_button_kept`, `no_amazon_button_lost`,
`no_amazon_asin_lost`, `ebay_kept`, `german_tag_only`, `no_dutch_market`,
`proof_dates_present`, `proof_dates_inside_30_days`).

| Model | Amazon.de | eBay.de |
| --- | --- | --- |
| MS 170 | 80 → 80 | 200 → 200 |
| MS 260 | 94 → 94 | 292 → 292 |
| MS 261 | 69 → 69 | 247 → 247 |
| MS 880 | 49 → 49 | 276 → 276 |
| HT 131 | 71 → 71 | 382 → 382 |
| FS 300 | 58 → 58 | 256 → 256 |
| TS 420 | 45 → 45 | 240 → 240 |
| **Totaal** | **466 → 466** | **1.893 → 1.893** |

Geen Nederlandse product- of verzendgegevens gewijzigd (er is niets geschreven),
geen dubbele aanbiedingen, geen nieuwe SEO- of cataloguswijziging. De Duitse
koopknoppen en hun bewijsdata zijn ongewijzigd; `new proof dates 0` past bij een
fase zonder nieuwe meting.

## 10. Concrete vervolgstappen

1. **15 december 2026, na 20:42** — de 155 kandidaten opnieuw meten (cooldown
   voorbij), met `11231900600` als eerste. Alleen accepteren wat een echte Duitse
   leveringsbelofte toont.
2. **21 december 2026** — eerste verversingsdag: `npm run queue:de16`, drie
   browsenruns van ±34 ASIN's, daarna
   `node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence data/affiliate/de14_evidence_raw.json --phase DE-16`.
3. **Dagelijks 21 december – 9 januari** — dezelfde drie stappen, 88 ASIN's per
   dag. Eén dag overslaan mag (de wachtrij haalt in); twee dagen niet.
4. **Wekelijks** — `npm run plan:de16` en `npm run audit:de14`; bij
   `capacity_sufficient: false` direct een inhaalrun met `--capacity=120`.
5. **Na 8 februari 2027** — het ritme zakt naar 56 per dag; dat is de stabiele
   toestand. Nooit meer een volledige pass in één dag: dat maakt de volgende
   piek.
6. **Niet doen** — geen geplande Amazon-run claimen zolang er geen geteste
   scheduler is; geen bewijs herdateren zonder nieuwe meting; geen tweede
   meetmotor naast `de13_evidence_batch.cjs`.

## Technische controle

| Check | Uitkomst |
| --- | --- |
| `node tests/de16_rolling_renewal.test.js` | 9 checks groen |
| `node tests/de14_evidence_continuity.test.js` | 9 checks groen |
| `node tests/de11_amazon_refresh.test.js` | 9 checks groen |
| `npm run test:gate` | groen |
| `npm run plan:de16` / `queue:de16` | schema 20 dagen, 0 due op 12 december |
| `npm run verify:de14` | 9/9 op productie |

Nieuwe bestanden: `src/affiliate/AmazonRollingRenewal.js` (planning),
`scripts/de16_renewal_schedule.mjs` (schema en wachtrij van vandaag),
`tests/de16_rolling_renewal.test.js` (9 contractchecks),
`data/affiliate/de16_renewal_plan.json` (gemeten schema),
`npm run plan:de16`, `queue:de16`, `test:de16`. Gewijzigd:
`scripts/de14_evidence_batch.cjs` geeft de fase van de wachtrij door aan de
bestaande motor, zodat een DE-16-run zich als DE-16 registreert.
