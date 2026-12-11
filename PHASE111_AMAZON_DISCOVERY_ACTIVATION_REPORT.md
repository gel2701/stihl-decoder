# Fase 111 — Amazon Discovery, Evidence Recovery & Affiliate Activation

Peildatum: 11 december 2026. Branch: `feature/phase111-amazon-activation`, vanaf `main` (`fb22f11`) met beide commits van PR #283 overgenomen. PR #283 zelf blijft ongemoeid.

## Uitkomst

| Meetpunt | Resultaat |
|---|---:|
| Bestaande Amazon-kandidaten onderzocht | 590 archiefhits; 590 unieke `(onderdeel, marktplaats, ASIN)`-combinaties |
| Voorlopige exacte titelmatches | 544 (338 NL, 206 DE), inclusief 14 al ACTIVE |
| Nieuwe unieke ASIN-kandidaten gevonden | 0 live; 0 aantoonbaar nieuw ten opzichte van bestaande caches (de 590 komen uit fase 110) |
| Kandidaten met aangevuld onafhankelijk ASIN-bewijs | 0 |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 0 |
| Nieuwe unieke onderdelen met Amazon-kooplink | 0 |
| Nieuwe eerste kooplinks Amazon + eBay | 0 |
| Extra GSC-modeldekking | MS 201: 0; MS 261: 0; MS 880: 0; FS 90: 0; MS 200: 0 |
| Overgebleven NEEDS_EVIDENCE | 576 unieke triples, inclusief 28 met conflicterend titelnummer |
| REJECTED met aantoonbare reden | 0: titelconflicten zijn signalen voor nader bewijs, geen definitief fysiek-productbewijs |
| Bestaande ACTIVE-aanbiedingen behouden | 3.446 (1.617 NL, 1.829 DE), registry niet aangepast; 14 komen ook voor in zoekhits |
| CI-status | PR #297: `quality-gate`, `node-contract-tests` (6/6 shards), `browser-e2e` en `trust-audit` geslaagd op `5ce071e` |
| PR-nummer | #297 |

## Verwerking en bewijsgrens

`node scripts/phase111_amazon_archive.mjs` levert reproduceerbaar `output/phase111_amazon/archived_candidates.json`. Elke kandidaat bevat genormaliseerd canoniek onderdeelnummer, markt, ASIN, titel, bronbestand, zoekstrategie, controledatum, bestaande registrystatus, historische mismatchcontrole, GTIN-controle indien aanwezig, operationele groep, bestaande lifecycle-status en ontbrekende bewijselementen. 590/590 onderdeelverwijzingen komen voor in de canonieke catalogus; 590 unieke triples betekent nul dubbele triples binnen deze twee bronbestanden. 544 exacte titels omvatten 530 nog niet ACTIVE triples; 28 andere titels bevatten een afwijkend 11-cijferig nummer; 14 niet-gesponsorde titels noemen het gezochte nummer niet; 4 hits zijn gesponsord. De 14 ALREADY_ACTIVE blijven ongemoeid.

Bestaande productchecks en eerdere registry- en bewijsarchieven zijn nagegaan. Geen nieuw onafhankelijk, verifieerbaar bewijs gevonden dat tegelijk **exacte ASIN, fabrikant, MPN en fysiek onderdeeltype** koppelt voor een nog niet actieve archiefkandidaat. Een zoekhit, productcheck, geldig GTIN, handleiding of zoek-URL is hiervoor onvoldoende. Daarom geen kandidaat doorgestuurd als geverifieerde aanbieding en geen registry gewijzigd. De 28 conflicterende titels blijven `CONFLICTING_EVIDENCE` binnen NEEDS_EVIDENCE; overige onbewezen kandidaten `ASIN_IDENTITY_UNVERIFIED`. Voorwaardelijke vervolgstap per kandidaat: onafhankelijke ASIN–MPN–product-identiteitsbron, producttype en merk controleren, vervolgens actuele Two-Gate-, marketplace-, verzending- en autorisatiepoorten doorlopen. Geen historische mismatch werd in deze zoekhits gevonden; dat is geen positieve verificatie.

PR #283 gebruikt alleen bestaande fase-110-data in een read-only proef. Voor live Omkar-verzameling en hergebruik is geen expliciete toestemming aangetoond. Creators API-probe is MOCK en levert geen geautoriseerde live feed. Daarom geen live Amazon-scraping, geen nieuwe live ontdekking en geen omzeiling van blokkades. Nieuwe activatie zou zonder onafhankelijk bewijs of verzend- en autorisatiecontrole de bestaande poorten schenden. Ook de actuele persistente eBay-productiestore is hier niet toegankelijk; zonder nieuwe Amazon-links is het aantal nieuwe eerste kooplinks zeker nul. Productie-zichtbaarheid van de bestaande 3.446 registry-ACTIVE-aanbiedingen is niet opnieuw live gemeten.

## Controles

`node --check scripts/phase111_amazon_archive.mjs`, `git diff --check`, `npm run test:gate`, `node --test tests/amazon_omkar_discovery_pilot.test.js` en een assert op archieftellingen en behoud van ACTIVE. Geen eBay-code of eBay-registers gewijzigd. Geen volledige lokale testsuite uitgevoerd.
