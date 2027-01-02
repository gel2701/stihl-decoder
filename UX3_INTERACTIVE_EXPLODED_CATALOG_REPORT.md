# UX-3 — Interactive Exploded Parts Catalog

**Datum:** 2027-01-02 (UTC)
**Branch:** `freebuff/ux3-exploded-catalog`
**Status:** gemerged (PR #624, squash `ce05f70a`) en op productie gevalideerd (live `2027-01-02T12:50:58.563Z`, commit `ce05f70a`, database connected/persistent, schema 4).

## 0. Samenvatting

- **Echte technische tekeningen:** de bronneninventarisatie bevestigt opnieuw dat 0 officiële of derde-partij explosietekeningen mogen worden gepubliceerd. Geen enkele tekening is gekopieerd, ingesloten of gehotlinkt. De archieven op de werkstationlocatie en de private kennisbank zijn vanuit deze cloudomgeving niet leesbaar (`ACCESS_UNAVAILABLE`, `WINDOWS_PATH_NOT_MOUNTED`); de bestaande audits (Phase 77A/77B, 61D, UX-1B) zijn hergebruikt in plaats van opnieuw gedownload.
- **Nieuwe opbrengst — geverifieerde bronverwijzingen:** voor **15 modellen** (alle 10 UX-3-prioriteitsmodellen + 5 actuele GSC-prioriteiten) zijn **267 bronpagina's** live gecontroleerd (267/267 HTTP 200) en vastgelegd in `data/diagram_rights_register.json`. Dat levert **254 geverifieerde externe tekeningverwijzingen** op, waarvan **192 met bewezen positiekoppelingen**: **5.282 bronposities gecontroleerd, 2.889 exact gelijk aan onze catalogusposities, 4.234 onderdeelnummers gedeeld**. De knop **"Bekijk technische onderdelentekening"** opent de specifieke bronpagina per machinegroep; onze eigen onderdelenlijst en koopopties blijven staan.
- **Viewer uitgebreid:** volledig scherm (Fullscreen API + CSS-fallback), uitvoeringskeuze in de viewer (NL/DE), klikbare posities met highlight, **bijbehorende onderdelenlijst**, zoom/verschuiven/pinch, NL/DE-benamingen en een **licentietak** die een echte tekening alleen toont bij `PUBLICATION_ALLOWED` + vastgelegde toestemming + lokaal asset + hotspots die exact op geverifieerde catalogusposities vallen. Die tak is getest met een fixture; in productie staat hij op 0 tekeningen.
- **Rechtenregister:** per tekening bron, rechthebbende, model, variant, machinegroep, publicatiestatus, positiekoppelingen en toestemming/licentie. Concept-toestemmingsverzoeken staan in `docs/UX3_PERMISSION_REQUESTS.md` (STIHL, ARI PartStream/DataSmart en de dealerwebshops). **Geen betaalde licentie afgesloten.**
- **Commerciële integratie:** compacte koopcomponent uit UX-2A/2C ongewijzigd; koopknoppen worden nog steeds uit de bestaande server-rij gekloond. Geen wijziging aan matchingregels, Two-Gate, tags, ACTIVE-aanbiedingen of eBay API-verbruik (0 calls).
- **Invarianten:** 18.480 canonieke onderdelen, 181.394 fitments, ≥843 indexeerbare onderdelen en ≥1.024 sitemap-URL's behouden.

## 1. Bronnen en rechten (binnen + archieven)

| Bron | Bevinding | Publicatiestatus |
| --- | --- | --- |
| `stihl_models_documentation_archive.zip`, `stihl_models_full_documentation_archive.zip`, `stihl_archive_official_documentation(_v2).zip`, `stihl_gardenhirespares_chainsaws_archive.zip`, `stihlusa_semantic_archive.zip` | Niet in deze cloud-checkout; werkstation/knowledge bank is `ACCESS_UNAVAILABLE` (`WINDOWS_PATH_NOT_MOUNTED`). Eerdere audits (Phase 77A/77B) gebruikten de metadata: 2.582 documenten, geen licentie per bestand. | `RIGHTS_UNKNOWN` / niet lokaal beschikbaar |
| `data/parts_model_configurations.json` (GHS) | 3.143 configuratieregels, 2.377 met diagram-URL, 2.376 unieke URL's. Geen publicatierecht; bronpagina's geven hier Cloudflare 403 en zijn daarom **niet** als geverifieerde verwijzing opgenomen. | `RIGHTS_UNKNOWN`, metadata-only |
| Bestaande databases/audits | 18.480 onderdelen, 181.394 fitments, 173.475 fitmentrijen met positie, 16.934 unieke onderdelen met positie. 534 viewer-weergaven / 342 modellen / 59.112 positiekoppelingen (alle weergaven) uit UX-1B-audit. | eigen data |

## 2. Externe bronnen — onderzoek en voorstellen

| Site | Tekeningen/tekst | Toegang | Rechten (aangetoond) | UX-3-gebruik |
| --- | --- | --- | --- | --- |
| [Keizers.nu](https://keizers.nu/pages/onderdelen/stihl-ms-260) | 16–36 assemblepagina's per model met positietabel en "Klik op een positienummer in de tekening"; tekening zelf achter zakelijk account | Openbaar (positietabel); tekening deels account | Geen expliciete hergebruiklicentie gevonden | **Primaire NL-bron** voor 8 prioriteits- en 5 GSC-modellen; 262 pagina's live geverifieerd |
| [Van Kats](https://www.vankats.nl/parts-ms260/ms-260-benzine-kettingzaag-onderdelen.html) | Per model één pagina met alle onderdeelgroepen en positietabellen | Openbaar | Algemene voorwaarden art. 3: schriftelijke toestemming vereist | Aanvullende NL-verwijzing voor MS 170 en MS 260 (2 pagina's geverifieerd) |
| [DIY Spare Parts](https://www.diyspareparts.com/parts/stihl/diagrams/ms260/) (Vision Spares Ltd) | Diagramindex + assemblepagina's met positietabel; aparte indices voor o.a. MS 192 (T / TC-E) en TS 360 | Openbaar | Terms art. 2: IE-rechten bij Vision Spares/rechthebbenden | **Primaire bron** voor MS 192 (T + machine-index) en TS 360; 3 pagina's geverifieerd |
| [L&S Engineers](https://www.lsengineers.co.uk/stihl-ms260-chainsaw-spare-parts.html) | 17 diagramgroepen; volledige STIHL-tekeningen alleen voor trade-account | Deels login | Terms clausule 11: schriftelijke toestemming vereist | Niet als publieke verwijzing opgenomen; toestemmingsverzoek voorbereid |
| [Motoruf](https://www.motoruf.de/n/ersatzteillisten.html?id=700579) | Assemblelijsten; MS 260-pagina toont geen ingesloten tekening | Openbaar | Impressum: reproductie verboden zonder toestemming | Niet als tekeningverwijzing opgenomen; toestemmingsverzoek voorbereid |
| [ARI PartStream / DataSmart](https://arinet.com/outdoorpower/ecatalogs/) | PartStream = dealer-weblookup met tekeningen/posities; DataSmart = maandelijkse datafeed met "assembly drawings, associated parts lists" | Dealer/contract | IntelliDealer: licentie feature 6421 + ARI API-key; publiek niet bevestigd dat STIHL met sublicentierecht is inbegrepen | Commerciële route: schriftelijke bevestiging + offerte opvragen (bijlage B); niet gebruikt zonder toestemming eigenaar |
| [STIHL Workshop Manager](https://www.stihl.co.uk/en/professional/digital-solutions/workshop-manager) | Betaald, gelicenseerd programma met exploded views/repair manuals via SSC | Betaalde licentie voor werkplaatsen | Geen embed-API/publicatierecht; STIHL-voorwaarden verbieden commercieel hergebruik zonder licentie | Officiële route: schriftelijk toestemmingsverzoek (bijlage A); geen betaalde licentie zonder eigenaar |

**Conclusie:** publieke beschikbaarheid is geen toestemming. Voor 0 tekeningen bestaat publicatierecht. De werkende route is de geverifieerde bronverwijzing; de licentietak staat klaar voor wanneer toestemming wordt verkregen.

## 3. Interactieve tekeningviewer (`src/components/PartsDiagramViewer.js`)

- **Volledig scherm:** knop `Volledig scherm` / `Vollbild` (`data-diagram-fullscreen`), gebruikt de Fullscreen API met CSS-fallback (`diagram-fullscreen`) en Escape-sluiting. Stage groeit naar de viewport.
- **Uitvoeringskeuze:** `data-diagram-variant-nav` binnen de viewer (basisuitvoering + gedocumenteerde varianten), NL/DE, behoudt de gekozen sectie/uitvoering in de URL.
- **Machinegroep:** bestaande sectienavigatie (NL/DE vertaald via `PartSectionLabels.js`).
- **Klikbare posities + highlight:** bestaande nodes plus actieve highlight (`diagram-node-active`); positieklik vult het paneel met naam, OEM-nummer, compatibiliteit, vervangingsnummer en gekloonde koopcomponent.
- **Bijbehorende onderdelenlijst:** scrollbare lijst (`data-diagram-part-list`) met positie, OEM-nummer en benaming; klik selecteert dezelfde positie en highlight de node/rij. Zonder JS zijn het gewone ankers naar de onderdeelrij.
- **Zoom/verschuiven/pinch:** bestaande bediening behouden; touch-actie alleen op het stage.
- **Licentietekening:** `data-diagram-has-licensed-drawing`; rendert een lokale `<img>` alleen bij `PUBLICATION_ALLOWED` + `permission_reference` + lokaal asset en plaatst hotspots alleen op exact geverifieerde `positie + onderdeelnummer`-combinaties die in de getoonde sectie bestaan. Ongeldige/buiten-bereik-hotspots en externe assets worden geweigerd (test UX-3.6).
- **Bronverwijzing:** knop **"Bekijk technische onderdelentekening ↗"** (`data-diagram-source-link`, `target="_blank"`, `rel="noopener noreferrer nofollow"`), bronregel met bronnaam, machinegroep en verificatiedatum, en een uitklapbare lijst met alle geverifieerde groepen. Geen afbeelding, geen hotlink.

## 4. Bronverwijzing als tussenoplossing

- Alleen pagina's met `verification_status: VERIFIED_*` en HTTP 200 worden getoond.
- Variantbinding is strikt: een basisverwijzing wordt nooit als bewijs voor een andere uitvoering getoond (bijv. MS 260 C-B toont de basisverwijzing niet). MS 192 T koppelt aan `diagrams/ms192-t` met 11 groepen; MS 192 C-E aan de geverifieerde MS 192-machine-index.
- Positiekoppelingen worden bij elke paginering opnieuw berekend tegen de werkelijk getoonde sectie (aantal overeenkomende posities in de notitie).
- Onze eigen onderdelenlijst, koopopties en zoekfunctie blijven volledig behouden.

## 5. Gefaseerde uitrol

| Groep | Modellen | Interactieve viewer | Geverifieerde bronverwijzing |
| --- | --- | --- | --- |
| UX-3 prioriteit | MS 170, MS 180, MS 192, MS 211, MS 260, MS 261, FS 55, FS 65, FS 85, TS 360 | Alle 10 (MS 192 via varianten C-E/T; basis toont variantkeuze) | Alle 10 |
| Actuele GSC-prioriteit | MS 210, MS 440, MS 362, BR 600, MS 880 | Alle 5 | Alle 5 |
| Overige modellen | alle 253 basis + variantweergaven (342 modellen totaal) | Bestaande viewer blijft op alle 534 weergaven | Nog geen geverifieerde bronpagina; register is uitbreidbaar per model |

## 6. Rechten- en bronregister

Bestand: `data/diagram_rights_register.json` (schema `ux3-diagram-rights-register-v1`), gebouwd door `scripts/ux3_build_diagram_register.mjs`, verificatiebewijs in `output/ux3/source_verification.json`, meting in `output/ux3/diagram_catalog_validation.json`.

Per verwijzing vastgelegd: `drawing_id`, bron (`source_id`, `source_name`, `source_url`), rechthebbende, model + canoniek model-id, `variant_key`, `machine_group`, `publication_status`, `permission_status`, `licence`, `reuse_decision`, verificatiestatus + datum, bronposities, gematchte catalogusposities/-onderdelen, `catalog_section_key`, `catalog_section_name` en `position_binding`. `drawings` is leeg zolang geen toestemming bestaat.

**Kerncijfers (`output/ux3/diagram_catalog_validation.json`, snapshot vóór deploy):**

| Maat | Waarde |
| --- | ---: |
| Modellen met echte gelicenseerde tekeningen | **0** |
| Geregistreerde licentietekeningen | 0 |
| Geverifieerde bronpagina's gecontroleerd / OK | **267 / 267** |
| Geverifieerde externe verwijzingen (waarvan met tekening) | **254** (254) |
| Modellen met bruikbare externe bronverwijzingen | **15** (10 prioriteit + 5 GSC) |
| Bronposities gecontroleerd / exact gelijk aan cataloguspositie | **5.282 / 2.889** |
| Gedeelde onderdeelnummers bron ↔ catalogus | 4.234 |
| Verwijzingen met bewezen positiebinding | 192 |
| Bestaande viewer: weergaven / modellen / positiekoppelingen (alle weergaven) | 534 / 342 / **59.112** |
| Bestaande viewer basisweergave: modellen / secties / koppelingen | 253 / 845 / 43.431 |
| Variant-resolutie afwijkingen (UX-1B-audit) | **0** |
| Onderdelen met directe koopmogelijkheid (productiesnapshot vóór deploy) | **9.178** uniek / 25.345 ACTIVE |
| Koopbare onderdelen in de geverifieerde bronpositieset | 1.780 |
| Resterende licentieblokkades (bronnen) | **8** |

## 7. Commerciële integratie

- `PartsDiagramViewer` klonst koopknoppen nog steeds uit `[data-diagram-part-buy]`; geen tweede aanbiedingsengine of extra koopknoppen.
- De compacte koopcomponent (`prepareCompactBuyOptions`/`countCompactBuyOptions`) is niet gewijzigd; tellingen en toelichting uit UX-2C blijven.
- Geen wijziging aan `Two-Gate`, matchingregels, affiliate-tags (`srihldecoder2-21` / `srihldecode00-21`), Bol-parameters (`s=1573864`, `f=TXL`), ACTIVE-aanbiedingen of eBay API-verbruik (0 calls).

## 8. Validatie en release

- **Lokale gerichte checks:** `node tests/ux3_exploded_parts_catalog.test.js` 8/8; `ux1` 12/12; `ux1b` 9/9; `ux2` 9/9; `ux2c` groen; `phase61d_diagram_honesty` groen; `de_international_parity` 8/8; `de6_international_seo` groen; `npm run test:gate` groen; `node --check` en `git diff --check` groen.
- **CI en merge:** PR [#624](https://github.com/gel2701/stihl-decoder/pull/624), head `040addbc`, CI run `53298904879` **10/10 groen** (`quality-gate`, 6× `node-contract-shard`, `node-contract-tests` incl. UX-3, `browser-e2e`, `trust-audit`). Eerste run (head `0e8d4586`) faalde alleen op shard 2: de nieuwe viewersource-/onderdeellijstknoppen gebruikten `min-h-[36px]`/`min-h-[32px]`, waardoor de bestaande DE-6 44px-touchtargettest op MS 170 faalde. Herstel in `040addbc`: alle nieuwe bedieningselementen op `min-h-[44px]`, zonder de test aan te passen. Squash-merge `ce05f70aa893cd55493d276f70bb6ea6e2169eea` op 2027-01-02; geen Codex Review.
- **Productie live:** `2027-01-02T12:50:58.563Z`, `/api/version` commit `ce05f70a`, environment `production`, database connected/persistent, path `persistent_disk`, schema 4.
- **Cloudbrowser-productievalidatie (NL/DE, desktop 1366 + mobiel 390):** 12 paginacontroles op 6 URL's — NL MS 260 basis en `?variant=c_b`, MS 192 `?variant=t`, TS 360, MS 170 en DE MS 260: **12/12 HTTP 200, 0 page errors, 0 horizontale overflow, 0 ingesloten tekeningen**. Per pagina: bronknop met verwachte tekst (NL "Bekijk technische onderdelentekening ↗", DE "Technische Explosionszeichnung ansehen ↗"), juiste geverifieerde bronhost, `target="_blank"`, `rel="noopener noreferrer nofollow"`, bronnotitie met verificatiedatum, positieklik highlight 1 node en vult de compacte koopcomponent (3–8 gekloonde knoppen), fullscreen native (`aria-pressed` true → false), NL/DE-labels en uitvoeringskeuze met juiste `aria-current`. MS 260 C-B toont bewust **geen** bronlink (strikte variantscope). MS 192 T toont 11 bron Groepen, TS 360 12, MS 170 17 alternatieven. Geen affiliatelinks of bronlinks aangeklikt; analytics/telemetry 48 requests op 204 gezet; 0 eBay API-calls.
- **Koopbaarheid vóór → na deploy:** 9.178 uniek / 25.345 ACTIVE (NL 7.805, DE 6.176; Amazon 8.380, eBay 16.738, Bol 227) → **ongewijzigd, 0 verlies** (`output/ux3/production_buyable_before.json` en `output/ux3/production_buyable_after.json`). Post-deploy catalogusvalidatie opnieuw gedraaid met de after-snapshot: 0 licentietekeningen, 254 externe verwijzingen, 15 modellen, 2.889 positiebindingen, 9.178 koopbare onderdelen, 8 licentieblokkades; invarianten 18.480 onderdelen / 181.394 fitments / 843 indexeerbaar / 1.024 sitemap-URL's behouden.
- **`de4_production_verification`:** 52/62, uitsluitend door bestaande productiestatus: de Duitse indexatiegate staat open (DE-pagina's indexeerbaar, 3.812 DE-URL's in sitemap) terwijl het script de gesloten gate verwacht. UX-3 wijzigt geen SEO, indexatie of sitemap; dit is geen regressie van deze wijziging.
- **Bewijs:** `output/ux3/production_validation.json`, `output/ux3/diagram_catalog_validation.json`, `output/ux3/source_verification.json`, `output/ux3/production_buyable_before.json`, `output/ux3/production_buyable_after.json`, screenshots `output/ux3/screenshots/nl-ms260-desktop.png` en `de-ms260-mobile.png`.

## 9. Resterende blokkades en vervolg

1. **Publicatierecht tekeningen:** 0 tekeningen publiceerbaar. Verstuur de verzoeken in `docs/UX3_PERMISSION_REQUESTS.md`; leg antwoorden vast in het register. Geen betaalde licentie zonder eigenaar.
2. **GHS-verificatie:** 2.376 metadata-URL's konden hier niet worden geverifieerd (Cloudflare 403). Na toegang en toestemming als externe verwijzing toevoegen.
3. **Uitbreiding naar meer modellen:** dezelfde Keizers/DIY-verificatie kan worden herhaald voor de overige modellen; de viewer en het register zijn al geschikt voor alle 534 weergaven.
4. **Variantgebonden bronnen:** voor uitvoeringen zoals MS 260 C-B bestaat nog geen specifieke bronpagina; de verwijzing blijft daar bewust verborgen tot een passende pagina is geverifieerd.
