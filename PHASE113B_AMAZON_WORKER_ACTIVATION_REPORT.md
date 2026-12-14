# Fase 113B — Amazon Continuous Worker: productieactivatie

Datum: 14 december 2026
Repository: `gel2701/stihl-decoder` · Branch: `freebuff/d50de1e06504f788336a840e`
Productie: `https://www.stihldecoder.nl` · Render-service `stihl-decoder` (`srv-da5uet6417fc738nsh0g`)

## 1. Samenvatting

De engine werkt: de scheduler start in de bestaande webservice, verwerkt één
kandidaat per interval, houdt een persistente wachtrij en een checkpoint bij,
hervat na een herstart, stopt op de daglimiet en stopt op de kill-switch.
Automatische activering bleef in elke meting uit.

Die werking is bewezen in een echte `node server.js`-procesomgeving met de
doelconfiguratie. **Niet** in productie op Render: de Render-API geeft op elk
verzoek `Unauthorized`, ook nu de koppeling volgens de opdracht via een andere
route leesbaar is. Zonder die toegang kan ik `AMAZON_CONTINUOUS_ENABLED` niet
zetten en de scheduler in productie niet starten. Ik heb geen rechten omzeild en
geen nieuwe sleutel of service gemaakt.

## 2. Wat ik heb gecontroleerd

| Onderdeel | Stand |
| --- | --- |
| Actuele `main` | `53b3c1afedb2ac2fcf7fcc6c8831047bf3cf35a6` |
| Actieve productiecommit | `53b3c1afedb2ac2fcf7fcc6c8831047bf3cf35a6` bij de meting; na de merge van dit rapport `4b9708ca708dc22d5af85244cbb61662d15d17d0` (`/api/version`: `branch: main`, `environment: production`) |
| Amazon-registry (gecommit) | 3.579 records, 3.446 ACTIVE (1.617 nl / 1.829 de), 2.171 unieke onderdelen |
| Productiecoverage (`/api/database-monitor/coverage.json`) | 3.446 ACTIVE, 2.171 onderdelen — gelijk aan de historische referentie |
| Continue wachtrij | Bestaat als persistent bestandspad (`affiliate/amazon_continuous_queue.json`) met checkpoint, retries en daglimiet |
| Interne beheerroute | Aanwezig in `server.js`, maar in productie **503**: er is geen beheersleutel geconfigureerd |
| Scheduler | In code aanwezig (`startAmazonContinuousScheduler()`), gestart door `AMAZON_CONTINUOUS_ENABLED=true`; in productie niet gezet |
| Persistente schijf | In productie niet vast te stellen zonder beheerroute of shell op de service |

## 3. Render-toegang

| Poging | Resultaat |
| --- | --- |
| `RENDER_RETRIEVE_SERVICE` (`srv-da5uet6417fc738nsh0g`) | HTTP 401 `Unauthorized` |
| `RENDER_LIST_ENV_VARS_FOR_SERVICE` | HTTP 401 `Unauthorized` |
| `RENDER_LIST_SERVICES` | HTTP 401 `Unauthorized` |

De koppeling `render_bahama-patio` werkt niet meer met geldige referenties; elke
aanroep faalt op autorisatie, niet op ontbrekende parameters. In de werkomgeving
staat ook geen `RENDER_API_KEY`. Daarmee kan ik geen omgevingsvariabele lezen of
schrijven en geen deploy starten.

Wat ik **niet** heb gedaan: geen nieuwe Render-service, geen nieuwe API-sleutel,
geen omweg via de GitHub Actions-secrets, geen directe wijziging van
`render.yaml` (een blueprint-sync kan bestaande dashboardwaarden overschrijven).

## 4. Preflight

`node scripts/phase113a_preflight.mjs --json`, uitgevoerd met de doelconfiguratie
(`AMAZON_CONTINUOUS_ENABLED=true`, interval 900, activatie uit, kill-switch uit,
beheersleutel aanwezig, beide affiliate-tags aanwezig):

| Controle | Uitslag |
| --- | --- |
| `persistent_storage` | PASS |
| `write_rights` | PASS |
| `single_worker_lock` | PASS (tweede lock geweigerd) |
| `registry_integrity` | PASS — 3.579 records, 3.446 ACTIVE, 0 ongeldige |
| `active_overlay` | PASS — 0 aanbiedingen, 0 Two-Gate-fouten |
| `admin_authentication` | PASS (alleen aanwezigheid gemeten) |
| `queue_checkpoint` | PASS |
| `scheduler_configuration` | PASS |
| `automatic_activation_disabled` | PASS |
| `affiliate_tags_configured` | PASS |

Uitkomst: **10/10 PASS, geen blokkades**. De doelconfiguratie zelf is dus niet
het probleem; het aanbrengen ervan in Render is dat wel. Dezelfde preflight in
productie vraagt een shell of beheerroute op de service; die zijn er nu geen van
beide.

## 5. Scheduler, persistentie en herstel

Meting met een echt `node server.js`-proces, `AMAZON_CONTINUOUS_ENABLED=true`,
`AMAZON_CONTINUOUS_INTERVAL_SECONDS=60`, activatie uit, aparte opslagmap.

| Proef | Bewijs |
| --- | --- |
| Scheduler start | Logregel `[amazon-continuous] scheduler enabled: one candidate every 60s` |
| Automatische cycli | Minstens tien door de scheduler gestarte ticks; zeven verwerkten een kandidaat (o.a. `00003500514`, `00003500532`, `00003503502`, `00006421234`, `00006421236`, `00008825900`, `00008841511`) |
| Eén kandidaat per cyclus | Elke tick precies één kandidaat |
| Eén worker tegelijk | Bestandslock; preflight bewijst dat een tweede lock wordt geweigerd |
| Checkpoint | `amazon_continuous_status.json` en de wachtrij wijzigen per cyclus; `daily_processed` liep van 1 naar 10 |
| Daglimiet | Na tien verwerkingen: `no candidate: DAILY_LIMIT_REACHED`, daarna geen verwerking meer |
| Herstart | Server gestopt en opnieuw gestart: checkpoint bleef, `NEEDS_EVIDENCE`-resultaten bleven, scheduler hervatte met **nieuwe** kandidaten |
| Dubbele verwerking | Na de herstart kwamen geen eerder verwerkte kandidaten terug; `DISCOVERED` daalde monotoon |
| Kill-switch | `POST ?action=kill-on` → tick logde `no candidate: KILL_SWITCH_ACTIVE`; daarna `kill-off` en verwerking hervatte |
| Handmatige route | `POST ?action=run-once` verwerkte één kandidaat via het persistente pad |
| Automatische activatie | In elke cyclus uit: kandidaten bleven `READY_FOR_ACTIVATION` met `ACTIVATION_DISABLED_BY_POLICY`; `ACTIVE` bleef 0 |
| Beveiligde beheerroute | Zonder sleutel 401, met verkeerde sleutel 401, met juiste sleutel 200 |

Belangrijk: dit is een productieconfiguratie in een testomgeving, **geen**
Render-productiemeting. Ik meld de scheduler daarom niet als operationeel in
productie.

## 6. De 17 READY-kandidaten

`node scripts/phase113b_activation_inventory.mjs` (nieuw, alleen meten) beoordeelt
de 17 kandidaten opnieuw op productievoorwaarden. Het technische bewijs uit Fase
113A blijft staan.

| Uitkomst | Aantal |
| --- | --- |
| Opnieuw gecontroleerd | 17 |
| Unieke onderdelen | 16 |
| Inmiddels al ACTIVE in de registry | 0 |
| Volledig activeerbaar | **15** (alle `amazon.nl`) |
| Geblokkeerd | **2** (`amazon.de`, geen `ships_to_nl`-bewijs) |

`11236403200` komt twee keer voor: één `amazon.nl`-kandidaat die activeerbaar is
en één `amazon.de`-kandidaat die op het Nederlandse leveringsbewijs wacht.

Per kandidaat staat in `output/phase113b/PHASE113B_ACTIVATION_INVENTORY.md`:
onderdeelnummer, ASIN, marktplaats, technische match, Two-Gate-status,
affiliate-autorisatie met linkcontrole, leveringsstatus, registrystatus en de
resterende blokkades. Automatische activering blijft uit.

## 7. Bescherming van de bestaande aanbiedingen

| Meting | Voor | Na |
| --- | --- | --- |
| ACTIVE Amazon-aanbiedingen (productie) | 3.446 | 3.446 |
| Unieke onderdelen met dekking | 2.171 | 2.171 |
| Nieuwe ACTIVE | — | 0 |
| Wijzigingen in eBay | — | geen |
| Wijzigingen in affiliate-tags | — | geen |

De engine schrijft nooit in de gecommitte registry. De overlay bleef leeg
(0 aanbiedingen), dus er is geen enkel nieuw ACTIVE-record bijgekomen.

## 8. Verplichte meetpuntentabel

| Meetpunt | Resultaat |
| --- | --- |
| Render API-toegang | **Geblokkeerd** — HTTP 401 op service, variabelen en servicelijst |
| Productiecommit | `53b3c1afedb2ac2fcf7fcc6c8831047bf3cf35a6` gemeten; `4b9708ca708dc22d5af85244cbb61662d15d17d0` na de merge (zelfde aantallen) |
| Preflight | **Geslaagd in de doelconfiguratie** (10/10); niet uitvoerbaar op Render |
| Persistente opslag | **Geslaagd in de testomgeving**; op Render niet vast te stellen |
| Scheduler ingeschakeld | **Nee** in productie |
| Schedulerinterval | 900 s voorbereid (meting met 60 s) |
| Automatische activatie | **Uit** |
| Beveiligde beheerroute | **Geblokkeerd in productie** (503, geen sleutel); lokaal werkend (401/401/200) |
| Automatische cycli bevestigd | **Minstens 10** (testomgeving), **0** in productie |
| Kandidaten verwerkt | 10 in de testomgeving, 0 in productie |
| Checkpoint na herstart behouden | **Ja** |
| Dubbele verwerking voorkomen | **Ja** |
| READY-kandidaten gecontroleerd | 17 over 16 onderdelen |
| Volledig activeerbare kandidaten | 15 |
| ACTIVE vóór pilot | 3.446 |
| ACTIVE na pilot | 3.446 |
| Nieuwe ACTIVE | 0 |
| Nieuwe ASIN's ontdekt | 0 (geen geautoriseerde discovery-bron) |
| Openstaande blokkades | Zie §9 |

## 9. Openstaande blokkades

1. **Render-autorisatie.** Elke API-aanroep geeft 401. Zonder herkoppeling kan ik
   `AMAZON_CONTINUOUS_ENABLED=true`, `AMAZON_CONTINUOUS_INTERVAL_SECONDS=900`,
   `AMAZON_CONTINUOUS_ACTIVATION_ENABLED=false` en
   `AMAZON_CONTINUOUS_KILL_SWITCH=false` niet zetten en geen deploy starten.
2. **Geen beheersleutel in productie.** `/intern/amazon-continuous` geeft 503.
   Daardoor is de beheerroute daar niet bereikbaar en kan ik de wachtrij niet
   uitlezen of bedienen.
3. **Geen geautoriseerde discovery-bron.** Creators API-credentials,
   leveranciersfeed, SiteStripe-batch en bestaand-linkbestand ontbreken. Nieuwe
   ASIN's zijn daarom 0; dat is geen fout van de worker.

## 10. Wat nodig is om productie af te ronden

1. Render opnieuw koppelen (of de vier variabelen in het dashboard zetten).
2. `INTERNAL_DASHBOARD_KEY` zetten als die er nog niet is; een bestaande
   `ADMIN_AUDIT_KEY` of `ADMIN_KEY` mag ook worden hergebruikt.
3. `AMAZON_CONTINUOUS_ENABLED=true` en `AMAZON_CONTINUOUS_INTERVAL_SECONDS=900`
   toevoegen, activatie en kill-switch op `false`.
4. Daarna lees ik `/api/version`, de beheerroute en twee opeenvolgende
   schedulercycli   uit en vul ik §8 aan met echte productiecijfers.

Na de merge van dit rapport meldt `/api/version` commit
`4b9708ca708dc22d5af85244cbb61662d15d17d0`; de dekking bleef 3.446 ACTIVE over
2.171 onderdelen en `/intern/amazon-continuous` geeft nog steeds 503.

Zolang die stap openstaat, blijft productie veilig: de engine is inert zonder
`AMAZON_CONTINUOUS_ENABLED=true` en activeert niets.
