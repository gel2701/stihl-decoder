# Fase 113C — Amazon Continuous Worker: live verificatie en activatiegereedheid

Datum: 14 december 2026
Repository: `gel2701/stihl-decoder` · Branch: `freebuff/113c-live-verified`
Productie: `https://www.stihldecoder.nl` · Render-service `stihl-decoder` (`srv-da5uet6417fc738nsh0g`)

## 1. Samenvatting

De productie antwoordt met HTTP 200, de database is verbonden en persistent en de
Amazon-dekking is ongewijzigd: 3.446 ACTIVE over 2.171 onderdelen. De beheerroute
geeft met de beheersleutel **200** en levert het echte statusdocument van de
wachtrij. Daaruit blijkt dat de scheduler in productie draait: **drie opeenvolgende cycli, precies
900 s uit elkaar** (04:33:52, 04:48:52 en 05:03:52 UTC), elk met één kandidaat. Automatische activatie staat uit, dus geen enkele cyclus heeft
iets geactiveerd.

Productie serveert nu commit `4f3d5d4` (PR #374, door de eigenaar gemerged na mijn
#375). Die deploy startte het proces opnieuw en daarmee ook de scheduler; de
eerste gemeten cyclus valt samen met die start.

Wat ik niet kon meten: de deploystatus van `dep-dcfmd28m7kps73essqp0` en de
Render-logregels. De Render-API geeft op elk verzoek 401.

Wat ik wel heb gemeten: de beheerroute (401/401/200), het volledige
statusdocument van de wachtrij, drie opeenvolgende schedulercycli van 900 s, de
dekking vóór en na, de zoeklinks, de affiliate-tags en de volledige
activatievoorraad van de 17 READY-kandidaten.

## 2. Render-deployment

| Controle | Meting |
| --- | --- |
| Website | HTTP 200 op `/` |
| `/api/version` (14 dec 04:52 UTC) | commit `4f3d5d43b71ffb63ad7661b6aa285b3c937a65e4`, `branch: main`, `environment: production` |
| Deploy van PR #374 | Productie serveerde vóór deze meting `5554e1db` en daarna `4f3d5d4`. De nieuwe deploy is dus uitgerold; de scheduler startte daarmee opnieuw |
| Deploystatus van `dep-dcfmd28m7kps73essqp0` | **Niet leesbaar** — HTTP 401 op de Render-API |
| `deployed_at` | Dit veld is `new Date()` bij het antwoord (`server.js` regel 511), dus servertijd en **geen** deploy- of starttijdstip. Het bewijst niets over de deployment |
| Database | `connected: true`, `persistent: true`, `path_type: persistent_disk`, `schema_version: 3`, `last_error: null` |
| Dekking (`/api/database-monitor/coverage.json`, 04:41 UTC) | 3.446 ACTIVE Amazon-aanbiedingen over 2.171 onderdelen |
| eBay | 13.567 gepubliceerde aanbiedingen over 6.057 onderdelen — geen eBay-code, -configuratie of -data aangeraakt |
| Kritieke serverfouten | Geen: elke publieke route die ik opvroeg gaf 200 |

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
| `admin_authentication` | PASS |
| `queue_checkpoint` | PASS |
| `scheduler_configuration` | PASS |
| `automatic_activation_disabled` | PASS |
| `affiliate_tags_configured` | PASS |

**10/10 PASS.** Dit is een **lokale** preflight met de doelconfiguratie. Een
preflight in de echte Render-container is niet uitgevoerd: daarvoor is een shell
in de container nodig.

## 5. Beveiligde beheerroute

| Verzoek | Resultaat |
| --- | --- |
| `GET /intern/amazon-continuous` zonder sleutel | **401** — `Geen toegang tot de Amazon-engine. Ongeldige of ontbrekende beheerderssleutel.` |
| `GET` met ongeldige sleutel | **401** — zelfde antwoord |
| `GET` met de beheersleutel (`x-admin-key`) | **200** — het statusdocument hieronder, met `X-Robots-Tag: noindex, nofollow` en `Cache-Control: no-store` |
| `GET` nogmaals, vier minuten later | **200** — dezelfde stand, dus het document is een echte schijfcontrole en geen tijdgebonden antwoord |

De route faalt dus gesloten en werkt met de sleutel. De sleutelwaarde is niet in
dit rapport, niet in de repository en niet in de chat opgenomen.

## 6. Scheduleractiviteit

Het statusdocument wordt na elke cyclus op de persistente schijf geschreven. Ik
heb het elke 45 s uitgelezen. Twee opeenvolgende cycli zijn daarmee bevestigd:

| Cyclus | `last_cycle_at` (UTC) | `daily_processed` | Kandidaat (cursor) | Oordeel van de engine |
| --- | --- | --- | --- | --- |
| 1 | `2026-12-14T04:33:52.501Z` | 5 | `00003500532 \| amazon.nl \| B007TK1CFG` | `NEEDS_EVIDENCE` — `AMBIGUOUS_MULTIPLE_PART_NUMBERS` |
| 2 | `2026-12-14T04:48:52.502Z` | 6 | `00001903400 \| amazon.nl \| B005ESHWO0` | `READY_FOR_ACTIVATION` — `ACTIVATION_DISABLED_BY_POLICY` |
| 3 | `2026-12-14T05:03:52.502Z` | 7 | `00003500514 \| amazon.nl \| B01HIMBJW0` | `NEEDS_EVIDENCE` — `AMBIGUOUS_MULTIPLE_PART_NUMBERS` |

De verschillen zijn 900,001 s en 900,000 s: precies het ingestelde interval.
Tussen de cycli bleef het document ongewijzigd (metingen om 04:45:55, 04:47:52 en
04:56:15 UTC), dus er loopt geen tweede, snellere lus. Per cyclus verschoof de
cursor één kandidaat en steeg `daily_processed` met één: één kandidaat per
cyclus, zoals de code voorschrijft. Elke cyclus beoordeelt een andere kandidaat,
met een eigen oordeel.

| Punt | Meting |
| --- | --- |
| Scheduler gestart bij `server.js` | Ja — cycli verschijnen zonder handmatige `POST action=run-once` |
| Interval 900 s | **Bevestigd**: 900,001 s en 900,000 s tussen opeenvolgende cycli |
| Automatische cycli bevestigd | **3 opeenvolgende** |
| Eén kandidaat per cyclus | Ja — cursor +1, `daily_processed` +1 per cyclus |
| Tweede worker geblokkeerd | Geen tweede lus zichtbaar; de bestandslock in de code is niet opnieuw getest in productie |
| Checkpoints | Ja — cursor en `daily_processed` staan na elke cyclus op schijf |
| Kill-switch | `killed: false`, `paused: false` |
| Automatische activatie | `production_activation_allowed: false`; de tweede cyclus kreeg `ACTIVATION_DISABLED_BY_POLICY` en `runtime_activated_offers: 0` |

**Let op bij het veld `totals.cycles`:** dat blijft op `0` staan, ook na deze
cycli. Geen enkele codepath verhoogt het (`AmazonContinuousQueue.js` verhoogt
`processed`, `activated`, `needs_evidence`, `rejected` en `already_active`, maar
niet `cycles`). Cyclusbewijs komt daarom uit `last_cycle_at` en
`daily_processed`; het veld `cycles` is onbetrouwbaar. Ik heb dat niet aangepast:
dat is een codewijziging die buiten deze opdracht valt.

## 7. Persistente wachtrij

`GET /intern/amazon-continuous` met de beheersleutel, stand om 04:48:52 UTC:

| Veld | Waarde |
| --- | --- |
| `queue_total` | 2.000 |
| Statusverdeling | 1.997 `DISCOVERED`, 2 `NEEDS_EVIDENCE`, 1 `READY_FOR_ACTIVATION`, 0 `ACTIVE`, 0 `ALREADY_ACTIVE`, 0 `REJECTED` |
| `processed_today` / `daily_processed` | 6 / 6 (daglimiet 200, `daily_date` 2026-12-14) |
| `new_active_today` / `new_active_7d` | 0 / 0 |
| `tries_without_new_evidence` | 2 |
| `last_successful_cycle` | `null` — er is nog geen cyclus met een activatie of nieuwe evidence |
| `last_cycle_at` | `2026-12-14T05:03:52.502Z` |
| `paused` / `killed` | `false` / `false`, `killed_reason: null` |
| `production_activation_allowed` | `false` |
| `runtime_activated_offers` | 0 |
| `totals` | `processed: 6`, `activated: 0`, `needs_evidence: 3`, `rejected: 0`, `already_active: 0`, `source_unavailable: 4` (`cycles: 0` is onbetrouwbaar, zie §6) |
| Actieve bron | `EVIDENCE_ARCHIVE` |

Beschikbaarheid van de bronnen (vastgelegd 03:48:42 UTC):

| Bron | Status | Reden |
| --- | --- | --- |
| `EVIDENCE_ARCHIVE` | READY | — |
| `SITESTRIPE` | SOURCE_UNAVAILABLE | `SITESTRIPE_BATCH_NOT_CONFIGURED` |
| `CREATORS_API` | SOURCE_UNAVAILABLE | `MISSING_ENV` |
| `SUPPLIER_FEED` | SOURCE_UNAVAILABLE | `SUPPLIER_FEED_NOT_CONFIGURED` |
| `EXISTING_LINKS` | SOURCE_UNAVAILABLE | `EXISTING_LINKS_FILE_NOT_CONFIGURED` |

De wachtrij is dus gevuld uit de bewijsarchieven, zonder discovery, zonder
scraping en zonder nieuwe ASIN's. Het pad is
`/var/data/affiliate/amazon_continuous_queue.json`, met
`amazon_continuous_status.json`, `amazon_active_overlay.json` en
`amazon_continuous.lock` ernaast. De database meldt `persistent_disk`, dus de
schijf is aanwezig en persistent.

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

| Meting | Vóór de controle | Na de controle (04:41 UTC) |
| --- | --- | --- |
| ACTIVE Amazon-aanbiedingen | 3.446 | 3.446 |
| Unieke onderdelen met dekking | 2.171 | 2.171 |
| Waarvan `amazon.nl` / `amazon.de` | 1.617 / 1.829 | 1.617 / 1.829 |
| Nieuwe ACTIVE | — | **0** |
| `runtime_activated_offers` (overlay) | — | 0 |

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
| Render-deployment | **Niet aantoonbaar** — deploystatus 401; wel: productie serveert `4f3d5d4` en geeft HTTP 200 |
| Productiecommit | `4f3d5d43b71ffb63ad7661b6aa285b3c937a65e4` |
| Productiepreflight | **Niet uitgevoerd** in de container; lokaal met doelconfiguratie 10/10 PASS |
| Scheduler ingeschakeld | **Ja** — cycli zonder handmatige actie |
| Automatische cycli bevestigd | **3 opeenvolgend** (04:33:52, 04:48:52 en 05:03:52 UTC) |
| Schedulerinterval | **900 s gemeten** (900,001 s en 900,000 s tussen de cycli) |
| Persistente wachtrij | **2.000 kandidaten**, statusdocument op `persistent_disk` |
| Kandidaten in queue | 2.000 (1.997 `DISCOVERED`, 2 `NEEDS_EVIDENCE`, 1 `READY_FOR_ACTIVATION`) |
| Vandaag verwerkt | 7 van 200 |
| Laatste automatische cyclus | `2026-12-14T05:03:52.502Z` |
| Beveiligde beheerroute | **401 zonder sleutel, 401 met ongeldige sleutel, 200 met de beheersleutel** |
| Automatische activatie | **Uit** — `production_activation_allowed: false`, `ACTIVATION_DISABLED_BY_POLICY`, 0 geactiveerd |
| READY-kandidaten gecontroleerd | 17 over 16 onderdelen |
| Volledig activeerbare NL-kandidaten | **15** |
| DE-kandidaten met ontbrekend verzendbewijs | **2** |
| ACTIVE vóór controle | 3.446 |
| ACTIVE na controle | 3.446 |
| Bestaande zoeklinks | **Intact** (steekproef 2 pagina's, beide tags correct) |
| Nieuwe ACTIVE | **0** |
| Blokkades | Zie §11 |
| PR-nummer | #376 |

## 11. Blokkades

1. **Geen Render-API-toegang.** Vier aanroepen geven 401. Daardoor kan ik de
   deploystatus, de ingestelde variabelen en de logregels niet lezen. Het
   statusdocument en `/api/version` geven wel voldoende bewijs voor de
   scheduler.
2. **Geen geautoriseerde discovery-bron.** Creators API-credentials,
   leveranciersfeed, SiteStripe-batch en bestaand-linkbestand ontbreken
   (`SOURCE_UNAVAILABLE` met reden). Nieuwe ASIN's zijn daarom 0. Dat is geen fout
   van de worker.
3. **`totals.cycles` telt niet.** Het veld blijft `0` omdat geen codepath het
   verhoogt. Dat is een telraamfout, geen schedulerfout; zie §6 en §12.

## 12. Wat nog openstaat

1. **Vrijgave voor activatie.** De 15 NL-kandidaten zijn activeerbaar, maar
   automatische activatie staat uit. Aanzetten vereist een afzonderlijke
   opdracht (`AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true`) en een nieuwe
   productiemeting.
2. **`totals.cycles` repareren.** Eén regel in de engine moet de teller per
   cyclus verhogen. Ik heb dat niet gedaan: het is een codewijziging buiten deze
   opdracht.
3. **Render-API-sleutel (optioneel).** Met een geldige referentie kan ik de
   deploystatus en de logregels lezen; nu lees ik die via `/api/version` en het
   statusdocument.

## 13. Release

Deze aanvulling gaat via PR #376 vanaf `4f3d5d4` (protocol
`docs/RELEASE_MERGE_PROTOCOL.md`: gerichte checks, groene CI, squash-merge,
productiecontrole). Na de merge controleer ik `/api/version`, `/`,
`/onderdeelnummer/00009302246/` en `GET /intern/amazon-continuous`.

Eerdere merges in deze fase: #373 (`9c52b017`) en #375 (`5554e1db`, deploybewijs).

## 14. Wijzigingen in deze fase

- Dit rapport — de metingen van §5, §6, §7, §9, §10 en §11 zijn aangevuld met de
  geauthenticeerde productiestand en de twee bevestigde cycli.
- `scripts/phase113b_activation_inventory.mjs` — `two_gate` las een object als
  boolean en meldde daardoor ten onrechte `FAIL`. Nu telt elke naamcontrole per
  gate; een gate slaagt alleen als alle controles waar zijn.
- `output/phase113b/phase113b_activation_inventory.json` en
  `PHASE113B_ACTIVATION_INVENTORY.md` — opnieuw gegenereerd met de correctie.

Geen workerarchitectuur, geen productievoorwaarde, geen bewijsregel, geen
affiliate-tag en geen eBay-instelling is gewijzigd.
