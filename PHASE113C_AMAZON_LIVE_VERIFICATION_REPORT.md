# Fase 113C — Amazon Continuous Worker: live verificatie en activatiegereedheid

Datum: 14 december 2026
Repository: `gel2701/stihl-decoder` · Branch: `freebuff/d50de1e06504f788336a840e`
Productie: `https://www.stihldecoder.nl` · Render-service `stihl-decoder` (`srv-da5uet6417fc738nsh0g`)

## 1. Samenvatting

De productie antwoordt met HTTP 200, de database is verbonden en persistent, de
productiecommit is `19aea5b2` en de Amazon-dekking is ongewijzigd: 3.446 ACTIVE
over 2.171 onderdelen. De beheerroute geeft geen 503 meer maar 401, dus er is nu
een beheersleutel geconfigureerd.

De status van deployment `dep-dcfmd28m7kps73essqp0` zelf kan ik niet lezen: de
Render-API geeft 401. Na de merge van dit rapport serveert productie echter de
nieuwe mergecommit `9c52b017`, en dat bewijst dat de deploystroom vanaf `main`
werkt. Zie §13.

Twee onderdelen kon ik niet meten:

1. **De geauthenticeerde beheerroute (200).** De waarde van `ADMIN_AUDIT_KEY`
   staat niet in mijn omgeving en de Render-API geeft op elk verzoek 401. Een
   geslaagde 200-test heb ik daarom **niet** uitgevoerd en meld ik niet als
   geslaagd.
2. **Automatische schedulercycli in productie.** De scheduler schrijft alleen
   naar de Render-log en naar de persistente schijf. Zonder logtoegang of
   beheersleutel kan ik die twee bronnen niet lezen. Bevestigde automatische
   cycli in productie: **0**.

Wat ik wel heb gemeten: de herstart van het productieproces, de gezondheid, de
dekking vóór en na, de zoeklinks, de affiliate-tags en de volledige
activatievoorraad van de 17 READY-kandidaten.

## 2. Render-deployment

| Controle | Meting |
| --- | --- |
| Website | HTTP 200 op `/` |
| `/api/version` | commit `19aea5b2745825d626f12055ddfd90113d83d2cf`, `branch: main`, `environment: production` |
| Deploystatus van `dep-dcfmd28m7kps73essqp0` | **Niet leesbaar** — HTTP 401 op de Render-API |
| Deploy na de merge van dit rapport | `/api/version` = `9c52b0171203efdd13e6f7f997c6da40a36edb48` — de auto-deploy vanaf `main` werkt |
| `deployed_at` | Dit veld is `new Date()` bij het antwoord (`server.js` regel 511), dus servertijd en **geen** deploy- of starttijdstip. Het bewijst niets over de deployment |
| Database | `connected: true`, `persistent: true`, `path_type: persistent_disk`, `schema_version: 3`, `last_error: null` |
| Dekking (`/api/database-monitor/coverage.json`) | 18.480 onderdelen, 181.394 fitments, 3.446 ACTIVE Amazon-aanbiedingen over 2.171 onderdelen |
| eBay | 13.567 gepubliceerde aanbiedingen over 6.057 onderdelen — geen eBay-code, -configuratie of -data aangeraakt |
| Kritieke serverfouten | Geen: elke publieke route die ik opvroeg gaf 200 |

De commit is gelijk aan de vorige productiecommit. Dat klopt: de wijziging was
alleen een set omgevingsvariabelen, dus er valt geen codeverschil te zien. Zonder
Render-log of -API kan ik niet bewijzen dat juist deze deploy is uitgerold; zie §3.

## 3. Render-API

| Aanroep | Resultaat |
| --- | --- |
| `RENDER_RETRIEVE_DEPLOY` (`dep-dcfmd28m7kps73essqp0`) | HTTP 401 `Unauthorized` |
| `RENDER_LIST_DEPLOYS` | HTTP 401 `Unauthorized` |
| `RENDER_RETRIEVE_SERVICE` | HTTP 401 `Unauthorized` |
| `RENDER_LIST_ENV_VARS_FOR_SERVICE` | HTTP 401 `Unauthorized` |

De koppeling `render_bahama-patio` geeft nog steeds geen geldige referentie. De
ingestelde variabelen en de deploystatus kan ik daardoor niet lezen. Ik heb geen
tweede deployment gestart, geen nieuwe service gemaakt en `render.yaml` niet
aangepast.

## 4. Preflight

`node scripts/phase113a_preflight.mjs --json`, uitgevoerd in deze werkmap met
dezelfde doelsconfiguratie als productie (`AMAZON_CONTINUOUS_ENABLED=true`,
interval 900, activatie uit, kill-switch uit, beheersleutel aanwezig, beide
affiliate-tags aanwezig):

| Controle | Uitslag |
| --- | --- |
| `persistent_storage` | PASS |
| `write_rights` | PASS |
| `single_worker_lock` | PASS |
| `registry_integrity` | PASS — 3.579 records, 3.446 ACTIVE |
| `active_overlay` | PASS |
| `admin_authentication` | PASS (alleen aanwezigheid gemeten) |
| `queue_checkpoint` | PASS |
| `scheduler_configuration` | PASS |
| `automatic_activation_disabled` | PASS |
| `affiliate_tags_configured` | PASS |

**10/10 PASS.** Dit is een **lokale** preflight met de doelconfiguratie. Een
preflight in de echte Render-container is niet uitgevoerd: daarvoor is een shell
of de beheerroute nodig en die heb ik geen van beide.

## 5. Beveiligde beheerroute

| Verzoek | Resultaat |
| --- | --- |
| `GET /intern/amazon-continuous` zonder sleutel | **401** — `Geen toegang tot de Amazon-engine. Ongeldige of ontbrekende beheerderssleutel.` |
| `GET` met ongeldige sleutel (`x-internal-key`) | **401** — zelfde antwoord |
| `GET` met de geconfigureerde beheersleutel | **Niet uitgevoerd.** De sleutelwaarde is niet beschikbaar in deze omgeving |

De route faalt dus gesloten. In fase 113B gaf dezelfde route 503 ("niet
geconfigureerd"); nu geeft hij 401, waaruit blijkt dat `ADMIN_AUDIT_KEY` (of een
van de andere geaccepteerde sleutels) op de service staat. De wachtrijstatus kon
ik daardoor niet uitlezen.

## 6. Scheduleractiviteit

| Punt | Stand |
| --- | --- |
| Scheduler gestart bij `server.js` | Niet vast te stellen zonder log of beheerroute |
| Interval 900 s | Niet vast te stellen in productie; in code `Math.max(60, AMAZON_CONTINUOUS_INTERVAL_SECONDS \|\| 900)` |
| Automatische cycli bevestigd | **0** |
| Eén kandidaat per cyclus | In code afgedwongen; in fase 113B lokaal bewezen met 10 cycli |
| Tweede worker geblokkeerd | In code via bestandslock; lokaal bewezen |
| Checkpoints | Niet leesbaar in productie |
| Kill-switch | Niet bedienbaar zonder sleutel; lokaal bewezen |
| Automatische activatie | Staat op `false` volgens de opdracht; de dekking bleef 3.446, dus er is geen nieuwe ACTIVE bijgekomen |

Ik maak geen scheduleractiviteit fictief: zonder logregels of statusdocument
meld ik **nul** bevestigde automatische cycli.

Wat de meting wel uitsluit: als activatie aan had gestaan en cycli kandidaten
hadden geactiveerd, dan was de dekking boven 3.446 gestegen. Dat gebeurde niet.

## 7. Persistente wachtrij

De wachtrij is niet leesbaar zonder beheersleutel. Wat ik wel weet:

- De wachtrij hoeft niet leeg te zijn: bron B (de bewijsarchieven in de repo) is
  altijd beschikbaar en levert 2.000 kandidaten. De engine vult de wachtrij
  daaruit zonder discovery, zonder scraping en zonder nieuwe ASIN's.
- Het pad is `/var/data/affiliate/amazon_continuous_queue.json`, met
  `amazon_continuous_status.json`, `amazon_active_overlay.json` en
  `amazon_continuous.lock` ernaast. De database meldt `persistent_disk`, dus de
  schijf is aanwezig en persistent.

Totalen, statusverdeling, laatste verwerkingsmoment en daglimietverbruik in
productie: **niet gemeten**.

## 8. De 17 READY-kandidaten — definitieve voorraad

Bron: `output/phase113b/phase113b_activation_inventory.json`, opnieuw uitgevoerd
op 14 december 2026 tegen de actuele registry. De fout in het `two_gate`-veld is
hersteld: Two-Gate rapporteert per gate een lijst met naamcontroles, geen
boolean. Na de correctie geven alle 17 regels `PASS`, die overeenkomt met de
14 naamcontroles (6 in Gate 1, 8 in Gate 2) die de engine werkelijk teruggeeft.

| # | Onderdeel | ASIN | Marktplaats | Merk | Type | Two-Gate | Registry | Tag/link | Levering | Activeerbaar | Blokkade |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 00009302246 | B007TJKHYE | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 2 | 41197136500 | B08231R2TG | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 3 | 11236403200 | B0CGF1XXF1 | amazon.nl | vhbw | aftermarket | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 4 | 41266427600 | B0078DKQ2Y | amazon.nl | Rotary | aftermarket | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 5 | 42287106050 | B01H5K2UU0 | amazon.nl | Stens | aftermarket | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 6 | 30050003905 | B003RJPS58 | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 7 | 11231950400 | B012X0LAWG | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 8 | 41801201800 | B0D22CLS1S | amazon.nl | Adefol | aftermarket | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 9 | 42411201800 | B07HB6VVN5 | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 10 | 40037102115 | B0H1HNDP5C | amazon.nl | Mtanlo | aftermarket | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 11 | 41377103800 | B007TK0IEW | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 12 | 00003505802 | B0FT3JB9BR | amazon.nl | Mtanlo | aftermarket | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 13 | 11237909900 | B005KQXL9Q | amazon.nl | Rotary | aftermarket | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 14 | 42411953501 | B083QQ5KCG | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 15 | 41801602000 | B082T28QD6 | amazon.nl | Stihl | OEM | PASS | niet in registry | geldig | SHIPS | **ja** | — |
| 16 | 11236403200 | B0CGF1XXF1 | amazon.de | vhbw | aftermarket | PASS | niet in registry | geldig | SHIPS | nee | `SHIPS_TO_NL_NOT_RECORDED` |
| 17 | 11334001350 | B08F7JDL36 | amazon.de | Adefol | aftermarket | PASS | niet in registry | geldig | SHIPS | nee | `SHIPS_TO_NL_NOT_RECORDED` |

Samengevat: 17 gecontroleerd, 16 unieke onderdelen, 0 al ACTIVE, **15 volledig
activeerbaar** (alle `amazon.nl`), **2 geblokkeerd** (beide `amazon.de`).

Per kandidaat uit het dossier:

- **Canoniek onderdeelnummer, ASIN, merk, titel, type.** Het onderdeelnummer is
  11-cijferig en staat in de catalogus; de ASIN heeft 10 tekens; elk product
  heeft een titel en een merkopgave. OEM/aftermarket komt uit de bestaande
  classificatie: 9 OEM (Stihl) en 8 aftermarket (vhbw, Rotary, Stens, Adefol,
  Mtanlo).
- **Two-Gate.** Beide gates slagen op de actuele registry: ASIN-syntax,
  marktplaats, tag, canoniek onderdeel, catalogusgrondslag, herkomstvelden,
  OEM-taxonomie, MPN-bewijs, compatibiliteitsbewijs, onafhankelijk
  ASIN-identiteitsbewijs, geen bekend verkeerd paar, geen vluchtige prijs- of
  voorraadgegevens, verpakkingseenheid.
- **HistoricalMismatches.** De engine controleert elk paar eerst; geen enkele
  kandidaat is op een bekend verkeerd paar gestopt.
- **Productieautorisatie.** De affiliate-tag is per marktplaats aanwezig
  (`srihldecoder2-21` voor NL, `srihldecode00-21` voor DE) en de gebouwde
  zoeklink is met de bestaande validator geldig bevonden.
- **Bestaande ACTIVE-status.** Geen van de 17 staat al in de registry; er is dus
  geen dubbele activatie mogelijk.
- **Bewijsdatum.** De technische match komt uit bestaande archieven
  (`phase87_2`, `phase87_3` en volgende); het originele bewijsobject houdt zijn
  eigen datum. Ik heb die datum niet opnieuw vastgesteld.
- **Actuele blokkades.** Alleen bij de twee DE-kandidaten: het gestructureerde
  veld `ships_to_nl` ontbreekt. De opgeslagen leveringstekst van
  `11236403200` noemt wel "Bezorgen in Nederland", maar dat is vrije tekst en
  geen vastgelegd landenfeit. Ik verander de bewijsregel niet zonder
  afzonderlijke autorisatie; daarom blijven beide `NEEDS_EVIDENCE`.

Er is niets geactiveerd. Automatische activatie staat uit.

## 9. Bestaande ACTIVE-aanbiedingen en zoeklinks

| Meting | Vóór de controle | Na de controle |
| --- | --- | --- |
| ACTIVE Amazon-aanbiedingen | 3.446 | 3.446 |
| Unieke onderdelen met dekking | 2.171 | 2.171 |
| Waarvan `amazon.nl` / `amazon.de` | 1.617 / 1.829 | 1.617 / 1.829 |
| Nieuwe ACTIVE | — | **0** |

Zoeklinks, steekproef op echte pagina's:

- `/onderdeelnummer/00009302246/` → HTTP 200, met
  `https://www.amazon.nl/s?k=0000+930+2246&tag=srihldecoder2-21` en
  `https://www.amazon.de/s?k=0000+930+2246&tag=srihldecode00-21`.
- `/onderdeelnummer/11256401701/` → HTTP 200, met dezelfde twee marktplaatsen en
  de juiste tags.

Beide tags staan per marktplaats correct; er is geen NL-tag op een DE-link. De
36.960 dynamische zoeklinks zijn 18.480 onderdelen × 2 marktplaatsen; de opbouw is
niet gewijzigd. De runtime-overlay bevat geen nieuwe records: de dekking is
precies de gecommitte registry (3.579 records, 3.446 ACTIVE), dus er is geen
ongeldig overlay-record bijgekomen.

## 10. Verplichte meetpuntentabel

| Meetpunt | Resultaat |
| --- | --- |
| Render-deployment | **Niet aantoonbaar** — deploystatus 401; productie serveert commit `19aea5b2` en geeft HTTP 200 |
| Productiecommit | `19aea5b2745825d626f12055ddfd90113d83d2cf` |
| Productiepreflight | **Niet uitgevoerd** in de container; lokaal met doelconfiguratie 10/10 PASS |
| Scheduler ingeschakeld | **Niet vast te stellen** (geen log- of beheerroute) |
| Automatische cycli bevestigd | **0** |
| Schedulerinterval | 900 s ingesteld volgens de opdracht; niet gemeten in productie |
| Persistente wachtrij | **Niet gemeten**; schijf is persistent volgens `/api/version` |
| Kandidaten in queue | **Niet gemeten**; bron B levert 2.000 kandidaten |
| Vandaag verwerkt | **Niet gemeten** |
| Laatste automatische cyclus | **Niet gemeten** |
| Beveiligde beheerroute | 401 zonder sleutel, 401 met ongeldige sleutel; **200 niet bevestigd** |
| Automatische activatie | **Uit** — geen nieuwe ACTIVE |
| READY-kandidaten gecontroleerd | 17 over 16 onderdelen |
| Volledig activeerbare NL-kandidaten | **15** |
| DE-kandidaten met ontbrekend verzendbewijs | **2** |
| ACTIVE vóór controle | 3.446 |
| ACTIVE na controle | 3.446 |
| Bestaande zoeklinks | **Intact** (steekproef 2 pagina's, beide tags correct) |
| Nieuwe ACTIVE | **0** |
| Blokkades | Zie §11 |
| PR-nummer | #373, squash-gemerged als `9c52b0171203efdd13e6f7f997c6da40a36edb48` |

## 11. Blokkades

1. **Geen Render-API-toegang.** Vier aanroepen geven 401. Daardoor kan ik de
   deploystatus, de ingestelde variabelen en de logs niet lezen.
2. **Geen beheersleutel in deze omgeving.** `ADMIN_AUDIT_KEY` staat op de
   service (de route geeft 401 in plaats van 503), maar de waarde is hier niet
   beschikbaar. Zonder die waarde kan ik de beheerroute niet met 200 testen en de
   wachtrij niet uitlezen.
3. **Geen geautoriseerde discovery-bron.** Creators API-credentials,
   leveranciersfeed, SiteStripe-batch en bestaand-linkbestand ontbreken. Nieuwe
   ASIN's zijn daarom 0. Dat is geen fout van de worker.

## 12. Wat nodig is om fase 113C af te ronden

1. Zet `ADMIN_AUDIT_KEY` als **project secret** in Freebuff (Settings → Project
   settings → Secrets). De waarde komt dan in mijn commando-omgeving en ik kan
   hem gebruiken zonder hem te tonen. Plak de sleutel niet in de chat.
2. Daarna lees ik `GET /intern/amazon-continuous` met die sleutel uit: de
   401/401/200-test, de wachtrijtotalen, `daily_processed`, de laatste cyclus en
   de kill-switchstand.
3. Ik wacht twee opeenvolgende cycli af (900 s) en bevestig ze uit het
   statusdocument, dat per cyclus wordt bijgewerkt. Daarna vul ik §6, §7 en §10
   aan met echte productiecijfers en merge ik die aanvulling.

## 13. Release

PR #373 is squash-gemerged als `9c52b0171203efdd13e6f7f997c6da40a36edb48`.
Productie serveert die commit (`branch: main`, `environment: production`),
`/` en `/onderdeelnummer/00009302246/` geven 200, de dekking bleef 3.446 ACTIVE
over 2.171 onderdelen en `/intern/amazon-continuous` geeft nog steeds 401 zonder
sleutel.

## 14. Wijzigingen in deze fase

- `scripts/phase113b_activation_inventory.mjs` — `two_gate` las een object als
  boolean en meldde daardoor ten onrechte `FAIL`. Nu telt elke naamcontrole per
  gate; een gate slaagt alleen als alle controles waar zijn.
- `output/phase113b/phase113b_activation_inventory.json` en
  `PHASE113B_ACTIVATION_INVENTORY.md` — opnieuw gegenereerd met de correctie.
- Dit rapport.

Geen workerarchitectuur, geen productievoorwaarde, geen bewijsregel, geen
affiliate-tag en geen eBay-instelling is gewijzigd.
