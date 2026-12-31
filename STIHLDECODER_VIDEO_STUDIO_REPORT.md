# STIHLDecoder Video Studio — technisch rapport

**Versie:** 1.1 (afronding als Windows-applicatie)
**Datum:** 31 december 2026
**Code:** `video-studio/` (alleen nieuwe bestanden; bestaande STIHLDecoder-modules zijn niet gewijzigd) en `docs/AGENT_COORDINATION.md` (registratie)
**Handleiding:** `video-studio/HANDLEIDING.md`
**Installatie (Windows):** `video-studio/Install-VideoStudio.ps1` + `video-studio/start-video-studio.bat` / `.sh`

---

## 1. Samenvatting

STIHLDecoder Video Studio is een lokale browserapplicatie die geautoriseerd instructiemateriaal omzet naar een compleet STIHLDecoder-publicatiepakket: Nederlandse en Duitse 16:9-video's, verticale Shorts, thumbnails, ondertitels (SRT/VTT en ingebrand), voice-over, YouTube-titels/beschrijvingen/hoofdstukken, geverifieerde productkoppelingen en een registratielading voor het bestaande Video Commerce Dashboard.

De applicatie draait als lokale Node-server (standaard `http://127.0.0.1:4317`), gebruikt FFmpeg voor alle videobewerking, OCR (tesseract.js), Whisper voor transcriptie, een technische woordenlijst (ruim 3.500 termen uit de bestaande catalogi, met 144 kerntermen en 22 vaste zinsfrases) en hergebruikt de bestaande Video Commerce Engine read-only.

Deze afronding richtte zich op praktijktests van de bestaande functionaliteit en het geschikt maken van de installatie voor Windows. Daarbij zijn elf concrete problemen gevonden en verholpen (zie §5) en is de volledige **Automatisch omzetten**-workflow tweemaal opnieuw end-to-end gedraaid.

**Eerlijke opmerking over het bronmateriaal:** de opdracht vroeg om de eerder aangeleverde TrimCut 31-2-video of een ander geautoriseerd instructiebestand. Die echte video is niet als bestand aanwezig; downloaden van YouTube (`pFIZ9W1XIb4`) werd door YouTube geblokkeerd met `Sign in to confirm you're not a bot`. Die controle is **niet omzeild** (geen cookies, geen alternatieve downloaders). Daarom is de praktijktest uitgevoerd met **zelfgemaakt, geautoriseerd proefmateriaal** over hetzelfde onderwerp: een eigen 36,6 seconden durende 1280×720-video met Nederlandse inspraak (Piper) over het vervangen van de maaidraad van een TrimCut 31-2, met vijf stappen, een veiligheidswaarschuwing en OEM-nummer `0000 930 2340`. Dit is **geen echte klantvideo**. De echte TrimCut-metadata (`pFIZ9W1XIb4`) is wel via het importpad getest (zie §4.1).

---

## 2. Architectuur en bestanden

| Onderdeel | Bestand(en) | Functie |
| --- | --- | --- |
| Lokaal server | `video-studio/server.mjs` | HTTP-server met alleen Node built-ins; API-routes, uploads, bestandsservering, statische UI, automatisch openen van de browser via `VIDEO_STUDIO_OPEN_BROWSER=1` |
| UI | `video-studio/public/index.html`, `app.js`, `styles.css` | 7-staps interface, wachtrij, voortgang/ETA, instellingen (incl. TTS-provider/velden), huisstijl- en geheimenbeheer (vanilla JS, geen buildstap) |
| Datamap/paden | `lib/paths.mjs`, `lib/util.mjs` | Standaard `%LOCALAPPDATA%\STIHLDecoder\VideoStudio`, overschrijfbaar met `VIDEO_STUDIO_DATA_DIR` |
| Instellingen en geheimen | `lib/settings.mjs` | Instellingen (incl. `piperBinary`, `piperVoices`, `sapiVoices`), API-sleutels in `<datamap>/secrets.env` (0600), kosteninschatting |
| Huisstijl | `lib/brand.mjs`, `brand/stihldecoder-brand.json` | Eén profiel: kleuren, typografie, logo, intro/outro, infobalk, teksten NL/DE/EN |
| Woordenlijst | `lib/terminology.mjs`, `brand/terminology.json` | 144 kerntermen, 22 zinsfrases, glossary-versie `2026-12-31d`; plus read-only termen uit bestaande catalogi |
| Media | `lib/media.mjs` | FFmpeg/FFprobe-detectie (in PATH, datamap/tools of `video-studio/bin`), encoderselectie (NVENC/QSV/AMF/VideoToolbox → libx264), probe, audio, stiltedetectie, scènedetectie, frames |
| Import | `lib/import.mjs` | YouTube-metadata (oEmbed + bestaande publicatiedatumvalidatie), upload, lokaal pad, directe URL, optionele yt-dlp alleen met rechtenbevestiging; zonder bronbestand status `SOURCE_FILE_REQUIRED` met behoud van metadata |
| Analyse | `lib/analysis.mjs` | OCR (tesseract.js, eng/nld/deu, regelgroepering per proximity), Whisper CLI (auto-detectie binary/model, domeinprompt) of OpenAI-compatibele transcriptie, stappen zonder "Stap N:"-prefix, OEM-validatie via bestaande catalogus, gereedschap, waarschuwingen (corrupte OCR-waarschuwing wordt niet gebruikt als er een schone gesproken waarschuwing is), onzekerheden, focus_x |
| Vertaling | `lib/translate.mjs` | Tokenbescherming (OEM-nummers, maten, modellen), woordenlijst/zinsgeheugen/OpenAI/LibreTranslate, hoofletter-normalisatie, caches, onzekerheidsmarkering; bij TTS-voice-over worden ondertitels afgeleid van de vertaalde stappen en waarschuwingen (gelijk aan de gesproken tekst) |
| Tijdlijn | `lib/timeline.mjs` | Stiltes verwijderen (max. 40%), intro/outro, tijdmapping bron → uitvoer |
| Ondertiteling/branding | `lib/subtitles.mjs` | SRT, VTT, ASS-huisstijl (intro, stappenbalk, infobalk, ondertitels, vertaalde waarschuwingskaart), leesbaarheidscheck |
| Voice-over | `lib/voice.mjs` | Origineel behouden, geen, lokale TTS (`piper`, `windows-sapi`) of extern OpenAI-compatibel, handmatig bestand; TTS per stap/waarschuwing uitgelijnd op de tijdlijn; muziek alleen met rechtenbevestiging; sync/volume; lokale providers kosten $0 |
| Render | `lib/render.mjs` | Herbruikbare basisvideo per formaat, eindrender per taal (libass), trailer, A/V-sync-, voice-sync- en leesbaarheidscontrole, hervatten/dedupe via input-hash; afdekken van brontekst zonder botsing met stappenbalk/ondertitel/waarschuwingskaart |
| Thumbnails | `lib/thumbnails.mjs` | 1280×720 en 1080×1920 in huisstijl, framekandidaten, afdekken van broninstructietekst |
| Commerce-brug | `lib/commerce.mjs` | Read-only gebruik van bestaande engine; titels, beschrijvingen NL/DE/EN/gecombineerd, hoofdstukken, Duitse hashtags, zoekwoorden, vastgezette reacties, geverifieerde links, VideoObject alleen met geverifieerde publicatiedatum, publicatieregistratie |
| Publicatiepakket | `lib/package.mjs` | Projectmap met video's, thumbnails, ondertitels, teksten, affiliatelinks, instellingen, rechten, registratielading en VideoObject (of uitleg waarom niet) |
| Wachtrij/autopilot | `lib/queue.mjs`, `lib/autopilot.mjs`, `lib/projects.mjs` | Persistente wachtrij, hervatten, ETA, automatische pipeline import → analyse → producten → vertaling → thumbnails → render → pakket |
| Hulp-tool | `video-studio/scripts/prepare-assets.mjs` | Toolstatus en OCR-taalbestanden voorbereiden (gebruikt door installer) |
| Tests | `video-studio/tests/studio.test.mjs` | 13 gerichte unit-tests |
| Installatie/handleiding | `Install-VideoStudio.ps1`, `start-video-studio.bat`, `start-video-studio.sh`, `HANDLEIDING.md` | Windows-installatie met snelkoppelingen en logobestand, startscripts, gebruikershandleiding |

### Windows-installatie (wat de installer doet)

`video-studio/Install-VideoStudio.ps1` is herbouwd voor een direct startbare installatie:

1. Controleert Node.js 20+ en draait `npm ci` in de repository.
2. Installeert FFmpeg/FFprobe: eerst via `winget` (`Gyan.FFmpeg`) als dat beschikbaar is, anders via de officiële gyan.dev-zip; controleert daarna de encoders (NVENC/QSV/AMF) en legt de keuze in de instellingen vast.
3. Warmt OCR-taalbestanden (`eng`, `nld`, `deu`) op via `prepare-assets.mjs --skip-ocr`.
4. Downloadt Whisper b5907 Windows-x64 (`whisper-cli.exe`) en het model `ggml-small.bin`.
5. Downloadt Piper voor Windows en drie stemmen: `nl_NL-pim-medium`, `de_DE-thorsten-medium`, `en_US-lessac-medium`.
6. Detecteert de ingebouwde Windows-stemmen (SAPI) als alternatieve lokale TTS-provider.
7. Schrijft `settings.json` met de gevonden paden (FFmpeg, Whisper, Piper, stemmen).
8. Maakt een snelkoppeling op het bureaublad en in het startmenu met het STIHLDecoder-logo (`favicon.ico`), die `start-video-studio.bat` start.
9. Het startscript start de server en opent automatisch de lokale browserinterface (`VIDEO_STUDIO_OPEN_BROWSER=1`).

### Taalondersteuning

- **Transcriptie:** lokaal Whisper (`whisper-cli` + `ggml-small.bin`) of extern OpenAI-compatibel.
- **Vertaling:** lokaal woordenlijst/zinsgeheugen (gratis), of extern OpenAI-compatibel/LibreTranslate/handmatig.
- **Stemmen:** lokaal via Piper (NL/DE/EN neurale stemmen), Windows SAPI (beschikbare NL/DE/EN-stemmen op de pc), of extern OpenAI-compatibel.
- **Talen output:** Nederlands, Duits, Engels en originele taal; ondertitels en beschrijvingen per taal.

---

## 3. Huisstijl en automatische bewerking

- **Huisstijl:** oranje `#FF6600`, donker `#121824`, antraciet `#0B0F17`, Roboto Condensed Bold (SIL OFL 1.1), bestaand STIHLDecoder-logo (`favicon-512x512.png`), intro 3 s, outro 4 s, stappenbalk linksboven, infobalk onderaan met disclaimer, ondertitelingsbalk en waarschuwingskaart.
- **Tekstvervanging:** OCR-blokken worden afgedekt met een donker vlak en oranje lijn. Stapteksten ("Stap N: …") worden alleen afgedekt; de stap staat eenmalig in de bovenbalk en ondertitels, zodat geen dubbele instructieteksten ontstaan. Niet-stapteksten krijgen een vertaalde vervangende tekst, maar nooit in de bovenste stappenbalkzone of onderste ondertitel/footerzone om overlap te voorkomen.
- **Veiligheidswaarschuwingen:** worden nooit verwijderd. De brontekst wordt afgedekt en vervangen door een vertaalde oranje waarschuwingskaart in de huisstijl (zowel landscape als portrait), zodat de veiligheidsinstructie ook in de Duitse versie in het Duits staat. Onder de waarschuwingskaart wordt geen ondertitel getekend.
- **Titels en vroege tekst:** tekst die vanaf de eerste frame zichtbaar is (zoals een titel) wordt vanaf het begin van de content afgedekt, zodat die niet kort onvertaald in beeld blijft.
- **Attributie/watermerken:** blokken gemarkeerd als `protected` worden nooit afgedekt of verwijderd.
- **Stiltes:** op basis van `silencedetect`, maximaal 40% van de video wordt geknipt.
- **Controles:** A/V-sync (drift in ms), voice-over-sync (maximale afwijking per stap) en leesbaarheid worden per eindrender vastgelegd.

---

## 4. Praktijktestresultaten

### 4.1 Echte TrimCut 31-2-video (YouTube)

- URL: `https://www.youtube.com/watch?v=pFIZ9W1XIb4`.
- Openbare metadata via oEmbed: titel "STIHLDecoder TrimCut 31-2 draad vervangen", auteur "Stihldecoder", kanaalcontrole `channel_matches_configured: true`.
- Download geopend met yt-dlp (geen cookies, geen omzeiling): geblokkeerd met `Sign in to confirm you're not a bot`. Daarom is **geen bronbestand** verkregen.
- Studio-importtest (`POST /api/projects`, `source_type: youtube`): status `SOURCE_FILE_REQUIRED`, vereiste actie "Lever het bronbestand (MP4 of ander gangbaar formaat) van deze video. Alle metadata blijft behouden." Alle metadata (titel, auteur, URL, thumbnail, kanaalcontrole) is opgeslagen.
- Publicatiedatum: niet opgehaald (`VIDEO_NOT_IN_CHANNEL_FEED`) omdat de video niet in de recente RSS-feed van het kanaal staat en er geen `YOUTUBE_API_KEY` is. Dit wordt eerlijk als `MISSING` vastgelegd; er wordt geen datum verzonnen.
- **Automatisch omzetten** op dit project zonder bronbestand faalt netjes met de melding "Lever het bronbestand (MP4 of ander gangbaar formaat) van deze video. Alle metadata blijft behouden." De metadata blijft daarna op het project staan.

### 4.2 Proefmateriaal (eigen werk, geen klantvideo)

- Bestand: `pilot_trimcut_31_2_nl.mp4`, 36,61 s, 1280×720, eigen werk, Nederlandse inspraak via Piper (`nl_NL-pim-medium`).
- Inhoud: titel "TrimCut 31-2 maaidraad vervangen", vijf stappen ("Stap N: …"), waarschuwing "Waarschuwing: draag beschermende handschoenen en een veiligheidsbril", OEM-nummer `0000 930 2340`.
- Rechten in het project: eigen werk; tekstvervanging toegestaan.

### 4.3 Volledige **Automatisch omzetten** (vers project, lege projectmap)

Uitgevoerd via de UI-route `POST /api/projects` + `POST /api/projects/<id>/auto` met instellingen: talen NL+DE, formaten 16:9 + 9:16, voice-over `tts` (Piper), stiltes verwijderen, tekstvervanging en ondertitels branden. De taak liep van import tot en met het publicatiepakket:

| Onderdeel | Gemeten resultaat |
| --- | --- |
| Transcriptie | Whisper lokaal (`ggml-small.bin`), 6 segmenten; veiligheidsfrase correct herkend |
| OCR | 25 frames; titel, stappen en waarschuwing gesplitst; corrupte OCR-waarschuwing (confidence 23%) onderdrukt ten gunste van de schone gesproken waarschuwing |
| Stappen | 5 stappen zonder "Stap N:"-prefix; NL helder |
| Waarschuwingen | 1 waarschuwing (uit transcript); geen dubbele of corrupte waarschuwingskaart |
| Vertaling DE | Stappen: "Motor abstellen und abkühlen lassen.", "Deckel des Mähkopfs TrimCut 31-2 öffnen", "Alten Mähfaden aus der Spule entfernen", "Neuen Mähfaden 0000 930 2340 einsetzen", "Deckel schließen und Mähfaden prüfen"; 0 onzekere vertalingen in NL en DE |
| Ondertitels | NL en DE afgeleid van de vertaalde stappen/waarschuwing, gelijk aan de voice-over; SRT/VTT per taal in het pakket |
| Voice-over NL | Piper `nl_NL-pim-medium`, 6 segmenten (waarschuwing + 5 stappen), 26,28 s, max. stapdrift 0,13 s, kosten $0 |
| Voice-over DE | Piper `de_DE-thorsten-medium`, 6 segmenten, 25,33 s, max. stapdrift 0 s, kosten $0 |
| Renders | 4 stuks: NL/DE × 16:9 (1920×1080) en 9:16 (1080×1920), 33,33 s, libx264 + AAC 48 kHz, A/V-drift 3 ms, leesbaarheid OK; voice-sync NL 0,13 s / DE 0 s |
| Thumbnails | 4 varianten (horizontaal/verticaal × NL/DE), plus generieke kopieën; NL kop "Motor afzetten en laten afkoelen", DE "Motor abstellen und abkühlen lassen." |
| Publicatiepakket | 44 bestanden: 4 video's, 6 thumbnails, NL/DE-ondertitels, NL/DE/EN-titels, -beschrijvingen, -hoofdstukken, -hashtags, -zoekwoorden, -vastgezette reacties, gecombineerde beschrijving, affiliatelinks, projectinstellingen, bron/rechten, registratielading, README |
| Productkoppeling | OEM `00009302340` geverifieerd in bestaande catalogus ("Ronde maaidraad 2.4mm x 83m"), bevestigde compatibiliteit met 23 modellen; duurzame NL/DE-links met UTM; 0 actieve aanbiedingen in de bestaande engine → status `NEEDS_EVIDENCE`, **geen kooplinks** in de beschrijving (beleid ongewijzigd) |
| VideoObject | Nog niet gegenereerd (`videoobject.NOT_AVAILABLE.txt`) omdat de video niet is gepubliceerd |

Visuele controle op frames (16:9 en 9:16, NL en DE, waarschuwing en meerdere stappen): Duitse waarschuwingskaart "Warnung: Trage Schutzhandschuhe und eine Schutzbrille" zonder ondertitel-overlap, geen Nederlandse titel meer in de Duitse versie, geen dubbele staptekst, stappenbalk en ondertitels leesbaar.

### 4.4 Bugs die tijdens de praktijktests zijn gevonden en verholpen

1. OCR voegde titel en staptekst samen tot één blok → OCR-regels worden nu alleen gegroepeerd bij verticale nabijheid (`groupOcrLinesByProximity`).
2. "Stap N:"-prefix lekte in staptekst en TTS → prefix wordt verwijderd; de stappenbalk voegt het nummer zelf toe.
3. Woordenlijstvertaling onvolledig / kleine letters na vertaling → zinsgeheugen uitgebreid en eerste letter wordt gekapitaliseerd.
4. Voice-over-modus crashte met `Filter concat:out:a0 has an unconnected output` → audiopad in de filtergraph hersteld.
5. Ondertitel overlapte de bronwaarschuwing (landscape) en stond dubbel over de waarschuwingskaart (portrait) → ondertitels worden onderdrukt tijdens waarschuwingen.
6. Vervangingstitel botste met de stappenbalk (tekst afgekapt) → geen vervangende tekst meer in de bovenste/onderste zones; alleen afdekken.
7. Corrupte OCR-waarschuwing (`Waarschuwing:idraag|beschermendehandschoenen…`, confidence 23%) werd als waarschuwing en onzekerheid gebruikt → genegeerd wanneer een schone gesproken waarschuwing bestaat; bijbehorende OCR-onzekerheid verwijderd.
8. DE-ondertitels in TTS-modus bevatten nog ruwe transcriptiefouten → ondertitels worden bij TTS afgeleid van de vertaalde stappen en waarschuwingen.
9. De voice-over van de eerste taal werd bij de tweede taal uit het projectbestand overschreven → voice-over-records worden nu per taal samengevoegd (NL en DE beide aanwezig).
10. Korte Nederlandse titel flitste in de Duitse video → tekst die vanaf frame 1 zichtbaar is, wordt vanaf de start van de content afgedekt; waarschuwingen worden vanaf 0,85 s eerder afgedekt.
11. Duitse beschrijving eindigde met Nederlandse hashtags (`#Bosmaaier #Maaidraad`) en de YouTube-import bij projectaanmaak haalde geen metadata op → hashtags worden voor DE vertaald en het aanmaak-endpoint haalt YouTube-metadata nu direct op.

### 4.5 Integratie met het beveiligde Video Commerce Dashboard

Lokaal getest tegen een **tijdelijke kopie** van de bestaande dashboarddatabase (`DATABASE_PATH` in `/tmp`) en een aparte opslagmap voor videocommerce (`VIDEO_COMMERCE_STORAGE_DIR` in `/tmp`), met de bestaande `server.js` op poort 4399 en een test-beheerderssleutel. De productiedatabase, productiewebsite en echte registers zijn niet gewijzigd.

- Zonder beheerderssleutel geeft `/api/admin/video-commerce/videos` HTTP 401; met sleutel HTTP 200 (7 bestaande video's).
- Studio met `DASHBOARD_ADMIN_KEY` (test) en `dashboardBaseUrl` naar de lokale testserver:
  - `publish` zonder bevestiging → afgewezen.
  - `publish` bevestigd zonder datum → `ok: false`, code `UPLOAD_DATE_MISSING`.
  - `publish` bevestigd met de daadwerkelijk gepubliceerde video `pFIZ9W1XIb4` en de geverifieerde publicatiedatum `2026-12-23T23:32:02Z` → `payload_validation.valid: true`, POST naar het bestaande endpoint `/api/admin/video-commerce/videos` gaf HTTP 201, resultaat `REGISTERED`; de dashboardlijst bevat de nieuwe vermelding.
  - Pas daarna is het VideoObject geldig (`uploadDate`, `embedUrl`, `contentUrl`, `inLanguage`) en bevat het opnieuw geëxporteerde pakket `videoobject.json` en de bijgewerkte `registration_payload.json`.
- **Geen YouTube-publicatie uitgevoerd:** er bestaat geen uploadfunctie en er is geen YouTube-API-sleutel gebruikt. De testregistratie gebruikte het proefproject met het echte video-ID in de tijdelijke testdatabase; dit is een technische integratietest, geen productieregistratie.

---

## 5. Tests en controles

| Controle | Resultaat |
| --- | --- |
| `node --test video-studio/tests/studio.test.mjs` | 13 van 13 geslaagd |
| `npm run test:gate` (bestaande affiliate-gate) | 7 van 7 geslaagd; 3.781 records gescand, 0 overtredingen, 0 ongeverifieerde actieve lekken |
| `node --check` op gewijzigde modules | Geslaagd |
| `git diff --check` | Geen fouten |
| Praktijktest **Automatisch omzetten** (2× na fixes) | Geslaagd: 4 renders READY, 4 thumbnails, 44-bestandspakket, NL/DE-voice-over, NL/DE-ondertitels |
| YouTube-metadata-import echte video | Geslaagd: metadata behouden, status `SOURCE_FILE_REQUIRED`, duidelijke foutmelding |
| Dashboardintegratie (lokale testkopie) | Geslaagd: 201 REGISTERED, VideoObject alleen na geverifieerde datum |

---

## 6. Wat niet (of niet volledig) is geverifieerd

Dit is belangrijk voor de oplevering:

1. **Windows-uitvoering:** alle tests vonden plaats in een Linux-sandbox (Node v24.22.1, FFmpeg 7.0.2 static). De PowerShell-installer, `start-video-studio.bat`, de bureaubladsnelkoppeling met `.ico`, Windows-paden, de Windows-Piper-build en de Windows-SAPI-stemmen zijn **niet op een echte Windows-pc uitgevoerd**. De scripts en documentatie zijn daarop voorbereid, maar de eerste Windows-installatie en -start moeten daar worden gecontroleerd.
2. **Hardwareversnelling:** de sandbox-FFmpeg heeft geen NVENC/QSV/AMF. De encoderselectie en encoder-argumenten zijn aanwezig, maar hardware-encoding is niet op echte hardware getest; de H.264-renders gebruikten libx264.
3. **Echte TrimCut 31-2-video:** niet als bestand aanwezig; download werd geblokkeerd (niet omzeild). De praktijktest gebruikte zelfgemaakt proefmateriaal met eigen Nederlandse inspraak. Gedrag op echte opnamen (camera-audio, handbewegingen, eigen geluid, complexe achtergronden, echte watermerken) is nog niet in de praktijk getest.
4. **Productieregistratie in het dashboard:** niet uitgevoerd; geen `DASHBOARD_ADMIN_KEY` en geen daadwerkelijk in de studio geproduceerde en op YouTube gepubliceerde video. De integratie is lokaal tegen een tijdelijke dashboardkopie getest. Voor productie: publiceer handmatig op YouTube en registreer daarna het echte project met de echte publicatiedatum en -tijd.
5. **YouTube-publicatiedatum via Data API:** geen `YOUTUBE_API_KEY`; voor `pFIZ9W1XIb4` kwam de datum niet uit de RSS-feed. De datumvalidatie zelf is getest met de eerder geverifieerde datum `2026-12-23T23:32:02Z`.
6. **Externe AI/TTS-providers:** OpenAI-compatibele transcriptie/vertaling/TTS en LibreTranslate zijn geïmplementeerd maar niet live aangeroepen (geen sleutels). Alleen lokale providers zijn getest (Whisper lokaal, glossary, Piper).
7. **Windows-SAPI-stemmen:** op Linux niet beschikbaar; de detectie en configuratie zijn aanwezig, maar niet met echte Windows-stemmen getest.
8. **UI in de browser:** de UI is in een eerdere sessie in de cloudbrowser gecontroleerd; de nieuwe TTS-velden en knoppen zijn daarna niet opnieuw visueel in de browser bekeken.
9. **Productnamen in beschrijvingen:** namen komen uit de bestaande registry; de Duitse beschrijving toont voor dit product de Engelse registrynaam ("2.4mm x 83m Round Mowing Line for AutoCut TrimCut SuperCut"). Dat is bestaand gedrag van de engine en niet aangepast.

---

## 7. Bekende beperkingen en aandachtspunten

- De verticale uitsnede gebruikt één horizontale focuspositie voor de hele video; bij camerabewegingen kan handmatige correctie van `focusX` nodig zijn.
- De kwaliteit van automatische tekstverwijdering hangt af van OCR-nauwkeurigheid en van de vraag of tekst eenduidig te scheiden is van beeld.
- De hoofdstukindeling volgt de YouTube-regels (start bij 00:00, elk hoofdstuk minimaal 10 s); stappen korter dan 10 s worden niet als apart hoofdstuk opgenomen.
- De bestaande beschrijvingsgenerator toont maximaal twee kooplinks per product per markt; alleen ACTIVE, markt-eligible aanbiedingen krijgen een kooplink. Voor `00009302340` waren in deze omgeving geen actieve aanbiedingen, dus alleen duurzame STIHLDecoder-links.
- Piper-stemkwaliteit en spreeksnelheid zijn afhankelijk van de gekozen stem; de TTS plaatst segmenten per stap en versnelt alleen als een segment niet in zijn tijdslot past.
- De echte redactionele eindkwaliteit van een klantvideo is nog niet beoordeeld.

---

## 8. Conclusie en vervolgstappen

De applicatie is functioneel bruikbaar: de volledige **Automatisch omzetten**-workflow werkt end-to-end op geautoriseerd proefmateriaal, met NL/DE-video's, Shorts, thumbnails, ondertitels, lokale NL/DE-voice-over, titels/beschrijvingen, geverifieerde productkoppelingen en een publicatiepakket. De YouTube-import behoudt metadata en vraagt om het bronbestand wanneer downloaden niet is toegestaan of geblokkeerd. De publicatieregistratie naar het bestaande dashboard werkt lokaal tegen een testkopie en maakt VideoObject alleen na een geverifieerde publicatiedatum.

Vervolgstappen voor de opdrachtgever:

1. Voer `video-studio\Install-VideoStudio.ps1` uit op de Windows-pc en start de studio via de snelkoppeling; controleer daar de Windows-SAPI-stemmen, Piper en (indien aanwezig) NVENC/QSV/AMF.
2. Importeer de echte, geautoriseerde TrimCut 31-2-video als lokaal bestand en voer **Automatisch omzetten** uit; controleer stappen, vertaling, waarschuwing en voice-over in stap 4 en 5.
3. Configureer voor productie `DASHBOARD_ADMIN_KEY` (via **Instellingen → API-sleutels** of omgevingsvariabele) en eventueel `YOUTUBE_API_KEY`.
4. Publiceer de gegenereerde video handmatig op YouTube, vul de YouTube-URL en het geverifieerde publicatiemoment in en registreer de video in het bestaande Video Commerce Dashboard.

---

*Dit rapport is opgesteld op basis van de daadwerkelijk uitgevoerde stappen in de sandbox. Waar iets niet is getest, staat dat expliciet vermeld in sectie 6.*
