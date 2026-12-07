# Phase DE-4C — Duitse lancering afronden en bewijsverversing verduurzamen

**Basis:** `1a1829e` (gemergede PR #238, DE-4B)
**Uitgevoerd:** 7 december 2026
**Kern:** de 2.031 geverifieerde Duitse aanbiedingen blijven zonder handmatige noodreparatie beschikbaar; de enige openstaande lanceerblokkade is juridisch en ligt bij de eigenaar.

---

## 1. Uitkomst in één blik

| Vraag | Antwoord |
| --- | --- |
| Launch-readiness | **54/55** controles geslaagd, 0 structurele fouten, 1 open lanceerblokkade (`legal.profile_complete`) |
| Productiecontroles | **35/35** geslaagd tegen `https://www.stihldecoder.nl` |
| Werkelijk zichtbare Duitse aanbiedingen | **1.129 bevestigde leveringsregels** op de 24 pilotpagina's (elke regel is een bewezen `deliveryCountry:DE`-aanbieding) |
| Unieke koopbare onderdelen op de Duitse site | **620** van de 2.590 onderdelen in de 24 pilotcatalogi; de store bevat 908 onderdelen met Duits bewijs, waarvan 288 buiten de gepubliceerde catalogi vallen |
| Bewijs verloopt | **4 januari 2027**, 22:20–23:09 UTC (30 dagen na bevestiging op 5 december 2026); op 7 december nog **28 dagen** looptijd |
| Automatische bewijsverversing | **Gebouwd en live bewezen** (`scripts/de4c_refresh_de_evidence.mjs` + wekelijkse GitHub-workflow). Nog niet actief in productie: de drie eBay-repository-secrets ontbreken |
| Render-toegang | **Nog steeds `Unauthorized`** op `RENDER_LIST_SERVICES`, `RENDER_LIST_DISKS` en `RENDER_LIST_OWNERS` |
| Ontbrekende juridische gegevens | `LEGAL_POSTAL_ADDRESS` (verplicht) en `LEGAL_CONTACT_EMAIL` (bevestigd, nog niet toegepast); telefoon, register, USt-IdNr. en adres § 18 Abs. 2 MStV zijn niet aangeleverd |
| Indexatie | **Dicht**: `DE_INDEX_APPROVED` niet gezet, Duitse pagina's `noindex, follow`, 0 `/de/`-URL's in de sitemap, geen hreflang |

---

## 2. Juridisch profiel

Gecontroleerd tegen de live pagina `/de/impressum/`:

| § 5 DDG-veld | Status live | Bron |
| --- | --- | --- |
| Betreiber | **Gellius Snippe** | `SITE_AUTHOR` |
| Ladungsfähige Postanschrift | **Ontbreekt** — "Angabe noch nicht hinterlegt" | `LEGAL_POSTAL_ADDRESS` |
| E-Mail | **Ontbreekt** — "Angabe noch nicht hinterlegt" | `LEGAL_CONTACT_EMAIL` |
| Telefon | Geen nummer; e-mail is de contactweg | `LEGAL_PHONE` (optioneel) |
| Handelsregister | Geen inschrijving opgegeven | `LEGAL_COMMERCIAL_REGISTER` (indien van toepassing) |
| USt-IdNr. | Geen nummer opgegeven | `LEGAL_VAT_ID` (indien van toepassing) |
| Verantwoordelijke § 18 Abs. 2 MStV | Naam **Gellius Snippe**, adres ontbreekt | `LEGAL_RESPONSIBLE_PERSON` / `LEGAL_RESPONSIBLE_ADDRESS` |

- `support@snip-life.nl` is door de eigenaar bevestigd, maar **niet toegepast**: de Render-integratie geeft geen toegang tot de Environment-instellingen, dus er is geen schrijfpad naar de productieconfiguratie. Er is niets in de repository hardgecodeerd en er is geen adres of e-mailadres verzonnen.
- Zonder Render-toegang blijft `legal.profile_complete` de enige open blocker; de readinessgate en `DE_INDEX_APPROVED` blijven daarop dicht.

---

## 3. Duurzame Duitse affiliate-fallback

### 3.1 Audit van het gecommitte bewijs (`npm run audit:de4c`)

Uitgevoerd op `data/affiliate/ebay_offers.json` (7.894 records):

| Controle | Uitkomst |
| --- | --- |
| Duitse bevestigingen | 2.031 records |
| Unieke listings | 2.031 (`item_id`) |
| Unieke onderdelen | 908 (11-cijferige onderdeelnummers) |
| Dubbele `item_id` + onderdeel | **0** |
| Eén listing op meerdere onderdelen | **0** |
| Volledige bewijsketen (ACCEPT, ACTIVE, `SHIPS_TO_DE_CONFIRMED`, `delivery_country: DE`, tijdlabels consistent) | **2.031/2.031** |
| Marktgebonden affiliateparameters (ebay.de, `mkrid=707-53477-19255-0`, `campid=5339245312`, geen NL-tag) | **2.031/2.031** |
| Verlopen / onvolledig bewijs | **0 / 0** |
| Overtredingen | **0** |

Het auditrapport staat in `data/affiliate/de4c_evidence_audit.json`.

### 3.2 Verversingsprocedure (`npm run refresh:de4c`)

`src/affiliate/DeEvidenceRefresh.js` + `scripts/de4c_refresh_de_evidence.mjs`:

- **Alleen waar nodig:** per onderdeel wordt gekeken of het bewijs binnen het venster verloopt (standaard 7 dagen, in de workflow 10). Bewijs dat nog ruim geldig is, wordt hergebruikt zonder API-call.
- **Alleen echt nieuw bewijs:** een nieuw tijdlabels wordt uitsluitend gezet bij een `success: true` + **HTTP 200**-antwoord van de `deliveryCountry:DE`-zoekopdracht dat **die listing daadwerkelijk teruggeeft**. Bij een fout, 429 of een niet-teruggeziene listing blijft het record byte-identiek — een verlopen bewijs wordt dus nooit als actueel gepresenteerd.
- **Quotum:** het budget is `min(gevraagd, resterend Browse-quotum − 50 reserve)`. Het quotum wordt vooraf gemeten via de analytics-endpoint (0 Browse-calls); bij HTTP 429 stopt de run direct. Standaardbudget 200 calls per run.
- **Geen neveneffecten:** productmatch, titel, prijs, voorraad, `ships_to_nl` en de affiliate-URL worden één-op-één gekopieerd; er wordt geen record toegevoegd of verwijderd en er wordt niets aan Nederlandse ACTIVE-aanbiedingen geraakt.
- **Veilig schrijven:** dry-run is de standaard, `--apply` schrijft atomic (`tmp` + `rename`) met een getimestampte backup vooraf.
- **Zonder API-toegang:** status `BLOCKED_NO_CREDENTIALS`, geen writes, bestaand bewijs blijft staan en verlopen bewijs blijft verlopen.
- **Kill switch ongewijzigd:** `DE_REPOSITORY_EVIDENCE_FALLBACK=false` schakelt de read-only fallback volledig uit.

**Live bewijs tegen de echte eBay-API** (7 december, op een kopie `/tmp/de4c-live-store.json`, venster 40 dagen, 2 onderdelen, budget 4):

```
Status:        REFRESHED (dry run, niets weggeschreven)
API:           2 calls van budget 4 (QUOTA_AWARE, resterend quotum 1820)
Resultaat:     21 aanbiedingen opnieuw bevestigd, 4 niet teruggezien (ongewijzigd)
Bewijs vooraf: 2031/2031 bruikbaar
```

Daarmee is de procedure end-to-end bewezen met echte eBay-data; de productiestore is niet aangepast.

### 3.3 Automatische verversing zonder handmatige codewijziging

`.github/workflows/de-evidence-refresh.yml` draait elke maandag 04:20 UTC (en op verzoek):

1. verversing met `--apply --window-days=$DE_REFRESH_WINDOW_DAYS --budget=$DE_REFRESH_MAX_API_CALLS`,
2. audit van het gecommitte bewijs,
3. alleen bij daadwerkelijk nieuw bewijs: branch `automation/de-evidence-refresh` + PR met het nieuwe bewijs en het runrapport.

De PR wordt nooit automatisch gemerged; groene CI plus een menselijke merge blijft de voorwaarde. Zonder secrets doet de job niets en meldt `BLOCKED_NO_CREDENTIALS` in de step-summary.

**Benodigd (eenmalig):** repository-secrets `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_EPN_CAMPAIGN_ID`. Tot die zijn toegevoegd, is de status van automatische verversing: *klaargezet, nog niet actief* (readiness toont `automatic_refresh.status = NOT_RUN`).

**Zichtbaarheid van de cliff:** `scripts/de3_launch_readiness.mjs` heeft twee nieuwe controles:

- `evidence.de_fresh` — alle Duitse bewijzen moeten geldig zijn;
- `evidence.de_refresh_runway` — de eerstvolgende vervaldatum moet minstens 14 dagen weg zijn.

Zakt de looptijd onder 14 dagen of verloopt er bewijs, dan faalt de readiness zichtbaar vóórdat de kooplinks van de site verdwijnen.

---

## 4. Definitieve Duitse productiecontrole

`node scripts/de4_production_verification.mjs` tegen `https://www.stihldecoder.nl`:

```
Controles: 35/35 geslaagd
Repository: 2031 bevestigde DE-aanbiedingen op 908 onderdelen
Productie: 1129 bevestigde leveringsregels, 1129 directe aanbiedingsgroepen, 5871 onbevestigde zoekmeldingen
```

Gecontroleerd: homepage, modelzoekfunctie, serienummerdecoder, de 24 pilotmodellen (model- en onderdelenpagina), Duitse directe kooplinks, Duitse verzendmeldingen, Impressum, Datenschutz, canonical, `noindex`, hreflang-afwezigheid, sitemap (1.868 URL's, 0 `/de/`) en de Nederlandse regressie (`/kettingzagen/ms-260/onderdelen/` met NL-rotatie en Amazon.nl-tag).

Lokaal serveert de applicatie hetzelfde beeld: MS 261 toont 35 directe eBay.de-links met de juiste rotatie en campagne, 35 bevestigde verzendregels en 247 onbevestigde zoekmeldingen; alle marktplaatslinks hebben `rel="sponsored nofollow"`.

---

## 5. Indexatie

`DE_INDEX_APPROVED` is **niet** gezet. Duitse pagina's blijven `noindex, follow` (meta + `x-robots-tag`), de sitemap bevat 0 `/de/`-URL's en er is geen hreflang naar de Duitse pagina's. De gate opent pas na volledig juridisch profiel, 55/55 readiness, 35/35 productiecontroles, actuele kooplinks en expliciet akkoord van de eigenaar.

---

## 6. Exacte resterende handelingen

1. **Juridisch (eigenaar):** bevestig het zakelijke vestigingsadres en eventueel telefoon, register, USt-IdNr. en het adres voor § 18 Abs. 2 MStV.
2. **Render Environment:** zet `LEGAL_CONTACT_EMAIL=support@snip-life.nl` en `LEGAL_POSTAL_ADDRESS=…`. Vereist een Render API-key met workspace-scope (de integratie geeft nu `Unauthorized`), of handmatig in het Render-dashboard.
3. **Automatische verversing activeren:** voeg `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` en `EBAY_EPN_CAMPAIGN_ID` toe als repository-secrets; de wekelijkse job ververst daarna het bewijs en opent een PR.
4. **Optioneel, apart onderhoudspunt:** met Render-toegang alsnog `node scripts/de4_datastore_sync.mjs --apply` (dry-run eerst) uitvoeren, zodat de persistente store zelf het Duitse bewijs draagt en de read-only fallback alleen reserve is.
5. **Publicatie:** na 55/55 readiness en expliciet akkoord `DE_INDEX_APPROVED=true` zetten en sitemap/hreflang openzetten.

Render-toegang is hiermee een apart onderhoudspunt, geen Duitse launch-blocker: de live affiliate-weergave en alle productiecontroles functioneren aantoonbaar.

---

## 7. Uitgevoerde controles

| Commando | Resultaat |
| --- | --- |
| `node scripts/de4c_evidence_audit.mjs` | 0 overtredingen, 2.031/2.031 bruikbaar |
| `node scripts/de4c_refresh_de_evidence.mjs --store=/tmp/… --window-days=40 --parts=2 --budget=4` | echte API-run: 2 calls, 21 opnieuw bevestigd, 4 niet teruggezien, geen writes |
| `node tests/de4c_german_durability.test.js` | 17/17 |
| `node tests/de4_german_production_launch.test.js` | 15/15 |
| `node tests/de3_german_launch_readiness.test.js` | 22/22 |
| `node scripts/de3_launch_readiness.mjs` | 54/55, 0 structurele fouten, 1 juridische blocker |
| `node scripts/de4_production_verification.mjs` | 35/35 tegen productie |
| `npm run test:gate` | groen |
| `node scripts/check_affiliate_consistency.mjs` | 0 fouten |

---

## 8. Gewijzigde en nieuwe bestanden

- `src/affiliate/DeEvidenceRefresh.js` — nieuw: looptijdmeting, verversingsplan, bewijsacceptatie, quotumbudget.
- `scripts/de4c_refresh_de_evidence.mjs` — nieuw: veilige verversingsrunner (dry-run, backup, atomic write, rapport).
- `scripts/de4c_evidence_audit.mjs` — nieuw: read-only audit van identiteit, keten, duplicaten en marktparameters.
- `scripts/de3_launch_readiness.mjs` — twee bewijscontroles (`evidence.de_fresh`, `evidence.de_refresh_runway`) en een bewijs/verversingssectie in het rapport.
- `tests/de4c_german_durability.test.js` — nieuw: 17 contracttests.
- `tests/run_current_production_tests.js` — nieuwe suite opgenomen.
- `.github/workflows/de-evidence-refresh.yml` — nieuw: wekelijkse verversing met PR.
- `package.json` — `audit:de4c`, `refresh:de4c`, `test:de4c`.
- `data/affiliate/de4c_evidence_audit.json` — audituitkomst.
