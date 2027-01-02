# UX-3C — Archive diagram visual validation

Status: **LOCAL VISUAL VALIDATION ONLY** — geen archiefbeeld is gepubliceerd of
in de publieke website/GitHub opgenomen. Alle 137 voorbereide UX-3B-tekeningen
blijven lokaal onder `output/ux3b/prepared/archive/` (gitignored).

## 1. Explosietekeningen lokaal beschikbaar

De 38 voorbereide explosietekeningen (MS 180: 9, MS 210/230/250: 16, MS 341: 13)
zijn beschikbaar in de bestaande viewer via de beveiligde lokale testomgeving:

- route `/kettingzagen/<model>/onderdelen/?archief=<drawing_id>#diagram-viewer`;
- galerij `/intern/ux3b-archief/` met alle 38 explosietekeningen, de 99
  beoordeelde technische tekeningen en een overzichtstabel van alle 60 modellen;
- alleen actief met `UX3B_LOCAL_ARCHIVE_PREVIEW=1` en nooit bij
  `NODE_ENV=production`; `/archive-preview/...` geeft anders 404;
- `Cache-Control: no-store` en `X-Robots-Tag: noindex, nofollow` op de
  archiefweergaven en de galerij.

34 explosietekeningen hebben bevestigde hotspots; 4 hebben geen bevestigde
calloutcoördinaten en vallen terug op de bewezen onderdelenlijst zonder
verzonnen posities.

## 2. Browsercontrole van de vijf modellen

Daadwerkelijk in Chromium (Playwright) geopend en gecontroleerd op desktop
(1366×900) en mobiel (390×844): **5/5 modellen geslaagd**, 0 page-errors.
Vastgelegd in `data/ux3c_browser_validation.json`.

| Model | Tekening | Positie / onderdeel gecontroleerd | Desktop | Mobiel |
| --- | --- | --- | --- | --- |
| MS 180 | `ux3b-ipl-ms180-e-p9` | 5 — 1130 145 0600 Hitteschild | geslaagd | geslaagd |
| MS 210 | `ux3b-ipl-ms210-g-p8` | 1 — 1121 162 3201 Koppelingsdrager | geslaagd | geslaagd |
| MS 230 | `ux3b-ipl-ms210-d-p5` | 3 — 1128 640 9100 Klep | geslaagd | geslaagd |
| MS 250 | `ux3b-ipl-ms210-c-p4` | 1 — 1123 020 1209 Cilinder en zuiger 42.5 mm | geslaagd | geslaagd |
| MS 341 | `ux3b-ipl-ms341-j-p19` | 5 — 1114 122 7400 Schroef | geslaagd | geslaagd |

Per model gecontroleerd en geslaagd:

- **Scherpte/leesbaarheid:** originele PNG's (2020–2029 px breed) worden scherp
  weergegeven. MS 341 is een leesbare witte-lijntekening op zwarte achtergrond;
  de overige zijn zwart op wit.
- **Klikbare positienummers:** hotspotklik selecteert de juiste positie, markeert
  de actieve node en de juiste rij in de onderdelenlijst.
- **Correcte OEM-koppelingen:** de detailknop verwijst naar
  `/onderdeelnummer/<part_number>/` met exact hetzelfde genormaliseerde
  onderdeelnummer als de node; de weergavenaam komt uit de bewezen catalogus.
- **Zoom en fullscreen:** zoom-in wijzigt de schaal, "Weergave herstellen" zet
  de fit-weergave exact terug; fullscreen werkt via de native Fullscreen API
  (en heeft een CSS-fallback als de browser die weigert) en sluit weer af.
- **Compacte koopopties:** de paneel-kooplinks blijven de bestaande
  Amazon-marktplaatslinks met `rel="sponsored nofollow noopener"`, tags en
  `ascsubtag`; geen nieuwe koopengine.
- **Mobiele weergave:** volledige tekening past binnen de stage (geen clipping),
  geen horizontale pagina-overflow, paneel en bediening werken, alle
  bedieningknoppen zijn minimaal 44 px hoog.

### Visuele bevindingen en herstel

- De gecompileerde `css/tailwind.css` miste enkele viewerklassen
  (`origin-top-left`, `-translate-x/y-1/2`, `lg:col-span-2`). Daardoor stond het
  archiefbeeld verschoven/geclipt en waren hotspots niet gecentreerd. De viewer
  heeft nu scoped inline regels voor transform-origin, hotspot-centrering en de
  desktophoofdkolom.
- De fit-weergave klemde de minimale schaal op 0,2; daardoor pasten grote
  tekeningen op mobiel niet. De fit-schaal en zoomondergrens zijn verlaagd naar
  0,05 en de viewer her-fit bij resize/orientatie.
- Als `requestFullscreen()` synchroon een fout gooit (zoals in de testbrowser),
  ving de oude code dit niet op. De fallback vangt nu zowel synchrone als
  asynchrone weigeringen op.
- Zodra een archief- of gelicentieerde tekening zichtbaar is, wordt de publieke
  mededeling "Echte STIHL-explosietekeningen zijn hier niet beschikbaar" niet
  meer getoond; de amber "Lokale archiefpreview — niet gepubliceerd"-melding
  blijft staan.

### Lokale screenshots (gitignored, niet in GitHub)

Map `output/ux3c/screenshots/`:

- `ms180-desktop.png`, `ms180-mobile.png`
- `ms210-desktop.png`, `ms210-mobile.png`
- `ms230-desktop.png`, `ms230-mobile.png`
- `ms250-desktop.png`, `ms250-mobile.png`
- `ms341-desktop.png`, `ms341-mobile.png`
- `gallery-overview.png`, `gallery-models-overview.png`

De screenshots zijn lokale browserbewijsvoering; de corresponderende controles
staan in `data/ux3c_browser_validation.json`. De 60-modellenoverzichtstabel staat
daarnaast in `data/ux3c_archive_visual_validation.json` (`models`) en in de
galerij.

## 3. Visuele beoordeling van de 99 technische detailtekeningen

Uitkomst: **0 van 99 geïntegreerd**. De contactsheets tonen dat dit stuk voor
stuk onderdelenlijsten, onderhouds-/afsteltekeningen, instructie- of
reparatiestappen met gereedschap, tekstfragmenten of een foto zijn. De
nummers in die illustraties zijn stapnummers of hulpmiddelverwijzingen, geen
catalogusposities; de UX-3B-koppelingen bleken op meerdere pagina's niet
inhoudelijk te kloppen (bijvoorbeeld een ontstekingsafsteltekening gekoppeld
aan een poelietrekker). Integratie zou onderdelenidentificatie juist
misleiden, dus alle 99 blijven beschikbaar in het lokale UX-3B-register maar
worden niet aan de viewer toegevoegd. Redenen per tekening staan in
`data/ux3c_archive_visual_validation.json` en in de galerijtabel:

| Uitkomst | Aantal |
| --- | ---: |
| `PARTS_TABLE_OR_LIST` | 34 |
| `INSTRUCTION_STEP_DIAGRAM` | 26 |
| `MAINTENANCE_SETTING_DIAGRAM` | 24 |
| `NARRATIVE_INSTRUCTION_PAGE` | 7 |
| `INSTRUCTION_MANUAL_TEXT_FRAGMENT` | 6 |
| `LOW_RESOLUTION_OR_TEXT_FRAGMENT` | 1 |
| `PHOTOGRAPH_NOT_DIAGRAM` | 1 |
| **Totaal** | **99** |

De lokale viewerroute geeft voor een niet-geïntegreerde technische tekening
daarom 404; de galerij toont geen technische kaarten en geen doorgelinkte
technische tekening.

## 4. Overzicht van alle 60 modellen

Alle 60 modellen met voorbereide UX-3B-afbeeldingen staan in de overzichtstabel
(galerij `/intern/ux3b-archief/` en `data/ux3c_archive_visual_validation.json`):
aantallen voorbereide tekeningen, explosietekeningen, technische tekeningen,
hotspots en directe lokale previewlinks voor de vijf modellen met een
explosietekening (MS 180, MS 210, MS 230, MS 250, MS 341). De overige 55
modellen hebben lokaal voorbereide technische afbeeldingen maar geen
geïntegreerde viewerweergave.

## 5. Gerichte zoekactie naar aanvullende lokale IPL-PDF's

`scripts/ux3c_search_additional_ipls.py` → `data/ux3c_additional_ipl_search.json`:
542 unieke PDF-hashes uit de UX-3B-index als referentie gebruikt, zonder de
eerdere extracties te herhalen. In de resterende archiefmappen zijn 0 nieuwe
PDF-hashes gevonden en in 8 KB-ZIP's 0 nieuwe PDF-hashes. De PDF-cache leverde
2 IPL-vermeldens op die al verwerkt waren en 1 niet-gematchte handleiding; de
62 Scribd-Markdownvermeldingen zijn tekstextracten zonder PDF. Conclusie:
**0 aanvullende IPL-PDF's**.

## 6. Publicatie per tekening via het bestaande rechtenregister

`scripts/ux3c_prepare_archive_publication.mjs` is standaard een dry-run en
werkt per afzonderlijke tekening:

```bash
# Dry-run (geen wijzigingen)
node scripts/ux3c_prepare_archive_publication.mjs --drawing-id ux3b-ipl-ms210-g-p8

# Pas uitvoeren na vastgestelde schriftelijke toestemming
node scripts/ux3c_prepare_archive_publication.mjs \
  --drawing-id ux3b-ipl-ms210-g-p8 --apply \
  --permission-reference "<schriftelijke referentie>" \
  --permission-date 2027-01-02 \
  --permission-evidence "<referentie of bewijs-URL>"
```

- `--apply` faalt zonder expliciete referentie, datum en bewijs;
- kopieert één lokaal voorbereid asset naar
  `public/assets/diagrams/archive/<drawing_id>.png`;
- voegt precies één `PUBLICATION_ALLOWED`-item toe aan het bestaande
  `data/diagram_rights_register.json` met `permission_reference`,
  `permission_date`, `permission_evidence`, lokale `asset_url`, modellen,
  secties en alleen bewezen hotspots (geen verzonnen geometrie);
- de bestaande resolver toont die tekening daarna via de bestaande
  gelicentieerde viewerbranch (niet als preview).

De echte productie-registerstand is ongewijzigd: `drawings: []` en
`public_artwork_published: 0`. De publicatieflow is getest met uitsluitend
tijdelijke fixtures (dry-run, weigering zonder toestemming, toestemming met
apply en resolverweergave). `public/assets/diagrams/archive/`, `output/ux3b/`
en `output/ux3c/` zijn gitignored zodat niet-vrijgegeven beeld buiten de
publieke website en GitHub blijft.

## 7. Tests en beperkingen

- `tests/ux3c_archive_visual_validation.test.js` (nieuw, opgenomen in
  `tests/run_current_production_tests.js`): validatiemetadata, resolverpoorten,
  galerij, aanvullende zoekactie/browserbewijs en publicatiefixture.
- `tests/ux3b_archive_diagram_recovery.test.js` controleert voorbereide
  bestanden lokaal wanneer de gitignored voorbereidingsmap aanwezig is en
  valideert in CI de vastgelegde metadata; geen lokaal beeld nodig in CI.
- `tests/ux3_exploded_parts_catalog.test.js` blijft groen.
- Beperkingen: schriftelijke toestemming ontbreekt nog, dus echte publicatie is
  geblokkeerd; 0 aanvullende IPL-PDF's gevonden; 0 technische tekeningen
  geïntegreerd na visuele controle; twee corrupte bron-PDF's blijven
  onleesbaar; screenshots en voorbereide beelden zijn lokaal en niet in GitHub.
