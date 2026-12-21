# Fase 122 — eBay First Buy-Link Expansion, Wave 2

**Periode:** 17 december 2026 (UTC)
**Productie:** `https://www.stihldecoder.nl` (Render)
**Productiecommit:** `14d55d78f23abd017a466c8371a64562d66dc7ac` (PR #431, gedeployed 2026-12-17T01:10:05.407Z)
**Repository:** `gel2701/stihl-decoder`, branch `freebuff/phase122-ebay-wave2`
**Status:** afgerond; 41 nieuwe eerste directe kooplinks live op productie.

## 0. Uitkomst in één alinea

De 63 REVIEW-kandidaten en 59 eerdere NEEDS_EVIDENCE-kandidaten uit Fase 121 zijn eerst hersteld en gededupliceerd op `canonical_part_number + marketplace + ebay_item_id`: 173 unieke combinaties, 3 ACCEPT-aanbiedingen voor 2 onderdelen, 1 bewezen REJECT en 169 kandidaten die NEEDS_EVIDENCE blijven. Daarna is een nieuwe werkvoorraad van 500 onderdelen (257 categorie C + 243 categorie D, zonder de 250 Fase 121-onderdelen) in 20 batches van maximaal 25 verwerkt met de bestaande eBay-infrastructuur. Dat leverde 42 nieuwe ACCEPT-aanbiedingen voor 41 unieke onderdelen op: 3 uit REVIEW-herstel, 3 uit hergebruikte NEEDS_EVIDENCE-evidence zonder API-calls en 36 uit nieuwe zoekopdrachten. Via `MeasuredOfferImporter` zijn 41 nieuwe eerste kooplinks add-only geïmporteerd. **Het primaire resultaat is 41 nieuwe eerste directe koopmogelijkheden: unieke koopbare onderdelen 7.563 → 7.604; onderdelen zonder kooplink 10.917 → 10.876.** Amazon.nl en Amazon.de zijn ongewijzigd gebleven (0 nieuwe ASIN's, 0 nieuwe ACTIVE). Bestaande ACTIVE-aanbiedingen, affiliate-tags, campagnes, kill-switches, scheduler, analytics en veiligheidsregels zijn behouden.

## 1. Verplichte meetpunten

| Meetpunt | Resultaat |
|---|---|
| Bestaande REVIEW-kandidaten gecontroleerd | 63 onderdelen / 173 unieke `part+marketplace+item`-combinaties (inclusief 59 eerdere NEEDS_EVIDENCE-kandidaten) |
| REVIEW-kandidaten hersteld naar ACCEPT | 3 aanbiedingen voor 2 onderdelen (`11201226600`, `90223710710`) |
| NEEDS_EVIDENCE-kandidaten hersteld | 0 van de 59 eerdere NEEDS_EVIDENCE-kandidaten (1 bewezen REJECT, 58 blijven NEEDS_EVIDENCE); 3 bestaande NEEDS_EVIDENCE-kandidaten in de nieuwe werkvoorraad zijn offline geactiveerd zonder API-calls |
| Nieuwe onderdelen onderzocht | 500 (categorie C 257, D 243; A 0, B 0) |
| Nieuwe onderzoeksbatches | 20 batches van maximaal 25 onderdelen |
| Browse API-calls gebruikt | 2.340 (1.968 search + 372 getItem); review-herstel 130, nieuwe werkvoorraad 2.210 |
| Browse API-quota resterend | 700 (was 3.040; limiet 5.000; reset 2026-12-17T08:00:00Z; reserve 400 behouden) |
| Gemiddeld calls per onderdeel | 4,42 Browse-calls per onderdeel (3,94 search + 0,48 getItem) |
| Nieuwe eBay-kandidaten | 1.206 beoordeelde kandidaten (1.033 werkvoorraad + 173 review-herstel) |
| Nieuwe ACCEPT-aanbiedingen | 42 (3 review-herstel + 3 hergebruikte NEEDS_EVIDENCE + 36 nieuwe zoekopdrachten) |
| Nieuwe ACTIVE eBay-aanbiedingen | 41 geïmporteerd (archief 11.087 → 11.128 ACTIVE; NL 7.073 → 7.094, DE 4.014 → 4.034) |
| Nieuwe unieke eBay-onderdelen | 41 |
| **Nieuwe eerste koopmogelijkheden** | **41** |
| Nieuwe ACTIVE Amazon.nl | 0 |
| Nieuwe ACTIVE Amazon.de | 0 |
| Totale Amazon ACTIVE | 3.600 (Amazon.nl 1.638 / Amazon.de 1.962; 2.180 unieke onderdelen; ongewijzigd) |
| Totale eBay ACTIVE | 13.712 (was 13.671; +41; 6.131 unieke eBay-onderdelen) |
| Totale unieke koopbare onderdelen | 7.604 (was 7.563; +41) |
| Onderdelen zonder kooplink resterend | 10.876 (was 10.917; 18.480 canonieke onderdelen) |
| Nieuwe GSC-modeldekking | 13 modelfamilies, zie §6 (41 nieuwe kooplinks; families kunnen overlappen) |
| Productiepagina's gecontroleerd | 41/41 NL-onderdeelpagina's HTTP 200 met item-ID, directe kooplink en `campid=5339245312`; 20 DE-pagina's informatief HTTP 200 (geen DE-kooplink omdat `ships_to_de=false`) |
| Bestaande ACTIVE behouden | Ja; archief `added: 41`, `updated: 0`, `verified: true`; productie Amazon 3.600 en eBay 13.712 |
| CI-status | Groen: run `49947163157` (quality-gate, 6/6 contractshards, node-contract-tests, trust-audit, browser-e2e) |
| PR-nummer | #431 (code, archief, tests en machineleesbare resultaten); rapport en productiecontroles volgen in een docs-PR |
| Productiecommit | `14d55d78f23abd017a466c8371a64562d66dc7ac` (gedeployed 2026-12-17T01:10:05.407Z) |

## 2. Nulmeting en productiecontrole

| Moment | Amazon ACTIVE | NL / DE | Unieke Amazon-onderdelen | eBay ACTIVE | Unieke eBay-onderdelen | Unieke koopbare onderdelen | Zonder kooplink |
|---|---:|---|---:|---:|---:|---:|---:|
| Voor (productiecommit `c5309c5`) | 3.600 | 1.638 / 1.962 | 2.180 | 13.671 | 6.090 | 7.563 | 10.917 |
| Na deploy `14d55d78` (01:10Z) | **3.600** | **1.638 / 1.962** | **2.180** | **13.712** | **6.131** | **7.604** | **10.876** |

- Productie `/api/version`: commit `14d55d78f23abd017a466c8371a64562d66dc7ac`, gedeployed 2026-12-17T01:10:05.407Z.
- Productie buyable-snapshot (01:10Z): 7.604 unieke koopbare onderdelen; Amazon 3.600 offers / 2.180 onderdelen; eBay 13.712 offers / 6.131 onderdelen; `active_offers_total` 17.312.
- Archief `data/affiliate/ebay_offers.json`: 11.128 ACTIVE offers, 4.093 unieke onderdelen; NL 7.094, DE 4.034.
- Bestaande ACTIVE-aanbiedingen zijn behouden: `updated: 0`, `added: 41`, `verified: true`; productie bevat alle 41 nieuwe onderdelen naast de bestaande dekking.

### 2.1 Live paginacontrole

| Controle | HTTP | Resultaat |
|---|---:|---|
| 41 × `/onderdeelnummer/<part>/` | 200 | Alle 41 bevatten het juiste eBay-item-ID, de directe eBay-productlink en `campid=5339245312` |
| 20 × `/de/ersatzteil/<part>/` (informatief) | 200 | Alle 20 bevatten het onderdeelnummer en de campagne, maar geen DE-kooplink omdat `ships_to_de=false`; DE-controle was niet verplicht |
| Buyable-snapshot | 200 | Alle 41 onderdelen staan in `buyable_part_numbers` met de verwachte marketplace (`ebay.nl` of `ebay.de`) |

Volledige controlegegevens: `output/phase122/production_checks.json`.

## 3. Herstel van REVIEW en eerder NEEDS_EVIDENCE

### 3.1 Werkwijze

- De 63 REVIEW-onderdelen uit Fase 121 zijn uit hun checkpoints gelezen; de 59 eerdere NEEDS_EVIDENCE-kandidaten zijn uit `needs_evidence_candidates.json` gelezen.
- Deduplicatie op `canonical_part_number + marketplace + ebay_item_id` leverde 173 unieke combinaties op (67 onderdelen; 3 daarvan waren al koopbaar).
- Herstel is uitgevoerd met de bestaande `ReviewEvidenceBatch`: één `getItem` met PRODUCT-fieldgroup per unieke marketplace+item, hergebruik van de bestaande `EbayEvidenceRegistry` en de bestaande `EbayHighVolumeEngine.evaluateOffer()`.
- Geen nieuwe zoekcalls; alleen gerichte `getItem`-verificatie waar het bewijs ontbrak. Quotum 3.040 → 2.910 (130 calls).

### 3.2 Uitkomsten

| Uitkomst | Aantal |
|---|---:|
| Verwerkte unieke combinaties | 173 |
| ACCEPT | 3 aanbiedingen / 2 onderdelen |
| NEEDS_EVIDENCE | 169 |
| REJECT (bewezen `CONFLICTING_MPN`) | 1 |
| Eerdere 59 NEEDS_EVIDENCE-kandidaten: ACCEPT | 0 |
| Eerdere 59 NEEDS_EVIDENCE-kandidaten: REJECT | 1 |
| Eerdere 59 NEEDS_EVIDENCE-kandidaten: nog NEEDS_EVIDENCE | 58 |

De 3 ACCEPT-aanbiedingen zijn `11201226600` (item `v1|155814517485|0`) en `90223710710` (items `v1|156072866026|0` en `v1|166531367980|0`). Voor `90223710710` is één eerste kooplink geïmporteerd; de tweede aanbieding is niet als extra eerste kooplink geteld. De 169 overige kandidaten blijven REVIEW/NEEDS_EVIDENCE; er is geen bewijs versoepeld.

## 4. Nieuwe werkvoorraad en eBay-acquisitie

### 4.1 Werkvoorraad

- 500 nieuwe onderdelen, exclusief de 250 Fase 121-onderdelen en exclusief bestaande koopbare onderdelen.
- Categorie C (concrete onderdelen voor populaire machines): 257.
- Categorie D (overige commerciële potentie): 243.
- Categorie A (herhaalde zoeklinkklikken ≥2) en B (nieuwe exacte onderdeelnummervraag) waren feitelijk leeg in de actuele data; bestaande enkelvoudige klikken en GSC-familiecontext zijn als signaal in C/D meegenomen.
- 267 werkvoorraadonderdelen hadden al bestaande NEEDS_EVIDENCE-kandidaten; deze zijn eerst zonder API-calls opnieuw geëvalueerd.

### 4.2 Uitkomsten nieuwe werkvoorraad

| Uitkomst | Onderdelen |
|---|---:|
| ACCEPT (waarvan 3 uit hergebruikte NEEDS_EVIDENCE zonder API-calls) | 39 |
| REVIEW (NEEDS_EVIDENCE) | 261 |
| REJECT | 3 |
| LISTINGS_FILTERED_OUT | 126 |
| NO_LISTING_FOUND | 71 |
| **Totaal** | **500** |

Van de 39 ACCEPT-onderdelen komen 3 uit hergebruikte NEEDS_EVIDENCE-evidence (0 API-calls) en 36 uit nieuwe zoekopdrachten. Alle 500 onderdelen zijn verwerkt; 497 hebben een volledig checkpoint, de 3 hergebruikte onderdelen hadden geen zoekcheckpoint nodig.

### 4.3 Quotum en checkpoints

- Voor de run: 3.040 Browse-calls resterend; reset 2026-12-17T08:00:00Z.
- Review-herstel: 130 calls (3.040 → 2.910).
- Nieuwe werkvoorraad: 2.210 calls (1.968 search + 242 getItem); quotum 2.910 → 700.
- Reserve van 400 calls is niet aangesproken; geen HTTP 429-blokkade.
- Alle 497 zoekcheckpoints in `output/phase122/checkpoints/` zijn `complete: true`; geen `UNFINISHED`.

### 4.4 Nieuwe eerste kooplinks (41)

| Onderdeel | Marketplace | eBay-item-ID | Bron | Matchtype | Prioriteit |
|---|---|---|---|---|---:|
| `11201226600` | EBAY_NL | `v1|155814517485|0` | PHASE122_REVIEW_RECOVERY | EXACT_PART_NUMBER_WITH_CORROBORATION | REVIEW-herstel |
| `90223710710` | EBAY_NL | `v1|156072866026|0` | PHASE122_REVIEW_RECOVERY | EXACT_PART_NUMBER_WITH_CORROBORATION | REVIEW-herstel |
| `96390031575` | EBAY_DE | `v1|136203578848|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 31 |
| `11291212701` | EBAY_NL | `v1|234840954803|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 43 |
| `00009975606` | EBAY_DE | `v1|136203152350|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 78 |
| `11404004703` | EBAY_DE | `v1|136203551726|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 85 |
| `11404403000` | EBAY_DE | `v1|136203551728|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 86 |
| `11400071701` | EBAY_DE | `v1|136203551637|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 99 |
| `11404403012` | EBAY_DE | `v1|136203551729|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 149 |
| `41170071061` | EBAY_DE | `v1|136203577811|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 176 |
| `41801202602` | EBAY_NL | `v1|155797120537|0` | PHASE122_EBAY_SEARCH | EXACT_PART_NUMBER_WITH_CORROBORATION | C, rang 188 |
| `41801213300` | EBAY_NL | `v1|166365802185|0` | PHASE122_EBAY_SEARCH | EXACT_PART_NUMBER_WITH_CORROBORATION | C, rang 191 |
| `41800343002` | EBAY_DE | `v1|136203577677|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | C, rang 199 |
| `95030030510` | EBAY_NL | `v1|235638052111|0` | PHASE122_REUSED_NEEDS_EVIDENCE | EXACT_PART_NUMBER_WITH_CORROBORATION | D, rang 272 |
| `11066641501` | EBAY_DE | `v1|136203152414|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 282 |
| `48594301400` | EBAY_DE | `v1|358909834409|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 291 |
| `11200071007` | EBAY_NL | `v1|253286730549|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 307 |
| `11461401200` | EBAY_DE | `v1|136203555101|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 317 |
| `11461418600` | EBAY_NL | `v1|267480162392|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 318 |
| `92102600400` | EBAY_NL | `v1|382783818937|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 332 |
| `11150343013` | EBAY_NL | `v1|267312658533|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 333 |
| `11411950400` | EBAY_NL | `v1|377527654562|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 338 |
| `41287109000` | EBAY_NL | `v1|266995123399|0` | PHASE122_REUSED_NEEDS_EVIDENCE | EXACT_PART_NUMBER_WITH_CORROBORATION | D, rang 342 |
| `46017441101` | EBAY_NL | `v1|203731522706|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 354 |
| `48577166500` | EBAY_DE | `v1|136203555295|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 356 |
| `61607042120` | EBAY_NL | `v1|287549399054|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 359 |
| `11141400608` | EBAY_DE | `v1|146859027814|445457601749` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 365 |
| `11191201600` | EBAY_NL | `v1|351947914267|0` | PHASE122_REUSED_NEEDS_EVIDENCE | EXACT_PART_NUMBER_WITH_CORROBORATION | D, rang 366 |
| `11471450800` | EBAY_NL | `v1|256179423669|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 379 |
| `41281490600` | EBAY_DE | `v1|136203577917|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 391 |
| `41477908300` | EBAY_DE | `v1|136203577979|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 394 |
| `42211290902` | EBAY_NL | `v1|376864653800|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 400 |
| `42306424600` | EBAY_DE | `v1|136203555518|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 406 |
| `42507910600` | EBAY_DE | `v1|900165503850|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 413 |
| `30050004409` | EBAY_NL | `v1|206626722563|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 445 |
| `11309671502` | EBAY_DE | `v1|900130001722|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 460 |
| `11244001201` | EBAY_DE | `v1|136203152768|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 478 |
| `11270801802` | EBAY_NL | `v1|135301794950|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 484 |
| `11461821503` | EBAY_NL | `v1|267314407267|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 497 |
| `11461821504` | EBAY_NL | `v1|256395721508|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 498 |
| `41826401400` | EBAY_DE | `v1|136203577774|0` | PHASE122_EBAY_SEARCH | EXACT_MPN | D, rang 500 |

Alle 41 aanbiedingen hebben `ships_to_nl: true`, `shipping_status: SHIPS_TO_NL_CONFIRMED`, een geldige HTTPS eBay-affiliate-URL en exact `campid=5339245312`. De 42e ACCEPT-aanbieding (`11141400608`, item `v1|445457601749|0`) is niet als tweede kooplink geïmporteerd: één eerste kooplink per onderdeel voorkomt dubbele telling.

## 5. Zoekefficiëntie

| Meting | Fase 121 | Fase 122 |
|---|---:|---:|
| Onderzochte werkvoorraadonderdelen | 250 | 500 |
| Search-calls | 1.500 | 1.968 |
| Search-calls per onderdeel | 6,00 | 3,94 |
| Totaal Browse-calls per onderdeel | 6,45 | 4,42 |
| ACCEPT-aanbiedingen per 100 calls | 1,20 | 1,79 |
| Nieuwe eerste kooplinks per 100 calls | 1,13 | 1,75 |
| Percentage REVIEW (onderdelen) | 25,2% | 52,2% |
| Percentage bewezen REJECT (onderdelen) | 1,2% | 0,6% |

De efficiëntiewinst komt uit drie bestaande mechanismen zonder versoepeling van de matching:

1. Bestaande NEEDS_EVIDENCE-kandidaten en de evidence-registry worden eerst hergebruikt; 3 onderdelen werden daardoor met 0 API-calls geactiveerd.
2. De eerste exacte query wordt op beide marketplaces uitgevoerd; alleen als die geen ACCEPT oplevert, wordt de tweede exacte query (compact nummer) uitgevoerd. Een onderdeel met ACCEPT kost daardoor 2 search-calls in plaats van 6.
3. Identieke queries en reeds beoordeelde `marketplace:item`-combinaties worden niet opnieuw bevraagd; checkpoints bewaren de voortgang.

De productveiligheidscontrole is ongewijzigd: `PART_NUMBER_MISMATCH`, `CONFLICTING_MPN`, `PRODUCT_TYPE_CONFLICT`, `BUNDLE_OR_KIT`, `SHIPPING_NOT_CONFIRMED` en `CAMPAIGN_ID_MISMATCH` blijven blokkeren. Onbekende NL-levering blijft REVIEW/NEEDS_EVIDENCE; bewezen fout wordt REJECT.

## 6. Extra GSC-modeldekking

De 41 nieuwe kooplinks liggen op werkvoorraadonderdelen met GSC-categorie C (familiecontext) of D. Extra dekking per gemeten modelfamilie:

| Modelfamilie | GSC-vertoningen | GSC-klikken | Nieuwe eerste kooplinks |
|---|---:|---:|---:|
| MS 362 | 47 | 0 | 5 |
| FS 90 | 9 | 0 | 4 |
| MS 150 | 3 | 0 | 4 |
| FS 100 | 11 | 0 | 2 |
| 051 | 2 | 0 | 1 |
| 070 | 1 | 0 | 1 |
| BT 130 | 1 | 0 | 1 |
| HT 75 | 3 | 0 | 1 |
| MS 180 | 1 | 0 | 1 |
| MS 210 | 126 | 1 | 1 |
| MS 250 | — | — | 1 |
| MS 390 | 12 | 0 | 1 |
| MS 880 | 35 | 0 | 1 |

Een onderdeel kan aan meerdere modelfamilies gekoppeld zijn (bijvoorbeeld `41801202602` aan FS 90 en FS 100, `11291212701` aan MS 210 en MS 250); de som van de tabel is daarom hoger dan 41.

## 7. Amazon.nl en Amazon.de

| Bron | Uitkomst |
|---|---|
| Bestaande Amazon-archieven en registry | Geen nieuwe toegestane productwaarnemingen voor de 500 nieuwe werkvoorraadonderdelen; 0 nieuwe ASIN's, 0 nieuwe READY, 0 nieuwe ACTIVE |
| Creators API / SiteStripe / leveranciersfeed / EXISTING_LINKS | Niet geconfigureerd of `MISSING_ENV`; geen nieuwe bron gebruikt |
| STIHL-kennisbank | Niet gemount |
| Bestaande ACTIVE Amazon-aanbiedingen | 3.600 offers / 2.180 unieke onderdelen; NL 1.638 / DE 1.962; ongewijzigd |

Route A/B/C en Two-Gate zijn ongewijzigd. Er is geen volledige heranalyse van dezelfde archieven uitgevoerd en er is geen universeel onafhankelijk ASIN-bewijs geherintroduceerd.

## 8. Tests en release

- Nieuwe regressiesuite: `tests/phase122_first_buy_link_wave2.test.js` (9 tests): archief/41 eerste kooplinks, bestaande ACTIVE behouden, nieuwe werkvoorraad zonder Fase 121-onderdelen, 20 batches van max. 25, 497 complete checkpoints, REVIEW-herstel en NEEDS_EVIDENCE-hergebruik, deduplicatie, exacte onderdeelnummermatching, verkeerde categorie, tegenstrijdige MPN, kit/multipack, NL-levering, campagne, quotumbudget, checkpoint-hervatting, add-only import, één eerste kooplink per onderdeel, machineleesbare resultaten, Amazon ongewijzigd, boot reconciliation en kill-switch.
- `npm run test:gate`: groen (7/7 quality-gate tests, cross-manifest 0 overtredingen).
- Gerichte bestaande tests: 57/57 groen (`phase122`, `phase121`, `phase120`, `phase116`, `phase109c`, `phase118`).
- CI run `49947163157`: groen (quality-gate, 6/6 contractshards, node-contract-tests, trust-audit, browser-e2e).
- PR #431 squash-merged als `14d55d78f23abd017a466c8371a64562d66dc7ac`; Render deploy 2026-12-17T01:10:05.407Z.
- Productiecontrole: 41/41 nieuwe NL-onderdeelpagina's HTTP 200 met directe eBay-link en campagne; buyable-snapshot bevestigt 7.604 unieke koopbare onderdelen.

## 9. Machineleesbare resultaten

- `output/phase122/phase122_results.json`: samenvatting, 500 werkvoorraadonderdelen, 1.206 kandidaten (inclusief 173 review-herstelcandidaten), 41 geïmporteerde aanbiedingen en modeldekking. Per kandidaat: onderdeelnummer, marketplace, eBay-item-ID, bewijsbron, bewijsstatus, reviewreden, aangevuld bewijs, activeringsstatus, eerste-kooplink-indicator, productiecontrole en commerciële prioriteit.
- `output/phase122/review_recovery.json`: 173 unieke review-herstelcombinaties, 3 ACCEPT, 169 NEEDS_EVIDENCE, 1 REJECT, quota 3.040 → 2.910.
- `output/phase122/ebay_import_receipt.json`: add-only importbewijs (11.087 → 11.128 ACTIVE, 41 toegevoegd, 0 bijgewerkt, geverifieerd).
- `output/phase122/batches/batch_01.json` t/m `batch_20.json`: per batch quota, calls en onderdeelresultaten.
- `output/phase122/checkpoints/`: 497 complete hervatbare checkpoints.
- `output/phase122/run_store.json`: 42 ACCEPT-aanbiedingen uit de run.
- `output/phase122/production_checks.json`: 41 live paginacontroles en de productie-snapshot na deploy.
- `output/phase122/quota_after.json`: actuele quotummeting na de run (700 resterend).
