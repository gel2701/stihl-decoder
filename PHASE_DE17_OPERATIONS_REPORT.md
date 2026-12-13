# Phase DE-17 — bewijsbeheer en Duitse groei

Vastgesteld op 13 december 2026. Basis: DE-16, productiecommit `eaf4038`.

Doel: het bestaande Duitse Amazon-bewijsbeheer operationeel maken en de
ontwikkeling opnieuw richten op extra koopbare onderdelen en Duits zoekverkeer.
Geen nieuwe architectuur: de planner, batch en refresh-CLI van DE-14/DE-16
blijven de enige meetweg.

## 1. Status Amazon-bewijzen

Gemeten op 13 december 2026 uit `data/affiliate/verified_amazon_registry.json`:

| Post | Waarde |
| --- | --- |
| Actieve `amazon.de`-records | 1.829 |
| Geldig Duits bewijs | 1.674 |
| Verlopen bewijs | 0 |
| Zonder Duits bewijs (`NEEDS_EVIDENCE`) | 155 |
| Onderdelen met één Duitse koopoptie | 1.530 |
| Eerste vervaldatum | 6 januari 2027 (24 dagen) |

Vervaldatums: **6 januari 13**, **10 januari 4**, **11 januari 1.657** bewijzen.
Te verversen 1.674 bij 88 per dag = 20 dagen, schema **21 december 2026 → 9
januari 2027** (2 dagen marge). De piek van 1.657 op één dag wordt 88 per dag
tussen 20 januari en 8 februari; daarna is 56 per dag de stabiele toestand.
Planning toereikend, 0 oninbare bewijzen.

### De 13 bewijzen van 6 januari

Expliciet gecontroleerd met de monitor: de 13 bewijzen die op 6 januari 2027
vervallen staan ingepland op **21 december 2026**, dus 16 dagen vóór hun
vervaldatum. De 4 bewijzen van 10 januari staan ook op 21 december (20 dagen
marge) en de groep van 11 januari loopt van 21 december tot 9 januari.

## 2. Status geplande dagelijkse monitoring

`.github/workflows/de-evidence-monitor.yml` (nieuw, dagelijks 05:10 UTC plus
`workflow_dispatch`) start `scripts/de17_evidence_monitor.mjs`:

- rekent de DE-16-planning door en meldt hoeveel ASIN's er vandaag nodig zijn,
- toont per vervaldatum het geplande inhaalmoment en de marge,
- toont de 1.530 onderdelen met één Duitse koopoptie en de 155 kandidaten met hun
  cooldown,
- werkt één GitHub-issue bij, gevonden via een verborgen marker (nooit een tweede),
- voegt alleen een commentaar toe als de alertstand verandert.

De job bezoekt **geen** Amazon-pagina, schrijft geen bewijs en verschuift geen
datum. De browsenrun blijft geassisteerd.

Stand van de workflow: de code en de 9 contractchecks zijn groen en CI is groen,
maar de PR is nog niet gemerged (zie punt 10). Daardoor is de geplande run nog
niet in GitHub Actions uitgevoerd; dezelfde berekening is wel lokaal gedraaid en
levert de cijfers in dit rapport.

## 3. Werkelijk opnieuw bevestigde ASIN's

**0.** Op 13 december is er niets due: het schema begint op 21 december en een
meting op de meetdag zelf levert dezelfde vervaldatum op (13 december + 30 dagen
= 12 januari). De 155 kandidaten zitten in de cooldown tot **15 december 2026
20:42**. Er is dus geen ASIN opnieuw gemeten en geen bewijs geschreven.

## 4. Ontbrekende bewijzen

155 records op 155 verschillende onderdelen; geen enkel onderdeel heeft daarnaast
een ander actief `amazon.de`-record. 127 van de 155 staan op een gepubliceerde
Duitse modelpagina, dus daar is de lege plek zichtbaar voor bezoekers. 10 van de
155 hebben nog een andere Duitse koopoptie (dan is er geen gat).

Prioriteit: `11231900600` (ASIN `B007TK16FC`). Meting van 12 december: HTTP 200,
juiste titel, maar geen koopknop en geen Duitse leveringsbelofte. Hercontrole na
de cooldown.

Alle 209 eerder gevonden alternatieve listings (206 daarvan bij deze 155
onderdelen, 205 noemen het onderdeelnummer in de titel) hebben **geen
onafhankelijke, niet-marktplaatsbron** die het ASIN noemt. Volgens de bestaande
regel (geen zelfbevestigde ASIN's) blijven zij `NEEDS_EVIDENCE` /
`ASIN_IDENTITY_UNVERIFIED`. Meten helpt daar niet: de Duitse levering is niet de
ontbrekende schakel, de productidentiteit is dat.

## 5. Duitse indexatie en zoekprestaties

Technisch (gemeten op 13 december 2026, `node scripts/de7_indexation_audit.mjs`):
**33/33 checks groen**. Duitse sitemap: 297 URL's, allemaal technisch
indexeerbaar; Nederlandse sitemap 4.333 URL's; 666 interne links gecontroleerd.
Canonicals, hreflang, structured data, unieke titels en omschrijvingen, en de
Amazon-tag per marktplaats zijn in orde.

Google Search Console: de property `sc-domain:stihldecoder.nl` bestaat en is
geverifieerd, maar **deze omgeving heeft geen GSC-autorisatie**. De laatste
poging tot synchroniseren meldt `BLOCKED_NO_CREDENTIALS`. Er is dus geen live
GSC-data opgehaald en er wordt geen synchronisatie geclaimd.

Wat er wel is: de gecommitte export `data/gsc/gsc_export_2026-11-02_2026-11-29.json`
(definitieve data, 2–29 november 2026):

| Post | Waarde |
| --- | --- |
| Property-totalen | 4.002 vertoningen, 143 klikken, CTR 3,57%, gemiddelde positie 7,8 |
| Zichtbare zoekopdrachten in de export | 318 (1.090 vertoningen, 14 klikken) |
| Zoekopdrachten met "stihl" | 246 rijen, 984 vertoningen |
| Zoekopdrachten met een onderdeelnummer | 14 rijen, 16 vertoningen |
| **Duits-talige zoekopdrachten** | **2 rijen, 2 vertoningen, 0 klikken** |

De twee Duitse zoekopdrachten zijn "stihl bg 86 ersatzteile" (1 vertoning,
positie 9) en "tabelle stihl motorsägen übersicht" (1 vertoning, positie 81).
Conclusie: de Duitse pagina's zijn technisch klaar, maar hebben in deze periode
vrijwel geen zoekzichtbaarheid. De export heeft alleen de dimensie *query*, geen
*page*, dus vertoningen zijn niet aan `/de/`-URL's toe te wijzen; dat is een echte
beperking van de meting, geen aanname.

Beste modellen en commerciële zoekwoorden: op basis van deze export niet Duits te
onderbouwen. Wat wel kan: de Nederlandse kant presteert op model- en
serienummervragen (246 "stihl"-zoekopdrachten, 984 vertoningen), en de Duitse
kant heeft dezelfde paginastructuur. Nieuwe GSC-data vraagt een service account
met leesrecht op de property.

## 6. Nieuwe ACTIVE affiliate-aanbiedingen

**0.** Geen aanbieding geactiveerd, geen record toegevoegd of gewijzigd. De
wachtrij van vandaag was leeg en de 155 kandidaten zijn in cooldown.

## 7. Extra direct koopbare onderdelen

**0.** De routes die overblijven zijn beide geblokkeerd:

1. **Amazon.de-alternatief** — 209 listings, 0 met een onafhankelijke bron die
   het ASIN noemt. Zonder die bron geen Two-Gate, dus geen activatie.
2. **eBay.de** — 2.820 actieve Duitse eBay-aanbiedingen bestaan al, maar geen
   daarvan dekt de 155 onderdelen. Nieuwe zoekopdrachten vragen
   `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` en `EBAY_EPN_CAMPAIGN_ID`; zonder die
   secrets meldt de bestaande run `BLOCKED_NO_CREDENTIALS`.

## 8. Status Nederlandse en Duitse SEO

- Technisch: DE-7 33/33, 297 Duitse URL's indexeerbaar, hreflang wederzijds,
  self-canonical, geen Nederlandse marktplaats op Duitse pagina's.
- Nederlandse sitemap: 4.333 URL's, geen `/de/`-URL.
- Geen wijziging aan titels, omschrijvingen, catalogus of indexatievlaggen in
  deze fase.
- Zoekverkeer: zie punt 5 — Duits vrijwel nul in de gemeten periode, Nederlands
  actief op model- en serienummervragen.

## 9. Productie- en regressiecontroles

| Check | Uitkomst |
| --- | --- |
| `node tests/de17_evidence_monitor.test.js` | 9 checks groen |
| `node tests/de16_rolling_renewal.test.js` | 9 checks groen |
| `node scripts/de17_evidence_monitor.mjs` | 1.674 geldig, 0 due, schema toereikend |
| `node scripts/de7_indexation_audit.mjs` | 33/33 groen |
| GitHub CI op de PR | groen (quality-gate, trust-audit, browser-e2e, 6 shards, node-contract-tests) |

Aan de productie is niets veranderd: er is geen data geschreven, dus geen
regressie op koopknoppen of Nederlandse gegevens.

## 10. Concrete vervolgstappen

1. **PR #324 mergen** — de repository-regel weigert de merge via de API
   ("3 of 3 required status checks are expected") terwijl alle checks groen
   zijn. Na de merge start de geplande controle vanzelf en werkt zij het issue
   bij.
2. **15 december 2026, na 20:42** — de 155 kandidaten opnieuw meten, met
   `11231900600` eerst. Alleen accepteren wat een echte Duitse leveringsbelofte
   toont.
3. **21 december 2026** — eerste verversingsdag: `npm run queue:de16`, drie
   browsenruns van ±34 ASIN's, daarna `amazon_de_refresh.mjs --apply
   --phase DE-16`.
4. **Dagelijks 21 december – 9 januari** — dezelfde drie stappen, 88 ASIN's per
   dag. Eén dag overslaan mag; twee niet (inhaalrun met `--capacity=120`).
5. **GSC-autorisatie** — zet een service account met leesrecht op
   `sc-domain:stihldecoder.nl` als repository-secret (`GSC_SERVICE_ACCOUNT_JSON`).
   Dan levert de wekelijkse job echte Duitse data per pagina in plaats van alleen
   querytotalen.
6. **eBay-credentials** — met `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` en
   `EBAY_EPN_CAMPAIGN_ID` kan de bestaande eBay-route alsnog Duitse koopopties
   vinden voor onderdelen waar Amazon geen betrouwbare listing heeft.
7. **Niet doen** — geen Amazon-run claimen die niet is uitgevoerd, geen bewijs
   herdateren zonder meting, en geen alternatief ASIN activeren zonder
   onafhankelijke bron.
