# Mijn Machinegarage — ontwerp (Phase 131A)

Status: ontwerp + herbruikbare aggregatormodule; geen nieuwe publieke route en geen e-mailverzending geactiveerd.

## 1. Bestaande bouwstenen

| Bouwsteen | Locatie | Huidige functie |
| --- | --- | --- |
| MachineDossierManager | `src/components/MachineDossierManager.js` | Lokale dossiers (`stihl_machine_dossiers_v2`), V1→V2-migratie, onderhoudsgebeurtenissen, herinneringen, reparaties, documenten, back-up/import, `.ics` per herinnering. |
| Machinepaspoort-hub | `renderPassportHubHtml` in `src/components/IntentPageTemplate.js` | NL `/stihl-paspoort/`; DE `/de/maschinenpass/` en `/de/meine-maschinen/`. Bestaande UI voor paspoort, onderhoud en acties. |
| Onderhoudsintelligentie | `src/passport/PassportMaintenanceIntelligence.js` | `buildPersonalMaintenancePlan` (officiële STIHL-intervallen gescheiden van algemeen advies en persoonlijke planningssuggestie) en `generatePassportMaintenancePlanIcs`. |
| Onderhoudsprioriteit | `src/parts/MaintenancePartPriority.js` | Prioritering van onderhoudsonderdelen voor de bestaande onderhoudslaag. |
| Machinegarage-aggregator | `src/passport/MachineGarage.js` | Nieuw in Phase 131A: bundelt bestaande dossiers, herinneringen, onderhoudsplan en agenda-export tot één garageoverzicht. |

## 2. Bevindingen uit de bestaande routes

- NL `/stihl-paspoort/` levert de Machinepaspoort-hub (HTTP 200). DE `/de/maschinenpass/` en `/de/meine-maschinen/` leveren de Duitse hub (HTTP 200).
- NL `/mijn-machines/` is lokaal een 404. Alleen `/de/meine-maschinen/` bestaat als extra ingang. Dit is een aandachtspunt voor de toekomstige Machinegarage; er is in deze fase geen nieuwe route of redirect toegevoegd om geen dubbele SEO-pagina of onbedoelde canonical te introduceren.
- De actieve JavaScript-component `components/tools/GietklokHelper.js` blijft behouden. De ongebruikte Next.js/TSX-bestanden zijn naar `archive/legacy-nextjs/` verplaatst.

## 3. Gewenste Machinegarage-ervaring

Eén overzicht per gebruiker, lokaal en zonder account:

1. **Mijn machines** — kaarten met bijnaam, model, laatste onderhoudsdatum en urgentie.
2. **Volgende actie** — openstaande herinnering, geplande onderhoudscontrole en open reparaties.
3. **Agenda** — één klik naar bestaande `.ics`-export per machine (zonder serienummer of notities).
4. **Onderhoudsplan** — bestaande `buildPersonalMaintenancePlan`-uitvoer, met officiële voorschriften duidelijk gescheiden van algemene adviezen.
5. **Import/back-up** — bestaande JSON-back-up en V1→V2-migratie blijven ongewijzigd.

`buildMachineGarage({ dossiers, modelContextBySlug, locale, todayStr })` levert:

- `summary`: aantal machines, verlopen/aanstaande herinneringen, open reparaties, totale kosten, aantal machines met agenda-export;
- `machines[]`: per dossier de bestaande planningsuitvoer, eerstvolgende datum, urgentie, herinneringen en `calendar_export_available`;
- expliciet `email_delivery_enabled: false` en `commercial_mail_enabled: false`.

`buildMachineGarageCalendarIcs` hergebruikt `generatePassportMaintenancePlanIcs`; de bestaande `.ics`-generator voor losse herinneringen in `MachineDossierManager` blijft ongewijzigd beschikbaar.

## 4. Toekomstige optionele e-mailherinneringen (ontwerp)

Privacyuitgangspunten:

- Alleen persoonlijke onderhoudsherinneringen; **geen commerciële mailing**.
- Uitdrukkelijke opt-in met versiegebonden toestemming (`MACHINEGARAGE_REMINDER_CONSENT_VERSION`) en vastgelegd tijdstip; vóór daadwerkelijke verzending is double opt-in verplicht.
- Dataminimalisatie: alleen e-mailadres, toestemming, tijdstip en herinneringsvenster (1–60 dagen). Serienummers, notities, documenten en aankoophistorie worden niet naar een mailserver gestuurd.
- Lokale voorkeuren blijven standaard uit (`defaultReminderPreferences()`); `commercial_mail_enabled` kan niet op `true` worden gezet en een invoer met `true` wordt afgewezen.
- Afmelden met één klik in elke e-mail; verwijderen van voorkeuren en toestemming op elk moment.
- Geen verzendfunctie, geen provider, geen serveropslag en geen analytics rond e-mail in deze fase.

## 5. Implementatieplan voor volgende fase

1. UX-integratie van de aggregator in de bestaande NL/DE-hub (zonder bestaande dossier-UI te vervangen).
2. NL-ingang `/mijn-machines/` als redirect naar de bestaande hub of als canonieke alias, na SEO-besluit van de eigenaar.
3. Optionele e-mailvoorkeuren lokaal tonen; pas daarna een verzendbackend met double opt-in, unsubscribe en verwijderverzoek, na aparte privacy- en eigenaarstoestemming.
4. Geen commerciële mailing zonder aparte expliciete toestemming en juridische check.

## 6. Harde grenzen

- Bestaande serienummers, fitments, canonieke onderdelen en SEO-pagina's blijven ongewijzigd.
- Geen verzending van e-mail of commerciële berichten in Phase 131A.
- NL en DE gebruiken dezelfde pure module en dezelfde privacyregels.
