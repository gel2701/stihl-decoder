# Fase 111C — Amazon Evidence Breakthrough & Affiliate Activation

Peildatum: 12 december 2026. Afhankelijk van open PR #297 en gestapelde PR #301. Huidige basisregistry (branch-afhankelijke snapshot): 3.446 ACTIVE (NL 1.617, DE 1.829). Geen registry- of eBay-bestanden gewijzigd.

| Meetpunt | Resultaat |
|---|---:|
| Kandidaten verwerkt | 590 archieftriples; 530 nog niet ACTIVE exacte titelmatches |
| Exacte technische matches geaccepteerd | 27 triples, 19 unieke onderdelen (13 NL, 14 DE); uitsluitend technisch |
| Kandidaten met nieuw bewijs | 564 krijgen hergebruikt productcheckdossier ten opzichte van fase 111B-selectie; geen nieuwe live bron |
| Merkbevestigingen aangevuld | 549 niet-ACTIVE kandidaten met merk uit bestaand productcheckarchief |
| Onderdeeltypes bevestigd | 27 technische matches door bestaand typefilter; 123 typeconflictsignalen, niet automatisch definitief REJECTED |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 0 |
| Nieuwe unieke onderdelen met kooplink | 0 |
| Nieuwe eerste kooplinks Amazon + eBay | 0 |
| Extra GSC-modeldekking | MS 201: 0; MS 261: 0; MS 880: 0; FS 90: 0; MS 200: 0 |
| Nog ontbrekend onafhankelijk bewijs | 576 niet-ACTIVE triples volgens huidige Two-Gate-/quality-gate-eis |
| Ontbrekende marketplaceautorisatie | 576 zonder productieoffer voor exacte triple |
| Ontbrekend verzendbewijs | 203 DE-triples zonder vereiste bevestiging in registry; archiefbezorgtekst is niet actueel verzendbewijs |
| Overgebleven NEEDS_EVIDENCE | 576, inclusief 27 TECHNICAL_MATCH_ACCEPTED met activatieblokkade |
| Aantoonbaar onjuiste matches | 0 definitief vastgesteld; tegenstrijdige titels blijven onderzoekspunten |
| Bestaande correcte ACTIVE behouden | 3.446 (branch-snapshot; geen productieclaim) |
| CI-status | Handmatige officiële CI-run `49014614517` op PR #312-branch geslaagd (quality-gate, 6 shards + node-contract-tests, trust-audit, browser-e2e); verplichte PR-checks op `main` volgen na coördinatie van #297 en #301 |
| PR-nummer | #312 (gestapeld op #301) |

## Werkelijke bewijsverrijking

Fase 111B las uitsluitend `output/phase110_amazon/product_checks_amazon_{nl,de}.json`, waardoor het merendeel ten onrechte als zonder productcheck werd gemarkeerd. Deze batch hergebruikt bestaande `output/phase*/product_checks_amazon_{nl,de}.json` en kiest per ASIN/markt de meest recente `checked_at`. Alle 530 niet-actieve exacte titeltriples hebben daarmee een productcheck in een eerder archief; 27 doorstaan daarnaast de bestaande technische controle `AmazonCandidateMatcher.evaluateExactPartNumberListing` met `evaluateTechnicalFit95`, merkveld, historische mismatch- en GTIN-controle. De overige 503 exacte hits krijgen specifieke type-, kit-/multipack-, merk- of nummersignalen. Dossiers met bronbestand, datum, producttitel/omschrijving, beoordeling en afzonderlijke activatieblokkades staan in `output/phase111c_amazon/candidates.json` (gegenereerd met `node scripts/phase111b_amazon_review.mjs`). Eerdere fase-111B-uitvoer blijft ongewijzigd.

## Expliciet beleidsvoorstel — goedkeuring vereist

Technische match: exact canoniek STIHL-nummer in gecontroleerde Amazon-producttitel of -omschrijving kan `AMAZON_EXACT_PART_NUMBER_LISTING_EVIDENCE` opleveren wanneer merk, aftermarket/OEM, fysiek type, verpakking, conflicten, GTIN en HistoricalMismatches slagen. Geen tweede ASIN–MPN-bron nodig **voor technische classificatie**. Bewijsherkomst: ASIN-gebonden, gedateerde productcheck en rechtmatige verwervings-/hergebruikbasis blijven noodzakelijk; oude archieven bewijzen geen actuele aanbieding of levering. Affiliate-activatie: `AGENTS.md:20`, quality-gate-skill en `TwoGateVerifier.js:375-515,586-613` vereisen nog onafhankelijke externe exacte ASIN-productcorroboratie; `VerifiedOfferRegistry.js:246-319` eist daarnaast Two-Gate, DE-leveringsbewijs en productieautorisatie. Voorstel aan repository-eigenaar: beoordeel expliciet of onafhankelijk ASIN-bewijs voor ACTIVE mag worden vervangen door een geautoriseerde, actuele Amazon-productpagina plus onafhankelijke technische onderdeel-/MPN-onderbouwing, zonder component-, merk-, verzending- of autorisatiepoorten te verzwakken. Bij goedkeuring moeten `AGENTS.md`, quality-gate-skill, `TwoGateVerifier` en regressiecontracten samen worden aangepast, met expliciete datarechten. Tot die beslissing geen activatie op titelbewijs alleen.

Geen geautoriseerde live Amazon API/feed of expliciete scrapingrechten aangetoond. Bestaande archiefchecks geven geen onafhankelijke exacte ASIN-identiteitsbron of actuele autorisatie. Daarom geen kandidaat volledig toegelaten door productieactivatie-engine; alle 3.446 bestaande ACTIVE-records behouden. Geen claims van live koopknoppen of nieuwe GSC-dekking zonder activatie.

Tests: `node tests/phase65_candidate_matcher.test.js`, `npm run test:gate`, `node --check` op gewijzigde scripts, `git diff --check`. PR-keten: #297 eerst door releasecoördinator; #301 daarna; 111C pas vervolgens met verplichte CI tegen actuele `main` en live rooktest bij merge.
