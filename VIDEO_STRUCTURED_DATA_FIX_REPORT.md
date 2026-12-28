# VideoObject gestructureerde gegevens: herstel en structurele preventie

Datum: 2026-12-28

## 1. Gemelde GSC-problemen en oorzaak

Google Search Console meldde op 25 december 2026:

- ontbrekende tijdzone in `uploadDate`;
- ongeldige datum/tijdwaarde voor `uploadDate`.

De oorzaak zat in de centrale registry `src/components/InstructionVideo.js`:

- vier video's hadden alleen een datum (`2026-12-21`, `2026-12-23`, `2026-12-24`, `2026-12-23`);
- twee video's hadden helemaal geen `uploadDate`;
- `renderInstructionVideoJsonLd()` nam `video.uploadDate` ongevalideerd over en kon dus een onvolledig of ongeldig `VideoObject` publiceren.

De gewone videoweergave (trigger, modal, consent, analytics) stond los van dit schema en blijft behouden.

## 2. Geverifieerde publicatietijden

Alle tijden zijn opgehaald uit officiële YouTube-metadata: de Atom/RSS-kanaalfeed van het bevestigde kanaal `Stihldecoder` (`UCRpgQkqBA26f1KwNw6IMyog`), veld `<published>`, op 2026-12-28. Een `YOUTUBE_API_KEY` was in de sandbox niet aanwezig; de nieuwe metadatafetcher gebruikt de YouTube Data API v3 (`snippet.publishedAt`) wanneer die key is ingesteld en valt anders terug op de officiële kanaalfeed. Er zijn geen tijden verzonnen en geen fictieve middernachtwaarden gebruikt.

| Video-key | YouTube-ID | Oude waarde | Geverifieerde `uploadDate` (UTC) |
|---|---|---|---|
| `serial-location-ms391-ms311` | `vzwNEZ-K9QE` | `2026-12-21` | `2026-12-21T23:00:10Z` |
| `chain-selection-stihl` | `2sI8UYaj0Bk` | `2026-12-23` | `2026-12-24T00:18:02Z` |
| `start-causes-stihl` | `x_5tzX4gI0g` | `2026-12-24` | `2026-12-24T18:02:30Z` |
| `cold-warm-start-stihl` | `izA9L2ynIGw` | `2026-12-23` | `2026-12-24T00:54:45Z` |
| `cleaning-maintenance-care-clean-kit` | `CO6mNhjLfIM` | ontbrak | `2026-12-24T20:27:10Z` |
| `mowing-line-trimcut-31-2` | `pFIZ9W1XIb4` | ontbrak | `2026-12-23T23:32:02Z` |

Dezelfde registry-entry en dus dezelfde `uploadDate` worden gebruikt op alle NL- en DE-pagina's. `duration` blijft overal weggelaten.

## 3. Structurele fix

- **Centrale validatie** in `src/components/InstructionVideo.js`: `validateUploadDateTime()` en `validateVideoObjectMetadata()` controleren:
  - `uploadDate`: verplicht, volledige ISO 8601-datum/tijd met tijdzone (`Z` of offset), geldige kalenderdatum en kloktijd; datum-only en tijd zonder tijdzone worden afgewezen;
  - `name`, `thumbnailUrl` (HTTPS) en `embedUrl` (YouTube-nocookie/YouTube `/embed/<id>` die exact bij de bevestigde YouTube-ID past);
  - `uploadDate`-status `VALID`, `MISSING` of `INVALID`.
- **Geen onvolledig schema:** `buildInstructionVideoJsonLd()` en `renderInstructionVideoJsonLd()` geven `null` terug bij ontbrekende of ongeldige metadata. `appendInstructionVideoJsonLd()` voegt dan niets toe. De zichtbare trigger en modal blijven werken.
- **Centrale registry** `src/video/VideoCommerceRegistry.js` levert per video `upload_date`, `upload_date_status`, `video_object_valid`, `video_object_errors` en `publication_metadata`.
- **Nieuwe video's toevoegen** via het beveiligde dashboard: `server.js` haalt na de oEmbed-controle automatisch de publicatiemetadata op via `src/video/YouTubePublicationMetadata.js`. Bij geldige metadata wordt `publicationMetadata` opgeslagen; bij ontbreken volgt een waarschuwing en wordt geen VideoObject gepubliceerd. De registry en het dashboard valideren ook handmatig opgegeven `upload_date` (datum-only en ongeldige datums geven een validatiefout).
- **Dashboard** `src/components/VideoCommerceDashboardTemplate.js`: toont per kaart de publicatiestatus en `VideoObject`-geschiktheid, toont waarschuwingen voor ontbrekende/ongeldige metadata en geeft de waarschuwing door na het toevoegen van een video.
- **Monitor** `src/video/VideoOfferMonitor.js`: nieuwe waarschuwingstypen `VIDEO_PUBLICATION_DATE_MISSING`, `VIDEO_PUBLICATION_DATE_INVALID` en `VIDEO_OBJECT_METADATA_INVALID`.
- **Geen wijziging** aan affiliate-aanbiedingen, Two-Gate, analytics, consent, CSP of bestaande video-plaatsingen.

## 4. Inventaris van pagina's met instructievideo's

De centrale validator en standaard `VideoObject`-generator worden op alle onderstaande pagina's gebruikt. De vaste en contextpagina's zijn lokaal alle 20 gecontroleerd; de modelpagina's lopen via dezelfde centrale generator.

| Paginafamilie | NL | DE | Video's |
|---|---|---|---|
| Homepage | `/` | `/de/seriennummer/` | serial |
| Machinepaspoort / Machinegarage | `/stihl-paspoort/` | `/de/maschinenpass/`, `/de/meine-maschinen/` | serial, chain, start-causes, cold-warm (4 per pagina) |
| MS 391 / MS 311 modelpagina's | `/kettingzagen/ms-391/`, `/kettingzagen/ms-311/` | `/de/kettingzagen/ms-391/`, `/de/kettingzagen/ms-311/` | serial, chain, cold-warm (3 per pagina) |
| Overige kettingzaagmodelpagina's | `/kettingzagen/:slug/` (139 modellen; 110 benzine, 29 accu/elektrisch) | `/de/kettingzagen/:slug/` (idem) | chain; benzine ook cold-warm (2), accu/elektrisch alleen chain (1) |
| Modelonderdelenpagina's | `/kettingzagen/:slug/onderdelen/` (kettingzaagmodellen met onderdelenpagina) | `/de/kettingzagen/:slug/ersatzteile/` (idem) | chain; benzine ook start-causes (2), accu/elektrisch alleen chain (1) |
| Serienummergids | `/gidsen/serienummer-locaties/` | — | serial |
| Startdiagnosegids | `/gidsen/stihl-kettingzaag-start-niet/` | `/de/ratgeber/stihl-motorsaege-springt-nicht-an/` | start-causes, cold-warm (2 per pagina) |
| Onderdelenzoeker met zaagkettingcontext | `/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen` | idem met DE-context | chain |
| Onderdelenzoeker met bougiecontext | `/onderdelen/?q=bougie` | idem met DE-context | start-causes |
| Geen video (negatief) | `/onderdelen/`, `/bosmaaiers/fs-38/` | overige niet-kettingzaagpagina's | 0 |

De video's `cleaning-maintenance-care-clean-kit` (`CO6mNhjLfIM`) en `mowing-line-trimcut-31-2` (`pFIZ9W1XIb4`) staan wel in de centrale registry en het dashboard, maar zijn niet op publieke pagina's geplaatst; daarom genereren zij momenteel geen publiek `VideoObject`. Hun metadata is wel gecorrigeerd en gevalideerd, zodat een toekomstige plaatsing direct een geldig schema krijgt.

## 5. Validatie

- Gerichte regressietests: `tests/instruction_video_integration.test.js`, `tests/start_diagnosis_integration.test.js` en `tests/video_commerce_engine.test.js`: **34/34 groen**. Nieuwe tests dekken ontbrekende tijdzone, datum-only, ongeldige kalenderdatums, ongeldige offsets, ontbrekende `uploadDate`, ontbrekende `name`/`thumbnailUrl`, ongeldige `embedUrl`, geblokkeerde VideoObject-generatie, NL/DE-hergebruik, YouTube-feedparser/fetcher, dashboardwaarschuwingen en registry-validatie.
- `tests/cleaning_maintenance_products.test.js`: **8/8 groen**.
- `npm run test:gate`: groen.
- `node --check` op alle gewijzigde bestanden en `git diff --check`: groen.
- Lokale gegenereerde JSON-LD-audit via `scripts/video_structured_data_production_verify.mjs`: **20/20 routes groen** (`output/video-structured-data/local_validation.json`). Dit omvat pagina's met 1, 2, 3 en 4 `VideoObject`s, NL/DE-pagina's en negatieve pagina's; elk schema heeft een volledige `uploadDate`, `name`, `thumbnailUrl`, geldige `embedUrl` en geen `duration`.
- Google Rich Results Test op representatieve NL- en DE-productiepagina's: op 2026-12-28 geprobeerd via de browser voor `/kettingzagen/ms-391/` en `/de/kettingzagen/ms-391/`, in zowel URL-modus als code-modus met de live HTML. De tool gaf in deze omgeving in beide modi `Something went wrong — Log in and try again` en leverde dus geen officiële Rich Results-uitslag. Als alternatief zijn de live HTML van vier representatieve pagina's (`/kettingzagen/ms-391/`, `/de/kettingzagen/ms-391/`, `/stihl-paspoort/`, `/de/maschinenpass/`) gevalideerd met de Schema Markup Validator (`validator.schema.org`): 14 `VideoObject`s (3 + 3 + 4 + 4), 0 fouten, volledige geldige `uploadDate`s (`output/video-structured-data/schema_org_validation.json`).
- Google Search Console: in deze sessie is geen GSC-toegang/token beschikbaar. De GSC-status is daarom niet uitgelezen en er is geen herstelvalidatie bij Google gestart. Na toegang kan de validatie voor de NL- en DE-URL's worden aangevraagd.

## 6. Release en live productievalidatie

Branch `freebuff/video-structured-data-fix` vanaf `main` `5f60b6f6`. Tijdens de CI-run kwam Wave 10W op `main`; `main` is zonder conflicten in de releasebranch gemerged (`7f08711f`, daarna `1a46dc6a`). PR #569 (head `1a46dc6a8547d21711c91163c4f253c6ccf4b0ba`, CI-run `52376774738`) was **10/10 groen** en is squash-gemerged als `325c02f7fdb402fcc79128f028683ecabd5e2f9a`.

- Render-productie: `/api/version` meldt commit `325c02f7fdb402fcc79128f028683ecabd5e2f9a`, environment `production`, database connected/persistent, schema 4; `deployed_at` `2026-12-28T20:24:49.673Z` (eerste waarneming 20:24:32Z).
- Live JSON-LD-audit `node scripts/video_structured_data_production_verify.mjs --base=https://www.stihldecoder.nl`: **20/20 routes groen** (`output/video-structured-data/production_validation.json`).
- Live productiecontrole startdiagnose `node scripts/start_diagnosis_production_verify.mjs`: **75/75 groen**.
- Beveiligd dashboard `/api/admin/video-commerce/data`: alle zes video's hebben status `VALID` en `video_object_valid: true` met de geverifieerde tijden uit paragraaf 2.
- Schema Markup Validator op vier live pagina's: 14 `VideoObject`s, 0 fouten (`output/video-structured-data/schema_org_validation.json`).
- Commerciële baseline na deploy ongewijzigd: 24.083 ACTIVE-aanbiedingen (Amazon 8.286, eBay 15.797), 8.513 unieke koopbare onderdelen (NL 7.753, DE 5.256). Deze release raakt geen affiliate-aanbiedingen, analytics of consent.
- Google Rich Results Test: geblokkeerd door `Log in and try again` (zie paragraaf 5); geen officiële uitslag. GSC: geen toegang, geen herstelvalidatie gestart.

## 7. Bestanden

- `src/components/InstructionVideo.js`
- `src/video/YouTubePublicationMetadata.js` (nieuw)
- `src/video/VideoCommerceRegistry.js`
- `src/video/VideoOfferMonitor.js`
- `src/components/VideoCommerceDashboardTemplate.js`
- `server.js`
- `tests/instruction_video_integration.test.js`
- `tests/start_diagnosis_integration.test.js`
- `tests/video_commerce_engine.test.js`
- `scripts/start_diagnosis_production_verify.mjs`
- `scripts/video_structured_data_production_verify.mjs` (nieuw)
- `output/video-structured-data/local_validation.json`
- `output/video-structured-data/production_validation.json`
- `output/video-structured-data/schema_org_validation.json`
- `docs/AGENT_COORDINATION.md`
