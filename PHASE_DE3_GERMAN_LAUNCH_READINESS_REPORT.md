# Fase DE-3 — Duitse lanceergereedheid en Amazon-voorbereiding

Datum: 6 december 2026
Branch: `feat/de-3-launch-readiness`
Basis: `main` na PR #227 (DE-1), #228 (DE-2), #231 (DE-2B) en #232 (fase 110A)
Scope: de bestaande Duitse uitbreiding publicabel en commercieel bruikbaar maken. Er is geen nieuwe website gebouwd.

## 1. Productiestatus

Gemeten op de branch (identiek aan `main` op de affiliate-bestanden):

| Meting | Waarde | Bron |
| --- | ---: | --- |
| Duitse ACTIVE-aanbiedingen (eBay, `ships_to_de`) | **2.031** | `data/affiliate/ebay_offers.json` |
| Unieke onderdelen met directe Duitse kooplink | **908** | idem |
| Nederlandse ACTIVE-aanbiedingen (bevestigd, Amazon + eBay) | **11.340** | `auditOffersByMarket` over de gecombineerde ACTIVE-set |
| Totaal ACTIVE-aanbiedingen | 11.358 | idem |
| Duitse pilotmodellen | **24** | `DE_PILOT_MODELS` |
| Amazon.de-kandidaten zonder Duits verzendbewijs | 1.833 | telling DE-2B (ongewijzigd) |
| Resterende eBay-kandidaten NEEDS_EVIDENCE | **244** over 16 onderdelen | DE-2B-strategieladder, uitgeput |
| Duitse pilotdekking | 2.590 onderdelen, **620 met directe DE-link** (was 528) | `scripts/de3_pilot_de_coverage.mjs` |

Beschikbaarheid voor productie: de affiliate-store en de catalogus zijn gecommit en worden door `server.js` geladen. Render gebruikt daarnaast de persistente schijf (`/var/data`); de repository-snapshot is de stand die deze branch meebrengt. Een read-only kopie van de productieschijf is vanuit deze omgeving niet bereikbaar, dus de NL/DE-tellingen hierboven zijn de ondergrens van de productiestand — precies zoals fase 110A al vaststelde. Er is geen aanbieding gedeactiveerd: 2.031 DE en 11.340 NL zijn na alle wijzigingen opnieuw gemeten.

## 2. Visuele controle in een echte browser

Gecontroleerd op 1280×900 en 390×844 via de Cloud-browser op de preview:

| Pagina | Resultaat |
| --- | --- |
| `/de/` homepage | Duitse hero, 24 modellen, 2.590 onderdelen, 2.031 kooplinks; geen horizontale overflow |
| `/de/modelle/?q=MS+261` | 1 treffer, noindex |
| `/de/kettingzagen/ms-261/` | Technische Daten, Seriennummer-hinweis, correcte navigatie |
| `/de/kettingzagen/ms-261/ersatzteile/` | 247 onderdelen, 35 directe eBay.de-knoppen, koopknop en verzendregel direct zichtbaar |
| `/de/seriennummer/?nr=…` | Formulier werkt, resultaat noindex, Duitse foutmelding bij 10 cijfers |
| `/de/impressum/`, `/de/datenschutz/`, `/de/rechtliches/` | gelezen en visueel gecontroleerd |
| Taalwissel | `Nederlands` op de modelpagina gaat naar `/kettingzagen/ms-261/` met Nederlandse H1 |

Opgeloste zichtbare problemen:

1. **Cookiemelding was Nederlands op `/de/`.** De banner heeft nu Duitse copy („Datenschutz & Cookies", „Ablehnen", „Zustimmen") en linkt naar `/de/datenschutz/`; de Nederlandse pagina's houden hun bestaande tekst. Het script krijgt een versie-query (`?v=de3-1`) zodat de nieuwe copy niet achter een uur cache blijft hangen.
2. **„Baugruppe: Baugruppe"** bij ongeaamde catalogussecties — nu één label.
3. **Verzendwaarschuwing stond vóór de directe koopknop**, waardoor een bewezen aanbieding als onbevestigd leek. De volgorde is nu: bevestigingsregel → koopknop(pen) → waarschuwing dat de *aanvullende* zoeklinks onbevestigd zijn.
4. **Dubbele affiliate-disclosure** op `/de/rechtliches/` verwijderd; de hub linkt nu naar Impressum en Datenschutz.
5. **Dubbele privacy-link in de footer** verwijderd.

De koopknoppen dragen `rel="sponsored nofollow noopener"`, `target="_blank"` en de juiste marktparameters; bij een bewezen aanbieding staat er zichtbaar „Lieferung nach Deutschland bestätigt — Liefernachweis vom TT.MM.JJJJ".

## 3. Duitse juridische pagina's

Nieuw: `/de/impressum/` en `/de/datenschutz/`, plus een bijgewerkte hub `/de/rechtliches/`.

- **Anbieterkennzeichnung (§ 5 DDG)**: Betreiber, Anschrift, E-Mail, Telefon (optioneel), Handelsregister/USt-IdNr (indien aanwezig), verantwoordelijke persoon volgens § 18 Abs. 2 MStV, VSBG-verklaring, Haftung für Inhalte en Links, Urheberrecht/Marken, onafhankelijkheid en affiliate-openbaarmaking (Amazon-Partnerprogramm, eBay Partner Network).
- **Datenschutzerklärung (art. 13 AVG)**: verwerkingsverantwoordelijke, hosting (Render) en servergegevens, rate limiting in het geheugen, GA4 `G-P2V0J69LDX` met Consent Mode v2 (standaard `analytics_storage=denied`, `anonymize_ip`), Microsoft Clarity `zc7idfdot7` uitsluitend na toestemming, affiliate-links naar eBay/Amazon, lokale opslag (`stihl_cookie_consent`, `stihl_saved_machines`), het feedbackformulier (bericht, optionele contactmogelijkheid en pagina-URL; géén IP of user-agent), ontvangers/derde landen, bewaartermijnen, rechten art. 15–21, klachtrecht (Autoriteit Persoonsgegevens), geen art. 22-besluitvorming.
- **Geen verzonnen gegevens.** Alleen de naam van de beheerder (`Gellius Snippe`, uit `package.json`/`src/config.js`) is bekend. Ontbrekende verplichte gegevens worden als zichtbare blokkade getoond én in het rapport gezet:
  - `LEGAL_POSTAL_ADDRESS` (ladungsfähige Anschrift) — **verplicht**
  - `LEGAL_CONTACT_EMAIL` (directe contactmogelijkheid) — **verplicht**
  - optioneel/aanvullend: `LEGAL_PHONE`, `LEGAL_COMMERCIAL_REGISTER`, `LEGAL_VAT_ID`, `LEGAL_RESPONSIBLE_PERSON`, `LEGAL_RESPONSIBLE_ADDRESS`, `LEGAL_COMPANY_NAME`
- De pagina's staan op `noindex, follow` zolang `DE_INDEX_APPROVED` niet `true` is.

## 4. Duitse SEO

- **Titels/descriptions**: alle Duitse pilotpagina's hebben een unieke titel (15–75 tekens) en description (70–180 tekens), gecontroleerd in de launch-readiness-run.
- **Canonical**: elke Duitse pagina is self-canonical; zoek- en decoderquery's canonicaliseren naar het schone formulier.
- **hreflang**: pas actief als de Duitse pagina indexeerbaar is. Zolang `DE_INDEX_APPROVED=false` wordt er géén `<link rel="alternate" hreflang>` naar een noindex-pagina gestuurd, in geen van beide richtingen. Zodra de gate opent, verschijnen NL↔DE-alternates op model- en onderdelenpagina's en in de sitemap.
- **Sitemap**: 0 Duitse URL's zolang de gate dicht is; bij openen komen `/de/`, de 24 modellen, de onderdelenpagina's en de juridische pagina's erbij.
- **Structured data**: `WebPage` + `BreadcrumbList` op alle Duitse pagina's; op modelpagina's daarnaast een `FAQPage` voor de zichtbaar beantwoorde vraag „Wo finde ich die Seriennummer?" — geen markup zonder zichtbare inhoud.
- **Interne links**: home → model → onderdelen → onderdeel, plus „Verwandte Modelle" en de taalwissel.
- **Geen dunne vertaalpagina's**: alleen de 24 pilotmodellen hebben een Duitse pagina; andere modellen verwijzen expliciet naar de Nederlandse pagina.
- **Zoekresultaten en decoderuitkomsten** blijven altijd `noindex, follow`.

## 5. Amazon.de voorbereiding

- De officiële Creators API-flow is aanwezig en getest: OAuth `client_credentials` → `api.amazon.co.uk/auth/o2/token` (credentialversie 3.2, EU) → `POST creatorsapi.amazon/catalog/v1/getItems|searchItems`.
- **Bugfix**: de marketplace-waarde stond op `www.amazon.de`/`www.amazon.nl`; de officiële locale-referentie schrijft `amazon.de`/`amazon.nl` voor, in body én `x-marketplace`-header. Gecorrigeerd in `AmazonCreatorsTransport.js` (test `phase67` bijgewerkt).
- **Mock-integratie**: `scripts/de3_amazon_creators_probe.mjs` draait zonder netwerkverkeer een volledige GetItems/SearchItems-cyclus, controleert de tokenaanvraag, marketplace, partner-tag en het antwoordformaat, en bewijst dat „Auf Lager" **geen** verzendbewijs is: zonder apart `deliveryCountry:DE`-bewijs blijft een kandidaat `NEEDS_EVIDENCE`.
- **Ontbrekende configuratie** (exact, zie `docs/amazon-creators-de-setup.md`): `AMAZON_CREATORS_CLIENT_ID`, `AMAZON_CREATORS_CLIENT_SECRET`, `AMAZON_CREATORS_CREDENTIAL_VERSION=3.2`, `AMAZON_CREATORS_PARTNER_TAG_DE`. Zonder deze vier: 0 nieuwe Amazon.de-activaties. Er is geen sleutel verzonnen of opgeslagen.
- Startquotum volgens de officiële documentatie: 1 TPS / 8.640 TPD in de eerste 30 dagen, daarna inkomensafhankelijk; `GetItems` maximaal 10 ASIN's per call.

## 6. Dekkingsverbetering

- Prioritering ligt bij de 24 pilotmodellen: 2.590 gedocumenteerde onderdelen, waarvan **620** een directe Duitse kooplink hebben en **1.970** niet. De volledige lijst per model staat in `data/affiliate/de3_pilot_de_coverage.json`.
- De 2.031 bewezen Duitse aanbiedingen zijn **niet** opnieuw gecontroleerd.
- De 244 resterende eBay-kandidaten zijn niet opnieuw benaderd: hun vier querystrategieën zijn uitgeput en de cooldown is nog niet verstreken. Nieuwe pogingen alleen bij een nieuwe strategie of een GTIN-update.
- Amazon en eBay blijven gescheiden: het ontbreken van Amazon-referenties blokkeert de eBay-dekking niet.

## 7. Geautomatiseerde publicatiecontrole

`node scripts/de3_launch_readiness.mjs` start de echte applicatie op een privépoort en controleert 53 punten: inventaris, juridische pagina's, SEO (titel/description/canonical/h1/JSON-LD/robots), hreflang-gate, affiliate-parameters, verzendbewijs, Nederlandse functionaliteit, noindex van zoek- en decoderquery's, canonieke uniciteit en trailing-slash-redirects.

Uitkomst: **52/53 geslaagd**. De enige openstaande post is de juridische blokkade (adres + e-mail). `--require-launch` geeft exit 3 zolang die blokkade bestaat; zonder die vlag exit 0 bij een structureel gezonde site. `DE_INDEX_APPROVED` blijft `false`.

## 8. Tests

| Test | Resultaat |
| --- | --- |
| `node tests/de3_german_launch_readiness.test.js` | **22/22** (ook op een schone checkout zonder productie-onderdelenlijst en zonder marketplace-env) |
| `node tests/de1_german_market.test.js` | **24/24** (hreflang-asserties aangepast aan de gate) |
| `node tests/de2_de_activation.test.js` | **14/14** |
| `node tests/phase67_creators_transport.test.js` | PASS |
| `npm run test:gate` (Stage A + Stage B) | **7/7**, 0 contradicties |

## 9. Resterende lanceerblokkades

1. **Verplichte § 5 DDG-gegevens**: `LEGAL_POSTAL_ADDRESS` en `LEGAL_CONTACT_EMAIL` (en bij voorkeur `LEGAL_RESPONSIBLE_PERSON`). Zonder deze waarden mag de Duitse site niet publiekelijk indexeerbaar worden.
2. **`DE_INDEX_APPROVED=false`**: blijft dicht tot de juridische gegevens compleet zijn en de redactionele review is afgerond.
3. **Amazon.de**: vier Creators API-variabelen ontbreken; 0 Amazon.de-activaties tot die zijn geplaatst.
4. **Productiebewijs**: zonder read-only kopie van `/var/data/affiliate/ebay_offers.json` blijven de NL/DE-tellingen een ondergrens.

## 10. Gewijzigde bestanden

- `src/legal/germanLegalProfile.js` (nieuw), `src/components/de/GermanLegalPages.js` (nieuw)
- `src/components/de/GermanLayout.js`, `src/components/de/GermanPages.js`, `src/i18n/messages/de-DE.js`
- `src/components/ModelPageTemplate.js`, `src/components/ModelPartsPageTemplate.js`, `src/components/SitemapGenerator.js`
- `src/components/SiteAnalytics.js`, `src/components/SiteAnalyticsInjector.js`
- `src/affiliate/AmazonCreatorsTransport.js`
- `server.js` (routes `/de/impressum/`, `/de/datenschutz/`, redirects)
- `scripts/de3_launch_readiness.mjs`, `scripts/de3_pilot_de_coverage.mjs`, `scripts/de3_amazon_creators_probe.mjs` (nieuw)
- `tests/de3_german_launch_readiness.test.js` (nieuw), `tests/de1_german_market.test.js`, `tests/phase67_creators_transport.test.js`, `tests/run_current_production_tests.js`
- `docs/amazon-creators-de-setup.md` (nieuw), `package.json`
- `data/affiliate/de3_launch_readiness.json`, `data/affiliate/de3_pilot_de_coverage.json`, `data/affiliate/de3_amazon_creators_probe.json`
