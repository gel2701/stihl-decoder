# Fase 133 — High-Volume Affiliate Activation & Continuous Growth

**Uitgevoerd:** 20–21 december 2026 (UTC)
**Repository:** `gel2701/stihl-decoder`
**Productie:** `https://www.stihldecoder.nl`
**Featurebranch:** `phase133-high-volume-execution`
**Release-PR:** #470

## Samenvatting

Fase 133 is gestart vanuit de productiebaseline van Fase 132. De bestaande Fase 132-pipeline en wachtrij zijn controleerbaar en zonder wijzigingen uitgevoerd; de live eBay-run is door de bestaande quotumguard gestopt met `QUOTA_RESERVE_REACHED` (0 calls, 0 onderdelen verwerkt). Het live Browse-quotum stond bij aanvang en na de poging op **120 remaining** (limiet 5.000), gelijk aan de verplichte reserve van 120. De reset staat op **2026-12-21T08:00:00Z** en was op het uitvoermoment nog niet bereikt.

Daarnaast zijn de Amazon Continuous Engine, de bestaande owner-releases, de kennisbank, de open bewijsvoorraad en alle lokale output-/run stores read-only gecontroleerd. Dat leverde **0 nieuwe ACCEPT-aanbiedingen, 0 nieuwe ACTIVE-aanbiedingen en 0 nieuwe unieke koopbare onderdelen** op. Er zijn geen gates, quota, autorisaties of marketplacevoorwaarden versoepeld. De productie- en archiefvoorraad zijn volledig behouden gebleven.

## A. Actuele baseline en productieverschillen

De productie stond bij de start op commit `12fda54a5b835ccb27f59f0de3cad3f84a4b3527` (productie sinds 2026-12-21T00:00:59Z; database connected/persistent, schema 4). De meting is vastgelegd in `output/phase133/version_before.json`, `buyable_before.json`, `coverage_before.json` en `amazon_status_before_summary.json`.

| KPI | Productie vóór Fase 133 |
|---|---:|
| ACTIVE totaal | 18.156 |
| Amazon ACTIVE | 3.600 |
| — Amazon.nl / Amazon.de | 1.638 / 1.962 |
| eBay ACTIVE | 14.556 |
| — eBay.nl / eBay.de | 9.134 / 4.417 |
| Unieke koopbare onderdelen | 8.022 |
| Unieke NL-koopbare onderdelen | 7.670 |
| Unieke DE-koopbare onderdelen | 4.129 |
| In beide landen koopbaar | 3.777 |
| Alleen NL / alleen DE | 3.893 / 352 |
| GSC-top 500 zonder kooplink | 319 |
| Open NEEDS_EVIDENCE (centrale ledger) | 1.091 |
| Live REVIEW-kandidaten | 321 |
| Open Priority D-checkpoints | 14 |
| Voorbereide eBay-onderdelen | 1.014 |
| Indexeerbare pagina's | 3.843 |
| NL-sitemap / DE-sitemap (onderdeelpagina's) | 3.843 / 2.388 |

**Archief versus productie:** het gecommitte `data/affiliate/ebay_offers.json` bevat **12.045 ACTIVE** eBay-aanbiedingen (NL 7.317 / DE 4.728). De productie heeft 14.556 ACTIVE eBay-aanbiedingen; het verschil van **2.511** aanbiedingen staat uitsluitend in de persistente productievoorraad. Er is in Fase 133 niets aan het archief of de persistente voorraad toegevoegd, gewijzigd of verwijderd.

## B. Uitgevoerde eBay-batches en voortgang van de 1.014 onderdelen

De bestaande runner `scripts/phase132_ebay_acquisition.mjs` is op `main` gecontroleerd en met de bestaande productieparameters uitgevoerd:

```bash
EBAY_ENABLED=true EBAY_EPN_CAMPAIGN_ID=5339245312 \
  node scripts/phase132_ebay_acquisition.mjs --size 120 --reserve 120 --max-calls 3600
```

Quotummeting via de bestaande eBay Analytics-querier (`output/phase133/quota_before.json`, 2026-12-21T00:00:56Z):

| Resource | Limiet | Gebruikt | Resterend | Reset |
|---|---:|---:|---:|---|
| `buy.browse` | 5.000 | 4.880 | **120** | 2026-12-21T08:00:00Z |
| `buy.browse.item.bulk` | 5.000 | 0 | 5.000 | 2026-12-21T08:00:00Z |

`blocked` was `false` en er is geen HTTP 429 gezien. Met de verplichte reserve van 120 calls is het bruikbare `buy.browse`-budget `max(0, 120 − 120) = 0`. De runner stopte daarom vóór de eerste zoekopdracht met `QUOTA_RESERVE_REACHED`.

| Batch | Onderdeel van | Onderzocht | Search | getItem/getItems | Uitkomst |
|---|---|---:|---:|---:|---|
| `batch_01` (quotumguard) | 1–120 van 1.014 | 0 | 0 | 0 | `QUOTA_RESERVE_REACHED` |

- **Werkelijk onderzochte unieke onderdelen:** 0.
- **Uitgevoerde live subbatches:** 0; de bestaande runner heeft alleen de veilige guardstap uitgevoerd.
- **Open checkpoints:** 1.014 van 1.014; **0** afgerond, **0** dubbel verwerkt.
- **Eerste batchvolgorde:** de eerste 14 rijen zijn de 14 open Priority D-checkpoints uit Fase 130 (`41806407301` t/m `41801829501`), gevolgd door 106 nieuwe Priority D-onderdelen. Alle 1.014 geselecteerde onderdelen zijn op dit moment niet koopbaar; 0 zijn al koopbaar.
- **Bewijs:** `output/phase133/quota_guard_attempt.log`, `quota_guard_batch_01.json`, `queue_resume_plan.json`.
- **Hergebruik:** de bestaande run gebruikt uitsluitend bestaande engines (`EbayBrowseApiClient`, `EbayResumablePartSearch`, `EbayHighVolumeEngine`, `EbayEvidenceRegistry`); er is geen nieuwe acquisitie-engine gebouwd en geen checkpoint opnieuw gestart.

De `buy.browse.item.bulk`-resource is niet gebruikt. Die Limited Release-endpoint levert alleen verzend-, prijs-, GTIN- en affiliategegevens zonder titel/aspects en is volgens de bestaande code uitsluitend bedoeld voor verzendbewijs, niet voor het sluiten van listing-identiteit; gebruik zou hier geen nieuwe ACCEPT opleveren en is daarom achterwege gelaten.

## C. Nieuwe ACTIVE-aanbiedingen en unieke koopbare onderdelen

| KPI | Vóór | Na | Delta |
|---|---:|---:|---:|
| ACTIVE totaal | 18.156 | 18.156 | 0 |
| ACTIVE eBay | 14.556 | 14.556 | 0 |
| ACTIVE Amazon | 3.600 | 3.600 | 0 |
| Unieke koopbare onderdelen | 8.022 | 8.022 | 0 |
| Nieuwe ACTIVE-aanbiedingen | — | — | **0** |
| Nieuwe unieke koopbare onderdelen | — | — | **0** |

- **Add-only import:** niet uitgevoerd; er waren geen nieuwe gemeten ACCEPT-aanbiedingen.
- **Lokale versus productie:** alle bestaande 18.156 ACTIVE-aanbiedingen (waaronder de 14 extra eBay-alternatieven uit Fase 132) zijn in productie bevestigd; er zijn uitsluitend lokale audit- en bewijsbestanden toegevoegd. **Geen enkel nieuw aanbod staat alleen in het lokale archief.**
- **Per 100 calls:** 0 nieuwe ACTIVE, 0 nieuwe unieke onderdelen en 0 nieuwe NL-onderdelen bij 0 calls (niet van toepassing; geen noemer).
- **Behoud:** 8.022/8.022 bestaande unieke koopbare onderdelen zijn na controle nog aanwezig; geen bestaande ACTIVE-aanbieding is verwijderd of vervangen.

## D. Nederlandse en Duitse marktdekking

| Dekking | Vóór | Na | Delta |
|---|---:|---:|---:|
| Unieke NL-koopbare onderdelen | 7.670 | 7.670 | 0 |
| Unieke DE-koopbare onderdelen | 4.129 | 4.129 | 0 |
| Nieuwe unieke NL-koopbare onderdelen | — | — | **0** |
| Nieuwe unieke DE-koopbare onderdelen | — | — | **0** |
| Nieuwe NL-aanbiedingen op bestaande onderdelen | — | — | **0** |
| Nieuwe DE-aanbiedingen op bestaande onderdelen | — | — | **0** |
| Onderdelen nu in beide landen koopbaar | 3.777 | 3.777 | 0 |
| Alleen NL / alleen DE | 3.893 / 352 | 3.893 / 352 | 0 |
| GSC-top 500 zonder kooplink | 319 | 319 | 0 |

De 319 resterende GSC-prioriteitsonderdelen zijn niet opnieuw live doorzocht. Fase 132 stelde al vast dat alle 319 afgeronde checkpoints hebben (147 REJECT, 56 REVIEW, 107 NO_LISTING_FOUND) en dat er geen nieuw bewijs of nieuwe listinginformatie is bijgekomen. De bestaande `REVIEW`-kandidaten op deze onderdelen zijn onderdeel van de 321 open live REVIEW-kandidaten hieronder.

## E. Amazon Continuous Engine en eventuele activaties

De productiestatus is read-only opgehaald via de bestaande beveiligde route `GET /intern/amazon-continuous` (zonder sleutel of waarde in rapport of commit). Bewijs: `output/phase133/amazon_status_before_summary.json` (23:58:52Z), `amazon_status_after_summary.json` (00:13:50Z) en `amazon_archive_audit.json`.

| Amazon KPI | Gemeten waarde (00:13:50Z) |
|---|---:|
| Scheduler | **enabled** (actief op Render) |
| Automatische activatie | **disabled** (`production_activation_allowed: false`) |
| Pauze / kill-switch | nee / nee |
| Interval (waargenomen tussen laatste twee cycli) | 14m57s (23:58:52Z → 00:13:50Z; een cyclus eerder 13m59s) |
| Daglimiet | 200 |
| Batchgrootte laatste cyclus | 5 |
| Dagelijks verwerkt (21 dec) | 5 van 200 (eerste cyclus van de nieuwe dag) |
| Dagelijks verwerkt (20 dec) | 200 (limiet bereikt; `last_cycle_reason: DAILY_LIMIT_REACHED`) |
| Cycli totaal | 663 (662 vóór de nieuwe-dagcyclus) |
| Kandidaten totaal | 9.027 |
| — `DISCOVERED` | 7.623 (was 7.628) |
| — `NEEDS_EVIDENCE` | 1.037 (was 1.032) |
| — `READY_FOR_ACTIVATION` | **0** |
| — `ACTIVE` | 154 |
| — `ALREADY_ACTIVE` | 198 |
| — `REJECTED` | 15 |
| — `SOURCE_UNAVAILABLE` | 0 |
| Nieuwe ACTIVE vandaag (21 dec) | 0 (NL 0, DE 0) |
| Nieuwe ACTIVE 7 dagen | 154 (eerdere owner-releases) |
| Nieuwe gevonden ASIN's vandaag / totaal | 0 / 0 |
| Automatisch aangevuld bewijs in deze fase | 0 nieuwe READY |

**Nieuwe-dagcyclus waargenomen:** om 2026-12-21T00:13:50Z liep de scheduler onafhankelijk van eBay door met cyclus 663 (`daily_date: 2026-12-21`, batchgrootte 5, `daily_processed: 5`, `last_cycle_reason: null`). Vijf kandidaten gingen van `DISCOVERED` naar `NEEDS_EVIDENCE` (7.628→7.623 en 1.032→1.037); totaal verwerkt 1.822→1.827. Er werden 0 READY, 0 nieuwe ACTIVE en 0 nieuwe ASIN's gecreëerd. De daglimiet van 200 is dus opnieuw beschikbaar; de engine blijft echter afhankelijk van de activatieautorisatie en nieuwe bronnen voor groei.

**Bronnen:** alleen `EVIDENCE_ARCHIVE` is `READY`. `SITESTRIPE` (`SITESTRIPE_BATCH_NOT_CONFIGURED`), `CREATORS_API` (`MISSING_ENV`), `SUPPLIER_FEED` (`SUPPLIER_FEED_NOT_CONFIGURED`) en `EXISTING_LINKS` (`EXISTING_LINKS_FILE_NOT_CONFIGURED`) zijn niet geconfigureerd. Er is geen scraping, geen nieuwe bron en geen betaalde infrastructuur toegevoegd.

**Activatie-autorisatie:** de automatische activatieschakelaar staat uit en is niet gewijzigd. De bestaande goedgekeurde owner-release-documenten bevatten samen 630 kandidaatregels / 352 unieke kandidaten: 198 stonden al ACTIVE in de baseline-registry en 154 zijn als ACTIVE overlay geactiveerd. Er zijn **0 ongebruikte goedgekeurde kandidaten** en dus geen bewezen kandidaten die op een bestaande release wachten. Alle 154 overlay-aanbiedingen worden in productie meegeteld (3.600 ACTIVE totaal, 0 onderdrukking).

**Offline archiefaudit met de bestaande engine:** 22 archieffasen, 18.971 observaties, 9.023 kandidaten: 8.593 `NEEDS_EVIDENCE`, 112 `REJECTED`, 318 `READY_FOR_ACTIVATION`. Van die 318 zijn er 197 al op dezelfde marktplaats gedekt in de baseline en 121 al ACTIVE via de overlay; **0 nieuwe READY-kandidaten wachten op autorisatie**. De kennisbank raakt 813 kandidaten, maar levert geen listinggebonden ASIN- of verzendbewijs en verandert daarom geen enkele status. Belangrijkste blokkades zijn `BRAND_NOT_VERIFIABLE` (5.740), `MISSING_BRAND` (780), `TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART` (616), `AMBIGUOUS_MULTIPLE_PART_NUMBERS` (580) en `NL_DESTINATION_NOT_EVIDENCED` (316).

**Knelpunt:** de engine draait onafhankelijk van eBay door, maar kan zonder activatieautorisatie geen nieuwe ACTIVE aanbiedingen schrijven en heeft zonder nieuwe bron (SiteStripe/Creators/leverancier) geen nieuwe ASIN's. Op 20 december is de daglimiet van 200 volledig benut; na de nieuwe-dagcyclus wachten 7.623 `DISCOVERED` kandidaten nog op verwerking. Er is geen bewijs dat de worker onnodig capaciteit besteedt aan al ACTIVE of ongewijzigde `NEEDS_EVIDENCE`-dossiers; de wachtrijstatus toont 0 kandidaten met een nieuwe READY-status.

## F. Gericht bewijsherstel

Er is **geen brede volledige herverificatie** uitgevoerd, omdat het bewijs sinds Fase 132 niet is gewijzigd: `ebay_evidence_registry.json`, de centrale ledger, de 321 live REVIEW-kandidaten en de kennisbank (`d042beb`) zijn ongewijzigd. In plaats daarvan zijn de dossiers en bronnen gericht gecontroleerd.

| Dossier | Stand | Uitkomst Fase 133 |
|---|---:|---|
| Centrale NEEDS_EVIDENCE-ledger | 1.091 open records / 728 onderdelen | 0 nieuwe ACCEPT, 0 nieuwe REJECTED; 1.091 blijven NEEDS_EVIDENCE |
| — blokkade verzendbewijs | 23 records | 0 opgelost; 1 bestaande cachehit (`v1\|177411925255\|0`, `BROWSE_SEARCH_DELIVERY_FILTER`, 2026-12-08) maar listing-identiteit (MPN/model) ontbreekt nog; alle 23 records liggen op 18 al koopbare onderdelen |
| — blokkade productidentiteit | 1.068 records | 0 opgelost; geen listinggebonden MPN/modelbewijs beschikbaar |
| Live REVIEW-kandidaten (Fase 130) | 381 ruwe records / 150 onderdelen; 321 open NEEDS_EVIDENCE | 0 nieuwe ACCEPT/REJECTED; 321 blijven NEEDS_EVIDENCE |
| Checkpoint-REVIEW (13) | 13 records / 4 onderdelen | 0 nieuwe ACCEPT/REJECTED; 13 blijven NEEDS_EVIDENCE |
| Open ledger-onderdelen niet koopbaar | 431 van 728 | Geen nieuw bewijs; blijven open |

**Brede offline ACCEPT-scan:** 7.457 lokale JSON-/JSON.GZ-bestanden onder `output/` doorzocht; 7.790 unieke ACCEPT/ACTIVE-aanbiedingsrecords gevonden. Daarvan staan 7.747 al in het gecommitte archief en zijn 57 exact de records die Fase 132 al had geclassificeerd (14 geïmporteerd, 36 duplicaat, 7 al zichtbaar). **0 nieuwe, nog niet verwerkte ACCEPT-aanbiedingen** gevonden. Bewijs: `output/phase133/offline_unarchived_accept_scan.json` en `evidence_recovery_audit.json`. De kennisbank is niet opnieuw gebouwd of geïmporteerd en de ruwe bundle blijft lokaal/untracked.

**Beslissingen:** uitsluitend bestaande, volledig bewezen aanbiedingen mogen ACTIVE worden. Ontbrekend bewijs blijft `NEEDS_EVIDENCE`; er zijn geen kandidaten als `REJECTED` afgeschreven zonder bewezen tegenspraak. Verzendkosten zijn geen rejectreden.

## G. Quota, checkpoints en volgende hervatpositie

- **Gemeten quotum:** `buy.browse` 120 remaining (4.880/5.000 gebruikt), `buy.browse.item.bulk` 5.000 remaining; `blocked: false`; geen 429.
- **Reserve:** 120 calls gehandhaafd; bruikbaar budget 0; **0 Browse-calls** en **0 `getItem`/`getItems`-calls** uitgevoerd.
- **Volgende reset:** `2026-12-21T08:00:00.000Z`. De reset is historische planningsinformatie; vóór hervatten moet het werkelijke quotum opnieuw live worden gemeten. De bestaande geplande `dual-market-expansion.yml` draait om 08:30Z en deelt hetzelfde eBay-quotum; controleer daarom eerst het resterende saldo en reserveer opnieuw 120 calls.
- **Wachtrij:** 1.014 open checkpoints in `output/phase132/checkpoints/`, in de bestaande volgorde (eerst 14 open Priority D, daarna 1.000 nieuwe Priority D; 57 gevraagde modellen, 943 fallback; 0 Priority A). Geen enkel checkpoint is afgerond of dubbel aangemaakt.
- **Hervatcommando na live quotaverificatie:**

```bash
EBAY_ENABLED=true EBAY_EPN_CAMPAIGN_ID=5339245312 \
  node scripts/phase132_ebay_acquisition.mjs --size 120 --reserve 120 --max-calls 3600
```

- **Automatische hervatting:** er is geen automatische hervatting voor de Fase 132-wachtrij geconfigureerd of geclaimd; de bestaande runner moet na de reset handmatig of via een bestaand geautoriseerd kanaal worden gestart. Er is geen nieuwe betaalde infrastructuur ingesteld.
- **Resterende capaciteit:** na de reset maximaal 5.000 Browse-calls per venster, minus de reserve van 120 en eventueel verbruik door andere eBay-workflows. De 5.000 `buy.browse.item.bulk`-calls zijn niet gebruikt.

## H. PR's, CI, deployment en productieverificatie

- **Release-PR:** #470 op branch `phase133-high-volume-execution`, gebaseerd op `main` `12fda54a5b835ccb27f59f0de3cad3f84a4b3527`, head `36f5bd0d1c644355f2afe227dacdfce0f2cd40fc`; **gesquasht gemerged** als `7ccb5607274cca4487e5d9abdbfa6fd1efab228a`. De PR bevat uitsluitend rapportage, auditbewijzen, het read-only verificatiescript en registraties; geen wijzigingen aan frontend, koopknoppen, aanbodregisters of productiecode. Open PR's van andere agent(s) (#469 always-on growth, #471 koopknoppen) zijn niet aangeraakt.
- **CI:** **10/10 groen** (run `50699901495`): `quality-gate`, `node-contract-tests`, 6 `node-contract-shard`-shards, `trust-audit` en `browser-e2e`.
- **Deployment:** de squash-commit `7ccb5607274cca4487e5d9abdbfa6fd1efab228a` is op productie waargenomen om **2026-12-21T00:27:33Z**; `/api/version` meldt environment `production`, database connected/persistent (schema 4). Het veld `deployed_at` in `/api/version` wisselt per respons en is daarom niet als vast deploymenttijdstip gebruikt.
- **Productieverificatie:** `scripts/phase133_production_verify.mjs` is na de deploy opnieuw read-only uitgevoerd (**2026-12-21T00:28:03Z**) en geslaagd: `overall_passed: true`, 0 failures, productiecommit `7ccb5607274cca4487e5d9abdbfa6fd1efab228a`. Controle: behoud van alle **8.022/8.022** baseline-onderdelen; KPI's 18.156 ACTIVE (Amazon 3.600 / eBay 14.556), 8.022 unieke koopbare onderdelen, NL 7.670, DE 4.129, delta 0; coverage gelijk aan buyable; NL-sitemap 3.843 onderdeelpagina's en DE-sitemap 2.388; 3/3 steekproefpagina's HTTP 200 met onderdeelnummer en buy-anchor; Amazon-status HTTP 200 (scheduler aan, activatie uit). Er zijn **0 echte affiliatelinks geopend**. Bewijs: `output/phase133/production_verification.json`, `production_verify.log`, `coverage_after.json`, `version_after.json`, `buyable_after_summary.json`. Een docs-only registratie-PR op `phase133-release-registration` legt deze release vast in `docs/AGENT_COORDINATION.md` en `docs/RELEASE_MERGE_PROTOCOL.md`.

**Bewijsbestanden (`output/phase133/`):**

- `version_before.json`, `buyable_before.json`, `coverage_before.json`
- `quota_before.json`, `quota_guard_attempt.log`, `quota_guard_batch_01.json`
- `queue_resume_plan.json`, `evidence_recovery_audit.json`, `offline_unarchived_accept_scan.json`
- `amazon_status_before_summary.json`, `amazon_status_after_summary.json`, `amazon_archive_audit.json`
- `production_verification.json`, `production_verify.log`, `coverage_after.json`, `version_after.json`, `buyable_after_summary.json`

Lokale ruwe kennisbankbestanden (`output/phase132/kb_bundle/`, `kb_raw/`) en de niet-gerelateerde bestaande rommel in `output/wave*` zijn niet gecommit.
