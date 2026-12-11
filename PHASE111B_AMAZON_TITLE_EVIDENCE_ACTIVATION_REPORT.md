# Fase 111B — Amazon Title & Description Evidence Activation

Peildatum: 11 december 2026. Afhankelijk van open PR #297; aparte featurebranch vanaf diens head, niet vanaf productie-`main`. Geen live Amazon-ophaalrun of registry-mutatie.

| Meetpunt | Resultaat |
|---|---:|
| Kandidaten opnieuw beoordeeld | 590 unieke triples; 530 nog niet ACTIVE exacte titelmatches |
| Exacte titel-/omschrijvingmatches | 544 voorlopige exacte titelmatches, waarvan 14 reeds ACTIVE; 0 aantoonbaar nieuwe omschrijvingsmatches met toegestane productpagina |
| Technische matches geaccepteerd | 0 uit archief; synthetische regressie bewijst dat route OEM- en aftermarketmatches technisch kan herkennen |
| Afgewezen door onderdeeltypeconflict | 0 definitief; 70 listings tonen kit-signaal zonder kit in catalogus, maar missen productpagina- en merkbevestiging |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 0 |
| Nieuwe unieke onderdelen met kooplink | 0 |
| Nieuwe eerste kooplinks Amazon + eBay | 0 |
| Technisch passend maar activatie geblokkeerd | 0 bewezen uit archief; 576 missen Two-Gate-/autorisatiebewijs |
| Overgebleven NEEDS_EVIDENCE | 576; 574 missen controleerbare productpagina én merk, 203 missen DE-leveringsbewijs; redenen kunnen overlappen |
| Bestaande ACTIVE behouden | 3.446 (1.617 NL, 1.829 DE), registry ongewijzigd |
| Verklaring verschil van 18 ACTIVE | Fase 110: 3.464; Wave 5: +16; Wave 6: −77 onjuiste matches en +25; Wave 7: +18; saldo 3.446 |
| CI-status | Handmatige officiële CI-run `48890460743` op PR #301-branch geslaagd (quality-gate, 6 shards + node-contract-tests, trust-audit, browser-e2e); verplichte PR-checks op `main` volgen na coördinatie van #297 |
| PR-nummer | #301 (gestapeld op #297) |

## Bewijsroutes en beleidsgrens

`AmazonCandidateMatcher.evaluateExactPartNumberListing` kent `AMAZON_EXACT_PART_NUMBER_LISTING_EVIDENCE` als **technische** route. Numerieke schrijfwijzen met spaties/koppeltekens, beschrijving, canoniek onderdeel, ASIN, marketplace, apart merkveld, producttype, kit/multipack, GTIN, historische mismatches en herleidbaar productpagina-archief tellen mee. Geslaagde technische match is geen `VERIFIED`/`ACTIVE`; bestaande `TwoGateVerifier`, `AmazonProductionOfferContract` en `VerifiedOfferRegistry` blijven ongewijzigd. `AGENTS.md:20` en quality-gate-skill verplichten onafhankelijke externe exacte ASIN-identiteitscorroboratie voor ACTIVE. Beleidswijziging vergt expliciete goedkeuring via repository- en releaseprocedure; titel/omschrijving alleen is hiervoor niet genoeg.

`output/phase111b_amazon/candidates.json` legt methode, aangeboden merk/type, technische uitkomst, bron en afzonderlijke activatieblokkades per kandidaat vast. Fase-110-zoektitels zijn geen controleerbaar productpagina-archief: slechts twee van 590 triples hebben een productcheck in de fase-110-bestanden, en geen van die twee toont juiste canonieke identiteit. Daarom geen van de 530 exacte zoekhits als technisch bewezen bestempeld; geen 576 generiek afgewezen, maar precies geclassificeerd als nog onvoldoende controleerbaar. Productbeschrijvingen zonder aangetoonde geautoriseerde herkomst zijn niet opgewaardeerd. Geen live scraping zonder verwervings-/hergebruikrechten. Geen onjuiste oude aanbieding hersteld.

Het ACTIVE-verschil betreft verschillende snapshots, geen 18 verdwenen records. Vergelijking `f968900` met huidige registry: 77 eerdere ACTIVE-triples bestaan nog als `INCORRECT_MATCH_CONFIRMED`; 59 andere ACTIVE-triples werden toegevoegd (16+25+18). Die 77 niet terugzetten zonder nieuw bewijs. Productiestore van eBay is niet opnieuw live gemeten; zonder nieuwe Amazon-aanbiedingen zijn nieuwe eerste kooplinks nul.

Tests: `node tests/phase65_candidate_matcher.test.js`, `node --check` op gewijzigde JavaScriptbestanden, `npm run test:gate`, `git diff --check`. Geen eBay-code/register gewijzigd. PR #297 eerst door releasecoördinator verwerken; vervolg-PR pas na actuele CI en mergecoördinatie naar `main`.
