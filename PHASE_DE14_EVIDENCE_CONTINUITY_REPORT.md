# DE-14 — Amazon-bewijscontinuïteit en automatische vernieuwing

Datum: 12 december 2026. Basis: DE-13 op productiecommit `d246854`.

## 1. Werkelijk opnieuw bevestigde Amazon.de-aanbiedingen

| Meting | Aantal |
|---|---|
| ASIN's in de browser gemeten | **215** |
| Daarvan met Duits leveringsbewijs | **210** |
| Bewijzen daadwerkelijk vernieuwd in het register | **210** |
| Afgewezen (geen Duits leveringsbewijs in de koopbox) | **5** |
| Nieuwe of gewijzigde aanbodstatussen | **0** |
| Gewijzigde Nederlandse records | **0** |

De 210 vernieuwde bewijzen hadden vervaldatum 6 januari 2027 en hebben nu
11 januari 2027. Dat is één dag capaciteit (maximaal 252 per dag bij drie runs),
dus geen nieuwe piek van 1.669.

Bron: `data/affiliate/de14_evidence_raw.json` (metingen),
`data/affiliate/de14_refresh_report.json` (toepassing).

## 2. Verbruikte verificatiecapaciteit

- 7 browsenruns van ongeveer 95 seconden: ongeveer **11 minuten** totaal.
- 30 tot 34 productpagina's per run; ongeveer **20 pagina's per minuut**.
- 215 gemeten pagina's, 210 geaccepteerd (97,7%).
- Eén run per dag van 84 moet dus ruim binnen 5 minuten kunnen.

## 3. Bewijzen die niet opnieuw bevestigd konden worden

- **5** van de 215: de koopbox belooft geen levering naar Duitsland. Hun oude
  bewijs bleef staan; niets werd verlengd (fail closed).
- **24** van de 160 records zonder Duits bewijs zijn als steekproef gemeten:
  16 keer "Derzeit nicht verfügbar", 5 keer HTTP 404 (niet meer leverbaar),
  3 keer alleen andere verkopers zonder Duitse leveringsbelofte. **0** hadden
  een geldig Duits bewijs. Alle 160 blijven dus NEEDS_EVIDENCE.

## 4. Nog te vernieuwen vóór de vroegste vervaldatum

- 1.459 bruikbare bewijzen met de oude datum (404 op 6 januari, 142 op
  9 januari, 913 op 10 januari).
- 160 records zonder Duits bewijs blijven daarbuiten.
- Na de run van vandaag: eerste vervaldatum **6 januari 2027**, 25 dagen looptijd.

## 5. Benodigde dagelijkse capaciteit

| Maat | Waarde |
|---|---|
| Strikt minimum | 67 per dag (1.669 ÷ 25 dagen) |
| Aanbevolen met 25% marge | **84 per dag** |
| Maximum per run (3 runs per dag) | 252 |
| Stabiele toestand na de inhaalslag | 84 per dag |
| Gemeten capaciteit | 20 per minuut |

De wachtrij ververst oudste bewijs eerst, dus nieuwe vervaldatums spreiden over
de dagen in plaats van één nieuwe dag met 1.669 bewijzen.

## 6. Status automatische of geassisteerde uitvoering

- **Officiële Amazon-API:** niet beschikbaar in dit account; niet gebruikt.
- **Geautoriseerde browsercontrole:** dit is de gebruikte methode. Gewone
  productpagina, Duitse afleverlocatie 10115 Berlin, geen CAPTCHA, login of
  anti-botmaatregel omzeild. Bij een robotcontrole stopt de batch.
- **Geplande run:** **niet aangetoond**. Er is geen cron of scheduler die de
  controle start. Claim dus geen automatische uitvoering.
- **Wel uitvoerbaar:** de persistente wachtrij
  (`data/affiliate/de14_evidence_queue.json`) met prioriteiten, hervatbare
  meting en één verificatiecommando. Dat is de geassisteerde uitvoering.

## 7. Eerstvolgende bewijsvervaldatum na verwerking

**2027-01-06T20:41:21Z** — 404 bewijzen. Daarna 9 januari (142) en 10 januari
(913). De 210 vernieuwde bewijzen verlopen op 11 januari.

## 8. Onderdelen die hun enige Duitse kooplink dreigen te verliezen

- **1** onderdeel heeft één Duitse koopoptie die binnen 21 dagen verloopt; dat
  staat bovenaan de wachtrij (`SINGLE_GERMAN_OPTION_AT_RISK`).
- 1.829 actieve Duitse Amazon-records; 1.669 met bruikbaar bewijs.
- Van de 1.829 hebben de meeste onderdelen ook een eBay.de-optie, daarom is het
  aantal "enige kooplink" zo klein.

## 9. Productiecijfers vóór en na

Zeven verplichte modelpagina's (`npm run verify:de14`), Amazon.de-knoppen en
eBay.de-knoppen op de onderdelenpagina's:

| Model | Amazon.de voor | na | eBay.de voor | na |
|---|---|---|---|---|
| MS 170 | 80 | 80 | 200 | 200 |
| MS 260 | 94 | 94 | 292 | 292 |
| MS 261 | 69 | 69 | 247 | 247 |
| MS 880 | 49 | 49 | 276 | 276 |
| HT 131 | 71 | 71 | 382 | 382 |
| FS 300 | 58 | 58 | 256 | 256 |
| TS 420 | 45 | 45 | 240 | 240 |

Bewijsdatums op productie vóór de batch: 5 tot 11 december 2026, alle binnen de
30-dagenregel. Geen Nederlandse tag, geen Amazon.nl-link op de Duitse pagina's.

Na de deploy (productiecommit `79655e4`): **9/9 checks groen**. Elke modelpagina
houdt al zijn Amazon.de-ASIN's (0 verloren) en al zijn eBay.de-knoppen, en toont
een nieuwe bewijsdatum van 12 december 2026 naast de oude. Bewijs:
`data/affiliate/de14_production_verification.json`.

## 10. Verklaring van de resterende DE-13-dekkingscijfers

Op recordniveau, elk onderdeel één keer geteld:

| Groep | Onderdelen |
|---|---|
| Geen gedocumenteerde modelrelatie | **281** |
| Op een model buiten de catalogus | **106** |
| — alleen op een model onder de drempel (64 modellen) | 77 |
| — alleen op een `EVIDENCE_STORE_LINKED`-model (12 modellen) | 27 |
| — op beide soorten modellen | 2 |
| **Totaal** | **387** |

De groepen overlappen dus: 77 + 27 + 2 = 106. De 281 en de 106 sluiten elkaar
uit (geen model tegenover een model). De "12" uit de DE-13-rapportage is het
aantal modellen, niet het aantal onderdelen; die 12 modellen dragen 27
onderdelen, waarvan 2 ook op een drempelmodel staan. Uniek totaal blijft 387.

## Techniek

- `src/affiliate/AmazonEvidenceContinuity.js` — audit, dagcapaciteit, wachtrij.
- `scripts/de14_evidence_audit.mjs` — audit + DE-13-verklaring.
- `scripts/de14_evidence_queue.mjs` — persistente wachtrij, herstartbaar.
- `scripts/de14_evidence_batch.cjs` — meet de wachtrij; hergebruikt de motor van
  `scripts/de13_evidence_batch.cjs` (geen tweede engine).
- `scripts/de14_production_verification.mjs` — productiemeting tegen baseline.
- `tests/de14_evidence_continuity.test.js` — 8 contractchecks.
- `npm run audit:de14`, `queue:de14`, `verify:de14`, `test:de14`.
