# Fase 112 — Amazon New Product Discovery Engine

Peildatum: 13 december 2026. PR #283, #297, #301 en #312 staan open; deze wijziging is gestapeld op #312. Geen productieclaim op basis van repository-snapshot.

| Meetpunt | Resultaat |
|---|---:|
| Onderdelen geselecteerd | 500 canonieke onderdelen zonder Amazon/eBay ACTIVE in repo-snapshot en zonder eerdere zoekcache in beide markten |
| Onderdelen daadwerkelijk doorzocht | 0: geen geautoriseerde werkende live bron vastgesteld |
| Nieuwe live zoekopdrachten | 0 |
| Gevonden productvermeldingen | 0 nieuwe |
| Unieke ASIN's | 0 nieuwe |
| **Werkelijk nieuwe ASIN's** | **0** |
| Nieuwe onderdeel-ASIN-combinaties | 0 |
| Nieuwe technische productmatches | 0 |
| Kandidaten met aangevuld bewijs | 0 nieuwe (27 uit Fase 111C blijven aparte voorraad) |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 0 |
| Nieuwe unieke onderdelen met kooplink | 0 |
| Nieuwe eerste kooplinks Amazon + eBay | 0 |
| Extra GSC-modeldekking | MS 201: 0; MS 261: 0; MS 880: 0; FS 90: 0; MS 200: 0 |
| Nog te verifiëren kandidaten | 0 nieuwe; bestaande 27 technisch passende uit Fase 111C apart |
| Geblokkeerde gegevensbronnen | Creators API NL/DE: credentials/tags lokaal afwezig; Omkar: verwervings-/hergebruikrechten niet aangetoond; toegestane feed: niet beschikbaar |
| Aantal daadwerkelijk gebruikte gegevensbronnen | 0 live; repositorycatalogus, fitments, GSC-queue, Amazon/eBay-registers en oude caches alleen voor selectie/deduplicatie |
| CI-status | Handmatige officiële CI-run `49038358460` op branch geslaagd (quality-gate, node-contract-tests 6/6, trust-audit, browser-e2e); verplichte main-PR-checks volgen na releasecoördinatie |
| PR-nummer | #318, gestapeld op #312 |

## Uitvoering en grenzen

`node scripts/phase112_amazon_discovery.mjs` selecteerde 500 onderdelen uit 18.480 canonieke parts. Repo-snapshot toont 13.724 onderdelen zonder Amazon/eBay ACTIVE; persistente eBay-productiestore is hier niet toegankelijk, dus gecombineerde live dekking onbevestigd. Zoekcache-sleutels (ook lege zoekresultaten) sluiten eerder gezochte onderdelen uit: 9.447 NL, 10.128 DE. Selectie heeft 27 onderdelen met vastgelegde relaties in canonieke fitmentshards tot de vijf gevraagde prioriteitsmodellen (MS 880: 3, FS 90: 24). Overige 473 vullen de 500 met ondoorzochte canonieke onderdelen; oudere Wave-6-GSC-scores worden alleen voor secundaire sortering gebruikt. Modelcompatibiliteit is niet uit titels afgeleid.

`output/phase112_amazon_discovery/selected_500.json` bevat zoekstrategieën per onderdeel; `batch.json` registreert 1.000 markt-/onderdeelposities als `SOURCE_UNAVAILABLE`, elk met nul zoekacties. `new_candidates.json` bevat terecht lege lijst. Adapter `AmazonDiscoveryAdapter` gebruikt bestaande officiële Creators-client/transport; geen nieuwe affiliate-engine. Preflight `node scripts/phase67_creators_probe.mjs --marketplace amazon.nl --preflight` en overeenkomstige DE-oproep retourneerden `MISSING_ENV` voor client-ID, client-secret, credential-version en marktspecifieke tag. Alleen variabelenamen zijn vastgelegd, geen secrets. Omkar-proef is geen rechtsgrond voor Amazon-scraping; live modus is niet gebruikt. Geen productfeed of goedgekeurd verwervingscontract gevonden. Daarom kon geen van 500 onderdelen werkelijk nieuw worden gezocht; prestatiedoel 100 nieuwe ASINs niet gehaald.

De adapter is read-only en geeft uitsluitend `CANDIDATES_UNVERIFIED` terug na geldige officiële API-response. Er is geen activeringspoging zonder nieuwe kandidaten en geen versoepeling van Two-Gate. Bestaande ACTIVE behouden: 3.446 Amazon-aanbiedingen in branch-snapshot (1.617 NL, 1.829 DE), productie kan intussen afwijken. Geen eBay-bestanden gewijzigd.

**Concrete volgende stap:** eigenaar bevestigt geldige Creators API-toegang voor NL/DE, datarechten en batchquotum (of levert contractueel toegestane productfeed). Daarna vooraf ingestelde 500-delige voorraad met limiet, hervatcheckpoint en offline ASIN-deduplicatie afwerken; 500 × 2 markten vereist meer dan probe-budget van vijf calls per client. Zonder die bevestigingen niet opnieuw beginnen met ongeautoriseerde Omkar-ophaalacties. Voor grotere batches 1.000/2.500/5.000: persistent dagquotum, opdrachtbudget, live toestemming en backoff zijn voorwaarden, niet impliciet vrijgegeven.

Gerichte tests: `node --test tests/amazon_omkar_discovery_pilot.test.js`, `node --check` op gewijzigde JavaScriptbestanden, `npm run test:gate`, `git diff --check`. PR-keten en merge uitsluitend via releasecoördinator; volledige verplichte CI tegen actuele `main` na verwerking eerdere PR's.
