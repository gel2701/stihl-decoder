# STIHLDecoder Video Studio — gebruikershandleiding

Lokale browserapplicatie op je eigen computer waarmee je geautoriseerd instructiemateriaal omzet naar een complete STIHLDecoder-instructievideo: analyse, huisstijl, vertaling, ondertiteling, voice-over (optioneel), thumbnails, YouTube-beschrijvingen, geverifieerde productlinks en een publicatiepakket.

Zware videobewerking gebeurt lokaal met FFmpeg. De productiewebserver van STIHLDecoder.nl wordt niet gebruikt of gewijzigd.

---

## 1. Installatie (Windows)

1. Installeer **Node.js 20 of hoger** van https://nodejs.org (LTS).
2. Open PowerShell in de repositorymap en voer uit:
   ```powershell
   powershell -ExecutionPolicy Bypass -File video-studio\Install-VideoStudio.ps1
   ```
   Het script doet het volgende:
   - controleert Node.js en draait `npm ci` (valt terug op `npm ci --ignore-scripts` als native modules zoals `better-sqlite3` niet kunnen bouwen; Video Studio gebruikt die niet);
   - installeert **FFmpeg/FFprobe** (via `winget install Gyan.FFmpeg`, of anders via de officiële gyan.dev-zip) en controleert welke hardware-encoders (NVENC/QSV/AMF) beschikbaar zijn;
   - warmt de **OCR-taalbestanden** (`eng`, `nld`, `deu`) op;
   - downloadt **Whisper** b5907 voor Windows (`whisper-cli.exe`) en het model `ggml-small.bin`;
   - installeert **Piper** (`piper-tts 1.9.3` in een lokale Python-venv als Python beschikbaar is, anders de losse Windows-build) en drie lokale stemmen: Nederlands (`nl_NL-pim-medium`), Duits (`de_DE-thorsten-medium`) en Engels (`en_US-lessac-medium`); de losse C++-build 1.2.0 faalt op de NL/DE-stemmen;
   - detecteert de ingebouwde **Windows-stemmen (SAPI)** als extra lokale TTS-optie;
   - schrijft de gevonden paden naar `settings.json`;
   - maakt een snelkoppeling op het **bureaublad** en in het **startmenu** met het STIHLDecoder-logo (`favicon.ico`).
3. Start de applicatie met de snelkoppeling **STIHLDecoder Video Studio** of met `video-studio\start-video-studio.bat`.
4. De lokale browserinterface **http://127.0.0.1:4317** opent automatisch (het startscript zet `VIDEO_STUDIO_OPEN_BROWSER=1`).

Handmatig starten kan ook:

```powershell
cd <repository>
node video-studio\server.mjs
```

Hardwareversnelling wordt automatisch gebruikt als de FFmpeg-installatie die ondersteunt (NVENC, QSV of AMF); anders gebruikt de studio libx264. Je ziet de gekozen encoder per render in de wachtrij en in het pakket. Instellingen voor FFmpeg/FFprobe kunnen in de applicatie onder **⚙ Instellingen** of via de omgevingsvariabelen `FFMPEG_PATH` en `FFPROBE_PATH` worden gezet.

### Datamap

Alle projecten, bronbestanden, caches, renders en pakketten staan standaard buiten GitHub in:

```
%LOCALAPPDATA%\STIHLDecoder\VideoStudio
```

Onder Linux/macOS (of voor een test) kan dit worden overschreven met `VIDEO_STUDIO_DATA_DIR`. De map bevat:

| Submap | Inhoud |
| --- | --- |
| `projects/<id>/originals/` | Ongewijzigde bronbestanden (worden nooit verwijderd) |
| `projects/<id>/render/` | Basisvideo's, eindrenders, ASS/SRT/VTT, trailers |
| `projects/<id>/thumbnails/` | Horizontale en verticale thumbnails |
| `projects/<id>/package/` | Publicatiepakket |
| `cache/` | OCR-taalbestanden en vertaalcache |
| `tools/` | Door de installer gedownloade hulpprogramma's (o.a. Whisper, Piper) indien van toepassing |
| `secrets.env` | API-sleutels (alleen lokaal, nooit naar de browser of Git) |

---

## 2. Werkwijze in 7 stappen

Bovenin staan de stappen; links staan projecten en de wachtrij. De knop **⚡ Automatisch omzetten** voert de volledige workflow uit met de voorkeuren van het project.

### Stap 1 — Importeren

- **YouTube-link of Shorts**: titel, auteur, thumbnail en (indien publiek bevestigd) publicatiedatum worden opgehaald. Downloaden gebeurt alleen als je rechten bevestigt en yt-dlp is ingeschakeld; anders krijg je de melding **bronbestand vereist** en blijven alle metadata behouden.
- **Lokaal videobestand**: kies een bestand (MP4, MOV, MKV, WEBM, M4V, AVI, MTS, MPEG) of geef een lokaal pad op.
- **Directe mediabestanden-URL**.

Bevestig bij **Rechten** dat je het materiaal mag gebruiken en bewerken. Geef aan of bestaande instructieteksten in beeld vervangen mogen worden door STIHLDecoder-opmaak. Veiligheidswaarschuwingen en verplichte attributie worden nooit verwijderd.

### Stap 2 — Talen

Kies minimaal één van: **Nederlands, Duits, Engels, Originele taal**. Ondertitels worden per taal als SRT en VTT gemaakt en optioneel ingebrand.

Voice-over:

- **Originele stem behouden** (indien aanwezig en toegestaan).
- **Geen voice-over** (standaard; alleen instructieteksten en ondertitels).
- **Lokale neurale voice-over (Piper)**: standaard worden de meegeleverde stemmen voor Nederlands, Duits en Engels gebruikt; de gesproken tekst wordt per stap en per veiligheidswaarschuwing op de juiste tijdlijnpositie geplaatst. Geen externe kosten.
- **Windows-stemmen (SAPI)**: gebruik de ingebouwde Nederlandse, Duitse of Engelse stemmen die op de pc beschikbaar zijn. Geen externe kosten.
- **Externe TTS-provider** (OpenAI-compatibel, instelbaar met stem, snelheid en volume; kosten worden vooraf getoond).
- **Manueel ingesproken bestand** importeren per taal.

Bij een TTS-voice-over worden de ondertitels automatisch afgeleid van dezelfde vertaalde stappen en waarschuwingen als de Voice-over, zodat beeld en stem gelijk zijn.

**Lokale AI-vertaling (standaard, `local-ai`)**: de studio vertaalt met lokale OPUS-MT-modellen (Helsinki-NLP, licentie Apache-2.0 OR CC-BY-4.0, commercieel toegestaan) voor EN, NL en DE. De technische woordenlijst is alleen terminologische ondersteuning en kan geen catalogusteksten of productlijsten in de vertaling zetten. Installeer de modellen met `node video-studio/scripts/prepare-translation-models.mjs --pairs en-nl,en-de,nl-en,de-en` (of via de Windows-installer); modellen staan in de datamap en nooit in Git. Elke vertaling wordt gecontroleerd op achtergebleven brontaal, verloren getallen/artikelnummers en verzonnen modelnummers. Externe AI-vertaling (`openai`) blijft optioneel en vraagt altijd om kostenbevestiging.

Achtergrondmuziek kan alleen met bevestigde rechten worden toegevoegd. Gebruik geen muziek uit externe video's en geen stemklonen.

### Stap 3 — Stijl en formaat

- Formaten: **YouTube horizontaal 16:9**, **YouTube Shorts 9:16**, **Instagram Reels 9:16**, **Facebook-video 16:9**.
- Optioneel een korte **trailer**.
- **Huisstijl**: één centraal profiel (`video-studio/brand/stihldecoder-brand.json`) met kleuren (`#FF6600` oranje, `#121824` donker, `#0B0F17` antraciet, `#F9FAFB` wit), Roboto Condensed, logo (`favicon-512x512.png`), intro (3 s), outro (4 s), infobalk, stapnummering en teksten voor NL/DE/EN. Pas het profiel aan via **Instellingen → Huisstijl** of bewerk het JSON-bestand.
- **Automatische videobewerking**:
  - bestaande instructieteksten in beeld worden gedetecteerd (OCR) en afgedekt met een huisstijlvlak (met marge en één OCR-interval vroeger); niet-stap-teksten krijgen een vertaalde vervangende tekst;
  - dubbele stapbeschrijvingen worden voorkomen (de brontekst "Stap N: …" wordt alleen afgedekt; de nieuwe stappentekst staat in de bovenbalk en bij ingebrande ondertitels ook als ondertitel met dezelfde gesproken tekst);
  - onnodige stiltes worden verwijderd, maar nooit meer dan 40% van de video; de technische inhoud blijft intact;
  - verticale uitsnedes volgen het relevante machineonderdeel (`focus_x`), automatisch bepaald of handmatig bij te stellen;
  - veiligheidswaarschuwingen worden nooit verwijderd: de bronwaarschuwing wordt afgedekt en vervangen door een vertaalde oranje waarschuwingskaart in de huisstijl (ook in landscape); attributie en watermerken blijven staan.

### Stap 4 — Analyse

Klik **Analyseer video**. De studio analyseert:

- gesproken tekst (lokaal Whisper CLI of een configureerbare OpenAI-compatibele transcriptieservice; standaard lokaal);
- instructieteksten in beeld via OCR (tesseract.js, talen eng/nld/deu);
- onderwerpen, stappen, machinemodellen, onderdelen, OEM-nummers, gereedschappen en veiligheidswaarschuwingen.

Onzekere punten (bijvoorbeeld ontbrekende transcriptie, onzekere vertalingen) staan duidelijk in de analyse. **Analyse**
en transcriptie/vertalingen worden gecachet op basis van de bronbestand-hash, zodat niets dubbel wordt verwerkt.

### Stap 5 — Voorbeeld en correcties

- **Onzekere vertalingen**: fragmenten die de publicatiepoort blokkeren staan bovenaan met brontekst en conceptvertaling. Bewerk de tekst en klik **Goedkeuren en alleen dit fragment bijwerken**. Alleen dat fragment in die taal wordt opnieuw verwerkt; andere talen, Shorts buiten het fragment en bestaande renders worden hergebruikt. De melding noemt welke render(s) opnieuw moeten.
- **Vertalingen en stappendeksten**: pas losse stappen aan en klik **Gewijzigde fragmenten opslaan**. Alleen gewijzigde fragmenten worden opgeslagen; de bijbehorende taal en overlappende Shorts worden gericht ongeldig gemaakt, de rest blijft staan.
- **Natuurlijke titels en GSC**: de Studio stelt per taal een natuurlijke, commerciële titel voor op basis van de werkelijke video-inhoud (model, onderdelen, handelingen) en gebruikt relevante zoekwoorden uit de bestaande GSC-export (`data/gsc/`) wanneer die aansluiten op de inhoud. Eigen handmatige titels blijven behouden.
- Pas thumbnailteksten en frametijd aan en genereer thumbnails opnieuw.
- De verticale thumbnail gebruikt dezelfde focuspositie als de verticale video.
- **Beschrijvingen en productlinks vernieuwen** maakt de commerciële kit opnieuw.
- Producten koppelen: automatisch gevonden, in de catalogus geverifieerde OEM-nummers worden voorgesteld; voeg alleen onderdelen toe die echt in de video voorkomen.

### Stap 6 — Renderen

Kies talen en formaten en klik **Renderen**. De voortgang, huidige stap en geschatte resterende tijd staan in de wachtrij. Een basisvideo per formaat wordt herbruikt zolang de invoer niet is gewijzigd; eindrenders worden overgeslagen als ze al bestaan (tenzij je **opnieuw renderen** aanvinkt). Na afloop controleert de studio:

- audio-videosynchronisatie (drift in ms);
- leesbaarheid van stapteksten (fontgrootte, contrast, tekstlengte);
- **geïntegreerde luidheid en piek** van de eindmix (doel −16 LUFS, true peak ≤ −1,5 dBFS; de eindmix gebruikt EBU R128-luidheidsnormalisatie). De gemeten waarden staan op de renderkaarten en in de previews.

**Voice-over**: de tekst wordt voor TTS opgeschoond (vulwoorden en dubbele zinnen weg, nette zinsbouw en pauzes) voor een natuurlijker en beter verstaanbaar resultaat.

**Videotype en automatische Shorts**: een verticale video van maximaal 180 seconden is een Short en gaat door de gewone workflow. Een **verticale video langer dan 180 seconden** wordt automatisch opgesplitst in meerdere zelfstandige Shorts van maximaal 180 seconden (inclusief intro en outro). De studio kiest inhoudelijk waardevolle fragmenten op stappengrenzen (technische handelingen, onderdelen, model- en OEM-nummers, metingen, veiligheidswaarschuwingen) en maakt per Short per taal een titel, beschrijving, hashtags, voice-over en verticale thumbnail. Een liggende video houdt de gewone volledige render.

**Kanaalprofielen**: elke taal gebruikt het eigen publicatieprofiel: NL = STIHLDecoder.nl (Nederlandse site, markt NL, NL-voice-over) en DE = STIHLDecoder.nl/de/ (Duitse site, markt DE, DE-voice-over). Huisstijl, websiteverwijzingen, infobalk, thumbnailtekst en de marktgerichte affiliatelinks (alleen bestaande ACTIVE-aanbiedingen uit de Video Commerce Engine) volgen dat profiel.

**Verwerkingstijd**: de studio bewaart per fase de werkelijke verwerkingstijd (proces, transcriptie, OCR, vertaling, render, pakket) in het project; hergebruikte caches staan er met 0 s en `reused` bij.

**Afspeelbare voorbeelden**: onderaan stap 6 en stap 7 staat per video en per Short een voorbeeldkaart met afspeelbare video, thumbnail, natuurlijke titel, beschrijving, hashtags en knoppen **Kopieer titel**, **Kopieer beschrijving** en **Kopieer hashtags**. De kaart toont ook de kanaal-/taalvariant en de gemeten luidheid.

### Stap 7 — Exporteren en publiceren

- **Exporteer publicatiepakket** maakt een projectmap met video's, thumbnails, ondertitels, titels, beschrijvingen (NL/DE/EN/gecombineerd), hoofdstukken, hashtags, zoekwoorden, vastgezette reacties, affiliatelinks, projectinstellingen, bron- en rechteninformatie, registratielading en een README. Bij Shorts bevat het pakket `shorts/short_<n>/` met videobestanden, ondertitels, thumbnail en `nl_youtube.json`/`de_youtube.json` (titel, beschrijving, hashtags) plus `shorts_manifest.json`. Onder `channels/` staan de kanaalprofielen en per markt de affiliatelinks (`channels/nl/...`, `channels/de/...`).
- **Publicatiestatus**: `publication_readiness.json` (en het veld `publication_ready` in het pakket) toont of de uitvoer publicatieklaar is. De status staat op **niet publicatieklaar** zolang de vertaling onbetrouwbaar of onvolledig is (bijvoorbeeld achtergebleven brontaal, verloren getal of verzonnen modelnummer), een Short om vertaalcontrole vraagt, de rechten als testmateriaal of niet bevestigd staan, of er nog geen render is.
- **Previews en kanaalteksten**: het pakket bevat `previews.json` met per video/Short de afspeelbare video, thumbnail, titel, beschrijving, hashtags en audiogegevens, plus `seo/gsc_keywords.json` met de gebruikte GSC-bron en relevante queries. De NL- en DE-kanaalprofielen blijven volledig gescheiden (eigen site, markt, stem, titelachtervoegsel en thumbnailteksten).
- **Publiceren op YouTube** doe je zelf. Vul daarna in de studio de **YouTube-URL en het geverifieerde publicatiemoment** in en registreer de video in het bestaande Video Commerce Dashboard.
- **VideoObject**-gegevens worden alleen aangemaakt met een geverifieerde YouTube-publicatiedatum en -tijd. Zonder publicatie staat in het pakket `videoobject.NOT_AVAILABLE.txt`.
- Automatische YouTube-publicatie is bewust niet ingebouwd; publiceren gebeurt altijd handmatig met jouw goedkeuring.

---

## 3. Wachtrij en meerdere video's

De wachtrij verwerkt opdrachten achter elkaar. Je kunt meerdere projecten aanmaken en per project **Automatisch omzetten** starten. Een onderbroken taak wordt bij herstart van de server opnieuw opgepakt; al gemaakte tussenbestanden (basisvideo, transcriptie, vertaling, OCR-cache) worden hergebruikt.

---

## 4. Instellingen, sleutels en kosten

Onder **⚙ Instellingen** stel je in:

- FFmpeg/FFprobe-pad, encoder (hardwareversnelling waar beschikbaar, anders libx264), output-fps, kwaliteit (CRF), audiobitrate;
- transcriptieprovider (lokaal Whisper CLI of OpenAI-compatibel), model, whisper-binary/-model;
- vertaalprovider (`local-ai` = lokale OPUS-MT AI-vertaling, `glossary` = alleen woordenlijst, `openai` = externe AI met kostenbevestiging, `libretranslate` of `manual`) en TTS-provider;
- encoder-preset voor libx264 (`fast` standaard sinds de snelle CPU-instelling, instelbaar tot `medium`/`slow`);
- externe kosten: **Toon geschatte kosten** en **kostenbevestiging vereisen** voor externe AI-diensten.

API-sleutels worden alleen lokaal opgeslagen in `<datamap>/secrets.env` (bestandsrechten 0600) en nooit naar de browser verstuurd of in Git opgenomen. Voer sleutels in via **Instellingen → API-sleutels**, niet in bestanden in de repository.

Externe diensten zijn optioneel. Zonder sleutels werkt de studio volledig lokaal:
- vertaling via lokale OPUS-MT AI-modellen (EN/NL/DE; Apache-2.0 OR CC-BY-4.0) met de technische woordenlijst (3.570 termen) alleen als terminologische ondersteuning; zonder modellen valt de vertaling terug op de woordenlijst en blokkeert de publicatiestatus;
- transcriptie via het lokale Whisper-model dat de installer plaatst (`whisper-cli.exe` + `ggml-small.bin`), of een eigen pad;
- voice-over via Piper (meegeleverde NL/DE/EN-stemmen; de stemmen zijn per taal instelbaar via **Instellingen → TTS** onder `piperVoices`), de ingebouwde Windows-stemmen (SAPI) of een handmatig ingesproken bestand;
- OCR via tesseract.js.

---

## 5. Rechten en veiligheid

- Gebruik alleen bronmateriaal waarvoor je de gebruiks- en bewerkingsrechten bezit.
- De studio omzeilt geen downloadbeperkingen of toegangsbeveiliging.
- Verwijder nooit watermerken of verplichte attributie; de studio doet dat ook niet.
- Veiligheidswaarschuwingen worden nooit verwijderd: de brontekst wordt vervangen door een vertaalde waarschuwingskaart in de huisstijl.
- De technische inhoud van de video verandert niet door de automatische bewerking.
- Controleer altijd de gegenereerde vertalingen, beschrijvingen en productkoppelingen voordat je publiceert.

---

## 6. Probleemoplossing

| Probleem | Oplossing |
| --- | --- |
| "FFmpeg niet gevonden" | Installeer FFmpeg/FFprobe en zet ze in `PATH`, of stel het pad in via Instellingen of `FFMPEG_PATH` / `FFPROBE_PATH`. |
| "Transcriptie: LOCAL_MODEL_UNAVAILABLE" | Stel `whisperBinary` en `whisperModel` in (of laat `Install-VideoStudio.ps1` opnieuw draaien) of kies een externe transcriptieprovider. De rest van de workflow werkt zonder transcriptie. |
| Voice-over (Piper) werkt niet | Controleer onder **Instellingen** het pad naar `piper` en de stemmen (`piperBinary`, `piperVoices`) of kies `windows-sapi` als de Windows-stemmen beschikbaar zijn. Bij NL/DE-fouten als `"aɪ" is not a single codepoint` is de oude C++-build actief; laat `Install-VideoStudio.ps1` opnieuw draaien zodat `piper-tts` in `tools/piper-venv` wordt gebruikt. |
| Geen geschikte Windows-stem gevonden | Stel bij Windows **Instellingen → Tijd en taal → Spraak** een NL/DE/EN-stem in, of gebruik Piper. |
| "Bronbestand vereist" bij een YouTube-link | Lever het videobestand aan (upload of lokaal pad). De opgehaalde metadata blijft behouden. |
| "Kostenbevestiging vereist" | Vink in de taak of instellingen kostenbevestiging aan, of gebruik de lokale provider (glossary/lokale Whisper). |
| Render onderbroken | Start de taak opnieuw; bestaande basis- en eindbestanden worden hergebruikt. |
| Verkeerde verticale uitsnede | Stel `focusX` (0 = links, 1 = rechts) bij in stap 3 of 5 en render opnieuw. |
| Poort 4317 bezet | Start met `VIDEO_STUDIO_PORT=4318 node video-studio\server.mjs`. |
| Geen opnames op de server | Controleer of de browser op dezelfde computer draait; de server luistert standaard alleen op `127.0.0.1`. |

---

## 7. Ontwikkelaarsnotities

- Server: `video-studio/server.mjs` (alleen Node built-ins, geen extra webframework).
- Modules: `video-studio/lib/*.mjs` (import, media, analysis, translate, timeline, subtitles, voice, render, thumbnails, commerce, package, queue, autopilot, projects, titles, gsc, translation-edits).
- UI: `video-studio/public/` (vanilla JS/CSS, geen buildstap).
- Hulpscript voor installatie/toolcontrole: `node video-studio/scripts/prepare-assets.mjs` (toont FFmpeg/Whisper/Piper-status en warmt OCR-taalbestanden op).
- Tests: `node --test video-studio/tests/*.test.mjs` (47 tests: studio, analysis, translation en quality).
- De bestaande STIHLDecoder-modules (`src/video/*`, `src/search/*`, `src/affiliate/*`, data-catalogi) worden alleen read-only geïmporteerd. Er is geen tweede affiliate-engine en de productiewebsite wordt niet gewijzigd.
- Zie `STIHLDECODER_VIDEO_STUDIO_REPORT.md` in de repositoryroot voor architectuur, testresultaten en beperkingen.
