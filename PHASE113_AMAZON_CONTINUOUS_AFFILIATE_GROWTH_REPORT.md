# Fase 113 — Amazon Continuous Affiliate Growth Engine

Datum: 13 december 2026

## 1. Wat is gebouwd

Eén persistente verwerkingsengine die per cyclus precies één kandidaat verwerkt
en daarna een durable checkpoint schrijft. De engine hergebruikt de bestaande
poorten en registry; er is geen tweede matching-engine en geen tweede registry.

| Onderdeel | Bestand |
| --- | --- |
| Persistente wachtrij, checkpoint, retries, daglimiet, pauze, kill-switch | `src/affiliate/AmazonContinuousQueue.js` |
| Toegestane invoerbronnen A-E (alleen lokale bestanden) | `src/affiliate/AmazonContinuousSources.js` |
| Cyclus: selecteren, verrijken, Two-Gate, activeren, checkpoint | `src/affiliate/AmazonContinuousEngine.js` |
| Gedeelde SiteStripe-parser | `src/affiliate/AmazonSiteStripeCandidate.js` |
| CLI en scheduler-ingang | `scripts/phase113_amazon_continuous_worker.mjs` |
| Runtime ACTIVE-overlay (alleen toevoegen) | `src/affiliate/VerifiedOfferRegistry.js` |
| Beveiligd beheeroverzicht | `GET/POST /intern/amazon-continuous` in `server.js` |
| In-process uitvoering op Render | `startAmazonContinuousScheduler()` in `server.js` |
| Documentatie | `docs/amazon-continuous-engine.md` |
| Tests | `tests/phase113_amazon_continuous_engine.test.js` |

De 36.960 bestaande zoeklinks zijn niet gewijzigd. eBay is niet gewijzigd.

## 2. Lifecycle

`DISCOVERED` → `TECHNICAL_MATCH_ACCEPTED` → `NEEDS_EVIDENCE` of
`READY_FOR_ACTIVATION` → `ACTIVE`. Daarnaast `ALREADY_ACTIVE`, `REJECTED` en
`SOURCE_UNAVAILABLE`.

De statussen staan naast de bestaande repository-status. De engine schrijft
nooit direct in de gecommitte registry. Een bewezen ACTIVE-aanbieding gaat eerst
door `TwoGateVerifier` en `VerifiedOfferRegistry.registerOffer`; daarna komt
hij in `amazon_active_overlay.json`. Bij het laden keurt de registry elke
overlay-aanbieding opnieuw door Two-Gate. Bestaande ACTIVE-records worden nooit
verwijderd of overschreven.

## 3. Bronnen

| Bron | Werking | Status in deze omgeving |
| --- | --- | --- |
| A SiteStripe-batch | `AMAZON_SITESTRIPE_BATCH_FILE` of de persistente intake-store van PR #334; dezelfde parser en tagcontrole | Ingest werkt; geen echt batchbestand aangeleverd |
| B Bewijsarchieven | `output/*/product_checks_amazon_nl.json` en `_de.json`, aangevuld met de GHS-bronledger als onafhankelijke catalogus | **READY**: 2.000 kandidaten uit bestaande archieven |
| C Amazon Creators API | Bestaande adapter; zonder credentials geen resultaat | **SOURCE_UNAVAILABLE** (`AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`) |
| D Leveranciersfeed | Bestand met `usage_rights` en canonieke onderdeelnummers | **SOURCE_UNAVAILABLE** (niet geconfigureerd) |
| E Bestaande productlinks | Bestand met `part_number`, `asin`, `marketplace` en nieuw bewijs | **SOURCE_UNAVAILABLE** (niet geconfigureerd) |

Geen enkele bron leest live van Amazon. Er is geen scraping en geen
ongeautoriseerde pagina-extractie.

## 4. Meting

Gemeten op 13 december 2026 in deze werkmap, met een tijdelijke opslagmap:

- Archiefscan: 2.000 kandidaten (configureerbare bovengrens).
- Volledige beoordeling van die 2.000: **64 READY_FOR_ACTIVATION**,
  **1.609 NEEDS_EVIDENCE**, **327 REJECTED**.
- Echte cyclus: 1 kandidaat verwerkt; `REJECTED` op
  `MULTIPLE_PART_NUMBERS_IN_TITLE`.
- Wachtrij na die cyclus: 1.999 `DISCOVERED`, 1 `REJECTED`.
- Registry-snapshot: 3.579 records, waarvan **3.446 ACTIVE**.

## 5. Verplicht eindrapport

| Meetpunt | Resultaat |
|---|---|
| Productieworker actief | **Nee** — engine lokaal werkend; Render-scheduler staat uit tot `AMAZON_CONTINUOUS_ENABLED=true` en de deploy is gedaan |
| Persistente wachtrij | **Ja** — atomisch bestand op de affiliate-opslag (`/var/data` op Render) |
| Checkpoints en herstel getest | **Ja** — herstart test: cyclus 1 → 1 verwerkt, herstart → volgende kandidaat, daglimiet stopt daarna |
| Kandidaten verwerkt | **1** in de gemeten productiecyclus; 2.000 volledig beoordeeld in de meting |
| Nieuwe ASIN's ontdekt | **0** — geen geautoriseerde live discovery-bron |
| Nieuwe technische matches | **64** kandidaten met volledig technisch bewijs in de archiefmeting (bestaand bewijs, geen nieuwe ASIN's) |
| Nieuwe ACTIVE Amazon.nl | **0** — activatie staat uit; de 64 zijn `READY_FOR_ACTIVATION` |
| Nieuwe ACTIVE Amazon.de | **0** — idem; Duitse activatie vereist bovendien een vers Duits leveringsbewijs |
| Nieuwe unieke onderdelen met kooplink | **0** |
| Nieuwe eerste kooplinks | **0** — geen `ProductionAdmission`-vergelijking uitgevoerd zonder live snapshot |
| Extra GSC-modeldekking | **0** gemeten; geen activatie, dus geen nieuwe dekking om te meten |
| Bestaande ACTIVE behouden | **3.446** (registry-snapshot ongewijzigd) |
| Resterende NEEDS_EVIDENCE | **1.609** in de archiefmeting (voornaamste reden: ontbrekende onafhankelijke ASIN-corroboratie of niet-verifieerbaar merk) |
| Geautoriseerde live discovery-bronnen | **0** |
| SiteStripe-intake operationeel | **Ja** — bestaande intake getest; rijen komen als `NEEDS_EVIDENCE` in de wachtrij |
| Laatste succesvolle cyclus | Geen activatie; laatste cyclus 13 december 2026, 11:59 UTC (lokale meting, niet productie) |
| CI-status | **Niet uitgevoerd** — geen push/PR vanuit deze omgeving |
| PR-nummer | **Geen** — nog geen PR aangemaakt |

## 5b. Correctie na fase 113A

De meting van de 64 `READY_FOR_ACTIVATION` in §4 is te hoog. Die meting laadde
de registry zonder de bestaande ACTIVE-aanbiedingen, waardoor 46 van de 64 in
werkelijkheid `ALREADY_ACTIVE` zijn en één kandidaat een set met een tweede
component verkoopt. Tegen de echte registry blijven **17** kandidaten volledig
activeerbaar over 16 unieke onderdelen. Zie
`PHASE113A_AMAZON_CONTINUOUS_RELEASE_REPORT.md` en
`output/phase113a/PHASE113A_READY_CANDIDATES.md`.

## 6. Tests

- `node --test tests/phase113_amazon_continuous_engine.test.js` → **16/16 pass**.
  Gedekt: nieuwe SiteStripe-kandidaat, herhaalde import, bestaande ACTIVE,
  correcte aftermarketmatch, verkeerd onderdeelnummer, verkeerd fysiek
  onderdeeltype, ontbrekend merk, ontbrekende levering, ontbrekende
  tagautorisatie, gebroken bron, checkpoint na herstart, twee gelijktijdige
  workers, herhaald verwerken zonder nieuw bewijs, volledige activatie met
  overlay, kill-switch, pauze, daglimiet, de persistente SiteStripe-intake en
  behoud van bestaande ACTIVE.
- `node --test tests/amazon_sitestripe_intake.test.js` → 3/3 pass.
- `npm run test:gate` → pass.
- Gerichte regressie: `phase72_amazon_growth`, `phase87_3_unlimited_amazon_activation`
  en `phase104_amazon_gsc_first_expansion` → pass.
- `phase59d_verified_amazon_product_links` faalt op één assertion (2 zoeklinks
  in plaats van 1). Dezelfde fout bestaat op `HEAD` zonder deze wijziging; dit is
  een bestaande dual-market-verwachting, geen regressie van Fase 113.
- Server rooktest: `/api/version` 200, `/intern/amazon-continuous?key=...` 200,
  zonder sleutel 401, scheduler logt "disabled".

## 7. Wat externe toegang nog tegenhoudt

De verwerkingsketen is operationeel, maar automatische ontdekking van nieuwe
Amazon-ASIN's is dat niet. Daarvoor is één van deze geautoriseerde bronnen nodig:

1. Creators API-credentials per marktplaats (`AMAZON_CREATORS_CLIENT_ID`,
   `AMAZON_CREATORS_CLIENT_SECRET`) plus de bestaande quota.
2. Een leveranciersfeed met expliciete gebruiksrechten
   (`AMAZON_SUPPLIER_FEED_FILE`, veld `usage_rights`).
3. Een door de eigenaar aangeleverde SiteStripe-batch of bestaande-linkbestand.

Zonder die bron blijft `Nieuwe ASIN's ontdekt` nul en meldt de engine dat eerlijk.
De overige keten — wachtrij, verrijking uit archieven, Two-Gate, activatie,
checkpoint, beheeroverzicht en kill-switch — werkt zelfstandig.

## 8. Uitrol

De productie-uitrol is niet uitgevoerd: er is geen commit, push, PR, merge of
Render-deploy gedaan. Daarvoor zijn nodig:

1. commit en push van deze branch;
2. PR volgens `docs/RELEASE_MERGE_PROTOCOL.md` en groene GitHub CI;
3. merge door de releasecoördinator;
4. in Render: `AMAZON_CONTINUOUS_ENABLED=true`,
   `AMAZON_CONTINUOUS_INTERVAL_SECONDS=900` en — pas na expliciete goedkeuring
   van automatische activatie — `AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true`;
5. controle op `/intern/amazon-continuous` en op `/api/database-monitor/coverage.json`.

Geen nieuwe betaalde voorziening is toegevoegd. De scheduler draait in de
bestaande webservice met de bestaande persistente schijf.

## 9. Belangrijk onderscheid

- **Werkende verwerkingsengine:** ja. Eén kandidaat per cyclus, durable
  checkpoint, hervatten, deduplicatie, retries met backoff, daglimiet,
  prioritering, logging, pauze, kill-switch, één worker tegelijk.
- **Werkende automatische discovery-bron:** nee. Er is geen geautoriseerde
  live bron geconfigureerd, dus nieuwe Amazon-producten worden niet automatisch
  ontdekt. Dat wordt niet geclaimd.
