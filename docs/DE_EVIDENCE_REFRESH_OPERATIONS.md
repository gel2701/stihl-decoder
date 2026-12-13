# Duitse bewijsverversing — bediening en bewaking

Vastgesteld op 7 december 2026 (Phase DE-4E). Beschrijft hoe de dagelijkse
verversing van het Duitse leveringsbewijs operationeel draait. De technische
opzet staat in `.github/workflows/de-evidence-refresh.yml`,
`scripts/de4c_refresh_de_evidence.mjs` en `src/affiliate/DeEvidenceRefresh.js`.

## Waarom dit bestaat

De Duitse kooplinks verschijnen alleen zolang hun `deliveryCountry:DE`-bewijs
vers is (30 dagen). Alle 2.031 bevestigingen op 908 onderdelen zijn op één dag
geschreven (5 december 2026) en verlopen dus ook op één dag (4 januari 2027).
Zonder dagelijkse verversing verdwijnen ze die dag allemaal tegelijk.

## Benodigde repository-secrets

Settings → Secrets and variables → Actions:

| Secret | Bron |
| --- | --- |
| `EBAY_CLIENT_ID` | eBay Developer-app (productie-keyset) |
| `EBAY_CLIENT_SECRET` | idem |
| `EBAY_EPN_CAMPAIGN_ID` | EPN-campagne `5339245312` |

Zonder deze drie meldt de run `BLOCKED_NO_CREDENTIALS`: bestaand bewijs blijft
staan en verlopen bewijs wordt nooit als actueel gepresenteerd.

## Wat een run doet

1. **Draagt openstaand bewijs over.** Staat `automation/de-evidence-refresh`
   nog open (PR niet gemerged), dan wordt het nieuwste Duitse bewijs per
   listing uit die branch in de werkboom gezet (`scripts/de4e_carry_over_evidence.mjs`).
   Alleen de Duitse velden van bestaande records kunnen wijzigen; er wordt nooit
   een record toegevoegd of verwijderd. Zo overschrijft dag 2 de bevestigingen
   van dag 1 niet.
2. **Ververs't alleen wat due is.** Venster 28 dagen (levensduur 30), dus twee
   dagen marge. De achterstand wordt over de resterende dagen gespreid
   (`--per-day=auto`): 31–33 onderdelen per dag in plaats van de hele piek.
3. **Zoekt maximaal zes varianten per onderdeel**, in deze volgorde: de query
   die de listing eerder bewees, het geformatteerde onderdeelnummer, de GTIN
   (alleen bij geldige check digit), `STIHL <nummer>`, de dashed vorm, de Duitse
   titelwoorden en als laatste het compacte nummer. De identiteitsvarianten
   (onderdeelnummer, GTIN, titel) blijven altijd binnen de limiet; alleen het
   compacte duplicaat valt af.
4. **Schrijft alleen echt bewijs.** Een nieuwe bevestiging vereist HTTP 200 op
   de DE-filter *en* dat de listing in het antwoord terugkwam. Niet teruggeziene
   listings houden hun oude (eventueel verlopen) tijdstempel.
5. **Audit en PR.** `node scripts/de4c_evidence_audit.mjs` moet groen zijn; de
   run commit alleen `data/affiliate/ebay_offers.json` en
   `data/affiliate/de4c_refresh_report.json` en opent of actualiseert de PR naar
   `main`.

## Inhaalslag versus stabiele toestand

Het standaardvenster is 28 dagen (twee dagen marge onder de levensduur van 30).
Zolang al het bewijs op één dag is geschreven, valt het volledige bestand net
buiten dat venster: op 7 december 2026 verliep het bewijs over 28,2 dagen en
meldde de run `NO_WORK`. Voor zo'n inhaalslag start je de workflow met
`window_days=30`; de capaciteitsplanner plant dan 33 van de 908 onderdelen
(908 / 28 resterende dagen), waarna de dagelijkse cron het ritme overneemt.

## Quotum

Het werkelijke Browse-quotum is leidend: de run leest het quotum vóór de eerste
call en houdt 50 calls reserve. Bij HTTP 429 stopt de run en blijven de
resterende onderdelen voor de volgende dag staan (herstartbaar en idempotent).
Het vaste `budget`-input is alleen een bovengrens.

## Mergen van de verversings-PR

- **Standaard:** menselijke merge volgens `docs/RELEASE_MERGE_PROTOCOL.md`, na
  vier groene checks.
- **Minimale tussenkomst:** zet de repository-variabele
  `DE_REFRESH_AUTO_MERGE=true` (Settings → Secrets and variables → Actions →
  Variables). De job zet dan `gh pr merge --auto --squash` aan: GitHub merget
  pas als alle verplichte checks op de actuele head groen zijn. Zet de variabele
  weer op `false` (of verwijder hem) om terug te vallen op handmatige merge.
  Auto-merge moet in de repository-instellingen zijn toegestaan
  (Settings → General → Allow auto-merge).

## Wat je na een run controleert

`data/affiliate/de4c_refresh_report.json` (en de job-summary):

- `status`, `credentials.present`, `budget.used`/`budget.limit`;
- `plan.parts_checked`, `plan.parts_remaining`;
- `results.items_refreshed`, `results.items_not_returned`, `results.api_calls`;
- `evidence_after.usable`, `evidence_after.next_expiry`;
- `capacity.parts_per_day_required` vs `capacity.parts_per_day_sustainable`.

Na de merge: Render-deploy afwachten en `node scripts/de4_production_verification.mjs`
plus `node scripts/de3_launch_readiness.mjs` draaien.

## Amazon.de-bewijs (sinds DE-11)

Dezelfde regels gelden voor het Duitse Amazon-bewijs, met een eigen, begrensde
procedure omdat Amazon geen quotum-API heeft:

- **Meten:** `scripts/de10_evidence_runner.cjs` leest de productpagina met de
  Duitse afleverlocatie `10115 Berlin`. CAPTCHA of een onbereikbare pagina is
  geen bewijs en stopt de run; de volgende run hervat waar hij was.
- **Toepassen:** `scripts/amazon_de_refresh.mjs` (droogloop) of met `--apply`.
  Alleen de Duitse velden van een bestaand ACTIVE-record kunnen wijzigen.
- **Prioriteit:** bewijs dat binnen `--window-days` verloopt gaat voor; vers
  bewijs wordt nooit opnieuw opgevraagd.
- **Fail closed:** verlopen bewijs zonder nieuwe meting blijft verlopen. De
  Duitse knop verdwijnt dan, in plaats van een claim te tonen die niet meer
  klopt.
- **Controle:** `node scripts/amazon_de_refresh.mjs --now=2027-01-20T00:00:00Z`
  laat zien hoeveel bewijs op die datum zou verlopen en dat er niets wordt
  herschreven zonder nieuwe meting.
- **Status (sinds DE-12):** `npm run refresh:amazon-de:status` (of `--status
  --json`) leest alleen het register en meldt hoeveel bewijs bruikbaar is,
  hoeveel bijna verloopt, hoeveel verlopen is, hoeveel er nooit was en wanneer
  het eerstvolgende bewijs verloopt. Het schrijft niets.
- **Capaciteit:** het bewijs is 30 dagen geldig. De 874 bewijzen van 11 december
  2026 en de 795 van 10 december 2026 verlopen rond 9 en 10 januari 2027. De
  gemeten stand op 11 december 2026: 1.669 bruikbaar, 0 bijna verlopen, 0
  verlopen, 160 zonder bewijs; eerstvolgende vervaldatum **6 januari 2027**
  (26 dagen marge).
- **Planning:** meet de bijna verlopen records eerst, in blokken van ongeveer
  150 ASIN's per run (`scripts/de10_evidence_runner.cjs`), en pas daarna toe met
  `--apply --window-days=14`. Een run is herstartbaar: de runner hervat waar hij
  stopte en de CLI schrijft alleen wat een geaccepteerde meting heeft. Herhaal
dit wekelijks tot de vervaldatum, zodat geen Duitse knop zonder bewijs komt te
  staan. Zie de sectie hieronder voor de dagcapaciteit sinds DE-13.

## Amazon.de-bewijs — planning en dagcapaciteit (sinds DE-13)

`npm run plan:de13-evidence` (`scripts/de13_evidence_renewal.mjs --plan`) rekent
per dag uit hoeveel bewijzen verlopen, hoeveel dagen er nog zijn en hoeveel
herbevestigingen dat per dag vraagt. Uitvoer staat in
`data/affiliate/de13_evidence_renewal_plan.json`.

Gemeten stand op 11 december 2026, na de eerste verversingsbatch:

| Vervaldatum | Bewijzen | Dagen te gaan | Nodig per dag |
| --- | --- | --- | --- |
| 6 januari 2027 | 614 | 27 | 23 |
| 9 januari 2027 | 142 | 30 | 5 |
| 10 januari 2027 | 913 | 31 | 30 |

In totaal moeten 1.669 bewijzen vóór 6 januari opnieuw gemeten zijn: ongeveer
**65 per dag**. De batch is begrensd en herstartbaar:

1. `node scripts/de13_evidence_batch.cjs` in de cloud-browser meet de oudste
   40 bewijzen (Duitse afleverlocatie 10115 Berlin) en schrijft alleen naar
   `data/affiliate/de13_evidence_raw.json`.
2. `node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence data/affiliate/de13_evidence_raw.json --phase DE-13 --parts=40 --report data/affiliate/de13_refresh_report.json`
   past alleen geaccepteerde metingen toe.
3. De runner slaat ASIN's over die al een Duits bewijs in het DE-13-ledger
   hebben. Een tweede run gaat dus verder waar de eerste stopte.

De eerste batch van 11 december 2026: 40 ASIN's gemeten, 39 met Duits
leveringsbewijs, 39 bewijzen vernieuwd (vervaldatum 6 januari → 10 januari). Eén
ASIN zonder leveringsbewijs hield zijn oude bewijs; dat is fail closed. Geen
Nederlands record en geen aanbodstatus is gewijzigd.

## Amazon.de-bewijs — wachtrij, dagcapaciteit en uitvoeringswijze (sinds DE-14)

DE-14 vervangt het handmatige plannen door een meetbare wachtrij. De motor is
dezelfde als in DE-13; alleen de invoer (een persistente wachtrij) en het ledger
zijn nieuw.

### Commando's

1. `npm run audit:de14` — bewijsaudit, dagcapaciteit en de DE-13-dekking op
   recordniveau. Schrijft `data/affiliate/de14_evidence_audit.json`.
2. `npm run queue:de14` — vult de wachtrij in prioriteitsvolgorde en schrijft
   `data/affiliate/de14_evidence_queue.json`.
3. In de cloud-browser: `require('./scripts/de14_evidence_batch.cjs').run(page,
   context, { limit: 40, budgetMs: 95000 })`. Meet de wachtrij, schrijft
   `data/affiliate/de14_evidence_raw.json`, slaat gemeten ASIN's over.
4. `node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence data/affiliate/de14_evidence_raw.json --phase DE-14 --parts=<n>` —
   past alleen geaccepteerde metingen toe.
5. `npm run verify:de14` — meet de zeven verplichte modelpagina's op productie en
   vergelijkt met `data/affiliate/de14_production_baseline.json`.

### Prioriteiten

1. `SINGLE_GERMAN_OPTION_AT_RISK` — het onderdeel verliest zijn enige Duitse
   koopoptie binnen 21 dagen.
2. `EXPIRING_7_DAYS`, `EXPIRING_14_DAYS`, `EXPIRING_21_DAYS` — bewijs dat binnen
   die horizon verloopt, oudste eerst.
3. `EXPIRING_LATER` — bewijs met meer dan 21 dagen looptijd; hierdoor spread de
   verversing zich in plaats van één nieuwe piek te maken.
4. `MISSING_GERMAN_PROOF` — records zonder Duits bewijs. Zij staan achteraan en
   worden alleen gemeten, niet geactiveerd.

### Dagcapaciteit (gemeten 12 december 2026)

- 1.669 bruikbare bewijzen, eerste vervaldatum 6 januari 2027 (25 dagen).
- Strikt minimum 67 per dag; aanbevolen 84 per dag (25% marge); maximaal 252 per
  run bij drie runs per dag.
- Eén browsenrun haalt ongeveer 30-34 ASIN's in 95 seconden.
- De wachtrij slaat een ASIN die binnen drie dagen zonder bewijs is gemeten over,
  zodat een herstart niet in een lus blijft hangen.

### Toegestane uitvoering

- **Officiële Amazon-API** — geen product-API-toegang in dit account; niet
  gebruikt.
- **Geautoriseerde browsercontrole** — dit is de methode die DE-10, DE-11,
  DE-13 en DE-14 gebruiken: een gewone productpagina met Duitse afleverlocatie
  (10115 Berlin). Geen CAPTCHA omzeild, geen login, geen anti-botmaatregel
  omzeild. Bij een robotcontrole stopt de batch en blijft het bewijs staan.
- **Handmatig geassisteerde verificatie** — blijft de terugvaloptie: dezelfde
  wachtrij, dezelfde opdracht, alleen met een mens die de run start.

Er is **geen geplande run** aangetoond: de browsercontrole start alleen op
verzoek. Claim dus geen automatische uitvoering. De wachtrij is de uitvoerbare
vorm: elke run begint bij de eerste openstaande prioriteit.

### DE-15 — de hele achterstand in één pass

DE-15 heeft de volledige achterstand weggewerkt: 1.829 actieve Duitse
Amazon-records gemeten, 1.657 bewijzen vernieuwd, 155 records zonder Duits bewijs
blijven `NEEDS_EVIDENCE`.

```bash
npm run audit:de14          # stand, buckets en risico per onderdeel
npm run queue:de14          # wachtrij; 0 openstaand betekent: alles is gemeten
# in de cloud-browser, per run van ±95 seconden:
#   const { run } = require('<root>/scripts/de14_evidence_batch.cjs');
#   await run(page, context, { limit: 34, budgetMs: 95000 });
node scripts/amazon_de_refresh.mjs --apply --window-days=30 \
  --evidence data/affiliate/de14_evidence_raw.json --phase DE-15
```

Twee regels die uit DE-15 komen:

- **Meet niet méér dan nodig op één dag.** Eén volledige pass zet 1.657
  vervaldatums op dezelfde dag. Spreid de volgende runs over meerdere dagen met
  de regel "oudste eerst", zodat de vervaldatums niet samenvallen.
- **Een verversing activeert niets opnieuw.** `german_delivery_activation.phase`
  blijft de fase die de aanbieding activeerde; de vernieuwing staat in
  `refreshed_at` en `refresh_phase`. Zo blijft de DE-11-herkomst leesbaar voor de
  DE-12/DE-13-verantwoording.
- **Een 404-pagina heeft geen afleverlocatie.** Navigeer eerst naar
  `https://www.amazon.de/` voordat je een batch start; anders stopt de meting
  terecht met `DELIVERY_LOCATION_NOT_GERMAN`.

### DE-16 — gespreide verversing (rolling renewal)

DE-15 zette 1.657 vervaldatums op één dag (11 januari 2027). Een tweede volledige
pass zou die piek alleen dertig dagen opschuiven. DE-16 verdeelt de verversing
over de dagen die er nog zijn. De motor blijft dezelfde; er komt alleen een
planning bij.

```bash
npm run plan:de16            # schema + spreiing → data/affiliate/de16_renewal_plan.json
npm run queue:de16           # schrijft de wachtrij van vandaag → data/affiliate/de14_evidence_queue.json
# in de cloud-browser, per run van ±95 seconden (3 runs per dag):
#   const { run } = require('<root>/scripts/de14_evidence_batch.cjs');
#   await run(page, context, { limit: 34, budgetMs: 95000 });
node scripts/amazon_de_refresh.mjs --apply --window-days=30 \
  --evidence data/affiliate/de14_evidence_raw.json --phase DE-16 --parts=<n>
npm run test:de16            # 9 contractchecks op de planning
```

Hoe het schema rekent (`src/affiliate/AmazonRollingRenewal.js`):

1. Alleen bewijs dat nog werkt of al verlopen is, komt in het schema. Een record
   zonder Duits bewijs hoort in de aparte werkvoorraad en krijgt geen datum.
2. De capaciteit is 88 ASIN's per dag (gemeten: 30–34 per browsenrun, drie runs).
   `dagen = ceil(bewijzen / 88)` en het schema eindigt twee dagen vóór de laatste
   vervaldatum. Daaruit volgt de eerste verversingsdag; niets wordt eerder
   herdaterd dan nodig.
3. Binnen één vervaldatum gaan de onderdelen waarvan dit de **enige** Duitse
   koopoptie is voor. Zo kost een gemiste dag de minste koopknoppen.
4. Een gemiste dag wordt ingehaald: `queue:de16` bevat alles van vandaag én wat
   de planning al voorbij is. Loopt de planning twee dagen achter, verhoog dan
   tijdelijk de capaciteit (`--capacity=120`) in plaats van de piek te laten
   terugkomen.
5. Een mislukte meting houdt de bestaande cooldown van drie dagen. Een bewijs
   zonder nieuwe observatie houdt zijn oude datum (fail closed).

Gemeten op 12 december 2026: 1.674 bewijzen te verversen, 88 per dag, 20 dagen,
van **21 december 2026 tot 9 januari 2027**. De piek van 1.657 bewijzen op
11 januari wordt daarmee 88 per dag tussen 20 januari en 8 februari. In stabiele
toestand is daarna 56 per dag genoeg (1.674 / 30). Op 12 december is er niets
due: een verversing op de meetdag zelf houdt dezelfde vervaldatum (12 december +
30 dagen = 11 januari) en spreidt dus niets.

### Uitvoeringswijze: wat wel en niet gepland is

- **Geen geplande run voor Amazon.de.** De enige cron in deze repository voor
  Duits bewijs is `.github/workflows/de-evidence-refresh.yml` (dagelijks 04:20
  UTC) en die gebruikt de eBay-API, geen browser. Een geplande
  GitHub-Actions-job met de bestaande Playwright-batch is technisch mogelijk,
  maar niet gebouwd en niet getest: Amazon kan een datacenter-IP met een
  robotcontrole beantwoorden, en dan ververst de fail-closed regel niets terwijl
  de planning stil achterloopt. Claim dus geen automatische uitvoering.
- **Geassisteerd (huidige praktijk).** `queue:de16` bepaalt de lijst van vandaag;
  een mens start de browsenrun. Dat is één handeling per dag, drie runs.
- **Bewaking.** `npm run plan:de16` meldt `capacity_sufficient: false` en de
  oninbare records zodra de capaciteit niet meer toereikend is. Draai het commando
  bij elke run en minstens één keer per week.

### DE-17 — dagelijkse bewaking zonder browser

`.github/workflows/de-evidence-monitor.yml` draait dagelijks (05:10 UTC) en met de
hand. De job start `scripts/de17_evidence_monitor.mjs`, dat de bestaande
DE-16-planning doorrekent en één GitHub-issue bijwerkt.

```bash
npm run monitor:de17          # samenvatting in de terminal
npm run monitor:de17 -- --json   # volledige meting
npm run test:de17             # 9 contractchecks op de bewaking
```

Wat de job meldt: aantal geldige, verlopen en ontbrekende bewijzen, de dagelijkse
capaciteit, de vervaldatums met het moment waarop ze ingepland staan en de marge,
de onderdelen met één Duitse koopoptie, en de 155 kandidaten met hun cooldown.

Wat de job niet doet: geen Amazon-pagina bezoeken, geen bewijs schrijven, geen
datum verschuiven. De browsenrun blijft geassisteerd (`npm run queue:de16` plus
de batch).

Het issue wordt gevonden via een verborgen marker in de body, dus er komt nooit
een tweede issue. Een commentaar verschijnt alleen als de alertstand verandert
(`CAPACITY_OK|IDLE` → `…|DUE`, of een capaciteitstekort). Een rustige dag levert
dus geen nieuwe melding op, alleen een bijgewerkte body.

### DE-17 — waarom er geen nieuwe ASIN's bijkomen

De 209 alternatieve listings uit DE-12/DE-13 (206 daarvan horen bij de 155
kandidaten, 205 noemen het onderdeelnummer in de titel, 208 leveren volgens de
vroegere meting in Duitsland) hebben **geen enkele onafhankelijke, niet-
marktplaatsbron** die het ASIN noemt. Volgens AGENTS.md regel 4 is een
markplaatstitel geen bewijs, dus zij blijven `NEEDS_EVIDENCE` /
`ASIN_IDENTITY_UNVERIFIED`. Meten helpt daar niet: de Duitse levering is niet de
ontbrekende schakel, de productidentiteit is dat.

Een Duitse koopoptie voor zo'n onderdeel kan daarom alleen via een kanaal dat
niet aan een ASIN-identiteit hangt: eBay.de met een geldig Duits
leveringsbewijs. Die route vraagt eBay-credentials (`EBAY_CLIENT_ID`,
`EBAY_CLIENT_SECRET`, `EBAY_EPN_CAMPAIGN_ID`); zonder die secrets meldt de
bestaande run `BLOCKED_NO_CREDENTIALS` en wordt er niets geactiveerd.

## Indexatie

`DE_INDEX_APPROVED` staat sinds DE-3/DE-4 **open** (`render.yaml` zet de vlag op
`true`). Duitse pagina's zijn `index, follow`, hebben een self-canonical en
wederzijdse hreflang met hun Nederlandse tweeling, en `/de/sitemap.xml` bevat
alleen Duitse URL's. De Nederlandse sitemap bevat geen `/de/`-URL. Een nieuwe
Duitse batch wordt pas toegevoegd als elke pagina HTTP 200 geeft, indexeerbaar
is, een eigen canonieke URL heeft en minimaal één directe Duitse koopknop toont
(`tests/de12_german_coverage.test.js`).
