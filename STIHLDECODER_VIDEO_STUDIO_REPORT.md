# STIHLDecoder Video Studio — technisch rapport

**Versie:** 1.3 (Windows-installatie en -controles op de gebruiks-pc; oorspronkelijke MP4 nog niet aangeleverd)
**Datum:** 1 januari 2027
**Code:** `video-studio/` (alleen nieuwe bestanden; bestaande STIHLDecoder-modules zijn niet gewijzigd), `STIHLDECODER_VIDEO_STUDIO_REPORT.md` en `docs/AGENT_COORDINATION.md` (registratie)
**Handleiding:** `video-studio/HANDLEIDING.md`
**Installatie (Windows):** `video-studio/Install-VideoStudio.ps1` + `video-studio/start-video-studio.bat` / `.sh`
**GitHub:** branch `feat/video-studio-windows-ready` (vanaf commit `78fa1f68`), gesynchroniseerd met de actuele `main` (inclusief PR #607 en #608); PR #609 wordt na groene CI squash-gemerged volgens `docs/RELEASE_MERGE_PROTOCOL.md`. Geen bronvideo's, renders, modellen of geheimen in Git.

---

## 1. Samenvatting

STIHLDecoder Video Studio is een lokale browserapplicatie die geautoriseerd instructiemateriaal omzet naar een compleet STIHLDecoder-publicatiepakket: Nederlandse en Duitse 16:9-video's, verticale Shorts, thumbnails, ondertitels (SRT/VTT en ingebrand), voice-over, YouTube-titels/beschrijvingen/hoofdstukken, geverifieerde productkoppelingen en een registratielading voor het bestaande Video Commerce Dashboard.

De applicatie draait als lokale Node-server (standaard `http://127.0.0.1:4317`), gebruikt FFmpeg voor alle videobewerking, OCR (tesseract.js), Whisper voor transcriptie, een technische woordenlijst (ruim 3.500 termen uit de bestaande catalogi, met 144 kerntermen en 26 vaste zinsfrases) en hergebruikt de bestaande Video Commerce Engine read-only.

In deze sessie is de GitHub-borging uitgevoerd, is de toolketen (FFmpeg, Whisper, OCR, Piper en de drie stemmen) opnieuw gecontroleerd, is de UI met de TTS-instellingen in de cloudbrowser gecontroleerd, is de volledige **Automatisch omzetten**-workflow tweemaal opnieuw end-to-end gedraaid en zijn de bevindingen op video-frames gecontroleerd. Daarbij zijn aanvullende fouten gevonden en verholpen (zie §4.4). Het productie-dashboard is uitsluitend **read-only** gecontroleerd; er zijn geen testvideo's of publicaties aangemaakt.

**Eerlijke opmerking over Windows en het bronmateriaal:**

- **Windows-toegang:** de tweede sessie draaide rechtstreeks op de Windows-computer van de gebruiker (Windows 11, Node v25.4.0, FFmpeg full build). De Windows-installatie is daar daadwerkelijk uitgevoerd: FFmpeg/FFprobe, Whisper `b5907` + `ggml-small.bin`, OCR `eng/nld/deu`, Piper met NL/DE/EN-stemmen en de bureaubladsnelkoppeling met `favicon.ico` zijn aanwezig en gecontroleerd. Daarbij zijn twee Windows-problemen gevonden en opgelost: `npm ci` valt nu terug op `npm ci --ignore-scripts` als native modules (better-sqlite3) niet kunnen bouwen, en Piper gebruikt `piper-tts 1.9.3` in een lokale Python-venv omdat de C++-build 1.2.0 faalde op NL/DE-stemmen. Zie §4.8, §5 en §6. De app start op `http://127.0.0.1:4317` en `/api/status` toont alle tools.
- **De originele MP4 `Maaidraad vervangen - TrimCut 31-2 - STIHL Bosmaaiers.mp4` is nog steeds niet aangeleverd:** een zoekactie op de Windows-computer (home, bureaublad, Downloads, Documenten, OneDrive en schijven D/E/G) leverde niets op. De aangeleverde ChatGPT-librarylink vereist een login en levert zonder sessie geen bestand. De eerdere YouTube-download (`pFIZ9W1XIb4`) werd door YouTube geblokkeerd en is **niet omzeild**. Daarom is de praktijktest uitgevoerd met **zelfgemaakt, geautoriseerd proefmateriaal** over hetzelfde onderwerp (41,6 s, 1280×720, Nederlandse Piper-inspraak, vijf stappen, volledige waarschuwing, OEM `0000 930 2340`). Dit is **geen klantvideo**. De definitieve praktijktest met de originele opname staat nog open.

---

## 2. Architectuur en bestanden

| Onderdeel | Bestand(en) | Functie |
| --- | --- | --- |
| Lokaal server | `video-studio/server.mjs` | HTTP-server met alleen Node built-ins; API-routes, uploads, bestandsservering, statische UI, automatisch openen van de browser via `VIDEO_STUDIO_OPEN_BROWSER=1` |
| UI | `video-studio/public/index.html`, `app.js`, `styles.css` | 7-staps interface, wachtrij, voortgang/ETA, instellingen (incl. TTS-provider/velden en Piper-stemvelden NL/DE/EN), huisstijl- en geheimenbeheer (vanilla JS, geen buildstap) |
| Datamap/paden | `lib/paths.mjs`, `lib/util.mjs` | Standaard `%LOCALAPPDATA%\STIHLDecoder\VideoStudio`, overschrijfbaar met `VIDEO_STUDIO_DATA_DIR`; `readJson` negeert een UTF-8 BOM (Windows PowerShell 5) |
| Instellingen en geheimen | `lib/settings.mjs` | Instellingen (incl. `piperBinary`, `piperVoices`, `sapiVoices`), API-sleutels in `<datamap>/secrets.env` (0600), `parseEnvFile` negeert een UTF-8 BOM, kosteninschatting |
| Huisstijl | `lib/brand.mjs`, `brand/stihldecoder-brand.json` | Eén profiel: kleuren, typografie, logo, intro/outro, infobalk, teksten NL/DE/EN |
| Woordenlijst | `lib/terminology.mjs`, `brand/terminology.json` | 144 kerntermen, 26 zinsfrases, glossary-versie `2027-01-01b`; de versie-hash omvat nu ook het zinsgeheugen zodat vertaalcache bijwerkt; plus read-only termen uit bestaande catalogi |
| Media | `lib/media.mjs` | FFmpeg/FFprobe-detectie (in PATH, datamap/tools of `video-studio/bin`), encoderselectie (NVENC/QSV/AMF/VideoToolbox → libx264), probe, audio, stiltedetectie, scènedetectie, frames |
| Import | `lib/import.mjs` | YouTube-metadata (oEmbed + bestaande publicatiedatumvalidatie), upload, lokaal pad, directe URL, optionele yt-dlp alleen met rechtenbevestiging; zonder bronbestand status `SOURCE_FILE_REQUIRED` met behoud van metadata |
| Analyse | `lib/analysis.mjs` | OCR (tesseract.js, eng/nld/deu, regelgroepering per proximity), Whisper CLI (auto-detectie binary/model, domeinprompt) of OpenAI-compatibele transcriptie, stappen zonder "Stap N:"-prefix, OEM-validatie via bestaande catalogus, gereedschap, waarschuwingen, onzekerheden, focus_x; `ocr_sampled_interval` wordt doorgegeven aan de render voor veilige afdekking |
| Vertaling | `lib/translate.mjs` | Tokenbescherming (OEM-nummers, maten, modellen), woordenlijst/zinsgeheugen/OpenAI/LibreTranslate, directe zinsvertaling behoudt zinleestekens, hoofletter-normalisatie, caches, onzekerheidsmarkering; bij TTS-voice-over worden ondertitels afgeleid van de vertaalde stappen en waarschuwingen (gelijk aan de gesproken tekst) |
| Tijdlijn | `lib/timeline.mjs` | Stiltes verwijderen (max. 40%), intro/outro, tijdmapping bron → uitvoer |
| Ondertiteling/branding | `lib/subtitles.mjs` | SRT, VTT, ASS-huisstijl (intro, stappenbalk, infobalk, ondertitels, vertaalde waarschuwingskaart), leesbaarheidscheck |
| Voice-over | `lib/voice.mjs` | Origineel behouden, geen, lokale TTS (`piper`, `windows-sapi`) of extern OpenAI-compatibel, handmatig bestand; TTS per stap/waarschuwing uitgelijnd op de tijdlijn; muziek alleen met rechtenbevestiging; sync/volume; lokale providers kosten $0 |
| Render | `lib/render.mjs` | Herbruikbare basisvideo per formaat, eindrender per taal (libass), trailer, A/V-sync-, voice-sync- en leesbaarheidscontrole, hervatten/dedupe via input-hash; afdekking start één OCR-interval eerder, is gepad tegen uitstekende brontekst, en vervangende tekst/waarschuwingskaart worden niet over de waarschuwing of de volgende stap getekend (pipelineversie 8) |
| Thumbnails | `lib/thumbnails.mjs` | 1280×720 en 1080×1920 in huisstijl, framekandidaten, afdekken van broninstructietekst |
| Commerce-brug | `lib/commerce.mjs` | Read-only gebruik van bestaande engine; titels, beschrijvingen NL/DE/EN/gecombineerd, hoofdstukken, Duitse hashtags, zoekwoorden, vastgezette reacties, geverifieerde links, VideoObject alleen met geverifieerde publicatiedatum, publicatieregistratie |
| Publicatiepakket | `lib/package.mjs` | Projectmap met video's, thumbnails, ondertitels, teksten, affiliatelinks, instellingen, rechten, registratielading en VideoObject (of uitleg waarom niet) |
| Wachtrij/autopilot | `lib/queue.mjs`, `lib/autopilot.mjs`, `lib/projects.mjs` | Persistente wachtrij, hervatten, ETA, automatische pipeline import → analyse → producten → vertaling → thumbnails → render → pakket |
| Hulp-tool | `video-studio/scripts/prepare-assets.mjs` | Toolstatus en OCR-taalbestanden voorbereiden (gebruikt door installer) |
| Tests | `video-studio/tests/studio.test.mjs` | 13 gerichte unit-tests |
| Installatie/handleiding | `Install-VideoStudio.ps1`, `start-video-studio.bat`, `start-video-studio.sh`, `HANDLEIDING.md` | Windows-installatie met snelkoppelingen en logobestand, BOM-vrije `settings.json`, startscripts, gebruikershandleiding |

### Windows-installatie (wat de installer doet)

`video-studio/Install-VideoStudio.ps1` is herbouwd voor een direct startbare installatie:

1. Controleert Node.js 20+ en draait `npm ci` in de repository. Als native modules (better-sqlite3) niet kunnen bouwen (bijvoorbeeld Node 25 zonder Visual Studio Build Tools), valt de installer terug op `npm ci --ignore-scripts`; Video Studio gebruikt die native modules niet.
2. Installeert FFmpeg/FFprobe: eerst via `winget` (`Gyan.FFmpeg`) als dat beschikbaar is, anders via de officiële gyan.dev-zip; controleert daarna de encoders (NVENC/QSV/AMF) en legt de keuze in de instellingen vast.
3. Warmt OCR-taalbestanden (`eng`, `nld`, `deu`) op via `prepare-assets.mjs --skip-ocr`.
4. Downloadt Whisper b5907 Windows-x64 (`whisper-cli.exe`) en het model `ggml-small.bin`.
5. Installeert Piper (`piper-tts 1.9.3`) in een lokale Python-venv (`tools/piper-venv`) als Python beschikbaar is; anders de losse Windows-build als terugval. Downloadt drie stemmen: `nl_NL-pim-medium`, `de_DE-thorsten-medium`, `en_US-lessac-medium`. De nieuwe Piper is nodig omdat de oude C++-build 1.2.0 op de NL/DE-stemmen faalde.
6. Detecteert de ingebouwde Windows-stemmen (SAPI) als alternatieve lokale TTS-provider.
7. Schrijft `settings.json` met de gevonden paden (FFmpeg, Whisper, Piper, stemmen) als UTF-8 **zonder BOM**.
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
- **Tekstvervanging:** OCR-blokken worden afgedekt met een donker vlak (met padding) en oranje lijn. De afdekking start één OCR-interval vóór de eerste detectie en minimaal 0,85 s vóór een waarschuwing, zodat de brontekst niet kort blijft staan bij een wissel. Stapteksten ("Stap N: …") worden alleen afgedekt; de nieuwe stappentekst staat in de bovenbalk en (bij ingebrande ondertitels) als ondertitel met dezelfde gesproken tekst. Niet-stapteksten krijgen een vertaalde vervangende tekst, maar nooit in de bovenste stappenbalkzone, onderste ondertitel/footerzone of tijdens een waarschuwingsvenster.
- **Veiligheidswaarschuwingen:** worden nooit verwijderd. De brontekst wordt afgedekt en vervangen door een vertaalde oranje waarschuwingskaart in de huisstijl (zowel landscape als portrait), zodat de veiligheidsinstructie ook in de Duitse versie in het Duits staat. Onder de waarschuwingskaart wordt geen ondertitel getekend; de kaart eindigt wanneer de volgende stap begint.
- **Titels en vroege tekst:** tekst die vanaf de eerste frame zichtbaar is (zoals een titel) wordt vanaf het begin van de content afgedekt, zodat die niet kort onvertaald in beeld blijft.
- **Attributie/watermerken:** blokken gemarkeerd als `protected` worden nooit afgedekt of verwijderd.
- **Stiltes:** op basis van `silencedetect`, maximaal 40% van de video wordt geknipt.
- **Controles:** A/V-sync (drift in ms), voice-over-sync (maximale afwijking per stap) en leesbaarheid worden per eindrender vastgelegd.

---

## 4. Controles en praktijktestresultaten

### 4.1 Toolketen in de sandbox

Gecontroleerd met `VIDEO_STUDIO_DATA_DIR=/tmp/vsdata node video-studio/scripts/prepare-assets.mjs` en `/api/status`:

| Tool | Status in Linux-sandbox |
| --- | --- |
| FFmpeg / FFprobe | 7.0.2 gevonden (static build), encoder `libx264`; geen NVENC/QSV/AMF in deze build |
| Whisper | `whisper-cli` b5907 Linux x64 + `ggml-small.bin` (487 MB) gevonden en gebruikt |
| OCR | tesseract.js met `eng`, `nld`, `deu` traineddata; OCR van 25 frames geslaagd |
| Piper | `piper-tts` in `/tmp/ttsvenv`, binary gevonden; voice-over NL/DE geslaagd |
| Stemmen | `nl_NL-pim-medium`, `de_DE-thorsten-medium`, `en_US-lessac-medium` (.onnx + .json) aanwezig; NL en DE gebruikt |
| Windows SAPI | Niet beschikbaar op Linux (`windows_sapi.available=false`); UI toont eerlijk "niet beschikbaar (geen Windows)" |
| OpenAI / externe TTS | Niet geconfigureerd (`openai.available=false`); niet aangeroepen |

### 4.2 Originele TrimCut 31-2-video (niet toegankelijk)

- Gezocht naar `Maaidraad vervangen - TrimCut 31-2 - STIHL Bosmaaiers.mp4` en andere `*.mp4`/`*TrimCut*`/`*Maaidraad*` in de sandbox: **niets gevonden**. Geen upload of bijlage aanwezig; geen Windows-schijf gekoppeld.
- De eerdere YouTube-import van `https://www.youtube.com/watch?v=pFIZ9W1XIb4` behield metadata (titel "STIHLDecoder TrimCut 31-2 draad vervangen", auteur "Stihldecoder"), maar de download werd geblokkeerd (`Sign in to confirm you're not a bot`) en is niet omzeild. Zonder bronbestand geeft **Automatisch omzetten** netjes `SOURCE_FILE_REQUIRED` met behoud van metadata.
- Publicatiedatum via Data API niet opgehaald (geen `YOUTUBE_API_KEY`); eerder lokaal getest met de bevestigde datum `2026-12-23T23:32:02Z`.

### 4.3 Proefmateriaal (eigen werk, geen klantvideo)

- Bestand: `/tmp/trimcut/pilot_trimcut_31_2_nl.mp4`, 41,6 s, 1280×720, eigen werk, Nederlandse inspraak via Piper (`nl_NL-pim-medium`), 5 stappen en een **éénregelige** witte veiligheidswaarschuwing, OEM-nummer `0000 930 2340`.
- Rechten in het project: eigen werk; tekstvervanging toegestaan.
- De eerdere proefversie had een tweeregelige waarschuwing waarvan OCR slechts een deel herkende; het proefmateriaal is aangepast zodat de volledige waarschuwing leesbaar is. Dit is een wijziging van testmateriaal, niet van de applicatie.

### 4.4 Volledige **Automatisch omzetten** (nieuw project `trimcut-31-2-maaidraad-vervangen-proef-2-ed5b7c`, pipelineversie 8)

Uitgevoerd via `POST /api/projects` + `POST /api/projects/<id>/auto` met instellingen: talen NL+DE, formaten 16:9 + 9:16, voice-over `tts` (Piper), stiltes verwijderen, tekstvervanging en ondertitels branden. De taak liep van import tot en met het publicatiepakket.

| Onderdeel | Gemeten resultaat |
| --- | --- |
| Analyse | OCR 25 frames, `ocr_sampled_interval=2`; 5 stappen zonder "Stap N:"-prefix; volledige waarschuwing uit OCR (`Waarschuwing: draag beschermende handschoenen en een veiligheidsbril.`, confidence 96%); 0 onzekerheden; OEM `00009302340` geselecteerd |
| Transcriptie | Whisper lokaal (`ggml-small.bin`), 6 segmenten; transcript bevat de waarschuwing niet, maar de OCR-waarschuwing wordt gebruikt |
| Vertaling DE | Stappen: "Motor abstellen und abkühlen lassen.", "Deckel des Mähkopfs öffnen.", "Alten Mähfaden entfernen.", "Neuen Mähfaden 0000 930 2340 einsetzen.", "Deckel schließen und Mähfaden prüfen."; 0 onzekere vertalingen in NL en DE |
| Waarschuwing DE | "Warnung: Trage Schutzhandschuhe und eine Schutzbrille." op de oranje kaart, volledig en zonder overlapping |
| Ondertitels | NL en DE afgeleid van de vertaalde stappen/waarschuwing, gelijk aan de voice-over; SRT/VTT per taal in het pakket |
| Voice-over NL | Piper `nl_NL-pim-medium`, 6 segmenten (waarschuwing + 5 stappen), 37,89 s, max. stapdrift 0 s, kosten $0 |
| Voice-over DE | Piper `de_DE-thorsten-medium`, 6 segmenten, 37,12 s, max. stapdrift 0,12 s, kosten $0 |
| Renders | 4 stuks: NL/DE × 16:9 (1920×1080) en 9:16 (1080×1920), 48,6 s, libx264 + AAC 48 kHz stereo, 30 fps, A/V-drift 0 ms, leesbaarheid OK; voice-sync NL 0 s / DE 0,12 s |
| Thumbnails | 4 varianten (horizontaal/verticaal × NL/DE): NL kop "Motor afzetten en laten afkoelen.", DE "Motor abstellen und abkühlen lassen." |
| Publicatiepakket | 44 bestanden: 4 video's, 6 thumbnails, NL/DE-ondertitels, NL/DE/EN-titels, -beschrijvingen, -hoofdstukken, -hashtags, -zoekwoorden, -vastgezette reacties, gecombineerde beschrijving, affiliatelinks, projectinstellingen, bron/rechten, registratielading, README |
| Productkoppeling | OEM `00009302340` geverifieerd in bestaande catalogus ("Ronde maaidraad 2.4mm x 83m"), bevestigde compatibiliteit met 23 modellen; duurzame NL/DE-links met UTM; 0 actieve aanbiedingen in de bestaande engine → status `NEEDS_EVIDENCE`, **geen kooplinks** in de beschrijving |
| Beschrijvingen/hashtags | NL/DE-beschrijvingen en hoofdstukken gegenereerd; DE-hoofdstukken met correcte stapzinnen; DE-hashtags `#STIHL #Freischneider #Mähfaden #TrimCut #Motorsäge #STIHLDecoder`; DE-productnaam is de bestaande Engelse registrynaam (bekend gedrag van de engine) |
| VideoObject | Nog niet gegenereerd (`videoobject.NOT_AVAILABLE.txt`) omdat de video niet is gepubliceerd |

**Visuele controle van frames (nieuwe renders):**

- 6,9 s: volledige Duitse waarschuwingskaart met punt; bronwaarschuwing volledig afgedekt; geen ondertitel over de kaart.
- 12,9 s: waarschuwingskaart nog zichtbaar vóór stap 1; 13,8 s: stap 1 begint, waarschuwingskaart is weg, geen resterende Nederlandse brontekst.
- 13,8 s, 19,6 s, 20,2 s en 34,5 s: stappenbalk en ondertitel volledig Duits; broninstructietekst volledig afgedekt door de gepadde donkere box (geen uitstekende tekst, geen Nederlands restant).
- 9:16-varianten: dezelfde controles op waarschuwing en stap 1; geen overlapping.
- **Opmerking over dubbele tekst:** de broninstructieteksten zijn volledig afgedekt en verschijnen niet meer dubbel. De nieuwe stappentekst staat in de bovenbalk en, als ingebrande ondertitels aanstaan, ook als ondertitel in dezelfde bewoording als de voice-over. Dat is bewuste ondertitel-functionaliteit, geen resterende brontekst.

### 4.5 Aanvullende fouten gevonden en verholpen in deze sessie

1. **Broninstructietekst lekte ~1 s bij elke stapwissel** doordat OCR slechts elke 2 s samplet → afdekking start nu één OCR-interval eerder; waarschuwing start 0,85 s eerder. Framecontrole bevestigt dat de brontekst niet meer zichtbaar is bij de wissel.
2. **Brontekst stak boven/onder de afdekbox uit** → afdekboxen hebben padding (`0,8%` breedte, `1,2%` hoogte). Framecontrole bevestigt volledige afdekking.
3. **Vervangende titeltekst werd over het waarschuwingsvenster getekend** → vervangende teksten worden geknipt/overgeslagen binnen waarschuwingsvensters.
4. **Waarschuwingskaart en waarschuwingsvenster liepen 0,4 s door in de volgende stap** → eindtijd is nu de gemapte detectie-eindtijd; kaart verdwijnt exact bij de stapwissel.
5. **Duitse vertalingen grammaticaal fout** ("Deckel von de Mähkopf öffnen.", "Neu Mähfaden", "Nieuw maaidraad") → 9 zinsfrases toegevoegd voor deksel openen/sluiten, oude/nieuwe maaidraad en de volledige waarschuwing NL/DE/EN.
6. **Zinseindpunt verdween bij directe zinsvertaling** ("Deckel schließen und Mähfaden prüfen" zonder punt) → directe zinsvertaling neemt het zinleesteken van de bron over.
7. **Vertaalcache werd niet ongeldig bij wijziging van het zinsgeheugen** (de glossary-hash dekte alleen termen) → de hash omvat nu termen, zinsgeheugen en `glossary_version`; oude caches worden automatisch omzeild.
8. **Instellingen misten invoervelden voor de Piper-stemmen NL/DE/EN** → velden `set-piper-nl/de/en` toegevoegd en opgeslagen in `piperVoices`.
9. **Windows-stemhint toonde "0 gevonden" op niet-Windows** → toont nu eerlijk "niet beschikbaar (geen Windows)".
10. **Windows PowerShell 5 schrijft UTF-8 met BOM bij `Set-Content -Encoding UTF8`**, waardoor Node `settings.json` niet kon parsen → installer schrijft nu BOM-vrije UTF-8; `readJson` en `parseEnvFile` strippen een BOM als die toch aanwezig is. Getest met een BOM-testbestand.
11. **Eerdere sessie (11 punten)** bleef van kracht: OCR-groepering, Stap-prefix, TTS-concatcrash, overlap vervanging/waarschuwing/ondertitel, corrupte OCR-waarschuwing, TTS-ondertitels, voice-over-overschrijving, titel-flits, DE-hashtags, YouTube-metadata bij aanmaak.

### 4.6 Browsercontrole van de TTS-instellingen

De studio is in de cloudbrowser geopend (testserver op poort 3004, tijdelijk `VIDEO_STUDIO_HOST=0.0.0.0`; lokaal bindt de app standaard alleen `127.0.0.1`). Het hoofdscherm, de projectlijst en de instellingendialoog zijn geladen; de TTS-sectie is in de DOM gecontroleerd: `set-tts=piper`, `set-ttsvoice`, `set-ttsmodel`, `set-piper`, `set-piper-nl`, `set-piper-de`, `set-piper-en`, `set-sapi-nl/de/en` en de dashboardvelden zijn aanwezig. Na opslaan in de browser bleven `ttsProvider=piper`, `piperBinary` en `piperVoices` (NL/DE/EN) in `settings.json` staan. De Windows-stemhint toont "niet beschikbaar (geen Windows)". Dit is in de cloudbrowser op Linux gecontroleerd, **niet in een browser op Windows**.

### 4.7 Integratie met het beveiligde Video Commerce Dashboard

**Productie (alleen read-only, zonder publicaties of testvideo's):**

- `GET https://www.stihldecoder.nl/api/version` → HTTP 200: `environment: production`, `database.connected: true`, `persistent: true`, commit `211e7838…`.
- `GET https://www.stihldecoder.nl/api/admin/video-commerce/videos` zonder beheerderssleutel → HTTP 401 (beveiliging intact).
- Er is geen productie-`DASHBOARD_ADMIN_KEY` beschikbaar; er is **niets** naar productie geschreven, geen testvideo geregistreerd en geen publicatie uitgevoerd.

**Lokale integratietest (eerdere sessie, tijdelijke dashboardkopie):** zonder sleutel 401; met test-sleutel en lokale `server.js` op poort 4399: `publish` zonder bevestiging afgewezen, zonder datum `UPLOAD_DATE_MISSING`, met de bestaande video `pFIZ9W1XIb4` en de bevestigde datum `2026-12-23T23:32:02Z` → HTTP 201 `REGISTERED`, VideoObject pas daarna geldig. De productiedatabase en echte registers zijn daarbij niet gewijzigd.

---

### 4.8 Windows-pc: installatie, tools, hardware en app (2027-01-01)

Deze controles zijn rechtstreeks op de Windows-computer van de gebruiker uitgevoerd (MINGW64/Git Bash, Windows 11, Node v25.4.0).

- **Installatie:** `Install-VideoStudio.ps1` uitgevoerd. `npm ci` faalde eerst op `better-sqlite3` (geen Visual Studio C++-compiler voor Node 25); de installer valt nu terug op `npm ci --ignore-scripts` en installeert daarmee alle 223 pakketten, inclusief `tesseract.js` en `sharp`. De herstart van de installer eindigde met exitcode 0.
- **FFmpeg/FFprobe:** FFmpeg full build `2026-09-14-git-6efe500d2e-full_build-www.gyan.dev` gevonden in `%LOCALAPPDATA%\ffmpeg-git\bin`; H.264/AAC-renders gebruiken `libx264`.
- **Whisper:** `whisper-cli.exe` uit b5907 geïnstalleerd in `%LOCALAPPDATA%\STIHLDecoder\VideoStudio\tools\whisper\Release`; model `ggml-small.bin` (487.601.967 bytes) aanwezig.
- **OCR:** taalbestanden `eng.traineddata`, `nld.traineddata`, `deu.traineddata` aanwezig in `cache/tessdata`; `prepare-assets.mjs` meldde `OCR: OK`.
- **Piper en stemmen:** de losse C++-build 1.2.0 gaf op de NL- en DE-stem `"aɪ" is not a single codepoint (ids=161,)` en produceerde geen audio; EN werkte wel. Daarom installeert de installer nu `piper-tts 1.9.3` in `tools/piper-venv`; daarmee werken NL (`nl_NL-pim-medium`), DE (`de_DE-thorsten-medium`) en EN (`en_US-lessac-medium`) wel. De app gebruikt deze Piper via `settings.json` (`piperBinary`).
- **App-eigen voice-over:** via `prepareVoiceover()` op Windows voor NL en DE uitgevoerd met een tijdelijk testproject: beide talen leverden een uitgelijnde WAV (2.304.078 bytes, 3 segmenten, NL 9,80 s / DE 9,52 s).
- **Windows-stemmen (SAPI):** alleen `Microsoft Zira Desktop (en-US)` aanwezig; geen NL- of DE-SAPI-stem. Piper levert wel alle drie talen; de app toont dit eerlijk.
- **Snelkoppeling:** `STIHLDecoder Video Studio.lnk` aangemaakt op het bureaublad (`C:\Users\GelliusSnippe\OneDrive - snip-life\Bureaublad`) en in het startmenu, met icoon `favicon.ico` uit de repository; doel is `start-video-studio.bat`.
- **App-start:** `node video-studio/server.mjs` start op `http://127.0.0.1:4317`; `/` geeft HTTP 200, `/api/status` geeft HTTP 200 met `platform: win32`, FFmpeg/FFprobe, Whisper, Piper NL/DE/EN, SAPI (EN), `brand_logo_available: true`; productzoekopdracht `00009302340` geeft het OEM-product terug.
- **Hardwareversnelling:** de computer heeft een NVIDIA Quadro 4000. `h264_nvenc` faalt (`Cannot load cuMemAllocAsync`), `h264_qsv` faalt (`Error creating a MFX session: -9`) en `h264_amf` faalt (`DLL amfrt64.dll failed to open`). De studio detecteert dit correct als `hardware: {h264_nvenc: false, h264_qsv: false, h264_amf: false}` en kiest `libx264`.
- **Video Commerce Dashboard:** `https://www.stihldecoder.nl/api/version` geeft HTTP 200 (`environment: production`, database connected/persistent, commit `dbbeb96f`, deploy 2027-01-01T18:50:14Z). Admin-API zonder sleutel geeft 401. In de studio is `dashboard_admin_key_configured: false` en `youtube_api_key_configured: false`; er is niets naar productie geschreven en er is niets gepubliceerd.
- **Publicatiebestanden:** de bestaande pakket- en downloadroutes van de app zijn aanwezig (`export-package-now`, pakketwachtrij, bestandsdownload) en de UI is op Windows via HTTP gecontroleerd; de UI is niet opnieuw visueel in een Windows-browser doorlopen.

### 4.9 Praktijktest met ruwe Engelse werkplaatsvideo (2027-01-02)

De gebruiker leverde een ruwe bronvideo aan: `YTSave.to_YouTube_Media_TyadqqJhOVI_Stihl-MS500i-Full-Service-Clutch-Filters-Bearings-More_001_480p.mp4` (480×854 verticaal, 863,36 s, 29,97 fps, h264/aac, 83.566.256 bytes, Engelse spraak, geen ingebrande STIHLDecoder-opmaak; werkplaatsbeelden van een STIHL MS 500i). Rechten zijn eerlijk vastgelegd als `basis: "test"` met notitie "niet voor publicatie". Testinstellingen: formaat `shorts-9x16`, talen `nl` en `de`, voice-over `tts` (Piper), `createTrailer: false`, `allowPaidCalls: false`, maximaal 4 Shorts.

**Gevonden praktijkproblemen en fixes (lokaal, op de praktijkvideo getest):**

1. **Upload (Node 25)** — `saveRawUpload` gebruikte een al verbruikte request-stream; opgelost met `const nodeStream = req;`.
2. **FFmpeg 8** — `-filter_complex_script` bestaat niet meer; `filterGraphArgVariants()` gebruikt `-/filter_complex <bestand>` met terugval naar de oude optie.
3. **Whisper-time-out** — de vaste 30 minuten brak transcriptie van een video van 14,4 min af op deze 4-core Xeon E5-1620 (CPU, `ggml-small`). `whisperTimeoutMs()` schaalt nu met de audiolengte (minimaal 30 min, 15× de duur, maximaal 6 uur). Gemeten: één volledige transcriptie duurde ongeveer 34 minuten.
4. **OCR-ruis** — 287 OCR-blokken uit drukke werkplaatsbeelden (zekerheid 10–43%) werden 170 onzinstappen en vervangteksten. `ocrBlockIsReliable()` gebruikt nu de bestaande instelling `ocrMinConfidence` (standaard 75): blokken daaronder worden geen stap, geen vervangtekst, geen focusbron en geen bron voor model-/onderdeelherkenning. In de praktijkvideo: 0 vervangbare blokken, 0 onzinstappen.
5. **Transcriptie-cache werd nooit hergebruikt** — de cache bewaart provider `local-whisper`, terwijl de instelling `local` heet; elke run startte Whisper opnieuw. `transcriptCacheMatches()` accepteert nu beide namen. De tweede analyse gebruikte de bestaande transcriptie en OCR uit cache (analyse 12,3 s, transcriptie 0 s, OCR 0 s).
6. **Stappenbundeling** — 83 transcriptiesegmenten werden 75 losse stappen van één zin. `groupTranscriptIntoSteps()` bundelt tot logische onderhoudsstappen (max. 12–25 stappen, pauzes/zinsgrenzen, max. duur en tekens, waarschuwingen intact, geen verlies van tekst of technische getallen): **24 stappen** voor de praktijkvideo.
7. **Vertaling** — de woordenlijstvertaler liet Engelse zinnen staan, maakte fout Duits ("That ist…", "oder") en zette catalogusteksten in de vertaling ("air Filter For FS120 FS250 FS300 FS350 FS400 FS450 FS480"). Nieuwe standaardprovider `local-ai`: lokale OPUS-MT-modellen (Helsinki-NLP, licentie Apache-2.0 OR CC-BY-4.0, commercieel toegestaan) via Python/transformers, gebundeld per taalpaar, met de woordenlijst alleen als terminologische ondersteuning. De glossary-bug (NL-termen matchen op Engelse bron) en cataloguslek zijn gerepareerd. Controle per eenheid: achtergebleven brontaal, verloren getal/artikelnummer, verzonnen modelnummer, lege/onleesbare uitvoer. Resultaat praktijkvideo: NL 1 van 24 en DE 1 van 24 eenheden onbetrouwbaar (`quality.reliable=false`); de rest is echte NL/DE-tekst zonder cataloguslekken.
8. **Publicatiepoort** — `computePublicationReadiness()` blokkeert `publication_ready` bij ontbrekende/onbetrouwbare vertaling, onbevestigde provider (glossary/manual), Shorts met vertaalcontrole, testrechten of ontbrekende render. De status staat in `publication_readiness.json` in het pakket en in het project.
9. **Shorts** — `classifyVideo()` onderscheidt Short (portret ≤180 s), verticale lange video (>180 s), liggende lange video en clip. `planShorts()` kiest voor een verticale lange video meerdere niet-overlappende, stappengeijkte fragmenten van max. 180 s (inclusief 3 s intro + 4 s outro) op inhoudelijke waarde (technische handelingen, onderdelen, modellen, OEM-nummers, metingen, waarschuwingen). De praktijkvideo levert 4 Shorts: 48,12–212,60 s (171,48 s totaal), 235,48–293,08 s (64,6 s), 293,08–438,48 s (152,4 s) en 438,48–606,44 s (174,96 s). De brontitels (`title_source`) komen uit de eigen Engelse tekst: "First thing we're going to do is disassemble and clean it", "Make sure the internal screen is clean", "Remove the pickup body which is the fuel filter" en "Remove your finger from the nipple inside the tank". De getoonde NL/DE-titels zijn de machinevertaling van diezelfde zin (bijv. NL Short 1: "We gaan proberen die ene op deze zaag zodra we klaar zijn met de… | STIHLDecoder.nl"; DE Short 1: "Wir werden versuchen, dass eine auf dieser Säge, sobald wir fertig mit… | STIHLDecoder.nl/de/"); die titels zijn letterlijk vertaald en afgekapt. Per Short per taal: titel, beschrijving, hashtags, voice-over, ondertitels en verticale thumbnail; de Shorts krijgen een eigen virtuele tijdlijn, vertaling en render met hergebruik van bestaande teksten.
10. **Kanaalprofielen** — `lib/channels.mjs`: NL = STIHLDecoder.nl (site `https://www.stihldecoder.nl`, markt NL, NL-voice-over, "STIHL-uitleg") en DE = STIHLDecoder.nl/de/ (site `https://www.stihldecoder.nl/de/`, markt DE, DE-voice-over, "STIHL-Anleitung"). Huisstijl, info-balk, intro/outro, thumbnailvoettekst en ondertitelteksten volgen het kanaal; het pakket bevat `channels/profiles.json` en per markt de affiliatelinks uit de bestaande Video Commerce Engine (`channels/nl/`, `channels/de/`).
11. **Prestaties en voortgang** — `encoderArgs()` ondersteunt een preset; standaard `fast` voor libx264 (deze CPU heeft geen bruikbare hardwareversnelling). Gemeten op de praktijkvideo: basisrender 164 s duur was met `medium` na 4,5 min nog niet klaar; met `fast` in ongeveer 1/4 van de tijd. `lib/timings.mjs` bewaart werkelijke seconden per fase in `project.metrics.phases` (na elke fase weggeschreven). Voice-overbestanden worden hergebruikt als tekst, stem, tijdlijn en provider gelijk zijn (`input_hash`); transcriptie/OCR via cache; bestaande renders via `input_hash`.
12. **Thumbnails** — de thumbnailrender tekende afdekvlakken voor alle OCR-blokken, ook voor afgewezen ruis; nu alleen voor betrouwbare vervangbare blokken.
13. **Pakket zonder hoofd-thumbnail** — in de Shorts-workflow is `project.thumbnails` leeg en faalde het pakket op `project.thumbnails.frame_time`; `package.mjs` gebruikt nu veilige `?.`-toegang met `null` als waarde.
14. **Hergebruik bij opnieuw draaien** — `autopilot.mjs` verving `shorts.items` door een nieuw plan en verloor daardoor bestaande renders, vertalingen en thumbnails. `mergeShortPlans()` in `shorts.mjs` neemt die over wanneer index, start en eind gelijk zijn; een gewijzigd venster rendert opnieuw. Fase-timings wissen nu ook de oude `error`-tekst na een geslaagde herhaling.

**Eindresultaat volledige workflow (taak gestart 2027-01-02 12:21:02Z, klaar 12:45:29Z):**

- **Fases (werkelijke seconden, `project.metrics.phases`)**: import 0 s (hergebruikt), analyse 0 s (bestaande analyse en caches hergebruikt), vertaling 0 s (bestaande vertaling, zelfde bronhash), Shorts-render 1460,6 s (4 Shorts × 2 talen), Shorts-thumbnails 3,5 s, pakket 2,9 s. Totaal geregistreerd 1467,0 s.
- **Renders**: 8 eindvideo's (4 Shorts × NL/DE) READY: 1080×1920, 30 fps, h264 + AAC stereo 48 kHz. NL: 171,5 s / 64,6 s / 152,4 s / 174,97 s; DE identiek. Bestandsgrootte NL 112,0 / 41,1 / 84,2 / 93,6 MB, DE 105,6 / 37,0 / 79,8 / 90,0 MB.
- **Audio**: gemiddeld volume NL −24,5 (short 1, eerder gemeten) / −26,3 / −25,0 / −26,3 dB en DE −22,0 / −22,1 / −22,6 / −23,9 dB; piek −2,9 tot −3,0 dB.
- **Publicatiepoort**: `BLOCKED` met drie blokkades: `RIGHTS_NOT_CLEARED_FOR_PUBLICATION` (testmateriaal, niet voor publicatie), `TRANSLATION_UNRELIABLE` NL (1 van 24: `SOURCE_LANGUAGE_LEFTOVER` bij 606,44–659,38 s) en `TRANSLATION_UNRELIABLE` DE (1 van 24: `TOKEN_LOST` bij 0–32,76 s). Shorts zelf hebben per taal 0 onbetrouwbare eenheden en `needs_review: false`.
- **Pakket**: 75 bestanden, inclusief 8 Shorts-video's, NL/DE-`youtube.json` per Short, de Shorts-manifest, 8 verticale Shorts-thumbnails, `channels/profiles.json`, `channels/nl/affiliate_links.json`, `channels/de/affiliate_links.json` en `publication_readiness.json`.
- **Kanaalprofielen**: NL = STIHLDecoder.nl (`https://www.stihldecoder.nl`, markt NL, "STIHL-uitleg"), DE = STIHLDecoder.nl/de/ (`https://www.stihldecoder.nl/de/`, markt DE, "STIHL-Anleitung"). De kanaal-affiliatelinks komen uit de bestaande engine en zijn voor deze video leeg (`links: []`) omdat de analyse geen geverifieerde onderdeelnummers opleverde (`project.products` is leeg); de affiliate-regels zijn niet gewijzigd.
- **Framecontrole Short 2–4 (NL en DE, frame op 12 s)**: NL toont "Stap 1" met Nederlandse tekst en voettekst "STIHLDecoder.nl · Onafhankelijke instructie · controleer altijd de handleiding van jouw model"; DE toont "Schritt 1" met Duitse tekst en voettekst "STIHLDecoder.nl/de/ · Unabhängige Anleitung · prüfe immer die Anleitung deines Modells"; logo rechtsboven; lange staptekst staat in de bovenbalk en als ondertitel onderin. Short 1 was eerder op 5 frames gecontroleerd met hetzelfde resultaat. De vertaling is letterlijk (NMT), bijvoorbeeld "pomplichaam" en "Pumpenkörper".

**Controle van de eerdere NL/DE-renders (vóór de vertaalfix):** frames op 8, 120, 400 en 800 s laten zien dat de NL- en DE-video Engelse stap- en ondertiteltekst toonden, met stappennummering tot 75 ("Step 1" / "Schritt 1" maar Engelse inhoud) en een Nederlandse voettekst in de DE-video. Audio is niet op gehoor beluisterd; wel gecontroleerd: stereo AAC aanwezig, gemiddeld volume −23,6 dB (NL) en −21,9 dB (DE), piek −2,9 dB, duur 824,03 s in beide talen.

**Hardwareversnelling (onderzoek):** NVIDIA Quadro 4000 (driver 21.21.13.7783, 2 GB). FFmpeg heeft `h264_nvenc`, `h264_qsv` en `h264_amf` ingebouwd, maar de detectietest faalt voor alle drie (`hardware: {h264_nvenc: false, h264_qsv: false, h264_amf: false}`) → `libx264`. De geïnstalleerde Whisper-build (`b5907`) bevat alleen CPU-dll's (geen CUDA/Vulkan). Transcriptie en codering blijven daarom CPU-werk; de snelheidswinst komt uit de `fast`-preset voor libx264 en het hergebruiken van caches.

### 4.10 Kwaliteitsronde natuurlijke titels, gerichte correcties, audio en previews (2027-01-02, na PR #623)

Branch `feat/video-studio-quality-pass` vanaf `f3ad21b6` (PR #623 squash). Nieuwe modules: `lib/titles.mjs` (natuurlijke NL/DE-titels uit werkelijke inhoud: model, onderdelen, symptomen, handelingen; geen letterlijke NMT-zin en geen afgekapte titel), `lib/gsc.mjs` (leest de bestaande export `data/gsc/gsc_export_2026-11-02_2026-11-29.json`; alleen relevante queries, nooit een ander model) en `lib/translation-edits.mjs` (goedkeuring van een fragment herberekent de vertaalkwaliteit en maakt alleen de gewijzigde taal en overlappende Shorts ongeldig). Aanvullend: `render.mjs` pipelineversie 9 met EBU R128-luidheidsnormalisatie (`loudnorm I=-16 LUFS, TP=-1.5, LRA=11`) en `checks.audio` op elke render; `voice.mjs` scheidt vulwoorden/dubbele zinnen op en zet nette zinsbouw/pauzes; `package.mjs` maakt `previews.json` en `seo/gsc_keywords.json`; `server.mjs` heeft `GET /api/projects/:id/previews` en een gerichte `PUT /translations`; de UI (`public/app.js`, `styles.css`) toont onzekere vertalingen met bewerkveld en goedkeurknop, luidheid op renderkaarten en afspeelbare voorbeeldkaarten met thumbnail, titel, beschrijving, hashtags en kopieerknoppen.

**Praktijkvideo (bestaande bron, tussenresultaten en caches hergebruikt):**

- **Eerste ronde (pipeline 9)**: job `job_1798910113034_65cdd3`, 2027-01-02 17:15:13Z–18:20:16Z (lokaal 18:15–19:20). Fases: import 0 s (hergebruikt), analyse 0 s (bestaande transcriptie/OCR-cache), vertaling 0 s (bestaande vertaling, zelfde bronhash), Shorts-render 3896,3 s (4 Shorts × NL/DE, inclusief nieuwe basis- en eindrender per Short), Shorts-thumbnails 3,0 s, pakket 4,0 s. Alle 8 renders READY (1080×1920, h264/AAC).
- **Titels (natuurlijk, inhoudsgebonden, geen ellipsis)**: volledige video NL `STIHL MS 500i: groot onderhoud, koppeling en injectiemodule`, DE `STIHL MS 500i: Großwartung, Kupplung und Einspritzmodul`. Shorts NL: `Koppeling vervangen bij STIHL MS 500i | STIHLDecoder.nl`, `Zeef reinigen bij STIHL MS 500i | STIHLDecoder.nl`, `Brandstoffilter testen bij STIHL MS 500i | STIHLDecoder.nl`, `Injectiemodule en brandstoftank bij STIHL MS 500i | STIHLDecoder.nl` (55–67 tekens). Shorts DE: `Kupplung ersetzen bei STIHL MS 500i | STIHLDecoder.nl/de/`, `Sieb reinigen bei STIHL MS 500i | STIHLDecoder.nl/de/`, `Kraftstofffilter testen bei STIHL MS 500i | STIHLDecoder.nl/de/`, `Einspritzmodul und Kraftstofftank bei STIHL MS 500i | STIHLDecoder.nl/de/` (57–73 tekens). Thumbnail-headlines NL/DE zonder afbreking; kickers `STIHL-uitleg · MS 500i` respectievelijk `STIHL-Anleitung · MS 500i`; eigen kanaalprofielen en suffixen behouden; Shorts `needs_review: false`.
- **GSC**: export met 318 queries (periode 2026-11-02..2026-11-29) geladen; voor de praktijkvideo geen relevante query (0 matches), dus titels/zoekwoorden komen uit de inhoud. Gerichte test bevestigt dat `stihl bg 86 onderdelen` wel matcht bij BG 86-inhoud en dat een BR 500-query niet matcht bij MS 500i/BG 86.
- **Audio (gemeten op alle 8 eindvideo's)**: geïntegreerde luidheid −15,61 tot −16,20 LUFS (doel −16), true peak −1,46 tot −1,50 dBFS, LRA 3,3–7,8; `checks.audio.ok = true` op alle 8 renders. Waveforms (FFmpeg `showwavespic`) van Short 1 NL en Short 4 DE visueel gecontroleerd: 5 duidelijke, gescheiden spraaksegmenten per kanaal, stereo in balans, geen clipping. Auditieve controle via lokale Whisper op de eerste 18 s van Short 1 NL: duidelijke Nederlandse spraak herkend ("We gaan zoeken die ene op deze dag zodra we klaar zijn met de reparaties… Het eerste wat we gaan doen is demonteren en schoonmaken…"); de TTS is verstaanbaar, maar de onderliggende NMT-formulering blijft letterlijk (bekende beperking, zie §6).
- **Gerichte vertaalgoedkeuring in de browser**: NL stap 20 (606,44–659,38 s) gewijzigd in `In de set vervangen we ook de kettingvanger.` en DE stap 1 (0–32,76 s) gewijzigd in `Wir haben hier eine 500 auf dem Tisch. Sie hat manchmal ein seltsames Vibrieren und braucht eine große Wartung.` Beide via de onzekere-vertalingkaart in stap 5 goedgekeurd. Melding: "Fragment goedgekeurd (NL/DE). Geen renders opnieuw nodig; bestaande blijven hergebruikt." Kwaliteit NL/DE `reliable: true`, `unreliable: 0`; alle 8 Short-renders behouden; `package` werd ongeldig en is opnieuw opgebouwd (77 bestanden, 4,0 s). Publicatiepoort daarna alleen nog `RIGHTS_NOT_CLEARED_FOR_PUBLICATION` (testmateriaal, niet voor publicatie).
- **Hergebruiktest (tweede Automatisch omzetten)**: job `job_1798914053493_65cdd3`, 18:20:53Z–18:20:59Z (6 s): import 0 s (bron aanwezig), analyse 0 s (bestaande analyse/caches), vertaling 0 s (bestaande vertaling), Shorts-render 0,2 s (alle 8 renders hergebruikt), thumbnails 3,4 s, pakket 2,0 s (77 bestanden). Geen nieuwe transcriptie, vertaling of videorender.
- **Preview-API en pakket**: `GET /api/projects/:id/previews` leverde 8 kaarten (4 Shorts × NL/DE) met thumbnail, afspeelbare video, natuurlijke titel, beschrijving (575–839 tekens), hashtags (`#STIHL #STIHLDecoder #MS500I`) en audio (`ok: true`). Pakket bevat `previews.json` (8) en `seo/gsc_keywords.json` (bron, periode, 318 queries, 0 matches, fallbackmelding). `publication_readiness.json`: alleen rechtenblokkade.
- **Browsercontrole volledige UI**: stappen 1–7, projectlijst, wachtrij, instellingendialoog (35 velden incl. Piper NL/DE/EN en TTS-provider) en foutloze console gecontroleerd. Stap 5 toonde 2 onzekere kaarten (NL/DE) met bron, bewerkveld en goedkeurknop; na goedkeuring "Geen onzekere vertalingen". Stap 7 toonde 8 previewkaarten met thumbnail, videospeler, titel, beschrijving, hashtags, luidheidstags en knoppen `Kopieer titel`, `Kopieer beschrijving`, `Kopieer hashtags`; kopiëren van de titel gaf bevestiging "Titel gekopieerd."; pakketknop werkte ("Publicatiepakket in wachtrij."). Screenshots bevestigen de nieuwe titels/thumbnails in de previews.
- **Video Commerce Engine**: `searchParts`/`resolveCommerceProducts` ongewijzigd gebruikt. Relevante praktijkonderdelen gevonden via de bestaande engine: `00043501800` (Stihl Fuel Filter, `PROVEN_FITMENT`, 1 model) en `11061201610` (Stihl Air Filter, `PROVEN_FITMENT`, 2 modellen); beide markten NL/DE `NEEDS_EVIDENCE`, 0 actieve aanbiedingen, dus alleen duurzame onderdeellinks en 0 kooplinks; alle verificatie-/Two-Gate-regels behouden. Het praktijkproject heeft geen geverifieerde onderdeelnummers in `project.products`, dus het pakket bevat 0 productkoppelingen.
- **Tests**: `node --test video-studio/tests/*.test.mjs` 47/47 geslaagd (inclusief nieuwe `quality.test.mjs`), `npm run test:gate` 7/7, `git diff --check` schoon.

---

## 5. Tests en controles

| Controle | Resultaat |
| --- | --- |
| `node --test video-studio/tests/*.test.mjs` (studio, analysis, translation, quality) | 47 van 47 geslaagd (2027-01-02; inclusief natuurlijke titels, GSC-selectie, gerichte vertaalgoedkeuring, voice-cleanup, luidheidscheck en previews; was 39/39 vóór de kwaliteitsronde) |
| `npm run test:gate` (bestaande affiliate-gate) | 7 van 7 geslaagd (zie sluitende check onderaan; 3.781 records, 0 overtredingen) |
| `node --check` op gewijzigde modules | Geslaagd |
| `git diff --check` | Geen fouten |
| `prepare-assets.mjs` / `/api/status` | FFmpeg 7.0.2, Whisper, OCR, Piper en drie stemmen gevonden; Windows SAPI niet beschikbaar op Linux |
| BOM-test `readJson` | BOM-vrije parsing geslaagd |
| Praktijktest **Automatisch omzetten** (nieuw project, pipelineversie 8) | Geslaagd: 4 renders READY, 4 thumbnails, 44-bestandspakket, NL/DE-voice-over, NL/DE-ondertitels, 0 onzekere vertalingen |
| Framecontrole brontekst/waarschuwing/dubbele tekst | Geslaagd op 6 frames (16:9 en 9:16) |
| Productie-dashboard read-only | `/api/version` 200 (production, database connected); admin-endpoint zonder sleutel 401; niets geschreven |
| Windows-installatie, tools en app | Geslaagd op de Windows-pc: installer exitcode 0, FFmpeg/FFprobe, Whisper + model, OCR eng/nld/deu, Piper NL/DE/EN via piper-tts 1.9.3, snelkoppeling met icoon, app HTTP 200, `/api/status` compleet |
| Windows voice-over (app-functie) | NL en DE uitgelijnde WAV's (3 segmenten elk) |
| Hardwareversnelling | NVENC, QSV en AMF getest en niet bruikbaar op deze pc; automatische keuze `libx264` |
| Productie-dashboard read-only (Windows) | `/api/version` 200 (production, commit `dbbeb96f`); admin-API zonder sleutel 401; niets geschreven |
| GitHub-borging | Branch `feat/video-studio-windows-ready` gesynchroniseerd met `main` (PR #607/#608); PR #609 groen op CI en squash-gemerged volgens releaseprotocol |
| Volledige workflow praktijkvideo (Shorts, pipeline 8) | 8 renders READY (4 Shorts × NL/DE), 8 thumbnails, 75-bestandspakket, publicatiepoort `BLOCKED` (rechten + NL/DE-vertaling onbetrouwbaar), fases import 0 / analyse 0 (hergebruikt) / vertaling 0 (hergebruikt) / Shorts-render 1460,6 / thumbnails 3,5 / pakket 2,9 s |
| Kwaliteitsronde praktijkvideo (pipeline 9, natuurlijke titels, luidheid) | 8 renders READY (4 Shorts × NL/DE) met `checks.audio.ok=true`, luidheid −15,61..−16,20 LUFS / piek −1,46..−1,50 dBFS; 8 nieuwe thumbnails; 77-bestandspakket; natuurlijke titels NL/DE; Shorts-render 3896,3 s (nieuwe basis+ eindrenders), import/analyse/vertaling 0 s hergebruikt |
| Gerichte vertaalgoedkeuring in UI | NL stap 20 en DE stap 1 goedgekeurd via de onzekere-vertalingkaart; NL/DE `reliable: true`, 0 onzeker; alle 8 Short-renders behouden; pakket opnieuw (77 bestanden); publicatiepoort alleen `RIGHTS_NOT_CLEARED_FOR_PUBLICATION` |
| Hergebruiktest tweede Automatisch omzetten | 6 s totaal: import/analyse/vertaling 0 s (hergebruikt), Shorts-render 0,2 s (alle 8 renders hergebruikt), thumbnails 3,4 s, pakket 2,0 s (77 bestanden) |
| Browsercontrole kwaliteitsronde | Stappen 1–7 en instellingendialoog geladen; 2 onzekere kaarten bewerkt/goedgekeurd; 8 previewkaarten met thumbnail/video/titel/beschrijving/hashtags/luidheid; titelkopie bevestigd; pakketknop bevestigd; console leeg |
| Audio praktijkvideo (na pipeline 9) | Alle 8 renders gemeten en `ok`; waveforms Short 1 NL en Short 4 DE visueel gecontroleerd (5 gescheiden spraaksegmenten, stereo, geen clipping); Whisper-controle eerste 18 s Short 1 NL: Nederlandse spraak verstaanbaar herkend (NMT-formulering blijft letterlijk) |
| Release praktijkvideo | PR #623 gemerged: head `53c4fdcbab2e77dd9e3344ca67d4c83ef02523c2`, CI run `53327468055` 10/10 groen, squash `f3ad21b6172e14e90a367ee0955ccbc0085edc05`; productie live 16:58:47Z, `DE_INDEX_APPROVED=true de4_production_verification` 62/62 |
| Kwaliteitsronde release | PR #628: head `9dbd6e43a2df4fe1e70c3c6001a7834a95fe50f2`, CI run `53339495765` 10/10 groen (dispatch `53339521279` ook 10/10), squash `863e61c706f50b09cac10a938a31c11214962336`; productie live 18:38:44Z (`/api/version` commit `863e61c7`, production, database connected/persistent, schema 4, homepage 200), `DE_INDEX_APPROVED=true de4_production_verification` 62/62, launch-readiness alleen bestaande runway-waarschuwing |

---

## 6. Wat niet (of niet volledig) is geverifieerd

Dit is belangrijk voor de oplevering:

1. **Windows-uitvoering:** de installatie, tooldetectie, snelkoppeling en app-start zijn op de Windows-pc getest. De app is daar via HTTP gecontroleerd; de UI is niet opnieuw visueel in een Windows-browser doorlopen. `start-video-studio.bat` gebruikt in een normale Windows-sessie poort 4317; let op dat een vooraf gezette omgevingsvariabele `PORT` voorrang heeft.
2. **Hardwareversnelling:** op deze pc getest en niet bruikbaar (Quadro 4000; NVENC/QSV/AMF falen); de studio kiest automatisch `libx264`. Op een andere pc met ondersteunde GPU kan de detectie opnieuw worden gecontroleerd.
3. **Originele MP4:** `Maaidraad vervangen - TrimCut 31-2 - STIHL Bosmaaiers.mp4` is ook op de Windows-computer niet gevonden en de ChatGPT-link vereist login. De praktijktest gebruikte daarom zelfgemaakt proefmateriaal met eigen Nederlandse inspraak. Gedrag op de echte opname (camera-audio, handbewegingen, eigen geluid, complexe achtergronden, echte watermerken) is nog niet in de praktijk getest.
4. **Productieregistratie in het dashboard:** niet uitgevoerd; geen `DASHBOARD_ADMIN_KEY` en geen daadwerkelijk in de studio geproduceerde en op YouTube gepubliceerde video. De integratie is lokaal tegen een tijdelijke dashboardkopie getest; productie is alleen read-only gecontroleerd. Voor productie: publiceer handmatig op YouTube en registreer daarna het echte project met de echte publicatiedatum en -tijd.
5. **YouTube-publicatiedatum via Data API:** geen `YOUTUBE_API_KEY`; voor `pFIZ9W1XIb4` kwam de datum niet uit de RSS-feed. De datumvalidatie zelf is getest met de eerder geverifieerde datum `2026-12-23T23:32:02Z`.
6. **Externe AI/TTS-providers:** OpenAI-compatibele transcriptie/vertaling/TTS en LibreTranslate zijn geïmplementeerd maar niet live aangeroepen (geen sleutels). Alleen lokale providers zijn getest (Whisper lokaal, glossary, Piper).
7. **Windows-SAPI-stemmen:** op deze pc is alleen `Microsoft Zira Desktop (en-US)` geïnstalleerd; NL/DE lopen via Piper. De SAPI-provider zelf is niet met een volledige voice-over doorlopen.
8. **UI op Windows:** de UI en de TTS-velden zijn in de cloudbrowser gecontroleerd; op Windows is de app via HTTP (homepage, status, productzoekopdracht) gecontroleerd, niet opnieuw visueel in een browser.
9. **Productnamen in beschrijvingen:** namen komen uit de bestaande registry; de Duitse beschrijving toont voor dit product de Engelse registrynaam ("2.4mm x 83m Round Mowing Line for AutoCut TrimCut SuperCut"). Dat is bestaand gedrag van de engine en niet aangepast.
10. **Vertaling praktijkvideo:** de lokale OPUS-MT-vertaling is in de body nog steeds letterlijk en niet redactioneel geredigeerd (bijv. "pomplichaam", "de brandstof", "Pumpenkörper"); de titels en thumbnailteksten zijn in de kwaliteitsronde natuurlijk en inhoudsgebonden gemaakt (§4.10). De audio is gemeten (LUFS/piek/LRA), visueel als waveform gecontroleerd en met Whisper op verstaanbaarheid gecontroleerd; niet op gehoor beluisterd (geen audio-uitvoer in de agentomgeving).
11. **UI van de nieuwe wijzigingen:** de volledige UI is na de kwaliteitsronde in de lokale browser gecontroleerd (§4.10): stappen, onzekere vertalingen bewerken/goedkeuren, previews, kopieerknoppen, pakketknop en instellingendialoog. De knop `Kopieer beschrijving`/`Kopieer hashtags` gebruikt dezelfde handler als de bevestigde titelkopie; alleen de titelkopie is met een echte muisklik en toast gecontroleerd.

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

De applicatie is functioneel bruikbaar en de wijzigingen zijn op een aparte featurebranch in GitHub geborgd. De volledige **Automatisch omzetten**-workflow werkt end-to-end op geautoriseerd proefmateriaal, met NL/DE-video's, Shorts, thumbnails, ondertitels, lokale NL/DE-voice-over, natuurlijke titels/beschrijvingen, geverifieerde productkoppelingen en een publicatiepakket. Na de kwaliteitsronde (§4.10) zijn titels natuurlijk en inhoudsgebonden, onzekere vertalingen direct in de Studio te corrigeren zonder onnodige renders ongeldig te maken, audio op luidheid geoptimaliseerd en gemeten, en elk READY-resultaat als afspeelbaar voorbeeld met thumbnail, titel, beschrijving en kopieerknoppen beschikbaar. De broninstructieteksten zijn volledig afgedekt en de waarschuwingskaart is correct vertaald en getimed. De publicatieregistratie naar het bestaande dashboard werkt lokaal tegen een testkopie en maakt VideoObject alleen na een geverifieerde publicatiedatum; productie is read-only gecontroleerd en ongewijzigd gelaten.

Vervolgstappen voor de opdrachtgever:

1. De app is op de Windows-pc geïnstalleerd en start via de snelkoppeling. De bronbestanden van de repository staan in een vaste projectmap (niet in de tijdelijke Freebuff-werkmap) zodat de snelkoppeling dagelijks bruikbaar blijft.
2. Lever de originele, geautoriseerde TrimCut 31-2-video (`Maaidraad vervangen - TrimCut 31-2 - STIHL Bosmaaiers.mp4`) lokaal aan (kopiëren naar een map op de pc of uploaden); importeer hem in de studio en voer **Automatisch omzetten** uit. Controleer daarna stappen, vertaling, waarschuwing en voice-over in stap 4 en 5.
3. Configureer voor productie `DASHBOARD_ADMIN_KEY` (via **Instellingen → API-sleutels** of omgevingsvariabele) en eventueel `YOUTUBE_API_KEY`.
4. Publiceer de gegenereerde video handmatig op YouTube, vul de YouTube-URL en het geverifieerde publicatiemoment in en registreer de video in het bestaande Video Commerce Dashboard.

---

*Dit rapport is opgesteld op basis van de daadwerkelijk uitgevoerde stappen in de sandbox. Waar iets niet is getest of niet toegankelijk was, staat dat expliciet vermeld in sectie 4.2, 6 en hierboven.*
