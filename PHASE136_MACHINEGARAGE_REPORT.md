# Fase 136 — Mijn Machinegarage: Production Launch & Customer Retention

**Status:** afgerond, gemerged (PR #481) en live in productie op `845f9ca0b6e9ce5fdd31cf6404a86364b5c4a246`.
**Productie:** `https://www.stihldecoder.nl` — live sinds 2026-12-23T00:35:39Z; live verificatie 2026-12-23T00:36:47Z (21/21 controles geslaagd).
**Branch:** `freebuff/phase136-machinegarage` → squash-merge `845f9ca0b6e9ce5fdd31cf6404a86364b5c4a246`.
**Documentatie-PR:** deze docs-/rapportregistratie op `freebuff/phase136-docs`.

## 1. Samenvatting

Mijn Machinegarage is geen nieuw systeem, maar de productieklare klantreis bovenop het bestaande Machinepaspoort, de bestaande lokale machinedossiers (V2) en de bestaande affiliate-engine. Nederlandse en Duitse bezoekers kunnen hun machines lokaal beheren, de bewijsstatus van model en bouwjaar zien, onderhoud en kosten bijhouden, open reparaties zien, passende onderhoudsonderdelen voor hun actieve markt openen, zelf onderhoudsmomenten plannen en een privé-agenda-export (`.ics`) downloaden.

De implementatie is volledig local-first: er is geen account, geen e-mailadresinvoer, geen verzending van herinneringsmails en geen verzending van serienummers, notities of persoonsgegevens naar analytics of publieke URL's. Bestaande V2-dossiers, back-up/import en verwijderen blijven werken. De bestaande affiliate-aanbodregisters, engines, Two-Gate, koopknopbestand, aanbiedingsvolgorde, ACTIVE-status, OEM-classificatie en SEO-canonicals zijn niet gewijzigd.

## 2. Hergebruikte architectuur

| Bestaand onderdeel | Gebruik in Fase 136 |
| --- | --- |
| `src/passport/MachineGarage.js` | Uitgebreide aggregator: bewijsstatus, bouwjaar+bron, onderhoudsstatus, historie, kosten, open reparaties (incl. `UNRESOLVED`), relevante onderdelen (servicekits eerst), `.ics`-opbouw |
| `src/components/MachineDossierManager.js` | Bestaande dossieropslag en -bediening; bestaande V2-opslag behouden; `.ics`-label gesaneerd |
| `src/passport/PassportMaintenanceIntelligence.js` | Bestaande onderhoudsintelligentie; `.ics`-tekst gesaneerd tegen URL's/Amazon/eBay |
| Bestaande Machinepaspoorthub | NL `/stihl-paspoort/` en DE `/de/meine-maschinen/` uitgebreid met garage-overzicht, klantreis, reminder-prep en kaartverrijking |
| Bestaande paspoort-/dossierflow | Machine aanmaken, opslaan, back-up/import, verwijderen en model-only toevoegen blijven de bestaande route gebruiken |
| Bestaande affiliate-engine | Alleen bestaande, geverifieerde kooplinks; marktfilter op NL (`.nl`) of DE (`.de`); geen nieuwe engine of register |
| `docs/MACHINEGARAGE_PHASE131A_DESIGN.md` | Ontwerp- en privacytuinregels gevolgd |

## 3. Publieke toegang, navigatie en SEO

- `/mijn-machines` en `/mijn-machines/` geven HTTP 301 naar `${PRIMARY_ORIGIN}/stihl-paspoort/`; de querystring blijft behouden (`/mijn-machines/?utm=verify` → `/stihl-paspoort/?utm=verify`).
- De Duitse ingang `/de/meine-maschinen/` blijft HTTP 200 en heeft `<html lang="de">`.
- Geen dubbele indexeerbare pagina: NL hub canonical blijft `https://www.stihldecoder.nl/stihl-paspoort/`; DE hub canonical is `https://www.stihldecoder.nl/de/maschinenpass/`.
- `INTENT_ROUTE_CONFIG` en bestaande SEO-routes/canonicals zijn ongewijzigd.
- Ingangen toegevoegd in de hoofdnavigatie/footer (NL en DE), op decoderresultaten (NL en DE), op relevante modelpagina's (`/kettingzagen/ms-261/`, `/de/kettingzagen/ms-261/`) en op de modelonderdelenpagina (`/kettingzagen/ms-261/onderdelen/`).
- Op de DE-hub worden Nederlandse StopHeling-claims en Nederlandse teksten niet getoond; de hub is Duitstalig.

## 4. Garage-overzicht per machine

Per machine toont de garage:

- bijnaam en model (met passende categorie/type-aanduiding);
- machinepaspoort met directe paspoortknop;
- bewijsstatus (officieel bevestigd, gebruikersbevestiging of alleen model);
- bouwjaar met bron: officieel geverifieerd bouwjaar of `durch Benutzer angegeben` / `opgegeven bouwjaar` (inclusief afwijking wanneer geverifieerd en opgegeven jaar verschillen);
- onderhoudsstatus (`Op schema`, `Binnenkort onderhoud`, `Onderhoud verlopen`) op basis van bestaande data, zonder fictieve intervallen;
- laatste onderhoudsdatum en geplande onderhoudsdatum;
- open reparaties, inclusief `UNRESOLVED`;
- onderhoudshistorie met datums, omschrijvingen en geregistreerde kosten in euro;
- passende onderdelen en onderhoudssets uit de bestaande engine, gesorteerd met servicekits, filters, bougies en slijtageonderdelen voorop.

De garage maakt zichtbaar onderscheid tussen officieel bevestigde gegevens, door de gebruiker opgegeven gegevens en algemene onderhoudsadviezen/planning. Een machine die alleen op model is toegevoegd, krijgt nooit een officiële serienummer- of modelbevestigingsstatus. De status "model door gebruiker bevestigd" blijft eerlijk en zichtbaar in de kaart.

In het overzicht staan daarnaast samenvattende cijfers (aantal machines, gepland onderhoud, binnenkort, verlopen, open reparaties, totale kosten en aantal machines met passende onderdelen), de klantreis in vijf stappen en een reminder-prep-blok.

## 5. Klantreis

De hub leidt bezoekers langs de natuurlijke route:

1. Serienummer controleren.
2. Machinepaspoort aanmaken.
3. Machine opslaan.
4. Onderhoud bekijken.
5. Passende onderdelen vinden.

Model-only toevoegen blijft beschikbaar via de bestaande flow en de model-ingangen (`#add=<model-slug>`), zonder onterechte bewijsstatus. De garage-opened-meting wordt pas na consent verstuurd en bevat geen machine-identiteit.

## 6. Commerciële integratie

- Alleen bestaande, geverifieerde onderhoudsonderdelen uit de huidige affiliate-engine worden getoond; er zijn geen generieke productaanbevelingen zonder passend bewijs.
- Gebruikte kooproutes zijn de bestaande Amazon- en eBay-routes met bestaande affiliate-attributie; niets aan de engine, Two-Gate, registers of koopknopvolgorde is veranderd.
- De garage filtert aanbiedingen op de actieve markt en reset de lijst bij marktwissel:
  - NL toont uitsluitend `amazon.nl`/`ebay.nl`;
  - DE toont uitsluitend `amazon.de`/`ebay.de`.
  Deze marktfilter was nodig omdat de bestaande SSR `service-kit-data` ook buitenlandse servicekit-aanbiedingen kan bevatten; de filter staat in `src/components/IntentPageTemplate.js` en laat de bestaande engine/registers ongemoeid.
- Servicekits worden eerst getoond, daarna passende filters, bougies en overige slijtageonderdelen via de bestaande prioriteringsfunctie.
- Elke kooplink in de garage houdt `rel="sponsored nofollow noopener"` en de bestaande attributie/URL-opbouw.
- De bestaande kooplinkpagina's en koopknoppen blijven ongewijzigd.

## 7. Onderhoudsherinneringen en agenda

- Bestaande herinneringen en geplande onderhoudsmomenten blijven werken en zijn vanuit de garage direkt bereikbaar (`[data-garage-schedule-reminder]`, bestaande dossierbediening).
- Gebruikers kunnen zelf onderhoudsmomenten plannen en een `.ics`-bestand downloaden (`[data-garage-calendar-export]`, `buildMachineGarageCalendarIcs`).
- E-mailherinneringen zijn voorbereid in de UI (`#machinegarage-reminder-prep`), met `data-reminder-email-status="not-active"`. Er is geen e-mailinvoerveld en er worden geen berichten verzameld of verzonden.
- Er worden geen fictieve onderhoudsintervallen toegevoegd; bestaande intervallen en datumlogica blijven leidend.
- `.ics`- en PDF-exports bevatten geen affiliatelinks, geen serienummers en geen persoonlijke notities. De export is in unit-, E2E- en productietest gecontroleerd op `BEGIN:VCALENDAR` en afwezigheid van serienummers, notities, `amazon.`, `ebay.` en URL's.

## 8. Privacy en local-first

- Machinegegevens staan standaard uitsluitend in de browser (bestaande `stihl_machine_dossiers_v2`-opslag). Er is geen verplicht account en geen serveropslag van dossiers.
- Bestaande back-up, export, import en verwijderfuncties zijn behouden.
- Geen serienummers, documenten, notities of persoonsgegevens in analytics of publieke URL's.
- Geen commerciële mailing en geen e-mailadresverzameling.
- Analytics-events zijn consent-gated via de bestaande consentarchitectuur (`AnalyticsTracker`, `SiteAnalytics`); de server accepteert alleen vaste eventnamen uit de allowlist.
- Op de NL-hub staat geen e-mailinvoerveld; de DE-hub bevat evenmin e-mailinvoer en toont geen Nederlandse StopHeling-claim.

## 9. Metingen in de bestaande analyticsomgeving

Bestaande events zijn hergebruikt waar mogelijk; vier nieuwe vaste events zijn toegevoegd aan `AnalyticsTracker.EVENT_TYPES`, `SiteAnalytics.RETENTION_TELEMETRY_EVENTS` en de serverallowlist `ALLOWED_CLIENT_RETENTION_EVENTS`.

| Gevraagde meting | Event | Opmerking |
| --- | --- | --- |
| Machinegarage geopend | `machinegarage_opened` | Nieuw; alleen na consent |
| Machine toegevoegd | `machine_added` | Bestaand event hergebruikt (ook model-only) |
| Machinepaspoort geëxporteerd | `passport_exported` | Bestaand event hergebruikt |
| Onderhoud geregistreerd | `maintenance_added` | Bestaand event hergebruikt |
| Herinnering aangemaakt | `maintenance_plan_created` | Bestaand event hergebruikt |
| Kalenderexport | `machinegarage_calendar_export` | Nieuw; alleen na consent |
| Klik naar relevante onderdelen | `machinegarage_parts_click` | Nieuw; alleen na consent |
| Affiliateklik vanuit de Machinegarage | `machinegarage_affiliate_click` | Nieuw; alleen na consent |

De bestaande analytics-summary bevat een sectie `machinegarage_usage` met acht metrics (openingen, toevoegingen, paspoortexports, onderhoudsregistraties, geplande herinneringen, kalenderexports, onderdelenkliks en affiliatekliks). Dezelfde sectie wordt getoond in de bestaande Database Monitor (`src/components/DatabaseMonitorTemplate.js`). Er worden uitsluitend veilige vaste velden verzonden; geen serienummers, notities, e-mailadressen of vrije tekst.

## 10. Testresultaten

### Unit- en contracttests (lokaal)

- `node tests/phase136_machinegarage.test.js` — geslaagd. Dekt garage-aggregatie, bewijsstatus, bouwjaar+bron, historie/kosten, open reparaties, marktisolatie, `.ics`-privacy, analytics-summary, 301-routes, SSR-markers, allowlists en telemetrie.
- Gerichte bestaande Node-suites — 11/11 geslaagd, waaronder `wave9d_passport_retention`, `de_international_parity`, `phase135_clarity_ux`, `phase131a_machinegarage` en `ci_sharding_and_seed_cache`.
- `npm run test:gate` — geslaagd (7/7 gates).
- `git diff --check` — schoon.
- `node --check` op gewijzigde JS-bestanden — schoon.
- `css/tailwind.css` opnieuw gebouwd met `npm run build:css`.

### Browser-E2E (lokaal, Playwright)

- `tests/e2e/phase136_machinegarage.spec.js` — 2/2 geslaagd: NL desktop en DE mobiel 390px, plus NL 360px-controle, lege/één/meerdere machines, geen horizontale overflow, behoud van V2-dossiers, `.ics`-privacy en marktisolatie (NL geen `.de`-links, DE geen `.nl`-links).
- Gerichte bestaande browser-specs voor `wave9d_passport_retention`, `phase135_clarity_ux` en `de_international_parity` — groen na starten van de lokale server met de affiliate-env (`AMAZON_AFFILIATE_ENABLED=true`, `AMAZON_ASSOCIATE_TAG=srihldecoder2-21`).
- Lokale screenshots gemaakt met `scripts/phase136_capture_screenshots.mjs`; de SSR-marktlekkage in servicekits werd tijdens deze validatie gevonden en met de marktfilter verholpen vóór de merge.

### Verplichte CI (head `661901f5e4f2cae2677f123a98a28e682babf653`)

CI-run `51208388860` — **10/10 groen**:

| Check | Resultaat |
| --- | --- |
| `quality-gate` | geslaagd |
| `node-contract-shard (1/6)` t/m `(6/6)` | 6/6 geslaagd |
| `node-contract-tests` (199 suites incl. `tests/phase136_machinegarage.test.js`) | geslaagd |
| `trust-audit` | geslaagd |
| `browser-e2e` | geslaagd |

Opmerking: een losse lokale run van de bestaande suite `phase38b_maintenance_return_loop.test.js` faalde op een bestaande MS 261-specificatietelling (14 i.p.v. 13) die geen verband houdt met de gewijzigde bestanden; de CI-contractshards waren groen. Er is geen Codex Review uitgevoerd.

## 11. Screenshots

### Lokale validatie (vóór merge, `output/phase136/screenshots/`)

| Scenario | Bestand |
| --- | --- |
| NL desktop, lege garage | `output/phase136/screenshots/nl-desktop-empty-garage.png` |
| NL desktop, één machine | `output/phase136/screenshots/nl-desktop-one-machine.png` |
| NL desktop, meerdere machines | `output/phase136/screenshots/nl-desktop-multiple-machines.png` |
| NL mobiel 390px, meerdere machines | `output/phase136/screenshots/nl-mobile-390-multiple-machines.png` |
| NL mobiel 360px, één machine | `output/phase136/screenshots/nl-mobile-360-one-machine.png` |
| DE desktop, meerdere machines | `output/phase136/screenshots/de-desktop-multiple-machines.png` |
| DE mobiel 390px, meerdere machines | `output/phase136/screenshots/de-mobile-390-multiple-machines.png` |

### Live productie (Playwright tegen `https://www.stihldecoder.nl`, 2026-12-23T00:36:47Z, `output/phase136/production/`)

| Scenario | Bestand |
| --- | --- |
| NL desktop 1440px, twee lokale machines | `output/phase136/production/live-nl-desktop-multiple-machines.png` |
| DE mobiel 390px, twee lokale machines | `output/phase136/production/live-de-mobile-390-multiple-machines.png` |
| NL mobiel 360px, één machine | `output/phase136/production/live-nl-mobile-360-one-machine.png` |

Bewijs-JSON: `output/phase136/production/production_verification.json`. Verificatiescript: `scripts/phase136_production_verify.mjs`.

In de live NL-desktopweergave zijn de klantreis, het garage-overzicht, de samenvattingscijfers, het reminder-prep-blok, de machinekaarten met bewijsstatus/bouwjaar/historie/kosten/open reparatie en passende NL-onderdelen zichtbaar. De live DE-mobiele weergave toont de Duitse teksten, de Duitse bewijs- en bouwjaarformuleringen, de DE-marktkooplinks en de Duitse `.ics`-knop. Op beide schermen is geen horizontale overflow gemeten.

## 12. Productievalidatie

Live uitgevoerd tegen `https://www.stihldecoder.nl` op 2026-12-23T00:36:47Z; **21/21 controles geslaagd**, 0 fouten. De browser gebruikte uitsluitend lokaal geïnjecteerde testdossiers (localStorage) en opende **0 affiliatelinks**.

### Versie, omgeving en database

- `/api/version`: commit `845f9ca0b6e9ce5fdd31cf6404a86364b5c4a246`, environment `production`, deployed_at `2026-12-23T00:35:39.012Z`.
- Database: `connected: true`, `persistent: true`, `analytics_schema_ready: true`, schema 4, geen `last_error`.

### Routes, SEO en ingangen

- `/mijn-machines` → 301 → `https://www.stihldecoder.nl/stihl-paspoort/`.
- `/mijn-machines/` → 301 → `https://www.stihldecoder.nl/stihl-paspoort/`.
- `/mijn-machines/?utm=verify` → 301 → `https://www.stihldecoder.nl/stihl-paspoort/?utm=verify`.
- `/stihl-paspoort/`: HTTP 200 met `Mijn Machinegarage`, `#machinegarage-journey`, `#machinegarage-overview`, `#machinegarage-overview-body`, `#machinegarage-reminder-prep`, `data-reminder-email-status="not-active"`, canonical `https://www.stihldecoder.nl/stihl-paspoort/` en geen e-mailinvoer.
- `/de/meine-maschinen/`: HTTP 200, `<html lang="de">`, `Meine Maschinengarage`, canonical `https://www.stihldecoder.nl/de/maschinenpass/`, geen StopHeling-claim en geen e-mailinvoer.
- `/` bevat de navigatie-ingang `Mijn Machinegarage` en de decoderresultaat-ingang `stihl-paspoort/#dossier-grid`.
- `/kettingzagen/ms-261/` bevat de garage-ingang `Mijn Machinegarage` / `/stihl-paspoort/#add=ms-261`.
- `/kettingzagen/ms-261/onderdelen/` bevat `Voeg toe aan Mijn Machinegarage`.
- `/de/` bevat `href="/de/meine-maschinen/"`; `/de/kettingzagen/ms-261/` bevat de DE-garage-ingang.
- DE-decoderresultaat (met geldig serienummer uit de officiële ankerset) bevat `href="/de/meine-maschinen/"`.

### Live browsergedrag

| Controle | Resultaat |
| --- | --- |
| NL desktop 1440px, 2 lokale machines | 2 kaarten, 2 overzichtsrijen, 21 kooplinks, alle `amazon.nl`/`ebay.nl` en geen `.de`, overflow 0px, 0 page errors |
| Live `.ics`-download NL | Geldig `BEGIN:VCALENDAR`; geen serienummer, geen notitie (`LIVE_PRIVATE_NOTE`), geen `amazon.`/`ebay.`/URL's |
| DE mobiel 390px, 2 lokale machines | 18 kooplinks, alle `amazon.de`/`ebay.de` en geen `.nl`, overflow 0px, 0 page errors; Duitse bewijsstatus, bouwjaar `2005 (durch Benutzer angegeben)`, `Wartungshistorie: 1 Eintrag`, canoniek correct |
| NL mobiel 360px, 1 machine | 1 kaart, overflow 0px |

### Affiliate-baseline (read-only)

`GET /api/database-monitor/buyable-parts.json` om 00:36:35Z:

- **18.409 ACTIVE aanbiedingen** (Amazon 3.600 / eBay 14.809);
- **8.227 unieke koopbare onderdelen** (NL 7.691 / DE 4.318; beide markten 3.782; alleen NL 3.909; alleen DE 536);
- ongewijzigd ten opzichte van de vastgestelde baseline (Fase 134/135C);
- 0 affiliatelinks geopend tijdens validatie.

De dagelijkse affiliate-uitbreidingen en bestaande kooproutes zijn niet aangeraakt; de bestaande buyable-snapshot en `database-monitor` blijven operationeel. De nieuwe garage-onderdelen komen uitsluitend uit de bestaande engine en marktfiltering; er zijn geen aanbiedingen, registers, gates of ACTIVE-statussen gewijzigd.

## 13. Release en proces

| Onderdeel | Waarde |
| --- | --- |
| Code-branch | `freebuff/phase136-machinegarage` (commits `7a4e8ae6` hoofdwijziging, `661901f5` marktfilter-fix) |
| Pull request | #481 — *Phase 136: Mijn Machinegarage — Production Launch & Customer Retention* |
| CI-head | `661901f5e4f2cae2677f123a98a28e682babf653` |
| CI-run | `51208388860` — 10/10 groen (2026-12-23) |
| Squash-merge op `main` | `845f9ca0b6e9ce5fdd31cf6404a86364b5c4a246` |
| Productie-deploy | Render waargenomen via `/api/version`, deployed_at 2026-12-23T00:35:39.012Z |
| Productiecontrole | 2026-12-23T00:36:47Z — 21/21 geslaagd |
| Docs-/rapport-PR | branch `freebuff/phase136-docs` vanaf `845f9ca0` (deze PR) |

Het releaseprotocol is gevolgd: synchronisatie met `main`, gerichte tests, volledige CI afwachten, squash-merge via GitHub, Render-deploy afwachten, productie verifiëren en pas daarna rapport/docs in een aparte PR. `docs/AGENT_COORDINATION.md` en `docs/RELEASE_MERGE_PROTOCOL.md` zijn met de releasegegevens bijgewerkt.

## 14. Beperkingen en bewuste keuzes

- **E-mailherinneringen:** voorbereid in de UI, maar niet actief; er wordt geen e-mailadres gevraagd of opgeslagen en er worden geen e-mails verstuurd. Dit volgt de opdracht en de bestaande privacytuinregels.
- **Geen account/synchronisatie:** machinegegevens blijven lokaal in de browser; de bestaande back-up/import dekt overzetten tussen browsers/apparaten.
- **Geen fictieve onderhoudsintervallen:** herinneringen en status zijn gebaseerd op bestaande dossiers en door de gebruiker gekozen momenten; de algemene onderhoudsadviezen zijn duidelijk als algemeen onderscheiden van officiële gegevens.
- **Servicekit-marktfilter:** de garage filtert bestaande SSR-servicekits op de actieve markt; de engine zelf is niet gewijzigd. Daardoor kunnen servicekits die alleen voor de andere markt beschikbaar zijn, niet in de verkeerde markt verschijnen.
- **Geen Codex Review:** conform de opdracht.
- **Lokale testdata in productiecontrole:** de productievalidatie injecteerde testdossiers uitsluitend in de browser (localStorage); er zijn geen dossiers of persoonsgegevens naar de server verzonden en er zijn geen echte klantgegevens gebruikt.
- **Bestaande lokale `phase38b`-uitzondering:** deze bestaande suite faalde lokaal op een MS 261-specificatietelling (14 i.p.v. 13) die niet door Fase 136 is geraakt; CI-contractshards waren groen. Niet aangepast binnen deze fase.
