# Bol NL · bewijsronde op de voorraad van #621

Op 2 januari 2027 zijn alle 702 unieke ID’s met NEEDS_EVIDENCE uit [de bestaande voorraad](../round_20270102/candidates.jsonl) beoordeeld. Geen nieuwe ID’s geïmporteerd buiten die selectie. Verificatie en marktmeting gebruiken de bestaande Bol-verificatie en ProductionAdmission. Het aanbodregister bevat 99 extra ACTIVE-records, inclusief één bijgewerkt record. Alle 227 bestaande ACTIVE-records bleven ongewijzigd.

## Resultaat en bewijs

| Besluit | ID’s | Grond |
| --- | ---: | --- |
| ACTIVE | 99 | Product, compatibiliteit en actuele Nederlandse bestelactie geverifieerd |
| UNAVAILABLE | 27 | Eigen productpagina meldde Niet leverbaar |
| REJECTED | 44 | Verkeerd producttype, zoals complete machines, speelgoed en externe afzuigpompen |
| NEEDS_EVIDENCE | 532 | 427 zonder actuele koopactie, 105 met aanvullende vragen over identiteit, uitvoering of presentatie |

De 702 beoordelingen omvatten verschillende bewijsniveaus. Voor 113 ID’s is de eigen productpagina gecontroleerd en voor 147 is winkelkaartbewijs gebruikt, inclusief hergebruik van waarnemingen van dezelfde dag. Voor nog 345 is het ID vergeleken met actuele resultatenlijsten voor de betreffende productgroep zonder bevestigde koopactie. Bij 97 bleef de beoordeling beperkt tot bestaande data, titel, URL en cataloguscontrole. Een ontbrekende treffer en een oude melding van onbeschikbaarheid bewijzen geen huidige onbeschikbaarheid. Van de 99 activaties gebruiken 59 het koopblok op de eigen pagina en 40 een eigen winkelkaart. Geen affiliateklik of eBay-API-verzoek.

De acht checkpoints zijn zeven groepen van 100 en een slotgroep van twee. De eerste drie bevatten ook de later aangevulde waarnemingen. Het veld `source_index` telt vanaf nul binnen de oorspronkelijke NEEDS_EVIDENCE-selectie. `listing_checks` verwijst met indices vanaf nul naar [de lijstcontroles](listing_checks.json). De opgeslagen ID’s zijn alleen de overeenkomsten uit de voorraad. Titels van oude zoekresultaten kunnen afgekapt zijn. Alleen expliciete productinformatie is gebruikt als passendheidsbewijs. Een nummer in een URL is hoogstens een zoekaanwijzing.

De [geverifieerde invoer](verified_inputs.json) bevat bron, datum, tekst en koopactie per actief ID. Vergelijk bij zaagbladen en kettingen altijd lengte, steek, groefbreedte, aantal aandrijfschakels en waar relevant de bladopname. De [overdracht](../ux2_bol_handoff.json) onder `bewijs_702` bevat de beperkingen en de scheiding tussen onderdeel- en modelaanbod. Bij 9300000228070049 is de beschadigde nummerweergave uit de getoonde titel weggelaten. De bronkaart en de leesbare omschrijving zijn bewaard.

## Meting

De [eerste nulmeting](baseline.json) op 8894fbcb om 12:16:15 UTC en de [meting direct voor import](pre_import.json) op 91ebdd38 om 20:18:17 UTC bevatten dezelfde 9.178 koopbare nummers, 7.805 in NL, 227 Bol-aanbiedingen en 122 nummers met Bol. De 49 aanbiedingen op 41 nummers voegen bij 35 nummers voor het eerst Bol toe. Zes hadden al Bol. Alle 41 hadden al een Nederlandse kooplink. De overige 50 zijn uitsluitend op modelcompatibiliteit gebaseerd. Verwacht in het register na import zijn 326 ACTIVE, 157 nummers met Bol, nul eerste wereldwijde en nul eerste NL-kooplinks. Zie [de uitsplitsing](metrics.json).

De laatste [UX-2-lijst](../../ux2/GSC_ACQUISITION_HANDOFF.md) gebruikt de GSC-periode 2–29 november 2026. Er is geen nieuwe audit gestart. Direct doel 42411201800 heeft een nieuwe filterset. MS 200 heeft vijf nieuwe modelproducten en één aanbieding op nummer, MS 880 twee en één, MSA 120 twee modelproducten, BR 800 geen. De tellingen per model kunnen overlappen. Bij 11291200651 blijft een afwijkende carburateuruitvoering onopgelost.

## Vrijgave en overdracht

[Lokale HTML-controle](local_render.json) op 178 routes vond alle 99 product-ID’s met ‘Koop bij Bol’, site-ID 1573864, TXL en de juiste productbestemming. Voor 9300000238814323 is de linknaam verduidelijkt tot bladmoer M8 met maat en onderdeelnummer. De oorspronkelijke titel staat in [batch 3](batch_03.json). De kooplink is ook op de onderdelenpagina’s van FS 500 en FS 550 opnieuw gecontroleerd.

Bij het laden van het eerdere register vervangt de nieuwe controle van 00004001306::9300000394764186 uitsluitend de verlopen leveringscontrole van 1 januari om 01:58 UTC. De cache blijft intact. Met het volledige register van 91ebdd38 als tijdelijk Render-volume kwamen alle aanbiedingen overeen met het nieuwe register, inclusief 326 ACTIVE en 157 nummers met Bol. De test bevestigt ook dat een later besluit en andere bewijsgaten behouden blijven. Controleer na deploy het productietotaal, de openbare pagina’s en specifiek de bobine opnieuw.

Op productie 91ebdd38 gaf /kettingzagen/ms-200/ om 20:24:15 UTC HTTP 200 zonder de elf modelproducten uit #621. De 40 mm cilinder 9300000244852757 miste eerder ook een alternatieve plaatsing. UX ontvangt per ID de bron, compatibiliteit voor MS 200 en eerdere waarnemingen. Geschiktheid voor 020 T volgt daar niet uit. De [DE-eigenaar](de_handoff.json) heeft de bewijsverversing vóór 4 januari als apart aandachtspunt.
