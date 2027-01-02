# UX-3 — Toestemmingsverzoeken voor technische onderdelentekeningen

**Datum opgesteld:** 2027-01-02
**Status:** concept — nog niet verzonden. Geen betaalde licentie of overeenkomst wordt zonder toestemming van de eigenaar aangegaan.

## 1. Waarom deze verzoeken

STIHLDecoder toont onderdelenlijsten met geverifieerde catalogusposities en koopopties. De UX-3-bronneninventarisatie bevestigt dat technische onderdelentekeningen (exploded views) auteursrechtelijk beschermd zijn (ANDREAS STIHL AG & Co. KG) en dat geen van de onderzochte dealerwebshops een publicatie- of sublicentielicentie verleent. De publieke site toont daarom alleen een externe verwijzing "Bekijk technische onderdelentekening" naar de geverifieerde bronpagina. Geen tekening wordt gekopieerd, ingesloten of gehotlinkt.

Zodra schriftelijke toestemming of een licentie met publicatierecht is vastgelegd, kan de bestaande viewer de tekening lokaal tonen (`publication_status: PUBLICATION_ALLOWED`, `permission_reference`, lokaal asset en geverifieerde hotspots). De techniek staat klaar; alleen de rechten ontbreken.

## 2. Overzicht bronnen en blokkades

| Bron | Rechthebbende | Status | Concrete blokkade | Route |
| --- | --- | --- | --- | --- |
| STIHL officiële IPL / Workshop Manager | ANDREAS STIHL AG & Co. KG | `PUBLICATION_RESTRICTED` | Geen embed-API; betaald toegangsprogramma voor werkplaatsen; voorwaarden verbieden commercieel hergebruik zonder licentie | Schriftelijk toestemmingsverzoek (bijlage A) |
| ARI PartStream / DataSmart | OEM / ARI Network Services | `COMMERCIAL_LICENCE_REQUIRED` | Publiek niet bevestigd dat STIHL-tekeningen met sublicentierecht voor openbare weergave zijn inbegrepen; geen openbare prijslijst | Offerte en schriftelijke bevestiging opvragen (bijlage B) |
| Keizers.nu | STIHL (tekening); Keizers (pagina) | `RIGHTS_UNKNOWN` | Geen expliciete hergebruiklicentie gevonden; tekening achter zakelijk account | Toestemming vragen (bijlage C) |
| Van Kats Machines | STIHL (tekening); Van Kats (pagina) | `PUBLICATION_RESTRICTED` | Algemene voorwaarden art. 3: kopiëren/tonen aan derden zonder schriftelijke toestemming verboden | Toestemming vragen (bijlage C) |
| DIY Spare Parts / Vision Spares Ltd | STIHL (tekening); Vision Spares (pagina) | `PUBLICATION_RESTRICTED` | Terms art. 2: IE-rechten blijven bij Vision Spares/rechthebbenden | Toestemming vragen (bijlage C); PartStream-resellerroute (Vision Spares was eerder partner) |
| L&S Engineers | STIHL (tekening); L&S (pagina) | `PUBLICATION_RESTRICTED` | Terms clausule 11: geen reproductie/distributie zonder schriftelijke toestemming; volledige tekeningen alleen trade-account | Toestemming vragen (bijlage C) |
| Motoruf | STIHL (tekening); Motoruf (pagina) | `PUBLICATION_RESTRICTED` | Impressum: reproductie zonder uitdrukkelijke toestemming verboden; MS 260-pagina toont geen ingesloten tekening | Alleen aanvullende Duitse verwijzing na toestemming |
| Garden Hire Spares (GHS) | STIHL (tekening); GHS (pagina) | `RIGHTS_UNKNOWN` | 2.377 metadata-regels; bronpagina's vanuit deze omgeving niet verifieerbaar (Cloudflare 403); geen publicatierecht | Toestemming vragen en pagina's verifiëren (bijlage C) |

## 3. Bijlage A — Verzoek aan STIHL (ANDREAS STIHL AG & Co. KG)

**Onderwerp:** Verzoek om toestemming of licentie voor het tonen van technische onderdelentekeningen (IPL) op stihldecoder.nl

Geachte heer/mevrouw,

STIHLDecoder.nl is een onafhankelijke Nederlandstalige en Duitstalige informatieve website waarmee eigenaren van STIHL-machines hun model en onderdeelnummer kunnen vinden en onderdelen kunnen kopen via geautoriseerde marktplaatsen en dealers.

Wij tonen momenteel onze eigen, op de officiële onderdelennummers en positienummers gebaseerde onderdelenlijsten. Voor een groot aantal modellen verwijzen wij bezoekers uitsluitend naar de openbare bronpagina van een erkende dealer ("Bekijk technische onderdelentekening"). Wij kopiëren of embedden geen STIHL-tekeningen.

Wij verzoeken u om:
1. schriftelijke bevestiging van de voorwaarden waaronder wij technische onderdelentekeningen (IPL-afbeeldingen) op stihldecoder.nl mogen tonen;
2. een licentie- of partnerroute (bijvoorbeeld via STIHL Workshop Manager / Service Communication of een dealer/API-programma) met commercieel gebruik voor NL en DE;
3. de vereiste bronvermelding, revisieaanduiding en eventuele beperkingen.

Wij zijn bereid om een overeenkomst te tekenen, een vergoeding te bespreken en technische beveiliging (geen download, geen hergebruik buiten de viewer) toe te passen. Tot schriftelijke toestemming ontvangen is, blijven wij uitsluitend verwijzen naar de bronpagina.

Met vriendelijke groet,
StihlDecoder.nl — eigenaar/beheerder
[contactgegevens eigenaar]

## 4. Bijlage B — Verzoek aan ARI Network Services (PartStream / DataSmart)

**Onderwerp:** STIHL IPL-tekeningen via PartStream of DataSmart: bevestiging rechten en voorwaarden

Geachte heer/mevrouw,

Wij onderzoeken of ARI PartStream of DataSmart een geautoriseerde route kan zijn voor het tonen van STIHL-technische onderdelentekeningen (IPL) op onze onafhankelijke website stihldecoder.nl (NL/DE).

Graag ontvangen wij schriftelijk:
1. of de STIHL-catalogus in PartStream/DataSmart is opgenomen en of de tekeningen daadwerkelijk beschikbaar zijn;
2. of de licentie het recht geeft om tekeningen en positiekoppelingen op een publieke website te tonen (sublicentie), inclusief embedding in een eigen viewer;
3. of de feed per land (NL/DE) beschikbaar is;
4. de kosten, contractduur, technische specificaties (API, beeldformaten, cachebeleid) en de rol van een dealer- of partneraccount.

Wij sluiten geen betaalde licentie af zonder goedkeuring van de eigenaar en nemen geen tekeningen op zonder schriftelijke bevestiging van de rechten.

Met vriendelijke groet,
StihlDecoder.nl

## 5. Bijlage C — Verzoek aan dealerwebshops (Keizers, Van Kats, Vision Spares/DIY Spare Parts, L&S Engineers, Motoruf, GHS)

**Onderwerp (NL):** Verzoek om toestemming voor externe verwijzing en optioneel gebruik van onderdelentekeningen

Geachte heer/mevrouw,

Wij verwijzen op stihldecoder.nl momenteel naar uw geverifieerde onderdelentekening-pagina's met de knop "Bekijk technische onderdelentekening". Wij kopiëren of embedden uw afbeeldingen niet.

Wij verzoeken u om:
1. schriftelijke bevestiging dat wij naar uw specifieke tekeningpagina's mogen blijven verwijzen;
2. optionele toestemming of een licentie om de STIHL-tekeningen (of uw eigen tekeningen) lokaal op stihldecoder.nl te tonen, met bronvermelding en zonder verdere verspreiding;
3. eventuele voorwaarden over naamsvermelding, periode en intrekking.

Zonder schriftelijke bevestiging blijft het bij een gewone externe verwijzing naar uw openbare pagina.

Met vriendelijke groet,
StihlDecoder.nl

**English version (for UK retailers):**

Subject: Permission request for linking to and (optionally) displaying your STIHL parts diagrams

Dear Sir or Madam,

StihlDecoder.nl currently links visitors to your verified STIHL parts-diagram pages via a "View technical parts diagram" button. We do not copy, embed or hotlink your images.

We would be grateful for:
1. written confirmation that we may continue to link to your specific diagram pages;
2. optional permission or a licence to display the STIHL diagrams (or your own diagrams) locally on stihldecoder.nl, with attribution and no further distribution;
3. any attribution, term or takedown conditions.

Without written confirmation we will keep the plain external reference only.

Kind regards,
StihlDecoder.nl

## 6. Vervolgstappen voor de eigenaar

1. Controleer en vul de contactgegevens aan.
2. Verstuur bijlage A naar STIHL en bijlage B naar ARI; leg verzenddatum en reactie vast in `data/diagram_rights_register.json` (`sources.*.permission_status` en `permission_reference`).
3. Verstuur bijlage C naar de dealers waarvan de pagina's in de UX-3-register zijn opgenomen (Keizers, Van Kats, Vision Spares/DIY Spare Parts).
4. Bij schriftelijke toestemming: leg `publication_status: PUBLICATION_ALLOWED`, `permission_reference`, voorwaarden en het lokale asset vast en voeg een `drawings`-entry toe aan het register. De viewer toont de tekening dan automatisch met alleen geverifieerde catalogusposities.
5. Sluit geen betaalde licentie af zonder expliciete goedkeuring.
