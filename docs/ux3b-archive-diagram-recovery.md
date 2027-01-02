# UX-3B — Archive-first diagram recovery

Lokale STIHL-documentatiearchieven zijn als primaire bron verwerkt. Alle
gevonden afbeeldingen zijn lokaal voorbereid; er is niets gepubliceerd en er
zijn geen publicatierechten als bevestigd geregistreerd.

## Uitkomst

| Fase | Aantal |
| --- | ---: |
| Unieke PDF's gevonden (SHA-256 gedupliceerd) | 542 |
| PDF's daadwerkelijk geopend en verwerkt | 540 |
| Niet te openen PDF's (corrupt, geregistreerd in rapport) | 2 |
| Pagina's verwerkt | 18.847 |
| Afbeeldingen geëxtraheerd | 40.527 |
| — exploded views | 38 |
| — technische detailtekeningen | 17.311 |
| — algemene illustraties (onderscheiden, niet gekoppeld) | 23.178 |
| — ingebedde vectorillustraties | 37.859 |
| — ingebedde rasterillustraties | 2.668 |
| Afbeeldingen gekoppeld aan model, machinegroep en bewezen onderdeelnummers | 314 |
| — exploded views | 38 |
| — technische detailtekeningen | 276 |
| Afbeeldingen lokaal voorbereid (`output/ux3b/prepared/archive/`) | 137 |
| — exploded views | 38 |
| — technische detailtekeningen | 99 |
| Afbeeldingen gepubliceerd | **0** |
| Unieke bewezen onderdeelnummers gekoppeld | 504 |
| Unieke modellen met gekoppelde/voorbereide tekening | 60 |
| Unieke machinegroepen gekoppeld | 82 |
| Hotspots met echte calloutcoördinaten | 414 |
| Bewezen IPL-onderdeelkoppelingen (model + positie) | 1.095 |

De 38 exploded views komen uit drie echte STIHL illustrated parts lists:

- `stihl_ms-210_ms-230_ms-250.ipl.pdf` — 16 vector-illustraties (MS 210, MS 230, MS 250); PDF-tekstcallouts.
- `stihl_ms-341.ipl.pdf` — 13 ingebedde rasterillustraties (MS 341); OCR-bevestigde callouts.
- `stihl_ms-180.vald.ipl.pdf` — 9 ingebedde rasterillustraties (MS 180); OCR-bevestigde callouts.

De 99 voorbereide technische detailtekeningen dekken alle 60 modellen met een
bewezen koppeling (minstens één voorbereide tekening per geschikt model, geen
beperking tot drie modellen).

## Rechten en invarianten

- Alle kandidaten staan in `data/archive_diagram_candidates.json` met status
  `PREPARED_LOCAL_ONLY`, `publication_status: PUBLICATION_RESTRICTED`,
  `permission_status: NOT_REQUESTED`, `permission_reference: null` en
  `published: false`.
- `data/diagram_rights_register.json` is niet gewijzigd en bevat nog steeds
  `drawings: []`; de bestaande UX-3-rechtenlogica is leidend.
- Geen hotlinks. Alle voorbereide assets staan lokaal onder
  `output/ux3b/prepared/archive/` (gitignored, niet onder `public/`).
- Geen verzonnen geometrie. Hotspots komen alleen uit PDF-tekstcallouts of
  OCR-bevestigde cijfers en alleen als het onderdeel een bewezen catalogus-
  fitment met een geldige cataloguspositie heeft.
- Vier exploded views hebben geen bevestigde hotspotcoördinaten (MS 210 Quick
  tensioner, MS 210 Carburetor WT-215/WT-286, MS 180 Handle frame/Tools,
  MS 341 Tools): de viewer valt daar terug op de bewezen onderdelenlijst.
- Technische detailtekeningen krijgen geen hotspots. Na de visuele controle in
  UX-3C zijn alle 99 als instructie-/onderhoudsillustratie, onderdelenlijst,
  tekstfragment of foto beoordeeld en niet in de viewer geïntegreerd; zie
  `docs/ux3c-archive-diagram-visual-validation.md`. Ze blijven lokaal in het
  UX-3B-register staan.
- Variantrijen voor MS 341-Z (3 rijen) zijn vastgelegd maar niet aan de basis
  MS 341 gekoppeld.
- Twee corrupte PDF's (`Small air-cooled engines service manual.pdf`,
  `String trimmer and blower _ service manual.pdf`) zijn expliciet als
  scannerfout vastgelegd in `output/ux3b/archive_recovery_report.json`.

## Lokale preview in de bestaande viewer

De bestaande interactieve viewer (`src/components/PartsDiagramViewer.js`),
resolver (`src/parts/DiagramSourceRegister.js`) en serverroute zijn uitgebreid
met een expliciet gegate lokale preview:

```bash
UX3B_LOCAL_ARCHIVE_PREVIEW=1 PORT=3517 NODE_ENV=test node server.js
# open http://127.0.0.1:3517/kettingzagen/ms-210/onderdelen/
```

- Zonder `UX3B_LOCAL_ARCHIVE_PREVIEW=1` (en altijd bij `NODE_ENV=production`)
  geeft `/archive-preview/...` 404 en rendert de viewer geen archiefbeeld.
- Met de flag toont de viewer de lokaal voorbereide tekening met de bestaande
  zoom, pan, fullscreen, hotspots, onderdelenlijst en compacte koopopties,
  voorzien van de amber melding "Lokale archiefpreview — niet gepubliceerd".
- Publicatie blijft alleen mogelijk via de bestaande strengere route: een
  goedgekeurde tekening met `PUBLICATION_ALLOWED`, `permission_reference` en
  lokaal `/assets/...` in `data/diagram_rights_register.json`.

## Herhaalbaarheid

```bash
# Vereist PyMuPDF (pip install pymupdf) en Node met de bestaande
# tesseract.js + @tesseract.js-data/eng dependencies.
python scripts/ux3b_archive_diagram_recovery.py --ocr --max-technical-assets 500
node tests/ux3b_archive_diagram_recovery.test.js
```

De scanner gebruikt de lokale knowledge-bank-databases
(`stihl_local_library.db`, `stihl_manuel_service_documentation.db`), de
workstation-archieven (`D:/Downloads/Manuel Service`, `D:/Downloads/Stihl
library`, `D:/Downloads/stihl`) en de knowledge-bank-archiefdownloads.
OCR draait via `scripts/ux3b_ocr_callouts.mjs`; de lokale run gebruikte de
tijdelijke tesseract-installatie via `UX3B_TESSERACT_MODULE` en
`UX3B_TESSERACT_LANG_PATH` (zie script).
